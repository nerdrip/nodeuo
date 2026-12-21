// Read-only item and NPC previews. Items and bodies retain separate
// origins and dyes until the final composite. All animation banks use the
// five unmirrored directions (front = 0), with one common foot pivot.
import { realpath } from 'node:fs/promises';
import { animationAction } from '@uo/protocol/animation';
import { classicEquipmentAction, classicWorldOmission, equipmentAnimationBody,
  equipmentFrameAt, equipmentPaperdollGump, resolveEquipmentConversion } from '../../../client/src/assets/equipment-art.js';
import { originalArtShardKey, originalsOutfitKey, validOriginalArtShardPath } from '../../../client/src/assets/original-art-index.js';
import { characterPaperdollParts, paperdollStack, layerBinding } from '../../../client/src/assets/originals-paperdoll-parts.js';
import { isLayerCovered, worldLayerOrder } from '../../../client/src/renderer/mobile-layer-order.js';
import { hidesPaperdollMainHand } from '../../../client/src/ui/gumps/paperdoll-hand-layers.js';
import { HUMANOID_BODIES, paperdollBodyGump } from '../../../client/src/shared/bodies.js';
import { LAYER_BACKPACK, LAYER_CLOAK, LAYER_HAIR, LAYER_HELM, LAYER_LEGS, LAYER_ROBE,
  LAYER_ONE_HANDED, LAYER_TWO_HANDED, LAYER_SHOES, WORN_LAYERS, paperdollLayerOrder } from '../../../client/src/shared/layers.js';
import { LAND_COUNT, staticArtEntry, staticFlags } from '../../../client/src/shared/tiledata.js';
import { FLAG_PARTIAL_HUE } from '../../../client/src/shared/tiledata-flags.js';
import { previewJson as json, classicCrop, nativeBank, compose, originalPath, fittedMotion, originals, check, integer } from './studio-preview-assets.js';
import { animationClip } from './npc-studio-animation.js';

async function partialHue(root,o) {
  if (!o.hue) return false;
  if (o.hue&0x4000) return true;
  if (o.view==='paperdoll' && o.layer===LAYER_BACKPACK) return false;
  const tiles=await json(root,'assets/tiledata.json').catch(error=>{
    if (error.code!=='ENOENT') throw error;
  });
  return !!(staticFlags(tiles,o.artId)&FLAG_PARTIAL_HUE);
}

// Inventory art uses local IDs on the wire and the land-offset ID on disk.
// Resolve only an installed replacement in Originals mode: a fallback to
// Classic would hide gaps in the catalogue from the editor.
async function inventory(root,o) {
  const { artId,hue }=o;
  if (o.mode==='classic') {
    const atlas=await json(root,'assets/static-atlas.json');
    return [[{ ...classicCrop(atlas,staticArtEntry(atlas,artId),'static'),hue }]];
  }
  const index=await json(root,originals+'index.json');
  const name='gfxv2/ai4x/hd/static/'+(artId+LAND_COUNT).toString(16)+'.png';
  const key=originalArtShardKey(name), file=index.shards?.[key]?.file;
  check(validOriginalArtShardPath(file,key));
  const shard=await json(root,originalPath(file));
  const entry=shard.replacements?.[name];
  check(shard.key===key && entry);
  const partial=['skin','partial'].includes(entry.dyeMode) || await partialHue(root,o);
  return [[{ file:originalPath(entry.file),hue,partial,fitInventory:true }]];
}

function cycle(o,rows,build) {
  check(Array.isArray(rows) && rows.length>0 && rows.length<=32);
  if (o.frame!=null) {
    check(integer(o.frame,rows.length-1));
    return [build(o.frame,rows.length)];
  }
  return rows.map((_,i) => build(i,rows.length));
}

async function classic(root,o,skin) {
  const tiledata = await json(root,'assets/tiledata.json');
  const atlas = await json(root,'assets/mobiles-atlas-index.json').catch(error => {
    if (error.code!=='ENOENT') throw error;
    return json(root,'assets/mobiles-atlas.json');
  });
  const equipmentConversion = (body,id) => resolveEquipmentConversion(atlas,tiledata,'classic',body,id);
  const manager = { tiledata,mobilesAtlas:atlas,graphicsVersion:'classic',equipmentConversion };
  if (o.view==='paperdoll') {
    const gumpAtlas = await json(root,'assets/gump-atlas.json');
    const plate = id => classicCrop(gumpAtlas,gumpAtlas.tiles[id],'gump');
    const figure = { ...plate(paperdollBodyGump(o.body)),hue:skin,partial:true };
    if (!o.artId) return [[figure]];
    const gump = equipmentPaperdollGump({ ...manager,gumpAtlas },o.body,{
      layer:o.layer,itemId:o.artId,paperdollGumpId:o.paperdollGumpId || undefined,
      paperdollMaleGumpId:o.paperdollMaleGumpId || undefined,paperdollFemaleGumpId:o.paperdollFemaleGumpId || undefined,
    });
    return [[figure,{ ...plate(gump),hue:o.hue }]];
  }
  const {bank:base} = await nativeBank(root,atlas,o.body);
  // Use one gait for the entire stack. Mixing an unarmed body with a
  // sword's armed movement visibly detaches the blade from the hand.
  const armed=o.armed || o.layer===LAYER_ONE_HANDED || o.layer===LAYER_TWO_HANDED;
  const gait=armed && (o.group===0 || o.group===2) ? o.group+1 : o.group;
  const group=base?.actions?.[animationAction(base,gait)]?.dirs?.[o.direction]?.length ? gait : o.group;
  const body = base?.actions?.[animationAction(base,group)]?.dirs?.[o.direction];
  if (!o.artId) return cycle(o,body,i=>[{ ...piece(body[i],skin),partial:true }]);
  const conversion = resolveEquipmentConversion(atlas,tiledata,'classic',o.body,o.artId,o.classicAnimationId);
  const id = o.classicAnimationId ? conversion?.animBody ?? o.classicAnimationId
    : equipmentAnimationBody(manager,o.artId,conversion,o.body);
  if (conversion?.animBody===0xffff && !o.classicAnimationId) return {omission:'suppressed'};
  check(id && id!==0xffff);
  const {resolved,bank}=await nativeBank(root,atlas,id);
  const info=atlas.mobTypes?.[resolved];
  const action=classicEquipmentAction(bank,info,o.body,group,o.direction);
  let worn=bank?.actions?.[action]?.dirs?.[o.direction];
  if (!worn?.length && group!==o.group) {
    const unarmed=classicEquipmentAction(bank,info,o.body,o.group,o.direction);
    worn=bank?.actions?.[unarmed]?.dirs?.[o.direction];
  }
  if (!worn?.length && !o.classicAnimationId) {
    const omission=classicWorldOmission(o.artId,id,bank,info,o.body,o.group,o.direction);
    if (omission) return {omission};
  }
  check(worn?.length);
  function piece(row,hue) {
    return { ...classicCrop(atlas,row,'mobiles'),cx:row.cx,cy:row.cy+row.h,hue };
  }
  return cycle(o,body,(i,n) => [
    { ...piece(body[i],skin),partial:true },
    piece(equipmentFrameAt(worn,Math.floor(i*worn.length/n)),o.hue || conversion?.hue),
  ]);
}

const frontPlate = row => ({ file:originalPath(row.file),full:row.dyeMode==='full',partial:['skin','partial'].includes(row.dyeMode) });
function front(fit,o,skin) {
  const id = o.originalsPaperdollItemId || o.artId;
  const gump = fit.layerOverrides?.[o.layer]?.[id]?.gumpId ?? fit.itemOverrides?.[id]?.gumpId;
  const gear = fit.paperdolls[gump];
  const body = fit.paperdolls[gear.winglessBody ?? paperdollBodyGump(o.body)];
  return [[{ ...frontPlate(body),hue:skin }, { ...frontPlate(gear),hue:o.hue,mix:fit.dyeMix,z:o.layer===20 ? -1 : 1 }]];
}

// Resolve only the requested track, rather than instantiating the browser's
// texture manager. A fitted sleeve can have its own animation and depth.
function originalCycle(set,o,skin) {
  const id = o.originalsAnimationItemId || o.artId;
  for (const look of set.looks) {
    const rule = look.slots[o.layer]?.find(slot => slot.items.includes(id));
    if (!rule) continue;
    function track(name) {
      const part = set.parts[name], layout = set.layouts[part.layout];
      const frames = (layout[o.group] ?? layout['*'])?.[o.direction];
      check(frames?.length);
      return { part,frames,atlas:set.atlases[part.atlas] };
    }
    const base = track(look.body);
    const tracks = [base,track(rule.part)];
    if (rule.cuffs) tracks.push(track(rule.cuffs));
    return cycle(o,base.frames,(i,count) => {
      const origin = base.frames[i];
      return tracks.map(({ part,frames,atlas },k) => {
        const entry = frames[Math.floor(i*frames.length/count)];
        const row = part.frames ? part.frames[entry] : entry;
        const point = part.attach && origin.points?.[part.attach];
        check(!part.attach || point);
        const unit = 3/base.atlas.scale;
        return {
          file:originalPath(atlas.file),
          rect:{ left:row.x+(part.dx ?? 0),top:row.y+(part.dy ?? 0),width:row.w,height:row.h },
          scale:3/atlas.scale, cx:row.cx,cy:row.cy, sx:row.sx,sy:row.sy,turn:row.turn,
          x:point ? (point[0]-origin.cx)*unit : 0, y:point ? (point[1]-origin.cy)*unit : 0,
          z:row.z ?? point?.[2] ?? part.z ?? 0, mix:part.mix,
          hue:part.dye==='none' ? 0 : k ? o.hue : skin, partial:['partial','skin'].includes(part.dye),
        };
      });
    });
  }
  return null;
}

async function original(root,o,skin) {
  const catalog = await json(root,originals+'index.json');
  const file = catalog.characterSets[o.body]?.[o.view==='map' ? 'world' : 'paperdoll'];
  const manifest = await json(root,originalPath(file));
  check(manifest.wearer===o.body);
  return o.view==='map' ? originalCycle(manifest,o,skin) : front(manifest,o,skin);
}

export async function itemStudioPreview(options) {
  const o={ direction:0,group:4,hue:0,...options };
  const ids = [o.classicAnimationId,o.originalsAnimationItemId,o.originalsPaperdollItemId,
    o.paperdollGumpId,o.paperdollMaleGumpId,o.paperdollFemaleGumpId];
  if (!['classic','originals'].includes(o.mode) || !['map','paperdoll','inventory'].includes(o.view)
      || !integer(o.artId) || !o.artId
      || ids.some(id => id!=null && !integer(id))
      || !integer(o.direction,4) || !integer(o.group,255) || !integer(o.hue)) return null;
  try {
    const root=await realpath(o.publicDir);
    if (o.view==='inventory') return await compose(root,await inventory(root,o));
    if (!HUMANOID_BODIES.has(o.body) ||
        !(WORN_LAYERS.includes(o.layer) || (o.layer===LAYER_BACKPACK && o.view==='paperdoll'))) return null;
    const skin=o.body>=666 ? 0x86db : 0x841c;
    if (o.view==='map' && o.costumeBody!=null) {
      if (!integer(o.costumeBody) || !(o.costumeHue===-1 || integer(o.costumeHue))) return null;
      if (!o.costumeBody) return {omission:'costume-base'};
      return await formPreview(root,o,skin,o);
    }
    const frames=await (o.mode==='classic' ? classic : original)(root,o,skin);
    if (frames?.omission) return frames;
    if (o.view==='paperdoll' && frames?.length && !frames[0][1].full) frames[0][1].partial ||= await partialHue(root,o);
    return frames?.length ? await compose(root,frames) : null;
  } catch {
    // An uninstalled atlas, invalid binding or absent action has no preview.
    return null;
  }
}

// Use the same binding, grip and clothing masks as the front-facing client.
// The asset manifest, never the request, supplies each file and crop.
async function fittedOutfit(root,body,skin,items,equipment) {
  const index=await json(root,originals+'index.json');
  const set=index.characterSets[body], id=paperdollBodyGump(body);
  const key=originalsOutfitKey(items.map(item=>item.itemId));
  const parts=new Map([[id,{gumpId:id}]]);
  for (const {layer,itemId} of items) parts.set('slot'+layer,{layer,itemId,gumpId:0});
  for (const file of new Set([set.paperdollOutfits?.[key],set.paperdoll].filter(Boolean))) {
    const fit=await json(root,originalPath(file));
    check(fit.wearer===body);
    const plates=characterPaperdollParts({},body,parts,fit,equipment);
    if (!plates) continue;
    const ordered=paperdollStack({characterPaperdoll:true,...plates},items);
    const base=fit.paperdolls[plates.visible.get(id).plateId];
    const row=[{ ...frontPlate(base),hue:skin }];
    for (const item of ordered) {
      const plate=fit.paperdolls[plates.visible.get('slot'+item.layer).plateId];
      const layer=frontPlate(plate);
      if (!layer.full) layer.partial ||= await partialHue(root,item);
      row.push({ ...layer,hue:item.hue,mix:fit.dyeMix,z:item.layer===LAYER_CLOAK?-1:1 });
    }
    return row;
  }
  return null;
}

async function nativeOutfit(root,o,gear,statics,missing) {
  const frames=await classic(root,o,o.skin), clips=new Map();
  let available=0;
  for (const [layer,item] of gear) {
    try {
      const strip=await classic(root,item,o.skin);
      if (strip.omission && strip.omission!=='gargoyle') continue;
      check(!strip.omission);
      const partial=await partialHue(root,item);
      for (const [,piece] of strip) piece.partial=partial;
      clips.set(layer,strip);
      available|=1<<layer;
    } catch (error) {
      if (!missing) throw error;
      missing.push(layer);
      gear.delete(layer);
    }
  }
  const map=o.view==='map';
  const facing=3+(o.mirrored ? -o.direction : o.direction);
  const order=map ? worldLayerOrder(facing,o.body,gear,statics) : portraitOrder(o.body,gear,statics,false);
  for (const layer of order) {
    if (!clips.has(layer)) continue;
    if (map && isLayerCovered({body:o.body,equipment:gear},layer,statics,available,false,'classic')) continue;
    const strip=clips.get(layer);
    for (let i=0;i<frames.length;i++) frames[i].push(strip[i][1]);
  }
  return frames;
}

function portraitOrder(body,gear,statics,fitted) {
  const alt=[0x000D,0x000F,0x0299,0x029A].includes(paperdollBodyGump(body));
  const order=paperdollLayerOrder(layer=>statics?.[gear.get(layer)?.itemId]?.animId|0,alt);
  if (fitted && gear.has(LAYER_LEGS) && gear.has(LAYER_SHOES)) {
    order.splice(order.indexOf(LAYER_SHOES),1);
    order.splice(order.indexOf(LAYER_LEGS)+1,0,LAYER_SHOES);
  }
  const apron=fitted && [0x153b,0x153d].includes(gear.get(LAYER_ROBE)?.itemId);
  return order.filter(layer=>{
    if (!gear.has(layer)) return false;
    if (!fitted && layer===1 && hidesPaperdollMainHand(gear.get(1),gear.get(2),statics)) return false;
    if (fitted && [LAYER_SHOES,LAYER_HAIR,LAYER_HELM].includes(layer)) return true;
    return !isLayerCovered({body,equipment:gear},layer,statics,apron?~(1<<LAYER_ROBE):-1);
  });
}

function formPreview(root,{mode,group,direction},skin,{costumeBody,costumeHue}) {
  return animationClip({publicDir:root,mode,body:costumeBody,costume:true,
    hue:costumeHue<0 ? skin : costumeHue,group,direction});
}

export function previewEquipment(equipment) {
  if (!Array.isArray(equipment) || equipment.length>WORN_LAYERS.length) return false;
  const layers=new Set();
  let hasForm=false;
  for (const piece of equipment) {
    if (!piece || !WORN_LAYERS.includes(piece.layer) || layers.has(piece.layer) || !piece.artId
        || !integer(piece.artId) || !integer(piece.hue ?? 0)
        || [piece.originalsPaperdollItemId,piece.paperdollGumpId,piece.paperdollMaleGumpId,piece.paperdollFemaleGumpId,
          piece.classicAnimationId,piece.originalsAnimationItemId].some(v=>v!=null && !integer(v))) return false;
    if (piece.costumeBody!=null) {
      if (hasForm || !piece.costumeBody || !integer(piece.costumeBody)
          || !(piece.costumeHue===-1 || integer(piece.costumeHue))) return false;
      hasForm=true;
    }
    layers.add(piece.layer);
  }
  return true;
}

// NPC Studio requires a complete match. The fitting room intentionally
// renders remaining slots and identifies missing bindings for the artist.
async function outfitPreview({publicDir,body,skin=0,mode,definition,equipment,view='paperdoll',group=4,direction=0,mirrored=false},room) {
  const fitted=mode==='originals';
  if ((!fitted && mode!=='classic') || !integer(body) || !body || !integer(skin)
      || !['paperdoll','map'].includes(view) || !integer(group,76) || !integer(direction,4)
      || !previewEquipment(equipment)) return null;
  const gear=new Map(),missing=room ? [] : null;
  const armed=equipment.some(piece=>piece.layer===LAYER_ONE_HANDED || piece.layer===LAYER_TWO_HANDED);
  const o={body,mode,view,group,direction,mirrored,skin,armed};
  for (const piece of equipment) {
    const alias=fitted && view==='paperdoll' && piece.originalsPaperdollItemId;
    gear.set(piece.layer,{ ...piece,...o,frame:null,itemId:alias || piece.artId });
  }
  try {
    const root=await realpath(publicDir);
    if (!HUMANOID_BODIES.has(body)) {
      return room || gear.size ? null : await animationClip({publicDir:root,mode,body,hue:skin,definition,still:true});
    }
    const form=room && view==='map' && equipment.find(piece=>piece.costumeBody);
    if (form) {
      const result=await formPreview(root,o,skin,form);
      return result ? {...result,missing:[]} : null;
    }
    const statics=(await json(root,'assets/tiledata.json')).statics;
    let frames;
    if (!fitted) frames=await nativeOutfit(root,o,gear,statics,missing);
    else if (view==='map') frames=await fittedMotion(root,o,gear,missing);
    else {
      if (room && gear.size) {
        const index=await json(root,originals+'index.json');
        const fit=await json(root,originalPath(index.characterSets[body].paperdoll));
        for (const [layer,item] of gear) {
          if (!layerBinding(fit,layer,item.itemId)) {
            missing.push(layer);
            gear.delete(layer);
          }
        }
      }
      const items=portraitOrder(body,gear,statics,true).map(layer=>gear.get(layer));
      const frame=await fittedOutfit(root,body,skin,items,gear);
      if (!frame) return null;
      frames=[frame];
    }
    const result=await compose(root,frames);
    if (result && room) result.missing=missing;
    return result;
  } catch {
    return null;
  }
}

export function dressingRoomPreview(options) {
  return outfitPreview(options,true);
}

export function npcStudioPreview(options) {
  return outfitPreview({...options,view:'paperdoll'},false);
}
