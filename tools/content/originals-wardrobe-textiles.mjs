// Render a registered family once, then transfer each design through its
// local fabric coordinates. Frames of a family share one layout and differ
// only by the atlas offset. No extra composition pass is needed in game.
import assert from 'node:assert/strict';
import { canvas, png, resize } from './originals-wardrobe-sheets.mjs';
import { shirtLight, stripes, wearable } from './originals-wardrobe-garments.mjs';
import { gaitFrame } from './originals-wardrobe-gait.mjs';
import { cycles, lift, track } from './originals-wardrobe-motion.mjs';

const edge = 3072, size = 48;
const physical = n => Math.round(n*2/3);
const bound = x => Math.min(size-1,Math.max(0,Math.floor(x*size)));

// Each block can be placed at any offset without changing frame pivots.
// Keep gutters all the way around so minification never grabs a neighbour.
function block(cells) {
  const area = cells.reduce((n,c) => n + (c.w+2)*(c.h+2), 0);
  const target = Math.ceil(Math.sqrt(area));
  let x = 1, y = 1, w = 0, h = 0;
  for (const cell of [...cells].sort((a,b) => b.h-a.h)) {
    if (x + cell.w > target) { y = h+1; x = 1; }
    cell.x = x;
    cell.y = y;
    x += cell.w+2;
    w = Math.max(w,x);
    h = Math.max(h,y+cell.h+1);
  }
  assert(w <= edge && h <= edge);
  return { w, h };
}

function book(first, store) {
  const parts = {}, layouts = {}, atlases = [];
  let page, bands = [], height = 0;
  async function flush() {
    if (!page) return;
    const image = { width: edge, height, data: page.data.subarray(0,edge*height*4) };
    const file = store('art/characters/weave-HASH.png', await png(image));
    atlases.push({ file, w: edge, h: height, scale: 2 });
    bands = [];
    height = 0;
    page = null;
  }
  return {
    layouts, parts, atlases,
    async draw(style, {w,h}, spec, paint) {
      let row = bands.find(b => b.x+w <= edge && b.h >= h);
      if (!row) {
        if (height+h > edge) await flush();
        row = { x: 0, y: height, h };
        bands.push(row);
        height += h;
      }
      page ??= canvas(edge,edge);
      parts[style.key] = { ...spec, atlas: first+atlases.length, dx: row.x, dy: row.y, mix: 0.79 };
      paint(page.data, row.y*edge+row.x);
      row.x += w;
    },
    flush,
  };
}

// A source panel is sampled at a fixed resolution so the same projection
// serves embroidery, trim, buttons and a change of material. Fill the space
// between separate limbs with the nearest ink, without changing source alpha.
async function panel(style) {
  const src = await resize(await style.sprite(style.base === 'cape' ? 4 : 0),size,size);
  const ink = src.data, queue = [], seen = new Uint8Array(size*size);
  for (let n = 0; n < seen.length; n++) if (ink[n*4+3] >= 100) {
    queue.push(n);
    seen[n] = 1;
  }
  assert(queue.length, 'Empty design ' + style.key);
  for (let k = 0; k < queue.length; k++) {
    const n = queue[k], x = n % size;
    for (const m of [n-size,n+size,x ? n-1 : -1,x+1 < size ? n+1 : -1]) {
      if (m < 0 || m >= seen.length || seen[m]) continue;
      seen[m] = 1;
      for (let c = 0; c < 3; c++) ink[m*4+c] = ink[n*4+c];
      queue.push(m);
    }
  }
  return ink;
}

function projection(cells, mapper) {
  const dimensions = block(cells);
  const capacity = cells.reduce((n,c) => n+c.w*c.h, 0);
  const uv = new Uint32Array(capacity), dst = new Uint32Array(capacity);
  const shade = new Float32Array(capacity), opacity = new Uint8Array(capacity);
  let length = 0;
  for (const cell of cells) mapper(cell,(x,y,u,v,light,alpha) => {
    if (alpha < 16) return;
    uv[length] = (bound(v)*size+bound(u))*4;
    dst[length] = ((cell.y+y)*edge+cell.x+x)*4;
    shade[length] = light;
    opacity[length++] = alpha;
  });
  return { dimensions, async paint(style) {
    const ink = await panel(style);
    const open = ['upperSash','epaulet'].includes(style.base);
    return (out,offset) => {
      for (let i = 0; i < length; i++) {
        let s = uv[i];
        if (style.cuff) {
          // The two sleeves occupy the outer quarters of the flat drawing.
          const x = s/4 % size, y = Math.floor(s/(4*size));
          const px = Math.floor(x*0.52+(x >= size/2 ? 0.46 : 0.02)*size);
          const py = Math.floor(y*style.cuff+0.07*size);
          s = (py*size+px)*4;
        }
        const t = dst[i]+offset*4, l = shade[i];
        const alpha = open ? ink[s+3]*opacity[i]/255 : opacity[i];
        if (alpha < 12) continue;
        for (let c = 0; c < 3; c++) out[t+c] = Math.min(255,ink[s+c]*l);
        out[t+3] = alpha;
      }
    };
  } };
}

function drape({image, d, w, h, name}, write) {
  const { width, height, data } = image;
  const cape = name === 'cape', open = name === 'upperSash' || name === 'epaulet';
  for (let y = 0; y < h; y++) {
    const v = (y+0.5)/h, row = Math.floor(v*height)*width;
    let low = 0, high = width-1;
    while (low < high && data[(row+low)*4+3] < 60) low++;
    while (high > low && data[(row+high)*4+3] < 60) high--;
    for (let x = 0; x < w; x++) {
      const px = Math.floor((x+0.5)*width/w), i = (row+px)*4;
      const light = (data[i]+2*data[i+1]+data[i+2])/4;
      let u = (x+0.5)/w;
      // The design follows the flared cloak and its billowing hem. On a
      // cuirass the back laces replace the frontal medallion and buckle.
      if (cape) u = 0.5 + ((px-low+0.5)/(high-low+1)-0.5)*(0.35+0.65*v);
      else if (d === 1) u += open ? 0 : 0.10;
      else if (d === 2) u = open ? u : 0.45+u*0.52;
      else if (d >= 3 && !open) u = 0.15+Math.abs(u-0.5)*0.51;
      else if (d >= 3) u = 1-u;
      write(x,y,u,v,open ? 1 : Math.min(1.38,0.61+light/205),data[i+3]);
    }
  }
}

// At full gallop the rider folds over the saddle. The back is nearly
// horizontal and extends well past the rotated standing breastplate.
// Project the material onto the actual shoulder-to-belt silhouette.
function ridingBack(pack, builds) {
  const image = canvas(48,44), cx = 6, cy = 12;
  const poses = [...builds.values()].map(bank => bank[2][16]);
  for (let y = 0; y < image.height; y++) for (let x = 0; x < image.width; x++) {
    const a = shirtLight(poses[0],x-cx,y-cy), b = shirtLight(poses[1],x-cx,y-cy);
    if (!a && !b) continue;
    const i = 4*(image.width*y+x);
    image.data.fill(a && b ? (a+b)/2 : a || b,i,i+3);
    image.data[i+3] = a && b ? 255 : 192;
  }
  return pack.place(image,cx,cy,6);
}

async function outerPattern(name, builds, length) {
  const cells = [];
  const pack = { place(image, cx, cy, z) {
    const x = cells.length, {width:w, height:h} = image;
    cells.push({ image, name, w:physical(w), h:physical(h*length) });
    return { x, w, h, cx:Math.round(cx), cy:Math.round(cy), z };
  } };
  const blank = canvas(64,64);
  blank.data.fill(255);
  const open = name === 'upperSash' || name === 'epaulet';
  const {attach,clips} = await wearable(pack,name,builds,open ? { sprite: () => blank } : undefined);
  if (name === 'plate' || name === 'leather') {
    const back = ridingBack(pack,builds);
    for (const [group,poses] of Object.entries(cycles)) {
      if (!poses.includes(16)) continue;
      const profile = clips[group][2];
      clips[group][2] = profile.map((frame,k) => poses[k] === 16 ? back : frame);
    }
  }
  const all = new Set();
  for (const bank of Object.values(clips)) for (const [d,frames] of Object.entries(bank)) {
    for (const frame of frames) {
      if (all.has(frame)) continue;
      all.add(frame);
      cells[frame.x].d ??= +d;
    }
  }
  const map = projection(cells.filter(cell => cell.d !== undefined), drape);
  for (const frame of all) {
    const {x,y,w} = cells[frame.x];
    Object.assign(frame,{x,y,w,h:physical(frame.h*length),cx:physical(frame.cx),cy:physical(frame.cy*length)});
  }
  return { ...map, clips, attach };
}

function hem({base,anim}) {
  if (base === 'cape') return ({1523:0.52,448:0.59,'-1':0.80,876:0.90})[anim] ?? 1;
  if (base === 'skirt') return [448,449,518,1299].includes(anim) ? 1 : 0.58;
  return 1;
}

export async function weave(styles, builds, store) {
  const pages = book(2,store);
  const groups = Map.groupBy(styles.values(), s => s.base.toLowerCase() + Math.round(100*hem(s)));
  for (const [family, group] of groups) {
    const { dimensions, paint, clips, attach } = await outerPattern(group[0].base,builds,hem(group[0]));
    const layout = 'panel-' + family;
    pages.layouts[layout] = clips;
    for (const style of group) {
      await pages.draw(style,dimensions,{layout,attach},await paint(style));
    }
  }
  await pages.flush();
  return pages;
}

// Arm plates run from the shoulder to the wrist. The shirt mask alone
// would put a pair of bracers across the chest and leave the elbows bare.
function armPosition(rect,x,y,neutral,shirt) {
  const {chest,head,left,right} = rect.points;
  if ((!neutral && !shirt) || Math.hypot(x-head[0],y-head[1]-10) < 18) return;
  const [dx,dy] = [x-chest[0],y-chest[1]];
  const side = rect.d === 2, aim = rect.pose === 14;
  // From the front quarter both elbows flank the rider's lowered head.
  // The straight path to the reins cuts inside the painted upper sleeves.
  if (shirt && rect.pose === 16 && rect.d === 1 && Math.abs(dx) > 8 && dy < 27) {
    return [dx > 0 ? 0.75 : 0.25, Math.max(0,(dy+7)/60)];
  }
  let closest, best = Infinity;
  for (const [sign,hand] of [[1,left],[-1,right]]) {
    // At full extension the free arm bends backwards at shoulder height.
    // A straight line to the wrist misses the outside of that sleeve.
    const recoil = rect.pose === 7 && sign > 0 && rect.d > 0 && rect.d < 4;
    const sx = recoil ? 16 : [19,14,4,-14,-19][rect.d]*sign;
    const ex = hand[0]-chest[0], ey = hand[1]-chest[1];
    if (Math.hypot(dx-ex,dy-ey) < 7) continue;
    const bent = aim && sign < 0;
    const midX = recoil ? [30,36,35][rect.d-1] : bent ? (rect.d === 0 ? -39 : 38) : (sx+ex)/2;
    const midY = recoil ? 7 : bent ? 6 : (9+ey)/2;
    for (const [ax,ay,bx,by,step] of [[sx,9,midX,midY,0],[midX,midY,ex,ey,1]]) {
      const vx = bx-ax, vy = by-ay;
      const t = Math.max(0,Math.min(1,((dx-ax)*vx+(dy-ay)*vy)/(vx*vx+vy*vy || 1)));
      const dist = Math.hypot(dx-ax-vx*t,dy-ay-vy*t);
      if (dist > best || dist > (neutral ? 15 : 11) || (!neutral && !side && Math.abs(dx) < 10)) continue;
      const cross = ((dx-ax)*vy-(dy-ay)*vx)/(Math.hypot(vx,vy) || 1);
      closest = [(sign > 0 ? 0.75 : 0.25)+Math.min(0.21,Math.max(-0.21,cross/45)),(step+t)/2];
      best = dist;
    }
  }
  return closest;
}

function silhouette(row, masks, stripe) {
  const {sprite,rect,left,top} = row;
  const {width:w, height:h} = sprite;
  const image = canvas(w,h), arm = stripe === 4;
  const bank = masks[(arm ? 2 : stripe)>>1];
  const {belt, head, right, left:off} = rect.points;
  let x0 = w, x1 = -1, y0 = h, y1 = -1;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const u = x+left, v = y+top, i = (y*w+x)*4;
    if (sprite.data[i+3] < 35) continue;
    const j = ((rect.y+v+(stripe%2)*bank.height/2)*bank.width+rect.x+u)*4;
    const painted = bank.data[j+3] > 45;
    const neutral = sprite.data[i] === sprite.data[i+1] && sprite.data[i] === sprite.data[i+2];
    let use = painted;
    if (arm) use = armPosition(rect,u,v,neutral,painted);
    if (stripe === 3 && !painted) {
      use = neutral && Math.min(Math.hypot(u-right[0],v-right[1]),Math.hypot(u-off[0],v-off[1])) < 10
        && Math.hypot(u-head[0],v-head[1]-10) > 15;
    }
    if (stripe === 1 && rect.pose !== 32 && rect.pose !== 34 && v < belt[1]+35) use = false;
    // At the start of the forward fall both feet are behind the knees.
    // Falling back, the seated rear view shows boots beside the hips and
    // both raised knees above them, outside the ordinary standing masks.
    if (stripe === 1 && rect.pose === 30 && rect.d === 0) use = false;
    if (rect.pose === 33 && rect.d === 4 && Math.abs(u-belt[0]) > 31) {
      const dy = v-belt[1], r = sprite.data[i], g = sprite.data[i+1], b = sprite.data[i+2];
      if (stripe === 1) use = dy >= -7 && dy < 13 && r < 150 && (neutral || r > g && r > b);
      if (stripe === 0 && dy >= -39 && dy < -6) use = !neutral && r > g && b > g;
    }
    if (!use) continue;
    sprite.data.copy(image.data,i,i,i+4);
    if (arm) {
      image.data[i] = Math.round(use[0]*255);
      image.data[i+2] = Math.round(use[1]*255);
    }
    x0 = Math.min(x0,x);
    x1 = Math.max(x1,x);
    y0 = Math.min(y0,y);
    y1 = Math.max(y1,y);
  }
  if (x1 < x0) x0 = y0 = x1 = y1 = 0;
  const width = x1-x0+1, height = y1-y0+1;
  return { image, stripe, x0, y0, width, height, rect, left, top,
    w:physical(width), h:physical(height), cx:physical(rect.cx-left-x0), cy:physical(rect.cy-top-y0) };
}

function contour(cell, write) {
  const {image, stripe, x0, y0, width, height, rect, left, top, w, h} = cell;
  const { data, width:stride } = image;
  const {left:off, right} = rect.points;
  for (let y = 0; y < h; y++) {
    const v = (y+0.5)/h, sy = y0+Math.floor(v*height);
    const row = sy*stride+x0;
    // Follow the visible span of each leg or cuff, even when the feet
    // are at different heights and a hand passes in front of the chest.
    for (let x = 0; x < w;) {
      const first = x;
      const sample = px => (row+Math.floor((px+0.5)*width/w))*4;
      if (data[sample(x)+3] < 16) { x++; continue; }
      while (x < w && data[sample(x)+3] >= 16) x++;
      const span = x-first;
      for (let u = first; u < x; u++) {
        const i = sample(u), l = (data[i]+2*data[i+1]+data[i+2])/4;
        const p = (u-first+0.5)/span;
        const single = stripe === 2 || (stripe === 0 && span > w*0.52 && rect.d !== 2);
        const later = (first+x)*0.5 >= w/2;
        const a = stripe === 4 ? data[i]/255 : single ? p : p*0.48+(later ? 0.52 : 0);
        let b = v;
        if (stripe === 4) b = data[i+2]/255;
        if (stripe === 3) {
          const px = left+x0+(u+0.5)*width/w;
          const wrist = Math.abs(px-off[0]) < Math.abs(px-right[0]) ? off : right;
          b = (top+sy-wrist[1]+10)/20;
        }
        const light = stripe === 4 ? 0.7+data[i+1]/410 : Math.min(1.35,0.56+l/(stripe === 3 ? 255 : 159));
        write(u,y,a,b,light,data[i+3]);
      }
    }
  }
}

export async function limbBank(styles, drawings, masks, first, store) {
  const pages = book(first,store);
  const family = s => s.base === 'sleeves' ? 4 : stripes[s.base];
  for (const stripe of new Set([...styles.values()].map(family))) {
    const cells = new Map();
    const adjusted = track(() => true, (d,n,g,k) => {
      const row = gaitFrame(drawings[d],g,k) ?? drawings[n === 14 && d === 1 ? 2 : d][n].rect;
      return {id:row.y*4096+row.x, lift:lift(g,k)};
    });
    for (const row of drawings.flat()) cells.set(row.rect.y*4096+row.rect.x,silhouette(row,masks,stripe));
    const {dimensions, paint} = projection([...cells.values()],contour);
    const layout = 'seam' + stripe;
    for (const bank of Object.values(adjusted)) for (const dir of Object.values(bank)) {
      for (const [index,entry] of dir.entries()) {
        const {x,y,w,h,cx,cy} = cells.get(entry.id);
        dir[index] = {x,y,w,h,cx,cy:cy+physical(entry.lift)};
      }
    }
    pages.layouts[layout] = adjusted;
    for (const style of styles.values()) if (family(style) === stripe) {
      const z = style.cuff ? (style.layer === 5 ? 4 : 6) : [1,2,3,15,7][stripe];
      await pages.draw(style,dimensions,{layout,z},await paint(style));
    }
  }
  await pages.flush();
  return pages;
}
