import { createHash } from 'node:crypto';
import { lstat, readFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import {
  ORIGINALS_FILE, ORIGINALS_ROOT, ORIGINALS_SHARD_FORMAT, isOriginalsRecordMap,
  originalArtShardKey, restBucket, validOriginalArtShardPath,
} from '../src/assets/original-art-index.js';

export const REST_SHARD_NAME = /^rest-(?:0|[1-9]\d{0,2})-[a-f0-9]{64}\.json$/;
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const rest = /^\/custom\/nodeuo-originals\/art\/mobiles\/(?:player|equipment)\/.+\/group-(?:04|25)\/dir-[0-4]\//;

// Ordinary manifests scatter adjacent poses across eight hash buckets per
// page. Collect only standing and mounted idle art from the current pack.
// The original manifest remains authoritative for every omitted entry.
async function selectFrames(directory, key, file) {
  if (!validOriginalArtShardPath(file, key)) return null;
  const path = join(directory, basename(file));
  const stat = await lstat(path);
  if (!stat.isFile() || stat.size > 8 * 1024 * 1024) return null;
  const bytes = await readFile(path);
  if (!bytes.includes('/art/mobiles/equipment/') && !bytes.includes('/art/mobiles/player/')) return null;
  if (!file.endsWith('-' + hash(bytes).slice(0, 16) + '.json')) return null;
  const data = JSON.parse(bytes);
  if (data?.schemaVersion !== 1 || data.format !== ORIGINALS_SHARD_FORMAT ||
      data.key !== key || !isOriginalsRecordMap(data.replacements)) return null;
  const selected = [];
  for (const [source, row] of Object.entries(data.replacements)) {
    if (typeof row?.file !== 'string' || !rest.test(row.file) || !ORIGINALS_FILE.test(row.file)
        || originalArtShardKey(source) !== key) continue;
    selected.push([source, row]);
  }
  return selected;
}

export async function addRestShards(root, { catalog, shards }) {
  if (catalog.schemaVersion !== 2) return;
  const directory = join(root, 'manifests');
  if (!(await lstat(directory).catch(() => null))?.isDirectory()) return;
  const groups = new Map();
  const jobs = Object.entries(catalog.shards).filter(([key]) => key.startsWith('mobiles/')).values();
  const scan = async () => {
    for (const [key, row] of jobs) {
      // Partial and older portable packs can always use the normal path.
      const entries = await selectFrames(directory, key, row?.file).catch(() => null);
      if (!entries?.length) continue;
      const bucket = restBucket(key);
      if (!groups.has(bucket)) groups.set(bucket, []);
      groups.get(bucket).push(...entries);
    }
  };
  await Promise.all(Array.from({ length: 4 }, scan));
  for (const [bucket, entries] of groups) {
    // Keep the content hash independent of filesystem completion order.
    entries.sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0);
    const bytes = Buffer.from(JSON.stringify({
      schemaVersion: 1, format: ORIGINALS_SHARD_FORMAT, key: 'rest/' + bucket, replacements: Object.fromEntries(entries),
    }));
    const sha256 = hash(bytes);
    const name = `rest-${bucket}-${sha256}.json`;
    (catalog.mobileRestShards ??= {})[bucket] = {
      file: ORIGINALS_ROOT + 'runtime/' + name, sha256, bytes: bytes.length,
    };
    shards.set(name, bytes);
  }
}
