// Real GM Land child, real browser and a one-time staff ticket. This audit
// never opens the normal shard, and only the disposable child is writable.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { chromium } from '../../apps/client/node_modules/playwright/index.mjs';
import { LabSupervisor } from '../../apps/server/src/lab/supervisor.js';

const out = path.resolve(process.argv[2] ?? 'artifacts/atelier');
const lab = new LabSupervisor({
  scriptsDir: 'apps/scripts/src',
  saveDir: path.join('artifacts', randomUUID()),
});
const id = 'starlit-grove';
let browser, page;
try {
  await mkdir(out, { recursive: true });
  lab.run('reset', { layout: 'field' });
  await lab.task;
  assert.equal(lab.error, '');
  assert.equal(lab.info.failed, 0, JSON.stringify(lab.info.scriptErrors));
  const base = 'http://127.0.0.1:' + lab.ports.admin;
  browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || (process.platform === 'win32' ? 'msedge' : undefined) });
  page = await browser.newPage({ viewport: { width: 1440, height: 975 }, acceptDownloads: true });
  page.setDefaultTimeout(9000);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('request', (req) => {
    if (req.url() === base + '/api/gm-land/atelier') assert.equal(req.postDataJSON().target, 'lab');
  });
  const lease = await lab.launch(
    {
      token: randomUUID(),
      account: 'curator',
      source: 'test',
      created: Date.now(),
      freshUntil: Date.now() + 60_000,
    },
    () => 'Admin',
    'panel',
  );
  await page.goto(base + '/login#gmLaunch=' + lease.ticket);
  await page.waitForSelector('#gl-local');
  const me = await (await page.request.get(base + '/api/auth/me')).json();
  assert.equal(me.accessLevel, 'Admin');
  assert.equal(me.displayName, 'curator');
  await page.goto(base + '/#atelier');
  const click = (name) => page.locator('#atelier [data-do="' + name + '"]').click();
  const input = async (key, value) => {
    const field = page.locator('#atelier input[data-k="' + key + '"]');
    await field.fill(String(value));
    await field.blur();
  };
  const note = (text) => page.locator('#atelier-note').filter({ hasText: text }).waitFor();
  const shot = async (label) => {
    const previous = page.viewportSize();
    const panel = page.locator('#atelier');
    const bounds = await panel.boundingBox();
    await page.setViewportSize({
      ...previous,
      height: Math.max(previous.height, Math.ceil(bounds.height) + 300),
    });
    await page.evaluate(() => window.scrollTo(0, 0));
    await panel.screenshot({ path: path.join(out, label + '.png') });
    await page.setViewportSize(previous);
  };
  const painted = async (count) =>
    assert.equal(await page.locator('#at-count').innerText(), count + ' painted tiles');
  const paint = async (x, y) => {
    const canvas = page.locator('#atelier canvas');
    await canvas.scrollIntoViewIfNeeded();
    const bounds = await canvas.boundingBox();
    await page.mouse.click(
      bounds.x + ((420 + 19 * (x - y)) * bounds.width) / 840,
      bounds.y + ((254 + 10 * (x + y)) * bounds.height) / 492,
    );
  };
  const apply = async (rev) => {
    assert.match(await page.locator('#atelier-diff').innerText(), /GM LAND.*starlit-grove/);
    await click('apply');
    await note('Saved ' + id + ' · revision ' + rev + ' · GM Land');
    await page
      .locator('#atelier header b')
      .filter({ hasText: 'r' + rev + ' ·' })
      .waitFor();
  };
  await note('Isolated GM Land');
  await painted(19);
  await click('brush/Lantern');
  await paint(3, 3);
  await painted(20);
  await click('undo');
  await painted(19);
  await paint(3, 3);
  await painted(20);
  await input('title', 'Moonrise observatory');
  await shot('painter');
  await click('tab/1');
  await click('add');
  await input('text/5', 'The moon is rising.');
  await click('simulate');
  await note('The moon is rising.');
  await shot('timeline');
  await click('preview');
  await page.locator('#atelier-diff [data-do="apply"]').waitFor();
  assert.match(await page.locator('#atelier-diff').innerText(), /\+20 .*0 blocked/);
  await shot('preview');
  await apply(1);
  await click('tab/2');
  await click('start/' + id);
  await note(id + ' · start');
  await click('stop/' + id);
  await note(id + ' · stop');
  await click('load/' + id);
  await page.locator('#atelier canvas').waitFor();
  await painted(20);
  await input('version', 2);
  await click('brush/Oak');
  await paint(-4, 1);
  await painted(21);
  await click('preview');
  await page.locator('#atelier-diff [data-do="apply"]').waitFor();
  await apply(2);
  await click('tab/3');
  await click('restore/2');
  await page.locator('#atelier-diff [data-do="apply"]').waitFor();
  await shot('restore');
  await apply(3);
  await click('tab/2');
  const download = page.waitForEvent('download');
  await click('backup/' + id);
  const pkg = JSON.parse(await readFile(await (await download).path(), 'utf8'));
  assert.equal(pkg.data.version, 1);
  assert.equal(pkg.data.title, 'Moonrise observatory');
  assert.equal(pkg.data.tiles.length, 20);
  assert(pkg.data.tiles.some((t) => t.dx === 3 && t.dy === 3 && t.art === 0xb20));
  assert.equal(pkg.data.rule.cues.at(-1).text, 'The moon is rising.');
  assert.deepEqual(errors, []);
  console.log(
    'Atelier OK. Staff login, painter, undo, timeline, preview, install, play, restore and export.',
  );
} catch (error) {
  if (page) {
    console.error(
      await page
        .locator('#atelier-note')
        .textContent({ timeout: 500 })
        .catch(() => 'No status'),
    );
    await page.screenshot({ path: path.join(out, 'failure.png') }).catch(() => {});
  }
  throw error;
} finally {
  await browser?.close();
  await lab.dispose();
  if (
    path.dirname(lab.root) === path.resolve('apps/scripts/.gm-land') &&
    /^[a-f0-9]{16}$/.test(path.basename(lab.root))
  )
    await rm(lab.root, { recursive: true, force: true, maxRetries: 3 });
}
