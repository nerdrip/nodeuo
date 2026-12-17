import { world } from '../world/world.js';
import { bus } from '../core/event-bus.js';
import { assets } from '../assets/asset-manager.js';
import { staticEntry } from '../shared/tiledata.js';
import { wearable, saveOutfit, outfitPreview } from '../managers/field-outfits.js';
import { fittingDraft, isHairLayer, remainingWear } from '../managers/fitting-draft.js';
import { LAYER_HAIR, LAYER_BEARD, LAYER_HELM } from '../shared/layers.js';
import { profile } from '../managers/profile-manager.js';
import { tooltips, tooltipNumericStats } from '../managers/tooltip-manager.js';
import { EQUIPMENT_RACKS, equipmentPaths } from './controls/paperdoll-symbols.js';
import { PortraitStage } from './portrait-stage.js';
import { portraitFigure, portraitMesh, paintPortrait } from './gumps/paperdoll-portrait.js';
import { bindEquipment } from '../renderer/diorama-hand-model.js';
import { loadDioramaOverrides } from '../renderer/diorama-overrides.js';
import { swatch } from '../renderer/diorama-dye.js';
import { beardStyle, hairStyle } from '../renderer/diorama-hair-styles.js';
import './styles/fitting-room.css';

const layerOf = (item) => item.layer || staticEntry(assets.tiledata, item.itemId)?.layer || 0;
const label = (item) =>
  item
    ? String(item.name || staticEntry(assets.tiledata, item.itemId)?.name || 'Art ' + item.itemId).replace(
        /%([^/%]*)(?:\/([^%]*))?%/g,
        (_a, _b, one) => one ?? '',
      )
    : 'Empty';
const slots = new Map(EQUIPMENT_RACKS.flat());
const hues = [0, 33, 43, 53, 68, 88, 98, 113, 123, 143, 163, 2118, 1150, 1109];
const hairHues = [
  0, 1102, 1106, 1109, 1110, 1114, 1117, 1118, 1122, 1126, 1134, 1138, 1141, 1144, 1149, 1150, 33, 68, 88,
  123,
];
function add(parent, tag, text = '', cls = '') {
  const node = document.createElement(tag);
  node.textContent = text;
  node.className = cls;
  parent.append(node);
  return node;
}
function button(parent, text, fn, cls = '') {
  const t = add(parent, 'button', text, cls);
  t.type = 'button';
  t.onclick = fn;
  return t;
}
function icon(parent, key) {
  const path = new window.Path2D(equipmentPaths[key]);
  const c = add(parent, 'canvas');
  c.width = c.height = 48;
  const ctx = c.getContext('2d');
  ctx.scale(2, 2);
  ctx.strokeStyle = '#e3c18d';
  ctx.lineWidth = 1.35;
  ctx.lineJoin = ctx.lineCap = 'round';
  ctx.stroke(path);
}
function pickTitle(item) {
  return item ? label(item) + ' · hue ' + (item.hue & 16383) : 'Empty';
}
function wear(item) {
  return item && remainingWear(tooltips.linesFor(item.serial), (line) => assets.cl(line.cliloc, line.args));
}

let closePrevious;
export function openFittingRoom(queue, onDispose, options = {}) {
  closePrevious?.();
  const player = world.player;
  if (!player) return;
  const owner = player.serial;
  const dialog = document.createElement('dialog');
  dialog.className = 'uo-fit';
  dialog.setAttribute('aria-label', 'Fitting room');
  dialog.innerHTML = `
    <header><span><small>WARDROBE &nbsp; / &nbsp; 3D PREVIEW</small><strong></strong></span>
    <div><button data-original>Show worn</button><button data-reset>Reset</button><button data-close>Close</button></div></header>
    <div class="fit-body"><div class="fit-stage"><aside></aside><div class="fit-portrait">
      <canvas tabindex="0" aria-label="Rotate with left and right arrows or drag"></canvas>
      <button data-studio title="Open full-screen portrait studio">Studio</button>
      <div><button data-left aria-label="Turn left">↶</button>
    <button data-style aria-pressed="true" title="Toggle illustrated and studio lighting">Art</button>
    <button data-zoom title="Zoom to the selected slot, face or full figure">Zoom</button>
    <button data-right aria-label="Turn right">↷</button></div>
    </div><aside></aside></div>
    <section>
      <div class="fit-line"><h2>From your pack</h2><button data-pack>Open bag</button></div>
      <input data-filter type="search" placeholder="Find clothing or equipment…" aria-label="Find clothing or equipment">
      <div class="fit-list"></div>
      <div class="fit-hair" role="group" aria-label="Head preview">
        <button data-bare title="Preview without headwear. Equipment stays on.">Hide helm</button>
      </div>
      <div class="fit-desc"></div>
      <div class="fit-line"><h2>Preview dye</h2><input data-hue type="number" aria-label="Preview hue" min="0" max="16383"><button data-clear>Clear</button></div>
      <div class="fit-dyes"></div>
      <div class="fit-sets"><select aria-label="Saved outfits"><option value="">Saved outfits</option></select><button data-save>Save worn</button></div>
      <div class="fit-sets" hidden data-savebox><input maxlength="32" aria-label="Outfit name" placeholder="Outfit name"><button>Save</button></div>
    </section></div>
    <footer><output role="status">Dyes are previews only. Open nested bags to see their contents.</output>
    <button data-apply>Equip</button></footer>`;
  const $ = (s) => dialog.querySelector(s);
  document.body.append(dialog);
  const stage = $('.fit-portrait canvas'),
    ctx = stage.getContext('2d');
  stage.width = 720;
  stage.height = 1012;
  const studio = new PortraitStage(
    stage,
    paintPortrait,
    () => {
      stage.dataset.renderer = studio.engine;
    },
    () => dialog.open,
  );
  const choices = new Map(),
    dyes = new Map(),
    racks = new Map(),
    subs = [];
  let layer =
    [22, 13, 5, 17, 19, 6, ...player.equipment.keys()].find((k) => wearable(k) && player.equipment.has(k)) ||
    22;
  let sample = null;
  if (options?.shop && wearable(layerOf(options.shop))) {
    layer = layerOf(options.shop);
    sample = { ...options.shop, name: options.shop.description || options.shop.name, layer };
  } else if (options?.carried && wearable(layerOf(options.carried))) {
    layer = layerOf(options.carried);
    choices.set(layer, options.carried.serial);
  }
  let compare = false,
    bare = false,
    meshKey,
    refreshFrame = 0,
    current,
    previous,
    timer,
    armed,
    saved = [],
    closed = false;
  const status = (text) => {
    $('output').textContent = text;
  };
  const notify = queue.notify;
  queue.notify = (msg) => {
    notify.call(queue, msg);
    status(msg);
    schedule();
  };
  $('header strong').textContent = player.name || 'Adventurer';
  function draw(delta = 0) {
    studio.turn(delta);
  }
  $('[data-studio]').onclick = async () => {
    const { openPortraitStudio } = await import('./portrait-studio.js');
    if (!closed) openPortraitStudio(studio, player.name, visibleGear);
  };
  let visibleGear;
  const mode = $('[data-style]');
  mode.onclick = () => {
    studio.illustrated = !studio.illustrated;
    mode.textContent = studio.illustrated ? 'Art' : '3D';
    mode.setAttribute('aria-pressed', String(studio.illustrated));
    draw();
  };
  const zoom = $('[data-zoom]');
  function magnify(step, cycle = false) {
    const steps = ['full', 'detail', 'face'];
    const index = steps.indexOf(studio.focus) + step;
    studio.focus = steps[cycle ? (index + 3) % 3 : Math.min(2, Math.max(0, index))];
    zoom.textContent = { full: 'Zoom', detail: 'Face', face: 'Full' }[studio.focus];
    draw();
  }
  zoom.onclick = () => magnify(1, true);
  stage.onwheel = (e) => {
    e.preventDefault();
    magnify(-Math.sign(e.deltaY));
  };
  function turn(sign) {
    draw((sign * Math.PI) / 6);
  }
  let drag;
  stage.onpointerdown = (e) => {
    stage.setPointerCapture(e.pointerId);
    drag = e.clientX;
  };
  stage.onpointermove = (e) => {
    if (drag != null) {
      draw((e.clientX - drag) * 0.016);
      drag = e.clientX;
    }
  };
  stage.onlostpointercapture = () => {
    drag = undefined;
  };
  $('[data-left]').onclick = () => turn(-1);
  $('[data-right]').onclick = () => turn(1);
  dialog.onkeydown = (e) => {
    e.stopPropagation();
    if (e.target === stage && ['+', '-', '='].includes(e.key)) {
      e.preventDefault();
      magnify(e.key === '-' ? -1 : 1);
    }
    if (e.target === stage && ['ArrowLeft', 'ArrowRight'].includes(e.key)) {
      e.preventDefault();
      turn(e.key === 'ArrowLeft' ? -1 : 1);
    }
  };
  dialog.onkeyup = (e) => e.stopPropagation();
  dialog.onwheel = (e) => e.stopPropagation();
  function cancelArm() {
    clearTimeout(timer);
    armed = '';
  }
  function close() {
    if (closed) return;
    closed = true;
    cancelArm();
    queue.cancel();
    queue.notify = notify;
    for (const off of subs) off();
    models.destroy();
    studio.dispose();
    cancelAnimationFrame(refreshFrame);
    dialog.close();
    dialog.remove();
    closePrevious = null;
    onDispose?.();
  }
  const models = loadDioramaOverrides(() => {
    meshKey = null;
    schedule();
  });
  closePrevious = close;
  dialog.onclose = close;
  $('[data-close]').onclick = close;
  function select(k) {
    layer = k;
    if (k === LAYER_HELM) bare = false;
    compare = false;
    cancelArm();
    refresh();
  }
  EQUIPMENT_RACKS.forEach((side, i) => {
    const parent = dialog.querySelectorAll('aside')[i];
    for (const [k, name, path] of side) {
      const b = button(parent, '', () => select(k));
      icon(b, path);
      add(b, 'span', name);
      b.dataset.layer = k;
      b.oncontextmenu = (e) => {
        e.preventDefault();
        choices.delete(k);
        dyes.delete(k);
        select(k);
      };
      racks.set(k, b);
    }
  });
  const head = $('.fit-hair');
  const helmet = $('[data-bare]');
  const horns = player.body === 0x29a || player.body === 0x29b;
  for (const [k, name] of [
    [LAYER_HAIR, horns ? 'Horns' : 'Hair'],
    [LAYER_BEARD, horns ? 'Jaw horns' : 'Beard'],
  ]) {
    const b = button(head, name, () => {
      studio.focus = 'face';
      zoom.textContent = 'Full';
      select(k);
    });
    head.insertBefore(b, helmet);
    b.dataset.layer = k;
    racks.set(k, b);
  }
  helmet.onclick = () => {
    bare = !bare;
    compare = false;
    cancelArm();
    refresh();
  };
  const hue = $('[data-hue]');
  function paint(value) {
    if (!current) return;
    if (value === null) dyes.delete(layer);
    else dyes.set(layer, value);
    compare = false;
    refresh();
  }
  hue.onchange = () => {
    if (hue.value && hue.validity.valid) paint(+hue.value);
    else refresh();
  };
  $('[data-clear]').onclick = () => paint(null);
  for (const id of new Set([...hairHues, ...hues])) {
    const hex = swatch(assets, id);
    if (id && hex == null) continue;
    const b = button($('.fit-dyes'), id ? '' : '×', () => paint(id));
    b.setAttribute('aria-label', 'Hue ' + id);
    b.title = id ? 'Hue ' + id : 'Undyed';
    if (id) b.style.setProperty('--swatch', '#' + hex.toString(16).padStart(6, '0'));
    b.dataset.dye = id;
  }
  function sets() {
    const select = $('select');
    select.length = 1;
    const stored = profile.get('ui.fieldOutfits');
    saved = (Array.isArray(stored) ? stored : []).filter((s) => s?.owner === owner);
    saved.forEach((s, i) => select.add(new window.Option(s.name, String(i))));
  }
  $('select').onchange = (e) => {
    const set = saved[e.target.value];
    if (!set) return;
    const rows = outfitPreview(world, set);
    if (!rows.length || rows.some((r) => r.state === 'Missing')) {
      status('Open every bag containing this outfit first.');
      return;
    }
    choices.clear();
    dyes.clear();
    for (const r of rows) choices.set(r.slot.layer, r.slot.serial);
    select(rows[0].slot.layer);
  };
  const savebox = $('[data-savebox]');
  $('[data-save]').onclick = () => {
    savebox.hidden = !savebox.hidden;
    if (!savebox.hidden) $('[data-savebox] input').focus();
  };
  $('[data-savebox] button').onclick = () => {
    const input = $('[data-savebox] input');
    const set = saveOutfit(world.player, input.value);
    if (saved.length >= 8 || saved.some((s) => s.name === set.name) || !set.name || !set.slots.length)
      return status('Use a unique name. Up to eight outfits per character.');
    const stored = profile.get('ui.fieldOutfits');
    profile.set('ui.fieldOutfits', [...(Array.isArray(stored) ? stored : []), set]);
    sets();
    input.value = '';
    savebox.hidden = true;
    status('Saved the currently worn outfit.');
  };
  $('[data-reset]').onclick = () => {
    sample = null;
    choices.clear();
    dyes.clear();
    bare = false;
    $('select').value = '';
    select(layer);
  };
  $('[data-original]').onclick = () => {
    compare = !compare;
    cancelArm();
    refresh();
  };
  const draft = () => fittingDraft(world, choices, dyes, layerOf, sample);
  const apply = $('[data-apply]');
  apply.onclick = () => {
    if (queue.active) {
      queue.cancel();
      return;
    }
    const { set } = draft();
    if (sample || !set.slots.length || compare) return;
    const stamp = JSON.stringify(set);
    if (armed !== stamp) {
      armed = stamp;
      apply.textContent = 'Confirm equip';
      status('Replaced items go to your pack. Preview dyes are not applied.');
      timer = setTimeout(() => {
        cancelArm();
        refresh();
      }, 5000);
      return;
    }
    cancelArm();
    queue.start(set);
    refresh();
  };
  $('[data-pack]').onclick = () => {
    const serial = player.equipment.get(21)?.serial;
    if (serial) bus.emit('item:use', { serial });
  };
  const search = $('[data-filter]');
  search.oninput = items;
  function items() {
    const list = $('.fit-list'),
      query = search.value.toLowerCase().trim();
    const pack = world.player.equipment.get(21)?.serial;
    list.replaceChildren();
    if (!pack) return;
    let count = 0;
    for (const item of world.descendantsOf(pack)) {
      const k = layerOf(item);
      if (!wearable(k)) continue;
      const name = label(item);
      if (query && !name.toLowerCase().includes(query)) continue;
      const selected = choices.get(k) === item.serial;
      const b = button(list, '', () => {
        if (selected) choices.delete(k);
        else choices.set(k, item.serial);
        dyes.delete(k);
        select(k);
      });
      b.dataset.item = item.serial;
      b.setAttribute('aria-pressed', String(selected));
      add(b, 'span', name);
      add(b, 'small', slots.get(k));
      b.title = pickTitle(item);
      if (++count === 64) break;
    }
    if (!count) add(list, 'p', query ? 'No matching gear.' : 'No known wearables. Open your bag.');
  }
  function details() {
    const box = $('.fit-desc');
    box.replaceChildren();
    if (isHairLayer(layer)) {
      add(box, 'small', 'Appearance  /  ' + (!compare && dyes.has(layer) ? 'PREVIEW' : 'WORN'));
      const style = layer === LAYER_HAIR ? hairStyle : beardStyle;
      const name = racks.get(layer).textContent;
      const cut = current && style({ id: current.itemId, name: current.name });
      add(box, 'h2', cut && cut !== 'horns' ? name + ' · ' + cut : name);
      add(box, 'p', current ? 'Local preview. On NodeUO, use [face in chat.' : 'No style equipped.');
      return;
    }
    add(
      box,
      'small',
      slots.get(layer) + '  /  ' + (sample && current?.serial === sample.serial ? 'SHOP SAMPLE' :
        current?.serial !== previous?.serial ? 'TRYING ON' : 'WORN'),
    );
    add(box, 'h2', label(current));
    if (!current) return;
    if (previous && current.serial !== previous.serial) add(box, 'span', 'Replacing ' + label(previous));
    const wearNow = wear(current);
    if (wearNow) {
      const meter = add(box, 'meter');
      meter.max = wearNow.max;
      meter.value = wearNow.dur;
      add(box, 'small', 'Condition ' + wearNow.dur + ' / ' + wearNow.max);
    }
    const before = tooltipNumericStats(tooltips.linesFor(previous?.serial));
    const after = tooltipNumericStats(tooltips.linesFor(current.serial));
    for (const key of new Set([...before.keys(), ...after.keys()])) {
      const row = add(box, 'div', '', 'fit-line');
      add(row, 'span', key);
      add(
        row,
        'b',
        (!previous || previous.serial === current.serial ? '' : (before.get(key) ?? '—') + ' → ') +
          (after.get(key) ?? '—'),
      );
    }
    if (!before.size && !after.size && !wearNow) add(box, 'p', 'No numeric properties supplied.');
  }
  function refresh() {
    if (closed) return;
    if (world.player?.serial !== owner) return close();
    const { equipment, set } = draft(),
      worn = world.player.equipment;
    const view = compare ? worn : equipment;
    current = view.get(layer);
    previous = worn.get(layer);
    if (!isHairLayer(layer))
      for (const piece of new Set([previous, current])) if (piece) tooltips.request(piece.serial, piece);
    head.hidden = !view.has(LAYER_HAIR) && !view.has(LAYER_BEARD) && !view.has(LAYER_HELM);
    helmet.disabled = !view.has(LAYER_HELM);
    helmet.setAttribute('aria-pressed', String(!compare && bare));
    helmet.textContent = !compare && bare ? 'Show helm' : 'Hide helm';
    for (const [k, b] of racks) {
      const item = view.get(k);
      if (isHairLayer(k)) {
        b.disabled = !item;
        const color = swatch(assets, item?.hue);
        b.style.setProperty(
          '--swatch',
          color == null ? '#08171d' : '#' + color.toString(16).padStart(6, '0'),
        );
      }
      b.title =
        pickTitle(item) +
        (!isHairLayer(k) && (choices.has(k) || dyes.has(k)) ? ' · Right-click to reset' : '');
      b.dataset.worn = String(!!item);
      b.dataset.draft = String(!compare && (choices.has(k) || dyes.has(k)));
      b.setAttribute('aria-pressed', String(k === layer));
    }
    hue.value = current ? current.hue & 16383 : '';
    for (const b of dialog.querySelectorAll('.fit-dyes button')) {
      b.hidden = !(isHairLayer(layer) ? hairHues : hues).includes(+b.dataset.dye);
      b.disabled = !current;
      b.setAttribute('aria-pressed', String(current && +b.dataset.dye === +hue.value));
    }
    hue.disabled = $('[data-clear]').disabled = !current;
    $('[data-original]').textContent = compare ? 'Show preview' : 'Show worn';
    apply.disabled = !!sample || (!queue.active && (!set.slots.length || compare));
    apply.textContent = queue.active
      ? 'Stop change'
      : armed
        ? 'Confirm equip'
        : sample ? 'Preview only' : 'Equip (' + set.slots.length + ')';
    details();
    items();
    try {
      // Only remove the helm from the local portrait, never the candidate equip set.
      const portrait = !compare && bare ? new Map(view) : view;
      if (portrait !== view) portrait.delete(LAYER_HELM);
      visibleGear = portrait;
      const actor = portraitFigure({ ...world.player, equipment: portrait });
      bindEquipment(actor, models.value);
      studio.layer = layer;
      const key = JSON.stringify(actor);
      if (meshKey !== key) {
        studio.set(portraitMesh(actor));
        meshKey = key;
      } else draw();
    } catch {
      studio.mesh = null;
      meshKey = null;
      ctx.clearRect(0, 0, stage.width, stage.height);
      status('No portrait available for this form.');
    }
  }
  function schedule() {
    if (!closed && !refreshFrame)
      refreshFrame = requestAnimationFrame(() => {
        refreshFrame = 0;
        refresh();
      });
  }
  for (const key of ['mobile:equip', 'container:contents', 'entity:removed', 'container:item-update'])
    subs.push(
      bus.on(key, ({ serial } = {}) => {
        if (
          key !== 'entity:removed' ||
          current?.serial === serial ||
          previous?.serial === serial ||
          [...choices.values()].includes(serial)
        )
          schedule();
      }),
    );
  subs.push(
    bus.on('mobile:incoming', (mobile) => {
      if (mobile.serial === owner) schedule();
    }),
    bus.on('tooltip:lines', ({ serial }) => {
      if (current?.serial === serial || previous?.serial === serial) details();
    }),
  );
  for (const key of ['player:map', 'player:teleported', 'net:close', 'target:cursor', 'target:multi'])
    subs.push(bus.on(key, close));
  try {
    sets();
    dialog.showModal();
    if (sample) status('Shop sample · ' + (sample.price >>> 0) + ' gp. Close to return to the shop.');
    refresh();
    stage.focus();
  } catch (error) {
    close();
    throw error;
  }
  return close;
}
