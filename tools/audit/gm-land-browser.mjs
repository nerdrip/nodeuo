import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { once } from 'node:events';
import { randomBytes } from 'node:crypto';
import { chromium } from '../../apps/client/node_modules/playwright/index.mjs';
import { startAdminServer } from '../../apps/server/src/admin/admin-server.js';
import { World } from '../../apps/server/src/world/world.js';
import { AIScheduler } from '../../apps/server/src/world/ai.js';
import { AIBehaviorGraphRegistry } from '../../apps/server/src/world/ai-graphs.js';
import { createLivingWorld } from '../../apps/server/src/systems/living-world.js';
import { NodeUOSettingsStore } from '../../apps/server/src/systems/nodeuo-settings.js';
const saveDir = await mkdtemp(path.join(tmpdir(), 'nodeuo-lab-admin-'));
const out = path.resolve(process.argv[2] ?? 'artifacts/gm-land');
await mkdir(out, { recursive: true });
const scriptsDir = path.resolve('apps/scripts/src'),
  password = randomBytes(14).toString('hex');
const account = { username: 'director', accessLevel: 'Admin', characters: [] };
const gm = { username: 'guide', accessLevel: 'GameMaster', characters: [] };
const seer = { username: 'observer', accessLevel: 'Seer', characters: [] };
const accounts = {
  accounts: new Map([account, gm, seer].map((a) => [a.username, a])),
  authenticate(u, p) {
    const user = this.accounts.get(u);
    return user && p === password ? { ok: true, account: user } : { ok: false };
  },
};
const sharedCtx = {
  world: new World(),
  connections: new Set(),
  systems: {},
  nodeUOSettings: new NodeUOSettingsStore(path.join(saveDir, 'settings.json')),
  landProvider: { landAt: () => ({ tileId: 3, z: 0 }), staticsAt: () => [], editCount: () => 0 },
};
sharedCtx.systems.livingWorld = createLivingWorld({ world: sharedCtx.world });
const watcher = sharedCtx.world.createMobile({ name: 'Ludo', x: 5760, y: 1152, map: 1, z: 0 });
watcher.kind = 'orc';
const ai = (sharedCtx.ai = new AIScheduler(sharedCtx.world, {
  mobileMovingPacket: () => new Uint8Array(),
  unicodeSpeechPacket: () => new Uint8Array(),
}));
ai.tracing = true;
const graphs = (sharedCtx.aiGraphs = new AIBehaviorGraphRegistry(ai, saveDir));
assert(
  graphs.save({
    id: 'town',
    start: 'start',
    nodes: [
      { id: 'start', type: 'start', next: 'check' },
      { id: 'check', type: 'target-exists', yes: 'start', no: 'sleep' },
      { id: 'sleep', type: 'wait', next: 'start', params: { ms: 500 } },
    ],
  }).ok,
);
assert(graphs.attach(watcher, 'town'));
ai._tickAll();
const server = startAdminServer({
  host: '127.0.0.1',
  port: 0,
  saveDir,
  scriptsDir,
  sharedCtx,
  accounts,
  scriptRuntime: { loaded: [] },
});
await once(server, 'listening');
const base = 'http://127.0.0.1:' + server.address().port;
let browser, page;
try {
  browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || (process.platform === 'win32' ? 'msedge' : undefined) });
  page = await browser.newPage({ viewport: { width: 1440, height: 975 } });
  const errors = [];
  page.on('pageerror', (e) => {
    errors.push(e.message);
    console.error(e.message);
  });
  page.on('response', (resp) => {
    if (resp.status() >= 400 && resp.url().includes('gm-land')) console.log(resp.status(), resp.url());
  });
  assert.equal((await page.request.get(base + '/api/gm-land/status')).status(), 401);
  assert.equal(
    (
      await page.request.post(base + '/api/auth/login', {
        data: { username: 'director', password },
        headers: { Origin: base },
      })
    ).status(),
    200,
  );
  await page.goto(base + '/#ai-graphs');
  await page.fill('#aig-watch', String(watcher.serial));
  await page.getByText('Follow NPC', { exact: true }).click();
  await page.waitForSelector('#aig-live button', { timeout: 6000 });
  assert.match(await page.locator('#aig-live').innerText(), /check → no/);
  await page.getByText('Freeze', { exact: true }).click();
  await page.screenshot({ path: path.join(out, 'ai.png') });
  await page.goto(base + '/#gmland');
  page.setDefaultTimeout(10000);
  const op = (s) => page.locator('button[data-op="' + s + '"]').click();
  await page.waitForSelector('[data-op=start]');
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: path.join(out, 'green-acres.png') });
  await op('markets');
  await page.waitForSelector('#gl-good option', { state: 'attached' });
  await op('project');
  await page.waitForSelector('#gl-flow svg');
  assert.equal(await page.locator('#gl-flow tbody tr').count(), 24);
  await page.locator('#gl-main-inspector').screenshot({ path: path.join(out, 'market.png') });
  await page.evaluate(() => window.scrollTo(0, 0));
  await op('start');
  await page.waitForSelector('[data-op=credentials]', { timeout: 100000 });
  assert.equal(sharedCtx.gmLand.info.failed, 0, JSON.stringify(sharedCtx.gmLand.info.scriptErrors));
  const child = 'http://127.0.0.1:' + sharedCtx.gmLand.ports.admin;
  const openLab = async (from) => {
    const opened = from.context().waitForEvent('page', { timeout: 10000 });
    await from.locator('button[data-op=panel]').click();
    const panel = await opened;
    await panel.waitForSelector('#gl-local', { timeout: 12000 });
    assert.equal(panel.url(), child + '/#gmland');
    assert.equal(await panel.evaluate(() => window.opener), null);
    return panel;
  };
  const local = await openLab(page);
  const identity = await (await local.request.get(child + '/api/auth/me')).json();
  assert.equal(identity.accessLevel, 'Admin');
  assert.equal(identity.displayName, 'director');
  assert.match(identity.account, /^staff_[a-f0-9]{20}$/);
  await op('confirm');
  await page.fill('#confirm-access input[type=password]', password);
  await page.click('#confirm-access [value=confirm]');
  await page.waitForFunction(() => document.querySelector('#gl-message').textContent.includes('Access confirmed'));
  await local.waitForFunction(async (before) =>
    (await (await fetch('/api/auth/me')).json()).freshAuthUntil > before,
    identity.freshAuthUntil, { timeout: 3000 });
  assert.equal(await page.inputValue('#confirm-access input'), '');
  await local.fill('#gl-invite-name', 'Lara');
  const inviting = local.waitForResponse(child + '/api/gm-land/control');
  await local.locator('[data-op=invite]').click();
  const guest = await (await inviting).json();
  assert.equal(guest.username, 'lab_lara');
  assert(!accounts.accounts.has(guest.username));
  const url = new URL(await local.locator('#gl-invite-link').getAttribute('href'));
  assert.equal(url.hash, '');
  assert.equal(url.searchParams.get('gmLand'), String(sharedCtx.gmLand.ports.ws));
  assert.equal(url.searchParams.get('tester'), '1');
  assert.equal((await local.request.post(child + '/api/auth/login', {
    headers: { Origin: child }, data: guest,
  })).status(), 401);
  await local.close();
  const guide = await browser.newPage();
  const post = (url, data) => guide.request.post(url, { data, headers: { Origin: new URL(url).origin } });
  assert.equal((await post(base + '/api/auth/login', { username: 'observer', password })).status(), 200);
  assert.equal((await post(base + '/api/gm-land/launch', { target: 'game' })).status(), 403);
  assert.equal((await post(base + '/api/auth/login', { username: 'guide', password })).status(), 200);
  await guide.goto(base + '/#gmland');
  await guide.waitForSelector('[data-op=game]');
  assert.equal(await guide.locator('[data-op=credentials],[data-op=invite],[data-op=reset]').count(), 0);
  const restricted = await (await guide.request.get(base + '/api/gm-land/status')).json();
  assert(!restricted.profiles && !restricted.info && !restricted.staff.canManage);
  for (const action of ['credentials', 'invite', 'role', 'reset']) {
    assert.equal((await post(base + '/api/gm-land/control', { action })).status(), 403);
  }
  const gmPanel = await openLab(guide);
  const gmIdentity = await (await guide.request.get(child + '/api/auth/me')).json();
  assert.equal(gmIdentity.accessLevel, 'GM');
  assert.notEqual(gmIdentity.account, identity.account);
  assert.equal(await gmPanel.locator('[data-op=invite]').count(), 0);
  assert.equal((await post(child + '/api/gm-land/control', { action: 'invite' })).status(), 403);
  const { ticket } = await (await post(base + '/api/gm-land/launch', { target: 'panel', role: 'Admin' })).json();
  assert.equal((await guide.request.post(child + '/api/auth/lab', {
    data: { ticket }, headers: { Origin: base },
  })).status(), 403);
  assert.equal((await post(child + '/api/auth/lab', { ticket })).status(), 200);
  assert.equal((await post(child + '/api/auth/lab', { ticket })).status(), 401);
  assert.equal((await (await guide.request.get(child + '/api/auth/me')).json()).accessLevel, 'GM');
  gm.accessLevel = 'Player';
  await guide.waitForFunction(async (url) => (await fetch(url)).status === 401, '/api/auth/me',
    { timeout: 3000, polling: 200 });
  await gmPanel.waitForFunction(async () => (await fetch('/api/auth/me')).status === 401, null,
    { timeout: 3000, polling: 200 });
  assert.equal((await page.request.get(child + '/api/auth/me')).status(), 200);
  await guide.context().close();
  console.log('GM and Admin single sign-on, role limits, local invitations and session revocation OK.');
  await op('spawn');
  await page.waitForFunction(() => document.querySelector('#gl-message').textContent.includes('Spawn wave'));
  await page.fill('#gl-market-hour', '12');
  await page.fill('#gl-market-stock', '20');
  await op('inspect');
  await page.waitForSelector('#gl-life article');
  await page.waitForFunction(() => document.querySelector('#gl-life').textContent.includes('20/100'));
  const encounter = page.locator('#gl-simulation');
  const part = (id) => encounter.locator('[data-id="' + id + '"]');
  await part('run').click();
  await page
    .waitForFunction(() =>
      document.querySelector('#gl-simulation [data-id="message"]').textContent.startsWith('Recorded'),
    )
    .catch(async (e) => {
      console.warn(await part('message').textContent());
      throw e;
    });
  await part('save').click();
  await part('reset').click();
  await part('load').click();
  await part('run').click();
  await page.waitForFunction(() =>
    document.querySelector('#gl-simulation [data-id="summary"]').textContent.includes('Identical replay'),
  );
  const download = page.waitForEvent('download');
  await part('export').click();
  assert.equal((await download).suggestedFilename(), 'nodeuo-encounter.mjs');
  await encounter.screenshot({
    path: path.join(out, 'encounter.png'),
    style: 'header,#tabs{visibility:hidden}',
  });
  await page.locator('#gl-chart circle[data-npc]').first().dispatchEvent('click');
  await page.waitForFunction(() => document.querySelector('#gl-life').textContent.includes('Equipment'));
  await op('trial-run');
  await page.waitForSelector('#gl-results article');
  assert.equal(await page.locator('#gl-stops button').count(), 13);
  assert.equal(await page.locator('#gl-chart button').count(), 13);
  const checkStops = () =>
    page
      .locator('#gl-stops button')
      .evaluateAll((nodes) =>
        nodes.every(
          (node) => node.scrollHeight <= node.clientHeight + 1 && node.scrollWidth <= node.clientWidth + 1,
        ),
      );
  assert(await checkStops(), 'The district labels must fit their controls');
  assert(await page.locator('#gl-stops').evaluate((el) => el.scrollHeight <= el.clientHeight + 1));
  assert(
    await page.locator('#gl-chart button').evaluateAll((nodes) =>
      nodes.every((node) => {
        const box = node.getBoundingClientRect(),
          area = node.parentElement.getBoundingClientRect();
        return (
          box.bottom <= area.bottom && box.top >= area.top && box.left >= area.left && box.right <= area.right
        );
      }),
    ),
  );
  await page.locator('.gl-nav').screenshot({ path: path.join(out, 'stations.png') });
  await page.locator('#gl-results').scrollIntoViewIfNeeded();
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({ path: path.join(out, 'tools.png'), fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  assert(await checkStops(), 'The narrow district list must not clip any text');
  assert(
    await page
      .locator('.gl-shell')
      .evaluateAll((nodes) => nodes.every((el) => el.scrollWidth <= el.clientWidth + 1)),
  );
  await page.setViewportSize({ width: 1400, height: 950 });
  await page.goto(base + '/#performance');
  await page.locator('[data-pl=start]').click();
  await page.waitForSelector('[data-pl=pin]', { timeout: 40000 });
  await page.fill('[data-pl=version]', 'Build A');
  await page.locator('[data-pl=pin]').click();
  await page.reload();
  await page.waitForFunction(() =>
    document.querySelector('[data-pl=delta]')?.textContent.includes('Build A'),
  );
  const bundle = (name, p95) => ({
    name,
    mimeType: 'application/json',
    buffer: Buffer.from(
      JSON.stringify({
        frames: [10, 13, 16, 19, 18, 14, 10],
        performance: {
          frameP95Ms: p95,
          renderer: 'webgl',
          frameP50Ms: 12,
          frameP99Ms: 20,
          updateMs: 2,
          renderMs: 3,
          longTaskCount: 0,
          maxLongTaskMs: 0,
        },
      }),
    ),
  });
  await page.locator('[data-pl=bundle]').setInputFiles([bundle('a.json', 19), bundle('b.json', 15)]);
  await page.waitForFunction(() =>
    document.querySelector('[data-pl=frames]').textContent.includes('Δ p95 -4 ms'),
  );
  await page.screenshot({ path: path.join(out, 'performance.png'), fullPage: true });
  await page.goto(base + '/editor?x=5760&y=1152&facet=1');
  await page.waitForFunction(() => window.ed?.mobiles?.some((m) => m.pick), null, { timeout: 20000 });
  await page.locator('[data-tool=inspect]').click();
  const p = await page.locator('#cv').evaluate((cv) => {
    const { sx, sy } = window.ed.mobiles.find((m) => m.pick).pick;
    const rect = cv.getBoundingClientRect();
    return { x: rect.x + (sx * rect.width) / cv.width, y: rect.y + (sy * rect.height) / cv.height };
  });
  await page.mouse.click(p.x, p.y);
  await page.waitForSelector('#npc-lens [data-copy]');
  assert.match(await page.locator('#npc-lens').textContent(), /Ludo/);
  await page.locator('#npc-lens [data-copy]').click();
  await page.waitForFunction(() =>
    document.querySelector('#npc-lens [role=status]').textContent.includes('Replica #'),
  );
  assert.match(await page.locator('#npc-lens [role=status]').textContent(), /graph:replay-/);
  await page.screenshot({ path: path.join(out, 'inspector.png') });
  await page.request.post(base + '/api/auth/logout', { headers: { Origin: base }, data: {} });
  assert.equal((await page.request.get(child + '/api/auth/me')).status(), 401);
  assert.deepEqual(errors, []);
  console.log('Authenticated admin, launch, waves, NPC details, duel worker and responsive layout OK.');
} catch (e) {
  if (page) {
    console.log(
      await page
        .locator('body')
        .innerText()
        .then((s) => s.slice(0, 1250)),
    );
    await page.screenshot({ path: path.join(out, 'failed.png') }).catch(() => {});
  }
  throw e;
} finally {
  await browser?.close();
  const lab = sharedCtx.gmLand;
  if (lab) {
    await lab.task;
    if (lab.child) await lab.stop();
    if (
      path.dirname(lab.root) === path.resolve('apps/scripts/.gm-land') &&
      /^[a-f0-9]{16}$/.test(path.basename(lab.root))
    )
      await rm(lab.root, { recursive: true, force: true, maxRetries: 3 });
  }
  server.close();
  if (
    path.dirname(saveDir) === path.resolve(tmpdir()) &&
    path.basename(saveDir).startsWith('nodeuo-lab-admin-')
  )
    await rm(saveDir, { recursive: true, force: true, maxRetries: 3 });
}
