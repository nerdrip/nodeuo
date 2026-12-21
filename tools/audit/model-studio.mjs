// Exercise a real panel, WebGL preview, catalogue transactions and reset.
// Only its temporary client directory can be published to.
import { glb, circlet } from './diorama-glb-fixtures.mjs';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, mkdir, readFile, rm, writeFile, copyFile } from 'node:fs/promises';
import { loadBestiary } from './diorama-registry.mjs';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import os from 'node:os';
import { chromium } from '../../apps/client/node_modules/playwright/index.mjs';
import { startAdminServer } from '../../apps/server/src/admin/admin-server.js';
import { closeAssetWorkers } from '../../apps/server/src/admin/asset-routes.js';

const temp = await mkdtemp(path.join(os.tmpdir(), 'nodeuo-model-studio-'));
const repo = path.resolve(import.meta.dirname, '../..');
const out = path.join(repo, 'artifacts', 'diorama');
const prefix = process.argv.includes('--library') ? 'admin-library-standalone' : 'model-studio';
const password = randomUUID();
const rigs = process.argv.includes('--rig');
const portraits = process.argv.includes('--portrait');
const definitions = rigs ? loadBestiary() : [];
const templates = (role) => ({
  templates: new Map(definitions.filter((row) => row.role === role).map((row) => [row.definitionId, row])),
});
function crystal() {
  const points = [
    [-0.36, 0, -0.36],
    [0.36, 0, -0.36],
    [0.36, 0, 0.36],
    [-0.36, 0, 0.36],
    [0, 1, 0],
  ];
  return glb([[0, 1, 4, 1, 2, 4, 2, 3, 4, 3, 0, 4].map((id) => points[id])]);
}
const server = startAdminServer({
  port: 0,
  user: 'studio',
  pass: password,
  scriptsDir: path.join(repo, 'apps/scripts/src'),
  clientAppDir: path.join(temp, 'client'),
  saveDir: temp,
  sharedCtx: {
    world: { items: new Map(), mobiles: new Map() },
    monsters: templates('monster'),
    npcs: templates('npc'),
  },
});
let browser;
try {
  await once(server, 'listening');
  await mkdir(out, { recursive: true });
  if (process.argv.includes('--library')) {
    // Asset routes read from the isolated client directory. Bring only
    // the extracted manifests and atlas pages visited by this audit.
    const source = path.join(repo, 'apps/client/public/assets');
    const destination = path.join(temp, 'client/public/assets');
    await mkdir(destination, { recursive: true });
    const copy = (name) => copyFile(path.join(source, path.basename(name)), path.join(destination, path.basename(name)));
    const manifest = async (name) => {
      await copy(name);
      return JSON.parse(await readFile(path.join(destination, name), 'utf8'));
    };
    for (const name of ['multi.json', 'mobiles-atlas.json']) await copy(name);
    const tiles = await manifest('tiledata.json');
    const lamps = Object.entries(tiles.statics).filter(([, row]) => /lamp post/i.test(row?.name)).map(([id]) => Number(id));
    const mobile = await manifest('mobiles-atlas-index.json');
    const shard = await manifest(path.basename(mobile.shards[Math.floor(12 / mobile.shardSize)].file));
    for (const body of [12, Object.keys(shard.bodies)[0]]) {
      const action = Object.values(shard.bodies[body].actions)[0];
      const frame = Object.values(action.dirs)[0].find((f) => f?.w > 0 && f?.h > 0);
      await copy(mobile.pages[frame.page].file);
    }
    for (const [kind, ids] of [['gump', [100]], ['static', [0xb20, 0xf6c, 0x1415, 11119, 3821, ...lamps]]]) {
      const atlas = await manifest(kind + '-atlas.json');
      const pages = new Set(ids.map((id) => atlas.tiles[id + (kind === 'static' ? 0x4000 : 0)]?.page));
      for (const page of pages) if (page != null) await copy(kind + '-atlas-' + String(page).padStart(3, '0') + '.png');
    }
  }
  if (rigs) {
    const source = path.join(repo, 'apps/client/public/client-rigs');
    const destination = path.join(temp, 'client/public/client-rigs');
    await mkdir(destination, { recursive: true });
    const stock = JSON.parse(await readFile(path.join(source, 'stock.json'), 'utf8'));
    const index = JSON.parse(await readFile(path.join(source, 'anatomy/index.json'), 'utf8'));
    const actor = index.entries.find((row) => row.aliases.includes('crimson-dragon'));
    assert.ok(actor && /^[\da-f]{64}$/.test(actor.asset));
    const skeleton = index.entries.find((row) => row.aliases.includes('skeleton'));
    assert.ok(skeleton && /^[\da-f]{64}$/.test(skeleton.asset));
    await mkdir(path.join(destination, 'anatomy'), { recursive: true });
    for (const name of ['index.json', actor.asset + '.rig', skeleton.asset + '.rig'])
      await copyFile(path.join(source, 'anatomy', name), path.join(destination, 'anatomy', name));
    for (const name of ['stock.json', ...stock.entries.map((row) => row.asset + '.json')]) {
      if (name === 'stock.json' || /^[\da-f]{64}\.json$/.test(name))
        await copyFile(path.join(source, name), path.join(destination, name));
    }
  }
  browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || 'msedge' });
  const page = await browser.newPage({ viewport: { width: 1440, height: 940 } });
  page.setDefaultTimeout(20000);
  const errors = [];
  page.on('pageerror', (err) => errors.push(err.message));
  page.on('response', (resp) => {
    if (resp.status() >= 400) console.warn(resp.status(), resp.url());
  });
  page.on('console', (msg) => {
    if (msg.type() === 'error' || msg.text().includes('[3D]')) console.warn(msg.text());
  });
  const base = 'http://127.0.0.1:' + server.address().port;
  const login = await page.request.post(base + '/api/auth/login', {
    headers: { Origin: base },
    data: { username: 'studio', password },
  });
  assert.equal(login.status(), 200);
  await page.goto(base + '/model-studio');
  const current = async () =>
    JSON.parse(await readFile(path.join(temp, 'client', 'public', 'client-models.json'), 'utf8'));
  const ready = async () => {
    await page.waitForFunction(
      () =>
        document.querySelector('#triangles').textContent ||
        !document.querySelector('#preview-error').hidden,
    );
    assert.equal(
      await page.locator('#preview-error').isVisible(),
      false,
      await page.textContent('#preview-error'),
    );
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  };
  await ready();
  if (portraits) {
    const captures = [];
    for (const [body, race] of [
      [400, 'human'],
      [606, 'elf'],
      [666, 'gargoyle'],
    ]) {
      await page.goto(base + '/model-studio?kind=body&id=' + body);
      await ready();
      await page.click('#stock');
      await ready();
      await page.selectOption('#light', '0');
      const count = Number((await page.textContent('#triangles')).replace(/[^0-9]/g, ''));
      assert(count > 2500);
      await page.click('#portrait');
      await ready();
      assert.equal(await page.getAttribute('#portrait', 'aria-pressed'), 'true');
      await page.screenshot({ path: path.join(out, 'admin-portrait-' + race + '.png') });
      await page.click('#reset');
      await ready();
      assert.equal(await page.getAttribute('#portrait', 'aria-pressed'), 'false');
      captures.push({ body, count });
    }
    await page.goto(base + '/model-studio?kind=art&id=0x1f03&variant=outfit');
    await ready();
    await page.selectOption('#wearer', '606');
    await ready();
    await page.click('#portrait');
    await ready();
    await page.screenshot({ path: path.join(out, 'admin-portrait-robe.png') });
    await page.setViewportSize({ width: 390, height: 844 });
    await ready();
    assert.equal(await page.evaluate(() => document.body.scrollWidth <= innerWidth), true);
    console.log('3D Studio portrait cameras verified', captures);
    await page.setViewportSize({ width: 1440, height: 940 });
    await page.goto(base + '/model-studio');
    await ready();
  }
  if (rigs) await rigJourney(page, base, current);
  if ((!rigs && !portraits) || process.argv.includes('--library')) {
    await page.click('#stock');
    await ready();
    assert.equal(await page.isHidden('#custom'), true);
    assert.equal(await page.inputValue('#shape'), '');
    await page.selectOption('#shape', 'shrine');
    await page.click('[data-material="iron"]');
    await page.locator('#palette button').nth(3).click();
    await page.locator('#yaw-value').fill('26');
    await page.locator('#yaw-value').press('Tab');
    await ready();
    await page.click('#publish');
    await page.click('#accept');
    await page.waitForFunction(() => document.querySelector('#state').textContent === 'Published mapping');
    assert.equal((await current()).entries[0].yaw, 26);
    await page.reload();
    await ready();
    assert.equal(await page.inputValue('#shape'), 'shrine');
    await page.screenshot({ path: path.join(out, prefix + '.png') });
    assert.equal(await page.isVisible('#match-label'), false);
    const publish = async () => {
      await page.click('#publish');
      await page.click('#accept');
      await page.waitForFunction(
        () => document.querySelector('#state').textContent === 'Published mapping',
      );
      await ready();
    };
    await page.click('#guides');
    await page.click('#pivot summary');
    await page.locator('#anchorX-value').fill('0.25');
    await page.locator('#anchorX-value').press('Tab');
    await ready();
    await page.screenshot({ path: path.join(out, prefix + '-anchors.png') });
    await publish();
    assert.equal((await current()).schema, 2);
    assert.equal((await current()).entries[0].anchorX, 0.25);
    await page.click('#load-checkpoint');
    await page.waitForFunction(() =>
      document.querySelector('#feedback').textContent.includes('Checkpoint loaded'),
    );
    assert.equal(await page.inputValue('#anchorX-value'), '0');
    assert.equal((await current()).entries[0].anchorX, 0.25);
    await publish();
    assert.equal((await current()).entries[0].anchorX, undefined);
    await page.click('#guides');
    await page.click('#pivot summary');
    await page.selectOption('#variant', 'hue');
    await page.locator('#match').fill('0x15');
    await page.click('#lookup button');
    assert.equal(await page.inputValue('#shape'), 'shrine');
    await page.selectOption('#shape', 'arch');
    await page.click('#revert');
    assert.equal(await page.inputValue('#shape'), 'shrine');
    await publish();
    const variants = (await current()).entries;
    assert.equal(variants.length, 2);
    assert.equal(variants.find((e) => e.variant === 'hue').match, 21);
    if (process.argv.includes('--review')) {
      await page.click('#review-open');
      const review = page.locator('dialog.model-review');
      await review.locator('[data-finish]').selectOption('oak');
      await review.locator('[data-group]').selectOption('shape');
      assert.equal(await review.locator('.mr-rows input:checked').count(), 2);
      await review.locator('[data-batch]').click();
      page.once('dialog', (d) => d.accept());
      await review.locator('[data-batch]').click();
      await review.waitFor({ state: 'detached' });
      assert.deepEqual(
        (await current()).entries.map((e) => e.material),
        ['oak', 'oak'],
      );
      await page.click('#review-open');
      await review.locator('[data-before]').selectOption({ index: 2 });
      await page.waitForTimeout(500);
      await page.screenshot({ path: path.join(out, 'admin-checkpoint.png') });
      await review.locator('[data-done]').click();
    }
    await page.click('#restore');
    await page.click('#accept');
    await page.waitForFunction(() =>
      document.querySelector('#feedback').textContent.includes('Variant removed.'),
    );
    assert.equal((await current()).entries.length, 1);
    assert.equal((await current()).entries[0].yaw, 26);
    await page.click('#restore');
    await page.click('#accept');
    await page.waitForFunction(() =>
      document.querySelector('#feedback').textContent.includes('Default restored'),
    );
    await ready();
    assert.deepEqual((await current()).entries, []);
    for (const name of ['Dragon', 'Small house', 'Moongate']) {
      await page.locator('#examples button').filter({ hasText: name }).click();
      await page.click('#stock');
      await ready();
      await page.click('#custom');
      await ready();
      if (name === 'Dragon') {
        await page.selectOption('#pose', 'attack');
        await page.selectOption('#light', '0');
        await page.focus('canvas');
        for (let i = 0; i < 5; i++) await page.keyboard.press('+');
        await page.locator('canvas').evaluate((canvas) => canvas.blur());
        await ready();
        await page.screenshot({ path: path.join(out, prefix + '-dragon.png') });
      }
    }
    await page.setInputFiles('#upload', {
      name: 'pyramid.glb',
      mimeType: 'model/gltf-binary',
      buffer: crystal(),
    });
    await page.waitForFunction(() => document.querySelector('#triangles').textContent === '4 triangles');
    await page.locator('#credit').fill('Studio test pyramid · CC0');
    await publish();
    assert.equal((await current()).entries[0].mesh.faces.length, 16);
    assert.equal((await current()).entries[0].credit, 'Studio test pyramid · CC0');
    await page.click('#restore');
    await page.click('#accept');
    await page.waitForFunction(() =>
      document.querySelector('#feedback').textContent.includes('Default restored'),
    );
    await ready();
    await page.setViewportSize({ width: 390, height: 844 });
    await ready();
    assert.equal(await page.evaluate(() => document.body.scrollWidth <= innerWidth), true);
    if (process.argv.includes('--library')) await libraryJourney(page, base, current);
  }
  assert.deepEqual(errors, []);
  if ((!rigs && !portraits) || process.argv.includes('--library'))
    console.log(
      '3D Studio pass · WebGL, GLB and credit, anchors, variants, draft discard, checkpoint, publish, reload, restore, mobile width',
    );
} finally {
  await browser?.close();
  await new Promise((resolve) => server.close(resolve));
  await closeAssetWorkers();
  await rm(temp, { recursive: true, force: true });
}
async function rigJourney(page, base, current) {
  const screenshot = (name) => page.screenshot({ path: path.join(out, 'admin-rig-' + name + '.png') });
  const stage = () => page.locator('#gpu').filter({ hasText: 'GPU skinning' }).waitFor();
  const report = async () =>
    console.log(
      await page.evaluate(() =>
        ['feedback', 'preview-error', 'gpu', 'summary', 'coverage', 'state'].map(
          (id) => document.getElementById(id)?.textContent,
        ),
      ),
    );
  try {
    await page.click('#browse');
    await page.selectOption('#body-filter', 'anatomy');
    await page.fill('#find-body', 'crimson-dragon');
    await page.click('button[title="Preview crimson-dragon"]');
    await stage();
    await page.locator('#timeline').waitFor();
    await page.waitForTimeout(500);
    await screenshot('native-dragon');
    for (const [id, name] of [
      [1423, 'fox'],
      [1400, 'tyrannosaurus'],
    ]) {
      await page.locator(`#starter [data-body="${id}"]`).click();
      await page.locator('#timeline').waitFor();
      await stage();
      await page.waitForTimeout(300);
      await screenshot(name);
      if (name === 'fox') {
        await page.click('#motion-toggle');
        await page.click('#fallback-pose');
        await page.locator('#seek').fill('0.544');
        await page.waitForTimeout(200);
        await screenshot('pounce');
        await page.click('#motion-toggle');
      }
    }
    await page.locator('#starter [data-body="50"]').click();
    await stage();
    await page.click('#compare-toggle');
    await page
      .locator('#sprite-label')
      .filter({ hasText: /Action/ })
      .waitFor();
    await page.selectOption('#light', 'rain');
    await page.waitForTimeout(500);
    await screenshot('starter');
    if (process.argv.includes('--review')) {
      await page.click('#review-open');
      const review = page.locator('dialog.model-review');
      await review.locator('[data-site]').selectOption('1');
      await review
        .locator('output')
        .filter({ hasText: /Trammel|unavailable|not installed|missing|undefined/i })
        .waitFor();
      console.log(await review.locator('output').textContent());
      assert.match(await review.locator('output').textContent(), /Trammel/);
      await review.locator('[data-light]').selectOption('rain');
      await review.locator('[data-finish]').selectOption('iron');
      await review.locator('[data-scan]').click();
      await review.locator('.mr-report div').first().waitFor();
      assert((await review.locator('figure canvas').first().boundingBox()).width > 360);
      await page.waitForTimeout(400);
      await screenshot('review');
      await review.locator('[data-list]').click();
      const download = page.waitForEvent('download');
      await review.locator('[data-export]').click();
      const result = JSON.parse(await readFile(await (await download).path()));
      assert(result.report.length && result.clips.length);
      await review.locator('[data-done]').click();
    }
    await page.click('#atelier-open');
    const atelier = page.locator('dialog.atelier');
    await atelier.locator('[data-cost]').filter({ hasText: 'tris' }).waitFor();
    await atelier.locator('[data-mode]').selectOption('pose');
    await atelier.locator('[data-turn="6"]').click();
    await atelier.locator('[data-undo]:enabled').waitFor();
    await page.waitForTimeout(280);
    await screenshot('atelier');
    await atelier.locator('[data-mode]').selectOption('2');
    const box = await atelier.locator('[data-overlay]').boundingBox();
    await page.mouse.move(box.x + box.width * 0.34, box.y + box.height * 0.48);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.65, box.y + box.height * 0.48, { steps: 12 });
    await page.mouse.up();
    await atelier.locator('[data-info]').filter({ hasText: 'assigned' }).waitFor({ timeout: 4000 });
    await screenshot('mask');
    await atelier.locator('[data-close]').click();
    await page.click('#motion-toggle');
    await page.locator('#motion-graph').scrollIntoViewIfNeeded();
    assert.equal(await page.locator('#take-options input:checked').count(), 5);
    await page.click('#next-take');
    await page.locator('#seek').fill('0.292');
    await page.waitForTimeout(300);
    await screenshot('graph');
    await page.click('#motion-toggle');
    await page.locator('#pose-lab summary').click();
    await page.check('#show-joints');
    await page.check('#preview-lod');
    await page.click('#scan-pose');
    await page.locator('#scan-results').filter({ hasText: 'below floor' }).waitFor();
    await page.locator('#gpu').filter({ hasText: 'Joint cloud' }).waitFor();
    await screenshot('contacts');
    await page.uncheck('#show-joints');
    await page.uncheck('#preview-lod');
    await page.locator('#pose-lab summary').click();
    await stage();
    await page.click('#browse');
    await page.selectOption('#body-filter', '');
    await page.fill('#find-body', 'skeleton');
    await page.locator('button[title="Preview skeleton"]').waitFor();
    await screenshot('bestiary');
    await page.click('button[title="Preview skeleton"]');
    await stage();
    assert.equal(await page.inputValue('#variant'), 'definition');
    const file = process.env.NODEUO_RIG_GLB ?? path.join(repo, 'artifacts/rigs/Skeleton_Minion.glb');
    await page.setInputFiles('#upload', file);
    await page.locator('#feedback').filter({ hasText: 'Imported' }).waitFor();
    assert.equal(await page.isDisabled('#publish'), true);
    await page.click('#source-picker summary');
    await page
      .locator('#source-clips label')
      .filter({ hasNotText: /walk|idle|attack/i })
      .locator('input:checked')
      .last()
      .uncheck();
    await page.click('#apply-clips');
    await page.locator('#summary').filter({ hasText: '11 clips' }).waitFor();
    await page.click('#source-picker summary');
    await page.selectOption('#license', 'CC0-1.0');
    await page.fill('#credit', 'Kay Lousberg · KayKit Skeletons 1.0');
    await page.selectOption('#light', 'combat');
    await page.locator('#seek').fill('0.473');
    await page.locator('#attachment summary').click();
    await page.selectOption('#joint', '1');
    await page.locator('#offset-x').fill('0.06');
    await page.locator('#metallic').fill('0.31');
    await page.waitForTimeout(160);
    await screenshot('joints');
    await page.locator('#attachment summary').click();
    await page.locator('#clip-map').locator('..').locator('summary').click();
    const walk = await page
      .locator('#map-walk option')
      .evaluateAll((options) => options.find((row) => row.value && /^walk/i.test(row.textContent)).value);
    await page.selectOption('#map-walk', walk);
    await page.click('#motion-toggle');
    await page.locator('#motion-graph [data-state=attack]').click();
    await page.locator('#motion-contact').fill('0.41');
    await page.locator('#motion-blend').fill('0.09');
    await page.selectOption('#transition-from', 'run');
    await page.locator('#motion-blend').fill('0.04');
    await page.click('#motion-toggle');
    await page.selectOption('#light', '0');
    await page.evaluate(() => window.scrollTo(0, 0));
    await page
      .locator('#sprite-label')
      .filter({ hasText: /Action/ })
      .waitFor();
    await screenshot('timeline');
    await page.click('#atelier-open');
    await atelier.locator('[data-cost]').filter({ hasText: 'tris' }).waitFor();
    await atelier.locator('[data-mode]').selectOption('2');
    const paint = await atelier.locator('[data-overlay]').boundingBox();
    await page.mouse.move(paint.x + paint.width * 0.5, paint.y + paint.height * 0.2);
    await page.mouse.down();
    await page.mouse.move(paint.x + paint.width * 0.5, paint.y + paint.height * 0.8, { steps: 16 });
    await page.mouse.up();
    await atelier.locator('[data-info]').filter({ hasText: 'assigned' }).waitFor({ timeout: 4000 });
    await atelier.locator('[data-save]').click();
    await atelier.waitFor({ state: 'detached' });
    await page.click('#publish');
    await page.click('#accept');
    await page.locator('#state').filter({ hasText: 'Published mapping' }).waitFor();
    const manifest = await current();
    assert.equal(manifest.entries.length, 1);
    const row = manifest.entries[0];
    assert.equal(row.mesh, undefined);
    assert.equal(row.sockets.head.x, 0.06);
    assert.equal(row.metallic, 0.31);
    assert.equal(row.motion.walk, Number(walk));
    assert.equal(row.choreography.attack.contact, 0.41);
    assert.equal(row.choreography.attack.blend, 0.09);
    assert.equal(row.choreography.attack.from.run, 0.04);
    assert.equal(row.match, 'skeleton');
    assert.match(row.asset, /^[\da-f]{64}$/);
    const saved = await page.evaluate(async (hash) => {
      const response = await fetch('/api/studio/client-models?asset=' + hash);
      return (await response.json()).mesh.rig.dyeMask;
    }, row.asset);
    assert(
      saved.includes(2) && saved.includes(0),
      'Preserve painted and automatic triangles after publishing.',
    );
    await page.goto(base + '/model-studio?kind=body&id=50&variant=definition&match=skeleton');
    await stage();
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(300);
    assert.equal(await page.evaluate(() => document.body.scrollWidth <= innerWidth), true);
    await screenshot('mobile');
    await page.setViewportSize({ width: 1440, height: 940 });
    await page.click('#rig-profile summary');
    await page.click('#copy-rig');
    await page.click('#motion-toggle');
    await page.locator('#motion-contact').fill('0.62');
    page.once('dialog', (d) => d.accept());
    await page.click('#paste-rig');
    assert.equal(await page.inputValue('#motion-contact'), '0.41');
    await page.locator('#motion-contact').fill('0.62');
    await page.click('#publish');
    await page.click('#accept');
    await page.locator('#state').filter({ hasText: 'Published mapping' }).waitFor();
    assert.equal((await current()).entries[0].choreography.attack.contact, 0.62);
    await page.click('#load-checkpoint');
    await page.locator('#feedback').filter({ hasText: 'Checkpoint loaded' }).waitFor();
    assert.equal(await page.inputValue('#motion-contact'), '0.41');
    assert.equal((await current()).entries[0].choreography.attack.contact, 0.62);
    await page.click('#publish');
    await page.click('#accept');
    await page.locator('#state').filter({ hasText: 'Published mapping' }).waitFor();
    assert.equal((await current()).entries[0].choreography.attack.contact, 0.41);
    await page.click('#manage');
    page.once('dialog', (d) => d.accept());
    await page.locator('#pack-list .row').filter({ hasText: 'starter' }).locator('button').click();
    await page.locator('#feedback').filter({ hasText: 'Pack selection' }).waitFor();
    assert.deepEqual((await current()).disabledPacks, ['starter']);
    await page.click('#restore');
    await page.click('#accept');
    await page.locator('#feedback').filter({ hasText: 'Variant removed' }).waitFor();
    assert.equal((await current()).entries.length, 0);
    await page.goto(base + '/model-studio?kind=art&id=0x1f03&variant=outfit');
    await page.locator('#title').filter({ hasText: 'Clothing finish' }).waitFor();
    await page.click('[data-material="iron"]');
    await page.locator('#palette button').nth(4).click();
    await page.selectOption('#wearer', '401');
    await page.selectOption('#pose', 'walk');
    await page.locator('#triangles').filter({ hasText: 'triangles' }).waitFor();
    assert.equal(await page.locator('#import').isVisible(), false);
    await screenshot('cloth');
    await page.click('#publish');
    await page.click('#accept');
    await page.locator('#state').filter({ hasText: 'Published mapping' }).waitFor();
    assert.equal((await current()).entries[0].variant, 'outfit');
    await page.click('#restore');
    await page.click('#accept');
    await page.locator('#feedback').filter({ hasText: 'Variant removed' }).waitFor();
    await page.click('#manage');
    page.once('dialog', (d) => d.accept());
    await page.locator('#pack-list button').filter({ hasText: 'Enable' }).click();
    await page.locator('#feedback').filter({ hasText: 'Pack selection' }).waitFor();
    assert.deepEqual(await current(), { schema: 1, entries: [] });
    await page.goto(base + '/model-studio');
    console.log(
      'Animated rigs passed · starter pack, registry, GLB, timeline, GPU, license, socket, publication, mobile and rollback',
    );
  } catch (err) {
    await report();
    await screenshot('issue');
    throw err;
  }
}
async function libraryJourney(page, base, current) {
  const screenshot = (name) => page.screenshot({ path: path.join(out, 'admin-library-' + name + '.png') });
  const view = page.frameLocator('iframe.model-inline');
  const waitForModel = async () => {
    await view.locator('#triangles').filter({ hasText: 'triangles' }).waitFor();
    await view
      .locator('canvas')
      .evaluate(
        () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
      );
  };
  const open = async () => {
    await page.click('[data-dimension="3d"]');
    await waitForModel();
  };
  const close = async () => {
    await page.click('[data-dimension="2d"]');
    await page.locator('iframe.model-inline').waitFor({ state: 'detached' });
  };
  const publish = async (restore = false) => {
    await view.locator(restore ? '#restore' : '#publish').click();
    await view.locator('#accept').click();
    await view
      .locator('#feedback')
      .filter({ hasText: restore ? /restored|removed/ : /published/ })
      .waitFor();
    await waitForModel();
  };
  const fits = async () => {
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    assert.equal(
      await view.locator('body').evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      true,
    );
  };
  const direct = (kind, id) => page.goto(base + '/assets-workbench?kind=' + kind + '&id=' + id);
  await page.setViewportSize({ width: 1440, height: 940 });
  await direct('static', '0x0B20');
  await page.locator('#query').fill('0x0B20');
  await page.click('#open-id');
  await open();
  assert.equal(await view.locator('#id').inputValue(), '0x0B20');
  assert.equal(await view.locator('#stock').getAttribute('aria-pressed'), 'true');
  await fits();
  await screenshot('default');
  await view.locator('#shape').selectOption('shrine');
  await waitForModel();
  await publish();
  await close();
  await page.locator('.model-status.assigned').waitFor();
  await page.locator('[data-id="2848"] .model-badge').waitFor();
  await screenshot('2d');
  await open();
  assert.equal(await view.locator('#shape').inputValue(), 'shrine');
  await view.locator('#variant').selectOption('equipped');
  await view.locator('#lookup button').click();
  await waitForModel();
  assert.equal(await view.locator('#publish').isDisabled(), true);
  const upload = (buffer) =>
    view.locator('#upload').setInputFiles({ name: 'gear.glb', mimeType: 'model/gltf-binary', buffer });
  await upload(Buffer.from('invalid'));
  await view.locator('#feedback[data-error=true]').waitFor();
  await upload(crystal());
  await view.locator('#triangles').filter({ hasText: '4 triangles' }).waitFor();
  assert.equal(await view.locator('#scale-value').getAttribute('max'), '2');
  await publish();
  assert.equal((await current()).entries.length, 2);
  await screenshot('equipped');
  const meshSize = await view.locator('#extent').textContent();
  for (const layer of ['1', '2', '6']) {
    await view.locator('#layer').selectOption(layer);
    await view.locator('#wearer').selectOption(layer === '2' ? '401' : '400');
    await view.locator('#pose').selectOption(layer === '2' ? 'walk' : 'idle');
    await waitForModel();
    assert.equal(await view.locator('#extent').textContent(), meshSize);
    assert.equal(await view.locator('#triangles').textContent(), '4 triangles');
    assert.equal(await view.locator('#publish').isDisabled(), true);
    await screenshot('fit-' + layer);
  }
  await publish(true);
  assert.equal((await current()).entries[0].shape, 'shrine');
  await upload(crystal());
  await view.locator('#triangles').filter({ hasText: '4 triangles' }).waitFor();
  await publish();
  assert.equal((await current()).entries[0].shape, 'glb');
  await publish(true);
  assert.deepEqual((await current()).entries, []);
  await close();
  await page.locator('.model-status:not(.assigned)').waitFor();
  await page.setViewportSize({ width: 1440, height: 1080 });
  await direct('static', 0x1415);
  await open();
  await view.locator('#try-on').selectOption('1');
  await view.locator('#wearer').selectOption('401');
  await view.locator('#pose').selectOption('walk');
  await waitForModel();
  assert.equal(await view.locator('#title').textContent(), 'Equipped · Layer 13');
  assert.equal(await view.locator('#stock').getAttribute('aria-pressed'), 'true');
  assert.equal(await view.locator('#publish').isDisabled(), true);
  await view.locator('#light').selectOption('0');
  await screenshot('armour');
  await view.locator('#try-on').selectOption('0');
  await waitForModel();
  await close();
  await direct('static', 11119);
  await open();
  await view.locator('#variant').selectOption('equipped');
  await view.locator('#lookup button').click();
  const example = path.join(out, 'admin-library-circlet.glb');
  await writeFile(example, circlet());
  await view.locator('#upload').setInputFiles(example);
  await view.locator('#triangles').filter({ hasText: '368 triangles' }).waitFor();
  await view.locator('#layer').selectOption('6');
  await view.locator('#wearer').selectOption('401');
  await view.locator('#light').selectOption('0');
  await waitForModel();
  await screenshot('circlet');
  await view.locator('canvas').focus();
  for (let i = 0; i < 6; i++) await page.keyboard.press('+');
  await view.locator('canvas').evaluate((canvas) => canvas.blur());
  await waitForModel();
  await screenshot('circlet-close');
  await view.locator('#revert').click();
  await close();
  await page.setViewportSize({ width: 1440, height: 940 });
  assert.deepEqual((await current()).entries, []);
  await direct('animation', 12);
  await open();
  assert.equal(await view.locator('#kind').inputValue(), 'body');
  await view.locator('#light').selectOption('0');
  await view.locator('#pose').selectOption('attack');
  await waitForModel();
  await screenshot('body');
  await page.setViewportSize({ width: 390, height: 844 });
  await fits();
  await screenshot('mobile');
  await view.locator('#shape').selectOption('orc');
  page.once('dialog', (d) => d.dismiss());
  await page.click('[data-dimension="2d"]');
  assert.equal(await page.locator('iframe.model-inline').isVisible(), true);
  page.once('dialog', (d) => d.accept());
  await close();
  await screenshot('mobile-2d');
  await page.setViewportSize({ width: 1440, height: 940 });
  await direct('multi', 8002);
  await page.locator('#multi-preview .badge').filter({ hasText: 'Footprint only' }).waitFor();
  await direct('multi', 203);
  await page.locator('#multi-preview .badge').filter({ hasText: 'Hidden fixtures' }).waitFor();
  await direct('multi', 26);
  const canvas = page.locator('#multi-preview canvas.multi-world');
  await canvas.waitFor();
  assert.ok(Number(await canvas.getAttribute('data-count')) > 150);
  assert.ok(Number(await canvas.getAttribute('height')) > 500, 'Full mast and 44px diamond');
  await screenshot('galleon');
  await open();
  assert.equal(await page.locator('dialog[open]').count(), 0);
  assert.ok(await page.locator('.side').isVisible());
  assert.ok(await page.locator('#rows').isVisible());
  assert.ok(await view.locator('#custom').isHidden());
  assert.equal(await view.locator('#shape').inputValue(), '');
  await page.locator('[data-id="27"]').click();
  await view.locator('#reference').filter({ hasText: ' / 27' }).waitFor();
  await waitForModel();
  await close();
  await direct('multi', 10);
  await open();
  assert.equal(await view.locator('#stock').getAttribute('aria-pressed'), 'true');
  assert.equal(await view.locator('#shape').inputValue(), '');
  assert.equal(await view.locator('#publish').isDisabled(), true);
  assert.equal(await view.locator('#category').textContent(), 'Multi / ship');
  assert.equal(await view.locator('#title').textContent(), 'Ship');
  await screenshot('ship');
  await view.locator('#shape').selectOption('tower');
  await waitForModel();
  assert.equal(await view.locator('#custom').textContent(), 'Draft');
  await view.locator('#revert').click();
  await waitForModel();
  assert.equal(await view.locator('#shape').inputValue(), '');
  await close();
  await direct('multi', 100);
  await open();
  assert.equal(await view.locator('#kind').inputValue(), 'multi');
  await waitForModel();
  await screenshot('house');
  await view.locator('canvas').focus();
  await page.keyboard.press('Escape');
  await page.locator('iframe.model-inline').waitFor({ state: 'detached' });
  await direct('gump', 0x64);
  await page.locator('#main > .detail-head').filter({ hasText: '100' }).waitFor();
  assert.equal(await page.locator('.model-toolbar').count(), 0);
  await page.goto(base + '/model-studio?kind=art&id=65536');
  await page.locator('#preview-error').filter({ hasText: 'Invalid' }).waitFor();
  assert.equal(await page.isDisabled('#publish'), true);
  await page.goto(base + '/studio?domain=items&file=config/items.json');
  const field = page
    .locator('.visual-field')
    .filter({ has: page.locator('[data-visual-picker="item"]') })
    .first();
  const original = await field.locator('input').inputValue();
  async function checkNewTab(trigger, id) {
    const [opened] = await Promise.all([page.context().waitForEvent('page'), trigger.click()]);
    const preview = opened.frameLocator('iframe.model-inline');
    await preview.locator('#reference').filter({ hasText: ' / ' + id }).waitFor();
    assert.equal(Number(await preview.locator('#id').inputValue()), Number(id));
    assert.equal(await opened.evaluate(() => window.opener), null);
    await opened.close();
  }
  await checkNewTab(field.locator('.model-quick'), original);
  await page.locator('[data-visual-picker="item"]').first().click();
  await page.locator('[data-dimension="3d"]').click();
  await page.locator('[data-picker-search]').fill('lamp post');
  await checkNewTab(page.locator('[data-asset-id="2848"]'), 2848);
  assert.equal(await page.inputValue('[data-picker-search]'), 'lamp post');
  assert.equal(await field.locator('input').inputValue(), original);
  await screenshot('picker');
  await page.locator('[data-dimension="3d"]').press('ArrowLeft');
  await page.keyboard.press('Enter');
  await page.locator('[data-asset-id="2848"]').click();
  assert.equal(await field.locator('input').inputValue(), '2848');
  // Leave the local Content Studio draft unrelated to this test unpublished.
  await page.locator('#undo').click();
  assert.equal(await field.locator('input').inputValue(), original);
  await page.goto(base + '/#assets');
  await page.waitForURL(/\/assets-workbench/);
  const shell = page;
  await shell.locator('[data-kind="animation"]').click();
  await shell.locator('#query').fill('0x0C');
  await shell.locator('#open-id').click();
  await shell
    .locator('.model-toolbar')
    .filter({ hasText: '0x000C' })
    .locator('[data-dimension="3d"]')
    .click();
  const nested = shell.frameLocator('iframe.model-inline');
  await nested.locator('#triangles').filter({ hasText: 'triangles' }).waitFor();
  await screenshot('panel');
  await shell.locator('[data-dimension="2d"]').click();
  assert.equal(await shell.locator('#query').inputValue(), '0x0C');
  assert.deepEqual((await current()).entries, []);
  console.log('Library passed · item, body, multi, GLB, equipment, 2D restore, Content Studio and mobile');
}
