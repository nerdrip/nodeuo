import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from '../src/admin/safe-sharp.js';
import { animationBodies, animationOptions, animationClip } from '../src/admin/npc-studio-animation.js';
import { npcStudioPreview } from '../src/admin/item-studio-preview.js';

let publicDir;
const pack='custom/nodeuo-originals/';
const red=[208,6,9,255],blue=[10,20,180,255],green=[0,224,40,255];
const json=(name,data)=>writeFile(join(publicDir,name),JSON.stringify(data));
async function square(name,size,pixel) {
  const data=Buffer.alloc(size*size*4);
  for (let i=0;i<data.length;i+=4) data.set(pixel,i);
  await sharp(data,{raw:{width:size,height:size,channels:4}}).png().toFile(join(publicDir,name));
}
function source(name='Dragon') {
  const row={file:'/'+pack+'art/mobs/red.png',w:1,h:1,cx:0,cy:0,scale:4};
  const frames=[row,{...row,cx:1}];
  return {type:'MONSTER',name,actions:{0:{dirs:{0:frames,1:frames,2:frames,3:frames,4:frames}}}};
}
const install=creatureAnimations=>json(pack+'index.json',{format:'nodeuo.original-art',schemaVersion:2,creatureAnimations});
const clip=(options={})=>animationClip({publicDir,body:59,mode:'originals',group:0,direction:0,...options});
async function rgba(image) {
  const {data,info}=await sharp(image.png).raw().toBuffer({resolveWithObject:true});
  return {width:info.width,get:(x,y)=>Array.from(data.subarray((y*info.width+x)*4,(y*info.width+x+1)*4))};
}

beforeEach(async()=>{
  publicDir=await mkdtemp(join(tmpdir(),'nodeuo-npc-clips-'));
  await mkdir(join(publicDir,pack,'art/mobs'),{recursive:true});
  await mkdir(join(publicDir,'assets/overrides'),{recursive:true});
  await square(pack+'art/mobs/red.png',4,red);
  await square('assets/page.png',2,blue);
  await square('assets/hues.png',32,green);
  const piece={page:0,u:0,v:0,w:2,h:2,cx:1,cy:0};
  await json('assets/mobiles-atlas-index.json',{
    pages:[{file:'page.png'}],shardSize:64,shards:{0:{file:'shard.json',bodyIds:[59]}},
    aliases:{60:{body:59}},mobTypes:{59:{type:'MONSTER'}},
  });
  await json('assets/shard.json',{bodies:{59:{actions:{0:{dirs:{0:[piece,piece]}}}}}});
});
afterEach(async()=>{ await rm(publicDir,{recursive:true,force:true}); });

describe('NPC Studio animation sources',()=>{
  it('uses the installed native atlas and resolves aliases without inventing an Originals bank',async()=>{
    expect(await animationBodies(publicDir)).toMatchObject([{body:59,classic:true,originals:false}]);
    expect(await animationOptions(publicDir,60)).toEqual({classic:expect.objectContaining({resolved:59})});
    expect(await clip()).toBeNull();
    const image=await clip({body:60,mode:'classic'});
    expect(image.frames).toBe(2);
    expect((await rgba(image)).get(1,1)).toEqual(blue);
  });
  it('keeps the common foot pivot, one explicit bank per source, and correct hue on an alternate definition',async()=>{
    await install({59:source(),19500:{...source('Fire drake'),variantOf:{body:59,definitionId:'fire-drake'},authoredHue:1}});
    expect(await animationOptions(publicDir,59,'fire-drake')).toMatchObject({
      classic:{resolved:59},originals:{resolved:19500,name:'Fire drake',actions:[{group:0,directions:{0:2,4:2}}]},
    });
    const native=await rgba(await clip({definition:'fire-drake',hue:1}));
    const still=await npcStudioPreview({publicDir,body:59,mode:'originals',equipment:[],definition:'fire-drake',skin:1});
    expect(still.frames).toBe(1);
    expect((await rgba(still)).get(0,0)).toEqual(red);
    expect(native.width).toBe(16);
    expect(native.get(0,0)[3]).toBe(0);
    expect(native.get(4,0)).toEqual(red);
    expect(native.get(8,0)).toEqual(red);
    expect(native.get(12,0)[3]).toBe(0);
    expect((await rgba(await clip({definition:'dragon',hue:1}))).get(4,0)).toEqual(green);
    expect(await clip({group:7})).toBeNull();
    expect(await clip({direction:8})).toBeNull();
    await rm(join(publicDir,pack,'art/mobs/red.png'));
    expect(await clip()).toBeNull();
    await rm(join(publicDir,pack,'index.json'));
    expect((await animationOptions(publicDir,59)).originals).toBeUndefined();
  });
  it('shows sparse local assets separately and rejects unsafe files or noncanonical body IDs',async()=>{
    const row={file:'overrides/a.png',w:2,h:2,cx:1,cy:0};
    await square('assets/overrides/a.png',2,green);
    await json('assets/asset-overrides.json',{animation:{59:{type:'MONSTER',name:'Custom',actions:{
      0:{dirs:{7:[null,row]}},1:{dirs:{0:[{...row,file:'../page.png'}]}},
    }}}});
    const options=await animationOptions(publicDir,59);
    expect(options.custom.actions[0].directions[7]).toBe(2);
    expect(options.classic.resolved).toBe(59);
    const image=await clip({mode:'custom',direction:7});
    expect((await rgba(image)).get(0,0)).toEqual(green);
    expect(await clip({mode:'custom',group:1})).toBeNull();
    expect(await clip({body:0})).toBeNull();
    expect(await animationOptions(publicDir,99999)).toHaveProperty('error');
  });
});
