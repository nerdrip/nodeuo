// Development diagnostics run inside the same isolated game as --play.
// Keep instrumentation out of the shipped client and never save URLs or tickets.
import assert from 'node:assert/strict';
import path from 'node:path';
import { writeFile } from 'node:fs/promises';
import { spellVolley, trackDioramaResources } from './diorama-volley.mjs';

export async function profileClient(page, visit, openCamera, close, out) {
  await visit('gate', null);
  const startup = await page.evaluate(async () => {
    const resources = performance.getEntriesByType('resource');
    const assets = resources.filter((e) => new URL(e.name).pathname.startsWith('/assets/'));
    const bytes = (rows) => rows.reduce((n, r) => n + r.encodedBodySize, 0);
    const { bus } = await import('/src/core/event-bus.js');
    const { gc } = window.__uo;
    const counters = {};
    const view = (window.viewProbe = {
      snapshot: () =>
        Object.fromEntries(
          [
            'damage:apply',
            'anim:custom',
            'fx:graphic',
            'combat:swing',
            'player:teleported',
            'net:session-reset',
            'gump:open',
            'nodeuo:npc-dialog',
            'shop:buy',
            'shop:sell',
            'message:journal',
          ].map((t) => [t, bus._subs.get(t)?.size ?? 0]),
        ),
      counters,
    });
    function track(object, method, field) {
      const run = object?.[method];
      if (typeof run !== 'function') return;
      counters[field] = { calls: 0, ms: 0 };
      object[method] = function (...args) {
        const t = performance.now();
        try {
          return run.apply(this, args);
        } finally {
          counters[field].ms += performance.now() - t;
          counters[field].calls++;
        }
      };
    }
    track(gc.app, 'render', 'pixi');
    track(gc.scene, 'update', 'update');
    track(gc.scene._light, 'tick', 'lights');
    track(gc.scene._mobiles, 'update', 'mobiles');
    track(gc.scene._tiles, 'update', 'tiles');
    view.initial = view.snapshot();
    return {
      requests: resources.length,
      encodedBytes: bytes(resources),
      assetRequests: assets.length,
      assetBytes: bytes(assets),
      privateImages: resources.filter(
        (e) => new URL(e.name).pathname.startsWith('/custom/nodeuo-originals/') && e.encodedBodySize,
      ).length,
    };
  });
  const report = { startup, browser: page.context().browser().version() };
  const sample = async (name) => {
    await page.waitForTimeout(760);
    const reading = await page.evaluate(async () => {
      const probe = window.viewProbe;
      const canvas = document.querySelector('.uo-diorama canvas');
      const gl = canvas?.getContext('webgl2');
      if (gl) probe.gl = gl;
      const metrics = probe.counters;
      for (const m of Object.values(metrics)) {
        m.calls = 0;
        m.ms = 0;
      }
      const frames = [];
      const start = performance.now();
      let prev = start;
      do {
        const t = await new Promise((r) => requestAnimationFrame(r));
        if (t > prev) frames.push(t - prev);
        prev = t;
      } while (performance.now() - start < 2100);
      const elapsed = performance.now() - start;
      frames.sort((a, b) => a - b);
      const pct = (f) => +(frames[Math.floor(frames.length * f)] || 0).toFixed(2);
      const stats = {};
      for (const [key, m] of Object.entries(metrics)) {
        stats[key] = { calls: m.calls, msPerSecond: +((m.ms * 1000) / elapsed).toFixed(2) };
      }
      return { elapsedMs: Math.round(elapsed), p50: pct(0.5), p95: pct(0.95), p99: pct(0.99), ticks: frames.length, stats };
    });
    report[name] = reading;
    console.log(name, JSON.stringify(reading));
    assert.ok(reading.stats.update.calls > 0);
    if (name === 'classic' || name === 'restored') assert.ok(reading.stats.pixi.calls > 0);
    else {
      assert.equal(reading.stats.pixi.calls, 0, 'Opaque 3D view should suppress the covered Pixi pass');
      assert.equal(reading.stats.lights?.calls, 0, 'Covered 2D light pass should be idle');
    }
  };
  console.log('Startup', JSON.stringify(startup));
  await sample('classic');
  await page.evaluate(trackDioramaResources);
  for (const [mode, command] of [
    ['eyes', '[fps'],
    ['orbit', '[3d'],
  ]) {
    await openCamera(command);
    await sample(mode);
    const volley = await page.evaluate(spellVolley);
    report[mode].volley = volley;
    console.log(mode + ' volley', JSON.stringify(volley));
    await close();
    await page.waitForFunction(() => window.viewProbe.gl.isContextLost(), null, { timeout: 3500 });
    const [before, after, afterClose] = await page.evaluate(() => {
      const p = window.viewProbe;
      const counts = p.resources.get(p.gl);
      p.gl = null;
      return [p.initial, p.snapshot(), counts];
    });
    report[mode].afterClose = afterClose;
    assert.deepEqual(before, after, 'Scene subscriptions left after ' + mode);
  }
  await sample('restored');
  const extended = process.argv.includes('--cycles');
  const cycles = extended ? 10 : 4;
  const cdp = process.argv.includes('--firefox') ? null : await page.context().newCDPSession(page);
  report.switches = [];
  try {
    for (let i = 0; i < cycles; i++) {
      await page.keyboard.press('F8');
      await page.locator('.uo-diorama[data-ready=true][data-materials]').waitFor({ timeout: 15000 });
      const open = await page.evaluate(() => {
        const probe = window.viewProbe;
        const gl = probe.gl = document.querySelector('.uo-diorama canvas').getContext('webgl2');
        const { graphics } = window.__uo.gc.scene.viewOverlay.diagnostics();
        return { ...probe.resources.get(gl), trackedBytes: graphics.trackedBytes, glError: gl.getError() };
      });
      const forced = extended && i === cycles - 1;
      if (forced) {
        await page.evaluate(() => window.viewProbe.gl.getExtension('WEBGL_lose_context').loseContext());
      } else {
        await page.keyboard.press('t');
        await page.keyboard.press('F8');
      }
      await page.locator('.uo-diorama').waitFor({state:'detached',timeout:8000});
      await page.waitForFunction(() => window.viewProbe.gl.isContextLost(), null, {timeout:3000});
      const state = await page.evaluate(() => {
        const p = window.viewProbe;
        const remainder = p.resources.get(p.gl);
        p.gl = null;
        return [p.initial, p.snapshot(), !!document.pointerLockElement, !!window.__uo.gc.scene.viewOverlay, remainder];
      });
      assert.deepEqual(state[1],state[0]);
      assert.equal(state[2]||state[3],false);
      assert.equal(await page.locator('.d-window-host,.d-window-layer').count(),0);
      if (cdp) await cdp.send('HeapProfiler.collectGarbage');
      const heap = cdp && await cdp.send('Runtime.getHeapUsage');
      const record = { open, forced, afterClose: forced ? null : state[4],
        heapBytes: heap?.usedSize, backingBytes: heap?.backingStorageSize };
      report.switches.push(record);
      console.log('F8', i + 1, JSON.stringify(record));
    }
  } finally {
    await cdp?.detach();
  }
  report.additionalCycles = cycles;
  await writeFile(path.join(out, 'profile.json'), JSON.stringify(report, null, 2) + '\n');
  for (const { open, forced, afterClose } of report.switches) {
    assert.ok(open.textures > 0 && open.buffers > 0 && open.trackedBytes > 0);
    assert.equal(open.glError, 0);
    if (!forced) assert.deepEqual(afterClose, { textures: 0, buffers: 0 });
  }
  for (const mode of ['eyes', 'orbit']) {
    const { volley } = report[mode];
    assert.deepEqual(report[mode].afterClose, { textures: 0, buffers: 0 });
    assert.equal(volley.glError, 0);
    assert.ok(volley.textures && volley.particleBytes > 0);
    for (const wave of volley.waves) {
      assert.ok(wave.draws && wave.outgoing && wave.incoming, mode + ' lost a player projectile');
      assert.equal(wave.cores, 22, mode + ' volley did not fill the effect queue');
    }
  }
  console.log('Both volleys, context release and subscription checks passed.');
}
