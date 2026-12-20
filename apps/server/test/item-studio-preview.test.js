import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from '../src/admin/safe-sharp.js';
import { dressingRoomPreview, itemStudioPreview, npcStudioPreview } from '../src/admin/item-studio-preview.js';

// Artificial crops give exact pixel expectations even on a clean checkout
// where neither of the private game data sets is installed.
const blue=[15,35,180,255],red=[211,23,10,255],green=[13,218,49,255];
const source = '/custom/nodeuo-originals/';
let publicDir;
function json(file,data) { return writeFile(join(publicDir,file),JSON.stringify(data)); }
async function image(file,width,height,pixel) {
  const data = Buffer.alloc(width*height*4);
  for (let y=0;y<height;y++) for (let x=0;x<width;x++) data.set(pixel(x,y),4*(width*y+x));
  await sharp(data,{raw:{width,height,channels:4}}).png().toFile(join(publicDir,file));
}
function preview(options) {
  return itemStudioPreview({ publicDir,mode:'classic',view:'map',body:400,artId:111,layer:5,...options });
}
async function pixels(result) {
  expect(result.png).toBeInstanceOf(Buffer);
  const {data,info:{width,height}}=await sharp(result.png).ensureAlpha().raw().toBuffer({resolveWithObject:true});
  const get=(x,y)=>Array.from(data.subarray((y*width+x)*4,(y*width+x)*4+4));
  return {width,height,get};
}

beforeAll(async () => {
  publicDir=await mkdtemp(join(tmpdir(),'nodeuo-preview-'));
  for (const dir of ['assets',source+'characters',source+'fits',source+'art/characters',source+'manifests']) {
    await mkdir(join(publicDir,dir),{recursive:true});
  }
  const sample=x=>x<4 ? blue : x<6 ? red : green;
  await image('assets/mobile.png',8,4,sample);
  await image('assets/static-atlas-000.png',8,4,sample);
  await image('assets/gump-atlas-000.png',8,4,sample);
  await image('assets/hues.png',32,1,()=>green);
  const rect=(u,w=1,h=1)=>({page:0,u,v:0,w,h,cx:0,cy:0});
  const body=rect(0,4,4);
  const bank=frames=>({actions:{4:{dirs:{0:frames}}}});
  await json('assets/tiledata.json',{statics:{111:{layer:5,animId:434},112:{layer:5,animId:434,flags:0x40000}}});
  await json('assets/mobiles-atlas-index.json',{
    shardSize:100,shards:{4:{file:'shard.json'}},pages:[{file:'mobile.png'}],
    equipConv:{400:{438:{animBody:440}}},
  });
  await json('assets/shard.json',{bodies:{
    400:bank([body,body]),434:bank([{...rect(4),cy:2}]),440:bank([rect(6)]),
  }});
  await json('assets/gump-atlas.json',{tiles:{12:body,13:body,50434:rect(4),60434:rect(6)}});
  await json('assets/static-atlas.json',{tiles:{111:rect(6),0x406f:rect(4)}});
  await image(source+'art/characters/base.png',4,4,()=>blue);
  await image(source+'art/characters/crop.png',8,4,sample);
  await image(source+'art/characters/front.png',4,4,(x,y)=>x===1 && y===1 ? red : [0,0,0,0]);
  const spec={ world:source+'characters/world.json',paperdoll:source+'fits/doll.json' };
  const shard=source+'manifests/static-40-0123456789abcdef.json';
  await json(source+'index.json',{characterSets:{400:spec},shards:{'static/40':{file:shard}}});
  await json(shard,{key:'static/40',replacements:{
    'gfxv2/ai4x/hd/static/406f.png':{file:source+'art/characters/base.png',dyeMode:'full'},
  }});
  const file=key=>source+'art/characters/'+key+'.png';
  await json(spec.paperdoll,{wearer:400,registration:'front',itemOverrides:{222:{gumpId:501}},layerOverrides:{5:{222:{gumpId:502}}},
    paperdolls:{12:{file:file('base'),dyeMode:'skin'},501:{file:file('base')},502:{file:file('front')}}});
  const point=x=>({x:0,y:0,w:4,h:4,cx:2,cy:4,points:{hand:[x,1,2]}});
  const frame={x:4,y:0,w:1,h:1,cx:0,cy:0};
  await json(spec.world,{schemaVersion:1,format:'nodeuo.character-world',wearer:400,atlases:[{file:file('crop'),w:8,h:4,scale:3}],
    parts:{base:{layout:'pose',atlas:0,dye:'none'},
      shirt:{layout:'poses',atlas:0,attach:'hand',frames:[frame]},
      sleeve:{layout:'fixed',atlas:0,dx:2,attach:'hand'}},
    layouts:{pose:{4:{0:[point(1),point(2)]}}, poses:{'*':{0:[0]}}, fixed:{'*':{0:[{...frame,cy:-1}]}}},
    looks:[{body:'base',optional:[5],slots:{5:[{part:'shirt',items:[222],cuffs:'sleeve'}]}}]});
});

afterAll(async () => { if (publicDir) await rm(publicDir,{recursive:true,force:true}); });

describe('fitting room',()=>{
  const shirt={layer:5,artId:111,originalsAnimationItemId:222,originalsPaperdollItemId:222};
  const missing={layer:6,artId:333};
  for (const mode of ['classic','originals']) {
    it('synchronises layers and distinguishes missing art from an empty slot in '+mode,async()=>{
      const options={publicDir,body:400,view:'map',mode,equipment:[shirt,missing]};
      const image=await dressingRoomPreview(options);
      expect(image?.frames).toBe(2);
      expect(image.missing).toEqual([6]);
      const row=await pixels(image);
      expect(row.get(mode==='classic'?0:1,1)).toEqual(red);
      expect(row.get(mode==='classic'?4:6,1)).toEqual(red);
      const bare=await dressingRoomPreview({...options,equipment:[]});
      expect(bare.missing).toEqual([]);
      expect((await pixels(bare)).get(1,1)).toEqual(blue);
      expect(await npcStudioPreview(options)).toBeNull();
      const dyed=await dressingRoomPreview({...options,equipment:[{...shirt,hue:1}]});
      expect((await pixels(dyed)).get(mode==='classic'?0:1,1)).toEqual(green);
      const front=await dressingRoomPreview({...options,view:'paperdoll'});
      expect(front?.missing).toEqual([6]);
      expect((await pixels(front)).get(mode==='classic'?0:1,mode==='classic'?0:1)).toEqual(red);
    });
  }
  it('rejects duplicate layers and invalid bindings before rendering',async()=>{
    for (const equipment of [[shirt,shirt],[{...shirt,hue:-1}],[{...shirt,classicAnimationId:1.5}],[{...shirt,layer:25}]]) {
      expect(await dressingRoomPreview({publicDir,mode:'classic',view:'map',body:400,equipment})).toBeNull();
    }
  });
});

describe('item studio preview',()=>{
  it('resolves both inventory banks by land-offset ID, without a body or slot',async()=>{
    const options={publicDir,view:'inventory',artId:111};
    const icon=(mode,hue=0)=>itemStudioPreview({...options,mode,hue});
    const classic=await icon('classic');
    expect(classic.frames).toBe(1);
    expect((await pixels(classic)).get(0,0)).toEqual(red);
    expect((await pixels(await icon('classic',1))).get(0,0)).toEqual(green);
    expect((await pixels(await icon('originals'))).get(0,0)).toEqual(blue);
    expect((await pixels(await icon('originals',1))).get(0,0)).toEqual(green);
    expect((await pixels(await icon('originals',0x4001))).get(0,0)).toEqual(blue);
    expect(await itemStudioPreview({...options,mode:'classic',artId:0x406f})).toBeNull();
    expect(await itemStudioPreview({...options,mode:'originals',artId:112})).toBeNull();
  });
  it('uses the native foot pivot, shared animation clock and separate item dye',async()=>{
    const result=await preview();
    const {width,height,get}=await pixels(result);
    expect([result.frames,width,height]).toEqual([2,8,4]);
    expect(get(0,1)).toEqual(red);
    expect(get(4,1)).toEqual(red);
    const dyed=await pixels(await preview({hue:1,frame:1}));
    expect(dyed.width).toBe(4);
    expect(dyed.get(0,1)).toEqual(green);
    expect(dyed.get(1,1)).toEqual(blue);
    expect((await pixels(await preview())).get(0,1)).toEqual(red);
  });
  it('applies Equipconv to a replacement animation independently of the gump bank',async()=>{
    const options={classicAnimationId:438};
    expect((await pixels(await preview(options))).get(0,3)).toEqual(green);
    const male=await pixels(await preview({...options,view:'paperdoll'}));
    expect(male.get(0,0)).toEqual(red);
    const female=await pixels(await preview({body:401,view:'paperdoll',paperdollGumpId:50434,paperdollFemaleGumpId:60434}));
    expect(female.get(0,0)).toEqual(green);
  });
  it('attaches both an Originals part and its cuff to each sampled hand',async()=>{
    const options={mode:'originals',originalsAnimationItemId:222};
    const result=await preview(options);
    expect(result.frames).toBe(2);
    const sheet=await pixels(result);
    expect(sheet.get(1,1)).toEqual(red);
    expect(sheet.get(1,2)).toEqual(green);
    expect(sheet.get(6,1)).toEqual(red);
    expect(sheet.get(6,2)).toEqual(green);
    const first=await preview({...options,frame:0});
    expect(first.frames).toBe(1);
    const thumbnail=await pixels(first);
    expect(thumbnail.width).toBe(sheet.width/result.frames);
    expect(thumbnail.get(1,1)).toEqual(red);
    expect(thumbnail.get(2,1)).toEqual(blue);
    expect(await preview({...options,view:'paperdoll'})).toBeNull();
  });
  it('binds a paperdoll replacement by slot without borrowing its map model',async()=>{
    const options={mode:'originals',originalsPaperdollItemId:222};
    expect(await preview(options)).toBeNull();
    const doll=await pixels(await preview({...options,view:'paperdoll'}));
    expect(doll.get(1,1)).toEqual(red);
    expect(doll.get(0,0)).toEqual(blue);
  });
  it('respects partial paperdoll dye flags and leaves coloured trim intact',async()=>{
    for (const [mode,offset] of [['classic',0],['originals',1]]) {
      const sample=async (artId,hue)=>{
        const result=await preview({mode,view:'paperdoll',artId,hue,originalsPaperdollItemId:222});
        return (await pixels(result)).get(offset,offset);
      };
      expect(await sample(111,1)).toEqual(green);
      expect(await sample(111,0x4001)).toEqual(red);
      expect(await sample(112,1)).toEqual(red);
    }
  });
  it('rejects invalid numbers and missing actions or files',async()=>{
    for (const options of [{body:420},{direction:5},{group:0},{frame:2},{artId:-1},{layer:99},{mode:'originals',body:401}]) {
      expect(await preview(options)).toBeNull();
    }
  });
  it('does not follow a path supplied by a malformed atlas outside the data root',async()=>{
    const root=join(publicDir,'nested');
    await mkdir(join(root,'assets'),{recursive:true});
    await json('nested/assets/tiledata.json',{statics:{111:{animId:434}}});
    await json('nested/assets/mobiles-atlas-index.json',{shardSize:100,shards:{4:{file:'../../assets/shard.json'}},
      pages:[{file:'../../assets/mobile.png'}]});
    expect(await preview({publicDir:root})).toBeNull();
  });
});
