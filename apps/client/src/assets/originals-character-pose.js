import { isOriginalsRecordMap as record } from './original-art-index.js';
import { validCharacterAtlas, validCharacterFrame } from './originals-character-geometry.js';
import { LAYER_BACKPACK, LAYER_MOUNT, LAYER_ONE_HANDED, LAYER_TWO_HANDED } from '../shared/layers.js';
import { HUMANOID_BODIES } from '../shared/bodies.js';
import { animationItemId } from './equipment-presentation.js';

// A renderer-only sprite bit. It never enters the equipment table, the
// network layer mask, or the inventory. Only the outermost cuff is visible.
export const CHARACTER_CUFFS = 30;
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
  const dict = spec.frames;
  if (dict !== undefined && (isBody || !attach || !validList(dict, 4096))) return null;
  const compiled = [];
  for (const [action, dirs] of Object.entries(source)) {
    // The body defines supported actions. Only equipment can share one
    // direction bank across them (e.g. five hair crops for the whole set).
    if ((action === '*' ? isBody : !index(action, 0, 255)) || !record(dirs)) return null;
    const directions = [];
    for (const [d, rows] of Object.entries(dirs)) {
      if (!index(d, 0, 4) || !validList(rows, 128)) return null;
      const frames = [];
      for (const entry of rows) {
        if (dict && !integer(entry, 0, dict.length - 1)) return null;
        if (dict && compiled[entry]) {
          frames.push(compiled[entry]);
          continue;
        }
        const row = dict ? dict[entry] : entry;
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
        if (dict) compiled[entry] = frame;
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
    const slots = new Map(), covers = new Map(), cuffs = new Map(), ignore = entry.ignore ?? [];
    if (!Array.isArray(ignore) || !ignore.every(slot)) return null;
    for (const [id, rules] of Object.entries(entry.slots)) {
      if (!slot(+id) || String(+id) !== id || ignore.includes(+id) || !validList(rules, 256)) return null;
      const choices = new Map();
      for (const rule of rules) {
        if (!tracks.has(rule?.part) || !validList(rule.items, 65535)) return null;
        if (rule.cuffs !== undefined) {
          if (![5,17,22].includes(+id) || !tracks.has(rule.cuffs) || rule.cuffs === rule.part) return null;
          if (!cuffs.has(+id)) cuffs.set(+id, new Map());
          for (const item of rule.items) cuffs.get(+id).set(item, tracks.get(rule.cuffs));
        }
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
    looks.push({ character: true, wearer, body: tracks.get(entry.body), slots, coverOrder, cuffs,
      required: [...slots.keys()].filter(id => !optional.includes(id)), ignored: new Set(ignore) });
  }
  return looks;
}

// A visual alias can only borrow gear from the slot actually being worn.
// Fall back to the original item if this pack does not have that model.
const modelAt = (fit, layer, item) => animationItemId(item, 'originals', fit.slots.get(layer));

function selectLook(looks, equipment) {
  next: for (const fit of looks) {
    if (fit.required.some(layer => !equipment?.has(layer))) continue;
    let hidden = 0;
    for (const { layer, items } of fit.coverOrder) {
      if (!(hidden & (1 << layer))) hidden |= items.get(modelAt(fit, layer, equipment?.get(layer))) ?? 0;
    }
    if (equipment) for (const [layer, item] of equipment) {
      if (!slot(layer) || fit.ignored.has(layer)) continue;
      if (!integer(item?.itemId, 1, 65535)) continue next;
      if (!(hidden & (1 << layer)) && !fit.slots.get(layer)?.has(modelAt(fit, layer, item))) continue next;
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
    const source = piece.sourceLayer ?? layer;
    if (piece.texture.destroyed || piece.itemId !== modelAt(pose.fit, source, equipment.get(source))) return false;
  }
  if (pose.hidden) for (const [layer, itemId] of pose.hidden) {
    if (itemId !== modelAt(pose.fit, layer, equipment.get(layer))) return false;
  }
  // An ignored ring can turn into a newly visible item without changing size.
  if (pose.layers.size - Number(pose.layers.has(CHARACTER_CUFFS)) + (pose.hidden?.size ?? 0) < pose.equipmentSize) {
    for (const layer of equipment.keys()) {
      if (slot(layer) && !pose.fit.ignored.has(layer) && !pose.layers.has(layer) && !pose.hidden?.has(layer)) return false;
    }
  }
  return true;
}

// The protocol's two weapon slots do not designate physical hands. A book
// and a staff can both request the right palm. Archery is special: the bow
// point belongs to the extended arm on foot and the other arm on horseback.
function separateHands(points, one, two) {
  const left = points?.get('left'), right = points?.get('right');
  if (!left || !right) return;
  const bow = points.get('bow');
  const bowHand = bow?.x === left.x && bow.y === left.y ? 'left'
    : bow?.x === right.x && bow.y === right.y ? 'right' : null;
  const first = one?.attach === 'bow' ? bowHand : one?.attach;
  const second = two?.attach === 'bow' ? bowHand : two?.attach;
  if (first !== second || (first !== 'left' && first !== 'right')) return;
  // Keep the staff or the drawn bow on its authored arc. Reflect the
  // companion about its grip, including the rotation of the local axes.
  const layer = one.attach === 'bow' ? LAYER_TWO_HANDED : LAYER_ONE_HANDED;
  const row = layer === LAYER_ONE_HANDED ? one : two;
  const { angle = 0, sx = 1, sy = 1, sin = 0, cos = 1 } = row.transform ?? {};
  return { layer, row: { ...row, attach: first === 'left' ? 'right' : 'left', usePointZ: true,
    transform: { angle: -angle, sx: -sx, sy, sin: -sin, cos } } };
}

// The generator clears the eyes only along each item's original arc. For a
// transferred grip, test the eye area against its rotated crop. Atlas alpha
// is GPU-only here, so err on the side of keeping the face in front.
function overlapsEyes(piece, body, direction) {
  if (direction > 2 || piece.z < 0) return false;
  const head = body.points.get('head'), eyes = body.points.get('eyes');
  if (!head && !eyes) return false;
  const scale = body.atlas.scale;
  const x = eyes?.x ?? head.x - [0,5,8][direction] / scale;
  const y = eyes?.y ?? head.y + 17 / scale;
  const { sx, sy, cos, sin } = piece.transform;
  const u = piece.cx + (x*cos + y*sin)/sx;
  const v = piece.cy + piece.h + (y*cos - x*sin)/sy;
  const dx = Math.max(0, -u, u-piece.w) * sx;
  const dy = Math.max(0, -v, v-piece.h) * sy;
  return dx*dx + dy*dy <= (7 / scale) ** 2;
}

/** One timebase for every part, including differently sampled static pieces.
 * No pending or missing layer may be combined with a different art style. */
export function sampleCharacterPose(looks, equipment, group, direction, frame, override = 0, pending = null, getFrame = null) {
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
    const texture = getFrame?.(row.atlas, row.rect);
    if (getFrame && (!texture || texture.destroyed)) { ready = false; return null; }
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
      if (layer === transfer?.layer && overlapsEyes(piece, origin, direction)) piece.z = -5;
    }
    stack.push({ layer, z: piece.z });
    return piece;
  }
  const equipmentFrame = (layer, item) => {
    const clips = fit.slots.get(layer)?.get(modelAt(fit, layer, item));
    return clips && atPhase((clips.get(group) ?? clips.get('*'))?.[direction]);
  };
  const one = equipment?.get(LAYER_ONE_HANDED), two = equipment?.get(LAYER_TWO_HANDED);
  const transfer = one && two && !(hidden & ((1 << LAYER_ONE_HANDED) | (1 << LAYER_TWO_HANDED)))
    ? separateHands(origin.points, equipmentFrame(LAYER_ONE_HANDED, one), equipmentFrame(LAYER_TWO_HANDED, two))
    : null;
  const base = sample(0, origin);
  for (const layer of fit.slots.keys()) {
    const item = equipment?.get(layer);
    if (!item) continue;
    if (hidden & (1 << layer)) {
      covered.set(layer, modelAt(fit, layer, item));
      continue;
    }
    const piece = sample(layer, transfer?.layer === layer ? transfer.row : equipmentFrame(layer, item));
    if (piece) {
      piece.itemId = modelAt(fit, layer, item);
      layers.set(layer, piece);
    }
  }
  // Cuffs follow the actor's arms independently of the torso's lean. A
  // separate arm plate draws on top. Never mix frames during a cold load.
  for (const sourceLayer of [22,17,5]) {
    const item = layers.get(sourceLayer);
    const clips = item && fit.cuffs.get(sourceLayer)?.get(item.itemId);
    if (!clips) continue;
    const piece = sample(CHARACTER_CUFFS, atPhase((clips.get(group) ?? clips.get('*'))?.[direction]));
    if (piece) layers.set(CHARACTER_CUFFS, { ...piece, sourceLayer, itemId: item.itemId });
    break;
  }
  // Sampling another piece can evict an earlier frame under cache pressure.
  if (missing) return null;
  if (!ready) return pending;
  if (base.texture?.destroyed) return null;
  for (const piece of layers.values()) if (piece.texture?.destroyed) return null;
  stack.sort((a, b) => a.z - b.z);
  return { fit, body: base, layers, hidden: covered, equipmentSize: equipment?.size ?? 0,
    phase, count: body.length, order: stack.map(({ layer }) => layer) };
}
