// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Container, Texture } from 'pixi.js';
import { assets } from '../src/assets/asset-manager.js';
import { bus } from '../src/core/event-bus.js';
import { camera } from '../src/renderer/camera.js';
import { worldToScreenY } from '../src/renderer/iso.js';
import { MobileRenderer } from '../src/renderer/mobile-renderer.js';
import { strideLead } from '../src/renderer/stream-health.js';
import { clientPerformanceGovernor } from '../src/shared/runtime-governor.js';
import { world } from '../src/world/world.js';

const origin = 64;
const serial = 0x7e00;
const previous = {
  player: world.player, level: clientPerformanceGovernor.level,
  camera: { cx: camera.cx, cy: camera.cy, viewW: camera.viewW, viewH: camera.viewH, zoom: camera.zoom },
  assets: { graphicsVersion: assets.graphicsVersion, _originalArt: assets._originalArt, mobilesAtlas: assets.mobilesAtlas },
};
let renderer, prepare, frame, cycle, single, ensure, request;
const actors = [];

// Each (+1, -1) step is 44 world pixels to the right. At this zoom the
// viewport extends 160 px either side of the centre. With a 64 px margin
// and one extra tile, a small actor at step 7 is 40 px outside the cutoff.
function creature(body = 6, steps = 7, extra = {}) {
  const mob = Object.assign(world.ensureMobile(serial + actors.length + 1), {
    body, direction: 1, x: origin + steps, y: origin - steps, z: 0, map: 1, ...extra,
  });
  actors.push(mob);
  assets._originalArt.creatureAnimationShards[body] = {
    type: 'MONSTER', bounds: { halfWidth: 24, above: 44, below: 8 },
  };
  bus.emit('mobile:incoming', mob);
  return mob;
}

function stride(sign = 1, now = 1000) {
  const p = world.player;
  const from = { x: p.x, y: p.y, facet: p.map };
  p.x += sign;
  p.y -= sign;
  p.beginMoveStep(sign, -sign, 0, 200, now, true);
  world.reindexMobile(p, from.x, from.y, from.facet);
  return strideLead(from, p, p.map, now, camera);
}

async function tick(lead = null, now = 1000) {
  renderer.update(1 / 60, now, lead);
  // Body/direction updates and the encounter candidate are coalesced
  // independently after the renderer has visited all actors.
  await Promise.resolve();
  await Promise.resolve();
}

const npcCalls = spy => spy.mock.calls.filter(([body]) => body !== 400);
function expectCold() {
  for (const spy of [frame, single, cycle, ensure]) expect(npcCalls(spy)).toEqual([]);
  expect(request).not.toHaveBeenCalled();
}

beforeEach(() => {
  Object.assign(camera, { viewW: 640, viewH: 480, zoom: 2, cx: 0, cy: worldToScreenY(origin, origin) });
  clientPerformanceGovernor.level = 'nominal';
  assets.graphicsVersion = 'originals';
  assets._originalArt = { creatureAnimationShards: {} };
  assets.mobilesAtlas = { bodies: {} };
  world.player = Object.assign(world.ensureMobile(serial), {
    body: 400, x: origin, y: origin, z: 0, map: 1, isPlayer: true,
  });
  request = vi.fn();
  vi.stubGlobal('fetch', request);
  vi.spyOn(assets, 'canPrepareCreature').mockReturnValue(true);
  prepare = vi.spyOn(assets, 'prepareCreatureFrame').mockResolvedValue(true);
  ensure = vi.spyOn(assets, 'ensureMobileBody').mockResolvedValue(true);
  cycle = vi.spyOn(assets, 'prefetchMobileCycle').mockResolvedValue();
  single = vi.spyOn(assets, 'mobileFrameTexture').mockResolvedValue(null);
  frame = vi.spyOn(assets, 'mobileFrameTextureSync').mockReturnValue({
    texture: Texture.WHITE, w: 24, h: 44, cx: 12, cy: -8, frameCount: 6,
  });
  renderer = new MobileRenderer(new Container());
});

afterEach(() => {
  renderer.destroy();
  for (const mob of actors) world.removeEntity(mob.serial);
  actors.length = 0;
  world.removeEntity(serial);
  world.player = previous.player;
  Object.assign(assets, previous.assets);
  Object.assign(camera, previous.camera);
  clientPerformanceGovernor.level = previous.level;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('first encounter with an Originals creature', () => {
  it('keeps offscreen arrivals cold for a turn, an expired stride and a step away', async () => {
    const mob = creature();
    await tick();
    mob.direction = 2;
    bus.emit('mobile:moving', mob);
    await tick({ dx: 1, dy: -1, tiles: 2, until: 1300 }, 1010);
    await tick(stride(-1, 1020), 1020);
    await tick({ dx: 1, dy: -1, tiles: 2, until: 1030 }, 1040);
    expect(renderer.sprites.get(mob.serial).container.visible).toBe(false);
    expect(prepare).not.toHaveBeenCalled();
    expectCold();
  });

  it('selects only the first crossing in the step direction and consumes that pose on entry', async () => {
    creature(7, 8);
    creature(8, -7);
    const first = creature(6, 7);
    await tick(stride());
    expect(prepare).toHaveBeenCalledTimes(1);
    // Monster idle group, folded UO facing 1 -> bank direction 2.
    expect(prepare).toHaveBeenCalledWith(6, 1, 2, expect.any(Function));
    expectCold();
    expect(renderer.encounters.stats).toEqual({ started: 1, ready: 1, used: 0 });
    camera.cx = 154;
    await tick(null, 1200);
    const sprite = renderer.sprites.get(first.serial);
    expect(sprite.container.visible).toBe(true);
    expect(sprite._sprite.texture).toBe(Texture.WHITE);
    expect(npcCalls(cycle)).toContainEqual([6, 1, 2]);
    expect(renderer.encounters.stats.used).toBe(1);
  });

  it('invalidates in-flight work on reversal and frees the slot for the opposite side', async () => {
    creature(6, 7);
    creature(7, -7);
    const gate = Promise.withResolvers();
    prepare.mockReturnValueOnce(gate.promise);
    await tick(stride());
    const current = prepare.mock.calls[0][3];
    expect(current()).toBe(true);
    const back = stride(-1, 1040);
    await tick(back, 1040);
    expect(current()).toBe(false);
    gate.resolve(true);
    await gate.promise;
    expect(renderer.encounters.stats.ready).toBe(0);
    await tick(back, 1060);
    expect(prepare.mock.calls.map(([body]) => body)).toEqual([6, 7]);
    expectCold();
  });

  it.each([{ hidden: true }, { flags: 0x80 }, { visible: false }])(
    'does not prepare a hidden actor (%j)', async fields => {
      creature(6, 7, fields);
      await tick(stride());
      expect(prepare).not.toHaveBeenCalled();
      expectCold();
    },
  );

  it('does not spend spare bandwidth when the client or animation queue is busy', async () => {
    creature();
    const lead = stride();
    clientPerformanceGovernor.level = 'critical';
    await tick(lead);
    clientPerformanceGovernor.level = 'nominal';
    assets.canPrepareCreature.mockReturnValue(false);
    await tick(lead, 1010);
    expect(prepare).not.toHaveBeenCalled();
    expectCold();
  });

  it.each([
    ['anim:custom', { action: 12, frameCount: 6 }, 12],
    ['mobile:death-anim', { running: true }, 3],
    ['damage:apply', {}, 13],
  ])('lets %s interrupt a deferred ordinary pose', async (event, data, group) => {
    const mob = creature();
    await tick();
    expectCold();
    bus.emit(event, { serial: mob.serial, ...data });
    await tick(null, 1016);
    expect(renderer.sprites.get(mob.serial).container.visible).toBe(true);
    expect(npcCalls(frame)[0].slice(0, 3)).toEqual([mob.body, group, 2]);
    expect(prepare).not.toHaveBeenCalled();
  });

  it('advances offscreen interpolation and drains queued steps without starting animation downloads', async () => {
    const mob = creature(6, 9);
    mob.beginMoveStep(-1, 1, 0, 400, 1000, false);
    mob.enqueueStep(-1, 1, 0, false, 6);
    await tick(null, 1200);
    expect(mob.offsetX).toBe(22);
    await tick(null, 1400);
    expect(mob.queuedStepCount).toBe(0);
    expect(mob.direction).toBe(6);
    expect(mob.offsetX).toBe(44);
    await tick(null, 1800);
    expect(mob.offsetX).toBe(0);
    expect(prepare).not.toHaveBeenCalled();
    expectCold();
  });

  it('prepares the walking group for a first sighting already stepping across the edge', async () => {
    const mob = creature(6, 6);
    mob.beginMoveStep(-1, 1, 0, 400, 1000, false);
    await tick();
    expect(prepare).toHaveBeenCalledWith(6, 0, 2, expect.any(Function));
    expectCold();
  });

  it('does not defer an overlapping large silhouette even with its feet outside', async () => {
    const mob = creature();
    assets._originalArt.creatureAnimationShards[mob.body].bounds.halfWidth = 160;
    await tick();
    expect(renderer.sprites.get(mob.serial)._sprite.texture).toBe(Texture.WHITE);
    expect(prepare).not.toHaveBeenCalled();
  });
});
