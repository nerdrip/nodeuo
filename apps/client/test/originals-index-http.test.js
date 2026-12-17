import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { get, createServer } from 'node:http';
import { once } from 'node:events';
import { mkdir, mkdtemp, readFile, readdir, rm, stat, truncate, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { brotliDecompressSync, gunzipSync } from 'node:zlib';
import { ORIGINALS_INDEX, precompressOriginalsIndex, serveOriginalsIndex } from '../scripts/originals-index-http.mjs';

const original = Buffer.from(JSON.stringify({ schemaVersion: 2, rows: 'a'.repeat(8192) }));
let root, file, server;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'uo-catalogue-'));
  file = join(root, ORIGINALS_INDEX);
  await mkdir(dirname(file), { recursive: true });
  server = createServer((request, response) => {
    response.setHeader('Vary', 'Origin');
    serveOriginalsIndex(root, request, response, request.url === '/preview');
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
});
afterEach(async () => {
  server.close();
  await once(server, 'close');
  await rm(root, { force: true, recursive: true });
});

// Use raw HTTP. fetch would silently decompress the exact bytes under test.
function request(accept, { preview = false, method = 'GET', etag } = {}) {
  const headers = {};
  if (accept !== undefined) headers['accept-encoding'] = accept;
  if (etag) headers['if-none-match'] = etag;
  return new Promise((resolve, reject) => {
    get({
      host: '127.0.0.1', port: server.address().port, path: preview ? '/preview' : '/dev',
      method, headers, agent: false,
    }, response => {
      const chunks = [];
      response.on('data', chunk => chunks.push(chunk));
      response.on('error', reject);
      response.on('end', () => resolve({
        status: response.statusCode, headers: response.headers, body: Buffer.concat(chunks),
      }));
    }).on('error', reject);
  });
}

describe('Originals catalogue transfer', () => {
  it('probes installation without a body and sees new publications and removal', async () => {
    expect((await request('gzip', { method: 'HEAD' })).status).toBe(204);
    await writeFile(file, '');
    expect((await request('gzip')).status).toBe(204);
    await writeFile(file, original);
    const head = await request('gzip', { method: 'HEAD' });
    expect(head.status).toBe(200);
    expect(head.headers['content-type']).toBe('application/json');
    expect(+head.headers['content-length']).toBe(original.length);
    expect(head.headers['cache-control']).toBe('no-store');
    expect(head.body.length).toBe(0);
    const first = await request('GZIP, deflate');
    expect(first.headers.etag).toBe(head.headers.etag);
    expect(first.headers.vary).toContain('Origin');
    expect(first.headers.vary).toContain('Accept-Encoding');
    expect(first.headers['content-encoding']).toBe('gzip');
    expect(first.headers['content-length']).toBeUndefined();
    expect(gunzipSync(first.body).equals(original)).toBe(true);
    expect((await request('gzip', { etag: head.headers.etag })).status).toBe(304);
    await writeFile(file, '{"schemaVersion":1}');
    const updated = await request('gzip', { etag: head.headers.etag });
    expect(updated.status).toBe(200);
    expect(updated.headers.etag).not.toBe(head.headers.etag);
    expect(JSON.parse(updated.body)).toEqual({ schemaVersion: 1 });
    await rm(file);
    expect((await request('gzip')).status).toBe(204);
  });

  it('honours exclusions, identity preference, wildcard and unsupported encodings', async () => {
    await writeFile(file, original);
    for (const accept of [undefined, '', 'br', 'x-gzip-test', 'gzip; Q=0, *;q=1',
      'gzip;q=0.4, identity;q=0.6', 'gzip;q=invalid', 'gzip;q=0, gzip', 'br;q=1, gzip;q=0.000']) {
      const response = await request(accept, { preview: true });
      expect(response.status).toBe(200);
      expect(response.headers['content-encoding']).toBeUndefined();
      expect(response.body.equals(original)).toBe(true);
    }
    expect((await request('gzip; q=0, identity;q=0')).status).toBe(406);
    expect((await request('*;q=0')).status).toBe(406);
    expect((await request('gzip;q=0.3, *;q=0')).headers['content-encoding']).toBe('gzip');
    expect((await request('*')).headers['content-encoding']).toBe('gzip');
  });

  it('precompresses above the usual 12 MiB limit and drops sidecars above 128 MiB', async () => {
    // Extend the fixture without allocating a catalogue-sized buffer.
    const MiB = 1024 * 1024;
    await writeFile(file, original);
    await truncate(file, 12 * MiB + 1);
    await precompressOriginalsIndex(root);
    for (const suffix of ['.gz', '.br']) {
      expect((await stat(file + suffix)).size).toBeGreaterThan(0);
    }
    await truncate(file, 128 * MiB + 1);
    await precompressOriginalsIndex(root);
    expect(await readdir(dirname(file))).toEqual(['index.json']);
    const head = await request('gzip, br', { method: 'HEAD', preview: true });
    expect(+head.headers['content-length']).toBe(128 * MiB + 1);
  });

  it('serves a fresh sidecar once, falls back on changes and prunes obsolete files', async () => {
    await writeFile(file, original);
    await precompressOriginalsIndex(root);
    const before = await stat(file + '.br');
    await precompressOriginalsIndex(root);
    expect((await stat(file + '.br')).mtimeMs).toBe(before.mtimeMs);
    const br = await request('gzip, br', { preview: true });
    expect(br.headers['content-encoding']).toBe('br');
    expect(br.body.equals(await readFile(file + '.br'))).toBe(true);
    expect(brotliDecompressSync(br.body).equals(original)).toBe(true);
    const gz = await request('gzip, br;q=0.2', { preview: true });
    expect(gz.headers['content-encoding']).toBe('gzip');
    expect(+gz.headers['content-length']).toBe(gz.body.length);
    expect(gz.body.equals(await readFile(file + '.gz'))).toBe(true);
    expect(gunzipSync(gz.body).equals(original)).toBe(true);
    const replacement = Buffer.from(original.toString().replaceAll('a', 'b'));
    await writeFile(file, replacement);
    const stale = await request('gzip, br', { preview: true });
    expect(stale.headers['content-encoding']).toBe('gzip');
    expect(gunzipSync(stale.body).equals(replacement)).toBe(true);
    await truncate(file, 0);
    await precompressOriginalsIndex(root);
    expect(await readdir(dirname(file))).toEqual(['index.json']);
  });
});
