import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import { EventEmitter } from 'node:events';
import { NetState, Stage } from '../src/net/net-state.js';
import {
  LatestQueue,
  outboundSnapshot,
  MAX_FLUSH_FRAMES,
  MAX_FLUSH_BYTES,
} from '../src/net/outbound-queues.js';
import { createNodeUOMessage, NodeUODelivery, NODEUO_JSON_SUBPROTOCOL } from '@uo/nodeuo-protocol';

const motion = (serial, x) => {
  const p = new Uint8Array(17);
  p[0] = 0x77;
  new DataView(p.buffer).setUint32(1, serial);
  p[6] = x;
  return p;
};
function viewer(nodeuo = false) {
  const ws = Object.assign(new EventEmitter(), { readyState: 1, bufferedAmount: 0, send: vi.fn() });
  const s = new NetState(ws, {
    id: 5,
    config: {},
    world: { mobiles: new Map() },
    nodeUOTransportVersion: nodeuo ? NODEUO_JSON_SUBPROTOCOL : '',
  });
  if (nodeuo) {
    s.nodeUOProtocol = { major: 2, minor: 0, json: true };
    s.nodeUOFeatures.set('flow.qos', 1);
  }
  const calls = () => ws.send.mock.calls.map(([packet]) => packet);
  const hold = () => (ws.bufferedAmount = s.backpressureLimits.soft + 1);
  const free = () => (ws.bufferedAmount = 0);
  return { s, ws, calls, hold, free };
}
beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('transport recovery', () => {
  it('keeps every Classic crowd step and flushes before a personal ACK, removal or timeout', () => {
    const { s, calls } = viewer();
    s.stage = Stage.InWorld;
    s.mobile = { serial: 1 };
    s._visibleMobiles = new Set(Array.from({ length: 23 }, (_, i) => i + 2));
    s.sendEntityDelta(7, 1, motion(7, 1));
    expect(calls()).toHaveLength(1);
    s._visibleMobiles.add(25);
    s.sendEntityDelta(8, 1, motion(8, 1));
    expect(calls()).toHaveLength(2);
    s.ws.send.mockClear();
    s.sendEntityDelta(1, 1, motion(1, 1));
    const step = motion(7, 2);
    s.sendEntityDelta(7, 1, step);
    step[6] = 4;
    s.sendEntityDelta(7, 1, step);
    s.sendEntityDelta(8, 1, motion(8, 5));
    vi.advanceTimersByTime(24);
    expect(calls()).toHaveLength(1);
    const ack = new Uint8Array([0x22, 1, 1]);
    s.send(ack);
    expect(calls()[1]).toEqual(Buffer.concat([motion(7, 2), motion(7, 4), motion(8, 5)]));
    expect(calls()[2]).toBe(ack);
    s.sendEntityDelta(7, 1, motion(7, 6));
    s.sendRemove(7);
    expect(calls().slice(-2).map(p => p[0])).toEqual([0x77, 0x1d]);
    s.sendEntityDelta(8, 1, motion(8, 7));
    vi.advanceTimersByTime(25);
    expect(calls()).toHaveLength(6);
    expect(calls().at(-1)).toEqual(motion(8, 7));
  });

  it('bounds Classic bursts and never queues the player or bypasses existing pressure limits', () => {
    const { s, calls, hold, free } = viewer();
    s.stage = Stage.InWorld;
    s.mobile = { serial: 1 };
    s._visibleMobiles = new Set(Array.from({ length: 48 }, (_, i) => i + 1));
    s.sendEntityDelta(1, 1, motion(1, 1));
    expect(calls()).toHaveLength(1);
    s.sendEntityDelta(34, 1, motion(34, 2));
    expect(calls()).toHaveLength(2);
    for (let id = 2; id < 34; id++) s.sendEntityDelta(id, 1, motion(id, 2));
    expect(calls()[2]).toHaveLength(32 * 17);
    hold();
    s.sendEntityDelta(8, 1, motion(8, 3));
    s.sendEntityDelta(8, 1, motion(8, 4));
    expect(s._deferredCosmetic.size).toBe(1);
    free();
    vi.advanceTimersByTime(25);
    expect(calls()[3]).toEqual(motion(8, 4));
    s.sendEntityDelta(8, 1, motion(8, 5));
    s.sendEntityDelta(8, 1, motion(8, 6));
    s.ws.emit('close');
    vi.advanceTimersByTime(50);
    expect(calls()).toHaveLength(5);
  });

  it('stops writing when a queued movement burst crosses the hard limit during an ACK', () => {
    const { s, ws, calls } = viewer();
    s.stage = Stage.InWorld;
    s._visibleMobiles = new Set(Array.from({ length: 24 }, (_, i) => i + 2));
    for (let id = 2; id <= 4; id++) s.sendEntityDelta(id, 1, motion(id, 1));
    expect(calls()).toHaveLength(1);
    ws.bufferedAmount = s.backpressureLimits.hard - 10;
    s.send(new Uint8Array([0x22, 1, 1]));
    expect(s._closed).toBe(true);
    expect(calls()).toHaveLength(1);
  });

  it('cancels every queued mask when one actor leaves and accepts re-entry at the same position', () => {
    const { s, calls, hold, free } = viewer();
    hold();
    s.sendEntityDelta(7, 1, motion(7, 2));
    s.sendEntityDelta(7, 9, motion(7, 3));
    s.sendEntityDelta(70, 1, motion(70, 1));
    s.sendRemove(7);
    expect(outboundSnapshot([s])).toMatchObject({ invalidated: 2, classic: 1, slow: 1 });
    free();
    vi.advanceTimersByTime(25);
    expect(calls().map((p) => p[0])).toEqual([0x1d, 0x77]);
    expect(calls()[1][4]).toBe(70);
    expect(s.sendEntityDelta(7, 1, motion(7, 2))).toBe(true);
    expect(s.sendEntityDelta(7, 9, motion(7, 3))).toBe(true);
    expect(s.sendEntityDelta(70, 1, motion(70, 1))).toBe(false);
  });
  it('rechecks visibility and does not remember expired or evicted signatures as delivered', () => {
    const { s, hold, free, calls } = viewer();
    hold();
    s._visibleMobiles = new Set();
    s.sendEntityDelta(7, 1, motion(7, 1));
    free();
    vi.advanceTimersByTime(25);
    expect(calls()).toEqual([]);
    s._visibleMobiles.add(7);
    expect(s.sendEntityDelta(7, 1, motion(7, 1))).toBe(true);
    hold();
    s.sendEntityDelta(7, 1, motion(7, 3));
    vi.advanceTimersByTime(1050);
    free();
    vi.advanceTimersByTime(25);
    expect(s.sendEntityDelta(7, 1, motion(7, 3))).toBe(true);
    hold();
    for (let id = 1; id <= 513; id++) s.sendEntityDelta(id, 1, motion(id, 4));
    free();
    expect(s.sendEntityDelta(1, 1, motion(1, 4))).toBe(true);
  });
  it('releases supplemental mask indexes when the signature expires before a drain', () => {
    const { s, hold, free } = viewer();
    hold();
    s.sendEntityDelta(7, 9, motion(7, 1));
    free();
    for (let id = 100; id < 4200; id++) s.sendEntityDelta(id, 1, motion(id, 1));
    expect(s._extraDeltaKeys.size).toBe(1);
    vi.advanceTimersByTime(25);
    expect(s._extraDeltaKeys.size).toBe(0);
    expect(s._lastEntityDelta.size).toBe(4096);
  });
  it('prevents a delayed classic update from undoing a newer one', () => {
    const { s, calls, hold, free } = viewer();
    hold();
    s.sendEntityDelta(7, 1, motion(7, 2));
    s.sendCosmetic(Uint8Array.of(0x4f, 1), 'light');
    free();
    s.sendEntityDelta(7, 1, motion(7, 3));
    s.sendCosmetic(Uint8Array.of(0x4f, 9), 'light');
    vi.advanceTimersByTime(100);
    expect(calls()).toEqual([motion(7, 3), Uint8Array.of(0x4f, 9)]);
    expect(outboundSnapshot([s]).superseded).toBe(2);
  });
  it('invalidates motion on full incoming packets and batched removal', () => {
    const { s, calls, hold, free } = viewer();
    hold();
    s.sendEntityDelta(7, 1, motion(7, 1));
    s.sendEntityDelta(8, 1, motion(8, 1));
    s.sendBatch([Uint8Array.of(0x78, 0, 7, 0, 0, 0, 7), Uint8Array.of(0x1d, 0, 0, 0, 8)]);
    free();
    vi.advanceTimersByTime(30);
    expect(calls()).toHaveLength(1);
    expect(s._deferredCosmetic.size).toBe(0);
  });
  it('keeps only the latest negotiated update, including singles superseded by a batch', () => {
    const { s, calls, hold, free } = viewer(true);
    s.nodeUOFeatures.set('protocol.batch', 1);
    const build = (seq, key) =>
      createNodeUOMessage({
        feature: 'flow.qos',
        seq,
        replace: key,
        delivery: NodeUODelivery.Latest,
        payload: { seq },
      });
    hold();
    s.sendNodeUOMessage(build(1, 'first'));
    s.sendNodeUOMessage(build(2, 'second'));
    vi.advanceTimersByTime(30);
    expect(outboundSnapshot([s])).toMatchObject({ oldestMs: 30, latest: 2 });
    free();
    s.sendNodeUOMessage(build(3, 'first'));
    s.sendNodeUOBatch([build(4, 'second'), build(5, 'other')]);
    vi.advanceTimersByTime(75);
    expect(calls()).toHaveLength(2);
    expect(outboundSnapshot([s])).toMatchObject({ latest: 0, latestBytes: 0, superseded: 2 });
  });
  it('preserves age on retry, accounts for manual reclaim and bounds the replaceable queue', () => {
    const { s } = viewer(true);
    s.nodeUOBandwidth.admit = () => 'defer';
    s.sendNodeUOMessage(
      createNodeUOMessage({
        feature: 'flow.qos',
        delivery: NodeUODelivery.Latest,
        replace: 'key',
        payload: {},
      }),
    );
    vi.advanceTimersByTime(200);
    expect(outboundSnapshot([s])).toMatchObject({ oldestMs: 200, latest: 1 });
    s._nodeUOJsonDeferred.delete('key');
    expect(s._nodeUOJsonDeferred.bytes).toBe(0);
    const q = new LatestQueue();
    q.put('a', {}, 8, 10);
    q.put('b', {}, 4, 10);
    expect(q.evicted).toBe(1);
    expect(q.bytes).toBe(4);
    q.clear();
    expect(q.bytes).toBe(0);
    for (let i = 0; i < 600; i++) q.put(i, {}, 1, 1024);
    expect(q.size).toBe(512);
  });
  it('slices reliable traffic in order and lets a healthy connection proceed', () => {
    const { s, calls } = viewer(true);
    const peer = viewer(true);
    const msg = (seq) =>
      createNodeUOMessage({ feature: 'flow.qos', seq, payload: { seq }, delivery: NodeUODelivery.Reliable });
    s.nodeUOBandwidth.admit = () => 'defer';
    for (let i = 1; i <= 300; i++) s.sendNodeUOMessage(msg(i));
    peer.s.sendNodeUOMessage(msg(1));
    expect(peer.calls()).toHaveLength(1);
    s.nodeUOBandwidth.admit = () => 'allow';
    vi.advanceTimersByTime(25);
    expect(calls()).toHaveLength(MAX_FLUSH_FRAMES);
    expect(outboundSnapshot([s, peer.s])).toMatchObject({
      waiting: 1,
      reliable: 172,
      yields: 1,
      oldestMs: 25,
    });
    vi.advanceTimersByTime(50);
    expect(calls().map((p) => JSON.parse(p).payload.seq)).toEqual(
      Array.from({ length: 300 }, (_, i) => i + 1),
    );
    expect(outboundSnapshot([s])).toMatchObject({ waiting: 0, reliableBytes: 0, peakFrames: 128 });
  });
  it('checks both byte limits and socket pressure during a flush', () => {
    const { s, ws, calls, hold, free } = viewer(true);
    s.nodeUOBandwidth.admit = () => 'allow';
    for (let i = 0; i < 4; i++) s._queueNodeUOReliable({ text: 'x', bytes: MAX_FLUSH_BYTES / 2, count: 1 });
    vi.advanceTimersByTime(25);
    expect(calls()).toHaveLength(2);
    ws.send.mockImplementationOnce(hold);
    vi.advanceTimersByTime(25);
    expect(calls()).toHaveLength(3);
    free();
    vi.advanceTimersByTime(25);
    expect(calls()).toHaveLength(4);
  });
});
