import { contactProfile, contactSide, guardSide, guardYield, GUARD_CONTACT_MS, GUARD_MS } from './diorama-contact.js';

// All effects are submitted through a single bounded depth-tested pass.
// The hot centre is a circular sprite, the halo and embers occupy actual
// world positions. A closer wall therefore hides each independently.
const gold = [1, 0.79, 0.37];
const pearl = [1, 0.93, 0.77];
export function pathPoint(a, b, u) {
  const x = b[0] - a[0],
    z = b[2] - a[2];
  const d = Math.max(0.001, Math.hypot(x, z));
  const contact = 1 - Math.min(0.34 / d, 0.28);
  const trail = Math.sin(Math.PI * u);
  const side = Math.min(d, 1) * (0.32 * trail + 0.046 * Math.sin(u * Math.PI * 3));
  return [
    a[0] + x * u * contact - (z / d) * side,
    a[1] + (b[1] - a[1]) * u + 0.215 * trail + u * 0.095,
    a[2] + z * u * contact + (x / d) * side,
  ];
}

export function paintBolt(emit, a, b, at, c, t, fade, ember) {
  const s = Math.min(1, t / 0.705);
  const burst = Math.max(0, (t - 0.705) / 0.295);
  const energy = fade * (1 - burst);
  // A negative size selects the plasma shader. It does not change the
  // packed eight-float vertex format used by the world effects buffer.
  emit(at, c, -(0.46 + 0.38 * burst), energy * 0.83);
  emit(at, c, 0.98 + burst, energy * 0.2);
  for (let i = 1; i <= 38; i++) {
    const d = i / 38,
      u = s - d * 0.42;
    if (u < 0) break;
    const p = pathPoint(a, b, u);
    const phi = 3.65 * i + 18 * t;
    const width = 0.13 * d;
    p[0] += Math.cos(phi) * width;
    p[1] += (Math.sin(phi) + 0.4) * width;
    p[2] += Math.sin(phi * 2) * width;
    emit(p, c, 0.112 * (1 - d) + 0.029, 0.126 * (1 - d) * energy);
    if (i % 2 === 0) {
      p[0] += 0.12 * Math.cos(phi);
      p[1] += 0.087 + 0.17 * Math.sin(phi);
      emit(p, ember ? gold : c, 0.029 + 0.045 * (1 - d), 0.94 * energy);
    }
  }
  if (!burst) return;
  for (let i = 0; i < 60; i++) {
    const angle = i * 2.399963,
      elevation = i / 30 - 0.98;
    const d = (0.45 + 0.36 * Math.sin(5.36 * i) ** 2) * Math.sqrt(burst);
    const r = d * Math.sqrt(1 - elevation * elevation);
    const offset = Math.sin(angle) * r;
    const p = [at[0] + Math.cos(angle) * r, at[1] + d * elevation - 0.32 * burst * burst, at[2] + offset];
    emit(p, i % 3 === 0 && ember ? gold : c, 0.108 * (1 - burst) + 0.029, fade * 0.96);
  }
}

export function paintSwing(emit, a, b, t, fade, style = 'sweep', actor) {
  const x = b[0] - a[0],
    z = b[2] - a[2],
    d = Math.hypot(x, z);
  if (d < 0.18 || d > 3.1) return;
  const overhead = style === 'overhead',
    forwardStrike = style === 'jab' || style === 'punch';
  const fist = style === 'punch' || style === 'hook';
  // Accelerate out of the wind-up. The trail fades at the end of the
  // follow-through and never creates an impact on the receiving actor.
  const beat = Math.min(1, t * (fist ? 1.39 : overhead ? 1.063 : 1.17));
  const f = beat * beat * (3 - 2 * beat);
  const trail = actor?.gear?.[1] ?? actor?.gear?.[2];
  const tip = trail ? contactProfile(actor, true, trail).tip : pearl;
  const weight = 0.52 + 0.48 * Math.sin(f * Math.PI);
  for (let i = 0; i < 40; i++) {
    const u = f - i * 0.014;
    if (u < 0) break;
    const sweep = Math.sin(u * Math.PI);
    const side = forwardStrike
      ? 0.095 * (1 - u)
      : (overhead ? 0.088 : style === 'hook' ? -0.326 : 0.46) * Math.cos(u * Math.PI) * Math.min(d, 1);
    const forward = forwardStrike ? 0.29 + u * (fist ? 0.352 : 0.513) : 0.56 + 0.15 * sweep;
    const height = overhead
      ? 0.911 - 0.987 * u + 0.193 * sweep
      : forwardStrike
        ? 0.224 + 0.102 * sweep
        : 0.48 - (style === 'mounted' ? 0.59 : 0.29) * u + 0.18 * sweep;
    const p = [
      a[0] + x * forward - (side * z) / d,
      a[1] + (b[1] - a[1]) * forward + height,
      a[2] + z * forward + (side * x) / d,
    ];
    const glow = (1 - i / 40) * fade * weight;
    emit(p, i < 6 || fist ? pearl : tip, 0.048 + 0.048 * sweep, glow * (fist ? 0.18 : 0.41));
    if (!fist && i % 3 === 0) emit(p, tip, 0.151, 0.093 * glow);
  }
}

// Only a confirmed hit or a block animation reaches this function. Anchor
// the response to the defender's pose, including the raised shield hand.
export function paintContact(emit, [x, y, z], t, fade, m, amount, guard, bearing) {
  const yaw = ((4 - (m?.dir ?? 4)) * Math.PI) / 4 + (m?.turn ?? 0);
  const dx = bearing?.x ?? Math.sin(yaw),
    dz = bearing?.z ?? Math.cos(yaw);
  const side = guard ? guardSide(m) : contactSide(m?.serial, amount);
  const surface = contactProfile(m, guard, guard ? m?.gear?.[side > 0 ? 1 : 2] : undefined);
  const { tip, grain, speed, gravity, hardness, trail } = surface;
  const energy = guard ? 0.74 : Math.min(1.43, 0.44 + Math.sqrt(Math.max(0, amount ?? 0)) * 0.124);
  const recoil = guard ? guardYield(m, (GUARD_CONTACT_MS + (GUARD_MS - GUARD_CONTACT_MS) * t) / GUARD_MS) : 0;
  const reach = guard ? 0.486 - 0.16 * recoil : 0.174 + 0.032 * hardness;
  const offset = side * (guard ? 0.164 + 0.105 * recoil : bearing ? 0.025 : 0.108);
  const h = guard ? 0.251 - 0.063 * recoil : 0.083;
  const at = (d, u, v) => [
    x + dx * (reach + d) + dz * (u + offset),
    y + h + v,
    z + dz * (reach + d) - dx * (u + offset),
  ];
  const centre = at(0, 0, 0);
  const snap = Math.max(0, 1 - t * (3.25 + 2.25 * hardness));
  if (snap > 0) emit(centre, tip, 0.151 + 0.247 * (1 - snap), snap * energy * (0.31 + 0.47 * hardness));
  if (guard && t < 0.67) {
    const spread = 0.074 + 0.235 * Math.sqrt(t);
    for (let i = 0; i < 15; i++) {
      const a = (i / 14) * 3.48 + t * 0.77;
      emit(
        at(0, spread * Math.cos(a), spread * Math.sin(a)),
        i % 4 ? tip : grain,
        0.042,
        0.417 * fade * (1 - t),
      );
    }
  }
  const count = guard ? Math.min(10, surface.count) : surface.count;
  const seed = (m?.serial ?? 0) % 29;
  for (let i = 0; i < count; i++) {
    const angle = i * 2.39996 + seed * 0.37;
    const strength = (0.37 + 0.49 * Math.cos(i * 7.7 + seed) ** 2) * energy * speed;
    const vx = strength * Math.sin(angle);
    const vy = strength * (0.62 + Math.cos(angle));
    const depth = (0.33 + 0.36 * Math.sin(i * 3.71)) * speed;
    for (let k = 0; k < trail; k++) {
      const u = Math.max(0, t - k * (0.035 + 0.041 * (1 - hardness)));
      const p = at(depth * u, vx * u, Math.max(-0.94, vy * u - gravity * u * u));
      const ink = k === 0 && i % 3 ? tip : grain;
      const radius = 0.035 + 0.024 * hardness - 0.011 * k + (0.155 - 0.142 * hardness) * u;
      emit(p, ink, radius, fade * (0.51 + 0.43 * hardness) * (1 - k / trail) * (1 - u * 0.92));
    }
  }
  if (hardness > 0.93 && snap > 0) return { centre, tip, power: snap * energy * 0.57 };
}

export function paintStorm(emit, at, c, t, fade) {
  const seed = Math.floor(t * 9);
  for (let i = 0; i < 156; i++) {
    const y = i * 0.043,
      d = Math.min(1, y * 1.35);
    const x =
      (0.094 * Math.sin(y * 5 + seed) + 0.044 * Math.cos(y * 14 + seed) + 0.14 * Math.sin(y * 2.3)) * d;
    const z = Math.sin(y * 4 + seed) * d * 0.11;
    const p = [at[0] + x, at[1] + y, at[2] + z];
    emit(p, c, 0.19, fade * 0.81);
    if (i % 3 === 0) emit(p, c, 0.46, fade * 0.17);
    if (i > 10 && i < 57) {
      const r = 1 - (i - 10) / 47;
      for (const sign of [-1, 1]) {
        emit([p[0] + sign * r * 0.87, p[1] + r * 0.23, p[2] + r * 0.19], c, 0.076, fade * 0.65 * (1 - r));
      }
    }
  }
  emit(at, c, 1.56, 0.58 * fade);
}
