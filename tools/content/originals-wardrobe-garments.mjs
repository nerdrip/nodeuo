// Clothing is registered against the shared body crops. All eye lines,
// wrists and arm openings are measured in physical atlas coordinates.
import { gaitDrawing } from './originals-wardrobe-gait.mjs';
import { inclination } from './originals-wardrobe-gestures.mjs';
import { cloaks, dirs, mounted, track } from './originals-wardrobe-motion.mjs';
import { canvas, facingPiece, half, piece, resize, stamp } from './originals-wardrobe-sheets.mjs';

const headwear = {
  helm: [36, 32, 4], fullHelm: [35, 40, 6], wizard: [59, 39, 27], hat: [55, 39, 27],
  crown: [32, 17, 6], bandana: [36, 24, 4], cap: [40, 35, 24], hood: [42, 44, 5], leatherCap: [34, 34, 5],
  beard: [22, 16, -18], moustache: [17, 6, -19], goatee: [18, 15, -19], longBeard: [23, 31, -18],
  jawHorns: [29, 15, -17], glasses: [24, 9, -12],
  hairShort: [33, 28, 2], hairPart: [30, 27, 2], hairBob: [33, 31, 6], hairSpike: [32, 30, 5],
  hairWaves: [39, 46, 2], hairPony: [40, 52, 8, -5], hairBraid: [33, 54, 2, 2],
  hairBuns: [40, 34, 7], hairCurls: [40, 33, 6], hairKnot: [32, 34, 10], horns: [42, 33, 8],
};
export const torso = {
  upperSash: [46, 56, 1], epaulet: [64, 26, 1],
  plate: [56, 55, 3], leather: [47, 55, 3], tunic: [51, 67, 3], tabard: [52, 68, 3],
  robe: [71, 133, 3], coat: [59, 128, 3], apron: [43, 95, 0], dress: [75, 135, 3], shortDress: [72, 98, 3],
};
const waist = {
  skirt: [63, 91, 4], belt: [37, 10, 5], sash: [39, 31, 4], pouchBelt: [41, 20, 6], halfApron: [48, 47, 3],
};
const face = new Set(['beard','goatee','longBeard','moustache','jawHorns','glasses']);
export const stripes = { pants: 0, plateLegs: 0, leatherLegs: 0, shorts: 0, boots: 1, sandals: 1, shoes: 1,
  shirt: 2, blouse: 2, sleeves: 2, gloves: 3 };

// Elbow centres relative to the collar in the left-facing drawings.
// The near arm crosses the chest on this side, especially when aiming.
// Walking and running provide both joints directly from the stride.
const profileElbow = [
  [5,32],[17,30],[12,31],[-16,26],[-3,32],[-3,28],[19,27],[26,15],[23,19],[1,27],
  [25,22],[22,31],[37,17],[20,26],[-26,8],[0,36],[-10,24],[13,33],[14,34],[15,26],
  [2,27],[25,19],[23,19],[21,26],[4,32],[25,20],[6,33],[-3,28],[-24,9],[3,29],
];

function armPaths(drawings, d, n, g, k, atWaist) {
  if (d === 4) return [];
  const stride = gaitDrawing(drawings[d], g, k);
  const { chest, belt, left, right } = (stride ?? drawings[d][n]).rect.points;
  const origin = atWaist ? belt : chest;
  const relative = ([x,y]) => [x-origin[0],y-origin[1]];
  const joint = ([x,y]) => relative([x+belt[0],y+belt[1]]);
  if (stride) {
    const arms = [[...stride.nearArm.map(joint),relative(left)]];
    if (d === 0) arms.push([...stride.otherArm.map(joint),relative(right)]);
    return arms;
  }
  const shoulder = ([x,y]) => relative([x+chest[0],y+chest[1]]);
  if (n === 13 && d < 3) return [[shoulder([-23,13]),shoulder([-24,16]),relative(right)]];
  if (n === 0 && d === 0) return [[shoulder([20,13]),shoulder([23,34]),relative(left)],
    [shoulder([-20,13]),shoulder([-23,34]),relative(right)]];
  if (n === 0 && d === 1) return [[shoulder([15,11]),shoulder([16,34]),relative(left)]];
  if (n === 0 && d === 3) return [[shoulder([-15,11]),shoulder([-16,34]),relative(left)]];
  if (d === 2) return [[shoulder([4,10]), shoulder(profileElbow[n] ?? profileElbow[0]),
    n < 30 ? relative(left) : shoulder([-1,64])]];
  return [];
}

// The neutral shirt is already painted into the body. Project its ink
// onto outer garments using their fabric palette and actual dye slot.
// Only sample shirt ink. Let the standing garment fit the broader of
// the two shoulders. For action poses require both silhouettes to agree
// so that neither build gets cloth projected onto a moving hand.
const fabrics = { dress: [121,41,45], shortDress: [29,80,74], robe: [91,59,96], coat: [56,64,110] };
export function shirtLight({ sprite, rect, left, top }, x, y) {
  const [u,v] = rect.points.chest;
  const sx = Math.floor(x)+u-left, sy = Math.floor(y)+v-top;
  if (sx < 0 || sx >= sprite.width || sy < 0 || sy >= sprite.height) return 0;
  const i = 4*(sy*sprite.width+sx), p = sprite.data;
  const r = p[i], g = p[i+1], b = p[i+2];
  return p[i+3] >= 100 && g > r && g >= b*0.84 && b > r ? g : 0;
}

// Cut only the areas where the near sleeve or forearm passes in front
// of the garment. Work in body space so a leaning torso still fits.
function exposeArms(image, { cx, cy, turn = 0, sx = 1, sy = 1 }, arms, fabric, poses, runningRobe) {
  const data = Buffer.from(image.data);
  const angle = turn * Math.PI / 180, co = Math.cos(angle), si = Math.sin(angle);
  function distance(x,y,[u,v],[p,q]) {
    const dx = p-u, dy = q-v;
    const t = Math.max(0, Math.min(1, ((x-u)*dx + (y-v)*dy) / (dx*dx + dy*dy || 1)));
    return Math.hypot(x-u-t*dx, y-v-t*dy);
  }
  for (let y = 0; y < image.height; y++) for (let x = 0; x < image.width; x++) {
    const i = 4 * (y*image.width+x)+3;
    if (!data[i] && !fabric) continue;
    const u = (x-cx+0.5)*sx, v = (y-cy+0.5)*sy;
    const px = u*co-v*si, py = v*co+u*si;
    for (const [a,b,c] of arms) {
      const edge = Math.min(distance(px,py,a,b)-8.5, distance(px,py,b,c)-6.5);
      if (edge < 1) data[i] *= Math.max(0,edge);
    }
    // At a run the profile belt sits behind the standing robe's waist.
    // Continue its shaded back seam from collar to hip in garment space.
    // The upper sleeve is a separate layer. Leave the forearm in front.
    if (runningRobe && data[i] < 128 && v >= 0 && v < 68) {
      const [,joint,hand] = arms[0];
      const edge = 10 + 9*Math.min(1,v/27,(68-v)/22);
      if (u >= -11 && u <= edge && distance(px,py,joint,hand) > 4.7) {
        const source = 4*(y*image.width + Math.floor(cx+u*0.23));
        const shade = u > edge-2 ? 0.6 : 0.87;
        for (let c = 0; c < 3; c++) data[i-3+c] = image.data[source+c]*shade;
        data[i] = 255;
      }
    }
    if (fabric && data[i] < 128 && y < 62) {
      const a = shirtLight(poses[0],px,py), b = shirtLight(poses[1],px,py);
      const light = a && b ? (a+b)/2 : poses[0].rect.pose === 0 ? a || b : 0;
      if (!light) continue;
      for (let c = 0; c < 3; c++) data[i-3+c] = Math.min(255, fabric[c]*light/72);
      data[i] = 255;
    }
  }
  return { ...image, data };
}

// Keep the arrows above the shoulder. The back point supplies the same
// front/back sorting as the cloak, including when falling off a mount.
async function quiver(pack, style) {
  const frames = [];
  for (const d of dirs) {
    const image = await resize(await (style?.sprite(d) ?? facingPiece('quiver', d)), 25, 68);
    frames.push(pack.place(image, [25,3,2,9,13][d], 20));
  }
  return { attach: 'back', clips: track(() => true, (d,n) => {
    if (n === 14 && d === 1) d = 2;
    return { ...frames[d], turn: [-23,11,-9,-15,-24][d] + inclination(d,n) };
  }) };
}

async function travelPack(pack,style) {
  const frames = [];
  for (const d of dirs) {
    const image = await resize(await style.sprite(d),[50,32,24,44,48][d],54);
    frames.push(pack.place(image,[25,6,0,14,24][d],13));
  }
  return { attach:'back', clips:track(() => true, (d,n) => ({
    ...frames[n === 14 && d === 1 ? 2 : d], turn:inclination(d,n),
  })) };
}

async function trinket(pack, name, style) {
  const earring = name === 'earring';
  const mask = style?.kind === 'mempo', gorget = style?.kind === 'gorget';
  const src = await (style?.sprite(0) ?? piece(name === 'talisman' ? 'orb' : name));
  const gem = earring && await resize(style ? src : half(src,true), 5, 9);
  const frames = [];
  for (const d of dirs) {
    if (earring) {
      const pair = canvas(28,9);
      if (d === 0 || d === 4) stamp(pair, gem, 0, 0);
      stamp(pair, gem, [23,21,17,5,23][d], 0);
      frames.push(pack.place(pair, 13, -17, 19));
    } else if (mask || gorget) {
      const width = (mask ? [21,18,12,16,19] : [28,25,18,25,28])[d];
      const collar = await resize(src, width, mask ? 14 : 16);
      const dx = (mask ? [0,5,9,0,0] : [0,1,2,-1,0])[d];
      frames.push(pack.place(collar, width/2+dx, mask ? -21 : 8, mask ? d < 3 ? 22 : -1 : 10));
    } else if (name === 'talisman') {
      const charm = await resize(src, [9,8,5,8,9][d], 10);
      frames.push(pack.place(charm, charm.width/2+[0,4,10,0,0][d], -10, d < 3 ? 10 : -1));
    } else {
      const necklace = await resize(src, [21,18,8,18,21][d], 18);
      frames.push(pack.place(necklace, necklace.width/2+[0,4,10,0,0][d], 3, d < 3 ? 9 : -1));
    }
  }
  const head = earring || mask;
  return { attach: head ? 'head' : 'chest', clips: track((g, ns) => ns.some(n => n >= 14),
    (d,n) => ({ ...frames[n === 14 && d === 1 ? 2 : d], turn: inclination(d,n,head) })) };
}

// The profile illustrations have an empty dark armhole. Reveal the
// shirt there as well as the actual moving arm projected over it.
const armholes = {
  leather: [0.66,0.27,0.26,0.14], plate: [0.74,0.26,0.22,0.12], tunic: [0.66,0.26,0.24,0.12],
  tabard: [0.6,0.26,0.26,0.125], robe: [0.56,0.21,0.155,0.10], coat: [0.57,0.21,0.17,0.10],
  dress: [0.54,0.12,0.07,0.07], shortDress: [0.56,0.15,0.09,0.08],
};

// The bib and tool pockets are on the front only. On the 95 px back
// drawing the shoulder straps cross between the buckles and the waist.
// Preserve the full belt and taper two loose ties below the knot.
function apronOpacity(d, x, y, w) {
  const u = x + 0.5 - w / 2;
  const edge = gap => Math.max(0, Math.min(1, 0.5 + gap));
  if (d < 2 || (y >= 41 && y <= 46)) return 1;
  if (d === 2) return edge(6 - y * 0.08 - u);
  if (y <= 16) return edge(Math.abs(u) - 6);
  if (y < 41) {
    const gap = Math.abs(u - (d === 3 ? 1 : 0));
    const strap = 0.24 * w - (y - 17) * 0.021 * w;
    return edge(2.4 - Math.abs(gap - Math.abs(strap)));
  }
  const seam = u - (d === 3 ? 2 : 0);
  if (y > 57 + seam * 0.48) return 0;
  return edge(2 - Math.abs(Math.abs(seam) - (y - 46) * 0.4));
}

export async function wearable(pack, name, builds, style) {
  if (name === 'cape') return { attach: 'back', clips: await cloaks(pack) };
  if (name === 'quiver') return quiver(pack, style);
  if (name === 'travelPack') return travelPack(pack, style);
  if (name === 'neck' || name === 'earring' || name === 'talisman') return trinket(pack, name, style);
  const hat = headwear[name], fit = hat ?? torso[name] ?? waist[name];
  const drawings = builds.get(false);
  const [width, height, pivot, offset = 0] = style?.world ?? fit;
  const attach = hat ? 'head' : torso[name] ? 'chest' : 'belt';
  const z = hat ? (name === 'crown' || name === 'glasses' ? 23 : 21) : waist[name] ? 8
    : name === 'epaulet' || name === 'upperSash' || name === 'apron' ? 9 : 6;
  const frames = {}, seated = {}, sources = {}, windows = new Map();
  const hair = name.startsWith('hair');
  for (const d of dirs) {
    const profile = d === 2 || d === 1 && hair;
    const src = style ? await style.sprite(d) : name === 'tunic' && d < 2
      ? await piece('linenTunic') : await facingPiece(name, profile ? 2 : d);
    const w = Math.round(width * (hat ? (profile && face.has(name) ? 0.6 : 1)
      : [1, 0.88, 0.67, 0.88, 1][d]));
    const single = d === 2 && ((name === 'jawHorns' && !style?.hair) || name === 'glasses');
    const image = sources[d] = await resize(single ? half(src,true) : src, w, height);
    const p = image.data;
    const shift = [0, 4, 8, 0, 0][d];
    const open = name === 'helm' || name === 'hood' || name === 'leatherCap';
    const inset = face.has(name) ? -shift : hair ? (profile && name === 'hairPony' ? 9 : [0,4,4,2,0][d])
      : open && d === 2 ? 3 : 0;
    for (let y = 0; y < height; y++) for (let x = 0; x < w; x++) {
      const i = 4 * (y * w + x), dx = x - w / 2;
      if (hat) {
        const eye = y - pivot;
        if ((hair || open) && d < 3) {
          // Preserve the eye line and temple without cutting square
          // chunks from the front lock or the end of a braid.
          const gap = Math.hypot((dx+inset+[0,7,9][d]) / (open ? [9,8,7] : [8,7,5])[d], (eye-18) / (open ? 11 : 8));
          if (gap < 1) p[i + 3] *= Math.max(0, (gap-0.8)*5);
        }
        if ((!style && name === 'helm' && d < 2 && eye > 11 && Math.abs(dx + shift) < 9)
          || (face.has(name) && d >= 3)) p[i + 3] = 0;
      } else {
        if (d === 2 && armholes[name]) {
          const [u,v,rx,ry] = armholes[name];
          if (Math.hypot((x/w-u)/rx, (y/height-v)/ry) < 1) p[i + 3] = 0;
        }
        // Leave the sides of outer garments open where the forearms move.
        if (torso[name] && name !== 'epaulet' && !profile && y > 14 && y < 62 && Math.abs(dx) > [17, 15, 0, 15, 17][d] + Math.max(0, y - 51) / 2) p[i + 3] = 0;
        if (name === 'tunic' && d < 2 && y > 42 && Math.abs(dx) > w * 0.327) p[i + 3] = 0;
        if (name === 'shortDress' && d < 2 && y < 15 && Math.abs(dx) > w*0.28) p[i + 3] = 0;
        if (name === 'halfApron' && d >= 3 && y > 6 && (Math.abs(dx) > 5 || y > 14)) p[i + 3] = 0;
        if (name === 'apron') p[i + 3] *= apronOpacity(d, x, y, w);
        // The source robe has wide stationary sleeves. Keep the centre
        // panel and hem without leaving either cuff beside a moving arm.
        if (name === 'robe' && d < 2 && y >= 61 && y < 90 && Math.abs(dx) > w * (0.25 + (y - 61) * 0.002)) p[i + 3] = 0;
      }
    }
    const [px,py] = style?.pivot?.[d] ?? [0,0];
    const rise = name === 'apron' && d >= 3 ? 5 : 0;
    frames[d] = [pack.place(image, w / 2 + (d < 2 && !profile ? offset : 0) - inset + px, pivot + py + rise, z)];
    if (!hat) {
      // Gather the long skirts at the thigh, leaving the mount and boots visible.
      const hem = waist[name] ? 27 : 68;
      seated[d] = height <= hem ? frames[d][0] : { ...frames[d][0], h: hem };
    }
  }
  const dynamic = (g, poses) => !hat || poses.some(n => n === 14 || n >= 25 && n <= 34);
  function wear(d,n,g) {
    const turnBody = inclination(d,n,!!hat);
    if (hat) {
      const frame = frames[d][0];
      // When the head tips backwards the forehead recedes behind the brim.
      const drop = n === 33 || n === 34 ? 0 : style?.brimDrop?.[d] ?? 0;
      if (!drop && !turnBody) return frame;
      return { ...frame, cy: frame.cy - drop, ...(turnBody && { turn: turnBody }) };
    }
    if (n >= 30 && n <= 34) {
      const prone = n === 32 || n === 34;
      return { ...seated[d], turn: turnBody, sy: prone ? [0.49,0.72,0.9,0.72,0.49][d] : 0.79 };
    }
    if (!mounted(g)) {
      if (n === 14 && height >= 90) {
        const skirt = !!waist[name];
        return { ...frames[d][0], sy: skirt ? 0.79 : 0.88, sx: [1.12,1.19,1.24,1.21,1.15][d],
          turn: [0,-5,-9,-6,0][d] };
      }
      if (name === 'skirt' && n >= 20 && n <= 23) {
        return { ...frames[d][0], turn: [0,-15,-24,-14,0][d], sy: 0.79 };
      }
      if (name === 'apron' && n >= 20 && n <= 23) {
        // The running torso leans further than the freely hanging bib.
        // Seat the shortened back straps against the raised shoulders.
        const frame = frames[d][0];
        return { ...frame, turn: [0,-6,-6,-16,-5][d], sy: 0.81, cy: frame.cy + (d >= 3 ? 3 : 0) };
      }
      if (torso[name] && n >= 5 && n <= 14) {
        const { chest, belt } = drawings[d][n].rect.points;
        const lean = Math.round(Math.atan2(chest[0]-belt[0],belt[1]-chest[1])*180/Math.PI);
        const limit = height > 80 ? 21 : 37;
        return { ...frames[d][0], turn: Math.min(limit, Math.max(-limit, lean)) };
      }
      if (!turnBody || waist[name]) return frames[d][0];
      return { ...frames[d][0], turn: turnBody, sy: n === 25 || n === 29 ? 0.88 : 1 };
    }
    const lean = n === 16 || n === 19;
    const turn = waist[name] ? 0 : [0,lean ? -11 : -4,lean ? -18 : -7,lean ? -17 : -8,0][d];
    return { ...seated[d], turn, sy: lean && !waist[name] ? 0.85 : 1 };
  }
  return { attach, clips: track(dynamic, (d,n,g,k) => {
    // The diagonal archer shares the left-facing body and both hands.
    if (n === 14 && d === 1) d = 2;
    const frame = wear(d,n,g);
    if (hat || name === 'epaulet') return frame;
    const arms = armPaths(drawings,d,n,g,k,!!waist[name]);
    const fabric = fabrics[name];
    if (!arms.length && !fabric) return frame;
    const poses = [...builds.values()].map(bank => gaitDrawing(bank[d],g,k) ?? bank[d][n]);
    const runningRobe = name === 'robe' && d === 2 && (g === 2 || g === 3);
    const key = [d,runningRobe,frame.turn,frame.sx,frame.sy,...arms,fabric && poses[0].rect.x,fabric && poses[0].rect.y].join('/');
    if (!windows.has(key)) {
      if (arms.length) {
        const other = armPaths(builds.get(true),d,n,g,k,!!waist[name]);
        for (const [i,arm] of arms.entries()) for (const [j,point] of arm.entries()) {
          for (let p = 0; p < 2; p++) point[p] = (point[p]+other[i][j][p])/2;
        }
      }
      const clear = exposeArms(sources[d], frame, arms, fabric, poses, runningRobe);
      const { x, y } = clear.data.equals(sources[d].data) ? frame : pack.place(clear, frame.cx, frame.cy, z);
      windows.set(key, { x, y });
    }
    return { ...frame, ...windows.get(key) };
  }) };
}
