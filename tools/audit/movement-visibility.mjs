// Run from the repository root with node tools/audit/movement-visibility.mjs.
// Use real movement packets with in-memory recipients, without TCP or timers.
// Add --compare to replay the same steps with per-viewer packet encoding.
import assert from 'node:assert/strict';
import { World } from '../../apps/server/src/world/world.js';
import { AIScheduler } from '../../apps/server/src/world/ai.js';
import { npcMovementPackets } from '../../apps/server/src/world/ai-movement-packets.js';
import { createWorldQueryApi } from '../../apps/server/src/world/query-api.js';
import { viewerNotoriety } from '../../apps/server/src/notoriety.js';
import {
  clientUpdateRange,
  nearbyClients,
  inRange,
  MAX_UPDATE_RANGE,
} from '../../apps/server/src/world/visibility.js';
import { runtimeGovernor } from '../../apps/server/src/systems/runtime-governor.js';
import {
  mobileMoving,
  mobileIncoming,
  removeEntity,
  healthUpdate,
} from '../../packages/protocol/src/index.js';

const players = 128,
  movers = 64,
  pulses = 100;
const warmup = 20;
function run(mode, hashes) {
  const world = new World();
  const query = createWorldQueryApi(world);
  const moves = new Set(), snapshots = new Set();
  let firstPulse = true;
  const make = (x, y) => world.createMobile({ map: 1, x, y, z: 0, hp: 50, hpMax: 50, body: 400 });
  const listeners = [];
  let packets = 0,
    recipients = 0;
  for (let i = 0; i < players; i++) {
    const viewer = make(256 + ((i * 37) % 57) - 28, 256 + ((i * 17) % 55) - 27);
    viewer.client = {
      mobile: viewer,
      updateRange: i % 2 ? 18 : 24,
      _visibleMobiles: new Set(),
      send(p) {
        packets++;
        if (firstPulse) {
          if (p[0] === 0x77) moves.add(p);
          if (p[0] === 0x78) snapshots.add(p);
        }
        let hash = this.hash;
        for (let i = 0; i < p.length; i++) hash = (Math.imul(hash, 31) + p[i]) >>> 0;
        this.hash = hash;
      },
      hash: 0,
    };
    listeners.push(viewer);
  }
  world.enableOnlineMobileIndex();
  const actors = Array.from({ length: movers }, (_, i) => make(255, 244 + (i % 24)));
  const ai = new AIScheduler(world, {
    movementPackets: mode === 'npc' ? (mob) => npcMovementPackets(world, query, mob) : undefined,
    mobileMovingPacketFor: (m, v) =>
      mobileMoving({
        serial: m.serial,
        body: m.body,
        x: m.x,
        y: m.y,
        z: m.z,
        direction: m.direction,
        notoriety: viewerNotoriety(m, v, world),
      }),
    mobileIncomingPacketFor: (m, v) =>
      mobileIncoming({
        serial: m.serial,
        body: m.body,
        x: m.x,
        y: m.y,
        z: m.z,
        direction: m.direction,
        notoriety: viewerNotoriety(m, v, world),
      }),
    healthUpdatePacket: (m) => healthUpdate({ serial: m.serial, current: m.hp, max: m.hpMax }),
    removeEntityPacket: removeEntity,
  });
  const times = [];
  let base;
  for (let step = -warmup; step < pulses; step++) {
    if (step === 0) {
      base = runtimeGovernor.visibilityCache.snapshot();
      packets = recipients = 0;
    }
    const start = performance.now();
    for (let i = 0; i < movers; i++) {
      const npc = actors[i];
      npc.x = step % 2 ? 255 : 256;
      world.sectors.moveMobile(npc);
      if (mode !== 'player-neighbors') ai._broadcastMove(npc);
      else {
        // The exact candidate and per-client range gates used by player movement.
        const sender = listeners[i];
        sender.x += step % 2 ? -1 : 1;
        world.sectors.moveMobile(sender);
        for (const viewer of nearbyClients(world, sender, sender, MAX_UPDATE_RANGE + 1)) {
          if (inRange(viewer, sender, clientUpdateRange(viewer.client))) recipients++;
        }
      }
    }
    if (step >= 0) times.push(performance.now() - start);
    firstPulse = false;
  }
  const cache = runtimeGovernor.visibilityCache.snapshot();
  times.sort((a, b) => a - b);
  if (hashes) for (const viewer of listeners) hashes.push(viewer.client.hash);
  const q = (n) => Number(times[Math.ceil(n * times.length) - 1].toFixed(3));
  return {
    mode,
    p50: q(0.5),
    p95: q(0.95),
    p99: q(0.99),
    cacheHits: cache.hits - base.hits,
    cacheMisses: cache.misses - base.misses,
    ...(mode !== 'player-neighbors'
      ? { packets, signature: listeners.reduce((total, m) => total + m.client.hash, 0),
        firstMoves: moves.size, firstSnapshots: snapshots.size }
      : { recipients }),
  };
}
const hashes = [];
const results = [run('npc', hashes), run('player-neighbors')];
if (process.argv.includes('--compare')) {
  const expected = [];
  const reference = run('npc-reference', expected);
  assert.deepEqual(hashes, expected, 'per-viewer packet stream changed');
  assert.equal(results[0].packets, reference.packets);
  assert.equal(results[0].signature, reference.signature);
  assert.equal(results[0].firstMoves, movers);
  assert.equal(results[0].firstSnapshots, movers);
  results.push(reference);
}
console.log(
  JSON.stringify({
    node: process.version,
    players,
    movers,
    pulses,
    results,
  }),
);
