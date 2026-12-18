import assert from 'node:assert/strict';
import { mobileMoving } from '../../packages/protocol/src/index.js';

// Four real walk intervals in each direction. The second leg reverses
// the mirror as well as the animation direction. Nothing moves the camera.
export async function march(page, actors) {
  const steps = [[1, 2], [2, 2], [3, 2], [4, 2], [3, 6], [2, 6], [1, 6], [0, 6]].map(([dx, direction]) =>
    actors.map(({ serial, body, x, y, notoriety }) =>
      [...mobileMoving({ serial, body, x: x + dx, y, z: 0, direction, notoriety })]));
  return page.evaluate(run, { actors: actors.map(({ bytes: _bytes, ...actor }) => actor), steps });
}

async function run({ actors, steps }) {
  const { world, net, gc } = window.__uo;
  const { assets } = await import('/src/assets/asset-manager.js');
  if (assets.graphicsVersion !== 'originals') throw Error('Expected Originals');
  const renderer = gc.scene._mobiles;
  const packets = steps.map(step => step.map(bytes => Uint8Array.from(bytes)));
  const frame = () => new Promise(resolve => requestAnimationFrame(resolve));
  const live = sp => sp?.visible && sp.renderable && sp.alpha > 0 && !sp.destroyed && sp.texture
    && !sp.texture.destroyed && !sp.texture.source.destroyed;
  const mobileFile = /\/art\/(?:mobs|mobiles)\//;
  const shards = assets._originalArtShards;
  const resident = new Set(shards?.keys());
  for (const file of assets._originalWearableManifests?.keys() ?? []) resident.add(file);
  for (const { texture } of assets._mobileTextures.values()) {
    if (!texture?.destroyed && texture?._uoGfxV2File) resident.add(texture._uoGfxV2File);
  }
  for (const [file, image] of assets._originalWorldImages ?? []) {
    if (image.source && mobileFile.test(file)) resident.add(file.slice(file.indexOf('/custom/')));
  }
  function memory() {
    const sources = new Set(), motion = new Set();
    let mobileBytes = 0, textures = 0, walkBytes = 0, walkTextures = 0;
    for (const { texture } of assets._mobileTextures.values()) {
      if (!texture?._uoGfxV2 || texture.destroyed) continue;
      textures++;
      if (/\/group-0[01]\/dir-[13]\//.test(texture._uoGfxV2File)) {
        walkTextures++;
        if (!motion.has(texture.source)) walkBytes += texture._uoGfxV2Bytes;
        motion.add(texture.source);
      }
      if (sources.has(texture.source)) continue;
      sources.add(texture.source);
      mobileBytes += texture._uoGfxV2Bytes;
    }
    return {
      textures, sources: sources.size, mobileBytes, liveBytes: assets.gfxV2Stats.liveBytes,
      walkTextures, walkBytes, walkSources: motion.size,
      pngBytes: assets.gfxV2Stats.pngBytes ?? 0, manifests: assets._originalArtShards?.size ?? 0,
      heapBytes: performance.memory?.usedJSHeapSize,
    };
  }
  const before = memory();
  const cast = actors.map(({ serial, x, y, layers }) => {
    const mob = world.mobiles.get(serial), visual = renderer.sprites.get(serial);
    const worn = layers.filter(layer => !(visual._coveredLayers & (1 << layer)))
      .map(layer => ({ layer, item: mob.equipment.get(layer) }));
    return { visual, mob, serial, x, y, worn };
  });
  const stages = ['east', 'west', 'stop'].map(name => ({
    name, actors: new Map(), progressed: new Set(), ticks: 0, held: 0, maxHeldMs: 0, earlierPhase: 0,
    bodyGaps: 0, gearGaps: 0, mismatches: 0,
  }));
  const updates = [], frames = [], examples = [];
  let step = 0, previous, playerGaps = 0;
  function sample(now) {
    if (previous != null) frames.push(now - previous);
    previous = now;
    if (!live(renderer.sprites.get(world.player.serial)?._sprite)) playerGaps++;
    const leg = step <= packets.length / 2 ? 0 : step < packets.length || now - sent < 500 ? 1 : 2;
    const stage = stages[leg];
    stage.ticks++;
    const dir = leg ? 6 : 2, facing = leg ? 3 : 1, sign = leg ? 1 : -1;
    for (const { visual, serial, mob, worn } of cast) {
      const anim = visual._anim;
      const issue = (name, layer) => {
        stage[name]++;
        if (examples.length < 6) examples.push({ name, serial, layer, step, action: anim.action, group: anim._currentGroupId,
          frame: anim.frame, facing: anim.direction, equipment: visual._equipGroup });
      };
      if (!visual.container.visible || !visual.container.renderable || visual.container.alpha <= 0
          || !live(visual._sprite) || visual._sprite.parent !== visual.container) {
        issue('bodyGaps');
        continue;
      }
      let complete = true;
      for (const { layer, item } of worn) {
        const sp = visual._equipSprites.get(layer);
        if (!live(sp) || sp.parent !== visual.container || sp._uoMobileItem !== item.itemId
            || sp._uoMobileDye !== item.hue || sp.scale.x !== visual._sprite.scale.x) {
          issue('gearGaps', layer);
          complete = false;
        }
      }
      // The old complete pose may survive one or more streaming ticks.
      // Count this hold separately from a mismatched new pose.
      const fit = visual._resolvedFit?.result;
      const ready = anim._currentTex === visual._sprite.texture || fit?.body.texture === visual._sprite.texture;
      if (!ready || anim.action !== (leg === 2 ? 'idle' : 'walk') || (mob.direction & 7) !== dir) {
        stage.held++;
        if (!stage.actors.has(serial)) stage.maxHeldMs = Math.max(stage.maxHeldMs, Math.round(now - (leg === 2 ? sent + 500 : legStart)));
        continue;
      }
      const displayedFrame = fit?.phase ?? anim.frame;
      if (fit && displayedFrame !== anim.frame % anim._frameCount) stage.earlierPhase++;
      const wrongFit = fit && (fit.body.texture !== visual._sprite.texture
        || worn.some(({ layer }) => fit.layers.get(layer)?.texture !== visual._equipSprites.get(layer)?.texture));
      const wrongGroup = leg === 2 ? anim._currentGroupId !== 4 : ![0, 1].includes(anim._currentGroupId);
      if (wrongGroup || wrongFit || anim.direction !== facing || visual._sprite.scale.x !== sign || visual._equipDirection !== facing
          || visual._equipMirror !== (sign < 0) || visual._equipFrame !== displayedFrame
          || visual._equipGroup !== anim._currentGroupId) issue('mismatches');
      else if (complete) {
        if (!stage.actors.has(serial)) stage.actors.set(serial, visual._sprite.texture.uid);
        else if (stage.actors.get(serial) !== visual._sprite.texture.uid) stage.progressed.add(serial);
      }
    }
  }
  const update = renderer.update;
  let sent, legStart, stopped, pending;
  // The shared 32-entry LRU also serves other actors and idle animations.
  // Inspect it synchronously at the actual GET, before fetchCatalog yields.
  // Do not touch the ordering or change the request or its promise.
  const manifestChecks = [];
  const fetch = window.fetch;
  window.fetch = function (input, ...args) {
    if (typeof input === 'string' && input.startsWith('/custom/nodeuo-originals/manifests/mobiles-')) {
      const cache = assets._originalArtShards;
      const cached = cache?.has(input) ?? false;
      manifestChecks.push({
        file: input, cached, inFlight: assets._originalArtShardLoads?.has(input) ?? false,
        sameCache: cache === shards, entries: cache?.size ?? 0,
        inserted: [...(cache?.keys() ?? [])].filter(file => !resident.has(file)).length,
      });
    }
    return fetch.call(this, input, ...args);
  };
  renderer.update = function (...args) {
    const now = performance.now();
    const result = update.apply(this, args);
    updates.push(performance.now() - now);
    sample(performance.now());
    return result;
  };
  try {
    for (const batch of packets) {
      step++;
      sent = performance.now();
      if (step === 1 || step === packets.length / 2 + 1) legStart = sent;
      for (const packet of batch) net._dispatch(packet);
      do { await frame(); } while (performance.now() - sent < (step === packets.length ? 1150 : 400));
    }
    renderer.update = update;
    // Charge outstanding jobs to this pass, outside frame timing. Random
    // fidgets at rest can start unrelated work while this queue drains.
    stopped = performance.now();
    const jobs = [...assets._customMobileTextureLoads.values(), ...(assets._originalWearableTextureLoads?.values() ?? []),
      ...(assets._originalArtShardLoads?.values() ?? [])];
    pending = jobs.length;
    for (const job of jobs) job.then(() => pending--, () => pending--);
    while (pending && performance.now() - stopped < 40000) await frame();
  } finally {
    renderer.update = update;
    window.fetch = fetch;
  }
  const timing = rows => {
    rows.sort((a, b) => a - b);
    const q = p => +rows[Math.ceil(p * rows.length) - 1]?.toFixed(2);
    return { samples: rows.length, p50: q(.5), p95: q(.95), p99: q(.99), max: q(1) };
  };
  return {
    before, after: memory(), resident: [...resident], manifestChecks, frames: timing(frames), updateMs: timing(updates),
    settledMs: Math.round(performance.now() - stopped), pending,
    stages: stages.map(stage => ({ ...stage, actors: stage.actors.size, progressed: stage.progressed.size })), playerGaps, examples,
    unfinished: cast.filter(({ mob, x, y }) => mob.x !== x || mob.y !== y
      || (mob.direction & 7) !== 6 || mob.hasActiveMoveStep()).map(({ serial }) => serial),
  };
}

// Never exempt duplicate requests within a pass. A start-of-pass snapshot
// can go stale only for an ordinary manifest explicitly observed to leave
// the same full LRU. Unobserved GETs (including workers) stay conservative.
export function marchReloads({ resident, manifestChecks }, files) {
  const start = new Set(resident), seen = new Set(), reloaded = new Set(), evicted = [];
  const checks = new Map();
  for (const check of manifestChecks) {
    if (check.cached || check.inFlight || checks.has(check.file)) reloaded.add(check.file);
    checks.set(check.file, check);
  }
  for (const { file } of files) {
    if (seen.has(file)) reloaded.add(file);
    else if (start.has(file)) {
      const check = checks.get(file);
      if (file.startsWith('/custom/nodeuo-originals/manifests/mobiles-') && check?.sameCache
        && check.cached === false && !check.inFlight && check.entries === 32 && check.inserted > 0) evicted.push(file);
      else reloaded.add(file);
    }
    seen.add(file);
  }
  return { reloaded: [...reloaded], evicted };
}

export function verifyMarch(rows, count) {
  for (const [i, row] of rows.entries()) {
    assert.ok(row.frames.samples > 1);
    assert.equal(row.pending, 0, 'Mobile loads did not settle');
    assert.deepEqual(row.unfinished, []);
    assert.deepEqual(row.reloaded, [], 'Fetched a resident Originals file again');
    assert.equal(row.playerGaps, 0);
    for (const stage of row.stages) {
      assert.equal(stage.bodyGaps + stage.gearGaps + stage.mismatches, 0, stage.name + ' body or gear');
      assert.equal(stage.actors, count, stage.name + ' missing visible actors');
      if (stage.name !== 'stop') assert.equal(stage.progressed, count, stage.name + ' frozen gait');
      if (i > 0) assert.equal(stage.earlierPhase, 0, stage.name + ' warm phase unavailable');
    }
  }
  const warm = rows[1].after, repeat = rows[2].after;
  // Incidental player fidgets are independent of this walk. Record total
  // residency too, but compare the same movement clips on consecutive runs.
  assert.ok(warm.walkBytes > 0);
  const counters = ['walkBytes', 'walkTextures', 'walkSources'];
  if (!rows[2].files.length) counters.push('textures', 'sources', 'mobileBytes');
  for (const key of counters) assert.ok(repeat[key] <= warm[key], key + ' grew on replay');
}
