// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Texture } from 'pixi.js';
import { createCreatureCatalog, CREATURE_SHARD_ROOT } from '../scripts/originals-creature-catalog.mjs';
import { assets } from '../src/assets/asset-manager.js';
import * as fetcher from '../src/assets/asset-fetch.js';
import * as gfx from '../src/assets/gfxv2.js';
import { originalCreatureMap } from '../src/assets/originals-creature-stream.js';
import { AsyncWorkPool } from '../src/shared/runtime-governor.js';

afterEach(() => vi.restoreAllMocks());

const current = () => true;
const art = '/custom/nodeuo-originals/art/';
const row = { file: art + 'wolf.png', scale: 4, w: 23, h: 27, cx: 11, cy: 0 };
const dirs = Object.fromEntries([0, 1, 2, 3, 4].map(d =>
  [d, [{ ...row, file: art + 'pose-' + d + '.png' }, row]]));
const { catalog, shards } = createCreatureCatalog({
  schemaVersion: 2, format: 'nodeuo.original-art', shards: { 'land/00': { count: 1 } },
  creatureAnimations: {
    225: { type: 'ANIMAL', name: 'Wolf', actions: { 4: { dirs: { 0: [row] } } } },
    740: { type: 'MONSTER', name: 'Wraith', actionAliases: { 13: 4 }, actions: { 4: { dirs } } },
    605: { type: 'HUMAN', name: 'Elf', actions: { 4: { dirs } } },
  },
});
const payload = file => JSON.parse(shards.get(file.slice(CREATURE_SHARD_ROOT.length)).toString());

function setup() {
  const manager = new assets.constructor();
  manager.graphicsVersion = 'originals';
  manager.configureMobileAtlas({ bodies: {}, shards: { 0: { file: 'native.json' } }, shardSize: 1024 });
  manager._originalArt = catalog;
  manager._originalCreatureAnimations = originalCreatureMap(catalog);
  manager._decodePool = new AsyncWorkPool(2);
  manager._creaturePool = new AsyncWorkPool(3);
  const request = vi.spyOn(fetcher, 'fetchJsonVerified').mockImplementation(async file => payload(file));
  const decode = vi.spyOn(gfx, 'loadGfxV2Texture').mockImplementation(async () => new Texture());
  return { manager, request, decode };
}

describe('opportunistic Originals creature preparation', () => {
  it('prepares only frame zero at low priority, then shares the exact alias and facing with a draw', async () => {
    const { manager, request, decode } = setup();
    const metadata = vi.spyOn(manager._creaturePool, 'run');
    const images = vi.spyOn(manager._decodePool, 'run');
    expect(await manager.prepareCreatureFrame(740, 13, 3, current)).toBe(true);
    expect(metadata.mock.calls[0][2]).toEqual({ priority: 3 });
    expect(images.mock.calls[0][2]).toEqual({ priority: 3 });
    expect(decode.mock.calls[0][1]).toBe(art + 'pose-3.png');
    const [frame] = manager._mobileTextures.values();
    expect(frame.frameCount).toBe(2);
    manager._mobileTextures.set('visible', {});
    manager._decodePool.active = 2;
    expect(await manager.prepareCreatureFrame(740, 4, 3, current)).toBe(true);
    expect([...manager._mobileTextures.values()][0]).toBe(frame);
    expect(manager.mobileFrameTextureSync(740, 13, 3, 0)).toBe(frame);
    expect(request).toHaveBeenCalledOnce();
    expect(decode).toHaveBeenCalledOnce();
  });

  it('warms a single-direction clip under the actual rendered direction', async () => {
    const { manager, decode } = setup();
    expect(await manager.prepareCreatureFrame(225, 4, 4, current)).toBe(true);
    expect(manager.mobileFrameTextureSync(225, 4, 4, 0)?.texture).toBeInstanceOf(Texture);
    expect(manager.mobileFrameTextureSync(225, 4, 0, 0)?.texture).toBeInstanceOf(Texture);
    expect(decode).toHaveBeenCalledOnce();
  });

  it('shares work with a visible actor even when the predicted encounter has just expired', async () => {
    const { manager, request, decode } = setup();
    const started = Promise.withResolvers(), image = Promise.withResolvers();
    decode.mockImplementationOnce(() => {
      started.resolve();
      return image.promise;
    });
    let active = true;
    const pending = manager.prepareCreatureFrame(740, 13, 1, () => active);
    await started.promise;
    active = false;
    expect(manager.mobileFrameTextureSync(740, 4, 1, 0)).toBeNull();
    const display = manager.mobileFrameTexture(740, 4, 1, 0);
    const texture = new Texture();
    image.resolve(texture);
    expect(await pending).toBe(false);
    expect((await display).texture).toBe(texture);
    expect(request).toHaveBeenCalledOnce();
    expect(decode).toHaveBeenCalledOnce();
  });

  it('leaves room for visible work in all three pools and never joins a backlog', async () => {
    const { manager, request } = setup();
    expect(manager.canPrepareCreature()).toBe(true);
    for (const pool of [manager._decodePool, manager._creaturePool]) {
      pool.active = pool.limit - 1;
      expect(manager.canPrepareCreature()).toBe(false);
      pool.active--;
      expect(manager.canPrepareCreature()).toBe(true);
      pool.stats.queued = 1;
      expect(manager.canPrepareCreature()).toBe(false);
      pool.stats.queued = 0;
    }
    const transport = manager._gfxV2Transport = { active: 4, foreground: [], background: [] };
    expect(manager.canPrepareCreature()).toBe(true);
    for (const queue of [transport.foreground, transport.background]) {
      queue.push(() => {});
      expect(manager.canPrepareCreature()).toBe(false);
      queue.pop();
    }
    transport.active++;
    expect(manager.canPrepareCreature()).toBe(false);
    expect(await manager.prepareCreatureFrame(225, 4, 0, current)).toBe(false);
    expect(request).not.toHaveBeenCalled();
  });

  it('skips stale, playable, equipment, overridden, native and Classic requests', async () => {
    const { manager, request, decode } = setup();
    manager._originalEquipmentAnimations = new Map([[713, { type: 'EQUIPMENT' }]]);
    manager._customMobileBodies.set(740, { actions: { 4: { dirs } } });
    expect(await manager.prepareCreatureFrame(225, 4, 0, () => false)).toBe(false);
    for (const body of [605, 713, 740, 24]) {
      expect(await manager.prepareCreatureFrame(body, 4, 0, current)).toBe(false);
    }
    manager.graphicsVersion = 'classic';
    expect(manager.canPrepareCreature()).toBe(false);
    expect(await manager.prepareCreatureFrame(225, 4, 0, current)).toBe(false);
    expect(request).not.toHaveBeenCalled();
    expect(decode).not.toHaveBeenCalled();
  });

  it.each(['teleport', 'backlog', 'reload'])('skips the PNG after %s while metadata is in flight', async reason => {
    const { manager, request, decode } = setup();
    let active = true;
    request.mockImplementationOnce(async file => {
      if (reason === 'teleport') active = false;
      if (reason === 'backlog') manager._decodePool.active++;
      if (reason === 'reload') manager.configureMobileAtlas({ bodies: {} });
      return payload(file);
    });
    expect(await manager.prepareCreatureFrame(225, 4, 0, () => active)).toBe(false);
    expect(request).toHaveBeenCalledOnce();
    expect(decode).not.toHaveBeenCalled();
  });

  it('checks the view again when the decode worker starts and releases a skipped frame for visible use', async () => {
    const { manager, decode } = setup();
    await manager.ensureMobileBody(225);
    let active = true;
    const pending = manager.prepareCreatureFrame(225, 4, 0, () => active);
    active = false;
    expect(await pending).toBe(false);
    expect(decode).not.toHaveBeenCalled();
    expect((await manager.mobileFrameTexture(225, 4, 0, 0))?.texture).toBeInstanceOf(Texture);
    expect(decode).toHaveBeenCalledOnce();
  });

  it('respects metadata retry deadlines without fetching a native fallback', async () => {
    const { manager, request, decode } = setup();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    request.mockRejectedValueOnce(new Error('offline'));
    expect(await manager.prepareCreatureFrame(225, 4, 0, current)).toBe(false);
    expect(await manager.prepareCreatureFrame(225, 4, 0, current)).toBe(false);
    expect(request).toHaveBeenCalledOnce();
    expect(decode).not.toHaveBeenCalled();
  });

  it('respects the existing PNG retry deadline on a failed decode', async () => {
    const { manager, request, decode } = setup();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    decode.mockRejectedValueOnce(new Error('unreadable'));
    expect(await manager.prepareCreatureFrame(225, 4, 0, current)).toBe(false);
    expect(await manager.prepareCreatureFrame(225, 4, 0, current)).toBe(false);
    expect(request).toHaveBeenCalledOnce();
    expect(decode).toHaveBeenCalledOnce();
    expect(manager._mobileTextures.size).toBe(0);
  });
});
