// Re-score only pending work. A tile that just came into view must overtake
// old edge requests even when their populate jobs were queued first.
export function scorePending(queue, stamp, centerX, centerY, dx, dy) {
  for (const chunk of queue) {
    const x = chunk.cx + 0.5 - centerX / 8;
    const y = chunk.cy + 0.5 - centerY / 8;
    const visible = chunk._visibleStamp === stamp;
    const tier = !visible ? 2 : chunk._leadStamp === stamp ? 1 : 0;
    chunk._populateTier = tier;
    chunk._populatePriority = tier * 1e6 + (x * x + y * y) * 100 - (dx * x + dy * y) * 35;
  }
}

export function streamSample(tiles, now) {
  let waiting = 0,
    max = 0;
  for (const key of tiles._visibleChunkKeys ?? []) {
    const chunk = tiles.visuals.get(key);
    if (!chunk || chunk.ready || (chunk._leadStamp === tiles._visibleChunkStamp && chunk._leadStamp))
      continue;
    waiting++;
    max = Math.max(max, now - (chunk._queuedAt ?? now));
  }
  return {
    waiting,
    oldest: Math.round(max),
    pending: tiles._chunkPopulateQueue.length,
    active: tiles._chunkPopulateActive,
    frame: Math.round(tiles._streamFrameEma * 10) / 10,
  };
}

// Project about 400 ms of the actual reserved step, including mount speed
// and negotiated slowdowns. The visual radius includes roofs and overhang,
// so it is much too large to use as the distance to the leading screen edge.
export function strideLead(previous, player, facet, now, viewport) {
  if (!player || !previous || previous.facet !== facet || !(player.offsetEndAt > now)) return null;
  const dx = player.x - previous.x;
  const dy = player.y - previous.y;
  if (Math.max(Math.abs(dx), Math.abs(dy)) !== 1) return null;
  const duration = player.offsetEndAt - player.offsetStartAt;
  if (!(duration > 0) || player.offsetStartAt > now) return null;
  const tiles = Math.max(1, Math.min(4, Math.ceil(400 / duration)));
  const scale = 44 * Math.max(0.25, viewport?.zoom || 1);
  const x = dx === dy ? Infinity : (viewport?.viewW || 800) / (scale * Math.abs(dx - dy));
  const y = dx === -dy ? Infinity : (viewport?.viewH || 480) / (scale * Math.abs(dx + dy));
  const reach = Math.ceil(Math.min(x, y) + 2 + tiles);
  return { dx, dy, tiles, reach, until: player.offsetEndAt + Math.min(100, duration / 2) };
}

// Only extrapolate real steps, never a camera pan, facet jump or teleport.
export function aheadChunks(prev, x, y, facet, reach, width, height, extend = true, resident = null) {
  if (!prev || prev.facet !== facet) return [];
  const dx = x - prev.x,
    dy = y - prev.y;
  if ((!dx && !dy) || Math.max(Math.abs(dx), Math.abs(dy)) > 2) return [];
  const u = Math.sign(dx),
    v = Math.sign(dy),
    jobs = [];
  // The conservative viewport already contains blocks with tall art.
  // Look through at most two such blocks and cover all three near lanes
  // before spending a fourth read slot on the next row at gallop.
  const second = [];
  for (const delta of [0, -1, 1]) {
    let first = true;
    for (let d=reach; d<=reach+(extend?24:16); d+=8) {
      const cx = Math.floor((x + u * d - v * 8 * delta) / 8);
      const cy = Math.floor((y + v * d + u * 8 * delta) / 8);
      if (cx < 0 || cy < 0 || cx >= width || cy >= height) break;
      if (resident?.(cx,cy)) continue;
      (first ? jobs : second).push([cx,cy]);
      if (!extend || !first) break;
      first=false;
    }
  }
  return jobs.concat(second);
}

// Compare the lower envelope of three sampling windows in a stable scene.
// Growth on the JS heap alone can be pending GC, so require resource growth.
export function retentionTrend(history) {
  if (history.length < 36) return null;
  const groups = [0, 12, 24].map((i) => history.slice(i, i + 12));
  const minimum = (key) => groups.map((g) => Math.min(...g.map((x) => x[key])));
  const [a, b, c] = minimum('resources');
  const chunks = minimum('chunks');
  if (Math.max(...chunks) - Math.min(...chunks) > 4 || b <= a + 40 || c <= b + 40) return null;
  return { extra: c - a, heapMB: Math.round((minimum('heap')[2] - minimum('heap')[0]) / 1048576) };
}
export function checkStream(renderer, now, resources) {
  if (now < (renderer._healthAt ?? 0)) return;
  renderer._healthAt = now + 5000;
  const history = (renderer._healthSamples ??= []);
  history.push({ chunks: renderer.visuals.size, resources, heap: performance.memory?.usedJSHeapSize || 0 });
  if (history.length > 36) history.shift();
  const warning = retentionTrend(history);
  if (warning && !renderer.retentionWarning) console.warn('[stream] Persistent resource growth', warning);
  renderer.retentionWarning = warning;
}
