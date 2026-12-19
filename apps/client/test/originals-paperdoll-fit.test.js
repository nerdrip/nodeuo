import { afterEach, describe, expect, it, vi } from 'vitest';
import { GfxV2TransportTimeoutError, loadGfxV2Texture } from '../src/assets/gfxv2.js';
import { fittedPaperdollTexture, originalPaperdollFit, originalPaperdollFitKey, originalPaperdollWearer, originalsFitDescriptor,
  originalsPaperdollFitDescriptor, warmOriginalWearableFit } from '../src/assets/originals-wearable-fit.js';
import { ORIGINALS_PAPERDOLL_FIT_FORMAT } from '../src/assets/original-art-index.js';

vi.mock('../src/assets/gfxv2.js', async importOriginal => ({
  ...await importOriginal(),
  loadGfxV2Texture: vi.fn(),
  trackGfxV2Texture: vi.fn(),
}));

const wearer = 606;
const outfit = '/custom/nodeuo-originals/fits/fit-606-aaaaaaaaaaaaaaaa.json';
const skin = '/custom/nodeuo-originals/art/gumps/paperdolls/body-606/skin.png';
const shirt = '/custom/nodeuo-originals/art/gumps/paperdolls/body-606/shirt.png';
const plate = file => ({ file, w: 260, h: 237, scale: 4 });

function setupFit(...failures) {
  vi.useFakeTimers();
  const fit = { file: outfit, wearer, paperdolls: { 15: plate(skin), 50434: plate(shirt) } };
  const skinTexture = { name: 'skin' };
  const shirtTexture = { name: 'shirt' };
  let shirtAttempts = 0;
  vi.mocked(loadGfxV2Texture).mockImplementation(async (_manager, file) => {
    if (file === skin) return skinTexture;
    const failure = failures[shirtAttempts++];
    if (failure) throw failure;
    return shirtTexture;
  });
  const manager = {
    _originalWearableManifests: new Map([[outfit, { promise: Promise.resolve(fit) }]]),
    _gumpTextures: new Map(),
    _decodePool: { run: (_key, decode) => decode() },
    _capCache() {},
    _cacheLimit() {},
  };
  const requests = [15, 50434];
  return { manager, requests, skinTexture, shirtTexture };
}

afterEach(() => {
  vi.useRealTimers();
  vi.resetAllMocks();
  vi.unstubAllGlobals();
});

describe('Originals fitted paperdoll transport', () => {
  it('shares in-flight and resolved outfit requests when a crowd cycles through 16 kits', async () => {
    const kits = Array.from({ length: 16 }, (_, n) => 5000 + n);
    const gear = kits.map(itemId => new Map([[7, { itemId }]]));
    const descriptors = Object.fromEntries(kits.map(id => [id, {
      file: outfit.replace('aaaaaaaaaaaaaaaa', id.toString(16).padStart(16, '0')),
    }]));
    const manager = { graphicsVersion: 'originals', _originalArt: { wearableOutfits: { [wearer]: descriptors } } };
    const fetchManifest = vi.fn(async () => ({
      ok: true, headers: { get: () => 'application/json' },
      json: async () => ({
        schemaVersion: 1, format: 'nodeuo.original-wearable-fit', complete: true, wearer,
        frames: { [wearer]: { 4: { 0: [plate(skin)] } } }, paperdolls: { 15: plate(skin) },
      }),
    }));
    vi.stubGlobal('fetch', fetchManifest);
    const visit = () => gear.map(items => warmOriginalWearableFit(manager, wearer, items));
    const first = visit();
    visit().forEach((request, i) => expect(request).toBe(first[i]));
    const ready = await Promise.all(first);
    ready.forEach((fit, i) => expect(fit?.file).toBe(descriptors[kits[i]].file));
    visit().forEach((request, i) => expect(request).toBe(first[i]));
    expect(fetchManifest).toHaveBeenCalledTimes(kits.length);
  });

  it('installs the full outfit after a temporary plate timeout with no gear change', async () => {
    const { manager, requests, skinTexture, shirtTexture } = setupFit(new GfxV2TransportTimeoutError(shirt));
    const settled = vi.fn();
    const request = originalPaperdollFit(manager, wearer, requests, outfit, () => true).then(settled);
    await vi.advanceTimersByTimeAsync(0);
    expect(settled).not.toHaveBeenCalled();
    expect(loadGfxV2Texture).toHaveBeenCalledTimes(2);

    await vi.runAllTimersAsync();
    await request;
    expect(settled).toHaveBeenCalledWith(expect.objectContaining({
      textures: new Map([[15, skinTexture], [50434, shirtTexture]]),
    }));
    expect(loadGfxV2Texture).toHaveBeenCalledTimes(3);
  });

  it('stops a timed-out request when the outfit or dialog has changed', async () => {
    const { manager, requests } = setupFit(new GfxV2TransportTimeoutError(shirt));
    let active = true;
    const request = originalPaperdollFit(manager, wearer, requests, outfit, () => active);
    await vi.advanceTimersByTimeAsync(0);
    active = false;
    await vi.runAllTimersAsync();
    await expect(request).resolves.toBeNull();
    expect(loadGfxV2Texture).toHaveBeenCalledTimes(2);
  });

  it('stops retrying if a timed-out plate later proves unusable', async () => {
    const timeout = new GfxV2TransportTimeoutError(shirt);
    const { manager, requests } = setupFit(timeout, new Error('Invalid PNG'));
    const request = originalPaperdollFit(manager, wearer, requests, outfit, () => true);
    await vi.runAllTimersAsync();
    await expect(request).resolves.toBeNull();
    expect(loadGfxV2Texture).toHaveBeenCalledTimes(3);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('uses the entire wearer fit when the scoped outfit cannot supply a visible layer', async () => {
    const { manager, requests, skinTexture, shirtTexture } = setupFit();
    const wearerFile = '/custom/nodeuo-originals/fits/fit-606-bbbbbbbbbbbbbbbb.json';
    const complete = await manager._originalWearableManifests.get(outfit).promise;
    manager.graphicsVersion = 'originals';
    manager._originalArt = { wearableFits: { [wearer]: { file: wearerFile } } };
    manager._originalWearableManifests.set(outfit, {
      promise: Promise.resolve({ ...complete, paperdolls: { 15: plate(skin) } }),
    });
    const wearerFit = { ...complete, file: wearerFile };
    manager._originalWearableManifests.set(wearerFile, { promise: Promise.resolve(wearerFit) });

    await expect(originalPaperdollFit(manager, wearer, requests, outfit, () => true)).resolves.toEqual({
      fit: wearerFit,
      textures: new Map([[15, skinTexture], [50434, shirtTexture]]),
    });
    expect(loadGfxV2Texture).toHaveBeenCalledTimes(2);
  });

  it('uses the compact outfit manifest with item bindings without fetching its animation frames', async () => {
    const { manager, skinTexture, shirtTexture } = setupFit();
    const compact = `/custom/nodeuo-originals/fits/paperdoll-606-${'c'.repeat(64)}.json`;
    const equipment = new Map([[5, { itemId: 5399 }]]);
    manager.graphicsVersion = 'originals';
    manager._originalArt = { wearableOutfits: { [wearer]: { 5399: { file: outfit, paperdoll: compact } } } };
    const fetchManifest = vi.fn(async () => new Response(JSON.stringify({
      schemaVersion: 1, format: ORIGINALS_PAPERDOLL_FIT_FORMAT, wearer,
      paperdolls: { 15: plate(skin), 50435: { ...plate(shirt), dyeMode: 'partial' } },
      itemOverrides: { 5399: { gumpId: 50435 } },
    }), { headers: { 'Content-Type': 'application/json' } }));
    vi.stubGlobal('fetch', fetchManifest);
    const descriptor = originalsPaperdollFitDescriptor(manager, wearer, equipment);
    expect(descriptor).toBe(compact);
    expect(originalsFitDescriptor(manager, wearer, equipment)).toBe(outfit);

    const parts = [15, { gumpId: 50434, itemId: 5399 }];
    const result = await originalPaperdollFit(manager, wearer, parts, descriptor);
    expect(result?.textures).toEqual(new Map([[15, skinTexture], [originalPaperdollFitKey(50434, 5399), shirtTexture]]));
    await originalPaperdollFit(manager, wearer, parts, descriptor);
    expect(fetchManifest).toHaveBeenCalledExactlyOnceWith(compact, { cache: 'force-cache' });
    expect(loadGfxV2Texture).toHaveBeenCalledTimes(2);
    expect(loadGfxV2Texture).toHaveBeenCalledWith(manager, shirt, expect.objectContaining({ dyeMode: 'partial' }));
  });

  it('keeps the canonical body when an outfit is changed and uses Classic only for the missing or overridden layer', async () => {
    const { manager, skinTexture, shirtTexture } = setupFit();
    const file = `/custom/nodeuo-originals/fits/paperdoll-606-${'d'.repeat(64)}.json`;
    const legacy = `/custom/nodeuo-originals/fits/paperdoll-606-${'c'.repeat(64)}.json`;
    const equipment = new Map([[5, { itemId: 5399 }]]);
    const withBoots = new Map([...equipment, [3, { itemId: 5899 }]]);
    manager.graphicsVersion = 'originals';
    manager._originalArt = {
      paperdollFits: { [wearer]: { file } },
      wearableOutfits: { [wearer]: { 5399: { file: outfit, paperdoll: legacy } } },
    };
    const nativeBoots = { name: 'classic boots' };
    const shardShirt = { name: 'shard shirt' };
    manager.gumpTexture = vi.fn(async id => id === 50477 ? nativeBoots : shardShirt);
    const fetchManifest = vi.fn(async () => new Response(JSON.stringify({
      schemaVersion: 1, format: ORIGINALS_PAPERDOLL_FIT_FORMAT, wearer, registration: 'classic',
      paperdolls: { 15: { ...plate(skin), dyeMode: 'skin' }, 50435: plate(shirt) },
      itemOverrides: { 5399: { gumpId: 50435 } },
    }), { headers: { 'Content-Type': 'application/json' } }));
    vi.stubGlobal('fetch', fetchManifest);
    expect(originalsFitDescriptor(manager, wearer, equipment)).toBe(outfit);
    expect(originalsPaperdollFitDescriptor(manager, wearer, equipment)).toBe(file);
    expect(originalsPaperdollFitDescriptor(manager, wearer, withBoots)).toBe(file);

    const shirtPart = { gumpId: 50434, itemId: 5399 };
    const shirtKey = originalPaperdollFitKey(shirtPart.gumpId, shirtPart.itemId);
    const first = await originalPaperdollFit(manager, wearer, [15, shirtPart], file, null, equipment);
    expect(first?.textures).toEqual(new Map([[15, skinTexture], [shirtKey, shirtTexture]]));
    const bootsPart = { gumpId: 50477, itemId: 5899 };
    const bootsKey = originalPaperdollFitKey(bootsPart.gumpId, bootsPart.itemId);
    manager._assetOverrides = { gump: new Map([[50434, { file: 'custom/shard-shirt.png' }]]) };
    const second = await originalPaperdollFit(manager, wearer, [15, shirtPart, bootsPart], file, null, withBoots);
    expect(second?.textures).toEqual(new Map([[15, skinTexture], [shirtKey, shardShirt], [bootsKey, nativeBoots]]));
    expect(manager.gumpTexture.mock.calls).toEqual([[50434, { classic: true }], [50477, { classic: true }]]);
    expect(fetchManifest).toHaveBeenCalledExactlyOnceWith(file, { cache: 'force-cache' });
    expect(loadGfxV2Texture).toHaveBeenCalledTimes(2);
    expect(loadGfxV2Texture).toHaveBeenCalledWith(manager, skin, expect.objectContaining({ dyeMode: 'partial' }));
  });

  it('keeps legacy outfit composition when a canonical pointer does not declare Classic registration', async () => {
    const { manager, requests, skinTexture, shirtTexture } = setupFit();
    const file = `/custom/nodeuo-originals/fits/paperdoll-606-${'d'.repeat(64)}.json`;
    const equipment = new Map([[5, { itemId: 5399 }]]);
    manager.graphicsVersion = 'originals';
    manager._originalArt = {
      paperdollFits: { [wearer]: { file } },
      wearableOutfits: { [wearer]: { 5399: { file: outfit } } },
    };
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({
      schemaVersion: 1, format: ORIGINALS_PAPERDOLL_FIT_FORMAT, wearer,
      paperdolls: { 15: plate(skin) },
    }), { headers: { 'Content-Type': 'application/json' } })));
    const result = await originalPaperdollFit(manager, wearer, requests, file, null, equipment);
    expect(result?.fit.file).toBe(outfit);
    expect(result?.textures).toEqual(new Map([[15, skinTexture], [50434, shirtTexture]]));
  });

  it('switches the complete frontal figure to the Classic atlas when a layer lacks a compatible plate', async () => {
    const { manager, skinTexture, shirtTexture } = setupFit();
    const file = `/custom/nodeuo-originals/fits/paperdoll-606-${'f'.repeat(64)}.json`;
    manager.graphicsVersion = 'originals';
    manager._originalArt = { paperdollFits: { [wearer]: { file } } };
    manager.gumpTexture = vi.fn(async id => ({ native: id }));
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({
      schemaVersion: 1, format: ORIGINALS_PAPERDOLL_FIT_FORMAT, wearer, registration: 'front',
      paperdolls: { 15: { ...plate(skin), dyeMode: 'skin' }, 50434: plate(shirt) },
    }), { headers: { 'Content-Type': 'application/json' } })));

    const complete = await originalPaperdollFit(manager, wearer, [15, 50434]);
    expect(complete?.fit.registration).toBe('front');
    expect(complete.textures).toEqual(new Map([[15, skinTexture], [50434, shirtTexture]]));
    expect(loadGfxV2Texture).toHaveBeenCalledWith(manager, skin, expect.objectContaining({ dyeMode: 'partial' }));
    await expect(fittedPaperdollTexture(manager, complete.fit, 50477)).resolves.toBeNull();
    expect(manager.gumpTexture).not.toHaveBeenCalled();

    const fallback = await originalPaperdollFit(manager, wearer, [15, 50434, 50477]);
    expect(fallback).toEqual({ fit: null, textures: new Map([15, 50434, 50477].map(id => [id, { native: id }])) });
    expect(manager.gumpTexture.mock.calls).toEqual([15, 50434, 50477].map(id => [id, { classic: true }]));

    manager.gumpTexture.mockClear();
    manager._patches = { gumps: new Map([[50434, 50435]]) };
    const remapped = await originalPaperdollFit(manager, wearer, [15, 50434]);
    expect(remapped).toEqual({ fit: null, textures: new Map([15, 50434].map(id => [id, { native: id }])) });
    expect(manager.gumpTexture.mock.calls).toEqual([15, 50434].map(id => [id, { classic: true }]));
    expect(await originalPaperdollFit(manager, wearer, [15, 50434], file, () => false)).toBeNull();
    expect(manager.gumpTexture).toHaveBeenCalledTimes(2);

    manager._patches = null;
    manager.gumpTexture.mockClear();
    manager._gumpTextures.clear();
    vi.mocked(loadGfxV2Texture).mockRejectedValueOnce(new GfxV2TransportTimeoutError(skin));
    const timedOut = await originalPaperdollFit(manager, wearer, [15, 50434], file, () => true);
    expect(timedOut).toEqual(remapped);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('uses a ghost’s compatible paperdoll race independently of its world animation alias', () => {
    const file = `/custom/nodeuo-originals/fits/paperdoll-606-${'d'.repeat(64)}.json`;
    const manager = {
      graphicsVersion: 'originals',
      _originalArt: { paperdollFits: { [wearer]: { file } } },
      mobileRenderBody: vi.fn(() => 0x193),
    };
    expect(originalPaperdollWearer(manager, 0x260)).toBe(wearer);
    expect(manager.mobileRenderBody).not.toHaveBeenCalled();
    manager._customMobileBodies = new Set([wearer]);
    expect(originalPaperdollWearer(manager, 0x260)).toBe(0x193);
    expect(manager.mobileRenderBody).toHaveBeenCalledWith(0x260);
    manager._customMobileBodies = new Set([0x260]);
    expect(originalPaperdollWearer(manager, 0x260)).toBe(0x260);
  });
});
