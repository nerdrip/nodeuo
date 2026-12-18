import { EventEmitter } from 'node:events';
import { describe, it, expect, vi } from 'vitest';
import { damagePacket, healthUpdate, huffmanDecompress, playerAnimation } from '@uo/protocol';
import {
  createNodeUOMessage, NODEUO_JSON_SUBPROTOCOL, NodeUOFeature, parseNodeUOFrame,
} from '@uo/nodeuo-protocol';
import { World } from '../src/world/world.js';
import { NetState, Stage } from '../src/net/net-state.js';
import { combat } from '../src/net/handlers.js';
import { withNodeUORequestContext } from '../src/systems/request-context.js';

const timeline = NodeUOFeature.CombatTimeline;
const pos = { x: 100, y: 100, z: 0, body: 400, map: 1, hp: 1000, hpMax: 1000 };
function arena() {
  const world = new World();
  const target = world.createMobile(pos);
  world.enableSpatialIndexes();
  world.enableOnlineMobileIndex();
  let id = 0;
  function viewer({ owner = false, offset = 1, layer, version = 1, seq = 0,
    modern = true, batch = true, compressed = false, range = 18 } = {}) {
    const mobile = owner ? target : world.createMobile({ ...pos, x: pos.x + offset });
    mobile.nodeUOWorldLayer = layer;
    const frames = [];
    const ws = Object.assign(new EventEmitter(), { readyState: 1, bufferedAmount: 0, close: vi.fn(),
      send: (frame, opts) => frames.push({ frame, opts }) });
    const state = new NetState(ws, { id: ++id, world, config: { huffmanOutgoing: compressed },
      nodeUOTransportVersion: modern ? NODEUO_JSON_SUBPROTOCOL : '' });
    state.stage = Stage.InWorld;
    state.mobile = mobile;
    state.updateRange = range;
    mobile.client = state;
    world.markMobileOnline(mobile);
    if (modern) {
      state.nodeUOProtocol = { major: 2, minor: 0, json: true };
      state.nodeUOFeatures.set(timeline, version);
      if (batch) state.nodeUOFeatures.set('protocol.batch', 1);
      state._nodeUOSequences = new Map([['nodeuo.combat', seq]]);
    }
    const messages = () => frames.flatMap(({ frame }) => typeof frame === 'string' ? parseNodeUOFrame(frame) : []);
    const binary = () => frames.filter(({ opts }) => opts.binary)
      .map(({ frame }) => Buffer.from(compressed ? huffmanDecompress(frame) : frame));
    return { state, frames, ws, messages, binary };
  }
  const hit = (n = 1) => combat.damage(world, target, n);
  return { viewer, hit, target, world };
}

describe('combat delivery under load', () => {
  it('delivers the exact classic pair to observers and only HP to the victim, respecting range and phase', () => {
    const { viewer, hit, target } = arena();
    const owner = viewer({ owner: true, modern: false });
    const binary = viewer({ modern: false });
    const compressed = viewer({ modern: false, compressed: true, range: 24, offset: 24 });
    const outside = viewer({ offset: 19 });
    const hidden = viewer({ layer: 'private' });
    hit(15);
    const hp = healthUpdate({ serial: target.serial, current: 985, max: 1000 });
    const pair = Buffer.concat([damagePacket({ serial: target.serial, amount: 15 }), hp]);
    expect(binary.binary()).toEqual([pair]);
    expect(compressed.binary()).toEqual([pair]);
    expect(owner.binary()).toEqual([Buffer.from(hp)]);
    expect(outside.frames).toHaveLength(0);
    expect(hidden.frames).toHaveLength(0);
  });

  it('keeps logging and the single-packet hard limit checks near saturation', () => {
    const { viewer, hit } = arena();
    const peer = viewer({ modern: false });
    peer.ws.bufferedAmount = peer.state.backpressureLimits.hard - 10;
    hit();
    expect(peer.binary().map(p => p[0])).toEqual([0x0b, 0xa1]);
    expect(peer.ws.close).not.toHaveBeenCalled();
    peer.ws.bufferedAmount = 0;
    peer.state.ctx.config.logPackets = true;
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    try {
      hit();
      expect(log).toHaveBeenCalledTimes(2);
    } finally { log.mockRestore(); }
  });

  it('shares only equivalent damage envelopes and preserves versions, sequences, traces and admission per viewer', async () => {
    const { viewer, hit, target } = arena();
    const a = viewer(), b = viewer(), c = viewer({ seq: 40 }), d = viewer({ version: 2 });
    const owner = viewer({ owner: true, batch: false });
    const notify = [a, b, c, d].map(p => vi.spyOn(p.state, 'sendNodeUOMessage'));
    withNodeUORequestContext(a.state, { id: 'hit.42', traceId: 'trace-42' }, () => { hit(5); hit(7); });
    expect(owner.frames).toHaveLength(2);
    await Promise.resolve();
    const [one, two, later, newer] = notify.map(fn => fn.mock.calls[0][0]);
    expect(one).toBe(two);
    expect(one).not.toBe(later);
    expect(one).not.toBe(newer);
    expect(Object.isFrozen(one.payload)).toBe(true);
    for (const p of [a, b, c, d]) {
      expect(p.frames).toHaveLength(1);
      const messages = p.messages();
      expect(messages.map(m => m.seq)).toEqual(p === c ? [41, 42] : [1, 2]);
      expect(messages[0]).toMatchObject({ feature: timeline, featureVersion: p === d ? 2 : 1,
        traceId: 'trace-42', causationId: 'hit.42', ttlMs: 1000, payload: { target: target.serial, hp: 995 } });
      expect(messages[1].payload.hp).toBe(988);
      expect(p.state.nodeUOBandwidth.stats.decisions).toBe(2);
      expect(p.state.nodeUOBandwidth.stats.admittedBytes).toBe(Buffer.byteLength(p.frames[0].frame));
      expect(p.state.nodeUOJsonStats).toMatchObject({ sent: 2, framesSent: 1, batchedMessages: 2 });
    }
  });

  it('keeps each hit and flushes before an animation, another text envelope and a binary batch', async () => {
    const { viewer, hit, target } = arena();
    const p = viewer();
    const swing = playerAnimation({ serial: target.serial, action: 9 });
    hit(); hit();
    p.state.send(swing);
    hit();
    p.state.sendNodeUOMessage(createNodeUOMessage({ feature: timeline, kind: 'event', payload: { event: 'other' } }));
    hit();
    p.state.sendBatch([swing, swing]);
    hit();
    await Promise.resolve();
    const order = p.frames.map(({ frame }) => typeof frame === 'string'
      ? parseNodeUOFrame(frame).map(m => m.payload.hp ?? m.payload.event) : frame.length);
    expect(order).toEqual([[999, 998], 14, [997], ['other'], [996], 28, [995]]);
  });

  it('bounds synchronous bursts without crossing client turns or changing the sequence wrap', async () => {
    const { viewer, hit } = arena();
    const p = viewer({ seq: 0xfffffffe });
    for (let i = 0; i < 70; i++) hit();
    expect(p.frames).toHaveLength(2);
    await Promise.resolve();
    hit();
    await Promise.resolve();
    expect(p.frames.map(({ frame }) => parseNodeUOFrame(frame).length)).toEqual([32, 32, 6, 1]);
    expect(p.messages().slice(0, 3).map(m => m.seq)).toEqual([0xffffffff, 1, 2]);
    expect(p.messages().map(m => m.payload.hp)).toEqual(Array.from({ length: 71 }, (_, i) => 999 - i));
    expect(p.frames[0].opts.compress).toBe(true);
    expect(p.state.nodeUOJsonStats.bytesSent).toBe(p.frames.reduce((n, r) => n + Buffer.byteLength(r.frame), 0));
  });

  it('drains an orderly close once and discards a pending volley when the remote disconnects', async () => {
    const { viewer, hit } = arena();
    const local = viewer();
    const other = arena(), remote = other.viewer();
    hit(); hit();
    other.hit(); other.hit();
    local.state.close('shutdown');
    remote.ws.readyState = 3;
    remote.ws.emit('close');
    await Promise.resolve();
    expect(local.messages().map(m => m.payload.hp)).toEqual([999, 998]);
    expect(local.ws.close).toHaveBeenCalledTimes(1);
    expect(remote.frames).toHaveLength(0);
    expect(remote.state.nodeUOJsonStats.dropped).toBe(2);
  });

  it('charges pending bytes to the hard limit and flushes before switching off batching', async () => {
    const { viewer, hit } = arena();
    const peer = viewer(), constrained = viewer();
    hit();
    peer.state.nodeUOFeatures.delete('protocol.batch');
    constrained.ws.bufferedAmount = constrained.state.backpressureLimits.hard - 500;
    hit();
    await Promise.resolve();
    expect(constrained.ws.close).toHaveBeenCalledWith(1000, 'NodeUO send queue overflow');
    expect(constrained.messages().map(m => m.payload.hp)).toEqual([999]);
    expect(peer.frames.filter(f => !f.opts.binary)).toHaveLength(2);
    expect(peer.messages().map(m => m.payload.hp)).toEqual([999, 998]);
  });

  it('keeps fallback damage in order on a rejected or slow connection without affecting healthy peers', async () => {
    const { viewer, hit } = arena();
    const slow = viewer(), fast = viewer(), rejected = viewer();
    rejected.state.ctx.globalTrafficGovernor = { admit: () => 'drop' };
    hit();
    slow.ws.bufferedAmount = slow.state.backpressureLimits.soft + 1;
    hit();
    slow.ws.bufferedAmount = 0;
    hit();
    await Promise.resolve();
    expect(slow.frames.map(f => f.opts.binary)).toEqual([false, true, false]);
    expect(slow.messages().map(m => m.payload.hp)).toEqual([999, 997]);
    expect(slow.binary()[0].readUInt16BE(14)).toBe(998);
    expect(fast.messages().map(m => m.payload.hp)).toEqual([999, 998, 997]);
    expect(rejected.binary().map(p => p.readUInt16BE(14))).toEqual([999, 998, 997]);
    expect(rejected.state.nodeUOJsonStats.dropped).toBe(3);
  });
});
