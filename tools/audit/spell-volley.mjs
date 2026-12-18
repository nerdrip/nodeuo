import assert from 'node:assert/strict';
import { damagePacket, graphicalEffect, huedEffect, mobileIncoming, playerAnimation } from '../../packages/protocol/src/index.js';
import { classicPacketForClient } from '../../apps/server/src/net/classic-packet-compatibility.js';

// The shard supplies the scene, clock and real art. Inject only incoming
// visual packets locally. No spells, targets or damage go to the server.
async function measure({ arrows, bolts, flood }) {
  const { world, gc, net } = window.__uo;
  if (!new URL(location.href).searchParams.has('gmLand') || location.hostname !== 'localhost')
    throw Error('This probe requires a disposable local scene');
  const { assets } = await import('/src/assets/asset-manager.js');
  const { clientPerformanceGovernor } = await import('/src/shared/runtime-governor.js');
  const fx = gc.scene._effects;
  const next = () => new Promise(resolve => requestAnimationFrame(resolve));
  const idle = async () => {
    const deadline = performance.now() + 6000;
    do { await next(); } while (fx.effects.length && performance.now() < deadline);
    if (fx.effects.length) throw Error('Spell effects failed to drain');
  };
  const dispatch = packets => { for (const packet of packets) net._dispatch(Uint8Array.from(packet)); };
  await idle();
  const original = fx.tick;
  const keys = ['currentAnimatedGraphic', 'staticTextureSync', 'staticTexture'];
  const saved = new Map(keys.map(k => [k, assets[k]]));
  const samples = [];
  let active = false;
  let row;
  for (const [k, fn] of saved) {
    assets[k] = function(...args) {
      if (active) row[k]++;
      return fn.apply(this, args);
    };
  }
  fx.tick = function(...args) {
    active = true;
    const start = performance.now();
    try { original.apply(this, args); }
    finally { active = false; }
    if (!this.effects.length) return;
    row.times.push(performance.now() - start);
    let arrows = 0, bolts = 0, embers = 0;
    for (const e of this.effects) {
      if (e._lightning) bolts++;
      if (e._ember) embers++;
      if (e.sprite?.visible && e.sprite.renderable && !e.sprite.texture.destroyed && e.info.type === 0) arrows++;
    }
    row.arrows = Math.max(row.arrows, arrows);
    row.bolts = Math.max(row.bolts, bolts);
    row.embers = Math.max(row.embers, embers);
    row.arrowFrames += arrows;
  };
  try {
    for (let round = 0; round < 3; round++) {
      row = { round, pressure: clientPerformanceGovernor.level, arrows: 0, bolts: 0, embers: 0, arrowFrames: 0,
        currentAnimatedGraphic: 0, staticTextureSync: 0, staticTexture: 0, times: [] };
      samples.push(row);
      active = true;
      dispatch(arrows);
      dispatch(bolts);
      active = false;
      await idle();
      row.ticks = row.times.length;
      row.times.sort((a, b) => a - b);
      row.tickP95ms = row.times[Math.ceil(row.ticks * .95) - 1];
      delete row.times;
    }
  } finally {
    delete fx.tick;
    for (const k of keys) delete assets[k];
  }

  dispatch(flood);
  const own = world.player.serial;
  const overflow = { sent: flood.length, cap: fx._effectLimit(), active: fx.effects.length,
    retainedPlayer: fx.effects.some(e => e.info.targetSerial === own),
    recent: fx.effects.filter(e => e.info.sourceSerial >= 0x30000000 + flood.length - 32).length };
  await idle();
  return { samples, overflow, remaining: fx.effects.length };
}

export async function spellVolley(page, report, shot) {
  const { x, y, z, serial } = await page.evaluate(() => {
    const { x, y, z, serial } = window.__uo.world.player;
    return { x, y, z, serial };
  });
  const arrows = Array.from({ length: 60 }, (_, i) => {
    const lane = i % 15 - 7, side = i % 2 ? 6 : -6;
    return [...graphicalEffect({ kind: 0, itemId: 0x36e4, speed: 7,
      fromX: x + side + lane, fromY: y - side + lane, fromZ: z + 8,
      toX: x - side + lane, toY: y + side + lane, toZ: z + 8 })];
  });
  const bolt = (i, player) => [...graphicalEffect({ kind: 1, from: 0x30000000 + i, to: player ? serial : 0,
    fromX: player ? x : x + i % 7 - 3, fromY: player ? y : y + i % 5 - 2, fromZ: z })];
  const bolts = Array.from({ length: 16 }, (_, i) => bolt(i, false));
  const flood = Array.from({ length: 240 }, (_, i) => bolt(i, i === 0));
  const result = report.volley = await page.evaluate(measure, { arrows, bolts, flood });
  console.log('Spell volley', JSON.stringify(result));
  for (const row of result.samples) {
    assert.equal(row.arrows, arrows.length);
    assert.equal(row.bolts, bolts.length);
    assert.ok(row.arrowFrames > 0);
    assert.ok(row.currentAnimatedGraphic <= row.ticks + 1, 'Expected one clock per simultaneous volley');
    assert.ok(row.staticTextureSync <= row.currentAnimatedGraphic);
    assert.ok(row.staticTexture <= row.staticTextureSync);
  }
  assert.equal(result.overflow.active, result.overflow.cap);
  assert.equal(result.overflow.retainedPlayer, true);
  assert.equal(result.overflow.recent, 32);
  assert.equal(result.remaining, 0);
  result.battle = await battle(page, x, y, z, shot);
}

// Exercise the renderer and damage text together, separately from the
// clock counters above. These actors only exist in the disposable client.
async function battle(page, x, y, z, shot) {
  const client = { clientVersion: { major: 7, minor: 0, revision: 99, patch: 0 } };
  const actors = Array.from({ length: 32 }, (_, i) => {
    const serial = 0x30001000 + i;
    const dx = (i < 16 ? -1 : 1) * (3 + i % 4);
    const dy = 2 * Math.floor((i % 16) / 4) - 3;
    const equipment = [[22, 7939], [6, 5912], [1, 3834]].map(([layer, itemId]) => ({
      layer, itemId, serial: 0x70000000 + i * 32 + layer, hue: layer === 22 ? (i < 16 ? 53 : 115) : 0,
    }));
    const mob = { serial, x: x + dx + dy, y: y - dx + dy, z, body: 400, direction: i < 16 ? 1 : 5, equipment };
    return { ...mob, incoming: [...classicPacketForClient(client, mobileIncoming(mob))],
      cast: [...playerAnimation({ serial, action: 16, frameCount: 7 })], hit: [...damagePacket({ serial, amount: 10 + i })] };
  });
  const spells = actors.map((a, i) => {
    // Reverse the columns across the gap for equal flight distances.
    const b = actors[i ^ 19];
    return [...huedEffect({ kind: 0, from: a.serial, to: b.serial, itemId: 0x36d4, speed: 5, explodes: 1,
      fromX: a.x, fromY: a.y, fromZ: z, toX: b.x, toY: b.y, toZ: z })];
  });
  const strikes = actors.filter((_, i) => i % 4 === 3).map(a => [...graphicalEffect({
    kind: 1, from: a.serial, to: a.serial, fromX: a.x, fromY: a.y, fromZ: z, toX: a.x, toY: a.y, toZ: z,
  })]);
  const send = packets => page.evaluate(list => {
    for (const packet of list) window.__uo.net._dispatch(Uint8Array.from(packet));
  }, packets);
  const ids = actors.map(a => a.serial);
  await send(actors.map(a => a.incoming));
  await page.waitForFunction(serials => serials.every(id => {
    const actor = window.__uo.gc.scene._mobiles.sprites.get(id);
    return actor?._sprite?.visible && actor._equipSprites.get(22)?.visible;
  }), ids, { timeout: 15000 });
  await send(actors.map(a => a.cast));
  await page.waitForFunction(serials => serials.every(id => {
    const actor = window.__uo.gc.scene._mobiles.sprites.get(id);
    return actor._anim._currentGroupId === 16 && actor._equipGroup === 16;
  }), ids, { timeout: 5000 });
  // Count every impact packet even if taking the screenshot outlasts
  // a complete explosion on a slower machine.
  const impacts = await page.evaluateHandle(async () => {
    const { bus } = await import('/src/core/event-bus.js');
    const hits = new Set();
    const off = bus.on('fx:graphic', e => {
      if (e.type === 2 && e.graphic === 0x36cb) hits.add(e.sx + ',' + e.sy);
    });
    return { hits, off };
  });
  await send(spells);
  await page.waitForFunction(count => {
    const active = window.__uo.gc.scene._effects.effects;
    return active.filter(e => e.sprite?.visible && e.t >= .2 && e.info.type === 0).length === count;
  }, ids.length, { timeout: 5000 });
  await shot('volley');
  await page.waitForFunction(({ probe, targets }) => targets.every(p => probe.hits.has(p)),
    { probe: impacts, targets: actors.map(a => a.x + ',' + a.y) }, { timeout: 5000 });
  const explosions = await impacts.evaluate(p => { p.off(); return p.hits.size; });
  await impacts.dispose();
  await send([...strikes, ...actors.map(a => a.hit)]);
  await page.waitForFunction(serials => {
    const { _worldText, _effects } = window.__uo.gc.scene;
    return _effects.effects.filter(e => e._lightning?.visible).length === 8 &&
      serials.every((id, i) => _worldText.entries.some(e => e.serial === id && e.node?.text === '-' + (10 + i)));
  }, ids, { timeout: 5000 });
  await shot('impacts');
  await page.waitForFunction(serials => {
    const { _effects, _worldText } = window.__uo.gc.scene;
    return !_effects.effects.length && !_worldText.entries.some(e => serials.includes(e.serial));
  }, ids, { timeout: 8000 });
  return { casters: ids.length, projectiles: spells.length, explosions, strikes: strikes.length, damageLabels: ids.length, drained: true };
}
