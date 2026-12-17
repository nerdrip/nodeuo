import { randomUUID } from 'node:crypto';
import { createReadStream, createWriteStream, lstatSync } from 'node:fs';
import { rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { constants, createBrotliCompress, createGzip } from 'node:zlib';

export const ORIGINALS_INDEX = 'custom/nodeuo-originals/index.json';
export const MAX_INDEX = 128 * 1024 * 1024;
const compressible = size => size >= 1024 && size <= MAX_INDEX;
const stat = file => lstatSync(file, { throwIfNoEntry: false });
const tag = entry => `W/"${entry.size}-${entry.mtimeMs}-${entry.ctimeMs}"`;

function fresh(file, source) {
  const entry = stat(file);
  return entry?.isFile() && entry.size > 0 && entry.mtimeMs >= Math.max(source.mtimeMs, source.ctimeMs)
    ? entry : null;
}

// Preview normally uses @polka/compression, which detects gzip by name even
// at q=0. Finish this one route before that middleware, including identity.
function negotiate(header, gzip, br) {
  const weights = new Map();
  for (const token of (header ?? '').toLowerCase().split(',')) {
    const [name, ...params] = token.trim().split(/\s*;\s*/);
    if (!name) continue;
    const q = params.length === 0 ? 1 : params.length === 1
      ? Number(/^q\s*=\s*(0(?:\.\d{0,3})?|1(?:\.0{0,3})?)$/.exec(params[0])?.[1] ?? 0) : 0;
    weights.set(name, Math.min(q, weights.get(name) ?? 1));
  }
  const wildcard = weights.get('*');
  const gzipQ = gzip ? weights.get('gzip') ?? wildcard ?? 0 : 0;
  const brQ = br ? weights.get('br') ?? wildcard ?? 0 : 0;
  const identity = weights.get('identity') ?? (wildcard === 0 ? 0 : undefined);
  if (identity > Math.max(gzipQ, brQ)) return 'identity';
  if (brQ > 0 && brQ >= gzipQ) return 'br';
  if (gzipQ > 0) return 'gzip';
  return identity === 0 ? null : 'identity';
}

export function serveOriginalsIndex(root, request, response, preview = false) {
  return serveOriginalsJson(join(root, ORIGINALS_INDEX), request, response, preview);
}

export function serveOriginalsJson(file, request, response, preview, immutable = false) {
  const source = stat(file);
  response.setHeader('Cache-Control', 'no-store');
  response.appendHeader('Vary', 'Accept-Encoding');
  if (!source?.isFile() || !source.size) return response.writeHead(immutable ? 404 : 204).end();
  if (immutable) response.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
  response.setHeader('Content-Type', 'application/json');
  response.setHeader('Last-Modified', source.mtime.toUTCString());
  response.setHeader('ETag', tag(source));
  // The login screen only needs the source stamp. Never read or compress
  // the catalogue on a HEAD request, including a Classic-only launch.
  if (request.method === 'HEAD') return response.writeHead(200, { 'Content-Length': source.size }).end();

  const allow = compressible(source.size);
  const br = preview && allow && fresh(file + '.br', source);
  const encoding = negotiate(request.headers['accept-encoding'], allow, br);
  if (!encoding) return response.writeHead(406).end();
  const matches = request.headers['if-none-match']?.split(',').some(t => t.trim() === tag(source) || t.trim() === '*');
  if (matches) return response.writeHead(304).end();

  const gz = preview && encoding === 'gzip' && fresh(file + '.gz', source);
  const variant = encoding === 'br' ? br : encoding === 'gzip' ? gz : source;
  if (encoding !== 'identity') response.setHeader('Content-Encoding', encoding);
  if (variant) response.setHeader('Content-Length', variant.size);
  const input = createReadStream(encoding === 'br' ? file + '.br' : gz ? file + '.gz' : file);
  // Streaming honours backpressure and closes the file if the client leaves.
  const transfer = variant ? pipeline(input, response) : pipeline(input, createGzip({ level: 1 }), response);
  void transfer.catch(error => response.destroy(error));
}

// Run after the public files are synced. Two bounded streams replace the
// normal readFile + two output buffers for the optional 80+ MiB catalogue.
export async function precompressOriginalsIndex(root) {
  await precompressOriginalsJson(join(root, ORIGINALS_INDEX));
}

export async function precompressOriginalsJson(file) {
  const source = stat(file);
  for (const suffix of ['.gz', '.br']) {
    const target = file + suffix;
    if (!source?.isFile() || !compressible(source.size)) {
      await rm(target, { force: true });
      continue;
    }
    if (fresh(target, source)) continue;
    const temp = target + '.' + randomUUID() + '.tmp';
    const encoder = suffix === '.gz' ? createGzip({ level: 4 }) : createBrotliCompress({
      params: {
        [constants.BROTLI_PARAM_QUALITY]: 4,
        [constants.BROTLI_PARAM_SIZE_HINT]: source.size,
      },
    });
    try {
      await pipeline(createReadStream(file), encoder, createWriteStream(temp, { flags: 'wx' }));
      const current = stat(file);
      if (!current || tag(current) !== tag(source)) throw new Error('Originals index changed during compression');
      await rename(temp, target);
    } finally {
      await rm(temp, { force: true });
    }
  }
}
