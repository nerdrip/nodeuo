import { EventEmitter } from 'node:events';
import { afterEach, expect, it, vi } from 'vitest';
import {
  damagePacket, healthUpdate, huffmanCompress, huffmanDecompress, playerAnimation, worldItemSA,
} from '@uo/protocol';
import { NetState, Stage } from '../src/net/net-state.js';
import { TcpAdapter } from '../src/net/tcp-adapter.js';
import * as diagnostics from '../src/systems/operational-diagnostics.js';

afterEach(() => vi.restoreAllMocks());

function peer(id, tcp = false) {
  const writes = [];
  const socket = Object.assign(new EventEmitter(), {
    readyState: 1, bufferedAmount: 0, close: vi.fn(),
    send: bytes => writes.push(bytes), write: bytes => writes.push(bytes),
  });
  const state = new NetState(tcp ? new TcpAdapter(socket) : socket, {
    id, handlers: {}, world: { mobiles: new Map() }, config: { huffmanOutgoing: true },
  });
  state.stage = Stage.InWorld;
  return { state, writes, socket };
}

const serial = 0x1234;
const hit = () => [
  damagePacket({ serial, amount: 17 }),
  healthUpdate({ serial, current: 83, max: 100 }),
];

it('bounds retained storage, including the terminator, without rejecting compressible large inputs', () => {
  expect([...huffmanCompress(new Uint8Array())]).toEqual([0xd0]);
  // 0xa6 uses the longest (11 bit) code. Zero uses the shortest (2 bit) code.
  for (const [byte, bits] of [[0xa6, 11], [0, 2]]) {
    const limit = Math.floor((65536 * 8 - 4) / bits);
    const src = Buffer.alloc(limit + 1, byte);
    for (const length of [1, 4, 17, limit]) {
      const input = src.subarray(0, length);
      const output = huffmanCompress(input);
      expect(output.byteLength).toBe(Math.ceil((length * bits + 4) / 8));
      expect(output.buffer.byteLength).toBe(Math.min(65536, Math.ceil((length * 11 + 4) / 8)));
      expect(input.equals(huffmanDecompress(output))).toBe(true);
    }
    expect(huffmanCompress(src)).toHaveLength(0);
  }
});

it('writes identical battle frames over TCP and WS and replays each packet for each recipient', () => {
  const replay = vi.spyOn(diagnostics, 'recordPacketReplay');
  const ws = peer(1), tcp = peer(2, true), emission = {};
  const swing = playerAnimation({ serial, action: 9 });
  const pair = hit();
  for (const { state, writes } of [ws, tcp]) {
    state.send(swing);
    expect(state.sendBatch(pair, false, emission)).toBe(true);
    // Wire bytes captured from the original fixed-capacity encoder.
    expect(writes.map(row => Buffer.from(row).toString('hex'))).toEqual([
      'e21ccb08c4323e0680', '790e65845b73439961390e6e80',
    ]);
    expect(writes.map(row => row.buffer.byteLength)).toEqual([20, 23]);
  }
  expect(tcp.writes[1].buffer).toBe(ws.writes[1].buffer);
  expect(replay.mock.calls.map(([dir, packet, state]) => [dir, state.id, packet[0]])).toEqual(
    [1, 2].flatMap(id => [0x6e, 0x0b, 0xa1].map(op => ['tx', id, op])),
  );
  const slow = peer(3);
  slow.socket.bufferedAmount = slow.state.backpressureLimits.hard - 15;
  expect(slow.state.sendBatch(pair, false, emission)).toBe(false);
  expect(slow.writes).toHaveLength(0);
  expect(slow.socket.close).toHaveBeenCalledWith(1000, 'send queue overflow');
  expect(replay).toHaveBeenCalledTimes(6);
});

it('rechecks mutable views and limits sharing to one explicit emission', () => {
  const { state, writes } = peer(4);
  const pair = hit(), emission = {};
  const original = Buffer.concat(pair);
  pair[1] = original.subarray(7);
  state.sendBatch(pair, false, emission);
  state.sendBatch(hit(), false, emission);
  state.sendBatch(pair, false, {});
  expect(writes[1]).toBe(writes[0]);
  expect(writes[2]).not.toBe(writes[0]);
  pair[1][8]--;
  state.sendBatch(pair, false, emission);
  expect(Buffer.from(huffmanDecompress(writes[0]))).toEqual(Buffer.concat(hit()));
  expect(Buffer.from(huffmanDecompress(writes[3]))).toEqual(original);
});

it('applies client version and login phase before sharing compressed content', () => {
  const current = peer(5), classic = peer(6, true), emission = {};
  const rows = [worldItemSA({ serial: 0x40000001, itemId: 1, x: 10, y: 20, z: 0 }), ...hit()];
  current.state.sendBatch(rows, false, emission);
  classic.state.sendBatch(rows, false, emission);
  expect(huffmanDecompress(current.writes[0])[0]).toBe(0xf3);
  expect(huffmanDecompress(classic.writes[0])[0]).toBe(0x1a);
  current.state.stage = Stage.GameLogin;
  current.state.sendBatch(rows, false, emission);
  expect(current.writes[1]).toEqual(Buffer.concat(rows));
  classic.state.ctx.config.huffmanOutgoing = false;
  classic.state.sendBatch(rows, false, emission);
  expect(Buffer.concat(classic.writes.slice(1))).toEqual(Buffer.from(huffmanDecompress(classic.writes[0])));
});
