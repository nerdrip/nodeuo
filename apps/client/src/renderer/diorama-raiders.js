import { anatomy } from './diorama-anatomy.js';
import { tint } from './diorama-craft.js';
import { wildMotion } from './diorama-fauna.js';
import { footHeight } from './diorama-footing.js';
import { hinge } from './diorama-skeleton.js';
import { bodyTint } from './diorama-breeds.js';
import { raiderHead } from './diorama-raider-head.js';

const sides = [-1, 1];
const iron = 0x555653;
const brass = 0xb28a4b;
const hide = 0x573421;
const shift = ([x, y, z], a, b, c) => [x + a, y + b, z + c];
const along = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
const colours = { orc: 0x566338, goblin: 0x7d884f, troll: 0x807864, zombie: 0x87836c, skeleton: 0xd9c699 };
const ranks = { 57: 'guard', 138: 'regent', 140: 'seer', 148: 'seer', 181: 'scout', 189: 'brute' };

function features(m, p) {
  const { liveBody: kind, body } = m;
  const bone = kind === 'skeleton',
    corpse = kind === 'zombie',
    goblin = kind === 'goblin',
    troll = kind === 'troll';
  const rank = m.trait ?? ranks[body];
  const high = m.study === 2;
  const scale =
    (troll ? 1.387 : goblin ? 0.702 : rank === 'brute' ? 1.18 : bone ? 0.969 : 1) * (1 + p.stock * 0.38);
  const girth =
    (bone ? 0.67 : goblin ? 0.72 : corpse ? 0.74 : troll ? 1.32 : rank === 'brute' ? 1.15 : 1) *
    (1 + p.stock);
  const base = goblin && /gr[ae]y-goblin/.test(m.visualKey) ? 0x767669 : colours[kind];
  const tone = m.color ?? bodyTint(m.mark) ?? tint(base, 1 + p.stock);
  return { bone, corpse, goblin, troll, rank, skin: tone, high, scale, girth, seed: p.seed };
}

function ribcage(r, style, hips, chest) {
  const { skin, high } = style;
  const base = shift(hips, 0, 0, -0.062),
    top = shift(chest, 0, 0, -0.081);
  r.link(base, top, 0.041, 0.027, tint(skin, 0.82), 0, 6);
  for (let i = 0; i < 9; i++) {
    const p = along(base, top, (i + 0.5) / 9);
    r.taper(...p, 0.046, 0.045, 0.042, 0.053, 0.042, skin, 0, 6, 0, -0.012);
  }
  r.link(shift(chest, 0, 0, 0.106), shift(chest, 0, -0.239, 0.111), 0.032, 0.013, skin, 0, 5);
  for (const s of sides) {
    r.link(shift(hips, s * 0.124, 0, 0), shift(hips, 0, -0.033, 0), 0.059, 0.035, skin, 0, 6);
    r.link(top, shift(chest, s * 0.178, -0.015, 0), 0.034, 0.018, skin, 0, 6);
    r.link(shift(chest, 0, 0, 0.106), shift(chest, s * 0.178, -0.015, 0), 0.018, 0.023, skin, 0, 5);
    for (let i = 0; i < 6; i++) {
      const w = 0.137 + 0.031 * Math.sin(i * 0.658);
      const rib = shift(chest, 0, -0.018 - i * 0.047, -0.009);
      const rows = [
        [shift(rib, 0, 0, -0.078), 0.013],
        [shift(rib, s * w * 0.74, -0.021, -0.088), 0.015],
        [shift(rib, s * w, -0.049, 0.018), 0.012],
        [shift(rib, s * w * 0.647, -0.069, 0.105), 0.01],
        [shift(rib, 0, -0.029, 0.127), 0.01],
      ];
      if (i === 5 || (i === 4 && s === 1)) rows.pop();
      r.sweep(rows, [0, 1, 0], skin, 0, high ? 6 : 4);
    }
  }
}

function torso(r, style, hips, chest, drape) {
  const { girth: w, skin, bone, corpse, goblin, high, rank } = style;
  const { profile, link } = r;
  const uniform = rank === 'seer' ? 0x512d46 : rank === 'regent' ? 0x692a20 : 0x513727;
  if (bone) ribcage(r, style, hips, chest);
  else {
    const b = chest[1] - hips[1];
    const c = chest[2] - hips[2];
    const x = chest[0] - hips[0];
    const shirt = corpse || rank === 'seer' || rank === 'guard';
    profile(
      ...hips,
      [
        [-0.031, 0.199 * w, 0.161 * w],
        [0.127, 0.202 * w, 0.166 * w, c * 0.13, x * 0.318],
        [b * 0.46, 0.213 * w, 0.18 * w, c * 0.282, x * 0.443],
        [b - 0.18, 0.279 * w, 0.212 * w, c * 0.605, x * 0.781],
        [b - 0.077, 0.314 * w, 0.227 * w, c * 0.843, x * 0.939],
        [b + 0.018, 0.292 * w, 0.196 * w, c, x],
        [b + 0.113, 0.174 * w, 0.156 * w, c - 0.012, x],
        [b + 0.148, 0.118 * w, 0.099 * w, c, x],
      ],
      shirt ? (corpse ? 0x554838 : uniform) : skin,
      shirt ? 15 : 17,
      high ? 13 : 8,
      3,
    );
    if (!shirt && high)
      for (const s of sides) {
        const p = shift(chest, s * 0.118 * w, -0.081, 0.163 * w);
        r.oval(...p, 0.136 * w, 0.086, 0.063 * w, skin, 17, 9);
      }
    const a = shift(hips, 0.158 * w, 0.129, 0.12 * w);
    const b1 = shift(along(hips, chest, 0.52), 0.066 * w, 0, 0.194 * w);
    const c1 = shift(chest, -0.118 * w, -0.08, 0.231 * w);
    const top = shift(chest, -0.218 * w, 0.099, 0.021);
    const strap = [
      a,
      shift(along(a, b1, 0.58), 0, 0, 0.017 * w),
      b1,
      shift(along(b1, c1, 0.57), 0, 0, 0.022 * w),
      c1,
      shift(chest, -0.169 * w, 0.026, 0.177 * w),
      top,
      shift(chest, -0.188 * w, 0.048, -0.137 * w),
      shift(chest, -0.146 * w, -0.091, -0.215 * w),
      shift(hips, 0.098 * w, 0.139, -0.152 * w),
    ];
    r.sweep(
      strap.map((p) => [p, 0.051 * w, 0.016]),
      [1, 0.6, 0],
      hide,
      37,
      high ? 7 : 5,
    );
    if (high)
      for (let i = 1; i < 4; i++) {
        const p = along(b1, c1, i * 0.25);
        r.oval(...shift(p, 0, 0, 0.017), 0.014, 0.014, 0.008, brass, 16, 6);
      }
  }
  const leather = rank === 'guard' ? iron : hide;
  const a = bone ? 0.157 : 0.226 * w;
  profile(
    ...hips,
    [
      [0.032, a, 0.831 * a],
      [0.144, a * 0.957, 0.804 * a],
    ],
    leather,
    37,
    high ? 12 : 8,
    3,
  );
  r.block(hips[0], hips[1] + 0.045, hips[2] + a * 0.812, 0.106, 0.087, 0.019, brass, 16);
  if (high) r.block(hips[0], hips[1] + 0.061, hips[2] + a * 0.812 + 0.018, 0.071, 0.056, 0.006, leather, 37);
  // Individual overlapping panels stream away from the forward leg.
  const length = rank === 'seer' ? 0.541 : goblin ? 0.167 : 0.246;
  const hem = rank === 'regent' ? brass : 0x734127;
  const count = high ? 13 : 8;
  const plait = (i, fraction) => {
    const angle = (i * 2 * Math.PI) / count;
    const r = a + 0.91 * a * fraction;
    return shift(
      hips,
      r * Math.sin(angle) + drape * fraction,
      -length * fraction + 0.036,
      r * 0.845 * Math.cos(angle),
    );
  };
  if (!bone || rank)
    for (let j = 0; j < count; j++) {
      const base = 0.76 + 0.118 * Math.sin(j * 25.761);
      const end = plait(j + 0.5, base + 0.21);
      const u = plait(j, base),
        v = plait(j + 1, base);
      r.quad(plait(j, 0), plait(j + 1, 0), v, u, tint(uniform, 0.814 + 0.104 * (j % 3)), 15);
      r.tri(u, v, end, uniform, 15);
      if (high && rank === 'regent') link(u, v, 0.008, 0.008, hem, 16, 4);
    }
}

function limb(r, style, origin, joint, end, arm) {
  const { skin, bone, high, girth: w, corpse } = style;
  if (bone) {
    r.link(origin, joint, 0.028, 0.023, skin, 0, 6);
    for (const side of sides)
      r.link(shift(joint, side * 0.016, 0, 0), shift(end, side * 0.017, 0, 0), 0.015, 0.012, skin, 0, 5);
    for (const p of [origin, joint, end]) r.oval(...p, 0.044, 0.037, 0.045, skin, 0, 6);
    return;
  }
  const size = arm ? 0.101 * w : 0.117 * w;
  const n = high ? 9 : 6;
  const cloth = arm ? skin : corpse ? 0x39362b : 0x44332b;
  if (arm) r.oval(...origin, size * 1.23, size * 1.18, size * 1.258, skin, 17, high ? 10 : 7);
  r.sweep(
    [
      [origin, size * 1.13],
      [along(origin, joint, 0.16), size * 1.233, size * 1.346],
      [along(origin, joint, 0.54), size * 0.998, size * 1.181],
      [along(origin, joint, 0.866), size * 0.776],
      [joint, size * 0.783],
      [along(joint, end, 0.271), size * 0.991, size * 1.146],
      [along(joint, end, 0.728), size * 0.733],
      [end, size * 0.567],
    ],
    [1, 0, 0],
    cloth,
    arm ? 17 : 15,
    n,
  );
  if (!corpse) {
    const from = along(joint, end, arm ? 0.381 : 0.518);
    const to = along(joint, end, 0.904);
    r.link(from, to, size * 1.099, size * 0.732, hide, 37, n);
    if (high) {
      r.link(from, along(from, to, 0.112), size * 1.118, size * 1.077, iron, 16, n);
      r.link(along(from, to, 0.886), to, size * 0.819, size * 0.784, brass, 16, n);
    }
  }
}

function fist(r, style, p, s, spread) {
  const { skin, bone, high, girth: w } = style;
  if (bone) {
    const wrist = shift(p, 0, 0.019, -0.018);
    for (let j = 0; j < 5; j++) {
      const tip = shift(wrist, s * (j - 2.179) * 0.021, j ? -0.044 : -0.021, j ? 0.05 : 0.027);
      const end = shift(tip, 0, -0.041, 0.011);
      r.link(wrist, tip, 0.009, 0.008, skin, 0, 5);
      r.link(tip, end, 0.008, 0.007, skin, 0, 5);
      r.link(end, shift(end, 0, -0.021, -0.037), 0.007, 0.004, skin, 0, 5);
    }
    return;
  }
  const t = w;
  r.oval(...p, 0.089 * t, 0.103 * t, 0.092 * t, skin, bone ? 0 : 17, high ? 9 : 6);
  const thumb = shift(p, -s * 0.089 * t, 0.024, 0.044 * t);
  r.link(thumb, shift(p, -s * 0.038 * t, -0.009, 0.084 * t), 0.03 * t, 0.021 * t, skin, 17, 5);
  for (let j = 0; j < 4; j++) {
    const root = shift(p, (j - 1.5) * 0.043 * t, -0.017 * t, 0.056 * t);
    const joint = shift(root, 0, -0.059 * t, 0.022 * t);
    const end = shift(joint, (j - 1.5) * 0.019 * t * spread, -0.042 * t, (-0.057 + spread * 0.146) * t);
    r.link(root, joint, 0.022 * t, 0.02 * t, skin, 17, 5);
    if (high) r.link(joint, end, 0.02 * t, 0.011 * t, skin, 17, 5);
  }
}

function mantle(r, style, p, s) {
  const { rank, troll, corpse, bone, girth: w, high } = style;
  if (troll || corpse || (bone && !rank) || (s === 1 && rank !== 'guard' && rank !== 'regent')) return;
  const metal = rank === 'seer' ? 0x655038 : iron;
  const trim = rank === 'guard' || rank === 'regent' ? brass : 0x857968;
  const n = high ? 10 : 7;
  const pivot = shift(p, 0.035 * s * w, 0.013, 0);
  r.profile(
    ...pivot,
    [
      [-0.065, 0.191 * w, 0.212 * w],
      [0.032, 0.193 * w, 0.211 * w],
      [0.105, 0.145 * w, 0.161 * w],
      [0.137, 0.076 * w, 0.089 * w],
      [0.145, 0, 0],
    ],
    metal,
    16,
    n,
    2,
  );
  r.profile(
    ...pivot,
    [
      [-0.067, 0.198 * w, 0.219 * w],
      [-0.038, 0.198 * w, 0.219 * w],
    ],
    trim,
    16,
    n,
  );
  for (let j = -1; j <= 1; j++) {
    const a = shift(pivot, 0.063 * s * w, 0.109, j * 0.105 * w);
    const b = shift(a, s * 0.068 * w, 0.112 - 0.036 * Math.abs(j), j * 0.047);
    r.link(a, b, 0.035, 0, trim, 16, 6);
    if (high)
      r.oval(
        ...shift(pivot, 0.085 * j, -0.004, 0.195 * w - Math.abs(j) * 0.012),
        0.015,
        0.015,
        0.012,
        brass,
        16,
        6,
      );
  }
}

export function raider(g, m) {
  const p = wildMotion(m, m.liveBody);
  const style = features(m, p);
  const { scale, girth: w, skin, troll, bone, goblin, corpse, high } = style;
  const yaw = Math.PI - (m.dir ?? 0) * Math.PI * 0.25 + (m.turn ?? 0);
  const r = anatomy(g, m.x, m.y, m.z, yaw, scale);
  const hurt = Math.max(p.recoil, m.flinch ?? 0);
  const step = p.step * (corpse ? 0.773 : 1);
  const gait = p.lift;
  const turn = m.bank ?? 0;
  const lean = (m.pitchForward ?? 0) + 0.108 * p.attack - 0.156 * hurt * (m.impactFront ?? 1);
  const feet = sides.map((s) => {
    const x = s * (troll ? 0.231 : goblin ? 0.178 : 0.174);
    const z = s * (step + 0.046 * p.attack);
    const plane = footHeight(m, x * scale, z * scale, yaw, z * (m.grade ?? 0)) / scale;
    return [x, plane + Math.max(0, gait * s) * (corpse && s === 1 ? 0.33 : 1), z];
  });
  const floor = Math.min(feet[0][1], feet[1][1]);
  const hips = [
    0.228 * gait,
    0.831 + floor + 0.357 * Math.abs(gait) - 0.055 * hurt - 0.052 * p.windup - (m.brace ?? 0),
    -0.041,
  ];
  const shiftX = turn - 0.064 * p.evade + 0.126 * gait +
    hurt * (m.impactPush != null ? 0.153 * m.impactPush : 0.04 * (m.impactSide ?? 1));
  const chest = shift(
    hips,
    shiftX,
    0.572 + (corpse ? -0.051 : 0) + 0.016 * p.breathe,
    (troll ? 0.169 : 0.084) + lean,
  );
  torso(r, style, hips, chest, (m.drape ?? 0) - turn);
  if (troll) {
    const mantle = shift(chest, 0, 0.062, -0.072);
    r.oval(...mantle, 0.387, 0.209, 0.198, tint(skin, 0.691), 27, 11);
    for (const s of sides)
      for (let i = 0; i < 6; i++) {
        const point = shift(mantle, s * (0.092 + i * 0.041), 0.169 - i * 0.013, -0.011 * i);
        const tip = shift(point, s * (0.049 + 0.008 * i), 0.114 - 0.024 * i, -0.147);
        r.link(point, tip, 0.059 - i * 0.003, 0, tint(skin, 0.429 + i * 0.039), 27, 6);
      }
  }
  const head = shift(
    chest,
    shiftX * 0.36 + (corpse ? 0.041 : 0),
    0.229 - (troll ? 0.119 : corpse ? 0.041 : 0) - 0.073 * hurt - 0.052 * p.windup,
    (troll ? 0.318 : 0.166) + lean * 0.356,
  );
  r.link(shift(chest, 0, 0.041, 0), head, 0.137 * w, 0.115 * w, skin, bone ? 0 : 17, high ? 9 : 6);
  const pos = r.point(...head);
  const look = p.look * 0.48 + (m.follow ?? 0) - 0.082 * p.attack;
  const h = anatomy(
    g,
    pos[0],
    pos[1],
    pos[2],
    yaw + look,
    scale * (goblin ? 1.151 : troll ? 1.124 : bone ? 0.814 : corpse ? 0.854 : 1),
    corpse ? [0.83, 1.08, 0.931] : goblin ? [0.932, 0.973, 0.982] : undefined,
  );
  raiderHead(h, style, {
    snarl: Math.max(p.attack, hurt * 0.72),
    lid: Math.max(p.quiver * 0.55, hurt * 0.85, 0),
    sway: turn + step * 0.067 + 0.023 * p.breathe,
  });
  for (const s of sides) {
    const hip = shift(hips, s * 0.125 * w, 0.016, 0);
    const foot = feet[(s + 1) / 2];
    const ankle = shift(foot, 0, 0.092, 0);
    const knee = hinge(hip, ankle, 0.421, 0.427, [s * 0.28, 0, 1]).joint;
    limb(r, style, hip, knee, ankle, false);
    if (bone) {
      r.link(ankle, shift(foot, 0, 0.031, -0.023), 0.026, 0.039, skin, 0, 6);
      for (let i = -2; i <= 2; i++)
        r.link(ankle, shift(foot, i * 0.019, 0.012, 0.164 - i * i * 0.005), 0.011, 0.008, skin, 0, 5);
    } else
      r.profile(
        ...foot,
        [
          [0, 0.098 * w, 0.147, 0.041],
          [0.036, 0.106 * w, 0.155, 0.046],
          [0.088, 0.091 * w, 0.147, 0.035],
          [0.144, 0.079 * w, 0.073, 0],
        ],
        troll ? skin : 0x37291f,
        troll ? 17 : 37,
        high ? 9 : 6,
        3,
      );
    const shoulder = shift(
      chest,
      s * 0.265 * w,
      0.012 - 0.062 * (corpse && s === 1 ? 1 : 0),
      s * (0.175 * step + 0.081 * p.windup - 0.106 * p.attack),
    );
    const strike = s === -1 || corpse || m.action === 'cast' ? p.attack : p.guard;
    const prepare = s === -1 ? p.windup : 0;
    const arm = troll ? 0.491 : 0.369;
    const reach = shift(
      shoulder,
      s * (0.132 * w + 0.101 * prepare - 0.291 * strike),
      -(arm * 1.453) + (corpse ? 0.351 : 0) + 0.426 * strike + 0.271 * prepare + 0.102 * hurt,
      0.21 - s * step * 0.727 + (corpse ? 0.298 : 0) + 0.586 * strike - 0.219 * prepare,
    );
    const { joint, end } = hinge(shoulder, reach, arm, arm * 0.965, [s * 0.763, -0.629, -0.839]);
    limb(r, style, shoulder, joint, end, true);
    mantle(r, style, shoulder, s);
    fist(r, style, end, s, corpse || m.action === 'cast' ? 1 : 0);
  }
}
