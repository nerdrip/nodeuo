import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { hashFileName } from '../hash.js';
import { extractMap, extractStatics } from '../map.js';

const cli = fileURLToPath(new URL('../extract.js', import.meta.url));

function fixture(t) {
  const cwd = mkdtempSync(join(tmpdir(), 'classic-extraction-'));
  t.after(() => rmSync(cwd, { force: true, recursive: true }));
  const src = join(cwd, 'Classic Client');
  const out = join(cwd, 'custom assets');
  mkdirSync(src);
  mkdirSync(out);
  const marker = join(out, '.extract-in-progress');
  const run = (...args) => spawnSync(process.execPath, [cli, '--src', src, '--out', out, ...args],
    { cwd, encoding: 'utf8' });
  return { cwd, src, out, marker, run };
}

test('full extraction rejects missing or mismatched sources before changing existing assets', t => {
  const { src, out, marker, run } = fixture(t);
  const old = join(out, 'hues.json');
  writeFileSync(old, 'previous');
  const empty = run();
  assert.equal(empty.status, 1);
  assert.match(empty.stderr, /incomplete Classic source.*hues\.mul.*artLegacyMUL\.uop/);
  for (const file of ['hues.mul', 'tiledata.mul', 'artLegacyMUL.uop', 'gumpartLegacyMUL.uop',
    'anim.mul', 'anim.idx', 'map0.mul', 'staidx1.mul', 'statics1.mul']) {
    writeFileSync(join(src, file), Buffer.alloc(708));
  }
  const mismatch = run();
  assert.equal(mismatch.status, 1);
  assert.match(mismatch.stderr, /a matching map, staidx and statics set/);
  assert.equal(readFileSync(old, 'utf8'), 'previous');
  assert.equal(existsSync(marker), false);

  // The files now match, but a directory blocks the first atlas write.
  writeFileSync(join(src, 'map1.mul'), 'map');
  mkdirSync(join(out, 'hues.png'));
  const failed = run();
  assert.equal(failed.status, 1);
  assert.equal(existsSync(marker), true);
  assert.doesNotMatch(failed.stdout, /Classic asset checks passed/);
});

test('short map clusters and partial statics records count only complete source blocks', async t => {
  const { src, out } = fixture(t);
  // A single uncompressed Tokuno cluster with one complete block and a byte.
  const uop = Buffer.alloc(74 + 197);
  uop.write('MYP');
  uop.writeBigUInt64LE(28n, 12);
  uop.writeUInt32LE(1, 24);
  uop.writeUInt32LE(1, 28);
  uop.writeBigUInt64LE(74n, 40);
  uop.writeUInt32LE(197, 52);
  uop.writeUInt32LE(197, 56);
  uop.writeBigUInt64LE(hashFileName('build/map4legacymul/00000000.dat'), 60);
  writeFileSync(join(src, 'map4LegacyMUL.uop'), uop);
  writeFileSync(join(src, 'staidx4.mul'), Buffer.alloc(13));
  writeFileSync(join(src, 'statics4.mul'), Buffer.alloc(7));
  const map = await extractMap(src, out, 4);
  const statics = await extractStatics(src, out, 4);
  assert.equal(map.written, 1);
  assert.equal(statics.blocks, 1);
  assert.equal(statics.total, map.total);
  assert.ok(map.total > map.written);
});

test('a selective housing refresh respects --out and cannot clear an interrupted full run', t => {
  const { cwd, src, out, marker, run } = fixture(t);
  const scripts = join(cwd, 'apps', 'scripts', 'src', 'data');
  mkdirSync(scripts, { recursive: true });
  writeFileSync(join(scripts, 'housedata.json'), 'existing');
  writeFileSync(marker, 'interrupted');
  writeFileSync(join(src, 'suppinfo.txt'), 'string\tint\nSymbol\tTileNumber\nWALL\t42\n');
  const result = run('--only=music housedata');
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /steps: music, housedata/);
  assert.equal(JSON.parse(readFileSync(join(out, 'housedata.json'), 'utf8')).suppinfo[0].tileNumber, 42);
  assert.equal(readFileSync(join(scripts, 'housedata.json'), 'utf8'), 'existing');
  assert.equal(readFileSync(marker, 'utf8'), 'interrupted');
});

test('absent optional music and housing sources do not count as a successful extraction', t => {
  const { run } = fixture(t);
  const result = run('--only=music,housedata');
  assert.equal(result.status, 1);
  assert.match(result.stderr, /nothing produced/);
});
