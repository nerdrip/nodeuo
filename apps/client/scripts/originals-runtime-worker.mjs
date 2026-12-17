import { randomUUID } from 'node:crypto';
import { lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { workerData } from 'node:worker_threads';
import { createCreatureCatalog } from './originals-creature-catalog.mjs';
import { addRestShards } from './originals-rest-catalog.mjs';
import { precompressOriginalsJson } from './originals-index-http.mjs';
import { isRuntimeShard, sourceVersion } from './originals-runtime.mjs';

const { source, output, version, compress } = workerData;
const catalog = join(output, 'catalog.json');
const marker = join(output, '.nodeuo-source.json');
const stat = file => lstatSync(file, { throwIfNoEntry: false });

function atomicWrite(file, bytes) {
  const tmp = file + '.' + randomUUID() + '.tmp';
  try {
    writeFileSync(tmp, bytes, { flag: 'wx' });
    renameSync(tmp, file);
  } finally { rmSync(tmp, { force: true }); }
}

function complete() {
  if (!version || !stat(marker)?.isFile()) return false;
  try {
    const saved = JSON.parse(readFileSync(marker, 'utf8'));
    if (saved.version !== version || !saved.files?.['catalog.json']) return false;
    return Object.entries(saved.files).every(([name, size]) => {
      if (name !== 'catalog.json' && !isRuntimeShard(name)) return false;
      const file = join(output, name);
      const entry = stat(file);
      return entry?.isFile() && entry.size === size && (!compress || size < 1024 ||
        ['.gz', '.br'].every(ext => stat(file + ext)?.isFile()));
    });
  } catch { return false; }
}

function compile() {
  if (!version) return null;
  const bytes = readFileSync(source);
  let index;
  try { index = JSON.parse(bytes.toString('utf8')); }
  catch { return null; } // Legacy or mid-copy packs can still use the full index.
  const result = createCreatureCatalog(index);
  if (result) result.catalog.sourceBytes = bytes.length;
  return result;
}

// Only touch names reserved for this generator, even if a distribution
// already contains user files next to the catalogue.
function prune(files) {
  if (!stat(output)) return;
  for (const entry of readdirSync(output, { withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const name = entry.name.replace(/\.(br|gz)$/, '');
    if ((name === 'catalog.json' || isRuntimeShard(name)) && !files[name]) {
      rmSync(join(output, entry.name));
    }
  }
}

async function publish() {
  if (complete()) return;
  const result = compile();
  if (result) await addRestShards(dirname(source), result);
  if (sourceVersion(source) !== version) throw new Error('Originals index changed during generation');
  rmSync(marker, { force: true });
  const files = {};
  if (result) {
    mkdirSync(output, { recursive: true });
    const entries = result.shards.entries();
    const writeNext = async () => {
      for (const [name, bytes] of entries) {
        if (!isRuntimeShard(name)) throw new Error('Invalid runtime shard filename');
        const file = join(output, name);
        atomicWrite(file, bytes);
        files[name] = bytes.length;
        if (compress) await precompressOriginalsJson(file);
      }
    };
    await Promise.all(Array.from({ length: 4 }, writeNext));
    if (sourceVersion(source) !== version) throw new Error('Originals index changed during publication');
    // Publish the entry point last, only once every referenced file exists.
    const json = Buffer.from(JSON.stringify(result.catalog));
    atomicWrite(catalog, json);
    files['catalog.json'] = json.length;
    if (compress) await precompressOriginalsJson(catalog);
  }
  prune(files);
  if (result) atomicWrite(marker, JSON.stringify({ version, files }));
}

await publish();
