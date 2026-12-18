// Local 0x78 burst through the normal packet handlers. The disposable lab
// supplies the map and player, so network jitter isn't part of this sample.
import assert from 'node:assert/strict';
import { mobileIncoming } from '../../packages/protocol/src/index.js';
import { stations } from '../../apps/server/src/lab/bestiary-island.js';
import { classicPacketForClient } from '../../apps/server/src/net/classic-packet-compatibility.js';
import { march, marchReloads, verifyMarch } from './mobile-crowd-march.mjs';

const starterPath = '/assets/classic-poses/';
const mobileImage = /^\/assets\/(?:mobiles-atlas-(?:page-)?\d+(?:-[a-f0-9]{16})?|classic-poses\/.+)\.(png|ktx2)$/i;

function downloads(images) {
  const total = rows => ({ requests: rows.length, bytes: rows.reduce((sum, row) => sum + row.bytes, 0) });
  return {
    ...total(images),
    png: total(images.filter(row => row.format === 'png')),
    ktx2: total(images.filter(row => row.format === 'ktx2')),
    // Starters are included in the format totals.
    starter: total(images.filter(row => row.starter)),
  };
}

function atlasChange(a, b) {
  const diff = (x, y) => ({
    records: y.records - x.records, pages: y.pages - x.pages,
    loads: y.loads - x.loads, payloadBytes: y.payloadBytes - x.payloadBytes,
  });
  return { ...diff(a, b), full: diff(a.full, b.full), strip: diff(a.strip, b.strip), starter: diff(a.starter, b.starter) };
}

function logClassic({ downloads: { before, crowd }, atlas }) {
  const traffic = row => row.requests + '/' + Math.round(row.bytes / 1024);
  const byType = key => `${key} ${traffic(before[key])} → ${traffic(crowd[key])}`;
  const pages = row => `${row.pages} (full ${row.full.pages}, strip ${row.strip.pages}, starter ${row.starter.pages})`;
  console.log('Classic mobiles GETs/KiB before → crowd:', ['png', 'ktx2', 'starter'].map(byType).join(', '),
    '| resident pages', pages(atlas.before), '→', pages(atlas.after), '| Δ loads', atlas.delta.loads);
}

// BrowserContext includes Pixi and JSON workers. Assign the phase on GET,
// so a request in flight at the boundary still belongs to the original phase.
export function observeCrowd(page) {
  const requests = [];
  let pass = 0;
  const collect = request => {
    if (request.method() !== 'GET') return;
    const file = new URL(request.url()).pathname;
    const format = mobileImage.exec(file)?.[1].toLowerCase();
    const png = /\/art\/(mobs|mobiles)\/.+\.png$/.test(file);
    if (png || format || /\/(manifests\/mobiles-|runtime\/rest-|fits\/fit-)/.test(file)) {
      requests.push({ request, file, format, png, pass });
    }
  };
  page.context().on('request', collect);
  return async (report, shot) => {
    const before = requests.length;
    const actors = crowdActors();
    try {
      report.crowd = await mobileCrowd(page, actors);
      if (report.pack === 'originals' && !report.crowd.missing.length) {
        await shot('crowd');
        const rows = report.crowd.march = [];
        for (pass = 1; pass <= 3; pass++) rows.push(await march(page, actors));
      }
    } finally {
      page.context().off('request', collect);
    }
    const transfers = await Promise.all(requests.map(async ({ request, file, format, png, pass }, i) => {
      const response = await request.response();
      if (!response?.ok() || response.headers()['content-type']?.includes('text/html')) return null;
      await response.finished();
      const { responseBodySize } = await request.sizes();
      const row = { file, bytes: Math.max(0, responseBodySize), before: i < before, pass, png };
      return format ? { ...row, format, starter: file.startsWith(starterPath) } : row;
    }));
    const images = transfers.filter(row => row?.format && !row.pass);
    const manifests = transfers.filter(row => row && !row.format && !row.png && !row.pass);
    report.crowd.manifests = manifests;
    const bytes = before => manifests.filter(m => m.before === before).reduce((sum, m) => sum + m.bytes, 0);
    Object.assign(report.crowd.summary, { beforeBytes: bytes(true), crowdBytes: bytes(false) });
    const classic = report.crowd.classic;
    classic.images = images;
    classic.downloads = {
      before: downloads(images.filter(row => row.before)),
      crowd: downloads(images.filter(row => !row.before)),
    };
    classic.atlas.delta = atlasChange(classic.atlas.before, classic.atlas.after);
    console.log('Crowd', report.crowd.summary, report.crowd.missing);
    if (report.pack === 'classic' || images.length) logClassic(classic);
    assert.equal(report.crowd.playerLost, false);
    assert.deepEqual(report.crowd.missing, []);
    if (!report.crowd.march) await shot('crowd');
    else {
      for (const [i, row] of report.crowd.march.entries()) {
        const files = transfers.filter(t => t?.pass === i + 1);
        Object.assign(row, marchReloads(row, files));
        delete row.resident;
        row.files = files;
        row.manifests = files.filter(t => !t.png && !t.format).length;
        row.manifestBytes = files.reduce((total, t) => total + (!t.png && !t.format ? t.bytes : 0), 0);
        row.bytes = files.reduce((total, t) => total + t.bytes, 0);
        console.log('Originals march', i + 1, JSON.stringify({
          manifests: row.manifests, manifestBytes: row.manifestBytes, requests: files.length, bytes: row.bytes,
          reloaded: row.reloaded.length, evicted: row.evicted.length, settledMs: row.settledMs, pending: row.pending,
          frames: row.frames, memory: row.after, stages: row.stages, examples: row.examples.slice(0, 1),
        }));
      }
      verifyMarch(report.crowd.march, actors.length);
    }
  };
}

function crowdActors() {
  const kits = stations.find(([key]) => key === 'armour')[2];
  const client = { clientVersion: { major: 7, minor: 0, revision: 99, patch: 0 } };
  const actors = [];
  for (let dy = -3; dy <= 3; dy++) {
    for (let dx = -3; dx <= 3; dx++) {
      if (!dx && !dy) continue;
      const i = actors.length;
      const [body, , kit] = kits[i % kits.length];
      const serial = 0x30000000 + i;
      const equipment = kit.map(([layer, itemId]) => ({
        layer, itemId, serial: 0x70000000 + i * 32 + layer, hue: i % 4 ? 0 : 53,
      }));
      const actor = { serial, body, x: 5678 + dx, y: 1206 + dy, notoriety: i % 2 ? 1 : 7 };
      const packet = mobileIncoming({ ...actor, z: 0, direction: i % 8, equipment });
      actors.push({ ...actor, layers: equipment.map(e => e.layer), bytes: [...classicPacketForClient(client, packet)] });
    }
  }
  return actors;
}

async function mobileCrowd(page, actors) {
  return page.evaluate(async ({ actors, starterPath }) => {
    const { gc, net, world } = window.__uo;
    const { assets } = await import('/src/assets/asset-manager.js');
    const renderer = gc.scene._mobiles;
    const update = renderer.update;
    const stats = assets.mobileFrameStats;
    const pool = assets._decodePool;
    const completed = pool.stats.completed;
    const before = { ...stats };
    const ticks = [], timeline = [];
    const frame = () => new Promise(resolve => requestAnimationFrame(resolve));
    const packets = actors.map(a => Uint8Array.from(a.bytes));
    const live = sp => sp?.visible && sp.texture && !sp.texture.destroyed;
    function atlasSnapshot() {
      const empty = () => ({ records: 0, pages: 0, loads: 0, payloadBytes: 0 });
      const result = { ...empty(), full: empty(), strip: empty(), starter: empty() };
      for (const [key, info] of assets._atlasPageTelemetry) {
        if (info.kind !== 'mobiles') continue;
        const page = assets._atlasPages.get(key);
        const starter = info.url?.startsWith(starterPath);
        const group = starter ? result.starter : info.compact ? result.strip : result.full;
        const levels = page?.source?.resource;
        const bytes = Array.isArray(levels) && levels.length && levels.every(v => v?.byteLength > 0)
          ? levels.reduce((sum, level) => sum + level.byteLength, 0) : assets._atlasPageBytes.get(key) ?? 0;
        for (const row of [result, group]) {
          // Full pages keep their load counters after eviction. Only live
          // pages contribute to residency, including locally copied strips.
          row.records++;
          row.loads += info.loads ?? 0;
          if (!page) continue;
          row.pages++;
          row.payloadBytes += bytes;
        }
      }
      return result;
    }
    await frame();
    const atlas = { before: atlasSnapshot() };
    renderer.update = function (...args) {
      const start = performance.now(), calls = stats.calls;
      const result = update.apply(this, args);
      ticks.push({ ms: performance.now() - start, calls: stats.calls - calls });
      return result;
    };
    const start = performance.now();
    let playerLost = false, missing = [];
    try {
      for (const packet of packets) net._dispatch(packet);
      const dispatchMs = performance.now() - start;
      do {
        await frame();
        const ms = performance.now() - start;
        if (!live(renderer.sprites.get(world.player.serial)?._sprite)) playerLost = true;
        let bodies = 0;
        missing = [];
        for (const { serial, layers } of actors) {
          const sprite = renderer.sprites.get(serial);
          if (!sprite?.container.visible || !live(sprite._sprite)) {
            missing.push({ serial });
            continue;
          }
          bodies++;
          const absent = layers.filter(layer => !(sprite._coveredLayers & (1 << layer))
            && !live(sprite._equipSprites.get(layer)));
          if (absent.length) missing.push({ serial, absent });
        }
        const dressed = actors.length - missing.length;
        if (timeline.at(-1)?.bodies !== bodies || timeline.at(-1)?.dressed !== dressed)
          timeline.push({ ms, bodies, dressed, queued: pool.stats.queued, completed: pool.stats.completed - completed });
      } while (missing.length && performance.now() - start < 10000);
      const summary = {
        dispatchMs, allBodiesMs: timeline.find(row => row.bodies === actors.length)?.ms,
        halfDressedMs: timeline.find(row => row.dressed >= actors.length / 2)?.ms,
        allDressedMs: timeline.find(row => row.dressed === actors.length)?.ms,
        updates: ticks.length, firstCalls: ticks[0]?.calls, calls: stats.calls - before.calls,
        cycles: stats.cycles - before.cycles, sharedCycles: stats.sharedCycles - before.sharedCycles,
        updateMs: ticks.reduce((sum, t) => sum + t.ms, 0), maxUpdateMs: Math.max(...ticks.map(t => t.ms)),
      };
      atlas.after = atlasSnapshot();
      return { summary, timeline, playerLost, missing: missing.slice(0, 6), ticks, classic: { atlas } };
    } finally {
      renderer.update = update;
    }
  }, { actors, starterPath });
}
