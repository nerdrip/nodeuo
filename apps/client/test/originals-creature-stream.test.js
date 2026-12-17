// @vitest-environment happy-dom
import { webcrypto } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createCreatureCatalog, CREATURE_SHARD_ROOT } from '../scripts/originals-creature-catalog.mjs';
import { assets } from '../src/assets/asset-manager.js';
import { initializeGfxV2 } from '../src/assets/gfxv2.js';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

// Body 740 also identifies a headwear bank. Its native replacement is
// already resident so a transient substitution would be visible at once.
const wraith = 740, variant = 19511, elf = 605;
const art = '/custom/nodeuo-originals/art/';
function clip(file) {
  const row = { file: art + file, scale: 4, w: 23, h: 60, cx: 11, cy: -4 };
  return { dirs: Object.fromEntries([0, 1, 2, 3, 4].map(dir => [dir, [row]])) };
}
function nativeClip(customFile) {
  return { dirs: { 0: [{ customFile, w: 21, h: 58, cx: 10, cy: -2 }] } };
}
function nativeAtlas() {
  return {
    bodies: {
      24: { actions: { 4: nativeClip('native.png') } },
      [elf]: { actions: { 4: nativeClip('stock.png'), 9: nativeClip('attack.png') } },
    },
    aliases: { [wraith]: { trueBody: 24, hue: 93 } },
    corpseConv: { [wraith]: { corpseBody: 24 } },
  };
}

async function setup() {
  const { catalog, shards } = createCreatureCatalog({
    schemaVersion: 2, format: 'nodeuo.original-art', shards: { 'land/00': { count: 1 } },
    equipmentAnimations: {
      [wraith]: {
        type: 'EQUIPMENT', name: 'Cap', items: [0x269d, 0x269e],
        actions: Object.fromEntries(Array.from({ length: 35 }, (_, i) => [i, clip('cap.png')])),
      },
    },
    creatureAnimations: {
      [wraith]: {
        type: 'MONSTER', name: 'Wraith', flags: 0x10000, authoredHue: 123,
        actionAliases: { 13: 4 }, actions: { 2: clip('fall.png'), 3: clip('die.png'), 4: clip('wraith.png') },
      },
      [variant]: {
        type: 'MONSTER', name: 'Spectre', actions: { 4: clip('spectre.png') },
        variantOf: { body: wraith, definitionId: 'spectre' },
      },
      [elf]: { type: 'HUMAN', name: 'Elf', actions: { 4: clip('elf.png') } },
      225: { type: 'ANIMAL', name: 'Wolf', actions: { 4: { dirs: { 0: clip('wolf.png').dirs[0] } } } },
    },
  });
  const headers = catalog.creatureAnimationShards;
  const payload = url => shards.get(url.slice(CREATURE_SHARD_ROOT.length));
  const respond = bytes => new Response(Uint8Array.from(bytes).buffer, {
    headers: { 'content-type': 'application/json' },
  });
  const request = vi.fn(async url => respond(payload(url)));
  vi.stubGlobal('Worker', undefined);
  vi.stubGlobal('crypto', webcrypto);
  vi.stubGlobal('fetch', request);
  const manager = new assets.constructor();
  manager.graphicsVersion = 'originals';
  manager.configureMobileAtlas(nativeAtlas());
  manager._gfxV2IndexPromise = Promise.resolve({
    schemaVersion: 1, format: 'nodeuo.gfxv2', complete: true, scale: 4, useClassicAtlas: true,
  });
  manager._originalArtPromise = Promise.resolve({ ...catalog, sourceBytes: 12345 });
  await initializeGfxV2(manager, []);
  // Keep the production JSON transport and digest verification. Replace
  // only image decoding so a test can identify the selected sprite.
  const decode = vi.spyOn(manager, '_loadCustomMobileFrame').mockImplementation(async (info, key) => {
    manager._mobileTextures.set(key, info.meta);
    return info.meta;
  });
  return { manager, request, decode, headers, payload, respond };
}

describe('Originals creature animation streaming', () => {
  it('resolves actions, aliases, dyes, variants and corpse art from headers without fetching clips', async () => {
    const { manager, request } = await setup();
    expect(manager._originalCreatureAnimations.get(wraith).shard).toBeTruthy();
    expect(manager.mobileBodyInfo(wraith)).toMatchObject({ type: 'MONSTER', flags: 0x10000, name: 'Wraith' });
    expect(manager.mobileActionExists(wraith, 13, 4)).toBe(true);
    expect(manager.mobileActionExists(wraith, 14, 4)).toBe(false);
    expect(manager.mobileActionExists(225, 4, 0)).toBe(true);
    expect(manager.mobileActionExists(225, 4, 1)).toBe(false);
    expect(manager.mobileRenderHue(wraith, 123)).toBe(0);
    expect(manager.mobileRenderHue(wraith, 17)).toBe(17);
    expect(manager.mobileDefinitionArtBody(wraith, 'spectre')).toBe(variant);
    expect(manager.mobileDefinitionArtBody(wraith, 'other')).toBe(wraith);
    expect(manager.resolveCorpseBody(wraith)).toMatchObject({ corpseBody: wraith, authored: true });
    expect(request).not.toHaveBeenCalled();
  });

  it('starts on the first cold synchronous draw and shares one verified request across concurrent callers', async () => {
    const { manager, request, decode, headers, payload, respond } = await setup();
    const first = Promise.withResolvers();
    request.mockReturnValueOnce(first.promise);
    expect(manager.isMobileBodyMetadataReady(wraith)).toBe(false);
    expect(manager.mobileFrameTextureSync(wraith, 13, 0, 0)).toBeNull();
    await vi.waitFor(() => expect(request).toHaveBeenCalledTimes(1));
    const others = Array.from({ length: 12 }, () => manager.ensureMobileBody(wraith));
    expect(manager.mobileFrameTextureSync(wraith, 13, 0, 0)).toBeNull();
    expect(decode).not.toHaveBeenCalled();
    first.resolve(respond(payload(headers[wraith].file)));
    await Promise.all(others);
    expect(manager._originalCreatureAnimations.get(wraith).shard).toBeFalsy();
    expect(manager.isMobileBodyMetadataReady(wraith)).toBe(true);
    expect((await manager.mobileFrameTexture(wraith, 13, 0, 0)).customFile).toBe(art + 'wraith.png');
    expect(manager.mobileFrameTextureSync(wraith, 4, 0, 0).customFile).toBe(art + 'wraith.png');
    expect(request.mock.calls.map(([url]) => url)).toEqual([headers[wraith].file]);
  });

  it('never requests a creature for an equipment lookup or an explicit shard override', async () => {
    const { manager, request } = await setup();
    expect((await manager.mobileFrameTexture(wraith, 4, 0, 0, 400)).customFile).toBe(art + 'cap.png');
    manager._customMobileBodies.set(wraith, { actions: { 4: nativeClip('override.png') } });
    expect((await manager.mobileFrameTexture(wraith, 4, 0, 0)).customFile).toBe('override.png');
    expect(manager.mobileDefinitionArtBody(wraith, 'spectre')).toBe(wraith);
    expect(manager._originalCreatureAnimations.get(wraith).shard).toBeTruthy();
    expect(request).not.toHaveBeenCalled();
  });

  it('keeps native actions outside an elf bank and scopes equipment independently', async () => {
    const { manager, request, headers } = await setup();
    expect(manager.mobileActionExists(elf, 4, 0)).toBe(true);
    expect(manager.mobileActionExists(elf, 9, 0)).toBe(true);
    expect((await manager.mobileFrameTexture(elf, 4, 0, 0, 400)).customFile).toBe('stock.png');
    expect(request).not.toHaveBeenCalled();
    expect((await manager.mobileFrameTexture(elf, 4, 0, 0)).customFile).toBe(art + 'elf.png');
    expect((await manager.mobileFrameTexture(elf, 9, 0, 0)).customFile).toBe('attack.png');
    expect(request.mock.calls.map(([url]) => url)).toEqual([headers[elf].file]);
  });

  it('drops a delayed response after atlas replacement and permits a fresh load', async () => {
    const { manager, request, respond, payload, headers } = await setup();
    const first = Promise.withResolvers();
    request.mockReturnValueOnce(first.promise);
    const pending = manager.ensureMobileBody(wraith);
    await vi.waitFor(() => expect(request).toHaveBeenCalledTimes(1));
    manager.configureMobileAtlas(nativeAtlas());
    first.resolve(respond(payload(headers[wraith].file)));
    await pending;
    expect(manager._originalCreatureAnimations.get(wraith).shard).toBeTruthy();
    await manager.ensureMobileBody(wraith);
    expect(request).toHaveBeenCalledTimes(2);
    expect(manager._mobileFrameMeta(wraith, 13, 0, 0).meta.customFile).toBe(art + 'wraith.png');
  });

  it.each(['SHA-256', 'size'])('uses native art for five seconds after a %s mismatch, then retries', async kind => {
    const { manager, request, payload, respond, headers } = await setup();
    let now = 100;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const valid = payload(headers[wraith].file).toString('utf8');
    // Both corruptions are syntactically valid JSON. The digest case
    // changes a single byte without affecting the declared payload size.
    const invalid = kind === 'size' ? valid + ' ' : valid.replace('Wraith', 'wraith');
    request.mockResolvedValueOnce(respond(new TextEncoder().encode(invalid)));
    await manager.ensureMobileBody(wraith);
    expect(manager.resolveCorpseBody(wraith)).toEqual({ corpseBody: 24 });
    expect((await manager.mobileFrameTexture(wraith, 4, 0, 0)).customFile).toBe('native.png');
    now += 4999;
    await manager.ensureMobileBody(wraith);
    expect(manager.mobileFrameTextureSync(wraith, 4, 0, 0).customFile).toBe('native.png');
    expect(request).toHaveBeenCalledTimes(1);
    now += 2;
    expect((await manager.mobileFrameTexture(wraith, 4, 0, 0)).customFile).toBe(art + 'wraith.png');
    expect(manager.resolveCorpseBody(wraith)).toEqual({ corpseBody: wraith, authored: true });
    expect(request).toHaveBeenCalledTimes(2);
  });

  it('routes a failed definition-only variant to its base until the variant can be retried', async () => {
    const { manager, request, headers } = await setup();
    let now = 100;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    request.mockResolvedValueOnce(new Response(null, { status: 404 }));
    const selected = () => manager.mobileDefinitionArtBody(wraith, 'spectre');
    expect(selected()).toBe(variant);
    await manager.ensureMobileBody(selected());
    now += 4999;
    expect(selected()).toBe(wraith);
    expect((await manager.mobileFrameTexture(selected(), 4, 0, 0)).customFile).toBe(art + 'wraith.png');
    now += 2;
    expect(selected()).toBe(variant);
    expect((await manager.mobileFrameTexture(selected(), 4, 0, 0)).customFile).toBe(art + 'spectre.png');
    expect(request.mock.calls.map(([url]) => url)).toEqual([
      headers[variant].file, headers[wraith].file, headers[variant].file,
    ]);
  });
});
