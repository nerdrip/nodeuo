import http from 'node:http';
import { once } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { startAdminServer } from '../src/admin/admin-server.js';
import { CLIENT_GUMPS_KEY, validateClientGumps } from '../src/admin/client-gump-catalog.js';
import { ContentProfileStore } from '../src/admin/content-profile-store.js';
import { validateServerGumpFile } from '../src/admin/route-helpers.js';

const endpoint = '/api/studio/client-gump-definitions';
const visual = 'config/gumps.json';
const linked = 'config/server-gump-catalog.json';
const catalog = JSON.parse(fs.readFileSync(new URL('../../client/public/client-gumps.json', import.meta.url), 'utf8'));
const tempDirs = [];
const servers = [];

afterEach(async () => {
  vi.restoreAllMocks();
  for (const server of servers.splice(0)) await new Promise(resolve => server.close(resolve));
  for (const dir of tempDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

async function isolatedPanel({ serverCatalogues = false } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nodeuo-gump-studio-'));
  tempDirs.push(root);
  const scriptsDir = path.join(root, 'scripts');
  const saveDir = path.join(root, 'save');
  const clientAppDir = path.join(root, 'client');
  const publicDir = path.join(clientAppDir, 'public');
  const dist = path.join(clientAppDir, 'dist');
  const source = path.join(publicDir, 'client-gumps.json');
  const built = path.join(dist, 'client-gumps.json');
  const manifest = path.join(dist, '.nodeuo-public-assets.json');
  for (const dir of [scriptsDir, saveDir, publicDir, dist]) fs.mkdirSync(dir, { recursive: true });
  if (serverCatalogues) {
    const data = path.join(scriptsDir, 'data');
    fs.mkdirSync(path.join(data, 'config'), { recursive: true });
    for (const file of [visual, linked]) {
      fs.copyFileSync(new URL('../../scripts/src/data/' + file, import.meta.url), path.join(data, file));
    }
  }
  const seed = JSON.stringify(catalog, null, 2) + '\n';
  fs.writeFileSync(source, seed);
  fs.writeFileSync(manifest, JSON.stringify({ schema: 1, files: { 'client-gumps.json': '1:1' } }));
  fs.writeFileSync(built, seed);
  fs.writeFileSync(built + '.br', zlib.brotliCompressSync(seed));
  fs.writeFileSync(built + '.gz', zlib.gzipSync(seed));

  const server = startAdminServer({
    port: 0, host: '127.0.0.1', user: 'studio', pass: 'test-password',
    sharedCtx: { world: { mobiles: new Map(), items: new Map() } },
    scriptsDir, saveDir, clientAppDir, accounts: { accounts: new Map() },
  });
  servers.push(server);
  if (!server.listening) await once(server, 'listening');
  const base = `http://127.0.0.1:${server.address().port}`;
  // One real keep-alive connection per ephemeral listener. Finish reading
  // each response before the next request, including the 401 and 404 probes.
  const agent = new http.Agent({ keepAlive: true, maxSockets: 1 });
  server.once('close', () => agent.destroy());
  const request = async (url, { method = 'GET', headers, body } = {}) => {
    const req = http.request(base + url, { agent, method, headers });
    const incoming = once(req, 'response');
    req.end(body);
    const [response] = await incoming;
    response.setEncoding('utf8');
    let text = '';
    for await (const chunk of response) text += chunk;
    return { status: response.statusCode, headers: response.headers, text };
  };
  const login = await request('/api/auth/login', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username: 'studio', password: 'test-password' }),
  });
  expect(login.status).toBe(200);
  const cookie = login.headers['set-cookie'][0].split(';', 1)[0];
  const api = async (method, url, body) => {
    const response = await request(url, {
      method, headers: { cookie, origin: base, 'content-type': 'application/json' }, body: JSON.stringify(body),
    });
    return { status: response.status, data: JSON.parse(response.text) };
  };
  return { api, source, built, manifest, saveDir, request, cookie };
}

function checkBuild(source, built) {
  const raw = fs.readFileSync(source);
  expect(fs.readFileSync(built).equals(raw)).toBe(true);
  expect(zlib.brotliDecompressSync(fs.readFileSync(built + '.br')).equals(raw)).toBe(true);
  expect(zlib.gunzipSync(fs.readFileSync(built + '.gz')).equals(raw)).toBe(true);
}

describe('reversible gump layouts', () => {
  const label = { type: 'label', x: 10, y: 20, text: 'Hello' };
  const server = { definitionId: 'welcome', width: 240, height: 100, controls: [label] };
  const client = { definitionId: 'client:sample', scope: 'client', className: 'SampleGump' };
  const withLayer = (base, changes, enabled = true) => ({ ...base, override: { enabled, changes } });

  it('rejects malformed, unknown and identity edits even when disabled', () => {
    for (const override of [null, [], {}, { enabled: false }, { enabled: 1, changes: {} },
      { enabled: true, changes: [] }, { enabled: false, changes: {}, typo: true }]) {
      expect(validateClientGumps([{ ...client, override }]).ok).toBe(false);
      expect(validateServerGumpFile(visual, [{ ...server, override }]).ok).toBe(false);
    }
    for (const key of ['definitionId', 'scope', 'className', 'source', 'mode', 'gumpId', 'enabled', 'typo']) {
      const changes = { [key]: 'other' };
      expect(validateClientGumps([withLayer(client, changes, false)]).errors.join(), key).toContain(key);
      expect(validateServerGumpFile(visual, [withLayer(server, changes, false)]).errors.join(), key).toContain(key);
    }
    for (const changes of [{ frame: [] }, { controls: [] }, { behavior: { canMove: 1 } },
      { controlOverrides: null }, { controlOverrides: [{ path: '0' }, { path: [0] }] }]) {
      expect(validateClientGumps([withLayer(client, changes)]).ok).toBe(false);
    }
    for (const changes of [{ controlOverrides: [] }, { width: 10 }, { x: '10' }, { noClose: 1 },
      { controls: [{ type: 'button' }] }, { controls: [{ type: 'unsupported' }] }]) {
      expect(validateServerGumpFile(visual, [withLayer(server, changes)]).ok).toBe(false);
    }
  });

  it('validates base and candidate independently and replaces whole control lists', () => {
    const entry = { type: 'textentry', entryId: 7 };
    const record = withLayer({ ...server, controls: [entry] }, { controls: [{ ...entry, x: 10 }] });
    expect(validateServerGumpFile(visual, [record])).toMatchObject({ ok: true, warnings: [] });
    expect(record.controls).toEqual([entry]);
    expect(validateServerGumpFile(visual, [withLayer({ ...server, width: 5 }, { width: 100 })]).ok).toBe(false);
    expect(validateClientGumps([withLayer({ ...client, frame: { opacity: -1 } }, { frame: {} })]).ok).toBe(false);
    const source = { ...server, mode: 'source-linked', scope: 'server', enabled: false };
    expect(validateServerGumpFile(linked, [withLayer(source, { x: 9 })]).ok).toBe(true);
    expect(validateServerGumpFile(linked, [withLayer(source, { controls: [] })]).ok).toBe(false);
    const empty = { ...source, controls: [] };
    expect(validateServerGumpFile(linked, [empty]).ok).toBe(true);
    expect(validateServerGumpFile(linked, [withLayer(empty, {}, false)]).ok).toBe(true);
    expect(validateServerGumpFile(linked, [withLayer(empty, {})]).ok).toBe(false);
    expect(validateServerGumpFile(linked, [withLayer(empty, { controls: [label] })]).ok).toBe(true);
  });

  it('round-trips both states and removal through Studio without flattening any catalogue', async () => {
    const { api, source, built } = await isolatedPanel({ serverCatalogues: true });
    for (const file of [CLIENT_GUMPS_KEY, visual, linked]) {
      const local = file === CLIENT_GUMPS_KEY;
      const url = local ? endpoint : '/api/data-tree/file?path=' + encodeURIComponent(file);
      const { data: opened } = await api('GET', url);
      const original = opened.data;
      const data = structuredClone(original);
      let expectedMtime = opened.mtime;
      const validate = () => api('POST', '/api/studio/validate', { domain: 'gumps', file, data });
      const publish = () => api('PUT', url, { data, expectedMtime });
      const invalid = local ? { controlOverrides: [{ path: '0', fontSize: 64 }] } : { controls: [{ type: 'button' }] };
      data[0] = withLayer(original[0], invalid, false);
      const draft = await validate();
      expect(draft.data.ok, file).toBe(false);
      const rejected = { status: 400, data: { phase: 'validate', errors: draft.data.errors } };
      expect(await publish(), file).toMatchObject(rejected);
      if (!local) {
        expect(await api('POST', '/api/data/file', { rel: file, content: JSON.stringify(data) })).toMatchObject(rejected);
      }
      expect((await api('GET', url)).data).toEqual(opened);
      const changes = local
        ? { frame: { enabled: true, width: 380 }, behavior: { enabled: true, canClose: false },
          controlOverrides: [{ path: '0', x: 11, fontSize: 18 }] }
        : { x: -1, y: 20, width: 270, height: 190, controls: [label],
          noClose: true, noMove: false, noDispose: false, noResize: true };
      for (const enabled of [true, false, null]) {
        data[0] = enabled === null ? original[0] : withLayer(original[0], changes, enabled);
        expect((await validate()).data, file).toMatchObject({ ok: true, errors: [] });
        const saved = await publish();
        expect(saved, file).toMatchObject({ status: 200, data: { ok: true } });
        expectedMtime = saved.data.mtime;
        expect((await api('GET', url)).data.data).toEqual(data);
        if (local) checkBuild(source, built);
      }
    }
  });
});

describe('local client gump authoring', () => {
  it('serves the editor resources only to authenticated users and keeps server modules private', async () => {
    const { request, cookie } = await isolatedPanel();
    const headers = { cookie };
    for (const [file, type] of [
      ['studio-gumps.js', 'application/javascript'],
      ['studio-gumps.css', 'text/css'],
      ['studio-gump-samples.json', 'application/json'],
    ]) {
      const url = '/admin-assets/' + file;
      const denied = await request(url);
      expect(denied.status, file).toBe(401);
      const response = await request(url, { headers });
      expect(response.status, file).toBe(200);
      expect(response.headers['content-type'], file).toContain(type);
      if (type === 'application/json') expect(JSON.parse(response.text)).toBeInstanceOf(Array);
      else expect(response.text.length).toBeGreaterThan(0);
    }
    const privateModule = await request('/admin-assets/client-gump-catalog.js', { headers });
    expect(privateModule.status).toBe(404);
  });

  it('accepts bundled definitions and inherited bounds, and validates all supported target selectors', () => {
    expect(validateClientGumps(catalog)).toMatchObject({ ok: true, errors: [] });
    const data = [{
      definitionId: 'client:sample', scope: 'client', className: 'SampleGump', type: null,
      frame: { enabled: true, opacity: .8, width: null },
      behavior: { enabled: true, canCloseWithEsc: null },
      controlOverrides: [
        { path: [0, 3], width: null, hue: 0xffffff, fontSize: 16, fontWeight: 600 },
        { controlId: 'ok', itemId: null, y: -3, visible: false },
        { className: 'Label', classIndex: 1, text: 'Wybierz miasto' },
      ],
    }];
    expect(validateClientGumps(data)).toMatchObject({ ok: true, errors: [] });
    for (const [field, value] of Object.entries({
      path: '0.nope', fontSize: 49, fontWeight: 401, hue: 0x1000000, opacity: -1,
      enabled: 'true', visible: 1, alpha: 2, width: -1, height: Infinity, page: 1.5, classIndex: -1,
      gumpId: 65536, itemId: -1, text: 'a'.repeat(16385),
    })) {
      const bad = structuredClone(data);
      bad[0].controlOverrides[0][field] = value;
      expect(validateClientGumps(bad).errors.join(' '), field).toContain(field);
    }
    const duplicate = structuredClone(data);
    duplicate[0].controlOverrides.push({ path: '0/3' });
    expect(validateClientGumps(duplicate).errors.join(' ')).toContain('duplicate');
  });

  it('validates and publishes the local catalogue, guards stale writers, and restores both compressed variants', async () => {
    const { api, source, built, saveDir } = await isolatedPanel();
    const opened = await api('GET', endpoint);
    expect(opened.status).toBe(200);
    const { data, mtime } = opened.data;
    expect(data).toEqual(catalog);
    const first = data[0];
    first.frame = { enabled: true, x: -18, y: 120, opacity: .95 };
    first.behavior = { enabled: true, canMove: true };
    first.controlOverrides = [{ path: '1.2', x: 10, y: null, visible: false, fontSize: 16, fontWeight: 600 }];
    const validate = () => api('POST', '/api/studio/validate', { domain: 'gumps', file: CLIENT_GUMPS_KEY, data });
    const publish = () => api('PUT', endpoint, { expectedMtime: mtime, data });
    first.frame.opacity = 1.1;
    const invalid = await validate();
    expect(invalid.data.ok).toBe(false);
    expect(await publish()).toMatchObject({ status: 400, data: { phase: 'validate', errors: invalid.data.errors } });
    expect(JSON.parse(fs.readFileSync(source, 'utf8'))).toEqual(catalog);
    first.frame.opacity = .95;
    expect(await validate()).toMatchObject({ status: 200, data: { ok: true, errors: [] } });
    const written = await publish();
    expect(written).toMatchObject({ status: 200, data: {
      ok: true, path: CLIENT_GUMPS_KEY, dist: { updated: true }, profile: { changed: true },
    } });
    expect(written.data.mtime).not.toBe(mtime);
    const backup = path.join(saveDir, 'client-gump-backups', written.data.backup);
    expect(JSON.parse(fs.readFileSync(backup, 'utf8'))).toEqual(catalog);
    expect(fs.readdirSync(path.dirname(source))).toEqual(['client-gumps.json']);
    checkBuild(source, built);
    first.frame.x = 91;
    expect(await publish()).toMatchObject({ status: 409, data: { conflict: true, actualMtime: written.data.mtime } });
    const reread = await api('GET', endpoint);
    expect(reread.data.data[0].frame.x).toBe(-18);
    expect(reread.data.data[0].controlOverrides).toEqual(first.controlOverrides);
    expect(reread.data.data.slice(1)).toEqual(catalog.slice(1));
    expect(await api('POST', '/api/studio/profiles/factory-defaults/restore', {}))
      .toMatchObject({ status: 200, data: { ok: true, dist: { updated: true } } });
    expect(JSON.parse(fs.readFileSync(source, 'utf8'))).toEqual(catalog);
    checkBuild(source, built);
  });

  it('does not overwrite an unmanaged build or recreate a deleted catalogue on a stale PUT', async () => {
    const { api, source, built, manifest } = await isolatedPanel();
    fs.unlinkSync(manifest);
    const { data: { mtime, data } } = await api('GET', endpoint);
    data[0].frame.x = 102;
    const saved = await api('PUT', endpoint, { data, expectedMtime: mtime });
    expect(saved).toMatchObject({ status: 200, data: { ok: true, dist: { updated: false } } });
    expect(JSON.parse(fs.readFileSync(built, 'utf8'))).toEqual(catalog);
    fs.unlinkSync(source);
    expect(await api('PUT', endpoint, { data, expectedMtime: saved.data.mtime }))
      .toMatchObject({ status: 409, data: { conflict: true, actualMtime: null } });
    expect(fs.existsSync(source)).toBe(false);
  });

  it('restores the original catalogue if recording its profile fails', async () => {
    const { api, source, built } = await isolatedPanel();
    const { data: { mtime, data } } = await api('GET', endpoint);
    data[0].frame.x = 244;
    vi.spyOn(ContentProfileStore.prototype, 'recordFile').mockImplementationOnce(() => {
      throw new Error('test profile error');
    });
    const result = await api('PUT', endpoint, { data, expectedMtime: mtime });
    expect(result).toMatchObject({ status: 400, data: { rolledBack: true } });
    expect(JSON.parse(fs.readFileSync(source, 'utf8'))).toEqual(catalog);
    checkBuild(source, built);
  });

  it('reports a locked precompressed file and keeps every build encoding on the same revision', async () => {
    const { api, source, built } = await isolatedPanel();
    const { data: { mtime, data } } = await api('GET', endpoint);
    data[0].frame.x = 156;
    const rename = fs.renameSync;
    vi.spyOn(fs, 'renameSync').mockImplementation((from, to) => {
      if (to === built + '.gz') throw new Error('locked sidecar');
      return rename(from, to);
    });
    const result = await api('PUT', endpoint, { data, expectedMtime: mtime });
    expect(result).toMatchObject({ status: 200, data: { ok: true, dist: { updated: false, reason: 'build-update-failed' } } });
    expect(JSON.parse(fs.readFileSync(source, 'utf8'))).toEqual(data);
    expect(JSON.parse(fs.readFileSync(built, 'utf8'))).toEqual(catalog);
    checkBuild(built, built);
    expect(fs.readdirSync(path.dirname(built)).some(name => name.includes('.tmp-'))).toBe(false);
  });
});
