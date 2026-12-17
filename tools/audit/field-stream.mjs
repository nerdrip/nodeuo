import assert from 'node:assert/strict';

// Use a real server teleport and the normal adaptive settings. Measure
// visible terrain separately from idle ring requests and loaded art.
export async function fieldStream({ page, report, shot, walk = false, journey = false, wardrobe = false }) {
  report.stream = [];
  report.index = await page.evaluate(() => performance.getEntriesByType('resource')
    .filter(r => /^\/custom\/nodeuo-originals\/(?:index|runtime\/catalog)\.json$/.test(new URL(r.name).pathname) && r.decodedBodySize)
    .map(r => ({ path: new URL(r.name).pathname, encoded: r.encodedBodySize, decoded: r.decodedBodySize, ms: Math.round(r.duration) })));
  if (report.index.length) console.log('index', JSON.stringify(report.index));
  const firstLap = [
    ['mine', 2564, 486, 0],
    ['bank', 1444, 1698, 0],
    ['bridge', 1406, 1626, 28],
  ];
  if (journey) {
    firstLap.push(['docks', 1488, 1760, -2], ['yew', 664, 859, 0], ['waterfall', 1327, 535, 39],
      ['marsh', 1208, 2298, 0], ['trinsic', 1845, 2745, 0], ['moonglow', 4459, 1086, 0],
      ['vesper', 2876, 676, 0], ['skara', 643, 2067, 5], ['deceit', 5188, 578, 0]);
  }
  const route = [...firstLap];
  if (journey) route.push(...firstLap.map(([site, ...pos]) => [site + '-again', ...pos]));
  route.push(['mine-return', 2564, 486, 0]);
  for (const [site, x, y, z] of route) {
    const sample = await page.evaluate(async ({ x, y, z, journey }) => {
      const { world, gc, net } = window.__uo;
      const { buildUnicodeSpeech } = await import('/src/net/outgoing.js');
      const { clientPerfStats } = await import('/src/core/game-controller.js');
      const { assets } = await import('/src/assets/asset-manager.js');
      const { clientPerformanceGovernor } = await import('/src/shared/runtime-governor.js');
      const frames = [], cpu = [], draws = [];
      const base = { ...assets.gfxV2Stats };
      const decode = assets._decodePool.stats;
      let peakQueue = 0;
      const residency = () => {
        const pinned = new Set();
        let pinnedBytes = 0, destroyed = 0;
        for (const texture of assets._gfxV2Owners?.keys() ?? []) {
          if (texture.destroyed) destroyed++;
          if (!texture._uoLiveSpriteRefs || pinned.has(texture.source)) continue;
          pinned.add(texture.source);
          pinnedBytes += texture._uoGfxV2Bytes;
        }
        const mib = bytes => +(bytes / 1048576).toFixed(1);
        const atlas = assets.atlasPageStats;
        const pages = new Map();
        let payload = 0, mobilePayload = 0;
        for (const [key, page] of assets._atlasPages) {
          const info = assets._atlasPageTelemetry.get(key);
          const levels = page.source?.resource;
          // KTX2 is transcoded before upload. For regular images use RGBA.
          const bytes = Array.isArray(levels) && levels.length && levels.every(v => v?.byteLength > 0)
            ? levels.reduce((sum, level) => sum + level.byteLength, 0) : assets._atlasPageBytes.get(key);
          payload += bytes;
          if (info.kind === 'mobiles') mobilePayload += bytes;
          pages.set(key, {
            key, mib: mib(assets._atlasPageBytes.get(key)), format: page.source?.format,
            payloadMiB: mib(bytes),
            refs: assets._atlasPageUseCounts.get(key) ?? 0, cached: 0, live: 0,
            lastUseMs: Date.now() - (info.lastUsedAt || info.loadedAt),
          });
        }
        for (const cache of [assets._landTextures, assets._texmapTextures, assets._staticTextures,
          assets._mobileTextures, assets._gumpTextures]) {
          for (const entry of cache.values()) {
            const texture = entry.texture ?? entry;
            if (!texture._uoAtlasPageKey) continue;
            const page = pages.get(texture._uoAtlasPageKey);
            if (!page || texture.destroyed || texture.source?.destroyed) { destroyed++; continue; }
            page.cached++;
            if (texture._uoLiveSpriteRefs) page.live++;
          }
        }
        const atlasDetail = [...pages.values()];
        if (atlas.payloadBytes != null && atlas.payloadBytes !== payload) throw Error('Atlas payload accounting mismatch');
        const atlasPinnedMiB = atlasDetail.reduce((sum, p) => sum + (p.live || p.refs > p.cached ? p.mib : 0), 0);
        return {
          atlasDetail, atlasPinnedMiB, atlasPayloadMiB: mib(payload),
          mobilePayloadMiB: mib(mobilePayload),
          mobileLoads: [...assets._atlasPageTelemetry.values()]
            .reduce((n, p) => n + (p.kind === 'mobiles' ? p.loads : 0), 0),
          compactPages: atlas.compactPages ?? 0, atlasTargetMiB: mib(atlas.travelTarget ?? atlas.byteLimit),
          atlasLoads: atlas.loads ?? assets._atlasPageTelemetry.size,
          pinnedMiB: mib(pinnedBytes), atlasMiB: mib(atlas.estimatedBytes),
          atlasUsed: atlas.used, atlasPages: atlas.pages, atlasBudgetMiB: mib(atlas.byteLimit),
          atlasOverBudget: atlas.overByteBudget,
          pngMiB: mib(assets.gfxV2Stats.pngBytes ?? 0), restored: assets.gfxV2Stats.restored ?? 0,
          totalMiB: mib(assets.gfxV2Stats.liveBytes + (assets.gfxV2Stats.pngBytes ?? 0) + atlas.estimatedBytes),
          budgetMiB: mib(assets.runtimeProfile?.originalsBytes ?? 0),
          peakMiB: mib(assets.gfxV2Stats.peakBytes), liveTextures: assets.gfxV2Stats.liveTextures,
          destroyed, evicted: assets.gfxV2Stats.evicted ?? 0,
        };
      };
      const textures = () => ({
        peakQueue, active: decode.active, queued: decode.queued,
        requests: assets.gfxV2Stats.requests - base.requests,
        failures: assets.gfxV2Stats.failures - base.failures,
        decoded: assets.gfxV2Stats.decoded - base.decoded,
        shared: (assets.gfxV2Stats.shared ?? 0) - (base.shared ?? 0),
        prepared: (assets.gfxV2Stats.prepared ?? 0) - (base.prepared ?? 0),
        liveMiB: +(assets.gfxV2Stats.liveBytes / 1048576).toFixed(1),
        ...(journey && residency()),
        creatures: { ...assets._creatureStats },
      });
      const start = performance.now();
      let prev = start, arrived, centre, complete, peak = 0;
      const key = ((y >> 3) << 16) | (x >> 3);
      net.send(buildUnicodeSpeech('[go ' + x + ' ' + y + ' ' + z));
      while (performance.now() - start < 30000) {
        await new Promise(resolve => requestAnimationFrame(resolve));
        const now = performance.now(), gap = now - prev;
        prev = now;
        if (world.player.x !== x || world.player.y !== y || world.mapId !== 1) {
          complete = undefined;
          continue;
        }
        const tiles = gc.scene._tiles;
        arrived ??= now;
        peakQueue = Math.max(peakQueue, decode.queued);
        frames.push(gap);
        cpu.push(clientPerfStats.updateMs);
        draws.push(clientPerfStats.renderMs);
        if (!tiles._visibleChunkKeys?.has(key)) {
          complete = undefined;
          continue;
        }
        let waiting = 0;
        for (const id of tiles._visibleChunkKeys) {
          if (!tiles.visuals.get(id)?.ready) waiting++;
        }
        peak = Math.max(peak, waiting);
        if (tiles.visuals.get(key)?.ready) centre ??= now;
        if (!centre || waiting) {
          complete = undefined;
          continue;
        }
        complete ??= now;
        if (now - complete < 400) continue;
        if (journey && now - complete < 3000 && (decode.active || decode.queued
          || assets._gfxV2Transport?.active || tiles._chunkPopulateQueue.length || tiles._chunkPopulateActive)) continue;
        const stats = rows => {
          rows.sort((a, b) => a - b);
          const at = p => +rows[Math.ceil(rows.length * p) - 1].toFixed(2);
          return { p50: at(.5), p95: at(.95), max: at(1) };
        };
        return {
          arrivalMs: Math.round(arrived - start), centreMs: Math.round(centre - arrived),
          visibleMs: Math.round(complete - arrived), readyMs: Math.round(complete - start),
          peak, samples: frames.length, textures: textures(),
          over50: frames.filter(n => n > 50).length, frames: stats(frames),
          update: stats(cpu), draw: stats(draws), pressure: clientPerformanceGovernor.level,
          cave: !!world.underMountain, resolution: gc.app.renderer.resolution,
          missing: [...tiles._visibleChunkKeys].filter(k => !tiles.visuals.get(k)?.ready).length,
        };
      }
      const tiles = gc.scene._tiles;
      const pending = [...tiles._visibleChunkKeys].filter(k => !tiles.visuals.get(k)?.ready);
      throw new Error('Visible terrain never settled at ' + [x, y, z] + ' ' + JSON.stringify({
        arrived: !!arrived, centreReady: !!centre, frames: frames.length, textures: textures(),
        queued: tiles._chunkPopulateQueue.length, active: tiles._chunkPopulateActive,
        pending: pending.length, examples: pending.slice(0, 4).map(k => {
          const v = tiles.visuals.get(k);
          return [k & 65535, k >> 16, v?._populateError?.message ?? (v?._populateQueued ? 'queued' : 'loading')];
        }),
      }));
    }, { x, y, z, journey });
    console.log(site, JSON.stringify(sample, (k, v) => k === 'atlasDetail' ? undefined : v));
    report.stream.push({ site, ...sample });
    assert.equal(sample.missing, 0);
    if (!journey || site.startsWith('mine')) assert.equal(sample.cave, site.startsWith('mine'));
    if (!journey) await shot(site);
    else {
      assert.equal(sample.textures.failures, 0);
      assert.equal(sample.textures.destroyed, 0);
    }
  }
  if (journey) {
    const stops = report.stream.map(row => row.textures);
    const returns = stops.slice(firstLap.length);
    report.journey = {
      stops: stops.length, firstLapMiB: stops[firstLap.length - 1].totalMiB,
      lastMiB: stops.at(-1).totalMiB, maxSampledMiB: Math.max(...stops.map(t => t.totalMiB)),
      returnRequests: returns.reduce((sum, t) => sum + t.requests, 0),
      returnDecodes: returns.reduce((sum, t) => sum + t.decoded, 0),
      returnRestores: stops.at(-1).restored - stops[firstLap.length - 1].restored,
      returnAtlasLoads: stops.at(-1).atlasLoads - stops[firstLap.length - 1].atlasLoads,
      firstLapAtlasPayloadMiB: stops[firstLap.length - 1].atlasPayloadMiB,
      lastAtlasPayloadMiB: stops.at(-1).atlasPayloadMiB,
      maxSampledAtlasPayloadMiB: Math.max(...stops.map(t => t.atlasPayloadMiB)),
      lastMobilePayloadMiB: stops.at(-1).mobilePayloadMiB,
      maxSampledMobilePayloadMiB: Math.max(...stops.map(t => t.mobilePayloadMiB)),
      mobileLoads: stops.at(-1).mobileLoads,
      returnMobileLoads: stops.at(-1).mobileLoads - stops[firstLap.length - 1].mobileLoads,
    };
    console.log('journey', JSON.stringify(report.journey));
  }
  if (walk) await walkMine(page, report);
  if (wardrobe && report.pack === 'classic') {
    const { mobileWardrobe } = await import('./mobile-wardrobe.mjs');
    await mobileWardrobe(page, report);
  }
  if (journey && report.pack === 'classic') {
    // Compare real renderer output only after the measured route. Loading
    // the original page for comparison would otherwise skew return loads.
    report.atlasPixels = await page.evaluate(async () => {
      const { assets } = await import('/src/assets/asset-manager.js');
      const { SpritePool } = await import('/src/renderer/sprite-pool.js');
      const { gc } = window.__uo;
      const { renderer } = gc.app;
      const pool = new SpritePool(0);
      const read = texture => {
        const stage = new gc.world.constructor();
        const sprite = stage.addChild(pool.acquire(texture));
        try {
          return renderer.extract.pixels({ target: stage, resolution: 1 }).pixels.slice();
        } finally {
          pool.release(sprite);
          stage.destroy();
        }
      };
      const samples = new Map();
      for (const cache of [assets._mobileTextures, assets._landTextures, assets._texmapTextures, assets._staticTextures]) {
        for (const entry of cache.values()) {
          const tex = entry.texture ?? entry;
          if (!tex._uoAtlasOriginalFrame || samples.has(tex._uoAtlasPageKey)) continue;
          const { kind, page } = assets._atlasPageTelemetry.get(tex._uoAtlasPageKey);
          const pixels = read(tex);
          if (!pixels.some((v, i) => i % 4 === 3 && v)) continue;
          samples.set(tex._uoAtlasPageKey, { kind, page, frame: tex._uoAtlasOriginalFrame.clone(), pixels });
          if (samples.size >= 16) break;
        }
        if (samples.size >= 16) break;
      }
      let bytes = 0;
      for (const [key, { kind, page, frame, pixels }] of samples) {
        const full = await assets._loadAtlasPage(kind, page);
        const tex = new full.constructor({ source: full.source, frame });
        const expected = read(tex);
        tex.destroy(false);
        if (!pixels.length || pixels.length !== expected.length || pixels.some((v, i) => v !== expected[i]))
          throw new Error('Atlas crop changed in ' + key);
        bytes += pixels.length;
      }
      return { pages: [...samples.keys()], bytes };
    });
    console.log('atlas pixels', JSON.stringify(report.atlasPixels));
  }
}

// Cross a block boundary on foot with the normal walk pump and server acks.
async function walkMine(page, report) {
  const before = await page.evaluate(async () => {
    const { movementStats } = await import('/src/managers/walker.js');
    const { x, y } = window.__uo.world.player;
    return { x, y, acks: movementStats.acks, rejects: movementStats.rejects };
  });
  const key = 'ArrowRight';
  await page.keyboard.down(key);
  try {
    report.walk = await page.evaluate(async start => {
      const { world, gc } = window.__uo;
      const { clientPerfStats } = await import('/src/core/game-controller.js');
      const { movementStats } = await import('/src/managers/walker.js');
      const frames = [], updates = [];
      let prev = performance.now(), gaps = 0;
      const until = prev + 6500;
      while (performance.now() < until) {
        await new Promise(resolve => requestAnimationFrame(resolve));
        const now = performance.now();
        frames.push(now - prev);
        prev = now;
        updates.push(clientPerfStats.updateMs);
        const { x, y } = world.player;
        if (!gc.scene._tiles.visuals.get(((y >> 3) << 16) | (x >> 3))?.ready) gaps++;
        if (x - start.x >= 4 && movementStats.pending === 0) break;
      }
      const p95 = values => +values.sort((a,b) => a-b)[Math.ceil(values.length * .95)-1].toFixed(2);
      return {
        steps: world.player.x - start.x, acks: movementStats.acks - start.acks,
        rejects: movementStats.rejects - start.rejects, gaps, samples: frames.length,
        frameP95: p95(frames), updateP95: p95(updates),
      };
    }, before);
  } finally { await page.keyboard.up(key); }
  console.log('walk', JSON.stringify(report.walk));
  assert.ok(report.walk.steps >= 4 && report.walk.acks >= 4);
  assert.equal(report.walk.rejects, 0);
  assert.equal(report.walk.gaps, 0);
}
