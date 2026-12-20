import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import sharp from '../safe-sharp.js';
import { wardrobeDesigns } from '../../../tools/content/originals-wardrobe-designs.mjs';
import { paperdoll } from '../../../tools/content/originals-wardrobe-portraits.mjs';
import { posedBody } from '../../../tools/content/originals-wardrobe-posed-body.mjs';
import { paperdollBodyGump } from '../../../apps/client/src/shared/bodies.js';
import { creationHairStyles, creationBeardStyles } from '../../../apps/client/src/scenes/login-character-creation.js';
import { wardrobeItems, wardrobeVariants } from '../../../tools/content/originals-wardrobe-items.mjs';

function resolve(layer, tiles) {
  const statics = Object.fromEntries(tiles.map(([id,animId]) => [id, {layer,animId}]));
  const choices = new Map(tiles.map(([id]) => [id,'fallback']));
  return wardrobeDesigns(new Map([[layer,choices]]), statics).get(layer);
}

test('retired footwear, kimonos and fur capes keep their own cuts', () => {
  for (const [layer,a,b,anim] of [[3,0x2653,0x2795,0],[4,0x264f,0x278c,0],[22,0x279e,0x279f,0],[20,0x1515,0x2309,468]]) {
    const styles = resolve(layer,[[a,anim],[b,anim]]);
    assert.notEqual(styles.get(a).key,styles.get(b).key);
  }
  assert.throws(() => resolve(6,[[10,65535]]), /Missing Originals design/);
});

test('only an exact layer and animation match enables a scripted armour orientation', () => {
  const items = new Map([[13,new Map([[0x13bf,'plate']])]]);
  const tiles = { 0x13bf: {layer:13,animId:538}, 0x13bd: {layer:13,animId:538}, 0x13c2: {layer:12,animId:538} };
  const styles = wardrobeDesigns(items,tiles).get(13);
  assert.equal(styles.get(0x13bd),styles.get(0x13bf));
  assert.equal(styles.has(0x13c2),false);
  assert.equal(items.get(13).size,1);
  tiles[0x13bd].animId = 542;
  assert.equal(wardrobeDesigns(items,tiles).get(13).has(0x13bd),false);
});

const source = new URL('../../../apps/client/public/custom/nodeuo-originals/.sources/characters/wardrobe-v2/source/', import.meta.url);
test('a saved glove in the chest slot keeps the glove cut without replacing regular gloves', () => {
  const items = new Map([[7,new Map([[0x13d5,'gloves']])],[13,new Map()]]);
  const styles = wardrobeDesigns(items,{0x13d5:{layer:7,animId:524}});
  assert.ok(styles.get(7).get(0x13d5));
  assert.equal(styles.get(13).get(0x13d5),styles.get(7).get(0x13d5));
  assert.equal(items.get(13).size,0);
});

test('every hair and facial hair choice has its own cut within its creator menu', () => {
  let total=0;
  for (const race of [0,1,2]) for (const sex of [0,1]) {
    for (const [layer,options] of [[11,creationHairStyles],[16,creationBeardStyles]]) {
      const ids=options(race,sex).map(row=>row.id).filter(Boolean);
      if (!ids.length) continue;
      const tiles=Object.fromEntries(ids.map(id=>[id,{layer,flags:0x400000,animId:0}]));
      const styles=wardrobeDesigns(wardrobeVariants(wardrobeItems(tiles),tiles),tiles).get(layer);
      const cuts=ids.map(id=>styles.get(id)?.key ?? styles.get(id));
      assert.ok(cuts.every(Boolean));
      assert.equal(new Set(cuts).size,ids.length,[race,sex,layer].join('/'));
      total+=ids.length;
    }
  }
  assert.equal(total,62);
});

const required = (...files) => files.some(name => !existsSync(new URL(name+'.png',source))) && 'Requires the private Originals sheets';

test('pointed ears replace the round ears on both sides without repainting the face', {
  skip: required('bases','stance-arms','details'),
}, async () => {
  for (const sex of [0,1]) {
    const human = await posedBody(400+sex);
    const elf = await posedBody(605+sex);
    const gargoyle = await posedBody(666+sex);
    const wingless = await posedBody(666+sex,{wings:false});
    const row = (image,y,x,w) => {
      const start = (image.width*y+x)*4;
      return image.data.subarray(start,start+w*4);
    };
    for (let y=214; y<300; y++) {
      assert.deepEqual(row(elf,y,342,46),row(human,y,342,46),'face');
      assert.deepEqual(row(gargoyle,y,280,170),row(elf,y,280,170),'gargoyle');
      assert.deepEqual(row(wingless,y,280,170),row(elf,y,280,170),'wing armour');
    }
    for (const sign of [-1,1]) {
      // Sample the old pinna itself. Testing just the outer silhouette also
      // passes with a pointed ear painted behind an intact human ear.
      let humanPixels=0, replaced=0;
      for (let y=268+7*sex;y<286+7*sex;y++) for (let d=34+2*sex;d<40+2*sex;d++) {
        const x=365+sign*d, h=row(human,y,x,1), e=row(elf,y,x,1);
        assert.ok(e[3]>200,'gap at the cheek');
        if (h[3]<230) continue;
        humanPixels++;
        if (!h.equals(e)) replaced++;
      }
      assert.ok(humanPixels>40 && replaced>humanPixels*0.9,'round ear still visible');
    }
    assert.deepEqual((await posedBody(400+sex)).data,human.data,'shared human reference changed');
  }
});

test('both hooks on each pair of earrings meet the portrait silhouette', {
  skip: required('trinkets','stance-arms','bases','details'),
}, async () => {
  const jewelry = resolve(18, [[0x1087,496],[0x4213,437],[0xa295,1504],[0xb448,496],[0x1f08,510]]);
  for (const body of [400,401,605,606,666,667]) {
    const images = [];
    const doll = await paperdoll(body,new Map([[18,jewelry]]),(_,bytes) => images.push(bytes)-1);
    const alpha = id => sharp(images[doll.paperdolls[id].file]).extractChannel(3).raw().toBuffer();
    const skin = await alpha(paperdollBodyGump(body));
    for (const id of jewelry.keys()) {
      const ink = await alpha(doll.itemOverrides[id].gumpId);
      for (const sign of [-1,1]) {
        let contact = 0;
        for (let x = 26; x <= 48; x++) for (let y = 273; y <= 298; y++) {
          const i = y*1040+365+sign*x;
          if (ink[i] >= 128 && skin[i] >= 128) contact++;
        }
        assert(contact > 0, [body,id,sign].join('/'));
      }
    }
  }
});
