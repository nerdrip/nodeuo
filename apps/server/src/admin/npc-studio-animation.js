// The studio and the read-only body explorer use the same physical groups.
// Resolve files from the installation on the server. No path is accepted from a client.
import { realpath } from 'node:fs/promises';
import { animationAction, animationBank, LEGACY_BODY_FALLBACK } from '@uo/protocol/animation';
import { idleAction } from '../../../client/src/assets/mobile-atlas.js';
import { HIGH_GROUP, LOW_GROUP, PEOPLE_GROUP, UOP_HIGH_GROUP } from '../../../client/src/shared/animation-groups.js';
import { HUMANOID_BODIES } from '../../../client/src/shared/bodies.js';
import { parseOriginalCreatureAnimation, originalCreatureDefinitionKey } from '../../../client/src/assets/originals-creature-animations.js';
import { previewJson, nativeBank, classicCrop, compose, characterTracks, fittedMotion, integer } from './studio-preview-assets.js';

const originalCache = new WeakMap();
async function sources(publicDir) {
  const root=await realpath(publicDir);
  const optional=file=>previewJson(root,file).catch(()=>null);
  const [atlas,pack,local]=await Promise.all([
    optional('assets/mobiles-atlas-index.json').then(index=>index ?? optional('assets/mobiles-atlas.json')),
    optional('custom/nodeuo-originals/index.json'),
    optional('assets/asset-overrides.json'),
  ]);
  const originals=pack?.creatureAnimations;
  if (originals && typeof originals==='object' && !originalCache.has(originals)) {
    const variants=new Map();
    for (const [id,row] of Object.entries(originals)) {
      if (!row?.variantOf) continue;
      const key=originalCreatureDefinitionKey(row.variantOf.body,row.variantOf.definitionId);
      if (key) variants.set(key,Number(id));
    }
    originalCache.set(originals,{ variants, parsed:new Map() });
  }
  return {root,atlas,originals,characters:pack?.characterSets,custom:local?.animation};
}

// Index the actual body numbers, including mobs supplied only by the optional
// pack and custom uploads. Never parse every Classic atlas page for a list.
export async function animationBodies(publicDir) {
  const {atlas,originals,characters,custom}=await sources(publicDir);
  const native=new Set([
    ...Object.keys(atlas?.bodies ?? {}).map(Number),
    ...Object.values(atlas?.shards ?? {}).flatMap(row=>row.bodyIds ?? []),
  ]);
  const ids=new Set([...native,...[originals,characters,custom].flatMap(rows=>Object.keys(rows ?? {}).map(Number))]);
  return [...ids].filter(id=>id && integer(id)).sort((a,b)=>a-b).map(body=>({
    body,classic:native.has(body),custom:!!custom?.[body],originals:!!(originals?.[body] || characters?.[body]),
    name:custom?.[body]?.name || originals?.[body]?.name, type:custom?.[body]?.type || originals?.[body]?.type || atlas?.mobTypes?.[body]?.type,
  }));
}

async function sourceBank(source,body,definition,mode) {
  const {root,atlas,originals,custom}=source;
  if (mode==='classic' && atlas) {
    let entry=await nativeBank(root,atlas,body);
    if (!entry.bank && LEGACY_BODY_FALLBACK[body]) entry=await nativeBank(root,atlas,LEGACY_BODY_FALLBACK[body]);
    if (entry.bank) return {...entry,info:atlas.mobTypes?.[entry.resolved] ?? atlas.mobTypes?.[body] ?? entry.bank};
  }
  if (mode==='custom' && custom?.[body]) return {resolved:body,bank:custom[body],info:custom[body]};
  if (mode!=='originals') return null;
  if (HUMANOID_BODIES.has(body) && source.characters?.[body]) {
    const look=(await characterTracks(root,body))?.find(row=>!row.required.length);
    if (look) {
      const actions=Object.fromEntries(Array.from(look.body,([group,dirs])=>[group,{dirs}]));
      return {resolved:body,bank:{actions},info:{type:'HUMAN'},layered:true};
    }
  }
  const cache=originalCache.get(originals);
  if (!cache) return null;
  const variant=cache.variants.get(originalCreatureDefinitionKey(body,definition));
  for (const resolved of [variant,body]) {
    if (!originals[resolved]) continue;
    if (!cache.parsed.has(resolved)) {
      cache.parsed.set(resolved,parseOriginalCreatureAnimation(resolved,originals[resolved]));
      if (cache.parsed.size>24) cache.parsed.delete(cache.parsed.keys().next().value);
    }
    const bank=cache.parsed.get(resolved);
    if (bank) return {resolved,bank,info:bank};
  }
  return null;
}

function describe({resolved,bank,info}) {
  const actions=[];
  for (const [key,entry] of Object.entries(bank.actions ?? {})) {
    if (!integer(+key,255)) continue;
    const directions={};
    for (const [d,frames] of Object.entries(entry?.dirs ?? {})) {
      if (integer(+d,7) && Array.isArray(frames) && frames.some(Boolean)) directions[d]=frames.length;
    }
    if (Object.keys(directions).length) actions.push({group:+key,directions});
  }
  if (!actions.length) return null;
  const idle=animationAction(bank,idleAction(resolved,info));
  return {resolved,name:info?.name,family:animationBank(resolved,info),actions,
    idle:actions.some(a=>a.group===idle) ? idle : actions[0].group};
}

export async function animationOptions(publicDir,body,definition) {
  if (!integer(body) || !body) return {error:'Choose a body from 1 to 65535.'};
  const source=await sources(publicDir);
  const result={};
  for (const mode of ['classic','originals','custom']) {
    const entry=await sourceBank(source,body,definition,mode).catch(()=>null);
    const description=entry && describe(entry);
    if (description) result[mode]=description;
  }
  return result;
}

function stripPieces(source,mode,rows,hue) {
  const coord=(r,k)=>k==='w' ? r.w ?? r.width : r.h ?? r.height;
  const max=f=>Math.max(...rows.map(f));
  const width=max(r=>r.cx)+max(r=>coord(r,'w')-r.cx);
  const height=max(r=>-r.cy)+max(r=>coord(r,'h')+r.cy);
  const scale=Math.min(mode==='originals'?4:1,1460/width,1460/height,7900/rows.length/width,
    Math.sqrt(7400000/(width*height*rows.length)));
  if (!(scale>0 && Number.isFinite(scale))) throw Error('Invalid frame extents');
  return rows.map(row=>{
    const dye={hue,partial:!!(hue&0x4000)};
    if (mode==='classic') return [{...classicCrop(source.atlas,row,'mobiles'),cx:row.cx,cy:row.cy+row.h,scale,...dye}];
    if (mode==='custom' && !/^overrides\/[\w-]+\.png$/.test(row.file)) throw Error('Invalid custom frame');
    const file=mode==='custom' ? 'assets/'+row.file : row.customFile.slice(1);
    const sample={width:Math.max(1,Math.round(coord(row,'w')*scale)),height:Math.max(1,Math.round(coord(row,'h')*scale))};
    return [{file,sample,cx:row.cx*scale,cy:(row.cy+coord(row,'h'))*scale,...dye}];
  });
}

const groups={high:HIGH_GROUP,low:LOW_GROUP,people:PEOPLE_GROUP,uop:UOP_HIGH_GROUP};
const gestures=new Map(Object.entries(PEOPLE_GROUP).map(([key,id])=>[id,key]));

// Item Studio's motion control uses human groups. A costume changes the
// whole body, so group 2 (running) must never be played as a monster death.
function costumeAction({bank,resolved,info},group,direction) {
  const table=groups[animationBank(resolved,info)];
  const label=gestures.get(group);
  const candidates=[table[label]];
  if (label==='run') candidates.push(table.walk);
  if (table===UOP_HIGH_GROUP) candidates.push(HIGH_GROUP[label]);
  if (label?.startsWith('attack')) candidates.push(table.attack);
  if (label==='castArea') candidates.push(table.cast);
  for (const id of candidates) {
    if (id==null) continue;
    const action=animationAction(bank,id);
    if (bank.actions?.[action]?.dirs?.[direction]?.some(Boolean)) return action;
  }
  return null;
}

export async function animationClip({publicDir,body,definition,mode,group,direction,hue=0,still=false,costume=false}) {
  if (!integer(body) || !body || !integer(hue) || (!still && (!integer(group,255) || !integer(direction,7)))) return null;
  try {
    const source=await sources(publicDir);
    if (still && mode==='classic' && source.custom?.[body]) mode='custom';
    const entry=await sourceBank(source,body,definition,mode);
    if (!entry) return null;
    if (costume) {
      group=costumeAction(entry,group,direction);
      if (group==null) return null;
    }
    if (still) {
      const options=describe(entry);
      group=options.idle;
      direction=Number(Object.keys(options.actions.find(a=>a.group===group).directions)[0]);
    }
    if (entry.layered) {
      const cycle=await fittedMotion(source.root,{body,skin:hue,group,direction},new Map(),[]);
      return await compose(source.root,still?cycle.slice(0,1):cycle);
    }
    const {bank}=entry;
    const frames=bank.actions?.[group]?.dirs?.[direction];
    if (!Array.isArray(frames) || !frames.length || frames.length>256) return null;
    let last=frames.find(Boolean);
    if (!last) return null;
    // Keep sparse native clips in time by holding a visible neighbour.
    const rows=still?[last]:frames.map(frame=>last=frame || last);
    if (mode==='originals' && hue===bank.authoredHue) hue=0;
    const alias=source.atlas?.aliases?.[body];
    if (mode==='classic' && entry.resolved!==body && integer(alias?.hue)) hue=alias.hue;
    return await compose(source.root,stripPieces(source,mode,rows,hue));
  } catch {
    // The operator may have removed the pack or the selected frame since listing it.
    return null;
  }
}
