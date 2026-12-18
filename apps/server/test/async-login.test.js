import { afterEach, describe, expect, it, vi } from 'vitest';
import { EventEmitter, once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { AccountDB, verifyPassword } from '../src/net/accounts.js';
import { buildHandlers } from '../src/net/handlers.js';
import { NetState } from '../src/net/net-state.js';
import { startAdminServer } from '../src/admin/admin-server.js';
import { loadAccountsSync } from '../src/world/sqlite-store.js';

const dirs = [];
function fixture(options) {
  const dir = mkdtempSync(join(tmpdir(), 'nodeuo-login-'));
  dirs.push(dir);
  const db = new AccountDB(dir, options);
  db.load();
  return db;
}

afterEach(() => {
  vi.unstubAllEnvs();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
});

describe('bounded async authentication', () => {
  it('reserves the active slot and cancels queued signups on disconnect', async () => {
    const db = fixture({ concurrency: 1, maxWaiting: 1 });
    const gate = Promise.withResolvers();
    const busy = db.loginWork.run(() => gate.promise);
    let active = true;
    const queued = db.authenticateAsync('Alice', 'local', { autoCreate: true, isActive: () => active });
    expect(await db.authenticateAsync('Bob', 'local', { autoCreate: true })).toEqual({
      ok: false,
      reason: 'busy',
    });
    expect(db.loginWork.snapshot()).toMatchObject({ active: 1, waiting: 1, rejected: 1 });
    active = false;
    gate.resolve();
    await busy;
    expect(await queued).toMatchObject({ ok: false, reason: 'cancelled' });
    expect(db.accounts.size).toBe(0);
    expect(db.loginWork.snapshot()).toMatchObject({ active: 0, waiting: 0 });
  });

  it('releases a disconnected player’s waiting slot immediately and keeps both active jobs reserved', async () => {
    const db = fixture({ concurrency: 2, maxWaiting: 1 });
    const gate = Promise.withResolvers();
    const jobs = [db.loginWork.run(() => gate.promise), db.loginWork.run(() => gate.promise)];
    const socket = Object.assign(new EventEmitter(), { readyState: 1, send: vi.fn(), close: vi.fn() });
    const state = new NetState(socket, {
      config: { devAutoAccept: true }, accounts: db, world: { mobiles: new Map() },
    });
    const request = Buffer.alloc(62);
    request[0] = 0x80;
    request.write('CrowdUser', 1);
    request.write('test', 31);
    const queued = buildHandlers()[0x80](state, request);
    expect(db.loginWork.snapshot()).toMatchObject({ waiting: 1, active: 2 });
    state.close('cancel signup');
    expect(db.loginWork.snapshot()).toMatchObject({ waiting: 0, active: 2, cancelled: 1 });
    const replacement = db.authenticateAsync('CrowdUser', 'test', { autoCreate: true });
    expect(db.loginWork.snapshot().waiting).toBe(1);
    gate.resolve();
    await Promise.all([...jobs, queued]);
    expect(await replacement).toMatchObject({ ok: true });
    expect(socket.send).not.toHaveBeenCalled();
    expect(db.loginWork.snapshot()).toMatchObject({ completed: 3, rejected: 0, active: 0 });
  });

  it('keeps an in-flight job reserved and prevents a disconnected signup from committing', async () => {
    const db = fixture({ concurrency: 1, maxWaiting: 0 });
    const controller = new AbortController();
    const attempt = db.authenticateAsync('Leaving', 'test', { autoCreate: true, signal: controller.signal });
    controller.abort();
    expect(db.loginWork.snapshot().active).toBe(1);
    expect(await attempt).toEqual({ ok: false, reason: 'cancelled' });
    expect(db.accounts.size).toBe(0);
    expect(db.loginWork.snapshot().active).toBe(0);
  });

  it('registers once during a name collision and preserves the scrypt format', async () => {
    vi.stubEnv('UO_ADMINS', '');
    const db = fixture();
    const outcomes = await Promise.all(
      ['Ada', 'ada', 'Ben'].map((name) => db.authenticateAsync(name, 'local', { autoCreate: true })),
    );
    expect(outcomes.filter((r) => r.ok)).toHaveLength(2);
    const accounts = loadAccountsSync(db.saveDir);
    expect(accounts.filter((a) => a.accessLevel === 'Admin')).toHaveLength(1);
    expect(verifyPassword('local', db.accounts.get('ada').hash)).toBe(true);
    expect((await db.authenticateAsync('ada', 'other')).ok).toBe(false);
    expect((await db.authenticateAsync('ada', 'local')).ok).toBe(true);
    expect((await db.authenticateAsync('lab_invite', 'local', { autoCreate: true })).ok).toBe(false);
  });

  it('rejects stale verifications during a ban, password change or deletion', async () => {
    const db = fixture();
    const acc = db.createAccount('Ada', 'local');
    const pending = () => db.authenticateAsync('ada', 'local', { autoCreate: true });
    const first = pending();
    acc.banned = true;
    expect(await first).toEqual({ ok: false, reason: 'banned' });
    acc.banned = false;
    const second = pending();
    const hash = acc.hash;
    acc.hash = 'invalid';
    expect((await second).ok).toBe(false);
    acc.hash = hash;
    const third = pending();
    db.deleteAccountSync(acc);
    expect((await third).ok).toBe(false);
    expect(() => db.saveAccountSync(acc)).toThrow('detached');
    expect(loadAccountsSync(db.saveDir)).toEqual([]);
  });

  it('updates one account without rewriting unrelated in-memory changes', () => {
    const db = fixture();
    const alice = db.createAccount('Alice', 'local');
    const ben = db.createAccount('Ben', 'local');
    alice.banned = ben.banned = true;
    db.saveAccountSync(alice);
    const persisted = loadAccountsSync(db.saveDir);
    expect(persisted.map((a) => a.banned)).toEqual([true, false]);
    const stale = new AccountDB(db.saveDir);
    expect(() => stale.createAccount('ALICE', 'local')).toThrow();
    expect(stale.accounts.size).toBe(0);
  });

  it.each([0x80, 0xcf])('preserves packet order behind pending login %i', async (op) => {
    const gate = Promise.withResolvers();
    const received = [];
    const ws = Object.assign(new EventEmitter(), { readyState: 1, close() {}, send() {} });
    const peer = new NetState(ws, {
      config: {},
      world: { mobiles: new Map() },
      handlers: {
        [op]: () => gate.promise,
        0xa0: () => received.push('select'),
        0x73: () => received.push('ping'),
      },
    });
    const login = Buffer.alloc(op === 0x80 ? 62 : 63);
    login[0] = op;
    if (op === 0xcf) login.writeUInt16BE(login.length, 1);
    peer._feed(Buffer.concat([login, Buffer.from([0xa0, 0, 0, 0x73])]));
    peer._feed(Uint8Array.of(42));
    expect(received).toEqual([]);
    gate.resolve();
    await new Promise((resolve) => setImmediate(resolve));
    expect(received).toEqual(['select', 'ping']);
    expect(peer._packetWindowCount).toBe(3);
    peer.close();
  });

  it('shares admission with admin login and rechecks the session after logout', async () => {
    const db = fixture({ concurrency: 1, maxWaiting: 0 });
    db.createAccount('Operator', 'local', 'Admin');
    const server = startAdminServer({
      port: 0,
      host: '127.0.0.1',
      accounts: db,
      scriptsDir: db.saveDir,
      saveDir: db.saveDir,
    });
    try {
      if (!server.listening) await once(server, 'listening');
      const origin = 'http://127.0.0.1:' + server.address().port;
      const post = (action, cookie = '') =>
        fetch(origin + '/api/auth/' + action, {
          method: 'POST',
          headers: { origin, cookie, 'content-type': 'application/json' },
          body: JSON.stringify({ username: 'Operator', password: 'local' }),
        });
      const gate = Promise.withResolvers();
      const busy = db.loginWork.run(() => gate.promise);
      const full = await post('login');
      expect(full.status).toBe(503);
      expect(full.headers.get('retry-after')).toBe('1');
      gate.resolve();
      await busy;
      const response = await post('login');
      expect(response.status).toBe(200);
      const cookie = response.headers.get('set-cookie').split(';')[0];
      const confirmed = Promise.withResolvers();
      const started = Promise.withResolvers();
      db.authenticateAsync = () => {
        started.resolve();
        return confirmed.promise;
      };
      const reauth = post('reauth', cookie);
      await started.promise;
      expect((await post('logout', cookie)).status).toBe(200);
      confirmed.resolve({ ok: true, account: db.accounts.get('operator') });
      expect((await reauth).status).toBe(401);
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });
});
