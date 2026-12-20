// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Texture } from 'pixi.js';
import { assets } from '../src/assets/asset-manager.js';
import { loadGfxV2Texture } from '../src/assets/gfxv2.js';
import { ORIGINALS_PAPERDOLL_FIT_FORMAT } from '../src/assets/original-art-index.js';
import { fittedPaperdollTexture, originalPaperdollFit, originalPaperdollFitKey, originalsFitDescriptor,
  originalsPaperdollFitDescriptor, originalPaperdollWearer } from '../src/assets/originals-wearable-fit.js';
import { paperdollBodyGump } from '../src/shared/bodies.js';
import { artworkHueMode, paperdollSkinHue } from '../src/renderer/hue-filter.js';
import { dragDrop } from '../src/managers/drag-drop.js';
import { world } from '../src/world/world.js';
import { Gump } from '../src/ui/gump.js';
import { GumpPic } from '../src/ui/controls/gump-pic.js';
import { PaperDollInteractable } from '../src/ui/controls/paper-doll-interactable.js';
import { PaperdollGump, paperdollEquipment } from '../src/ui/gumps/paperdoll-gump.js';
import { renderPaperdollPortrait } from '../src/ui/npc-paperdoll-portrait.js';

vi.mock('../src/assets/gfxv2.js', async original => ({
  ...await original(), loadGfxV2Texture: vi.fn(), trackGfxV2Texture: vi.fn(),
}));

const prefix = '/custom/nodeuo-originals/';
const path = (wearer, hash = 'a') => prefix + 'fits/paperdoll-' + wearer + '-' + hash.repeat(64) + '.json';
const plate = (name, dyeMode) => ({ file: prefix + 'art/gumps/' + name + '.png', scale: 4, w: 260, h: 237, dyeMode });
const shirt = { itemId: 5399, gumpId: 50434 };
const key = originalPaperdollFitKey(shirt.gumpId, shirt.itemId);
const wearable = { serial: 876, itemId: shirt.itemId, layer: 5, hue: 57, paperdollGumpId: shirt.gumpId };
const docs = new Map(), textures = new Map(), saved = new Map();

function setup(wearer = 400) {
  const body = paperdollBodyGump(wearer);
  const manifest = { schemaVersion: 1, format: ORIGINALS_PAPERDOLL_FIT_FORMAT, wearer, registration: 'front',
    dyeMix: .65, paperdolls: { [body]: plate('body', 'skin'), 51001: plate('shirt', 'partial') },
    itemOverrides: { [shirt.itemId]: { gumpId: 51001 } }, outfitKey: '5399' };
  docs.set(path(wearer), manifest);
  docs.set(path(wearer, 'b'), { schemaVersion: 1, format: ORIGINALS_PAPERDOLL_FIT_FORMAT, wearer, registration: 'front',
    paperdolls: { [body]: plate('old-body', 'skin'), [shirt.gumpId]: plate('old-shirt'), 50477: plate('old-boots') } });
  const manager = {
    graphicsVersion: 'originals', _customMobileBodies: new Set(), _gumpTextures: new Map(),
    _originalPaperdollManifests: new Map(), _originalWearableTextureLoads: new Map(),
    _originalWearableTextureFailures: new Set(), _gfxV2RetryAt: new Map(),
    _decodePool: { run: (_id, task) => task() }, _capCache() {}, _cacheLimit() {},
    _originalArt: { characterSets: { [wearer]: { paperdoll: path(wearer) } },
      paperdollFits: { [wearer]: { file: path(wearer, 'b') } } },
  };
  return { manager, body, manifest };
}

function setupOutfit() {
  const { manager, manifest } = setup();
  const set = manager._originalArt.characterSets[400];
  const outfitKey = '5399-5433-5899';
  const file = path(400, 'c');
  set.paperdollOutfits = { [outfitKey]: file };
  const trousers = { layer: 4, itemId: 5433, gumpId: 50430 };
  const shoes = { layer: 3, itemId: 5899, gumpId: 50477 };
  const parts = [12, shirt, trousers, shoes];
  const equipment = new Map([[21, { layer: 21, itemId: 3701 }], [3, shoes], [4, trousers],
    [5, wearable], [25, { layer: 25, itemId: 0x3e9f }]]);
  const exact = { ...manifest, outfitKey, paperdolls: {
    12: plate('outfit-body', 'skin'), 51001: plate('outfit-shirt'), 51002: plate('long'), 51003: plate('outfit-boots'),
  }, itemOverrides: { 5399: { gumpId: 51001 }, 5433: { gumpId: 51002 }, 5899: { gumpId: 51003 } } };
  docs.set(file, exact);
  delete manifest.outfitKey;
  manifest.paperdolls[50430] = plate('generic-trousers');
  manifest.paperdolls[50477] = plate('boots');
  docs.get(path(400, 'b')).paperdolls[50430] = plate('old-trousers');
  return { manager, set, manifest, exact, file, parts, equipment, outfitKey };
}

function setupLayers() {
  const { manager, manifest } = setup();
  delete manifest.outfitKey;
  const previous = docs.get(path(400, 'b'));
  const gear = {};
  const add = (name, layer, itemId, gumpId, flags = {}) => {
    const native = 50000 + layer;
    gear[name] = { serial: 20000 + itemId, layer, itemId, hue: layer * 3, paperdollGumpId: native };
    manifest.itemOverrides[itemId] = { gumpId };
    manifest.paperdolls[gumpId] ??= { ...plate(name, 'full'), ...flags };
    previous.paperdolls[native] = plate('old-' + name);
  };
  add('cloak', 20, 0x1515, 51020);
  add('hair', 11, 0x203b, 51011);
  add('otherHair', 11, 0x203c, 51011);
  add('beard', 16, 0x203e, 51016);
  add('helm', 6, 0x1412, 51006, { coversHair: true, coversBeard: true });
  add('cap', 6, 0x1715, 51106, { coversHair: true });
  add('band', 6, 0x1540, 51206);
  add('mask', 6, 0x1541, 51306, { coversBeard: true });
  add('sword', 1, 0x0f5e, 51030);
  add('otherSword', 1, 0x0f5f, 51030);
  add('gloves', 7, 0x13c6, 51007);
  add('armor', 13, 0x1415, 51013, { coversShirt: true });
  add('tunic', 17, 0x1fa1, 51017, { coversShirt: true });
  add('robe', 22, 0x1f03, 51022, { coversShirt: true });
  gear.shirt = wearable;
  return { manager, manifest, gear };
}

function setupSlotPair() {
  const { manager, manifest } = setup();
  delete manifest.outfitKey;
  const pants = { layer: 4, serial: 741, itemId: 0x1539, hue: 53, paperdollGumpId: 50431 };
  const apron = { ...pants, layer: 12, serial: 742, hue: 33 };
  manifest.paperdolls[51002] = plate('pants');
  manifest.paperdolls[51003] = plate('apron');
  manifest.itemOverrides[5433] = { gumpId: 51002 };
  manifest.layerOverrides = { 12: { 5433: { gumpId: 51003 } } };
  return { manager, manifest, pants, apron };
}

// Use real Pixi controls and alpha picking without the unrelated window chrome.
async function withPanel(equipped, check, file = path(400)) {
  const mob = { body: 400, serial: 0x0102aa, equipment: new Map(equipped.map(item => [item.layer, item])) };
  const old = { player: world.player, held: dragDrop.held, mobile: world.mobiles.get(mob.serial) };
  world.player = mob;
  world.mobiles.set(mob.serial, mob);
  const doll = Object.assign(Object.setPrototypeOf(new Gump(), PaperdollGump.prototype), {
    mobileSerial: mob.serial, _slots: new Map(), _unsubs: [], _layoutPrefix: '',
  });
  doll.setSize(260, 237);
  doll._body = doll.add(new GumpPic(12, { textureOverride: Texture.WHITE, loadTexture: async () => Texture.WHITE }));
  const desired = paperdollEquipment(mob);
  for (const { layer, eq, gumpId } of desired) {
    doll._slots.set(layer, doll.add(new PaperDollInteractable({
      gumpId, hue: eq.hue, equipment: eq, layer, loadTexture: async () => Texture.WHITE,
    })));
  }
  try {
    doll._orderPaperdollControls(mob, desired);
    doll._refreshOriginalPaperdollFit(mob, desired);
    await vi.waitFor(() => expect(doll._originalPaperdollFit?.file).toBe(file));
    await check(doll, mob, desired);
  } finally {
    doll.dispose();
    dragDrop.held = old.held;
    world.player = old.player;
    if (old.mobile) world.mobiles.set(mob.serial, old.mobile);
    else world.mobiles.delete(mob.serial);
  }
}

function install(manager) {
  for (const [k, value] of Object.entries(manager)) {
    saved.set(k, Object.getOwnPropertyDescriptor(assets, k));
    assets[k] = value;
  }
}

function deferred() {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
}

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn(async file => new Response(JSON.stringify(docs.get(file)), {
    status: docs.has(file) ? 200 : 404, headers: { 'Content-Type': 'application/json' },
  })));
  vi.mocked(loadGfxV2Texture).mockImplementation(async (_manager, file, { dyeMode }) => {
    const texture = new Texture({ source: Texture.WHITE.source });
    texture._uoDyeMode = dyeMode;
    textures.set(file, texture);
    return texture;
  });
});

afterEach(() => {
  for (const [k, descriptor] of saved) {
    if (descriptor) Object.defineProperty(assets, k, descriptor);
    else delete assets[k];
  }
  for (const texture of textures.values()) texture.destroy(false);
  docs.clear();
  textures.clear();
  saved.clear();
  vi.restoreAllMocks();
  vi.resetAllMocks();
  vi.unstubAllGlobals();
});

describe('character set paperdolls', () => {
  it.each([400, 401, 605, 606, 666, 667])('uses full dye over Classic flags only on authored equipment for %i', async wearer => {
    const { manager, body, manifest } = setup(wearer);
    manifest.paperdolls[51001].dyeMode = 'full';
    const result = await originalPaperdollFit(manager, wearer, [body, shirt]);
    const texture = result.textures.get(key);
    texture._uoGfxV2 = true;
    expect(artworkHueMode(38, texture, true)).toBe(1);
    expect(artworkHueMode(0x4000 | 38, texture)).toBe(1);
    expect(artworkHueMode(0x4000, texture, true)).toBe(0);
    expect(artworkHueMode(38, result.textures.get(body))).toBe(2);
    expect(artworkHueMode(38, { _uoDyeMode: 'full', _uoGfxV2: true }, true)).toBe(2);
    expect(artworkHueMode(0x4000 | 38, { _uoDyeMode: 'full', _uoGfxV2: true })).toBe(2);
    expect(artworkHueMode(38, {}, true)).toBe(2);
  });

  it('keeps canonical fallback dye flags independent when sharing a front manifest', async () => {
    const { manager, body, manifest } = setup();
    manifest.paperdolls[51001].dyeMode = 'full';
    const character = await originalPaperdollFit(manager, 400, [body, shirt]);
    delete manager._originalArt.characterSets;
    manager._originalArt.paperdollFits[400].file = path(400);
    const fallback = await originalPaperdollFit(manager, 400, [body, shirt]);
    expect(artworkHueMode(38, fallback.textures.get(key), true)).toBe(2);
    expect(artworkHueMode(38, character.textures.get(key), true)).toBe(1);
  });

  it.each([400, 401, 605, 606, 666, 667])('uses independent body and item plates for %i', async wearer => {
    const { manager, body } = setup(wearer);
    expect(originalPaperdollWearer(manager, wearer)).toBe(wearer);
    expect(originalsFitDescriptor(manager, wearer)).toBeNull();
    const result = await originalPaperdollFit(manager, wearer, [body, shirt]);
    expect(result.fit.file).toBe(path(wearer));
    expect(result.textures.get(body)).toBe(textures.get(plate('body').file));
    expect(result.textures.get(key)).toBe(textures.get(plate('shirt').file));
    expect(result.textures.get(key)._uoDyeMix).toBe(.65);
    expect(artworkHueMode(38, result.textures.get(key))).toBe(2);
    expect(result.textures.get(body)._uoDyeMix).toBeUndefined();
    expect(loadGfxV2Texture).toHaveBeenCalledWith(manager, plate('body').file,
      expect.objectContaining({ dyeMode: 'skin', width: 260, height: 237, scale: 4 }));
    expect(paperdollSkinHue(0, result.textures.get(body), body)).toBe(wearer >= 666 ? 0x86db : 0x841c);
    expect(fetch).toHaveBeenCalledExactlyOnceWith(path(wearer), { cache: 'force-cache' });
    expect(await fittedPaperdollTexture(manager, result.fit, 51001, 123)).toBeNull();
  });

  it('can also use a general front manifest, with two raw items sharing a native gump', async () => {
    const { manager, manifest } = setup();
    delete manifest.outfitKey;
    manifest.paperdolls[shirt.gumpId] = plate('generic');
    const second = { ...shirt, itemId: 5400 };
    const fit = await originalPaperdollFit(manager, 400, [12, shirt, second]);
    expect(fit.textures.get(key)).toBe(textures.get(plate('shirt').file));
    expect(fit.textures.get(originalPaperdollFitKey(50434, 5400))).toBe(textures.get(plate('generic').file));
    expect(fit.textures.size).toBe(3);
  });

  it('requires an exact visible outfit for a tailored plate set, including when a native ID is shared', async () => {
    const { manager } = setup();
    for (const parts of [[12], [12, shirt, shirt], [12, { ...shirt, itemId: 5400 }], [12, shirt, { itemId: 5899, gumpId: 50477 }]]) {
      const result = await originalPaperdollFit(manager, 400, parts);
      expect(result.fit.file).toBe(path(400, 'b'));
    }
    expect(textures.has(plate('body').file)).toBe(false);
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it.each(['missing', 'registration', 'wearer', 'shape', 'dye', 'item', 'failed', 'patched', 'incomplete'])(
    'returns the whole previous figure if the candidate is %s', async issue => {
      const { manager, manifest } = setup();
      if (issue === 'missing') docs.delete(path(400));
      if (issue === 'registration') manifest.registration = 'classic';
      if (issue === 'wearer') manifest.wearer = 401;
      if (issue === 'shape') manifest.paperdolls[51001].w = 259;
      if (issue === 'dye') manifest.paperdolls[51001].dyeMode = 'unknown';
      if (issue === 'item') manifest.itemOverrides = {};
      if (issue === 'patched') manager._patches = { gumps: new Map([[51001, 50002]]) };
      if (issue === 'incomplete') manifest.complete = false;
      if (issue === 'failed') vi.mocked(loadGfxV2Texture).mockRejectedValueOnce(new Error('decode'));
      const result = await originalPaperdollFit(manager, 400, [12, shirt]);
      expect(result.fit.file).toBe(path(400, 'b'));
      expect(result.textures.get(12)).toBe(textures.get(plate('old-body').file));
      expect(result.textures.get(key)).toBe(textures.get(plate('old-shirt').file));
    });

  it('preserves ordinary gumps and custom shard overrides when no previous fit is available', async () => {
    const { manager } = setup();
    delete manager._originalArt.paperdollFits;
    manager._assetOverrides = { gump: new Map([[50434, { file: 'custom/shirt.png' }]]) };
    expect(await originalPaperdollFit(manager, 400, [12, shirt])).toBeNull();
    expect(loadGfxV2Texture).not.toHaveBeenCalled();
  });

  it('ignores malformed pointers, custom bodies, Classic, and unsupported bodies', async () => {
    const { manager } = setup();
    manager._originalArt.characterSets[400].paperdoll = path(401);
    expect(originalsPaperdollFitDescriptor(manager, 400)).toBe(path(400, 'b'));
    manager._originalArt.characterSets[400].paperdoll = path(400);
    manager._customMobileBodies.add(400);
    expect(await originalPaperdollFit(manager, 400, [12])).toBeNull();
    manager._customMobileBodies.clear();
    manager.graphicsVersion = 'classic';
    expect(await originalPaperdollFit(manager, 400, [12])).toBeNull();
    manager.graphicsVersion = 'originals';
    manager._originalArt.characterSets[402] = { paperdoll: path(402) };
    expect(await originalPaperdollFit(manager, 402, [12])).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('cancels the whole attempt, including fallback, if the set changed during loading', async () => {
    const { manager } = setup();
    const gate = deferred();
    vi.mocked(fetch).mockReturnValueOnce(gate.promise);
    const pending = originalPaperdollFit(manager, 400, [12, shirt]);
    manager._originalArt.characterSets[400].paperdoll = path(400, 'd');
    gate.resolve(new Response(null, { status: 404 }));
    expect(await pending).toBeNull();
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(loadGfxV2Texture).not.toHaveBeenCalled();
  });
});

describe('character set paperdoll outfits', () => {
  it('matches a substitute shirt in the exact outfit while retaining its actual interaction key', async () => {
    const { manager, file, parts, equipment } = setupOutfit();
    const itemId = 0x7a01;
    equipment.set(5, { ...wearable, itemId, originalsAnimationItemId: 0x1efd, originalsPaperdollItemId: shirt.itemId });
    parts[1] = { ...shirt, itemId, layer: 5 };
    const fit = await originalPaperdollFit(manager, 400, parts, undefined, null, equipment);
    expect(fit.fit.file).toBe(file);
    const texture = textures.get(plate('outfit-shirt').file);
    expect(texture).toBeDefined();
    expect(fit.textures.get(originalPaperdollFitKey(shirt.gumpId, itemId, 5))).toBe(texture);
    expect(equipment.get(5)).toMatchObject({ serial: 876, itemId });
  });

  it.each([
    [0x1539, 4, 12], [0x1f00, 22, 4], [0x42b0, 11, 16], [0x26bc, 1, 2],
  ])('uses the layer-specific plate for raw item %i in slot %i or %i', async (itemId, first, second) => {
    const { manager, manifest } = setup();
    delete manifest.outfitKey;
    manifest.paperdolls[51002] = plate('first');
    manifest.paperdolls[51003] = plate('second');
    manifest.itemOverrides[itemId] = { gumpId: 51002 };
    manifest.layerOverrides = { [second]: { [itemId]: { gumpId: 51003 } } };
    const row = { gumpId: 50431, itemId };
    const parts = [12, { ...row, layer: first }, { ...row, layer: second }];
    const result = await originalPaperdollFit(manager, 400, parts);
    expect(result.textures.size).toBe(3);
    for (const [layer, name] of [[first, 'first'], [second, 'second']]) {
      const texture = textures.get(plate(name).file);
      expect(texture).toBeDefined();
      expect(result.textures.get(originalPaperdollFitKey(50431, itemId, layer))).toBe(texture);
      expect(await fittedPaperdollTexture(manager, result.fit, 50431, itemId, layer)).toBe(texture);
    }
  });

  it.each([{ '012': {} }, { 25: {} }, { 4: { 5399: { gumpId: 12 } } },
    { 5: { 5399: { gumpId: 65535 } } }, { 5: null }, []])('rejects invalid layer bindings %j as a unit', async overrides => {
    const { manager, manifest } = setup();
    manifest.layerOverrides = overrides;
    const result = await originalPaperdollFit(manager, 400, [12, { ...shirt, layer: 5 }]);
    expect(result.fit.file).toBe(path(400, 'b'));
    expect(textures.has(plate('body').file)).toBe(false);
  });

  it('only removes a face marker from the exact key when the manifest opts in', async () => {
    const { manager, equipment, parts, file, exact } = setupOutfit();
    const marker = { layer: 15, itemId: 15172, gumpId: 51000 };
    equipment.set(15, marker);
    exact.ignoreFace = true;
    const result = await originalPaperdollFit(manager, 400, [...parts, marker], undefined, null, equipment);
    expect(result.fit.file).toBe(file);
    expect(result.fit.coveredLayers.has(15)).toBe(true);
    expect(result.textures.size).toBe(4);
    expect(await fittedPaperdollTexture(manager, result.fit, 51000, marker.itemId, 15)).toBeNull();
  });

  it.each([true, false])('uses ignoreFace=%s even for a face marker without a native gump', async ignoreFace => {
    const { manager, equipment, parts, file, exact } = setupOutfit();
    equipment.set(15, { layer: 15, itemId: 15172 });
    exact.ignoreFace = ignoreFace;
    const result = await originalPaperdollFit(manager, 400, parts, undefined, null, equipment);
    expect(result.fit.file).toBe(ignoreFace ? file : path(400));
  });

  it('preserves actual face plates in an older front manifest', async () => {
    const { manager, manifest } = setup();
    delete manifest.outfitKey;
    const old = docs.get(path(400, 'b'));
    old.ignoreFace = true;
    old.paperdolls[50015] = plate('old-face');
    old.layerOverrides = { 15: { 2000: { gumpId: 50477 } } };
    const result = await originalPaperdollFit(manager, 400, [12, { layer: 15, itemId: 2000, gumpId: 50015 }]);
    expect(result.fit.file).toBe(path(400, 'b'));
    expect(result.textures.get(originalPaperdollFitKey(50015, 2000, 15))).toBe(textures.get(plate('old-face').file));
    expect(textures.has(plate('old-face').file)).toBe(true);
  });

  it('selects by raw items, excludes the pack and mount, and preserves skin and preview bindings', async () => {
    const { manager, equipment, parts, file } = setupOutfit();
    expect(originalsPaperdollFitDescriptor(manager, 400, equipment)).toBe(file);
    expect(originalsFitDescriptor(manager, 400, equipment)).toBeNull();
    const result = await originalPaperdollFit(manager, 400, parts, undefined, null, equipment);
    expect(result.fit.file).toBe(file);
    const skin = result.textures.get(12);
    expect(paperdollSkinHue(0, skin, 12)).toBe(0x841c);
    expect(paperdollSkinHue(1002, skin, 12)).toBe(1002);
    expect(result.textures.get(originalPaperdollFitKey(50430, 5433, 4))).toBe(textures.get(plate('long').file));
    expect(await fittedPaperdollTexture(manager, result.fit, 51002, 5422)).toBeNull();
    equipment.delete(21);
    equipment.delete(25);
    expect(originalsPaperdollFitDescriptor(manager, 400, equipment)).toBe(file);
    equipment.set(4, { itemId: 5422 });
    expect(originalsPaperdollFitDescriptor(manager, 400, equipment)).toBe(path(400));
    expect(fetch).toHaveBeenCalledExactlyOnceWith(file, { cache: 'force-cache' });
  });

  it.each(['missing', 'wrong key', 'missing key', 'missing binding', 'decode'])(
    'falls back to the full character base when the exact outfit has a %s error', async issue => {
      const { manager, equipment, parts, file, exact } = setupOutfit();
      if (issue === 'missing') docs.delete(file);
      if (issue === 'wrong key') exact.outfitKey = '5399-5422-5899';
      if (issue === 'missing key') delete exact.outfitKey;
      if (issue === 'missing binding') delete exact.itemOverrides[5433];
      if (issue === 'decode') vi.mocked(loadGfxV2Texture).mockRejectedValueOnce(new Error('decode'));
      const result = await originalPaperdollFit(manager, 400, parts, file, null, equipment);
      expect(result.fit.file).toBe(path(400));
      expect([...result.textures.values()]).toEqual(['body', 'shirt', 'generic-trousers', 'boots']
        .map(name => textures.get(plate(name).file)));
      expect(result.textures.get(12)._uoDyeMode).toBe('skin');
      expect(fetch.mock.calls.map(([url]) => url)).toEqual([file, path(400)]);
    });

  it('falls back to previous neutral skin when both new manifests are inapplicable', async () => {
    const { manager, equipment, parts, file, manifest, exact } = setupOutfit();
    manifest.outfitKey = '5399-5422-5899';
    exact.complete = false;
    const result = await originalPaperdollFit(manager, 400, parts, file, null, equipment);
    expect(result.fit.file).toBe(path(400, 'b'));
    expect(result.textures.get(12)._uoDyeMode).toBe('partial');
    expect(paperdollSkinHue(0, result.textures.get(12), 12)).toBe(0);
    expect(fetch.mock.calls.map(([url]) => url)).toEqual([file, path(400), path(400, 'b')]);
  });

  it('accepts a standalone outfit and skips malformed, missing or unordered pointers', async () => {
    const { manager, set, equipment, parts, file, outfitKey } = setupOutfit();
    delete set.paperdoll;
    delete manager._originalArt.paperdollFits;
    expect(originalPaperdollWearer(manager, 400, equipment)).toBe(400);
    const result = await originalPaperdollFit(manager, 400, parts, undefined, null, equipment);
    expect(result.fit.file).toBe(file);
    for (const map of [{}, { '5899-5399-5433': file }, { [outfitKey]: path(401) },
      { [outfitKey]: { file } }, { [outfitKey]: file + '?cache' }]) {
      set.paperdollOutfits = map;
      expect(originalsPaperdollFitDescriptor(manager, 400, equipment)).toBeNull();
    }
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('ignores the exact variant in Classic and for a custom body', async () => {
    const { manager, equipment, parts } = setupOutfit();
    manager.graphicsVersion = 'classic';
    expect(await originalPaperdollFit(manager, 400, parts, undefined, null, equipment)).toBeNull();
    manager.graphicsVersion = 'originals';
    manager._customMobileBodies.add(400);
    expect(await originalPaperdollFit(manager, 400, parts, undefined, null, equipment)).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('cancels the exact request and its fallback if the equipped trousers change', async () => {
    const { manager, equipment, parts, file } = setupOutfit();
    const gate = deferred();
    vi.mocked(fetch).mockReturnValueOnce(gate.promise);
    const pending = originalPaperdollFit(manager, 400, parts, file, null, equipment);
    equipment.set(4, { itemId: 5422 });
    gate.resolve(new Response(null, { status: 404 }));
    expect(await pending).toBeNull();
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});

describe('character set UI', () => {
  it('draws the warrior boots over separate greaves while keeping legacy coverage in Classic', () => {
    install(setup().manager);
    const mob = { body: 400, equipment: new Map([
      [3, { layer: 3, itemId: 5899, paperdollGumpId: 50477 }],
      [24, { layer: 24, itemId: 5067, paperdollGumpId: 50479 }],
    ]) };
    const layers = () => paperdollEquipment(mob).map(row => row.layer);
    expect(layers()).toEqual([24, 3]);
    assets._customMobileBodies.add(400);
    expect(layers()).toEqual([24]);
    assets._customMobileBodies.clear();
    assets.graphicsVersion = 'classic';
    expect(layers()).toEqual([24]);
  });

  function portraitRenderer() {
    const source = Object.assign(document.createElement('canvas'), { width: 1, height: 1 });
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage: vi.fn() });
    const layers = [];
    const renderer = { extract: { canvas: vi.fn(({ target }) => {
      layers.push(...target.children.map(sprite => sprite.texture));
      return source;
    }) } };
    return { renderer, layers };
  }

  it('shares the chosen model with dialogue and reloads a changed plate without replacing the item', async () => {
    const { manager, gear } = setupLayers();
    install(manager);
    const model = { ...gear.helm, itemId: 0x7a01, originalsAnimationItemId: gear.band.itemId,
      originalsPaperdollItemId: gear.helm.itemId };
    const equipment = [model, gear.hair, gear.beard];
    await withPanel(equipment, async (doll, mob) => {
      const { renderer, layers } = portraitRenderer();
      await renderPaperdollPortrait(renderer, { body: 400, equipment }, () => true, { crop: false });
      const helm = textures.get(plate('helm').file);
      expect(helm).toBeDefined();
      expect(layers).toEqual([textures.get(plate('body').file), helm]);
      expect(doll._slots.get(6)._tex).toBe(helm);
      expect(doll._slots.get(6).equipment).toBe(model);
      model.originalsPaperdollItemId = gear.cap.itemId;
      doll._refreshOriginalPaperdollFit(mob, paperdollEquipment(mob));
      await vi.waitFor(() => expect(doll._slots.get(6)._tex).toBe(textures.get(plate('cap').file)));
      expect(doll._slots.get(11).node.visible).toBe(false);
      expect(doll._slots.get(16).node.visible).toBe(true);
      expect(mob.equipment.get(6)).toMatchObject({ serial: gear.helm.serial, itemId: 0x7a01 });
    });
  });

  it('keeps the apron and trousers clickable separately even when both share one item and gump', async () => {
    const { manager, pants, apron } = setupSlotPair();
    install(manager);
    await withPanel([apron, pants], async doll => {
      const a = doll._slots.get(12), p = doll._slots.get(4);
      expect([a.hue, p.hue]).toEqual([33, 53]);
      expect(a._tex).toBe(textures.get(plate('apron').file));
      expect(p._tex).toBe(textures.get(plate('pants').file));
      a._pxData = new Uint8ClampedArray([0, 0, 0, 255]);
      p._pxData = new Uint8ClampedArray([0, 0, 0, 255]);
      expect(doll.pickAt(0, 0).control).toBe(a);
      a._pxData[3] = 0;
      expect(doll.pickAt(0, 0).control).toBe(p);
    });
  });

  it('previews the second slot without substituting the original', async () => {
    const { manager, pants, apron } = setupSlotPair();
    install(manager);
    await withPanel([pants], async doll => {
      dragDrop.held = apron;
      await doll._showPreview();
      expect(doll._preview._tex).toBe(textures.get(plate('apron').file));
      expect(doll._slots.get(4)._tex).toBe(textures.get(plate('pants').file));
      expect(doll._slots.get(4).visible).toBe(true);
    });
  });

  it('skips the ignored face and draws each slot-specific copy separately in dialogue', async () => {
    const { manager, manifest, pants, apron } = setupSlotPair();
    manifest.ignoreFace = true;
    install(manager);
    const { renderer, layers } = portraitRenderer();
    const equipment = [apron, pants, { layer: 15, itemId: 15172, paperdollGumpId: 51000 }];
    await renderPaperdollPortrait(renderer, { body: 400, equipment }, () => true, { crop: false });
    expect(layers).toEqual(['body', 'pants', 'apron'].map(name => textures.get(plate(name).file)));
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['band', ['hair', 'beard']],
    ['cap', ['beard']],
    ['mask', ['hair']],
    ['helm', []],
  ])('puts the cloak behind the body and applies only the %s masks in NPC dialogue', async (head, visible) => {
    const { manager, gear, manifest } = setupLayers();
    if (!visible.includes('hair')) delete manifest.itemOverrides[gear.otherHair.itemId];
    if (!visible.includes('beard')) delete manifest.itemOverrides[gear.beard.itemId];
    install(manager);
    const { renderer, layers } = portraitRenderer();
    const equipment = [gear.otherSword, gear[head], gear.otherHair, gear.gloves, gear.cloak, gear.beard];
    await renderPaperdollPortrait(renderer, { body: 400, equipment }, () => true, { crop: false });
    const order = ['cloak', 'body', 'gloves', ...visible, head, 'sword'];
    expect(layers.map(texture => [...textures].find(([, value]) => value === texture)?.[0]))
      .toEqual(order.map(name => plate(name).file));
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(textures.has(plate('hair').file)).toBe(visible.includes('hair'));
  });

  it.each(['armor', 'tunic', 'robe'])('keeps the shirt equipped underneath a covering %s', async name => {
    const { manager, gear, manifest } = setupLayers();
    delete manifest.itemOverrides[wearable.itemId];
    install(manager);
    await withPanel([wearable, gear[name]], async (doll, mob) => {
      expect(mob.equipment.get(5)).toBe(wearable);
      expect(doll._slots.get(5).node.visible).toBe(false);
      expect(doll._slots.get(gear[name].layer).node.visible).toBe(true);
      expect(textures.has(plate('shirt').file)).toBe(false);
    });
  });

  it('lets exposed cloak and sword pixels be picked while a handle cutout exposes the glove', async () => {
    const { manager, gear } = setupLayers();
    install(manager);
    await withPanel([gear.cloak, gear.gloves, gear.otherSword], async (doll, mob, desired) => {
      const cape = doll._slots.get(20), gloves = doll._slots.get(7), sword = doll._slots.get(1);
      const order = [cape, doll._body, gloves, sword];
      expect(doll.children).toEqual(order);
      expect(doll.node.children).toEqual(order.map(pic => pic.node));
      for (const pic of order) pic._pxData = new Uint8ClampedArray([0, 0, 0, 255]);
      expect(doll.pickAt(0, 0).control).toBe(sword);
      sword._pxData[3] = 0;
      expect(doll.pickAt(0, 0).control).toBe(gloves);
      gloves._pxData[3] = 0;
      expect(doll.pickAt(0, 0).control).toBe(doll._body);
      doll._body._pxData[3] = 0;
      expect(doll.pickAt(0, 0).control).toBe(cape);
      expect(sword.hue).toBe(gear.otherSword.hue);
      delete manager._originalArt.characterSets;
      doll._refreshOriginalPaperdollFit(mob, desired);
      await vi.waitFor(() => expect(doll._originalPaperdollFit?.file).toBe(path(400, 'b')));
      expect(doll.children).toEqual([doll._body, cape, gloves, sword]);
      expect(doll._body._pixelCheck).toBe(false);
    });
  });

  it('previews grouped raw item IDs with their own hues and restores every covered layer', async () => {
    const { manager, gear } = setupLayers();
    install(manager);
    await withPanel([gear.hair, gear.beard, wearable, gear.sword], async doll => {
      const order = doll.children.slice();
      const preview = async item => {
        dragDrop.held = { ...item, hue: 1173 };
        await doll._showPreview();
        expect(doll._preview.hue).toBe(1173);
        expect(doll._preview.acceptMouseInput).toBe(false);
      };
      for (const [item, name] of [[gear.otherSword, 'sword'], [gear.otherHair, 'hair']]) {
        await preview(item);
        expect(doll._preview._tex).toBe(textures.get(plate(name).file));
        expect(doll._slots.get(item.layer).node.visible).toBe(false);
        doll._clearPreview();
        expect(doll._slots.get(item.layer).node.visible).toBe(true);
        expect(doll.children).toEqual(order);
      }
      await preview(gear.cloak);
      expect(doll.children[0]).toBe(doll._preview);
      expect(doll._body._pixelCheck).toBe(true);
      doll._clearPreview();
      expect(doll._body._pixelCheck).toBe(false);
      await preview(gear.helm);
      expect(doll._slots.get(11).node.visible).toBe(false);
      expect(doll._slots.get(16).node.visible).toBe(false);
      doll._clearPreview();
      expect(doll._slots.get(11).node.visible).toBe(true);
      expect(doll._slots.get(16).node.visible).toBe(true);
      await preview(gear.armor);
      expect(doll._slots.get(5).node.visible).toBe(false);
      doll._clearPreview();
      expect(doll._slots.get(5).node.visible).toBe(true);
      expect(doll.children).toEqual(order);
    });
  });

  it('switches the complete preview from a tailored outfit to the base and back on cancellation', async () => {
    const { manager, equipment, file } = setupOutfit();
    install(manager);
    const worn = [wearable, ...[3, 4].map(layer => ({ ...equipment.get(layer),
      serial: 255 + layer, paperdollGumpId: equipment.get(layer).gumpId }))];
    await withPanel(worn, async doll => {
      expect(doll._body._tex).toBe(textures.get(plate('outfit-body').file));
      dragDrop.held = { layer: 4, itemId: 5422, serial: 7891, paperdollGumpId: 50430 };
      await doll._showPreview();
      expect(doll._preview._tex).toBe(textures.get(plate('generic-trousers').file));
      expect(doll._body._tex).toBe(textures.get(plate('body').file));
      expect(doll._slots.get(5)._tex).toBe(textures.get(plate('shirt').file));
      doll._clearPreview();
      expect(doll._body._tex).toBe(textures.get(plate('outfit-body').file));
      expect(doll._slots.get(5)._tex).toBe(textures.get(plate('outfit-shirt').file));
    }, file);
  });

  it('ignores a late helmet preview after leaving the panel', async () => {
    const { manager, gear } = setupLayers();
    install(manager);
    await withPanel([gear.hair], async doll => {
      const gate = deferred();
      vi.mocked(loadGfxV2Texture).mockImplementationOnce(() => gate.promise);
      dragDrop.held = gear.helm;
      const pending = doll._showPreview();
      await vi.waitFor(() => expect(loadGfxV2Texture).toHaveBeenCalledTimes(3));
      doll._clearPreview();
      const texture = new Texture({ source: Texture.WHITE.source });
      textures.set(plate('helm').file, texture);
      gate.resolve(texture);
      await pending;
      expect(doll._preview).toBeNull();
      expect(doll._slots.get(11).node.visible).toBe(true);
    });
  });

  it('renders the exact NPC outfit in front of the generic one even with an equipped pack', async () => {
    const { manager, equipment, file } = setupOutfit();
    install(manager);
    const { renderer, layers } = portraitRenderer();
    const items = [...equipment.values()].map(item => ({ ...item, paperdollGumpId: item.gumpId ?? item.paperdollGumpId }));
    await renderPaperdollPortrait(renderer, { body: 400, equipment: items }, () => true, { crop: false });
    expect(fetch).toHaveBeenCalledExactlyOnceWith(file, { cache: 'force-cache' });
    expect(layers[0]).toBe(textures.get(plate('outfit-body').file));
    expect(layers).toHaveLength(4);
    expect(layers).toContain(textures.get(plate('long').file));
  });

  it('switches the open player panel between two trousers with the same native gump', async () => {
    const { manager, equipment, file, parts } = setupOutfit();
    install(manager);
    const slots = new Map([3, 4, 5].map(layer => [layer, { setTextureOverride: vi.fn() }]));
    const doll = Object.assign(Object.create(PaperdollGump.prototype), {
      _body: { gumpId: 12, setTextureOverride: vi.fn(), enablePixelCheck: vi.fn() }, _slots: slots,
      _invalidateUiPickCache: vi.fn(), node: {},
      captureAsyncGeneration: () => 1, asyncGenerationValid: () => true,
    });
    doll.children = [doll._body, ...slots.values()];
    const refresh = () => doll._refreshOriginalPaperdollFit({ body: 400, equipment },
      [5, 4, 3].map((layer, i) => ({ layer, eq: equipment.get(layer), gumpId: parts[i + 1].gumpId })));
    refresh();
    await vi.waitFor(() => expect(doll._originalPaperdollFit?.file).toBe(file));
    expect(slots.get(4).setTextureOverride).toHaveBeenLastCalledWith(textures.get(plate('long').file));
    equipment.set(4, { layer: 4, itemId: 5422 });
    refresh();
    expect(doll._body.setTextureOverride).toHaveBeenCalledTimes(1);
    await vi.waitFor(() => expect(doll._originalPaperdollFit?.file).toBe(path(400)));
    expect(slots.get(4).setTextureOverride).toHaveBeenLastCalledWith(textures.get(plate('generic-trousers').file));
    expect(doll.children).toEqual([doll._body, slots.get(4), slots.get(5), slots.get(3)]);
    expect(doll._body.setTextureOverride).toHaveBeenLastCalledWith(textures.get(plate('body').file));
    expect(doll._body.setTextureOverride).not.toHaveBeenCalledWith(null);
  });

  it('uses the three provisioning vendor bindings in NPC portraits, leaving out the pack', async () => {
    const { manager, manifest } = setup();
    manifest.outfitKey = '5399-5422-5899';
    manifest.itemOverrides[5422] = { gumpId: 51002 };
    manifest.itemOverrides[5899] = { gumpId: 51003 };
    manifest.paperdolls[51002] = plate('trousers');
    manifest.paperdolls[51003] = plate('shoes');
    install(manager);
    const { renderer, layers } = portraitRenderer();
    const gump = vi.spyOn(assets, 'gumpTexture');
    const equipment = [wearable, { layer: 21, itemId: 3701, paperdollGumpId: 50001 },
      { layer: 3, itemId: 0x170b, paperdollGumpId: 50477 }, { layer: 4, itemId: 0x152e, paperdollGumpId: 50478 }];
    const result = await renderPaperdollPortrait(renderer, { body: 400, equipment }, () => true, { crop: false });
    expect(result).toBeInstanceOf(HTMLCanvasElement);
    expect(layers[0]).toBe(textures.get(plate('body').file));
    expect(layers).toHaveLength(4);
    for (const name of ['shirt', 'trousers', 'shoes']) expect(layers).toContain(textures.get(plate(name).file));
    expect(gump).not.toHaveBeenCalled();
  });

  it('rejects a stale NPC portrait before extraction', async () => {
    install(setup().manager);
    const { renderer } = portraitRenderer();
    let valid = true;
    const pending = renderPaperdollPortrait(renderer, { body: 400, equipment: [wearable] }, () => valid);
    valid = false;
    expect(await pending).toBeNull();
    expect(renderer.extract.canvas).not.toHaveBeenCalled();
  });

  it('keeps ghost portraits on their standard paperdoll, even with a matching living outfit', async () => {
    install(setup().manager);
    const { renderer, layers } = portraitRenderer();
    await renderPaperdollPortrait(renderer, { body: 402, equipment: [wearable] }, () => true, { crop: false });
    expect(fetch).toHaveBeenCalledExactlyOnceWith(path(400, 'b'), { cache: 'force-cache' });
    expect(layers).toEqual([textures.get(plate('old-body').file), textures.get(plate('old-shirt').file)]);
  });

  it('does not draw a stale NPC fallback when switching graphics modes', async () => {
    install(setup().manager);
    const { renderer } = portraitRenderer();
    const lookup = vi.spyOn(assets, 'gumpTexture');
    const gate = deferred();
    vi.mocked(fetch).mockReturnValueOnce(gate.promise);
    const pending = renderPaperdollPortrait(renderer, { body: 400, equipment: [wearable] }, () => true, { crop: false });
    assets.graphicsVersion = 'classic';
    gate.resolve(new Response(null, { status: 404 }));
    expect(await pending).toBeNull();
    expect(lookup).not.toHaveBeenCalled();
    expect(renderer.extract.canvas).not.toHaveBeenCalled();
  });

  it('keeps interactive item controls and clears a previous front figure on a failed kit change', async () => {
    const { manager } = setup();
    delete manager._originalArt.paperdollFits;
    install(manager);
    const onLift = vi.fn(), onUse = vi.fn();
    const slot = new PaperDollInteractable({
      layer: 5, gumpId: shirt.gumpId, hue: wearable.hue, equipment: wearable, onLift, onUse,
      loadTexture: async () => Texture.WHITE,
    });
    const doll = Object.assign(Object.create(PaperdollGump.prototype), {
      _body: { gumpId: 12, setTextureOverride: vi.fn() },
      _slots: new Map([[5, slot]]),
      captureAsyncGeneration: () => 1,
      asyncGenerationValid: () => true,
    });
    const mob = { body: 400, equipment: new Map([[5, wearable]]) };
    const desired = [{ layer: 5, eq: wearable, gumpId: shirt.gumpId }];
    try {
      doll._refreshOriginalPaperdollFit(mob, desired);
      await vi.waitFor(() => expect(doll._originalPaperdollFit?.file).toBe(path(400)));
      expect(slot._textureOverride).toBe(textures.get(plate('shirt').file));
      expect(slot.hue).toBe(57);
      expect(slot._pixelCheck).toBe(true);
      slot._pxData = new Uint8ClampedArray(4);
      expect(slot.hitTest(0, 0)).toBe(false);
      slot._pxData[3] = 255;
      expect(slot.hitTest(0, 0)).toBe(true);
      slot.onDragStart();
      slot.onDoubleClick();
      expect(onLift).toHaveBeenCalledWith(slot);
      expect(onUse).toHaveBeenCalledWith(slot);
      const shoes = { serial: 123, itemId: 5899 };
      const extra = { visible: false, setTextureOverride: vi.fn(), _applyPageVisibility: vi.fn() };
      doll._slots.set(3, extra);
      mob.equipment.set(3, shoes);
      doll._refreshOriginalPaperdollFit(mob, [...desired, { layer: 3, eq: shoes, gumpId: 50477 }]);
      await vi.waitFor(() => expect(doll._originalPaperdollFit).toBeNull());
      expect(slot._textureOverride).toBeNull();
      expect(extra.visible).toBe(true);
      expect(doll._body.setTextureOverride).toHaveBeenLastCalledWith(null);
    } finally { slot.dispose(); }
  });

  it('cannot reinstall an earlier interactive outfit after a later refresh', async () => {
    install(setup().manager);
    const gate = deferred();
    vi.mocked(loadGfxV2Texture).mockImplementationOnce(() => gate.promise);
    const doll = Object.assign(Object.create(PaperdollGump.prototype), {
      _body: { gumpId: 12, setTextureOverride: vi.fn() },
      _slots: new Map([[5, { setTextureOverride: vi.fn() }]]),
      captureAsyncGeneration: () => 1,
      asyncGenerationValid: () => true,
    });
    doll._refreshOriginalPaperdollFit({ body: 400, equipment: new Map([[5, wearable]]) },
      [{ layer: 5, eq: wearable, gumpId: shirt.gumpId }]);
    await vi.waitFor(() => expect(loadGfxV2Texture).toHaveBeenCalledTimes(2));
    doll._slots.clear();
    doll._refreshOriginalPaperdollFit({ body: 400, equipment: new Map() }, []);
    await vi.waitFor(() => expect(doll._originalPaperdollFit?.file).toBe(path(400, 'b')));
    gate.resolve(Texture.WHITE);
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(doll._body.setTextureOverride).toHaveBeenCalledExactlyOnceWith(textures.get(plate('old-body').file));
  });
});
