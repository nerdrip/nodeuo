// Visual responses for visible materials only. The classic damage event
// has no source. Modern packets may name a visible attacker.
const profiles = {
  metal: {
    tip: [0.74, 0.866, 1],
    grain: [1, 0.731, 0.28],
    speed: 1.04,
    gravity: 1.31,
    hardness: 1,
    count: 13,
    trail: 3,
  },
  stone: {
    tip: [0.897, 0.865, 0.716],
    grain: [0.59, 0.563, 0.518],
    speed: 0.76,
    gravity: 1.56,
    hardness: 0.84,
    count: 10,
    trail: 2,
  },
  wood: {
    tip: [0.981, 0.79, 0.448],
    grain: [0.653, 0.397, 0.183],
    speed: 0.96,
    gravity: 1.31,
    hardness: 0.63,
    count: 11,
    trail: 3,
  },
  leather: {
    tip: [0.839, 0.566, 0.293],
    grain: [0.657, 0.482, 0.343],
    speed: 0.62,
    gravity: 0.79,
    hardness: 0.33,
    count: 8,
    trail: 2,
  },
  fabric: {
    tip: [0.834, 0.746, 0.634],
    grain: [0.637, 0.589, 0.527],
    speed: 0.476,
    gravity: 0.35,
    hardness: 0.12,
    count: 7,
    trail: 2,
  },
  hide: {
    tip: [0.87, 0.631, 0.453],
    grain: [0.69, 0.537, 0.433],
    speed: 0.64,
    gravity: 0.74,
    hardness: 0.23,
    count: 7,
    trail: 2,
  },
};

export function contactMaterial(actor, guard = false, explicitItem) {
  const item =
    explicitItem ??
    (guard
      ? (actor?.gear?.[2] ?? actor?.gear?.[1])
      : (actor?.gear?.[13] ?? actor?.gear?.[22] ?? actor?.gear?.[19] ?? actor?.gear?.[5]));
  // Explicit catalogue finishes outrank names, which in turn outrank
  // stock artwork IDs on shards that replace the underlying graphics.
  const { surface, name = '', id } = item ?? {};
  if (surface === 3) return 'wood';
  if (surface === 4) return 'stone';
  if (surface === 37) return 'leather';
  if (surface === 16 || surface === 38 || surface === 39) return 'metal';
  if (surface === 15 || surface === 40) return 'fabric';
  if (/wood|bark|timber|stave|staff/i.test(name)) return 'wood';
  if (/leather|studded|hide/i.test(name)) return 'leather';
  if (/stone|granite|marble/i.test(name)) return 'stone';
  if (/steel|metal|plate|chain|ringmail|scale|buckler|iron|bronze/i.test(name)) return 'metal';
  if (/cloth|robe|shirt|tunic|vest|silk/i.test(name)) return 'fabric';
  if (id === 0x1b7a) return 'wood';
  if (id >= 0x13c5 && id <= 0x13e2) return 'leather';
  if (
    (id >= 0x1b72 && id <= 0x1b7b) ||
    (id >= 0x13bb && id <= 0x13c4) ||
    (id >= 0x13e5 && id <= 0x13f2) ||
    (id >= 0x1408 && id <= 0x141a) ||
    (id >= 0x2641 && id <= 0x2648)
  )
    return 'metal';
  if (guard && item) return 'metal';
  if (actor?.species === 'golem' || actor?.species === 'earth elemental') return 'stone';
  return actor?.species === 'dragon' || actor?.species === 'wyvern' ? 'leather' : 'hide';
}

export function contactProfile(actor, guard, explicitItem) {
  return profiles[contactMaterial(actor, guard, explicitItem)];
}

export function contactSide(serial, amount) {
  return (serial ^ Math.floor(amount)) & 1 ? 1 : -1;
}

// Keep only the incoming bearing at contact. Neither a later turn nor
// the attacker leaving the scene should drag a spark across the victim.
export function incomingBearing(world, { source, serial }) {
  if (!source || source === serial || !world.player) return;
  const visible = id => {
    const m = id === world.player.serial ? world.player : world.mobiles?.get(id);
    if (m && (!m.hidden || m === world.player) && (m.map ?? world.mapId) === world.mapId) return m;
  };
  const from = visible(source), to = visible(serial);
  if (!from || !to) return;
  const x = from.x - to.x, z = from.y - to.y;
  const d = Math.hypot(x, z);
  if (d > 0 && d <= 32) return { x: x / d, z: z / d };
}

// Hold the guard just long enough for the hand to cover the chest before
// the impact lands. One timeline drives the camera, world rig and sparks.
export const GUARD_MS = 445;
export const GUARD_CONTACT_MS = 119;
export function guardSide(actor) {
  const left = actor?.gear?.[2];
  return actor?.gear?.[1] && (!left || /lantern|book|torch/i.test(left.name)) ? 1 : -1;
}
export function guardYield(actor, phase) {
  const u = (phase * GUARD_MS - GUARD_CONTACT_MS) / 230;
  if (!(u > 0 && u < 1)) return 0;
  const item = actor?.gear?.[guardSide(actor) > 0 ? 1 : 2];
  const hardness = contactProfile(actor, true, item).hardness;
  return contactResponse(u, 1, hardness);
}

// A compact attack and a smaller counter-motion. Hard surfaces settle
// faster. Preserve the existing head animation and world-space root.
export function contactResponse(u, amount, hardness) {
  if (!(u > 0 && u < 1)) return 0;
  const phase = u * (1 + 0.41 * hardness);
  const strike = Math.sin(Math.PI * Math.min(1, phase * 2.35));
  const recovery = Math.sin(Math.PI * Math.max(0, Math.min(1, (phase - 0.334) * 1.78)));
  return Math.round(120 * amount * (strike - 0.294 * recovery) * (1 - u) * (0.92 - 0.28 * hardness)) / 120;
}
