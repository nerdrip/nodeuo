import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'node:test';
import sharp from '../safe-sharp.js';
import { alignRearThrust, registration } from '../../../tools/content/originals-wardrobe-anchors.mjs';
import { wardrobeItems, wardrobeVariants } from '../../../tools/content/originals-wardrobe-items.mjs';
import { wardrobeDesigns } from '../../../tools/content/originals-wardrobe-designs.mjs';
import { wardrobeWorld } from '../../../tools/content/originals-wardrobe-world.mjs';
import { characterPose, warmCharacterSet } from '../../../apps/client/src/assets/originals-character-set.js';

test('the dominant grip follows the extended fist through the rear thrust', () => {
  for (const female of [false,true]) {
    const side = registration(female,3,7).anchors;
    assert.ok(side[4] < side[0] - 50 && side[5] < side[3]);
    const back = registration(female,4,7).anchors;
    const image = { width: 3, height: 1, left: 430, data: Buffer.from([1,2,3,4,5,6,7,8,9,10,11,12]) };
    const mirrored = alignRearThrust(image,back);
    assert.deepEqual([...image.data], [9,10,11,12,5,6,7,8,1,2,3,4]);
    assert.ok(mirrored[4] > mirrored[2] + 45 && mirrored[5] < mirrored[3]);
    assert.deepEqual(alignRearThrust(image,mirrored),back);
  }
});

const root = resolve(import.meta.dirname, '../../../apps');
const source = resolve(root, 'client/public/custom/nodeuo-originals/.sources/characters/wardrobe-v2/source');
const tiles = resolve(root, 'client/public/assets/tiledata.json');
const local = existsSync(tiles) && ['head-profile','head-back','attire-facing','outer-facing','armory',
  'forge-legs','millinery-steel-back','collars','tailor-regalia','journey-pack','barber-hair',
  'barber-beards','barber-cuts','gargoyle-horns']
  .every(name => existsSync(resolve(source, name+'.png')));

// Evaluate the actual sampler's transforms at source resolution. Only use
// the dry-run pack, even if a different wardrobe is installed in the game.
function ink(alpha, part, x, y) {
  const { sx=1, sy=1, cos=1, sin=0 } = part.transform ?? {};
  const { rect, atlas } = part;
  const u = Math.floor((part.cx + (x*cos+y*sin)/sx/3)*atlas.scale);
  const v = Math.floor((part.cy+part.h + (y*cos-x*sin)/sy/3)*atlas.scale);
  return u >= 0 && u < rect.w && v >= 0 && v < rect.h &&
    alpha[(rect.y+v)*atlas.w+rect.x+u] >= 128;
}

// Elf and human figures share the same atlas layout. Flood from the human
// silhouette into the new ear pixels, including the antialiased boundary.
function checkEars(human, elf, width, rect) {
  const { x, y, w, h } = rect;
  const ears = new Set(), edge = [];
  let overlap = 0;
  for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) {
    const p = j * width + i, a = p*4+3;
    if (elf[a] < human[a]) assert.fail('Ear edge cut into a head');
    if (elf[a] >= 64 && human[a] < 64) ears.add(p);
    if (human[a] === 255 && human.readUInt32LE(p*4) !== elf.readUInt32LE(p*4)) overlap++;
  }
  const hidden = rect.d === 4 && [25,31,32].includes(rect.pose);
  const label = 'direction ' + rect.d + ', pose ' + rect.pose;
  if (hidden) assert.equal(overlap + ears.size,0,'Ear visible through shoulders in ' + label);
  else assert.ok(overlap >= 6,'Ear drawn behind the head in ' + label);
  const neighbours = [-1,1,-width,width,-width-1,-width+1,width-1,width+1];
  for (const p of ears) if (neighbours.some(d => human[(p+d)*4+3] >= 64)) {
    edge.push(p);
    ears.delete(p);
  }
  while (edge.length) {
    const p = edge.pop();
    for (const d of neighbours) if (ears.delete(p+d)) edge.push(p+d);
  }
  assert.equal(ears.size, 0, 'Detached ear in ' + label);
}

test('world masks clear eyes and wrists, cover rear books and keep ears attached during falls', { skip: !local }, async t => {
  const { statics } = JSON.parse(readFileSync(tiles));
  const types = JSON.parse(readFileSync(resolve(root,'scripts/src/data/config/item-types.json')));
  const variants = wardrobeDesigns(wardrobeVariants(wardrobeItems(statics,types),statics),statics);
  const files = new Map(), characterSets = {};
  function store(name, bytes) {
    const path = '/custom/nodeuo-originals/'+name.replace('HASH',createHash('sha256').update(bytes).digest('hex'));
    files.set(path,bytes);
    return path;
  }
  const build = await wardrobeWorld(variants,store);
  const manager = { graphicsVersion: 'originals', _originalArt: { characterSets },
    _mobileTextures: { get: () => ({ texture: {} }) }, _touchCache: (cache,key,value) => value };
  t.mock.method(globalThis,'fetch',async path => new Response(files.get(path),{ headers: { 'content-type': 'application/json' } }));
  for (const wearer of [400,401]) {
    const world = await build(wearer);
    characterSets[wearer] = { world: store('characters/world-'+wearer+'-HASH.json',Buffer.from(JSON.stringify(world))) };
    assert.ok(await warmCharacterSet(manager,wearer));
    const images = new Map();
    for (const atlas of world.atlases) images.set(atlas.file, await sharp(files.get(atlas.file)).extractChannel(3).raw().toBuffer());
    const elf = await build(wearer === 400 ? 605 : 606);
    const gargoyle = await build(wearer === 400 ? 666 : 667);
    const figure = pack => sharp(files.get(pack.atlases[0].file)).ensureAlpha().raw().toBuffer();
    const human = await figure(world), pointed = await figure(elf), width = world.atlases[0].w;
    const checked = new Set();
    // The gargoyle layout also includes the flight poses on the shared sheet.
    for (const views of Object.values(gargoyle.layouts.body)) for (const frames of Object.values(views)) {
      for (const frame of frames) {
        const key = frame.y*width+frame.x;
        if (checked.has(key)) continue;
        checked.add(key);
        checkEars(human,pointed,width,frame);
      }
    }
    // Sample the old round ears and the strip across both eyes on a bare head.
    for (const face of [pointed,await figure(gargoyle)]) for (const [frame] of Object.values(world.layouts.body[4])) {
      const [x,y] = frame.points.head;
      const pixel = (dx,dy) => 4*((frame.y+y+dy)*width+frame.x+x+dx);
      const p = pixel([wearer === 400 ? 8 : 10,6,3,-4,7][frame.d],16);
      assert.equal(human[p+3],255);
      assert.notEqual(face.readUInt32LE(p),human.readUInt32LE(p),'Round ear still visible in view ' + frame.d);
      if (frame.d === 0) for (let dy = 12; dy < 21; dy++) {
        assert.deepEqual(face.subarray(pixel(-6,dy),pixel(7,dy)),human.subarray(pixel(-6,dy),pixel(7,dy)));
      }
    }
    const alpha = part => images.get(part.atlas.file);
    const slots = world.looks[0].slots;
    function sample(outfit,d,group=4,k=0) {
      const equipment = new Map(outfit.map(([layer,part]) => {
        const rule = slots[layer].find(piece => piece.part === part || variants.get(layer).get(piece.items[0]).base?.toLowerCase() === part);
        assert.ok(rule, [layer,part].join('/'));
        return [layer,{ itemId: rule.items[0] }];
      }));
      const pose = characterPose(manager,wearer,equipment,group,d,k);
      assert.ok(pose);
      return pose;
    }

    // The Moonwell innkeeper wears a full apron and a waist apron together.
    const innkeeper = new Map([[5,0x1517],[4,0x1539],[3,0x170f],[12,0x153b],[11,0x203b],[19,0x153d]]
      .map(([layer,itemId]) => [layer,{ itemId }]));
    const resident = characterPose(manager,wearer,innkeeper,4,0,0);
    assert.ok(resident?.layers.has(19) && resident.layers.has(12));
    const helmet = sample([[6,'fullhelm'],[11,'hairpony'],[16,'longbeard'],[18,'earring']],0);
    assert.deepEqual([...helmet.layers.keys()],[6]);
    const crown = sample([[6,'crown'],[11,'hairwaves'],[5,'shirt'],[13,'plate']],1);
    assert.ok(crown.layers.has(11) && crown.layers.has(5));
    const arms = characterPose(manager,wearer,new Map([[19,{ itemId: 0x2657 }]]),9,2,3);
    const sleeve = arms.layers.get(19), collar = arms.body.points.get('chest');
    assert.ok(ink(alpha(sleeve),sleeve,collar.x*3+35,collar.y*3+7),'Bare elbow during a thrust');
    const gallop = characterPose(manager,wearer,new Map([[19,{ itemId:0x2657 }]]),24,1,3);
    const shoulder = gallop.body.points.get('chest'), guard = gallop.layers.get(19);
    for (const [dx,dy] of [[19,2],[27,8],[-15,5]]) {
      assert.ok(ink(alpha(guard),guard,shoulder.x*3+dx,shoulder.y*3+dy),'Bare shoulder in gallop '+[wearer,dx,dy]);
    }
    for (const part of ['plate','leather']) for (const [group,k] of [[24,3],[27,1],[28,4]]) {
      const rider = sample([[13,part]],2,group,k);
      const chest = rider.body.points.get('chest'), armor = rider.layers.get(13);
      for (const [dx,dy] of [[11,-3],[26,10],[31,20]]) {
        assert.ok(ink(alpha(armor),armor,chest.x*3+dx,chest.y*3+dy),'Exposed back in '+[wearer,part,group]);
      }
      const hand = rider.body.points.get('left');
      assert.ok(!ink(alpha(armor),armor,hand.x*3,hand.y*3),'Covered rider wrist');
    }
    for (const d of [0,1,2]) {
      for (const layer of [6,11]) for (const { part, items } of slots[layer]) {
        const design = variants.get(layer).get(items[0]);
        if (['glasses','fullHelm','horns'].includes(design.base ?? design)) continue;
        // The metal nose guard between the eyes is visible by design.
        if ([413,929,443,869,966,962].includes(design.anim)) continue;
        const pose = sample([[layer,part]],d);
        const { x,y } = pose.body.points.get('head');
        const piece = pose.layers.get(layer);
        assert.ok(!ink(alpha(piece),piece,x*3-[0,5,8][d],y*3+17),[wearer,part,d].join('/'));
      }
    }
    for (const d of [0,1,2,3]) for (const g of [4,0,2]) {
      for (const k of world.layouts.body[g][d].keys()) {
        for (const [layer,part] of [[13,'plate'],[22,'robe'],[22,'shortdress'],[12,'sash'],[12,'halfapron']]) {
          const pose = sample([[layer,part]],d,g,k);
          const { x,y } = pose.body.points.get('left');
          const piece = pose.layers.get(layer);
          assert.ok(!ink(alpha(piece),piece,x*3,y*3),[wearer,part,d,g,k].join('/'));
        }
      }
    }
    for (const d of [3,4]) for (const layer of [1,2]) {
      const pose = sample([[layer,'book'],[20,'cape']],d);
      const book = pose.layers.get(layer), cape = pose.layers.get(20);
      assert.ok(book.z < cape.z);
      let total = 0, exposed = 0;
      for (let y=-200; y<0; y++) for (let x=-80; x<80; x++) {
        if (!ink(alpha(book),book,x,y)) continue;
        total++;
        if (!ink(alpha(cape),cape,x,y)) exposed++;
      }
      assert.ok(total > 400, 'A covered book still needs a complete crop');
      assert.equal(exposed,0,[wearer,layer,d].join('/'));
    }
  }
});
