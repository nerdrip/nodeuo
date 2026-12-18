// node tools/audit/adaptive-crowd.mjs
// One established NodeUO viewer. RTT is a policy input, not a simulated
// network delay. Measure scheduling and actual JSON bytes before WS compression.
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { NetState, Stage } from '../../apps/server/src/net/net-state.js';
import { World } from '../../apps/server/src/world/world.js';
import { NODEUO_JSON_SUBPROTOCOL, NodeUOWorldField } from '../../packages/nodeuo-protocol/src/index.js';
import { mobileMoving } from '../../packages/protocol/src/index.js';

const start = 1_800_000_000_000;
const actorCount = 100;
const targetIndex = 87;

function virtualClock() {
  let now = start;
  const timers = new Set();
  return {
    now: () => now,
    once(name, delay, run) {
      assert.ok(delay > 0, name);
      const task = { at: now + Math.ceil(delay), run, cancel: () => timers.delete(task) };
      timers.add(task);
      return task;
    },
    advance(to) {
      for (;;) {
        let next;
        for (const t of timers) if (t.at <= to && (!next || t.at < next.at)) next = t;
        if (!next) break;
        next.cancel();
        now = next.at;
        next.run();
      }
      now = to;
    },
    get pending() { return timers.size; },
  };
}

function position({ x, y, z, map, direction }) {
  return { x, y, z, map, direction };
}

function latency(values) {
  values.sort((a, b) => a - b);
  return { rows: values.length, p95Ms: values[Math.ceil(values.length * 0.95) - 1], maxMs: values.at(-1) };
}

function replay(adaptiveCrowd, roundTripMs, hz, seconds, nearCount) {
  const scheduler = virtualClock();
  Date.now = scheduler.now;
  const world = new World();
  const spawn = (x, y) => world.createMobile({ map: 1, body: 400, x, y, z: 0 });
  const viewer = spawn(1000, 1000);
  // Interleave nearby movers with others at distances 9–18.
  // Each has two private tiles. The combat target stays in the outer ring.
  const actors = Array.from({ length: actorCount }, (_, i) => {
    const row = Math.floor(i / 10);
    const nearby = i % (actorCount / nearCount) === 0;
    const mob = nearby
      ? spawn(992 + 2 * (row % 5), 992 + Math.floor(row / 5))
      : spawn(990 + 2 * (i % 10), 1009 + row);
    return { mob, group: i === targetIndex ? 'target' : nearby ? 'near' : 'background' };
  });
  viewer.combatant = actors[targetIndex].mob.serial;
  const pending = new Map(), delivered = new Map();
  const waits = { near: [], target: [], background: [] };
  let frames = 0, bytes = 0;
  const ws = Object.assign(new EventEmitter(), {
    readyState: 1, bufferedAmount: 0,
    close() { assert.fail('Unexpected disconnect'); },
    send(text) {
      assert.equal(typeof text, 'string');
      const frame = JSON.parse(text);
      assert.equal(frame.feature, 'world.components');
      assert.equal(frame.payload.baseline, 1);
      assert.equal(frame.seq, ++frames);
      bytes += Buffer.byteLength(text);
      for (const { serial, revision, components } of frame.payload.entities) {
        const request = pending.get(serial);
        assert.ok(request, 'Unrequested or duplicate position ' + serial);
        assert.equal(revision, world.interest.revision(serial));
        assert.deepEqual(components, { position: position(world.mobiles.get(serial)) });
        waits[request.group].push(Date.now() - request.since);
        delivered.set(serial, { revision, position: components.position });
        pending.delete(serial);
      }
    },
  });
  const state = new NetState(ws, {
    id: 1, world, scheduler, config: { adaptiveCrowd },
    nodeUOTransportVersion: NODEUO_JSON_SUBPROTOCOL,
    // Fit each replay in the initial burst. The real token bucket uses
    // performance.now(), so its wall-clock refill must not affect the A/B.
    nodeUOSettings: { value: { network: { burstBytes: 4 * 1024 * 1024 } } },
  });
  viewer.client = state;
  Object.assign(state, {
    mobile: viewer, stage: Stage.InWorld, roundTripMs, updateRange: 18,
    nodeUOProtocol: { major: 2 },
    _visibleMobiles: new Set(actors.map(({ mob }) => mob.serial)),
    _nodeUOWorld: { ready: true, baseline: 1, sequence: 1, sent: 0 },
  });
  state.nodeUOFeatures.set('world.delta', 1);
  state.nodeUOFeatures.set('world.components', 1);
  state._nodeUOWorldKnown = new Set(state._visibleMobiles);

  const steps = seconds * hz;
  const inputs = steps * actors.length;
  for (let i = 0; i < inputs; i++) {
    scheduler.advance(start + Math.floor(i * 1000 / (actors.length * hz)));
    const { mob, group } = actors[i % actors.length];
    const east = Math.floor(i / actors.length) % 2 === 0;
    mob.x += east ? 1 : -1;
    mob.direction = east ? 2 : 6;
    world.sectors.moveMobile(mob);
    // Measure the oldest unsent change, even if newer input supersedes it.
    if (!pending.has(mob.serial)) pending.set(mob.serial, { group, since: Date.now() });
    assert.ok(state.sendEntityDelta(mob.serial, NodeUOWorldField.Position, mobileMoving(mob)));
  }
  scheduler.advance(start + seconds * 1000 + 1000);
  assert.equal(pending.size + scheduler.pending + state._nodeUOJsonDeferred.size, 0);
  const queue = state._nodeUOReplicationPending;
  assert.ok(!queue.active && !queue.evictions);
  const stats = state.nodeUOJsonStats;
  assert.equal(stats.dropped + stats.deferred + stats.expired + stats.rejected, 0);
  assert.equal(stats.framesSent, frames);
  assert.equal(stats.bytesSent, bytes);
  const rows = state._nodeUOWorld.sent;
  assert.equal(rows, waits.near.length + waits.target.length + waits.background.length);
  assert.equal(rows + queue.combined, inputs);
  assert.equal(waits.near.length, steps * nearCount);
  assert.equal(waits.target.length, steps);
  const near = latency(waits.near), target = latency(waits.target), background = latency(waits.background);
  assert.ok(near.maxMs <= 34 && target.maxMs <= 34);
  const windowMs = roundTripMs >= 500 ? 160 : roundTripMs >= 250 ? 120 : 60;
  assert.ok(background.maxMs <= 34 + (adaptiveCrowd ? windowMs : 0));
  if (!adaptiveCrowd || hz === 5) assert.equal(rows, inputs);
  const final = actors.map(({ mob }) => delivered.get(mob.serial));
  assert.deepEqual(final, actors.map(({ mob }) => ({
    revision: world.interest.revision(mob.serial), position: position(mob),
  })));
  return { final, metrics: { frames, bytes, rows, combined: inputs - rows, near, target, background } };
}

const realNow = Date.now;
try {
  const results = [];
  // At 5 Hz a few nearby movers can keep the normal 30 Hz cadence busy
  // on their own. Keep both distributions to expose that tradeoff.
  for (const [hz, seconds, nearCount] of [[5, 6, 2], [5, 6, 10], [20, 3, 10]]) {
    for (const rttMs of [0, 250, 500]) {
      const baseline = replay(false, rttMs, hz, seconds, nearCount);
      const adaptive = replay(true, rttMs, hz, seconds, nearCount);
      assert.deepEqual(adaptive.final, baseline.final);
      if (hz === 20) assert.ok(adaptive.metrics.bytes < baseline.metrics.bytes);
      results.push({
        hz, seconds, nearCount, rttMs, matchedFinalActors: adaptive.final.length,
        baseline: baseline.metrics, adaptive: adaptive.metrics,
      });
    }
  }
  console.log(JSON.stringify({ actors: actorCount, distantTargets: 1, wait: 'first unsent move to write', results }, null, 2));
} finally {
  Date.now = realNow;
}
