import { guardSide, guardYield } from './diorama-contact.js';

// Inverse-kinematic targets for the hands. Use a stock animation group first,
// then a conservative hint for shards that send only a swing or a combat cue.
export function swingStyle(action, gear = {}) {
  if (action === 14 || action === 'attack2HJab') return 'jab';
  if (action === 12 || action === 'attack2H') return 'overhead';
  if (action === 13 || action === 'attack2HWide') return 'sweep';
  if (action === 10 || action === 'attackUnarmed') return 'punch';
  if (action === 11 || action === 'attackUnarmed2') return 'hook';
  if (action === 26 || action === 'rideAttack') return 'mounted';
  const lead = gear[1] ?? gear[2];
  if (!lead) return 'punch';
  if (/spear|pike|lance|fork|kryss|dagger|staff/.test(lead.name)) return 'jab';
  if (/axe|maul|hammer|mace|club|halberd/.test(lead.name)) return 'overhead';
  return 'sweep';
}
export function armTarget(target, m, pose, side, held) {
  const idle = m.idle ?? 0;
  const active = m.action;
  if (!active && !m.warMode && !m.mounted) {
    if (m.sitting) target = [side * 0.203, 0.986, 0.337];
    if (m.activity === 'working') {
      target = side === 1 ? [0.144, 1.228 + idle * 0.242, 0.454 - idle * 0.069] : [-0.135, 1.029, 0.372];
    } else if (m.activity === 'reading') {
      target = [side * 0.139, 1.166 + idle * 0.014, 0.367];
    } else if (m.activity === 'talking' || m.talking) {
      target = [side * (0.223 + 0.086 * idle), 1.041 + side * idle * 0.121, 0.315 + side * idle * 0.06];
    } else if (m.activity === 'guarding' && !held) target = [side * 0.074, 1.136 - side * 0.066, 0.236];
    else if (m.activity === 'resting' && !m.sitting) target = [side * 0.208, 0.921, 0.152];
  }
  if (active === 'attack') {
    const a = pose.attack,
      wind = pose.windup;
    const style = m.style ?? swingStyle(null, m.gear);
    const lead = !m.gear?.[1] && m.gear?.[2] ? -1 : style === 'hook' ? -1 : 1;
    if (side === lead) {
      if (style === 'overhead')
        target = [side * (0.222 - 0.089 * a), 1.276 + 0.471 * wind - 0.174 * a, 0.198 + 0.452 * a];
      else if (style === 'jab' || style === 'punch')
        target = [side * (0.206 - 0.114 * a), 1.26 + a * 0.081, 0.292 - 0.093 * wind + 0.419 * a];
      else
        target = [
          side * (0.341 + 0.216 * wind - 0.442 * a),
          1.294 + 0.181 * wind - (m.mounted ? 0.31 : 0.124) * a,
          0.284 + 0.246 * a,
        ];
    } else if (!held) target = [side * 0.184, 1.268 + wind * 0.054, 0.244 + 0.069 * wind];
    else target = [side * 0.274, 1.157, 0.379 - 0.081 * a];
  }
  if (active === 'block') {
    const leading = side === guardSide(m);
    const cover = pose.guard * (leading ? 1 : 0.47);
    const recoil = leading ? guardYield(m, (m.frame ?? 0) / (m.frames || 8)) : 0;
    target = [side * (0.266 - 0.137 * cover + recoil * 0.105), 1.143 + cover * 0.29 - recoil * 0.063,
      0.333 + cover * 0.177 - recoil * 0.16];
  }
  if (active === 'dodge') target = [side * (0.296 + pose.evade * 0.106), 1.176 - 0.18 * pose.evade, 0.265];
  if (active === 'hit')
    target = [side * (0.244 + pose.recoil * 0.132), 1.143 + pose.recoil * 0.227,
      0.273 - 0.24 * pose.recoil * (m.impactFront ?? 1)];
  if (m.contact && !m.sitting && active !== 'cast' && active !== 'archery' && active !== 'attack') {
    // The struck arm yields before its opposite. Solve the hand target
    // before elbow and grip placement to keep equipped items attached.
    const recoil = m.contact * (side === m.impactSide ? 1 : 0.49);
    target[0] += (side * 0.055 + (m.impactPush ?? 0) * 0.132) * recoil;
    target[1] -= 0.081 * recoil;
    target[2] -= 0.099 * recoil * (m.impactFront ?? 1);
  }
  if (m.equip != null && !active) {
    const t = 1 - m.equip;
    target = [target[0] + side * 0.067 * t, target[1] * (1 - t) + 0.842 * t, target[2] * (1 - t) + 0.112 * t];
  }
  return target;
}

// Empty scabbard, belt pouch and lacing remain attached to the pelvis as
// the upper body turns. The actual held item always comes from equipment.
export function beltDetails(r, m, pose, hide, edge) {
  const { link, quad, tri } = r;
  const sway = pose.step * 0.238 + pose.guard * 0.048;
  const held = m.gear?.[1] ?? m.gear?.[2];
  if (/sword|blade|katana|cutlass|saber|kryss|dagger|scimitar/.test(held?.name)) {
    const short = /kryss|dagger/.test(held.name);
    const top = [-0.237, 0.901, 0.097],
      tip = [-0.298, short ? 0.613 : 0.421, (short ? -0.193 : -0.434) + sway];
    link(top, tip, 0.049, 0.033, hide, 3, 6);
    link(top, [-0.241, 0.864, 0.059], 0.057, 0.056, edge, 16, 6);
    link(tip, [tip[0], tip[1] - 0.038, tip[2] - 0.033], 0.036, 0.013, edge, 16, 5);
  }
  const fitted = m.detailTier != null && !m.bindSkin;
  if ((m.portrait || m.avatarLod === 2) && !m.bindSkin) {
    const x = 0.178 + sway * 0.043;
    const z = 0.11 + Math.abs(sway) * 0.229;
    r.profile(
      x,
      0,
      z,
      [
        [0.742, 0.044, 0.04],
        [0.751, 0.068, 0.062],
        [0.781, 0.072, 0.064],
        [0.839, 0.068, 0.056],
        [0.885, 0.061, 0.049],
        [0.91, 0.055, 0.041],
      ],
      hide,
      37,
      m.portrait ? 18 : 10,
      3,
    );
    r.profile(
      x,
      0,
      z,
      [
        [0.818, 0.072, 0.066],
        [0.839, 0.073, 0.064],
        [0.891, 0.065, 0.054],
        [0.91, 0.061, 0.044],
      ],
      0x68442d,
      37,
      m.portrait ? 18 : 10,
      1,
    );
    const flap = (t, s) => [x + 0.057 * t, 0.811 + 0.026 * t * t + s, z + 0.067 - 0.028 * t * t];
    if (m.portrait)
      for (let i = 0; i < 14; i++) {
        const a = i / 7 - 1,
          b = (i + 0.68) / 7 - 1;
        link(flap(a, 0.012), flap(b, 0.012), 0.0014, 0.0014, 0xc3a475, 40, 4);
      }
    r.oval(...flap(0, 0.01), 0.009, 0.01, 0.006, edge, 16, 10);
    if (!m.gear?.[12]) {
      r.block(0, 0.9, 0.188, 0.058, 0.035, 0.005, 0x513428, 37);
      r.block(0.008, 0.918, 0.193, 0.05, 0.004, 0.005, edge, 16);
      for (const s of [-1, 1]) {
        r.block(s * 0.031, 0.895, 0.191, 0.006, 0.047, 0.005, edge, 16);
        r.block(0, 0.916 + s * 0.02, 0.191, 0.068, 0.006, 0.005, edge, 16);
        for (let i = 0; i < 3; i++) {
          const a = 0.27 + i * 0.188;
          r.oval(s * 0.211 * Math.sin(a), 0.92, 0.17 * Math.cos(a), 0.005, 0.005, 0.006, edge, 16, 6);
        }
      }
    }
    return;
  }
  const flap = [0.178 + sway * 0.043, 0.806, (fitted ? 0.168 : 0.155) + Math.abs(sway) * 0.229];
  const a = [0.225, 0.832, fitted ? 0.161 : 0.145],
    b = [0.126, 0.849, fitted ? 0.162 : 0.148];
  quad([0.128, 0.932, fitted ? 0.151 : 0.118], [0.223, 0.906, fitted ? 0.142 : 0.065], a, b, hide, 3);
  tri(a, b, flap, hide, 3);
  link(flap, [flap[0], flap[1] + 0.023, flap[2]], 0.012, 0.013, edge, 16, 4);
}
