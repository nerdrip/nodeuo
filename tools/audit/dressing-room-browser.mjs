import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium } from '../../apps/client/node_modules/playwright/index.mjs';
import { startAdminServer } from '../../apps/server/src/admin/admin-server.js';
import { World } from '../../apps/server/src/world/world.js';

// Use a disposable shard. The installed art and script catalogues are read-only.
const output = resolve(process.argv[2] || 'artifacts/audit/dressing-room');
mkdirSync(output, { recursive: true });
const saveDir = mkdtempSync(join(tmpdir(), 'nodeuo-fitting-room-'));
const account = { username: 'admin', accessLevel: 'Admin', banned: false, characters: [] };
const accounts = {
  accounts: new Map([['admin', account]]),
  authenticate: (name, password) => name === account.username && password === 'audit-secret'
    ? { ok: true, account } : { ok: false, reason: 'invalid' },
};
const server = startAdminServer({
  port: 0, host: '127.0.0.1', accounts, saveDir,
  scriptsDir: resolve(import.meta.dirname, '../../apps/scripts/src'),
  sharedCtx: { world: new World() },
});
if (!server.listening) await new Promise(ok => server.once('listening', ok));
const base = 'http://127.0.0.1:' + server.address().port;
const errors = [], previews = [], samples = [];
const lastRequest = {};
const storage = 'nodeuo.dressingRoom.outfits.v1';
let browser, page;

const shot = name => page.screenshot({ path: join(output, name + '.png') });
async function rendered() {
  await page.waitForFunction(() => document.querySelectorAll('.surface[aria-busy="false"]').length === 2);
  const scenes = await page.locator('.surface canvas').evaluateAll(nodes => nodes.map(canvas => {
    const { width, height, id, hidden } = canvas;
    const pixels = canvas.getContext('2d').getImageData(0, 0, width, height).data;
    let opaque = 0, rgb = 0;
    for (let i = 0; i < pixels.length; i += 4) {
      if (!pixels[i + 3]) continue;
      opaque++;
      rgb += pixels[i] * 65536 + pixels[i + 1] * 256 + pixels[i + 2];
    }
    return { id, width, height, opaque, rgb, hidden, note: document.getElementById(id + 'Note').textContent };
  }));
  assert.equal(scenes.length, 2);
  for (const scene of scenes) {
    assert.ok(!scene.hidden && scene.opaque > 100, 'Empty ' + scene.id + ' ' + JSON.stringify(previews.slice(-2)));
  }
  return scenes;
}

async function setHue(target, hue) {
  await page.click(target);
  await page.fill('#hueId', '0x4000');
  assert.ok(await page.isDisabled('#applyHue'));
  await page.fill('#hueId', hue);
  await page.click('#applyHue');
  await rendered();
  assert.equal(await page.locator(target + ' span:last-child').textContent(), String(Number(hue)));
}

try {
  const channel = process.env.BROWSER_CHANNEL || (process.platform === 'win32' ? 'msedge' : undefined);
  browser = await chromium.launch({ channel, headless: true });
  page = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
  page.setDefaultTimeout(25000);
  page.on('pageerror', error => errors.push(error.message));
  page.on('response', response => {
    const url = new URL(response.url());
    if (response.status() >= 400) errors.push(url.pathname + ' ' + response.status());
    if (url.pathname !== '/api/dressing-room/preview') return;
    const q = url.searchParams, headers = response.headers();
    lastRequest[q.get('view')] = url.search;
    previews.push({ mode: q.get('mode'), body: q.get('body'), view: q.get('view'),
      frames: Number(headers['x-frame-count']), missing: headers['x-missing-layers'] || '' });
  });
  await page.goto(base + '/login');
  await page.fill('#u', 'admin');
  await page.fill('#p', 'audit-secret');
  await Promise.all([page.waitForURL(base + '/'), page.click('#btn')]);
  await page.waitForSelector('#tabs [data-tab="studio"]:visible');
  assert.equal(previews.length, 0);
  await page.click('[data-tab="studio"]');
  await Promise.all([page.waitForURL(base + '/dressing-room'), page.click('#content-nav a[href="/dressing-room"]')]);
  await rendered();
  const originals = await page.isVisible('#modes');
  const bodies = ['400','401','605','606','666','667'];
  assert.deepEqual(await page.locator('#body option').evaluateAll(options => options.map(o => o.value)), bodies);
  for (const mode of originals ? ['originals', 'classic'] : ['classic']) {
    if (originals) await page.click('[data-mode="' + mode + '"]');
    await page.fill('#search','BarreraaksRing');
    await page.locator('#results [data-index]').first().click();
    const transformed=await rendered();
    assert.match(transformed.find(scene=>scene.id==='map').note,/World form 0x014e/);
    await page.fill('#search','BloodwormCostume');
    await page.locator('#results [data-index]').first().click();
    assert.match(await page.textContent('#toast'),/Remove the current transformation/);
    await page.click('#clear');
    await page.fill('#search','');
    await rendered();
    for (const body of bodies) {
      await page.selectOption('#body', body);
      await page.selectOption('#sets', Number(body) >= 666 ? 'gargoyle' : 'guard');
      const scenes = await rendered();
      assert.equal(await page.inputValue('#body'), body);
      assert.equal(await page.locator('#equipped .piece').count(), Number(body) >= 666 ? 3 : 8);
      for (const view of ['paperdoll', 'map']) {
        const preview = previews.findLast(p => p.view === view);
        assert.equal(preview.mode, mode);
        assert.equal(preview.body, body);
        assert.ok(preview.frames > 0);
        assert.equal(preview.missing, '', 'Missing preset artwork for ' + mode + ' ' + body + ' ' + view);
      }
      samples.push({ mode, body, scenes });
      await shot(mode + '-' + body);
    }
  }
  if (originals) {
    await page.click('[data-mode="originals"]');
    await page.selectOption('#motion','62');
    const flying=await rendered();
    assert.equal(flying.find(s=>s.id==='map').note,'');
    assert.ok(previews.findLast(p=>p.view==='map').frames>1);
    await shot('flight');
  }
  await page.selectOption('#body', '606');
  if (originals) {
    assert.equal(await page.inputValue('#motion'),'4');
    await page.selectOption('#motion','0');
  }
  await page.selectOption('#sets', 'mage');
  await rendered();
  await page.click('#shortcuts [data-slot="6"]');
  assert.equal(await page.inputValue('#filter'), '6');
  await page.fill('#search', 'no-such-wearable');
  await page.click('#results [data-reset]');
  assert.equal(await page.inputValue('#filter'), '0');
  await page.click('#equipped [data-remove="6"]');
  await page.fill('#search', 'wizard hat');
  await page.locator('#results [data-index]', { hasText: /wizard.*hat/i }).first().waitFor();
  await page.fill('#search', '0x1718');
  const hat = page.locator('#results [data-index]').first();
  assert.match(await hat.innerText(), /0x1718/);
  await hat.click();
  assert.match(await page.locator('#equipped [data-browse="6"]').innerText(), /0x1718/);
  const before = await rendered();
  await setHue('#equipped [data-hue="6"]', '0x0485');
  const dyed = await rendered();
  assert.notDeepEqual(dyed.map(s => s.rgb), before.map(s => s.rgb), 'Hat colour never changed');
  await setHue('#skin', '1024');
  const coloured = await rendered();
  const expectedRequests = { ...lastRequest };
  assert.notDeepEqual(coloured.map(s => s.rgb), dyed.map(s => s.rgb), 'Skin colour never changed');
  await page.click('#skin');
  await page.waitForSelector('#hues [data-id]');
  await page.fill('#hueId', '1052');
  await rendered();
  assert.notDeepEqual(lastRequest, expectedRequests);
  await shot('palette');
  await page.fill('#findHue', '0x041c');
  const swatch = page.locator('#hues [data-id="1052"][aria-pressed="true"]');
  await swatch.hover();
  assert.ok(await swatch.evaluate(button =>
    window.getComputedStyle(button).backgroundColor === window.getComputedStyle(document.getElementById('sample')).backgroundColor),
    'Hovering or selecting a colour replaced its actual hue');
  await Promise.all([
    page.waitForResponse(response => response.url().endsWith(expectedRequests.paperdoll)),
    page.waitForResponse(response => response.url().endsWith(expectedRequests.map)),
    page.click('#palette [data-close]'),
  ]);
  await rendered();
  assert.deepEqual(lastRequest, expectedRequests, 'Cancelled hue was not restored');
  await page.click('#save');
  await page.fill('#setName', 'Twilight');
  await page.click('#saveSet');
  await page.waitForSelector('#local option', { state: 'attached' });
  const [saved] = await page.evaluate(key => JSON.parse(localStorage.getItem(key)), storage);
  assert.equal(saved.name, 'Twilight');
  assert.equal(saved.body, '606');
  assert.equal(saved.skin, 0x8000 | 1024);
  assert.equal(saved.equipment.find(p => p.layer === 6).hue & 0x3fff, 0x485);
  await page.click('#clear');
  assert.equal(await page.locator('#equipped .piece').count(), 0);
  await page.reload();
  await page.selectOption('#sets', 'local-0');
  const restored = await rendered();
  assert.deepEqual(lastRequest, expectedRequests, 'Restoring saved gear changed the preview request');
  // GPU readback of antialiased pixels varies slightly across page loads.
  for (const [i, scene] of restored.entries()) {
    assert.equal(scene.opaque, coloured[i].opaque);
    assert.ok(Math.abs(scene.rgb / coloured[i].rgb - 1) < 0.001);
  }
  await shot('saved');
  await page.click('#enlarge');
  await page.waitForSelector('#inspect[open] canvas');
  await page.click('#inspect [data-close]');
  await page.selectOption('#motion', '2');
  await page.selectOption('#direction', '7');
  await rendered();
  assert.ok(await page.isVisible('#map.mirrored'));
  await page.click('#play');
  await page.waitForFunction(() => Number(document.querySelector('#phase').value) > 0);
  await page.click('#play');
  await page.click('#next');
  await rendered();
  assert.equal(await page.inputValue('#direction'), '0');
  for (const width of [768,375]) {
    await page.setViewportSize({ width, height: 900 });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'Overflow at ' + width);
    await shot('narrow-' + width);
  }

  // Only conceal the optional pack in the catalogue. Both renderers above,
  // and every Classic preview below, go through the actual server.
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.route('**/api/item-studio/catalog', async route => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...await response.json(), originals: false, wardrobe: [] } });
  });
  const start = previews.length;
  await page.reload();
  await rendered();
  assert.ok(await page.isHidden('#modes'));
  assert.equal(await page.locator('#source option[value="wardrobe"]').count(), 0);
  await page.selectOption('#sets', 'local-0');
  await rendered();
  assert.ok(previews.length >= start + 4 && previews.slice(start).every(p => p.mode === 'classic'));
  await shot('classic-only');
  page.once('dialog', dialog => dialog.accept());
  await page.click('#delete');
  assert.equal(await page.locator('#local option').count(), 0);
  assert.deepEqual(errors, []);
  console.log('Fitting room OK. Bodies:', bodies.length, 'Originals:', originals, 'previews:', previews.length,
    'missing art notices:', previews.filter(p => p.missing).length);
} catch (error) {
  console.error(errors, previews.slice(-2));
  await page?.screenshot({ path: join(output, 'failure.png') }).catch(() => {});
  throw error;
} finally {
  writeFileSync(join(output, 'report.json'), JSON.stringify({ samples, previews, errors }, null, 2));
  await browser?.close();
  await new Promise(ok => server.close(ok));
  rmSync(saveDir, { recursive: true, force: true });
}
