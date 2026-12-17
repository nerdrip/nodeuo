import assert from 'node:assert/strict';
import { once } from 'node:events';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { chromium } from '../../apps/client/node_modules/playwright/index.mjs';
import { World } from '../../apps/server/src/world/world.js';
import { landProvider } from '../../apps/server/src/world/land-provider.js';
import { AIScheduler } from '../../apps/server/src/world/ai.js';
import { startAdminServer } from '../../apps/server/src/admin/admin-server.js';
import { NodeUOSettingsStore } from '../../apps/server/src/systems/nodeuo-settings.js';
import { openWorldDatabase, applyWorldBatch } from '../../apps/server/src/world/sqlite-store.js';
import { LabSupervisor } from '../../apps/server/src/lab/supervisor.js';
import { castSpell } from '../../apps/server/src/systems/spells/index.js';
import { registerSpell, unregisterSpell } from '../../apps/server/src/systems/spells/registry.js';

const out = path.resolve('artifacts/world-inspector');
await mkdir(out, { recursive:true });
const saveDir = await mkdtemp(path.join(tmpdir(), 'nodeuo-inspect-ui-'));
const scriptsDir = path.resolve('apps/scripts/src'), password = randomBytes(24).toString('hex');
const actors = new Map(['Admin','GM'].map(accessLevel => [accessLevel.toLowerCase(), { username:accessLevel, accessLevel, characters:[] }]));
const accounts = {
  accounts:actors,
  authenticate(user, pass) {
    const account = actors.get(user.toLowerCase());
    return account && pass === password ? {ok:true,account} : {ok:false};
  },
};
const world = new World();
const ai = new AIScheduler(world, {});
const lab = new LabSupervisor({ saveDir, scriptsDir });
const sharedCtx = {
  world, ai, connections:new Set(), systems:{},
  nodeUOSettings:new NodeUOSettingsStore(path.join(saveDir, 'settings.json')),
  landProvider,
  gmLand:lab,
};
const server = startAdminServer({ host:'127.0.0.1', port:0, saveDir, scriptsDir, sharedCtx, accounts, scriptRuntime:{ loaded:[] } });
await once(server,'listening');
const base = 'http://127.0.0.1:' + server.address().port;
let browser;
try {
  // Synthetic event traffic in a private World. Real scheduler and worker
  // timings, no connection to an existing shard or player account.
  const test = (name,x,y) => world.createMobile({ map:1, x, y, z:0, name, hp:80, hpMax:100 });
  const player = test('Iria',2503,558);
  player.isPlayer = true;
  player.client = { send() {} };
  ai.tracing = true;
  const samples = ['sentinel','skirmisher','ranger'];
  for (const name of samples) ai.registerBehavior({ name, tick() {} }, 'rehearsal/' + name + '.js');
  const focus = test('Minoc sentinel',2487,547);
  ai.attach(focus,'sentinel',{targetSerial:player.serial,tactic:'intercept'});
  for (let i=0; i<57; i++) {
    const u = test('Patrol ' + (i + 1),2465 + (i * 43) % 54,525 + (i * 19) % 46);
    if (i % 7) ai.attach(u, samples[i % 3]);
    else { u.client = {send() {}}; u.isPlayer = true; }
    for (let j=0; j<i%6; j++) world.events.emit('combat:damage',{victim:u});
    if (i % 11 === 0) world.events.emit('mobile:killed',{victim:u});
    if (i % 5 === 0) world.events.emit('vendor:trade',{vendor:u,gold:54 + i});
    if (i % 3 === 0) world.events.emit('spell:resolved',{player:u,spellId:5});
  }
  for (let i=0; i<5; i++) {
    focus.x++; focus.y++; world.sectors.moveMobile(focus); ai._tickAll();
  }
  const spell = { id: 49823, name: 'Signal flare', skillId: 0, mana: 0, delayMs: 0, effect: () => {} };
  registerSpell(spell);
  castSpell({ caster:focus, world, spellId:spell.id, accessLevel:'Admin', instant:true });
  unregisterSpell(spell.id);
  browser = await chromium.launch({ channel:process.env.BROWSER_CHANNEL || 'msedge' });
  const errors = [];
  const page = await browser.newPage({ viewport:{ width:1560,height:1520 } });
  page.on('pageerror', e => errors.push(e.message));
  page.setDefaultTimeout(13_000);
  const login = async username => assert.equal((await page.request.post(base + '/api/auth/login', {
    data:{username,password}, headers:{Origin:base},
  })).status(),200);
  const inspector = base + '/api/performance-lab/inspector';
  assert.equal((await page.request.get(inspector)).status(),401);
  await login('GM');
  assert.equal((await page.request.get(inspector)).status(),403);
  await login('Admin');
  await page.goto(base + '/#inspector');
  await page.locator('[data-w=list] button').filter({ hasText:'Minoc sentinel' }).click();
  await page.waitForFunction(() => document.querySelector('[data-w=detail]')?.innerText.includes('intercept'));
  await page.locator('[data-w=pause]').click();
  assert.match(await page.innerText('[data-w=detail]'), /Iria/);
  await page.evaluate(() => window.scrollTo(0,0));
  await page.locator('.wi').screenshot({ path:path.join(out,'inspector.png') });
  await page.locator('[data-w=layer]').selectOption('gold');
  await page.setViewportSize({width:400,height:900});
  assert.equal(await page.locator('.wi').evaluate(e => e.scrollWidth <= e.clientWidth + 2), true);
  await page.setViewportSize({width:1440,height:1660});
  const checkpoints = ['After the siege','Before the siege'].map((label,i) => ({label,id:randomUUID(),layout:'town',at:Date.now()-i*60000}));
  for (const [i,c] of checkpoints.entries()) {
    const db = openWorldDatabase(path.join(lab.root,c.id,'save'));
    applyWorldBatch(db, { rows:[
      { kind:'mobile',data:{serial:1,x:2501+i,kind:'dragon',hp:50+i} },
      { kind:'item',data:{serial:0x40000000+i,itemId:0xeed,amount:483+i*40} },
    ]});
    db.close();
  }
  await lab.update({checkpoints});
  lab.run('start');
  await lab.task;
  assert.equal(lab.phase,'online',lab.error);
  await page.goto(base + '/#gmland');
  await page.click('[data-t=diff]');
  await page.waitForSelector('[data-t=report] table');
  await page.click('[data-t=run]');
  await page.waitForSelector('[data-t=results] svg');
  await page.locator('#gl-time').evaluate(e => e.scrollIntoView({block:'center'}));
  await page.locator('#gl-time').screenshot({ path:path.join(out,'time-machine.png') });
  const download = page.waitForEvent('download');
  await page.click('[data-t=export]');
  const file=await download, parts=[];
  for await (const part of await file.createReadStream()) parts.push(part);
  const report=JSON.parse(Buffer.concat(parts).toString('utf8'));
  assert.equal(report.trials.length,2);
  assert.equal(report.diff.before.gold,523);
  await file.delete();
  assert.deepEqual(errors,[]);
  console.log('Inspector, permissions, checkpoint comparison and isolated A/B trials passed.');
} finally {
  await browser?.close();
  await lab.dispose();
  server.close();
  await once(server,'close');
  if (path.dirname(lab.root) === path.resolve('apps/scripts/.gm-land') && /^[a-f0-9]{16}$/.test(path.basename(lab.root)))
    await rm(lab.root, {recursive:true,force:true,maxRetries:3});
  if (path.dirname(saveDir) === path.resolve(tmpdir()) && path.basename(saveDir).startsWith('nodeuo-inspect-ui-'))
    await rm(saveDir,{recursive:true,force:true,maxRetries:3});
}
