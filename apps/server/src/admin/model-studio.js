import {
  MODEL_KINDS,
  MODEL_SHAPES,
  MODEL_CREATURES,
  MODEL_MATERIALS,
  MODEL_RANGE,
  ANCHOR_RANGE,
  MODEL_VARIANTS,
  VARIANTS_BY_KIND,
  modelKey as key,
  catalogueCost,
  MAX_CATALOGUE_FACES,
  normalizeCatalogue,
  normalizeModel,
  MAX_MODEL_BYTES,
  MAX_ENTRIES,
  MAX_GRIP_SCALE,
  MAX_GRIP_FACES,
  OUTFIT_LAYERS,
  OUTFIT_SURFACES,
} from '../../../client/src/shared/model-catalogue.js';
import { importGlb, MAX_GLB_BYTES } from './model-glb.js';
import { createPreview, fittingLayer } from './model-preview.js';
import { openAtelier } from './model-atelier.js';
import { openFieldReview } from './model-review.js';
import { VISUAL_KEY, normalizeRigMesh, matchesRigReference } from '../../../client/src/shared/model-rig.js';
import { family } from '../../../client/src/renderer/diorama-species.js';
import { indexModels, resolveVariant } from '../../../client/src/renderer/diorama-overrides.js';
import { attachBrowser } from './model-browser.js';
import { attachTimeline } from './model-timeline.js';
import { importRigGlb, isRigGlb, availableRigClips, MAX_RIG_GLB_BYTES } from './model-rig-glb.js';

const $ = (id) => document.getElementById(id);
const endpoint = '/api/studio/client-models';
const params = new URLSearchParams(location.search);
const embedded = params.get('embedded') === '1' && !!window.frameElement;
const libraryKinds = { art: 'static', body: 'animation', multi: 'multi' };
const direct = params.has('id') || params.has('kind') || params.has('variant') || embedded;
document.body.classList.toggle('embedded', embedded);
const hex = (id) => '0x' + id.toString(16).padStart(4, '0').toUpperCase();
const examples = [
  ['Lamp post', 'art', 0xb20, 'beacon'],
  ['Moongate', 'art', 0xf6c, 'shrine'],
  ['Dragon', 'body', 0xc, 'wyrm'],
  ['Small house · watchtower preset', 'multi', 0x64, 'tower'],
];
const defaults = {
  beacon: ['iron', '#9b754b'],
  shrine: ['masonry', '#9caaa8'],
  arch: ['brick', '#985b42'],
  tower: ['masonry', '#9c9587'],
  sentinel: ['iron', '#60958e'],
  glb: ['plain', '#ffffff'],
  ...Object.fromEntries(
    Object.entries(MODEL_CREATURES).map(([key, [, , color]]) => [key, ['plain', color]]),
  ),
};
const samples = {
  cloth: 'repeating-linear-gradient(45deg,#62667f,#9288ab 2px,#7b7290 3px)',
  scales: 'repeating-radial-gradient(ellipse at 50% 20%,#749974 0,#223f39 3px,#9fb79e 5px)',
  fur: 'repeating-linear-gradient(65deg,#aa6845,#753f24 1px,#c59573 3px)',
  plain: '#a98164',
  oak: 'repeating-linear-gradient(5deg,#916240,#70492b 4px,#51351e 5px)',
  masonry: 'repeating-linear-gradient(#99968b,#6b6c66 5px,#3e4748 6px)',
  plaster: 'linear-gradient(125deg,#d9caab,#a49d83)',
  shingle: 'repeating-linear-gradient(135deg,#909aab,#58657a 4px,#2e3549 5px)',
  brick: 'repeating-linear-gradient(#ad6e52,#914530 4px,#ce9675 5px)',
  iron: 'linear-gradient(120deg,#374550,#d3d9d9,#556473,#96a4a8)',
  glow: 'radial-gradient(#d5ffdc,#5fbfb2,#276a6c)',
};
let preview,
  builtins,
  timeline,
  creature,
  data,
  revision,
  readOnly = false,
  busy = false,
  model,
  stock = true,
  inherited = false,
  dirty = false,
  guides = false,
  invalid = false,
  uploadTicket = 0;
const saved = () => data.entries.find((row) => key(row) === key(model));
const controls = { ...MODEL_RANGE, ...ANCHOR_RANGE };
const emptyModel = () => !model.shape;
const modelSource = () => dirty ? 'Draft' : saved() ? 'Override' : inherited ? 'Inherited' : 'Preset';
const needsMesh = () => model.variant === 'equipped' && !model.mesh;
const awaitingRig = () => model.shape === 'glb' && model.asset && !model.mesh;
const keyed = (variant) => variant === 'species' || variant === 'definition';
const validKey = (value) => typeof value === 'string' && value.length <= 96 && VISUAL_KEY.test(value);
const shapeLabels = { ...MODEL_SHAPES, garment: 'Fitted clothing' };
function variantLabel(record) {
  const label = MODEL_VARIANTS[record.variant ?? 'base'];
  return record.match == null
    ? label
    : label + ' ' + (record.variant === 'hue' ? hex(record.match) : record.match);
}
function matchFields() {
  const type = $('variant').value;
  const enabled = type === 'facet' || type === 'hue' || keyed(type);
  $('match').hidden = $('match-label').hidden = !enabled;
  $('match-label').textContent = type === 'hue' ? 'Hue · decimal or hex' : 'Facet · 0 to 255';
  if (keyed(type)) {
    $('match-label').textContent =
      type === 'species' ? 'Family · e.g. skeleton' : 'Definition · e.g. skeletal-knight';
    if ($('match').value === '0') $('match').value = type === 'species' ? (family(parseId()) ?? '') : '';
  }
  $('grip-note').hidden = type !== 'equipped' && type !== 'outfit';
  $('grip-note').textContent =
    `Import a GLB up to ${MAX_GRIP_FACES} triangles. Place the anchor at the grip or brow, then check the fit in game. One tile = 1 unit. Try 0.32 for a book. Layers 1, 2 and 6 only.`;
  if (type === 'outfit')
    $('grip-note').textContent =
      'Change the worn tint and surface of a garment on the articulated mannequin. Ground art keeps its own model.';
}
function variants(kind, record = {}) {
  $('variant').replaceChildren();
  for (const id of VARIANTS_BY_KIND[kind]) $('variant').add(new window.Option(MODEL_VARIANTS[id], id));
  $('variant').value = record.variant ?? 'base';
  $('match').value = record.match ?? 0;
  matchFields();
}
function selection() {
  const variant = $('variant').value;
  const next = { kind: $('kind').value, id: parseId() };
  if (variant !== 'base') next.variant = variant;
  if (!$('match').hidden) next.match = keyed(variant) ? $('match').value.trim() : parseId('match');
  return next;
}
function candidate(restore, estimate = false) {
  const entries = data.entries.filter((row) => key(row) !== key(model));
  if (!restore) {
    // The local rig was validated on import. Do not scan the immutable
    // vertex and animation streams for every color slider event.
    entries.push(
      estimate && model.shape === 'glb' && model.mesh?.rig
        ? { ...model, mesh: undefined, faceCount: model.mesh.faces.length / 4, asset: '0'.repeat(64) }
        : model,
    );
  }
  return normalizeCatalogue({ ...data, entries });
}
function budget() {
  try {
    const cost = catalogueCost(emptyModel() || needsMesh() ? data : candidate(false, true));
    $('face-count').textContent = cost.faces.toLocaleString('en-US') + ' / 12,000';
    $('size-count').textContent = (cost.bytes / 1024).toFixed(1) + ' / 1,024 KiB';
    $('face-meter').value = cost.faces;
    $('size-meter').value = cost.bytes;
    if (cost.bytes > MAX_MODEL_BYTES) throw Error('This catalogue exceeds 1 MiB.');
    if (model.shape === 'glb' && model.mesh?.rig) {
      if (!model.license) throw Error('Choose a license before publishing this animated model.');
      if ((model.license.startsWith('CC-BY') || model.license === 'Other') && !model.credit?.trim())
        throw Error('Include the required credits and license details.');
    }
    $('validation').hidden = true;
    invalid = false;
  } catch (e) {
    $('validation').textContent = e.message;
    $('validation').hidden = false;
    invalid = true;
  }
}
function historyList(history = []) {
  $('checkpoint').replaceChildren();
  for (const item of history) {
    const title = new Date(item.time).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'medium' });
    $('checkpoint').add(new window.Option(title, item.id));
  }
  if (!history.length) $('checkpoint').add(new window.Option('No checkpoints yet', ''));
  $('checkpoint').disabled = !history.length;
}
async function loadCheckpoint() {
  if (busy || !$('checkpoint').value) return;
  const ticket = ++uploadTicket;
  try {
    const response = await request(
      'GET',
      undefined,
      '?checkpoint=' + encodeURIComponent($('checkpoint').value),
    );
    if (ticket !== uploadTicket) return;
    const previous = normalizeCatalogue(response.data).entries.find((entry) => key(entry) === key(model));
    if (!previous)
      return feedback('This checkpoint has no matching variant. Choose another or restore the default.');
    if (dirty && !window.confirm('Replace this draft with the previous mapping?')) return;
    const restored = await hydrate(previous);
    if (ticket !== uploadTicket) return;
    clearSource();
    model = restored;
    edit({});
    feedback('Checkpoint loaded into the preview. Publish this draft to restore the previous mapping.');
  } catch (e) {
    if (ticket === uploadTicket) feedback(e.message, true);
  }
}
let feedbackVersion = 0;
function feedback(text, error = false) {
  feedbackVersion++;
  $('feedback').textContent = text;
  $('feedback').dataset.error = String(error);
}
function displayError(message) {
  $('preview-error').textContent = message;
  $('preview-error').hidden = false;
  $('triangles').textContent = '';
  $('extent').textContent = '';
  document.querySelector('canvas').style.visibility = 'hidden';
  $('publish').disabled = true;
}
function numberId(input) {
  const value = (input ?? '').trim();
  return /^(0x[0-9a-f]{1,4}|\d{1,5})$/i.test(value) && Number(value) <= 65535 ? Number(value) : null;
}
const parseId = (field = 'id') => numberId($(field).value);

function initialReference() {
  const kind = params.get('kind');
  const id = numberId(params.get('id'));
  const variant = params.get('variant') ?? 'base';
  if (!Object.hasOwn(MODEL_KINDS, kind) || id === null || !VARIANTS_BY_KIND[kind].includes(variant))
    throw Error('Invalid 3D reference. Choose an art, body or multi ID from 0 to 65535.');
  const record = { kind, id };
  if (variant !== 'base') record.variant = variant;
  if (keyed(variant)) {
    const value = params.get('match');
    if (!validKey(value)) throw Error('Choose a valid definition or creature family.');
    record.match = value;
  }
  if (variant === 'hue' || variant === 'facet') {
    const match = numberId(params.get('match'));
    if (match === null || (variant === 'facet' && match > 255)) throw Error('Invalid hue or facet.');
    record.match = match;
  }
  return record;
}
function updateButtons() {
  const different = key(model) !== key(selection());
  $('state').textContent = readOnly
    ? 'GM Land · Read only'
    : busy
      ? 'Publishing…'
      : different
        ? 'Open the new ID to edit'
        : dirty
          ? 'Unpublished changes'
          : saved()
            ? data.disabledPacks?.includes(model.pack)
              ? 'Published · Pack disabled'
              : 'Published mapping'
            : emptyModel() ? 'Default model' : modelSource() + ' preview';
  $('publish').disabled =
    busy ||
    readOnly ||
    different ||
    stock ||
    emptyModel() ||
    invalid ||
    needsMesh() ||
    awaitingRig() ||
    !$('triangles').textContent ||
    (!dirty && !!saved());
  $('custom').textContent = modelSource();
  $('custom').hidden = emptyModel() || needsMesh();
  $('custom').disabled = emptyModel() || needsMesh() || !!awaitingRig();
  $('review-open').disabled = emptyModel() || needsMesh() || !!awaitingRig();
  $('stock').textContent = model.variant === 'equipped' ? 'Ground art' : 'Default';
  $('revert').disabled = busy || !dirty;
  $('load-checkpoint').disabled = busy || different || !$('checkpoint').value;
  $('restore').textContent = model.variant ? 'Remove this variant' : 'Restore default';
  $('restore').hidden = !saved();
  $('restore').disabled = busy || readOnly || different || !saved();
  $('publish').hidden = $('revert').hidden = emptyModel();
  $('pack').disabled = emptyModel();
  $('import').disabled = busy || different;
  $('import').textContent = model.mesh ? '↑ Replace GLB' : '↑ Import local GLB';
  const outfit = model.variant === 'outfit';
  $('shape').disabled = model.variant === 'equipped' || outfit;
  $('shape').querySelector('[value="garment"]').hidden = !outfit;
  $('import').hidden = $('requirements').hidden = $('transform').hidden = outfit;
  $('model-heading').textContent = saved() ? 'Replace model' : 'Add model';
  $('shape').querySelector('[value="glb"]').disabled = !model.mesh;
}
function renderList() {
  const filter = $('search').value.toLowerCase().trim();
  const entries = embedded
    ? data.entries.filter((entry) => entry.id === model.id && entry.kind === model.kind)
    : data.entries;
  $('total').textContent = embedded ? entries.length : entries.length + ' / ' + MAX_ENTRIES;
  $('list').replaceChildren();
  for (const entry of entries) {
    const label = shapeLabels[entry.shape] + (entry.variant ? ' · ' + variantLabel(entry) : '');
    const text = entry.kind + ' ' + hex(entry.id) + ' ' + entry.id + ' ' + label;
    if (!text.toLowerCase().includes(filter)) continue;
    const button = row($('list'), label, hex(entry.id), () =>
      open(entry.kind, entry.id, null, false, entry),
    );
    button.title = MODEL_KINDS[entry.kind] + ' · ' + hex(entry.id);
    button.setAttribute('aria-current', key(entry) === key(model));
  }
  if (!$('list').childElementCount) {
    const info = document.createElement('small');
    info.textContent = entries.length
      ? 'No matching models.'
      : 'No overrides yet. Default models are active.';
    $('list').append(info);
  }
  for (const button of $('examples').children)
    button.setAttribute('aria-current', button.dataset.key === key(model));
}
let renderToken = 0;
const isSkinned = () => !stock && model.shape === 'glb' && model.mesh?.rig;
function context() {
  const visualKey = model.variant === 'definition' ? model.match : undefined;
  return { name: creature?.(model.id, visualKey)?.name, visualKey, ...timeline.pose() };
}
async function animate() {
  if (!preview || !isSkinned()) return;
  const token = renderToken;
  const result = await preview.show(model, false, 'idle', guides, null, context());
  if (result && renderToken === token) timeline.report(result);
}
async function draw() {
  const token = ++renderToken;
  timeline.show(isSkinned());
  $('stock').setAttribute('aria-pressed', stock);
  $('custom').setAttribute('aria-pressed', !stock);
  $('mode').textContent =
    (stock ? 'Default' : modelSource()) +
    '  ·  ' +
    MODEL_KINDS[model.kind] +
    '  ·  ' +
    hex(model.id) +
    (model.variant ? '  ·  ' + variantLabel(model) : '');
  $('title').textContent = stock
    ? model.variant === 'equipped'
      ? 'Ground reference'
      : 'Automatic geometry'
    : model.nativeSkin && model.mesh?.rig
      ? 'Native skinned model'
      : shapeLabels[model.shape];
  $('triangles').textContent = '';
  $('extent').textContent = '';
  updateButtons();
  if (!preview) return;
  const outfit = model.variant === 'outfit';
  const naturalLayer =
    (outfit || stock) && model.kind === 'art' ? await fittingLayer(model.id).catch(() => 0) : 0;
  if (renderToken !== token) return;
  if (outfit && !OUTFIT_LAYERS.includes(naturalLayer)) {
    $('fitting').hidden = true;
    return displayError(
      'Choose a wearable garment, such as a robe, armor, gloves, boots or cloak. Use Equipped for hands and hats.',
    );
  }
  $('fitting').hidden = outfit
    ? false
    : stock
      ? !naturalLayer
      : model.variant !== 'equipped' || !model.mesh;
  $('fit-label').htmlFor = stock ? 'try-on' : 'layer';
  $('try-on').hidden = outfit || !stock;
  $('layer').hidden = outfit || stock;
  if (outfit) $('fit-label').htmlFor = 'wearer';
  const layer = outfit
    ? naturalLayer
    : $('fitting').hidden
      ? 0
      : stock
        ? naturalLayer * Number($('try-on').value)
        : Number($('layer').value);
  const fitting = layer ? { layer, body: Number($('wearer').value) } : null;
  const canInspect =
    fitting || (stock && model.kind === 'body' && [400, 401, 605, 606, 666, 667].includes(model.id));
  $('portrait').hidden = !canInspect;
  if (!canInspect && $('portrait').getAttribute('aria-pressed') === 'true') {
    $('portrait').setAttribute('aria-pressed', 'false');
    preview.portrait(false);
  }
  $('wearer').hidden = !fitting;
  $('guides').hidden = !!fitting;
  $('pose').hidden =
    !fitting &&
    (model.kind !== 'body' || (!stock && !MODEL_CREATURES[model.shape] && model.shape !== 'sentinel'));
  if (fitting)
    $('title').textContent = outfit
      ? (stock ? 'Original clothing' : 'Clothing finish') + ' · Layer ' + layer
      : stock
        ? 'Equipped · Layer ' + layer
        : 'Fit · ' + (layer === 6 ? 'Head' : 'Hand ' + layer);
  const result = await preview.show(
    model,
    stock,
    $('pose').hidden ? 'idle' : $('pose').value,
    !fitting && guides,
    fitting,
    context(),
  );
  if (!result || renderToken !== token) return;
  $('preview-error').hidden = true;
  if (result.ship) {
    $('title').textContent = 'Ship';
    $('category').textContent = 'Multi / ship';
  }
  document.querySelector('canvas').style.visibility = '';
  $('triangles').textContent = result.count.toLocaleString('en-US') + ' triangles';
  $('extent').textContent = result.size.map((n) => n.toFixed(2)).join(' × ') + ' tiles';
  timeline.report(result);
  updateButtons();
}
function sync() {
  timeline.sync(model);
  for (const section of document.querySelectorAll('.inspector > section:not(:first-child):not(.actions)'))
    section.inert = emptyModel() || needsMesh();
  document.querySelector('.inspector').classList.toggle('empty-model', emptyModel());
  $('rights').hidden = model.shape !== 'glb' || !model.mesh;
  if ($('credit').value !== (model.credit ?? '')) $('credit').value = model.credit ?? '';
  $('shape').value = model.shape;
  $('color').value = model.color;
  for (const button of $('materials').children) {
    button.hidden =
      model.variant === 'outfit'
        ? !OUTFIT_SURFACES.includes(button.dataset.material)
        : ['fur', 'scales'].includes(button.dataset.material) &&
          !(model.shape === 'glb' && model.mesh?.rig);
    button.setAttribute('aria-pressed', model.material === button.dataset.material);
  }
  for (const name of Object.keys(controls)) {
    $(name).value = model[name] ?? 0;
    $(name + '-value').value = model[name] ?? 0;
  }
  budget();
  void draw();
}
function edit(changes) {
  if (!model || busy) return;
  if (emptyModel() && !changes.shape) return;
  if (needsMesh() && !changes.mesh) return feedback('Import a GLB to edit this equipped model.');
  if (awaitingRig() && !changes.mesh && !changes.shape) return feedback('Wait for the local rig to load.');
  model = { ...model, ...changes };
  if (changes.mesh && changes.mesh !== baseline.mesh) {
    delete model.nativeSkin;
    delete model.asset;
    delete model.faceCount;
  }
  dirty = Object.keys({ ...baseline, ...model }).some((name) =>
    name in ANCHOR_RANGE ? (model[name] ?? 0) !== (baseline[name] ?? 0) : model[name] !== baseline[name],
  );
  stock = false;
  sync();
  feedback(
    dirty
      ? 'Previewing your draft. Publish to update the catalogue.'
      : saved()
        ? 'Showing the saved override. Choose Default to compare.'
        : 'This is a draft preview.',
  );
}
function newModel(kind, id, shape) {
  const [material, color] = defaults[shape] ?? defaults.glb;
  return { kind, id, shape, material, color, scale: 1, yaw: 0, lift: 0 };
}
let baseline;
async function hydrate(entry) {
  if (!entry.asset || entry.mesh) return entry;
  const response = await request('GET', undefined, '?asset=' + entry.asset);
  const mesh = normalizeRigMesh(response.mesh);
  matchesRigReference(entry, mesh);
  return { ...entry, mesh };
}
function open(kind, id, shape, force = false, selector = {}) {
  if (!data || busy) return false;
  if (!force && dirty && !window.confirm('Discard changes to ' + hex(model.id) + '?')) return false;
  const ticket = ++uploadTicket;
  clearSource();
  const target = { kind, id, variant: selector.variant, match: selector.match };
  const shapeRequested = !!shape;
  const active = data.entries.find((m) => key(m) === key(target));
  const equipped = target.variant === 'equipped';
  let base =
    !equipped && target.variant && data.entries.find((m) => m.id === id && m.kind === kind && !m.variant);
  if (kind === 'body' && !active && !shapeRequested) {
    const visualKey = target.variant === 'definition' ? target.match : undefined;
    const species =
      target.variant === 'species' ? target.match : family(id, creature?.(id, visualKey)?.name, visualKey);
    base = resolveVariant(indexModels(data, builtins)?.body.get(id), { species, visualKey }) ?? base;
    if (!base && selector.asset) base = builtins?.entries.find((row) => key(row) === key(target));
  }
  // No fallback preset. Opening a ship, static or mobile must never
  // fabricate a replacement that can be published by accident.
  inherited = Boolean(!active && base && target.variant !== 'outfit');
  model = active ?? { ...(base || newModel(kind, id, shape ?? '')), ...target, pack: undefined };
  if (equipped && !active) model = { ...newModel(kind, id, 'glb'), ...target, scale: 0.32 };
  if (target.variant === 'outfit' && !active)
    model = { ...target, shape: 'garment', material: 'cloth', color: '#39716e', scale: 1, yaw: 0, lift: 0 };
  baseline = model;
  stock = emptyModel() || needsMesh() || !!awaitingRig();
  dirty = false;
  $('kind').value = kind;
  $('id').value = hex(id);
  variants(kind, model);
  $('pose').value = ['walk', 'attack', 'hit'].includes(model.variant) ? model.variant : 'idle';
  if (!equipped) $('layer').value = '0';
  $('try-on').value = '0';
  $('category').textContent = MODEL_KINDS[kind];
  $('reference').textContent = hex(id) + ' / ' + id;
  $('library-link').hidden = embedded;
  $('library-link').href = '/assets-workbench?kind=' + libraryKinds[kind] + '&id=' + id;
  $('art').hidden = true;
  $('art').removeAttribute('src');
  if (kind !== 'multi') $('art').src = '/api/assets/editor/preview/' + libraryKinds[kind] + '/' + id;
  for (const [name, range] of Object.entries(controls)) {
    const [min, max] =
      equipped && name !== 'yaw' ? (name === 'scale' ? [range[0], MAX_GRIP_SCALE] : [-1, 1]) : range;
    for (const field of [$(name), $(name + '-value')]) Object.assign(field, { min, max });
  }
  if (equipped) guides = true;
  $('guides').setAttribute('aria-pressed', guides);
  preview?.reset();
  $('portrait').setAttribute('aria-pressed', 'false');
  renderList();
  sync();
  if (awaitingRig()) {
    const loading = model;
    feedback('Loading the local animation pack…');
    const loadingVersion = feedbackVersion;
    hydrate(loading)
      .then((value) => {
        if (ticket !== uploadTicket || loading !== model) return;
        model = baseline = value;
        // A completed publication can restore the stock view while this
        // inherited rig is still loading. Preserve the newer decision.
        const waiting = feedbackVersion === loadingVersion;
        if (active || waiting) stock = false;
        sync();
        if (!waiting) return;
        feedback(
          active
            ? 'Showing the published model. Choose Default to inspect the procedural fallback.'
            : 'Previewing an inherited model. Publishing here creates a separate mapping.',
        );
      })
      .catch((error) => {
        if (ticket === uploadTicket) feedback(error.message, true);
      });
    return;
  }
  feedback(
    needsMesh()
      ? 'This is the ground reference. Import a local GLB to create the separate equipped model.'
      : stock
        ? 'No override for this selection. Choose a preset or import a GLB to create one.'
        : active
          ? 'Showing the saved override. Choose Default to compare.'
          : inherited
            ? 'Previewing an inherited model. Publish to create a separate mapping.'
            : 'This preset is only a preview. The current model stays active until you publish.',
  );
}
function row(parent, label, code, click) {
  const button = document.createElement('button');
  button.textContent = label;
  const value = document.createElement('code');
  value.textContent = code;
  button.append(value);
  button.onclick = click;
  parent.append(button);
  return button;
}
function slider(name, min, max) {
  const label = document.createElement('label');
  const title = document.createElement('span');
  title.textContent = { scale: 'Scale', yaw: 'Yaw °', lift: 'Lift' }[name] ?? name.at(-1);
  label.append(title);
  for (const type of ['range', 'number']) {
    const el = document.createElement('input');
    Object.assign(el, {
      id: type === 'range' ? name : name + '-value',
      type,
      min,
      max,
      step: name === 'yaw' ? 1 : 0.01,
    });
    el.setAttribute('aria-label', title.textContent + (type === 'number' ? ' value' : ''));
    el.addEventListener(type === 'range' ? 'input' : 'change', () => {
      if (el.value === '' || !el.validity.valid) el.value = model[name] ?? 0;
      else edit({ [name]: Number(el.value) });
    });
    label.append(el);
  }
  $(name.startsWith('anchor') ? 'anchors' : 'sliders').append(label);
}
function confirmPublish(restore) {
  const dialog = $('confirm');
  $('question').textContent = restore
    ? model.variant
      ? 'Remove this variant?'
      : 'Restore the default?'
    : 'Publish 3D override?';
  const descriptor = MODEL_KINDS[model.kind] + ' ' + hex(model.id) + ' · ' + variantLabel(model);
  $('detail').textContent = restore
    ? 'Remove the published override for ' + descriptor + '? Other mappings will stay in place.'
    : 'Use ' +
      shapeLabels[model.shape] +
      ' for ' +
      descriptor +
      '? The public catalogue is shared with every user.';
  if (!restore && model.shape === 'glb') {
    $('detail').textContent +=
      ' Confirm you can distribute this mesh and have included all required credit.';
  }
  $('accept').textContent = restore ? 'Restore' : 'Publish';
  dialog.returnValue = 'cancel';
  return new Promise((resolve) => {
    dialog.onclose = () => resolve(dialog.returnValue === 'accept');
    dialog.showModal();
  });
}
async function request(method = 'GET', body, suffix = '') {
  const res = await fetch(endpoint + suffix, {
    method,
    headers: { 'content-type': 'application/json' },
    cache: 'no-store',
    body: JSON.stringify(body),
  });
  if (res.status === 401) {
    location.href = '/login';
    throw Error('Sign in to continue.');
  }
  const payload = await res.json();
  if (!res.ok || payload.error) throw Error(payload.error || 'Could not load catalogue.');
  return payload;
}
async function publish(restore, packUpdate, familyUpdate = false) {
  if (!data || busy || readOnly || (!packUpdate && (emptyModel() || !(await confirmPublish(restore))))) return;
  busy = true;
  uploadTicket++;
  document.querySelector('main').inert = true;
  updateButtons();
  try {
    const next = packUpdate ?? candidate(restore);
    if (catalogueCost(next).bytes > MAX_MODEL_BYTES) throw Error('This catalogue exceeds 1 MiB.');
    const result = await request('PUT', { data: next, revision });
    data = result.data ?? next;
    revision = result.revision;
    if (embedded) window.frameElement.dispatchEvent(new Event('model-published'));
    busy = false;
    historyList(result.history);
    if (familyUpdate) {
      open(model.kind, model.id, null, true, model);
      feedback('Material changes published. A checkpoint is available for comparison.');
      return true;
    }
    if (packUpdate) {
      feedback('Pack selection published. Refresh the 3D view to apply it.');
      budget();
      return;
    }
    const removedVariant = restore && model.variant;
    open(model.kind, model.id, null, true, removedVariant ? {} : model);
    if (restore && !saved()) {
      stock = true;
      void draw();
    }
    const detail = result.dist?.updated
      ? 'Local build updated.'
      : 'Rebuild the client for a static deployment.';
    feedback(
      (removedVariant ? 'Variant removed. ' : restore ? 'Default restored. ' : 'Override published. ') +
        detail +
        ' Use Refresh in the 3D view.',
    );
  } catch (error) {
    feedback(error.message, true);
  } finally {
    busy = false;
    document.querySelector('main').inert = false;
    updateButtons();
  }
}
function clearSource() {
  $('source-picker').hidden = true;
  $('source-picker').open = false;
  $('source-clips').replaceChildren();
  $('apply-clips').onclick = null;
}
function sourceClips(buffer) {
  const { all, selected } = availableRigClips(buffer);
  if (!all.length) return;
  $('source-picker').hidden = false;
  const checked = () =>
    [...$('source-clips').querySelectorAll('input:checked')].map((e) => Number(e.value));
  function count() {
    const n = checked().length;
    $('picked').textContent = `${n} of ${all.length}`;
    $('apply-clips').disabled = n === 0 || n > 12;
  }
  for (const [i, { name }] of all.entries()) {
    const label = document.createElement('label');
    const box = document.createElement('input');
    Object.assign(box, { type: 'checkbox', checked: selected.includes(i), value: i, onchange: count });
    label.append(box, name);
    $('source-clips').append(label);
  }
  count();
  $('apply-clips').onclick = async () => {
    const ticket = ++uploadTicket;
    try {
      const mesh = await importRigGlb(buffer, { clipIndices: checked() });
      if (ticket !== uploadTicket) return;
      edit({ mesh, motion: undefined, choreography: undefined, shape: 'glb' });
      feedback('Updated the animation set. Review the action assignments before publishing.');
    } catch (error) {
      if (ticket === uploadTicket) feedback(error.message, true);
    }
  };
}
async function importFile(file) {
  if (!file || !data) return;
  const ticket = ++uploadTicket;
  try {
    if (file.size > MAX_RIG_GLB_BYTES) throw Error('Choose a GLB up to 8 MiB.');
    const buffer = await file.arrayBuffer();
    const skinned = isRigGlb(buffer);
    if (skinned && model.kind !== 'body') throw Error('Open a mobile body to import a skinned model.');
    if (!skinned && file.size > MAX_GLB_BYTES) throw Error('Choose a static GLB up to 2 MiB.');
    const mesh = skinned ? await importRigGlb(buffer) : importGlb(buffer);
    if (ticket !== uploadTicket) return;
    const reset = {
      asset: undefined,
      faceCount: undefined,
      motion: undefined,
      choreography: undefined,
      strideLength: undefined,
      footLock: undefined,
      sockets: undefined,
      license: undefined,
      credit: '',
      blend: undefined,
      speed: undefined,
      emissive: undefined,
      metallic: undefined,
      roughness: undefined,
    };
    const imported = normalizeModel({
      ...model,
      ...reset,
      scale: skinned && !model.mesh?.rig ? 1.75 : model.scale,
      shape: 'glb',
      color: '#ffffff',
      material: 'plain',
      mesh,
      credit: '',
    });
    clearSource();
    if (skinned) sourceClips(buffer);
    edit({ ...reset, ...imported });
    feedback(
      'Imported ' +
        file.name +
        ' locally. Check redistribution rights and add any required credit before publishing.',
    );
  } catch (error) {
    if (ticket === uploadTicket) feedback(error.message, true);
  } finally {
    $('upload').value = '';
  }
}
function bind() {
  $('atelier-open').onclick = () => {
    if (!isSkinned()) return;
    timeline.stop();
    openAtelier(model, edit);
  };
  creature = attachBrowser({
    request,
    getData: () => data,
    stock: builtins,
    open,
    readOnly,
    publishPacks: (pack, enable) => {
      if (
        !window.confirm(
          (enable ? 'Enable ' : 'Disable ') +
            pack +
            ' for every web client? Unpublished edits will remain local.',
        )
      )
        return;
      const disabledPacks = new Set(data.disabledPacks);
      if (enable) disabledPacks.delete(pack);
      else disabledPacks.add(pack);
      return publish(false, normalizeCatalogue({ ...data, disabledPacks: [...disabledPacks] }));
    },
  });
  timeline = attachTimeline({ edit, redraw: draw, live: animate, reset: () => preview?.reset() });
  $('review-open').onclick = () => {
    if (!model || busy || emptyModel() || needsMesh() || awaitingRig()) return feedback('Choose a loaded model first.');
    const snapshot = revision;
    const fit = model.variant === 'outfit' || model.variant === 'equipped';
    timeline.stop();
    openFieldReview({
      record: model,
      data,
      builtins,
      dirty,
      readOnly,
      reference: baseline,
      hydrate,
      art: $('art').src,
      checkpoints: [...$('checkpoint').options].filter((o) => o.value),
      fit: fit
        ? {
            body: Number($('wearer').value),
            layer: model.variant === 'outfit' ? null : Number($('layer').value) || 1,
          }
        : null,
      pose: context(),
      checkpoint: async (id) => {
        const response = await request('GET', undefined, '?checkpoint=' + encodeURIComponent(id));
        const row = normalizeCatalogue(response.data).entries.find((entry) => key(entry) === key(model));
        if (!row) throw Error('This checkpoint has no matching variant.');
        return hydrate(row);
      },
      apply: (material) => edit({ material }),
      publish: async (next) => {
        if (snapshot !== revision || dirty || readOnly || busy)
          throw Error('Reopen the review on a clean, current mapping.');
        if (!(await publish(false, next, true)))
          throw Error($('feedback').textContent || 'Publication was cancelled.');
      },
    }).catch((error) => feedback(error.message, true));
  };
  $('face-meter').max = MAX_CATALOGUE_FACES;
  $('size-meter').max = MAX_MODEL_BYTES;
  for (const [code, name] of Object.entries(MODEL_KINDS)) $('kind').add(new window.Option(name, code));
  const none = new window.Option('Choose a preset…', '');
  none.disabled = true;
  $('shape').add(none);
  for (const [code, name] of Object.entries(shapeLabels)) $('shape').add(new window.Option(name, code));
  for (const [name, kind, id, shape] of examples) {
    row($('examples'), name, hex(id), () => open(kind, id, shape)).dataset.key = key({ kind, id });
  }
  for (const [material, [, name]] of Object.entries(MODEL_MATERIALS)) {
    const button = document.createElement('button');
    button.dataset.material = material;
    button.style.setProperty('--sample', samples[material]);
    button.textContent = name;
    button.onclick = () => edit({ material });
    $('materials').append(button);
  }
  for (const color of ['#ffffff', '#c89c69', '#9b573d', '#7c9a92', '#527586', '#655577']) {
    const button = document.createElement('button');
    button.title = 'Tint ' + color;
    button.setAttribute('aria-label', button.title);
    button.style.setProperty('--sample', color);
    button.onclick = () => edit({ color });
    $('palette').append(button);
  }
  for (const [name, range] of Object.entries(controls)) slider(name, ...range);
  $('art').onload = () => {
    $('art').hidden = false;
  };
  $('kind').onchange = () => {
    variants($('kind').value);
    updateButtons();
  };
  $('variant').onchange = () => {
    matchFields();
    updateButtons();
  };
  $('id').oninput = $('match').oninput = updateButtons;
  $('lookup').onsubmit = (e) => {
    e.preventDefault();
    const id = parseId();
    if (id === null) return feedback('Enter a decimal number or 0x0000–0xFFFF.', true);
    const target = selection();
    if (keyed(target.variant) && !validKey(target.match))
      return feedback('Use lowercase letters, digits and hyphens.', true);
    if (target.match === null || (target.variant === 'facet' && target.match > 255))
      return feedback('Enter a valid hue (0–65535) or facet (0–255).', true);
    open(target.kind, id, null, false, target);
  };
  $('shape').onchange = () => {
    const shape = $('shape').value;
    const [material, color] = defaults[shape];
    edit({ shape, material, color });
  };
  $('color').oninput = () => edit({ color: $('color').value });
  $('credit').oninput = () => edit({ credit: $('credit').value });
  $('guides').onclick = () => {
    guides = !guides;
    $('guides').setAttribute('aria-pressed', guides);
    void draw();
  };
  $('centre').onclick = () => edit({ anchorX: 0, anchorY: 0, anchorZ: 0 });
  $('revert').onclick = () => open(model.kind, model.id, null, true, model);
  $('load-checkpoint').onclick = loadCheckpoint;
  $('import').onclick = () => $('upload').click();
  $('upload').onchange = () => importFile($('upload').files[0]);
  $('light').onchange = () => {
    const mode = $('light').value;
    preview?.light(mode);
    if (mode === 'combat') {
      if (isSkinned()) {
        const index =
          model.motion?.attack ??
          model.mesh.rig.clips.findIndex((c) => /attack|slash|punch|bite/i.test(c.name));
        if (index >= 0) {
          $('clip').value = index;
          $('clip').onchange();
        }
      } else if (!$('pose').hidden) {
        $('pose').value = 'attack';
        void draw();
      }
    }
  };
  $('pose').onchange = () => void draw();
  $('try-on').onchange = $('layer').onchange = $('wearer').onchange = () => void draw();
  $('reset').onclick = () => {
    preview?.reset();
    $('portrait').setAttribute('aria-pressed', 'false');
    void draw();
  };
  $('portrait').onclick = () => {
    const on = $('portrait').getAttribute('aria-pressed') !== 'true';
    $('portrait').setAttribute('aria-pressed', String(on));
    preview?.portrait(on);
  };
  $('stock').onclick = () => {
    stock = true;
    void draw();
  };
  $('custom').onclick = () => {
    stock = false;
    void draw();
  };
  $('publish').onclick = () => publish(false);
  $('restore').onclick = () => publish(true);
  $('search').oninput = renderList;
  if (embedded) {
    $('kind').disabled = $('id').readOnly = true;
    document.querySelector('.library section').prepend($('state'));
    // A key event in a focused child frame never reaches the asset library.
    window.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape' || event.defaultPrevented || document.querySelector('dialog[open]')) return;
      event.preventDefault();
      window.frameElement.dispatchEvent(new Event('model-close'));
    });
    window.frameElement.addEventListener('model-exit', (event) => {
      if (busy || document.querySelector('dialog[open]') || (dirty && !window.confirm('Discard unpublished changes to ' + hex(model.id) + '?'))) {
        event.preventDefault();
        return;
      }
      dirty = false;
      uploadTicket++;
    });
  }
  window.addEventListener('beforeunload', (event) => {
    if (dirty) {
      event.preventDefault();
      event.returnValue = true;
    }
  });
  window.addEventListener('pagehide', (e) => {
    if (!e.persisted) {
      timeline.stop();
      preview?.destroy();
    }
  });
}
async function boot() {
  document.querySelector('main').inert = true;
  try {
    const response = await request();
    data = normalizeCatalogue(response.data);
    builtins = response.stock ? normalizeCatalogue(response.stock) : { schema: 3, entries: [] };
    if (response.anatomy) builtins.anatomy = response.anatomy;
    revision = response.revision;
    readOnly = response.readOnly;
    historyList(response.history);
    bind();
    try {
      preview = createPreview(document.querySelector('canvas'), displayError);
    } catch (e) {
      displayError(e.message);
    }
    if (direct) {
      const { kind, id, ...selector } = initialReference();
      open(kind, id, null, false, selector);
    } else open('art', 0xb20);
    document.querySelector('main').inert = false;
  } catch (e) {
    $('state').textContent = 'Studio unavailable';
    displayError(e.message);
    feedback(e.message, true);
  }
}
void boot();
