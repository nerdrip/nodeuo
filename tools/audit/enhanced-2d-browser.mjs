// Run from the repository root with node tools/audit/enhanced-2d-browser.mjs [--originals | --strides | --combat-poses | --combat-prediction | --spell-volley].
// This launches a disposable GM Land instance and an isolated browser context.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { chromium } from '../../apps/client/node_modules/playwright/index.mjs';
import { createServer } from '../../apps/client/node_modules/vite/dist/node/index.js';
import { LabSupervisor } from '../../apps/server/src/lab/supervisor.js';
import { checkWorkspace, checkSchool, checkTrails, checkLiveCast } from './field-controls.mjs';

const repo = path.resolve(import.meta.dirname, '../..');
const root = path.join(repo, 'apps/client');
const pack = process.argv.includes('--originals') ? 'originals' : 'classic';
const atlas = process.argv.includes('--atlas');
const siege = process.argv.includes('--minoc');
const crowd = process.argv.includes('--crowd');
const strides = process.argv.includes('--strides');
const transitions = process.argv.includes('--transitions');
const volley = process.argv.includes('--spell-volley');
const prediction = process.argv.includes('--combat-prediction');
const combatPoses = prediction || process.argv.includes('--combat-poses');
const journey = process.argv.includes('--journey');
const stream = journey || process.argv.includes('--stream');
const label = process.argv.find(arg => arg.startsWith('--label='))?.slice(8);
if (label !== undefined) assert.match(label, /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,62}$/);
const out = path.join(repo, label ? 'artifacts/audit/2d-runs/' + label : transitions ? 'artifacts/transitions' : volley ? 'artifacts/spell-volley' : prediction ? 'artifacts/combat-prediction' : combatPoses ? 'artifacts/combat-poses' : strides ? 'artifacts/strides'
  : crowd ? 'artifacts/crowd' : journey ? 'artifacts/texture-journey' : stream ? 'artifacts/field-stream'
  : siege ? 'artifacts/fall-of-minoc' : atlas ? 'artifacts/atlas-pack' : 'artifacts/enhanced-2d', pack);
const lab = new LabSupervisor({
  scriptsDir: path.join(repo, 'apps/scripts/src'),
  saveDir: path.join(repo, 'artifacts', randomUUID()),
});
const errors = [];
const report = { pack, errors, visits: [] };
let browser, vite, page, crowdProbe;
const shot = (name) => page.screenshot({ path: path.join(out, name + '.png') });

async function login() {
  lab.run('reset', { layout: 'town' });
  await lab.task;
  assert.equal(lab.error, '');
  vite = await createServer({ root, server: { host: '127.0.0.1', port: 0, watch: null, hmr: false } });
  await vite.listen();
  browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || 'msedge' });
  await enter('Mira');
}

async function enter(name) {
  if (page) await page.context().close();
  page = await browser.newPage({ viewport: { width: 1440, height: 940 }, deviceScaleFactor: 1 });
  page.setDefaultTimeout(45000);
  page.on('pageerror', (e) => {
    errors.push(e.message);
    console.error(e.stack || e.message);
  });
  page.on('console', (e) => {
    if (/INVALID_OPERATION|WebGL.*warning/i.test(e.text())) console.log(e.text().slice(0, 320));
  });
  page.on('console', (e) => {
    if (/(shader error|GL_INVALID|WebGL: INVALID|shader.*failed|field-.+Error)/i.test(e.text())) {
      errors.push(e.text());
      console.error(e.text());
    }
  });
  await page.route('http://localhost:5173/**', (route) => {
    const url = new URL(route.request().url());
    url.host = '127.0.0.1:' + vite.httpServer.address().port;
    return route.continue({ url: url.href });
  });
  if (pack === 'classic')
    await page.route('**/custom/nodeuo-originals/**', (route) => route.fulfill({ status: 404 }));
  await page.addInitScript((choice) => {
    if (location.origin === 'http://localhost:5173') {
      localStorage.setItem('uo.graphicsVersion', choice);
      localStorage.setItem('uo.viewport.v2', JSON.stringify({ w: 1380, h: 720 }));
    }
  }, pack);
  if (stream) await page.addInitScript(() => performance.setResourceTimingBufferSize(5000));
  if (crowd && !strides && !combatPoses) {
    const { observeCrowd } = await import('./mobile-crowd.mjs');
    crowdProbe = observeCrowd(page);
  }
  const session = {
    token: randomUUID(),
    account: 'fieldkit',
    source: 'account',
    created: Date.now(),
    freshUntil: Date.now() + 300000,
  };
  const { adminPort, ticket } = await lab.launch(session, () => 'Admin', 'game');
  await page
    .goto(`http://127.0.0.1:${adminPort}/login#gmLaunch=${ticket}`, { waitUntil: 'commit' })
    .catch(() => {
      throw Error('GM Land sign-in failed');
    });
  await page.waitForFunction(() => location.origin === 'http://localhost:5173' && !location.hash);
  assert.equal(new URL(page.url()).searchParams.get('gmLand'), String(lab.ports.ws));
  await page.click('#cs-new');
  await page.fill('#cc-name', name);
  for (const id of ['cc-next', 'cc-next', 'cc-finish']) await page.click('#' + id);
  await page.waitForFunction(
    () => window.__uo?.world?.player?.serial && window.__uo.gc.scene?._field,
    undefined,
    { timeout: 90000 },
  );
  await page.waitForFunction(
    () => window.__uo.gc.scene._mobiles.sprites.get(window.__uo.world.player.serial)?._sprite?.visible,
  );
  await page.waitForFunction(() => {
    const d = window.__uo.gc.scene._tiles.diagnosticsSnapshot();
    return !d.queuedChunks && !d.activePopulates && !d.queuedItems;
  });
  await page.waitForTimeout(1000);
  await page.mouse.click(1, 1);
  await page.evaluate(() => document.activeElement?.blur());
  console.log('Joined GM Land', pack);
}

async function visit(name, x, y, z) {
  await page.evaluate(async (command) => {
    const { buildUnicodeSpeech } = await import('/src/net/outgoing.js');
    window.__uo.net.send(buildUnicodeSpeech(command));
  }, `[go ${x} ${y} ${z}`);
  await page.waitForFunction(
    ({ x, y }) => {
      const { world, gc } = window.__uo,
        tiles = gc.scene._tiles;
      if (
        world.mapId !== 1 ||
        world.player.x !== x ||
        world.player.y !== y ||
        !tiles.visuals.get(((y >> 3) << 16) | (x >> 3))?.ready
      )
        return false;
      const d = tiles.diagnosticsSnapshot();
      return !d.queuedChunks && !d.activePopulates && !d.queuedItems;
    },
    { x, y },
  );
  await page.waitForTimeout(680);
  const data = await page.evaluate(async () => {
    const { world, gc } = window.__uo;
    const { assets } = await import('/src/assets/asset-manager.js');
    const d = gc.scene._tiles.diagnosticsSnapshot();
    const { clientPerformanceGovernor } = await import('/src/shared/runtime-governor.js');
    const actor = gc.scene._mobiles.sprites.get(world.player.serial).container;
    const pieces = [];
    for (const chunk of gc.scene._tiles.visuals.values())
      for (const t of chunk._tallStatics) {
        const sp = t.sprite;
        if (
          !sp.parent ||
          !sp.visible ||
          sp.zIndex <= actor.zIndex ||
          Math.abs(sp.x - actor.x) > sp.width / 2 ||
          sp.y < actor.y - 38 ||
          sp.y - sp.height > actor.y - 20
        )
          continue;
        pieces.push([
          t.x - world.player.x,
          t.y - world.player.y,
          t.z - world.player.z,
          t.id,
          t.isWall,
          t.isRoof,
          t.isCeilingSurface,
          sp.alpha,
        ]);
      }
    return {
      map: world.mapId,
      x: world.player.x,
      y: world.player.y,
      z: world.player.z,
      graphics: assets.graphicsVersion,
      pressure: clientPerformanceGovernor.level,
      pieces: pieces.slice(0, 8),
      batch: d.textureBatch,
      lights: gc.scene._field.lights.count,
      indoors: !!world.playerIndoors,
      labels: gc.scene._field.labels.entries.length,
    };
  });
  report.visits.push({ name, ...data });
  console.log(name, data);
  assert.equal(data.graphics, pack);
  assert(data.batch.reused > 0);
  assert.equal(data.z, z);
  await shot(name);
}

async function checkKit() {
  const panel = page.locator('.uo-field');
  const press = (name) => panel.getByRole('button', { name, exact: true }).click();
  await page.keyboard.press('Alt+Shift+Digit2');
  await press('Enhanced');
  await press('Cutaway');
  await press('Minimal');
  await page.locator('.uo-field-strip').waitFor();
  await shot('field-kit');
  await press('Travel');
  await panel.getByRole('button', { name: 'Standard', exact: true }).last().click();
  await press('Outfits');
  await panel.getByLabel('Outfit name').fill('Town clothes');
  await press('Save current');
  await panel.getByText('Town clothes').waitFor();
  await shot('outfits');
  await press('Pack');
  await press('Open bag');
  await page.waitForTimeout(600);
  await panel.getByLabel('Search pack').fill('gold');
  await panel.locator('.field-table').getByText('gold coin', { exact: true }).waitFor();
  await panel.getByLabel('Search pack').fill('');
  await press('Hands');
  await panel.locator('.field-table').getByText('dagger', { exact: true }).click();
  await shot('pack');
  await press('Equip');
  await page.waitForFunction(
    () => {
      const { world, gc } = window.__uo;
      return world.player.equipment.get(1)?.serial && !gc.scene._field.kit.queue.active;
    },
    null,
    { timeout: 10000 },
  );
  const piece = await page.evaluate(async () => {
    const { dragDrop } = await import('/src/managers/drag-drop.js');
    const { world } = window.__uo;
    const p = world.player;
    const [layer, item] = [...p.equipment].find(([slot]) => [3, 5, 4, 22].includes(slot));
    const pack = p.equipment.get(21).serial;
    if (!dragDrop.tryLift({ ...item, layer, amount: 1 })) throw Error('Could not stow a saved item');
    dragDrop.dropToContainer(pack, 65535, 65535);
    return { serial: item.serial, layer, pack };
  });
  await page.waitForFunction(
    ({ serial, layer, pack }) => {
      const { world } = window.__uo;
      return !world.player.equipment.get(layer) && world.items.get(serial)?.parent === pack;
    },
    piece,
    { timeout: 10000 },
  );
  await press('Outfits');
  await press('Equip');
  await page.waitForFunction(
    ({ serial, layer }) => {
      const { world, gc } = window.__uo;
      return world.player.equipment.get(layer)?.serial === serial && !gc.scene._field.kit.queue.active;
    },
    piece,
    { timeout: 10000 },
  );
  report.outfit = { restored: true, layer: piece.layer, packEquip: true };
  await press('Effects');
  // Timed effects use a deterministic fixture so the audit does not depend
  // on spell success, reagents or the starting profession.
  await page.evaluate(async () => {
    const { bus } = await import('/src/core/event-bus.js');
    bus.emit('buff:add', { icon: 0x401, name: 'Ward', secondary: 'buff', duration: 70 });
    bus.emit('buff:add', { icon: 0x3e9, name: 'Weakness', secondary: 'debuff', duration: 35 });
  });
  await panel.locator('progress').first().waitFor();
  const first = await panel
    .locator('progress')
    .first()
    .evaluate((n) => n.value);
  await page.waitForFunction((value) => document.querySelector('.uo-field progress')?.value < value, first);
  await shot('timed-effects');
  await page.evaluate(async () => {
    const { bus } = await import('/src/core/event-bus.js');
    for (const icon of [0x401, 0x3e9]) bus.emit('buff:remove', { icon });
  });
  await press('Close');
  await page.evaluate(async () => {
    const { profile } = await import('/src/managers/profile-manager.js');
    profile.set('graphics.atmosphereProfile', 'cinematic');
    const { gc } = window.__uo;
    for (const g of [...gc.scene._ui.gumps]) if (g.type === 'container') gc.scene._ui.removeGump(g);
  });
  await page.mouse.move(2, 2);
  console.log('Field controls OK');
}

async function checkAim() {
  const probe = await page.evaluate(() => {
    const { gc, world } = window.__uo,
      scene = gc.scene;
    const field = scene._field;
    const vis = scene._mobiles.sprites.get(world.player.serial);
    const sp = vis._sprite;
    const mask = field.targets.maskFor(sp.texture);
    const center = vis.container.toGlobal({ x: 0, y: -30 });
    let hits = 0,
      misses = 0,
      pixel;
    for (let i = -26; i <= 26; i += 2)
      for (let j = -38; j <= 35; j += 2) {
        if (scene._pickWorldEntity(center.x + i, center.y + j)?.serial === world.player.serial) {
          hits++;
          if (!pixel || Math.abs(i) + Math.abs(j) < pixel.distance)
            pixel = { x: center.x + i, y: center.y + j, distance: Math.abs(i) + Math.abs(j) };
        } else misses++;
      }
    const before = field.camera.zoom;
    return { hits, misses, mask: mask?.bits.length || 0, before, pixel };
  });
  console.log('Aim probe', probe);
  assert(probe.hits && probe.misses && probe.mask);
  await page.mouse.move(probe.pixel.x, probe.pixel.y);
  await page.keyboard.down('Alt');
  await page.mouse.wheel(0, 100);
  await page.keyboard.up('Alt');
  await page.locator('.uo-field-pick').waitFor({ timeout: 4000 });
  await page.mouse.move(2, 2);
  await page.evaluate(() => window.__uo.gc.scene._zoomField(1));
  await page.waitForFunction((before) => window.__uo.gc.scene._field.camera.zoom > before, probe.before);
  report.aim = probe;
}

async function checkMaterials(label) {
  const { image, ...data } = await page.evaluate(async () => {
    const { gc, world } = window.__uo;
    const { assets } = await import('/src/assets/asset-manager.js');
    const { clientPerformanceGovernor: governor } = await import('/src/shared/runtime-governor.js');
    const before = governor.level;
    const previousError = gc.app.renderer.gl?.getError() ?? 0;
    const light = gc.scene._field.lights;
    // Headless software rendering may exhaust the frame budget. Exercise one
    // normal-budget draw explicitly, then restore adaptive governor behavior.
    try {
      governor.level = 'nominal';
      const air = gc.scene._terrainAtmosphere;
      air.nextFrame = 0;
      air.nextSun = 0;
      air.tick(performance.now(), gc.scene._weather?.precipitation);
      light.next = 0;
      light.update(gc.scene, world, assets, performance.now(), true);
      gc.app.renderer.render({ container: gc.app.stage });
      return {
        layers: light.count,
        mist: air.veil.mists,
        clouds: air.veil.clouds,
        sun: air.veil.beams,
        contacts: light.contacts.filter((g) => g.parent).length,
        before,
        previousError,
        error: gc.app.renderer.gl?.getError() ?? 0,
        cover: light.pool[0]?.values?.[2],
        motes: light.motes.filter((g) => g.visible).length,
        image: gc.app.canvas.toDataURL('image/png').split(',')[1],
      };
    } finally {
      governor.level = before;
    }
  });
  await writeFile(path.join(out, label + '.png'), Buffer.from(image, 'base64'));
  (report.materials ??= []).push({ label, ...data });
  console.log('Material draw', label, data);
  assert(data.layers > 0);
  assert.equal(data.previousError, 0);
  assert.equal(data.error, 0);
  if (label === 'market-light') {
    report.wgsl = await page.evaluate(async () => {
      const code = window.__uo.gc.scene._field.lights.pool[0].filter.gpuProgram.fragment.source;
      const adapter = await navigator.gpu?.requestAdapter();
      if (!adapter) return null;
      const device = await adapter.requestDevice();
      try {
        const info = await device.createShaderModule({ code }).getCompilationInfo();
        return info.messages.filter((m) => m.type === 'error').map((m) => m.message);
      } finally {
        device.destroy();
      }
    });
    if (report.wgsl) assert.deepEqual(report.wgsl, []);
  }
  return data;
}

async function checkLiving() {
  const chat = page.locator('.uo-chat-input');
  await chat.fill('[gmland living');
  await chat.press('Enter');
  const point = async (label, index = 0) =>
    (
      await page.waitForFunction(
        ([text, n]) => {
          const g = window.__uo.gc.scene._ui.findGump((g) => g.gumpSerial === 0x59415244);
          if (!g || g.children.some((c) => c._shimmer)) return false;
          const label = g.children.filter((c) => c._rawText === text)[n];
          if (!label) return false;
          const pos = label.node.getBounds();
          const btn = g.children
            .filter((c) => c.normalGumpId && c._sprite)
            .map((c) => c.node.getBounds())
            .find((b) => b.x < pos.x && pos.x - b.x < 76 && Math.abs(b.y - pos.y) < 12);
          return btn && { x: btn.x + btn.width / 2, y: btn.y + btn.height / 2 };
        },
        [label, index],
        { timeout: 12000 },
      )
    ).jsonValue();
  const tab = await point('Magic');
  await page.waitForFunction(() => {
    const d = window.__uo.gc.scene._tiles.diagnosticsSnapshot();
    return !d.queuedChunks && !d.activePopulates && !d.queuedItems;
  });
  await page.waitForTimeout(600);
  await shot('shard-theme');
  await page.mouse.click(tab.x, tab.y);
  const bloom = await point('Try', 2);
  await page.mouse.click(bloom.x, bloom.y);
  await page.waitForFunction(
    () => window.__uo.world.nodeUOLiving?.sites?.some((s) => s.spell === 'bloom'),
    null,
    { timeout: 10000 },
  );
  const close = await point('Refresh');
  await page.mouse.click(close.x - 50, close.y, { button: 'right' });
  await page.waitForFunction(() => !window.__uo.gc.scene._ui.findGump((g) => g.gumpSerial === 0x59415244));
  await page.waitForTimeout(800);
  await page.mouse.move(2, 2);
  const data = await checkMaterials('living-bloom');
  assert(data.motes > 0);
}

async function checkPhoto() {
  await page.keyboard.press('Alt+Shift+Digit2');
  const panel = page.locator('.uo-field');
  await panel.getByRole('button', { name: 'View', exact: true }).click();
  await panel.getByRole('button', { name: 'Photo mode' }).click();
  await page.waitForTimeout(300);
  const download = page.waitForEvent('download');
  await page
    .locator('.uo-field-photo')
    .getByRole('button', { name: /Save PNG/ })
    .click();
  await (await download).saveAs(path.join(out, 'photo.png'));
  await page.keyboard.press('Escape');
  await page.locator('.uo-field-photo').waitFor({ state: 'detached' });
  assert(await page.evaluate(() => window.__uo.gc.ui.visible));
}

async function checkEnhanced() {
  await checkKit();
  report.windows = await checkWorkspace(page, shot);
  await checkAim();
  report.cast = await checkLiveCast(page);
  await page.waitForTimeout(950);
  report.spells = await checkSchool(page, out);
  report.trails = await checkTrails(page, out);
  await page.waitForTimeout(650);
  const market = await checkMaterials('market-light');
  assert(market.clouds > 0 && market.sun > 0);
  await checkLiving();
  await visit('britain-bank', 1444, 1698, 0);
  await visit('interior', 1439, 1691, 0);
  await lab.request('climate', { hour: 19, weather: 0, intensity: 65 });
  await visit('castle-bridge', 1406, 1626, 28);
  await page.waitForFunction(() => window.__uo.gc.scene._weather?.precipitation === 0, null, {
    timeout: 12000,
  });
  const rain = await checkMaterials('bridge-rain');
  assert.equal(rain.cover, 1);
  assert(rain.mist > 0);
  await checkPhoto();
  await page.evaluate(async () => {
    const { profile } = await import('/src/managers/profile-manager.js');
    profile.set('video.enhanced2D', false);
  });
  await page.waitForFunction(() => !window.__uo.gc.scene._field.lights.count);
}

await mkdir(path.dirname(out), { recursive: true });
await mkdir(out, { recursive: !label });
try {
  await login();
  await lab.request('climate', { hour: 13, weather: 254, intensity: 0 });
  if (transitions) {
    const { transitionPatrol } = await import('./mixed-spectator.mjs');
    await visit('meadow', 5678, 1206, 0);
    await transitionPatrol(page, report);
  } else if (volley) {
    const { spellVolley } = await import('./spell-volley.mjs');
    await visit('meadow', 5678, 1206, 0);
    await spellVolley(page, report, shot);
  } else if (combatPoses) {
    const { mobileCombat } = await import('./mobile-combat.mjs');
    await visit('meadow', 5678, 1206, 0);
    await mobileCombat(page, report, prediction);
    if (prediction) {
      const { immediateCombat, verifyImmediate } = await import('./mobile-combat-immediate.mjs');
      for (const delay of [0, 175]) {
        await enter(delay ? 'Nora' : 'Tara');
        await visit('immediate-' + delay, 5678, 1206, 0);
        await immediateCombat(page, report, delay);
      }
      verifyImmediate(report);
    }
  } else if (strides) {
    const { mobileStrides } = await import('./mobile-strides.mjs');
    await visit('meadow', 5678, 1206, 0);
    await mobileStrides(page, report);
  } else if (crowd) {
    await visit('meadow', 5678, 1206, 0);
    await crowdProbe(report, shot);
  } else if (stream) {
    const { fieldStream } = await import('./field-stream.mjs');
    await fieldStream({ page, report, shot, walk: process.argv.includes('--walk'), journey,
      wardrobe: process.argv.includes('--wardrobe') });
  } else if (siege) {
    const { minocExercise } = await import('./minoc-exercise.mjs');
    await minocExercise({ page, shot, visit, lab, out, report, camera: process.argv.includes('--camera') });
  } else if (atlas) {
    const { atlasAndPack } = await import('./atlas-pack.mjs');
    await visit('minoc', 2479, 439, 0);
    await atlasAndPack({ page, shot, report });
  } else await checkEnhanced();
  assert.deepEqual(errors, []);
  await rm(path.join(out, 'failure.png'), { force: true });
  console.log('Enhanced 2D verified', out);
} catch (error) {
  if (page) await shot('failure').catch(() => {});
  throw error;
} finally {
  await writeFile(path.join(out, 'report.json'), JSON.stringify(report, null, 2));
  await browser?.close();
  await vite?.close();
  await lab.dispose();
  if (
    path.dirname(lab.root) === path.join(repo, 'apps/scripts/.gm-land') &&
    /^[a-f0-9]{16}$/.test(path.basename(lab.root))
  )
    await rm(lab.root, { recursive: true, force: true, maxRetries: 3 });
}
