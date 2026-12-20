// Read-only item and NPC previews. Items and bodies retain separate
// origins and dyes until the final composite. All animation banks use the
// five unmirrored directions (front = 0), with one common foot pivot.
import { readFile, realpath, stat } from 'node:fs/promises';
import path from 'node:path';
import { animationAction } from '@uo/protocol/animation';
import { equipmentAnimationBody, equipmentPaperdollGump, resolveEquipmentConversion } from '../../../client/src/assets/equipment-art.js';
import { resolvedMobileBody } from '../../../client/src/assets/mobile-atlas.js';
import { originalArtShardKey, originalsOutfitKey, validOriginalArtShardPath } from '../../../client/src/assets/original-art-index.js';
import { parseCharacterSet, sampleCharacterPose } from '../../../client/src/assets/originals-character-pose.js';
import { animationItemId } from '../../../client/src/assets/equipment-presentation.js';
import { characterPaperdollParts, paperdollStack, layerBinding } from '../../../client/src/assets/originals-paperdoll-parts.js';
import { isLayerCovered, worldLayerOrder } from '../../../client/src/renderer/mobile-layer-order.js';
import { hidesPaperdollMainHand } from '../../../client/src/ui/gumps/paperdoll-hand-layers.js';
import { HUMANOID_BODIES, paperdollBodyGump } from '../../../client/src/shared/bodies.js';
import { LAYER_BACKPACK, LAYER_CLOAK, LAYER_HAIR, LAYER_HELM, LAYER_LEGS, LAYER_ROBE,
  LAYER_SHOES, WORN_LAYERS, paperdollLayerOrder } from '../../../client/src/shared/layers.js';
import { LAND_COUNT, staticArtEntry, staticFlags } from '../../../client/src/shared/tiledata.js';
import { FLAG_PARTIAL_HUE } from '../../../client/src/shared/tiledata-flags.js';
import { animationBodySnapshot, animationFramePng } from './animation-catalog.js';
import sharp from './safe-sharp.js';

const originals = 'custom/nodeuo-originals/';
const transparent = { r:0, g:0, b:0, alpha:0 };
const integer = (v, max=65535) => Number.isInteger(v) && v>=0 && v<=max;
const png = file => sharp(file, { limitInputPixels:8192*8192 }).ensureAlpha();
const raw = (width,height) => ({ width,height,channels:4 });
function check(condition) {
  if (!condition) throw new Error('Invalid item preview resource');
}

// Cache parsed metadata and small crops, never entire decompressed pages.
// A replaced manifest or re-extracted atlas invalidates its own entries.
function cache(limit) {
  const values = new Map();
  let total = 0;
  return {
    get(key) {
      const row = values.get(key);
      if (row) { values.delete(key); values.set(key,row); }
      return row?.value;
    },
    set(key,value,bytes) {
      total += bytes - (values.get(key)?.bytes ?? 0);
      values.set(key,{value,bytes});
      while (total>limit || values.size>512) {
        const first = values.keys().next().value;
        total -= values.get(first).bytes;
        values.delete(first);
      }
    },
  };
}
const metadata = cache(48*1024*1024), crops = cache(20*1024*1024);

async function resource(root, name, ext) {
  check(typeof name==='string' && name.endsWith(ext) && /^(?:assets|custom\/nodeuo-originals)\/(?:[a-z0-9_-]+\/)*[a-z0-9_.-]+$/i.test(name));
  const file = await realpath(path.join(root,name));
  const relative = path.relative(root,file);
  check(!relative.startsWith('..') && !path.isAbsolute(relative) && file.endsWith(ext));
  const info = await stat(file);
  check(info.isFile() && info.size<=96*1024*1024);
  return { file, bytes:info.size, key:file+'@'+info.mtimeMs+':'+info.size };
}
async function json(root,name) {
  const { file,bytes,key } = await resource(root,name,'.json');
  const cached = metadata.get(key);
  if (cached) return cached;
  const index = name===originals+'index.json';
  const value = readFile(file,'utf8').then(text => {
    const data = JSON.parse(text);
    return index ? { characterSets:data.characterSets,shards:data.shards } : data;
  });
  metadata.set(key,value,index ? Math.min(bytes,1024*1024) : bytes);
  return value;
}
function originalPath(file) {
  check(typeof file==='string');
  if (file.startsWith('art/')) file = '/'+originals+file;
  check(file.startsWith('/'+originals));
  return file.slice(1);
}

function classicCrop(atlas, row, kind) {
  check(row && integer(row.page));
  const suffix = String(row.page).padStart(kind==='mobiles' ? 2 : 3,'0');
  const page = atlas.pages?.[row.page]?.file ?? kind+'-atlas-'+suffix+'.png';
  return { file:'assets/'+page, rect:{ left:row.u,top:row.v,width:row.w,height:row.h } };
}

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
  return [[{ file:originalPath(entry.file),hue,partial }]];
}

async function nativeBank(root,atlas,id) {
  const entries = {};
  async function load(n) {
    if (!integer(n)) return;
    if (atlas.bodies?.[n]) entries[n] = atlas.bodies[n];
    else if (atlas.shards) {
      const shard = atlas.shards[Math.floor(n/atlas.shardSize)];
      if (shard?.file) entries[n] = (await json(root,'assets/'+shard.file)).bodies[n];
    }
  }
  await load(id);
  const alias = atlas.aliases?.[id];
  await load(alias?.body ?? alias?.trueBody);
  return entries[resolvedMobileBody({ ...atlas,bodies:entries },id)];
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
  const body = await frames(o.body);
  if (!o.artId) return cycle(o,body,i=>[{ ...piece(body[i],skin),partial:true }]);
  const conversion = resolveEquipmentConversion(atlas,tiledata,'classic',o.body,o.artId,o.classicAnimationId);
  const id = o.classicAnimationId ? conversion?.animBody ?? o.classicAnimationId
    : equipmentAnimationBody(manager,o.artId,conversion,o.body);
  check(id && id!==0xffff);
  async function frames(n) {
    const bank = await nativeBank(root,atlas,n);
    return bank?.actions?.[animationAction(bank,o.group)]?.dirs?.[o.direction];
  }
  const worn = await frames(id);
  check(worn?.length);
  function piece(row,hue) {
    return { ...classicCrop(atlas,row,'mobiles'),cx:row.cx,cy:row.cy+row.h,hue };
  }
  return cycle(o,body,(i,n) => [
    { ...piece(body[i],skin),partial:true },
    piece(worn[Math.floor(i*worn.length/n)],o.hue || conversion?.hue),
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

// Extract all frames on the same page in a single PNG decode. Keep page
// memory local to this pass, including when a strip crosses an atlas edge.
function tightPlate({data,width,height}) {
  let left=width,top=height,right=-1,bottom=-1;
  for (let y=0;y<height;y++) for (let x=0;x<width;x++) {
    if (!data[4*(y*width+x)+3]) continue;
    if (left>x) left=x;
    if (top>y) top=y;
    if (right<x) right=x;
    bottom=y;
  }
  if (right<left) return {data:Buffer.alloc(4),width:1,height:1};
  const w=right-left+1,h=bottom-top+1,pixels=Buffer.alloc(w*h*4);
  for (let y=0;y<h;y++) {
    const start=4*((top+y)*width+left);
    data.copy(pixels,4*y*w,start,start+4*w);
  }
  return {data:pixels,width:w,height:h,left,top};
}

async function readCrops(root,items) {
  const groups = new Map();
  let area = 0;
  for (const piece of items) {
    if (piece.rect) area+=piece.rect.width*piece.rect.height;
    check(area<=8192*1024);
    if (!groups.has(piece.file)) groups.set(piece.file,[]);
    groups.get(piece.file).push(piece);
  }
  for (const [file,group] of groups) {
    const source = await resource(root,file,'.png');
    const pending = new Map();
    for (const piece of group) {
      const key = source.key+JSON.stringify(piece.rect)+(piece.full===undefined?'':'#plate');
      piece.image = crops.get(key);
      if (piece.image) continue;
      if (!pending.has(key)) pending.set(key,[]);
      pending.get(key).push(piece);
    }
    if (!pending.size) continue;
    const pipeline = png(source.file);
    const { width,height,format } = await pipeline.metadata();
    check(format==='png' && width<=8192 && height<=8192);
    let left=width, top=height, right=0, bottom=0;
    for (const [piece] of pending.values()) {
      piece.rect ??= { left:0,top:0,width,height };
      const r = piece.rect;
      check(integer(r.left) && integer(r.top) && integer(r.width,1536) && integer(r.height,file==='assets/hues.png' ? 8192 : 1536)
        && r.width>0 && r.height>0 && r.left+r.width<=width && r.top+r.height<=height);
      left=Math.min(left,r.left);
      top=Math.min(top,r.top);
      right=Math.max(right,r.left+r.width);
      bottom=Math.max(bottom,r.top+r.height);
    }
    const span=right-left;
    const data = await pipeline.extract({ left,top,width:span,height:bottom-top }).toColourspace('srgb').raw().toBuffer();
    for (const [key,pieces] of pending) {
      const r=pieces[0].rect;
      const pixels=Buffer.alloc(r.width*r.height*4);
      for (let j=0;j<r.height;j++) {
        const pos=((j+r.top-top)*span+r.left-left)*4;
        data.copy(pixels,j*r.width*4,pos,pos+r.width*4);
      }
      let image={ data:pixels,width:r.width,height:r.height };
      // Full-size portrait plates are mostly transparent. Keep their true
      // offsets but charge the layer budget only for the occupied rectangle.
      if (pieces[0].full!==undefined) image=tightPlate(image);
      crops.set(key,image,image.data.length);
      for (const piece of pieces) piece.image=image;
    }
  }
}

function dye(piece,palette) {
  const { hue,partial,mix=1,image }=piece;
  const row=(hue&0x3fff)-1;
  if (!palette || row<0 || row>=palette.height) return image.data;
  const data=Buffer.from(image.data);
  for (let i=0;i<data.length;i+=4) {
    if (data[i+3]<13) continue;
    const r=data[i],g=data[i+1],b=data[i+2];
    if (partial && Math.max(r,g,b)-Math.min(r,g,b)>10) continue;
    const j=4*(row*palette.width+Math.round((r+g+b)*31/765));
    for (let k=0;k<3;k++) data[i+k]=Math.round(data[i+k]*(1-mix)+palette.data[j+k]*mix);
  }
  return data;
}

async function place(piece,palette) {
  const { image,scale=1,sx=1,sy=1,turn=0,cx=0,cy=0,x=0,y=0,z=0 }=piece;
  const w=Math.round(image.width*scale*Math.abs(sx)),h=Math.round(image.height*scale*sy);
  check(integer(w,1536) && integer(h,1536) && w && h && Number.isFinite(turn) && Math.abs(turn)<=180);
  let input=dye(piece,palette),width=image.width,height=image.height;
  if (turn || sx<0 || w!==width || h!==height) {
    const result=await sharp(input,{ raw:raw(width,height) }).flop(sx<0).resize(w,h,{ fit:'fill' })
      .rotate(turn,{ background:transparent }).raw().toBuffer({ resolveWithObject:true });
    input=result.data;
    width=result.info.width;
    height=result.info.height;
  }
  const angle=turn*Math.PI/180, cos=Math.cos(angle), sin=Math.sin(angle);
  const u=(image.width/2-cx)*scale*sx, v=(image.height/2-cy)*scale*sy;
  const left=Math.round(x+u*cos-v*sin-width/2)+(image.left??0),top=Math.round(y+u*sin+v*cos-height/2)+(image.top??0);
  return { input,raw:raw(width,height),left,top,z };
}

async function compose(root,frames) {
  const pieces=frames.flat();
  const palette={ file:'assets/hues.png' };
  try { await readCrops(root,[palette]); }
  catch (error) { if (error.code!=='ENOENT') throw error; }
  await readCrops(root,pieces);
  const rows=[];
  let left=Infinity,top=Infinity,right=-Infinity,bottom=-Infinity,area=0;
  for (const frame of frames) {
    const row=[];
    for (const piece of frame) {
      const item=await place(piece,palette.image);
      area+=item.raw.width*item.raw.height;
      check(area<=8192*1024);
      left=Math.min(left,item.left);
      top=Math.min(top,item.top);
      right=Math.max(right,item.left+item.raw.width);
      bottom=Math.max(bottom,item.top+item.raw.height);
      row.push(item);
    }
    rows.push(row.sort((a,b)=>a.z-b.z));
  }
  const w=right-left,h=bottom-top;
  check(integer(w,1536) && integer(h,1536) && w*frames.length<=8192 && w*h*frames.length<=8192*1024);
  const layers=rows.flatMap((row,i)=>row.map(part=>({
    input:part.input,raw:part.raw,left:i*w+part.left-left,top:part.top-top,
  })));
  const pixels=await sharp({ create:{ ...raw(w*frames.length,h),background:transparent } })
    .composite(layers).raw().toBuffer();
  // Union of visible extents over the whole cycle. Recentring individual
  // frames would cancel movement and cause the pivot to jitter.
  let x0=w,x1=-1,y0=h,y1=-1;
  for (let y=0;y<h;y++) for (let x=0;x<w*frames.length;x++) {
    if (pixels[4*(y*w*frames.length+x)+3]<24) continue;
    x0=Math.min(x0,x%w);
    x1=Math.max(x1,x%w);
    y0=Math.min(y0,y);
    y1=Math.max(y1,y);
  }
  if (x1<x0) return null;
  const width=x1-x0+1,height=y1-y0+1;
  const strip=Buffer.alloc(width*height*frames.length*4);
  for(let y=0;y<height;y++) for(let i=0;i<frames.length;i++) {
    const pos=4*((y+y0)*w*frames.length+i*w+x0);
    pixels.copy(strip,4*(y*frames.length+i)*width,pos,pos+width*4);
  }
  const result=await sharp(strip,{raw:raw(width*frames.length,height)}).png().toBuffer();
  return { png:result,frames:frames.length };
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
    const frames=await (o.mode==='classic' ? classic : original)(root,o,skin);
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

// Animals and monsters have no paperdoll. Dye their actual idle frame, using
// the same alias, custom animation and missing-group fallback as the picker.
async function creaturePreview(root,body,hue) {
  const {resolvedActions,actions}=animationBodySnapshot(body);
  const idle=resolvedActions?.idle ?? actions[0]?.action;
  const direction=actions.find(row=>row.action===idle)?.directions.find(row=>row.frames)?.direction;
  if (direction==null) return null;
  const frame=await animationFramePng(body,idle,direction,0);
  if (!frame || !hue) return frame && {png:frame,frames:1};
  const palette={file:'assets/hues.png'};
  await readCrops(root,[palette]);
  const {data,info}=await png(frame).toColourspace('srgb').raw().toBuffer({resolveWithObject:true});
  const pixels=dye({image:{data},hue,partial:!!(hue&0x4000)},palette.image);
  const tinted=await sharp(pixels,{raw:raw(info.width,info.height)}).png().toBuffer();
  return {png:tinted,frames:1};
}

// Sample the same compiled tracks and grip/coverage decisions as the client.
// Caching by the parsed manifest lets a replaced pack expire with its metadata.
const poses=new WeakMap();
async function fittedMotion(root,o,gear,missing) {
  const index=await json(root,originals+'index.json');
  const data=await json(root,originalPath(index.characterSets[o.body]?.world));
  if (!poses.has(data)) poses.set(data,parseCharacterSet(data,o.body));
  const looks=poses.get(data);
  check(looks);
  for (const [layer,item] of gear) {
    if (!looks.some(fit=>{
      const choices=fit.slots.get(layer);
      return fit.ignored.has(layer) || choices?.has(animationItemId(item,'originals',choices));
    })) {
      missing.push(layer);
      gear.delete(layer);
    }
  }
  const sample=i=>sampleCharacterPose(looks,gear,o.group,o.direction,i);
  const first=sample(0);
  check(first && integer(first.count,32));
  return Array.from({length:first.count},(_,i)=>{
    const pose=i ? sample(i) : first;
    return pose.order.map(layer=>{
      const p=layer ? pose.layers.get(layer) : pose.body;
      const {scale,file}=p.atlas;
      const hue=layer ? gear.get(p.sourceLayer ?? layer).hue : o.skin;
      return {
        file:originalPath(file),rect:{left:p.rect.x,top:p.rect.y,width:p.rect.w,height:p.rect.h},
        scale:3/scale,cx:p.cx*scale,cy:(p.cy+p.h)*scale,sx:p.transform?.sx,sy:p.transform?.sy,
        turn:Math.round((p.transform?.angle ?? 0)*180/Math.PI),z:p.z,mix:p.mix,
        hue:p.dye==='none' ? 0 : hue,partial:['skin','partial'].includes(p.dye),
      };
    });
  });
}

async function nativeOutfit(root,o,gear,statics,missing) {
  const frames=await classic(root,o,o.skin), clips=new Map();
  let available=0;
  for (const [layer,item] of gear) {
    try {
      const strip=await classic(root,item,o.skin);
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

export function previewEquipment(equipment) {
  if (!Array.isArray(equipment) || equipment.length>WORN_LAYERS.length) return false;
  const layers=new Set();
  for (const piece of equipment) {
    if (!piece || !WORN_LAYERS.includes(piece.layer) || layers.has(piece.layer) || !piece.artId
        || !integer(piece.artId) || !integer(piece.hue ?? 0)
        || [piece.originalsPaperdollItemId,piece.paperdollGumpId,piece.paperdollMaleGumpId,piece.paperdollFemaleGumpId,
          piece.classicAnimationId,piece.originalsAnimationItemId].some(v=>v!=null && !integer(v))) return false;
    layers.add(piece.layer);
  }
  return true;
}

// NPC Studio requires a complete match. The fitting room intentionally
// renders remaining slots and identifies missing bindings for the artist.
async function outfitPreview({publicDir,body,skin=0,mode,equipment,view='paperdoll',group=4,direction=0,mirrored=false},room) {
  const fitted=mode==='originals';
  if ((!fitted && mode!=='classic') || !integer(body) || !body || !integer(skin)
      || !['paperdoll','map'].includes(view) || !integer(group,76) || !integer(direction,4)
      || !previewEquipment(equipment)) return null;
  const gear=new Map(),missing=room ? [] : null;
  const o={body,mode,view,group,direction,mirrored,skin};
  for (const piece of equipment) {
    const alias=fitted && view==='paperdoll' && piece.originalsPaperdollItemId;
    gear.set(piece.layer,{ ...piece,...o,frame:null,itemId:alias || piece.artId });
  }
  try {
    const root=await realpath(publicDir);
    if (!HUMANOID_BODIES.has(body)) return room || fitted || gear.size ? null : await creaturePreview(root,body,skin);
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
