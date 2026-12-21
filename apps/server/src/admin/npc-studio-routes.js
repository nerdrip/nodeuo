import { dirname } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { CLOTHING_PRESETS } from '../../../scripts/src/items/behaviors/clothing-presets.js';
import { checkOutfitPieces, checkOutfitVariants, pickStudioOutfit } from '../../../scripts/src/_studio-outfits.js';
import { registerMobileTypes } from '../../../scripts/src/_mobile-types.js';
import { WORN_LAYERS } from '../../../client/src/shared/layers.js';
import { HUMANOID_BODIES } from '../../../client/src/shared/bodies.js';
import { NpcRegistry } from '../world/npcs.js';
import { MonsterRegistry } from '../world/monsters.js';
import { definitionBook, readLibrary } from './definition-store.js';
import { hasOriginals } from './originals-availability.js';
import { itemBook } from './item-studio-routes.js';
import { npcStudioPreview } from './item-studio-preview.js';
import { animationBodies, animationOptions, animationClip } from './npc-studio-animation.js';

const kinds = ['npcs','monsters'];
const numeric = {
  bodyId:[1,65535], hue:[0,65535], notoriety:[1,7], hp:[1,1000000], hpMax:[1,1000000],
  str:[0,65535], dex:[0,65535], int:[0,65535], mana:[0,65535], manaMax:[0,65535],
  dmgMin:[0,65535], dmgMax:[0,65535], attackInterval:[100,600000], aggroRange:[0,128],
  karma:[-1000000,1000000], fame:[-1000000,1000000], ar:[0,65535], controlSlots:[0,5],
};
const options = ['ai','behavior','vendorKind'];
const tame = ['tameMinSkill','minTameSkill','tameSkill','tameMaxSkill'];
const fields = new Set(['definitionId','name','title','skills','stats','outfit','loot','resists','gold',
  'flags','tameable','tamable',...options,...Object.keys(numeric),...tame]);
const integer = (n,min,max) => Number.isInteger(n) && n>=min && n<=max;
const range = (v,min,max) => Array.isArray(v) && v.length===2 && integer(v[0],min,max) && integer(v[1],v[0],max);
const obj = v => v && typeof v === 'object' && !Array.isArray(v);
const exact = (v,keys) => obj(v) && Object.keys(v).every(k=>keys.includes(k));
function check(ok,message) {
  if (!ok) throw new Error(message);
}

// Mirror registration priority, including aliases, in a separate registry.
// The admin can also run against a data directory before scripts are started.
function canonical(mobile) {
  const row = JSON.parse(JSON.stringify(mobile));
  row.definitionId ??= row.kind;
  row.bodyId ??= row.body;
  delete row.kind;
  delete row.body;
  if (row.script === (row.behavior ?? row.ai)) delete row.script;
  return row;
}
export function mobileBooks(store,sharedCtx) {
  const layers = {npcs:store.layers('npcs'),monsters:store.layers('monsters')};
  const registry = {npcs:new NpcRegistry(),monsters:new MonsterRegistry()};
  for (const kind of kinds) for (const row of layers[kind].defaults) registry[kind].register(row);
  registerMobileTypes(registry,readLibrary(store.dir,'mobile-types'));
  const books = {};
  for (const kind of kinds) {
    const library = Array.from(registry[kind].templates.values(),canonical).filter(row=>{
      const native = sharedCtx?.[kind]?.getDefault?.(row.definitionId);
      return !native || native.definitionId === row.definitionId;
    });
    const imported = new Map(library.map(row=>[row.definitionId,row]));
    const runtime = Array.from(sharedCtx?.[kind]?.defaultDefinitions?.() ?? [],canonical)
      .filter(row=>!isDeepStrictEqual(row,imported.get(row.definitionId)));
    // A quest or encounter script may refine a JSON record at startup.
    // Present the effective native value that restore will actually reveal.
    books[kind] = definitionBook(kind,layers[kind],{runtime,server:layers[kind].defaults,library});
  }
  return books;
}

function checkOutfit(outfit,items,body) {
  if (typeof outfit==='string') {
    check(outfit==='none' || Object.hasOwn(CLOTHING_PRESETS,outfit),'Choose a known outfit.');
  } else if (obj(outfit)) {
    checkOutfitVariants(outfit,body,items);
    for (const entry of outfit.variants) entry.name=entry.name.trim();
  } else checkOutfitPieces(outfit,items);
}

function checkLoot(loot,base,tables) {
  if (typeof loot==='string') {
    check(tables.includes(loot),'Choose a known loot table.');
    return;
  }
  check(Array.isArray(loot) && loot.length<=128,'Expected a loot table or up to 128 drops.');
  for (const drop of loot) {
    if (drop?.artifact && Array.isArray(base?.loot) && base.loot.some(r=>isDeepStrictEqual(r,drop))) continue;
    check(exact(drop,['itemId','min','max','chance']) && integer(drop.itemId,1,65535),'Choose a valid loot graphic.');
    check(range([drop.min,drop.max],1,65535),'Drop amounts must be an ordered pair from 1 to 65535.');
    check(Number.isFinite(drop.chance) && drop.chance>=0 && drop.chance<=1,'Drop chances range from 0 to 1.');
  }
}

export function mobileDefinition(changes,source,copy,book,items,tables) {
  check(obj(changes) && Object.keys(changes).every(k=>fields.has(k)),'Unrecognized mobile fields.');
  const row = { ...source,studioDefinition:true };
  if (copy) for (const key of ['servuoClass','servuoClasses','servuoBaseClass','servuoPath','source','id','tagId']) delete row[key];
  for (const [field,value] of Object.entries(changes)) {
    if (value==null) delete row[field];
    else row[field]=value;
  }
  check(typeof row.definitionId==='string' && /^[a-z0-9][a-z0-9_.:@-]{0,95}$/i.test(row.definitionId),'Choose a stable ID of 1–96 characters.');
  check(integer(row.bodyId,1,65535),'Choose a valid body.');
  for (const field of ['name','title']) {
    if (row[field]==null) continue;
    check(typeof row[field]==='string' && row[field].length<=160 && !/[\x00-\x1f]/.test(row[field]),'Enter a single line of up to 160 characters.');
    row[field]=row[field].trim();
  }
  if (book.kind==='monsters') check(row.name,'Enter a name for this creature.');
  else if (!row.name) delete row.name;
  const changed = field => !isDeepStrictEqual(row[field],source?.[field]);
  for (const [field,limits] of Object.entries(numeric)) {
    if (!changed(field) || row[field]==null) continue;
    if (book.kind==='npcs' && ['str','dex','int'].includes(field) && range(row[field],...limits)) continue;
    check(integer(row[field],...limits),field+' must be an integer from '+limits.join(' to ')+'.');
  }
  if (row.dmgMin!=null && row.dmgMax!=null && (changed('dmgMin') || changed('dmgMax'))) check(row.dmgMax>=row.dmgMin,'Minimum damage exceeds maximum damage.');
  if (row.hpMax!=null && row.hp!=null && (changed('hpMax') || changed('hp'))) check(row.hp<=row.hpMax,'HP exceeds maximum HP.');
  if (row.manaMax!=null && row.mana!=null && (changed('mana') || changed('manaMax'))) check(row.mana<=row.manaMax,'Mana exceeds maximum mana.');
  for (const field of options) {
    if (row[field]==null || !changed(field)) continue;
    const known = field==='ai' ? ['idle','wander','melee','aggressive'] : field==='behavior' ? ['wander','idle','vendor','banker','guard','healer','stablemaster','beggar','townCrier'] : [];
    check(typeof row[field]==='string' && (known.includes(row[field]) ||
      [...book.defaults.values()].some(entry=>entry.data[field]===row[field])),'Choose a known '+field+'.');
  }
  if (changed('stats') && row.stats!=null) {
    check(exact(row.stats,['str','dex','int','hp','hpMax']),'Unknown NPC stat.');
    for (const [k,v] of Object.entries(row.stats)) check(integer(v,...numeric[k]) || range(v,...numeric[k]),'Invalid stat or range for '+k+'.');
    if (Number.isInteger(row.stats.hp) && Number.isInteger(row.stats.hpMax)) check(row.stats.hp<=row.stats.hpMax,'HP exceeds maximum HP.');
  }
  if (changed('skills') && row.skills!=null) {
    check(obj(row.skills),'Expected skill IDs and values in tenths.');
    for (const [k,v] of Object.entries(row.skills)) check(String(+k)===k && integer(+k,1,58) && integer(v,0,65535),'Invalid skill or value.');
  }
  if (changed('flags') && row.flags!=null) {
    const allowed = new Set([...book.defaults.values()].flatMap(r=>r.data.flags ?? []));
    check(Array.isArray(row.flags) && row.flags.length<=64 && row.flags.every(v=>allowed.has(v)),'Unknown flag.');
  }
  if (changed('resists') && row.resists!=null) check(exact(row.resists,['phys','fire','cold','pois','engy']) &&
    Object.values(row.resists).every(n=>integer(n,-100,100)),'Resistances range from -100 to 100.');
  if (changed('gold') && row.gold!=null) check(range(row.gold,0,65535),'Choose an ordered gold range.');
  for (const field of tame) if (row[field]!=null && changed(field)) {
    check(Number.isFinite(row[field]) && row[field]>=-100 && row[field]<=1200,'Invalid taming skill.');
  }
  const minSkill = ['tameMinSkill','minTameSkill','tameSkill'];
  const edited = minSkill.find(changed);
  if (edited) {
    // Older catalogues carry both the original and the normalized value.
    // Leave only the edited key so the runtime cannot prefer a stale alias.
    for (const key of minSkill) if (key!==edited) delete row[key];
  }
  for (const field of ['tamable','tameable']) if (row[field]!=null && changed(field)) {
    check(typeof row[field]==='boolean','Invalid taming option.');
    if (Object.hasOwn(row,'tameable') && Object.hasOwn(row,'tamable')) row.tameable=row.tamable=row[field];
  }
  if (row.outfit!=null && (changed('outfit') || (obj(row.outfit) && (changed('bodyId') || copy)))) {
    if (obj(row.outfit)) row.outfit=structuredClone(row.outfit);
    checkOutfit(row.outfit,items,row.bodyId);
  }
  if (changed('loot') && row.loot!=null) checkLoot(row.loot,source,tables);
  return row;
}

export function registerNpcStudio(routes,{store,clientAssetsDir,sharedCtx,scriptRuntime}) {
  const publicDir = dirname(clientAssetsDir);
  function preset(record) {
    const vendors = scriptRuntime?.api?.vendors;
    const automatic = record.kind==='npcs' && vendors?.automaticOutfit
      ? vendors.automaticOutfit(record.data.definitionId) : pickStudioOutfit(record.kind,record.data);
    return { ...record, automaticOutfit:automatic ?? null };
  }
  const items = () => [...itemBook(store).current.values()].filter(row=>row.artId);
  const tables = books => [...new Set([
    ...readLibrary(store.dir,'loot-tables').map(row=>row.name),
    ...kinds.flatMap(k=>[...books[k].defaults.values()].map(entry=>entry.data.loot).filter(v=>typeof v==='string')),
  ])];
  routes.push({method:'GET',path:'/api/npc-studio/catalog',run() {
    const books = mobileBooks(store,sharedCtx);
    const wardrobe = items().map(row=>({
      definitionId:row.definitionId, name:row.name, artId:row.artId, hue:row.defaultHue ?? row.hue ?? 0, equipLayer:row.equipLayer,
      classicAnimationId:row.classicAnimationId,originalsAnimationItemId:row.originalsAnimationItemId,
      paperdollGumpId:row.paperdollGumpId,paperdollMaleGumpId:row.paperdollMaleGumpId,
      paperdollFemaleGumpId:row.paperdollFemaleGumpId,originalsPaperdollItemId:row.originalsPaperdollItemId,
    }));
    return { records:kinds.flatMap(kind=>books[kind].records().map(preset)), items:wardrobe,
      skills:readLibrary(store.dir,'skills'), outfits:CLOTHING_PRESETS, lootTables:tables(books), originals:hasOriginals(publicDir) };
  }});
  async function save(request,restore) {
    try {
      const kind = request.body?.kind;
      check(kinds.includes(kind),'Choose NPCs or monsters.');
      const books = mobileBooks(store,sharedCtx);
      const book = books[kind];
      const result = await store.edit(book,request,restore,(changes,source,copy)=>{
        const equipment = new Map(items().map(row=>[row.definitionId,row]));
        const row = mobileDefinition(changes,source,copy,book,equipment,tables(books));
        if (!source || copy) {
          const other = books[kind==='npcs' ? 'monsters' : 'npcs'];
          check(!other.current.has(row.definitionId.toLowerCase()),'That ID is already in the other mobile catalogue.');
        }
        return row;
      });
      if (result.record) result.record = preset(result.record);
      return result;
    } catch (error) { return {error:error.message}; }
  }
  routes.push({method:'PUT',path:'/api/npc-studio/definition',run:req=>save(req,false)});
  routes.push({method:'PUT',path:'/api/npc-studio/restore',run:req=>save(req,true)});
  routes.push({method:'GET',path:'/api/npc-studio/animations',async run({query}) {
    if (!query.has('body')) return {bodies:await animationBodies(publicDir)};
    return animationOptions(publicDir,Number(query.get('body')),query.get('definition'));
  }});
  routes.push({method:'GET',path:'/api/npc-studio/clip',async run({query,res}) {
    const image=await animationClip({publicDir,body:Number(query.get('body')),definition:query.get('definition'),
      mode:query.get('mode'),group:Number(query.get('action')),direction:Number(query.get('direction')),hue:Number(query.get('hue'))});
    if (!image) { res.writeHead(404); res.end(); return; }
    res.writeHead(200,{'content-type':'image/png','cache-control':'private, no-store','x-frame-count':image.frames});
    res.end(image.png);
  }});
  routes.push({method:'GET',path:'/api/npc-studio/preview',async run({query,res}) {
    let equipment;
    try { equipment=JSON.parse(query.get('equipment') ?? '[]'); }
    catch { return {error:'Invalid equipment.'}; }
    const mode=query.get('mode');
    if (!Array.isArray(equipment) || equipment.length>WORN_LAYERS.length || !['classic','originals'].includes(mode)) return {error:'Invalid preview.'};
    const body=Number(query.get('body'));
    const image=mode==='originals' && HUMANOID_BODIES.has(body) && !hasOriginals(publicDir) ? null :
      await npcStudioPreview({publicDir,mode,body,skin:Number(query.get('skin')),
      definition:query.get('definition'),equipment});
    if (!image) { res.writeHead(404); res.end(); return; }
    res.writeHead(200,{'content-type':'image/png','cache-control':'private, no-store'});
    res.end(image.png);
  }});
}
