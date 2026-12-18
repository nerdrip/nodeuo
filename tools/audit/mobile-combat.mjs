import assert from 'node:assert/strict';
import { playerAnimation } from '../../packages/protocol/src/index.js';

// Keep the clock, equipment, loader and renderer untouched. Only the
// incoming packet is synthetic. Observe the sprites mounted by the game.
export async function observe({ group, packet }) {
  const { world, gc, net } = window.__uo;
  const { assets } = await import('/src/assets/asset-manager.js');
  const { WORN_LAYERS } = await import('/src/shared/layers.js');
  if (!['localhost', '127.0.0.1'].includes(location.hostname) || !new URL(location.href).searchParams.has('gmLand')
      || assets.graphicsVersion !== 'classic') throw Error('Combat poses require a local Classic GM Land session');
  const player = world.player;
  const actor = gc.scene._mobiles.sprites.get(player.serial);
  const anim = actor._anim;
  const next = () => new Promise(resolve => requestAnimationFrame(resolve));
  const live = sp => actor.container.visible && actor.container.renderable && actor.container.alpha > 0
    && sp?.visible && sp.renderable && sp.alpha > 0
    && sp.parent === actor.container && !sp.destroyed && sp.texture && !sp.texture.destroyed && !sp.texture.source.destroyed;
  // As the fighting stance streams in, a late outer layer can cover
  // another garment. Capture the expected outfit only once it has settled.
  const exposed = () => WORN_LAYERS.filter(layer => player.equipment.has(layer) && !(actor._coveredLayers & (1 << layer)));
  const idle = () => player.offsetEndAt <= performance.now() && anim.action === 'idle'
    && anim._currentTex === actor._sprite?.texture && live(actor._sprite)
    && exposed().every(layer => {
      const sp = actor._equipSprites.get(layer);
      return live(sp) && sp._uoMobileItem === player.equipment.get(layer).itemId;
    });
  const deadline = performance.now() + 5000;
  while (!idle() && performance.now() < deadline) await next();
  if (!idle()) throw Error('Expected dressed player at rest before group ' + group);
  const layers = exposed();
  const tracks = [0, ...layers].map(layer => ({
    layer, item: player.equipment.get(layer)?.itemId, frames: new Set(), pages: new Set(),
    compact: 0, strip: 0, native: 0, missing: 0, cachedFrames: 0,
  }));
  function sprite(track) {
    if (!track.layer) return actor._sprite;
    const sp = actor._equipSprites.get(track.layer);
    return sp?._uoMobileItem === track.item ? sp : null;
  }

  // The first play may benefit from other groups sharing an atlas page.
  // Measure actual residency instead of assuming every first play is cold.
  const pages = new Set(assets._atlasPages.keys());
  const cached = new Set([...assets._mobileTextures.values()].map(value => value.texture.uid));
  const frames = new Set(), dressedFrames = new Set();
  const idlePages = tracks.map(track => sprite(track).texture._uoAtlasPageKey);
  return async function play() {
    let firstBodyMs, firstDressedMs;
    let samples = 0, waiting = 0, bodyGaps = 0, layerGaps = 0, outOfSync = 0;
    const start = performance.now();
    net._dispatch(Uint8Array.from(packet));
    if (anim.action !== group) throw Error('Animation packet ignored for group ' + group);
    while (performance.now() - start < 5000) {
      await next();
      if (anim.action !== group) break;
      const elapsed = performance.now() - start;
      const rendered = anim._currentGroupId === group && anim._currentTex === actor._sprite?.texture
        && live(actor._sprite);
      // An intact standing pose held during a cold load is visible but is
      // not an attack. Check the first non-combat pose separately below.
      let complete = true;
      for (const track of tracks) {
        const sp = sprite(track);
        if (!live(sp)) {
          track.missing++;
          if (track.layer) complete = false;
          else bodyGaps++;
          continue;
        }
        if (!rendered) continue;
        const tex = sp.texture;
        const key = tex._uoAtlasPageKey;
        const info = assets._atlasPageTelemetry.get(key);
        if (!info || assets._atlasPages.get(key)?.source !== tex.source) throw Error('Untracked Classic frame ' + key);
        const type = info.url?.startsWith('/assets/classic-poses/') ? 'compact' : info.compact ? 'strip' : 'native';
        track[type]++;
        track.pages.add(key);
        if (!track.frames.size) track.firstCached = cached.has(tex.uid);
        if (!track.frames.has(tex.uid) && cached.has(tex.uid)) track.cachedFrames++;
        track.frames.add(tex.uid);
      }
      if (!complete) layerGaps++;
      samples++;
      if (!rendered) {
        waiting++;
        continue;
      }
      firstBodyMs ??= elapsed;
      frames.add(anim.frame);
      if (actor._equipGroup !== group || actor._equipFrame !== anim.frame) outOfSync++;
      else if (complete) {
        firstDressedMs ??= elapsed;
        dressedFrames.add(anim.frame);
      }
    }
    const ms = value => Number.isFinite(value) ? +value.toFixed(2) : null;
    const handoff = {
      action: anim.action, group: anim._currentGroupId, frame: anim.frame,
      missing: tracks.filter(track => !live(sprite(track))).map(track => track.layer),
      evicted: [...new Set(idlePages)].filter(key => !assets._atlasPages.has(key)),
    };
    return {
      body: player.body, direction: anim.direction, group, samples, waiting, bodyGaps, layerGaps, outOfSync,
      ended: anim.action !== group, firstFrame: frames.values().next().value ?? null,
      firstBodyMs: ms(firstBodyMs), firstDressedMs: ms(firstDressedMs), endedMs: ms(performance.now() - start),
      firstDressedFrame: dressedFrames.values().next().value ?? null,
      frames: [...frames], dressedFrames: [...dressedFrames], handoff,
      tracks: tracks.map(track => ({ ...track, frames: track.frames.size, pages: [...track.pages],
        residentBefore: [...track.pages].filter(key => pages.has(key)) })),
    };
  };
}

export async function mobileCombat(page, report, prediction = false) {
  assert.equal(report.pack, 'classic');
  const serial = await page.evaluate(() => window.__uo.world.player.serial);
  const actions = [];
  const attack = ['attack', 9, 7], cast = ['cast', 16, 7], hit = ['hit', 20, 5];
  const simulation = 'Local 0x6E packets for the GM Land player. No server combat, damage or spell effects. Natural cache and clock.';
  let cue;
  if (prediction) {
    const probe = await import('./mobile-combat-prediction.mjs');
    const result = report.combatPrediction = {
      simulation: simulation + ' Real walk, hover over a pinned Heal shortcut and Tab. Packets sent locally after observed readiness.',
      signals: [], actions,
    };
    result.walk = await probe.peacefulStep(page);
    cue = spell => probe.cue(page, spell, result.signals);
  } else report.combatPoses = { simulation, actions };
  for (const [action, group, frameCount] of prediction ? [cast, attack, hit] : [attack, cast, hit]) {
    if (prediction && group !== 20) await cue(group === 16);
    const packet = [...playerAnimation({ serial, action: group, frameCount })];
    for (const pass of prediction ? ['predicted'] : ['first', 'repeat']) {
      const pose = await page.evaluateHandle(observe, { group, packet });
      let row;
      try {
        row = { action, pass, frameCount, ...await pose.evaluate(play => play()) };
      } finally {
        await pose.dispose();
      }
      actions.push(row);
      const { tracks, ...summary } = row;
      const sums = keys => Object.fromEntries(keys.map(key => [key, tracks.reduce((n, track) => n + track[key], 0)]));
      console.log('Combat pose', JSON.stringify({ ...summary, layers: tracks.map(t => t.layer),
        firstCachedLayers: tracks.filter(t => t.firstCached).map(t => t.layer),
        ...sums(['cachedFrames', 'compact', 'strip', 'native']) }));
    }
  }
  for (const row of actions) {
    const label = row.action + ' ' + row.pass;
    assert.ok(row.ended && row.frames.length > 1, label + ' did not play through');
    assert.ok(row.tracks.some(t => t.layer && t.layer !== 11 && t.layer !== 16), label + ' missing clothing');
    assert.equal(row.bodyGaps, 0, label + ' body missing');
    assert.equal(row.layerGaps, 0, label + ' hidden equipment');
    assert.equal(row.outOfSync, 0, label + ' equipment out of sync');
    // A random idle fidget can start on the very tick a one-shot ends.
    assert.deepEqual(row.handoff.missing, [], label + ' missing layers after the action');
    assert.deepEqual(row.dressedFrames, row.frames, label + ' incomplete poses');
    const expected = Array.from({ length: row.frameCount }, (_, i) => i);
    assert.deepEqual(row.frames, expected.slice(row.pass === 'first' ? row.firstFrame : 0), label + ' frame sequence');
    if (prediction) {
      assert.equal(row.waiting, 0, label + ' held the previous pose');
      for (const t of row.tracks) {
        assert.deepEqual(t.residentBefore, t.pages, label + ' cold page on layer ' + t.layer);
        if (t.compact) assert.ok(t.firstCached, label + ' cold first frame on layer ' + t.layer);
      }
    }
    for (const track of row.tracks) assert.equal(track.frames, row.frames.length, label + ' frozen layer ' + track.layer);
  }
}
