import { afterEach, describe, expect, it, vi } from 'vitest';
import { NodeUOWorldField as Field } from '@uo/nodeuo-protocol';
import {
  sendNodeUOWorldSnapshot, trySendNodeUOEntityBatch, trySendNodeUOEntityDelta, trySendNodeUOEntityRemoved,
} from '../src/net/handlers/nodeuo-modern.js';
import { PositionBacklog, positionBacklogMetrics } from '../src/net/position-backlog.js';
import { DeadlineScheduler, runtimeGovernor } from '../src/systems/runtime-governor.js';

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function fixture(size = 64) {
  vi.useFakeTimers();
  vi.setSystemTime(1000);
  const mobile = { serial: 1, x: 100, y: 100, z: 0, map: 1, body: 400 };
  const actors = Array.from({ length: size }, (_, i) =>
    ({ ...mobile, serial: i + 2, x: 116, hp: 100, hpMax: 100 }));
  const world = { mobiles: new Map([mobile, ...actors].map(m => [m.serial, m])), items: new Map() };
  const sent = [];
  const state = {
    ctx: { world, config: {} }, mobile, id: 1,
    ws: { bufferedAmount: 0 }, backpressureLimits: { soft: 1000 },
    nodeUOJsonTransport: true, nodeUOFeatures: new Map([['world.delta', 2], ['world.components', 1]]),
    supportsNodeUO: () => true,
    _nodeUOWorld: { ready: true, baseline: 1, sequence: 1, sent: 0 },
    _visibleMobiles: new Set(actors.map(m => m.serial)), _visibleItems: new Set(),
    sendNodeUOMessage(m) { sent.push(m); return true; },
  };
  const update = (m, mask = Field.Position) => trySendNodeUOEntityDelta(state, m.serial, mask);
  const rows = () => sent.flatMap(m => m.payload.entities);
  const ids = () => rows().map(m => m.serial);
  return { state, actors, sent, update, rows, ids };
}

describe('adaptive NodeUO position cadence', () => {
  it.each([
    [0, 0, 60], [250, 0, 120], [500, 0, 160], [0, 500, 120], [0, 800, 160],
  ])('holds only the latest coordinates at %i ms RTT and %i pending bytes', (rtt, pending, delay) => {
    const { state, actors: [actor], sent, rows, update } = fixture();
    state.roundTripMs = rtt;
    state.ws.bufferedAmount = pending;
    expect(update(actor)).toBe(true);
    vi.advanceTimersByTime(delay - 1);
    actor.x = 115;
    update(actor);
    expect(sent).toHaveLength(0);
    expect(state._nodeUOWorld.sequence).toBe(1);
    expect(positionBacklogMetrics([state])).toMatchObject({
      pending: 1, distantStaged: 1, distantCombined: 1, distantPending: 1, oldestMs: delay - 1,
    });
    actor.x = 114;
    vi.advanceTimersByTime(1);
    expect(rows()).toMatchObject([{ serial: actor.serial, components: { position: { x: 114 } } }]);
    expect(state._nodeUOReplicationPending.active).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('keeps the previous path below 64 visible actors and when disabled', () => {
    for (const [size, enabled] of [[63, true], [80, false]]) {
      const { state, actors: [a], update, sent } = fixture(size);
      state.ctx.config.adaptiveCrowd = enabled;
      update(a);
      expect(sent).toHaveLength(1);
      expect(state._nodeUOReplicationPending).toBeUndefined();
    }
  });

  it('reads the live server and bandwidth pressure for each new group without moving its deadline', () => {
    const { state, actors: [a, b], sent, update } = fixture();
    const budget = runtimeGovernor.budgets.visibility;
    const previous = budget.pressure;
    budget.pressure = 'degraded';
    try { update(a); } finally { budget.pressure = previous; }
    state.nodeUOBandwidth = { pressure: () => 'high' };
    vi.advanceTimersByTime(119);
    update(b);
    expect(sent).toHaveLength(0);
    vi.advanceTimersByTime(1);
    expect(sent[0].payload.entities).toHaveLength(2);
    update(a);
    vi.advanceTimersByTime(159);
    expect(sent).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(sent).toHaveLength(2);
  });

  it('keeps combat, pets, self and near movement on the normal cadence and cancels superseded rows', () => {
    const { state, actors: [far, near, target, hostile, pet, fighting, war], sent, ids } = fixture();
    near.y = near.x = 108;
    state.combatant = target.serial;
    hostile.combatant = state.mobile.serial;
    pet.controlMaster = state.mobile.serial;
    fighting._combatUntil = 2500;
    war.flags = 0x40;
    const actors = [far, state.mobile, near, target, hostile, pet, fighting, war];
    trySendNodeUOEntityBatch(state, actors.map(m => ({ serial: m.serial, mask: Field.Position })));
    expect(ids()).toEqual(actors.slice(1).map(m => m.serial));
    expect(sent[0].delivery).toBe('latest');
    trySendNodeUOEntityDelta(state, far.serial, Field.Position | Field.Vitals);
    expect(sent[1].delivery).toBe('reliable');
    expect(sent[1].payload.entities[0].components.vitals.hp).toBe(100);
    vi.advanceTimersByTime(200);
    expect(sent).toHaveLength(2);
    expect(state._nodeUOReplicationPending.pending).toBe(0);
  });

  it.each([false, true])('brings a promoted actor forward without a duplicate, scheduler %s', scheduled => {
    const { state, actors: [far, other, near], update, ids } = fixture();
    if (scheduled) state.ctx.scheduler = new DeadlineScheduler();
    state.roundTripMs = 501;
    near.x = 102;
    update(far);
    update(other);
    update(near);
    expect(ids()).toEqual([near.serial]);
    far.x = 107;
    update(far);
    vi.advanceTimersByTime(34);
    expect(ids()).toEqual([near.serial, far.serial, other.serial]);
    vi.advanceTimersByTime(126);
    expect(ids()).toEqual([near.serial, far.serial, other.serial]);
    expect(state._nodeUOReplicationPending.active).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('rechecks visibility, area, layer, removal and live coordinates after a blocked write', () => {
    const { state, actors, ids, update } = fixture();
    actors.slice(0, 7).forEach(m => update(m));
    trySendNodeUOEntityRemoved(state, actors[0].serial);
    state._queuedWorldFrames = 1;
    vi.advanceTimersByTime(60);
    expect(ids()).toEqual([actors[0].serial]);
    state._visibleMobiles.delete(actors[1].serial);
    actors[2].nodeUOWorldLayer = 'private';
    actors[3].hidden = true;
    actors[4].map = 2;
    actors[5].x = 117;
    state._nodeUOSubscriptions = new Map([['world.components', {
      area: { map: 1, x: 100, y: 100, radius: 16 },
    }]]);
    state._queuedWorldFrames = 0;
    vi.advanceTimersByTime(50);
    expect(ids()).toEqual([actors[0].serial, actors[6].serial]);
  });

  it('respects subscription pacing, serves distant actors under continuous near traffic and clears the old baseline', () => {
    const { state, actors: [a, b], update, ids, sent } = fixture();
    state._nodeUOAdaptiveSubscription = { maxEntities: 1, rateHz: 10 };
    a.x = 101;
    update(a);
    update(b);
    for (let i = 0; i < 10; i++) {
      update(a);
      vi.advanceTimersByTime(50);
    }
    expect(sent).toHaveLength(6);
    expect(ids().filter(id => id === b.serial)).toHaveLength(1);
    update(b);
    sendNodeUOWorldSnapshot(state);
    const count = sent.length;
    vi.advanceTimersByTime(250);
    expect(sent).toHaveLength(count);
    expect(state._nodeUOReplicationPending.active).toBe(false);
  });

  it('rechecks hidden, mounted and offline actors after bandwidth denial moves them to the retry queue', () => {
    const { state, actors, update, ids } = fixture();
    const deliver = state.sendNodeUOMessage;
    state._nodeUOJsonDeferred = new Map();
    state.sendNodeUOMessage = message => {
      state._nodeUOJsonDeferred.set(message.replace, { message });
      return true;
    };
    for (const actor of actors.slice(0, 5)) update(actor);
    vi.advanceTimersByTime(60);
    expect(state._nodeUOReplicationPending.size).toBe(5);
    expect(state._nodeUOWorldKnown?.size ?? 0).toBe(0);
    actors[0].hidden = true;
    actors[1].mounted = true;
    actors[2].isPlayer = true;
    actors[3].visible = false;
    state.sendNodeUOMessage = deliver;
    vi.advanceTimersByTime(200);
    expect(ids()).toEqual([actors[4].serial]);
    expect(state._nodeUOReplicationPending.active).toBe(false);
  });

  it('does not starve a distant row when each new step runs immediately before the due timer', () => {
    const { state, actors: [near, far], update, ids } = fixture();
    let flush;
    state.ctx.scheduler = { once(name, delay, fn) { flush = fn; return { cancel() {} }; } };
    state._nodeUOAdaptiveSubscription = { maxEntities: 1, rateHz: 10 };
    near.x = 101;
    update(near);
    update(far);
    for (let i = 1; i <= 5; i++) {
      vi.setSystemTime(1000 + i * 100);
      update(near);
      flush();
    }
    expect(ids()).toEqual([near.serial, near.serial, near.serial, near.serial, far.serial, near.serial]);
    expect(state._nodeUOReplicationPending.active).toBe(false);
  });

  it('shares one 4096-row bound and recovers evictions instead of retaining a second unbounded queue', () => {
    const q = new PositionBacklog();
    for (let i = 1; i <= 4096; i++) q.stage(i, 1000, 80, 4096);
    q.defer([{ serial: 10, mask: Field.Position }, { serial: 5000, mask: Field.Position }], 1010);
    expect(q.pending).toBe(4096);
    expect(q.size).toBe(2);
    expect(q.distant.has(10)).toBe(false);
    expect(q.missed.get(1)).toBe(1000);
    expect(q.evictions).toBe(1);
    q.clear();
    expect(q.active).toBe(false);
  });
});
