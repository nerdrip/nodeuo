import { describe, it, expect, vi, afterEach } from 'vitest';
import { NodeUOFeature, NodeUOWorldField } from '@uo/nodeuo-protocol';
import {
  trySendNodeUOEntityBatch,
  trySendNodeUOEntityRemoved,
  sendNodeUOWorldSnapshot,
} from '../src/net/handlers/nodeuo-modern.js';
import { PositionBacklog, positionBacklogMetrics } from '../src/net/position-backlog.js';
import { registerPerformanceLabRoutes } from '../src/admin/performance-lab-routes.js';

afterEach(() => vi.useRealTimers());

function fixture(count) {
  vi.useFakeTimers();
  vi.setSystemTime(1000);
  const world = { mobiles: new Map(), items: new Map() };
  const sent = [];
  const changes = [];
  for (let i = 1; i <= count; i++) {
    world.mobiles.set(i, { serial: i, x: 10, y: 15, map: 0, z: 0, body: 17 });
    changes.push({ serial: i, mask: NodeUOWorldField.Position });
  }
  const state = {
    ctx: { world },
    mobile: world.mobiles.get(count),
    _visibleMobiles: new Set(world.mobiles.keys()),
    nodeUOJsonTransport: true,
    nodeUOFeatures: new Map([[NodeUOFeature.WorldDelta, 1]]),
    _nodeUOWorld: { ready: true, baseline: 1, sequence: 1, sent: 0 },
    ws: { bufferedAmount: 1200 },
    backpressureLimits: { soft: 1000 },
    supportsNodeUO: (feature) => feature === NodeUOFeature.WorldDelta,
    sendNodeUOMessage: (msg) => {
      sent.push(msg);
      return true;
    },
  };
  trySendNodeUOEntityBatch(state, changes);
  return { world, state, q: state._nodeUOReplicationPending, sent };
}

describe('bounded position recovery', () => {
  it('coalesces crowded movement before subscription while delivering vitals and removals immediately', () => {
    const { state, world, sent, q } = fixture(48);
    state.ws.bufferedAmount = 0;
    vi.advanceTimersByTime(50);
    expect(sent).toHaveLength(1);
    const update = (serial, mask = NodeUOWorldField.Position) =>
      trySendNodeUOEntityBatch(state, [{ serial, mask }]);
    for (let i = 1; i < 48; i++) update(i);
    world.mobiles.get(1).x = 21;
    update(1);
    update(1, NodeUOWorldField.Vitals);
    trySendNodeUOEntityRemoved(state, 2);
    state._visibleMobiles.delete(3);
    expect(sent).toHaveLength(3);
    expect(sent[1].payload.entities[0].components.vitals).toBeDefined();
    expect(sent[2].payload.entities[0].removed).toBe(true);
    vi.advanceTimersByTime(34);
    expect(sent).toHaveLength(4);
    expect(sent[3].payload.entities.map(e => e.serial)).toEqual([1, ...Array.from({ length: 44 }, (_, i) => 4 + i)]);
    expect(sent[3].payload.entities[0].components.position.x).toBe(21);
    expect(q.active).toBe(false);
  });

  it('keeps actors distinct when the bandwidth governor defers a frame on an empty socket', () => {
    const { state, world, sent, q } = fixture(2);
    state.ws.bufferedAmount = 0;
    state._nodeUOJsonDeferred = new Map();
    const deliver = state.sendNodeUOMessage;
    state.sendNodeUOMessage = (message) => {
      state._nodeUOJsonDeferred.set(message.replace, { message });
      return true;
    };
    vi.advanceTimersByTime(50);
    expect(q.size).toBe(2);
    expect(q.retryLimit).toBe(1);
    expect(state._nodeUOJsonDeferred.size).toBe(0);
    expect(state._nodeUOWorld.sent).toBe(0);
    world.mobiles.get(1).x = 14;
    state.sendNodeUOMessage = deliver;
    vi.advanceTimersByTime(55);
    expect(sent[0].payload.entities[0].components.position.x).toBe(14);
    expect(state._nodeUOWorld.sent).toBe(2);
    expect(q.active).toBe(false);
  });
  it('yields to queued reliable traffic and resumes when the transport drains', () => {
    const { q, state } = fixture(4097);
    state.ws.bufferedAmount = 0;
    state._nodeUOJsonReliableQueue = [{}];
    vi.advanceTimersByTime(150);
    expect(q.active).toBe(true);
    expect(q.repaired).toBe(0);
    state._nodeUOJsonReliableHead = 1;
    vi.advanceTimersByTime(25);
    expect(q.repaired).toBe(1);
    expect(q.active).toBe(false);
  });
  it('recovers current positions reliably without exposing departed, removed or phased actors', () => {
    const { q, state, world, sent } = fixture(4140);
    expect(q.size).toBe(4096);
    expect(q.evictions).toBe(44);
    world.mobiles.get(1).x = 13;
    state._visibleMobiles.delete(2);
    world.mobiles.get(3).nodeUOWorldLayer = 'private';
    world.mobiles.get(4).map = 1;
    trySendNodeUOEntityRemoved(state, 5);
    vi.advanceTimersByTime(100);
    expect(sent).toHaveLength(1);
    state.ws.bufferedAmount = 0;
    vi.advanceTimersByTime(50);
    expect(sent[1].requiresAck).toBe(true);
    const rows = sent[1].payload.entities;
    expect(rows).toHaveLength(32);
    expect(rows[0].components.position.x).toBe(13);
    expect(rows[1].serial).toBe(6);
    vi.advanceTimersByTime(150);
    expect(q.active).toBe(false);
    expect(q.repaired).toBe(40);
    expect(q.ageMs(Date.now())).toBe(0);
    expect(sent.flatMap((m) => m.payload.entities).some((r) => r.serial === 5 && !r.removed)).toBe(false);
  });
  it('falls back to a lazy visibility sweep after a large overflow, without a baseline reset', () => {
    const { q, state, sent } = fixture(4700);
    expect(q.missed.size).toBe(0);
    expect(q.repairing).toBe(true);
    state._visibleMobiles = new Set([1, 4, 10, 4700]);
    state.ws.bufferedAmount = 0;
    vi.advanceTimersByTime(100);
    expect(q.scans).toBe(1);
    expect(sent[0].payload.entities.map((e) => e.serial)).toEqual([1, 4, 10]);
    expect(state._nodeUOWorld.baseline).toBe(1);
    expect(q.active).toBe(false);
  });
  it('replaces stale recovery state on a new snapshot', () => {
    const { state, q, sent } = fixture(4098);
    state._visibleMobiles = new Set();
    sendNodeUOWorldSnapshot(state);
    state.ws.bufferedAmount = 0;
    vi.advanceTimersByTime(200);
    expect(q.active).toBe(false);
    expect(sent).toHaveLength(1);
    expect(q.evictions).toBe(2);
  });
  it('honors a narrower subscription while repairing and yields to existing reliable traffic', () => {
    const { state, sent } = fixture(4100);
    state._nodeUOAdaptiveSubscription = { components: [], fields: [], rateHz: 10, maxEntities: 1 };
    state._nodeUOJsonReliableQueue = [{}];
    state.ws.bufferedAmount = 0;
    vi.advanceTimersByTime(50);
    expect(sent.every((m) => !m.requiresAck)).toBe(true);
    state._nodeUOJsonReliableQueue = [];
    vi.advanceTimersByTime(500);
    expect(sent.some((m) => m.requiresAck)).toBe(true);
    expect(sent.every((m) => m.payload.entities.length === 1)).toBe(true);
    expect(sent.length).toBeLessThanOrEqual(6);
  });
  it('returns anonymous queue statistics from the same cached Performance Lab endpoint', () => {
    const { state } = fixture(4099);
    vi.advanceTimersByTime(75);
    const connections = new Set([
      state,
      { _closed: true, _nodeUOReplicationPending: state._nodeUOReplicationPending },
      {},
    ]);
    const routes = [];
    registerPerformanceLabRoutes(routes, { connections });
    const live = routes.find((row) => row.method === 'GET').run().live;
    expect(live.positions).toEqual({
      pending: 4096,
      evictions: 3,
      repairing: 1,
      oldestMs: 75,
      peakAgeMs: 75,
      repaired: 0,
      scans: 0,
    });
    expect(positionBacklogMetrics(connections)).toEqual(live.positions);
  });
  it('does not renew the age of a coalesced position', () => {
    const q = new PositionBacklog();
    const change = [{ serial: 1, mask: NodeUOWorldField.Position }];
    q.defer(change, 1000);
    q.defer(change, 1200);
    expect(q.ageMs(1450)).toBe(450);
    q.clear();
    expect(q.ageMs(1500)).toBe(0);
  });
});
