// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CanvasTextMetrics, Texture } from 'pixi.js';
import { assets } from '../src/assets/asset-manager.js';
import { loadGfxV2Texture } from '../src/assets/gfxv2.js';
import { ORIGINALS_PAPERDOLL_FIT_FORMAT } from '../src/assets/original-art-index.js';
import { fittedPaperdollTexture, originalPaperdollFit, originalPaperdollFitKey,
  paperdollStack } from '../src/assets/originals-wearable-fit.js';
import { dragDrop } from '../src/managers/drag-drop.js';
import { paperdollBodyGump } from '../src/shared/bodies.js';
import { figureParts, paperdollEquipment, PaperdollGump } from '../src/ui/gumps/paperdoll-gump.js';
import { portraitLayers, renderPaperdollPortrait } from '../src/ui/npc-paperdoll-portrait.js';
import { world } from '../src/world/world.js';

vi.mock('../src/assets/gfxv2.js', async original => ({
  ...await original(), loadGfxV2Texture: vi.fn(), trackGfxV2Texture: vi.fn(),
}));

const root = '/custom/nodeuo-originals/';
const path = (body, key = 'a') => root + 'fits/paperdoll-' + body + '-' + key.repeat(64) + '.json';
const plate = name => ({ file: root + 'art/characters/' + name + '.png', scale: 4, w: 260, h: 237, dyeMode: 'full' });
const item = (layer, itemId, paperdollGumpId) => ({ layer, itemId, paperdollGumpId, hue: layer * 27, serial: 500 + layer });
const mob = (equipment, body = 400) => ({ body, serial: 0x2100, equipment: new Map(equipment.map(e => [e.layer, e])) });
const cape = item(20, 0x152c), parcel = item(2, 0x0e3c), shirt = item(5, 0x1517, 50434);
const original = new Map(), textures = new Map();
let front, legacy;

function install(body = 400) {
  const bodyId = paperdollBodyGump(body);
  front = { schemaVersion: 1, format: ORIGINALS_PAPERDOLL_FIT_FORMAT, wearer: body, registration: 'front',
    requireItemBinding: true,
    paperdolls: { [bodyId]: plate('body'), 52001: plate('cape'), 52002: plate('parcel'), 52003: plate('shirt') },
    itemOverrides: { [shirt.itemId]: { gumpId: 52003 }, [cape.itemId]: { gumpId: 52001 } },
    layerOverrides: { 2: { [parcel.itemId]: { gumpId: 52002 } } } };
  assets._originalArt = { characterSets: { [body]: { paperdoll: path(body) } } };
  return front;
}

beforeEach(() => {
  for (const [k, value] of Object.entries({
    graphicsVersion: 'originals', _originalArt: null, tiledata: { statics: {} }, gumpAtlas: { tiles: {} },
    _originalPaperdollManifests: new Map(), _gumpTextures: new Map(),
    _originalWearableTextureLoads: new Map(), _originalWearableTextureFailures: new Set(),
  })) {
    original.set(k, Object.getOwnPropertyDescriptor(assets, k));
    assets[k] = value;
  }
  install();
  vi.spyOn(assets, 'gumpTexture').mockResolvedValue(Texture.WHITE);
  vi.stubGlobal('fetch', vi.fn(async file => Response.json(file === path(front.wearer) ? front : legacy)));
  vi.mocked(loadGfxV2Texture).mockImplementation(async (_manager, file) => {
    const texture = new Texture({ source: Texture.WHITE.source });
    textures.set(file, texture);
    return texture;
  });
});

afterEach(() => {
  for (const [k, descriptor] of original) {
    if (descriptor) Object.defineProperty(assets, k, descriptor);
    else delete assets[k];
  }
  for (const texture of textures.values()) texture.destroy(false);
  textures.clear();
  legacy = undefined;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function fit(person) {
  const parts = figureParts(paperdollBodyGump(person.body), paperdollEquipment(person));
  return originalPaperdollFit(assets, person.body, parts, undefined, null, person.equipment);
}

describe('front plates without a native atlas entry', () => {
  it.each([666, 667])('replaces natural wings only while wearing wing armour on body %i', async body => {
    const bodyId = paperdollBodyGump(body);
    install(body);
    front.dyeMix = 0.82;
    front.paperdolls[bodyId].dyeMode = 'skin';
    front.paperdolls[55999] = { ...plate('wingless'), dyeMode: 'skin' };
    front.paperdolls[52004] = { ...plate('wing-armour'), winglessBody: 55999 };
    const armour = item(20, 0x457e);
    front.itemOverrides[armour.itemId] = { gumpId: 52004 };
    const before = await fit(mob([], body));
    const worn = await fit(mob([armour, shirt], body));
    const after = await fit(mob([cape], body));
    expect(worn.textures.get(bodyId)).toBe(textures.get(plate('wingless').file));
    expect(worn.textures.get(bodyId)._uoDyeMix).toBeUndefined();
    expect(worn.textures.get(originalPaperdollFitKey(0, armour.itemId, 20))._uoDyeMix).toBe(0.82);
    expect(after.textures.get(bodyId)).toBe(textures.get(plate('body').file));
    expect(after.textures.get(bodyId)).toBe(before.textures.get(bodyId));
  });

  it.each([
    ['staff', 1, 1, 'alternate', 'staff'],
    ['shield', 1, 2, 'normal', 'shield'],
    ['pair', 1, 3, 'alternate', 'single'],
    ['shield', 2, 2, 'alternate', 'shield'],
    ['pair', 2, 3, 'normal', 'single'],
  ])('keeps the equipped slot when a %s shares a fist with hand %i', async (name, hand, other, first, second) => {
    const book = item(1, hand === 1 ? 0xefa : 0x4c49);
    const key = originalPaperdollFitKey(0, book.itemId, 1);
    const otherKey = originalPaperdollFitKey(0, parcel.itemId, 2);
    front.itemOverrides[book.itemId] = { gumpId: 52004 };
    front.paperdolls[52004] = { ...plate('normal'), hand, alternateHand: 56000 };
    front.paperdolls[56000] = plate('alternate');
    front.paperdolls[52002] = { ...plate(name), hand: other, alternateHand: 56001 };
    front.paperdolls[56001] = plate('single');
    const together = await fit(mob([book, parcel]));
    expect(together.textures.get(key)).toBeDefined();
    expect(together.textures.get(key)).toBe(textures.get(plate(first).file));
    expect(together.textures.get(otherKey)).toBeDefined();
    expect(together.textures.get(otherKey)).toBe(textures.get(plate(second).file));
    expect((await fit(mob([book]))).textures.get(key)).toBe(textures.get(plate('normal').file));
    expect((await fit(mob([parcel]))).textures.get(otherKey)).toBe(textures.get(plate(name).file));
  });

  it.each([1, 2, 3])('changes the body, gloves and cloth for grip %i without changing slot keys', async mask => {
    const bodyId = paperdollBodyGump(400);
    const sword = item(1, 0xf5e), gloves = item(7, 0x1414);
    for (const [eq, id, label] of [[sword, 52004, 'sword'], [gloves, 52005, 'gloves']]) {
      front.itemOverrides[eq.itemId] = { gumpId: id };
      front.paperdolls[id] = plate(label);
    }
    front.paperdolls[52002].grasp = 2;
    front.paperdolls[52004].grasp = 1;
    for (const [id, pose] of [[bodyId, 56000], [52005, 56001], [52003, 56002]]) {
      front.paperdolls[id].grips = { [mask]: pose };
      front.paperdolls[pose] = plate('closed-' + id);
    }
    const equipment = [gloves, shirt, ...[sword, parcel].filter(eq => eq.layer & mask)];
    const closed = await fit(mob(equipment));
    const open = await fit(mob([gloves, shirt]));
    for (const [key, id] of [[bodyId, bodyId], [originalPaperdollFitKey(0, gloves.itemId, 7), 52005],
      [originalPaperdollFitKey(50434, shirt.itemId, 5), 52003]]) {
      expect(closed.textures.get(key)).toBe(textures.get(plate('closed-' + id).file));
      expect(open.textures.get(key)).toBe(textures.get(front.paperdolls[id].file));
    }
  });

  it('lets a face guard hide the beard while keeping an ordinary collar under it', async () => {
    const guard = item(10, 0x2779), beard = item(16, 0x2040), collar = item(10, 0x1413);
    for (const [eq, id, label] of [[guard, 52004, 'guard'], [beard, 52005, 'beard'], [collar, 52006, 'collar']]) {
      front.itemOverrides[eq.itemId] = { gumpId: id };
      front.paperdolls[id] = { ...plate(label), coversBeard: eq === guard };
    }
    expect((await fit(mob([guard, beard]))).fit.coveredLayers.has(16)).toBe(true);
    expect((await fit(mob([collar, beard]))).fit.coveredLayers.has(16)).toBe(false);
  });

  it('draws hand armour above skirts and below jewelry without moving kilts', () => {
    const rows = [0,8,7,23,22,12,1].map(layer => ({layer}));
    const stack = coversHands => paperdollStack({characterPaperdoll:true, coversHands}, rows).map(r => r.layer);
    expect(stack(true)).toEqual([0,23,22,12,7,8,1]);
    expect(stack(false)).toEqual([0,7,8,23,22,12,1]);
  });

  it.each([400, 401, 605, 606, 666, 667])('binds by layer and item on body %i', async body => {
    install(body);
    const person = mob([cape, parcel, shirt], body);
    const result = await fit(person);
    expect(result.fit.characterPaperdoll).toBe(true);
    for (const [eq, name] of [[cape, 'cape'], [parcel, 'parcel']]) {
      expect(result.textures.get(originalPaperdollFitKey(0, eq.itemId, eq.layer))).toBe(textures.get(plate(name).file));
    }
    expect(result.textures.size).toBe(4);
    assets.graphicsVersion = 'classic';
    expect(paperdollEquipment(person).map(row => row.eq)).toEqual([shirt]);
  });

  it('keeps individual hues and the cloak behind the body in dialogue', async () => {
    const appearance = { body: 400, hue: 45, equipment: [cape, parcel, shirt] };
    expect(portraitLayers(appearance).map(row => row.hue)).toEqual([45, cape.hue, shirt.hue, parcel.hue]);
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage: vi.fn() });
    const layers = [];
    const renderer = { extract: { canvas: ({ target }) => {
      layers.push(...target.children.map(sprite => sprite.texture));
      return document.createElement('canvas');
    } } };
    await renderPaperdollPortrait(renderer, appearance, () => true, { crop: false });
    expect(layers).toEqual(['cape', 'body', 'shirt', 'parcel'].map(name => textures.get(plate(name).file)));
    expect(assets.gumpTexture).not.toHaveBeenCalled();
  });

  it('previews a parcel and updates a cloak dye on the open panel', async () => {
    vi.spyOn(CanvasTextMetrics, 'measureText').mockReturnValue({ width: 60, height: 12 });
    const person = mob([cape, shirt]);
    const player = world.player, held = dragDrop.held, previous = world.mobiles.get(person.serial);
    world.player = person;
    world.mobiles.set(person.serial, person);
    let panel;
    try {
      panel = new PaperdollGump(person.serial, { classicView: true });
      await vi.waitFor(() => expect(panel._originalPaperdollFit?.characterPaperdoll).toBe(true));
      const slot = panel._slots.get(cape.layer);
      expect(slot.visible).toBe(true);
      expect(slot._tex).toBe(textures.get(plate('cape').file));
      person.equipment.set(cape.layer, { ...cape, hue: 1101 });
      panel._refresh();
      expect(slot.hue).toBe(1101);
      dragDrop.held = parcel;
      await panel._showPreview();
      expect(panel._preview._tex).toBe(textures.get(plate('parcel').file));
      expect(panel._preview.hue).toBe(parcel.hue);
      expect(assets.gumpTexture.mock.calls.some(([id]) => id === 0)).toBe(false);
    } finally {
      panel?.dispose();
      dragDrop.held = held;
      world.player = player;
      if (previous) world.mobiles.set(person.serial, previous);
      else world.mobiles.delete(person.serial);
    }
  });

  it('omits an invisible unbound item while requiring a complete fit for visible ones', async () => {
    const hidden = await fit(mob([cape, shirt, item(12, 0xfffe)]));
    expect(hidden.fit.coveredLayers.has(12)).toBe(true);
    expect(hidden.textures.size).toBe(3);
    expect(await fit(mob([cape, shirt, item(12, 0xfffe, 50100)]))).toBeNull();
  });

  it('never mistakes a matching native gump for the compact plate of another item', async () => {
    const belt = item(12, 0xfffe, 52001);
    const result = await fit(mob([cape]));
    expect(await fittedPaperdollTexture(assets, result.fit, 52001, belt.itemId, belt.layer)).toBeNull();
    expect(await fit(mob([belt]))).toBeNull();
  });

  it('rejects invalid item binding policy flags', async () => {
    front.requireItemBinding = 'yes';
    expect(await fit(mob([shirt]))).toBeNull();
  });

  it('removes character-only slots before falling back to an older frontal set', async () => {
    legacy = { ...front, itemOverrides: {}, layerOverrides: {},
      paperdolls: { 12: plate('old-body'), 50434: plate('old-shirt'), 50100: plate('old-belt') } };
    assets._originalArt.paperdollFits = { 400: { file: path(400, 'b') } };
    const result = await fit(mob([cape, shirt, item(12, 0xfffe, 50100)]));
    expect(result.fit.file).toBe(path(400, 'b'));
    expect(result.textures.size).toBe(3);
    expect(assets.gumpTexture).not.toHaveBeenCalled();
  });
});

it('retains the boots, sleeves, vest and both hands in a frontal vendor outfit', () => {
  const person = mob([item(3, 0x170b, 50477), item(4, 0x1411, 50540), item(13, 0x13cc, 50542),
    item(19, 0x13cd, 50541), item(22, 0x153d, 50465), item(1, 0x0f61, 50618), item(2, 0x0a15, 50500), shirt]);
  const rows = paperdollEquipment(person);
  expect(rows.map(row => row.layer)).toEqual([5, 4, 3, 19, 13, 22, 1, 2]);
  assets.graphicsVersion = 'classic';
  const classic = paperdollEquipment(person);
  expect(classic.map(row => row.layer)).toEqual([5, 4, 22, 2]);
  expect(rows.filter(row => !row.characterOnly)).toEqual(classic);
});

it('puts the ring and bracelet over gloves while keeping earrings and held items above them', () => {
  const native = [0, 5, 8, 14, 7, 18, 1, 2].map(layer => ({ layer }));
  const stack = paperdollStack({ characterPaperdoll: true }, native);
  expect(stack.map(row => row.layer)).toEqual([0, 5, 7, 8, 14, 18, 1, 2]);
  expect(paperdollStack(null, native).map(row => row.layer)).toEqual([0, 5, 8, 14, 7, 18, 1, 2]);
});

it('keeps the shirt hem over the waistband on the shared frontal pose only', () => {
  const native = [0, 5, 4, 3, 13, 12].map(layer => ({ layer }));
  expect(paperdollStack({ characterPaperdoll: true }, native).map(row => row.layer)).toEqual([0, 4, 5, 3, 13, 12]);
  expect(paperdollStack(null, native).map(row => row.layer)).toEqual([0, 5, 4, 3, 13, 12]);
});
