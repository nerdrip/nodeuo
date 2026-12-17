import assert from 'node:assert/strict';

// Use the disposable shard's original clothing. The server owns both moves,
// including the serial, wearer and backpack. Reading the submitted frame
// must not fetch an extra atlas or change the player's animation clock.
export async function mobileWardrobe(page, report) {
  report.wardrobe = await page.evaluate(async () => {
    const { world, gc } = window.__uo;
    const { assets } = await import('/src/assets/asset-manager.js');
    const { dragDrop } = await import('/src/managers/drag-drop.js');
    const { spriteLeaseValid } = await import('/src/renderer/sprite-pool.js');
    const { LAYER_BACKPACK, LAYER_ROBE, LAYER_SHIRT, LAYER_TORSO, LAYER_PANTS, LAYER_SHOES } =
      await import('/src/shared/layers.js');
    if (!['localhost', '127.0.0.1'].includes(location.hostname) || !new URL(location.href).searchParams.has('gmLand')
        || assets.graphicsVersion !== 'classic') throw Error('Wardrobe audit requires a local Classic GM Land session');

    const player = world.player;
    const pack = player.equipment.get(LAYER_BACKPACK)?.serial;
    if (!pack || dragDrop.isHolding()) throw Error('Wardrobe audit needs a backpack and an empty cursor');
    const clothing = [LAYER_ROBE, LAYER_SHIRT, LAYER_TORSO, LAYER_PANTS, LAYER_SHOES];
    const visible = sp => sp?.visible && sp.renderable && sp.alpha > 0 && !sp.destroyed && !!sp.parent;
    const started = performance.now();
    let samples = 0, missingBody = 0;
    async function waitForOutfit(stage, ready) {
      const deadline = performance.now() + 12_000;
      while (performance.now() < deadline) {
        await new Promise(resolve => requestAnimationFrame(resolve));
        const actor = gc.scene._mobiles.sprites.get(player.serial);
        samples++;
        if (!visible(actor?._sprite) || !actor.container.visible || actor._sprite.texture?.destroyed) {
          missingBody++;
          continue;
        }
        // Compare frame zero across the two reads. Random fidgets should
        // neither trigger a false mismatch nor force a pose change.
        if (!(player.offsetEndAt > performance.now()) && !player.queuedStepCount
            && actor._equipRevision === player._equipmentRevision && actor._anim.action === 'idle'
            && actor._equipFrame === 0 && actor._anim.frame === 0 && ready(actor)) return actor;
      }
      throw Error('Wardrobe did not settle at ' + stage + ' with layers ' + [...player.equipment.keys()]);
    }

    function graphic(sp) {
      const tex = sp.texture;
      const key = tex._uoAtlasPageKey;
      const atlas = assets._atlasPages.get(key);
      if (!atlas || tex.destroyed || tex.source?.destroyed || atlas.source !== tex.source
          || !(tex._uoLiveSpriteRefs > 0) || !assets._atlasPageUseCounts.get(key)) {
        throw Error('Invalid live wardrobe frame on ' + key);
      }
      const f = tex._uoAtlasOriginalFrame ?? tex.frame;
      return { key, frame: [f.x, f.y, f.width, f.height], refs: tex._uoLiveSpriteRefs };
    }
    function snapshot(actor) {
      const layers = [];
      for (const [layer, sp] of actor._equipSprites) {
        if (!visible(sp)) continue;
        const item = player.equipment.get(layer);
        if (!item || item.itemId !== sp._uoMobileItem || item.hue !== sp._uoMobileDye || sp.parent !== actor.container)
          throw Error('Wrong clothing on layer ' + layer);
        layers.push({ layer, serial: item.serial, itemId: item.itemId, hue: item.hue, ...graphic(sp) });
      }
      layers.sort((a, b) => a.layer - b.layer);
      const { pages, payloadBytes, loads, compactPages } = assets.atlasPageStats;
      const mobilePages = [];
      let mobileLoads = 0;
      for (const [key, info] of assets._atlasPageTelemetry) {
        if (info.kind !== 'mobiles') continue;
        // Full pages keep their cumulative counters after unloading. Only
        // resident full and compact pages count towards the current size.
        mobileLoads += info.loads ?? 0;
        const page = assets._atlasPages.get(key);
        if (!page) continue;
        const levels = page.source.resource;
        const bytes = Array.isArray(levels) && levels.length && levels.every(v => v?.byteLength > 0)
          ? levels.reduce((total, mip) => total + mip.byteLength, 0) : assets._atlasPageBytes.get(key);
        mobilePages.push({ key, bytes, refs: assets._atlasPageUseCounts.get(key) ?? 0, compact: !!info.compact });
      }
      const { calls, hits, misses, pageMisses, created, cycles } = assets.mobileFrameStats;
      return {
        ms: Math.round(performance.now() - started), revision: player._equipmentRevision,
        body: graphic(actor._sprite), layers, pose: [actor._equipGroup, actor._equipDirection, actor._equipFrame],
        atlas: { pages, payloadBytes, loads, compactPages, mobileLoads, mobilePages,
          mobileBytes: mobilePages.reduce((sum, p) => sum + p.bytes, 0),
          mobileCompactPages: mobilePages.filter(p => p.compact).length },
        animation: { cached: assets._mobileTextures.size, calls, hits, misses, pageMisses, created, cycles },
      };
    }
    function pixels(actor) {
      // Pixi renders a container's children. Isolate the untinted crop from
      // any inherited visibility or transforms on pooled world sprites.
      const stage = new gc.world.constructor();
      stage.addChild(new actor._sprite.constructor(actor._equipSprites.get(layer).texture));
      try {
        return gc.app.renderer.extract.pixels({ target: stage, resolution: 1 }).pixels.slice();
      } finally {
        stage.destroy({ children: true });
      }
    }

    const initial = await waitForOutfit('before', actor => clothing.some(slot => visible(actor._equipSprites.get(slot))));
    const layer = clothing.find(slot => visible(initial._equipSprites.get(slot)));
    const item = player.equipment.get(layer);
    const before = snapshot(initial);
    const original = pixels(initial);
    const settledAt = performance.now() + 4000;
    const stationary = await waitForOutfit('idle', actor => performance.now() >= settledAt
      && before.layers.every(row => visible(actor._equipSprites.get(row.layer))));
    const idle = snapshot(stationary);
    const matches = data => data.length === original.length && data.every((value, i) => value === original[i]);
    const idleIdentical = matches(pixels(stationary));
    const old = stationary._equipSprites.get(layer);
    const lease = old._uoPoolGeneration;
    if (!dragDrop.tryLift({ ...item, layer, amount: 1 })) throw Error('Could not lift worn item');
    dragDrop.dropToContainer(pack, 65535, 65535);
    let stowed, detached, lifted;
    try {
      const actor = await waitForOutfit('stowed', current => !player.equipment.has(layer)
        && world.items.get(item.serial)?.parent === pack && !current._equipSprites.has(layer));
      stowed = snapshot(actor);
      detached = !spriteLeaseValid(old, lease);
      await new Promise(resolve => setTimeout(resolve, 650));
    } finally {
      const carried = world.items.get(item.serial);
      if (carried?.parent === pack && !player.equipment.has(layer)) {
        lifted = dragDrop.tryLift({ ...carried, amount: 1, layer });
        if (lifted) dragDrop.dropToEquip(player.serial, layer);
      }
    }
    if (!lifted) throw Error('Could not lift stowed item');
    const final = await waitForOutfit('restored', actor => player.equipment.get(layer)?.serial === item.serial
      && idle.layers.every(row => visible(actor._equipSprites.get(row.layer))));
    const restored = snapshot(final);
    const current = pixels(final);
    return {
      layer, before, idle, stowed, restored, detached, samples, missingBody, idleIdentical,
      paintedPixels: original.reduce((n, value, i) => n + Number(i % 4 === 3 && value > 0), 0),
      identical: matches(current),
    };
  });

  const { layer, before, idle, stowed, restored, detached, missingBody, paintedPixels, identical } = report.wardrobe;
  assert.ok(detached && !stowed.layers.some(row => row.layer === layer), 'Stowed layer still attached');
  assert.notEqual(stowed.revision, idle.revision);
  assert.notEqual(restored.revision, stowed.revision);
  assert.deepEqual(idle.pose, before.pose);
  assert.deepEqual(restored.pose, before.pose);
  const outfit = snapshot => snapshot.layers.map(row => [row.layer, row.serial, row.itemId, row.hue, row.frame]);
  assert.deepEqual(outfit(restored), outfit(idle), 'Visible equipment changed after re-equipping');
  assert.equal(missingBody, 0, 'Body disappeared during a wardrobe change');
  assert.equal(restored.atlas.mobileLoads, idle.atlas.mobileLoads, 'Re-equipping reloaded a mobile atlas');
  assert.ok(paintedPixels > 0 && report.wardrobe.idleIdentical && identical, 'Wardrobe pixels differ or are empty');
  console.log('Classic wardrobe', { layer, paintedPixels, mobilePages: restored.atlas.mobilePages.length,
    mobileMiB: +(restored.atlas.mobileBytes / 1048576).toFixed(2),
    mobileLoads: [before, idle, stowed, restored].map(row => row.atlas.mobileLoads) });
}
