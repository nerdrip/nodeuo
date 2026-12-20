// The front view has its own resting stance. A bow is upright in the
// dominant hand here. Its draw and release still use both hands on the map.
import assert from 'node:assert/strict';
import sharp from '../../packages/extractor/safe-sharp.js';
import { raisedArms } from './originals-wardrobe-posed-body.mjs';
import { stance } from './originals-wardrobe-stance.mjs';
import { canvas, clip, raw, resize, sheet, stamp } from './originals-wardrobe-sheets.mjs';

const handMasks = new Map();
const gauntlets = [524,530,557,681,677,0,760,424,873,945,969,979,1556,1563,1580,1679];
const paired = new Set(['ptwin','b520','b470','b533','p535','b537','b958','b1044','b1043','b1033']);

// Rotate the drawing around its measured grip, including on asymmetric
// blades. Do not use the top-left corner of the rotated crop as a pivot.
async function place(dst, source, [x,y], [w,h,u,v], angle, mirror, visible) {
  const part = await resize(source,Math.round(w),Math.round(h));
  const image = sharp(part.data,raw(part.width,part.height));
  if (mirror) image.flop();
  const { data, info } = await image.rotate(angle,{background:'#00000000'}).raw().toBuffer({ resolveWithObject:true });
  const a = angle*Math.PI/180, cos = Math.cos(a), sin = Math.sin(a);
  const dx = (mirror ? 0.5-u : u-0.5)*part.width, dy = (v-0.5)*part.height;
  const left = Math.round(x - info.width/2 - dx*cos + dy*sin);
  const top = Math.round(y - info.height/2 - dx*sin - dy*cos);
  const ink = clip({ data, width:info.width, height:info.height },[0,0,info.width,info.height],38);
  stamp(dst,ink,left+ink.left,top+ink.top,visible);
}

function wristAngle({ elbow, hand }) {
  return Math.atan2(elbow[0]-hand[0],hand[1]-elbow[1])*180/Math.PI;
}

async function gloves(dst, anim, female, arms) {
  const plain = anim === 545, cols = plain ? 2 : 4;
  const i = plain ? 2 : gauntlets.indexOf(anim);
  assert(i >= 0,'Missing gauntlet ' + anim);
  const src = await sheet(plain ? 'grip-hands' : 'grip-gauntlets');
  const x = i%cols, y = Math.floor(i/cols);
  const cell = clip(src,[x,y,x+1,y+1].map(n => Math.round(n*src.width/cols)),110);
  for (const arm of arms) {
    const size = female ? [55,88,0.5,0.715] : [63,98,0.5,0.71];
    await place(dst,cell,arm.hand,size,wristAngle(arm),arm.sign < 0);
  }
}

// On a standing portrait the heel of a long shaft rests close to the floor.
// The socket therefore moves up the shaft. Register it on the painted wood,
// including on crooked branches and shafts with a side pennant.
function shaftX(source, u, v) {
  const { data,width,height } = source;
  const row = Math.round(v*height)*width;
  const opaque = x => x >= 0 && x < width && data[(row+x)*4+3] >= 128;
  let x = Math.round(width*u);
  for (let d=1; !opaque(x) && d<width; d++) {
    if (opaque(x-d)) x -= d;
    else if (opaque(x+d)) x += d;
  }
  assert(opaque(x),'Missing shaft');
  let l = x, r = x;
  while (opaque(l-1)) l--;
  while (opaque(r+1)) r++;
  return (l+r+1)/(2*width);
}

// The map drawing shows a crossed pair of short axes. Follow the edges
// of the upper shaft where it passes over the other handle.
function shortAxe(source) {
  const { width,height } = source;
  const out = canvas(width,height);
  stamp(out,source,0,0,(x,y) => {
    if (y < 110) return x >= 124;
    if (y < 130 && x > 175) return true;
    if (y >= 168) return x < 124;
    if (y < 143) return x >= 188-0.55*y && x <= 210-0.54*y;
    return x >= 188-0.58*y && x <= 213-0.56*y;
  });
  return out;
}

// On the paired Japanese blades the small map drawing shares a guard.
// Seat each blade at the centre of its own guard on the portrait.
function daisho(source, id, second) {
  const { width,height,data } = source;
  const out = canvas(width,height);
  // Guard seam, blade neck, and shift to move that neck below the gem.
  const [cut,l,r,offset] = id === 'b470' ? (second ? [183,81,117,-27] : [183,28,65,24])
    : (second ? [164,122,151,-38] : [164,52,84,30]);
  for (let y=cut; y<height; y++) {
    const row = y*width;
    const start = y<cut+15 ? l : second ? width/2 : 0;
    const end = y<cut+15 ? r : second ? width : width/2;
    data.copy(out.data,(row+start+offset)*4,(row+start)*4,(row+end)*4);
  }
  stamp(out,source,0,0,(x,y) => y<cut || y<cut+15
    && (x<width*0.19 || x>width*0.81 || Math.abs(x-width/2)<width*0.08));
  return out;
}

function register(style, source, sign, gripY) {
  const { base,id } = style;
  const second = sign > 0 && (paired.has(id) || base === 'bow');
  let [w,h,u,v] = style.portrait ?? style.grip.map((n,i) => i < 2 ? 4*n : n);
  let angle = 0;
  if (style.sideGrip) {
    if (id === 's433') [w,h] = [126,177];
    else if (base === 'kiteShield') [w,h] = [w*1.04,h*1.23];
  } else if (id === 'ptwin') {
    [w,h,u,v] = [208,219,0.39,0.72];
    angle = -sign*24;
  } else if (id.startsWith('b')) {
    if (id.startsWith('b1486')) angle = 3; // A coiled whip hangs below the hilt.
    else if (id === 'b533' || id === 'b1043') {
      angle = -sign*76;
      h *= 0.79;
    }
    else if (id === 'b520' || id === 'b1044') angle = 180+sign*21;
    else {
      angle = 180+sign*(paired.has(id) ? 10 : 6);
      if (base === 'sword' || base === 'katana') h *= 1.08;
    }
  } else if (['spear','staff','poleaxe'].includes(base) && h > 465) {
    h = base === 'poleaxe' ? 826 : base === 'staff' ? 752 : 796;
    v = 1 - (868-gripY)/h;
    u = shaftX(source,u,v);
    w *= base === 'poleaxe' ? 0.8 : 0.9;
    angle = base === 'poleaxe' ? 1 : -2;
  } else if (base === 'book' && id !== 'rb10') {
    // A book held beside a staff moves to the other hand. Shift the
    // fingers from spine to clasp so the cover remains readable.
    [w,h,u,v] = [107,132,sign > 0 ? 0.89 : 0.11,0.61];
    angle = sign*7;
  } else if (base === 'bow') {
    w *= 0.89;
    h *= 1.21;
  } else if (base === 'fishingRod') angle = -11;
  else if (base === 'torch') angle = id === 'rl13' || id === 'rl14' ? 180 : 7;
  else if (base === 'wand') angle = sign*6;
  else if (base === 'axe' || base === 'pickaxe') angle = sign*2;
  else if (['hammer','mace','club'].includes(base)) angle = id === 's536' ? 0 : -5;
  return { size:[w,h,u,v], angle, mirror:id === 'ptwin' ? !second : second };
}

// Portrait hand mask independent of the server slot and world animation.
export function propHands(style) {
  if (!style.held) return 0;
  if (paired.has(style.id)) return 3;
  return style.attach === 'left' || style.base === 'lantern' ? 2 : 1;
}

export async function raisedProp(style, female, hand = propHands(style)) {
  const dst = canvas(1040,948);
  const { arms } = stance(female);
  if (style.base === 'gloves') await gloves(dst,style.anim,female,arms);
  else {
    const sprite = await style.sprite(0);
    if (style.base === 'ring') {
      const [x,y] = arms[0].hand;
      await place(dst,sprite,[x-12,y],[14,12,0.5,0.5],-4,false);
    } else if (style.base === 'bracelet') {
      const [x,y] = arms[1].wrist;
      await place(dst,sprite,[x-7,y-6],[female ? 35 : 40,24,0.5,0.5],wristAngle(arms[1]),false);
    } else {
      assert(style.held,'Not a held item ' + style.key);
      if (!handMasks.has(female)) handMasks.set(female,await raisedArms(female));
      const arm = handMasks.get(female);
      assert(hand === 1 || hand === 2 || hand === 3,'Invalid hand for ' + style.key);
      for (const { sign,hand:grip } of hand === 3 ? arms : [arms[hand-1]]) {
        const source = style.id === 'ptwin' ? shortAxe(sprite)
          : style.id === 'b470' || style.id === 'b1033' ? daisho(sprite,style.id,sign>0) : sprite;
        const { size,angle,mirror } = register(style,source,sign,grip[1]);
        // Keep the palm over the handle. Shields cover the whole fist.
        const clasp = sign > 0 && style.base === 'book' && style.id !== 'rb10';
        const visible = (x,y) => {
          const dy = y-grip[1];
          const edge = (female ? -18 : -21) + (clasp ? 0.013*(dy+4)**2 : 0);
          return (x-grip[0])*sign < edge || Math.abs(dy) > (clasp ? 28 : 25)
            || arm.data[(y*arm.width+x)*4+3] < 120;
        };
        await place(dst,source,grip,size,angle,mirror,style.sideGrip ? undefined : visible);
      }
    }
  }
  return dst;
}
