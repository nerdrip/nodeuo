// Exercise the real child process, including script activation, without
// touching the primary shard or placing the test objects in either world.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { chromium } from '../../apps/client/node_modules/playwright/index.mjs';
import { LabSupervisor } from '../../apps/server/src/lab/supervisor.js';

const out = path.resolve(process.argv[2] ?? 'artifacts/gm-land/catalogues');
const scriptsDir = path.resolve('apps/scripts/src');
const lab = new LabSupervisor({ scriptsDir, saveDir:path.join('artifacts', randomUUID()) });
const catalog = 'world/decorations.json';
const url = '/api/data-tree/file?path=' + catalog;
const regional = '/api/data-tree/file?path=world/regional-npcs.json';
const installed = await readFile(path.join(scriptsDir, 'data', catalog));
const errors = [];
let browser, page;

async function open(action, options = {}) {
  await page?.close();
  lab.run(action, options);
  await lab.task;
  assert.equal(lab.error, '');
  assert.equal(lab.info.failed, 0, JSON.stringify(lab.info.scriptErrors));
  const baseURL = 'http://127.0.0.1:' + lab.ports.admin;
  const lease = await lab.launch({
    token: randomUUID(), account:'curator', source:'test', created:Date.now(), freshUntil:Date.now() + 120_000,
  }, () => 'Admin', 'panel');
  page = await browser.newPage({ baseURL, viewport:{ width:1440, height:990 } });
  page.on('pageerror', e => errors.push(e.message));
  await page.goto('/login#gmLaunch=' + lease.ticket);
  await page.waitForSelector('#gl-local');
  await page.goto('/#world');
  await page.waitForSelector('.ws-stages');
}

async function counts() {
  const result = await (await page.request.get('/api/world/setup')).json();
  const totals = {};
  for (const { id, counts } of result.catalogue.stages) {
    if (!counts) continue;
    totals[id] = counts.reduce((a,b) => a+b, 0);
    const text = await page.locator('.ws-stages label:has(input[value="' + id + '"]) .ws-count').textContent();
    assert.equal(text, totals[id] ? totals[id].toLocaleString('en-US') : 'Missing');
  }
  return totals;
}

async function publish(data, expectedRevision, endpoint = url) {
  const response = await page.request.put(endpoint, {
    data:{ data, expectedRevision, reload:true },
    headers:{ Origin:new URL(page.url()).origin }, timeout:90_000,
  });
  const result = await response.json();
  assert(response.ok() && result.ok && result.reloaded?.loaded > 0, JSON.stringify(result.error ?? response.status()));
  await page.reload();
  await page.waitForSelector('.ws-stages');
  return result;
}

try {
  await mkdir(out, { recursive:true });
  browser = await chromium.launch({ channel:process.env.BROWSER_CHANNEL || (process.platform === 'win32' ? 'msedge' : undefined) });
  await open('reset', { layout:'field' });
  const before = await counts();
  const { data, revision } = await (await page.request.get(url)).json();
  const index = data.findIndex(row => row.type === 'Static');
  assert(index >= 0);
  const changed = [...data];
  const row = data[index];
  changed[index] = { ...row, type:'IronGate', itemId:0x830 };
  changed.push({ ...row, x:91, y:91 }, { ...row, x:92, y:91 });
  const result = await publish(changed, revision);
  assert.deepEqual(result.layers.overrides[index], row);
  assert(result.layers.custom.includes(data.length));
  const townsfolk = await (await page.request.get(regional)).json();
  const custom = { id:randomUUID(), name:'Test citizen', vendorKind:'wanderer', body:400, hue:33770,
    region:'britain', locations:[{ x:260,y:630,map:4 }] };
  const updated = await publish([...townsfolk.data, custom], townsfolk.revision, regional);
  const expected = { ...before, Doors:before.Doors+1, Decorations:before.Decorations+1, RegionalNPCs:before.RegionalNPCs+1 };
  assert.deepEqual(await counts(), expected);
  const directory = path.join(lab.root, lab.index.scripts, 'src/data');
  assert((await readFile(path.join(directory, catalog))).equals(installed));
  await page.screenshot({ path:path.join(out,'active.png') });

  await open('snapshot', { label:'Temporary checkpoint' });
  assert.deepEqual(await counts(), expected);
  const active = await (await page.request.get(url)).json();
  assert.deepEqual(active.data[index], changed[index]);
  await publish(data, active.revision);
  await publish(townsfolk.data, updated.revision, regional);
  assert.deepEqual(await counts(), before);
  await open('restore', { id:lab.index.checkpoints.at(-1).id });
  assert.deepEqual(await counts(), before);
  assert((await readFile(path.join(directory, catalog))).equals(installed));
  assert((await readFile(path.join(scriptsDir, 'data', catalog))).equals(installed));
  assert.deepEqual(errors, []);
  await page.screenshot({ path:path.join(out,'restored.png') });
  console.log('GM Land catalogues OK.', data.length, 'rows.', JSON.stringify({ before, active:expected }));
} finally {
  await browser?.close();
  await lab.dispose();
  if (path.dirname(lab.root) === path.resolve('apps/scripts/.gm-land') &&
      /^[a-f0-9]{16}$/.test(path.basename(lab.root))) {
    await rm(lab.root, { recursive:true, force:true, maxRetries:3 });
  }
}
