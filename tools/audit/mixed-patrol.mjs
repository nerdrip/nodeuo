import assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';

export const stepMs = 500;
const cooldownMs = 410;
const onTimeMs = 50;

export async function voyage(staff, leg = 0) {
  const at = performance.now();
  // Open sea on the standard Trammel map. Actual UO commands and replies,
  // including movement validated by the hull collision resolver.
  const north = leg % 2 === 0;
  await staff.teleport({ x: 2000, y: north ? 3000 : 2998, z: -5 });
  if (leg === 0) await staff.command('[boat spawn small', /ship takes form/);
  await staff.command('[boat board', /climb aboard/);
  if (leg > 0) {
    await staff.command('[boat right', /rowboat now faces/);
    await staff.command('[boat right', /rowboat now faces/);
  }
  await staff.command('[boat anchor raise', /Anchor raised/);
  await staff.command('[boat forward 2', north ? /sails 2 tiles N/ : /sails 2 tiles S/);
  await staff.command('[boat anchor drop', /Anchor dropped/);
  await staff.teleport(staff.spawn);
  return { tiles: 2, direction: north ? 'N' : 'S', ms: performance.now() - at };
}

// One actor has a different role for the whole measurement. Keep the
// number of movement slots exact and avoid attributing voyages to stalls.
export function voyageCount(seconds) {
  return 1 + Math.floor((seconds - 10) / 30);
}

export async function eventPatrol(staff, seconds, encounters, fight, signal) {
  const started = performance.now();
  await sleep(1000, undefined, { signal });
  Object.assign(encounters, await fight());
  const legs = (encounters.legs = []);
  for (let i = 0; i < voyageCount(seconds); i++) {
    await sleep(Math.max(0, started + 4000 + i * 30000 - performance.now()), undefined, { signal });
    const leg = await voyage(staff, i);
    legs.push(leg);
    if (!i) encounters.voyage = leg;
  }
  encounters.eventDurationMs = performance.now() - started;
  assert.ok(encounters.eventDurationMs <= seconds * 1000, 'event actor overran patrol');
}

export function growth(samples, key, tolerance = 0) {
  if (samples.length < 6) return null;
  const n = Math.floor(samples.length / 3);
  const average = (part) => part.reduce((total, row) => total + row[key], 0) / part.length;
  const first = average(samples.slice(0, n)),
    middle = average(samples.slice(n, 2 * n)),
    last = average(samples.slice(-n));
  return { first, middle, last, growing: middle > first && last > middle && last - first > tolerance };
}

export function queueTrends(readings) {
  const queued = {};
  for (const [key, floor] of [
    ['bytes', 4096],
    ['positions', 0],
    ['pending', 2],
    ['work', 2],
  ]) {
    queued[key] = growth(readings, key, floor);
  }
  return queued;
}

// Each actor owns a timeline. A slow response on actor A must not pause
// the others or cause catch-up bursts of illegal movement on actor A.
export async function patrol(clients, roundCount, metrics, samples, stats, signal) {
  const started = performance.now(),
    at = Date.now();
  const offsets = clients.map((_, i) => Math.floor((stepMs * i) / clients.length));
  const statsOf = () => Object.fromEntries(Object.entries(metrics).map(([k, t]) => [k, t.move.length]));
  const before = statsOf();
  let missed = 0,
    late = 0,
    shops = 0;
  let cancelled = false;
  try {
    await Promise.all(
      clients.map(async (client, index) => {
        let lastSent = -Infinity;
        for (let round = 0; round < roundCount && !cancelled; round++) {
          const due = started + offsets[index] + round * stepMs;
          // A slightly late previous move can put the start of this slot
          // inside the walking cooldown. Use only its on-time margin.
          // Keep the original deadline, miss counters and independent clocks.
          const legal = lastSent + cooldownMs;
          const wake = legal <= due + onTimeMs ? Math.max(due, legal) : due;
          await sleep(Math.max(0, Math.ceil(wake - performance.now())));
          if (cancelled || signal?.aborted) return;
          const now = performance.now();
          if (now - due >= stepMs || now - lastSent < cooldownMs) {
            missed++;
            continue;
          }
          if (now - due > onTimeMs) late++;
          lastSent = now;
          await client.step(round);
          if (client.identity.transport === 'tcp' && round % 30 === index % 11) {
            await client.browse();
            shops++;
          }
        }
      }),
    );
  } finally {
    cancelled = true;
  }
  const readings = samples.filter((r) => r.at >= at);
  const movement = Object.fromEntries(
    Object.entries(metrics).map(([k, t]) => [k, stats(t.move.slice(before[k]))]),
  );
  const offered = roundCount * clients.length;
  const completed = Object.values(movement).reduce((n, t) => n + t.count, 0);
  assert.equal(completed + missed, offered, 'unexpected movement rejection');
  const summary = (key) => stats(readings.map((row) => row[key]));
  const difference = (key) => (readings.at(-1)?.[key] ?? 0) - (readings[0]?.[key] ?? 0);
  const aiCalls = difference('aiCalls');
  return {
    durationMs: performance.now() - started,
    walkers: clients.length,
    offered,
    completed,
    missed,
    late,
    shops,
    movement,
    p95Ms: Math.max(...Object.values(movement).map((row) => row.p95)),
    queued: queueTrends(readings),
    samples: readings.length,
    aiCalls,
    aiMeanMs: aiCalls > 0 ? difference('aiTotalMs') / aiCalls : null,
    heapBytes: summary('heapUsedBytes'),
    rssBytes: summary('rssBytes'),
    lagMs: summary('intervalP99Ms'),
    oldestMs: summary('oldestMs'),
    evictions: difference('evictions'),
    crowd: {
      viewers: summary('crowded'),
      staged: difference('distantStaged'),
      combined: difference('distantCombined'),
    },
  };
}

export function capacityFaults(stage, p95, requireSave, limits = {}) {
  const reasons = [];
  if (stage.p95Ms > p95) reasons.push('movement p95');
  if (limits.rssMiB && !(stage.rssBytes?.max <= limits.rssMiB * 1048576)) reasons.push('RSS peak');
  if (limits.aiMs && !(Number.isFinite(stage.aiMeanMs) && stage.aiMeanMs <= limits.aiMs))
    reasons.push('AI mean');
  if (stage.missed) reasons.push('missed slots');
  if (stage.late > stage.offered * 0.05) reasons.push('load generator lag');
  if (stage.samples < 6) reasons.push('insufficient samples');
  if (stage.aiCalls <= 0 || !stage.shops) reasons.push('missing activity');
  if (requireSave && !stage.saves) reasons.push('no save during patrol');
  if (stage.evictions) reasons.push('position evictions');
  for (const [key, row] of Object.entries(stage.queued)) if (row?.growing) reasons.push(key + ' backlog');
  return reasons;
}
