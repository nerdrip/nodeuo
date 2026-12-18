// node tools/audit/classic-poses.mjs [assets-directory] [--compare=b146bdb]
// Run publication in fresh processes. Input copying and output verification
// are deliberately outside the CPU, elapsed time and peak RSS measurement.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import { registerHooks, syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from '../../packages/extractor/safe-sharp.js';

// Run a trusted earlier revision of just the two packing modules. Keep the
// same Sharp installation, protocol, input data and measurement code.
function referenceModules(commit) {
  assert.match(commit, /^[0-9a-f]{7,40}$/);
  const modules = new Map(['classic-poses.js', 'classic-pose-pack.js'].map(file => {
    const path = 'packages/extractor/' + file;
    const source = execFileSync('git', ['show', commit + ':' + path], { cwd: import.meta.dirname, encoding: 'utf8' });
    return [new URL('../../' + path, import.meta.url).href, { format: 'module', source, shortCircuit: true }];
  }));
  registerHooks({ load: (url, context, next) => modules.get(url) ?? next(url, context) });
}

async function measure(root, reference) {
  if (reference) referenceModules(reference);
  const { publishClassicPoses } = await import('../../packages/extractor/classic-poses.js');
  const pages = new Set();
  let reads = 0, decodes = 0, shards = 0;
  const read = fs.readFile;
  fs.readFile = (file, ...args) => {
    const name = basename(file);
    if (name.startsWith('mobiles-atlas-page-')) { reads++; pages.add(name); }
    if (name.startsWith('mobiles-atlas-bodies-')) shards++;
    return read(file, ...args);
  };
  syncBuiltinESMExports();
  // Only native pages use Sharp's region decoder. Encodes use raw buffers.
  const extract = sharp.prototype.extract;
  sharp.prototype.extract = function (...args) { decodes++; return extract.apply(this, args); };
  const cpu = process.cpuUsage(), start = performance.now();
  const result = await publishClassicPoses(root);
  const wallMs = performance.now() - start;
  const { user, system } = process.cpuUsage(cpu);
  return { wallMs: Math.round(wallMs), cpuMs: Math.round((user + system) / 1000),
    peakKiB: process.resourceUsage().maxRSS, reads, decodes, distinct: pages.size, shards, reused: !!result?.reused };
}

async function audit(source, root, reference) {
  const { verifyClassicPoseFiles } = await import('../../packages/extractor/classic-poses.js');
  const index = 'mobiles-atlas-index.json';
  const raw = await fs.readFile(join(source, index), 'utf8');
  const atlas = JSON.parse(raw);
  await fs.writeFile(join(root, index), raw);
  for (const { file } of [...Object.values(atlas.pages), ...Object.values(atlas.shards)]) {
    assert.match(file, /^mobiles-atlas-(?:page-\d+-[a-f0-9]{16}\.png|bodies-[a-f0-9]+-[a-f0-9]{16}\.json)$/);
    await fs.copyFile(join(source, file), join(root, file));
  }
  const folder = join(root, 'classic-poses');
  const current = join(folder, 'current.json');
  const run = name => {
    const args = [import.meta.filename, '--measure', reference ?? ''];
    const child = spawnSync(process.execPath, args, { cwd: root, encoding: 'utf8' });
    assert.equal(child.status, 0, child.stderr);
    const stats = JSON.parse(child.stdout);
    console.log(JSON.stringify({ name, reference, ...stats }));
    assert.equal(stats.reads, stats.decodes);
    assert.equal(stats.reused, name === 'reuse');
    if (name === 'reuse') assert.equal(stats.reads + stats.shards, 0);
    else {
      assert.ok(stats.distinct > 0);
      if (!reference) assert.equal(stats.decodes, stats.distinct);
    }
    return stats;
  };
  const cold = run('empty');
  const bytes = await fs.readFile(current);
  const marker = JSON.parse(bytes);
  assert.ok(await verifyClassicPoseFiles(folder, marker));
  const files = Object.keys(marker.files);
  const images = files.filter(file => file.endsWith('.png')).sort();
  const pixels = createHash('sha256');
  for (const image of images) {
    const { data, info } = await sharp(join(folder, image)).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    assert.equal(info.channels, 4);
    pixels.update(JSON.stringify([info.width, info.height])).update(data);
  }
  const result = { node: process.version, sharp: sharp.versions.sharp, source: marker.source,
    marker: createHash('sha256').update(bytes).digest('hex'), inventory: marker.inventory,
    files: files.length, images: images.length, rgba: pixels.digest('hex') };
  console.log(JSON.stringify(result));
  if (!reference) {
    run('reuse');
    assert.ok(bytes.equals(await fs.readFile(current)));
    await fs.unlink(join(folder, images[Math.floor(images.length / 2)]));
    assert.equal(run('repair').distinct, cold.distinct);
    assert.ok(bytes.equals(await fs.readFile(current)));
    assert.ok(await verifyClassicPoseFiles(folder, marker));
  }
  assert.equal(await fs.readFile(join(root, index), 'utf8'), raw);
  return result;
}

async function isolated(assets, reference) {
  const root = await fs.mkdtemp(join(tmpdir(), 'nodeuo-audit-poses-'));
  try { return await audit(assets, root, reference); }
  finally { await fs.rm(root, { recursive: true, force: true, maxRetries: 3 }); }
}

if (process.argv[2] === '--measure') {
  assert.match(basename(process.cwd()), /^nodeuo-audit-poses-[a-zA-Z0-9]{6}$/);
  console.log(JSON.stringify(await measure(process.cwd(), process.argv[3])));
} else {
  const directory = process.argv.slice(2).find(arg => !arg.startsWith('--'));
  const assets = directory ? resolve(directory) : fileURLToPath(new URL('../../apps/client/public/assets', import.meta.url));
  const commit = process.argv.find(arg => arg.startsWith('--compare='))?.slice(10);
  const reference = commit ? await isolated(assets, commit) : null;
  const result = await isolated(assets);
  if (reference) assert.deepEqual(result, reference);
}
