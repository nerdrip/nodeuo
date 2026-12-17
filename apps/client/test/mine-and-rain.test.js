// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Container, Sprite, Texture } from 'pixi.js';
import { assets } from '../src/assets/asset-manager.js';
import { profile } from '../src/managers/profile-manager.js';
import { GameWorldPicker } from '../src/scenes/game-world-picker.js';
import { ChunkTextureBatch, frequentStatics } from '../src/renderer/chunk-texture-batch.js';
import { SurfacePass } from '../src/renderer/surface-pass.js';
import { surfaceBeds } from '../src/renderer/surface-beds.js';
import { mirrorStrip, poolEdge, SLICES } from '../src/renderer/surface-projection.js';
import { throughLight } from '../src/renderer/fixtures.js';
import { flameDrift } from '../src/renderer/light-points.js';
import { FieldLight } from '../src/renderer/field-light.js';
import { aheadChunks } from '../src/renderer/stream-health.js';
import { TileRenderer } from '../src/renderer/tile-renderer.js';
import { FrameTaskScheduler } from '../src/shared/runtime-governor.js';

afterEach(() => vi.restoreAllMocks());

it('binds the lit sprite to the WebGL input even after a text batch', () => {
  const lights = new FieldLight();
  const sprite = new Sprite(Texture.WHITE);
  try {
    lights.apply(sprite, { x: 0, warmth: 0 }, 0, 0);
    // Pixi uses the WGSL bindings to locate the matching GLSL sampler.
    expect(sprite.filters[0]._uniformBindMap[0][1]).toBe('uTexture');
  } finally {
    lights.destroy();
    sprite.destroy();
  }
});

describe('picking under the mountain', () => {
  function mine(zoom) {
    const world = { player: { x: 2564, y: 486, z: 0 }, underMountain: true };
    const camera = { cx: 45700, cy: 67100, viewX: 11, viewY: 23, viewW: 900, viewH: 680, zoom };
    const rows = [
      { x: 4, y: 6, z: 66, id: 0x53b },
      { x: 4, y: 6, z: 0, id: 0x53b },
      { x: 5, y: 6, z: -2, id: 0x56a },
      { x: 6, y: 6, z: 0, id: 0x550 },
    ];
    const map = {
      landAt: (x) => ({ z: x === 2563 ? 0 : 66 }),
      staticsAt: (x, y) => x === 320 && y === 60 ? rows : [],
    };
    const picker = new GameWorldPicker({ world, camera, assets: map });
    const point = (x, y, z) => {
      const screen = picker.worldScreenPoint(x, y, z);
      return [screen.x, screen.y];
    };
    return { world, picker, point };
  }

  it.each([.5, 1, 2])('keeps ground drops in reach and targets the actual mine floor at %ix', zoom => {
    const { picker, point } = mine(zoom);
    const here = point(2564, 486, 0);
    expect(picker.pickTile(...here)).toEqual({ x: 2564, y: 486, z: 0 });
    expect(picker.pickStatic(...here)).toMatchObject({ x: 2564, y: 486, z: 0, graphic: 0x53b });
    expect(picker.pickTile(...point(2565, 486, -2))).toEqual({ x: 2565, y: 486, z: -2 });
    expect(picker.pickTile(...point(2566, 486, 0))).toBeNull();
    expect(picker.pickTile(...point(2568, 486, 0))).toBeNull();
  });

  it('respects the exposed exit, an explicit construction plane and the restored summit', () => {
    const { world, picker, point } = mine(1);
    expect(picker.pickTile(...point(2563, 486, 0))).toEqual({ x: 2563, y: 486, z: 0 });
    expect(picker.pickTile(...point(2564, 486, 22), 22)).toEqual({ x: 2564, y: 486, z: 22 });
    world.underMountain = false;
    world.player.z = 66;
    expect(picker.pickTile(...point(2564, 486, 66))).toEqual({ x: 2564, y: 486, z: 66 });
  });
});

describe('local rainfall', () => {
  it('resamples a full 31×31 rainy view without another land lookup', () => {
    vi.spyOn(profile, 'get').mockImplementation(key => key === 'video.enhanced2D');
    const land = vi.spyOn(assets, 'landAt').mockReturnValue({ id: 1, z: 0 });
    const visuals = new Map();
    for (let y = 0; y < 5; y++) {
      for (let x = 0; x < 5; x++) {
        const batch = new ChunkTextureBatch(assets);
        batch.sampleGround(x*8, y*8, 8);
        visuals.set(y<<16 | x, {
          ready: true, _active: true, _water: [], _tallStatics: [], _surfaceBeds: surfaceBeds(batch),
        });
      }
    }
    land.mockClear();
    const parent = new Container();
    const pass = new SurfacePass({ parent, visuals }, { sprites: new Map() });
    pass.field = { active: true, covered: () => false, damp: () => 1 };
    const player = { x: 19, y: 19, z: 0 };
    for (const now of [0, 650, 1300]) pass.scan(player, { radius: 15 }, true, true, now);
    expect(pass.surfaces.size).toBeGreaterThan(50);
    expect(pass.surfaces.size).toBeLessThan(95);
    expect(land).not.toHaveBeenCalled();
    pass.destroy();
    parent.destroy();
  });

  it('reuses the resident height grid, clears roof cover and clips reflections as the bank recedes', () => {
    vi.spyOn(profile, 'get').mockImplementation(key => key === 'video.enhanced2D');
    const land = vi.spyOn(assets, 'landAt').mockReturnValue({ id: 1, z: 0 });
    const batch = new ChunkTextureBatch(assets);
    batch.sampleGround(0, 0, 8);
    expect(land).toHaveBeenCalledTimes(81);
    const chunk = { _active: true, ready: true, _tallStatics: [], _water: [], _surfaceBeds: surfaceBeds(batch) };
    const parent = new Container();
    const pass = new SurfacePass({ parent, visuals: new Map([[0, chunk]]) }, { sprites: new Map() });
    let amount = 1, covered = false;
    pass.field = { active: true, covered: () => covered, wet: new Map([[1, 1]]), damp: () => amount };
    const scan = () => {
      pass.scan({ x: 0, y: 0, z: 0 }, { radius: 15 }, false, true, 0);
      return pass.surfaces.get(0);
    };
    const full = scan();
    amount = .36;
    const low = scan();
    expect(low.rx).toBeCloseTo(.6 * full.rx);
    expect(low.ry).toBeCloseTo(.6 * full.ry);
    const pos = new Float32Array(4 * (SLICES + 1)), uv = new Float32Array(pos.length);
    const source = { left: -40, top: -20, width: 80, height: 40, mirror: false };
    expect(mirrorStrip(pos, uv, low, source, 0)).toBe(true);
    for (let i=0; i<pos.length; i+=4) {
      expect(pos[i]).toBeCloseTo(poolEdge(low, pos[i+1], -1), 4);
      expect(pos[i+2]).toBeCloseTo(poolEdge(low, pos[i+1], 1), 4);
    }
    amount = .2;
    expect(scan()).toBeUndefined();
    amount = 1;
    covered = true;
    expect(scan()).toBeUndefined();
    expect(land).toHaveBeenCalledTimes(81);
    batch.ground[1] = { id: 1, z: 6 };
    expect(surfaceBeds(batch)[0]).toMatchObject({ classic: true, pool: false });
    pass.destroy();
    parent.destroy();
  });

  it('propagates the torch variation through the opening, suppressing lights upstairs', () => {
    const point = { x: 10, y: 10, z: 0, alongX: true };
    const lamp = { tileX: 8, tileY: 10, tileZ: 0, strength: .8, color: 0xffc055 };
    const flame = flameDrift(1320, .5, .045);
    expect(flame).not.toBe(flameDrift(1320, .2, .045));
    const lights = [{ ...lamp, flame }, { ...lamp, tileZ: 20, flame: .99 }];
    expect(throughLight(point,point,lights,false,false,null,{},true).flame).toBeCloseTo(flame);
    expect(throughLight(point,point,lights,false,false,null,{},false).flame).toBeUndefined();
    expect(flameDrift(100, 2, 0)).toBeCloseTo(0);
  });
});

describe('directional cache', () => {
  it('warms each front lane before the far row, looking past resident blocks', () => {
    const jobs = aheadChunks({ x: 99, y: 100, facet: 1 }, 100, 100, 1, 12, 100, 100, true, x => x === 14);
    expect(jobs).toEqual([[15,12],[15,11],[15,13],[16,12],[16,11],[16,13]]);
    const art = [9, 3, 3, 1, 1, 1, 1, 2, 2, 2].map(id => ({ id }));
    expect([...frequentStatics(art, {}, id => id)]).toEqual([1, 2]);
    expect([...frequentStatics(art, {}, id => id === 1 ? 0 : id)]).toEqual([2, 3]);
  });
  it('promotes an idle request without duplicate reads and ignores resident slopes', async () => {
    const renderer = Object.assign(Object.create(TileRenderer.prototype), {
      visuals: new Map(), _prefetchDataKeys: new Set(), _prefetchEpoch: 0,
      _streamFrameEma: 16, _streamScheduler: new FrameTaskScheduler({ now: () => 0 }),
    });
    const land = vi.spyOn(assets, 'fetchBlock').mockResolvedValue(null);
    const statics = vi.spyOn(assets, 'fetchStatics').mockResolvedValue([]);
    vi.spyOn(assets, 'isMapRegionLoaded').mockImplementation((x,y) => y === 3);
    const cache = vi.spyOn(assets, 'staticsAt').mockReturnValue(null);
    expect(renderer._scheduleDataPrefetch(2, 3, 3)).toBe(true);
    renderer._streamLead = { dx: 1, dy: 0, until: performance.now()+1000 };
    expect(renderer._scheduleDataPrefetch(2, 3, 2)).toBe(true);
    renderer._streamScheduler.drain();
    await Promise.resolve();
    await Promise.resolve();
    expect(statics).toHaveBeenCalledTimes(1);
    expect(land).toHaveBeenCalledTimes(2);
    cache.mockReturnValue([]);
    expect(renderer._scheduleDataPrefetch(2, 3, 2)).toBe(false);
    expect(renderer._prefetchDataKeys.size).toBe(0);
  });

  it('abandons a speculative read after turning around before the scheduled frame', () => {
    const renderer = Object.assign(Object.create(TileRenderer.prototype), {
      visuals: new Map(), _prefetchDataKeys: new Set(), _prefetchEpoch: 0,
      _streamFrameEma: 16, _streamScheduler: new FrameTaskScheduler({ now: () => 0 }),
      _streamLead: { dx: 1, dy: 0, until: performance.now()+1000 },
    });
    const statics = vi.spyOn(assets, 'fetchStatics').mockResolvedValue([]);
    vi.spyOn(assets, 'staticsAt').mockReturnValue(null);
    renderer._scheduleDataPrefetch(9, 8, 2);
    renderer._streamLead = { dx: -1, dy: 0, until: performance.now()+1000 };
    renderer._streamScheduler.drain();
    expect(statics).not.toHaveBeenCalled();
    expect(renderer._prefetchDataKeys.size).toBe(0);
  });
});
