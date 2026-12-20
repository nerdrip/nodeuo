// Build the missing counter-strides before packing and dye separation. Several
// source drawings repeat the same leading leg. Mirroring the whole drawing
// would turn the actor around in three of the five facing banks.
import sharp from '../../packages/extractor/safe-sharp.js';
import { clip, png } from './originals-wardrobe-sheets.mjs';

// Forward ankle travel, ankle height off the floor, shoe pitch and upper arm
// swing. Coordinates are physical atlas pixels. A planted foot travels back
// by a constant distance each frame. The other foot clears the floor.
const walk = [
  [31,11,14,-37], [15,11,0,-25], [0,11,0,-8], [-15,11,0,12],
  [-31,17,-24,26], [-25,25,-36,14], [-4,23,-25,-7], [16,16,5,-25],
];
const run = [
  [21,11,7,-72], [-12,11,0,-30], [-50,33,-47,0],
  [-39,54,-69,32], [-1,43,-55,8], [43,25,-9,-26],
];

export const pace = {
  walk: [1,1,2,2,3,3,4,4],
  run: [21,21,22,23,23,20],
};
const radians = Math.PI / 180;
const round = Math.round;
const ink = '#1f1826';
const swatches = {
  shirt: ['#102934','#19464e','#305d60','#1c3641'],
  pants: ['#21192d','#3a2f46','#4d3e56','#2c2238'],
  farPants: ['#21172b','#30233b','#3e3048','#281c31'],
  boot: ['#331c26','#623537','#884c47','#4e2930'],
  farBoot: ['#301921','#492430','#6c3839','#3a1c24'],
  skin: ['#b26850','#eca27b','#ffca98','#dc916c'],
};
const paints = Object.entries(swatches).map(([id, colors]) =>
  `<linearGradient id="${id}">` + colors.map((color,i) =>
    `<stop offset="${[0,0.27,0.68,1][i]}" stop-color="${color}"/>`).join('') + '</linearGradient>').join('');

// Project a pair of opposed chains on the same pelvis. IK folds the knee
// forward as the trailing ankle rises. The torso stays over the support leg.
export function stepPose(d, fast, phase) {
  const steps = fast ? run : walk;
  const half = steps.length / 2;
  const a = d * Math.PI / 4, sin = d === 4 ? 0 : Math.sin(a), cos = d === 2 ? 0 : Math.cos(a);
  const height = (fast ? [98,95,101] : [103,102,105,106])[phase % half];
  const lean = fast ? 13 : 0;
  function project(forward, side, down) {
    return [round(side*cos - forward*sin), round(down + (forward*cos + side*sin)*0.25)];
  }
  function limb(side) {
    const k = (phase + (side < 0 ? half : 0)) % steps.length;
    const [reach, lift, toe, arm] = steps[k];
    const down = height - lift - 10;
    const span = Math.hypot(reach, down);
    const bend = Math.sqrt(Math.max(3, 42.5**2 - span**2 / 4)) / span;
    const hip = project(0, 8*side, 10);
    const knee = project(reach/2 + bend*down, 8*side, 10 + down/2 - bend*reach);
    const ankle = project(reach, 9*side, height-lift);
    const elbow = arm*radians;
    const fist = elbow + (fast ? 90 : 19)*radians;
    const twist = 5*Math.sin(elbow);
    const shoulder = project(lean + twist, 16*side, -30);
    const fore = lean + twist + 26*Math.sin(elbow), drop = 26*Math.cos(elbow)-30;
    const joint = project(fore, 21*side, drop);
    const extension = fore + 27*Math.sin(fist);
    const hand = project(extension, side*(22 - Math.max(0, extension-lean)*0.31), drop + 27*Math.cos(fist));
    // On the front diagonal foreshorten the swing and keep the far grip
    // outside the thigh. Otherwise a blade disappears on the backswing or
    // intersects the other hand as it comes forward.
    if (d === 1) {
      if (side < 0) {
        joint[0] = Math.min(joint[0], (fast ? -20 : -14) + round(0.35*joint[0]));
        hand[0] = Math.min(hand[0], (fast ? -31 : -23) + round(0.25*hand[0]));
      } else if (hand[0] < 0) hand[0] = round(hand[0]*0.55);
    }
    // At the furthest swing the clasped hand passes in front of the chest.
    // Keep it within the silhouette when viewed from behind.
    if (d === 4) hand[1] = Math.max(-28, hand[1]);
    return { hip, knee, ankle, pitch: toe*sin, shoulder, joint, hand, reach };
  }
  return { height, right: limb(-1), left: limb(1), sin };
}

function path(fill, shape, stroke = ink) {
  return `<path d="${shape}" stroke="${stroke}" fill="${fill[0] === '#' ? fill : 'url(#'+fill+')'}"/>`;
}

// Each tapered piece is built between the projected joints. Keep the cuff,
// finger pads and boot sole at fixed widths even for foreshortened limbs.
function segment([x,y], [u,v], render) {
  const h = Math.max(1, round(Math.hypot(u-x,v-y)));
  const angle = Math.atan2(x-u,v-y)/radians;
  return `<g transform="translate(${x} ${y}) rotate(${angle})">${render(h)}</g>`;
}
function leg({ hip, knee, ankle: [x,y], pitch }, sin, d, far = false) {
  const leather = far ? 'farBoot' : 'boot', cloth = far ? 'farPants' : 'pants';
  const toe = round(7+12*sin);
  const shoe = sin < 0.1
    ? path(leather,'M-6 -5 L-7 6 Q-9 13 0 11 Q9 13 7 6 L6 -5')
      + path('#38252b','M-7 8 Q0 11 7 8 V11 Q0 14 -7 11Z')
      + path('#9e5e56',d === 0 ? 'M-6 4 Q-4 0 3 2 Q-2 2 -6 5Z' : 'M-5 5 Q-4 1 4 5 L-4 4Z','none')
    : path(leather,`M-6 -4 Q-6 0 ${-toe+3} 2 Q${-toe-1} 3 ${-toe} 9 L6 9 L6 -4`)
      + path('#34202a',`M${-toe} 7 Q-5 9 6 6 V10 H0 L-1 9 Q-6 12 ${-toe} 10Z`)
      + path('#ae6954',`M${-toe+3} 4 Q-6 1 1 2 L-5 3Z`, 'none');
  const foot = `<g transform="translate(${x} ${y}) rotate(${pitch})">${shoe}</g>`;
  const shin = segment(knee,[x,y], h => {
    const rim = Math.max(3, h-16);
    return path(cloth, `M-7 -3 Q-10 13 -7 ${rim-5} L-8 ${rim-3} Q-7 ${rim+4} -5 ${h} H5 L8 ${rim-2} L7 ${rim-5} Q11 9 7 -3Z`)
      + path('#302337',`M-7 1 L6 5 L-3 6 L-7 14Z M-7 ${rim-8} L3 ${rim-4} L8 ${rim-8} L6 ${rim} H-6Z`,'none')
      + path('#5b4965',`M-6 6 L-5 ${rim-5} L-3 ${rim-8}Z M-5 ${rim-5} L6 ${rim-2} H-4Z`,'none')
      + `<g transform="translate(0 ${rim})">` +
        path(leather,`M-7 0 H7 L6 ${h-rim+2} H-6Z`) +
        path(leather,'M-8 -1 Q0 2 8 -1 L7 3 Q0 5 -7 3Z') +
        path('#ac6050','M-6 0 L6 1 L1 2Z M-5 6 L-5 13 L-2 11Z','none') +
        path('#422032','M-7 8 L5 12 L1 13 L-4 12Z M-5 13 L6 9 L0 13Z','none') + '</g>';
  });
  const thigh = segment(hip,knee, h =>
    path(cloth,`M-9 2 Q-12 ${h/2} -8 ${h} Q-5 ${h+6} 7 ${h+3} Q11 17 9 2 Q8 -5 5 -6 H-6 Q-9 -4 -9 2`)
    + path('#302339',`M-9 2 Q-6 11 8 4 Q-4 12 -5 ${h-5} L-8 ${h}Z M-7 ${h+1} L6 ${h-11} L0 ${h} L4 ${h-2} L6 ${h+2}Z`, 'none')
    + path(far ? '#44334f' : '#594663',`M-7 2 L4 3 L-7 5Z M6 6 L4 ${h-9} Q0 ${h-3} -3 ${h-3} Q5 ${h-9} 6 6Z M-6 ${h-7} L2 ${h-4} L-4 ${h-4}Z`, 'none'));
  return shin + (d === 0 ? foot + thigh : thigh + foot);
}
function arm({ shoulder, joint, hand: [x,y] }) {
  const forearm = segment(joint,[x,y], h =>
    path('skin',`M-6 1 Q-7 4 -3 ${h} H3 Q7 3 6 1 Q6 -5 0 -5 Q-6 -5 -6 1Z`)
    + path('#ffcf9f',`M0 4 Q4 5 2 ${h-3}Z`, 'none')
    + path('#b36e54',`M-4 0 Q-6 5 -3 ${h-3} Q-3 4 4 3Z`, 'none'));
  const sleeve = segment(shoulder,joint, length => {
    const h = Math.max(length, 11);
    return path('shirt',`M-8 0 Q-8 -7 0 -7 Q7 -7 8 1 L8 ${h-12} L9 ${h-9} L7 ${h-3} L-7 ${h-3} L-9 ${h-9} L-7 ${h-12}Z`)
    + path('#122b35',`M-6 1 Q-7 ${h-8} 6 ${h-8} L-6 ${h-4}Z M-8 ${h-12} L-3 ${h-9} L4 ${h-5} L-6 ${h-8}Z`, 'none')
    + path('#3b7176',`M-5 -3 Q-6 3 0 ${h-10} Q-7 8 -5 -3Z M-7 ${h-9} L6 ${h-6} L0 ${h-6}Z`,'none')
    + path('shirt',`M-8 ${h-6} Q0 ${h-3} 8 ${h-6} L7 ${h-1} Q0 ${h+2} -7 ${h-1}Z`);
  });
  const grip = `<g transform="translate(${x} ${y})">`
    + path('skin','M-3 -5 Q2 -6 5 -3 L5 2 L2 6 H-3 L-5 3 L-5 -2')
    + path('#ffcd98','M-4 -3 L-1 -5 L3 -3 L1 0 L-4 -1Z', 'none')
    + '<path d="M-5 1 L0 2 M-2 2 V5 M1 3 V5" fill="none" stroke="#a86451"/></g>';
  return (y < joint[1] ? sleeve + forearm : forearm + sleeve) + grip;
}

function torso({ sprite, rect: { points }, left, top }, d) {
  const [bx,by] = points.belt;
  const dx = left-bx, dy = top-by;
  const front = d !== 2;
  const chest = front ? 17 : 12;
  const shoulder = points.chest[0]-bx, face = points.head[0]-bx;
  // Keep the illustrated face, neckline and tunic down to the belt.
  const shape = `M${face-15} -90 H${face+15} V-50 Q${face+13} -45 ${shoulder+7} -40 L${shoulder+chest} -34 L14 0 H-14 L${shoulder-chest} -34 L${shoulder-7} -40 Q${face-13} -45 ${face-15} -50Z`;
  const shirt = path('shirt',`M${shoulder-chest} -33 Q${shoulder} -49 ${shoulder+chest} -33 L14 0 H-14Z`);
  return png(sprite).then(bytes => shirt + `<clipPath id="torso"><path d="${shape}"/></clipPath>` +
    `<image x="${dx}" y="${dy}" width="${sprite.width}" height="${sprite.height}" clip-path="url(#torso)" xlink:href="data:image/png;base64,${bytes.toString('base64')}"/>`);
}

async function stride(row, upper, fast, phase, d, n) {
  const { height, right, left, sin } = stepPose(d,fast,phase);
  const near = (d === 0 && right.reach > left.reach || d === 4 && right.reach < left.reach) ? right : left;
  const far = near === right ? left : right;
  const hips = path('pants', d === 2 ? 'M-14 -2 Q-15 17 -6 15 H6 Q19 17 14 -2Z'
    : 'M-14 -2 Q-23 17 -8 16 H8 Q23 17 14 -2Z');
  const belt = path('boot','M-15 -4 Q0 -1 15 -4 L15 3 Q0 6 -15 3Z')
    + (d < 2 ? `<rect x="${-4-d*9}" y="-3" width="8" height="7" fill="#624039" stroke="#bd9151"/>` : '');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="208" height="228" viewBox="-104 -88 208 228" stroke-width="0.85" stroke-linejoin="round"><defs>${paints}</defs>`
    + (d > 0 ? arm(right) : '') + (d === 4 ? arm(left) : '')
    + leg(far,sin,d,true) + hips + leg(near,sin,d) + upper + belt
    + (d === 0 ? arm(right) : '') + (d < 4 ? arm(left) : '') + '</svg>';
  const data = await sharp(Buffer.from(svg)).ensureAlpha().raw().toBuffer();
  const sprite = clip({ data, width: 208, height: 228 },[0,0,208,228],30);
  const [x,y] = row.rect.points.belt;
  const center = row.rect.cx, floor = row.rect.cy;
  const b = floor-height;
  const points = {};
  for (const [name, [u,v,...depth]] of Object.entries(row.rect.points)) points[name] = [center+u-x,b+v-y,...depth];
  points.right = [center+right.hand[0], b+right.hand[1], d <= 1 ? 16 : -4];
  points.left = [center+left.hand[0], b+left.hand[1], d === 4 ? -4 : 16];
  points.bow = points.left;
  return { sprite, left: center+sprite.left-104, top: b+sprite.top-88,
    nearArm: [left.shoulder, left.joint], otherArm: [right.shoulder, right.joint],
    rect: { d, pose:n, cx:center, cy:floor, points } };
}

// Reuse the six cells no other actions sample. The other eight go at the
// end of the source bank. The combat walk samples alternate walk phases.
const cells = { walk: [38,39,2,40,41,42,4,43], run: [21,44,22,23,45,20] };

export async function prepareGaits(drawings,d) {
  for (const [name, poses] of Object.entries(pace)) {
    const fast = name === 'run';
    const row = drawings[fast ? 21 : 2];
    const upper = await torso(row,d);
    for (const [k,n] of poses.entries()) drawings[cells[name][k]] = await stride(row,upper,fast,k,d,n);
  }
}

export function gaitDrawing(drawings, group, k) {
  if (group === 0 || group === 1) return drawings[cells.walk[k]];
  if (group === 2 || group === 3) return drawings[cells.run[k]];
  if (group === 15) return drawings[cells.walk[2*k]];
}

export function gaitFrame(drawings, group, k) {
  return gaitDrawing(drawings,group,k)?.rect;
}
