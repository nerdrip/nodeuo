// Compact world pack. One clock drives clothing masks and equipment pivots.
// The same drawings and textures are shared by all outfits of each build.
import assert from 'node:assert/strict';
import sharp from '../../packages/extractor/safe-sharp.js';
import { alignRearThrust, registration } from './originals-wardrobe-anchors.mjs';
import { gaitFrame, prepareGaits } from './originals-wardrobe-gait.mjs';
import { canvas, clip, half, neutral, piece, png, raw, resize, sheet, stamp } from './originals-wardrobe-sheets.mjs';
import { stripes, torso, wearable } from './originals-wardrobe-garments.mjs';
import { weave, limbBank } from './originals-wardrobe-textiles.mjs';

import { archeryFrames } from './originals-wardrobe-archery.mjs';
import { fitContact, gestureRegistration, inclination } from './originals-wardrobe-gestures.mjs';
import { actionRegistration, fitStirrups, isolatedPose, registerContacts } from './originals-wardrobe-actions.mjs';
import { cycles, dirs, facings, flight, grip, handJewelry, held, lift, wristAngle } from './originals-wardrobe-motion.mjs';

const W = 196, foot = 198, width = 3072, height = 2048;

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
  const cel = fresh ? isolatedPose(original, bounds, anchors[2], anchors[3]) : clip(original, bounds, 80);
  const [hx,hy,bx,by,rx,ry,lx,ly,seatX,seatY,kneeX,kneeY] =
    n === 7 && d === 4 ? alignRearThrust(cel, anchors) : anchors;
  const prone = n === 32 || n === 34;
  const fallen = n >= 30 && n < 35;
  const scale = fallen ? (prone ? 0.65 : 0.69) : n >= 20 ? 0.79 : rider ? 0.79 : fresh ? 0.81
    : n < 5 ? (n === 0 ? 180 : n % 2 ? 178 : 181) / cel.height : 0.79;
  let sprite = await resize(cel, undefined, Math.round(cel.height * scale));
  let kneeShift = 0;
  if (rider) {
    ({ sprite, kneeShift } = fitStirrups(sprite, female, d, n, (seatX - cel.left) * scale,
      (seatY - cel.top) * scale, (kneeX - cel.left) * scale));
  }
  const top = foot - sprite.height;
  const left = Math.round(W / 2 - (bx - cel.left) * scale);
  const X = v => Math.round(W / 2 + (v - bx) * scale);
  const Y = v => Math.round(top + (v - cel.top) * scale);
  const neck = n >= 20 ? X(seatX) : X((hx * 2 + bx) / 3);
  const shoulder = n >= 20 ? Y(seatY) : Y(hy + 32);
  const points = {
    head: [X(hx), Y(hy)], back: [neck + (fallen ? 0 : [0,4,3,4,0][d]), shoulder, d < 3 ? -12 : 12],
    chest: [neck, shoulder + (fallen ? 0 : 5)], belt: [X(bx), Y(by)],
    right: [X(rx), Y(ry), d === 2 || d === 3 || (d === 1 && (n === 3 || n === 4)) ? -4 : d === 4 ? 10 : 16],
    left: [X(lx), Y(ly), d === 1 && n === 1 ? -4 : d >= 3 ? 10 : 16],
  };
  if (rider) {
    points.saddle = [X(seatX),Y(seatY) - 6];
    points.knee = [X(kneeX) + Math.round(kneeShift),Y(kneeY)];
  }
  registerContacts(points, d, n);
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
    fitContact(sprite,left,top,points[part]);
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

async function wingArmor(pack, style) {
  const poses = new Map(), frames = {};
  for (const [g, actions] of Object.entries({ ...cycles, ...flight })) {
    frames[g] = {};
    for (const facing of dirs) {
      const rows = frames[g][facing] = [];
      for (const pose of actions) {
        const d = pose === 14 && facing === 1 ? 2 : facing;
        const box = wingBox({ d, pose, points: { back: [0,0] } });
        const key = [d,box.w,box.h,box.y].join('/');
        if (!poses.has(key)) {
          const armor = await resize(await style.sprite(d),box.w+6,box.h+4);
          poses.set(key,pack.place(armor,3-box.x,2-box.y));
        }
        rows.push(poses.get(key));
      }
    }
  }
  return { attach: 'back', clips: frames };
}

async function sheets(female, masks) {
  // Pair the four dye masks on two pages to stay within the WebGL limit.
  const clothes = [canvas(width, height * 2), canvas(width, height * 2)];
  const drawings = [];
  for (const d of dirs) {
    drawings[d] = [];
    for (let n = 0; n < 38; n++) drawings[d].push(await pose(female, d, n));
    await prepareGaits(drawings[d],d);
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
  masks.set(female, clothes);
  return drawings;
}

// Ear roots relative to the crown, measured in the five source views.
// A second x is the far ear. In the deep bow and face-down fall the
// shoulders hide both ears from behind.
function earRoots(d, n, female) {
  if (n < 5) return [female ? [-10,19,10] : [-9,16,9],[7,17],[female ? 1 : 4,17],[-4,17],[-9,17,9]][d];
  if (n < 10) return [[-10,18,10],[9,17],[4,17],[-4,17],[-10,17,10]][d];
  if (n < 20) {
    if (d === 0 && n === 12 && female) return [-13,21,8];
    if (d === 0 && [13,14].includes(n)) return [-11,20,8];
    if (d === 2) return [n === 13 ? 7 : [12,16,19].includes(n) || female && n === 11 ? 5 : 1,19];
    if (d === 3) return [n === 12 ? -9 : n === 19 || female && n === 17 ? 2 : -4,18];
    return [[-10,20,10],[9,20],null,null,[-10,18,10]][d];
  }
  if (n < 24) return [[-7,17,12],[12,17],[5,15],[-3,16],[-6,16,10]][d];
  if (n === 24 || n >= 35) return [[-8,17,9],[10,17],[3,15],[-4,17],[-8,16,8]][d];
  if (n === 25) return [[-9,22,9],[11,16],[female ? 10 : 5,15],[0,17],null][d];
  if (n === 29) return [[-12,16,7],[3,18],[0,17],[female ? -1 : -5,16],[-10,18,9]][d];
  if (n === 30 && female && d === 0) return [-12,19,8];
  if (n === 31) return [[female ? -11 : -9,22,10],[13,19],[11,10],[1,15],null][d];
  if (n === 32) return [[0,-7,21],female ? [20,-5] : [34,-1],[15,0],[6,11],null][d];
  if (n === 33) return [[-8,18,11],[8,17],[0,15],[-14,13],[-11,19,9]][d];
  if (n === 34) return female
    ? [[-8,16,11],[3,17],[-9,9],[-16,8],[-8,13,9]][d]
    : [[0,8,17],[0,13],[-12,3],[-17,3],[-8,12,8]][d];
  return [[-10,18,10],[10,18],[4,16],[-4,17],[-10,17,10]][d];
}

async function stampEars(base, rect, female) {
  const { d, pose: n, points: { head: [hx,hy] } } = rect;
  const roots = earRoots(d,n,female);
  if (!roots) return;
  const tilt = inclination(d,n,true);
  const rear = d === 3 && !tilt;
  const angle = rear ? 22 : tilt;
  const radians = angle * Math.PI / 180, c = Math.cos(radians), s = Math.sin(radians);
  for (let k = 0; k < roots.length; k += 2) {
    const sign = roots.length === 3 ? (k ? 1 : -1) * (angle === 180 ? -1 : 1) : rear ? -1 : 1;
    let ear = await resize(half(await piece('ears'), sign > 0),12,12);
    if (angle) {
      const { data, info } = await sharp(ear.data,raw(ear.width,ear.height))
        .rotate(angle,{ background: '#00000000' }).raw().toBuffer({ resolveWithObject: true });
      ear = { data, width: info.width, height: info.height };
    }
    // Rotate around the ear canal, not the centre of the painted tip.
    const left = Math.round(hx + roots[k] + 4*sign*c + 2*s - ear.width/2);
    const top = Math.round(hy + roots[1] + 4*sign*s - 2*c - ear.height/2);
    // Paint over the round human ear. Composite antialiased edges rather
    // than replacing their alpha, so the cheek and hair stay opaque.
    const p = ear.data, dst = base.data;
    for (let y = 0; y < ear.height; y++) for (let x = 0; x < ear.width; x++) {
      const i = 4*(y*ear.width+x), u = left+x, v = top+y;
      if (p[i+3] < 12 || u < 2 || u >= rect.w-2 || v < 2 || v >= rect.h-2) continue;
      const j = 4*((rect.y+v)*base.width+rect.x+u);
      neutral(p,i);
      const front = p[i+3], back = dst[j+3]*(1-front/255);
      for (let ch = 0; ch < 3; ch++) dst[j+ch] = Math.round((p[i+ch]*front+dst[j+ch]*back)/(front+back));
      dst[j+3] = Math.round(front+back);
    }
  }
}

async function actorSheet(drawings, wearer, female, store) {
  const base = canvas(width, height);
  for (const d of dirs) for (const { sprite, top, left, rect } of drawings[d]) {
    if (wearer >= 666) {
      const { w,h,x,y,spread } = wingBox(rect);
      const wings = await resize(await piece(spread ? 'wings' : 'folded'), w, h);
      stamp(base, wings, rect.x + x, rect.y + y);
    }
    stamp(base, sprite, rect.x + left, rect.y + top);
    if (wearer >= 605) await stampEars(base, rect, female);
  }
  return atlas(base, 'figure', store);
}

// A small padded texture page holds the interchangeable pieces. Pivots
// live in each crop's own pixels, including negative offsets for chin hair.
function page() {
  const image = canvas(3584, 4096);
  const shelves = [];
  let next = 2;
  return { finish() {
    // The enabled item catalogue determines the final number of shelves.
    const height = Math.min(image.height, next);
    return { width: image.width, height, data: image.data.subarray(0,height*image.width*4) };
  }, place(src, cx, cy, z) {
    const { width: w, height: h } = src;
    let shelf = shelves.find(row => row.h >= h && row.x + w + 2 <= image.width);
    if (!shelf) {
      shelf = { x: 2, y: next, h };
      next += h + 4;
      shelves.push(shelf);
      shelves.sort((a,b) => a.h - b.h);
    }
    const { x, y } = shelf;
    stamp(image, src, x, y);
    const rect = { x, y, w, h, cx: Math.round(cx), cy: Math.round(cy), z };
    shelf.x += w + 4;
    return rect;
  } };
}

// Use separate hand labels when a prop is legal in both slots. Do not
// collapse rules that happen to use identical items, but different grips.
const poleaxes = new Set([0x0f4d,0x0f4e,0x143e,0x143f,0x255b,0x26ba,0x26c4,0x48b4,0x48b5,0x48c4,0x48c5]);

async function equipment(items, store, builds) {
  const pack = page(), parts = {}, slots = {}, layouts = {};
  const fitted = new Map(), limbs = new Map(), bows = new Map();
  const ignore = [15];
  for (const [layer, choices] of items) {
    if (ignore.includes(layer)) continue;
    const groups = new Map();
    for (const [id, shape] of choices) {
      const name = layer === 2 && shape === 'axe' && poleaxes.has(id) ? 'poleaxe' : shape;
      if (!groups.has(name)) groups.set(name, []);
      groups.get(name).push(id);
    }
    const rules = slots[layer] = [];
    for (const [choice, ids] of groups) {
      const style = typeof choice === 'string' ? null : choice;
      const name = style?.base ?? choice;
      const label = style?.key ?? name.toLowerCase() + (layer === 2 ? '-off' : '');
      const hide = layer === 6 ? [
        ...((style?.coversHair ?? !['crown','glasses'].includes(name)) ? [11] : []),
        ...((style?.coversBeard ?? name === 'fullHelm') ? [16,18] : [])]
        : layer === 10 && style?.coversBeard ? [16]
        : layer === 22 && !['apron','halfApron','epaulet'].includes(name) ? [13, 17, 19, 23]
        : layer === 17 && torso[name] && !['apron','upperSash','epaulet'].includes(name) ? [13] : [];
      const rule = { part: label, items: ids, ...(hide.length && { hide }) };
      rules.push(rule);
      if (style && ((layer === 22 && !['epaulet','apron','halfApron','tabard'].includes(name))
        || layer === 17 && style.anim === 486
        || layer === 5 && ['shirt','blouse'].includes(name) && style.anim !== 735)) {
        rule.cuffs = 'cuff-' + label;
        limbs.set(rule.cuffs, { ...style, key: rule.cuffs, base: 'sleeves', cuff: layer === 22 ? 0.53 : 0.9 });
      }
      if (parts[label]) continue;
      if (layer === 20 && [1056,1058].includes(style?.anim)) {
        const { attach, clips } = await wingArmor(pack, style);
        layouts[label] = clips;
        parts[label] = { layout: label, atlas: 1, attach, mix: 0.79 };
      } else if (style && stripes[name] !== undefined) {
        limbs.set(label, style);
      } else if (style && (name === 'cape' || torso[name] || name === 'skirt')) {
        fitted.set(label, style);
      } else {
        if (name === 'bow' || name === 'crossbow') bows.set(label,style);
        const { attach, clips } = grip[name] ? await held(pack, name, layer === 2, style)
          : name === 'ring' || name === 'bracelet' ? await handJewelry(pack, name, style)
          : await wearable(pack, name, builds, style);
        layouts[label] = clips;
        parts[label] = { layout: label, atlas: 1, attach, mix: name.startsWith('hair') ? 0.98 : 0.83 };
      }
    }
  }
  const archery = new Map();
  for (const [female, drawings] of builds) {
    const shots = new Map(), styles = new Map();
    for (const [label,style] of bows) {
      const key = style?.id;
      if (!styles.has(key)) styles.set(key,await archeryFrames(pack,drawings,style));
      shots.set(label,{ sample:styles.get(key), cross:style ? style.base === 'crossbow' : undefined });
    }
    archery.set(female,shots);
  }
  const pixels = pack.finish();
  return { archery, gear: await atlas(pixels, 'gear', store), pixels, parts, layouts, fitted, limbs,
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
    const clips = layouts[layout], shot = archery.get(layout);
    const output = fitted[layout] = { ...clips };
    for (const [g, banks] of Object.entries(body)) {
      const source = clips[g] ?? clips['*'];
      for (const d of dirs) {
        const rows = source[d], frames = banks[d];
        let changed = false;
        const adjusted = frames.map((frame, k) => {
          const row = rows[Math.floor(k * rows.length / frames.length)];
          const aiming = attach === 'bow' && (frame.pose === 14 || frame.pose === 18);
          const cross = shot?.cross ?? (layout.startsWith('crossbow') || [19,28,68].includes(+g));
          const ready = aiming ? shot.sample(frame.pose,d,cross,k >= (cross ? 3 : 4))
            : layout === 'bracelet' || layout.startsWith('w14a') ? { ...row, turn: wristAngle(frame) } : row;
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

// A stationary crop is already covered by the wildcard in the client.
// Retain the explicitly timed actions only where a phase actually differs.
function compact(layouts) {
  const out = {};
  for (const [name, clips] of Object.entries(layouts)) {
    if (!clips['*']) {
      out[name] = clips;
      continue;
    }
    const idle = JSON.stringify(clips['*']);
    out[name] = Object.fromEntries(Object.entries(clips).filter(([g,bank]) => g === '*' || JSON.stringify(bank) !== idle));
  }
  return out;
}

// A weapon repeats the same handful of grip transforms across thousands
// of ticks. Intern the crop and transform together, within its own track.
function internFrames(parts, layouts) {
  for (const [name,part] of Object.entries(parts)) {
    if (!/^h[12]-/.test(name)) continue;
    const dict = new Map(), frames = [];
    const keyOf = row => {
      const key = JSON.stringify(row);
      if (!dict.has(key)) dict.set(key, frames.push(row) - 1);
      return dict.get(key);
    };
    parts[name] = { ...part, frames };
    layouts[name] = Object.fromEntries(Object.entries(layouts[name]).map(([action,bank]) =>
      [action, facings(d => bank[d].map(keyOf))]));
  }
}

export async function wardrobeWorld(items, store) {
  const builds = new Map(), masks = new Map();
  for (const female of [false,true]) builds.set(female, await sheets(female,masks));
  const { gear, archery, pixels, parts, layouts, looks, fitted, limbs } = await equipment(items, store, builds);
  const fabrics = await weave(fitted, builds, store);
  const banks = new Map();
  for (const [female, drawings] of builds) {
    banks.set(female, await limbBank(limbs, drawings, masks.get(female), 2 + fabrics.atlases.length, store));
    masks.delete(female);
  }
  return async wearer => {
    const female = [401, 606, 667].includes(wearer);
    const drawings = builds.get(female);
    const atlas = await actorSheet(drawings, wearer, female, store);
    const actions = wearer >= 666 ? { ...cycles, ...flight } : cycles;
    const body = {};
    for (const [group, indices] of Object.entries(actions)) {
      body[group] = facings(d => indices.map((n,k) => {
        const frame = gaitFrame(drawings[d],+group,k) ?? drawings[n === 14 && d === 1 ? 2 : d][n].rect;
        const rise = lift(+group,k,d);
        return rise ? { ...frame, cy: frame.cy + rise } : frame;
      }));
    }
    const bank = banks.get(female);
    const tracks = { ...parts };
    const equipmentLayouts = compact(clearFaces(body, parts, layouts, pixels, archery.get(female)));
    internFrames(tracks, equipmentLayouts);
    return {
      format: 'nodeuo.character-world', schemaVersion: 1, wearer, atlases: [atlas, gear, ...fabrics.atlases, ...bank.atlases],
      parts: { base: { layout: 'body', atlas: 0, dye: 'skin' }, ...tracks, ...fabrics.parts, ...bank.parts },
      layouts: { body, ...equipmentLayouts, ...fabrics.layouts, ...bank.layouts }, looks,
    };
  };
}
