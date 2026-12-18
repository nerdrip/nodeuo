// node tools/audit/combat-delivery.mjs
// Measure one dense damage volley through the real world, combat, visibility,
// protocol and NetState. The socket records writes without doing network I/O.
// Validate delivery separately so decoding isn't charged to the server.
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { World } from '../../apps/server/src/world/world.js';
import { combat } from '../../apps/server/src/net/handlers.js';
import { NetState, Stage } from '../../apps/server/src/net/net-state.js';
import { damagePacket, healthUpdate, huffmanDecompress } from '../../packages/protocol/src/index.js';
import { NodeUOFeature, NODEUO_JSON_SUBPROTOCOL, parseNodeUOFrame } from '../../packages/nodeuo-protocol/src/index.js';

const viewers = 96, hits = 32;
const at = i => ({ x: 100 + i % 12, y: 100 + Math.floor(i / 12), z: 0, map: 1, body: 400 });

async function measure(mode) {
  const world = new World();
  const targets = Array.from({ length: hits }, (_, i) => world.createMobile({ ...at(i), hpMax: 500, hp: 500 }));
  const clients = Array.from({ length: viewers }, (_, i) => {
    const mobile = world.createMobile(at(i));
    const modern = mode === 'nodeuo' || mode === 'batch' || (mode === 'mixed' && i % 3 === 2);
    const compressed = mode === 'huffman' || (mode === 'mixed' && i % 3 === 1);
    const seq = i % 5 * 100;
    const ws = Object.assign(new EventEmitter(), {
      readyState: 1, bufferedAmount: 0, frames: [], send(data) { this.frames.push(data); },
    });
    const state = new NetState(ws, {
      id: i + 1, world, config: { huffmanOutgoing: compressed },
      nodeUOTransportVersion: modern ? NODEUO_JSON_SUBPROTOCOL : '',
    });
    state.stage = Stage.InWorld;
    state.mobile = mobile;
    mobile.client = state;
    if (modern) {
      state.nodeUOProtocol = { major: 2, minor: 0, json: true };
      state.nodeUOFeatures.set(NodeUOFeature.CombatTimeline, 1);
      if (mode !== 'nodeuo') state.nodeUOFeatures.set('protocol.batch', 1);
      state._nodeUOSequences = new Map([['nodeuo.combat', seq]]);
    }
    return { modern, compressed, seq, ws };
  });
  world.enableSpatialIndexes();
  world.enableOnlineMobileIndex();
  const times = [];
  const warmup = 3, rounds = 11;
  for (let r = 0; r < warmup + rounds; r++) {
    for (const { ws } of clients) ws.frames.length = 0;
    for (const mob of targets) mob.hp = 500;
    const start = performance.now();
    for (let i = 0; i < hits; i++) combat.damage(world, targets[i], i + 1);
    await Promise.resolve();
    const elapsed = performance.now() - start;
    if (r >= warmup) times.push(elapsed);
  }
  const classic = Buffer.concat(targets.flatMap(({ serial }, i) => [
    damagePacket({ serial, amount: i + 1 }), healthUpdate({ serial, max: 500, current: 499 - i }),
  ]));
  let writes = 0, payloadBytes = 0;
  for (const { modern, compressed, seq, ws } of clients) {
    writes += ws.frames.length;
    for (const frame of ws.frames) payloadBytes += Buffer.byteLength(frame);
    if (!modern) {
      const decoded = ws.frames.map(frame => compressed ? huffmanDecompress(frame) : frame);
      assert.deepEqual(Buffer.concat(decoded), classic);
      continue;
    }
    const messages = ws.frames.flatMap(frame => parseNodeUOFrame(frame));
    assert.equal(messages.length, hits);
    for (const [i, m] of messages.entries()) {
      assert.equal(m.seq, seq + (warmup + rounds - 1) * hits + i + 1);
      assert.equal(m.feature, NodeUOFeature.CombatTimeline);
      assert.equal(m.payload.target, targets[i].serial);
      assert.equal(m.payload.amount, i + 1);
      assert.equal(m.payload.hp, 499 - i);
    }
  }
  times.sort((a, b) => a - b);
  return { mode, writes, payloadBytes, medianMs: +times[rounds >> 1].toFixed(3) };
}

const results = [];
for (const mode of ['binary', 'huffman', 'nodeuo', 'batch', 'mixed']) results.push(await measure(mode));
console.log(JSON.stringify({ viewers, hits, results }));
