// Optional, derived Classic art. The authoritative atlas index and every
// source PNG stay byte-for-byte identical, including after a KTX2 conversion.
import { createHash, randomUUID } from 'node:crypto';
import { lstat, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const generated = /^(?:poses-[a-f0-9]{64}\.png|index-[a-f0-9]{64}\.json)$/;
const format = 'nodeuo.classic-poses';
const schemaVersion = 1;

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

async function reusable(folder, marker, revision) {
  if (marker?.source !== revision || marker.schemaVersion !== schemaVersion ||
      !marker.files?.[`index-${marker.sha256}.json`]) return false;
  for (const [file, size] of Object.entries(marker.files)) {
    if (!generated.test(file)) return false;
    const path = join(folder, file);
    const entry = await lstat(path).catch(() => null);
    if (!entry?.isFile() || entry.size !== size || !file.includes(digest(await readFile(path)))) return false;
  }
  return true;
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
  const folder = join(root, 'classic-poses');
  await mkdir(folder, { recursive: true });
  if (!(await lstat(folder)).isDirectory()) throw new Error('Expected physical Classic pose directory');
  const current = join(folder, 'current.json');
  const old = await readFile(current, 'utf8').then(JSON.parse).catch(error => {
    if (error.code !== 'ENOENT') throw error;
    return null;
  });
  if (old && old.format !== format) throw new Error('Unrecognized Classic pose publication');
  if (await reusable(folder, old, index.revision)) return { ...old, reused: true };

  const { packClassicPoses } = await import('./classic-pose-pack.js');
  const packed = await packClassicPoses(index, {
    readShard: async row => JSON.parse(await verified(root, row, /^mobiles-atlas-bodies-[a-f0-9]+-[a-f0-9]{16}\.json$/)),
    readPage: row => verified(root, row, /^mobiles-atlas-page-\d+-[a-f0-9]{16}\.png$/),
  });
  const files = {};
  const pages = [];
  for (const { png, w, h } of packed.pages) {
    const name = `poses-${digest(png)}.png`;
    await publish(join(folder, name), png);
    files[name] = png.length;
    pages.push({ file: name, w, h, bytes: png.length });
  }
  const data = Buffer.from(JSON.stringify({ format, schemaVersion, pages, sources: packed.sources }));
  const sha256 = digest(data);
  const name = `index-${sha256}.json`;
  await publish(join(folder, name), data);
  files[name] = data.length;
  if (await readFile(file, 'utf8') !== raw) throw new Error('Mobile atlas changed during pose extraction');
  // Only Vite reads the marker. Browsers always get immutable URLs.
  const marker = { format, schemaVersion, source: index.revision, sha256, bytes: data.length, files };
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
    console.log(`[classic-poses] ${result.reused ? 'reused' : 'built'} ${Object.keys(result.files).length - 1} pages, ${bytes} bytes with index`);
  }
}
