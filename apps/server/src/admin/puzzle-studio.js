import { glyphs, initialBoard, isSolved, makeBoard, mapSizes, nextMove, playMove, validId, validateTrail } from './puzzle-engine.js';

const $ = id => document.getElementById(id);
const esc = value => String(value ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;')
  .replaceAll('>', '&gt;').replaceAll('"', '&quot;');
const json = body => ({ headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
const facets = ['Felucca', 'Trammel', 'Ilshenar', 'Malas', 'Tokuno', 'Ter Mur'];
const kinds = { lights: 'Lanterns', slide: 'Sliding tiles', order: 'Glyph sequence' };
const origins = { installed: 'Built-in', published: 'Published', drafts: 'Draft', new: 'New' };
const main = document.querySelector('main');
const locationLabel = s => (facets[s.map] || 'Select facet') + ' · ' + [s.x, s.y, s.z].join(', ');
const atSamePoint = (a,b) => a.map === b.map && a.x === b.x && a.y === b.y && a.z === b.z;
const seed = () => Math.floor(Math.random() * 1_000_000) + 1;
let catalog, selected, trail, stageIndex, toastTimer, busy = false, tab = 'station';
let mode, board, undo, hint, suggestion, layer, message;
const stage = () => trail.stages[stageIndex];
const pending = () => selected.source === 'published' && catalog.drafts.some(t => t.id === trail.id);
const locked = () => selected.source === 'installed' || pending();
const dirty = () => trail && (selected.source === 'new' || JSON.stringify(trail) !== JSON.stringify(selected.data));
const entries = () => ['drafts','published','installed'].flatMap(source => catalog[source].map(data => ({source, data})));

function dialog(id) {
  const box = $(id);
  box.returnValue = 'cancel';
  return new Promise(resolve => {
    box.onclose = () => resolve(box.returnValue === 'yes');
    box.showModal();
  });
}

function ask(title, text, action) {
  $('question').textContent = title;
  $('detail').textContent = text;
  $('confirm').textContent = action;
  return dialog('decision');
}
const canLeave = () => !busy && (!dirty() || ask('Discard unsaved changes?', 'Your last saved version will be kept.', 'Discard edits'));

function notify(text, error = false) {
  clearTimeout(toastTimer);
  $('alert').hidden = false;
  $('alert').classList.toggle('error', error);
  $('alert').querySelector('span').textContent = text;
  $('retry').hidden = !error;
  if (!error) toastTimer = setTimeout(() => { $('alert').hidden = true; },8000);
}
$('close').onclick = () => { $('alert').hidden = true; };
$('cancelAuth').onclick = () => $('auth').close();
$('auth').querySelector('form').onsubmit = async event => {
  event.preventDefault();
  const input = $('auth').querySelector('input'), confirm = $('auth').querySelector('.primary');
  confirm.disabled = true;
  try {
    const response = await fetch('/api/auth/reauth', {method:'POST', ...json({password:input.value})});
    if (!response.ok) throw new Error('Password not accepted.');
    if ($('auth').open) $('auth').close('yes');
  } catch (error) { $('auth').querySelector('p').textContent = error.message; }
  finally { input.value = ''; confirm.disabled = false; }
};

async function request(body, retry = true) {
  const response = await fetch('/api/puzzle-studio/' + (body ? 'save' : 'catalog'),
    body ? {method:'POST', ...json(body)} : {cache:'no-store'});
  if (response.status === 428 && body && retry) {
    $('auth').querySelector('p').textContent = '';
    if (await dialog('auth')) return request(body, false);
    throw new Error('No changes were sent. Confirm access to continue.');
  }
  if (response.status === 401) throw new Error('Session expired. Sign in to Admin in a new tab, then retry.');
  const result = await response.json();
  if (!response.ok || result.error) throw new Error(result.error || 'Could not load the puzzle library.');
  return result;
}

// A draft may have been created via the API with no board or incomplete
// coordinates. Repair only the editing copy and keep the original on disk.
function prepareDraft() {
  let repaired = false;
  if (!trail.stages.length) { trail.stages.push(newStage()); repaired = true; }
  for (const s of trail.stages) {
    const grid = (a, max) => a.length === 9 && a.every(i=>Number.isInteger(i) && i>=0 && i<=max);
    if (s.kind === 'lights' && grid(s.start,1) && grid(s.target,1)) continue;
    if (s.kind === 'slide' && grid(s.start,8) && new Set(s.start).size === 9 && s.target.join() === '1,2,3,4,5,6,7,8,0') continue;
    if (s.kind === 'order' && !s.start.length && s.target.every(i=>Number.isInteger(i) && i>=0 && i<9)) continue;
    if (!Object.hasOwn(kinds,s.kind)) s.kind = 'lights';
    Object.assign(s, makeBoard(s.kind));
    repaired = true;
  }
  if (repaired) notify('Missing or damaged boards were replaced with examples in this edit. Review before saving.');
}

function choose(item, index = 0) {
  selected = item;
  trail = structuredClone(item.data);
  if (item.source === 'drafts') prepareDraft();
  stageIndex = Math.min(index, trail.stages.length - 1);
  resetBoard(locked() ? 'test' : 'layout');
  $('filter').value = '';
  render();
  $('trails').querySelector('[aria-current=true]')?.scrollIntoView({block:'nearest'});
  $('settings').scrollTop = 0;
}

async function load(action) {
  if (busy) return;
  busy = true;
  main.inert = true;
  $('alert').hidden = true;
  document.querySelectorAll('header button').forEach(button => { button.disabled = true; });
  $('status').textContent = action ? 'Saving…' : 'Loading trails…';
  const id = trail?.id;
  try {
    let payload;
    if (action) {
      payload = { action, revision: catalog.revision };
      if (action === 'draft' || action === 'publish') payload.trail = trail;
      if (action === 'discard' || action === 'remove') payload.id = id;
    }
    const result = await request(payload);
    const source = action === 'draft' ? 'drafts' : action === 'publish' ? 'published' : selected?.source;
    catalog = result;
    const library = entries();
    const found = library.find(row => row.data.id === id && row.source === source)
      || library.find(row => row.data.id === id);
    choose(found || library[0], found ? stageIndex : 0);
    if (action || result.notice) notify(result.notice || ({
      draft: 'Draft saved.', publish: 'Trail published.', remove: 'Trail removed.',
      discard: 'Draft discarded.', sync: 'World updated.',
    })[action], !action || /incomplete/i.test(result.notice || ''));
  } catch (error) {
    notify(error.message, true);
    if (!catalog) $('status').textContent = 'Could not load trails';
  } finally {
    busy = false;
    if (catalog) { main.inert = false; validate(); }
  }
}

const duplicateId = () => selected.source === 'new' && entries().some(row => row.data.id === trail.id);
function problems() {
  const errors = validateTrail(trail).slice();
  if (duplicateId()) errors.unshift('Choose a unique trail ID.');
  const taken = [...catalog.installed,...catalog.published].filter(t => t.id !== trail.id);
  if (taken.some(t => t.title.trim().toLowerCase() === trail.title.trim().toLowerCase())) errors.push('Choose a unique reward title.');
  for (const [i, s] of trail.stages.entries()) {
    const conflict = taken.find(t => t.stages.some(p => atSamePoint(p,s)));
    if (conflict) errors.push('Stage ' + (i+1) + ' shares a position with “' + conflict.name + '”. Move it before publishing.');
  }
  return errors;
}

function validate() {
  const errors = problems();
  $('checks').classList.toggle('invalid', !!errors.length);
  $('checks').innerHTML = errors.length
    ? '<strong>Check before publishing · ' + errors.length + '</strong><ul>' + errors.map(e=>'<li>'+esc(e)+'</li>').join('') + '</ul>'
    : '<strong>✓ Trail validated</strong> · ' + trail.stages.length + (trail.stages.length === 1 ? ' stage solvable' : ' stages solvable');
  $('status').textContent = (dirty() ? 'Unsaved edits' : origins[selected.source]) + '  ·  Revision ' + catalog.revision;
  $('status').classList.toggle('dirty', !!dirty());
  $('reset').disabled = !dirty() || busy;
  $('duplicate').disabled = busy;
  $('save').disabled = busy || locked() || !dirty() || !validId(trail.id) || duplicateId();
  $('publish').disabled = busy || locked() || !!errors.length || (selected.source === 'published' && !dirty());
  $('sync').disabled = busy || dirty() || !catalog.live;
  $('export').disabled = busy || dirty() || !(catalog.drafts.length || catalog.published.length);
}

function newId(base) {
  const all = entries();
  const prefix = base.slice(0,32).replace(/-+$/,'');
  let i = 1;
  while (all.some(row => row.data.id === prefix + '-' + i)) i++;
  return prefix + '-' + i;
}

function newStage(after) {
  return {
    name: 'The harbour lights', kind: 'lights', ...makeBoard('lights', seed()),
    map: after?.map ?? 1, x: (after?.x ?? 1492) + 3, y: after?.y ?? 1624, z: after?.z ?? 10,
    clue: 'Match the lanterns to the chart to call the ship home.',
    hint: 'Each lamp also switches its neighbours to the north, south, east and west.',
  };
}

$('create').onclick = async () => {
  if (!await canLeave()) return;
  tab = 'story';
  choose({ source:'new', data:{
    id: newId('harbour'), name:'Last ship home', title:'Harbour Keeper', secret:false,
    intro:'A ship is waiting for the lamps on the quay.', ending:'The mast comes into sight at dawn.',
    stages:[newStage()],
  }});
  $('name').select();
};

$('duplicate').onclick = async () => {
  if (dirty() && !await ask('Copy this edit?', 'Unsaved changes will move to the copy. The current trail will keep its saved version.', 'Duplicate')) return;
  const copy = structuredClone(trail);
  copy.id = newId(trail.id);
  copy.name = trail.name.slice(0,35) + ' · Copy';
  tab = 'story';
  choose({source:'new', data:copy}, stageIndex);
  notify('Choose new locations and a unique reward title before publishing this copy.');
  $('name').select();
};

$('reset').onclick = async () => {
  if (!await canLeave()) return;
  choose(selected.source === 'new' ? entries()[0] : selected, stageIndex);
};
$('refresh').onclick = $('retry').onclick = async () => { if (await canLeave()) await load(); };
$('save').onclick = () => load('draft');
$('publish').onclick = async () => {
  if (problems().length) return;
  const existing = catalog.published.some(t=>t.id === trail.id);
  const effect = catalog.live ? 'Its world objects will be updated now.' : 'CreateWorld will place the stages when you populate this world.';
  const reset = existing ? ' Editing a published trail restarts its puzzle progress for players.' : '';
  if (await ask(existing ? 'Replace published trail?' : 'Publish trail?', '“' + trail.name + '” · ' + effect + reset, 'Publish')) await load('publish');
};
$('export').onclick = async () => {
  if (busy || dirty()) return;
  try {
    const {revision,drafts,published,notice} = await request();
    if (notice) return notify(notice, true);
    if (revision !== catalog.revision) return notify('Library changed. Refresh to review it before export.', true);
    const data = JSON.stringify({revision,drafts,published},null,2) + '\n';
    const url = URL.createObjectURL(new Blob([data],{type:'application/json'}));
    const a = document.createElement('a');
    a.href = url;
    a.download = 'puzzle-trails.json';
    a.click();
    setTimeout(()=>URL.revokeObjectURL(url),30_000);
  } catch (error) { notify(error.message,true); }
};
$('sync').onclick = async () => {
  if (await ask('Sync puzzle objects?', 'Reconcile all built-in and published puzzle stages with this world. Drafts will be ignored.', 'Sync world')) await load('sync');
};
window.addEventListener('beforeunload', event => {
  if (!dirty()) return;
  event.preventDefault();
  event.returnValue = '';
});

function library() {
  const query = $('filter').value.toLowerCase().trim();
  const matches = entries().filter(({data:t}) => (t.name + ' ' + t.id).toLowerCase().includes(query));
  $('trails').innerHTML = matches.map(({data:t,source},i) => {
    const current = source === selected.source && t.id === selected.data.id;
    return '<button data-row="' + i + '" aria-current="' + current + '"><span>' + esc(t.name || t.id)
      + '</span><small class="' + source + '">' + origins[source] + ' · ' + t.stages.length + (t.stages.length === 1 ? ' stage' : ' stages')
      + (t.secret ? ' · Secret' : '') + '</small></button>';
  }).join('') || '<p class="note">No matching trails.</p>';
  $('trails').onclick = async event => {
    const button = event.target.closest('button');
    if (button && await canLeave()) choose(matches[button.dataset.row]);
  };
}
$('filter').oninput = library;

function markers() {
  $('stageCount').textContent = 'Stages · ' + trail.stages.length + ' / 8';
  $('add').disabled = locked() || trail.stages.length >= 8;
  $('stages').innerHTML = trail.stages.map((s,i) =>
    '<button data-stage="' + i + '" aria-current="' + (stageIndex === i) + '"><span>' + (i+1) + '</span><span>'
      + esc(s.name || 'Untitled') + '<small>' + esc(kinds[s.kind]) + ' · ' + (facets[s.map] || 'Select facet') + '</small></span></button>').join('');
  $('population').textContent = catalog.live ? 'World populated' : 'Awaiting CreateWorld';
  const placed = catalog.placed[trail.id] || 0;
  $('world').textContent = catalog.live
    ? placed + ' placed for this ID. Sync restores missing puzzle objects across the shard.'
    : 'Publish here, then run [createworld to place the stages. Drafts stay in the studio.';
}

function selectStage(index) {
  stageIndex = index;
  tab = 'station';
  resetBoard(locked() ? 'test' : mode);
  render();
  $('stages').querySelector('[aria-current=true]').scrollIntoView({block:'nearest'});
  $('settings').scrollTop = 0;
}
$('stages').onclick = event => {
  const button = event.target.closest('button');
  if (button && Number(button.dataset.stage) !== stageIndex) selectStage(Number(button.dataset.stage));
};
$('add').onclick = () => {
  trail.stages.push(newStage(trail.stages.at(-1)));
  mode = 'layout';
  selectStage(trail.stages.length - 1);
};

function field(data, key, label, max, fixed = false) {
  const props = ' id="' + key + '" maxlength="' + max + '"' + (fixed ? ' disabled' : '');
  const value = esc(data[key]);
  return '<label>' + label + (max < 100
    ? '<input' + props + ' value="' + value + '">'
    : '<textarea' + props + ' rows="3">' + value + '</textarea>') + '</label>';
}

function settings() {
  const story = tab === 'story', s = stage();
  for (const id of ['station','story']) $(id).setAttribute('aria-pressed',String(tab === id));
  $('source').innerHTML = '<strong>' + esc(trail.name || trail.id) + '</strong>'
    + (pending() ? '<button id="resume">Edit saved draft</button>' :
      '<small>' + (locked() ? 'Built-in · Duplicate to edit' : 'Local · ' + esc(trail.id)) + '</small>');
  if (pending()) $('resume').onclick = () => choose(entries().find(r=>r.source === 'drafts' && r.data.id === trail.id), stageIndex);

  const data = story ? trail : s;
  const storyFields = () => field(trail,'name','Trail name',42) + field(trail,'id','Trail ID',40,selected.source !== 'new')
    + field(trail,'intro','Introduction',180) + field(trail,'ending','Ending',180)
    + field(trail,'title','Reward title',30) + '<label class="inline"><input id="secret" type="checkbox"'
    + (trail.secret ? ' checked' : '') + '> Hide in journal until discovered</label>';
  const positions = ['x','y','z'].map(k => '<label>' + k.toUpperCase() + '<input type="number" id="' + k
    + '" value="' + esc(s[k]) + '" min="' + (k === 'z' ? -128 : 0) + '" step="1"></label>').join('');
  const stageFields = () => field(s,'name','Stage name',38)
    + '<label>Mechanism<select id="kind">' + Object.entries(kinds).map(([k,label]) =>
      '<option value="' + k + '">' + label + '</option>').join('') + '</select></label>'
    + '<div class="location"><label>Facet<select id="map">' + facets.map((label,i)=>
      '<option value="' + i + '">' + label + '</option>').join('') + '</select></label>'
    + '<div class="row">' + positions + '</div><small id="bounds"></small>'
    + (locked() ? '' : '<button id="openPicker">Choose on map</button>') + '</div>'
    + field(s,'clue','Clue',180) + field(s,'hint','Hint',140);
  $('settings').innerHTML = '<fieldset' + (locked() ? ' disabled' : '') + '>' + (story ? storyFields() : stageFields())
    + '</fieldset><div id="manage" class="row"></div>';

  if (!story) {
    if ($('openPicker')) $('openPicker').onclick = sitePicker;
    $('map').value = s.map;
    $('kind').value = s.kind;
    bounds();
    $('kind').onchange = async () => {
      const kind = $('kind').value;
      if (!await ask('Change mechanism?', 'The board will be replaced. Check the clue and hint before publishing.', 'Replace board')) {
        $('kind').value = s.kind;
        return;
      }
      Object.assign(s, {kind}, makeBoard(kind,seed()));
      resetBoard('layout');
      render();
    };
  }
  $('settings').oninput = event => {
    const input = event.target, key = input.id;
    if (key === 'kind' || locked()) return;
    if (input.type === 'checkbox') data[key] = input.checked;
    else if (['x','y','z','map'].includes(key)) data[key] = input.value === '' ? null : Number(input.value);
    else {
      data[key] = input.value.replace(/[\r\n]+/g,' ');
      if (data[key] !== input.value) input.value = data[key];
    }
    if (key === 'map') bounds();
    if (story) {
      $('source').querySelector('strong').textContent = trail.name || trail.id;
      if (key === 'id') $('source').querySelector('small').textContent = 'Local · ' + trail.id;
    } else {
      headings();
      if (key === 'hint' && hint) drawBoard();
    }
    if (key === 'name' || key === 'map' || key === 'id') markers();
    validate();
  };

  function manage(text, action, disabled = false, danger = false) {
    const button = document.createElement('button');
    button.textContent = text;
    button.className = danger ? 'danger' : '';
    button.onclick = action;
    button.disabled = disabled;
    $('manage').append(button);
  }
  if (story) {
    if (['drafts','published'].includes(selected.source)) {
      const draft = selected.source === 'drafts';
      const text = draft ? 'Discard saved draft' : 'Remove published trail';
      const note = draft ? 'Any published version will remain in the world.' : 'Its stages will be withdrawn from this world.';
      manage(text, async () => {
        if (await ask(text + '?', note + ' This also discards unsaved edits.', draft ? 'Discard' : 'Remove')) {
          await load(draft ? 'discard' : 'remove');
        }
      }, false, true);
    }
  } else if (locked()) {
    manage('View on map', sitePicker);
  } else {
    const move = delta => {
      const next = stageIndex + delta;
      [trail.stages[stageIndex], trail.stages[next]] = [trail.stages[next], trail.stages[stageIndex]];
      selectStage(next);
    };
    manage('↑ Earlier', () => move(-1), stageIndex === 0);
    manage('↓ Later', () => move(1), stageIndex === trail.stages.length - 1);
    manage('Delete', async () => {
      if (await ask('Delete stage?', 'Remove “' + s.name + '” from this edit?', 'Delete')) {
        trail.stages.splice(stageIndex,1);
        selectStage(Math.min(stageIndex,trail.stages.length - 1));
      }
    }, trail.stages.length === 1, true);
  }
}

// The map editor serves merged terrain and statics. Picking a point only
// updates the draft, never the land or the world editor's undo history.
let colours, landmarks;
async function sitePicker() {
  const s = stage(), canvas = $('terrain'), picker = $('picker');
  const ctx = canvas.getContext('2d'), side = 25, size = canvas.width / side;
  const nearby = [...catalog.installed,...catalog.published].filter(t=>t.id!==trail.id)
    .flatMap(t=>t.stages).concat(trail.stages.filter(row=>row!==s));
  let map = mapSizes[s.map] ? s.map : 1, x = s.x || 0, y = s.y || 0, z = s.z ?? 0;
  let left, top, cells, tiles, generation = 0;
  const clamp = (v, max) => Math.min(max,Math.max(0,v));
  const read = url => fetch(url).then(r=>r.ok ? r.json() : null).catch(()=>null);
  const height = () => tiles?.[(y-top)*side+x-left]?.[1];
  function paint() {
    const land = height();
    $('useLand').disabled = land == null;
    if (land == null) $('useLand').checked = false;
    const elevation = $('useLand').checked ? land : z;
    $('point').textContent = locationLabel({map,x,y,z:elevation});
    $('terrainNote').textContent = tiles
      ? 'Land height ' + land + ' · ' + (cells?.[(x-left)+'|'+(y-top)]?.length || 0) + ' objects at this tile.'
      : 'Grid only. Terrain unavailable. Set Z manually.';
    ctx.fillStyle = '#0c1820';
    ctx.fillRect(0,0,canvas.width,canvas.height);
    for (let i=0;i<side*side;i++) {
      const col = i%side, row = Math.floor(i/side);
      const [id,h] = tiles?.[i] ?? [0,0];
      const objects = cells?.[col+'|'+row];
      const art = objects?.at(-1)?.tileId;
      const colour = (art && colours?.static?.[art]) || colours?.land?.[id];
      ctx.fillStyle = colour ? 'rgb(' + [colour>>10, colour>>5, colour].map(n=>(n&31)*8).join(',') + ')'
        : 'hsl(193 32% ' + (20+clamp(h,45)) + '%)';
      ctx.fillRect(col*size,row*size,size-1,size-1);
    }
    for (const p of nearby) {
      if (p.map!==map) continue;
      ctx.fillStyle = '#ffcb63';
      ctx.beginPath();
      ctx.arc((p.x-left+.5)*size,(p.y-top+.5)*size,9,0,2*Math.PI);
      ctx.fill();
    }
    ctx.lineWidth = 6;
    ctx.strokeStyle = '#10212f';
    ctx.strokeRect((x-left)*size,(y-top)*size,size,size);
    ctx.lineWidth = 3;
    ctx.strokeStyle = '#fbfffe';
    ctx.strokeRect((x-left)*size,(y-top)*size,size,size);
  }
  async function center() {
    const id = ++generation;
    const [w,h] = mapSizes[map];
    x = clamp(Math.round(x), w-1);
    y = clamp(Math.round(y), h-1);
    left = clamp(x-12,w-side);
    top = clamp(y-12,h-side);
    const query = new URLSearchParams({facet:map,x:left,y:top,w:side,h:side});
    cells = tiles = null;
    paint();
    $('terrainNote').textContent = 'Loading terrain…';
    const [ground, statics] = await Promise.all([
      read('/api/map/slice?'+query), read('/api/statics/slice?'+query),
      colours ? null : read('/assets/radarcol.json').then(data=>{colours=data;}),
    ]);
    if (id !== generation || !picker.open) return;
    if (ground?.tiles?.some(([tile,h])=>tile || h)) tiles = ground.tiles;
    cells = statics?.cells;
    paint();
  }
  $('landmark').innerHTML = '<option value="">Select a town or landmark…</option>';
  $('useLand').checked = false;
  $('pick').hidden = locked();
  $('useLand').closest('label').hidden = locked();
  $('pickerTitle').textContent = locked() ? 'View site' : 'Choose a site';
  $('cancelSite').textContent = locked() ? 'Close' : 'Cancel';
  picker.showModal();
  center();
  $('cancelSite').onclick = () => picker.close();
  $('recenter').onclick = center;
  $('useLand').onchange = paint;
  $('landmark').onchange = () => {
    const p = landmarks[$('landmark').value];
    if (!p) return;
    ({map,x,y,z} = p);
    center();
  };
  canvas.onclick = event => {
    const rect = canvas.getBoundingClientRect();
    x = left + clamp(Math.floor((event.clientX - rect.left)*side/rect.width),side-1);
    y = top + clamp(Math.floor((event.clientY - rect.top)*side/rect.height),side-1);
    paint();
  };
  canvas.onkeydown = event => {
    if (!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(event.key)) return;
    event.preventDefault();
    x += Number(event.key === 'ArrowRight') - Number(event.key === 'ArrowLeft');
    y += Number(event.key === 'ArrowDown') - Number(event.key === 'ArrowUp');
    if (x<left || x>=left+side || y<top || y>=top+side) center();
    else paint();
  };
  $('pick').onclick = () => {
    if (locked()) return;
    Object.assign(s,{map,x,y,z:$('useLand').checked ? height() : z});
    picker.close();
    settings();
    markers();
    headings();
    validate();
  };
  landmarks ??= (await read('/api/locations'))?.locations?.filter(p=>mapSizes[p.map]) ?? [];
  if (picker.open) {
    for (const [i,p] of landmarks.entries()) {
      const option = document.createElement('option');
      option.value = i;
      option.textContent = p.label + ' · ' + facets[p.map];
      $('landmark').append(option);
    }
  }
}

function bounds() {
  if (!mapSizes[stage().map]) {
    $('bounds').textContent = 'Select a facet to check coordinates.';
    return;
  }
  const [width,height] = mapSizes[stage().map];
  $('x').max = width-1;
  $('y').max = height-1;
  $('z').max = 127;
  $('bounds').textContent = 'X 0–' + (width-1) + ' · Y 0–' + (height-1) + ' · Z −128–127';
}
$('station').onclick = $('story').onclick = e => {
  tab = e.currentTarget.id;
  settings();
  $('settings').scrollTop = 0;
};

// Line symbols stay legible on a 3×3 board without an icon font.
const paths = [
  'M12 6a6 6 0 1 1 0 12 6 6 0 1 1 0-12M12 1v2m0 18v2M1 12h2m18 0h2M4 4l2 2m12 12 2 2M4 20l2-2M18 6l2-2',
  'M20 17A10 10 0 1 1 10 2a10 10 0 0 0 10 15ZM17 4v6m-3-3h6',
  'M12 1l2.5 8.5L23 12l-8.5 2.5L12 23l-2.5-8.5L1 12l8.5-2.5z',
  'M1 15Q4 14 8 8T20 6Q14 5 15 11T23 15M2 19q3-3 6 0t6 0 7 0',
  'M4 20Q1 8 20 3q2 18-16 17Zm-2 2L15 9M9 15V11m0 4h5',
  'M11 8a5 5 0 1 1 10 0 5 5 0 1 1-10 0ZM13 12 3 22M6 19l3 3m0-6 2 2',
  'M1 12Q12-3 23 12 12 27 1 12ZM8 12a4 4 0 1 0 8 0 4 4 0 0 0-8 0Z',
  'M4 18q2-4 2-8a6 6 0 1 1 12 0q0 4 2 8ZM10 21q2 3 4 0M12 2v2',
  'M2 6l5 5 5-8 5 8 5-5-3 12H5zM6 21h12',
];
const glyph = i => '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.55" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="' + paths[i] + '"/></svg>';
const position = i => 'ABC'[i%3] + (Math.floor(i/3)+1);

function drawInstrument() {
  const ticks = Array.from({length:120},(_,i) =>
    '<path transform="rotate(' + i*3 + ')" d="M0 -222v' + (i%5 ? 5 : 12) + '"/>').join('');
  $('instrument').innerHTML = '<svg viewBox="-250 -250 500 500" fill="none" stroke="currentColor">'
    + '<circle r="228"/><circle r="225"/><circle r="207"/><circle r="183" stroke-dasharray="1 9"/>' + ticks
    + [0,90,180,270].map((deg,i)=>'<g transform="rotate(' + deg + ')">'
      + '<path d="M0 -229 9 -209 0 -212 -9 -209Z" fill="currentColor"/>'
      + '<text y="-234" x="0" text-anchor="middle" stroke="none" fill="currentColor">' + 'NESW'[i] + '</text></g>').join('')
    + '</svg>';
}

function resetBoard(nextMode) {
  mode = nextMode;
  board = initialBoard(stage());
  undo = [];
  suggestion = null;
  message = '';
  hint = false;
  layer = 'start';
}
function headings() {
  const s = stage();
  $('stageLabel').textContent = 'Stage ' + (stageIndex+1) + '  /  ' + locationLabel(s);
  $('boardTitle').textContent = s.name || 'Untitled stage';
  $('objective').textContent = mode === 'test' ? s.clue : ({
    lights:'Choose a layer, then switch individual lamps on or off. In play, a tap also flips the adjacent lamps.',
    slide:'Pick any two tiles to swap them. In play, slide one tile at a time into the empty space.',
    order:'Select 3–9 signs in order. Repeats are allowed. Write the solution into your clue.',
  })[s.kind];
}
function drawTarget() {
  const s = stage();
  const order = s.kind === 'order';
  if (!order) {
    const lights = s.kind === 'lights';
    $('target').innerHTML = '<div class="mini ' + s.kind + '" role="img" aria-label="Goal ' + s.target.join(' ') + '">'
      + s.target.map(value=>'<span class="' + (value?'on':'') + '">' + (lights || !value ? '' : value) + '</span>').join('')
      + '</div><span><b>Target</b><small>' + (lights ? 'Match this pattern' : 'Arrange the numbers') + '</small></span>';
    return;
  }
  const editing = mode === 'layout', seq = editing ? s.target : board;
  const count = editing ? Math.max(3,seq.length) : s.target.length;
  $('target').innerHTML = '<div class="sequence">' + Array.from({length:count},(_,i) => {
    const key = seq[i];
    if (key == null) return '<span>' + (i+1) + '</span>';
    const tag = editing ? 'button' : 'span';
    const name = (editing ? 'Remove ' : '') + glyphs[key] + ' at step ' + (i+1);
    return '<' + tag + ' aria-label="' + name + '" title="' + name + '" data-index="' + i + '">' + glyph(key) + '</' + tag + '>';
  }).join('') + '</div>';
}

function drawBoard() {
  const s = stage();
  const playable = !isSolved(s,s.start) && (s.kind !== 'order' || s.target.length >= 3)
    && (s.kind !== 'slide' || nextMove(s,s.start) !== null);
  if (!playable) mode = 'layout';
  const test = mode === 'test', solved = test && isSolved(s,board);
  const values = s.kind === 'order' ? glyphs.map((_,i)=>i) : test ? board : s[layer];
  headings();
  $('layout').disabled = locked();
  $('test').disabled = !playable;
  $('layout').setAttribute('aria-pressed',String(!test));
  $('test').setAttribute('aria-pressed',String(test));
  $('board').className = s.kind;
  $('board').innerHTML = values.map((value,i) => {
    const lights = s.kind === 'lights', order = s.kind === 'order';
    const label = order ? glyphs[value] : lights ? (value ? 'Lit' : 'Dark') : value || 'Empty';
    const content = lights ? glyph(value ? 0 : 1) : order ? glyph(value) + '<small>' + label + '</small>' : value || '';
    const name = position(i) + ' · ' + label;
    const active = lights && value ? 'on' : s.kind === 'slide' && !value ? 'empty' : '';
    return '<button data-cell="' + i + '" class="' + active + '" aria-label="' + name + '" title="' + name + '"'
      + (suggestion === i ? ' data-focus' : '') + (solved ? ' disabled' : '') + '>' + content + '</button>';
  }).join('');
  drawTarget();
  $('tools').replaceChildren();
  $('feedback').classList.toggle('success', solved);
  function tool(label, run, disabled = false, primary = false, pressed = null) {
    const button = document.createElement('button');
    button.textContent = label;
    button.className = primary ? 'primary' : '';
    button.disabled = disabled;
    if (pressed !== null) button.setAttribute('aria-pressed', String(pressed));
    button.onclick = () => {
      run();
      drawBoard();
      if (!test) validate();
    };
    $('tools').append(button);
  }
  if (test) {
    const n = undo.length;
    const status = n + (n === 1 ? ' move' : ' moves');
    const complete = stageIndex+1 === trail.stages.length;
    $('feedback').textContent = solved
      ? 'Solved in ' + status + (complete ? ' · ' + trail.title : '')
      : hint ? s.hint : status + ' · ' + (message || 'Playtest only. World progress is unchanged.');
    tool('Restart', () => resetBoard('test'));
    tool('Undo', () => { board = undo.pop(); suggestion = null; hint = false; message = ''; }, !n);
    if (!solved) {
      tool(hint ? 'Hide hint' : 'Hint', () => { hint = !hint; });
      tool('Next move', () => {
        hint = false;
        suggestion = nextMove(s,board);
        message = suggestion == null ? 'No solution. Check the layout.' : 'Try ' + position(suggestion) + '.';
      });
    } else if (!complete) tool('Next stage →', () => selectStage(stageIndex+1), false, true);
    return;
  }
  $('feedback').textContent = message || (!playable ? 'Finish a solvable layout to playtest.' : '') || ({
    lights: layer === 'start' ? 'Editing the starting pattern.' : 'Editing the target pattern.',
    slide: 'The empty space belongs at the bottom right.',
    order: 'Select a sign in the sequence to remove it.',
  })[s.kind];
  if (s.kind === 'lights') {
    tool('Start', () => { layer = 'start'; }, false, false, layer === 'start');
    tool('Target', () => { layer = 'target'; }, false, false, layer === 'target');
  }
  if (s.kind === 'order') {
    tool('Clear', () => { s.target = []; message = ''; }, !s.target.length);
    tool('Write clue', async () => {
      const proposed = 'Touch the signs in order. ' + s.target.map(i => glyphs[i]).join(', ') + '.';
      if (await ask('Replace clue?', proposed, 'Use clue')) {
        s.clue = proposed;
        render();
      }
    }, s.target.length < 3);
  }
  tool('Shuffle', () => {
    const shuffled = makeBoard(s.kind, seed());
    if (s.kind === 'lights') {
      s.start = shuffled.start;
      if (isSolved(s,s.start)) s.start[0] = 1 - s.start[0];
    } else Object.assign(s, shuffled);
    resetBoard('layout');
    if (s.kind === 'order') message = 'New sequence. Check your clue and hint.';
  });
  tool('Playtest →', () => resetBoard('test'), !playable, true);
}

function editBoard(i) {
  const s = stage();
  message = '';
  if (s.kind === 'lights') s[layer][i] = 1 - s[layer][i];
  if (s.kind === 'order') {
    if (s.target.length < 9) s.target.push(i);
    else message = 'Already nine signs. Remove one to add another.';
  }
  if (s.kind === 'slide') {
    if (suggestion === null) {
      suggestion = i;
      message = 'Choose a tile to swap with ' + position(i) + '.';
    } else {
      [s.start[i], s.start[suggestion]] = [s.start[suggestion], s.start[i]];
      suggestion = null;
    }
  }
  validate();
}
$('target').onclick = event => {
  const button = event.target.closest('button');
  if (!button || mode !== 'layout') return;
  stage().target.splice(Number(button.dataset.index),1);
  message = '';
  drawBoard();
  validate();
};
$('board').onclick = event => {
  const button = event.target.closest('button');
  if (!button) return;
  const i = Number(button.dataset.cell);
  if (mode === 'layout') editBoard(i);
  else {
    const next = playMove(stage(),board,i);
    hint = false;
    suggestion = null;
    message = '';
    if (next !== board) {
      if (stage().kind === 'order' && !next.length) message = 'Wrong sign. Start the sequence again.';
      undo.push(board);
      board = next;
    } else if (stage().kind === 'slide') message = 'Choose a tile beside the empty space.';
  }
  drawBoard();
  $('board').children[i].focus({preventScroll:true});
};
$('layout').onclick = $('test').onclick = event => {
  if (mode === event.currentTarget.id) return;
  resetBoard(event.currentTarget.id);
  drawBoard();
};

function render() {
  library();
  markers();
  drawBoard();
  settings();
  validate();
}

drawInstrument();
load();
