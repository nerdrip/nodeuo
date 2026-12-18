// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fittedPaperdollTexture, loadOriginalMobileFitCycles, originalMobileFit, originalPaperdollFit,
  originalPaperdollFitKey, originalSupplementalMobileFit, originalsFitDescriptor, PENDING_FIT } from '../src/assets/originals-wearable-fit.js';
import { validOriginalsMountedRider } from '../src/assets/originals-fit-action-equipment.js';
import { validOriginalsFitItemOverrides } from '../src/assets/originals-fit-item-overrides.js';
import { equipmentPaperdollGump } from '../src/assets/equipment-art.js';

const descriptor = wearer => `/custom/nodeuo-originals/fits/fit-${wearer}-aaaaaaaaaaaaaaaa.json`;
const image = (wearer, suffix, mobile = true) => ({
  file: `/custom/nodeuo-originals/art/${wearer}-${suffix}.png`, scale: 4,
  ...(mobile ? { w: 2, h: 3, cx: 1, cy: -1 } : { w: 260, h: 237 }),
});
const equipment = [{ layer: 20, body: 468, action: 4 }];
const originalFit = wearer => ({
  schemaVersion: 1, format: 'nodeuo.original-wearable-fit', complete: true, wearer,
  frames: {
    [wearer]: { 4: { 0: [image(wearer, 'body-a'), image(wearer, 'body-b')] } },
    468: { 4: { 0: [image(wearer, 'cloak-a'), image(wearer, 'cloak-b')] } },
  },
  paperdolls: { 12: image(wearer, 'doll-body', false), 50468: image(wearer, 'doll-cloak', false) },
});

function fixture({ fits = [originalFit(400), originalFit(401)], missing = [] } = {}) {
  const declarations = Object.fromEntries(fits.map(fit => [fit.wearer, { file: descriptor(fit.wearer) }]));
  const manager = { graphicsVersion: 'originals', _originalArt: { wearableFits: declarations },
    _mobileTextures: new Map(), _gumpTextures: new Map(), _decodePool: { run: (_, task) => task() },
    gfxV2Stats: { requests: 0, decoded: 0, liveTextures: 0, liveBytes: 0, peakBytes: 0 },
    _cacheLimit: (_, max) => max, _capCache: vi.fn() };
  const fetch = vi.fn(async url => {
    const fit = fits.find(row => descriptor(row.wearer) === url);
    if (fit) return Response.json(fit);
    if (missing.some(path => url.includes(path))) return new Response('', { status: 404 });
    return new Response(url.includes('doll') ? '1040,948' : '8,12', { headers: { 'content-type': 'image/png' } });
  });
  vi.stubGlobal('fetch', fetch);
  vi.stubGlobal('createImageBitmap', async blob => {
    const [width, height] = (await blob.text()).split(',').map(Number);
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    canvas.close = vi.fn();
    return canvas;
  });
  return { manager, fetch };
}

const resolveMobile = (manager, wearer, layers = equipment, frame = 1) =>
  originalMobileFit(manager, wearer, 4, 0, frame, 2, layers);

async function manifestReady(manager, ...wearers) {
  await Promise.all(wearers.map(wearer => manager._originalWearableManifests.get(descriptor(wearer)).promise));
}

afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

describe('Originals per-wearer composition', () => {
  it('queues the current complete gait phase first and never mixes it with a pending layer', async () => {
    const fit = originalFit(400);
    for (const [body, frames] of Object.entries(fit.frames)) {
      frames[1] = { 0: [...frames[4][0], image(body, 'walk-c'), image(body, 'walk-d')] };
    }
    const { manager, fetch } = fixture({ fits: [fit] });
    const jobs = [];
    manager._decodePool.run = (key, task, { priority }) => new Promise(resolve => {
      jobs.push({ key, priority, finish: async () => resolve(await task()) });
    });
    const draw = (frame, moving = true) => originalMobileFit(manager, 400, 1, 0, frame, 4,
      [{ layer: 20, body: 468, action: 1 }], false, descriptor(400), false, moving);
    expect(draw(1)).toBeNull();
    await manifestReady(manager, 400);
    expect(draw(1)).toBe(PENDING_FIT);
    expect(jobs.map(j => j.priority)).toEqual([0, 0, 2, 2, 1, 1, 2, 2]);
    await jobs[0].finish();
    expect(draw(1)).toBe(PENDING_FIT);
    await jobs[1].finish();
    expect(draw(1).body.texture._uoGfxV2File).toContain('body-b');
    expect(draw(1).layers.get(20).texture._uoGfxV2File).toContain('cloak-b');
    const waiting = draw(0);
    expect(waiting.phase).toBe(1);
    expect(waiting.body.texture._uoGfxV2File).toContain('body-b');
    expect(waiting.layers.get(20).texture._uoGfxV2File).toContain('cloak-b');
    expect(draw(1, false)).toBeNull();
    await Promise.all(jobs.slice(2).map(j => j.finish()));
    await Promise.all(manager._originalWearableTextureLoads.values());
    expect(draw(0).layers.get(20).texture._uoGfxV2File).toContain('cloak-a');
    expect(draw(0).phase).toBe(0);
    expect(jobs).toHaveLength(8);
    expect(fetch).toHaveBeenCalledTimes(9);
  });

  it('falls back to ordinary movement layers if a fitted image fails or the item is unknown', async () => {
    const fit = originalFit(400);
    for (const frames of Object.values(fit.frames)) frames[1] = frames[4];
    const { manager } = fixture({ fits: [fit], missing: ['400-cloak-b'] });
    const draw = body => originalMobileFit(manager, 400, 1, 0, 0, 2,
      [{ layer: 20, body, action: 1 }], false, descriptor(400), false, true);
    expect(draw(468)).toBeNull();
    await manifestReady(manager, 400);
    expect(draw(500)).toBeNull();
    expect(draw(468)).toBe(PENDING_FIT);
    await Promise.all(manager._originalWearableTextureLoads.values());
    expect(draw(468)).toBeNull();
  });

  it('resolves both Fur Boots ground facings to their installed paperdoll family', () => {
    const assets = {
      tiledata: { statics: { 8967: { animId: 482 }, 8968: { animId: 482 } } },
      gumpAtlas: { tiles: { 50477: {}, 60477: {} } },
      equipmentConversion: () => undefined,
    };
    for (const itemId of [8967, 8968]) {
      expect(equipmentPaperdollGump(assets, 400, itemId)).toBe(50477);
      expect(equipmentPaperdollGump(assets, 401, itemId)).toBe(60477);
    }
    expect(equipmentPaperdollGump(assets, 401, { itemId: 8967, paperdollFemaleGumpId: 65009 })).toBe(65009);
  });

  it('selects a fitted outfit only for its exact raw item IDs', () => {
    const { manager } = fixture();
    const fitFile = descriptor(400).replace('aaaaaaaa', 'bbbbbbbb');
    manager._originalArt.wearableOutfits = { 400: { '3834-5077-5397': { file: fitFile } } };
    const clothes = new Map([[20, { itemId: 5397 }], [1, { itemId: 3834 }], [7, { itemId: 5077 }]]);
    expect(originalsFitDescriptor(manager, 400, clothes)).toBe(fitFile);
    clothes.set(25, { itemId: 0x3e9f });
    expect(originalsFitDescriptor(manager, 400, clothes)).toBe(fitFile);
    clothes.set(7, { itemId: 5062 }); // A different article can share the glove animation.
    expect(originalsFitDescriptor(manager, 400, clothes)).toBe(descriptor(400));
    clothes.set(7, { itemId: 5077 });
    clothes.set(9, { itemId: 1 });
    expect(originalsFitDescriptor(manager, 400, clothes)).toBe(descriptor(400));
  });

  it('keeps distinct world and paperdoll art for articles sharing a stock animation and gump', async () => {
    const fit = originalFit(400);
    const resultBody = 65001;
    const furCape = 8970;
    const cloak = 5397;
    const gumpId = 50468;
    const normalCape = { layer: 20, body: 468, action: 4, itemId: cloak };
    fit.frames[resultBody] = { 4: { 0: [image(resultBody, 'fur-a'), image(resultBody, 'fur-b')] } };
    fit.paperdolls[resultBody] = image(resultBody, 'fur-doll', false);
    fit.itemOverrides = { [furCape]: { body: resultBody, gumpId: resultBody } };
    for (const body of [400, 468]) {
      fit.frames[body][10] = Object.fromEntries([0, 1, 2, 3, 4].map(direction =>
        [direction, [image(body, `fight-${direction}`)]]));
    }
    fit.directEquipmentActions = [10];
    expect(validOriginalsFitItemOverrides(fit.itemOverrides, fit.frames, fit.paperdolls, 400)).toBe(false);
    expect(validOriginalsFitItemOverrides(fit.itemOverrides, fit.frames, fit.paperdolls, 400, [10])).toBe(true);
    const incomplete = { ...fit.frames, [resultBody]: { ...fit.frames[resultBody], 10: { 0: [image(resultBody, 'partial')] } } };
    expect(validOriginalsFitItemOverrides(fit.itemOverrides, incomplete, fit.paperdolls, 400, [10])).toBe(false);
    const { manager } = fixture({ fits: [fit] });
    const requests = [12, { gumpId, itemId: cloak }, { gumpId, itemId: furCape }];
    const paperdoll = await originalPaperdollFit(manager, 400, requests);
    expect(paperdoll.textures.get(originalPaperdollFitKey(gumpId, cloak))._uoGfxV2File).toBe(fit.paperdolls[gumpId].file);
    expect(paperdoll.textures.get(originalPaperdollFitKey(gumpId, furCape))._uoGfxV2File).toBe(fit.paperdolls[resultBody].file);

    for (const [itemId, artBody] of [[cloak, 468], [furCape, resultBody]]) {
      const selected = [{ ...normalCape, itemId }];
      resolveMobile(manager, 400, selected);
      await Promise.all(manager._originalWearableTextureLoads.values());
      const rendered = resolveMobile(manager, 400, selected);
      expect(rendered.layers.get(20).texture._uoGfxV2File).toBe(fit.frames[artBody][4][0][1].file);
    }
    const fight = itemId => originalMobileFit(manager, 400, 10, 0, 0, 1, [{ ...normalCape, itemId }]);
    expect(fight(furCape)).toBeNull();
    expect(fight(cloak)).toBeNull();
    await Promise.all(manager._originalWearableTextureLoads.values());
    expect(fight(cloak).layers.get(20).texture._uoGfxV2File).toBe(image(468, 'fight-0').file);
    expect(fight(furCape)).toBeNull();
  });

  it('draws explicitly fitted jewelry whose native equipment bank is nonvisual', async () => {
    const wearer = 666;
    const ring = 0x4212;
    const fit = originalFit(wearer);
    const ringFrames = [image(438, 'ring-a'), image(438, 'ring-b')];
    fit.frames[438] = { 4: { 0: ringFrames } };
    fit.paperdolls[50438] = image(438, 'ring-doll', false);
    fit.itemOverrides = { [ring]: { body: 438, gumpId: 50438 } };
    const { manager } = fixture({ fits: [fit] });
    const ringSlot = { layer: 8, itemId: ring, body: 438, animBody: 438, action: 4, nonVisual: true };
    const braceletSlot = { layer: 14, itemId: 0x4211, body: 436, animBody: 436, action: 4, nonVisual: true };
    const layers = [ringSlot, braceletSlot];

    const cycles = await loadOriginalMobileFitCycles(manager, wearer, 4, 0, layers);
    expect(cycles.get(8).map(frame => frame.texture._uoGfxV2File)).toEqual(ringFrames.map(frame => frame.file));
    expect(cycles.has(14)).toBe(false);
    expect(resolveMobile(manager, wearer, layers).layers.get(8).texture._uoGfxV2File).toBe(ringFrames[1].file);
    expect(resolveMobile(manager, wearer, [{ ...ringSlot, itemId: 0x108a }]).layers.has(8)).toBe(false);

    manager.graphicsVersion = 'classic';
    expect(resolveMobile(manager, wearer, layers)).toBeNull();
  });

  it('resolves a raw item paperdoll without introducing a world animation layer', async () => {
    const wearer = 400;
    const bracelet = 0x1086;
    const corsage = 0xb1c0;
    const stockGump = 50495;
    const braceletGump = 65200;
    const fit = originalFit(wearer);
    fit.paperdolls[stockGump] = image(wearer, 'doll-corsage', false);
    fit.paperdolls[braceletGump] = image(wearer, 'doll-bracelet', false);
    fit.itemOverrides = { [bracelet]: { gumpId: braceletGump } };
    expect(validOriginalsFitItemOverrides({ [bracelet]: { gumpId: 12 } }, fit.frames, fit.paperdolls, wearer)).toBe(false);
    expect(validOriginalsFitItemOverrides({ [bracelet]: { body: 495, gumpId: braceletGump } }, fit.frames,
      fit.paperdolls, wearer)).toBe(false);
    const { manager } = fixture({ fits: [fit] });
    const doll = await originalPaperdollFit(manager, wearer, [
      12, { gumpId: stockGump, itemId: bracelet }, { gumpId: stockGump, itemId: corsage },
    ]);
    expect(doll.textures.get(originalPaperdollFitKey(stockGump, bracelet))._uoGfxV2File)
      .toBe(fit.paperdolls[braceletGump].file);
    expect(doll.textures.get(originalPaperdollFitKey(stockGump, corsage))._uoGfxV2File)
      .toBe(fit.paperdolls[stockGump].file);
    const layers = [{ layer: 14, itemId: bracelet, body: 495, animBody: 495, action: 4, nonVisual: true }];
    const cycles = await loadOriginalMobileFitCycles(manager, wearer, 4, 0, layers);
    expect(cycles.has(14)).toBe(false);
    expect(resolveMobile(manager, wearer, layers).layers.size).toBe(0);
  });

  it('uses seated clips only for a complete fit that opts into mounted playback', async () => {
    const fitted = originalFit(400);
    fitted.mountedRider = true;
    for (const [body, actions] of Object.entries(fitted.frames)) {
      for (let action = 23; action <= 29; action++) {
        actions[action] = Object.fromEntries([0, 1, 2, 3, 4].map(direction =>
          [direction, [image(body, `ride-${action}-${direction}`)]]));
      }
    }
    const old = { ...fitted, wearer: 401, mountedRider: undefined,
      frames: { 401: fitted.frames[400], 468: fitted.frames[468] } };
    const broken = { ...fitted, wearer: 402,
      frames: { 402: { ...fitted.frames[400], 29: undefined }, 468: fitted.frames[468] } };
    const { manager } = fixture({ fits: [fitted, old, broken] });
    const mounted = (wearer, action = 25) => originalMobileFit(manager, wearer, action, 4, 0, 1,
      [{ layer: 20, body: 468, action }], false, descriptor(wearer), true);
    for (const wearer of [400, 401, 402]) expect(mounted(wearer)).toBeNull();
    await manifestReady(manager, 400, 401, 402);
    expect(mounted(400)).toBeNull();
    await Promise.all(manager._originalWearableTextureLoads.values());
    expect(mounted(400).body.texture._uoGfxV2File).toBe(image(400, 'ride-25-4').file);
    expect(mounted(400, 4)).toBeNull();
    expect(mounted(401)).toBeNull();
    expect(mounted(402)).toBeNull();
    expect(manager._originalWearableManifests.get(descriptor(402)).fit).toBeNull();
  });

  it('only uses explicitly registered equipment tracks on a partially covered rider', async () => {
    const fit = originalFit(400);
    fit.frames[522] = {};
    for (const body of [400, 522]) {
      for (const action of [10, 23, 24, 25, 26, 27, 28, 29]) {
        fit.frames[body][action] = Object.fromEntries([0, 1, 2, 3, 4].map(direction =>
          [direction, [image(body, `ride-${action}-${direction}`)]]));
      }
    }
    fit.mountedRider = true;
    fit.mountedRiderTracks = [522];
    fit.directEquipmentActions = [10];
    expect(validOriginalsMountedRider(true, fit.frames, 400, undefined, [522])).toBe(true);
    expect(validOriginalsMountedRider(true, fit.frames, 400)).toBe(false);
    for (const invalid of [[], [522, 522], [400], [468], [600], ['522']]) {
      expect(validOriginalsMountedRider(true, fit.frames, 400, undefined, invalid)).toBe(false);
    }
    expect(validOriginalsMountedRider(undefined, fit.frames, 400, undefined, [522])).toBe(false);
    const { manager, fetch } = fixture({ fits: [fit] });
    const select = equipment => originalMobileFit(manager, 400, 25, 4, 0, 1,
      equipment, false, descriptor(400), true);
    const fighting = equipment => originalMobileFit(manager, 400, 10, 0, 0, 1, equipment);
    // The source body 522 has a fitted rider plate even if stock aliases it
    // to 543 and resolves an idle standing action.
    const leggings = { layer: 4, animBody: 522, body: 543, action: 4 };
    const other = { layer: 4, animBody: 543, body: 522, action: 4 };
    expect(select([leggings])).toBeNull();
    await manifestReady(manager, 400);
    expect(select([other])).toBeNull();
    expect(select([leggings, ...equipment])).toBeNull();
    expect(fighting(equipment)).toBeNull();
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(select([leggings])).toBeNull();
    await Promise.all(manager._originalWearableTextureLoads.values());
    const mounted = select([leggings]);
    expect(mounted.body.texture._uoGfxV2File).toBe(image(400, 'ride-25-4').file);
    expect(mounted.layers.get(4).texture._uoGfxV2File).toBe(image(522, 'ride-25-4').file);
    expect(select([leggings, ...equipment])).toBeNull();
    expect(select([other])).toBeNull();
    expect(fighting([leggings])).toBeNull();
    await Promise.all(manager._originalWearableTextureLoads.values());
    expect(fighting([leggings]).layers.get(4).texture._uoGfxV2File).toBe(image(522, 'ride-10-0').file);
  });

  it('accepts a complete mounted archer timeline for its one equipped ranged weapon', () => {
    for (const [ground, mounted, weapon, opposite, alternate, mountedCount] of [
      [18, 27, 649, 28, 950, 5], [18, 27, 950, 28, 649, 5],
      [19, 28, 651, 27, 939, 7], [19, 28, 939, 27, 651, 7],
    ]) {
      const actions = [ground, 23, 24, 25, 26, mounted, 29];
      const count = { [ground]: 7, [mounted]: mountedCount };
      const track = () => Object.fromEntries(actions.map(action => [action,
        Object.fromEntries([0, 1, 2, 3, 4].map(direction => [direction, Array(count[action] ?? 2).fill(1)]))]));
      const frames = { 400: track(), 468: track(), [weapon]: track() };
      const requirements = { [ground]: { 2: [weapon] }, [mounted]: { 2: [weapon] } };
      expect(validOriginalsMountedRider(true, frames, 400, requirements)).toBe(true);
      expect(validOriginalsMountedRider(true, frames, 400, { [mounted]: { 2: [weapon] } })).toBe(false);
      expect(validOriginalsMountedRider(true, frames, 400, { ...requirements, [ground]: { 1: [weapon] } })).toBe(false);
      expect(validOriginalsMountedRider(true, frames, 400, { ...requirements, [ground]: { 2: [alternate] } })).toBe(false);
      frames[468][opposite] = {};
      expect(validOriginalsMountedRider(true, frames, 400, requirements)).toBe(false);
      delete frames[468][opposite];
      frames[468][mounted][4] = [1];
      expect(validOriginalsMountedRider(true, frames, 400, requirements)).toBe(false);
      for (const row of Object.values(frames)) row[mounted][4] = [1];
      expect(validOriginalsMountedRider(true, frames, 400, requirements)).toBe(false);
    }
  });

  it('warms the authored Gargoyle flight group without stock frame metadata and keeps outfits atomic', async () => {
    const fit = originalFit(666);
    fit.supplementalActions = [62, 63, 64, 65];
    for (const action of fit.supplementalActions) {
      fit.frames[666][action] = Object.fromEntries([0, 1, 2, 3, 4].map(dir =>
        [dir, Array.from({ length: 10 }, (_, frame) => image(666, `air-${action}-${dir}-${frame}`))]));
    }
    const noOptIn = originalFit(667);
    noOptIn.frames[667][64] = fit.frames[666][64];
    const { manager, fetch } = fixture({ fits: [fit, noOptIn] });
    const selected = (wearer, equipped = []) => originalSupplementalMobileFit(manager, wearer, 64, 2, 12, equipped);

    expect(selected(666)).toBeNull();
    await manifestReady(manager, 666);
    expect(selected(666, [{ layer: 5, body: 434, action: 64 }])).toBeNull();
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(selected(666)).toBeNull();
    await Promise.all(manager._originalWearableTextureLoads.values());
    expect(selected(666).body.texture._uoGfxV2File).toBe(image(666, 'air-64-2-2').file);
    expect(manager._mobileTextures.size).toBe(10);
    expect(selected(667)).toBeNull();
    await manifestReady(manager, 667);
    expect(selected(667)).toBeNull();
    manager._customMobileBodies = new Map([[666, {}]]);
    expect(selected(666)).toBeNull();
    manager._customMobileBodies.clear();
    for (const mode of ['classic', 'gfxv2']) {
      manager.graphicsVersion = mode;
      expect(selected(666)).toBeNull();
    }
  });

  it('stays inactive without an exact scoped descriptor or in the other graphics modes', () => {
    const { manager, fetch } = fixture();
    manager._originalArt.wearableFits[400].file = descriptor(401);
    expect(originalsFitDescriptor(manager, 400)).toBeNull();
    expect(resolveMobile(manager, 400)).toBeNull();
    manager.graphicsVersion = 'gfxv2';
    expect(resolveMobile(manager, 401)).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('warms complete cycles and isolates a shared equipment body for different wearers', async () => {
    const { manager } = fixture();
    expect(resolveMobile(manager, 400)).toBeNull();
    expect(resolveMobile(manager, 401)).toBeNull();
    await manifestReady(manager, 400, 401);
    expect(resolveMobile(manager, 400)).toBeNull();
    expect(resolveMobile(manager, 401)).toBeNull();
    await Promise.all(manager._originalWearableTextureLoads.values());
    const first = resolveMobile(manager, 400);
    const second = resolveMobile(manager, 401);
    expect(first.body.texture._uoGfxV2File).toBe(image(400, 'body-b').file);
    expect(second.body.texture._uoGfxV2File).toBe(image(401, 'body-b').file);
    expect(first.layers.get(20).texture._uoGfxV2File).toBe(image(400, 'cloak-b').file);
    expect(second.layers.get(20).texture._uoGfxV2File).toBe(image(401, 'cloak-b').file);
    expect(resolveMobile(manager, 400, equipment, 0).layers.get(20).texture._uoGfxV2File).toBe(image(400, 'cloak-a').file);
    expect(manager._mobileTextures.size).toBe(8);
  });

  it('uses the named fitted equipment before its stock alias only for complete authored cycles', async () => {
    const fit = originalFit(401);
    const cycle = (body, name) => [image(body, `${name}-a`), image(body, `${name}-b`)];
    fit.frames[401][16] = { 0: cycle(401, 'cast') };
    fit.frames[401][17] = { 0: cycle(401, 'throw') };
    fit.frames[543] = { 4: { 0: cycle(543, 'leather') } };
    fit.frames[522] = {
      4: { 0: cycle(522, 'studded-idle') },
      16: { 0: cycle(522, 'studded-cast') },
      17: { 0: [image(522, 'studded-throw-a'), { ...image(522, 'studded-throw-b'), scale: 1 }] },
    };
    fit.equipmentActionOverrides = { 522: [16, 17] };
    fit.requiredEquipment = { 16: { 4: [522] } };
    const { manager, fetch } = fixture({ fits: [fit] });
    // Studded leggings use 522, which the installed Body.def aliases to the leather legs.
    const studded = [{ layer: 4, body: 543, animBody: 522, action: 4 }];
    const leather = [{ layer: 4, body: 543, animBody: 543, action: 4 }];
    const cast = await loadOriginalMobileFitCycles(manager, 401, 16, 0, studded);
    expect(cast.get(4)[1].texture._uoGfxV2File).toBe(image(522, 'studded-cast-b').file);
    const liveCast = equips => originalMobileFit(manager, 401, 16, 0, 1, 2, equips);
    expect(liveCast(studded).layers.get(4).texture._uoGfxV2File).toBe(image(522, 'studded-cast-b').file);
    expect(liveCast(leather)).toBeNull();
    for (const action of [4, 17]) {
      const clips = await loadOriginalMobileFitCycles(manager, 401, action, 0, studded);
      expect(clips.get(4)[1].texture._uoGfxV2File).toBe(image(543, 'leather-b').file);
    }
    expect(fetch.mock.calls.some(([file]) => file.includes('studded-idle') || file.includes('studded-throw'))).toBe(false);
    manager._customMobileBodies = new Map([[522, {}]]);
    expect(liveCast(studded)).toBeNull();
    expect(await loadOriginalMobileFitCycles(manager, 401, 16, 0, studded)).toBeNull();
  });

  it('keeps both body and equipment on the fallback when an item is unsupported or a cycle has a missing slot', async () => {
    const fit = originalFit(400);
    fit.frames[468][4][0].pop();
    const { manager, fetch } = fixture({ fits: [fit] });
    expect(resolveMobile(manager, 400)).toBeNull();
    await manifestReady(manager, 400);
    expect(resolveMobile(manager, 400)).toBeNull();
    expect(resolveMobile(manager, 400, [{ layer: 6, body: 555, action: 4 }])).toBeNull();
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('does not apply a fitted body when its fitted garment image fails decoding', async () => {
    const { manager } = fixture({ missing: ['400-cloak-b'] });
    expect(resolveMobile(manager, 400)).toBeNull();
    await manifestReady(manager, 400);
    expect(resolveMobile(manager, 400)).toBeNull();
    await Promise.all(manager._originalWearableTextureLoads.values());
    expect(manager._mobileTextures.size).toBe(3);
    expect(resolveMobile(manager, 400, equipment, 0)).toBeNull();
  });

  it('keeps the whole fit native during a stalled layer and retries it after cooling down', async () => {
    vi.useFakeTimers();
    const { manager, fetch } = fixture();
    const respond = fetch.getMockImplementation();
    let stalled = 0;
    fetch.mockImplementation((url, options) => {
      if (!url.includes('401-cloak-b') || stalled >= 2) return respond(url, options);
      stalled++;
      return new Promise((_, reject) => options.signal.addEventListener('abort',
        () => reject(options.signal.reason), { once: true }));
    });
    const loading = loadOriginalMobileFitCycles(manager, 401, 4, 0, equipment);
    await vi.advanceTimersByTimeAsync(12000);
    expect(await loading).toBeNull();
    expect(stalled).toBe(2);
    expect(manager._originalWearableTextureLoads.size).toBe(0);
    expect(manager._originalWearableTextureFailures.size).toBe(0);
    expect(manager._gfxV2RetryAt.size).toBe(1);
    expect(resolveMobile(manager, 401)).toBeNull();
    await vi.advanceTimersByTimeAsync(4999);
    expect(await loadOriginalMobileFitCycles(manager, 401, 4, 0, equipment)).toBeNull();
    await vi.advanceTimersByTimeAsync(1);
    expect(await loadOriginalMobileFitCycles(manager, 401, 4, 0, equipment)).not.toBeNull();
    expect(resolveMobile(manager, 401).layers.get(20).texture._uoGfxV2File).toBe(image(401, 'cloak-b').file);
    expect(fetch.mock.calls.filter(([url]) => url.includes('401-cloak-b'))).toHaveLength(3);
    expect(manager._gfxV2RetryAt.size).toBe(0);
  });

  it('loads a detached body and complete wearable timelines together', async () => {
    const { manager } = fixture();
    const layers = await loadOriginalMobileFitCycles(manager, 401, 4, 0, equipment);
    expect(layers.get(null).map(row => row.texture._uoGfxV2File)).toEqual([
      image(401, 'body-a').file, image(401, 'body-b').file,
    ]);
    expect(layers.get(20).map(row => row.texture._uoGfxV2File)).toEqual([
      image(401, 'cloak-a').file, image(401, 'cloak-b').file,
    ]);
  });

  it('requires the exact equipment layer and body for a constrained action only on that wearer', async () => {
    const female = originalFit(401);
    female.requiredEquipment = { 4: { 2: [468] } };
    const { manager, fetch } = fixture({ fits: [originalFit(400), female] });
    const matched = [{ layer: 2, body: 468, action: 4 }];
    expect(resolveMobile(manager, 401, [])).toBeNull();
    await manifestReady(manager, 401);
    expect(resolveMobile(manager, 401, equipment)).toBeNull();
    expect(resolveMobile(manager, 401, [{ ...matched[0], body: 469 }])).toBeNull();
    expect(await loadOriginalMobileFitCycles(manager, 401, 4, 0, [])).toBeNull();
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(await loadOriginalMobileFitCycles(manager, 401, 4, 0, matched)).not.toBeNull();
    expect(resolveMobile(manager, 401, matched).layers.has(2)).toBe(true);
    expect(await loadOriginalMobileFitCycles(manager, 400, 4, 0, [])).not.toBeNull();
  });

  it('rejects invalid equipment requirements instead of playing the action for every outfit', async () => {
    const female = originalFit(401);
    female.requiredEquipment = { 4: { 2: [576] } };
    const { manager, fetch } = fixture({ fits: [female] });
    expect(await loadOriginalMobileFitCycles(manager, 401, 4, 0, [])).toBeNull();
    expect(resolveMobile(manager, 401, equipment)).toBeNull();
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('binds an opted-in held item to the authored idle even when stock resolves it to the attack', async () => {
    const dressed = [666, 667].map(wearer => {
      const fit = originalFit(wearer);
      fit.frames[wearer][9] = { 0: [image(wearer, 'attack-a'), image(wearer, 'attack-b')] };
      fit.frames[673] = {
        4: { 0: [image(wearer, 'dagger-idle-a'), image(wearer, 'dagger-idle-b')] },
        9: { 0: [image(wearer, 'dagger-attack-a'), image(wearer, 'dagger-attack-b')] },
      };
      return fit;
    });
    dressed[0].equipmentActionOverrides = { 673: [4] };
    const knife = [{ layer: 1, body: 673, action: 9 }];
    const { manager, fetch } = fixture({ fits: dressed });
    const draw = (wearer, group) => originalMobileFit(manager, wearer, group, 0, 1, 2, knife);
    expect(draw(666, 9)).toBeNull();
    await manifestReady(manager, 666);
    expect(draw(666, 9)).toBeNull();
    await Promise.all(manager._originalWearableTextureLoads.values());
    expect(draw(666, 9).layers.get(1).texture._uoGfxV2File).toBe(image(666, 'dagger-attack-b').file);

    expect(draw(666, 4)).toBeNull();
    await Promise.all(manager._originalWearableTextureLoads.values());
    expect(draw(666, 4).layers.get(1).texture._uoGfxV2File).toBe(image(666, 'dagger-idle-b').file);
    expect((await loadOriginalMobileFitCycles(manager, 666, 4, 0, knife)).get(1)[0].texture._uoGfxV2File)
      .toBe(image(666, 'dagger-idle-a').file);
    expect((await loadOriginalMobileFitCycles(manager, 667, 4, 0, knife)).get(1)[0].texture._uoGfxV2File)
      .toBe(image(667, 'dagger-attack-a').file);
    expect(draw(666, 9).layers.get(1).texture._uoGfxV2File).toBe(image(666, 'dagger-attack-b').file);
    fetch.mockClear();
    for (const mode of ['classic', 'gfxv2']) {
      manager.graphicsVersion = mode;
      expect(draw(666, 4)).toBeNull();
      expect(await loadOriginalMobileFitCycles(manager, 666, 4, 0, knife)).toBeNull();
    }
    expect(fetch).not.toHaveBeenCalled();
  });

  it('keeps the whole fit on fallback when its explicitly bound equipment frame cannot decode', async () => {
    const addressed = originalFit(666);
    addressed.frames[673] = { 4: { 0: [image(666, 'idle-a'), image(666, 'idle-b')] },
      9: { 0: [image(666, 'attack-a'), image(666, 'attack-b')] } };
    addressed.equipmentActionOverrides = { 673: [4] };
    const knife = [{ layer: 1, body: 673, action: 9 }];
    const { manager } = fixture({ fits: [addressed], missing: ['idle-b'] });
    expect(await loadOriginalMobileFitCycles(manager, 666, 4, 0, knife)).toBeNull();
    expect(resolveMobile(manager, 666, knife, 0)).toBeNull();
  });

  it('falls back for detached clips with a missing, broken, or shard-owned layer', async () => {
    const { manager } = fixture({ missing: ['401-cloak-b'] });
    expect(await loadOriginalMobileFitCycles(manager, 401, 4, 0, equipment)).toBeNull();
    expect(await loadOriginalMobileFitCycles(manager, 401, 4, 0, [{ layer: 5, body: 435, action: 4 }])).toBeNull();
    manager._customMobileBodies = new Set([468]);
    expect(await loadOriginalMobileFitCycles(manager, 400, 4, 0, equipment)).toBeNull();
  });

  it('returns only complete, valid paperdoll sets', async () => {
    const { manager } = fixture();
    const fitted = await originalPaperdollFit(manager, 400, [12, 50468]);
    expect(fitted.textures.get(12)._uoGfxV2File).toBe(image(400, 'doll-body', false).file);
    expect(fitted.textures.get(50468)._uoGfxV2File).toBe(image(400, 'doll-cloak', false).file);
    expect(await originalPaperdollFit(manager, 400, [12, 50468, 6])).toBeNull();
  });

  it('preserves the shard body, equipment animation, and gump overrides for the whole composition', async () => {
    const { manager, fetch } = fixture();
    manager._customMobileBodies = new Map([[400, {}], [468, {}]]);
    expect(resolveMobile(manager, 400)).toBeNull();
    expect(resolveMobile(manager, 401)).toBeNull();
    expect(await originalPaperdollFit(manager, 400, [12, 50468])).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
    manager._assetOverrides = { gump: new Map([[12, { gfxV2: true }]]) };
    const fitted = await originalPaperdollFit(manager, 401, [12, 50468]);
    expect(fitted).not.toBeNull();
    manager._assetOverrides.gump.set(50468, { file: '/custom/shard-cloak.png' });
    expect(await originalPaperdollFit(manager, 401, [12, 50468])).toBeNull();
    expect(await fittedPaperdollTexture(manager, fitted.fit, 50468)).toBeNull();
  });
});
