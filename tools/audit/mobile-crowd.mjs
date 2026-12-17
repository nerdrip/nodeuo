// Local 0x78 burst through the normal packet handlers. The disposable lab
// supplies the map and player, so network jitter isn't part of this sample.
import assert from 'node:assert/strict';
import { mobileIncoming } from '../../packages/protocol/src/index.js';
import { stations } from '../../apps/server/src/lab/bestiary-island.js';
import { classicPacketForClient } from '../../apps/server/src/net/classic-packet-compatibility.js';

// Collect both window and JSON worker traffic, including any manifests
// already paid for at login. Count encoded response bodies without headers.
export function observeCrowd(page) {
  const responses = [];
  page.context().on('response', response => {
    const path = new URL(response.url()).pathname;
    if (response.ok() && response.request().method() === 'GET'
        && /\/(manifests\/mobiles-|runtime\/rest-)/.test(path)) responses.push(response);
  });
  return async (report, shot) => {
    const before = responses.length;
    report.crowd = await mobileCrowd(page);
    const manifests = await Promise.all(responses.map(async (response, i) => {
      await response.finished();
      const { responseBodySize } = await response.request().sizes();
      return { file: new URL(response.url()).pathname, bytes: responseBodySize, before: i < before };
    }));
    report.crowd.manifests = manifests;
    const bytes = before => manifests.filter(m => m.before === before).reduce((sum, m) => sum + m.bytes, 0);
    Object.assign(report.crowd.summary, { beforeBytes: bytes(true), crowdBytes: bytes(false) });
    console.log('Crowd', report.crowd.summary, report.crowd.missing);
    assert.equal(report.crowd.playerLost, false);
    assert.deepEqual(report.crowd.missing, []);
    await shot('crowd');
  };
}

async function mobileCrowd(page) {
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
      const packet = mobileIncoming({
        serial, body, x: 5678 + dx, y: 1206 + dy, z: 0, direction: i % 8, notoriety: i % 2 ? 1 : 7, equipment,
      });
      actors.push({ serial, layers: equipment.map(e => e.layer), bytes: [...classicPacketForClient(client, packet)] });
    }
  }
  return page.evaluate(async (actors) => {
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
    await frame();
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
      return { summary, timeline, playerLost, missing: missing.slice(0, 6), ticks };
    } finally {
      renderer.update = update;
    }
  }, actors);
}
