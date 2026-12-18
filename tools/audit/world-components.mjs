// node tools/audit/world-components.mjs
// Time row construction and envelope validation. Exclude serialization, I/O
// and the independent payload checks below. Each round starts a fresh world.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { World } from '../../apps/server/src/world/world.js';
import {
  sendNodeUOWorldSnapshot, sendNodeUOProgressiveSnapshot, trySendNodeUOEntityBatch,
} from '../../apps/server/src/net/handlers/nodeuo-modern.js';
import { NodeUOWorldField, stableJsonFingerprint } from '../../packages/nodeuo-protocol/src/index.js';

const actors = 48, viewers = 24, layers = [1, 3, 5, 6, 13];
function fixture() {
  const world = new World();
  const changes = [];
  for (let i = 0; i < actors; i++) {
    const mob = world.createMobile({ x: 100 + i % 12, y: 100 + (i >> 2), z: 0, map: 1, body: 400 + i % 2 });
    changes.push({ serial: mob.serial, mask: NodeUOWorldField.Position });
    for (const layer of layers) world.createItem({
      parent: mob.serial, layer, artId: 5000 + layer, definitionId: 'worn-' + layer, hue: i,
      x: 0, y: 0, z: 0, map: 1,
    });
  }
  world.enableSpatialIndexes();
  const frames = [];
  const peers = [...world.mobiles.values()].slice(0, viewers).map(mobile => ({
    mobile, ctx: { world }, _visibleMobiles: new Set(world.mobiles.keys()), _visibleItems: new Set(),
    nodeUOJsonTransport: true, nodeUOFeatures: new Map(), supportsNodeUO: () => true,
    _nodeUOWorld: { ready: true, baseline: 1, sequence: 1, sent: 0 },
    sendNodeUOMessage(message) { frames.push(message); return true; },
  }));
  return { changes, frames, peers };
}

for (const mode of ['snapshot', 'progressive', 'positions']) {
  const times = [];
  let digest, rows;
  for (let round = 0; round < 6; round++) {
    const { changes, frames, peers } = fixture();
    const start = performance.now();
    for (const peer of peers) {
      if (mode === 'snapshot') sendNodeUOWorldSnapshot(peer);
      else if (mode === 'progressive') sendNodeUOProgressiveSnapshot(peer);
      else trySendNodeUOEntityBatch(peer, changes);
    }
    if (round) times.push(performance.now() - start);
    rows = frames.flatMap(frame => frame.payload.entities);
    assert.equal(rows.length, viewers * actors * (mode === 'positions' ? 1 : 1 + layers.length));
    const hash = createHash('sha256').update(JSON.stringify(rows)).digest('hex');
    digest ??= hash;
    assert.equal(hash, digest);
  }
  for (const { stateHash, ...entity } of rows) assert.equal(stateHash, 'fnv1a64:' + stableJsonFingerprint(entity));
  console.log({ mode, viewers, rows: rows.length, distinctRows: new Set(rows).size,
    medianMs: +times.sort((a, b) => a - b)[2].toFixed(2), digest });
}
