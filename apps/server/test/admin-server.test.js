import { afterEach, describe, expect, it, vi } from 'vitest';
import { startAdminServer } from '../src/admin/admin-server.js';

const servers = [];

afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  await Promise.all(servers.splice(0).map((server) => new Promise((resolve) => server.close(resolve))));
});

describe('admin HTTP session authorization', () => {
  async function authenticatedPanel(accessLevel = 'Admin', scriptRuntime = null) {
    const account = { username: 'release-auditor', accessLevel, banned: false, characters: [] };
    const server = startAdminServer({
      port: 0, host: '127.0.0.1',
      accounts: { accounts: new Map([[account.username, account]]),
        authenticate: (username, password) => username === account.username && password === 'secret'
          ? { ok: true, account } : { ok: false } },
      sharedCtx: { world: { mobiles: new Map(), items: new Map() } },
      scriptRuntime,
      scriptsDir: process.cwd(), saveDir: process.cwd(),
    });
    servers.push(server);
    if (!server.listening) await new Promise((resolve) => server.once('listening', resolve));
    const base = `http://127.0.0.1:${server.address().port}`;
    const login = await fetch(`${base}/api/auth/login`, { method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: account.username, password: 'secret' }) });
    return { base, login, cookie: login.headers.get('set-cookie').split(';', 1)[0] };
  }

  const codeMutations = [
    ['PUT', '/api/scripts/file?path=release-audit.js'],
    ['DELETE', '/api/scripts/file?path=release-audit.js'],
    ['POST', '/api/scripts/reload'], ['POST', '/api/scripts/reload-one'],
    ['PUT', '/api/studio/server-source?path=main.js'],
    ['PUT', '/api/studio/client-gump-source?path=test.js'],
    ['PUT', '/api/script-studio/file'], ['DELETE', '/api/script-studio/file'],
    ['POST', '/api/script-studio/validate'], ['POST', '/api/script-studio/restore'],
    ['POST', '/api/data/file'], ['POST', '/api/world/cmd'],
  ];

  it('requires Admin for code execution, account records, world setup and fitting room', async () => {
    const { base, cookie } = await authenticatedPanel('GM');
    for (const [method, route] of [...codeMutations, ['GET', '/api/accounts'], ['GET', '/api/accounts/release-auditor'],
      ['GET', '/api/world/setup'], ['GET', '/dressing-room'], ['GET', '/api/dressing-room/preview'],
      ['GET', '/api/script-studio/search?q=test'], ['GET', '/api/script-studio/file?path=main.js'],
      ['GET', '/api/script-studio/history?path=main.js'], ['GET', '/api/script-studio/archives']]) {
      const result = await fetch(`${base}${route}`, { method,
        headers: { cookie, origin: base, 'content-type': 'application/json' },
        ...(method === 'GET' ? {} : { body: '{}' }) });
      expect(result.status, `${method} ${route}`).toBe(403);
    }
  }, 15_000);

  it('requires fresh authentication before Admin can execute or edit code', async () => {
    const { base, cookie } = await authenticatedPanel();
    const now = Date.now();
    vi.spyOn(Date, 'now').mockReturnValue(now + 6 * 60_000);
    for (const [method, route] of codeMutations) {
      const result = await fetch(`${base}${route}`, { method,
        headers: { cookie, origin: base, 'content-type': 'application/json' }, body: '{}' });
      expect(result.status, `${method} ${route}`).toBe(428);
    }
  }, 15_000);

  it('sets Secure cookies only when HTTPS termination is explicitly enabled', async () => {
    vi.stubEnv('UO_ADMIN_HTTPS_TERMINATED', '1');
    const secure = await authenticatedPanel();
    expect(secure.login.headers.get('set-cookie')).toContain('; Secure');
    expect(secure.login.headers.get('content-security-policy')).toContain(`connect-src 'self' ${secure.base.replace('http:', 'wss:')};`);
    expect(secure.login.headers.get('cache-control')).toBe('no-store');
    const logout = await fetch(`${secure.base}/api/auth/logout`, { method: 'POST',
      headers: { cookie: secure.cookie, origin: secure.base.replace('http:', 'https:') } });
    expect(logout.status).toBe(200);
    expect(logout.headers.get('set-cookie')).toContain('; Secure');
    vi.stubEnv('UO_ADMIN_HTTPS_TERMINATED', '0');
    const plain = await authenticatedPanel();
    expect(plain.login.headers.get('set-cookie')).not.toContain('; Secure');
    expect(plain.login.headers.get('content-security-policy')).toContain(`connect-src 'self' ${plain.base.replace('http:', 'ws:')};`);
  });

  it('does not expose account-specific login details to unauthenticated callers', async () => {
    const { base } = await authenticatedPanel();
    const result = await fetch(`${base}/api/auth/login`, { method: 'POST',
      headers: { origin: base, 'content-type': 'application/json' },
      body: JSON.stringify({ username: 'test', password: 'example' }) });
    expect(result.status).toBe(401);
    expect(await result.json()).toEqual({ error: 'unauthorized', reason: 'invalid credentials' });
  });

  it('rejects foreign login and cross-scheme session mutations', async () => {
    const { base, cookie } = await authenticatedPanel();
    const login = await fetch(`${base}/api/auth/login`, { method: 'POST',
      headers: { origin: 'https://foreign.invalid', 'content-type': 'application/json' },
      body: JSON.stringify({ username: 'release-auditor', password: 'secret' }) });
    expect(login.status).toBe(403);
    const logout = await fetch(`${base}/api/auth/logout`, { method: 'POST',
      headers: { cookie, origin: base.replace('http:', 'https:') } });
    expect(logout.status).toBe(403);
    expect((await fetch(`${base}/api/auth/me`, { headers: { cookie } })).status).toBe(200);
    expect((await fetch(`${base}/shared/%ZZ`, { headers: { cookie } })).status).toBe(400);
  });

  it('correlates handler failures with private server logs without exposing exception details', async () => {
    const fault = new Error('test-only runtime diagnostic');
    const { base, cookie } = await authenticatedPanel('Admin', { load: async () => { throw fault; } });
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const response = await fetch(`${base}/api/scripts/reload`, {
      method: 'POST', headers: { cookie, origin: base, 'content-type': 'application/json' }, body: '{}',
    });
    const correlationId = response.headers.get('x-correlation-id');
    expect(response.status).toBe(500);
    expect(correlationId).toBeTruthy();
    expect(await response.json()).toEqual({ error: 'handler-threw', message: 'Internal server error', correlationId });
    expect(log).toHaveBeenCalledWith(expect.any(String), 'POST /api/scripts/reload', correlationId, fault);
  });

  it('reserves idempotency keys while an asynchronous mutation is running and includes query parameters', async () => {
    let started;
    const entered = new Promise((resolve) => { started = resolve; });
    let release;
    const gate = new Promise((resolve) => { release = resolve; });
    const load = vi.fn(async () => { started(); await gate; });
    const { base, cookie } = await authenticatedPanel('Admin', { load, loaded: [] });
    const request = (query = 'scope=first') => fetch(`${base}/api/scripts/reload?${query}`, {
      method: 'POST', headers: { cookie, origin: base, 'content-type': 'application/json',
        'x-idempotency-key': 'release-audit-reload' }, body: '{}',
    });
    const first = request();
    try {
      await entered;
      const duplicate = await request();
      expect(duplicate.status).toBe(409);
      expect(await duplicate.json()).toMatchObject({ error: expect.stringContaining('still running') });
      const differentQuery = await request('scope=second');
      expect(differentQuery.status).toBe(409);
      expect(await differentQuery.json()).toMatchObject({ error: expect.stringContaining('another mutation') });
    } finally { release(); }
    expect((await first).status).toBe(200);
    const replay = await request();
    expect(replay.status).toBe(200);
    expect(replay.headers.get('x-idempotency-replay')).toBe('1');
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('sets browser hardening headers on public and authenticated surfaces', async () => {
    const accounts = { accounts: new Map(), authenticate: () => ({ ok: false, reason: 'disabled' }) };
    const server = startAdminServer({
      port: 0,
      host: '127.0.0.1',
      accounts,
      sharedCtx: { world: { mobiles: new Map(), items: new Map() } },
      scriptsDir: process.cwd(),
      saveDir: process.cwd(),
    });
    servers.push(server);
    if (!server.listening) await new Promise((resolve) => server.once('listening', resolve));
    const response = await fetch(`http://127.0.0.1:${server.address().port}/healthz`);
    expect(response.headers.get('x-content-type-options')).toBe('nosniff');
    expect(response.headers.get('x-frame-options')).toBe('DENY');
    expect(response.headers.get('referrer-policy')).toBe('no-referrer');
    expect(response.headers.get('content-security-policy')).toContain("frame-ancestors 'none'");
    expect(response.headers.get('permissions-policy')).toContain('camera=()');
  });

  it('allows authenticated workbenches to be framed only by the same admin origin', async () => {
    const account = { username: 'admin', accessLevel: 'Admin', banned: false, characters: [] };
    const accounts = {
      accounts: new Map([['admin', account]]),
      authenticate: (username, password) => username === 'admin' && password === 'secret'
        ? { ok: true, account } : { ok: false, reason: 'bad credentials' },
    };
    const server = startAdminServer({
      port: 0, host: '127.0.0.1', accounts,
      sharedCtx: { world: { mobiles: new Map(), items: new Map() } },
      scriptsDir: process.cwd(), saveDir: process.cwd(),
    });
    servers.push(server);
    if (!server.listening) await new Promise((resolve) => server.once('listening', resolve));
    const base = `http://127.0.0.1:${server.address().port}`;
    const login = await fetch(`${base}/api/auth/login`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: 'admin', password: 'secret' }),
    });
    const cookie = login.headers.get('set-cookie').split(';', 1)[0];

    for (const path of ['/data-editor', '/editor', '/assets-workbench', '/model-studio?kind=art&id=2848&embedded=1']) {
      const response = await fetch(`${base}${path}`, { headers: { cookie } });
      expect(response.status).toBe(200);
      expect(response.headers.get('x-frame-options')).toBe('SAMEORIGIN');
      expect(response.headers.get('content-security-policy')).toContain("frame-ancestors 'self'");
      expect(response.headers.get('content-security-policy')).toContain("frame-src 'self'");
    }
    const models = await fetch(`${base}/model-studio?kind=art&id=2848`, { headers: { cookie } });
    expect(models.status).toBe(200);
    expect(models.headers.get('x-frame-options')).toBe('DENY');
    const studio = await fetch(`${base}/studio`, { headers: { cookie } });
    expect(studio.status).toBe(200);
    expect(studio.headers.get('x-frame-options')).toBe('DENY');
    expect(studio.headers.get('content-security-policy')).toContain("frame-ancestors 'none'");
    const docs = await fetch(`${base}/docs`, { headers: { cookie } });
    expect(docs.status).toBe(200);
    expect(docs.headers.get('x-frame-options')).toBe('DENY');
    expect(docs.headers.get('content-security-policy')).toContain("frame-ancestors 'none'");
    const shell = await fetch(`${base}/`, { headers: { cookie } });
    expect(shell.headers.get('x-frame-options')).toBe('DENY');
    expect(shell.headers.get('content-security-policy')).toContain("frame-ancestors 'none'");
  });

  it('invalidates an account-backed session immediately after demotion', async () => {
    const account = {
      username: 'admin', accessLevel: 'Admin', banned: false, characters: [],
    };
    const accounts = {
      accounts: new Map([['admin', account]]),
      authenticate(username, password) {
        return username === 'admin' && password === 'secret'
          ? { ok: true, account }
          : { ok: false, reason: 'bad credentials' };
      },
    };
    const server = startAdminServer({
      port: 0,
      host: '127.0.0.1',
      accounts,
      sharedCtx: { world: { mobiles: new Map(), items: new Map() } },
      scriptsDir: process.cwd(),
      saveDir: process.cwd(),
    });
    servers.push(server);
    if (!server.listening) await new Promise((resolve) => server.once('listening', resolve));
    const base = `http://127.0.0.1:${server.address().port}`;

    const login = await fetch(`${base}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: 'admin', password: 'secret' }),
    });
    expect(login.status).toBe(200);
    const cookie = login.headers.get('set-cookie').split(';', 1)[0];
    expect((await fetch(`${base}/api/world/stats`, { headers: { cookie } })).status).toBe(200);

    account.accessLevel = 'Player';
    expect((await fetch(`${base}/api/world/stats`, { headers: { cookie } })).status).toBe(401);
  });

  it('rejects malformed JSON without invoking authentication', async () => {
    const authenticate = () => { throw new Error('must not authenticate malformed input'); };
    const server = startAdminServer({
      port: 0,
      host: '127.0.0.1',
      accounts: { accounts: new Map(), authenticate },
      sharedCtx: { world: { mobiles: new Map(), items: new Map() } },
      scriptsDir: process.cwd(),
      saveDir: process.cwd(),
    });
    servers.push(server);
    if (!server.listening) await new Promise((resolve) => server.once('listening', resolve));
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{not-json',
    });
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: 'invalid JSON body' });
  });

  it('enforces staff RBAC and emits correlation/ETag metadata', async () => {
    const account = {
      username: 'helper', accessLevel: 'Counselor', banned: false, characters: [],
    };
    const accounts = {
      accounts: new Map([['helper', account]]),
      authenticate(username, password) {
        return username === 'helper' && password === 'secret'
          ? { ok: true, account }
          : { ok: false, reason: 'bad credentials' };
      },
    };
    const server = startAdminServer({
      port: 0, host: '127.0.0.1', accounts,
      sharedCtx: { world: { mobiles: new Map(), items: new Map() } },
      scriptsDir: process.cwd(), saveDir: process.cwd(),
    });
    servers.push(server);
    if (!server.listening) await new Promise((resolve) => server.once('listening', resolve));
    const base = `http://127.0.0.1:${server.address().port}`;
    const login = await fetch(`${base}/api/auth/login`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: 'helper', password: 'secret' }),
    });
    expect(login.status).toBe(200);
    const cookie = login.headers.get('set-cookie').split(';', 1)[0];
    const first = await fetch(`${base}/api/studio/catalog`, {
      headers: { cookie, 'x-request-id': 'rbac-test-1' },
    });
    expect(first.status).toBe(200);
    expect(first.headers.get('x-correlation-id')).toBe('rbac-test-1');
    for (const path of ['/model-studio?kind=body&id=12&embedded=1', '/api/studio/client-models?summary=1']) {
      expect((await fetch(base + path, { headers: { cookie } })).status).toBe(403);
    }
    expect(first.headers.get('etag')).toMatch(/^".+"$/);
    const cached = await fetch(`${base}/api/studio/catalog`, {
      headers: { cookie, 'if-none-match': first.headers.get('etag') },
    });
    expect(cached.status).toBe(304);
    const metrics = await fetch(`${base}/api/operations/client-metrics`, {
      method: 'POST', headers: { cookie, origin: base, 'content-type': 'application/json' },
      body: JSON.stringify({ view: '/#dashboard', tableRows: 12 }),
    });
    expect(metrics.status).toBe(200);
    const mutationHeaders = { cookie, origin: base, 'content-type': 'application/json', 'x-idempotency-key': 'metrics-wave2-0001' };
    const mutationBody = JSON.stringify({ view: '/#items', tableRows: 100_000 });
    const firstMutation = await fetch(`${base}/api/operations/client-metrics`, { method: 'POST', headers: mutationHeaders, body: mutationBody });
    const replayMutation = await fetch(`${base}/api/operations/client-metrics`, { method: 'POST', headers: mutationHeaders, body: mutationBody });
    expect(firstMutation.status).toBe(200);
    expect(replayMutation.status).toBe(200);
    expect(replayMutation.headers.get('x-idempotency-replay')).toBe('1');
    const conflictMutation = await fetch(`${base}/api/operations/client-metrics`, { method: 'POST', headers: mutationHeaders,
      body: JSON.stringify({ view: '/#items', tableRows: 1 }) });
    expect(conflictMutation.status).toBe(409);
    expect(await conflictMutation.json()).toMatchObject({ conflict: true });
    const write = await fetch(`${base}/api/scripts/reload`, {
      method: 'POST',
      headers: { cookie, origin: base, 'content-type': 'application/json' },
      body: '{}',
    });
    expect(write.status).toBe(403);
    expect(await write.json()).toMatchObject({ error: 'forbidden', accessLevel: 'Counselor' });
  });

  it('requires same-origin proof when refreshing authentication freshness', async () => {
    const account = { username: 'admin', accessLevel: 'Admin', banned: false, characters: [] };
    const accounts = { accounts: new Map([['admin', account]]), authenticate: (username, password) => username === 'admin' && password === 'secret' ? { ok: true, account } : { ok: false } };
    const server = startAdminServer({ port: 0, host: '127.0.0.1', accounts,
      sharedCtx: { world: { mobiles: new Map(), items: new Map() } }, scriptsDir: process.cwd(), saveDir: process.cwd() });
    servers.push(server); if (!server.listening) await new Promise((resolve) => server.once('listening', resolve));
    const base = `http://127.0.0.1:${server.address().port}`;
    const login = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: 'secret' }) });
    const cookie = login.headers.get('set-cookie').split(';', 1)[0];
    expect((await fetch(`${base}/api/auth/reauth`, { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify({ password: 'secret' }) })).status).toBe(403);
    expect((await fetch(`${base}/api/auth/reauth`, { method: 'POST', headers: { cookie, origin: base, 'content-type': 'application/json' }, body: JSON.stringify({ password: 'secret' }) })).status).toBe(200);
  });
});
