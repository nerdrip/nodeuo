// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as atlas from '../src/assets/originals-character-atlas.js';
import { CHARACTER_CUFFS, characterPose, parseCharacterSet, reusableCharacterPose, warmCharacterSet } from '../src/assets/originals-character-set.js';
import { BODY_ELF_MALE } from '../src/shared/bodies.js';
import {
  LAYER_BACKPACK, LAYER_BANK, LAYER_BEARD, LAYER_GLOVES, LAYER_HAIR, LAYER_HELM,
  LAYER_MOUNT, LAYER_ONE_HANDED, LAYER_ROBE, LAYER_SHIRT, LAYER_TWO_HANDED,
} from '../src/shared/layers.js';

const elf = BODY_ELF_MALE;
const world = id => `/custom/nodeuo-originals/characters/world-${id}-${'a'.repeat(64)}.json`;
const sheet = name => ({ file: `art/characters/elf/${name}.png`, w: 512, h: 512, scale: 4 });
const rows = (y, count) => Array.from({ length: count }, (_, i) =>
  ({ x: i * 48, y, w: 44, h: 88, cx: 19, cy: 80 }));

function manifest() {
  const back = rows(96, 2);
  back[1].z = -2;
  return {
    format: 'nodeuo.character-world', schemaVersion: 1, wearer: elf,
    atlases: [sheet('body'), sheet('gear')],
    layouts: {
      body: { 1: { 0: rows(0, 4), 4: rows(96, 4) }, 4: { 0: rows(192, 1) } },
      hand: { 1: { 0: rows(0, 2), 4: back }, 4: { 0: rows(192, 1) } },
      blade: { 1: { 0: rows(0, 1), 4: rows(96, 1) }, 4: { 0: rows(192, 1) } },
    },
    parts: {
      skin: { atlas: 0, layout: 'body', dye: 'skin' },
      glove: { atlas: 1, layout: 'hand', dx: 96, z: 3, dye: 'partial', mix: 0.6 },
      sword: { atlas: 1, layout: 'blade', dx: 192, dy: 16, z: 2, dye: 'none' },
      dagger: { atlas: 1, layout: 'blade', dx: 256, z: 2 },
    },
    looks: [{
      body: 'skin', ignore: [LAYER_HAIR], optional: [LAYER_ONE_HANDED],
      slots: {
        [LAYER_GLOVES]: [{ items: [12230, 12231], part: 'glove' }],
        [LAYER_ONE_HANDED]: [{ items: [11554], part: 'sword' }, { items: [0xf52], part: 'dagger' }],
      },
    }],
  };
}

function modular() {
  const data = manifest();
  data.atlases.push({ ...sheet('hair'), scale: 2 });
  data.parts.skin.dx = 128;
  for (const dirs of Object.values(data.layouts.body)) for (const cycle of Object.values(dirs)) {
    cycle.forEach((row, i) => {
      row.points = { head: [23 + 4 * i, 12 - i], palm: [27 + i, 42, i >= 2 ? -4 : 1] };
    });
  }
  const hair = { x: 4, y: 6, w: 20, h: 18, cx: 8, cy: 9 };
  data.layouts.hair = { '*': { 0: [hair], 4: [{ ...hair, x: 24 }] } };
  data.parts.hair = { atlas: 2, layout: 'hair', attach: 'head', dx: 16, dy: 32, z: 5 };
  data.parts.beard = { ...data.parts.hair, dy: 60 };
  data.parts.sword.attach = 'palm';
  data.parts.helm = { atlas: 1, layout: 'blade', dx: 320, z: 6 };
  data.parts.robe = { atlas: 1, layout: 'blade', dx: 384, z: 4 };
  const look = data.looks[0];
  look.ignore = [];
  look.optional.push(LAYER_HAIR, LAYER_BEARD, LAYER_HELM, LAYER_ROBE);
  look.slots[LAYER_HAIR] = [{ items: [8244, 8245], part: 'hair' }];
  look.slots[LAYER_BEARD] = [{ items: [8256], part: 'beard' }];
  look.slots[LAYER_HELM] = [
    { items: [100], part: 'helm', hide: [LAYER_HAIR, LAYER_BEARD] },
    { items: [101], part: 'helm', hide: [LAYER_HAIR] },
  ];
  look.slots[LAYER_ROBE] = [{ items: [200], part: 'robe', hide: [LAYER_HELM, LAYER_GLOVES] }];
  return data;
}

function fixture(data = manifest()) {
  const manager = { graphicsVersion: 'originals', _customMobileBodies: new Map(),
    _originalArt: { characterSets: { [elf]: { world: world(elf) } } } };
  const equipment = new Map([[LAYER_GLOVES, { itemId: 12230 }], [LAYER_ONE_HANDED, { itemId: 11554 }]]);
  vi.stubGlobal('fetch', vi.fn(async () => Response.json(data)));
  const lookup = vi.spyOn(atlas, 'originalCharacterFrame').mockImplementation(() => ({ destroyed: false }));
  const warm = () => warmCharacterSet(manager, elf);
  const pose = (frame = 0, direction = 0, group = 1, override = 0) =>
    characterPose(manager, elf, equipment, group, direction, frame, override);
  return { manager, equipment, warm, pose, lookup };
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('Originals equipment transforms', () => {
  it('uses the selected same-slot animation and invalidates only the old pose', async () => {
    const { pose, equipment, warm } = fixture(modular());
    await warm();
    const original = pose();
    const entry = { serial: 876, itemId: 0x7a01, originalsAnimationItemId: 11554, originalsPaperdollItemId: 0xf52 };
    equipment.set(LAYER_ONE_HANDED, entry);
    const alias = pose();
    expect(alias.layers.get(1).rect).toEqual(original.layers.get(1).rect);
    expect(reusableCharacterPose(alias, equipment)).toBe(true);
    entry.originalsAnimationItemId = 0xf52;
    expect(reusableCharacterPose(alias, equipment)).toBe(false);
    expect(pose().layers.get(1).rect).not.toEqual(alias.layers.get(1).rect);
    expect(entry).toMatchObject({ serial: 876, itemId: 0x7a01 });
    equipment.set(LAYER_ONE_HANDED, { itemId: 11554, originalsAnimationItemId: 12230 });
    expect(pose().layers.get(1).rect).toEqual(original.layers.get(1).rect);
  });

  it('moves a robe cuff with the arms and keeps the source slot for dyes and cache validation', async () => {
    const data = modular();
    const rule = data.looks[0].slots[LAYER_ROBE][0];
    rule.cuffs = 'missing';
    expect(parseCharacterSet(data, elf)).toBeNull();
    rule.cuffs = 'glove';
    const { pose, equipment, warm } = fixture(data);
    equipment.set(LAYER_ROBE, { itemId: 200, hue: 37 });
    await warm();
    const first = pose(0);
    const sleeve = first.layers.get(CHARACTER_CUFFS);
    expect(sleeve.sourceLayer).toBe(LAYER_ROBE);
    expect(sleeve.rect.x).not.toBe(pose(3).layers.get(CHARACTER_CUFFS).rect.x);
    expect(first.layers.has(LAYER_GLOVES)).toBe(false);
    expect(equipment.has(CHARACTER_CUFFS)).toBe(false);
    expect(reusableCharacterPose(first, equipment)).toBe(true);
    sleeve.texture.destroyed = true;
    expect(reusableCharacterPose(first, equipment)).toBe(false);
  });

  function swing(...transforms) {
    const data = modular();
    // The dagger and helmet share the old blade layout without a hand attachment.
    data.parts.sword.layout = 'swing';
    const cycle = rows(0, transforms.length).map((row, i) => ({ ...row, ...transforms[i] }));
    data.layouts.swing = { 1: { 0: cycle } };
    return data;
  }

  function pair(first, second) {
    const data = swing({ turn: 32, sx: 0.65, sy: 1.2, z: -5 });
    const look = data.looks[0];
    look.optional.push(LAYER_TWO_HANDED);
    look.slots[LAYER_TWO_HANDED] = [{ items: [0x905], part: 'dagger' }];
    data.parts.sword.attach = first;
    data.parts.dagger.attach = second;
    for (const [i, row] of data.layouts.body[1][0].entries()) {
      const left = [39, 44, 16], right = [7, 48, -4];
      row.points = { left, right, bow: i < 2 ? left : right, eyes: [60,0] };
    }
    return data;
  }

  it('keeps a staff in its hand and moves a competing grip without changing its cached frame', async () => {
    const { pose, equipment, warm } = fixture(pair('right', 'right'));
    await warm();
    const solo = pose().layers.get(LAYER_ONE_HANDED);
    equipment.set(LAYER_TWO_HANDED, { itemId: 0x905 });
    const together = pose();
    const other = together.layers.get(LAYER_ONE_HANDED);
    expect(together.layers.get(LAYER_TWO_HANDED)).toMatchObject({ attach: 'right', z: -4 });
    expect(other).toMatchObject({ attach: 'left', z: 16, itemId: solo.itemId });
    const { angle, sx, sy } = other.transform;
    expect(angle).toBe(-solo.transform.angle);
    expect(sx).toBe(-0.65);
    const x = (19 / 4 - other.cx) * sx, y = (-2 - other.cy) * sy;
    expect(x * Math.cos(angle) - y * Math.sin(angle)).toBeCloseTo(5, 10);
    expect(x * Math.sin(angle) + y * Math.cos(angle)).toBeCloseTo(-9, 10);
    expect(together.order.indexOf(LAYER_ONE_HANDED)).toBeGreaterThan(together.order.indexOf(0));
    equipment.delete(LAYER_TWO_HANDED);
    expect(reusableCharacterPose(together, equipment)).toBe(false);
    expect(pose().layers.get(LAYER_ONE_HANDED)).toEqual(solo);
  });

  it('follows changes of the bow hand, leaving non-conflicting shields and single weapons untouched', async () => {
    const { pose, equipment, warm } = fixture(pair('bow', 'left'));
    equipment.set(LAYER_TWO_HANDED, { itemId: 0x905 });
    await warm();
    expect(pose(0).layers.get(LAYER_ONE_HANDED).attach).toBe('bow');
    expect(pose(0).layers.get(LAYER_TWO_HANDED)).toMatchObject({ attach: 'right', z: -4, transform: { sx: -1 } });
    expect(pose(2).layers.get(LAYER_TWO_HANDED)).toMatchObject({ attach: 'left', z: 16 });
    expect(pose(2).layers.get(LAYER_TWO_HANDED).transform).toBeUndefined();
    equipment.delete(LAYER_ONE_HANDED);
    expect(pose(0).layers.get(LAYER_TWO_HANDED).attach).toBe('left');
  });

  it('ignores a covered second weapon when assigning hands', async () => {
    const data = pair('right', 'right');
    data.looks[0].slots[LAYER_ROBE][0].hide.push(LAYER_TWO_HANDED);
    const { pose, equipment, warm } = fixture(data);
    equipment.set(LAYER_TWO_HANDED, { itemId: 0x905 });
    equipment.set(LAYER_ROBE, { itemId: 200 });
    await warm();
    expect(pose().layers.get(LAYER_ONE_HANDED)).toMatchObject({ attach: 'right', z: -5 });
    expect(pose().layers.has(LAYER_TWO_HANDED)).toBe(false);
  });

  it('keeps the face in front when a transferred grip would sweep across the eyes', async () => {
    const data = pair('right', 'right');
    const [first, second] = data.layouts.body[1][0];
    first.points.eyes = [...first.points.left];
    delete second.points.eyes;
    second.points.head = [39,27];
    const { pose, equipment, warm } = fixture(data);
    equipment.set(LAYER_TWO_HANDED, { itemId: 0x905 });
    await warm();
    for (const i of [0,1]) {
      const sample = pose(i);
      expect(sample.layers.get(LAYER_ONE_HANDED)).toMatchObject({ attach: 'left', z: -5 });
      expect(sample.order.indexOf(LAYER_ONE_HANDED)).toBeLessThan(sample.order.indexOf(0));
    }
    expect(pose(2).layers.get(LAYER_ONE_HANDED).z).toBe(16);
  });

  it('keeps the grip on the palm under rotation and independent local-axis stretch', async () => {
    const { pose, warm } = fixture(swing({ turn: 90, sx: 2, sy: 0.5 }));
    await warm();
    const first = pose(0).layers.get(LAYER_ONE_HANDED);
    // Palm (2, -9.5) becomes (-4.75, -4) in sword coordinates.
    expect(first.cx).toBeCloseTo(9.5, 10);
    expect(first.cy).toBeCloseTo(2, 10);
    expect(first.transform).toMatchObject({ angle: Math.PI / 2, sx: 2, sy: 0.5 });
    const last = pose(3).layers.get(LAYER_ONE_HANDED);
    expect(last.cx).toBeCloseTo(9.5, 10);
    expect(last.cy).toBeCloseTo(3.5, 10);
    expect(last.rect).toBe(first.rect);
    expect(first.cy).toBeCloseTo(2, 10);
    expect(pose(0).layers.get(LAYER_ONE_HANDED).cy).toBeCloseTo(2, 10);
  });

  it('maps a ten-step override to four body poses and three different blade transforms', async () => {
    const transforms = [{ turn: -37, sx: 0.75, sy: 1.4 }, { sx: 1.8 }, { turn: 63, sy: 0.4 }];
    const { pose, warm } = fixture(swing(...transforms));
    await warm();
    for (const [frame, phase, body, blade] of [
      [0, 0, 0, 0], [3, 3, 1, 0], [4, 4, 1, 1], [6, 6, 2, 1],
      [7, 7, 2, 2], [-1, 9, 3, 2], [10, 0, 0, 0],
    ]) {
      const sample = pose(frame, 0, 1, 10);
      expect(sample).toMatchObject({ phase, count: 4, body: { rect: { x: 128 + 48 * body } } });
      const piece = sample.layers.get(LAYER_ONE_HANDED);
      expect(piece.rect.x).toBe(192 + 48 * blade);
      const { turn = 0, sx = 1, sy = 1 } = transforms[blade];
      const angle = turn * Math.PI / 180;
      expect(piece.transform).toMatchObject({ angle, sx, sy });
      // Apply the forward sprite transform to the original grip, independently
      // of the inverse used by characterPose to calculate the sprite anchor.
      const x = (19 / 4 - piece.cx) * sx, y = (-2 - piece.cy) * sy;
      expect(x * Math.cos(angle) - y * Math.sin(angle)).toBeCloseTo((8 + body) / 4, 10);
      expect(x * Math.sin(angle) + y * Math.cos(angle)).toBeCloseTo(-9.5, 10);
      expect(piece.z).toBe(body < 2 ? 1 : -4);
    }
  });

  it('accepts inclusive transform limits, defaults and untransformed frames in one cycle', async () => {
    const data = swing({ turn: -180, sx: 0.2, sy: 2 }, { turn: 180, sx: 2, sy: 0.2 }, { turn: 0 }, {});
    const { pose, warm } = fixture(data);
    await warm();
    const at = i => pose(i).layers.get(LAYER_ONE_HANDED);
    expect(at(0).transform).toMatchObject({ angle: -Math.PI, sx: 0.2, sy: 2 });
    expect(at(1).transform).toMatchObject({ angle: Math.PI, sx: 2, sy: 0.2 });
    expect(at(2).transform).toEqual({ angle: 0, cos: 1, sin: 0, sx: 1, sy: 1 });
    expect(at(3).transform).toBeUndefined();
    expect(at(3)).toMatchObject({ cx: 2, cy: 7.5 });
  });

  it('rejects invalid turns, scales and transforms without an attachment', () => {
    for (const turn of [-181, 181, 0.5, NaN, Infinity, '90', null]) {
      expect(parseCharacterSet(swing({ turn }), elf)).toBeNull();
    }
    for (const axis of ['sx', 'sy']) {
      for (const value of [-1, 0, 0.199, 2.001, NaN, Infinity, '1', null]) {
        expect(parseCharacterSet(swing({ [axis]: value }), elf)).toBeNull();
      }
    }
    for (const layout of ['body', 'hand']) {
      const data = modular();
      data.layouts[layout][1][0][0].turn = 45;
      expect(parseCharacterSet(data, elf)).toBeNull();
    }
  });
});

describe('Originals shared equipment and attachment points', () => {
  it('shares indexed grip transforms within a weapon and rejects broken references', () => {
    const data = modular();
    const weapon = data.parts.sword;
    weapon.layout = 'swing';
    weapon.frames = [{ ...rows(0, 1)[0], turn: -30 }, { ...rows(96, 1)[0], turn: 74 }];
    data.layouts.swing = { '*': { 0: [0, 1, 0], 4: [1] } };
    expect(parseCharacterSet(data, elf)).toBeTruthy();
    for (const invalid of [-1, 2, null, '0', 0.5]) {
      data.layouts.swing['*'][0][1] = invalid;
      expect(parseCharacterSet(data, elf)).toBeNull();
    }
    data.layouts.swing['*'][0][1] = 1;
    weapon.frames[1].turn = 181;
    expect(parseCharacterSet(data, elf)).toBeNull();
  });

  it('moves a single crop with the sampled head across different scales, phases, actions and facings', async () => {
    const { pose, equipment, warm } = fixture(modular());
    equipment.set(LAYER_HAIR, { itemId: 8244 });
    await warm();
    const first = pose().layers.get(LAYER_HAIR);
    expect(first).toMatchObject({ rect: { x: 20, y: 38 }, w: 10, h: 9, cx: 3, cy: 12.5, z: 5 });
    const moving = pose(3).layers.get(LAYER_HAIR);
    expect(moving).toMatchObject({ cx: 0, cy: 13.25 });
    expect(moving.rect).toBe(first.rect);
    expect(pose(6, 0, 1, 8).layers.get(LAYER_HAIR)).toMatchObject({ cx: 0, cy: 13.25 });
    expect(pose(0, 0, 4).layers.get(LAYER_HAIR).rect).toBe(first.rect);
    expect(pose(0, 4).layers.get(LAYER_HAIR).rect.x).toBe(40);
    expect(first.cx).toBe(3);
    expect(pose(0, 0, 30)).toBeNull();
  });

  it('uses frame depth before hand depth before the part default', async () => {
    const data = modular();
    data.layouts.blade[4][0][0].z = -8;
    data.layouts.body[1][0][1].points.palm.pop();
    const { pose, warm } = fixture(data);
    await warm();
    expect(pose(0).order).toEqual([0, LAYER_ONE_HANDED, LAYER_GLOVES]);
    expect(pose(0).layers.get(LAYER_ONE_HANDED)).toMatchObject({ z: 1, cx: 2.75, cy: 7.5 });
    expect(pose(1).layers.get(LAYER_ONE_HANDED).z).toBe(2);
    expect(pose(2).order).toEqual([LAYER_ONE_HANDED, 0, LAYER_GLOVES]);
    expect(pose(0, 0, 4).layers.get(LAYER_ONE_HANDED).z).toBe(-8);
  });

  it('uses explicit cycles instead of wildcard directions and refuses missing points even during loading', async () => {
    const data = modular();
    data.layouts.hair[1] = { 0: rows(0, 2) };
    delete data.layouts.body[1][0][0].points.head;
    const { pose, manager, equipment, warm, lookup } = fixture(data);
    equipment.set(LAYER_HAIR, { itemId: 8244 });
    await warm();
    expect(pose(2).layers.get(LAYER_HAIR).rect.x).toBe(64);
    expect(pose(2, 4)).toBeNull();
    const pending = Symbol('pending');
    lookup.mockReturnValue(null);
    const draw = frame => characterPose(manager, elf, equipment, 1, 0, frame, 0, pending);
    expect(draw(0)).toBeNull();
    expect(draw(1)).toBe(pending);
    equipment.delete(LAYER_HAIR);
    expect(draw(0)).toBe(pending);
  });

  it('skips covered layers entirely and rechecks an item changed under the same helmet', async () => {
    const { pose, equipment, warm, lookup } = fixture(modular());
    equipment.set(LAYER_HAIR, { itemId: 8244 });
    equipment.set(LAYER_BEARD, { itemId: 8256 });
    equipment.set(LAYER_HELM, { itemId: 100 });
    await warm();
    const closed = pose();
    expect(closed.order).toEqual([0, LAYER_ONE_HANDED, LAYER_GLOVES, LAYER_HELM]);
    expect(lookup.mock.calls.some(([, sheet]) => sheet.file.includes('hair'))).toBe(false);
    expect(reusableCharacterPose(closed, equipment)).toBe(true);
    equipment.get(LAYER_HAIR).itemId = 8245;
    expect(reusableCharacterPose(closed, equipment)).toBe(false);
    const changed = pose();
    expect(reusableCharacterPose(changed, equipment)).toBe(true);
    equipment.get(LAYER_HELM).itemId = 101;
    expect(reusableCharacterPose(changed, equipment)).toBe(false);
    expect(pose().layers.has(LAYER_BEARD)).toBe(true);
    expect(pose().layers.has(LAYER_HAIR)).toBe(false);
    equipment.delete(LAYER_HELM);
    expect(pose().layers.get(LAYER_HAIR).itemId).toBe(8245);
  });

  it('never draws unknown gear and never applies a mask from a covered item', async () => {
    const { pose, equipment, warm } = fixture(modular());
    equipment.set(LAYER_HAIR, { itemId: 9999 });
    equipment.set(LAYER_HELM, { itemId: 100 });
    await warm();
    expect(pose().layers.has(LAYER_HAIR)).toBe(false);
    equipment.set(LAYER_ROBE, { itemId: 200 });
    expect(pose()).toBeNull();
    equipment.get(LAYER_HAIR).itemId = 8244;
    expect(pose().order).toEqual([0, LAYER_ONE_HANDED, LAYER_ROBE, LAYER_HAIR]);
    equipment.delete(LAYER_GLOVES);
    expect(pose()).toBeNull();
  });

  it('rejects invalid anchors, unsupported base tracks and invalid or circular covering rules', () => {
    for (const change of [
      data => { data.layouts.body[1][0][0].points = []; },
      data => { data.layouts.body[1][0][0].points.head = [0.25, 0]; },
      data => { data.layouts.body[1][0][0].points.head = [0, 0, 128]; },
      data => { data.layouts.body[1][0][0].points.head = [0, 0, -1, 2]; },
      data => { data.layouts.body['*'] = data.layouts.body[1]; },
      data => { data.parts.skin.attach = 'head'; },
      data => { data.parts.hair.attach = ''; },
      data => { data.looks[0].slots[LAYER_HELM][0].hide = [LAYER_SHIRT]; },
      data => { data.looks[0].slots[LAYER_HELM][0].hide = [LAYER_HAIR, LAYER_HAIR]; },
      data => { data.looks[0].slots[LAYER_HELM][0].hide = [LAYER_HELM]; },
      data => { data.looks[0].slots[LAYER_HELM][0].hide = [LAYER_ROBE]; },
    ]) {
      const data = modular();
      change(data);
      expect(parseCharacterSet(data, elf)).toBeNull();
    }
  });
});

describe('Originals character set selection', () => {
  it('leaves Classic, custom actors, non-people and mismatched catalog paths untouched', () => {
    const { manager, warm, pose, lookup } = fixture();
    manager.graphicsVersion = 'classic';
    expect(warm()).toBeNull();
    expect(pose()).toBeNull();
    manager.graphicsVersion = 'originals';
    manager._customMobileBodies.set(elf, {});
    expect(pose()).toBeNull();
    manager._customMobileBodies.clear();
    manager._originalArt.characterSets[elf].world = world(606);
    expect(pose()).toBeNull();
    manager._originalArt.characterSets[123] = { world: world(123) };
    expect(warmCharacterSet(manager, 123)).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
    expect(lookup).not.toHaveBeenCalled();
  });

  it('reuses live drawings across dyes but not a changed weapon, optional slot, or evicted art', async () => {
    const { pose, warm, equipment } = fixture();
    await warm();
    const original = pose();
    equipment.get(LAYER_ONE_HANDED).hue = 33;
    expect(reusableCharacterPose(original, equipment)).toBe(true);
    equipment.get(LAYER_ONE_HANDED).itemId = 0xf52;
    expect(reusableCharacterPose(original, equipment)).toBe(false);
    equipment.delete(LAYER_ONE_HANDED);
    equipment.set(LAYER_HAIR, { itemId: 8244 });
    const hair = pose();
    expect(reusableCharacterPose(hair, equipment)).toBe(true);
    equipment.delete(LAYER_HAIR);
    equipment.set(LAYER_ONE_HANDED, { itemId: 11554 });
    expect(reusableCharacterPose(hair, equipment)).toBe(false);
    original.layers.get(LAYER_GLOVES).texture.destroyed = true;
    expect(reusableCharacterPose(original, equipment)).toBe(false);
    const next = pose();
    next.body.texture.destroyed = true;
    expect(reusableCharacterPose(next, equipment)).toBe(false);
  });

  it('keeps the previous pose only during an atlas miss for supported clothing', async () => {
    const { manager, equipment, warm, lookup } = fixture();
    await warm();
    const pending = Symbol('pending');
    const resolve = group => characterPose(manager, elf, equipment, group, 0, 0, 0, pending);
    lookup.mockReturnValue(null);
    expect(resolve(1)).toBe(pending);
    expect(resolve(255)).toBeNull();
    equipment.set(LAYER_SHIRT, { itemId: 123 });
    expect(resolve(1)).toBeNull();
  });

  it('warms a single manifest and computes logical anchors, crops and dye settings per part', async () => {
    const { pose, warm, lookup } = fixture();
    expect(pose()).toBeNull();
    expect(lookup).not.toHaveBeenCalled();
    await Promise.all([warm(), warm()]);
    expect(fetch).toHaveBeenCalledExactlyOnceWith(world(elf), expect.objectContaining({ cache: 'force-cache' }));
    const result = pose();
    expect(result.body).toMatchObject({ atlas: sheet('body'), w: 11, h: 22, cx: 4.75, cy: -2, dye: 'skin' });
    expect(result.layers.get(LAYER_ONE_HANDED)).toMatchObject({
      atlas: sheet('gear'), rect: { x: 192, y: 16, w: 44, h: 88 }, dye: 'none',
    });
    expect(result.layers.get(LAYER_GLOVES)).toMatchObject({ rect: { x: 96, y: 0 }, dye: 'partial', mix: 0.6 });
    expect(result.order).toEqual([0, LAYER_ONE_HANDED, LAYER_GLOVES]);
    expect(lookup).toHaveBeenCalledTimes(3);
  });

  it('ignores only declared layers and nonwearable slots, rejecting unrecognised visible equipment', async () => {
    const { equipment, warm, pose, lookup } = fixture();
    await warm();
    for (const layer of [LAYER_HAIR, LAYER_BACKPACK, LAYER_BANK, LAYER_MOUNT]) equipment.set(layer, { itemId: 123 });
    expect(pose().layers.size).toBe(2);
    lookup.mockClear();
    equipment.set(LAYER_SHIRT, { itemId: 123 });
    expect(pose()).toBeNull();
    expect(lookup).not.toHaveBeenCalled();
  });

  it('reselects pieces after in-place swaps and distinguishes optional and required equipment', async () => {
    const { equipment, warm, pose } = fixture();
    await warm();
    const original = pose();
    equipment.get(LAYER_GLOVES).itemId = 12231;
    equipment.get(LAYER_ONE_HANDED).itemId = 0xf52;
    const swapped = pose();
    expect(swapped.layers.get(LAYER_GLOVES).rect).toEqual(original.layers.get(LAYER_GLOVES).rect);
    expect(swapped.layers.get(LAYER_ONE_HANDED).rect.x).toBe(256);
    equipment.get(LAYER_ONE_HANDED).itemId = 999;
    expect(pose()).toBeNull();
    equipment.delete(LAYER_ONE_HANDED);
    expect(pose().order).toEqual([0, LAYER_GLOVES]);
    equipment.delete(LAYER_GLOVES);
    expect(pose()).toBeNull();
    expect(fetch).toHaveBeenCalledOnce();
  });

  it('switches the complete look when gloves are removed and never borrows pieces from it', async () => {
    const data = manifest();
    data.parts.bare = { atlas: 0, layout: 'body', dx: 240 };
    data.looks.push({ body: 'bare', slots: {} });
    const { equipment, warm, pose } = fixture(data);
    await warm();
    const dressed = pose();
    equipment.delete(LAYER_GLOVES);
    expect(pose()).toBeNull();
    equipment.clear();
    const bare = pose();
    expect(bare.fit).not.toBe(dressed.fit);
    expect(bare.order).toEqual([0]);
    expect(bare.body.rect.x).toBe(240);
    equipment.set(LAYER_GLOVES, { itemId: 12230 });
    expect(pose().fit).toBe(dressed.fit);
  });

  it('samples each track on one clock, wraps phases and applies direction-specific depth', async () => {
    const { warm, pose } = fixture();
    await warm();
    for (const [frame, override, phase, body, hand] of [
      [1, 0, 1, 48, 96], [2, 0, 2, 96, 144], [5, 0, 1, 48, 96], [-1, 0, 3, 144, 144],
      [3, 8, 3, 48, 96], [4, 8, 4, 96, 144],
    ]) {
      const result = pose(frame, 0, 1, override);
      expect(result.phase).toBe(phase);
      expect(result.body.rect.x).toBe(body);
      expect(result.layers.get(LAYER_GLOVES).rect.x).toBe(hand);
      expect(result.layers.get(LAYER_ONE_HANDED).rect.x).toBe(192);
    }
    const turned = pose(3, 4);
    expect(turned.body.rect.y).toBe(96);
    expect(turned.order).toEqual([LAYER_GLOVES, 0, LAYER_ONE_HANDED]);
    expect(pose(3, 0, 4)).toMatchObject({ count: 1, phase: 0, body: { rect: { y: 192 } } });
  });

  it('returns no partial pose for unsupported actions, directions or missing item clips', async () => {
    const data = manifest();
    delete data.layouts.blade[1][4];
    delete data.layouts.hand[4];
    const { warm, pose, equipment } = fixture(data);
    await warm();
    expect(pose(0, 0, 12)).toBeNull();
    expect(pose(0, 2)).toBeNull();
    expect(pose(0, 4)).toBeNull();
    expect(pose(0, 0, 4)).toBeNull();
    equipment.delete(LAYER_ONE_HANDED);
    expect(pose(0, 4).order).toEqual([0, LAYER_GLOVES]);
  });

  it('requests every piece but publishes none while a texture is cold or destroyed', async () => {
    const { lookup, warm, pose } = fixture();
    await warm();
    lookup.mockReturnValueOnce(null);
    expect(pose()).toBeNull();
    expect(lookup).toHaveBeenCalledTimes(3);
    lookup.mockReturnValueOnce({ destroyed: false }).mockReturnValueOnce({ destroyed: true });
    expect(pose()).toBeNull();
    expect(lookup).toHaveBeenCalledTimes(6);
    expect(pose().layers.size).toBe(2);
  });

  it.each([0, 1])('rejects a pose if the final texture evicts earlier texture %i', async index => {
    const { lookup, warm, pose } = fixture();
    await warm();
    const textures = [{ destroyed: false }, { destroyed: false }];
    lookup.mockReturnValueOnce(textures[0]).mockReturnValueOnce(textures[1]).mockImplementationOnce(() => {
      textures[index].destroyed = true;
      return { destroyed: false };
    });
    expect(pose()).toBeNull();
  });

  it('retries a failed manifest after backing off and stops using it when the catalog changes', async () => {
    const { manager, warm, pose } = fixture();
    let now = 100;
    vi.spyOn(Date, 'now').mockImplementation(() => now);
    fetch.mockResolvedValueOnce(new Response(null, { status: 503 }));
    await warm();
    expect(pose()).toBeNull();
    expect(fetch).toHaveBeenCalledOnce();
    now += 10_001;
    await warm();
    expect(pose().layers.size).toBe(2);
    manager._originalArt.characterSets[elf].world = world(elf).replace('a'.repeat(64), 'b'.repeat(64));
    expect(pose()).toBeNull();
    await warm();
    expect(pose().layers.size).toBe(2);
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  it('rejects invalid crops, missing parts, colliding rules and invalid ignore lists', () => {
    for (const change of [
      data => { data.layouts.body[1][0][0].x = null; },
      data => { data.layouts.blade[1][0][0].y = false; },
      data => { data.layouts.hand[1][0][0].x = -1; },
      data => { data.parts.sword.dx = 510; },
      data => { delete data.parts.glove; },
      data => { data.looks[0].slots[LAYER_ONE_HANDED][1].items.push(11554); },
      data => { data.looks[0].ignore.push(LAYER_GLOVES); },
      data => { data.looks[0].optional.push(LAYER_SHIRT); },
    ]) {
      const data = manifest();
      change(data);
      expect(parseCharacterSet(data, elf)).toBeNull();
    }
  });
});
