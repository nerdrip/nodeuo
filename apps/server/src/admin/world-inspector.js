const layers = {
  events: ['Activity', '#f4b062'], players: ['Players', '#5bf1dc'], npcs: ['NPC density', '#8eb8ff'],
  deaths: ['Deaths', '#ff737b'], gold: ['Vendor gold', '#ffda75'], casts: ['Casts', '#c4a4ff'],
  ms: ['AI pulse', '#ff9561'],
};
const clock = (at) => new Date(at).toLocaleTimeString('en-GB');
const ms = (n) => (n ?? 0).toFixed(3);
const coord = (m) => m.x + ', ' + m.y;
const gold = (c) => c.spent + c.paid;

function draw(canvas, data, layer, land) {
  const { x, y, radius, cells, active, actors, size } = data;
  const g = canvas.getContext('2d'), pixels = 600 / (radius * 2 + 1);
  const sx = (m) => (m.x - x + radius + 0.5) * pixels;
  const sy = (m) => (m.y - y + radius + 0.5) * pixels;
  g.setTransform(2, 0, 0, 2, 0, 0);
  g.fillStyle = '#0b1c22';
  g.fillRect(0, 0, 600, 600);
  if (land?.tiles) {
    for (let i = 0; i < land.tiles.length; i++) {
      const [id, z] = land.tiles[i];
      if (!id && !z) continue;
      const water = id >= 168 && id <= 171 || id >= 310 && id <= 311;
      const terrain = { x: land.x + i % land.w, y: land.y + Math.floor(i / land.w) };
      g.fillStyle = water ? '#10384c' : 'hsl(' + (154 - id % 28) + ' 22% ' + (15 + Math.min(20, Math.max(-7, z / 3)) + id % 3) + '%)';
      g.fillRect(sx(terrain) - pixels / 2, sy(terrain) - pixels / 2, pixels + 0.3, pixels + 0.3);
    }
  }
  g.lineWidth = 1;
  g.strokeStyle = '#adc8c31e';
  const step = size * pixels;
  for (const axis of ['x', 'y']) {
    const start = (radius - (axis === 'x' ? x : y) % size) * pixels;
    g.beginPath();
    for (let i = start % step; i < 600; i += step) {
      if (axis === 'x') { g.moveTo(i, 0); g.lineTo(i, 600); }
      else { g.moveTo(0, i); g.lineTo(600, i); }
    }
    g.stroke();
  }
  const weight = layer === 'gold' ? gold : (c) => c[layer];
  const peak = Math.max(0, ...cells.map(weight));
  const color = layers[layer][1];
  for (const c of cells) {
    if (!weight(c)) continue;
    const px = sx(c) + (size - 1) * pixels / 2, py = sy(c) + (size - 1) * pixels / 2;
    const glow = g.createRadialGradient(px, py, 1, px, py, step * 1.24);
    glow.addColorStop(0, color); glow.addColorStop(1, color + '00');
    g.fillStyle = glow;
    g.globalAlpha = 0.18 + 0.58 * Math.sqrt(weight(c) / peak);
    g.fillRect(px - step * 1.3, py - step * 1.3, step * 2.6, step * 2.6);
  }
  g.globalAlpha = 1;
  function line(points, stroke, dashed) {
    g.beginPath(); g.setLineDash(dashed ? [5,4] : []);
    for (const p of points) g.lineTo(sx(p), sy(p));
    g.strokeStyle = stroke; g.lineWidth = 2.5; g.stroke(); g.setLineDash([]);
  }
  if (active) {
    line([...active.history, active], '#85e3ce', true);
    line(active.route?.points ?? [], '#ffedb9', false);
  }
  function marker(m, r, color, stroke = '#0c1f24') {
    g.beginPath(); g.arc(sx(m), sy(m), r, 0, Math.PI * 2);
    g.fillStyle = color; g.fill(); g.strokeStyle = stroke; g.lineWidth = 1.6; g.stroke();
  }
  for (const m of actors) marker(m, m.player ? 5 : 3.8, m.player ? '#7bffe8' : '#f6d69d');
  if (active) {
    marker(active, 10, '#0f2527', '#ffe4a8');
    marker(active, 5, '#ffe4a8');
    if (active.target) marker(active.target, 7, '#ec5962', '#ffd6bd');
    const words = active.name || '#' + active.serial;
    g.font = '600 13px system-ui';
    const width = Math.min(240, g.measureText(words).width + 20);
    const left = Math.max(5, Math.min(595 - width, sx(active) - width / 2)), top = Math.max(7, sy(active) - 48);
    g.fillStyle = '#0c171deb';
    g.fillRect(left, top, width, 25);
    g.fillStyle = '#ffedc8';
    g.fillText(words, left + 10, top + 17, width - 20);
  }
  return peak;
}

export function mountInspector({ root, signal, api, esc }) {
  root.innerHTML = `<section class="wi">
  <div class="wi-head"><div><div class="shard-label">Shard telemetry &nbsp; / &nbsp; read only</div><h2>World inspector</h2></div>
    <div class="wi-actions"><span data-w="state" role="status">Reading sectors…</span><button data-w="pause">Pause</button><button data-w="refresh">Refresh</button></div></div>
  <form class="wi-tools">
    <select aria-label="Destination" data-w="jump"><option value="">Go to…</option><option value="2490,548">Minoc</option><option value="1444,1698">Britain</option><option value="5760,1152">GM Land · Trammel</option></select>
    <select aria-label="Facet" data-w="map">${['Felucca','Trammel','Ilshenar','Malas','Tokuno','Ter Mur'].map((m,i) => '<option value="' + i + '">' + m + '</option>').join('')}</select>
    <label>X <input data-w="x" type="number" min="0" max="7167" required></label>
    <label>Y <input data-w="y" type="number" min="0" max="4095" required></label>
    <label>Radius <select data-w="radius"><option>16</option><option selected>31</option><option>64</option><option>96</option></select></label>
    <button>Locate</button>
    <label>Serial <input data-w="serial" type="number" placeholder="Mobile ID" min="1" max="2147483647"></label><button type="button" data-w="follow">Follow</button>
  </form>
  <div data-w="stats" class="wi-stats"></div>
  <div class="wi-grid">
    <article><div class="wi-head"><h3>Sector activity</h3><select aria-label="Heatmap layer" data-w="layer">${Object.entries(layers).map(([v,[s]]) => '<option value="' + v + '">' + s + '</option>').join('')}</select></div>
      <canvas width="1200" height="1200" data-w="mapview" aria-label="Actor positions and activity by cell. Select an actor from the nearby list for details."></canvas>
      <div class="wi-legend"><span>● NPC</span><span>● Player</span><span>● Target</span><span data-w="peak"></span></div>
      <div data-w="hover" class="wi-note"></div><small data-w="limits"></small></article>
    <div class="wi-side"><article data-w="detail"></article><article><div class="wi-head"><h3>Nearby</h3><input data-w="filter" type="search" placeholder="Filter by name or AI" aria-label="Filter by name or AI"></div><div class="wi-list" data-w="list"></div></article></div>
    <article class="wi-costs"><div class="wi-head"><h3>Execution time</h3><span data-w="updated"></span></div><div data-w="tables"></div>
      <small>Cumulative milliseconds, highest totals first. NPCs use this view. Scripts and spell effects cover the whole shard.</small></article>
  </div></section>`;
  const get = (key) => root.querySelector('[data-w="' + key + '"]');
  const on = (el, event, fn) => el.addEventListener(event, fn, { signal });
  const canvas = get('mapview');
  let data, land, terrainKey, paused = false, inFlight = false, queued = false, generation = 0;
  let params = { map: 1, x: 2490, y: 548, radius: 31, serial: 0, follow: 0 };
  const controls = () => {
    for (const k of ['map','x','y','radius','serial']) get(k).value = params[k] || (k === 'serial' ? '' : 0);
  };
  controls();
  const select = (serial) => { params.serial = serial; params.follow = serial ? 1 : 0; controls(); refresh(); };
  const map = () => {
    if (!data) return;
    const layer = get('layer').value;
    const peak = draw(canvas, data, layer, land);
    get('peak').textContent = 'Peak ' + (layer === 'ms' ? ms(peak) + ' ms' : peak) + ' / ' + data.size + '×' + data.size;
    get('hover').textContent = 'Select a marker to follow it. Click open ground to recenter.';
  };
  function details(a) {
    if (!a) return `<div class="shard-label">Actor details</div><h3>${params.serial ? 'Actor unavailable' : 'Choose a mobile'}</h3>
      <p>Inspect a decision, target and projected route. Use a serial to follow an actor on another facet.</p>`;
    return `<div class="wi-head"><span class="shard-label">${a.player ? 'Player' : esc(a.behavior || 'NPC')} · #${a.serial}</span><button data-id="0">Release</button></div>
      <h3>${esc(a.name)} <small> · ${coord(a)}</small></h3>
      <div class="wi-vitals"><span>${a.hp}/${a.hpMax} HP</span><span>${a.stam} STA</span><span>${a.mana} MP</span></div>
      <p>${esc([a.status, a.tactic, a.leader && 'leader #' + a.leader].filter(Boolean).join(' · ') || 'No AI binding')}<br>${esc(a.script)}</p>
      ${a.target ? '<button data-id="' + a.target.serial + '">Target · ' + esc(a.target.name) + ' · ' + a.target.distance + ' tiles</button>' : a.missingTarget ? 'Target unavailable' : 'No active target'}
      ${a.route ? '<p>' + (a.route.reachable ? 'Projected route · ' + a.route.steps + ' steps' + (a.route.truncated ? ' (first 128 shown)' : '') : esc(a.route.reason)) + '</p>' : ''}
      ${a.calls ? '<p>' + ms(a.lastMs) + ' ms last tick · ' + a.calls + ' calls · ' + a.skipped + ' skipped</p>' : ''}
      ${a.history.length ? '<small>Recorded trail · dashed</small>' + a.history.slice(-4).reverse().map((h) => '<div class="wi-note">' + clock(h.at) + ' · ' + coord(h) + ' · ' + h.hp + ' HP' + (h.target ? ' → #' + h.target : '') + '</div>').join('') : ''}`;
  }
  function nearby() {
    if (!data) return;
    const match = get('filter').value.toLowerCase();
    get('list').innerHTML = data.actors.filter((a) => [a.name, a.behavior, a.kind, a.serial].join(' ').toLowerCase().includes(match))
      .map((a) => `<button data-id="${a.serial}"><span>${esc(a.name || a.kind)} · #${a.serial}</span><small>${coord(a)}</small></button>`).join('') || '<p>No matching mobiles in this view.</p>';
  }
  function costs(title, rows) {
    const max = rows[0]?.totalMs ?? 0;
    return '<h4>' + title + '</h4>' + (!rows.length ? '<small>No samples yet</small>' :
      '<table><thead><tr><th>Source</th><th>Calls</th><th>Mean</th><th>Total</th></tr></thead><tbody>' + rows.map((r) =>
      `<tr><td>${r.serial ? '<button data-id="' + r.serial + '">' + esc(r.name) + ' #' + r.serial + '</button>' : esc(r.name ? r.name + ' #' + r.spellId : r.file + ' · ' + r.kind)}
       ${r.errors ? '<strong> · ' + r.errors + ' failed</strong>' : ''}<progress max="${max || 1}" value="${r.totalMs}"></progress></td>
       <td>${r.calls}</td><td>${ms(r.totalMs / (r.calls || 1))}</td><td>${ms(r.totalMs)}</td></tr>`).join('') + '</tbody></table>');
  }
  function render() {
    const sum = (field) => data.cells.reduce((n, c) => n + c[field], 0);
    get('stats').innerHTML = [[data.players,'Players'],[data.npcs,'NPCs'],[sum('events'),'Events · 5m'],[sum('deaths'),'Deaths · 5m'],[sum('spent') + sum('paid'),'Vendor GP · 5m']]
      .map(([n,s]) => '<div><small>' + s + '</small><b>' + n.toLocaleString('en') + '</b></div>').join('');
    get('limits').textContent = [
      data.truncated ? 'Sector scan capped.' : '', data.npcs + data.players > data.actors.length ? 'First 240 markers.' : '',
      data.clipped ? 'Event window limited to the last 4,096 samples.' : '',
      land?.tiles ? 'Terrain shaded by elevation.' : 'Grid only.',
      'Gold shows purchases + payouts. AI pulse sums last ticks within 5s.',
    ].filter(Boolean).join(' ');
    get('updated').textContent = clock(data.profile.at);
    get('detail').innerHTML = details(data.active);
    get('tables').innerHTML = costs('NPC ticks', data.costs) + costs('Script callbacks', data.profile.scripts) + costs('Spell effects', data.profile.spells);
    map(); nearby();
  }
  async function refresh() {
    if (signal.aborted) return;
    const id = ++generation;
    if (inFlight) { queued = true; return; }
    inFlight = true;
    try {
      const d = await api('GET', '/api/performance-lab/inspector?' + new URLSearchParams(params));
      if (id !== generation || signal.aborted) return;
      if (d.error) throw Error(d.error);
      const w = 2 * d.radius + 1;
      const key = d.map + ':' + d.x + ':' + d.y + ':' + w;
      if (terrainKey !== key) {
        const query = new URLSearchParams({ facet: d.map, x: Math.max(0,d.x - d.radius), y: Math.max(0,d.y - d.radius), w, h: w });
        land = w <= 64 ? await api('GET','/api/map/slice?' + query).catch(() => null) : null;
        terrainKey = key;
      }
      if (id !== generation || signal.aborted) return;
      data = d;
      if (params.follow && d.active) {
        params = { ...params, x: d.x, y: d.y, map: d.map };
        if (!root.querySelector('form').contains(document.activeElement)) controls();
      }
      render();
      get('state').textContent = (paused ? 'Paused · ' : 'Live · ') + clock(d.at);
    } catch (e) { if (!signal.aborted) get('state').textContent = e.message; }
    finally { inFlight = false; if (queued) { queued = false; void refresh(); } }
  }
  on(root.querySelector('form'),'submit',(e) => {
    e.preventDefault();
    params = { map: +get('map').value, x: +get('x').value, y: +get('y').value, radius:+get('radius').value, serial:0, follow:0 };
    controls(); refresh();
  });
  on(get('jump'), 'change', (e) => {
    if (!e.target.value) return;
    const [x,y] = e.target.value.split(',').map(Number);
    params = { ...params, map: x === 5760 ? 1 : +get('map').value, x, y, serial: 0, follow: 0 };
    controls(); e.target.value = ''; refresh();
  });
  on(get('radius'), 'change', (e) => { params.radius = +e.target.value; refresh(); });
  on(get('follow'),'click', () => select(+get('serial').value));
  on(get('filter'),'input', nearby);
  on(get('layer'),'change', map);
  on(get('refresh'),'click', () => { terrainKey = null; refresh(); });
  on(get('pause'),'click', () => {
    paused = !paused;
    get('pause').textContent = paused ? 'Resume' : 'Pause';
    if (!paused) refresh(); else get('state').textContent = 'Paused';
  });
  on(root, 'click', (e) => {
    const b = e.target.closest('.wi [data-id]');
    if (b) select(+b.dataset.id);
  });
  function point(e) {
    const rect = canvas.getBoundingClientRect(), scale = (2 * data.radius + 1) / rect.width;
    return { x: data.x - data.radius + Math.floor((e.clientX - rect.left) * scale),
      y: data.y - data.radius + Math.floor((e.clientY - rect.top) * scale), scale };
  }
  on(canvas,'pointermove',(e) => {
    if (!data) return;
    const p = point(e), n = data.size;
    const row = data.cells.find((c) => c.x === Math.floor(p.x / n) * n && c.y === Math.floor(p.y / n) * n);
    get('hover').textContent = coord(p) + (row ? ' · ' + row.hits + ' hits · ' + row.deaths + ' deaths · ' + row.casts + ' casts · ' + row.spent + ' GP spent · ' + row.paid + ' GP paid out' : ' · Quiet cell');
  });
  on(canvas,'click',(e) => {
    if (!data) return;
    const p = point(e);
    const distance = (m) => Math.hypot(m.x - p.x, m.y - p.y);
    const m = data.actors.reduce((a,b) => !a || distance(b) < distance(a) ? b : a, null);
    if (m && distance(m) <= p.scale * 10) return select(m.serial);
    params.x = Math.min(7167, Math.max(0, p.x)); params.y = Math.min(4095, Math.max(0, p.y)); select(0);
  });
  const timer = setInterval(() => { if (!paused && !document.hidden && !inFlight) refresh(); }, 5000);
  signal.addEventListener('abort', () => clearInterval(timer), { once: true });
  return refresh();
}
