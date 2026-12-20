import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { wardrobeDesigns } from '../../../tools/content/originals-wardrobe-designs.mjs';
import { wardrobeItems, wardrobeVariants } from '../../../tools/content/originals-wardrobe-items.mjs';
import { raisedArms } from '../../../tools/content/originals-wardrobe-posed-body.mjs';
import { propHands, raisedProp } from '../../../tools/content/originals-wardrobe-raised-props.mjs';
import { stance } from '../../../tools/content/originals-wardrobe-stance.mjs';

const root = new URL('../../../apps/client/public/',import.meta.url);
const tiles = new URL('assets/tiledata.json',root);
const local = { skip: !existsSync(tiles) || !existsSync(new URL(
  'custom/nodeuo-originals/.sources/characters/wardrobe-v2/source/stance-arms.png',root)) };
const alpha = (image,x,y) => image.data[4*(y*image.width+x)+3];

function styles() {
  const { statics } = JSON.parse(readFileSync(tiles));
  const types = JSON.parse(readFileSync(new URL('../../scripts/src/data/config/item-types.json',root)));
  const items = wardrobeDesigns(wardrobeVariants(wardrobeItems(statics,types),statics),statics);
  return new Set([1,2,7,8,14].flatMap(layer => [...items.get(layer).values()]));
}

// Check the edge of the painted fingers. A bounding box can span a fist
// even if a shaft or a lamp loop has been accidentally cropped away.
function touches(art,arm,[x,y]) {
  for (let j=y-26; j<=y+26; j++) for (let i=x-26; i<=x+26; i++) {
    if (alpha(art,i,j) < 80) continue;
    for (let r=-1; r<=1; r++) for (let c=-1; c<=1; c++) {
      if (alpha(arm,i+c,j+r) > 80) return true;
    }
  }
  return false;
}

test('upright weapons, offhand lights and paired blades meet their respective fists',local,async () => {
  const both = new Set(['ptwin','b470','b1033','b958','b537','b1044','b520','p535','b533','b1043']);
  for (const female of [false,true]) {
    const { arms:[right,left] } = stance(female), arm = await raisedArms(female);
    for (const style of styles()) {
      if (!style.held) continue;
      const art = await raisedProp(style,female);
      const offhand = style.attach === 'left' || style.base === 'lantern';
      for (const hand of both.has(style.id) ? [right,left] : [offhand ? left : right]) {
        const [x,y] = hand.hand;
        const key = [style.key,female,hand.sign].join('/');
        assert.ok(touches(art,arm,hand.hand),key);
        if (!style.sideGrip) assert.equal(alpha(art,x,y),0,key);
        if (style.base === 'sword' && !style.id.startsWith('b1486')) {
          let above = false;
          for (let i=x-85; i<x+85; i++) if (alpha(art,i,y-70) > 80) above = true;
          assert.ok(above,'blade above the hand '+key);
        }
      }
    }
  }
});

test('each gauntlet spans both curled fists and jewelry follows finger and wrist',local,async () => {
  for (const female of [false,true]) {
    const { arms } = stance(female), arm = await raisedArms(female);
    for (const style of styles()) {
      if (!['gloves','ring','bracelet'].includes(style.base)) continue;
      const art = await raisedProp(style,female);
      if (style.base !== 'gloves') {
        const socket = style.base === 'ring' ? arms[0].hand : arms[1].wrist;
        assert.ok(touches(art,arm,socket),style.key);
        continue;
      }
      for (const {hand:[x,y]} of arms) {
        for (let j=y-22; j<=y+22; j++) for (let i=x-22; i<=x+22; i++) {
          if (alpha(arm,i,j) > 170) assert.ok(alpha(art,i,j)>80,[style.key,female,i,j].join('/'));
        }
      }
    }
  }
});

test('a spellbook changes hands beside a staff or one member of a pair',local,async () => {
  const registry = new Map([...styles()].map(style => [style.id,style]));
  for (const female of [false,true]) {
    const { arms:[right,left] } = stance(female), arm = await raisedArms(female);
    for (const [id,normal,override] of [['rb0',1,2],['rb3',1,2],['p676',1,1],['rl2',2,1],['ptwin',3,1],['b470',3,1]]) {
      const style = registry.get(id);
      assert.equal(propHands(style),normal);
      const art = await raisedProp(style,female,override);
      assert.equal(touches(art,arm,right.hand),override === 1,id);
      assert.equal(touches(art,arm,left.hand),override === 2,id);
      if (override === 2) {
        const [x,y] = left.hand;
        assert.ok(alpha(art,x-68,y-20)>120 && alpha(art,x,y)===0,'fingers over clasp '+id);
      }
    }
  }
});
