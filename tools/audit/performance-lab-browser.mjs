import assert from 'node:assert/strict';
import { once } from 'node:events';
import { randomBytes } from 'node:crypto';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { chromium } from '../../apps/client/node_modules/playwright/index.mjs';
import { World } from '../../apps/server/src/world/world.js';
import { startAdminServer } from '../../apps/server/src/admin/admin-server.js';
import { NodeUOSettingsStore } from '../../apps/server/src/systems/nodeuo-settings.js';
import { startEntry, entryReceived, entrySent, entryClosed } from '../../apps/server/src/net/login-phases.js';
import { LoginWork } from '../../apps/server/src/net/login-work.js';
import { incidents } from '../../apps/server/src/systems/incident-window.js';
import { runtimeProfiler } from '../../apps/server/src/systems/runtime-profiler.js';

const out = path.resolve('artifacts/performance-lab');
await mkdir(out, { recursive: true });
const saveDir = await mkdtemp(path.join(tmpdir(), 'nodeuo-replay-'));
const password = randomBytes(24).toString('hex');
const actors = new Map(['Admin','GM'].map(accessLevel => [accessLevel.toLowerCase(), { username: accessLevel, accessLevel, characters: [] }]));
const accounts = {
  accounts: actors,
  authenticate(user, pass) {
    const account = actors.get(user.toLowerCase());
    return account && pass === password ? { ok: true, account } : { ok: false };
  },
};
accounts.loginWork = new LoginWork();
const world = new World();
world.enableOnlineMobileIndex();
const sharedCtx = {
  world, connections: new Set(), systems: {},
  nodeUOSettings: new NodeUOSettingsStore(path.join(saveDir, 'settings.json')),
};
const server = startAdminServer({ host: '127.0.0.1', port: 0, saveDir,
  scriptsDir: path.resolve('apps/scripts/src'), sharedCtx, accounts, scriptRuntime: { loaded: [] } });
await once(server, 'listening');
const base = 'http://127.0.0.1:' + server.address().port;
const pathApi = base + '/api/performance-lab/';
const stop = runtimeProfiler.start();
let browser;
try {
  browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || 'msedge' });
  const errors = [];
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  page.on('pageerror', e => errors.push(e.message));
  page.setDefaultTimeout(12_000);
  const login = async username => assert.equal((await page.request.post(base + '/api/auth/login', {
    data: { username, password }, headers: { Origin: base },
  })).status(), 200);
  assert.equal((await page.request.get(pathApi + 'status')).status(), 401);
  await login('GM');
  assert.equal((await page.request.get(pathApi + 'status')).status(), 403);
  const params = { data: { action: 'start', profile: 'parade' }, headers: { Origin: base } };
  assert.equal((await page.request.post(pathApi + 'control', params)).status(), 403);
  await login('Admin');
  // A synthetic delayed sample in this disposable process exercises the
  // time alignment and incident selector without forcing an actual stall.
  // Keep the frame and tick in the same one-second bucket even when
  // the test starts near a wall-clock boundary. The newer bucket wins.
  const now = Math.floor(Date.now() / 1000) * 1000;
  incidents.observe('tick',72,now-4800,'test fixture');
  incidents.interval(now-4800).costs={span:1000,ai:21,aiCalls:3,scripts:52,calls:1,save:67,saves:1,failed:0,wal:7,
    top:[{name:'example.js:interval',ms:52,calls:1}],longest:{name:'example.js:interval',ms:52}};
  for(let i=1;i<30;i++){
    for(let n=0;n<3+i%9;n++)incidents.touch({location:{map:1,x:1430,y:1650}},now-i*1000);
  }
  incidents.frame([{at:now-4700,frameMs:136,drawMs:114}],'3D',now);
  incidents.sample([],now);
  for(let i=0;i<80;i++)incidents.touch({location:{map:1,x:1430+(i%7)*32,y:1650+(i%5)*32}},now);
  // A finished synthetic session leaves no live socket or player behind.
  const entryFixture = { ctx:{connections:sharedCtx.connections,accounts}, transportKind:'websocket', _admissionAcquired:true };
  startEntry(entryFixture, 0);
  entryReceived(entryFixture, 0x80, 5);
  entrySent(entryFixture, 0xa8, 77);
  entryReceived(entryFixture, 0xa0, 90);
  entrySent(entryFixture, 0x8c, 91);
  entryReceived(entryFixture, 0x91, 93);
  entrySent(entryFixture, 0xa9, 97);
  entryReceived(entryFixture, 0x5d, 130);
  entrySent(entryFixture, 0x1b, 142);
  entrySent(entryFixture, 0x55, 144);
  entryClosed(entryFixture);
  await page.goto(base + '/#performance');
  await page.waitForSelector('[data-position-recovery]');
  assert.match(await page.innerText('[data-position-recovery]'), /Evictions/);
  const entry=page.locator('[data-login-flow]');
  await entry.locator('summary').click();
  assert.match(await entry.innerText(),/WebSocket/);
  assert.match(await entry.innerText(),/Account check · 0xA8\s+72/);
  assert.match(await entry.innerText(),/Oldest queued job/);
  const outbound=page.locator('[data-outbound]');
  await outbound.locator('summary').click();
  assert.match(await outbound.innerText(),/Peak NodeUO frames per turn/);
  assert.match(await outbound.innerText(),/Clear/);
  assert.match(await entry.innerText(),/No pending game logins/);
  const clips=page.locator('[data-pl=incidents] select[aria-label="Inspect a captured incident"]');
  await clips.selectOption({index:1});
  assert.match(await page.innerText('[data-pl=incidents]'),/Client frame 136/);
  assert.ok(await page.locator('[data-pl=incidents] svg rect title').count()>14);
  assert.match(await page.innerText('[data-costs]'),/example\.js:interval/);
  const event=page.waitForEvent('download');
  await page.locator('[data-export-costs]').click();
  const file=await event;
  const parts=[];
  for await(const part of await file.createReadStream())parts.push(part);
  const report=JSON.parse(Buffer.concat(parts).toString('utf8'));
  assert.equal(report.trigger,'simulation');
  assert.equal(report.summary.longest.ms,52);
  assert.ok(report.summary.saves>=1);
  await file.delete();
  await clips.selectOption({index:0});
  await page.locator('[data-area]').selectOption({index:1});
  assert.match(await page.innerText('[data-costs]'),/Selected area/);
  await page.locator('[data-scenario=parade]').click();
  await page.locator('[data-pl=start]').click();
  await page.locator('[data-pl=cancel]').click();
  await page.waitForFunction(() => document.querySelector('[data-pl=report]')?.textContent.includes('Cancelled'));
  await page.locator('[data-scenario=crossroads]').click();
  await page.locator('[data-pl=start]').click();
  await page.waitForSelector('.pl-checks');
  assert.equal(await page.locator('.pl-checks [data-health=healthy]').count(), 6);
  await page.locator('[data-pl=start]').click();
  await page.waitForFunction(() => document.querySelector('[data-pl=report]')?.textContent.includes('matched'));
  await page.locator('[data-pl=pin]').click();
  assert.match(await page.innerText('[data-pl=delta]'),/same workload and state/);
  const history=page.locator('[data-pl=history]');
  for(const field of ['digest','workload']){
    await page.evaluate((field)=>{
      const key='nodeuo.perf.v2.crossroads';
      const base=JSON.parse(localStorage.getItem(key));
      localStorage.setItem(key,JSON.stringify({...base,[field]:'different'}));
    },field);
    await history.selectOption({index:1});
    assert.match(await page.innerText('[data-pl=delta]'),/Comparison paused/);
    await history.selectOption({index:0});
    await page.locator('[data-pl=pin]').click();
  }
  assert.match(await page.innerText('[data-pl=delta]'),/same workload and state/);
  assert.equal(world.mobiles.size, 0);
  assert.equal(world.items.size, 0);
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 990 });
    assert.equal(await page.locator('.pl-shell').evaluate(el => el.scrollWidth <= el.clientWidth + 1), true);
    await page.screenshot({ path: path.join(out, width + '.png'), fullPage: true });
    // Keep sticky navigation above the card during its full-height capture.
    await page.setViewportSize({ width, height: await page.evaluate(() => document.documentElement.scrollHeight) });
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.locator('[data-pl=incidents]').screenshot({path:path.join(out,'history-'+width+'.png')});
  }
  await page.selectOption('#admin-sections', 'dashboard');
  await page.waitForSelector('.pl-shell', { state: 'detached' });
  assert.deepEqual(errors, []);
  console.log('Replay access, cancellation, repeat, main world isolation and both viewport sizes passed.');
} finally {
  stop();
  await browser?.close();
  server.close();
  await once(server, 'close');
  if (path.dirname(saveDir) === path.resolve(tmpdir()) && path.basename(saveDir).startsWith('nodeuo-replay-')) {
    await rm(saveDir, { recursive: true, force: true, maxRetries: 3 });
  }
}
