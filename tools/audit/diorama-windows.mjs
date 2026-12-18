import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';

async function monitorWindows(page) {
  return page.evaluate(async () => {
    const { bus } = await import('/src/core/event-bus.js');
    const { clientPerfStats: stats } = await import('/src/core/game-controller.js');
    const { CLIENT_PERF_BUDGETS, collectClientBudgetSnapshot } = await import('/src/shared/perf-budget.js');
    const { gc } = window.__uo;
    const { _ui, _hud, _hudBody } = gc.scene;
    const expand = !_hud.hidden && _hudBody.hidden;
    if (expand) _hud.querySelector('button').click();
    const snapshot = () => ({
      windows: _ui.gumps.map(g => g.type).sort(),
      tickWindows: _ui.tickGumps.map(g => g.type).sort(),
      subscriptions: Object.fromEntries([...bus._subs].filter(([, set]) => set.size).map(([k, set]) => [k, set.size])),
      hosts: document.querySelectorAll('.d-window-hit,.d-window-host').length,
    });
    const samples = { 'buy-shop': [], container: [], paperdoll: [] };
    // Sample after Pixi's low-priority render. The covered view submits only
    // window pixels, so report its render cost separately from the CPU tick.
    let previous;
    const sample = () => {
      if (!gc.scene.viewOverlay?.active || !gc.scene.opaqueView?.isConnected) return;
      const current = document.querySelector('.d-window-hit');
      const type = current?.dataset.window;
      if (!Object.hasOwn(samples, type)) return;
      const { uiTickMs } = collectClientBudgetSnapshot({ clientPerfStats: stats });
      samples[type].push({
        first: current !== previous, uiTickMs, hudMs: stats.uiHudMs, windowsMs: stats.uiWindowsMs,
        renderMs: stats.renderMs, clientTickMs: stats.tickMs,
      });
      previous = current;
    };
    gc.app.ticker.add(sample, null, -100);
    window.windowAudit = {
      samples, snapshot,
      stop() {
        gc.app.ticker.remove(sample, null);
        if (expand) _hud.querySelector('button').click();
      },
    };
    return { baseline: snapshot(), budgetMs: CLIENT_PERF_BUDGETS.uiTickMs, hud: !_hud.hidden && !_hudBody.hidden };
  });
}

function summarize(samples, budgetMs) {
  const result = {};
  for (const [type, rows] of Object.entries(samples)) {
    for (const r of rows) assert.equal(r.uiTickMs, r.windowsMs + r.hudMs);
    const p95 = (key, values = rows) => {
      const sorted = values.map(r => r[key]).sort((a, b) => a - b);
      return +sorted[Math.ceil(sorted.length * 0.95) - 1].toFixed(3);
    };
    const first = rows.filter(r => r.first);
    result[type] = {
      frames: rows.length, openings: first.length, uiP95Ms: p95('uiTickMs'), hudP95Ms: p95('hudMs'),
      windowsP95Ms: p95('windowsMs'), clientTickP95Ms: p95('clientTickMs'), overlayRenderP95Ms: p95('renderMs'),
      firstRenderP95Ms: p95('renderMs', first), subsequentRenderP95Ms: p95('renderMs', rows.filter(r => !r.first)),
      overBudget: rows.filter(r => r.uiTickMs > budgetMs).length,
    };
  }
  return result;
}

// Run with node tools/audit/diorama-browser.mjs --windows [--originals].
// The disposable shard owns inventory, prices and transactions throughout.
export async function checkWindows({ page, visit, face, frame, close, originals, out }) {
  const shot = (file) => frame('windows-' + (originals ? 'originals-' : 'classic-') + file);
  const key = (name) => page.keyboard.press(name);
  const view = page.locator('.uo-diorama');
  const zone = (type) => page.locator(`.d-window-hit[data-window="${type}"]:visible`);
  const wait = (type) => zone(type).waitFor();
  const dismiss = async (type) => {
    await key('Escape');
    await zone(type).waitFor({ state: 'hidden' });
    assert.equal(await view.count(), 1);
  };
  const point = async (type, x, y) => {
    const box = await zone(type).boundingBox();
    assert.ok(box, 'Missing ' + type);
    const scale = await page.evaluate((type) => {
      const { _ui } = window.__uo.gc.scene;
      return _ui.scale * (_ui.gumps.find((g) => g.type === type).contentScale || 1);
    }, type);
    return [box.x + x * scale, box.y + y * scale];
  };
  const click = async (type, x, y) => page.mouse.click(...(await point(type, x, y)));
  const drag = async (from, to) => {
    await page.mouse.move(...from);
    await page.mouse.down();
    await page.mouse.move(...to, { steps: 6 });
    await page.mouse.up();
  };
  const amount = async (itemId) =>
    page.evaluate((itemId) => {
      const { player, items } = window.__uo.world;
      const pack = player.equipment.get(21).serial;
      let total = 0;
      for (const item of items.values())
        if (item.parent === pack && item.itemId === itemId) total += item.amount || 1;
      return total;
    }, itemId);

  await visit('market', '[fps');
  page.setDefaultTimeout(11000);
  await face(0);
  await key('p');
  await wait('paperdoll');
  await click('paperdoll', 347, 27);
  const portrait = () =>
    page.evaluate(() => {
      const g = window.__uo.gc.scene._ui.gumps.find((g) => g.type === 'paperdoll');
      const p = g?._portrait;
      return p && !p.frame ? p.angle : null;
    });
  await page.waitForFunction(() =>
    window.__uo.gc.scene._ui.gumps.some((g) => g._portrait?.model && !g._portrait.frame),
  );
  const front = await portrait();
  await shot('outfit');
  await drag(await point('paperdoll', 166, 179), await point('paperdoll', 249, 179));
  await shot('turn');
  assert.ok(Math.abs((await portrait()) - front) > 1, 'Expected a different angle');
  await click('paperdoll', 277, 27); // Explicit 2D tab alongside Art and 3D.
  assert.equal(await portrait(), null);
  await dismiss('paperdoll');

  await key('z');
  await wait('actionbar');
  await click('actionbar', 512, 14);
  const barState = (slot = 0) =>
    page.evaluate((index) => {
      const bar = window.__uo.gc.scene._ui.gumps.find((g) => g.type === 'actionbar');
      return { name: bar._pageLabel._cachedText, action: bar._slots[index].action };
    }, slot);
  assert.equal((await barState()).name, 'Set 2 / 5');
  await key('b');
  await wait('container');
  const width = await page.evaluate(
    () => window.__uo.gc.scene._ui.gumps.find((g) => g.type === 'container').width,
  );
  await click('container', width - 29, 15);
  await page.waitForFunction(() => window.__uo.gc.scene._ui.gumps.some((g) => g._listPanel?._rows.length));
  const first = await page.evaluate(
    () => window.__uo.gc.scene._ui.gumps.find((g) => g._listPanel)._listPanel._rows[0].item.serial,
  );
  await page.keyboard.down('Alt');
  try {
    await drag(await point('container', 62, 97), await point('actionbar', 32, 49));
  } finally {
    await page.keyboard.up('Alt');
  }
  const { action } = await barState();
  assert.equal(action?.type, 'item');
  assert.equal(action.id, first);
  await shot('inventory');
  await click('container', 61, 58);
  await page.keyboard.type('zznoitem');
  assert.equal(
    await page.evaluate(
      () => window.__uo.gc.scene._ui.gumps.find((g) => g._listPanel)._listPanel.items.length,
    ),
    0,
  );
  await click('container', 260, 25);
  await page.waitForFunction(() =>
    window.__uo.gc.scene._ui.gumps.some((g) => g.type === 'container' && !g._listPanel),
  );
  await dismiss('container');
  await key('Tab');
  await page.locator('.d-kit [data-window="macros"]').click();
  await wait('macros');
  await drag(await point('macros', 76, 59), await point('actionbar', 84, 49));
  assert.equal((await barState(1)).action?.type, 'macro');
  await dismiss('macros');
  await key('2');
  await wait('paperdoll');
  await dismiss('paperdoll');
  await key('k');
  await wait('skills-advanced');
  await page.waitForFunction(() =>
    window.__uo.gc.scene._ui.gumps
      .find((g) => g.type === 'skills-advanced')
      ?._rowPool.some((r) => r.skill?.usable),
  );
  const skill = await page.evaluate(() => {
    const g = window.__uo.gc.scene._ui.gumps.find((g) => g.type === 'skills-advanced');
    const row = g._rowPool.find((r) => r.skill.usable);
    return { id: row.skill.id + 1, y: g._scroll.y + row.y - g._scroll.scrollY + row.height / 2 };
  });
  await drag(await point('skills-advanced', 115, skill.y), await point('actionbar', 136, 49));
  const assigned = (await barState(2)).action;
  assert.equal(assigned?.type, 'skill');
  assert.equal(assigned.id, skill.id);
  await shot('skills');
  await dismiss('skills-advanced');
  await dismiss('actionbar');
  await key('z');
  await wait('actionbar');
  assert.deepEqual((await barState()).action, action);
  await key('z');
  await zone('actionbar').waitFor({ state: 'hidden' });

  // Market residents leave their stalls on errands. Ida runs the same
  // provisioner shop from a fixed station throughout the repeated checks.
  await view.locator('[data-chat]').click();
  const chat = view.locator('.uo-chat-input');
  await chat.fill('[gmland britain');
  await chat.press('Enter');
  await view.locator('canvas').waitFor();
  await page.locator('.uo-diorama[data-origin="1,1418,1626"][data-ready=true]').waitFor();
  const vendor = await (await page.waitForFunction(() =>
    [...window.__uo.world.mobiles.values()].find(m => m.x === 1419 && m.y === 1625)?.serial,
  )).jsonValue();
  await face(45, 57);
  await page.locator('.uo-diorama[data-aim="' + vendor + '"]').waitFor();
  const shop = async (sell) => {
    await page.mouse.click(720, 470, { button: 'right' });
    await wait('popup-menu');
    const { row, serial } = await page.evaluate(
      (id) => {
        const menu = window.__uo.gc.scene._ui.gumps.find((g) => g.type === 'popup-menu');
        const row = menu._rows[menu.entries.findIndex((e) => e.responseId === id)];
        return { row: row && row.y + row.height / 2, serial: menu.serial };
      },
      sell ? 11 : 10,
    );
    assert.equal(serial, vendor);
    assert.ok(row, 'Missing merchant choice');
    await click('popup-menu', 44, row);
    await wait(sell ? 'sell-shop' : 'buy-shop');
  };
  await shop(false);
  const id = await page.evaluate(() => {
    const stock = window.__uo.gc.scene._ui.gumps.find((g) => g.type === 'buy-shop')._stockRows;
    return stock[0].line.itemId;
  });
  const before = await amount(id);
  await click('buy-shop', 122, 114);
  await shot('buy');
  await click('buy-shop', 365, 248);
  const waitChange = async (target) =>
    page.waitForFunction(
      ({ id, target }) => {
        const { player, items } = window.__uo.world;
        const pack = player.equipment.get(21).serial;
        let count = 0;
        for (const item of items.values())
          if (item.parent === pack && item.itemId === id) count += item.amount || 1;
        return count === target;
      },
      { id, target },
    );
  await waitChange(before + 1);
  if (await zone('buy-shop').count()) await dismiss('buy-shop');
  await shop(true);
  const label = await page.evaluate((id) => {
    const stock = window.__uo.gc.scene._ui.gumps.find((g) => g.type === 'sell-shop').items;
    const product = stock.find((t) => t.itemId === id);
    return product?.description || product?.name;
  }, id);
  assert.ok(label, 'Merchant did not offer to buy back the item');
  await click('sell-shop', 97, 13);
  await page.keyboard.type(label);
  await click('sell-shop', 122, 114);
  await shot('sell');
  const previous = await amount(0xeed);
  await click('sell-shop', 365, 248);
  await waitChange(before);
  assert.ok((await amount(0xeed)) > previous, 'No payment received');
  if (await zone('sell-shop').count()) await dismiss('sell-shop');

  const { baseline, hud, budgetMs } = await monitorWindows(page);
  const cycle = async (type, index) => {
    const count = await page.evaluate(type => window.windowAudit.samples[type].length, type);
    await page.waitForFunction(({ type, count }) => window.windowAudit.samples[type].length >= count + 3, { type, count });
    await dismiss(type);
    const restored = await page.evaluate(() => window.windowAudit.snapshot());
    assert.deepEqual(restored, baseline, type + ' did not restore the UI at cycle ' + (index + 1));
  };
  for (let i = 0; i < 30; i++) {
    await shop(false);
    await cycle('buy-shop', i);
    if (i >= 20) continue;
    await key('b');
    await wait('container');
    await cycle('container', i);
    await key('p');
    await wait('paperdoll');
    await cycle('paperdoll', i);
  }
  const samples = await page.evaluate(() => {
    const audit = window.windowAudit;
    audit.stop();
    delete window.windowAudit;
    return audit.samples;
  });
  assert.equal(baseline.hosts, 0);
  const report = { budgetMs, hud, cycles: { 'buy-shop': 30, container: 20, paperdoll: 20 },
    windows: baseline.windows.length, tickWindows: baseline.tickWindows.length,
    subscriptions: Object.values(baseline.subscriptions).reduce((sum, n) => sum + n, 0),
    restored: true, costs: summarize(samples, budgetMs) };
  console.log('Window profile', JSON.stringify(report));
  await writeFile(path.join(out, originals ? 'windows-originals.json' : 'windows-classic.json'), JSON.stringify(report, null, 2) + '\n');
  for (const [type, costs] of Object.entries(report.costs)) {
    assert.equal(costs.openings, report.cycles[type]);
    assert.ok(costs.uiP95Ms <= budgetMs, type + ' UI tick exceeded budget');
  }
  assert.equal(
    await page.evaluate(
      () =>
        window.__uo.gc.scene._ui
          .recentlyClosedGumps()
          .filter((g) => g.type === 'buy-shop' || g.type === 'sell-shop').length,
    ),
    0,
    'Saved an expired trade',
  );
  await view.locator('[data-chat]').click();
  await chat.fill('[gmland');
  await chat.press('Enter');
  await page.waitForFunction(() => window.__uo.gc.scene._ui.gumps.some((g) => g.isServerLayout));
  await shot('gump');
  await click('generic', 37, 143);
  await page.waitForFunction(() =>
    window.__uo.gc.scene._ui.gumps.some((g) => g.isServerLayout && g.children.some((c) => c.entryId != null)),
  );
  await wait('generic');
  await click('generic', 222, 143);
  await page.keyboard.type('dragon');
  const search = await page.evaluate(() => {
    const ui = window.__uo.gc.scene._ui;
    return { text: ui.focused?.value, id: ui.gumps.find((g) => g.isServerLayout).localSerial };
  });
  assert.equal(search.text, 'dragon');
  await key('Tab');
  assert.equal(await page.evaluate(() => window.__uo.gc.scene._ui.focused?.buttonId), 60);
  assert.equal(await page.locator('.d-kit:visible').count(), 0, 'Tab leaked to the camera');
  await key('Enter');
  await page.waitForFunction(
    (id) =>
      window.__uo.gc.scene._ui.gumps.some(
        (g) => g.isServerLayout && g.localSerial !== id && g.children.some((c) => c.value === 'dragon'),
      ),
    search.id,
  );
  await shot('search');
  await key('Escape');
  await page.locator('.d-window-hit').waitFor({ state: 'detached' });
  await close();
  assert.equal(await page.locator('.d-window-layer,.d-window-host').count(), 0);
  console.log(
    'Equipped portrait, quickbar, inventory, trade, 30 shop and 20 bag and paperdoll cycles, server search passed.',
  );
}
