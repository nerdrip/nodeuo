import { describe, it, expect, vi } from 'vitest';
import { World } from '../src/world/world.js';
import { restoreWorld, snapshotWorld } from '../src/world/persistence.js';
import { createRegionalScenes, visibleRegion } from '../src/systems/regional-scenes.js';
import { regionalStorm } from '../src/systems/regional-weather.js';
import { createSceneSender } from '../src/systems/living-scenes.js';
import { sceneEmitters } from '../src/systems/regional-audio.js';
import { createMarkets, relieveMinoc } from '../src/systems/living-markets.js';

const now = 1800000000000;
const point = { map: 0, x: 1000, y: 1000, z: 0 };
function fixture() {
  const world = new World();
  const ctx = {
    world,
    log: {
      warn: (text, err) => {
        throw err;
      },
    },
    systems: {},
  };
  const api = (ctx.regionalScenes = createRegionalScenes(ctx));
  function viewer() {
    const mobile = world.createMobile({ ...point, name: 'Faye' });
    mobile.isPlayer = true;
    const state = (mobile.client = {
      ctx,
      mobile,
      nodeUOJsonTransport: true,
      nodeUOFeatures: new Map([
        ['world.environment', 1],
        ['world.audio-scene', 1],
        ['world.living', 1],
      ]),
      supportsNodeUO: (id) => state.nodeUOFeatures.has(id),
      sendNodeUOMessage: vi.fn(() => true),
      _visibleMobiles: new Set(),
      _visibleItems: new Set(),
    });
    world.markMobileOnline(mobile);
    return state;
  }
  return { ctx, world, api, viewer, state: viewer(), sender: createSceneSender(ctx) };
}
describe('regional delivery', () => {
  it('only reignites public Minoc fireboxes on verified relief and publishes one dawn edition after restart', () => {
    const { state, world, sender, viewer } = fixture();
    const pos = { x: 2468, y: 555, z: 5, map: 1 };
    const dayNight = { hourOfDay: () => 5, cyclePeriodMs: 1_440_000 };
    const markets = createMarkets({ world, dayNight });
    const forge = world.createItem({ ...pos, itemId: 0x197e, movable: false });
    const other = viewer();
    Object.assign(other.mobile, pos, { nodeUOWorldLayer: 'mine' });
    Object.assign(state.mobile, pos);
    other._visibleItems.add(forge.serial);
    state._visibleItems.add(forge.serial);
    markets.setMinocShortage(true, now);
    const send = state.sendNodeUOMessage;
    sender.tick(now);
    expect(send).not.toHaveBeenCalled();
    forge.isDecoration = true;
    sender.tick(now);
    expect(send.mock.lastCall[0].payload.forges).toMatchObject({
      phase: 'banked', hearths: [{ serial: forge.serial, order: 3 }],
    });
    relieveMinoc(world, 'Minoc', 0, 15, now + 10, state.mobile, dayNight);
    sender.tick(now + 100);
    expect(send).toHaveBeenCalledTimes(1);
    relieveMinoc(world, 'Minoc', 0, 5, now + 500, state.mobile, dayNight);
    sender.tick(now + 1000);
    expect(send.mock.calls[1][0].payload.forges).toMatchObject({ phase: 'relit', litAt: now + 500 });
    expect(send.mock.lastCall[0].payload.emitters).toMatchObject([{ serial: forge.serial, soundId: 42 }]);
    expect(other.sendNodeUOMessage).not.toHaveBeenCalled();
    state._visibleItems.clear();
    sender.tick(now + 1500);
    expect(send.mock.calls.at(-2)[0].payload.forges).toBeUndefined();
    expect(send.mock.lastCall[0].payload.emitters).toEqual([]);
    const restarted = new World();
    restoreWorld(restarted, snapshotWorld(world));
    const restored = createMarkets({ world: restarted, dayNight });
    restored.tick(now + 60_000);
    expect(restarted._livingWorld.ironEditions).toHaveLength(1);
    restored.tick(now + 61_000);
    restored.tick(now + 62_000);
    const edition = restarted._livingWorld.news.filter(e => e.text.includes('Morning edition'));
    expect(edition).toHaveLength(1);
    expect(edition[0].text).toContain('Iron supplied by Faye.');
    restored.setMinocShortage(true, now + 63_000);
    restored.tick(now + 2_000_000);
    expect(restarted._livingWorld.ironRelitAt).toBeUndefined();
    expect(restarted._livingWorld.ironEditions).toHaveLength(0);
  });
  it('reconstructs opt-in fronts over public anchors and yields to explicit weather', () => {
    const world = new World(),
      dayNight = { weatherKind: 254 };
    const ctx = { world, dayNight };
    const t = 8 * 60000 * 100 + 120000;
    expect(createRegionalScenes(ctx).prepare(t)).toBeNull();
    const api = createRegionalScenes(ctx, { auto: true, lab: true });
    const first = api.prepare(t).fronts;
    expect(first).toHaveLength(1);
    expect(first[0].cx).toBe(5832);
    expect(api.list(t)).toHaveLength(0);
    api.dispose();
    const restart = createRegionalScenes(ctx, { auto: true, lab: true });
    expect(restart.prepare(t).fronts).toEqual(first);
    dayNight.weatherKind = 1;
    expect(restart.prepare(t)).toBeNull();
    dayNight.weatherKind = 254;
    const cue = restart.trigger({ ...point, kind: 'rain', map: 1 }, t);
    expect(restart.prepare(t).fronts.map((f) => f.p.id)).toEqual([cue.id]);
  });
  it('uses the same translating edge for merchants and region recipients', () => {
    const { api, state, world } = fixture();
    api.trigger({ ...point, kind: 'storm', radius: 20, dx: 1 }, now);
    expect(regionalStorm(world, state.mobile, now + 2000)).toBe(true);
    expect(regionalStorm(world, state.mobile, now + 18000)).toBe(false);
    expect(visibleRegion(state, api.prepare(now + 18000)).fronts).toHaveLength(1);
    expect(visibleRegion(state, api.prepare(now + 60000))).toBeUndefined();
    state.mobile.nodeUOWorldLayer = 'private';
    expect(visibleRegion(state, api.prepare(now))).toBeUndefined();
    expect(regionalStorm(world, state.mobile, now)).toBe(false);
  });
  it('persists bounded public history across an actual world snapshot and expires it', () => {
    const { api, state, world } = fixture();
    for (let i = 0; i < 122; i++)
      api.trigger({ ...point, kind: i < 22 ? 'rain' : 'ash', durationMs: 12000 }, now);
    expect(api.list(now)).toHaveLength(112);
    const visible = visibleRegion(state, api.prepare(now));
    expect(visible.fronts).toHaveLength(4);
    expect(visible.scars).toHaveLength(12);
    const copy = new World();
    restoreWorld(copy, JSON.parse(JSON.stringify(snapshotWorld(world))));
    const restored = createRegionalScenes({ world: copy });
    expect(restored.list(now)).toEqual(api.list(now));
    expect(restored.remove(visible.fronts[0].id)).toBe(true);
    expect(restored.remove(visible.fronts[0].id)).toBe(false);
    expect(restored.prepare(now + 12000)).toBeNull();
    expect(restored.list(now)).toEqual([]);
  });
  it('rejects invalid input and suppresses indoor, hidden, player and non-base casualties', () => {
    const { ctx, api, state, world } = fixture();
    for (const bad of [
      { kind: 'unknown' },
      { x: -1 },
      { radius: 13 },
      { dx: NaN },
      { layer: 'foo bar' },
      { durationMs: -1 },
    ]) {
      expect(() => api.trigger({ ...point, kind: 'tracks', ...bad })).toThrow();
    }
    const death = (victim, killer = state.mobile) =>
      world.events.emit('mobile:killed', { victim: { ...point, ...victim }, killer });
    ctx.houses = { houseAt: () => ({}) };
    death({});
    expect(() => api.trigger({ ...point, kind: 'ash' })).toThrow();
    ctx.houses = null;
    death({ hidden: true });
    death({ isPlayer: true });
    death({ nodeUOWorldLayer: 'private' });
    death({}, { hidden: true });
    expect(api.list()).toEqual([]);
    death({});
    death({});
    expect(api.list()).toHaveLength(1);
    expect(api.list()[0].kind).toBe('tracks');
    api.dispose();
    death({ x: 1010 });
    expect(api.list()).toHaveLength(1);
  });
  it('only publishes changes, heartbeats and a bounded removal retry to negotiated viewers', () => {
    const { state, api, sender, viewer } = fixture();
    const classic = viewer(),
      legacy = viewer();
    classic.nodeUOJsonTransport = false;
    legacy.nodeUOFeatures.delete('world.environment');
    const chosen = api.trigger({ ...point, kind: 'fog', dx: 0 }, now);
    api.trigger({ ...point, kind: 'ash', map: 1 }, now);
    api.trigger({ ...point, kind: 'rut', z: 19 }, now);
    const send = state.sendNodeUOMessage;
    send.mockReturnValueOnce(false);
    for (const s of [0, 1, 2, 3, 13]) sender.tick(now + s * 1000);
    expect(send).toHaveBeenCalledTimes(3);
    const packet = send.mock.lastCall[0];
    expect(packet.payload.fronts[0]).not.toHaveProperty('layer');
    expect(packet.payload.scars).toEqual([]);
    expect(packet.delivery).toBe('latest');
    api.remove(chosen.id);
    for (const s of [14, 15, 26, 38, 50]) sender.tick(now + s * 1000);
    expect(send).toHaveBeenCalledTimes(5);
    expect(send.mock.lastCall[0].payload.fronts).toEqual([]);
    expect(classic.sendNodeUOMessage).not.toHaveBeenCalled();
    expect(legacy.sendNodeUOMessage).not.toHaveBeenCalled();
  });
  it('spreads periodic refreshes across viewers after a shared cue', () => {
    const { api, sender, state, viewer } = fixture();
    const crowd = [state, ...Array.from({ length: 27 }, viewer)];
    api.trigger({ ...point, kind: 'storm', dx: 0 }, now);
    sender.tick(now);
    expect(crowd.every((s) => s.sendNodeUOMessage.mock.calls.length === 1)).toBe(true);
    for (let second = 1; second <= 24; second++) {
      for (const s of crowd) s.sendNodeUOMessage.mockClear();
      sender.tick(now + second * 1000);
      const refreshed = crowd.filter((s) => s.sendNodeUOMessage.mock.calls.length > 0);
      expect(refreshed.length).toBe((second >= 6 && second <= 12) || second >= 18 ? 4 : 0);
    }
  });
  it('shares schedules per pulse without sharing visibility and removes work sounds on rest', () => {
    const { world, state, viewer, ctx, sender } = fixture();
    const second = viewer();
    const npc = world.createMobile({ ...point, name: 'Ivo' });
    npc.vendorKind = 'blacksmith';
    let mode = 'work';
    const inspect = vi.fn(() => ({ mode, hour: 19, destination: point, name: npc.name }));
    ctx.systems.livingWorld = { inspect };
    state._visibleMobiles.add(npc.serial);
    second._visibleMobiles.add(npc.serial);
    sender.tick(now);
    expect(inspect).toHaveBeenCalledTimes(1);
    expect(state.sendNodeUOMessage.mock.calls[0][0].payload.residents[0]).toMatchObject({
      task: 'hammer',
      lit: true,
      seated: false,
    });
    expect(state.sendNodeUOMessage.mock.lastCall[0].payload.emitters[0]).toMatchObject({
      soundId: 42,
      loop: false,
    });
    second._visibleMobiles.clear();
    mode = 'home';
    sender.tick(now + 1000);
    expect(state.sendNodeUOMessage.mock.calls[2][0].payload.residents[0]).toMatchObject({
      task: 'sleep',
      lit: false,
      seated: true,
    });
    expect(state.sendNodeUOMessage.mock.lastCall[0].payload.emitters).toEqual([]);
    expect(second.sendNodeUOMessage.mock.calls[2][0].payload.residents).toEqual([]);
  });
  it('only discloses nearby visible public audio sources, nearest first', () => {
    const { world, state, ctx } = fixture();
    for (let i = 12; i >= 1; i--) {
      const item = world.createItem({ ...point, x: point.x + i, artId: 1 });
      item.ambientSound = i;
      if (i === 1) item.hidden = true;
      if (i === 2) item.parent = state.mobile.serial;
      if (i !== 3) state._visibleItems.add(item.serial);
    }
    ctx.houses = { houseAt: (x) => (x === point.x + 4 ? {} : null) };
    expect(sceneEmitters(state).map((e) => e.soundId)).toEqual([5, 6, 7, 8, 9, 10, 11, 12]);
  });
});
