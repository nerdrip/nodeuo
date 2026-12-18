import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  startEntry,
  entryReceived,
  entrySent,
  entryClosed,
  entryNegotiated,
  loginSnapshot,
  RecentDurations,
} from '../src/net/login-phases.js';
import { LoginWork } from '../src/net/login-work.js';
import { Participant } from '../../../tools/audit/mixed-shard-clients.mjs';
import { driverClock, summarizeEntry } from '../../../tools/audit/mixed-entry.mjs';

vi.mock('node:timers/promises', () => ({
  setTimeout: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
}));
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});
function open(connections, transport = 'tcp', admitted = true) {
  const s = {
    ctx: { connections },
    transportKind: transport,
    nodeUOJsonTransport: transport === 'nodeuo',
    _admissionAcquired: admitted,
    remoteAddress: 'private',
    accountName: 'private',
  };
  connections.add(s);
  startEntry(s, 0);
  return s;
}
describe('login queue settings', () => {
  it('only reads the bounded queue capacity when the shard constructs it', () => {
    vi.stubEnv('UO_LOGIN_MAX_WAITING', undefined);
    const original = new LoginWork();
    expect(original.snapshot()).toMatchObject({ concurrency: 2, maxWaiting: 64 });
    for (const limit of [0, 32, 48, 128]) {
      vi.stubEnv('UO_LOGIN_MAX_WAITING', String(limit));
      expect(new LoginWork().snapshot()).toMatchObject({ concurrency: 2, maxWaiting: limit });
    }
    expect(original.maxWaiting).toBe(64);
  });
  it('absorbs a full 48-player wave without increasing concurrency and still bounds the queue', async () => {
    vi.stubEnv('UO_LOGIN_MAX_WAITING', undefined);
    const queue = new LoginWork();
    const gate = Promise.withResolvers();
    const order = [];
    const submit = i => queue.run(() => { order.push(i); return gate.promise; });
    const wave = Array.from({ length: 48 }, (_, i) => submit(i));
    expect(queue.snapshot()).toMatchObject({ active: 2, waiting: 46, rejected: 0 });
    const remaining = Array.from({ length: 18 }, (_, i) => submit(48 + i));
    expect(await submit(66)).toEqual({ ok: false, reason: 'busy' });
    gate.resolve();
    await Promise.all([...wave, ...remaining]);
    expect(order).toEqual(Array.from({ length: 66 }, (_, i) => i));
    expect(queue.snapshot()).toMatchObject({ active: 0, waiting: 0, peakActive: 2, completed: 66 });
  });

  it('rejects invalid startup values rather than changing admission policy', () => {
    for (const value of ['', ' ', '-1', '129', '0x10', '1e2', '2.5', 'Infinity', '12x']) {
      vi.stubEnv('UO_LOGIN_MAX_WAITING', value);
      expect(() => new LoginWork()).toThrow(/UO_LOGIN_MAX_WAITING/);
    }
  });
  it('accepts two concurrent jobs but refuses waiting work at zero', async () => {
    vi.stubEnv('UO_LOGIN_MAX_WAITING', '0');
    const queue = new LoginWork();
    const gate = Promise.withResolvers();
    const jobs = [queue.run(() => gate.promise), queue.run(() => gate.promise)];
    expect(await queue.run(() => true)).toEqual({ ok: false, reason: 'busy' });
    expect(queue.snapshot()).toMatchObject({ waiting: 0, active: 2, rejected: 1 });
    gate.resolve();
    await Promise.all(jobs);
  });
});

describe('login phase diagnostics', () => {
  it('does not count the TCP relay socket as a failed game login', () => {
    const connections = new Set();
    const login = open(connections);
    entryReceived(login, 0x80, 5);
    expect(loginSnapshot(connections, 50).active.account).toEqual({ waiting: 1, oldestMs: 45 });
    entrySent(login, 0xa8, 60);
    entryReceived(login, 0xa0, 65);
    entrySent(login, 0x8c, 67);
    entryClosed(login);
    entryClosed(login);
    const game = open(connections);
    entryReceived(game, 0x91, 2);
    entrySent(game, 0xa9, 5);
    entryReceived(game, 0x5d, 10);
    entrySent(game, 0x1b, 15);
    entrySent(game, 0x55, 28);
    entryClosed(game);
    const report = loginSnapshot(connections);
    expect(report.active).toEqual({});
    expect(report.channels.tcp).toMatchObject({
      relayed: 1,
      abandoned: 0,
      ready: 1,
      timings: { account: { p95: 55 }, world: { p95: 13 } },
    });
    expect(JSON.stringify(report)).not.toContain('private');
    expect(loginSnapshot(new Set()).channels.tcp.ready).toBe(0);
  });
  it('separates refusals, early close, and world offers from character selection', () => {
    const peers = new Set();
    open(peers, 'ws', false);
    const s = open(peers, 'ws');
    entrySent(s, 0x82, 20);
    entryClosed(s);
    entryClosed(open(peers, 'ws'));
    const node = open(peers, 'nodeuo');
    entryNegotiated(node, { phase: 'character-selection', sentAt: 5 }, true, 7);
    entryNegotiated(node, { phase: 'world', sentAt: 8 }, true, 18);
    entryNegotiated(node, { phase: 'world', sentAt: 56 }, false, 99);
    const { channels } = loginSnapshot(peers);
    expect(channels.ws).toMatchObject({ blocked: 1, rejected: 1, abandoned: 1 });
    expect(channels.nodeuo).toMatchObject({ expired: 1, timings: { negotiation: { samples: 1, p95: 10 } } });
  });
  it('bounds durations and measures queue and work separately', async () => {
    const samples = new RecentDurations();
    for (let i = 0; i < 512; i++) samples.add(i);
    expect(samples.snapshot()).toEqual({ samples: 256, p95: 499 });
    vi.useFakeTimers();
    const queue = new LoginWork({ concurrency: 1, maxWaiting: 1 });
    let complete;
    const first = queue.run(() => new Promise((r) => (complete = r)));
    const second = queue.run(() => true);
    await vi.advanceTimersByTimeAsync(60);
    expect(queue.snapshot()).toMatchObject({ active: 1, waiting: 1, oldestWaitMs: 60 });
    complete(true);
    await Promise.all([first, second]);
    expect(queue.snapshot()).toMatchObject({
      queue: { p95: 60 },
      service: { p95: 60 },
      completed: 2,
      waiting: 0,
    });
  });
  it('keeps an on-time packet across a late poll without extending the deadline', async () => {
    vi.useFakeTimers();
    const actor = new Participant({ transport: 'tcp' }, {});
    const onTime = actor.take(0xa8);
    // Synchronous advancement keeps the polling continuation suspended.
    vi.advanceTimersByTime(30);
    actor.received.set(0xa8, { at: performance.now() });
    vi.advanceTimersByTime(16000);
    expect((await onTime).at).toBe(30);
    actor.received.set(0xa8, { at: performance.now() + 15001 });
    const late = expect(actor.take(0xa8)).rejects.toThrow('Timed out');
    await vi.advanceTimersByTimeAsync(15010);
    await late;
  });
  it('separates a synchronous transport stall from a late poll on a connected peer', async () => {
    const actor = new Participant({ transport: 'ws' }, {});
    let now = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    const stop = driverClock();
    actor.openWeb = async () => {
      now += 10004;
      throw new Error('test connection failure');
    };
    await expect(actor.enter({}, false)).rejects.toThrow('test connection failure');
    expect(actor.entry.ms.launch).toBe(10004);
    expect(actor.entry.failure.phase).toBe('open');
    expect(stop()).toMatchObject({ over100Ms: 1, maxLagMs: 9984, worst: { wallMs: 10004 } });
  });
  it('classifies a failed enhanced upgrade during open, before account login', async () => {
    const actor = new Participant({ transport: 'nodeuo' }, {});
    actor.openWeb = async () => {
      actor.client = { state: 'open', nodeUOJsonTransport: false };
      actor.send = vi.fn();
    };
    await expect(actor.enter({}, false)).rejects.toThrow('Missing NodeUO WebSocket upgrade');
    expect(actor.send).not.toHaveBeenCalled();
    expect(actor.entry.failure).toMatchObject({ phase: 'open', type: 'upgrade-missing' });
  });
  it('reports a closed WebSocket before 0xA8 with a safe error category', async () => {
    const actor = new Participant({ transport: 'ws', username: 'private' }, {});
    actor.openWeb = async () => {
      actor.send = () => {};
      actor.closeCode = 1013;
    };
    await expect(actor.enter({}, false)).rejects.toThrow('1013');
    const summary = summarizeEntry([actor], 'create', (a) => a.length);
    expect(summary.transports.ws.errors[0]).toMatchObject({
      type: 'service-busy',
      phase: 'account0xA8',
      closeCode: 1013,
    });
    expect(JSON.stringify(summary)).not.toContain('private');
  });
});
