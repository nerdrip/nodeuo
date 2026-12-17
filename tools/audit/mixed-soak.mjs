import assert from 'node:assert/strict';
import { capacityFaults, queueTrends } from './mixed-patrol.mjs';

const MiB = 1048576;

export function soakLimits(values) {
  const limits = {
    p95: Number(values.p95 ?? 100),
    rssMiB: Number(values['rss-mib'] ?? 512),
    retainedMiB: Number(values['retained-mib'] ?? 32),
  };
  for (const [key, value] of Object.entries(limits)) {
    assert.ok(Number.isFinite(value) && value > 0, 'Use a positive ' + key + ' budget');
  }
  return limits;
}

// Each transport has an independent stream of acknowledged moves. Track
// offsets instead of copying accumulated measurements every five minutes.
export function soakMonitor(metrics, stats, baseline, limits, emit) {
  const offsets = Object.fromEntries(Object.entries(metrics).map(([k, t]) => [k, t.move.length]));
  const windows = [];
  let current = [];
  let saveOffset = 0;
  function flush(saves) {
    if (!current.length) return;
    const movement = {};
    for (const [kind, { move }] of Object.entries(metrics)) {
      movement[kind] = stats(move.slice(offsets[kind]));
      offsets[kind] = move.length;
    }
    const row = {
      window: windows.length + 1,
      samples: current.length,
      durationMs: current.at(-1).at - current[0].at,
      saves: saves - saveOffset,
      movement,
      heapFloorMiB: Math.min(...current.map(s => s.heapUsedBytes)) / MiB,
      peakMiB: Math.max(...current.map(s => s.rssBytes)) / MiB,
      queues: queueTrends(current),
    };
    windows.push(row);
    current = [];
    saveOffset = saves;
    emit(row);
  }
  return {
    report: { limits, baseline, windows },
    sample(row, saves) {
      current.push(row);
      if (current.length === 300) flush(saves);
    },
    end(saves) { flush(saves); },
  };
}

export function assessSoak({ soak, stage, retainedHeap, scenario }) {
  const { baseline, limits, windows } = soak;
  const reasons = capacityFaults(stage, limits.p95, true, limits);
  // Both GCs run in the same shard with the original peers connected.
  // Do not compare the restarted process with a warmed-up server.
  const retainedMiB = (retainedHeap[0]?.after - baseline) / MiB;
  if (!Number.isFinite(retainedMiB) || retainedMiB > limits.retainedMiB) reasons.push('retained heap growth');
  const samples = windows.reduce((n, w) => n + w.samples, 0);
  if (samples < scenario.seconds * 0.8) reasons.push('telemetry gaps');
  // Account for interval alignment and the last in-flight write.
  if (stage.saves < Math.max(1, Math.floor(scenario.seconds / 30) - 1)) reasons.push('missing interval saves');
  for (const w of windows) {
    if (w.samples < 30) continue;
    const fault = (what) => reasons.push('window ' + w.window + ': ' + what);
    if (w.durationMs >= 60000 && !w.saves) fault('no save');
    for (const [kind, row] of Object.entries(w.movement)) {
      if (!row.count || row.p95 > limits.p95) fault(kind + ' movement');
    }
    for (const [key, trend] of Object.entries(w.queues)) {
      if (!trend || ![trend.first, trend.middle, trend.last].every(Number.isFinite)) fault(key + ' unavailable');
      else if (trend.growing) fault(key + ' backlog');
    }
  }
  return { retainedMiB, reasons };
}
