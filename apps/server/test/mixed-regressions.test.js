import { describe, expect, it } from 'vitest';
import { compareMixed, compareSeries, matchedPatrolCosts } from '../../../tools/audit/mixed-regressions.mjs';

function run() {
  const byTransportMs = Object.fromEntries(
    ['tcp', 'ws', 'nodeuo'].map((mode) => [
      mode,
      Object.fromEntries(
        ['create', 'reconnect', 'ping', 'move', 'status', 'skills'].map((name) => [
          name,
          { count: 20, p95: 8 },
        ]),
      ),
    ]),
  );
  const profile = { calls: 25, maxMs: 2, meanMs: 1 };
  return {
    schema: 2,
    ok: true,
    clients: 9,
    rounds: 55,
    scenario: { mode: 'siege', groups: 3, waves: 2, rounds: 12, save: true },
    runtime: { node: 'v24', platform: 'win32', arch: 'x64', release: '1' },
    inventoryItems: 100,
    rejected: 0,
    worldAcks: 50,
    worldDeltas: 25,
    autosaves: 1,
    checks: { inventory: true, positions: true, movement: true, encounters: true, relog: true },
    encounters: {
      spell: { damage: 6 },
      bossSwingMs: 515,
      purchases: [{}, {}, {}],
      pvpSwingsMs: [510, 520, 530],
    },
    waves: [
      { count: 3, durationMs: 120 },
      { count: 3, durationMs: 122 },
    ],
    phasesMs: {
      total: 34000,
      startup: 2300,
      login: 2000,
      encounters: 2900,
      firstShutdown: 200,
      restart: 2300,
      secondShutdown: 250,
    },
    profiler: {
      rssBytes: { max: 300 * 1048576, p50: 260 * 1048576 },
      heapUsedBytes: { max: 100 * 1048576, p50: 75 * 1048576 },
    },
    walkingIntervals: { count: 15, p95: 28 },
    byTransportMs,
    ai: profile,
    scripts: { ...profile, top: [{ label: 'script:magic.js:cast', calls: 10, totalMs: 2 }] },
  };
}

describe('local performance comparison', () => {
  it('compares identical patrol call counts per script without weighing partial tails', () => {
    const input = callsMs => ({ stage: { callsMs } });
    const samples = matchedPatrolCosts([
      input({ ai: [1, 2, 50], a: [5, 6], b: [3], c: [10] }),
      input({ ai: [2, 4], a: [1], b: [3, 5] }),
    ]);
    expect(samples[0].ai).toEqual({ calls: 2, meanMs: 1.5 });
    expect(samples[1].ai).toEqual({ calls: 2, meanMs: 3 });
    expect(samples[0].scripts).toEqual({ calls: 2, meanMs: 4 });
    expect(samples[1].scripts).toEqual({ calls: 2, meanMs: 2 });
    expect(matchedPatrolCosts([run(), run()])).toBeUndefined();
  });
  it('reports the spectator latency and payload tradeoff only for complete patrols', () => {
    const before = run();
    Object.assign(before.scenario, { mode: 'capacity', spectator: true, waves: 0 });
    before.checks.spectator = true;
    before.encounters.voyage = { tiles: 2 };
    before.waves = [];
    const completed = before.rounds * (before.clients - 1);
    before.stage = { completed, missed: 0, shops: 4,
      spectator: { count: completed, p95: 35, p99: 47, receivedBytes: 275000 } };
    const after = structuredClone(before);
    after.stage.spectator.p95 = 64;
    after.stage.spectator.receivedBytes = 115000;
    const comparison = compareMixed(before, after);
    expect(comparison.failures).toEqual([]);
    expect(comparison.regressions).toEqual(['spectator.p95']);
    expect(comparison.rows.find(row => row.name === 'spectator.received').delta).toBe(-160000);
    after.stage.spectator.count--;
    expect(compareMixed(before, after).failures.join(' ')).toContain('incomplete spectator delivery');
  });
  it('refuses to flag speed changes for different counts of issued operations', () => {
    for (const mismatch of [
      (r) => r.rounds++,
      (r) => r.autosaves++,
      (r) => r.byTransportMs.tcp.move.count--,
    ]) {
      const after = run();
      mismatch(after);
      after.byTransportMs.ws.status.p95 = 900;
      const result = compareMixed(run(), after);
      expect(result.failures.join(' ')).toContain('Different workload');
      expect(result.rows).toEqual([]);
      expect(result.regressions).toEqual([]);
    }
  });
  it('uses the majority of matched repeats and distinguishes memory retained after GC', () => {
    const make = () => ({ ...run(), retainedHeap: [{ after: 50 * 1048576 }, { after: 45 * 1048576 }] });
    const base = [make(), make(), make()],
      next = [make(), make(), make()];
    next[0].scripts.top[0].totalMs = 100;
    next[1].scripts.top[0].totalMs = 6;
    next[0].retainedHeap[0].after *= 2;
    expect(compareSeries(base, next).regressions).toEqual([]);
    next[1].retainedHeap[0].after *= 1.5;
    const result = compareSeries(base, next);
    expect(result.regressions).toEqual(['postGC.heap']);
    expect(result.scripts[0].delta).toBeCloseTo(0.4);
    expect(result.rows.find((row) => row.name === 'postGC.heap')).toMatchObject({ after: 75, flags: 2 });
    expect(() => compareSeries(base, next.slice(1))).toThrow();
  });
  it('changes releases without mixing workloads or flagging timer noise', () => {
    const before = run(),
      after = run();
    after.runtime.release = '2';
    before.byTransportMs.tcp.move.p95 = 0.02;
    after.byTransportMs.tcp.move.p95 = 0.04;
    const result = compareMixed(before, after);
    expect(result.failures).toEqual([]);
    expect(result.regressions).toEqual([]);
  });
  it('attributes changes to a transport, heap, script and AI, with a configurable threshold', () => {
    const before = run(),
      after = run();
    after.byTransportMs.nodeuo.move.p95 = 12;
    after.profiler.heapUsedBytes.max *= 1.5;
    after.scripts.meanMs = 1.5;
    after.scripts.top[0].totalMs = 6;
    after.ai.maxMs = 5;
    const result = compareMixed(before, after);
    expect(result.regressions).toEqual(
      expect.arrayContaining(['nodeuo.move.p95', 'peak.heapUsedBytes', 'scripts.mean', 'ai.max']),
    );
    expect(result.scripts[0].delta).toBeCloseTo(0.4);
    expect(compareMixed(before, after, 60).regressions).toEqual(['ai.max']);
  });
  it('fails mismatched fixtures or missing evidence regardless of speed', () => {
    const before = run(),
      after = run();
    after.rejected = 1;
    after.scenario.groups = 4;
    after.checks.inventory = false;
    after.ai.calls = 0;
    delete after.byTransportMs.ws.status;
    const result = compareMixed(before, after, 1000);
    expect(result.failures.join(' ')).toMatch(/scenarios differ/);
    expect(result.failures.join(' ')).toMatch(/inventory/);
    expect(result.failures.join(' ')).toMatch(/rejected movement/);
    expect(result.failures.join(' ')).toMatch(/ai.mean/);
    expect(result.failures.join(' ')).toMatch(/ws.status/);
  });
});
