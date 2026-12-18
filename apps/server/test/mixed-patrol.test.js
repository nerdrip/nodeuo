import { afterEach, describe, it, vi, expect } from 'vitest';
import {
  capacityFaults,
  eventPatrol,
  growth,
  patrol,
  voyageCount,
} from '../../../tools/audit/mixed-patrol.mjs';
import { matchesPositions } from '../../../tools/audit/mixed-slow.mjs';
import { Participant } from '../../../tools/audit/mixed-shard-clients.mjs';
import { assessSoak, soakLimits, soakMonitor } from '../../../tools/audit/mixed-soak.mjs';

vi.mock('node:timers/promises', () => ({
  setTimeout: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
}));
afterEach(() => vi.useRealTimers());

describe('independent patrol measurements', () => {
  it('keeps independent windows and compares retained heap in the original connected process', () => {
    const metrics = { tcp: { move: [110] }, ws: { move: [] }, nodeuo: { move: [] } };
    const stats = rows => ({ count: rows.length, p95: Math.max(...rows) });
    const emit = vi.fn(), MiB = 1048576;
    const monitor = soakMonitor(metrics, stats, 60 * MiB, soakLimits({}), emit);
    for (let i = 1; i <= 340; i++) {
      for (const t of Object.values(metrics)) t.move.push(10);
      monitor.sample({
        at: i * 1000, heapUsedBytes: 80 * MiB, rssBytes: 200 * MiB,
        bytes: 0, pending: 0, positions: 0, work: 0,
      }, Math.floor(i / 30));
    }
    monitor.end(11);
    expect(emit).toHaveBeenCalledTimes(2);
    const [first, last] = monitor.report.windows;
    expect(first).toMatchObject({ samples: 300, saves: 10, movement: { tcp: { count: 300, p95: 10 } } });
    expect(last).toMatchObject({ samples: 40, saves: 1, movement: { nodeuo: { count: 40, p95: 10 } } });
    const report = {
      soak: monitor.report,
      scenario: { seconds: 340 },
      stage: {
        p95Ms: 10, offered: 340, late: 0, samples: 340, aiCalls: 400, shops: 4, saves: 11,
        queued: first.queues, rssBytes: { max: 200 * MiB },
      },
      retainedHeap: [{ after: 67 * MiB }, { after: 105 * MiB }],
    };
    expect(assessSoak(report)).toEqual({ retainedMiB: 7, reasons: [] });
    last.queues.pending.growing = true;
    last.movement.ws.p95 = 110;
    report.retainedHeap[0].after = 100 * MiB;
    report.stage.saves = 1;
    report.scenario.seconds = 600;
    expect(assessSoak(report).reasons).toEqual([
      'retained heap growth', 'telemetry gaps', 'missing interval saves',
      'window 2: ws movement', 'window 2: pending backlog',
    ]);
    expect(() => soakLimits({ 'rss-mib': 'NaN' })).toThrow(/positive/);
    expect(() => soakLimits({ 'retained-mib': '0' })).toThrow(/positive/);
  });
  it('uses the existing on-time margin for a cooldown without shifting subsequent slots', async () => {
    vi.useFakeTimers();
    const times = [];
    const metrics = { ws: { move: [] } };
    const client = {
      identity: { transport: 'ws' },
      async step(round) {
        times.push(performance.now());
        if (!round) await new Promise(resolve => setTimeout(resolve, 610));
        metrics.ws.move.push(1);
      },
    };
    const result = patrol([client], 4, metrics, [], rows => ({ count: rows.length, p95: 1 }));
    await vi.advanceTimersByTimeAsync(2000);
    expect(await result).toMatchObject({ offered: 4, completed: 4, missed: 0, late: 1 });
    expect(times).toEqual([0, 611, 1021, 1500]);
  });
  it('does not pause a healthy peer or send catch-up bursts after an overrun', async () => {
    vi.useFakeTimers();
    const times = [[], []];
    const metrics = { tcp: { move: [] }, ws: { move: [] } };
    const clients = ['tcp', 'ws'].map((transport, i) => ({
      identity: { transport },
      step: async (round) => {
        times[i].push(performance.now());
        if (i === 1 && round === 0) await new Promise((r) => setTimeout(r, 850));
        metrics[transport].move.push(2);
      },
      browse: async () => {},
    }));
    const result = patrol(clients, 4, metrics, [], (a) => ({ count: a.length, p95: 2 }));
    await vi.advanceTimersByTimeAsync(2300);
    expect(await result).toMatchObject({ offered: 8, completed: 7, missed: 1 });
    expect(times[0]).toEqual([0, 500, 1000, 1500]);
    // The second send is late. Its immediate successor would arrive
    // inside the walking cooldown, so that slot must be skipped.
    expect(times[1][0]).toBe(250);
    expect(times[1][1]).toBeGreaterThanOrEqual(1100);
    expect(times[1][1]).toBeLessThan(1250);
    expect(times[1][2]).toBe(1750);
  });
  it('reuses one hull and overlaps combat and return legs with the independent patrol', async () => {
    vi.useFakeTimers();
    expect([10, 39, 40, 69, 70].map(voyageCount)).toEqual([1, 1, 2, 2, 3]);
    const operations = [];
    const staff = {
      spawn: { x: 1400, y: 1700 },
      teleport: async ({ y }) => operations.push(y),
      command: async (name) => operations.push(name),
    };
    const encounters = {};
    const job = eventPatrol(staff, 70, encounters, async () => ({ fightAt: performance.now() }));
    await vi.advanceTimersByTimeAsync(65000);
    await job;
    expect(encounters.fightAt).toBe(1000);
    expect(encounters.legs.map((row) => row.direction)).toEqual(['N', 'S', 'N']);
    expect(operations.filter((x) => x === '[boat spawn small')).toHaveLength(1);
    expect(operations.filter(Number.isFinite)).toEqual([3000, 1700, 2998, 1700, 3000, 1700]);
  });
  it('separates sustained pressure from a single short spike', () => {
    const rising = growth(
      [0, 0, 1, 1, 3, 3].map((n) => ({ n })),
      'n',
    );
    expect(rising.growing).toBe(true);
    expect(
      growth(
        [0, 0, 20, 20, 0, 0].map((n) => ({ n })),
        'n',
      ).growing,
    ).toBe(false);
    const ok = { p95Ms: 35, offered: 30, late: 1, samples: 10, aiCalls: 4, shops: 3, saves: 1, queued: {} };
    expect(capacityFaults(ok, 100, true)).toEqual([]);
    const profile = { ...ok, rssBytes: { max: 300 * 1048576 }, aiMeanMs: 4 };
    expect(capacityFaults(profile, 100, true, { rssMiB: 300, aiMs: 4 })).toEqual([]);
    expect(capacityFaults(profile, 100, true, { rssMiB: 200, aiMs: 2 })).toEqual(['RSS peak', 'AI mean']);
    expect(capacityFaults({ ...ok, queued: { positions: rising }, saves: 0, p95Ms: 101 }, 100, true)).toEqual(
      ['movement p95', 'no save during patrol', 'positions backlog'],
    );
  });
  it('compares z, facet, coordinates and identity after a slow receiver recovers', () => {
    const view = { positions: new Map([[20, { x: 2, y: 4, z: 1, map: 0 }]]) };
    expect(matchesPositions(view, [[20, 2, 4, 1, 0]])).toBe(true);
    for (let i = 0; i < 5; i++) {
      const row = [20, 2, 4, 1, 0];
      row[i]++;
      expect(matchesPositions(view, [row])).toBe(false);
    }
  });
  it('identifies a missing spell cursor separately from an interrupted cast', async () => {
    vi.useFakeTimers();
    const client = new Participant({ transport: 'nodeuo' }, {});
    client.send = () => {};
    const trace = {};
    const timeout = expect(client.magicArrow(2, trace)).rejects.toThrow(/target cursor 0x6C/);
    await vi.advanceTimersByTimeAsync(15100);
    await timeout;
    expect(trace).toMatchObject({ phase: 'cursor', notices: [] });
    expect(trace.elapsedMs).toBeGreaterThanOrEqual(15000);
  });
  it('reports spell interruption without waiting for a missing cursor', async () => {
    const client = new Participant({ transport: 'nodeuo' }, {});
    client.send = () => client.lines.push('Your spell was disrupted.');
    const trace = {};
    await expect(client.magicArrow(2, trace)).rejects.toThrow(/interrupted/);
    expect(trace).toMatchObject({ phase: 'interrupted', notices: ['Your spell was disrupted.'] });
  });
});
