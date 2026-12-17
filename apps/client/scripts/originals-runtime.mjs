import { once } from 'node:events';
import { lstatSync } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
import { Worker } from 'node:worker_threads';
import { CREATURE_SHARD_NAME, CREATURE_SHARD_ROOT } from './originals-creature-catalog.mjs';
import { REST_SHARD_NAME } from './originals-rest-catalog.mjs';
import { MAX_INDEX, ORIGINALS_INDEX, serveOriginalsJson } from './originals-index-http.mjs';

export const ORIGINALS_RUNTIME = CREATURE_SHARD_ROOT.slice(1, -1);
export const RUNTIME_VERSION = 'creatures-v1';
export const RUNTIME_CACHE = '.generated/originals-runtime';
const stat = file => lstatSync(file, { throwIfNoEntry: false });

export const isRuntimeShard = name => CREATURE_SHARD_NAME.test(name) || REST_SHARD_NAME.test(name);

export function sourceVersion(file) {
  const entry = stat(file);
  if (!entry?.isFile() || !entry.size || entry.size > MAX_INDEX) return null;
  return [RUNTIME_VERSION, entry.size, entry.mtimeMs, entry.ctimeMs, 'rest1', 'bounds1'].join(':');
}

// Parsing the full animation bank can occupy hundreds of MiB. Keep that
// short-lived heap out of the Vite event loop, even on a manual pack update.
async function generate(client, source, output, version, compress) {
  const root = resolve(client);
  if (!output.startsWith(root + sep)) throw new Error('Invalid runtime directory');
  for (let folder = output; folder !== root; folder = dirname(folder)) {
    const entry = stat(folder);
    if (entry && !entry.isDirectory()) throw new Error('Originals runtime requires a physical directory: ' + folder);
  }
  const worker = new Worker(join(client, 'scripts/originals-runtime-worker.mjs'), {
    // Vite can itself be launched from stdin with --input-type=module.
    execArgv: [],
    workerData: { source, output, version, compress },
  });
  const [code] = await once(worker, 'exit');
  if (code) throw new Error('Originals runtime generation failed (' + code + ')');
}

export async function publishOriginalsRuntime(client) {
  const source = join(client, 'dist', ORIGINALS_INDEX);
  const output = join(client, 'dist', ORIGINALS_RUNTIME);
  const version = sourceVersion(source);
  if (version || stat(output)) await generate(client, source, output, version, true);
}

export function originalsRuntimeMiddleware(client, preview = false) {
  const source = join(client, preview ? 'dist' : 'public', ORIGINALS_INDEX);
  const output = join(client, preview ? 'dist' : RUNTIME_CACHE, ORIGINALS_RUNTIME);
  let pending;
  let ready;
  async function ensure(version) {
    if (ready === version) return true;
    // Serialize replacements too. An older worker must never overwrite
    // the catalogue after a newer publication has already finished.
    while (pending) {
      await pending;
      if (sourceVersion(source) !== version) return false;
      if (ready === version) return true;
    }
    ready = null;
    pending = generate(client, source, output, version, false).catch(error => {
      // A replacement may race with an editor writing out the old pack.
      // Let the newer request regenerate from its own snapshot.
      if (sourceVersion(source) === version) throw error;
    });
    try {
      await pending;
      if (sourceVersion(source) !== version) return false;
      ready = version;
      return true;
    } finally { pending = null; }
  }

  return async function serveRuntime(url, request, response) {
    const name = url.slice(CREATURE_SHARD_ROOT.length);
    const shard = isRuntimeShard(name);
    response.setHeader('Cache-Control', 'no-store');
    if (!shard && name !== 'catalog.json') return response.writeHead(404).end();
    if (request.method !== 'GET' && request.method !== 'HEAD') return response.writeHead(405).end();
    const unavailable = () => response.writeHead(shard ? 404 : 204).end();
    const version = sourceVersion(source);
    if (!version) return unavailable();
    if (preview) {
      const catalog = stat(join(output, 'catalog.json'));
      if (!catalog?.isFile() || catalog.mtimeMs < stat(source)?.mtimeMs) return unavailable();
    } else if (!await ensure(version)) return unavailable();
    if (!response.destroyed) serveOriginalsJson(join(output, name), request, response, preview, shard);
  };
}

export function isOriginalsRuntime(url) {
  return url.startsWith(CREATURE_SHARD_ROOT);
}
