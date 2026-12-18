import assert from 'node:assert/strict';
import { patrol } from './mixed-patrol.mjs';
import { waitFor } from './mixed-shard-clients.mjs';

// Measure from issuing a real walk or turn to another client's decoded
// NodeUO position. Use one process clock. No server or rendering timestamp.
export async function spectatorPatrol(clients, rounds, metrics, samples, stats) {
  const viewer = clients[2];
  const walkers = clients.filter(client => client !== viewer);
  await viewer.teleport({ ...viewer.spawn, x: viewer.spawn.x + 12 });
  const expected = new Map();
  const waits = [];
  const superseded = new Map();
  try {
    for (const actor of walkers) {
      actor.onMoveIssued = (direction, round) => {
        const pending = expected.get(actor.identity.serial);
        if (pending) superseded.set(pending.round, (superseded.get(pending.round) ?? 0) + 1);
        const step = direction === actor.facing ? (direction === 2 ? 1 : -1) : 0;
        expected.set(actor.identity.serial, {
          x: actor.x + step, y: actor.spawn.y, direction, round, at: performance.now(),
        });
      };
    }
    viewer.observeWorld = row => {
      const next = expected.get(row.serial);
      const pos = row.components?.position;
      if (!next || !pos || next.x !== pos.x || next.y !== pos.y || next.direction !== (pos.direction & 7)) return;
      waits.push(performance.now() - next.at);
      expected.delete(row.serial);
    };
    // The local ws adapter exposes the TCP payload counter. Take both
    // readings after setup and before the return teleport, including
    // framing, negotiated compression and other spectator traffic.
    await viewer.ping();
    const socket = viewer.client.ws._socket;
    const before = socket.bytesRead;
    const stage = await patrol(walkers, rounds, metrics, samples, stats);
    await waitFor(() => !expected.size, 'spectator final positions', 3000);
    await viewer.ping();
    stage.spectator = { ...stats(waits), receivedBytes: socket.bytesRead - before };
    if (superseded.size) console.error('Superseded moves by round', [...superseded].slice(0, 20),
      { movement: stage.p95Ms, spectator: stage.spectator, lag: stage.lagMs, oldest: stage.oldestMs });
    assert.equal(superseded.size, 0, 'next step issued before the preceding step reached the spectator');
    assert.equal(waits.length, stage.completed, 'lost spectator positions');
    return stage;
  } finally {
    for (const actor of walkers) delete actor.onMoveIssued;
    delete viewer.observeWorld;
    await viewer.teleport(viewer.spawn);
  }
}

// node tools/audit/enhanced-2d-browser.mjs --transitions
export async function transitionPatrol(page, report) {
  const { transitionLink } = await import('./mixed-transition-link.mjs');
  const { receiveTransitions } = await import('./mixed-transition-browser.mjs');
  const stages = [23, 24, 63, 64].map(count => ({ count }));
  stages.push({ count: 64, combat: true }, { count: 64, busy: true },
    { count: 64, block: true }, { count: 64 }, { count: 63 }, { count: 24 }, { count: 23 });
  report.transitions = [];
  for (const jitter of [false, true]) for (const enhanced of [false, true]) {
    const link = await transitionLink(enhanced, stages);
    try {
      const samples = await page.evaluate(receiveTransitions, { ...link.options, jitter });
      link.verify();
      const summary = key => {
        const times = samples.map(s => s[key]).sort((a, b) => a - b);
        const at = p => Number(times[Math.ceil(p * times.length) - 1].toFixed(2));
        return { p95: at(0.95), p99: at(0.99), max: at(1) };
      };
      const delays = samples.filter(s => s.priority && s.frame > s.deadlineFrame);
      const result = {
        enhanced, jitter, count: samples.length, ack: summary('ack'), receipt: summary('receipt'),
        frame: summary('frame'), deadline: summary('deadline'), priority: samples.filter(s => s.priority).length, delays: delays.length,
      };
      console.log('Transitions', result);
      report.transitions.push({ ...result, samples });
      assert.equal(samples.length, stages.length * 4);
    } finally { await link.close(); }
  }
  for (const result of report.transitions) assert.equal(result.delays, 0, 'priority delay');
}
