import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '../../apps/client/node_modules/playwright/index.mjs';
import { startAdminServer } from '../../apps/server/src/admin/admin-server.js';
import { ContentDependencyGraph } from '../../apps/server/src/systems/content-dependency-graph.js';
import { PlatformOperations } from '../../apps/server/src/systems/platform-operations.js';
import { World } from '../../apps/server/src/world/world.js';

/* global ed -- global lexical binding provided by admin/editor.html */

const saveDir = mkdtempSync(join(tmpdir(), 'nodeuo-admin-e2e-'));
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const account = { username: 'admin', accessLevel: 'Admin', banned: false, characters: [] };
const helper = { username: 'helper', accessLevel: 'Counselor', banned: false, characters: [] };
const accounts = {
  accounts: new Map([['admin', account], ['helper', helper]]),
  authenticate: (username, password) => accounts.accounts.has(username) && password === 'audit-secret'
    ? { ok: true, account: accounts.accounts.get(username) }
    : { ok: false, reason: 'bad credentials' },
};
const world = new World();
const banker = world.createMobile({ name: 'browser-audit-admin', x: 1495, y: 1625, map: 1 });
banker.definitionId = banker.vendorKind = 'banker';
const robe = world.createItem({ definitionId: 'robe', itemId: 0x1f03, name: 'Audit robe', x: 1495, y: 1625, z: 0, map: 1 });
const scriptsDir = join(ROOT, 'apps/scripts/src');
const platformOperations = new PlatformOperations({ saveDir, scriptsDir });
const contentDependencies = new ContentDependencyGraph({ scriptsDir, assetsDir: join(ROOT, 'apps/client/public') });
const spawnableMonsters = new Map([
  ['dragon', { name: 'Dragon', body: 0x3b, hue: 0x21, fame: 18000, tier: 'boss' }],
  ['lava-serpent', { name: 'Lava serpent', body: 90, tier: 'monster' }],
  ['skeleton', { name: 'Skeleton', body: 0x32, hue: 0, fame: 450, tier: 'monster' }],
]);
const spawnableNpcs = new Map([
  ['banker', { name: 'Avery', title: 'the banker', body: 0x190, hue: 0x83ea }],
  ['healer', { name: 'Roberta', title: 'the healer', body: 0x191, hue: 0x83ea }],
]);
const spawnerGroups = new Map([['browser-audit-town', {
  id: 'browser-audit-town', map: 1, rect: { x1: 1490, y1: 1620, x2: 1500, y2: 1630 },
  kinds: [['banker', 1], ['healer', 1]], maxCount: 2, spawnedSerials: new Set(),
  respawnMs: [60_000, 180_000], enabled: true, proximityRange: 24, homeRange: 4,
}]]);
const systemCatalog = Array.from({ length: 27 }, (_, index) => ({
  id: `browser-system-${index + 1}`, name: `Browser System ${index + 1}`,
  summary: `Audited activity definition ${index + 1}.`, category: index % 2 ? 'world' : 'pve',
  archetype: index % 3 ? 'campaign' : 'defense', clientMode: index % 2 ? 'hybrid' : 'enhanced',
  difficulty: 3 + index % 5, durationMinutes: 45 + index, party: { min: 1, max: 8 },
  adapter: index % 2 ? 'auditAdapter' : '', stages: [
    { id: 'discover', name: 'Discover', event: 'audit:discover', goal: 10 },
    { id: 'resolve', name: 'Resolve', event: 'audit:resolve', goal: 20 },
    { id: 'reward', name: 'Reward', event: 'audit:reward', goal: 1 },
  ],
}));
const gameSystems = {
  catalogSnapshot: () => ({ ok: true, systems: systemCatalog }),
  definition: (id) => systemCatalog.find((row) => row.id === id),
  serialize: () => ({ instances: [{ id: 'audit-instance', systemId: systemCatalog[0].id,
    stageIndex: 0, progress: 4, participants: [], status: 'active' }] }),
  history: [],
  telemetrySnapshot: () => ({ ok: true, rows: [{ ...systemCatalog[0], version: 1, started: 2,
    completed: 1, completionRate: 0.5, joined: 2, left: 1, progress: 4, active: 1 }],
  adapters: [{ id: 'auditAdapter', healthy: true }] }),
  reloadCatalog: () => ({ ok: true, count: systemCatalog.length }),
};
const server = startAdminServer({
  port: 0, host: '127.0.0.1', accounts, sharedCtx: {
    world, platformOperations, contentDependencies,
    monsters: { kinds: () => [...spawnableMonsters.keys()], get: (kind) => spawnableMonsters.get(kind) },
    npcs: { kinds: () => [...spawnableNpcs.keys()], get: (kind) => spawnableNpcs.get(kind) },
    spawner: { groups: spawnerGroups, add: (group) => spawnerGroups.set(group.id, group),
      remove: (id) => spawnerGroups.delete(id), tick: () => {} },
    systems: { gameSystems },
  },
  scriptsDir, saveDir,
});
if (!server.listening) await new Promise((ok) => server.once('listening', ok));
const base = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || undefined, headless: true });
const context = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
const page = await context.newPage();
const pageErrors = [];
const consoleErrors = [];
const serverErrors = [];
const getRequests = [];
let fittingRoomRequests = 0;
page.on('request', request => {
  if (new URL(request.url()).pathname === '/dressing-room') fittingRoomRequests++;
  if (request.method() === 'GET') getRequests.push(new URL(request.url()).pathname);
});
page.on('pageerror', (error) => pageErrors.push(String(error)));
page.on('console', (message) => {
  if (message.type() !== 'error') return;
  const location = message.location?.();
  consoleErrors.push(`${message.text()}${location?.url ? ` @ ${location.url}` : ''}`);
});
page.on('response', (response) => { if (response.status() >= 500) serverErrors.push(`${response.status()} ${response.url()}`); });

async function auditAccessibility(label) {
  const report = await page.evaluate(() => ({
    duplicateIds: [...document.querySelectorAll('[id]')].map(node => node.id).filter((id,index,all)=>all.indexOf(id)!==index),
    unnamedButtons: [...document.querySelectorAll('button')].filter(node => node.offsetParent && !(node.textContent.trim() || node.getAttribute('aria-label') || node.title)).map(node => node.outerHTML.slice(0,160)),
    unnamedInputs: [...document.querySelectorAll('input,select,textarea')].filter(node => node.offsetParent && !(
      node.getAttribute('aria-label') || node.title || node.placeholder || node.closest('label') || node.labels?.length
    )).map(node => `${node.tagName.toLowerCase()}#${node.id || '-'}[${node.type || '-'}]`),
    imagesWithoutAlt: [...document.querySelectorAll('img')].filter(node => !node.hasAttribute('alt')).map(node => node.src),
  }));
  assert.deepEqual(report.duplicateIds, [], `${label}: duplicate DOM IDs: ${report.duplicateIds.join(', ')}`);
  assert.deepEqual(report.unnamedButtons, [], `${label}: visible unnamed buttons: ${report.unnamedButtons.join(', ')}`);
  assert.deepEqual(report.unnamedInputs, [], `${label}: visible unnamed inputs: ${report.unnamedInputs.join(', ')}`);
  assert.deepEqual(report.imagesWithoutAlt, [], `${label}: images without alt: ${report.imagesWithoutAlt.join(', ')}`);
}

async function openSection(tab, target = page) {
  const selector = target.locator('#admin-sections');
  if (await selector.isVisible()) return selector.selectOption(tab);
  const button = target.locator(`#tabs [data-tab="${tab}"]`);
  const summary = target.locator(`#tabs details:has([data-tab="${tab}"])`).locator('summary');
  if (await summary.count() && !await button.isVisible()) await summary.click();
  await button.click();
}

try {
  await page.goto(`${base}/login`, { waitUntil: 'domcontentloaded' });
  await page.fill('#u', 'admin');
  await page.fill('#p', 'audit-secret');
  await Promise.all([page.waitForURL(`${base}/`), page.click('#btn')]);
  await page.waitForSelector('nav#tabs');
  await page.waitForSelector('#hd-state[data-state="Live"]');
  await page.waitForSelector('[data-action="reload"]:visible');
  const worldMenu = page.locator('#tabs details:has([data-tab="world"]) summary');
  await worldMenu.click();
  await page.waitForSelector('#tabs [data-tab="world"]:visible');
  if (process.env.ADMIN_AUDIT_DIR) await page.screenshot({path:join(process.env.ADMIN_AUDIT_DIR,'menu.png')});
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('#tabs details[open]').count(), 0);
  assert.ok(await worldMenu.evaluate(button => button === document.activeElement));
  await worldMenu.click();
  await page.click('#hd-state');
  assert.equal(await page.locator('#tabs details[open]').count(), 0);
  assert.ok(await page.locator('#tabs').evaluate(nav => nav.scrollWidth <= nav.clientWidth));
  const telemetry = await page.evaluate(async () => {
    const fetch = window.fetch;
    const metric = () => document.querySelector('[data-metric="onlinePlayers"]').textContent;
    const status = () => document.querySelector('#hd-state').textContent;
    const original = metric();
    try {
      window.fetch = (url, opts) => url === '/api/world/stats'
        ? Promise.reject(new TypeError('simulated outage')) : fetch(url, opts);
      await window.refreshDashboard();
      const stale = status(), retained = metric() === original;
      window.fetch = async (url, opts) => {
        const response = await fetch(url, opts);
        if (url !== '/api/world/stats') return response;
        return Response.json({ ...await response.json(), onlinePlayers: 13 });
      };
      await window.refreshDashboard();
      return { stale, retained, live: status(), after: metric(), header: document.querySelector('#hd-online').textContent };
    } finally {
      window.fetch = fetch;
      await window.refreshDashboard();
    }
  });
  assert.deepEqual(telemetry, { stale: 'Stale', retained: true, live: 'Live', after: '13', header: '13' });
  await page.setViewportSize({ width: 360, height: 760 });
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'dashboard overflows a narrow viewport');
  await page.click('#admin-command-search');
  const search = page.locator('.admin-palette input');
  assert.equal(await page.locator('.admin-palette-item', { hasText: 'Open: Content' }).count(), 1);
  await search.fill('wardrobe');
  assert.equal(await page.locator('.admin-palette-item.active').getAttribute('data-command'), 'content:dressingroom');
  assert.equal(fittingRoomRequests, 0, 'looking for the fitting room loaded it before selection');
  await search.fill('create world');
  assert.equal(await page.locator('.admin-palette-item.active').getAttribute('data-command'), 'tab:world');
  await search.fill('zzq');
  assert.equal(await page.locator('.admin-palette-item').count(), 0, 'unrelated matches for an unknown tool');
  await search.fill('backup');
  assert.equal(await page.locator('.admin-palette-item.active').getAttribute('data-command'), 'ops:storage');
  await search.press('Enter');
  await page.waitForSelector('#ops-panel-storage[data-updated]');
  assert.equal(new URL(page.url()).hash, '#operations/storage');
  await page.goBack();
  await page.waitForSelector('#shard-overview');
  await openSection('accounts');
  await page.locator('#accounts-table button', { hasText: 'edit' }).first().click();
  await page.waitForSelector('#account-level');
  await page.keyboard.press('Shift+Tab');
  assert.equal(await page.evaluate(() => document.activeElement.textContent.trim()), 'Cancel');
  await page.keyboard.press('Escape');
  await page.waitForSelector('#account-level', { state:'detached' });
  assert.equal(await page.evaluate(() => document.activeElement.textContent.trim()), 'edit');
  await page.locator('#accounts-table button', { hasText: 'edit' }).first().click();
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'accounts overflow');
  await openSection('dashboard');
  await openSection('characters');
  await page.click('.kindbtn[data-kind="all"]');
  await page.waitForSelector('#mobiles-table [role=cell]');
  await page.click('#admin-view-settings');
  await page.locator('[data-column="2"]').uncheck();
  assert.equal(await page.locator('#mobiles-table [role=columnheader]:visible').count(), 6);
  const cells = page.locator('#mobiles-table [role=rowgroup] [role=row]').first();
  assert.equal(await cells.locator('[role=cell]:not([hidden])').count(), 6);
  assert.equal(await cells.locator('[role=cell]').nth(2).isVisible(), false);
  await page.click('[data-reset]');
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'characters overflow');
  await page.locator('#mobiles-table button', { hasText: 'follow' }).first().click();
  await page.waitForSelector('#live-follow h3');
  assert.match(await page.locator('#live-follow').innerText(), /1495,1625/);
  await page.click('#stop-follow');
  assert.equal(await page.locator('#live-follow').innerText(), '');
  const checkLink = async (selector, id, type) => {
    const url = await page.locator(selector).getAttribute('href');
    assert.ok(url.startsWith('/' + type + '-studio?'));
    const studio = await context.newPage();
    studio.on('pageerror', error => pageErrors.push(String(error)));
    await studio.goto(base + url);
    await studio.waitForSelector('#results .item[aria-current=true]');
    assert.equal(await studio.locator('#results .item[aria-current=true]').getAttribute('title'), id);
    await studio.goto(base + '/' + type + '-studio?id=missing-audit-definition');
    await studio.waitForSelector('#results .item');
    assert.equal(await studio.locator('#results .item[aria-current=true]').count(), 0);
    assert.equal(await studio.locator('#save').isDisabled(), true);
    assert.match(await studio.locator('#title').innerText(), /missing-audit-definition/);
    await studio.locator('#results .item').first().click();
    assert.equal(await studio.locator('#results .item[aria-current=true]').count(), 1);
    assert.equal(await studio.locator('.editor').evaluate(el => el.inert), false);
    await studio.close();
  };
  await checkLink('#mob-detail .definition-link','banker','npc');
  await page.fill('#character-item-filter','Audit robe');
  await page.press('#character-item-filter','Enter');
  await page.getByText('No matching items.', { exact: true }).waitFor();
  await page.selectOption('#character-item-location', 'ground');
  const groundFilter = page.waitForRequest(request => request.url().includes('/api/items?'));
  await page.press('#character-item-filter','Enter');
  const filter = new URL((await groundFilter).url()).searchParams;
  assert.equal(filter.get('ground'), '1');
  assert.equal(filter.has('owned'), false);
  await page.locator('#character-item-results button', { hasText: 'Inspect' }).click();
  await checkLink('#modal-host .definition-link','robe','item');
  assert.ok(await page.getByRole('button', { name: 'Teleport to item' }).isVisible());
  page.once('dialog', dialog => dialog.accept('461'));
  await page.locator('#modal-host button', { hasText: /hue/ }).click();
  await page.waitForFunction(() => document.querySelector('.item-inspection')?.textContent.includes('0x1f03 / 461'));
  assert.equal(robe.hue, 461);
  assert.equal(await page.locator('#mob-detail').getAttribute('data-serial'), String(banker.serial));
  await page.locator('#modal-actions button').click();
  await page.goBack();
  await page.waitForSelector('#shard-overview');
  await page.setViewportSize({ width: 1600, height: 1000 });
  await page.keyboard.press('Control+K');
  await page.waitForSelector('.admin-palette[role="dialog"] input[aria-label]');
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('#admin-view-settings').count(), 1, 'global view preferences button missing');
  const runtimePrimitives = await page.evaluate(async () => {
    const AdminCore = globalThis.AdminCore;
    const originalFetch = window.fetch;
    let fetches = 0;
    window.fetch = async () => { fetches++; await new Promise((resolve) => setTimeout(resolve, 10)); return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { 'content-type': 'application/json' } }); };
    const broker = new AdminCore.RequestBroker({ maxConcurrent: 2, cacheEntries: 8 });
    const [requestA, requestB] = await Promise.all([broker.request('GET', '/runtime-wave2'), broker.request('GET', '/runtime-wave2')]);
    const cached = await broker.request('GET', '/runtime-wave2');
    window.fetch = originalFetch;

    const abortController = new AbortController();
    abortController.abort();
    const aborted = await broker.request('GET', '/runtime-aborted', null, { signal: abortController.signal })
      .then(() => false, (error) => error?.name === 'AbortError');
    let mutationFetches = 0;
    window.fetch = async () => { mutationFetches++; return new Response(JSON.stringify({ error: 'no retry' }), { status: 503, headers: { 'content-type': 'application/json' } }); };
    await broker.request('POST', '/runtime-mutation', { value: 1 }, { retries: 9 }).catch(() => {});
    window.fetch = originalFetch;

    const host = document.createElement('div'); host.style.cssText = 'height:240px;width:320px;overflow:auto'; document.body.appendChild(host);
    const list = new AdminCore.VirtualList(host, { itemHeight: 30, renderItem: (item) => `<span>${item.name}</span>` });
    list.setItems(Array.from({ length: 100_000 }, (_, id) => ({ id, name: `Record ${id}` })));
    list.scrollToIndex(90_000, 'start'); const listMetrics = list.snapshot(); list.destroy(); host.remove();

    const tableHost = document.createElement('div'); tableHost.style.cssText = 'height:240px;width:720px;overflow:auto'; document.body.appendChild(tableHost);
    const table = new AdminCore.VirtualTable(tableHost, {
      columns: [{ label: 'ID' }, { label: 'Name' }], maxDomNodes: 48,
      key: (item) => item.id, renderCells: (item) => [item.id, item.name],
    });
    const rows = Array.from({ length: 100_000 }, (_, id) => ({ id, name: `Row ${id}` }));
    table.setItems(rows); table.scrollToIndex(99_000, 'start');
    const tableMetrics = table.snapshot(); const stableKeys = tableHost.querySelectorAll('[data-key]').length === new Set([...tableHost.querySelectorAll('[data-key]')].map((node) => node.dataset.key)).size;
    table.destroy(); tableHost.remove();

    let value = 0; const history = new AdminCore.EditHistory({ limit: 20 });
    await history.execute({ label: 'Increment', do: () => { value++; }, undo: () => { value--; } });
    await history.undo(); const undone = value; await history.redo();
    history.begin('Atomic map batch');
    await history.execute({ label: 'Add static', do: () => { value += 10; }, undo: () => { value -= 10; } });
    await history.execute({ label: 'Move spawner', do: () => { value += 100; }, undo: () => { value -= 100; } });
    history.commit();
    await history.undo(); const batchUndone = value; await history.redo(); const batchRedone = value;
    const form = new AdminCore.FormSession({ id: 'e2e-form', initial: { name: '' }, rules: { name: (next) => next ? '' : 'Required' }, autosaveMs: 5 });
    const invalid = form.validate(); form.set('name', 'valid'); const valid = form.validate();
    const diff = form.diff(); form.commit();
    const validatorResults = {
      facet: AdminCore.AdminValidators.facet(6), x: AdminCore.AdminValidators.x(9000, { facet: 0 }),
      y: AdminCore.AdminValidators.y(-1, { facet: 0 }), z: AdminCore.AdminValidators.z(128),
      hue: AdminCore.AdminValidators.hue(0x10000), graphic: AdminCore.AdminValidators.graphic(-1),
      body: AdminCore.AdminValidators.body(0x10000), template: AdminCore.AdminValidators.templateName('../bad name'),
    };
    const tabs = new AdminCore.WorkTabs(AdminCore.workspaceState, 'e2e');
    tabs.open({ id: 'one', label: 'One' }); tabs.open({ id: 'two', label: 'Two' }); tabs.activate('one'); tabs.close('two');
    const conflictState = new AdminCore.MutationState(); let rolledBack = false;
    await conflictState.run('record:1', () => ({ revision: 1 }), async () => { const error = new Error('conflict'); error.conflict = true; error.payload = { token: 'secret', revision: 2 }; throw error; }, () => { rolledBack = true; }).catch(() => {});
    return {
      fetches, mutationFetches, aborted, requestA, requestB, cached, broker: broker.snapshot(), listMetrics, tableMetrics, stableKeys,
      history: { value, undone, batchUndone, batchRedone, canUndo: history.canUndo, preview: history.preview() },
      form: { invalid, valid, diff, dirtyAfterCommit: form.dirty },
      validatorResults, tabs: tabs.snapshot(), mutation: { rolledBack, ...conflictState.snapshot() },
      diagnosticShape: Object.keys(AdminCore.diagnostics.snapshot()).sort(),
    };
  });
  assert.equal(runtimePrimitives.fetches, 1, 'request broker did not deduplicate/cache GET requests');
  assert.deepEqual(runtimePrimitives.requestA, { ok: true });
  assert.equal(runtimePrimitives.broker.deduped, 1);
  assert.equal(runtimePrimitives.aborted, true, 'request broker did not honor AbortSignal');
  assert.equal(runtimePrimitives.mutationFetches, 1, 'mutation request was retried');
  assert.ok(runtimePrimitives.listMetrics.domNodes < 40, `virtual list DOM budget exceeded: ${runtimePrimitives.listMetrics.domNodes}`);
  assert.equal(runtimePrimitives.listMetrics.items, 100_000);
  assert.ok(runtimePrimitives.tableMetrics.domNodes <= 48, `virtual table DOM budget exceeded: ${runtimePrimitives.tableMetrics.domNodes}`);
  assert.equal(runtimePrimitives.tableMetrics.items, 100_000);
  assert.equal(runtimePrimitives.stableKeys, true, 'virtual table row keys are unstable');
  assert.deepEqual(runtimePrimitives.history, { value: 111, undone: 0, batchUndone: 1, batchRedone: 111, canUndo: true, preview: ['Increment', 'Atomic map batch'] });
  assert.equal(runtimePrimitives.form.invalid.ok, false);
  assert.equal(runtimePrimitives.form.valid.ok, true);
  assert.equal(runtimePrimitives.form.diff.length, 1);
  assert.equal(runtimePrimitives.form.dirtyAfterCommit, false);
  assert.ok(Object.values(runtimePrimitives.validatorResults).every(Boolean), 'one or more invalid admin values passed validation');
  assert.deepEqual(runtimePrimitives.tabs.tabs.map((tab) => tab.id), ['one']);
  assert.equal(runtimePrimitives.tabs.active, 'one');
  assert.equal(runtimePrimitives.mutation.rolledBack, true);
  assert.equal(runtimePrimitives.mutation.conflicts.length, 1);
  assert.equal(runtimePrimitives.mutation.conflicts[0].payload.token, '[REDACTED]');
  assert.ok(runtimePrimitives.diagnosticShape.includes('broker') && runtimePrimitives.diagnosticShape.includes('longTasks'));
  const internalTabs = ['dashboard', 'accounts', 'characters', 'world',
    'ai-graphs', 'simulators', 'platform', 'operations', 'logs'];
  for (const removed of ['items', 'scripts', 'data', 'data-editor', 'world-design', 'animations', 'spawners', 'game-systems', 'itemstudio', 'npcstudio', 'assets', 'modelstudio', 'dressingroom']) {
    assert.equal(await page.locator(`[data-tab="${removed}"]`).count(), 0, `legacy duplicate tab ${removed} is visible`);
  }
  for (const tab of internalTabs) {
    const requestStart = getRequests.length;
    await openSection(tab);
    await page.waitForTimeout(125);
    assert.ok((await page.locator('#main').innerText()).trim().length > 0, `admin tab ${tab} rendered empty`);
    if (tab === 'operations') {
      for (const id of ['ops-runtime','ops-network','ops-ai','ops-intelligence','ops-storage','ops-alerts','ops-health','ops-backups','ops-migrations','ops-flags','ops-nodeuo-delivery','ops-nodeuo-theme','ops-tests','ops-budgets'])
        assert.equal(await page.locator(`#${id}`).count(), 1, `operations section ${id} missing`);
      const opsRequests = start => getRequests.slice(start).filter(path =>
        path.startsWith('/api/') && !['/api/auth/me','/api/world/stats'].includes(path));
      await page.waitForSelector('#ops-panel-runtime[data-updated]');
      if (process.env.ADMIN_AUDIT_DIR) await page.screenshot({path:join(process.env.ADMIN_AUDIT_DIR,'operations.png')});
      assert.deepEqual(opsRequests(requestStart).sort(), ['/api/operations/overview','/api/operations/replay'],
        'opening Operations started scans for unrelated sections');
      const panels = await page.locator('[data-ops-tab]').evaluateAll(nodes => nodes.map(node => node.dataset.opsTab));
      assert.equal(panels.length, 10);
      for (const panel of panels) {
        await page.click(`[data-ops-tab="${panel}"]`);
        await page.waitForSelector(`#ops-panel-${panel}:not([data-loading])`);
        assert.match(await page.locator('#ops-status').innerText(), /^Updated /, panel);
        assert.equal(await page.locator('[data-ops-panel]:visible').count(), 1);
        await auditAccessibility('operations:' + panel);
        for (const width of [768,375]) {
          await page.setViewportSize({ width, height: 800 });
          assert.equal(await page.isVisible('#ops-navigation'), width > 760);
          assert.equal(await page.isVisible('#ops-select'), width <= 760);
          assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
            `Operations ${panel} overflows at ${width}px`);
          if (width === 375 && panel === 'runtime' && process.env.ADMIN_AUDIT_DIR)
            await page.screenshot({path:join(process.env.ADMIN_AUDIT_DIR,'operations-phone.png')});
        }
        await page.setViewportSize({ width: 1600, height: 1000 });
      }
      const filterStart = getRequests.length;
      await page.fill('#ops-audit-filter','test-audit');
      await page.press('#ops-audit-filter','Enter');
      await page.waitForSelector('#ops-panel-audit:not([data-loading])');
      assert.deepEqual(opsRequests(filterStart), ['/api/operations/audit'], 'audit filter refreshed unrelated panels');
      await page.click('[data-ops-tab="settings"]');
      await page.fill('#ops-nodeuo-transport', 'https://example.invalid');
      await page.click('[data-ops-tab="runtime"]');
      await page.click('[data-ops-tab="settings"]');
      assert.equal(await page.inputValue('#ops-nodeuo-transport'), 'https://example.invalid');
      await page.setViewportSize({ width: 375, height: 800 });
      page.once('dialog', dialog => dialog.dismiss());
      await openSection('dashboard');
      assert.equal(await page.inputValue('#admin-sections'), 'operations');
      assert.equal(new URL(page.url()).hash, '#operations/settings');
      assert.equal(await page.inputValue('#ops-nodeuo-transport'), 'https://example.invalid');
      page.once('dialog', dialog => dialog.accept());
      await page.click('#ops-refresh');
      await page.waitForSelector('#ops-panel-settings:not([data-loading])');
      assert.notEqual(await page.inputValue('#ops-nodeuo-transport'), 'https://example.invalid');
      await page.setViewportSize({ width: 375, height: 800 });
      await page.selectOption('#ops-select','runtime');
      await page.waitForSelector('#ops-panel-runtime');
      await page.setViewportSize({ width: 1600, height: 1000 });
    }
    if (tab === 'logs') {
      await page.evaluate(() => {
        Object.defineProperty(document, 'hidden', { value: true, configurable: true });
        document.dispatchEvent(new Event('visibilitychange'));
      });
      const hiddenStart = getRequests.length;
      await page.waitForTimeout(2100);
      assert.equal(getRequests.slice(hiddenStart).includes('/api/logs'), false, 'hidden log viewer is still polling');
      const resumed = page.waitForRequest(request => request.url().includes('/api/logs?'));
      await page.evaluate(() => {
        delete document.hidden;
        document.dispatchEvent(new Event('visibilitychange'));
      });
      await resumed;
    }
    if (tab === 'platform') {
      for (const id of ['pf-cases', 'pf-preview-resources', 'pf-approvals', 'pf-contracts', 'pf-live-events', 'pf-incidents'])
        assert.equal(await page.locator(`#${id}`).count(), 1, `platform section ${id} missing`);
      await page.waitForSelector('#pf-policy-count');
      await page.fill('#pf-policy-count', '3');
      const filterStart = getRequests.length;
      await page.fill('#pf-case-query', 'missing case');
      await page.press('#pf-case-query', 'Enter');
      await page.waitForSelector('#pf-cases:not([aria-busy]) table');
      assert.deepEqual(getRequests.slice(filterStart).filter(path => path.startsWith('/api/platform/')),
        ['/api/platform/moderation'], 'filtering cases fetched unrelated Platform sections');
      assert.equal(await page.inputValue('#pf-policy-count'), '3', 'filtering cases lost the policy draft');
    }
    await auditAccessibility(`admin:${tab}`);
    if (['operations','simulators'].includes(tab)) {
      for (const width of [768,375]) {
        await page.setViewportSize({ width, height: 800 });
        assert.ok(await page.locator('#admin-sections').isVisible());
        assert.equal(await page.inputValue('#admin-sections'), tab);
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${tab} overflows at ${width}px`);
      }
      await page.setViewportSize({ width: 1600, height: 1000 });
    }
  }
  await openSection('atelier');
  await page.waitForSelector('#atelier a[href="/#gmland"]');
  assert.ok(await page.locator('#atelier [data-do="preview"]').isDisabled(), 'stopped lab cannot preview');
  const title = page.locator('#atelier [data-k="title"]');
  await title.fill('Unsaved village');
  page.once('dialog', dialog => dialog.dismiss());
  await openSection('dashboard');
  assert.equal(await title.inputValue(), 'Unsaved village', 'cancelling navigation lost the draft');
  page.once('dialog', dialog => dialog.accept());
  await openSection('dashboard');
  await page.waitForSelector('#shard-overview');
  // Exercise raw JSON saves with a fake response. No write can reach
  // scripts/data, including when a read-only document gets Ctrl+S.
  await page.evaluate(() => {
    const fetch = window.fetch;
    window.__rawTest = { fetch, writes: [] };
    window.fetch = async (url, opts) => {
      if (url === '/api/data/files') return Response.json({ root: 'isolated',
        files: ['config/first.json','world/second.json','world/library.json'].map(rel => ({ rel, size: 2 })) });
      if (url === '/api/data/file') {
        window.__rawTest.writes.push(JSON.parse(opts.body));
        return Response.json({ ok: true, bytes: 3, revision: 'r2', mtime: 2 });
      }
      if (url.startsWith('/api/data/file?')) {
        if (url.includes('first')) await new Promise(resolve => setTimeout(resolve, 200));
        return Response.json({ content: url.includes('first') ? '[1]' : '[2]',
          revision: 'r1', mtime: 1, readOnly: url.includes('library') });
      }
      return fetch(url, opts);
    };
    return globalThis.activate('data');
  });
  await page.evaluate(() => {
    document.querySelector('[data-rel="config/first.json"]').click();
    document.querySelector('[data-rel="world/second.json"]').click();
  });
  await page.waitForTimeout(270);
  assert.equal(await page.inputValue('#d-editor'), '[2]');
  await page.fill('#d-editor', '[3]');
  page.once('dialog', dialog => dialog.dismiss());
  await openSection('dashboard');
  assert.equal(await page.inputValue('#d-editor'), '[3]');
  for (const value of ['[3]','[4]']) {
    await page.fill('#d-editor', value);
    await page.keyboard.press('Control+s');
    await page.waitForSelector('#d-editor:not([readonly])');
  }
  await page.click('[data-rel="world/library.json"]');
  await page.waitForSelector('#d-editor[readonly]');
  await page.press('#d-editor','Control+s');
  assert.deepEqual(await page.evaluate(() => {
    window.fetch = window.__rawTest.fetch;
    return window.__rawTest.writes.map(row => [row.rel, row.expectedRevision, row.content]);
  }), [['world/second.json','r1','[3]'], ['world/second.json','r2','[4]']]);
  await openSection('dashboard');
  // Old #spawners bookmarks intentionally remain compatible even though the
  // duplicate navigation tab moved into Content Studio. Mutations must refresh
  // this hidden compatibility surface directly instead of clicking a button
  // that no longer exists.
  const legacyView = await page.evaluate(async () => {
    await globalThis.activate('spawners');
    return {
      rows: globalThis.__spawnerRows?.length ?? 0,
      cards: document.querySelectorAll('#spawners-list [data-spawner-select]').length,
      status: document.querySelector('#main')?.innerText.slice(0, 300) ?? '',
    };
  });
  assert.equal(legacyView.cards, 1,
    `legacy spawner workbench failed to render: ${JSON.stringify({ legacyView, consoleErrors, serverErrors })}`);
  const legacySpawner = page.locator('#spawners-list [data-spawner-select]').first();
  assert.equal(await legacySpawner.inputValue(), 'browser-audit-town');
  await legacySpawner.check();
  await page.evaluate(() => globalThis.bulkSpawners('disable'));
  await page.waitForSelector('.spawner-card.off');
  assert.equal(spawnerGroups.get('browser-audit-town')?.enabled, false,
    'legacy spawner workbench did not persist and refresh a bulk mutation');
  await auditAccessibility('admin:legacy-spawners');
  await page.setViewportSize({ width: 375, height: 800 });
  await page.evaluate(() => globalThis.activate('world-design'));
  await page.waitForSelector('#wd-r-priority');
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'region fields overflow');
  await page.setViewportSize({ width: 1600, height: 1000 });
  await Promise.all([
    page.waitForURL(`${base}/docs`),
    openSection('docs'),
  ]);
  await page.waitForSelector('#article h1');
  assert.match(await page.locator('#article').innerText(), /NodeUO Scriptbook/i);
  assert.ok(await page.locator('#page-nav [data-page]').count() >= 6, 'scripting documentation navigation incomplete');
  await page.fill('#search', 'client-gumps.json');
  await page.waitForSelector('#search-results [data-result-page]');
  assert.ok(await page.locator('#search-results [data-result-page]').count(), 'documentation full-text search returned no result');
  await page.keyboard.press('Escape');
  await auditAccessibility('admin:docs');
  await page.goto(`${base}/script-studio`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('[data-type="ai"]');
  assert.equal(await page.locator('[data-type]').count(), 7, 'Script Studio type catalog incomplete');
  await page.click('[data-type="ai"]');
  await page.fill('#id', 'browser-audit-ai');
  await page.click('#generate');
  await page.waitForFunction(() => document.querySelector('#source')?.value.includes('registerBehavior'));
  assert.match(await page.locator('#path').innerText(), /authored\/ai\/browser-audit-ai\.js/);
  await auditAccessibility('admin:script-studio');
  await page.goto(`${base}/`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('nav#tabs');
  // Content Studio is a full-screen top-level workbench. Keeping it out of an
  // iframe removes the X-Frame-Options/CSP failure mode and gives its dense
  // three-column editor the complete viewport.
  await Promise.all([
    page.waitForURL(`${base}/studio`),
    openSection('studio'),
  ]);
  await page.waitForSelector('[data-domain="world"].active');
  assert.equal(await page.locator('#content-nav a[aria-current]').innerText(), 'Catalogues');
  assert.equal(await page.locator('#content-nav > div > a').count(), 6);
  assert.equal(await page.locator('[data-domain="items"]:visible, [data-domain="mobiles"]:visible, [data-domain="multis"]').count(), 0);
  assert.equal(await page.locator('#content-nav a[href="/npc-studio"]').count(), 1);
  assert.equal(await page.locator('#content-nav a[href="/item-studio"]').count(), 1);
  // The XML import uses PascalCase. Its preview and edit link must refer to the same live definition.
  await page.waitForSelector('[data-spawn-name="LavaSerpent"] img[src$="/90"]');
  assert.match(await page.locator('[data-spawn-name="LavaSerpent"] a').first().getAttribute('href'),
    /npc-studio\?kind=monsters&id=lava-serpent$/);
  assert.match(await page.locator('.spawn-hero a').getAttribute('href'), /editor\?facet=\d&x=\d+&y=\d+$/);
  if (process.env.ADMIN_AUDIT_DIR) await page.screenshot({path:join(process.env.ADMIN_AUDIT_DIR,'catalogues.png')});
  assert.equal(await page.locator('a[href="/"]', { hasText: 'Admin' }).count(), 1, 'studio return-to-admin link missing');
  assert.equal(await page.locator('#work-tabs, .recent-chips').count(), 0, 'recent/open record chip bar returned');
  for (const width of [768,375]) {
    await page.setViewportSize({ width, height: 800 });
    assert.equal(await page.locator('#content-nav select:visible option').count(), 6);
    assert.ok(await page.evaluate(() =>
      ['#content-nav','.studio-top','.studio-shell','#editor','#save','#records'].every(selector => {
        const rect = document.querySelector(selector).getBoundingClientRect();
        return rect.width > 0 && rect.left >= 0 && rect.right <= innerWidth + 1;
      })), `Content Studio controls outside viewport at ${width}px`);
  }
  await page.setViewportSize({ width: 1600, height: 1000 });
  // The file workbench is a full page, including its 3D view.
  await page.click('#content-nav a[href="/assets-workbench"]');
  await page.waitForSelector('#content-nav a[aria-current][href="/assets-workbench"]');
  {
    const frame = page;
    await frame.locator('[data-kind="multi"]').click();
    await frame.locator('#multi-preview').waitFor({ state: 'visible', timeout: 12_000 });
    await frame.locator('#multi-preview canvas.multi-world[data-count]').waitFor({state:'visible', timeout:12000});
    assert.ok(Number(await frame.locator('#multi-preview canvas.multi-world').getAttribute('data-count'))>0,
      'multi visual preview rendered no components');
    assert.equal(await frame.locator('#save-multi').count(), 1, 'safe custom multi editor is missing');
    assert.ok(await frame.locator('.multi-components .multi-component').count(), 'multi component editor rendered no rows');
    await frame.locator('body').evaluate(() => {
      window.confirmation = window.confirmAssetChange();
    });
    await frame.locator('#asset-auth input[type="password"]').fill('cancelled');
    await frame.locator('#asset-auth button[value="cancel"]').click();
    assert.equal(await frame.locator('body').evaluate(() => window.confirmation), '');
    assert.equal(await frame.locator('#asset-auth input').inputValue(), '');
    await frame.locator('body').evaluate(() => window.showValidationReport({ok:true,ms:1,checks:[]}));
    await frame.locator('#asset-report button').click();
    assert.ok(await frame.locator('.multi-components .multi-component').count(), 'validation report replaced the draft');
    await frame.locator('.raw-details summary').click();
    await frame.locator('#json').fill('[{"id": 13, "x": 1, "y": 2, "z": 0, "visible": true}]');
    assert.equal(await frame.locator('.visual-editor').evaluate(element=>element.inert), true);
    await frame.locator('#apply-blueprint').click();
    const art = frame.locator('[data-multi-field="id"]');
    assert.equal(await art.inputValue(), '13');
    await art.fill('14');
    await art.blur();
    assert.equal(JSON.parse(await frame.locator('#json').inputValue())[0].id, 14);
    await frame.locator('#draft-status').waitFor();
    page.once('dialog', dialog => dialog.dismiss());
    await frame.locator('[data-kind="animation"]').click();
    assert.equal(await art.inputValue(), '14');
    page.once('dialog', dialog => dialog.accept());
    await frame.locator('[data-kind="animation"]').click();
    await frame.locator('#animation-preview').waitFor({ state: 'visible', timeout: 12_000 });
    const animationLink = frame.locator('#animation-preview .animation-link');
    assert.match(await animationLink.getAttribute('href'), /^\/npc-studio\?body=\d+$/);
    assert.equal(await frame.locator('#animation-controls').count(), 0, 'a duplicate player was started');
    await page.waitForFunction(()=>document.querySelector('#animation-preview img')?.naturalWidth>0);
    await frame.locator('#new-custom').click();
    await frame.locator('.modal-bg .upload-preview').waitFor({ state: 'visible' });
    await frame.locator('.modal-bg [data-kind]').selectOption('static');
    assert.equal(await frame.locator('.modal-bg [data-upload-properties] .field-grid').count(), 1,
      'custom asset visual property editor missing');
    // Exercise the real browser PNG decoder. Closing the modal must not
    // publish either file to the asset catalogue.
    const fileInput = frame.locator('.modal-bg [data-file]');
    const preview = frame.locator('.modal-bg .upload-preview');
    const png = await page.evaluate(() => {
      const canvas = document.createElement('canvas');
      canvas.width = 3;
      canvas.height = 2;
      return canvas.toDataURL('image/png').split(',')[1];
    });
    await fileInput.setInputFiles({ name: 'sample.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') });
    await preview.locator('canvas').waitFor({ state: 'visible', timeout: 5000 });
    assert.match(await preview.textContent(), /sample\.png.*3×2/);
    await fileInput.setInputFiles({ name: 'empty.png', mimeType: 'image/png', buffer: Buffer.alloc(0) });
    await preview.getByText(/PNG must be between/).waitFor({ state: 'visible', timeout: 5000 });
    assert.equal(await preview.locator('canvas').count(), 0);
    await frame.locator('.modal-bg [data-cancel]').click();
  }
  await page.goto(base + '/');
  await openSection('isoeditor');
  const iframe = page.locator('#main iframe');
  await iframe.waitFor({ state: 'visible' });
  await page.frameLocator('#main iframe').locator('#cv').waitFor({ state: 'attached', timeout: 12_000 });
  assert.equal(await iframe.getAttribute('src'), '/editor');
  // A stale admin document can remain visible after its Node process exits.
  // Verify that the workbench wrapper replaces Chromium's opaque refused-page
  // iframe with an actionable offline state and that Retry mounts the editor
  // again once the health probe recovers.
  await page.evaluate(() => {
    window.__adminE2EFetch = window.fetch;
    window.fetch = (input, init) => {
      const url = typeof input === 'string' ? input : input?.url;
      if (url === '/healthz') return Promise.reject(new TypeError('simulated admin backend outage'));
      return window.__adminE2EFetch(input, init);
    };
    globalThis.activate('isoeditor');
  });
  await page.locator('[data-embedded-offline]').waitFor({ state: 'visible' });
  assert.match(await page.locator('[data-embedded-offline]').innerText(), /Server \+ Admin/i);
  await page.evaluate(() => { window.fetch = window.__adminE2EFetch; });
  await page.click('[data-embedded-retry]');
  await page.frameLocator('#main iframe').locator('#cv').waitFor({ state: 'attached', timeout: 12_000 });
  await page.evaluate(() => {
    window.__adminE2EFetch = window.fetch;
    window.fetch = (input, init) => {
      const url = typeof input === 'string' ? input : input?.url;
      if (url === '/data-editor') {
        return Promise.resolve(new Response('<!doctype html><title>stale data editor</title>', {
          status: 200,
          headers: {
            'content-type': 'text/html',
            'x-frame-options': 'DENY',
            'content-security-policy': "default-src 'self'; frame-ancestors 'none'",
          },
        }));
      }
      return window.__adminE2EFetch(input, init);
    };
    globalThis.activate('data-editor');
  });
  await page.locator('[data-embedded-offline]').waitFor({ state: 'visible' });
  assert.match(await page.locator('[data-embedded-offline]').innerText(), /old non-embeddable security policy/i);
  await page.evaluate(() => { window.fetch = window.__adminE2EFetch; });
  await page.click('[data-embedded-retry]');
  await page.frameLocator('#main iframe').locator('#file-tree').waitFor({ state: 'attached', timeout: 12_000 });
  await page.setViewportSize({ width: 375, height: 800 });
  assert.ok(await page.frameLocator('#main iframe').locator('#btn-save').evaluate(button =>
    document.documentElement.scrollWidth <= innerWidth && button.getBoundingClientRect().right <= innerWidth),
    'data editor save button is off screen');
  await page.setViewportSize({ width: 1600, height: 1000 });
  await page.evaluate(() => {
    window.__adminE2EFetch = window.fetch;
    window.fetch = (input, init) => {
      const url = typeof input === 'string' ? input : input?.url;
      if (url === '/healthz') return Promise.reject(new TypeError('simulated post-mount outage'));
      return window.__adminE2EFetch(input, init);
    };
  });
  await page.locator('[data-embedded-offline]').waitFor({ state: 'visible', timeout: 10_000 });
  assert.match(await page.locator('[data-embedded-offline]').innerText(), /stopped while this editor was open/i);
  assert.equal(await page.frameLocator('#main iframe').locator('#file-tree').count(), 1, 'a brief outage deleted a live editor');
  await page.evaluate(() => { window.fetch = window.__adminE2EFetch; });
  await page.goto(`${base}/studio?domain=items&file=config/item-types.json&record=SmallBoat`);
  await page.waitForSelector('a.definition-link[href="/item-studio?id=SmallBoat"]', {timeout: 12_000});
  await page.goto(`${base}/studio?domain=items&file=config/items.json`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('[data-domain="items"]');
  await page.waitForSelector('[data-record]', { timeout: 12_000 }).catch(async (error) => {
    const status = await page.locator('#status').innerText().catch(() => '(missing status)');
    const editor = await page.locator('#editor').innerText().catch(() => '(missing editor)');
    throw new Error(`studio records did not render; status=${status}; editor=${editor}; pageErrors=${pageErrors.join(' | ')}; ${error.message}`);
  });
  const studio = await page.evaluate(() => ({
    domains: document.querySelectorAll('[data-domain]').length,
    records: document.querySelectorAll('[data-record]').length,
    editorFields: document.querySelectorAll('[data-field], [data-quick-path], [data-control-field]').length,
    overflow: document.documentElement.scrollWidth - innerWidth,
  }));
  assert.ok(studio.domains >= 15, `studio domains ${studio.domains}`);
  assert.ok(studio.records > 0, 'studio item catalogue rendered empty');
  assert.ok(studio.editorFields > 0, 'studio item editor rendered no fields');
  assert.equal(await page.locator('.domain-workbench').count(), 1, 'studio domain workbench missing');
  assert.equal(await page.locator('[data-special-editor="item"]').count(), 1, 'specialized item workbench missing');
  assert.ok(await page.locator('[data-special-editor="item"] [data-quick-path="definitionId"]').count(), 'item identity editor missing');
  assert.ok(await page.locator('[data-open-bound-script="item"]').count(), 'item script editor action missing');
  assert.ok(studio.overflow <= 2, `studio horizontal overflow ${studio.overflow}px`);
  // Regression: renderState() used to replace the records host while the
  // cached VirtualList kept rendering into its detached viewport. The first
  // domain loaded, every later domain/file remained on "Loading records…".
  for (const domain of ['items', 'spells', 'crafting', 'game-systems', 'world', 'mobiles']) {
    await page.click(`[data-domain="${domain}"]`);
    await page.waitForFunction((id) => {
      const active = document.querySelector(`[data-domain="${id}"]`)?.classList.contains('active');
      const records = document.querySelector('#records');
      return active && !records?.textContent?.includes('Loading records')
        && records?.querySelectorAll('[data-record]').length > 0;
    }, domain, { timeout: 12_000 });
    assert.ok(await page.locator('#records [data-record]').count(), `studio ${domain} rendered no records after switch`);
    if (domain === 'spells') {
      assert.equal(await page.locator('[data-special-editor="spell"]').count(), 1, 'specialized spell workbench missing');
      assert.ok(await page.locator('[data-open-bound-script="spell"]').count(), 'bound spell script action missing');
      assert.ok(await page.locator('[data-open-script-picker="spell"]').count(), 'spell script catalogue action missing');
      await page.click('[data-open-script-picker="spell"]');
      await page.waitForSelector('.modal-bg [data-script-choice]');
      assert.ok(await page.locator('.modal-bg [data-script-choice] option').count(), 'spell script catalogue rendered empty');
      await page.click('.modal-bg [data-close]');
    }
    if (domain === 'game-systems') {
      assert.equal(await page.locator('[data-special-editor="game-system"]').count(), 1,
        'specialized game-system workbench missing');
      assert.ok(await page.locator('[data-stage-card]').count() >= 3,
        'game-system stage designer rendered fewer than three stages');
      assert.ok(await page.locator('[data-stage-add]').count(), 'game-system add-stage action missing');
      assert.ok(await page.locator('[data-reward-add]').count(), 'game-system reward editor missing');
      assert.ok(await page.locator('[data-quick-path$=".event"]').count() >= 3,
        'game-system world-event bindings are not editable');
    }
    if (domain === 'world') {
      assert.equal(await page.locator('[data-special-editor="world-spawner"]').count(), 1,
        'visual world spawner editor missing');
      assert.ok(await page.locator('.spawn-map').count(), 'spawner area preview missing');
      assert.ok(await page.locator('[data-spawn-kind-add]').count(), 'visual mobile selector missing');
      await page.click('[data-spawn-kind-add]');
      await page.waitForSelector('.spawn-mobile-grid [data-mobile-id]');
      assert.ok(await page.locator('.spawn-mobile-grid [data-mobile-id]').count(), 'spawner mobile catalogue rendered empty');
      await page.click('.modal-bg [data-close]');
    }
  }
  const sourceOptions = await page.locator('#source option').evaluateAll((options) => options.map((option) => option.value));
  assert.ok(sourceOptions.length >= 2, 'mobiles studio domain should expose multiple source files');
  await page.selectOption('#source', sourceOptions[1]);
  await page.waitForFunction((file) => {
    const records = document.querySelector('#records');
    return document.querySelector('#source')?.value === file
      && !records?.textContent?.includes('Loading records')
      && records?.querySelectorAll('[data-record]').length > 0;
  }, sourceOptions[1], { timeout: 12_000 });
  // Deliberately overlap changes: only the last selection may commit.
  await page.evaluate(() => {
    document.querySelector('[data-domain="items"]')?.click();
    document.querySelector('[data-domain="spells"]')?.click();
    document.querySelector('[data-domain="mobiles"]')?.click();
  });
  await page.waitForFunction(() => {
    const records = document.querySelector('#records');
    return document.querySelector('[data-domain="mobiles"]')?.classList.contains('active')
      && !records?.textContent?.includes('Loading records')
      && records?.querySelectorAll('[data-record]').length > 0;
  }, null, { timeout: 12_000 });
  assert.equal(await page.locator('[data-special-editor="mobile"]').count(), 1, 'specialized mobile workbench missing');
  assert.ok(await page.locator('[data-special-editor="mobile"] [data-quick-path="ai"]').count(), 'mobile AI binding editor missing');
  await page.click('[data-special-editor="mobile"] [data-visual-picker="body"]');
  await page.waitForSelector('.asset-picker-grid [data-asset-id]', { timeout: 12_000 });
  assert.ok(await page.locator('.asset-picker-grid [data-asset-id]').count(), 'visual mobile body picker rendered empty');
  await page.click('.modal-bg [data-close]');
  await page.click('[data-open-script-picker="ai"]');
  await page.waitForSelector('.modal-bg [data-script-choice]');
  assert.ok(await page.locator('.modal-bg [data-script-choice] option').count(), 'AI script catalogue rendered empty');
  await page.click('.modal-bg [data-close]');

  await page.click('[data-domain="gumps"]');
  await page.waitForFunction(() => {
    const records = document.querySelector('#records');
    return document.querySelector('[data-domain="gumps"]')?.classList.contains('active')
      && !records?.textContent?.includes('Loading records')
      && records?.querySelectorAll('[data-record]').length > 0;
  }, null, { timeout: 12_000 }).catch(async (error) => {
    const state = await page.evaluate(() => ({
      status: document.querySelector('#status')?.textContent,
      records: document.querySelector('#records')?.textContent?.slice(0, 500),
      source: document.querySelector('#source')?.value,
      active: document.querySelector('.domain.active')?.dataset?.domain,
      broker: globalThis.AdminCore?.requestBroker?.snapshot?.(),
    }));
    console.error('[audit:admin] gump switch diagnostics', { state, pageErrors, consoleErrors, serverErrors });
    throw error;
  });
  assert.equal(await page.locator('[data-special-editor="gump"]').count(), 1, 'visual gump designer missing');
  assert.equal(await page.locator('[data-gump-stage]').count(), 1, 'gump design canvas missing');
  assert.ok(await page.locator('[data-gump-control]').count(), 'gump definition rendered no visual controls');
  assert.ok(await page.locator('[data-add-control="button"]').count(), 'gump control palette missing');
  assert.ok(await page.locator('[data-control-field="x"]').count(), 'gump control inspector missing');
  assert.ok(await page.locator('[data-visual-picker="gump"]').count(), 'visual gump art picker missing');
  // Prove the editor stores an overlay and every switch can be undone.
  // Never publish in this audit, even when a real layout is selected.
  const layerAction = action => page.locator('[data-layer-action="' + action + '"]');
  const layerState = () => page.locator('[data-layer-state]').getAttribute('data-layer-state');
  const checkLayer = async (input, next, baseline) => {
    assert.equal(await layerState(), 'active');
    await layerAction('preview').click();
    assert.equal(await input.inputValue(), baseline);
    assert.ok(await input.isDisabled());
    await layerAction('preview').click();
    assert.equal(await input.inputValue(), next);
    await layerAction('toggle').click();
    assert.equal(await layerState(), 'paused');
    assert.equal(await input.inputValue(), baseline);
    assert.ok(await input.isDisabled());
    await layerAction('toggle').click();
    assert.equal(await input.inputValue(), next);
    await page.click('#undo');
    assert.equal(await layerState(), 'paused');
    await page.click('#undo');
    assert.equal(await layerState(), 'active');
    await page.click('#undo');
    assert.equal(await layerState(), 'default');
    assert.equal(await input.inputValue(), baseline);
    assert.equal(await page.locator('#dirty').innerText(), '');
  };
  if (await layerState() === 'default') {
    const field = page.locator('[data-control-field="x"]');
    const before = await field.inputValue();
    const next = String(Number(before) + 2);
    await field.fill(next);
    await field.blur();
    await checkLayer(field, next, before);
    assert.ok(await page.locator('[data-quick-path="definitionId"]').isDisabled());
  }
  await page.click('[data-browse-client-gumps]');
  await page.waitForSelector('[data-client-gump]');
  assert.ok(await page.locator('[data-client-gump]').count(), 'built-in client gump source catalogue rendered empty');
  await page.click('.modal-bg [data-close]');
  const gumpSources = await page.locator('#source option').evaluateAll((options) => options.map((option) => option.value));
  assert.ok(gumpSources.includes('@client/client-gumps.json'), 'bundled client gump JSON source missing');
  await page.selectOption('#source', 'config/server-gump-catalog.json');
  await page.waitForSelector('[data-open-server-gump-source], [data-layer-action="linked"]');
  await page.fill('#filter', 'server:commands-go:page');
  await page.waitForFunction(() => document.querySelectorAll('#records [data-record]').length === 1);
  await page.click('#records [data-record]');
  await page.waitForFunction(() => document.querySelector('[data-quick-path="definitionId"]')?.value === 'server:commands-go:page');
  if (await layerState() === 'default' && await page.locator('[data-create-gump-override]').count()) {
    await page.click('[data-create-gump-override]');
    assert.equal(await page.locator('[data-gump-control]').count(), 2);
    await layerAction('toggle').click();
    assert.equal(await page.locator('[data-gump-control]').count(), 0);
    await layerAction('toggle').click();
    assert.equal(await page.locator('[data-gump-control]').count(), 2);
    page.once('dialog', dialog => dialog.accept());
    await layerAction('remove').click();
    assert.equal(await layerState(), 'default');
    assert.equal(await page.locator('#dirty').innerText(), '');
  }
  await page.fill('#filter', '');
  await page.selectOption('#source', '@client/client-gumps.json');
  await page.waitForFunction(() => {
    const records = document.querySelector('#records');
    return document.querySelector('#source')?.value === '@client/client-gumps.json'
      && !records?.textContent?.includes('Loading records')
      && records?.querySelectorAll('[data-record]').length > 0;
  }, null, { timeout: 12_000 });
  assert.equal(await page.locator('[data-special-editor="client-gump"]').count(), 1, 'bundled client gump override editor missing');
  assert.ok(await page.locator('[data-open-client-gump-source]').count(), 'client gump source editor action missing');
  assert.ok(await page.locator('[data-add-client-control]').count(), 'client gump control override action missing');
  await page.fill('#filter', 'paperdoll-gump');
  await page.waitForFunction(() => document.querySelectorAll('#records [data-record]').length === 1);
  await page.click('#records [data-record]');
  await page.waitForSelector('[data-client-gump-stage] [data-gump-control]');
  await page.click('[data-layer][title^="window-title "]');
  const titleSize = page.locator('[data-prop="fontSize"]');
  const initialLayer = await layerState();
  if (initialLayer === 'paused') await layerAction('toggle').click();
  const previousSize = await titleSize.inputValue();
  const nextSize = previousSize === '20' ? '21' : '20';
  await titleSize.fill(nextSize);
  await titleSize.blur();
  assert.equal(await titleSize.inputValue(), nextSize);
  assert.ok(await page.locator('#dirty').innerText(), 'editing a local title must create a draft');
  if (initialLayer === 'default') {
    await page.click('#diff');
    const diff = await page.locator('.modal .diff').innerText();
    assert.match(diff, /client:paperdoll-gump\/override/);
    assert.doesNotMatch(diff, /client:npc-dialog-gump/);
    await page.click('.modal [data-close]');
    await page.click('#bulk');
    page.once('dialog', dialog => dialog.accept());
    await page.click('[data-batch="off"]');
    assert.equal(await layerState(), 'paused');
    assert.equal(await titleSize.inputValue(), previousSize);
    await page.click('#undo');
    await checkLayer(titleSize, nextSize, previousSize);
  } else {
    await page.click('#undo');
    assert.equal(await titleSize.inputValue(), previousSize);
    if (initialLayer === 'paused') await page.click('#undo');
  }
  assert.equal(await page.locator('#dirty').innerText(), '', 'undo must restore the local definition');
  // Labels are authored content; the stable definition/source identifier
  // continues to locate the conversation gump when its display name changes.
  await page.fill('#filter', 'npc-dialog');
  await page.waitForFunction(() => document.querySelectorAll('#records [data-record]').length === 1);
  await page.click('#records [data-record]');
  await page.waitForFunction(() => document.querySelector('[data-quick-path="source"]')?.value === 'npc-dialog-gump.js');
  const clientDefinitions = await (await page.request.get(`${base}/api/studio/client-gump-definitions`)).json();
  const npcDefinition = clientDefinitions.data.find((entry) => entry.definitionId === 'client:npc-dialog-gump');
  assert.ok(npcDefinition, 'NPC conversation definition is missing');
  assert.equal(await page.locator('.client-control-override').count(), npcDefinition.controlOverrides.length,
    'NPC dialog authored control overrides differ from the editor');
  assert.equal(await page.locator('[data-quick-path="source"]').inputValue(), 'npc-dialog-gump.js');
  const clientGumpLayout = await page.evaluate(() => ({
    overflow: document.documentElement.scrollWidth - innerWidth,
    inspectorColumns: window.getComputedStyle(
      document.querySelector('.gump-inspector .gump-control-fields') ?? document.body,
    ).gridTemplateColumns,
  }));
  assert.ok(clientGumpLayout.overflow <= 2, `client gump editor horizontal overflow ${clientGumpLayout.overflow}px`);
  await auditAccessibility('studio:domain-switching');
  await page.goto(`${base}/data-editor`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#file-tree');
  await page.waitForTimeout(100);
  assert.equal(await page.locator('#btn-save').count(), 1, 'data editor save workflow missing');
  await auditAccessibility('editor:data-tree');
  await page.goto(`${base}/editor`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#cv');
  await page.waitForFunction(() => document.querySelector('#map-perf')?.textContent?.includes('ms'), null, { timeout: 12_000 });
  const editor = await page.evaluate(() => ({
    canvas: !!document.querySelector('#cv'),
    palette: !!document.querySelector('#palette'),
    spawnerButton: !!document.querySelector('#add-spawner'),
    layers: document.querySelectorAll('[data-opacity]').length,
    regions: !!document.querySelector('#show-regions'),
    paletteMemory: !!document.querySelector('#palette-memory'),
    hueVariants: document.querySelectorAll('#brush-hue-preset option').length,
    patchIo: !!document.querySelector('#patch-file'),
    selectionTool: !!document.querySelector('[data-tool="select"]'),
    pathTool: !!document.querySelector('[data-tool="path"]'),
    prefabTool: !!document.querySelector('[data-tool="placePrefab"]'),
    multiTool: !!document.querySelector('[data-tool="placeMulti"]'),
    floorSlice: !!document.querySelector('#z-slice-enabled') && !!document.querySelector('#z-slice-center'),
    selectionProperties: [...document.querySelectorAll('.selection-actions button')].some((button) => button.textContent.includes('Properties')),
    workerMetrics: document.querySelector('#map-perf')?.textContent ?? '',
    overflow: document.documentElement.scrollWidth - innerWidth,
  }));
  assert.equal(editor.canvas, true);
  assert.equal(editor.palette, true);
  assert.equal(editor.layers, 7, 'iso editor does not expose all map layer opacities');
  assert.equal(editor.regions, true);
  assert.equal(editor.paletteMemory, true);
  assert.ok(editor.hueVariants >= 8, 'iso editor hue variants are missing');
  assert.equal(editor.patchIo, true);
  assert.equal(editor.selectionTool, true);
  assert.equal(editor.pathTool, true);
  assert.equal(editor.prefabTool, true);
  assert.equal(editor.multiTool, true);
  assert.equal(editor.floorSlice, true, 'iso editor floor slicing is missing');
  assert.equal(editor.selectionProperties, true, 'iso editor selection property tools are missing');
  assert.match(editor.workerMetrics, /ms/, 'iso editor worker timing is missing');
  assert.ok(editor.overflow <= 2, `iso editor horizontal overflow ${editor.overflow}px`);
  const history = await page.evaluate(() => {
    ed.pendingAdds = [];
    ed.undoStack = []; ed.redoStack = [];
    ed.recordHistory();
    ed.pendingAdds.push({ _id: 1, x: 10, y: 20, z: 0, itemId: 1, hue: 0 });
    ed.undoPending();
    const afterUndo = ed.pendingAdds.length;
    ed.redoPending();
    return { afterUndo, afterRedo: ed.pendingAdds.length };
  });
  assert.deepEqual(history, { afterUndo: 0, afterRedo: 1 });
  const prefabTransform = await page.evaluate(() => {
    ed.pendingAdds = []; ed.undoStack = []; ed.redoStack = [];
    ed.activePrefab = { name: 'non-square', sizeX: 3, sizeY: 2, rotation: 1, mirror: false,
      tiles: [{ dx: 0, dy: 0, dz: 0, itemId: 1, hue: 0 }, { dx: 2, dy: 1, dz: 2, itemId: 2, hue: 0 }] };
    ed.queuePrefabAt({ x: 100, y: 200, z: 5 });
    return ed.pendingAdds.map(({ x, y, z, itemId }) => ({ x, y, z, itemId }));
  });
  assert.deepEqual(prefabTransform, [
    { x: 101, y: 200, z: 5, itemId: 1 },
    { x: 100, y: 202, z: 7, itemId: 2 },
  ], 'non-square prefab 90-degree transform is inconsistent');
  const floorEditing = await page.evaluate(() => {
    ed.pendingAdds = [{ _id: 1, x: 10, y: 10, z: 0, itemId: 1, hue: 0 },
      { _id: 2, x: 10, y: 10, z: 20, itemId: 2, hue: 0 }];
    ed.pendingRemoves = new Set(); ed.undoStack = []; ed.redoStack = [];
    ed.rectStart = { x: 10, y: 10 }; ed.rectEnd = { x: 10, y: 10 };
    ed.zSliceEnabled = true; ed.zSliceCenter = 20; ed.zSliceRange = 0;
    const visibleBefore = ed.selectionItems().map((item) => item.z);
    ed.adjustSelectionElevation(1);
    const elevations = ed.pendingAdds.map((item) => item.z);
    const placementZ = ed.placementZAtWorld(10, 10);
    ed.pendingAdds = []; ed.undoStack = []; ed.redoStack = [];
    for (let index = 0; index < 40; index++) {
      ed.pendingAdds.push({ _id: index, x: index, y: 0, z: 0, itemId: 1, hue: 0 });
      ed.recordHistory();
    }
    return { visibleBefore, elevations, placementZ, historySize: ed.undoStack.length,
      historyCost: ed.undoStack.reduce((sum, row) => sum + row._cost, 0) };
  });
  assert.deepEqual(floorEditing.visibleBefore, [20]);
  assert.deepEqual(floorEditing.elevations, [0, 21]);
  assert.equal(floorEditing.placementZ, 20);
  assert.ok(floorEditing.historySize <= 24, `iso history gesture budget exceeded: ${floorEditing.historySize}`);
  assert.ok(floorEditing.historyCost <= 100_000, `iso history operation budget exceeded: ${floorEditing.historyCost}`);
  await auditAccessibility('editor:iso');
  await page.setViewportSize({ width: 1024, height: 768 });
  await page.waitForTimeout(100);
  const tabletOverflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  assert.ok(tabletOverflow <= 2, `iso editor tablet overflow ${tabletOverflow}px`);
  const limited = await browser.newContext({ viewport: { width: 375, height: 800 } });
  const viewer = await limited.newPage();
  const requests = [];
  viewer.on('request', request => requests.push(new URL(request.url()).pathname));
  viewer.on('pageerror', error => pageErrors.push(String(error)));
  const login = await viewer.request.post(base + '/api/auth/login', { data: { username: 'helper', password: 'audit-secret' } });
  assert.ok(login.ok());
  await viewer.goto(base + '/#npcstudio');
  await viewer.waitForSelector('#shard-overview');
  assert.equal(requests.includes('/npc-studio'), false, 'restricted bookmark fetched an inaccessible editor');
  assert.equal(await viewer.locator('[data-tab=npcstudio]').isVisible(), false);
  await viewer.click('#admin-command-search');
  await viewer.locator('.admin-palette input').fill('npc studio');
  assert.equal(await viewer.locator('[data-command="content:npcstudio"]').count(), 0);
  await viewer.keyboard.press('Escape');
  assert.equal(await viewer.locator('#admin-sections option[value=world], #admin-sections option[value=accounts]').count(), 0);
  assert.equal(await viewer.locator('#tabs details:has([data-tab=world])').getAttribute('hidden'), '');
  await openSection('characters', viewer);
  await viewer.click('[data-kind=all]');
  await viewer.waitForSelector('#mobiles-table [role=cell]');
  assert.equal(await viewer.locator('#mobiles-table button[onclick^=tpMyselfHere]:visible').count(), 0);
  await openSection('operations', viewer);
  await viewer.waitForSelector('#ops-panel-runtime[data-updated]');
  assert.equal(await viewer.locator('#ops-profiler button[onclick^=opsCpuProfile]:visible').count(), 0);
  await limited.close();
  assert.deepEqual(pageErrors, [], `admin page errors: ${pageErrors.join('\n')}`);
  assert.deepEqual(consoleErrors, [], `admin console errors: ${consoleErrors.join('\n')}`);
  assert.deepEqual(serverErrors, [], `admin HTTP 5xx responses: ${serverErrors.join('\n')}`);
} catch (error) {
  console.error('[audit:admin-browser-e2e] diagnostics', JSON.stringify({
    pageErrors, consoleErrors, serverErrors,
    workbenches: await Promise.all(page.frames().map(async (frame) => ({
      url: frame.url(), text: (await frame.locator('body').innerText().catch(() => '')).slice(-3000),
    }))),
  }, null, 2));
  throw error;
} finally {
  await context.close();
  await browser.close();
  await new Promise((ok) => server.close(ok));
  rmSync(saveDir, { recursive: true, force: true });
}

console.log('[audit:admin-browser-e2e] ok tabs=15 editors=studio,assets,data-tree,iso a11y=clean');
process.exit(0);
