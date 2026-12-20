// Portrait registration in the 1040 x 948 (4x) canvas. Sign is the side
// on screen, so the first entry describes the wearer's right arm.
import { canvas } from './originals-wardrobe-sheets.mjs';

export function stance(female) {
  return { arms: [
    { sign: -1, shoulder: female ? [293,362] : [284,361], elbow: [260,466], wrist: [213,458], hand: [190,452] },
    { sign: 1, shoulder: female ? [438,362] : [446,361], elbow: [468,439], wrist: [511,482], hand: [532,498] },
  ] };
}

// One registration for every layer from toes to crown. Move the hips
// slightly over the supporting leg, with the other foot further forward.
const joints = [
  // flat y, posed y, centre offset
  [0,46,0], [168,214,0], [270,332,0], [340,388,1], [410,450,7], [470,513,12],
  [575,585,12], [650,652,1], [710,709,-7], [795,792,-23], [855,849,-38], [900,892,-43], [948,938,-43],
];

function sample(y, inverse) {
  const i = inverse ? 1 : 0;
  let k = 1;
  while (k < joints.length - 1 && y > joints[k][i]) k++;
  const a = joints[k-1], b = joints[k], weight = (y-a[i])/(b[i]-a[i]);
  return [a[1-i]+weight*(b[1-i]-a[1-i]), a[2]+weight*(b[2]-a[2])];
}

export function project(x,y) {
  const [Y,shift] = sample(y,false);
  return [x+shift,Y];
}

export function reframe(flat,female,kind='torso') {
  const { width,height,data } = flat, dst = canvas(width,height);
  const legs = kind === 'legs';
  for (let y=0; y<height; y++) {
    // At the ankle the planted foot turns inwards and the forward foot
    // touches the ground a little below it. Wide skirts drape across both.
    const rise = legs ? Math.min(1,Math.max(0,(y-618)/214)) : 0;
    for (const sign of [-1,1]) {
      const [row,offset] = sample(y + (sign > 0 ? 11*rise : 0),true);
      if (row < 0 || row >= height-1) continue;
      const shift = offset + sign*rise*(female ? 19 : 6);
      const left = sign < 0 ? 65 : Math.round(365 + shift);
      const right = sign < 0 ? Math.round(365 + shift) : 780;
      const iy = Math.floor(row), ix = Math.floor(-shift), v = row-iy, u = -shift-ix;
      const stride = 4*width;
      for (let x=left; x<right; x++) {
        const i = (iy*width+x+ix)*4, j = (y*width+x)*4;
        const a = (1-v)*(1-u)*data[i+3], b = (1-v)*u*data[i+7];
        const c = v*(1-u)*data[i+stride+3], d = v*u*data[i+stride+7];
        const alpha = a+b+c+d;
        if (alpha < 4) continue;
        dst.data[j+3] = Math.round(alpha);
        for (let k=0;k<3;k++) {
          dst.data[j+k] = Math.round((a*data[i+k] + b*data[i+4+k] + c*data[i+stride+k] + d*data[i+stride+4+k])/alpha);
        }
      }
    }
  }
  return dst;
}
