// Run node tools/audit/puzzle-report.mjs first.
import assert from 'node:assert/strict';
import { chromium } from '../../apps/client/node_modules/playwright/index.mjs';
const browser=await chromium.launch({channel:process.env.BROWSER_CHANNEL || 'msedge',timeout:60000});
try {
  const page=await browser.newPage({viewport:{width:1440,height:940}});
  const errors=[];
  page.on('pageerror',err=>errors.push(err.message));
  page.on('request',req=>{if(/^https?:/.test(req.url())) errors.push(req.url());});
  await page.goto(new URL('../../artifacts/puzzle-trails/Szlaki.html',import.meta.url).href,{timeout:60000});
  await page.screenshot({path:'artifacts/puzzle-trails/report.png',timeout:60000});
  assert.equal(await page.locator('#probes tr').count(),4);
  assert.equal(await page.locator('#counts tr').count(),11);
  assert.doesNotMatch(await page.locator('#audit').textContent(),/undefined|NaN/);
  const tiles=page.locator('#board button');
  assert.deepEqual(errors,[]);
  assert.equal(await tiles.count(),9);
  await page.locator('#hint').click();
  assert.equal(await page.locator('.tip').count(),1);
  await tiles.first().click();
  await page.locator('#undo').click();
  assert.match(await page.locator('#counter').innerText(),/0$/);
  for (const [i,moves] of [[0,4,8],[7,4,1,0,3,4,7,8],[1,3,2,7,7]].entries()) {
    await page.locator('#tabs button').nth(i).click();
    for(const n of moves) await tiles.nth(n).click();
    assert.match(await page.locator('#feedback').innerText(),i===2?/Załoga/:/Gotowe/);
  }
  await page.locator('#reset').click();
  assert.equal(await page.locator('#feedback').innerText(),'');
  assert.equal(await page.locator('#gallery img').count(),18);
  assert(await page.locator('#gallery img').evaluateAll(imgs=>imgs.every(i=>i.naturalWidth>0)));
  await page.locator('#gallery button').first().click();
  assert(await page.locator('dialog').isVisible());
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('#records details').count(),154);
  assert.doesNotMatch(await page.locator('#records').textContent(),/undefined|NaN/);
  for (const [type,count] of Object.entries({story:27,parcel:27,gather:60,hunt:40})) {
    await page.locator('#filter').selectOption(type);
    assert.equal(await page.locator('#records details').count(),count);
  }
  await page.locator('#filter').selectOption('');
  await page.locator('#query').fill('BrilliantAmber');
  assert(await page.locator('#records details').count()>0);
  await page.locator('#query').fill('');
  await page.setViewportSize({width:360,height:800});
  await page.locator('details').evaluateAll(nodes=>nodes.forEach(n=>{n.open=true;}));
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),360);
  assert.deepEqual(errors,[]);
  console.log('Offline report OK · three boards, hints, undo, reset, gallery, phone, no network');
} finally { await browser.close(); }
