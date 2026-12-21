// Both editors render the active blueprint through the same isometric layout.
let multiResources;
export async function renderBlueprint({host, entry, source, overrides, request, current, compact = false}) {
  if (!current()) return;
  const message = (text) => {
    const status = document.createElement('div');
    status.className = 'empty';
    status.textContent = text;
    host.replaceChildren(status);
  };
  if (!source.length) return message('This multi has no components.');
  try {
    multiResources ??= Promise.all([
      import('/shared/multi-layout.js'),
      import('/shared/housedata.js'),
      request('/assets/tiledata.json').catch(() => null),
      request('/assets/housedata.json').catch(() => null),
    ]).then(([geometry, housing, tiledata, houses]) =>
      ({ ...geometry, tiledata, roleFor: housing.buildHousedataAccessor(houses)?.roleFor }));
    const { previewMulti, layoutMulti, tiledata, roleFor } = await multiResources;
    if (!current()) return;
    const { tiles, mode } = previewMulti(Number(entry.id), source, tiledata, roleFor, overrides);
    if (!tiles.length) return message('No visible components. Check visibility and art IDs.');
    const art = new Map();
    if (mode === 'footprint') {
      const diamond = document.createElement('canvas');
      diamond.width = diamond.height = 44;
      const pen = diamond.getContext('2d');
      pen.fillStyle = '#22474d';
      pen.strokeStyle = '#72aaa8';
      pen.moveTo(22,0); pen.lineTo(44,22); pen.lineTo(22,44); pen.lineTo(0,22); pen.closePath();
      pen.fill(); pen.stroke();
      art.set(0, diamond);
    }
    const queue = [...new Set(tiles.map(tile => tile.id).filter(Boolean))];
    // Load only distinct art, in small batches. Stop scheduling work as
    // soon as another blueprint or an edited component supersedes this one.
    async function worker() {
      while (current() && queue.length) {
        const id = queue.pop(), image = new Image();
        image.src = '/api/studio/art/' + id + '?size=original&v=' + (entry.mtime ?? 0);
        try { await image.decode(); art.set(id, image); } catch { /* counted below */ }
      }
    }
    await Promise.all(Array.from({ length: Math.min(8, queue.length) }, worker));
    if (!current()) return;
    const layout = layoutMulti(tiles, art);
    if (!layout) return message('No matching artwork. Check the static atlas.');
    const canvas = document.createElement('canvas');
    canvas.className = 'multi-world';
    canvas.dataset.count = layout.sprites.length;
    canvas.width = layout.width;
    canvas.height = layout.height;
    canvas.setAttribute('role','img');
    canvas.setAttribute('aria-label',entry.value.name || 'Multi ' + entry.id);
    const ctx = canvas.getContext('2d');
    ctx.scale(layout.scale, layout.scale);
    for (const sprite of layout.sprites)
      ctx.drawImage(sprite.image, sprite.x - layout.left, sprite.y - layout.top);
    if (compact) { host.replaceChildren(canvas); return; }
    const badge = document.createElement('span'), missing = tiles.length - layout.sprites.length;
    badge.className = 'badge';
    badge.textContent = mode === 'footprint' ? 'Footprint only · ' + tiles.length + ' cells'
      : (mode === 'fixtures' ? 'Hidden fixtures · ' : '') + layout.sprites.length + ' rendered'
        + (mode === 'world' ? ' · ' + (source.length - tiles.length) + ' hidden' : '')
        + (missing ? ' · ' + missing + ' missing art' : '');
    const zoom = document.createElement('button');
    zoom.textContent = 'Actual size';
    zoom.onclick = () => {
      const enlarged = host.classList.toggle('actual-size');
      zoom.textContent = enlarged ? 'Fit view' : 'Actual size';
    };
    const tools = document.createElement('div');
    tools.className = 'multi-tools';
    tools.append(badge, zoom);
    const stage = document.createElement('div');
    stage.className = 'multi-stage';
    stage.append(canvas);
    host.replaceChildren(stage, tools);
    host.classList.remove('actual-size');
  } catch (error) {
    if (current()) message(error.message);
  }
}
