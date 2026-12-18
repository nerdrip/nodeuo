import assert from 'node:assert/strict';

// Keep observations in a Playwright handle. No game hooks, texture lookups
// or per-frame round trips between the browser and the audit process.
async function observe({ action, dx, distance }) {
  const { world, gc } = window.__uo;
  const { assets } = await import('/src/assets/asset-manager.js');
  const { movementStats: movement } = await import('/src/managers/walker.js');
  const { clientPerfStats } = await import('/src/core/game-controller.js');
  const player = world.player;
  const actor = () => gc.scene._mobiles.sprites.get(player.serial);
  const frame = () => new Promise(resolve => requestAnimationFrame(resolve));
  const live = sp => sp?.visible && sp.renderable && sp.alpha > 0 && sp.parent && !sp.destroyed
    && sp.texture && !sp.texture.destroyed && !sp.texture.source.destroyed;
  const idle = () => !movement.pending && player.offsetEndAt <= performance.now() && actor()?._anim.action === 'idle';
  const deadline = performance.now() + 5000;
  while (!idle() && performance.now() < deadline) await frame();
  if (!idle() || !live(actor()._sprite)) throw Error('Expected the player at rest before ' + action);

  const layers = [...player.equipment.keys()].filter(layer =>
    layer > 0 && layer !== 21 && layer < 25 && !(actor()._coveredLayers & (1 << layer)));
  const tracks = [0, ...layers].map(layer => ({
    layer, item: player.equipment.get(layer)?.itemId, frames: new Set(), pages: new Set(),
    compact: 0, strip: 0, native: 0, missing: 0,
  }));
  const { x, y } = player;
  const { sent, acks, rejects, historyIndex } = movement;
  const groups = new Set(), frames = [], updates = [];
  let start, previous, firstBodyMs, firstDressedMs;
  let bodyGaps = 0, layerGaps = 0, lostOutfit = 0, terrainGaps = 0, waiting = 0, dressed = 0;
  function sample() {
    const now = performance.now();
    if (player.x === x || player.offsetEndAt <= now) return;
    start ??= player.offsetStartAt;
    if (previous != null) frames.push(now - previous);
    previous = now;
    updates.push(clientPerfStats.updateMs);
    const tile = ((player.y >> 3) << 16) | (player.x >> 3);
    if (!gc.scene._tiles.visuals.get(tile)?.ready) terrainGaps++;
    const vis = actor();
    if (!vis?.container.visible || !live(vis._sprite)) {
      bodyGaps++;
      return;
    }
    // A cold gait can retain its last intact standing pose. It is visible
    // but does not count towards movement or compact page coverage.
    const anim = vis._anim;
    if (anim.action !== action || anim._currentTex !== vis._sprite.texture) {
      waiting++;
      return;
    }
    firstBodyMs ??= now - start;
    groups.add(anim._currentGroupId);
    let complete = true;
    for (const track of tracks) {
      const sp = track.layer ? vis._equipSprites.get(track.layer) : vis._sprite;
      if (!live(sp) || sp.parent !== vis.container || (track.layer && sp._uoMobileItem !== track.item)) {
        complete = false;
        track.missing++;
        continue;
      }
      const tex = sp.texture;
      const key = tex._uoAtlasPageKey;
      const info = assets._atlasPageTelemetry.get(key);
      if (!info || assets._atlasPages.get(key)?.source !== tex.source) throw Error('Untracked Classic frame ' + key);
      const type = info.url?.startsWith('/assets/classic-poses/') ? 'compact' : info.compact ? 'strip' : 'native';
      track[type]++;
      track.pages.add(key);
      track.frames.add(tex.uid);
    }
    if (complete) {
      firstDressedMs ??= now - start;
      dressed++;
    } else {
      layerGaps++;
      if (firstDressedMs != null) lostOutfit++;
    }
  }
  async function scan(stopping) {
    const until = performance.now() + (stopping ? 3000 : 8000);
    while (performance.now() < until) {
      await frame();
      sample();
      if (stopping ? idle() : (player.x - x) * dx >= distance || movement.rejects !== rejects) break;
    }
  }
  function result() {
    const trace = movement.history;
    const events = Array.from({ length: (movement.historyIndex - historyIndex) & 0xffff },
      (_, i) => trace[(historyIndex + i) % trace.length]);
    const confirmed = new Set(events.filter(e => e.kind === 'ack-release').map(e => e.seq));
    const confirmedSteps = events.filter(e => e.kind === 'walk' && !!e.run === (action === 'run')
      && confirmed.has(e.seq)).length;
    const ms = value => Number.isFinite(value) ? +value.toFixed(2) : null;
    const p95 = values => ms(values.sort((a, b) => a - b)[Math.ceil(values.length * 0.95) - 1]);
    return {
      body: player.body, from: [x, y], to: [player.x, player.y], steps: (player.x - x) * dx, confirmedSteps,
      sent: movement.sent - sent, acks: movement.acks - acks, rejects: movement.rejects - rejects,
      stopped: idle(), samples: updates.length, groups: [...groups], waiting, dressed,
      firstBodyMs: ms(firstBodyMs), firstDressedMs: ms(firstDressedMs), frameP95: p95(frames), updateP95: p95(updates),
      bodyGaps, layerGaps, lostOutfit, terrainGaps,
      tracks: tracks.map(track => ({ ...track, frames: track.frames.size, pages: [...track.pages] })),
    };
  }
  return { scan, result };
}

export async function mobileStrides(page, report) {
  assert.equal(report.pack, 'classic');
  report.strides = {};
  const distance = 6;
  for (const [action, key, dx] of [['walk', 'ArrowRight', 1], ['run', 'ArrowLeft', -1]]) {
    const probe = await page.evaluateHandle(observe, { action, dx, distance });
    try {
      try {
        if (action === 'run') await page.keyboard.down('Shift');
        await page.keyboard.down(key);
        await probe.evaluate(p => p.scan(false));
      } finally {
        await page.keyboard.up(key);
        if (action === 'run') await page.keyboard.up('Shift');
      }
      await probe.evaluate(p => p.scan(true));
      const row = report.strides[action] = await probe.evaluate(p => p.result());
      const { tracks, ...summary } = row;
      console.log(action, JSON.stringify({ ...summary, tracks: tracks.map(({ pages: _pages, ...counts }) => counts) }));
    } finally {
      await probe.dispose();
    }
  }
  for (const [action, row] of Object.entries(report.strides)) {
    assert.ok(row.stopped && row.steps >= distance && row.confirmedSteps >= distance, action + ' steps');
    assert.equal(row.rejects, 0, action + ' movement rejected');
    assert.equal(row.bodyGaps, 0, action + ' body missing');
    assert.equal(row.terrainGaps, 0, action + ' terrain missing');
    assert.equal(row.lostOutfit, 0, action + ' lost visible layers after first complete pose');
    assert.ok(row.groups.some(group => (action === 'run' ? [2, 3] : [0, 1]).includes(group)), action + ' group');
    assert.ok(row.tracks.length > 1 && row.dressed > 1, action + ' missing outfit');
    for (const track of row.tracks) assert.ok(track.frames > 1, action + ' frozen layer ' + track.layer);
  }
}
