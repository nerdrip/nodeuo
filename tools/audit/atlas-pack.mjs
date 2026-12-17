import assert from 'node:assert/strict';

// Called only with the disposable GM Land session created by enhanced-2d-browser.
export async function atlasAndPack({ page, shot, report }) {
  const panel = page.locator('.uo-field');
  const press = name => panel.getByRole('button', { name, exact: true }).click();
  const ledger = page.locator('.uo-atlas-ledger');
  const mapButton = async label => {
    const point = await page.evaluate(label => {
      const map = window.__uo.gc.scene._ui.gumps.find(g => g.type === 'worldmap');
      const control = map.children.find(c => c._captionText === label);
      if (!control) throw Error('Map action missing: ' + label);
      const { x, y } = control.node.toGlobal({ x: control.width / 2, y: control.height / 2 });
      return { x, y };
    }, label);
    await page.mouse.click(point.x, point.y);
  };
  const submit = async name => {
    await ledger.getByRole('button', { name, exact: true }).click();
    await page.waitForFunction(() => {
      const element = document.querySelector('.uo-atlas-ledger');
      return !element?.open || element.querySelector('output').textContent;
    }, null, { timeout: 8000 });
    if (await ledger.isVisible()) throw Error(await ledger.locator('output').innerText());
  };
  await page.keyboard.press('Alt+Shift+Digit2');
  await press('Outfits');
  await panel.getByLabel('Outfit name').fill('Minoc expedition');
  await press('Save current');
  await panel.getByText('Minoc expedition').waitFor();
  await press('Pack');
  await press('Open bag');
  await panel.locator('.field-table').getByText('dagger', { exact: true }).click();
  await press('☆ Save');
  await panel.getByLabel('Order by').selectOption('slot');
  await press('Sets');
  assert(await panel.locator('.field-item[data-outfit]').count() > 0);
  await press('All');
  await panel.locator('.field-table').getByText('★  dagger', { exact: true }).click();
  await page.mouse.move(2, 2);
  await page.waitForTimeout(1200);
  await shot('pack');
  await press('Try on');
  await page.locator('.uo-fit[open]').waitFor();
  await page.locator('.uo-fit .fit-desc').getByText('dagger', { exact: true }).waitFor();
  await page.waitForTimeout(600);
  await shot('fitting');
  await page.locator('.uo-fit [data-close]').click();
  console.log('Pack and fitting room verified');
  await page.evaluate(async () => {
    const { buildUnicodeSpeech } = await import('/src/net/outgoing.js');
    window.__uo.net.send(buildUnicodeSpeech('[map'));
  });
  const serial = await (await page.waitForFunction(() =>
    window.__uo.gc.scene._ui.gumps.find(g => g.type === 'map-pins')?._itemSerial)).jsonValue();
  await page.evaluate(async () => {
    const ui = window.__uo.gc.scene._ui;
    for (const g of [...ui.gumps]) if (['container', 'map-pins'].includes(g.type)) ui.removeGump(g);
    const { bus } = await import('/src/core/event-bus.js');
    bus.emit('macro:gump', { kind: 'worldmap' });
  });
  await page.waitForFunction(() => window.__uo.gc.scene._ui.gumps.find(g => g.type === 'worldmap')?._facetReady);
  const coords = await page.evaluate(() => {
    const g = window.__uo.gc.scene._ui.gumps.find(g => g.type === 'worldmap');
    const { x, y } = g.node.toGlobal({ x: 310, y: 228 });
    return { x, y, scale: g.node.worldTransform.a };
  });
  const at = (x, y) => [coords.x + x * coords.scale, coords.y + y * coords.scale];
  await mapButton('Draw ink');
  await page.mouse.move(...at(19, -36));
  await page.mouse.down();
  for (let i = 1; i <= 23; i++) {
    await page.mouse.move(...at(46 - 27 * Math.cos(i * 0.3), -36 - 20 * Math.sin(i * 0.3)));
    await page.waitForTimeout(35);
  }
  await page.mouse.up();
  await mapButton('Finish ink');
  await mapButton('Start route');
  for (const point of [[-50, 37], [-41, 12], [-18, 2], [12, -1], [41, -32]]) {
    await page.mouse.click(...at(...point));
  }
  await mapButton('Save route');
  await page.mouse.click(...at(41, -32), { button: 'right' });
  await ledger.getByLabel('Place name').fill('North iron seam');
  await ledger.getByLabel('Symbol').selectOption('ore');
  await shot('marker');
  await submit('Save marker');
  await mapButton('Share path');
  await ledger.getByLabel('Title').fill('Dawn patrol');
  await ledger.getByLabel('Path', { exact: true }).selectOption('ink');
  await ledger.getByLabel('Visible to').selectOption('personal');
  await submit('Share');
  await page.waitForFunction(() => window.__uo.world.worldAnnotations?.annotations.some(p => p.label === 'Dawn patrol'));
  await page.mouse.move(...at(41, -32));
  await page.waitForTimeout(400);
  await shot('atlas');
  await mapButton('Copy chart');
  await ledger.getByLabel('Title').fill('Minoc prospectors');
  await shot('paper');
  await submit('Inscribe');
  await page.evaluate(async serial => {
    const { bus } = await import('/src/core/event-bus.js');
    bus.emit('item:use', { serial });
  }, serial);
  await page.waitForFunction(() => window.__uo.gc.scene._ui.gumps.find(g => g.type === 'worldmap')?._chart);
  const chart = await page.evaluate(() => window.__uo.gc.scene._ui.gumps.find(g => g.type === 'worldmap')._chart);
  report.chart = { title: chart.label, pins: chart.pins.length, waypoints: chart.route.length, strokes: chart.strokes.length };
  assert.deepEqual(report.chart, { title: 'Minoc prospectors', pins: 1, waypoints: 5, strokes: 1 });
  await page.mouse.move(...at(41, -32));
  await page.waitForTimeout(350);
  await shot('chart');
}
