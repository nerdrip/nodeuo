import { isOriginalsRecordMap as record } from './original-art-index.js';
import { originalCharacterFrame, validCharacterAtlas, validCharacterFrame } from './originals-character-atlas.js';
import { LAYER_BACKPACK, LAYER_MOUNT } from '../shared/layers.js';
import { HUMANOID_BODIES } from '../shared/bodies.js';

const WORLD_PATH = /^\/custom\/nodeuo-originals\/characters\/world-(\d{3})-[a-f0-9]{64}\.json$/;
const catalogs = new WeakMap();
const integer = (n, min, max) => Number.isInteger(n) && n >= min && n <= max;
const index = (s, min, max) => String(+s) === s && integer(+s, min, max);
const slot = n => integer(n, 1, LAYER_MOUNT - 1) && n !== LAYER_BACKPACK;
const validName = s => typeof s === 'string' && /^[a-z][a-z0-9_-]{0,62}$/.test(s);
const validZ = z => integer(z, -128, 127);
const validStretch = s => Number.isFinite(s) && s >= 0.2 && s <= 2;
const validList = (items, max) => Array.isArray(items) && items.length > 0 && items.length <= max;

// Points and the foot pivot are measured in the body's local crop, never
// in sheet coordinates. Store one logical offset for all attached pieces.
function compilePoints(source, cx, cy, scale) {
  if (!record(source)) return null;
  const points = new Map();
  for (const [name, point] of Object.entries(source)) {
    if (!validName(name) || !Array.isArray(point) || (point.length !== 2 && point.length !== 3)
        || !integer(point[0], -8192, 8192) || !integer(point[1], -8192, 8192)
        || (point.length === 3 && !validZ(point[2]))) return null;
    points.set(name, { x: (point[0] - cx) / scale, y: (point[1] - cy) / scale, z: point[2] });
  }
  return points;
}

// Sheets may share a layout. Convert sheet coordinates to logical feet once,
// when the manifest loads. Each track can also use its own crops and depth.
function compileTrack(data, spec, isBody) {
  if (!integer(spec?.atlas, 0, data.atlases.length - 1) || !validName(spec.layout)
      || !Object.hasOwn(data.layouts, spec.layout)) return null;
  const atlas = data.atlases[spec.atlas], { scale } = atlas;
  const { dx = 0, dy = 0, z = 0, dye = 'full', mix = 1, attach } = spec;
  if (!integer(dx, 0, atlas.w - 1) || !integer(dy, 0, atlas.h - 1) || !validZ(z)
      || (attach !== undefined && (isBody || !validName(attach)))
      || !['none', 'full', 'partial', 'skin'].includes(dye) || !Number.isFinite(mix) || mix < 0 || mix > 1) return null;
  const source = data.layouts[spec.layout], clips = new Map();
  if (!record(source)) return null;
  for (const [action, dirs] of Object.entries(source)) {
    // The body defines supported actions. Only equipment can share one
    // direction bank across them (e.g. five hair crops for the whole set).
    if ((action === '*' ? isBody : !index(action, 0, 255)) || !record(dirs)) return null;
    const directions = [];
    for (const [d, rows] of Object.entries(dirs)) {
      if (!index(d, 0, 4) || !validList(rows, 128)) return null;
      const frames = [];
      for (const row of rows) {
        if (!record(row)) return null;
        const { x, y, w, h, cx, cy } = row;
        if (!integer(x, 0, atlas.w - 1) || !integer(y, 0, atlas.h - 1)) return null;
        const rect = { x: x + dx, y: y + dy, w, h };
        if (!validCharacterFrame(atlas, rect) || !integer(cx, -8192, 8192) || !integer(cy, -8192, 8192)
            || !validZ(row.z ?? z)) return null;
        const frame = { atlas, rect, z: row.z ?? z, dye, mix,
          w: w / scale, h: h / scale, cx: cx / scale, cy: (cy - h) / scale };
        if (isBody && row.points !== undefined) {
          frame.points = compilePoints(row.points, cx, cy, scale);
          if (!frame.points) return null;
        }
        if (attach) {
          frame.attach = attach;
          frame.usePointZ = row.z == null;
        }
        if (row.turn !== undefined || row.sx !== undefined || row.sy !== undefined) {
          const { turn = 0, sx = 1, sy = 1 } = row;
          if (!attach || !integer(turn, -180, 180) || !validStretch(sx) || !validStretch(sy)) return null;
          const angle = turn * Math.PI / 180;
          frame.transform = { angle, sx, sy, cos: Math.cos(angle), sin: Math.sin(angle) };
        }
        frames.push(frame);
      }
      directions[d] = frames;
    }
    if (!directions.length) return null;
    clips.set(action === '*' ? action : +action, directions);
  }
  return clips.size ? clips : null;
}

// Apply outer garments first. A covered piece cannot in turn hide another
// layer. Order dependencies once per look and reject circular masks.
function orderCovers(covers) {
  const ordered = [];
  while (covers.size) {
    let targets = 0;
    for (const cover of covers.values()) targets |= cover.targets;
    const before = covers.size;
    for (const [layer, cover] of covers) {
      if (targets & (1 << layer)) continue;
      ordered.push(cover);
      covers.delete(layer);
    }
    if (covers.size === before) return null;
  }
  return ordered;
}

// A slot can map many item IDs onto one shape. Unknown visible gear must
// reject the whole look rather than silently dropping a weapon or garment.
export function parseCharacterSet(data, wearer) {
  if (!HUMANOID_BODIES.has(wearer) || data?.format !== 'nodeuo.character-world' || data.schemaVersion !== 1
      || data.wearer !== wearer || !validList(data.atlases, 128) || !data.atlases.every(validCharacterAtlas)
      || !record(data.layouts) || !record(data.parts) || !validList(data.looks, 256)) return null;
  const tracks = new Map(), bodies = new Set(data.looks.map(entry => entry?.body));
  for (const [name, spec] of Object.entries(data.parts)) {
    if (!validName(name)) return null;
    const clips = compileTrack(data, spec, bodies.has(name));
    if (!clips) return null;
    tracks.set(name, clips);
  }
  const looks = [];
  for (const entry of data.looks) {
    if (!tracks.has(entry?.body) || !record(entry.slots)) return null;
    const slots = new Map(), covers = new Map(), ignore = entry.ignore ?? [];
    if (!Array.isArray(ignore) || !ignore.every(slot)) return null;
    for (const [id, rules] of Object.entries(entry.slots)) {
      if (!slot(+id) || String(+id) !== id || ignore.includes(+id) || !validList(rules, 256)) return null;
      const choices = new Map();
      for (const rule of rules) {
        if (!tracks.has(rule?.part) || !validList(rule.items, 65535)) return null;
        if (rule.hide !== undefined) {
          if (!Array.isArray(rule.hide)) return null;
          let mask = 0;
          for (const target of rule.hide) {
            if (!slot(target) || !Object.hasOwn(entry.slots, target) || target === +id || (mask & (1 << target))) return null;
            mask |= 1 << target;
          }
          if (mask) {
            if (!covers.has(+id)) covers.set(+id, { layer: +id, targets: 0, items: new Map() });
            const cover = covers.get(+id);
            cover.targets |= mask;
            for (const item of rule.items) cover.items.set(item, mask);
          }
        }
        for (const item of rule.items) {
          if (!integer(item, 1, 65535) || choices.has(item)) return null;
          choices.set(item, tracks.get(rule.part));
        }
      }
      slots.set(+id, choices);
    }
    const optional = entry.optional ?? [], coverOrder = orderCovers(covers);
    if (!coverOrder || !Array.isArray(optional) || !optional.every(id => slots.has(id))) return null;
    looks.push({ character: true, wearer, body: tracks.get(entry.body), slots, coverOrder,
      required: [...slots.keys()].filter(id => !optional.includes(id)), ignored: new Set(ignore) });
  }
  return looks;
}

function request(manager, wearer) {
  const catalog = manager._originalArt;
  const file = catalog?.characterSets?.[wearer]?.world;
  if (manager.graphicsVersion !== 'originals' || !HUMANOID_BODIES.has(wearer) || manager._customMobileBodies?.has(wearer)
      || typeof file !== 'string' || Number(WORLD_PATH.exec(file)?.[1]) !== wearer) return null;
  let cache = catalogs.get(catalog);
  if (!cache) catalogs.set(catalog, cache = new Map());
  const previous = cache.get(wearer);
  if (previous?.file === file && (!previous.retryAt || previous.retryAt > Date.now())) return previous;
  const entry = { file, looks: null };
  cache.set(wearer, entry);
  entry.promise = fetch(file, { cache: 'force-cache', signal: AbortSignal.timeout(8000) })
    .then(async response => {
      if (!response.ok || !response.headers.get('content-type')?.includes('json')) throw new Error('Character set unavailable');
      entry.looks = parseCharacterSet(await response.json(), wearer);
      return entry.looks;
    }).catch(() => {
      entry.retryAt = Date.now() + 10000;
      return null;
    });
  return entry;
}

export function warmCharacterSet(manager, wearer) {
  return request(manager, wearer)?.promise ?? null;
}

function selectLook(looks, equipment) {
  next: for (const fit of looks) {
    if (fit.required.some(layer => !equipment?.has(layer))) continue;
    let hidden = 0;
    for (const { layer, items } of fit.coverOrder) {
      if (!(hidden & (1 << layer))) hidden |= items.get(equipment?.get(layer)?.itemId) ?? 0;
    }
    if (equipment) for (const [layer, item] of equipment) {
      if (!slot(layer) || fit.ignored.has(layer)) continue;
      if (!integer(item?.itemId, 1, 65535)) continue next;
      if (!(hidden & (1 << layer)) && !fit.slots.get(layer)?.has(item.itemId)) continue next;
    }
    return { fit, hidden };
  }
  return null;
}

// Most ticks keep the same pose. The world bumps the equipment revision on
// replacement, but previews can also edit an item in the existing map.
export function reusableCharacterPose(pose, equipment) {
  if (pose.body.texture.destroyed || pose.equipmentSize !== (equipment?.size ?? 0)) return false;
  for (const [layer, piece] of pose.layers) {
    if (piece.texture.destroyed || piece.itemId !== equipment.get(layer)?.itemId) return false;
  }
  if (pose.hidden) for (const [layer, itemId] of pose.hidden) {
    if (itemId !== equipment.get(layer)?.itemId) return false;
  }
  // An ignored ring can turn into a newly visible item without changing size.
  if (pose.layers.size + (pose.hidden?.size ?? 0) < pose.equipmentSize) {
    for (const layer of equipment.keys()) {
      if (slot(layer) && !pose.fit.ignored.has(layer) && !pose.layers.has(layer) && !pose.hidden?.has(layer)) return false;
    }
  }
  return true;
}

/** One timebase for every part, including differently sampled static pieces.
 * No pending or missing layer may be combined with a different art style. */
export function characterPose(manager, wearer, equipment, group, direction, frame, override = 0, pending = null) {
  const looks = request(manager, wearer)?.looks;
  const selection = looks && selectLook(looks, equipment);
  if (!selection) return null;
  const { fit, hidden } = selection;
  const body = fit.body.get(group)?.[direction];
  if (!body) return null;
  const count = override > 0 ? override : body.length;
  const phase = ((frame % count) + count) % count;
  const atPhase = cycle => cycle?.[Math.floor(phase * cycle.length / count)];
  const origin = atPhase(body);
  if (!origin) return null;
  const layers = new Map(), stack = [], covered = hidden ? new Map() : null;
  let ready = true, missing = false;
  function sample(layer, row) {
    const point = row?.attach && origin.points?.get(row.attach);
    if (!row || (row.attach && !point)) { missing = true; return null; }
    const texture = originalCharacterFrame(manager, row.atlas, row.rect);
    if (!texture || texture.destroyed) { ready = false; return null; }
    const piece = { ...row, texture };
    // Keep the crop and cached texture immutable. The sprite anchor follows
    // the body's sampled point even when the equipment cycle is static.
    if (point) {
      const t = row.transform;
      // The sprite origin stays at the rider's root. Invert the prop's
      // local transform so its grip lands on the hand at every angle.
      piece.cx -= t ? (point.x * t.cos + point.y * t.sin) / t.sx : point.x;
      piece.cy -= t ? (point.y * t.cos - point.x * t.sin) / t.sy : point.y;
      if (row.usePointZ && point.z !== undefined) piece.z = point.z;
    }
    stack.push({ layer, z: piece.z });
    return piece;
  }
  const base = sample(0, origin);
  for (const [layer, choices] of fit.slots) {
    const item = equipment?.get(layer);
    if (!item) continue;
    if (hidden & (1 << layer)) {
      covered.set(layer, item.itemId);
      continue;
    }
    const clips = choices.get(item.itemId);
    const piece = sample(layer, atPhase((clips.get(group) ?? clips.get('*'))?.[direction]));
    if (piece) {
      piece.itemId = item.itemId;
      layers.set(layer, piece);
    }
  }
  // Sampling another piece can evict an earlier frame under cache pressure.
  if (missing) return null;
  if (!ready) return pending;
  if (base.texture.destroyed) return null;
  for (const piece of layers.values()) if (piece.texture.destroyed) return null;
  stack.sort((a, b) => a.z - b.z);
  return { fit, body: base, layers, hidden: covered, equipmentSize: equipment?.size ?? 0,
    phase, count: body.length, order: stack.map(({ layer }) => layer) };
}
