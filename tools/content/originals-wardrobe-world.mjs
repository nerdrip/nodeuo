// Compact world pack. One clock drives clothing masks and equipment pivots.
// The same drawings and textures are shared by all outfits of each build.
import assert from 'node:assert/strict';
import { registration } from './originals-wardrobe-anchors.mjs';
import { canvas, clip, half, neutral, piece, png, resize, sheet, stamp } from './originals-wardrobe-sheets.mjs';

import { archeryFrames } from './originals-wardrobe-archery.mjs';
import { fitContact, gestureRegistration, inclination } from './originals-wardrobe-gestures.mjs';
import { actionRegistration, fitStirrups, isolatedPose, registerContacts } from './originals-wardrobe-actions.mjs';
import { cloaks, cycles, dirs, facings, flight, grip, held, lift, mounted, track } from './originals-wardrobe-motion.mjs';

const W = 196, foot = 198, width = 3072, height = 2048;
const masks = new Map(), actors = new Map();

async function atlas(image, name, store) {
  return { file: store('art/characters/' + name + '-HASH.png', await png(image)),
    w: image.width, h: image.height, scale: 3 };
}

// Fail the build if a sheet change puts the grip in air or the clasp
// just outside a shoulder. The 3px disk is one logical pixel in game.
function checkContact(image, x, y, label) {
  function alpha(dx, dy) {
    if (dx < 0 || dy < 0 || dx >= image.width || dy >= image.height) return 0;
    return image.data[(dy * image.width + dx) * 4 + 3];
  }
  let sum = 0, count = 0;
  for (let j = -3; j <= 3; j++) for (let i = -3; i <= 3; i++) {
    if (i * i + j * j > 9) continue;
    sum += alpha(x + i, y + j);
    count++;
  }
  assert(alpha(x, y) >= 128 && sum >= count * 190, 'Unsupported attachment ' + label);
}

async function pose(female, d, n) {
  const fresh = n >= 10, rider = n >= 15 && n < 20;
  const get = n >= 20 ? gestureRegistration : fresh ? actionRegistration : registration;
  const { file, anchors, bounds } = get(female, d, n);
  const original = await sheet(file);
  const [hx,hy,bx,by,rx,ry,lx,ly,seatX,seatY,kneeX,kneeY] = anchors;
  const unit = fresh ? 1 : original.width / 565;
  const cel = fresh ? isolatedPose(original, bounds, bx, by)
    : clip(original, bounds.map(v => Math.round(v * unit)), file === 'poses' ? 190 : 95);
  if (file === 'poses') for (let i = 3; i < cel.data.length; i += 4) {
    if (cel.data[i] >= 175) cel.data[i] = 255;
  }
  const prone = n === 32 || n === 34;
  const fallen = n >= 30 && n < 35;
  const scale = fallen ? (prone ? 0.53 : 0.56) : n >= 20 ? 0.65 : rider ? 0.63 : fresh ? 0.66
    : n < 5 ? (n === 0 ? 180 : n % 2 ? 178 : 181) * unit / cel.height : 1.24;
  let sprite = await resize(cel, undefined, Math.round(cel.height * scale / unit));
  let kneeShift = 0;
  if (rider) {
    ({ sprite, kneeShift } = fitStirrups(sprite, female, d, n, (seatX - cel.left) * scale,
      (seatY - cel.top) * scale, (kneeX - cel.left) * scale));
  }
  const top = foot - sprite.height;
  const left = Math.round(W / 2 - (bx - cel.left / unit) * scale);
  const X = v => Math.round(W / 2 + (v - bx) * scale);
  const Y = v => Math.round(top + (v - cel.top / unit) * scale);
  const neck = n >= 20 ? X(seatX) : X((hx * 2 + bx) / 3);
  const shoulder = n >= 20 ? Y(seatY) : Y(hy + (fresh ? 43 : 22));
  const profileInset = fresh ? 5 : (female ? [6,6,6,8,6,0,6,0,6,9] : [3,5,3,4,4,0,2,0,1,1])[n];
  const points = {
    head: [X(hx), Y(hy)], back: [neck + (fallen ? 0 : [0,6,11 - profileInset,5,0][d]), shoulder, d < 3 ? -12 : 12],
    chest: [neck, shoulder], belt: [X(bx), Y(by)],
    right: [X(rx), Y(ry), d === 2 || d === 3 || (d === 1 && (n === 3 || n === 4)) ? -4 : d === 4 ? 10 : 16],
    left: [X(lx), Y(ly), d === 1 && n === 1 ? -4 : d >= 3 ? 10 : 16],
  };
  if (n === 7 && d === 3) {
    points.right = [X(229),Y(476),-4];
    points.left = [X(303),Y(508),10];
  }
  if (rider) {
    points.saddle = [X(seatX),Y(seatY) - 6];
    points.knee = [X(kneeX) + Math.round(kneeShift),Y(kneeY)];
  }
  registerContacts(points, female, d, n);
  if (n >= 20) {
    const a = inclination(d,n,true) * Math.PI / 180;
    const cheek = [0,-5,-8,0,0][d];
    points.eyes = [X(hx) + Math.round(cheek*Math.cos(a)-17*Math.sin(a)),
      Y(hy) + Math.round(cheek*Math.sin(a)+17*Math.cos(a))];
    if (n === 26 || n === 25) points.right[2] = -4;
    if (n === 32 || n === 34) points.back[2] = n === 32 ? 12 : -12;
    if (n === 22 && (d === 2 || d === 3)) {
      points.right[2] = -4;
      points.left[2] = 16;
    }
  }
  points.bow = rider ? points.right : points.left;
  for (const part of ['right', 'left', 'back']) {
    const [x, y] = points[part];
    if (n >= 20) fitContact(sprite,left,top,points[part]);
    checkContact(sprite, points[part][0] - left, points[part][1] - top, [file,d,n,part,x,y].join('/'));
  }
  const cy = prone ? top + Math.round(sprite.height * 0.56) : foot;
  return { sprite, left, top, rect: { d, pose: n, cx: W / 2, cy, points } };
}

// Pack tightly around the same physical rectangle for the body, the four
// dyed masks and the widest race-specific ear/wing silhouette. The feet can
// lie outside the trimmed crop. Keep a transparent gutter at every edge.
function packDrawing(row, shelf) {
  const { rect, sprite, left, top } = row;
  const { head, back } = rect.points;
  const wing = wingBox(rect);
  const x = Math.min(left, head[0]-23, wing.x)-2;
  const y = Math.min(top, head[1]-16, wing.y)-2;
  const w = Math.max(left+sprite.width, head[0]+23, wing.x+wing.w)-x+2;
  const h = Math.max(top+sprite.height, head[1]+24, wing.y+wing.h)-y+2;
  if (shelf.x + w > width) { shelf.y = shelf.bottom; shelf.x = 0; }
  Object.assign(rect, { x: shelf.x, y: shelf.y, w, h, cx: rect.cx - x, cy: rect.cy - y });
  row.top -= y;
  row.left -= x;
  for (const point of new Set(Object.values(rect.points))) {
    point[0] -= x;
    point[1] -= y;
  }
  shelf.x += w;
  shelf.bottom = Math.max(shelf.bottom, shelf.y + h);
  assert(shelf.bottom <= height, 'Wardrobe page overflow ' + [back, shelf.bottom]);
}

function wingBox({ d, pose: n, points: { back } }) {
  const spread = n === 24 || n >= 35 && n !== 37;
  const w = (spread ? [163,134,85,134,163] : [82,69,55,69,82])[d];
  const h = n === 35 ? 113 : n === 36 ? 68 : n === 32 || n === 34 ? 38 : 88;
  const dy = n === 35 ? 53 : n === 36 ? 7 : n === 24 ? 30 : n === 32 || n === 34 ? 12 : 9;
  return { w, h, x: back[0] - Math.round(w / 2) + [0,18,24,16,0][d], y: back[1]-dy, spread };
}

async function sheets(female, store) {
  if (actors.has(female)) return actors.get(female);
  // Pair the four dye masks on two pages to stay within the WebGL limit.
  const clothes = [canvas(width, height * 2), canvas(width, height * 2)];
  const drawings = [];
  for (const d of dirs) {
    drawings[d] = [];
    for (let n = 0; n < 38; n++) drawings[d].push(await pose(female, d, n));
  }
  const shelf = { x: 0, y: 0, bottom: 0 };
  const ordered = drawings.flat().sort((a,b) => b.sprite.height - a.sprite.height);
  for (const row of ordered) {
    packDrawing(row, shelf);
    const { sprite, rect, left, top } = row;
    const { head, belt, right, left: off } = rect.points;
    const p = sprite.data;
    for (let y = 0; y < sprite.height; y++) for (let x = 0; x < sprite.width; x++) {
      const i = (y * sprite.width + x) * 4;
      if (p[i + 3] < 12) continue;
      const X = x + left, Y = y + top;
      const r = p[i], g = p[i + 1], b = p[i + 2];
      const glove = Math.hypot(X - right[0], Y - right[1]) < 9 || Math.hypot(X - off[0], Y - off[1]) < 9;
      const warm = r > g * 1.075 && r > b * 1.12 && r > 47;
      // In the action sheets the purple trousers have slightly more red
      // than blue. Keep their highlights and shadows on the same dye plate.
      const down = rect.pose === 32 || rect.pose === 34;
      const lower = down || Y > belt[1] - 4;
      const shoe = (down ? Math.abs(X - belt[0]) > 41 : Y > belt[1] + 30) && r > g && r > b * 1.31 && !glove;
      const shirt = g >= r && g >= b * 0.84 && b > r;
      const pants = lower && b > g && b * 1.31 >= r && g < r;
      const stripe = glove && warm && !pants ? 3 : shoe ? 1 : pants ? 0 : shirt ? 2 : -1;
      if (stripe >= 0) p.copy(clothes[stripe >> 1].data,
        4 * (((stripe % 2) * height + rect.y + Y) * width + rect.x + X), i, i + 4);
      if (!pants && warm && (glove || !shoe && (Y < head[1] + 33 || Math.abs(X - belt[0]) > 15 || r > 145))) neutral(p, i);
    }
  }
  masks.set(female, await Promise.all(clothes.map(image => atlas(image, 'clothes', store))));
  actors.set(female, drawings);
  return drawings;
}

async function actorSheet(drawings, wearer, store) {
  const base = canvas(width, height);
  for (const d of dirs) for (const { sprite, top, left, rect } of drawings[d]) {
    const { head } = rect.points;
    if (wearer >= 666) {
      const { w,h,x,y,spread } = wingBox(rect);
      const wings = await resize(await piece(spread ? 'wings' : 'folded'), w, h);
      stamp(base, wings, rect.x + x, rect.y + y);
    }
    if (wearer >= 605) {
      for (const s of (d === 1 || d === 2 ? [1] : d === 3 ? [-1] : [-1, 1])) {
        const ear = await resize(half(await piece('ears'), s > 0), 15, 16);
        stamp(base, ear, rect.x + head[0] + (s > 0 ? 7 : -22), rect.y + head[1] + 5, (x, y, p, i) => {
          neutral(p, i);
          return true;
        });
      }
    }
    stamp(base, sprite, rect.x + left, rect.y + top);
  }
  return atlas(base, 'figure', store);
}

// A small padded texture page holds the interchangeable pieces. Pivots
// live in each crop's own pixels, including negative offsets for chin hair.
function page() {
  const image = canvas(1536, 1536);
  let x = 2, y = 2, next = 0;
  return { image, place(src, cx, cy, z) {
    const { width: w, height: h } = src;
    if (x + w + 2 > image.width) { x = 2; y = next; }
    stamp(image, src, x, y);
    const rect = { x, y, w, h, cx: Math.round(cx), cy: Math.round(cy), z };
    next = Math.max(next, y + h + 4);
    x += w + 4;
    return rect;
  } };
}

const headwear = {
  helm: [36, 32, 4], fullHelm: [35, 40, 6], wizard: [59, 39, 27], hat: [55, 39, 27],
  crown: [32, 17, 6], beard: [22, 16, -18], bandana: [36, 24, 4],
  hairShort: [33, 28, 2], hairPart: [30, 27, 2], hairBob: [33, 31, 2], hairSpike: [32, 30, 5],
  hairWaves: [39, 46, 2], hairPony: [40, 52, 8, -5], hairBraid: [33, 54, 2, 2],
  hairBuns: [40, 34, 7], hairCurls: [40, 33, 6], hairKnot: [32, 34, 10], horns: [42, 33, 8],
};
const torso = {
  plate: [56, 55, 3], leather: [47, 55, 3], tunic: [51, 67, 3], tabard: [52, 68, 3],
  robe: [71, 133, 3], coat: [59, 128, 3], apron: [43, 95, 0],
};
const waist = { skirt: [63, 91, 4], belt: [37, 10, 5], sash: [39, 31, 4] };
const stripes = { pants: 0, plateLegs: 0, leatherLegs: 0, shorts: 0, boots: 1, sandals: 1, shoes: 1,
  shirt: 2, blouse: 2, sleeves: 2, gloves: 3 };

async function wearable(pack, name) {
  if (name === 'cape') return { attach: 'back', clips: await cloaks(pack) };
  const hat = headwear[name], fit = hat ?? torso[name] ?? waist[name];
  const [width, height, pivot, offset = 0] = fit;
  const src = await piece(name);
  const attach = hat ? 'head' : torso[name] ? 'chest' : 'belt';
  const z = hat ? (name === 'crown' ? 23 : 21) : waist[name] ? 8 : 6;
  const frames = {}, seated = {};
  for (const d of dirs) {
    const w = Math.round(width * (hat ? 1 : [1, 0.88, 0.67, 0.88, 1][d]));
    const image = await resize(src, w, height);
    const p = image.data;
    const profile = d === 1 || d === 2;
    const shift = profile ? (d === 2 ? 6 : 3) : 0;
    const inset = name === 'beard' ? -shift : name.startsWith('hair') ? shift : 0;
    for (let y = 0; y < height; y++) for (let x = 0; x < w; x++) {
      const i = 4 * (y * w + x), dx = x - w / 2;
      if (hat) {
        const eye = y - pivot;
        if ((name === 'helm' && eye > 11 && Math.abs(dx + shift) < 9)
          || (name === 'beard' && d >= 3)
          || (name.startsWith('hair') && profile && dx < -2 && eye > 10 && eye < 26)) p[i + 3] = 0;
      } else {
        // Leave the sides of outer garments open where the forearms move.
        if (torso[name] && y > 14 && y < 62 && Math.abs(dx) > [17, 15, 10, 15, 17][d] + Math.max(0, y - 51) / 2) p[i + 3] = 0;
        if (d >= 3 && torso[name] && Math.abs(dx) < 2 && y < 20) p[i + 3] = 0;
      }
    }
    frames[d] = [pack.place(image, w / 2 + offset - inset, pivot, z)];
    if (!hat) {
      // Gather the long skirts at the thigh, leaving the mount and boots visible.
      const hem = waist[name] ? 27 : 68;
      seated[d] = height <= hem ? frames[d][0] : { ...frames[d][0], h: hem };
    }
  }
  const dynamic = (g, poses) => (!hat && mounted(g)) || poses.some(n => n >= (hat ? 25 : 20) && n <= 34);
  return { attach, clips: track(dynamic, (d,n,g) => {
    const turnBody = inclination(d,n,!!hat);
    if (hat) return turnBody ? { ...frames[d][0], turn: turnBody } : frames[d][0];
    if (n >= 30 && n <= 34) {
      const prone = n === 32 || n === 34;
      return { ...seated[d], turn: turnBody, sy: prone ? [0.49,0.72,0.9,0.72,0.49][d] : 0.79 };
    }
    if (!mounted(g)) {
      if (name === 'skirt' && n >= 20 && n <= 23) {
        return { ...frames[d][0], turn: [0,-15,-24,-14,0][d], sy: 0.79 };
      }
      if (!turnBody || waist[name]) return frames[d][0];
      return { ...frames[d][0], turn: turnBody, sy: n === 25 || n === 29 ? 0.88 : 1 };
    }
    const lean = n === 16 || n === 19;
    const turn = waist[name] ? 0 : [0,lean ? -11 : -4,lean ? -18 : -7,lean ? -17 : -8,0][d];
    return { ...seated[d], turn, sy: lean && !waist[name] ? 0.85 : 1 };
  }) };
}

// Use separate hand labels when a prop is legal in both slots. Do not
// collapse rules that happen to use identical items, but different grips.
const poleaxes = new Set([0x0f4d,0x0f4e,0x143e,0x143f,0x255b,0x26ba,0x26c4,0x48b4,0x48b5,0x48c4,0x48c5]);

async function equipment(items, store, builds) {
  const pack = page(), parts = {}, slots = {}, layouts = {};
  const ignore = [8, 9, 10, 14, 15, 18];
  for (const [layer, choices] of items) {
    if (ignore.includes(layer)) continue;
    const groups = new Map();
    for (const [id, shape] of choices) {
      const name = layer === 2 && shape === 'axe' && poleaxes.has(id) ? 'poleaxe' : shape;
      if (!groups.has(name)) groups.set(name, []);
      groups.get(name).push(id);
    }
    const rules = slots[layer] = [];
    for (const [name, ids] of groups) {
      const label = name.toLowerCase() + (layer === 2 ? '-off' : '');
      const hide = layer === 6 && name !== 'crown' ? (name === 'fullHelm' ? [11, 16] : [11])
        : layer === 22 && name !== 'apron' ? [5, 13, 17, 19, 23]
        : layer === 17 && torso[name] ? [5, 13] : layer === 13 ? [5] : [];
      rules.push({ part: label, items: ids, ...(hide.length && { hide }) });
      if (parts[label]) continue;
      if (stripes[name] !== undefined) {
        const stripe = stripes[name];
        parts[label] = { layout: 'body', atlas: stripe >= 2 ? 3 : 1, dy: (stripe % 2) * height, z: stripe === 3 ? 15 : stripe + 1, mix: stripe === 1 ? 0.64 : 0.88 };
      } else {
        const { attach, clips } = grip[name] ? await held(pack, name, layer === 2) : await wearable(pack, name);
        layouts[label] = clips;
        parts[label] = { layout: label, atlas: 2, attach, mix: name.startsWith('hair') ? 0.98 : 0.83 };
      }
    }
  }
  const archery = new Map();
  for (const [female, drawings] of builds) archery.set(female, await archeryFrames(pack,drawings));
  return { archery, gear: await atlas(pack.image, 'gear', store), pixels: pack.image, parts, layouts,
    looks: [{ body: 'base', slots, ignore, optional: Object.keys(slots).map(Number) }] };
}

// A registered grip alone does not ensure the blade misses the face.
// Measure the actual opaque equipment pixels against the eye area in the
// local crop. Pick the smallest clear rotation, or keep the item behind
// the actor when the hand itself is beside the temple (e.g. a salute).
function clearFaces(body, parts, layouts, pixels, archery) {
  function project(row, frame, attach) {
    const [px,py,z] = frame.points[attach];
    if (frame.d > 2 || (row.z ?? z) < 0) return row;
    const { head, eyes = [head[0]-[0,5,8][frame.d], head[1]+17] } = frame.points;
    const tx = eyes[0]-px, ty = eyes[1]-py;
    function clear(turn) {
      const r = turn * Math.PI / 180, c = Math.cos(r), s = Math.sin(r);
      for (let j = -7; j <= 7; j++) for (let i = -7; i <= 7; i++) {
        if (i*i+j*j > 49) continue;
        const u = Math.floor(row.cx + ((tx+i)*c + (ty+j)*s) / (row.sx ?? 1));
        const v = Math.floor(row.cy + ((ty+j)*c - (tx+i)*s) / (row.sy ?? 1));
        if (u < 0 || v < 0 || u >= row.w || v >= row.h) continue;
        if (pixels.data[((row.y+v) * pixels.width + row.x+u)*4+3] >= 128) return false;
      }
      return true;
    }
    const turn = row.turn ?? 0;
    if (clear(turn)) return row;
    // A drawn bow has a second constraint at the string hand. A rotation
    // around the grip alone would detach the string, so use depth instead.
    if (attach === 'bow' && (frame.pose === 14 || frame.pose === 18)) return { ...row, z: -5 };
    for (let k = 3; k <= 51; k += 3) for (const step of [k,-k]) {
      const next = ((turn + step + 540) % 360) - 180;
      if (clear(next)) return { ...row, turn: next };
    }
    return { ...row, z: -5 };
  }
  const fitted = { ...layouts };
  for (const { attach, layout } of Object.values(parts)) {
    if (!['left','right','bow','back'].includes(attach)) continue;
    const clips = layouts[layout];
    const output = fitted[layout] = { ...clips };
    for (const [g, banks] of Object.entries(body)) {
      const source = clips[g] ?? clips['*'];
      for (const d of dirs) {
        const rows = source[d], frames = banks[d];
        let changed = false;
        const adjusted = frames.map((frame, k) => {
          const row = rows[Math.floor(k * rows.length / frames.length)];
          const aiming = attach === 'bow' && (frame.pose === 14 || frame.pose === 18);
          const cross = +g === 19 || +g === 28 || +g === 68;
          const ready = aiming ? archery(frame.pose,d,cross,k >= (cross ? 3 : 4)) : row;
          const result = project(ready, frame, attach);
          changed ||= result !== row;
          return result;
        });
        if (changed) output[g] = { ...(output[g] ?? source), [d]: adjusted };
      }
    }
  }
  return fitted;
}

export async function wardrobeWorld(items, store) {
  const builds = new Map();
  for (const female of [false,true]) builds.set(female, await sheets(female,store));
  const { gear, archery, pixels, parts, layouts, looks } = await equipment(items, store, builds);
  return async wearer => {
    const female = [401, 606, 667].includes(wearer);
    const drawings = builds.get(female);
    const atlas = await actorSheet(drawings, wearer, store);
    const actions = wearer >= 666 ? { ...cycles, ...flight } : cycles;
    const body = {};
    for (const [group, indices] of Object.entries(actions)) {
      body[group] = facings(d => indices.map((n,k) => {
        const frame = drawings[n === 14 && d === 1 ? 2 : d][n].rect;
        const rise = lift(+group,k,d);
        return rise ? { ...frame, cy: frame.cy + rise } : frame;
      }));
    }
    return {
      format: 'nodeuo.character-world', schemaVersion: 1, wearer, atlases: [atlas, masks.get(female)[0], gear, masks.get(female)[1]],
      parts: { base: { layout: 'body', atlas: 0, dye: 'skin' }, ...parts }, layouts: { body, ...clearFaces(body, parts, layouts, pixels, archery.get(female)) }, looks,
    };
  };
}
