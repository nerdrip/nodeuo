// Run node tools/audit/entry-visibility.mjs from the repository root.
// Actual returning-character handler and transport framing, with memory sockets.
// Time only the 0x5D handling. Compare the full per-recipient decoded UO stream.
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { buildHandlers } from '../../apps/server/src/net/handlers.js';
import { NetState, Stage } from '../../apps/server/src/net/net-state.js';
import { World } from '../../apps/server/src/world/world.js';
import { huffmanDecompress } from '../../packages/protocol/src/index.js';

const players = 24, npcs = 72, items = 240;
const select = Buffer.alloc(73);
select[0] = 0x5d;
const handlers = buildHandlers();

function wave(batch, huffmanOutgoing) {
  const world = new World();
  const spawn = (i) => world.createMobile({ map: 1, x: 900 + (i % 7), y: 900 + (i % 5), z: 0, name: 'Actor' + i });
  for (let i = 0; i < npcs; i++) {
    const mob = spawn(i);
    world.createItem({ parent: mob.serial, itemId: 0x1412, layer: 6, hue: i % 2 ? 0 : 37 });
  }
  for (let i = 0; i < items; i++) world.createItem({ x: 900 + (i % 11), y: 900 + (i % 8), map: 1, itemId: 0x0eed });
  const states = Array.from({ length: players }, (_, i) => {
    const mob = spawn(npcs + i);
    Object.assign(mob, { isPlayer: true, accountName: mob.name });
    world.createItem({ parent: mob.serial, layer: 21, itemId: 0x0e75, gumpId: 0x3c });
    world.createItem({ parent: mob.serial, layer: 5, itemId: 0x1517, hue: 53 });
    const frames = [];
    const ws = Object.assign(new EventEmitter(), { readyState: 1, bufferedAmount: 0,
      send(frame) { frames.push(frame); }, close() { throw Error('unexpected disconnect'); } });
    const account = { username: mob.name, mobileSerial: mob.serial, characterRosterReconciled: true };
    const state = new NetState(ws, { id: mob.serial, world, handlers, config: { huffmanOutgoing, shardName: 'Entry' } });
    Object.assign(state, { account, stage: Stage.CharList, accountName: mob.name,
      clientVersion: i % 2 ? { major: 7, minor: 0, revision: 99, patch: 0 } : { major: 5, minor: 0, revision: 0, patch: 0 } });
    if (!batch) state.sendBatch = undefined;
    return { state, frames };
  });
  world.enableOnlineMobileIndex();
  world.enableSpatialIndexes();
  const start = performance.now();
  for (const { state } of states) handlers[0x5d](state, select);
  const elapsed = performance.now() - start;
  let writes = 0, bytes = 0;
  const streams = states.map(({ state, frames }) => {
    assert.equal(state.stage, Stage.InWorld);
    assert.equal(state._visibleMobiles.size, players + npcs - 1);
    assert.equal(state._visibleItems.size, items);
    writes += frames.length;
    for (const frame of frames) bytes += frame.byteLength;
    return Buffer.concat(huffmanOutgoing ? frames.map((frame) => huffmanDecompress(frame)) : frames);
  });
  for (const { state } of states) state._onClose();
  return { elapsed, writes, bytes, streams };
}

function measure(batch, huffman) {
  const log = console.log;
  console.log = () => {};
  try { return wave(batch, huffman); }
  finally { console.log = log; }
}

for (const huffman of [false, true]) {
  const samples = [[], []];
  for (let round = 0; round < 6; round++) {
    const result = [];
    for (const mode of [round % 2, 1 - (round % 2)]) {
      const row = measure(!!mode, huffman);
      result[mode] = row;
      if (round) samples[mode].push(row.elapsed);
    }
    const [separate, grouped] = result;
    for (let i = 0; i < players; i++) assert.ok(separate.streams[i].equals(grouped.streams[i]), 'changed stream for player ' + i);
    assert.ok(grouped.writes < separate.writes / 2);
    if (round === 5) console.log({ players, npcs, items, huffman, writes: [separate.writes, grouped.writes],
      bytes: [separate.bytes, grouped.bytes], medianMs: samples.map(times => times.sort((a, b) => a - b)[2]) });
  }
}
