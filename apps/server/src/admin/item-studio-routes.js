import { dirname } from 'node:path';
import { allItemScripts } from '../world/item-scripts.js';
import { defaultItemTemplates } from '../world/templates.js';
import { studioEquipLayer } from '../world/item-types.js';
import { definitionBook, readLibrary } from './definition-store.js';
import { originalLooks, hasOriginals } from './originals-availability.js';
import { defaultItemDefinitions } from '../content/items/index.js';
import { dressingRoomPreview, itemStudioPreview, previewEquipment } from './item-studio-preview.js';

const layers = new Set([1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20,21,22,23,24,25]);
const numberFields = {
  artId: [1,65535], hue: [0,65535], weight: [0,65535], equipLayer: [1,25],
  paperdollGumpId: [0,65535], paperdollMaleGumpId: [0,65535], paperdollFemaleGumpId: [0,65535],
  classicAnimationId: [1,65535], originalsAnimationItemId: [1,65535], originalsPaperdollItemId: [1,65535],
  ar: [0,1000], strReq: [0,1000], gumpId: [0,65535], capacity: [1,65535], maxWeight: [0,1000000],
};
const boolFields = ['movable','stackable','container','shield','twoHanded'];
const fields = new Set([...Object.keys(numberFields), ...boolFields, 'definitionId','name','script','itemStudio','slot','weapon']);
const events = new Set(['onUse','onEquip','onUnequip','onWalkOn','onWalkOff','onCommand']);
const actions = new Set(['message','heal','damage','mana','stamina','sound','effect']);
const object = value => value && typeof value === 'object' && !Array.isArray(value);
const idOf = row => row.definitionId.toLowerCase();
const valid = (value,min,max) => Number.isInteger(value) && value >= min && value <= max;

function check(ok, message) {
  if (!ok) throw new Error(message);
}
function exact(data, allowed, title) {
  check(object(data) && Object.keys(data).every(key => allowed.includes(key)), 'Invalid ' + title);
}
function checkPowers(config, wearable) {
  exact(config, ['statBonuses','skillBonuses','effects','command','cooldownMs'], 'bonuses or effects');
  const { statBonuses={},skillBonuses=[],effects={},command,cooldownMs=0 } = config;
  check(valid(cooldownMs,0,3600000), 'Cooldown must be 0–3600000 ms.');
  exact(statBonuses,['str','dex','int'],'stat');
  for (const bonus of Object.values(statBonuses)) check(valid(bonus,-100,100),'Stat bonuses must be integers from -100 to 100.');
  check(Array.isArray(skillBonuses) && skillBonuses.length <= 8,'Choose up to eight skills.');
  const used = new Set();
  for (const row of skillBonuses) {
    exact(row,['skill','value'],'skill');
    check(valid(row.skill,1,58) && !used.has(row.skill),'Choose a different skill for each bonus.');
    check(typeof row.value === 'number' && valid(row.value*10,-1000,1000),'Skill bonus must be -100 to 100 in tenths.');
    used.add(row.skill);
  }
  exact(effects,[...events],'trigger');
  for (const [hook, list] of Object.entries(effects)) {
    check(Array.isArray(list) && list.length <= 8, 'Choose up to eight effects per trigger.');
    for (const action of list) {
      check(actions.has(action?.type),'Unknown effect.');
      if (action.type === 'message') {
        exact(action,['type','text'],'message');
        check(typeof action.text === 'string' && action.text.trim() && action.text.length <= 160,'Enter a message up to 160 characters.');
      } else {
        exact(action,['type','value'],'effect');
        const max = ['sound','effect'].includes(action.type) ? 65535 : 1000;
        check(valid(action.value,1,max),'Enter a value between 1 and ' + max + ' for ' + action.type + ' (' + hook + ').');
      }
    }
  }
  check(wearable || !(Object.keys(statBonuses).length || used.size || effects.onEquip?.length || effects.onUnequip?.length),
    'Select an equipment slot before adding wearable bonuses or equip triggers.');
  if (command || effects.onCommand?.length) {
    check(typeof command === 'string' && /^[a-z][a-z0-9_-]{0,31}$/i.test(command) && effects.onCommand?.length,
      'A command needs a word (up to 32 characters) and at least one effect.');
  }
}

// Start with the trusted record. The editor cannot manufacture extra script
// arguments, internal fields or aliases. Preserve authored extensions on edits.
export function studioDefinition(input, base, copy, scripts) {
  check(object(input) && Object.keys(input).every(k => fields.has(k)),'Unrecognized item fields.');
  const row = { ...base };
  // Runtime rules belong to the imported source. A copy or an explicit
  // graphic override is a standalone item, never a hidden marker or hull.
  if (copy || (input.artId != null && input.artId !== base?.artId)) {
    if (row.servuoArt?.kind === 'marker') delete row.visible;
    if (row.servuoArt?.kind === 'multi') delete row.multiId;
    delete row.servuoArt;
  }
  if (copy) {
    for (const k of ['servuoClass','servuoClasses','costumeBody','costumeHue','source','id','itemId','tagId','labelNumber']) delete row[k];
  }
  for (const k of fields) {
    if (!Object.hasOwn(input,k)) continue;
    if (input[k] === null) delete row[k];
    else row[k] = input[k];
  }
  check(typeof row.definitionId === 'string' && /^[a-z0-9][a-z0-9_.:@-]{0,95}$/i.test(row.definitionId), 'Choose a stable ID of 1–96 letters, digits, dot, colon, @, dash or underscore.');
  check(!/^(?:\d+|0x[\da-f]+)$/i.test(row.definitionId),'Use a name for the definition ID. Numeric and hex IDs select graphics in game.');
  check(typeof row.name === 'string' && row.name.trim() && row.name.length <= 160,'Enter a name of 1–160 characters.');
  row.name = row.name.trim();
  if (base?.label != null && row.name !== base.name) row.label = row.name;
  check(valid(row.artId,1,65535),'Choose an inventory graphic.');
  for (const [field,[min,max]] of Object.entries(numberFields)) {
    if (row[field] == null) continue;
    const ok = field === 'weight' ? Number.isFinite(row.weight) && row.weight >= min && row.weight <= max : valid(row[field],min,max);
    check(ok, field + ' must be in range ' + min + '–' + max + '.');
  }
  for (const key of boolFields) check(row[key] == null || typeof row[key] === 'boolean','Invalid ' + key);
  row.hue ??= 0;
  if (base?.defaultHue != null && input.hue !== undefined && input.hue !== base.defaultHue) row.defaultHue = row.hue;
  row.script ??= null;
  check(row.script === null || (typeof row.script === 'string' && (row.script === base?.script || scripts.includes(row.script))), 'Unknown lifecycle script.');
  check(!row.slot || (typeof row.slot === 'string' && /^[a-z][a-z0-9_-]{0,39}$/i.test(row.slot)), 'Invalid slot name.');
  const hand = row.equipLayer === 1 || row.equipLayer === 2;
  const reserved = row.equipLayer === 21 || row.equipLayer === 25;
  check(!reserved || base?.equipLayer === row.equipLayer, 'Backpack and mount slots are reserved.');
  if (row.itemStudio != null) checkPowers(row.itemStudio, !!row.equipLayer && !reserved);
  if (!hand && base?.weapon && !input.weapon) delete row.weapon;
  if (row.weapon != null) {
    check(hand && !row.shield, 'Weapons require a hand slot and cannot be shields.');
    const w = row.weapon;
    exact(w,['minDamage','maxDamage','speed','swingMs','skill','range','ammoId'],'weapon');
    check(valid(w.minDamage,0,1000) && valid(w.maxDamage,w.minDamage,1000), 'Check weapon damage (0–1000, minimum ≤ maximum).');
    check(valid(w.speed,1,100) && valid(w.range,1,18),'Speed must be 1–100 and range 1–18.');
    check([32,41,42,43,58].includes(w.skill),'Select Archery, Swordsmanship, Mace Fighting, Fencing or Throwing.');
    check(w.ammoId == null || valid(w.ammoId,1,65535),'Enter a valid ammunition graphic.');
    row.weapon = { ...w, swingMs:Math.round(60000 / w.speed) };
    if (w.range === 1) delete row.weapon.ammoId;
  }
  if (base?.weapon) for (const key of ['minDamage','maxDamage','speed','skill','range','ammoId']) {
    if (!Object.hasOwn(base,key)) continue;
    if (row.weapon?.[key] != null) row[key] = row.weapon[key];
    else delete row[key];
  }
  check(!row.shield || row.equipLayer === 2, 'Shields require the off hand.');
  check(!row.twoHanded || hand, 'Two-handed items require a hand slot.');
  check(!row.container || !row.stackable,'A container cannot be stacked.');
  if (row.equipLayer) {
    row.clothing = true;
  } else {
    delete row.clothing;
    if (row.slot !== 'world') delete row.slot;
    for (const k of Object.keys(numberFields)) if (/^paperdoll|^classic|^originals/.test(k)) delete row[k];
    for (const k of ['shield','ar','twoHanded','strReq']) delete row[k];
  }
  if (!row.container && base?.container) for (const key of ['gumpId','capacity','maxWeight']) delete row[key];
  row.studioDefinition = true;
  return row;
}

// Script definitions predate the JSON schema. "layer" is a worn instance's
// physical location and must never leak onto a freshly created backpack item.
// Several legacy tables use their own slot numbers (e.g. shields on 11).
export function scriptItemRecord(def) {
  const row = JSON.parse(JSON.stringify(def));
  const layer = studioEquipLayer(row);
  if (layer) row.equipLayer = layer;
  if (row.kind === 'shield') row.shield = true;
  // Some quest rewards use a weapon marker and flat damage fields.
  if (row.weapon === true) {
    const speed = row.weaponSpeed ?? row.speed;
    row.weapon = {minDamage:row.damageMin ?? row.minDamage,maxDamage:row.damageMax ?? row.maxDamage,
      speed, swingMs:Math.round(60000 / speed),skill:row.skill ?? 41,range:row.range ?? 1};
    for (const key of ['damageMin','damageMax','weaponSpeed']) delete row[key];
  }
  if (object(row.weapon)) {
    row.weapon.speed ??= row.speed;
    if (row.weapon.ammoId == null) delete row.weapon.ammoId;
  }
  for (const key of ['layer','id','itemId','serial','parent']) delete row[key];
  return row;
}

export function itemBook(store) {
  const layers = store.layers('items');
  const runtime = [...defaultItemDefinitions(), ...defaultItemTemplates()].map(scriptItemRecord);
  const library = Object.values(readLibrary(store.dir,'item-types'));
  return definitionBook('items',layers,{server:layers.defaults,runtime,library});
}

export function registerItemStudio(routes, { store, clientAssetsDir, studioAssets, world }) {
  const publicDir = dirname(clientAssetsDir);
  const scripts = items => [...new Set([...items.map(t => t.script), ...allItemScripts().map(t => t.name)].filter(Boolean))].sort();
  let looks, wardrobe;
  function patterns() {
    const current = originalLooks(publicDir);
    if (!current.length) return [];
    if (looks !== current) {
      const tiles = readLibrary(clientAssetsDir,'tiledata',{}).statics;
      wardrobe = current.map(r => ({
        ...r, name: tiles?.[r.artId]?.name || r.part, animation: tiles?.[r.artId]?.animId ?? 0,
      }));
      looks = current;
    }
    return wardrobe;
  }
  routes.push({ method:'GET', path:'/api/item-studio/catalog', run() {
    const book = itemBook(store);
    const wardrobe = patterns();
    return { records:book.records(), originals:wardrobe.length>0, wardrobe, equipment:studioAssets.equipment(),
      skills:readLibrary(store.dir,'skills'), scripts:scripts(book.layers.rows) };
  } });
  async function save(request,restore) {
    try {
      const book = itemBook(store);
      const items = book.layers.rows;
      function build(changes,source,copy) {
        const row = studioDefinition(changes,source,copy,scripts(items));
        // A hidden binding survives a Classic-only edit unless its slot
        // changes, in which case that binding no longer fits.
        for (const name of ['originalsAnimationItemId','originalsPaperdollItemId']) {
          if (!row[name]) continue;
          if (row[name] === source?.[name]) {
            if (row.equipLayer === source?.equipLayer) continue;
            if (!hasOriginals(publicDir)) { delete row[name]; continue; }
          }
          check(patterns().some(r=>r.layer===row.equipLayer && r.artId===row[name]),'No Originals pattern on this layer for '+name+'.');
        }
        return row;
      }
      return await store.edit(book,request,restore,build,(row,base)=>{
        const key = idOf(row);
        if (base && (row.equipLayer || 0) !== (base.equipLayer || 0)) {
          for (const item of world?.items?.values() ?? []) {
            if (!item.layer || item.layer > 25 || !world.mobiles?.has(item.parent)) continue;
            if (String(item.definitionId ?? item.template).toLowerCase() !== key) continue;
            const owner = item.parent;
            check(row.equipLayer && !Array.from(world._childrenByParent?.get(owner) ?? [])
              .some(serial => serial !== item.serial && world.items.get(serial)?.layer === row.equipLayer),
            'An equipped copy would lose its slot or overlap another item. Unequip it first or duplicate this definition.');
          }
        }
        if (row.itemStudio?.command) check(!items.some(t => idOf(t) !== key
          && t.itemStudio?.command?.toLowerCase() === row.itemStudio.command.toLowerCase()), 'That item command is already in use.');
      });
    } catch (e) { return {error:e.message}; }
  }
  routes.push({ method:'PUT', path:'/api/item-studio/definition', run:req=>save(req,false) });
  routes.push({ method:'PUT', path:'/api/item-studio/restore', run:req=>save(req,true) });
  routes.push({ method:'GET', path:'/api/dressing-room/preview', async run({query,res}) {
    const mode=query.get('mode'),view=query.get('view'),body=Number(query.get('body'));
    const skin=Number(query.get('skin') ?? 0),group=Number(query.get('group') ?? 4);
    const direction=Number(query.get('direction') ?? 0),mirrored=query.get('mirrored')==='1';
    let equipment;
    try { equipment=JSON.parse(query.get('equipment') ?? '[]'); }
    catch { return {error:'Invalid equipment'}; }
    if (!['classic','originals'].includes(mode) || !['paperdoll','map'].includes(view)
        || ![400,401,605,606,666,667].includes(body) || !valid(skin,0,65535)
        || !valid(group,0,76) || !valid(direction,0,4) || !previewEquipment(equipment)) return {error:'Invalid outfit'};
    if (mode==='originals' && !hasOriginals(publicDir)) { res.writeHead(404); res.end(); return; }
    const image=await dressingRoomPreview({publicDir,mode,body,skin,view,group,direction,mirrored,equipment});
    if (!image) { res.writeHead(404); res.end(); return; }
    res.writeHead(200,{'content-type':'image/png','cache-control':'private, no-store',
      'x-frames':String(image.frames),'x-frame-count':String(image.frames),'x-missing-layers':image.missing.join(',')});
    res.end(image.png);
  } });
  routes.push({ method:'GET', path:'/api/item-studio/preview', async run({query,res}) {
    const opts = { publicDir, mode:query.get('mode'),view:query.get('view') };
    const limits = {body:[400,667],layer:[1,25],group:[0,76],direction:[0,4],frame:[0,31],costumeBody:[0,65535],costumeHue:[-1,65535],...numberFields};
    for (const key of Object.keys(limits)) {
      if (!query.has(key)) continue;
      const n = Number(query.get(key));
      if (!valid(n,...limits[key])) return { error:'Invalid '+key };
      opts[key] = n;
    }
    if (!['classic','originals'].includes(opts.mode) || !['map','paperdoll','inventory'].includes(opts.view)
        || (opts.view !== 'inventory' && (![400,401,605,606,666,667].includes(opts.body) || !layers.has(opts.layer))) || !opts.artId) return {error:'Invalid preview'};
    const image = await itemStudioPreview(opts);
    if (image?.omission) {
      res.writeHead(204, {'cache-control':'private, no-store','x-world-omission':image.omission});
      res.end();
      return;
    }
    if (!image) { res.writeHead(404); res.end(); return; }
    res.writeHead(200, {'content-type':'image/png','cache-control':'private, no-store','x-frames':String(image.frames)});
    res.end(image.png);
  } });
}
