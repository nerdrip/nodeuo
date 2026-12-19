import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import test from 'node:test';
import { checkClassicAssets } from '../classic-ready.mjs';

const page = 'mobiles-atlas-page-000-0123456789abcdef.png';
const shard = 'mobiles-atlas-bodies-00000-0123456789abcdef.json';

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'nodeuo-ready-test-'));
  t.after(() => {
    assert.equal(dirname(root), resolve(tmpdir()));
    assert.match(basename(root), /^nodeuo-ready-test-/);
    rmSync(root, { force: true, recursive: true, maxRetries: 3 });
  });
  const out = join(root, 'apps/client/public/assets');
  mkdirSync(out, { recursive: true });
  const write = (name, value) => writeFileSync(join(out, name), JSON.stringify(value));
  write('hues.json', { count: 1 });
  write('tiledata.json', { landCount: 1, staticCount: 1 });
  write('land-atlas.json', { pageCount: 3, tiles: [{ page: 0 }, { page: 2 }] });
  for (const kind of ['static', 'gump']) write(kind + '-atlas.json', { pageCount: 1, tiles: [{ page: 0 }] });
  write('mobiles-atlas-index.json', {
    format: 'nodeuo.mobile-atlas-shards', schemaVersion: 4, animationLayout: 2, pageCount: 1,
    pages: { 0: { file: page, bytes: 1 } }, shards: { 0: { file: shard, bytes: 1 } },
  });
  write('map1.json', { totalBlocks: 1 });
  write('statics1.json', { totalBlocks: 1 });
  writeFileSync(join(out, 'map1.bin'), Buffer.alloc(196));
  writeFileSync(join(out, 'staidx1.bin'), Buffer.alloc(8));
  for (const file of [page, shard, 'hues.png', 'land-atlas-00.png', 'land-atlas-02.png', 'static-atlas-000.png',
    'gump-atlas-000.png', 'statics1.bin']) writeFileSync(join(out, file), '1');
  return { root, out };
}

test('one Classic facet with sparse land pages needs no KTX2, pose cache or private graphics', t => {
  const { out } = fixture(t);
  writeFileSync(join(out, '.extract-in-progress'), '');
  assert.deepEqual(checkClassicAssets(out), [], 'the extractor checks the output before clearing its marker');
  writeFileSync(join(out, 'map1.bin'), Buffer.alloc(195));
  assert.deepEqual(checkClassicAssets(out), ['map1.bin']);
});

test('a nonempty statics file must cover all blocks referenced by the compact index', t => {
  const { out } = fixture(t);
  const idx = Buffer.alloc(8);
  idx.writeUInt32LE(7, 4);
  writeFileSync(join(out, 'staidx1.bin'), idx);
  assert.deepEqual(checkClassicAssets(out), ['staidx1.bin / statics1.bin']);
  writeFileSync(join(out, 'statics1.bin'), Buffer.alloc(7));
  assert.deepEqual(checkClassicAssets(out), []);
});

test('damaged manifests, missing mobile assets and incomplete map files identify what needs repair', t => {
  const { out } = fixture(t);
  rmSync(join(out, 'statics1.bin'));
  writeFileSync(join(out, 'tiledata.json'), '{');
  writeFileSync(join(out, 'gump-atlas-000.png'), '');
  writeFileSync(join(out, shard), 'truncated');
  rmSync(join(out, page));
  assert.deepEqual(checkClassicAssets(out).sort(), ['tiledata.json', 'gump-atlas-000.png', shard, page, 'statics1.bin'].sort());
});

const windows = process.platform === 'win32';
const shell = windows ? join(process.env.ProgramFiles || 'C:/Program Files', 'Git/bin/sh.exe') : 'sh';
for (const kind of ['bat', 'sh']) {
  const bat = kind === 'bat';
  const skip = bat ? !windows : windows && !existsSync(shell);
  test(kind + ' launcher repairs interrupted output and stops on failed or incomplete extraction', { skip }, t => {
    const { root, out } = fixture(t);
    const source = 'Classic (x86) & art';
    const marker = join(out, '.extract-in-progress');
    const scripts = bat ? 'tools/bats' : 'tools/sh';
    const launcher = join(scripts, 'run-all.' + kind);
    mkdirSync(join(root, source));
    mkdirSync(join(root, scripts), { recursive: true });
    mkdirSync(join(root, 'packages/extractor'), { recursive: true });
    const repo = resolve(import.meta.dirname, '../../..');
    const files = ['packages/extractor/classic-ready.mjs', join(scripts, 'extract-assets.' + kind)];
    if (!bat) files.push('tools/sh/_common.sh');
    for (const name of files) copyFileSync(join(repo, name), join(root, name));
    // Replace only service startup in the disposable launcher. Never start a
    // server, a terminal window or the actual extractor from this test.
    const script = readFileSync(join(repo, launcher), 'utf8');
    const guarded = bat ? script.replace(/:ready\r?\nstart [\s\S]*?:failed/, ':ready\r\necho READY\r\nexit /b 0\r\n:failed')
      : script.slice(0, script.indexOf('\nensure_assets\n')) + '\nensure_assets\necho READY\n';
    assert.doesNotMatch(guarded, /run-server-admin|run-client/);
    writeFileSync(join(root, launcher), guarded);
    writeFileSync(join(root, 'packages/extractor/extract.js'), `
      const fs = require('node:fs'), path = require('node:path');
      const args = process.argv.slice(2);
      if (args.includes('--only') || path.resolve(args[args.indexOf('--out') + 1]) !== path.resolve('apps/client/public/assets'))
        throw Error('Expected a full extraction into the client directory');
      console.log('EXTRACTED');
      if (process.env.MODE !== 'partial') fs.unlinkSync('apps/client/public/assets/.extract-in-progress');
      if (process.env.MODE === 'fail') process.exitCode = 17;
    `);
    function run(mode, ok) {
      if (mode !== 'ready') writeFileSync(marker, '');
      const result = spawnSync(bat ? 'cmd.exe' : shell, bat ? ['/d', '/c', launcher] : [launcher], {
        cwd: root, windowsHide: true, timeout: 15_000, encoding: 'utf8', input: '\n',
        env: { ...process.env, UO_SRC: source, UO_ONLY: 'anim', UO_OUT: 'elsewhere', MODE: mode },
      });
      assert.ifError(result.error);
      const log = result.stdout + result.stderr;
      assert.equal(result.status, ok ? 0 : 1, log);
      assert.equal(log.includes('READY'), ok, log);
      assert.equal(log.includes('EXTRACTED'), mode !== 'ready', log);
      if (!ok) assert.match(log, /Services were not started/);
    }
    run('ready', true);
    run('partial', false);
    run('fail', false);
    run('repair', true);
  });
}
