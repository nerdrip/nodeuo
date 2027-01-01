// node apps/client/test/field-notes-browser.mjs · isolated GM Land save.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, rm } from 'node:fs/promises';
import path from 'node:path';
import { chromium } from 'playwright';
import { createServer } from 'vite';
import { LabSupervisor } from '../../server/src/lab/supervisor.js';

const root = path.resolve(import.meta.dirname, '..');
const scripts = path.resolve(root, '../scripts');
export async function inFieldSession(folder, exercise) {
  const out = path.resolve(root, '../../artifacts/audit', folder);
  const lab = new LabSupervisor({
    scriptsDir: path.join(scripts, 'src'),
    saveDir: path.join(out, randomUUID()),
  });
  const errors = [];
  let vite, browser, page;
  try {
    await mkdir(out, { recursive: true });
    lab.run('reset', { layout: 'town' });
    await lab.task;
    assert.equal(lab.error, '');
    // Concurrent isolated worlds must not invalidate each other's Vite cache.
    vite = await createServer({
      root, cacheDir: path.join(out, '.vite'),
      server: { host: '127.0.0.1', port: 0, watch: null, hmr: false },
    });
    await vite.listen();
    browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || 'msedge' });
    page = await browser.newPage({ viewport: { width: 1360, height: 900 }, reducedMotion: 'reduce' });
    // Loading the 2D module graph on a cold machine can take longer than
    // normal UI operations. Restore the usual timeout once in the world.
    page.setDefaultTimeout(150000);
    page.on('pageerror', e => errors.push(e.message));
    page.on('console', e => { if (e.text().includes('[Field notes]')) errors.push(e.text()); });
    await page.route('http://localhost:5173/**', route => {
      const url = new URL(route.request().url());
      url.host = '127.0.0.1:' + vite.httpServer.address().port;
      return route.continue({ url: url.href });
    });
    await page.route('**/custom/nodeuo-originals/**', route => route.fulfill({ status: 404 }));
    const session = {
      token: randomUUID(), account: 'fieldnotes', source: 'account',
      created: Date.now(), freshUntil: Date.now() + 300000,
    };
    const { adminPort, ticket } = await lab.launch(session, () => 'Admin', 'game');
    await page.goto('http://127.0.0.1:' + adminPort + '/login#gmLaunch=' + ticket, { waitUntil: 'commit' });
    await page.click('#cs-new');
    await page.fill('#cc-name', 'Mira');
    for (const id of ['cc-next', 'cc-next', 'cc-finish']) await page.click('#' + id);
    await page.waitForFunction(() => window.__uo?.world?.player?.serial && window.__uo.gc.scene?._field);
    await page.waitForFunction(() => window.__uo.gc.scene._mobiles.sprites.get(window.__uo.world.player.serial)?._sprite?.visible);
    page.setDefaultTimeout(45000);
    await page.mouse.click(1, 1);
    await page.evaluate(() => document.activeElement?.blur());
    const shot = async name => {
      await page.mouse.move(2, 2);
      await page.screenshot({ path: path.join(out, name + '.png') });
    };
    await exercise({ page, shot, out });
    assert.deepEqual(errors, []);
    console.log('Verified ' + folder, out);
  } catch (error) {
    console.error(errors);
    await page?.screenshot({ path: path.join(out, 'failure.png') }).catch(() => {});
    throw error;
  } finally {
    await browser?.close();
    await vite?.close();
    await lab.dispose();
    if (path.dirname(lab.root) === path.join(scripts, '.gm-land') && /^[a-f0-9]{16}$/.test(path.basename(lab.root))) {
      await rm(lab.root, { recursive: true, force: true, maxRetries: 3 });
    }
  }
}

async function checkNotebook({ page, shot }) {
  const notes = page.getByRole('dialog', { name: 'Field notes' });
  const click = name => notes.getByRole('button', { name, exact: true }).click();
  await page.keyboard.press('Alt+Shift+KeyN');
  await notes.waitFor();
  await click('Tasks');
  await click('+ Expedition');
  await notes.getByLabel('Add one · Choose a rally point').click();
  await shot('tasks');
  await click('Log');
  await notes.getByLabel('What happened here?').fill('Rendezvous by the fountain');
  await click('Note here');
  await click('Compass');
  await notes.getByLabel('X', { exact: true }).fill('1438');
  await notes.getByLabel('Y', { exact: true }).fill('1695');
  await click('Guide');
  await notes.getByText(/\d+ tiles/).first().waitFor();
  await shot('compass');
  await click('Timers');
  await click('Watch · 05:00');
  await click('Pause');
  await notes.getByText('Resume', { exact: true }).waitFor();
  await click('Resume');
  await click('Pin HUD');
  await page.locator('.uo-notes-hud').filter({ hasText: /Watch/ }).waitFor();
  await shot('hud');
  await page.locator('.uo-notes-hud').click();
  await click('Journey');
  await shot('journey');
  await click('Large type');
  await click('Dock left');
  await page.setViewportSize({ width: 360, height: 640 });
  for (const name of ['Tasks', 'Log', 'Timers', 'Compass', 'Journey']) {
    await click(name);
    assert.ok(await notes.evaluate(el => [el, el.querySelector('section')].every(e => e.scrollWidth <= e.clientWidth + 1)), name);
  }
  await shot('small');
  await page.setViewportSize({ width: 1360, height: 900 });
  await click('Close');
  const chat = page.getByLabel('Message or command');
  await chat.fill('[fieldnotes');
  await chat.press('Enter');
  await click('Log');
  await notes.getByText('Rendezvous by the fountain').waitFor();
  await page.keyboard.press('Escape');
  await notes.waitFor({ state: 'hidden' });
  await page.keyboard.press('Alt+Shift+Digit2');
  await page.locator('.uo-field').getByText('Field notes', { exact: true }).click();
  await click('Compass');
  await click('Show on map');
  await page.waitForFunction(() => !!window.__uo.gc.scene._ui.findGump(g => g.type === 'worldmap'));
  await page.evaluate(async () => {
    const { world, gc } = window.__uo;
    const { profile } = await import('/src/managers/profile-manager.js');
    const { x, y } = world.player;
    profile.set('worldmap.routes.' + world.mapId, [{ x, y }, { x: x + 1, y }, { x: x + 2, y }]);
    const ui = gc.scene._ui;
    ui.removeGump(ui.findGump(g => g.type === 'worldmap'));
    document.activeElement?.blur();
  });
  await page.keyboard.press('Alt+Shift+KeyN');
  await click('Exact');
  await click('Time trial');
  await click('Pin HUD');
  await page.keyboard.down('ArrowRight');
  try {
    await page.locator('.uo-notes-hud').filter({ hasText: /New best/ }).waitFor({ timeout: 5000 });
  } finally { await page.keyboard.up('ArrowRight'); }
  await page.locator('.uo-notes-hud').click();
  await notes.getByText('Split times').click();
  await shot('trial');
  await click('Close');
  await page.keyboard.press('Alt+Shift+Digit2');
  const kit = page.locator('.uo-field');
  await kit.getByText('Pack', { exact: true }).click();
  await kit.getByText('Open bag', { exact: true }).click();
  await kit.locator('.field-table').getByText('dagger', { exact: true }).click();
  await kit.getByText('Track stock', { exact: true }).click();
  await notes.locator('.fn-stock input').fill('12');
  await click('Set');
  await notes.getByText('Check supplies', { exact: true }).waitFor();
  await shot('stock');
}

if (import.meta.main) await inFieldSession('field-notes', checkNotebook);
