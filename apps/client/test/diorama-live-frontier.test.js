import { describe, it, expect, vi, afterEach } from 'vitest';
import { EventBus } from '../src/core/event-bus.js';
import { Weather } from '../src/renderer/weather.js';
import { skyConditions } from '../src/renderer/diorama-climate.js';
import { sampleNeighbourhood } from '../src/renderer/diorama-model.js';
import { createGeometry, STRIDE } from '../src/renderer/diorama-geometry.js';
import { drawTerrain } from '../src/renderer/diorama-ground.js';
import { needsOrigin } from '../src/renderer/diorama-stream.js';
import { createDioramaEffects } from '../src/renderer/diorama-effects.js';
import { guardSide, guardYield, GUARD_CONTACT_MS } from '../src/renderer/diorama-contact.js';
import { armTarget } from '../src/renderer/diorama-action.js';

afterEach(() => vi.restoreAllMocks());

describe('Mines in the classic static layer', () => {
  it('cuts the four corners under the mountain, seals the roof and restores the summit from the same cache', () => {
    const world = { mapId: 1, items: new Map(), player: { x: 83, y: 81, z: 0 } };
    const entries = Array.from({ length: 18 }, (_, i) =>
      ({ x: i % 6, y: Math.floor(i / 6), z: 0, id: 1339 }));
    const assets = {
      tiledata: { land: { 557: { name: 'rock' } }, statics: { 1339: { name: 'cave floor' } } },
      landAt: () => ({ id: 557, z: 66 }),
      staticsAt: (cx, cy) => cx === 10 && cy === 10 ? entries : [],
    };
    const sample = previous => sampleNeighbourhood({}, world, assets, 6, null, { includePeople: false, previous });
    const mine = sample();
    expect(mine).toMatchObject({ height: 0, insideTunnel: true, underground: true });
    expect(mine.ground.filter(t => t.passage)).toHaveLength(28);
    expect(mine.ground.filter(t => t.tunnel)).toHaveLength(18);
    const g = createGeometry();
    drawTerrain(g, mine);
    const { data, limited } = g.finish();
    expect(limited).toBe(false);
    const roof = new Set(), walls = new Set();
    let iron = 0, timber = 0;
    for (let i = 0; i < data.length; i += STRIDE) {
      const x = data[i], y = data[i + 1], z = data[i + 2], kind = data[i + 8];
      if (kind === 3) timber++;
      if (kind === 16) iron++;
      if (y < 3.2 || (x !== -3.5 && x !== 2.5 && z !== -1.5 && z !== 1.5)) continue;
      const point = [x, y, z].join(',');
      if (kind === 24) roof.add(point);
      if (kind === 21) walls.add(point);
    }
    expect(roof.size).toBeGreaterThanOrEqual(18);
    for (const p of roof) expect(walls.has(p), p).toBe(true);
    expect(iron).toBeGreaterThan(0);
    expect(timber).toBeGreaterThan(0);
    world.player.z = 66;
    expect(needsOrigin(mine, world.player, 1)).toBe(true);
    const summit = sample(mine);
    expect(summit.underground).toBe(false);
    expect(summit.ground.every(t => !t.passage && t.y === 0 && t.name === 'rock')).toBe(true);
    expect(mine.ground.filter(t => t.passage)).toHaveLength(28);
    world.player.z = 0;
    expect(needsOrigin(summit, world.player, 1)).toBe(true);
    expect(sample(summit).ground).toEqual(mine.ground);
  });
});

describe('Shared atmospheric and combat cues', () => {
  it('suspends hidden particle work without stopping wetness, wind or the storm clock', () => {
    const field = { update: vi.fn(), wet: new Map() };
    const weather = Object.assign(Object.create(Weather.prototype), {
      _isObscured: () => true, _kind: 1, _intensity: 52, _windPhase: 0, _lastTick: 1000, field,
      _resizePool: vi.fn(), _exposure: 1, _particles: [], _gfx: { clear: vi.fn() },
    });
    weather._tick(1100);
    const first = weather._nextFlashAt;
    weather._tick(1200);
    expect(weather._nextFlashAt).toBe(first);
    expect(first).toBeGreaterThan(1200);
    expect(weather._wind).toBeGreaterThan(0);
    expect(weather._gfx.clear).toHaveBeenCalledOnce();
    expect(field.update).toHaveBeenCalledTimes(2);
    expect(weather._resizePool).not.toHaveBeenCalled();
    weather._isObscured = () => false;
    weather._tick(1300);
    expect(weather._resizePool).toHaveBeenCalledOnce();
    expect(weather._nextFlashAt).toBe(first);
  });
  it('uses the 2D precipitation, wind projection and flash envelope without replaying a stale front', () => {
    const weather = Object.assign(Object.create(Weather.prototype), {
      _kind: 1, _intensity: 42, _wind: 40, _along: 0.6, _frontWet: 0.72,
      _flashUntil: 1300, _flashDuration: 200, _flashAlpha: 0.5,
    });
    const sky = skyConditions({ localWeather: { kind: 2, particles: 55 } }, 0, false, 1200, weather.snapshot(1200));
    expect(sky).toMatchObject({ rain: 0.6, storm: 0.6, snow: 0, wetness: 0.72, sharedWeather: true });
    expect(sky.windX - sky.windY).toBeCloseTo(0.8);
    expect(sky.windX + sky.windY).toBeCloseTo(0.6);
    expect(weather.lightningAt(1200)).toBeCloseTo(0.25);
    expect(weather.lightningAt(1400)).toBe(0);
    expect(skyConditions({}, 0, true, 1200, sky)).toMatchObject({ storm: 0, rain: 0 });
    weather._off = true;
    expect(weather.lightningAt(1200)).toBe(0);
    expect(skyConditions({}, 0, false, 1200, weather.snapshot(1200)).rain).toBe(0);
  });

  it('synchronises an explicit guard with the equipped arm and delays contact until the guard is raised', () => {
    vi.spyOn(performance, 'now').mockReturnValue(0);
    const bus = new EventBus();
    const player = { body: 400, serial: 1, x: 55, y: 71, z: 0, gear: { 1: { name: 'steel sword' } } };
    const origin = { map: 1, ox: 55, oz: 71, height: 0 };
    const fx = createDioramaEffects({ mapId: 1, player, mobiles: new Map() }, bus);
    expect(guardSide(player)).toBe(1);
    player.gear[2] = { name: 'buckler' };
    expect(guardSide(player)).toBe(-1);
    expect(guardYield(player, 0.12)).toBe(0);
    expect(guardYield(player, 0.35)).toBeGreaterThan(0);
    expect(guardYield(player, 1)).toBe(0);
    const hand = (frame, side) => armTarget([], { ...player, action: 'block', frame, frames: 100 }, { guard: 1 }, side, true);
    expect(hand(35, -1)[2]).toBeLessThan(hand(12, -1)[2]);
    expect(hand(35, 1)).toEqual(hand(12, 1));
    bus.emit('anim:custom', { serial: 1, action: 'parry' });
    const before = fx.frame(origin, GUARD_CONTACT_MS - 1, false, [], player);
    expect(before.motion.kind).toBe('block');
    expect(before.data).toHaveLength(0);
    const contact = fx.frame(origin, GUARD_CONTACT_MS + 1, false, [], player);
    expect(contact.data.length).toBeGreaterThan(0);
    expect(contact.bursts).toHaveLength(1);
    fx.dispose();
  });
});
