// Optional, derived Classic art. The authoritative atlas index and every
// source PNG stay byte-for-byte identical, including after a KTX2 conversion.
import { createHash, randomUUID } from 'node:crypto';
import { lstat, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const generated = /^(?:poses-[a-f0-9]{64}\.png|(?:index|movement|combat)-[a-f0-9]{64}\.json)$/;
const format = 'nodeuo.classic-poses';
const markerVersion = 3;

async function publish(file, bytes) {
  const tmp = file + '.' + randomUUID() + '.tmp';
  try {
    await writeFile(tmp, bytes, { flag: 'wx' });
    await rename(tmp, file);
  } finally { await rm(tmp, { force: true }); }
}

async function verified(root, row, pattern) {
  if (!pattern.test(row?.file)) throw new Error('Invalid mobile atlas filename');
  const path = join(root, row.file);
  const entry = await lstat(path);
  if (!entry.isFile() || entry.size !== row.bytes) throw new Error('Invalid atlas input ' + row.file);
  const bytes = await readFile(path);
  if (digest(bytes) !== row.sha256 || !row.file.includes('-' + row.sha256.slice(0, 16) + '.'))
    throw new Error('Invalid atlas digest ' + row.file);
  return bytes;
}

export async function verifyClassicPoseFiles(folder, marker) {
  if (marker?.format !== format || marker.schemaVersion !== markerVersion ||
      !Number.isSafeInteger(marker.combatShards) || !marker.bytes || marker.files?.[`index-${marker.sha256}.json`] !== marker.bytes ||
      digest(JSON.stringify(marker.files)) !== marker.inventory) return false;
  for (const [file, size] of Object.entries(marker.files)) {
    if (!generated.test(file)) return false;
    const path = join(folder, file);
    const entry = await lstat(path).catch(() => null);
    if (!entry?.isFile() || entry.size !== size || !file.includes(digest(await readFile(path)))) return false;
  }
  return true;
}

// Completion order follows the native inputs. Inventory order follows the
// original idle, movement and combat layouts for byte-identical markers.
function pageManifest(files, packed) {
  return packed.pages.map(({ file, w, h, bytes }) => {
    files[file] = bytes;
    return { file, w, h, bytes };
  });
}

async function writeIndex(folder, files, prefix, payload) {
  const data = Buffer.from(JSON.stringify({ format, schemaVersion: 1, ...payload }));
  const sha256 = digest(data);
  const name = `${prefix}-${sha256}.json`;
  await publish(join(folder, name), data);
  files[name] = data.length;
  return { sha256, bytes: data.length };
}

// Keep combat metadata off the walking path and fetch only the native
// page lookups needed by the current outfit.
async function writeCycles(folder, files, prefix, packed) {
  const all = pageManifest(files, packed);
  const shards = {};
  let count = 0;
  for (const [id, { file, frames }] of Object.entries(packed.sources)) {
    const row = shards[id] = { file };
    const banks = Map.groupBy(frames, frame => packed.pages[frame[4]].bank);
    for (const [bank, rows] of banks) {
      const ids = new Map(), pages = [];
      for (const frame of rows) {
        const i = frame[4];
        if (!ids.has(i)) {
          ids.set(i, pages.length);
          pages.push(all[i]);
        }
        frame[4] = ids.get(i);
      }
      const sources = { [id]: { file, frames: rows } };
      const ref = await writeIndex(folder, files, prefix, { pages, sources });
      if (bank == null) Object.assign(row, ref);
      else (row.banks ??= {})[bank] = ref;
      count++;
    }
  }
  return { shards, pages: all.length, count };
}

export async function publishClassicPoses(root) {
  const file = join(root, 'mobiles-atlas-index.json');
  const raw = await readFile(file, 'utf8').catch(error => {
    if (error.code !== 'ENOENT') throw error;
    return null;
  });
  if (!raw) return null;
  const index = JSON.parse(raw);
  if (index.format !== 'nodeuo.mobile-atlas-shards' || !index.pages || !index.shards ||
      !/^[a-f0-9]{64}$/.test(index.revision)) return null;
  const { revision, ...content } = index;
  if (digest(JSON.stringify(content)) !== revision) throw new Error('Invalid mobile atlas revision');
  // A later optional KTX2 pass only changes the alternative encoding.
  const source = digest(JSON.stringify(content, (key, value) => key === 'ktx2' ? undefined : value));
  const folder = join(root, 'classic-poses');
  await mkdir(folder, { recursive: true });
  if (!(await lstat(folder)).isDirectory()) throw new Error('Expected physical Classic pose directory');
  const current = join(folder, 'current.json');
  const old = await readFile(current, 'utf8').then(JSON.parse).catch(error => {
    if (error.code !== 'ENOENT') throw error;
    return null;
  });
  if (old && old.format !== format) throw new Error('Unrecognized Classic pose publication');
  if (old?.source === source && await verifyClassicPoseFiles(folder, old)) return { ...old, reused: true };

  const { packClassicPoseSet } = await import('./classic-pose-pack.js');
  const written = new Set();
  const packed = await packClassicPoseSet(index, {
    readShard: async row => JSON.parse(await verified(root, row, /^mobiles-atlas-bodies-[a-f0-9]+-[a-f0-9]{16}\.json$/)),
    readPage: row => verified(root, row, /^mobiles-atlas-page-\d+-[a-f0-9]{16}\.png$/),
    async writePage(png) {
      const file = `poses-${digest(png)}.png`;
      if (!written.has(file)) {
        await publish(join(folder, file), png);
        written.add(file);
      }
      return { file, bytes: png.length };
    },
  });
  const files = {};
  const pages = pageManifest(files, packed.idle);
  const movement = await writeCycles(folder, files, 'movement', packed.movement);
  const combat = await writeCycles(folder, files, 'combat', packed.combat);
  const ref = await writeIndex(folder, files, 'index', { pages, sources: packed.idle.sources, movement: movement.shards, combat: combat.shards });
  if (await readFile(file, 'utf8') !== raw) throw new Error('Mobile atlas changed during pose extraction');
  // Only Vite reads the marker. Browsers always get immutable URLs.
  const marker = { format, schemaVersion: markerVersion, source, ...ref, idlePages: pages.length,
    movementPages: movement.pages, combatPages: combat.pages, combatShards: combat.count,
    inventory: digest(JSON.stringify(files)), files };
  await publish(current, JSON.stringify(marker));
  for (const previous of Object.keys(old?.files ?? {})) {
    if (generated.test(previous) && !files[previous]) await rm(join(folder, previous), { force: true });
  }
  return marker;
}

if (import.meta.main) {
  const defaults = fileURLToPath(new URL('../../apps/client/public/assets', import.meta.url));
  const result = await publishClassicPoses(resolve(process.argv[2] || defaults));
  if (result) {
    const bytes = Object.values(result.files).reduce((a, b) => a + b, 0);
    console.log(`[classic-poses] ${result.reused ? 'reused' : 'built'} ${result.idlePages} idle, ${result.movementPages} movement and ${result.combatPages} combat pages, ${bytes} bytes with indices`);
  }
}
