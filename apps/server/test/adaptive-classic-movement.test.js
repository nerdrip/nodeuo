import { EventEmitter } from 'node:events';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { huffmanDecompress, mobileMoving, movementAck, removeEntity } from '@uo/protocol';
import { NetState, Stage } from '../src/net/net-state.js';

const origin = 511;
const first = 0x01020304;

function viewer({ count = 64, adaptiveCrowd = true, huffmanOutgoing = false } = {}) {
  const writes = [];
  const ws = Object.assign(new EventEmitter(), {
    readyState: 1, bufferedAmount: 0,
    send(packet) { writes.push(Buffer.from(huffmanOutgoing ? huffmanDecompress(packet) : packet)); },
  });
  const config = { adaptiveCrowd, huffmanOutgoing };
  const world = { mobiles: new Map() };
  const state = new NetState(ws, { id: 1, config, world });
  state.stage = Stage.InWorld;
  state.mobile = { serial: 1, x: origin, y: origin, map: 1 };
  state._visibleMobiles = new Set(Array.from({ length: count }, (_, i) => first + i));
  function move(index, dx = 10, extra = {}) {
    const serial = first + index;
    const actor = { serial, x: origin + dx, y: origin, z: 0, map: 1, body: 400, ...extra };
    world.mobiles.set(serial, actor);
    const packet = mobileMoving(actor);
    state.sendEntityDelta(serial, 1, packet);
    return packet;
  }
  return { state, ws, writes, move };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('Classic crowd delivery', () => {
  it.each([
    { count: 63, pressure: 0.9, ms: 25 },
    { adaptiveCrowd: false, pressure: 0.9, ms: 25 },
    { pressure: 0, ms: 35 },
    { pressure: 0.5, ms: 42 },
    { pressure: 0.8, ms: 50 },
    { rtt: 250, ms: 42 },
    { rtt: 500, ms: 50 },
  ])('sends a first step immediately and delivers distant movement after $ms ms ($pressure, $rtt)', options => {
    const { state, ws, writes, move } = viewer(options);
    ws.bufferedAmount = Math.ceil((options.pressure ?? 0) * state.backpressureLimits.soft);
    state.roundTripMs = options.rtt ?? null;
    const firstStep = move(0);
    expect(writes).toEqual([Buffer.from(firstStep)]);
    const next = move(1, 9, { direction: 0x82 });
    vi.advanceTimersByTime(options.ms - 1);
    expect(writes).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(writes[1]).toEqual(Buffer.from(next));
  });

  it.each([false, true])('shortens a distant burst for a nearby step without losing turns (Huffman %s)', huffmanOutgoing => {
    const { state, writes, move } = viewer({ huffmanOutgoing });
    state.roundTripMs = 500;
    move(0);
    const walking = move(1, 11);
    const copy = Buffer.from(walking);
    walking.fill(0);
    const turning = move(1, 11, { direction: 4 });
    vi.advanceTimersByTime(10);
    const near = move(2, 8, { y: origin - 8 });
    const far = move(3, 0, { y: origin + 12 });
    vi.advanceTimersByTime(14);
    expect(writes).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(writes[1]).toEqual(Buffer.concat([copy, turning, near, far]));
    vi.advanceTimersByTime(50);
    expect(writes).toHaveLength(2);
  });

  it.each(['target', 'war', 'attacker'])('flushes immediately when a late %s step arrives', reason => {
    const { state, writes, move } = viewer();
    state.roundTripMs = 500;
    move(0);
    const queued = move(1);
    vi.advanceTimersByTime(30);
    expect(writes).toHaveLength(1);
    if (reason === 'target') state.combatant = first + 2;
    const urgent = move(2, 12, {
      flags: reason === 'war' ? 0x40 : 0,
      combatant: reason === 'attacker' ? state.mobile.serial : 0,
    });
    expect(writes[1]).toEqual(Buffer.concat([queued, urgent]));
    vi.advanceTimersByTime(25);
    expect(writes).toHaveLength(2);
  });

  it('never extends a pending window as socket pressure rises', () => {
    const { state, writes, move } = viewer();
    move(0);
    const a = move(1);
    vi.advanceTimersByTime(15);
    state.roundTripMs = 500;
    const b = move(2);
    vi.advanceTimersByTime(20);
    expect(writes[1]).toEqual(Buffer.concat([a, b]));
  });

  it('uses the original delay when the viewer position is unknown or the actor belongs to them', () => {
    const { state, writes, move } = viewer();
    move(0);
    delete state.mobile.x;
    const unknown = move(1);
    vi.advanceTimersByTime(25);
    expect(writes[1]).toEqual(Buffer.from(unknown));
    state.mobile.x = origin;
    const follower = move(2, 15, { controlMaster: state.mobile.serial });
    vi.advanceTimersByTime(25);
    expect(writes[2]).toEqual(Buffer.from(follower));
  });

  it('returns to distant cadence once the combat deadline has elapsed', () => {
    const { writes, move } = viewer();
    const _combatUntil = Date.now() + 20;
    move(0);
    const active = move(1, 13, { _combatUntil });
    vi.advanceTimersByTime(25);
    expect(writes[1]).toEqual(Buffer.from(active));
    const expired = move(1, 14, { _combatUntil });
    vi.advanceTimersByTime(34);
    expect(writes).toHaveLength(2);
    vi.advanceTimersByTime(1);
    expect(writes[2]).toEqual(Buffer.from(expired));
  });

  it('keeps the packet cap, flushes before ACK and removal, and cancels pending writes on disconnect', () => {
    const { state, ws, writes, move } = viewer();
    state.roundTripMs = 500;
    move(0);
    const burst = Array.from({ length: 32 }, (_, i) => move(i + 1));
    expect(writes[1]).toEqual(Buffer.concat(burst));
    const early = move(0, 11);
    const ack = movementAck(1);
    state.send(ack);
    const late = move(0, 12);
    state.sendRemove(first);
    expect(writes.slice(2)).toEqual([early, ack, late, removeEntity(first)].map(packet => Buffer.from(packet)));
    move(1, 12);
    ws.emit('close');
    vi.advanceTimersByTime(60);
    expect(writes).toHaveLength(6);
  });
});
