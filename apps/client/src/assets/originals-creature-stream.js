import { AsyncWorkPool } from '../shared/runtime-governor.js';
import { fetchJsonVerified } from './asset-fetch.js';
import { isOriginalsRecordMap, ORIGINALS_ROOT } from './original-art-index.js';
import { parseOriginalCreatureAnimation, parseOriginalCreatureHeader } from './originals-creature-animations.js';

const headers = new WeakMap();
const retryMs = 5000;

function readHeaders(index) {
  if (headers.has(index)) return headers.get(index);
  const rows = index.creatureAnimationShards;
  if (!isOriginalsRecordMap(rows) || index.creatureAnimations !== undefined) return null;
  const parsed = new Map();
  for (const [id, row] of Object.entries(rows)) {
    const body = Number(id);
    if (String(body) !== id || !isOriginalsRecordMap(row)
      || !Number.isSafeInteger(row.bytes) || row.bytes <= 0 || row.bytes > 8 * 1024 * 1024
      || typeof row.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(row.sha256)
      || row.file !== `${ORIGINALS_ROOT}runtime/creature-${id}-${row.sha256}.json`) return null;
    const header = parseOriginalCreatureHeader(body, row);
    if (!header) return null;
    parsed.set(body, { ...header, shard: row });
  }
  if (!parsed.size) return null;
  headers.set(index, parsed);
  return parsed;
}

export function validCreatureCatalog(index, sourceBytes) {
  return Number.isSafeInteger(index.sourceBytes) && index.sourceBytes > 0
    && (!sourceBytes || index.sourceBytes === sourceBytes) && !!readHeaders(index);
}

export function originalCreatureMap(index) {
  const compact = readHeaders(index);
  // Pending requests and retry deadlines belong to one manager only.
  if (compact) return new Map(Array.from(compact, ([id, header]) => [id, { ...header }]));
  return new Map(Object.entries(index.creatureAnimations ?? {})
    .map(([id, value]) => [Number(id), parseOriginalCreatureAnimation(Number(id), value)])
    .filter(([, value]) => value));
}

// A valid shard must preserve every decision already made from its header.
function matchesHeader(parsed, header) {
  if (!parsed || ['type', 'name', 'flags', 'nativeFallback', 'authoredHue'].some(key => parsed[key] !== header[key])
    || parsed.variantOf?.body !== header.variantOf?.body
    || parsed.variantOf?.definitionId !== header.variantOf?.definitionId
    || JSON.stringify(parsed.actionAliases) !== JSON.stringify(header.actionAliases)
    || Object.keys(parsed.actions).length !== Object.keys(header.actions).length) return false;
  return Object.entries(header.shard.actions).every(([action, counts]) =>
    counts.every((count, dir) => count === (parsed.actions[action]?.dirs[dir]?.length ?? 0)));
}

export function loadOriginalCreature(manager, body, header, priority = 2) {
  const revision = manager.mobileRevision;
  if (header.pending && header.revision === revision) return header.pending;
  const map = manager._originalCreatureAnimations;
  const art = manager._originalArt;
  const current = () => manager.graphicsVersion === 'originals' && manager.mobileRevision === revision
    && manager._originalArt === art && manager._originalCreatureAnimations === map && map.get(body) === header;
  const { file, bytes, sha256 } = header.shard;
  const stats = manager._creatureStats ??= { requested: 0, loaded: 0, bytes: 0, failed: 0 };
  const pool = manager._creaturePool ??= new AsyncWorkPool(3);
  const job = pool.run(`${revision}:${file}`, async () => {
    if (!current()) return;
    stats.requested++;
    try {
      const data = await fetchJsonVerified(file, { bytes, sha256 });
      if (!current()) return;
      const parsed = data.schemaVersion === 1 && data.body === body
        && parseOriginalCreatureAnimation(body, data.animation);
      if (!matchesHeader(parsed, header)) throw new Error('inconsistent creature animation');
      map.set(body, parsed);
      stats.loaded++;
      stats.bytes += bytes;
    } catch (error) {
      if (!current()) return;
      header.retryAt = performance.now() + retryMs;
      stats.failed++;
      console.warn('[assets] Originals creature load failed:', body, error?.message ?? error);
    }
  }, { priority }).finally(() => {
    if (header.pending === job) header.pending = null;
  });
  header.revision = revision;
  header.pending = job;
  return job;
}
