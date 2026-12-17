import assert from 'node:assert/strict';
import path from 'node:path';

// GM Land only. Use real client replies, targets, menus and use requests.
// GM kill and travel commands accelerate the loop. This does not measure fight balance.
export async function minocExercise({ page, shot, visit, lab, out, report, camera }) {
  report.floor = [];
  async function checkGround(inside) {
    const probes = await page.evaluate(() => {
      const { world, gc } = window.__uo;
      const { x, y, z } = world.player;
      return [x, x + 1].map(tx => {
        const point = gc.scene._worldScreenPoint(tx, y, z);
        const picked = gc.scene._pickWorldTile(point.x, point.y);
        return { inside: !!world.underMountain, target: { x: tx, y, z }, picked };
      });
    });
    report.floor.push(...probes);
    for (const p of probes) {
      assert.equal(p.inside, inside);
      assert.deepEqual(p.picked, p.target);
    }
  }
  async function checkForge(phase, hot, threeD = false) {
    await page.waitForFunction(({ phase, hot, threeD }) => {
      const { world, gc } = window.__uo;
      const h = world.minocForges?.hearths[0];
      if (!h || world.minocForges.phase !== phase || h.heat !== Number(hot)) return false;
      const hammer = world.nodeUORegional.audio?.emitters.some(e => e.serial === h.serial && e.soundId === 42);
      if (!!hammer !== hot) return false;
      if (threeD) {
        const stats = gc.scene.viewOverlay?.diagnostics?.().graphics;
        return stats?.forgeCount === 1 && (hot ? stats.forgePower >= 1 : stats.forgePower === 0);
      }
      const lease = gc.scene._terrainAtmosphere?.forges?.active.get(h.serial);
      return lease?.light && (hot ? lease.sprite.tint === 0xffffff : lease.sprite.tint !== 0xffffff);
    }, { phase, hot, threeD }, { timeout: 12500 });
    (report.fires ??= []).push({ phase, hot, threeD });
  }
  async function photo(name) {
    await page.evaluate(() => window.__uo.gc.scene._field.photoMode());
    await page.waitForTimeout(330);
    const dl = page.waitForEvent('download');
    await page.evaluate(() => window.__uo.gc.scene._field.save());
    await (await dl).saveAs(path.join(out, name + '.png'));
    await page.evaluate(() => window.__uo.gc.scene._field.endPhoto());
  }

  async function cmd(command) {
    await page.evaluate(async (command) => {
      const { buildUnicodeSpeech } = await import('/src/net/outgoing.js');
      window.__uo.net.send(buildUnicodeSpeech(command));
    }, command);
    await page.waitForTimeout(780);
  }

  async function three(name) {
    await page.mouse.click(1, 1);
    await page.keyboard.press('F8');
    await page.locator('.uo-diorama[data-ready=true]').waitFor({ timeout: 90000 });
    await checkForge('banked', false, true);
    await page.keyboard.press('KeyH');
    const a = await page.evaluate(async () => {
      let { playerYaw } = await import('/src/renderer/diorama-walk.js');
      return playerYaw(window.__uo.world.player);
    });
    const delta = 0.93 - a;
    const rot = Math.round(Math.atan2(Math.sin(delta), Math.cos(delta)) / 0.1);
    console.log('rotate', rot, a);
    for (let i = 0; i < Math.abs(rot); i++) await page.keyboard.press(rot > 0 ? 'ArrowRight' : 'ArrowLeft');
    await page.waitForTimeout(1400);
    await shot(name + '-eyes');
    await page.keyboard.press('KeyT');
    await page.waitForTimeout(1100);
    await shot(name + '-shoulder');
    await page.keyboard.press('F8');
    await page.waitForTimeout(1400);
  }
  const serial = await page.evaluate(() => window.__uo.world.player.serial);
  await lab.request('stats', { serial, str: 1000, dex: 105, int: 115, skill: '100' });
  await page.evaluate(async () => {
    const { profile } = await import('/src/managers/profile-manager.js');
    profile.set('graphics.atmosphereProfile', 'cinematic');
    profile.set('video.enhanced2D', true);
    profile.set('video.fieldWeather', 'full');
    profile.set('graphics.effectsQuality', 'high');
  });
  const mission = 0x4d494e43,
    newspaper = 0x48455244;
  async function respond(id, n, entry) {
    await page.waitForFunction((id) => window.__uo.gc.scene._ui.gumps.some((g) => g.gumpSerial === id), id, {
      timeout: 28000,
    });
    const data = await page.evaluate(
      ([id, n, entry]) => {
        const g = window.__uo.gc.scene._ui.gumps.find((g) => g.gumpSerial === id);
        let data = g.children
          .map((c) => c._rawText || c.text || '')
          .filter((e) => e && typeof e === 'string')
          .join('/');
        g.respond({ buttonId: n, switches: [], textEntries: entry ? [{ id: 1, text: entry }] : [] });
        g.close();
        return data;
      },
      [id, n, entry],
    );
    await page.waitForTimeout(800);
    console.log('gump', id, n, data.slice(0, 164));
    return data;
  }
  await cmd('[gmland minoc');
  await shot('dispatch');
  await respond(mission, 3);
  await page.waitForFunction(
    () => window.__uo.world.underMountain === true && window.__uo.world.player.x === 2564,
  );
  await page.waitForTimeout(2000);
  await page.evaluate(async () => (await import('/src/renderer/camera.js')).camera.setZoom(1.55));
  await visit('shaft', 2566, 485, 0);
  await checkGround(true);
  await checkForge('banked', false);
  // Combat continues during the camera and newspaper checks. Verify
  // the full wave now, then target only surviving members of that wave.
  const wave = await page.waitForFunction(() => {
    const ids = [...window.__uo.world.mobiles.values()].filter(m => /\borc/i.test(m.name)).map(m => m.serial);
    return ids.length >= 3 && ids;
  }, undefined, { timeout: 10000 });
  const mobIds = await wave.jsonValue();
  await wave.dispose();
  assert.equal(mobIds.length, 3);
  await photo('miners');
  if (camera) {
    await three('mine');
    await lab.request('heal', { serial });
  }
  await page.evaluate(async () => (await import('/src/renderer/camera.js')).camera.setZoom(1));

  await cmd('[gmland minoc');
  await shot('brief');
  await respond(mission, 5);
  await shot('paper');
  await respond(newspaper, 3);
  await respond(newspaper, 11, 'North Shaft needs a healer. Meet Mara at the mine.');
  await shot('classified');
  assert.match(await respond(newspaper, 0), /North Shaft needs a healer/);
  for (const id of mobIds) {
    if (!await page.evaluate(id => window.__uo.world.mobiles.has(id), id)) continue;
    await cmd('[kill');
    await page.evaluate(async (id) => {
      const { targetManager } = await import('/src/managers/target-manager.js');
      const m = window.__uo.world.mobiles.get(id);
      if (!m || !targetManager.active) throw Error('Missing raid monster or cursor');
      targetManager.pickEntity({ ...m, graphic: m.body });
    }, id);
    await page.waitForTimeout(600);
  }
  await cmd('[gmland minoc');
  assert.match(await respond(mission, 0), /0 raiders left/);
  await visit('vein', 2574, 478, 0);
  await checkGround(true);
  async function use(name) {
    return await page.evaluate(async (name) => {
      const { buildUseReq } = await import('/src/net/outgoing.js');
      const { world: w, net } = window.__uo;
      const obj =
        name === 'Mara'
          ? [...w.mobiles.values()].find((m) => m.name?.includes('Mara'))
          : [...w.items.values()].find(
              (i) => i.x === 2575 && i.y === 478 && !i.parent && i.itemId === 0x19b9,
            );
      if (!obj) throw Error('Missing ' + name);
      net.send(buildUseReq(obj.serial));
      return obj.serial;
    }, name);
  }
  console.log('picked', await use('Ore'));
  await page.waitForTimeout(500);
  await page.evaluate(async () => (await import('/src/renderer/camera.js')).camera.setZoom(2));
  await visit('return', 2564, 486, 0);
  await checkGround(true);
  await checkForge('banked', false);
  await photo('forge-cold');
  console.log('turn-in', await use('Mara'));
  await checkForge('relit', true);
  await photo('forge-lit');
  if (camera) {
    await page.keyboard.press('F8');
    await page.locator('.uo-diorama[data-ready=true]').waitFor({ timeout: 90000 });
    await checkForge('relit', true, true);
    await page.keyboard.press('KeyH');
    const angle = await page.evaluate(async () => {
      const { playerYaw } = await import('/src/renderer/diorama-walk.js');
      return playerYaw(window.__uo.world.player);
    });
    // Frame both Mara and the coals from the turn-in tile.
    const turn = Math.atan2(-3, -2) - angle;
    const steps = Math.round(Math.atan2(Math.sin(turn), Math.cos(turn)) / .1);
    for (let i = 0; i < Math.abs(steps); i++) await page.keyboard.press(steps > 0 ? 'ArrowRight' : 'ArrowLeft');
    for (let i = 0; i < 4; i++) await page.keyboard.press('ArrowDown');
    await page.waitForTimeout(550);
    await shot('forge-eyes');
    await page.keyboard.press('F8');
    await page.waitForTimeout(850);
  }
  await page.evaluate(async () => (await import('/src/renderer/camera.js')).camera.setZoom(1));
  await cmd('[gmland minoc');
  await shot('victory');
  assert.match(await respond(mission, 5), /The road is open/);
  await shot('headline');
  assert.match(await respond(newspaper, 0), /brought the last cart/);
  report.outcome = 'Road reopened, carrier named in the Herald';
  report.camera = camera;
  await cmd('[gmland minoc stop');
  await visit('exit', 2560, 504, 0);
  await checkGround(false);
  assert.equal(await page.evaluate(() => window.__uo.world.underMountain), false);
}
