import { subscribe } from 'node:diagnostics_channel';
import { crowdPressure } from '../../apps/server/src/net/crowd-policy.js';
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
    pending = 0,
    crowded = 0;
  for (const s of peers ?? []) {
    if (s._closed) continue;
    bytes += (Number(s.ws?.bufferedAmount) || 0) + (s._nodeUOJsonReliableBytes ?? 0);
    pending += s._nodeUOPendingAcks?.size ?? 0;
    if (crowdPressure(s) >= 0) crowded++;
  }
  const pos = positionBacklogMetrics(peers);
  return {
    bytes,
    pending,
    positions: pos.pending,
    crowded,
    distantStaged: pos.distantStaged ?? 0,
    distantCombined: pos.distantCombined ?? 0,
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

// Capture bounded samples only for a spectator patrol. Keep the aggregate
// watchdog unchanged, and exclude startup, relog and changed script mixes
// from the equal-call comparison.
const watchdog = runtimeGovernor.watchdog;
const record = watchdog.record;
const patrol = new Map();
process.on('message', message => {
  if (message?.type !== 'measure-patrol') return;
  if (!message.enabled) {
    watchdog.record = record;
    process.send?.({ type: 'patrol-costs', costs: Object.fromEntries(patrol) });
    return;
  }
  patrol.clear();
  watchdog.record = function(name, ms) {
    record.call(this, name, ms);
    if (name !== 'ai' && !name?.startsWith('script:')) return;
    const label = name === 'ai' ? 'ai' : 'script:' + name.slice(7).split(/[\\/]/).at(-1);
    const samples = patrol.get(label) ?? [];
    if (!samples.length) patrol.set(label, samples);
    if (samples.length < 2400) samples.push(ms);
  };
});

let counter;

// Capture the last per-process counts before each graceful shutdown.
// Keep only script basenames and kinds, never a deployment's full paths.
process.on('message', (message) => {
  if (message?.type === 'baseline') {
    // A real provisioner wanders beyond the three-tile trade range.
    // Keep this one at the counter for the endurance run. Its AI still
    // receives ticks, greets customers, restocks and processes speech.
    const ctx = peers?.values().next().value?.ctx;
    const merchant = ctx?.world.mobiles.get(message.vendorSerial);
    const binding = ctx?.ai.bindings.get(message.vendorSerial);
    if (merchant?.vendorKind !== 'provisioner' || binding?.behavior !== 'vendor')
      throw Error('Expected the provisioner from the opening purchase');
    binding.state.nextStepAt = Number.MAX_SAFE_INTEGER;
    counter = { merchant, x: merchant.x, y: merchant.y };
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
  if (counter && (counter.merchant.x !== counter.x || counter.merchant.y !== counter.y))
    throw Error('Provisioner left the endurance counter');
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
