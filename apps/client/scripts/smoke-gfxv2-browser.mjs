import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const url = new URL(process.env.GFXV2_SMOKE_URL || 'http://127.0.0.1:5173/?runtimeAudit=1');
url.searchParams.delete('graphicsVersion');
const browser = await chromium.launch({ headless: true,
  ...(process.env.WORLD_AUDIT_BROWSER ? { channel: process.env.WORLD_AUDIT_BROWSER } : {}) });
try {
  // The missing-catalog fixture needs Playwright to intercept the request in production too.
  const page = await browser.newPage({ serviceWorkers: 'block' });
  const graphics = page.locator('#m-graphics');
  const artPath = '/custom/nodeuo-originals/index.json';
  const catalogPath = '/custom/nodeuo-originals/runtime/catalog.json';
  const supportPath = '/assets/nodeuo-originals-support/index.json';
  const artRequests = [];
  let downloads = 0;
  page.on('response', response => {
    const path = new URL(response.url()).pathname;
    if ((path === artPath || path === catalogPath) && response.request().method() === 'GET'
        && response.status() === 200 && response.headers()['content-type']?.includes('json')) downloads++;
  });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('request', (request) => {
    const path = new URL(request.url()).pathname;
    if (path === artPath || path === catalogPath) artRequests.push(request.method());
  });
  const waitForOriginals = () => page.waitForFunction(() =>
    document.querySelector('#m-graphics option[value="originals"]')?.disabled === false);
  const selectOriginals = async () => {
    await graphics.selectOption('originals');
    await page.waitForFunction(() => document.querySelector('#m-graphics-status')?.textContent.startsWith('Originals v'));
  };
  const graphicsMode = (revisions = {}) => page.evaluate(async ({ support, originals }) => {
    const moduleUrl = performance.getEntriesByType('resource').findLast((entry) => {
      const { pathname } = new URL(entry.name);
      return pathname === '/src/assets/asset-manager.js' || pathname.startsWith('/assets/asset-manager-');
    })?.name;
    const module = await import(moduleUrl ?? '/src/assets/asset-manager.js');
    const assets = module.assets ?? Object.values(module).find((value) => typeof value?.staticTexture === 'function');
    if (support) assets._gfxV2Revision = support;
    if (originals) assets._originalArt = { ...assets._originalArt, updatedAt: originals };
    return assets.graphicsVersion;
  }, revisions);

  await page.goto(url.href);
  await waitForOriginals();
  assert.deepEqual(await graphics.locator('option').evaluateAll((options) => options.map(({ value }) => value)),
    ['classic', 'originals']);
  assert.equal(await graphics.inputValue(), 'classic');

  await page.evaluate(() => localStorage.setItem('uo.graphicsVersion', 'gfxv2'));
  await page.reload();
  await waitForOriginals();
  assert.equal(await graphics.inputValue(), 'classic');
  assert.equal(await graphicsMode(), 'classic');

  assert.ok(artRequests.length && artRequests.every(method => method === 'HEAD'),
    'mounting the graphics selector should only probe the index');
  await selectOriginals();
  assert.equal(downloads, 1, 'an explicit choice reads the catalog once');
  assert.equal(await graphicsMode(), 'originals');
  await page.reload();
  await waitForOriginals();
  assert.equal(await graphics.inputValue(), 'originals');
  await graphics.selectOption('classic');
  await page.reload();
  await waitForOriginals();
  assert.equal(await graphics.inputValue(), 'classic');

  assert.equal(downloads, 1, 'restoring the saved selection must not download the catalog');
  await selectOriginals();
  assert.equal(downloads, 2);
  assert.equal(await graphicsMode({ support: 'outdated-support' }), 'originals');
  await page.locator('#m-account').fill('Graphics audit');
  let connections = 0;
  page.on('websocket', (socket) => {
    const path = new URL(socket.url()).pathname;
    if (path === '/game' || path === '/bridge') connections++;
  });
  await Promise.all([page.waitForEvent('load'), page.locator('#m-login').click()]);
  await waitForOriginals();
  assert.equal(await graphics.inputValue(), 'originals');
  assert.equal(await page.locator('#m-account').inputValue(), 'Graphics audit');
  assert.equal(connections, 0, 'a newer pack must reload before sending credentials');

  assert.equal(await graphicsMode({ originals: 'outdated-originals' }), 'originals');
  await Promise.all([page.waitForEvent('load'), page.locator('#m-login').click()]);
  await waitForOriginals();
  assert.equal(await graphics.inputValue(), 'originals');
  assert.equal(await page.locator('#m-account').inputValue(), 'Graphics audit');
  assert.equal(connections, 0, 'a relocated Originals catalog must reload before sending credentials');
  assert.equal(downloads, 3, 'a changed art catalog needs one more download');

  // A standalone art pack can derive support from the standard client atlases.
  await page.route(`**${supportPath}`, (route) => route.fulfill({ status: 204 }));
  await page.reload();
  await waitForOriginals();
  assert.equal(await graphics.inputValue(), 'originals');
  assert.equal(await graphicsMode(), 'originals');
  await page.unroute(`**${supportPath}`);

  for (const [path, response] of [
    [supportPath, { json: { complete: false } }],
    [artPath, { status: 204 }],
    [artPath, { status: 404 }],
    [artPath, { contentType: 'text/html', body: '<html></html>' }],
  ]) {
    await page.evaluate(() => localStorage.setItem('uo.graphicsVersion', 'originals'));
    await page.route(`**${path}`, (route) => route.fulfill(response));
    await page.reload();
    await page.waitForFunction(() => document.querySelector('#m-login')
      && localStorage.getItem('uo.graphicsVersion') === 'classic');
    assert.equal(await graphics.count(), 0, 'Classic-only clients should not offer a selector');
    assert.equal(await page.locator('option[value="originals"]').count(), 0);
    assert.equal(await graphicsMode(), 'classic');
    await page.unroute(`**${path}`);
  }
  assert.equal(downloads, 3);
  assert.deepEqual(errors, []);
  console.log('Graphics browser smoke: Classic and Originals choices, persistence, revision refresh and Classic-only startup passed');
} finally { await browser.close(); }
