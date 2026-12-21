// Shared, bounded image loading and strip composition for the character and item editors.
import { readFile, realpath, stat } from 'node:fs/promises';
import path from 'node:path';
import { resolvedMobileBody } from '../../../client/src/assets/mobile-atlas.js';
import { originalsRevision } from '../../../client/src/assets/original-art-index.js';
import { parseCharacterSet, sampleCharacterPose } from '../../../client/src/assets/originals-character-pose.js';
import { animationItemId } from '../../../client/src/assets/equipment-presentation.js';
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
let pack;

async function resource(root, name, ext) {
  check(typeof name==='string' && name.endsWith(ext) && /^(?:assets|custom\/nodeuo-originals)\/(?:[a-z0-9_-]+\/)*[a-z0-9_.-]+$/i.test(name));
  const file = await realpath(path.join(root,name));
  const relative = path.relative(root,file);
  check(!relative.startsWith('..') && !path.isAbsolute(relative) && file.endsWith(ext));
  const info = await stat(file);
  check(info.isFile() && info.size<=96*1024*1024);
  return { file, bytes:info.size, key:file+'@'+info.mtimeMs+':'+info.size };
}
export async function previewJson(root,name) {
  const { file,bytes,key } = await resource(root,name,'.json');
  const index = name===originals+'index.json';
  if (index && pack?.key===key) return pack.value;
  const cached = metadata.get(key);
  if (cached) return cached;
  const value = readFile(file,'utf8').then(text => {
    const data = JSON.parse(text);
    return index ? { characterSets:data.characterSets,shards:data.shards,
      creatureAnimations:originalsRevision(data) ? data.creatureAnimations : undefined } : data;
  });
  // Keep one current pack. Alternating between creatures and outfits must
  // not repeatedly evict and parse the large animation index.
  if (index) pack={key,value};
  else metadata.set(key,value,bytes);
  return value;
}
const json=previewJson;
function originalPath(file) {
  check(typeof file==='string');
  if (file.startsWith('art/')) file = '/'+originals+file;
  check(file.startsWith('/'+originals));
  return file.slice(1);
}

export function classicCrop(atlas, row, kind) {
  check(row && integer(row.page));
  const suffix = String(row.page).padStart(kind==='mobiles' ? 2 : 3,'0');
  const page = atlas.pages?.[row.page]?.file ?? kind+'-atlas-'+suffix+'.png';
  return { file:'assets/'+page, rect:{ left:row.u,top:row.v,width:row.w,height:row.h } };
}

export async function nativeBank(root,atlas,id) {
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
  const resolved=resolvedMobileBody({ ...atlas,bodies:entries },id);
  return {resolved,bank:entries[resolved]};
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
      const key = source.key+JSON.stringify(piece.rect)+(piece.full===undefined?'':'#plate')+
        (piece.sample ? '#'+piece.sample.width+'x'+piece.sample.height : '')+
        (piece.fitInventory ? '#inventory' : '');
      piece.image = crops.get(key);
      if (piece.image) continue;
      if (!pending.has(key)) pending.set(key,[]);
      pending.get(key).push(piece);
    }
    if (!pending.size) continue;
    const pipeline = png(source.file);
    const { width,height,format } = await pipeline.metadata();
    check(format==='png' && width<=8192 && height<=8192);
    let sample=group[0].sample;
    // An inventory icon is a standalone PNG. Four-times-scale sails can
    // exceed the strip limit. Fit the actual image before caching or dyeing.
    if (group[0].fitInventory && Math.max(width,height)>1536) {
      const ratio=1536/Math.max(width,height);
      sample={width:Math.max(1,Math.round(width*ratio)),height:Math.max(1,Math.round(height*ratio))};
    }
    if (sample) {
      // Decode large originals at the bounded strip resolution.
      check(integer(sample.width,1536) && integer(sample.height,1536) && sample.width && sample.height);
      const data=await pipeline.resize(sample.width,sample.height,{fit:'fill'}).toColourspace('srgb').raw().toBuffer();
      const image={...sample,data};
      for (const [key,pieces] of pending) {
        crops.set(key,image,data.length);
        for (const piece of pieces) piece.image=image;
      }
      continue;
    }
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

export async function compose(root,frames) {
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

// Sample the same compiled tracks and grip/coverage decisions as the client.
// Caching by the parsed manifest lets a replaced pack expire with its metadata.
const poses=new WeakMap();
export async function characterTracks(root,body) {
  const index=await json(root,originals+'index.json');
  const data=await json(root,originalPath(index.characterSets[body]?.world));
  if (!poses.has(data)) poses.set(data,parseCharacterSet(data,body));
  return poses.get(data);
}
async function fittedMotion(root,o,gear,missing) {
  const looks=await characterTracks(root,o.body);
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

export { originals, check, integer, originalPath, fittedMotion };
