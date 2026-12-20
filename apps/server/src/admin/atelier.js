// The server owns validation, collision checks and the revision used for applying a preview.
const brushes = {
  Oak: 0xd94,
  Road: 0x519,
  River: 0x1797,
  Lantern: 0xb20,
  Actor: 0x191,
  Cottage: 0x80,
  Custom: 0x51b,
  Erase: 0,
};
const pages = ['World painter', 'Event studio', 'Content manager', 'Time machine', 'Inspector'];
const hex = (id) => '0x' + Number(id).toString(16);
const position = (t) => [t.map, t.x, t.y, t.z].join(' · ');
const cell = (x, y) => x + ',' + y;
function example() {
  const tiles = [];
  for (let i = -6; i <= 6; i++)
    tiles.push({ dx: i, dy: 0, kind: 'item', art: brushes.Road, name: 'Stone path' });
  for (const [name, x, y] of [
    ['Oak', -5, -3],
    ['Oak', 3, -4],
    ['Oak', -4, 4],
    ['Lantern', 5, 1],
    ['Lantern', -5, 1],
    ['Actor', 0, -2],
  ]) {
    tiles.push({
      dx: x,
      dy: y,
      kind: name === 'Actor' ? 'actor' : 'item',
      art: brushes[name],
      name: name === 'Actor' ? 'Lyra' : name,
    });
  }
  return {
    id: 'starlit-grove',
    title: 'Starlit grove',
    version: 1,
    origin: { x: 5789, y: 1218, z: 0, map: 1 },
    tiles,
    dependencies: [],
    rule: {
      trigger: 'enter',
      condition: 'always',
      radius: 8,
      cues: [
        { at: 0, type: 'light', value: 1 },
        { at: 1, type: 'speech', text: 'When the stars awaken, follow their light.' },
        { at: 2, type: 'effect', value: 0x375a },
        { at: 3, type: 'sound', value: 0x1f2 },
        { at: 4, type: 'quest', value: 0xb20, text: 'Find the western lantern' },
      ],
    },
  };
}
const tint = (art) =>
  ({
    [brushes.Oak]: '#388475',
    [brushes.Road]: '#948574',
    [brushes.River]: '#2f7697',
    [brushes.Lantern]: '#bb863d',
    [brushes.Actor]: '#8771aa',
  })[art] ?? '#746857';
function board(canvas, model, busy, blocks) {
  const c = canvas.getContext('2d');
  c.clearRect(0, 0, 840, 492);
  const tiles = new Map(model.tiles.map((t) => [cell(t.dx, t.dy), t]));
  const occupied = new Set(busy.map((t) => cell(t.x - model.origin.x, t.y - model.origin.y)));
  const stop = new Set(blocks.map((t) => cell(t.x - model.origin.x, t.y - model.origin.y)));
  const poly = (fill, points, stroke) => {
    c.beginPath();
    for (const [x, y] of points) c.lineTo(x, y);
    c.closePath();
    c.fillStyle = fill;
    c.fill();
    if (stroke) {
      c.strokeStyle = stroke;
      c.stroke();
    }
  };
  for (let i = -10; i <= 10; i++)
    for (let j = -10; j <= 10; j++) {
      const k = cell(i, j),
        t = tiles.get(k);
      c.save();
      c.translate(420 + 19 * (i - j), 254 + 10 * (i + j));
      poly(
        t ? tint(t.art) : occupied.has(k) ? '#565e6e' : (i + j) % 2 ? '#203f3c' : '#244744',
        [
          [0, -10],
          [19, 0],
          [0, 10],
          [-19, 0],
        ],
        stop.has(k) ? '#ff7555' : !i && !j ? '#ffde97' : '#112b2a',
      );
      if (t?.art === brushes.Oak) {
        c.fillStyle = '#956a4e';
        c.fillRect(-2, -18, 4, 18);
        for (let y = -6; y >= -22; y -= 8)
          poly(y === -22 ? '#8dc499' : '#569779', [
            [-12, y],
            [0, y - 18],
            [12, y],
            [0, y + 3],
          ]);
      } else if (t?.art === brushes.Lantern) {
        const glow = c.createRadialGradient(0, -22, 1, 0, -22, 26);
        glow.addColorStop(0, '#ffd77b');
        glow.addColorStop(1, '#ffb84000');
        c.fillStyle = glow;
        c.fillRect(-26, -48, 52, 52);
        c.fillStyle = '#403326';
        c.fillRect(-1, -18, 3, 18);
        poly(
          '#fff1aa',
          [
            [0, -31],
            [6, -24],
            [0, -17],
            [-6, -24],
          ],
          '#eaac5c',
        );
      } else if (t?.kind === 'actor') {
        poly('#cbb6ff', [
          [-7, 1],
          [0, -22],
          [7, 1],
        ]);
        c.fillStyle = '#fed3a1';
        c.beginPath();
        c.arc(0, -20, 5, 0, Math.PI * 2);
        c.fill();
      } else if (t && [0x80, 0x81, 0x82].includes(t.art)) {
        poly('#b79c84', [
          [-18, 0],
          [-18, -23],
          [0, -14],
          [0, 9],
        ]);
        poly('#7d695b', [
          [0, -14],
          [18, -23],
          [18, 0],
          [0, 9],
        ]);
        poly('#dfc7a6', [
          [-18, -23],
          [0, -32],
          [18, -23],
          [0, -14],
        ]);
      } else if (t?.art === brushes.River)
        poly('#9bd7d4', [
          [-10, 1],
          [3, -4],
          [9, -4],
          [-3, 1],
        ]);
      if (stop.has(k)) {
        c.fillStyle = '#ff7959';
        c.fillRect(-4, -5, 8, 8);
      }
      c.restore();
    }
}
export function mountAtelier({ root, signal, api, esc }) {
  let data = example(),
    tab = 0,
    target = 'lab',
    report = {},
    busy = [],
    brush = 'Oak',
    size = 1,
    undo = [],
    diff,
    player = 0,
    serial = 0,
    detail,
    loading = false,
    dirty = false;
  let custom = 0x519,
    hue = 0,
    label = 'Moonstone',
    message = '',
    warning = false;
  const destination = structuredClone(data.origin);
  const offline = () => target === 'lab' && report.offline;
  const paused = new Set(['preview', 'scan', 'simulate', 'save', 'import', 'follow', 'trace']);
  window.addEventListener('beforeunload', (event) => {
    if (!dirty) return;
    event.preventDefault();
    event.returnValue = true;
  }, { signal });
  const request = async (op, body = {}, to = target) => {
    const response = await api('POST', '/api/gm-land/atelier', { ...body, op, target: to });
    if (response?.error) throw Error(response.error);
    return response;
  };
  const $ = (q) => root.querySelector(q);
  const select = (key, values, v) =>
    `<select aria-label="${esc(key)}" data-k="${key}">${values.map((a) => `<option ${v === a ? 'selected' : ''}>${esc(a)}</option>`).join('')}</select>`;
  const field = (key, title, v, type = 'number') =>
    `<label>${title}<input type="${type}" data-k="${key}" value="${esc(v)}"></label>`;
  const btn = (action, text, chosen = false) =>
    `<button data-do="${esc(action)}" type="button" class="${chosen ? 'chosen' : ''}"${offline() && paused.has(action) ? ' disabled title="Start GM Land and refresh Atelier first"' : ''}>${esc(text)}</button>`;
  const note = (msg, err = false) => {
    message = msg;
    warning = err;
    if ($('#atelier-note')) {
      $('#atelier-note').textContent = message;
      $('#atelier-note').classList.toggle('warn', err);
    }
  };
  const edit = () => {
    dirty = true;
    diff = null;
    $('#atelier-diff')?.replaceChildren();
  };
  const survey = async () => {
    busy = (await request('survey', { origin: data.origin })).rows;
  };
  const refresh = async () => {
    // Keep the draft and the selected destination when the lab is stopped.
    // Opening the painter must never start a server or select the live shard.
    if (target === 'lab') {
      const state = await api('GET', '/api/gm-land/status');
      if (!state.local && (state.phase !== 'online' || state.busy)) {
        report = { offline: true };
        busy = [];
        player = 0;
        detail = null;
        note('GM Land is ' + (state.phase || 'unavailable') + '. You can edit locally. Start the lab and refresh to preview or export.');
        return;
      }
    }
    report = await request('status');
    if (!report.players.some((p) => p.serial === player)) player = report.players[0]?.serial || 0;
    await survey();
  };
  function painter() {
    return `<div class="at-split"><section class="at-map"><canvas width="840" height="492" aria-label="Isometric tile editor"></canvas>
  <div class="at-row"><output id="at-pos">21 × 21 · Centre marked in gold</output>${btn('scan', 'Scan area')}${btn('undo', 'Undo stroke')}${btn('clear', 'Clear draft')}</div></section>
  <aside><h3>Brushes</h3><div class="at-tools">${Object.keys(brushes)
    .map((k) => btn('brush/' + k, k, brush === k))
    .join('')}</div>
  <div class="at-row">${[1, 3, 5].map((s) => btn('size/' + s, s + ' × ' + s, size === s)).join('')}</div>
  ${['Custom', 'Actor'].includes(brush) ? field('label', 'Name', label, 'text') + field('custom', brush === 'Actor' ? 'Body ID' : 'Item ID', custom) : ''}
  ${field('hue', 'Hue', hue)}<p id="at-count">${data.tiles.length} painted tiles</p>
  <small>Grey cells show live entities. Red marks indicate blocked placement after preview. Terrain is unchanged. Cottage stamps an open stone shell.</small></aside></div>`;
  }
  function studio() {
    const r = data.rule;
    return `<div class="at-row"><h3>Visual script</h3>${btn('simulate', 'Dry run')}${btn('add', '+ Connect action')}</div>
 <div class="at-flow"><div><b>01 · When</b>${select('trigger', ['enter', 'actor', 'manual', 'dawn', 'dusk'], r.trigger)}</div><span>→</span>
 <div><b>02 · If</b>${select('condition', ['always', 'day', 'night', 'rain', 'snow'], r.condition)}</div><span>→</span>
 <div><b>03 · Audience</b>${field('radius', 'Tiles', r.radius)}</div></div>
 <p>Enter the radius or double-click the actor. Start plays a saved timeline manually. Cues run in order of time, then row.</p>
 ${r.cues
   .map(
     (a, i) => `<div class="at-cue"><strong>${i + 1}</strong>${field('at/' + i, 'Seconds', a.at)}
 ${select('type/' + i, ['speech', 'effect', 'sound', 'light', 'quest'], a.type)}
 ${['speech', 'quest'].includes(a.type) ? field('text/' + i, 'Text', a.text ?? '', 'text') : ''}
 ${a.type !== 'speech' ? field('value/' + i, { light: 'On 1 / Off 0', quest: 'Target art', sound: 'Sound ID', effect: 'Art ID' }[a.type], a.value ?? 0) : ''}
 ${btn('up/' + i, '↑') + btn('delete/' + i, 'Remove')}</div>`,
   )
   .join('')}
 <p>Quest uses the first matching art in reading order or the centre. Reach it in five minutes. Light cues switch project lanterns only.</p>`;
  }
  function modules() {
    return `<h3>Content manager</h3><div class="at-row">${btn('save', 'Export draft') + btn('import', 'Open module') + btn('new', 'New from example')}
 <input type="file" accept=".json" hidden id="at-file"></div>
 <p>Versioned JSON · SHA-256 · UO art references, actors, objectives and a timed script. Dependencies use a minimum version.</p>
 ${field('dependencies', 'Required modules', data.dependencies.map((d) => d.id + '@' + d.version).join(', '), 'text')}<small>For example, forest@1, lanterns@2</small>
 <h3>Deployment studio</h3><p>${report.local ? 'Open Atelier on the main shard to compare and publish.' : target === 'lab' ? 'Publish compares a saved GM Land module with the main shard. Verify destination coordinates first.' : 'You are editing the main shard.'}</p>
 ${
   !report.local && target === 'lab'
     ? `<div class="at-cue"><strong>Main shard</strong>${Object.keys(destination)
         .map((k) => field('dest/' + k, k.toUpperCase(), destination[k]))
         .join('')}</div>`
     : ''
 }
 ${
   report.projects
     ?.map(
       (
         p,
       ) => `<div class="at-cue"><div><b>${esc(p.title)}</b><br>${esc(p.id)}@${p.version} · ${position(p.origin)} · ${p.count} objects</div>
 ${btn('load/' + p.id, 'Edit') + btn('backup/' + p.id, 'Download') + btn('start/' + p.id, 'Start') + btn('stop/' + p.id, 'Stop') + (target === 'lab' && !report.local ? btn('publish/' + p.id, 'Publish…') : '') + btn('remove/' + p.id, 'Remove…')}</div>`,
     )
     .join('') || 'No saved modules here yet.'
 }`;
  }
  function history() {
    return `<h3>Time machine</h3><p>Restore the selected project to the state before a revision. Other modules and player property stay in place. Last 48 edits.</p>
 ${
   report.history
     ?.map(
       (
         h,
       ) => `<div class="at-cue"><b>#${h.revision} · ${esc(h.id)}</b>${esc(new Date(h.at).toLocaleString())} · ${position(h.origin)} · ${h.before ?? 0} → ${h.after ?? 0} tiles
 ${btn('restore/' + h.revision, 'Compare & restore')}</div>`,
     )
     .join('') || 'No edits yet.'
 }`;
  }
  function inspector() {
    const r = detail;
    return `<h3>World inspector</h3><div class="at-row">
 <select data-k="player" aria-label="Connected player">${report.players?.map((p) => `<option value="${p.serial}" ${p.serial === player ? 'selected' : ''}>${esc(p.name)} · ${position(p)}</option>`).join('') || '<option>No players connected</option>'}</select>
 ${btn('follow', 'Scan near player') + field('serial', 'Target serial', hex(serial), 'text') + btn('trace', 'Trace')}</div>
 <div class="at-row"><select data-k="pick" aria-label="Area entities"><option value="">Select nearby object</option>${busy.map((t) => `<option value="${t.serial}">${hex(t.serial)} · ${t.kind} ${hex(t.art)} at ${t.x}, ${t.y}, ${t.z}</option>`).join('')}</select></div>
 ${
   r
     ? `<div class="at-flow"><div><b>World · ${hex(r.serial)}</b>${r.present ? position(r) : 'Absent'}</div><span>→</span><div><b>Visibility</b>${r.inWindow ? 'Inside' : 'Outside'} · ${r.distance ?? '—'} tiles · base ${r.base}</div><span>→</span>
 <div><b>${r.enhanced ? 'NodeUO' : 'UO'} session</b>${r.sent ? 'In sent set' : 'Outside sent set'}</div></div>
 ${r.samples.map((s) => `<div class="at-cue">${esc(new Date(s.at).toLocaleTimeString())} · ${s.zoom}× · ${esc(s.state)} · Light ${esc(s.light)} · ${s.lights} lights · ${s.chunks} chunks</div>`).join('')}`
     : ''
 }
 <p>Client samples require an explicit share in [inspectworld. The sent set is server state, not a delivery receipt.</p>`;
  }
  function draw() {
    const c = $('.at-map canvas');
    if (c) {
      board(c, data, busy, diff?.result.blocks ?? []);
      $('#at-count').textContent = data.tiles.length + ' painted tiles';
    }
  }
  function render() {
    if (signal.aborted) return;
    const d = diff?.result;
    root.innerHTML = `<div id="atelier"><header><div><small>NODEUO  /  WORLD TOOLS</small><h2>Atelier</h2></div>
  <div class="at-row">${btn('lab', 'GM Land', target === 'lab') + (report.local ? '' : btn('main', 'Main shard', target === 'main')) + btn('reload', 'Refresh')}
  <b>${report.revision != null ? 'r' + report.revision + ' · ' + esc(report.phase) : 'Offline'}</b></div></header>
  <nav>${pages.map((p, i) => btn('tab/' + i, p, tab === i)).join('')}</nav>
  <div class="at-meta">${field('id', 'Project ID', data.id, 'text') + field('title', 'Name', data.title, 'text') + field('version', 'Version', data.version) + ['map', 'x', 'y', 'z'].map((k) => field(k, k.toUpperCase(), data.origin[k])).join('')}${btn('preview', 'Preview changes', true)}</div>
  <output id="atelier-note" role="status" class="${warning ? 'warn' : ''}">${esc(message)}</output>
  ${offline() ? '<a href="/#gmland" target="_blank" rel="noopener">Open GM Land in a new tab ↗</a>' : ''}
  <div id="atelier-diff">${
    d
      ? `<section><b>${diff.to === 'lab' ? 'GM LAND' : 'MAIN SHARD'} · ${esc(d.id)} · ${d.before?.version ?? '—'} → ${d.data?.version ?? 'removed'}</b>
  ${tab >= 2 ? `<div class="at-compare">${[d.before, d.data].map((p, i) => `<div><b>${i ? 'After' : 'Before'} · ${p ? esc(p.title) + ' · ' + position(p.origin) : 'Empty'}</b>${p ? `<canvas width="840" height="492" data-model="${i}"></canvas>${esc([p.rule.trigger, p.rule.condition, p.rule.cues.length + ' cues'].join(' → '))}` : ''}</div>`).join('')}</div>` : ''}
  <p>${d.data ? position(d.data.origin) : ''} ${d.relocated ? ' · moved' : ''} · +${d.added ?? 0} / ~${d.changed ?? 0} / −${d.removed} · ${d.blocks.length} blocked</p>
  ${d.blocks.length || d.missing.length ? esc([...d.missing, ...d.blocks.slice(0, 5).map((b) => b.reason + ' ' + b.x + ', ' + b.y)].join(' · ')) : btn('apply', 'Confirm changes', true)} ${btn('cancel', 'Cancel')}</section>`
      : ''
  }</div>
  ${[painter, studio, modules, history, inspector][tab]()}</div>`;
    if (d)
      root.querySelectorAll('[data-model]').forEach((c) => {
        const next = c.dataset.model === '1';
        board(c, next ? d.data : d.before, [], next ? d.blocks : []);
      });
    draw();
    bind();
  }
  function stash() {
    undo.push(structuredClone(data.tiles));
    if (undo.length > 24) undo.shift();
    edit();
  }
  function stamp(x, y) {
    const next = new Map(data.tiles.map((t) => [cell(t.dx, t.dy), t]));
    const radius = brush === 'Cottage' ? 2 : brush === 'Actor' ? 0 : (size - 1) / 2;
    for (let dx = x - radius; dx <= x + radius; dx++)
      for (let dy = y - radius; dy <= y + radius; dy++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) > 10) continue;
        const k = cell(dx, dy),
          customName = ['Custom', 'Actor'].includes(brush);
        if (brush === 'Erase') {
          next.delete(k);
          continue;
        }
        let art = customName ? custom : brushes[brush];
        if (brush === 'Cottage') {
          if (Math.max(Math.abs(dx - x), Math.abs(dy - y)) < 2 || (dx === x && dy === y + 2))
            art = brushes.Road;
          else art = Math.abs(dx - x) === 2 ? 0x80 : 0x81;
        }
        next.set(k, {
          dx,
          dy,
          art,
          hue,
          kind: brush === 'Actor' ? 'actor' : 'item',
          name: customName ? label : brush,
        });
      }
    data.tiles = [...next.values()];
    draw();
  }
  function bind() {
    const c = $('.at-map canvas');
    if (c) {
      let last = null;
      const point = (e) => {
        const rect = c.getBoundingClientRect();
        const x = (((e.clientX - rect.left) * 840) / rect.width - 420) / 38,
          y = (((e.clientY - rect.top) * 492) / rect.height - 254) / 20;
        const i = Math.round(y + x),
          j = Math.round(y - x);
        if (Math.max(Math.abs(i), Math.abs(j)) > 10) return;
        $('#at-pos').textContent = data.origin.x + i + ', ' + (data.origin.y + j) + ' · ' + brush;
        if (c.hasPointerCapture(e.pointerId) && last !== cell(i, j)) {
          stamp(i, j);
          last = cell(i, j);
        }
      };
      c.onpointerdown = (e) => {
        if (loading || e.button !== 0) return;
        c.setPointerCapture(e.pointerId);
        stash();
        last = null;
        point(e);
      };
      c.onpointermove = point;
    }
    const area = $('#atelier');
    area.onclick = (e) => {
      const a = e.target.closest('[data-do]');
      if (a) execute(a.dataset.do);
    };
    // Text and coordinates become dirty immediately, including while focused.
    area.oninput = (e) => {
      if (e.target.matches('input[data-k]')) change(e.target);
    };
    area.onchange = (e) => {
      if (!e.target.matches('input[data-k]')) change(e.target);
    };
    function change(el) {
      const k = el.dataset.k;
      if (el.id === 'at-file') {
        if (el.files[0]) execute('file', el.files[0]);
        return;
      }
      if (!k) return;
      const v = el.type === 'number' ? Number(el.value) : el.value;
      if (k === 'player') {
        player = Number(v);
        detail = null;
        render();
        return;
      }
      if (k === 'pick' || k === 'serial') {
        serial = Number(v);
        detail = null;
        if (k === 'pick' && serial) execute('trace');
        return;
      }
      if (k === 'label') {
        label = v;
        return;
      }
      if (k === 'custom') {
        custom = v;
        return;
      }
      if (k === 'hue') {
        hue = v;
        return;
      }
      edit();
      if (k.startsWith('dest/')) {
        destination[k.split('/')[1]] = v;
        return;
      }
      if (['map', 'x', 'y', 'z'].includes(k)) {
        data.origin[k] = v;
        busy = [];
        draw();
      } else if (k === 'dependencies')
        data.dependencies = v
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean)
          .map((s) => {
            const [id, n] = s.split('@');
            return { id, version: Number(n ?? 1) };
          });
      else if (k.includes('/')) {
        const [key, index] = k.split('/'),
          a = data.rule.cues[index];
        a[key] = v;
        if (key === 'type') {
          a.value = { light: 1, effect: 0x375a, sound: 0x1f2, quest: 0xb20 }[v] ?? 0;
          render();
        }
      } else if (['trigger', 'radius', 'condition'].includes(k)) data.rule[k] = v;
      else data[k] = v;
    }
  }
  const replace = () =>
    !dirty || window.confirm('Replace the current draft? Export it first to keep a copy.');
  const load = (p) => {
    data = p;
    undo = [];
    busy = [];
    dirty = false;
    tab = 0;
    diff = null;
  };
  async function preview(body, to = target) {
    const result = await request('preview', body, to);
    diff = { body, to, result };
    note('Check the destination, tile changes and conditions before confirming.');
  }
  async function execute(command, file) {
    if (loading || signal.aborted) return;
    loading = true;
    const [a, k] = command.split('/'),
      i = Number(k);
    // A pending preview or save must never confirm a newer draft. Keep the
    // file picker interactive until it hands the selected file back to us.
    const area = $('#atelier');
    if (a !== 'import') {
      area.inert = true;
      area.setAttribute('aria-busy', 'true');
    }
    try {
      if (a !== 'apply' && a !== 'tab') diff = null;
      if (a === 'tab') tab = i;
      if (a === 'brush') {
        brush = k;
        if (brush === 'Actor') {
          custom = 0x191;
          label = 'Lyra';
        }
        if (brush === 'Custom') {
          custom = 0x519;
          label = 'Moonstone';
        }
      }
      if (a === 'size') size = i;
      if (a === 'undo' && undo.length) {
        data.tiles = undo.pop();
        edit();
      }
      if (a === 'clear') {
        stash();
        data.tiles = [];
      }
      if (a === 'add') {
        data.rule.cues.push({
          at: Math.min(300, (data.rule.cues.at(-1)?.at ?? 0) + 1),
          type: 'speech',
          text: 'Welcome',
        });
        edit();
      }
      if (a === 'delete') {
        data.rule.cues.splice(i, 1);
        edit();
      }
      if (a === 'up' && i) {
        const list = data.rule.cues;
        list.splice(i - 1, 0, ...list.splice(i, 1));
        edit();
      }
      if (['main', 'lab', 'reload'].includes(a)) {
        if (a !== 'reload') {
          target = a;
          report = {};
          player = 0;
          busy = [];
          detail = null;
        }
        await refresh();
        if (!offline()) note(
          target === 'lab'
            ? 'Isolated GM Land · preview before placement.'
            : 'Live shard selected. Check coordinates before placement.',
          target === 'main',
        );
      }
      if (a === 'scan') {
        await survey();
        note('Area scanned · ' + busy.length + ' entities');
      }
      if (a === 'preview') await preview({ data: structuredClone(data) });
      if (a === 'restore') await preview({ history: i });
      if (a === 'publish') await preview({ id: k, destination: { ...destination } }, 'publish');
      if (a === 'remove') await preview({ id: k, remove: true });
      if (a === 'apply' && diff) {
        const { body, result, to } = diff;
        if (to !== 'lab' && !window.confirm('Apply this change to the MAIN shard?')) return;
        const r = await request('apply', { ...body, hash: result.hash, revision: result.revision }, to);
        if (body.data) dirty = false;
        diff = null;
        note(
          'Saved ' + r.id + ' · revision ' + r.revision + ' · ' + (to === 'lab' ? 'GM Land' : 'main shard'),
        );
        await refresh();
      }
      if (a === 'simulate') {
        const r = await request('simulate', { data });
        note(
          (r.passes ? 'Ready' : 'Condition blocked') +
            ' · ' +
            r.steps.map((c) => c.at + 's ' + c.type + ' ' + (c.text || c.value)).join(' → '),
          !r.passes,
        );
      }
      if (['start', 'stop'].includes(a)) {
        await request(a, { id: k });
        note(k + ' · ' + a);
        await refresh();
      }
      if (a === 'load' && replace()) {
        load((await request('export', { id: k })).data);
        await survey();
      }
      if (a === 'new' && replace()) {
        load(example());
        if (!offline()) await survey();
      }
      if (a === 'save' || a === 'backup') {
        const p = a === 'save' ? await request('package', { data }) : await request('export', { id: k });
        const link = document.createElement('a');
        link.download = p.data.id + '-v' + p.data.version + '.json';
        link.href = URL.createObjectURL(new Blob([JSON.stringify(p, null, 2)], { type: 'application/json' }));
        link.click();
        setTimeout(() => URL.revokeObjectURL(link.href), 1000);
      }
      if (a === 'import') {
        $('#at-file').click();
        return;
      }
      if (a === 'file' && replace()) {
        if (file.size > 200000) throw Error('Choose a project smaller than 200 KB.');
        load((await request('package', { pkg: JSON.parse(await file.text()) })).data);
        dirty = true;
        await survey();
        note('Checksum verified. Preview to install.');
      }
      if (a === 'follow') {
        const p = report.players?.find((t) => t.serial === player);
        if (!p) throw Error('Choose a player.');
        busy = (await request('survey', { origin: p })).rows;
      }
      if (a === 'trace') detail = await request('inspect', { player, serial });
      render();
    } catch (e) {
      note(e.message + (target === 'lab' && report.revision == null ? ' · Check GM Land is running.' : ''), true);
      render();
    } finally {
      area.inert = false;
      area.removeAttribute('aria-busy');
      loading = false;
    }
  }
  render();
  execute('reload');
  return () => dirty;
}
