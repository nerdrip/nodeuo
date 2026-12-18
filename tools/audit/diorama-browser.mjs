// Exercise the live scene through an isolated town and a one-time GM ticket.
// Run with node tools/audit/diorama-browser.mjs from the repository root.
// Add --controls for keyboard/chat checks and/or --passage for Ctrl+wheel.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, rm } from 'node:fs/promises';
import path from 'node:path';
import { chromium, firefox } from '../../apps/client/node_modules/playwright/index.mjs';
import { createServer } from '../../apps/client/node_modules/vite/dist/node/index.js';
import { LabSupervisor } from '../../apps/server/src/lab/supervisor.js';
import { center, zoneFor } from '../../apps/server/src/lab/green-acres.js';
import { climates } from '../../apps/server/src/lab/climates.js';

const repo = path.resolve(import.meta.dirname, '../..');
const root = path.join(repo, 'apps/client');
const label = process.argv.includes('--label') ? process.argv[process.argv.indexOf('--label') + 1] : '';
if (label !== '') assert.match(label, /^[a-z0-9][a-z0-9_-]{0,63}$/i, 'Missing or invalid audit label');
const out = path.join(repo, 'artifacts/diorama', label);
const lab = new LabSupervisor({
  scriptsDir: path.join(repo, 'apps/scripts/src'),
  saveDir: path.join(repo, 'artifacts', randomUUID()),
});
let browser, vite, page;
const play = process.argv.includes('--play');
const profile = process.argv.includes('--profile');
const trammel = process.argv.includes('--trammel');
const props = process.argv.includes('--props');
const passage = process.argv.includes('--passage');
const controls = process.argv.includes('--controls');
const adventure = process.argv.includes('--adventure');
const endurance = process.argv.includes('--endurance');
const originals = process.argv.includes('--originals');
const hair = process.argv.includes('--hair-portraits') ? await import('./hair-portraits.mjs') : null;

// Drive the disposable shard's clock and UO weather packets, including
// the negotiated timeline used for sunset. No local scene overrides.
async function setClimate(name) {
  const [hour, weather] = {
    Day: [12, 254],
    Night: [0, 254],
    Sunset: [19, 254],
    Rain: [12, 0],
    Storm: [12, 1],
    Snow: [12, 2],
    'Gathering storm': [12, 3],
  }[name];
  const intensity = weather === 254 ? 0 : 65;
  await lab.request('climate', { hour, weather, intensity });
  await page.waitForFunction(
    ({ hour, weather, intensity }) => {
      const { world } = window.__uo;
      const view = document.querySelector('.uo-diorama');
      return (
        Math.floor(world.skyClock?.hour) === hour &&
        world.localWeather?.kind === weather &&
        world.localWeather.particles === intensity &&
        world.lightLevel >= 12 === (hour === 0) &&
        view?.classList.contains('night') === (hour === 0)
      );
    },
    { hour, weather, intensity },
    { timeout: 18000 },
  );
}

async function join(page, name = 'Alwen') {
  // Gecko changes the origin of redirected modules and blocks their workers.
  // Use the real sign-in origin there. Chromium can use an ephemeral port.
  if (!process.argv.includes('--firefox')) {
    await page.route('http://localhost:5173/**', (route) => {
      const url = new URL(route.request().url());
      url.host = '127.0.0.1:' + vite.httpServer.address().port;
      return route.continue({ url: url.href });
    });
  }
  // The public client must work with Classic alone even on a developer
  // machine with the optional artwork installed.
  if (!originals)
    await page.route('**/custom/nodeuo-originals/**', (route) => route.fulfill({ status: 404 }));
  await page.addInitScript(
    (set) => {
      if (location.origin === 'http://localhost:5173') {
        localStorage.setItem('uo.graphicsVersion', set);
        localStorage.setItem('uo.viewport.v2', JSON.stringify({ w: 1380, h: 720 }));
      }
    },
    originals ? 'originals' : 'classic',
  );
  const session = {
    token: randomUUID(),
    account: name === 'Alwen' ? 'diorama' : 'observer',
    source: 'account',
    created: Date.now(),
    freshUntil: Date.now() + 300_000,
  };
  const role =
    play ||
    trammel ||
    props ||
    endurance ||
    hair ||
    ['--edition', '--stride', '--house', '--field', '--fitting','--legends', '--runway', '--portraits', '--atelier-portraits'].some((opt) => process.argv.includes(opt))
      ? 'Admin'
      : 'GM';
  const { adminPort, ticket } = await lab.launch(session, () => role, 'game');
  await page
    .goto(`http://127.0.0.1:${adminPort}/login#gmLaunch=${ticket}`, { waitUntil: 'commit' })
    .catch(() => {
      throw Error('Temporary GM Land sign-in failed.');
    });
  await page.waitForFunction(() => location.origin === 'http://localhost:5173' && !location.hash);
  assert.equal(new URL(page.url()).searchParams.get('gmLand'), String(lab.ports.ws));
  await page.click('#cs-new');
  await page.fill('#cc-name', name);
  if (hair) await hair.styleHair(page);
  await page.click('#cc-next');
  await page.click('#cc-next');
  await page.click('#cc-finish');
  await page.waitForFunction(
    () => window.__uo?.world?.player?.serial && window.__uo.gc.scene?._ui,
    undefined,
    { timeout: 90000 },
  );
  const serial = await page.evaluate(() => window.__uo.world.player.serial);
  await lab.request('poll');
  assert.equal(lab.info.players.find((p) => p.serial === serial)?.role, role);
}
async function visit(zone, command = '[3d') {
  const climate = climates.find((c) => c.id === zone);
  const { x, y } = climate ? { x: center.x + climate.x, y: center.y + climate.y } : zoneFor(zone);
  await page.evaluate(async (id) => {
    const { buildUnicodeSpeech } = await import('/src/net/outgoing.js');
    window.__uo.net.send(buildUnicodeSpeech('[gmland ' + id));
  }, zone);
  // A teleport acknowledgement alone can precede both the world objects
  // and the static block workers. Wait for objects belonging to this zone.
  await page.waitForFunction(
    ({ x, y }) => {
      const { world, gc } = window.__uo;
      const tiles = gc.scene?._tiles;
      if (world.player?.x !== x || world.player?.y !== y || !tiles?.visuals?.has(((y >> 3) << 16) | (x >> 3)))
        return false;
      let near = 0;
      for (const item of world.items.values()) {
        if (
          Math.abs(item.x - x) <= 8 &&
          Math.abs(item.y - y) <= 8 &&
          tiles.items.has(item.serial) &&
          ++near >= 12
        )
          return true;
      }
      return false;
    },
    { x, y },
  );
  await page.waitForTimeout(1250);
  if (command) await openCamera(command);
}
async function openCamera(command) {
  const chat = page.locator('.uo-chat-input');
  await chat.fill(command);
  await chat.press('Enter');
  await page.locator('.uo-diorama canvas').first().waitFor();
  await page.waitForFunction(() => document.querySelector('.uo-diorama')?.dataset.ready);
  assert.equal(
    await page.locator('.uo-diorama').getAttribute('data-ready'),
    'true',
    await page.locator('.d-wait').textContent(),
  );
  assert.equal(
    await page.locator('.uo-diorama').getAttribute('data-threaded'),
    'true',
    'Terrain worker unavailable',
  );
  assert.equal(await page.locator('.uo-diorama').count(), 1, 'One diorama per open');
}
async function face(deg, tilt = 0) {
  const compass = page.locator('.d-heading b');
  const from = Number.parseFloat(await compass.textContent());
  const dx = ((((deg - from + 540) % 360) - 180) * Math.PI) / 180 / 0.005;
  await page.mouse.move(720, 460);
  await page.mouse.down();
  await page.mouse.move(720 + dx, 460 + tilt, { steps: 2 });
  await page.mouse.up();
  await page.waitForFunction(
    (target) => {
      const current = Number.parseFloat(document.querySelector('.d-heading b').textContent);
      return Math.abs(((target - current + 540) % 360) - 180) < 2;
    },
    deg,
    { timeout: 4000 },
  );
}
async function walkTown(serial) {
  await visit('gate', '[fps');
  await setClimate('Day');
  const view = page.locator('.uo-diorama');
  assert.equal(await view.getAttribute('data-mode'), 'eyes');
  const where = () => page.evaluate(() => [window.__uo.world.player.x, window.__uo.world.player.y]);
  const [x, y] = await where();
  const initial = await view.getAttribute('data-origin');
  await page.evaluate(() => {
    window.backgroundClicks = 0;
    document.addEventListener('mousedown', (e) => {
      if (e.target.closest?.('.uo-diorama')) window.backgroundClicks++;
    });
  });
  await page.mouse.click(648, 422, { button: 'right' });
  await page.keyboard.press('Alt+KeyD');
  await page.waitForTimeout(330);
  assert.equal(
    await page.evaluate(() => window.backgroundClicks),
    0,
    '3D clicks reached the isometric world',
  );
  assert.deepEqual(await where(), [x, y]);
  await face(0);
  await frame('court');
  await page.keyboard.press('KeyH');
  await face(315, -18);
  await frame('inn');
  await face(90, 18);
  await page.keyboard.down('w');
  try {
    await page.waitForFunction((x) => window.__uo.world.player.x >= x, x + 5, { timeout: 8500 });
  } finally {
    await page.keyboard.up('w');
  }
  await page.waitForFunction((old) => document.querySelector('.uo-diorama').dataset.origin !== old, initial);
  await page.waitForTimeout(500);
  const pos = await where();
  await lab.request('poll');
  const server = lab.info.players.find((p) => p.serial === serial);
  assert.deepEqual(pos, [server.x, server.y], 'First-person walk must be confirmed by the shard');
  assert(pos[0] >= x + 5 && pos[1] === y, 'Expected eastbound movement');
  console.log('Walk confirmed by shard', [x, y], pos);
  await face(315);
  await frame('street');
  await setClimate('Night');
  await frame('street-night');
  await setClimate('Day');
  await face(18, -25);
  await frame('facade');
  await face(180, 25);
  await lab.request('go', { serial, zone: 'doorway' });
  await page.waitForFunction(() => {
    const { mapId, player } = window.__uo.world;
    return (
      player.z >= 7 &&
      document.querySelector('.uo-diorama').dataset.origin === [mapId, player.x, player.y].join(',')
    );
  });
  await page.waitForTimeout(900);
  await frame('interior');
  await page.keyboard.press('KeyH');
  // The door swings one tile away from the player. Walk close enough
  // that both the closed and the open serial are within shard reach.
  const inside = await where();
  await page.keyboard.down('w');
  try {
    await page.waitForFunction((y) => window.__uo.world.player.y >= y, inside[1] + 2, { timeout: 5000 });
    await page.locator('.uo-diorama [data-door]').waitFor({ state: 'visible', timeout: 4500 });
  } finally {
    await page.keyboard.up('w');
  }
  await page.waitForTimeout(380);
  await page.keyboard.press('KeyE');
  const action = page.locator('.uo-diorama [data-door]');
  await action.filter({ hasText: 'Close door' }).waitFor({ state: 'visible', timeout: 4500 });
  await page.keyboard.press('KeyH');
  await frame('interior-door');
  await page.keyboard.press('KeyH');
  await page.keyboard.press('KeyE');
  await action.filter({ hasText: 'Open door' }).waitFor({ state: 'visible', timeout: 4500 });
  console.log('Door opened and closed.');
  await page.keyboard.press('Escape');
  await view.waitFor({ state: 'detached' });
}
async function encounters() {
  const encounterShot = (name) =>
    page.screenshot({ path: path.join(out, (originals ? 'originals-' : '') + name + '.png') });
  const serial = await page.evaluate(() => window.__uo.world.player.serial);
  const view = page.locator('.uo-diorama');
  const wait = async (selector) =>
    page.locator('.uo-diorama' + selector).waitFor({ state: 'visible', timeout: 6500 });
  const command = (text) =>
    page.evaluate(async (text) => {
      const { buildUnicodeSpeech } = await import('/src/net/outgoing.js');
      window.__uo.net.send(buildUnicodeSpeech(text));
    }, text);
  await page.evaluate(async () => {
    const { bus } = await import('/src/core/event-bus.js');
    window.traces = [];
    for (const key of [
      'anim:custom',
      'combat:target',
      'combat:swing',
      'target:active',
      'target:cleared',
      'macro:cast-fired',
      'damage:apply',
      'fx:graphic',
      'message:journal',
      'player:warmode',
      'entity:removed',
      'mobile:incoming',
      'mobile:update',
    ]) {
      bus.on(key, (o) => {
        window.traces.push([key, o?.serial, o?.graphic ?? o?.action, o?.text?.slice(0, 110), o?.amount]);
        if (window.events3D && !key.startsWith('mobile:'))
          window.events3D.push([
            Math.round(performance.now()),
            key,
            o?.serial,
            o?.action,
            o?.type,
            o?.graphic,
            o?.sourceSerial,
            o?.targetSerial,
            o?.amount,
          ]);
      });
    }
  });
  await visit('gate', '[fps');
  await wait('[data-materials]');
  const spell = view.locator('.d-grimoire .d-spell');
  assert.equal(await spell.locator('option').count(), 64);
  for (const [school, id] of [
    ['Necromancy', '101'],
    ['Chivalry', '201'],
    ['Spellweaving', '601'],
    ['Mysticism', '678'],
    ['Magery', '18'],
  ]) {
    await view.locator('.d-grimoire .d-school').selectOption(school);
    assert.equal(await spell.inputValue(), id);
    assert.equal(await view.locator('.d-quick button').count(), 4);
  }
  console.log('Local art sheets', await view.getAttribute('data-materials'));
  assert.ok(Number(await view.getAttribute('data-materials')) > 0, 'Expected at least one local texture');
  assert.equal(Number(await view.getAttribute('data-originals')) > 0, originals);
  await face(90, 133);
  await command('[mounts horse');
  await wait(':not([data-aim="0"])[data-aim]');
  await page.screenshot({ path: path.join(out, 'horse.png') });
  await page.keyboard.press('KeyU');
  await wait('[data-mounted=true]');
  await face(337, -133);
  await frame('saddle');
  await page.keyboard.press('KeyU');
  await wait('[data-mounted=false]');
  console.log('Horse mounted and dismounted.');
  await lab.request('go', { serial, zone: 'arena' });
  const arena = zoneFor('arena');
  await wait('[data-origin="' + [arena.map, arena.x, arena.y].join(',') + '"][data-ready=true]');
  await face(180, 42);
  let finish;
  if (process.argv.includes('--film')) {
    const { recordCanvas } = await import('./diorama-stride.mjs');
    finish = await recordCanvas(page, path.join(out, (originals ? 'originals' : 'classic') + '-arena.webm'));
  }
  const orc = await lab.request('copy-npc', { kind: 'orc', hpMax: 240, hp: 240 });
  console.log('Arena NPC', orc.id, orc.behavior);
  await wait('[data-aim="' + orc.id + '"]');
  await frame('duel');
  await page.evaluate(() => {
    window.events3D = [];
  });
  await page.keyboard.press('Digit3');
  await page.keyboard.press('KeyC');
  await wait('[data-prompt=object],.uo-diorama[data-prompt=position]');
  await wait('[data-motion=cast]');
  await encounterShot('channel');
  await page.keyboard.press('KeyQ');
  await wait('[data-fx=true]');
  await page.waitForTimeout(145);
  await encounterShot('fireball');
  await page.waitForFunction(
    (id) =>
      window.traces.some((e) => e[0] === 'fx:graphic' && e[2] === 0x36d4) &&
      window.traces.some((e) => e[0] === 'damage:apply' && e[1] === id && e[4] > 0),
    orc.id,
    { timeout: 5000 },
  );
  await wait('[data-aim="' + orc.id + '"]');
  await page.evaluate(() => (window.traces.length = 0));
  await page.keyboard.press('KeyX');
  await wait('[data-war=true]');
  // Sample brief animations on every frame. Locator polling backs off
  // under load and can miss the whole attack between two polls.
  await page.waitForFunction(() => document.querySelector('.uo-diorama')?.dataset.motion === 'attack', null, {
    timeout: 10000,
  });
  await page.waitForTimeout(148);
  await encounterShot('strike');
  await page.waitForFunction(
    (s) =>
      window.traces.some(
        (e) =>
          e[0] === 'anim:custom' && e[1] === s && [9, 10, 11, 12, 13, 14, 18, 19, 26, 27, 28].includes(e[2]),
      ),
    serial,
    { timeout: 8200 },
  );
  await frame('combat');
  await page.keyboard.press('KeyT');
  await wait('[data-shoulder=true]');
  await page.waitForTimeout(300);
  await encounterShot('standoff');
  if (process.argv.includes('--trace'))
    console.log('Encounter packets', JSON.stringify(await page.evaluate(() => window.events3D.slice(0, 60))));
  await page.keyboard.press('KeyV');
  await wait('[data-war=false]');
  await page.keyboard.press('Digit4');
  // The orc can legitimately disrupt a spell after melee. Back out of
  // reach for one more cast only when the shard explicitly reports it.
  for (let attempt = 0; attempt < 2; attempt++) {
    await page.evaluate(() => (window.traces.length = 0));
    await page.keyboard.press('KeyC');
    const result = await page.waitForFunction(
      () => {
        if (document.querySelector('.uo-diorama')?.dataset.prompt) return 'target';
        if (
          window.traces.some(
            (e) => e[0] === 'message:journal' && e[1] === 0xffffffff && e[3] === 'Your spell was disrupted.',
          )
        )
          return 'disrupted';
      },
      null,
      { timeout: 6500 },
    );
    if ((await result.jsonValue()) === 'target') break;
    assert.equal(attempt, 0, 'The orc interrupted both casts');
    await page.waitForFunction(() => document.querySelector('.uo-diorama')?.dataset.motion !== 'cast', null, {
      timeout: 850,
    });
    console.log('Lightning interrupted. Stepping back to cast again.');
    await command('[go ' + arena.x + ' ' + (arena.y - 7) + ' ' + arena.z);
    await page.waitForFunction((y) => window.__uo.world.player.y === y, arena.y - 7, { timeout: 4000 });
    await page.waitForTimeout(600);
  }
  await encounterShot('focus');
  await page.keyboard.press('KeyL');
  await wait('[data-fx=true]');
  await page.waitForTimeout(130);
  await encounterShot('lightning');
  await page.waitForFunction(
    (id) => window.traces.some((e) => e[0] === 'damage:apply' && e[1] === id && e[4] > 0),
    orc.id,
    { timeout: 8500 },
  );
  if (finish) {
    await page.waitForTimeout(1050);
    await finish();
  }
  await close();
  console.log('UO casting and attack in first person OK.');
}
async function frame(name) {
  await page.mouse.move(2, 2);
  await page.waitForTimeout(550);
  const status = await page.locator('.uo-diorama output').textContent();
  await page.screenshot({ path: path.join(out, name + '.png') });
  if (
    ['moonwell', 'street-night', 'market-square', 'timber-house', 'saddle', 'eyes', 'lantern-house'].includes(
      name,
    )
  )
    await page.screenshot({ path: path.join(out, name + '.jpg'), quality: 88 });
  console.log(name + '.png', status);
  assert(status.trim(), 'Missing scene statistics for ' + name);
}
async function close() {
  await page.locator('.uo-diorama [data-close]').click();
  await page.locator('.uo-diorama').waitFor({ state: 'detached', timeout: process.argv.includes('--software') ? 45000 : 5000 });
  assert.equal(await page.locator('.uo-diorama canvas').count(), 0);
}
try {
  await mkdir(out, { recursive: true });
  lab.run('reset', { layout: 'town' });
  await lab.task;
  assert.equal(lab.error, '');
  assert.equal(lab.info.failed, 0, JSON.stringify(lab.info.scriptErrors));
  const gecko = process.argv.includes('--firefox');
  vite = await createServer({
    root,
    server: { host: '127.0.0.1', port: gecko ? 5173 : 0, strictPort: gecko, watch: null, hmr: false },
  });
  await vite.listen();
  browser = gecko
    ? await firefox.launch()
    : await chromium.launch({ channel: process.env.BROWSER_CHANNEL || 'msedge', args: process.argv.includes('--software') ? ['--use-angle=swiftshader'] : [] });
  page = await browser.newPage({
    viewport: { width: 1440, height: 940 },
    deviceScaleFactor: 1,
    ...(passage
      ? { recordVideo: { dir: path.join(out, 'passage'), size: { width: 1152, height: 752 } } }
      : {}),
  });
  if (profile) await page.addInitScript(() => performance.setResourceTimingBufferSize(12000));
  page.setDefaultTimeout(45_000);
  const errors = [];
  page.on('console', (message) => {
    if (message.text().startsWith('[3D]')) console.log(message.text());
    if (profile && /WebGL: (INVALID_|OUT_OF_MEMORY)|GL_INVALID_|\[bus\] fx:graphic listener threw/.test(message.text())) {
      errors.push(message.text());
    }
  });
  page.on('pageerror', (e) => {
    errors.push(e.message);
    console.error(e.stack || e.message);
  });
  await join(page);
  // The GM field is mostly empty. Exercise a dense block with a signed
  // elevation too, so a failed module worker cannot hide behind fallback.
  const decoded = await page.evaluate(async () => {
    const { decodeStaticBatch } = await import('/src/assets/static-block-pool.js');
    const data = new Uint8Array(2 * 7 * 320);
    data.set([32, 11, 2, 3, 253, 14, 0]);
    const batch = await decodeStaticBatch(
      new DataView(data.buffer),
      [
        { offset: 10, size: 2240 },
        { offset: 2250, size: 2240 },
      ],
      10,
    );
    return batch && [batch[0][0], batch[1].length];
  });
  assert.deepEqual(decoded, [{ id: 0xb20, x: 2, y: 3, z: -3, hue: 14 }, 320]);
  if (process.argv.includes('--hunt')) {
    const { huntScenes }=await import('./hunt-scenes.mjs');
    await huntScenes({page,visit,face,lab,originals,out,openCamera,close});
    assert.deepEqual(errors,[]);
  } else if (process.argv.includes('--living')) {
    const { living } = await import('./diorama-living.mjs');
    await living({page,face,originals,setClimate,out,openCamera,close});
    assert.deepEqual(errors,[]);
  } else if (process.argv.includes('--island')) {
    const { island } = await import('./diorama-island.mjs');
    await island({page,visit,face,originals,setClimate,out,openCamera,close});
    assert.deepEqual(errors,[]);
  } else if(process.argv.includes('--legends')){
    const {legends}=await import('./diorama-legends.mjs');
    await legends({page,visit,face,originals,setClimate,out,openCamera,close});
    assert.deepEqual(errors,[]);
  }else if (process.argv.includes('--stride')) {
    const { stride } = await import('./diorama-stride.mjs');
    await stride({ page, visit, face, frame, originals, setClimate, out });
    assert.deepEqual(errors, []);
  } else if (process.argv.includes('--edition')) {
    const { captureEdition } = await import('./edition-scenes.mjs');
    await captureEdition({page,visit,face,lab,originals,setClimate,out,openCamera,close});
    assert.deepEqual(errors,[]);
  } else if (hair) {
    await hair.hairPortraits({ page, visit, face, originals, setClimate, out, openCamera, close });
    assert.deepEqual(errors, []);
  } else if (process.argv.includes('--atelier-portraits')) {
    const { atelierPortraits } = await import('./atelier-portraits.mjs');
    await atelierPortraits({ page,visit,face,originals,setClimate,out,openCamera,close });
    assert.deepEqual(errors, []);
  } else if (process.argv.includes('--portraits')) {
    const { portraits } = await import('./diorama-portraits.mjs');
    await portraits({ page, visit, face, originals, setClimate, out, openCamera, close });
    assert.deepEqual(errors, []);
  } else if (process.argv.includes('--actors')) {
    const { actors } = await import('./diorama-actors.mjs');
    await actors({ page, visit, face, originals, setClimate, out, openCamera, close });
    assert.deepEqual(errors, []);
  } else if (process.argv.includes('--fitting')) {
    const { fitting } = await import('./diorama-fitting.mjs');
    await fitting({ page, visit, face, frame, originals, setClimate, out });
    assert.deepEqual(errors, []);
  } else if (process.argv.includes('--field')) {
    const { field } = await import('./diorama-field.mjs');
    await field({ page, visit, face, frame, originals, lab, setClimate });
    assert.deepEqual(errors, []);
  } else if (process.argv.includes('--recovery')) {
    const { recovery } = await import('./diorama-adventure.mjs');
    await recovery({ page, visit, face, frame, originals, lab });
    assert.deepEqual(errors, []);
  } else if (process.argv.includes('--house')) {
    const { house } = await import('./diorama-house.mjs');
    await house({ page, visit, frame, lab });
    assert.deepEqual(errors, []);
  } else if (process.argv.includes('--watch')) {
    const { watch } = await import('./diorama-watch.mjs');
    let witness;
    if (process.argv.includes('--witness')) {
      witness = await browser.newPage({ viewport: { width: 1440, height: 940 } });
      witness.on('pageerror', (e) => errors.push(e.message));
      await join(witness, 'Alden');
      await page.bringToFront();
    }
    await watch({ page, visit, face, frame, originals, lab, witness, out });
    assert.deepEqual(errors, []);
  } else if (endurance) {
    const { runEndurance } = await import('./diorama-endurance.mjs');
    await runEndurance({ page, visit, face, frame, setClimate, out });
    assert.deepEqual(errors, []);
  } else if (process.argv.includes('--runway')) {
    const { runway } = await import('./diorama-runway.mjs');
    await runway({ page,visit,face,originals,setClimate,out,close });
    assert.deepEqual(errors,[]);
  } else if (process.argv.includes('--evolution')) {
    const { evolution } = await import('./diorama-evolution.mjs');
    await evolution({page,visit,face,originals,setClimate,out,close});
    assert.deepEqual(errors,[]);
  } else if (process.argv.includes('--windows')) {
    const { checkWindows } = await import('./diorama-windows.mjs');
    await checkWindows({ page, visit, face, frame, close, originals, out });
    assert.deepEqual(errors, []);
  } else if (adventure) {
    const { expedition } = await import('./diorama-adventure.mjs');
    await expedition({ page, visit, setClimate, face, frame, originals });
    assert.deepEqual(errors, []);
  } else if (controls || passage) {
    if (controls) {
      const { checkControls } = await import('./diorama-controls.mjs');
      await checkControls({ page, visit, setClimate, out, originals });
      if (!passage) {
        const { checkChatGump } = await import('./diorama-controls.mjs');
        await checkChatGump(page);
      }
    }
    if (passage) {
      const { checkPassage } = await import('./diorama-passage.mjs');
      await checkPassage({ page, visit, openCamera, out });
    }
    assert.deepEqual(errors, []);
  } else if (props) {
    const { surveyProps } = await import('./diorama-props.mjs');
    await surveyProps({ page, openCamera, face, close, setClimate, out, originals });
    assert.deepEqual(errors, []);
  } else if (trammel) {
    const { surveyTrammel } = await import('./diorama-trammel.mjs');
    await surveyTrammel({ page, openCamera, face, close, setClimate, out, originals });
    assert.deepEqual(errors, []);
  } else if (profile) {
    const { profileClient } = await import('./diorama-profile.mjs');
    await lab.request('climate', { hour: 12, weather: 254, intensity: 0 });
    await profileClient(page, visit, openCamera, close, out);
    assert.deepEqual(errors, []);
  } else if (play) {
    await encounters();
    assert.deepEqual(errors, []);
  } else {
    await visit('gate');
    await setClimate('Day');
    await frame('moonwell');
    await page.click('[data-eyes]');
    await frame('eyes');
    await page.keyboard.press('KeyH');
    await frame('eyes-clear');
    await setClimate('Night');
    await frame('eyes-night');
    await setClimate('Day');
    await page.keyboard.press('KeyH');
    await page.keyboard.press('KeyF');
    const origin = await page.evaluate(() => [window.__uo.world.player.x, window.__uo.world.player.y]);
    const canvas = page.locator('.uo-diorama canvas').first();
    const b = await canvas.boundingBox();
    assert(b?.width > 100 && b.height > 100, 'Diorama canvas is too small');
    const before = await canvas.screenshot();
    await page.mouse.move(b.x + b.width * 0.4, b.y + b.height * 0.53);
    await page.mouse.down();
    await page.mouse.move(b.x + b.width * 0.62, b.y + b.height * 0.47, { steps: 18 });
    await page.mouse.up();
    await page.waitForTimeout(400);
    const rotated = await canvas.screenshot();
    assert(!before.equals(rotated), 'Drag did not change the view.');
    await setClimate('Night');
    await frame('midnight');
    assert(!rotated.equals(await canvas.screenshot()), 'Shard midnight did not change the view.');
    await setClimate('Day');
    await close();
    assert.deepEqual(
      await page.evaluate(() => [window.__uo.world.player.x, window.__uo.world.player.y]),
      origin,
    );
    const chat = page.locator('.uo-chat-input');
    await chat.fill('[inspectworld');
    await chat.press('Enter');
    await page.waitForSelector('.nodeuo-inspector output');
    const trace = await page.evaluate(() => ({
      serial: Number(document.querySelector('.nodeuo-inspector input').value),
      player: window.__uo.world.player.serial,
    }));
    page.once('dialog', (dialog) => dialog.accept());
    await page.click('[data-share]');
    await page.waitForFunction(
      () => !document.querySelector('.nodeuo-inspector footer')?.textContent.startsWith('Local only'),
      null,
      { timeout: 10000 },
    );
    console.log('Render probe', await page.locator('.nodeuo-inspector footer').innerText());
    const report = await lab.request('atelier', { op: 'inspect', ...trace });
    assert(report.present && report.sent && report.samples.length === 1, 'Missing visibility sample');
    await page.click('[data-pick]');
    const point = await page.evaluate(() => {
      const { world, gc } = window.__uo;
      return gc.scene._worldPicker.worldScreenPoint(world.player.x, world.player.y, world.player.z);
    });
    await page.mouse.click(point.x, point.y - 12);
    await page.waitForFunction(() =>
      document.querySelector('.nodeuo-inspector footer')?.textContent.includes('Live entity'),
    );
    await page.click('.nodeuo-inspector [data-close]');
    await walkTown(trace.player);
    for (const zone of ['lamps', 'frost', 'market']) {
      await visit(zone);
      await frame(zone);
      await page.click('[data-eyes]');
      await face(zone === 'market' ? 325 : 0);
      await frame(zone + '-eyes');
      if (zone === 'lamps') {
        await page.keyboard.press('KeyH');
        await face(304, -34);
        await frame('brick-house');
        await setClimate('Night');
        await frame('lantern-row');
        await face(36, 7);
        await frame('lantern-house');
        await setClimate('Day');
        await frame('timber-house');
        await page.keyboard.press('KeyH');
      }
      if (zone === 'market') {
        const start = await page.evaluate(() => window.__uo.world.player.y);
        await face(180);
        await page.keyboard.down('Shift');
        await page.keyboard.down('w');
        try {
          await page.waitForFunction((y) => window.__uo.world.player.y >= y, start + 4, { timeout: 6500 });
        } finally {
          await page.keyboard.up('w');
          await page.keyboard.up('Shift');
        }
        await page.keyboard.press('KeyH');
        await face(348, -14);
        await frame('market-square');
        await setClimate('Night');
        await frame('market-night');
        await page.keyboard.press('KeyH');
      }
      await close();
    }
    assert.deepEqual(errors, []);
    console.log(
      '3D OK. Orbit, first-person movement, travel, interior, lighting and repeated open and close.',
    );
  }
} catch (error) {
  if (page) {
    console.error(
      await page
        .evaluate(() =>
          JSON.stringify({
            source: location.origin,
            hud: document.querySelector('.uo-diorama')?.dataset,
            windows: [...document.querySelectorAll('.d-window-hit')].map((e) => e.dataset.window),
            recent: document.querySelector('.d-chat-log')?.innerText.slice(-340),
          }),
        )
        .catch(() => null),
    );
    if (play)
      console.error(
        await page
          .evaluate(() =>
            JSON.stringify({
              p: document.querySelector('.uo-diorama')?.dataset,
              trace: window.traces?.slice(-10),
              events: window.events3D?.slice(-32),
              m: [...window.__uo.world.mobiles.values()]
                .map((m) => [m.serial, m.body, m.x, m.y, m.name])
                .slice(0, 15),
            }),
          )
          .catch(() => null),
      );
    console.error(
      await page
        .locator('.uo-diorama output')
        .textContent({ timeout: 500 })
        .catch(() => 'No diorama status.'),
    );
    await page.screenshot({ path: path.join(out, 'failure.png') }).catch(() => {});
  }
  throw error;
} finally {
  await browser?.close();
  await vite?.close();
  await lab.dispose();
  if (
    path.dirname(lab.root) === path.join(repo, 'apps/scripts/.gm-land') &&
    /^[a-f0-9]{16}$/.test(path.basename(lab.root))
  )
    await rm(lab.root, { recursive: true, force: true, maxRetries: 3 });
}
