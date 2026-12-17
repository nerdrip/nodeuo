import { subscribe } from 'node:diagnostics_channel';
import { positionBacklogMetrics } from '../../apps/server/src/net/position-backlog.js';
import { loginSnapshot } from '../../apps/server/src/net/login-phases.js';
import { runtimeAdmission } from '../../apps/server/src/systems/load-shedding.js';
import { runtimeGovernor } from '../../apps/server/src/systems/runtime-governor.js';

let peers;
subscribe('nodeuo.net.peer-opened', (connections) => {
  peers = connections;
});

function pressure() {
  let bytes = 0,
    pending = 0;
  for (const s of peers ?? []) {
    if (s._closed) continue;
    bytes += (Number(s.ws?.bufferedAmount) || 0) + (s._nodeUOJsonReliableBytes ?? 0);
    pending += s._nodeUOPendingAcks?.size ?? 0;
  }
  const pos = positionBacklogMetrics(peers);
  return {
    bytes,
    pending,
    positions: pos.pending,
    evictions: pos.evictions,
    oldestMs: pos.oldestMs,
    work: runtimeGovernor.visibility.size + runtimeGovernor.background.size,
    aiCalls: runtimeGovernor.watchdog.phases.get('ai')?.calls ?? 0,
    aiTotalMs: runtimeGovernor.watchdog.phases.get('ai')?.totalMs ?? 0,
  };
}

let fixture;
if (process.env.NODEUO_AUDIT_SLOW === '1' && process.send) {
  process.on('message', async (message) => {
    if (message?.type !== 'fixture') return;
    try {
      fixture ??= (await import('./mixed-slow-fixture.mjs')).slowFixture(peers);
      process.send({ type: 'fixture-result', value: await fixture(message) });
    } catch (error) {
      process.send({ type: 'fixture-result', error: error.message });
    }
  });
}

// Capture the last per-process counts before each graceful shutdown.
// Keep only script basenames and kinds, never a deployment's full paths.
process.on('message', (message) => {
  if (message?.type === 'baseline') {
    // Outside timed patrol, after login and setup, with all peers connected.
    globalThis.gc();
    process.send?.({ type: 'baseline', bytes: process.memoryUsage().heapUsed });
    return;
  }
  if (message?.type === 'entry') {
    const first = peers?.values().next().value;
    process.send?.({
      type: 'entry',
      value: {
        connections: peers?.size ?? 0,
        negotiated: [...(peers ?? [])].filter((p) => p.nodeUOJsonTransport && p.nodeUOProtocol).length,
        admission: runtimeAdmission.snapshot(),
        auth: first?.ctx.accounts?.loginWork?.snapshot(),
        phases: loginSnapshot(peers),
      },
    });
    return;
  }
  if (message?.type !== 'costs') return;
  const rows = [];
  for (const { name, calls, totalMs, maxMs } of runtimeGovernor.watchdog.phases.values()) {
    if (name !== 'ai' && !name.startsWith('script:')) continue;
    const label = name === 'ai' ? 'ai' : 'script:' + name.slice(7).split(/[\\/]/).at(-1);
    rows.push({ label, calls, totalMs, maxMs });
  }
  // The last measured movement has completed. Collect outside the timed phase
  // with the same peers connected in both builds.
  const before = process.memoryUsage().heapUsed;
  globalThis.gc?.();
  const after = process.memoryUsage().heapUsed;
  process.send?.({ type: 'costs', rows, heap: { before, after }, pressure: pressure() });
});

// Loaded with --import in the isolated benchmark child. Existing profiler channel,
// no administrative HTTP route or sampling timer in a production server.
subscribe('nodeuo.runtime.sample', (sample) => {
  process.send?.({ type: 'telemetry', sample: { ...sample, ...pressure() } });
});
