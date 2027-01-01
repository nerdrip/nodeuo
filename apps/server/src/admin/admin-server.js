// Admin web panel HTTP server.
//
// Spins up a tiny http listener on a separate port (UO_ADMIN_PORT, default
// 2596) that serves a single-page admin UI plus a JSON REST API.
//
// Auth model: cookie-based session token bound to a shard Admin account.
//   POST /api/auth/login {username, password}      → sets `uo_admin` cookie
//   POST /api/auth/logout                          → clears it
//   GET  /api/auth/me                              → who am I + characters
// Every other endpoint requires a valid `uo_admin` cookie. Tokens are
// random 32-byte hex, kept in-memory, swept after 8 h idle. No password
// is stored — only the account name + cached accessLevel.
//
// First-run convenience: env `UO_ADMIN_USER`/`UO_ADMIN_PASS` still
// authenticate as if they were a shard account named UO_ADMIN_USER with
// Admin level. Useful when the shard account file is empty or you
// don't want to tie the panel to gameplay credentials.

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { Readable, pipeline } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { modelStudioBundle, studioBundle } from './script-studio/bundle.js';
import { buildHandlers } from './routes.js';
import { safeJoin } from './route-helpers.js';
import { httpAuthority } from '../net/browser-origin.js';
import { resolveAdminCharacters } from './admin-characters.js';
import * as operational from '../systems/operational-diagnostics.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const UI_FILE = path.join(HERE, 'admin-ui.html');
const LOGIN_FILE = path.join(HERE, 'login.html');
const EDITOR_FILE = path.join(HERE, 'editor.html');
const DATA_EDITOR_FILE = path.join(HERE, 'data-editor.html');
const ASSETS_WORKBENCH_FILE = path.join(HERE, 'assets-workbench.html');
const STUDIO_FILE = path.join(HERE, 'studio.html');
const SCRIPT_STUDIO_FILE = path.join(HERE, 'script-studio.html');
const DOCS_FILE = path.join(HERE, 'docs.html');
const ADMIN_ASSETS_DIR = HERE;
// Public extractor output (atlases, tiledata, map blocks). Served as
// read-only static so the iso editor in /editor can reuse the same art
// the client uses, without depending on Vite running.
const CLIENT_ASSETS_DIR = path.resolve(HERE, '..', '..', '..', 'client', 'public', 'assets');
const DIRECTOR_MEDIA = new Map([
  ['green-acres.webp','ui'],
  ['vesper-night.webp','ui'], ['vesper-dawn.webp','ui'],
  ['seven-ports.webp','ui'], ['mentor.webp','ui'], ['noticeboard.webp','ui'], ['drawing-room.webp','ui'],
  ['vesper-nocturne.mp3','music'], ['vesper-daybreak.mp3','music'],
]);
// Shared browser-safe ESM modules (iso math, tiledata flag constants,
// notoriety hue table) live in `apps/client/src/shared/`. Both the in-
// game client and the admin editor `import` them — one source of truth
// for iso projection and the small handful of pure-data helpers that
// would otherwise drift between the two surfaces. Shared components remain
// reusable wherever their data boundary permits it. Path traversal is guarded
// in the same way as /assets/.
const SHARED_DIR = path.resolve(HERE, '..', '..', '..', 'client', 'src', 'shared');
const COOKIE_NAME = process.env.UO_LAB_CHILD === '1' ? 'uo_lab_admin' : 'uo_admin';
const SESSION_TTL_MS = 8 * 60 * 60 * 1000;       // 8 h
// Admin audit #3 — per-IP login rate limit bucket. Cleaned by sessions
// sweeper below. Map<ip, { count, windowStart, until }>.
const _loginBuckets = new Map();
const ACCESS_RANK = Object.freeze({ Player: 0, Counselor: 1, Counsellor: 1, Seer: 2, GameMaster: 3, GM: 3, Admin: 4 });
const FRESH_AUTH_MS = 5 * 60 * 1000;
const EMBEDDABLE_ADMIN_PATHS = new Set([
  '/editor', '/editor.html',
  '/data-editor', '/data-editor.html',
  '/assets-workbench', '/assets-workbench.html',
]);

function accessRank(level) { return ACCESS_RANK[String(level)] ?? 0; }
function executesCode(method, pathname) {
  return method !== 'GET' && (pathname.startsWith('/api/scripts/')
    || pathname === '/api/world/cmd'
    || pathname === '/api/studio/server-source'
    || pathname === '/api/studio/client-gump-source'
    || pathname === '/api/data/file'
    || ['/api/script-studio/file', '/api/script-studio/validate', '/api/script-studio/restore'].includes(pathname));
}
function requiredRank(method, pathname) {
  if ((method === 'GET' && pathname === '/api/gm-land/status')
      || (method === 'POST' && pathname === '/api/gm-land/launch')) return 3;
  if (pathname.startsWith('/api/gm-land/')) return 4;
  if (pathname === '/api/preferences' || pathname === '/api/operations/client-metrics') return 1;
  // Match the Script Studio page, including source search, backups and drafts.
  // Activation can run the module with the same authority as the server.
  if (pathname.startsWith('/api/puzzle-studio/') || pathname.startsWith('/api/item-studio/') || pathname.startsWith('/api/npc-studio/') || pathname.startsWith('/api/dressing-room/')) return 4;
  if (pathname.startsWith('/api/script-studio/') || pathname.split('/').filter(Boolean).join('/') === 'api/studio/client-models') return 4;
  if (pathname.startsWith('/api/performance-lab/') || pathname === '/api/world/setup') return 4;
  if (pathname.startsWith('/api/quests/player/') || pathname==='/api/quests/dialogs') return 4;
  if (executesCode(method, pathname) || pathname.startsWith('/api/accounts')) return 4;
  if (method === 'GET') return 1;
  if (pathname.startsWith('/api/accounts') || pathname === '/api/world/shutdown'
      || pathname.startsWith('/api/backups/restore') || pathname.startsWith('/api/migrations/apply')
      || pathname.startsWith('/api/feature-flags') || pathname === '/api/operations/budgets'
      || pathname === '/api/operations/alerts'
      || pathname.startsWith('/api/platform/approvals') || pathname === '/api/platform/policy'
      || pathname === '/api/operations/scripts/control'
      || (method !== 'GET' && (pathname.startsWith('/api/nodeuo/rollouts')
        || pathname.startsWith('/api/nodeuo/releases')))) return 4;
  if (pathname === '/api/me/teleport' || pathname === '/api/world/broadcast'
      || pathname.endsWith('/teleport') || pathname.endsWith('/kick')) return 2;
  return 3;
}
function requiresFreshAuth(method, pathname) {
  if (pathname === '/api/gm-land/launch') return false;
  if (pathname.startsWith('/api/gm-land/') && method !== 'GET') return true;
  return executesCode(method, pathname) || method !== 'GET' && (pathname.startsWith('/api/accounts')
    || pathname.startsWith('/api/world/cmd') || pathname === '/api/world/shutdown'
    || pathname.startsWith('/api/backups/restore') || pathname.startsWith('/api/migrations/apply')
    || pathname.startsWith('/api/feature-flags') || pathname === '/api/operations/budgets'
    || pathname === '/api/operations/alerts'
    || pathname.startsWith('/api/platform/approvals') || pathname === '/api/platform/policy'
    || pathname === '/api/operations/scripts/control'
    || pathname.startsWith('/api/assets/editor')
    || pathname.startsWith('/api/puzzle-studio/') || pathname.startsWith('/api/item-studio/') || pathname.startsWith('/api/npc-studio/') || pathname.startsWith('/api/dressing-room/')
    || (pathname === '/api/script-studio/file' && (method === 'PUT' || method === 'DELETE'))
    || pathname.startsWith('/api/nodeuo/rollouts')
    || pathname.startsWith('/api/nodeuo/releases'));
}
function scopesFor(level) {
  const rank = accessRank(level);
  return { view: rank >= 1, operate: rank >= 2, edit: rank >= 3, administer: rank >= 4 };
}
function safeAuditValue(value, depth = 0) {
  if (depth > 2) return '[depth-limit]';
  if (Array.isArray(value)) return value.slice(0, 12).map((entry) => safeAuditValue(entry, depth + 1));
  if (!value || typeof value !== 'object') return typeof value === 'string' ? value.slice(0, 120) : value;
  const out = {};
  for (const [key, entry] of Object.entries(value).slice(0, 24)) {
    out[key] = ['password', 'secret', 'token', 'cookie'].some((word) => key.toLowerCase().includes(word))
      ? '[REDACTED]' : safeAuditValue(entry, depth + 1);
  }
  return out;
}
function etagForText(jsonText) {
  return '"' + crypto.createHash('sha256').update(jsonText).digest('base64url').slice(0, 22) + '"';
}

function applySecurityHeaders(req, res, secure) {
  const authority = httpAuthority(req.headers.host, secure);
  const wsOrigin = authority ? ` ${secure ? 'wss' : 'ws'}://${authority.host}` : '';
  let pathname = '', embeddedStudio = false;
  try {
    const url = new URL(req.url || '/', 'http://admin.local');
    pathname = url.pathname;
    embeddedStudio = (pathname === '/model-studio' && url.searchParams.get('embedded') === '1')
      || (pathname === '/dressing-room' && url.searchParams.get('target') === 'npc');
  } catch { pathname = ''; }
  // The map and data workbenches are deliberately embedded by the
  // same-origin admin shell. DENY/'none' made Chrome replace every iframe
  // with its grey blocked-page icon even though opening the exact URL in a
  // new tab worked. Content Studio is intentionally a top-level route: its
  // dense three-column workspace benefits from the full viewport and no
  // longer depends on iframe policy. Keep every other page non-frameable and
  // never allow a foreign origin to embed an editor.
  const sameOriginWorkbench = req.method === 'GET' && (EMBEDDABLE_ADMIN_PATHS.has(pathname) || embeddedStudio);
  res.setHeader('x-content-type-options', 'nosniff');
  res.setHeader('x-frame-options', sameOriginWorkbench ? 'SAMEORIGIN' : 'DENY');
  res.setHeader('referrer-policy', 'no-referrer');
  res.setHeader('cross-origin-opener-policy', 'same-origin');
  res.setHeader('permissions-policy', 'camera=(), microphone=(), geolocation=(), payment=()');
  // The admin surfaces are deliberately self-contained HTML files with
  // inline style/script blocks. Keep those two explicit allowances while
  // denying plugins, framing, foreign assets and foreign form targets.
  res.setHeader('content-security-policy', [
    "default-src 'self'",
    "base-uri 'none'",
    "object-src 'none'",
    `frame-ancestors ${sameOriginWorkbench ? "'self'" : "'none'"}`,
    "frame-src 'self'",
    "form-action 'self'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    "style-src 'self' 'unsafe-inline'",
    "script-src 'self' 'unsafe-inline'",
    `connect-src 'self'${wsOrigin}`,
    "worker-src 'self' blob:",
  ].join('; '));
}

// Mime types for the static asset route — keep tiny, only what /assets
// actually contains.
const ASSET_MIMES = {
  '.png':  'image/png',
  '.jpg':  'image/jpeg',
  '.json': 'application/json; charset=utf-8',
  '.bin':  'application/octet-stream',
  '.mp3':  'audio/mpeg',
  '.ogg':  'audio/ogg',
  '.wav':  'audio/wav',
  '.svg':  'image/svg+xml',
  '.js':   'application/javascript; charset=utf-8',
  '.mjs':  'application/javascript; charset=utf-8',
  '.css':  'text/css; charset=utf-8',
};
const MUTABLE_CLIENT_ASSETS = new Set([
  'asset-overrides.json', 'patches.json', 'tiledata.json', 'hues.json',
  'animdata.json', 'multi.json', 'radarcol.json', 'cliloc.json',
  'sounds.json', 'music.json', 'cursors.json',
]);

/**
 * @param {{
 *   sharedCtx: any,
 *   scriptRuntime: any,
 *   scriptsDir: string,
 *   clientAppDir?: string,
 *   saveDir: string,
 *   persistence: any,
 *   accounts: any,
 *   port?: number,
 *   host?: string,
 *   user?: string,
 *   pass?: string,
 * }} opts
 */
export function startAdminServer(opts) {
  const port = opts.port ?? Number(process.env.UO_ADMIN_PORT ?? 2596);
  const host = opts.host ?? process.env.UO_ADMIN_HOST ?? '127.0.0.1';
  const envUser = opts.user ?? process.env.UO_ADMIN_USER ?? 'admin';
  const envPass = opts.pass ?? process.env.UO_ADMIN_PASS ?? '';
  const secureCookies = /^(1|true|yes)$/i.test(String(process.env.UO_ADMIN_HTTPS_TERMINATED ?? ''));
  const cookieAttributes = `Path=/; HttpOnly; SameSite=Lax${secureCookies ? '; Secure' : ''}`;
  const sameOrigin = (req, origin) => {
    try {
      const expected = httpAuthority(req.headers.host, secureCookies || req.socket.encrypted);
      const actual = new URL(origin);
      return actual.origin === expected?.origin;
    } catch { return false; }
  };
  const accountsApi = opts.accounts;
  // The panel is made of a few self-contained files. Production keeps an
  // immutable in-process snapshot. Development revalidates mtime so HTML/CSS
  // fixes appear after refresh instead of requiring a shard restart; these
  // stat calls happen only on admin navigation/static requests, never in the
  // game tick or renderer hot path.
  const staticCache = new Map();
  const revalidateStaticFiles = process.env.NODE_ENV !== 'production';
  function cachedStatic(file) {
    let entry = staticCache.get(file);
    const mtimeMs = revalidateStaticFiles ? fs.statSync(file).mtimeMs : 0;
    if (!entry || (revalidateStaticFiles && entry.mtimeMs !== mtimeMs)) {
      const body = fs.readFileSync(file);
      entry = { body, etag: etagForText(body), length: body.length, mtimeMs };
      staticCache.set(file, entry);
    }
    return entry;
  }
  function sendCachedStatic(req, res, file, contentType, cacheControl = 'private, no-cache') {
    const entry = cachedStatic(file);
    res.setHeader('etag', entry.etag);
    res.setHeader('cache-control', cacheControl);
    if (req.headers['if-none-match'] === entry.etag) {
      res.writeHead(304);
      res.end();
      return;
    }
    res.writeHead(200, {
      'content-type': contentType,
      'content-length': entry.length,
    });
    res.end(entry.body);
  }
  if (host !== '127.0.0.1' && host !== '::1' && !process.env.UO_ADMIN_HTTPS_TERMINATED) {
    console.warn('[admin] panel is bound beyond localhost over plain HTTP; terminate TLS in front of it and set UO_ADMIN_HTTPS_TERMINATED=1');
  }

  /** @type {Map<string, { account: string, source: 'env'|'account'|'staff', accessLevel:string,
   * expires:number, freshUntil:number, grantId?:string, created?:string, displayName?:string }>} */
  const sessions = new Map();
  const idempotency = new Map();
  // Cleanup expired tokens every 5 min — cheap, avoids unbounded growth.
  const sweepSessions = () => {
    const now = Date.now();
    for (const [tok, s] of sessions) if (s.expires < now) sessions.delete(tok);
    for (const [key, entry] of idempotency) if (entry.expires < now) idempotency.delete(key);
    for (const [ip, bucket] of _loginBuckets) {
      if (!bucket.pending && bucket.until < now && now - bucket.windowStart > 5 * 60_000) _loginBuckets.delete(ip);
    }
  };
  const sessionSweep = opts.sharedCtx?.scheduler?.every
    ? opts.sharedCtx.scheduler.every('admin-session-sweep', 5 * 60 * 1000, sweepSessions)
    : setInterval(sweepSessions, 5 * 60 * 1000);
  sessionSweep.unref?.();

  const lifetime = new AbortController();
  const handlers = buildHandlers({
    signal:lifetime.signal,
    sharedCtx: opts.sharedCtx,
    scriptRuntime: opts.scriptRuntime,
    scriptsDir: opts.scriptsDir,
    clientAppDir: opts.clientAppDir,
    saveDir: opts.saveDir,
    persistence: opts.persistence,
    accounts: accountsApi,
    sessions,
    clientAssetsDir: CLIENT_ASSETS_DIR,
  });

  /** Auth: try env credential first, then shard account; require Admin. */
  async function tryLogin(username, password, isActive) {
    if (envPass && username === envUser && password === envPass) {
      return { ok: true, account: username, accessLevel: 'Admin', source: 'env' };
    }
    // Staff roles used to rehearse gameplay must never grant the web console.
    if (process.env.UO_LAB_CHILD === '1') return { ok:false, reason:'Use the GM Land operator login.' };
    const authenticate = accountsApi?.authenticateAsync ?? accountsApi?.authenticate;
    if (authenticate) {
      const r = await authenticate.call(accountsApi, username, password, { autoCreate: false, isActive });
      if (!r.ok) return { ok: false, reason: r.reason };
      if (accessRank(r.account.accessLevel) < 1) {
        return { ok: false, reason: `account "${username}" has no panel role` };
      }
      return { ok: true, account: username, accessLevel: r.account.accessLevel, source: 'account' };
    }
    return { ok: false, reason: 'invalid credentials' };
  }

  // Reserve a slot before yielding to scrypt. Parallel POSTs share the same
  // five-attempt budget, including fresh-auth confirmation. Capacity errors
  // are temporary and do not count as password failures.
  async function verifyRequest(req, res, username, password) {
    const ip = (req.socket?.remoteAddress ?? 'unknown').replace(/^::ffff:/, '');
    const now = Date.now();
    const bucket = _loginBuckets.get(ip) ?? { count: 0, pending: 0, windowStart: now, until: 0 };
    if (bucket.until <= now && (bucket.until || now - bucket.windowStart > 5 * 60_000)) {
      bucket.windowStart = now;
      bucket.until = bucket.count = 0;
    }
    if (bucket.until > now || bucket.pending + bucket.count >= 5) {
      res.setHeader('retry-after', Math.max(1, Math.ceil((bucket.until - now) / 1000)));
      json(res, 429, { error: 'too many attempts, try again later' });
      return null;
    }
    bucket.pending++;
    _loginBuckets.set(ip, bucket);
    const isActive = () => !req.aborted && !res.destroyed;
    try {
      const result = await tryLogin(username, password, isActive);
      if (!isActive()) return null;
      if (result.reason === 'busy') {
        res.setHeader('retry-after', 1);
        json(res, 503, { error: 'login temporarily unavailable' });
        return null;
      }
      if (result.ok) bucket.until = bucket.count = 0;
      else if (++bucket.count >= 5) bucket.until = Date.now() + 60_000;
      return result;
    } finally {
      if (--bucket.pending === 0 && !bucket.count) _loginBuckets.delete(ip);
    }
  }

  /** Issue a fresh session token + return cookie value. */
  function makeSession(account, source = 'account', accessLevel = 'Admin', grant = null) {
    const tok = crypto.randomBytes(32).toString('hex');
    const now = Date.now();
    sessions.set(tok, {
      account, source, accessLevel,
      expires: now + SESSION_TTL_MS,
      freshUntil: Math.min(now + FRESH_AUTH_MS, grant?.freshUntil ?? Infinity),
      grantId: grant?.id,
      displayName: grant?.displayName,
      created: source === 'account' ? accountsApi?.accounts?.get?.(account.toLowerCase())?.created : undefined,
    });
    return tok;
  }

  // Read-only checks for the child process never extend a parent session.
  function labAuthority(token) {
    return () => {
      const s = sessions.get(token);
      if (!s || s.expires <= Date.now()) return null;
      if (s.source === 'env') return 'Admin';
      if (s.source !== 'account') return null;
      const account = accountsApi?.accounts?.get?.(s.account.toLowerCase());
      if (!account || account.banned || account.created !== s.created) return null;
      const rank = accessRank(account.accessLevel);
      return rank === 4 ? 'Admin' : rank === 3 ? 'GM' : null;
    };
  }

  /** Resolve cookie → session, or null. Refreshes idle timeout on hit. */
  function readSession(req) {
    const cookieHeader = req.headers.cookie || '';
    const m = new RegExp(`(?:^|;\\s*)${COOKIE_NAME}=([0-9a-f]+)`).exec(cookieHeader);
    if (!m) return null;
    const s = sessions.get(m[1]);
    if (!s) return null;
    if (s.expires < Date.now()) { sessions.delete(m[1]); return null; }
    // Account-backed sessions lose authority immediately after the account is
    // banned, deleted or demoted. Environment credentials remain independent
    // by design so the operator can recover a broken account database.
    if (s.source === 'staff') {
      const access = opts.sharedCtx?.laboratory?.access;
      if (!access?.valid(s.grantId, s.account)) {
        sessions.delete(m[1]);
        return null;
      }
      s.freshUntil = access.freshUntil(s.grantId) ?? 0;
    } else if (s.source !== 'env') {
      const account = accountsApi?.accounts?.get?.(String(s.account).toLowerCase());
      if (!account || account.banned || account.created !== s.created || accessRank(account.accessLevel) < 1) {
        sessions.delete(m[1]);
        return null;
      }
      s.accessLevel = account.accessLevel;
    }
    s.expires = Date.now() + SESSION_TTL_MS;       // sliding TTL
    return {
      token: m[1], account: s.account, source: s.source,
      displayName: s.displayName,
      accessLevel: s.accessLevel, freshUntil: s.freshUntil, created: s.created,
    };
  }

  const server = http.createServer(async (req, res) => {
    try {
      const incomingId = String(req.headers['x-request-id'] ?? '');
      const correlationId = /^[a-zA-Z0-9._:-]{1,96}$/.test(incomingId)
        ? incomingId : crypto.randomUUID();
      req.adminCorrelationId = correlationId;
      res.uoAcceptEncoding = String(req.headers['accept-encoding'] ?? '');
      res.setHeader('x-correlation-id', correlationId);
      res.setHeader('cache-control', 'no-store');
      applySecurityHeaders(req, res, secureCookies || req.socket.encrypted);
      // Health probe (no auth) — useful for monitoring.
      if (req.method === 'GET' && req.url === '/healthz') {
        res.writeHead(200, { 'content-type': 'text/plain' });
        res.end('ok'); return;
      }

      // Login page (no auth needed) and root.
      if (req.method === 'GET' && (req.url === '/login' || req.url === '/login.html')) {
        try {
          sendCachedStatic(req, res, LOGIN_FILE, 'text/html; charset=utf-8');
        } catch {
          res.writeHead(500); res.end('login.html missing');
        }
        return;
      }
      if (req.method === 'GET' && (req.url === '/' || req.url === '/index.html')) {
        // Root: gate on session — redirect to /login if not authed.
        if (!readSession(req)) {
          res.writeHead(302, { location: '/login' }); res.end(); return;
        }
        try {
          sendCachedStatic(req, res, UI_FILE, 'text/html; charset=utf-8');
        } catch { res.writeHead(500); res.end('admin-ui.html missing'); }
        return;
      }

      // Full-screen isometric editor — auth-gated, served as a single
      // HTML page that talks to the same /api/* routes via fetch.
      if (req.method === 'GET' && (req.url === '/editor' || req.url === '/editor.html' || req.url?.startsWith('/editor?'))) {
        if (!readSession(req)) { res.writeHead(302, { location: '/login' }); res.end(); return; }
        try {
          sendCachedStatic(req, res, EDITOR_FILE, 'text/html; charset=utf-8');
        } catch { res.writeHead(500); res.end('editor.html missing'); }
        return;
      }

      // Data editor — tree-view JSON browser/editor for the
      // apps/scripts/src/data/*.json catalog (items, recipes, monsters,
      // spawners, regions, decorations, etc). Same session gate as the
      // iso editor.
      if (req.method === 'GET' && (req.url === '/data-editor' || req.url === '/data-editor.html' || req.url?.startsWith('/data-editor?'))) {
        if (!readSession(req)) { res.writeHead(302, { location: '/login' }); res.end(); return; }
        try {
          sendCachedStatic(req, res, DATA_EDITOR_FILE, 'text/html; charset=utf-8');
        } catch { res.writeHead(500); res.end('data-editor.html missing'); }
        return;
      }

      if (req.method === 'GET' && (req.url === '/assets-workbench' || req.url === '/assets-workbench.html' || req.url?.startsWith('/assets-workbench?'))) {
        if (!readSession(req)) { res.writeHead(302, { location: '/login' }); res.end(); return; }
        try {
          sendCachedStatic(req, res, ASSETS_WORKBENCH_FILE, 'text/html; charset=utf-8');
        } catch { res.writeHead(500); res.end('assets-workbench.html missing'); }
        return;
      }

      if (req.method === 'GET' && (req.url === '/studio' || req.url === '/studio.html' || req.url?.startsWith('/studio?'))) {
        if (!readSession(req)) { res.writeHead(302, { location: '/login' }); res.end(); return; }
        try {
          sendCachedStatic(req, res, STUDIO_FILE, 'text/html; charset=utf-8');
        } catch { res.writeHead(500); res.end('studio.html missing'); }
        return;
      }

      const studioPage = req.url?.split('?',1)[0];
      if (req.method === 'GET' && ['/item-studio','/npc-studio','/dressing-room','/puzzle-studio'].includes(studioPage)) {
        const session = readSession(req);
        if (!session) { res.writeHead(302, { location: '/login' }); res.end(); return; }
        if (accessRank(session.accessLevel) < 4) { res.writeHead(403); res.end('Admin access is required for this studio.'); return; }
        sendCachedStatic(req, res, path.join(HERE, studioPage.slice(1) + '.html'), 'text/html; charset=utf-8');
        return;
      }

      if (req.method === 'GET' && (req.url === '/model-studio' || req.url?.startsWith('/model-studio?'))) {
        const session = readSession(req);
        if (!session) { res.writeHead(302, { location: '/login' }); res.end(); return; }
        if (accessRank(session.accessLevel) < 4) { res.writeHead(403); res.end('Admin access is required for 3D Studio.'); return; }
        sendCachedStatic(req, res, path.join(HERE, 'model-studio.html'), 'text/html; charset=utf-8');
        return;
      }

      if (req.method === 'GET' && (req.url === '/script-studio' || req.url === '/script-studio.html' || req.url?.startsWith('/script-studio?'))) {
        const session = readSession(req);
        if (!session) { res.writeHead(302, { location: '/login' }); res.end(); return; }
        if (accessRank(session.accessLevel) < 4) { res.writeHead(403); res.end('Admin access is required for Script Studio.'); return; }
        try {
          sendCachedStatic(req, res, SCRIPT_STUDIO_FILE, 'text/html; charset=utf-8');
        } catch { res.writeHead(500); res.end('script-studio.html missing'); }
        return;
      }

      if (req.method === 'GET' && (req.url === '/docs' || req.url === '/docs.html' || req.url?.startsWith('/docs?'))) {
        if (!readSession(req)) { res.writeHead(302, { location: '/login' }); res.end(); return; }
        try {
          sendCachedStatic(req, res, DOCS_FILE, 'text/html; charset=utf-8');
        } catch { res.writeHead(500); res.end('docs.html missing'); }
        return;
      }

      // Shared admin design-system/runtime. Use an explicit allowlist because
      // the same directory also contains private server-side modules.
      if (req.method === 'GET' && req.url?.startsWith('/admin-assets/')) {
        const name = decodeURIComponent(new URL(req.url, 'http://x').pathname.replace('/admin-assets/', ''));
        if (!DIRECTOR_MEDIA.has(name) && !new Set(['admin.css', 'admin-core.js', 'content-nav.js', 'content-nav.css', 'content-layers.js', 'content-layers.css', 'map-worker.js', 'studio-workbenches.js',
          'director.js', 'director.css', 'director-cast.js', 'director-events.js', 'director-course.js', 'director-calendar.js', 'director-checks.js', 'director-scenes.js', 'director-player.js',
          'gm-land.js', 'gm-land.css', 'encounter-studio.js', 'npc-lens.js', 'world-setup.js', 'world-setup.css',
          'dressing-room.js', 'dressing-room.css', 'map-workbench.js', 'map-workbench.css', 'map-terrain.js',
          'puzzle-studio.js', 'puzzle-studio.css', 'puzzle-engine.js',
          'item-studio.js', 'item-studio.css', 'multi-preview.js', 'npc-studio.js', 'npc-motion.js', 'npc-studio.css', 'atelier.js', 'atelier.css', 'model-studio.js', 'model-studio.css', 'model-library.js', 'model-library.css',
          'movement-core.js', 'quest-playthrough.js', 'dialog-registry.js', 'walk-preview.js', 'walk-preview.css', 'landscape-brush.js',
          'performance-lab.js', 'performance-lab.css', 'incident-plot.js', 'world-inspector.js', 'world-inspector.css', 'time-machine.js',
          'studio-gumps.js', 'studio-gumps.css', 'studio-gump-samples.json', 'script-studio/workspace.css', 'script-studio/workspace.js']).has(name)) {
          res.writeHead(404); res.end('not found'); return;
        }
        if (name !== 'admin.css' && !readSession(req)) {
          res.writeHead(401); res.end('unauthorized'); return;
        }
        if (name==='script-studio/workspace.js' || name==='model-studio.js') {
          const {code,etag}=await (name==='model-studio.js' ? modelStudioBundle() : studioBundle());
          res.setHeader('etag',etag);
          res.setHeader('cache-control','private, no-cache');
          if (req.headers['if-none-match']===etag) { res.writeHead(304); res.end(); return; }
          res.writeHead(200,{'content-type':'application/javascript; charset=utf-8'});
          res.end(code);
          return;
        }
        const full = DIRECTOR_MEDIA.has(name) ? path.join(CLIENT_ASSETS_DIR,'../custom',DIRECTOR_MEDIA.get(name),name)
          : name === 'puzzle-engine.js' ? path.join(HERE, '../../../scripts/src/_puzzle-engine.js')
          : name === 'movement-core.js' ? path.join(HERE, '../world/movement-core.js')
          : name === 'quest-playthrough.js' ? path.join(HERE, '../systems/quests/quests.js')
          : name === 'dialog-registry.js' ? path.join(HERE, '../systems/quests/dialog-registry.js')
          : path.join(ADMIN_ASSETS_DIR, name);
        try {
          sendCachedStatic(
            req, res, full,
            name.endsWith('.css') ? 'text/css; charset=utf-8'
              : name.endsWith('.mp3') ? 'audio/mpeg' : name.endsWith('.webp') ? 'image/webp'
              : name.endsWith('.json') ? 'application/json; charset=utf-8' : 'application/javascript; charset=utf-8',
          );
        } catch { res.writeHead(404); res.end('not found'); }
        return;
      }

      // Shared ESM passthrough — exposes `apps/client/src/shared/*.js`
      // so the admin editor can `import { worldToScreen } from
      // '/shared/iso.js'` instead of inlining a copy that drifts. Same
      // session gate as /assets/. We deliberately ONLY expose the
      // `shared/` subtree (not the whole client src) so a future
      // refactor that moves a shared file OUT of the directory makes
      // the leak loud, not silent.
      if (req.method === 'GET' && req.url?.startsWith('/shared/')) {
        if (!readSession(req)) { res.writeHead(401); res.end('unauthorized'); return; }
        const reqPath = new URL(req.url, 'http://x').pathname;
        const rel = decodeURIComponent(reqPath.replace(/^\/shared\//, ''));
        const full = safeJoin(SHARED_DIR, rel);
        if (!full) { res.writeHead(400); res.end('bad path'); return; }
        let st = null;
        try { st = fs.statSync(full); } catch { res.writeHead(404); res.end('not found'); return; }
        if (!st.isFile()) { res.writeHead(404); res.end('not a file'); return; }
        const ext = path.extname(full).toLowerCase();
        const mime = ASSET_MIMES[ext] ?? 'application/octet-stream';
        res.writeHead(200, {
          'content-type': mime,
          'content-length': st.size,
          // Short cache: shared modules change as we evolve them; we
          // want a refresh to pick up the new code without operators
          // having to clear browser cache. 60 s is enough to coalesce
          // a burst of imports during a single page load.
          'cache-control': 'public, max-age=60',
        });
        sendStream(res, fs.createReadStream(full));
        return;
      }

      // Static asset passthrough — serves the extractor output from
      // apps/client/public/assets so the iso editor can fetch atlases
      // without a separate dev server. Path-traversal guarded.
      if (req.method === 'GET' && req.url?.startsWith('/assets/')) {
        if (!readSession(req)) { res.writeHead(401); res.end('unauthorized'); return; }
        const reqPath = new URL(req.url, 'http://x').pathname;
        const rel = decodeURIComponent(reqPath.replace(/^\/assets\//, ''));
        // Reject any traversal — must stay inside CLIENT_ASSETS_DIR.
        const full = safeJoin(CLIENT_ASSETS_DIR, rel);
        if (!full) { res.writeHead(400); res.end('bad path'); return; }
        let st = null;
        try { st = fs.statSync(full); } catch { res.writeHead(404); res.end('not found'); return; }
        if (!st.isFile()) { res.writeHead(404); res.end('not a file'); return; }
        const ext = path.extname(full).toLowerCase();
        const mime = ASSET_MIMES[ext] ?? 'application/octet-stream';
        const etag = `W/"${st.size.toString(16)}-${Math.trunc(st.mtimeMs).toString(16)}"`;
        const normalizedRel = rel.replace(/\\/g, '/');
        const mutable = rel.startsWith(`overrides${path.sep}`) || rel.startsWith('overrides/')
          || normalizedRel === 'mobiles-atlas-index.json'
          || MUTABLE_CLIENT_ASSETS.has(normalizedRel);
        const immutableShard = /^mobiles-atlas-bodies-[a-f0-9-]+\.json$/i.test(normalizedRel)
          || /^mobiles-atlas-page-\d+-[a-f0-9]{16}\.(?:png|ktx2)$/i.test(normalizedRel);
        res.setHeader('etag', etag);
        res.setHeader('accept-ranges', 'bytes');
        res.setHeader('cache-control', mutable
          ? 'private, no-cache'
          : (immutableShard ? 'public, max-age=31536000, immutable' : 'public, max-age=3600'));
        if (req.headers['if-none-match'] === etag) {
          res.writeHead(304); res.end(); return;
        }
        const rangeHeader = String(req.headers.range ?? '');
        if (rangeHeader) {
          const match = /^bytes=(\d*)-(\d*)$/i.exec(rangeHeader);
          let start = match && match[1] ? Number(match[1]) : 0;
          let end = match && match[2] ? Number(match[2]) : st.size - 1;
          if (match && !match[1] && match[2]) {
            start = Math.max(0, st.size - Number(match[2]));
            end = st.size - 1;
          }
          if (!match || (!match[1] && !match[2]) || !Number.isSafeInteger(start) || !Number.isSafeInteger(end)
              || start < 0 || end < start || start >= st.size) {
            res.writeHead(416, { 'content-range': `bytes */${st.size}` }); res.end(); return;
          }
          end = Math.min(end, st.size - 1);
          res.writeHead(206, { 'content-type': mime, 'content-length': end - start + 1,
            'content-range': `bytes ${start}-${end}/${st.size}` });
          sendStream(res, fs.createReadStream(full, { start, end }));
          return;
        }
        const compressible = st.size >= 4096 && ['.json', '.js', '.mjs', '.css', '.svg'].includes(ext);
        const accepted = String(req.headers['accept-encoding'] ?? '');
        if (compressible && /(?:^|,|\s)br(?:\s|,|$)/i.test(accepted)) {
          res.writeHead(200, {
            'content-type': mime, 'content-encoding': 'br', vary: 'accept-encoding',
          });
          sendStream(res, fs.createReadStream(full), zlib.createBrotliCompress({
            params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 4, [zlib.constants.BROTLI_PARAM_SIZE_HINT]: st.size },
          }));
          return;
        }
        if (compressible && /(?:^|,|\s)gzip(?:\s|,|$)/i.test(accepted)) {
          res.writeHead(200, {
            'content-type': mime, 'content-encoding': 'gzip', vary: 'accept-encoding',
          });
          sendStream(res, fs.createReadStream(full), zlib.createGzip({ level: 3 }));
          return;
        }
        res.writeHead(200, {
          'content-type': mime,
          'content-length': st.size,
        });
        sendStream(res, fs.createReadStream(full));
        return;
      }

      // Auth endpoints — handled inline (don't need the route table).
      if (process.env.UO_LAB_CHILD === '1' && req.url === '/api/auth/lab' && req.method === 'POST') {
        if (!sameOrigin(req, req.headers.origin)) {
          json(res, 403, { error: 'same-origin login required' }); return;
        }
        const body = await readBody(req);
        const grant = opts.sharedCtx?.laboratory?.access.exchange(body?.ticket);
        if (!grant) { json(res, 401, { error: 'Open GM Land again from the main panel.' }); return; }
        const tok = makeSession(grant.login, 'staff', grant.role, grant);
        res.setHeader('set-cookie',
          `${COOKIE_NAME}=${tok}; ${cookieAttributes}; Max-Age=${SESSION_TTL_MS / 1000}`);
        json(res, 200, { game: grant.game, ws: grant.ws });
        return;
      }
      if (req.url === '/api/auth/login' && req.method === 'POST') {
        if (req.headers.origin && !sameOrigin(req, req.headers.origin)) {
          json(res, 403, { error: 'cross-origin login rejected' }); return;
        }
        const body = await readBody(req);
        const { username, password } = body || {};
        if (!username || !password) {
          json(res, 400, { error: 'username + password required' }); return;
        }
        const r = await verifyRequest(req, res, String(username), String(password));
        if (!r) return;
        if (!r.ok) {
          json(res, 401, { error: 'unauthorized', reason: 'invalid credentials' });
          return;
        }
        const tok = makeSession(r.account, r.source, r.accessLevel);
        res.setHeader('set-cookie',
          `${COOKIE_NAME}=${tok}; ${cookieAttributes}; Max-Age=${SESSION_TTL_MS / 1000}`);
        json(res, 200, { ok: true, account: r.account, source: r.source });
        return;
      }
      if (req.url === '/api/auth/logout' && req.method === 'POST') {
        if (!sameOrigin(req, req.headers.origin || req.headers.referer || '')) {
          json(res, 403, { error: 'same-origin logout required' }); return;
        }
        const sess = readSession(req);
        if (sess) {
          sessions.delete(sess.token);
          opts.sharedCtx?.gmLand?.revokeSession?.(sess.token);
        }
        res.setHeader('set-cookie', `${COOKIE_NAME}=; ${cookieAttributes}; Max-Age=0`);
        json(res, 200, { ok: true }); return;
      }
      if (req.url === '/api/auth/me' && req.method === 'GET') {
        const sess = readSession(req);
        if (!sess) { json(res, 401, { error: 'no session' }); return; }
        const acc = accountsApi?.accounts?.get?.(sess.account.toLowerCase());
        const characters = resolveAdminCharacters({ world: opts.sharedCtx?.world, accounts: accountsApi }, sess.account)
          .map(({ slot, name, mobileSerial, online }) => ({ slot, name, mobileSerial, online }));
        json(res, 200, {
          account: sess.account,
          displayName: sess.displayName,
          accessLevel: sess.accessLevel ?? acc?.accessLevel ?? 'Admin',
          scopes: scopesFor(sess.accessLevel ?? acc?.accessLevel ?? 'Admin'),
          freshAuthUntil: sess.freshUntil,
          characters,
          characterSlots: opts.sharedCtx?.config?.characterSlots ?? 5,
        });
        return;
      }
      if (req.url === '/api/auth/reauth' && req.method === 'POST') {
        const sess = readSession(req);
        if (!sess) { json(res, 401, { error: 'no session' }); return; }
        if (sess.source === 'staff') {
          json(res, 403, { error: 'Use Confirm access in the main GM Land tab.' }); return;
        }
        const origin = req.headers.origin || req.headers.referer || '';
        if (!sameOrigin(req, origin)) {
          json(res, 403, { error: 'same-origin reauthentication required' }); return;
        }
        const body = await readBody(req);
        const verified = await verifyRequest(req, res, sess.account, String(body?.password ?? ''));
        if (!verified) return;
        if (readSession(req)?.token !== sess.token || !verified.ok || verified.source !== sess.source || verified.account.toLowerCase() !== sess.account.toLowerCase()) {
          json(res, 401, { error: 'reauthentication failed' }); return;
        }
        const stored = sessions.get(sess.token);
        stored.freshUntil = Date.now() + FRESH_AUTH_MS;
        opts.sharedCtx?.gmLand?.confirmSession?.(sess.token, stored.freshUntil);
        operational.recordAudit('admin.reauth', { actor: sess.account, target: 'admin-panel' });
        json(res, 200, { ok: true, freshAuthUntil: stored.freshUntil });
        return;
      }

      // API
      if (req.url?.startsWith('/api/')) {
        const u = new URL(req.url, 'http://admin.local');
        const route = `${req.method} ${u.pathname}`;
        const handler = matchRoute(handlers, route);
        if (!handler) { json(res, 404, { error: 'route not found', route }); return; }
        const sess = readSession(req);
        if (!sess) { json(res, 401, { error: 'unauthorized', reason: 'no session — POST /api/auth/login first' }); return; }
        const needed = requiredRank(req.method, u.pathname);
        if (process.env.UO_LAB_CHILD === '1' && req.method !== 'GET' &&
            ['/api/assets/', '/api/nodeuo/releases', '/api/studio/server-source',
             '/api/studio/client-gump','/api/studio/client-models','/api/studio/profiles','/api/operations/tests'].some(prefix=>u.pathname.startsWith(prefix))) {
          json(res, 403, { error: 'Shared assets and releases are read only in GM Land.' });
          return;
        }
        if (accessRank(sess.accessLevel) < needed) {
          operational.recordAudit('admin.denied', {
            actor: sess.account, target: u.pathname,
            detail: `needs-rank=${needed}`, ok: false,
          });
          json(res, 403, { error: 'forbidden', requiredRank: needed, accessLevel: sess.accessLevel });
          return;
        }
        // CSRF / cross-origin defence for mutating verbs. SameSite=Lax
        // already blocks classic CSRF, but an XSS on any localhost site
        // could still call us. Require Origin (or Referer) to match
        // the panel's own host on POST/PUT/PATCH/DELETE. Bug-hunt #2 C4.
        if (req.method !== 'GET') {
          const ownHost = req.headers.host ?? '';
          const origin = req.headers.origin || req.headers.referer || '';
          // Bug-hunt #10 #12: was `if (origin) { ... }` — a request with
          // NO Origin header (curl, custom client, header-stripping
          // service-worker) silently bypassed the check. Defense in
          // depth: require Origin/Referer on every mutating verb.
          if (!origin) {
            json(res, 403, { error: 'missing Origin header on mutating verb' });
            return;
          }
          if (!sameOrigin(req, origin)) {
            json(res, 403, { error: 'cross-origin write rejected', origin, expected: ownHost });
            return;
          }
        }
        if (requiresFreshAuth(req.method, u.pathname) && Number(sess.freshUntil) < Date.now()) {
          if (sess.source === 'staff') {
            json(res, 403, { error: 'Use Confirm access in the main GM Land tab, then retry.' });
            return;
          }
          json(res, 428, { error: 'fresh authentication required', reauth: '/api/auth/reauth' });
          return;
        }
        let body = null;
        if (req.method === 'POST' || req.method === 'PUT' || req.method === 'PATCH' || req.method === 'DELETE') {
          // A single ServUO placement catalogue can exceed 8 MiB, especially
          // when sent as escaped, indented JSON by the legacy editor.
          const largeCatalogue = ['/api/data-tree/file','/api/data/file','/api/studio/validate'].includes(u.pathname);
          body = await readBody(req, largeCatalogue ? 32 : 8);
        }
        let idempotencyEntryKey = '';
        let idempotencyFingerprint = '';
        if (req.method !== 'GET') {
          const key = String(req.headers['x-idempotency-key'] ?? '');
          if (key && !/^[a-zA-Z0-9._:-]{8,160}$/.test(key)) {
            json(res, 400, { error: 'invalid idempotency key' }); return;
          }
          const issuesSecret = u.pathname === '/api/gm-land/launch'
            || (u.pathname === '/api/gm-land/control' && ['invite', 'credentials'].includes(body?.action));
          if (key && !issuesSecret) {
            idempotencyEntryKey = `${sess.account}:${key}`;
            idempotencyFingerprint = crypto.createHash('sha256')
              .update(`${req.method}\n${u.pathname}${u.search}\n${JSON.stringify(body, replacerForBigInt)}`)
              .digest('base64url');
            let replay = idempotency.get(idempotencyEntryKey);
            if (replay?.expires < Date.now()) {
              idempotency.delete(idempotencyEntryKey);
              replay = null;
            }
            if (replay) {
              if (replay.fingerprint !== idempotencyFingerprint) {
                json(res, 409, { error: 'idempotency key was already used for another mutation', conflict: true }); return;
              }
              if (replay.pending) {
                json(res, 409, { error: 'mutation with this idempotency key is still running', conflict: true }); return;
              }
              res.setHeader('x-idempotency-replay', '1');
              json(res, replay.status, replay.result); return;
            }
            if (idempotency.size >= 4096) {
              json(res, 503, { error: 'idempotency capacity reached, retry later' }); return;
            }
            idempotency.set(idempotencyEntryKey, {
              fingerprint: idempotencyFingerprint, pending: true, expires: Date.now() + 5 * 60_000,
            });
          }
        }
        const requestStartedAt = performance.now();
        try {
          const result = await handler.run({
            req, res, params: handler.params, query: u.searchParams, body,
            session: sess,
            authorizeLab: labAuthority(sess.token),
          });
          operational.recordAdminRequest(route, performance.now() - requestStartedAt, result?.error ? 400 : 200);
          if (result !== undefined && !res.writableEnded) {
            let serializedResult = null;
            if (req.method === 'GET') {
              // Serialize once: previously ETag generation and `json()` each
              // walked large editor/map responses independently.
              serializedResult = JSON.stringify(result, replacerForBigInt);
              const etag = etagForText(serializedResult);
              res.setHeader('etag', etag);
              res.setHeader('cache-control', 'private, no-cache');
              if (req.headers['if-none-match'] === etag) {
                res.writeHead(304); res.end(); return;
              }
            } else {
              operational.recordAudit('admin.mutation', {
                actor: sess.account,
                target: `${req.method} ${u.pathname}`,
                detail: JSON.stringify({
                  correlationId: req.adminCorrelationId,
                  undoId: result?.auditUndoId ?? result?.undoId ?? null,
                  before: result?.before ?? null,
                  after: result?.after ?? safeAuditValue(body),
                  ok: !result?.error,
                }),
                ok: !result?.error,
              });
            }
            const status = result?.error ? (result.conflict ? 409 : 400) : 200;
            if (idempotencyEntryKey) {
              idempotency.set(idempotencyEntryKey, {
                fingerprint: idempotencyFingerprint, status, result, expires: Date.now() + 5 * 60_000,
              });
              while (idempotency.size > 4096) idempotency.delete(idempotency.keys().next().value);
            }
            json(res, status, result, serializedResult);
          }
        } catch (e) {
          operational.recordAdminRequest(route, performance.now() - requestStartedAt, 500);
          console.error('[admin] %s threw (request %s):', route, req.adminCorrelationId, e);
          if (!res.writableEnded) json(res, 500, {
            error: 'handler-threw', message: 'Internal server error', correlationId: req.adminCorrelationId,
          });
        } finally {
          if (idempotencyEntryKey && idempotency.get(idempotencyEntryKey)?.pending) {
            idempotency.delete(idempotencyEntryKey);
          }
        }
        return;
      }

      res.writeHead(404, { 'content-type': 'text/plain' });
      res.end('not found');
    } catch (e) {
      const status = Number(e?.statusCode) || (e instanceof URIError ? 400 : 500);
      // Expected request errors are returned as structured 4xx responses.
      if (status >= 500) console.error('[admin] dispatch failed:', e);
      try {
        if (status === 400 || status === 413 || status === 415) {
          json(res, status, { error: e.message });
        } else {
          res.writeHead(500); res.end('internal error');
        }
      } catch { /* socket dead */ }
    }
  });

  server.listen(port, host, () => {
    console.log(`[admin] panel on http://${host === '0.0.0.0' ? 'localhost' : host}:${port}/  (login at /login)`);
  });
  server.once('close', () => {
    lifetime.abort();
    if (typeof sessionSweep?.cancel === 'function') sessionSweep.cancel();
    else clearInterval(sessionSweep);
  });
  return server;
}

// ---- helpers ---------------------------------------------------------------

function json(res, status, body, serialized = null) {
  const payload = serialized ?? JSON.stringify(body, replacerForBigInt);
  const headers = { 'content-type': 'application/json; charset=utf-8' };
  const accepted = res.uoAcceptEncoding ?? '';
  if (payload.length >= 4096 && /(?:^|,|\s)br(?:\s|,|$)/i.test(accepted)) {
    headers['content-encoding'] = 'br';
    headers.vary = 'accept-encoding';
    res.writeHead(status, headers);
    sendStream(res, Readable.from([payload]), zlib.createBrotliCompress({
      params: {
        [zlib.constants.BROTLI_PARAM_QUALITY]: 4,
        [zlib.constants.BROTLI_PARAM_SIZE_HINT]: Buffer.byteLength(payload),
      },
    }));
    return;
  }
  if (payload.length >= 4096 && /(?:^|,|\s)gzip(?:\s|,|$)/i.test(accepted)) {
    headers['content-encoding'] = 'gzip';
    headers.vary = 'accept-encoding';
    res.writeHead(status, headers);
    sendStream(res, Readable.from([payload]), zlib.createGzip({ level: 3 }));
    return;
  }
  headers['content-length'] = Buffer.byteLength(payload);
  res.writeHead(status, headers);
  res.end(payload);
}

function sendStream(res, source, ...transforms) {
  // A regenerated/deleted asset or a disconnected browser must close the
  // entire pipeline instead of leaving an unhandled read/compression error.
  pipeline(source, ...transforms, res, () => {});
}

function replacerForBigInt(_k, v) {
  if (typeof v === 'bigint') return v.toString();
  return v;
}

function readBody(req, maxMiB = 8) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    let settled = false;
    const MAX = maxMiB * 1024 * 1024;
    req.on('data', (c) => {
      if (settled) return;
      total += c.length;
      if (total > MAX) {
        settled = true;
        const error = new Error('payload too large');
        error.statusCode = 413;
        reject(error);
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => {
      if (settled) return;
      settled = true;
      const raw = Buffer.concat(chunks).toString('utf8');
      if (!raw) { resolve(null); return; }
      try { resolve(JSON.parse(raw)); }
      catch {
        const error = new Error('invalid JSON body');
        error.statusCode = 400;
        reject(error);
      }
    });
    req.on('error', (error) => {
      if (settled) return;
      settled = true;
      reject(error);
    });
  });
}

function matchRoute(handlers, route) {
  const [method, rawPath] = route.split(' ');
  for (const h of handlers) {
    if (h.method !== method) continue;
    const params = matchPattern(h.path, rawPath);
    if (params) return { run: h.run, params };
  }
  return null;
}

function matchPattern(pattern, actual) {
  const pp = pattern.split('/').filter(Boolean);
  const ap = actual.split('/').filter(Boolean);
  if (pp.length !== ap.length) return null;
  const out = {};
  for (let i = 0; i < pp.length; i++) {
    if (pp[i].startsWith(':')) out[pp[i].slice(1)] = decodeURIComponent(ap[i]);
    else if (pp[i] !== ap[i]) return null;
  }
  return out;
}
