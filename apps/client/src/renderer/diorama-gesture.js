import { swingStyle } from './diorama-action.js';
import { guardSide, guardYield } from './diorama-contact.js';
import { gripPitch, gripStyle, wield } from './diorama-grip.js';
import { isFolio, openFolio } from './diorama-folio.js';
import { castPath, schoolSeal } from './diorama-signs.js';
import { drawHandOverride } from './diorama-hand-model.js';
import { anatomy } from './diorama-anatomy.js';
import { hand, sleeve, wristAt } from './diorama-hand.js';
import { armMetal, LEATHER, wearSurface } from './diorama-outfit.js';
import { armament, archeryItem, fabric, moonArc, lantern, isLantern, wristWear } from './diorama-wardrobe.js';

function cameraArm(r, actor, p, side, cast, reach, extension = reach) {
  const gear = actor.gear ?? {};
  const held = gear[side > 0 ? 1 : 2];
  const mode = cast ? 'cast' : held ? 'grip' : 'fist';
  const pitch = mode === 'grip' ? gripPitch(gripStyle(held, side), extension) : 0;
  const wrist = wristAt(p, side, mode, pitch);
  const glove = gear[7];
  const skin = fabric(glove, glove ? 0x594431 : (actor.color ?? 0xba815d));
  const outer = gear[22] ?? gear[19] ?? gear[13] ?? gear[5];
  const cloth = fabric(outer, 0x534135);
  // Keep the forearm outside the torso as the hand crosses the lens.
  // A casting palm opens upward, while a punch rolls the elbow outward.
  const across = Math.max(0, 0.301 - p[0] * side);
  const elbow = [
    side * (0.418 + reach * (cast ? 0.017 : 0.039) + 0.078 * across),
    -0.417 + reach * (cast ? 0.022 : 0.069),
    0.177 + 0.058 * across,
  ];
  const plated = armMetal(gear[19]);
  // Visible robes cover sleeves. Their dyed fabric reaches the cuffs.
  const cuff = gear[22] ? cloth : fabric(gear[19], 0x56372b);
  sleeve(
    r,
    elbow,
    wrist,
    cloth,
    cuff,
    wearSurface(outer),
    2,
    plated && !gear[22],
    cast,
    gear[22] || gear[19] ? wearSurface(outer) : undefined,
    outer?.wear,
  );
  hand(r, p, side, mode, skin, wearSurface(glove, glove ? LEATHER : 17), 2, reach, r.fineHands, 0, pitch);
  wristWear(r, actor, side, wrist, p, elbow, true, mode);
}

function restPalm(actor, item, side) {
  const t = 1 - (actor.equip ?? 1);
  return [
    side * ((item ? 0.391 : 0.303) + 0.091 * t),
    (isLantern(item) ? -0.012 : item ? -0.213 : -0.301) - 0.414 * t,
    0.689 - 0.254 * t,
  ];
}

// Start and finish an action exactly at the held socket. Unarmed hands
// enter from below the lens when there is no corresponding idle mesh.
export function gesturePalm(actor, item, side, t, target) {
  const f = Math.min(1, Math.max(0, t / 0.217), Math.max(0, (1 - t) / 0.241));
  if (f === 1) return target;
  const blend = f * f * (3 - 2 * f);
  const idle = item || actor.warMode ? restPalm(actor, item, side) : [side * 0.366, -0.571, 0.458];
  return idle.map((v, i) => v + (target[i] - v) * blend);
}

// The idle mesh stays cached until a new item, hue or hand animation replaces it.
export function drawHeld(g, actor) {
  if (!actor?.humanoid || actor.ghost) return null;
  const gear = actor.gear ?? {};
  const kind = armament(gear);
  if (kind === 'unarmed' && !actor.warMode) return null;
  const r = anatomy(g, 0, 0, 0, 0);
  r.fineHands = g.remaining >= 2400 && !gear[1]?.custom && !gear[2]?.custom;
  for (const side of [-1, 1]) {
    const item = gear[side === 1 ? 1 : 2];
    if (!item && kind !== 'unarmed') continue;
    const lanternHeld = isLantern(item);
    const p = restPalm(actor, item, side);
    cameraArm(r, actor, p, side, false, 0);
    if (!item || drawHandOverride(r, p, item, 0, 0.86)) continue;
    if (isFolio(item)) openFolio(r, p, item, side, 0.84);
    else if (lanternHeld) lantern(r, p, item);
    else if (archeryItem(item)) moonArc(r, p, 0.72, 0, item.color);
    else wield(r, p, item, side, 0, 0.86);
  }
  return g.finish();
}

// Camera space, +Z towards the aim point. Keep the centre clear when
// extending the arm so that small creatures remain visible.
export function drawGesture(g, player, motion) {
  if (!player?.humanoid || player.ghost || !motion) return;
  const gear = player.gear ?? {};
  const archery = motion.kind === 'archery' || (motion.kind === 'attack' && armament(gear) === 'archery');
  const cast = motion.kind === 'cast',
    t = Math.max(0, Math.min(1, motion.t ?? 0));
  const reach = Math.sin(Math.PI * Math.pow(t, cast ? 0.78 : 0.67));
  const r = anatomy(g, 0, 0, 0, 0),
    { oval, tri } = r;
  r.fineHands = g.remaining >= 2400 && !gear[1]?.custom && !gear[2]?.custom;
  const react = ['block', 'dodge', 'hit'].includes(motion.kind);
  const style = player.style ?? (player.mounted ? 'mounted' : swingStyle(null, gear));
  const loose = t < 0.63 ? 1 - (1 - t / 0.63) ** 2 : Math.exp(-34 * (t - 0.63));
  const other =
    archery &&
    gesturePalm(player, gear[1], 1, t, [0.246 - 0.154 * reach, -0.283 + 0.164 * reach, 0.52 - 0.147 * loose]);
  const offhand = gear[2];
  const leftLeads = !gear[1] && offhand && !isLantern(offhand) && !/shield|buckler/.test(offhand.name);
  const pair = player.warMode && !gear[1] && !gear[2];
  for (const s of cast || archery || offhand || react || pair || style === 'hook' ? [-1, 1] : [1]) {
    const item = gear[s > 0 ? 1 : 2];
    if (cast && isFolio(item)) {
      const p = gesturePalm(player, item, s, t, [
        s * (0.391 - reach * 0.116),
        -0.213 - 0.012 * reach,
        0.689 - 0.098 * reach,
      ]);
      cameraArm(r, player, p, s, false, reach);
      if (!drawHandOverride(r, p, item, reach, 0.84))
        openFolio(r, p, item, s, 0.84, t, motion.tint ?? 0x79c6ce);
      continue;
    }
    let x = s * (0.38 - reach * (cast ? 0.115 : 0.26)),
      y = -0.44 + reach * (cast ? 0.28 : 0.34),
      z = 0.24 + reach * (cast ? 0.27 : 0.45);
    if (react) {
      const leading = motion.kind === 'block' && s === guardSide(player);
      const cover = motion.kind === 'block' ? reach * (leading ? 1 : 0.424) : 0;
      const recoil = leading ? guardYield(player, t) : 0;
      const stagger = motion.kind === 'hit' ? reach : 0;
      const sidestep = motion.kind === 'dodge' ? reach : 0;
      const lamp = isLantern(item);
      const hand = gesturePalm(player, item, s, t, [
        s * (0.375 - 0.184 * cover + 0.125 * stagger + 0.092 * recoil) - sidestep * 0.171 +
          (motion.impactPush ?? 0) * 0.112 * stagger,
        (lamp ? -0.012 : -0.224) + 0.196 * cover - 0.119 * stagger - 0.063 * sidestep - 0.058 * recoil,
        0.666 + 0.026 * cover - (motion.impactFront ?? 1) * 0.238 * stagger - 0.152 * sidestep - 0.128 * recoil,
      ]);
      cameraArm(r, player, hand, s, false, cover, cover * 0.284);
      if (item && !drawHandOverride(r, hand, item, cover * 0.284, 0.86)) {
        if (lamp) lantern(r, hand, item);
        else if (archeryItem(item)) moonArc(r, hand, 0.72, 0, item.color);
        else wield(r, hand, item, s, cover * 0.284, 0.86);
      }
      continue;
    }
    if (archery) {
      if (s > 0) [x, y, z] = other;
      else {
        x = -0.267 + 0.078 * reach;
        y = -0.334 + 0.254 * reach;
        z = 0.526 + 0.311 * reach;
        const glow = loose > 0.196 ? [other[0] - 0.031, other[1] + 0.029, other[2] + 0.086] : null;
        const bow = gear[2] ?? gear[1];
        const p = gesturePalm(player, bow, s, t, [x, y, z]);
        [x, y, z] = p;
        if (!bow || !drawHandOverride(r, p, bow, loose, 0.752)) moonArc(r, p, 0.752, loose, bow?.color, glow);
      }
    }
    if (!cast && !archery) {
      if (s !== (leftLeads || style === 'hook' ? -1 : 1)) {
        if (!item) {
          if (pair)
            cameraArm(
              r,
              player,
              gesturePalm(player, item, s, t, [s * 0.243, -0.231 + 0.078 * reach, 0.582]),
              s,
              false,
              0,
            );
          continue;
        }
        // A shield or a light in the other hand stays visible as the
        // leading arm moves. Keep both accessories clear of the reticle.
        const lamp = isLantern(item);
        const p = [s * (0.391 + 0.033 * reach), (lamp ? -0.012 : -0.213) + reach * 0.017, 0.689];
        cameraArm(r, player, p, s, false, 0);
        if (!drawHandOverride(r, p, item, 0, 0.86)) {
          if (lamp) lantern(r, p, item);
          else wield(r, p, item, s, 0, 0.86);
        }
        continue;
      }
      // The leading hand crosses the lower part of the view before returning.
      const sweep = Math.sin(Math.PI * t);
      x = s * (0.37 - (0.18 + 0.21 * t) * sweep);
      y = -0.31 + 0.193 * reach;
      z = 0.533 + 0.265 * reach;
      if (style === 'jab' || style === 'punch') {
        x = s * (0.322 - 0.227 * reach);
        y = -0.268 + 0.135 * reach;
        z = 0.421 + 0.447 * reach;
      } else if (style === 'overhead') {
        const windup = Math.max(0, Math.sin(t * 5.7));
        const smash = Math.sin(Math.PI * t * t);
        x = s * (0.332 - 0.183 * smash);
        y = -0.218 + 0.302 * windup - 0.047 * smash;
        z = 0.514 - 0.054 * windup + 0.293 * smash;
      } else if (style === 'mounted') {
        x += s * 0.174 * reach;
        y -= 0.098 * reach;
      }
    }
    if (cast) [x, y, z] = castPath(motion.school, s, t, reach);
    if (!archery) [x, y, z] = gesturePalm(player, item, s, t, [x, y, z]);
    const p = [x, y, z];
    cameraArm(r, player, p, s, cast, reach);
    if (!cast && !archery && item && !drawHandOverride(r, p, item, reach, 0.84)) {
      if (isLantern(item)) lantern(r, p, item);
      else wield(r, p, item, s, reach, 0.84);
    }
    if (cast) {
      const pulse = reach * reach;
      const col = motion.tint ?? 0x79c6ce;
      const point = (i, r, z0) => [
        x + Math.sin(i * 0.392699) * r,
        y + 0.097 + Math.cos(i * 0.392699) * r,
        z + 0.207 + z0,
      ];
      if (pulse > 0.003) {
        if (schoolSeal(r, motion.school, point, col, s, t, pulse)) continue;
        for (let j = 0; j < 32; j++) {
          const a = j * 0.5 + s * t * 4.8;
          const ray = (p, r) => point(p, r * pulse, 0.006);
          r.quad(ray(a, 0.124), ray(a + 0.5, 0.124), ray(a + 0.5, 0.122), ray(a, 0.122), col, 18);
          r.quad(ray(a, 0.108), ray(a + 0.5, 0.108), ray(a + 0.5, 0.106), ray(a, 0.106), 0xffd989, 1);
          if (j % 4 === 0) {
            const h = ray(a, 0.144),
              base = ray(a, 0.097);
            tri(h, ray(a - 0.165, 0.121), base, 0xf9e1ac, 1);
            tri(base, ray(a + 0.165, 0.121), h, col, 18);
            const d = -a + 3;
            tri(ray(d, 0.046), ray(d + 0.347, 0.067), ray(d + 1.94, 0.085), col, 18);
            tri(ray(d + 0.119, 0.088), ray(d + 0.713, 0.088), ray(d + 0.491, 0.105), col, 18);
          } else {
            tri(ray(a, 0.119), ray(a - 0.18, 0.111), ray(a + 0.14, 0.113), col, 1);
          }
          if (j % 3 === 0) {
            const b = a * 0.937 + 4;
            tri(ray(b, 0.047), ray(b + 0.191, 0.016), ray(b + 0.339, 0.039), col, 1);
            const u = a + t * 11,
              d = 0.156 + 0.014 * Math.sin(t * 8 + j);
            tri(ray(u, d), ray(u + 0.091, d + 0.011), ray(u + 0.18, d + 0.003), 0xf7eacb, 1);
          }
        }
        oval(x, y + 0.097, z + 0.217, 0.017 * pulse, 0.02 * pulse, 0.014 * pulse, 0xffebc3, 1, 6);
      }
    }
  }
  return g.finish();
}
