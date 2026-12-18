// Classic archives can have a blank Bodyconv slot (anim5, entry 19) for
// Corporeal Brume. Keep a mist-like silhouette when no native art exists.
export const LEGACY_BODY_FALLBACK = Object.freeze({
  29: 211, 52: 51, 81: 80, 106: 12, 142: 42, 143: 42,
  235: 234, 236: 277, 239: 241, 260: 13, 268: 780,
});

// mobtypes.txt names the creature class. Flags can redirect its actual
// animation groups. Keep idle selection consistent for portraits, loading
// placeholders and full character animations. Custom banks declare their
// own group type independently of the installed Classic data.
export function animationBank(body, info) {
  const flags = info?.flags ?? 0;
  const type = info?.type?.toUpperCase();
  if (type === 'HUMAN' || type === 'EQUIPMENT') return 'people';
  if (type === 'ANIMAL' || type === 'MONSTER' || type === 'SEA' || type === 'SEAMONSTER') {
    if (flags & 0x10000) return 'uop';
    if (type === 'ANIMAL' && !(flags & 0x20)) return 'low';
    if (type === 'MONSTER' || type === 'ANIMAL') {
      if (flags & 0x400) return 'people';
      if (flags & 0x40) return 'low';
    }
    return 'high';
  }
  return body >= 400 ? 'people' : body >= 200 ? 'low' : 'high';
}

// Classic People groups shared by the extractor and the streaming client.
// War-mode walking (15) stays in the movement pages.
export const CLASSIC_MOVEMENT_GROUPS = Object.freeze([0, 1, 2, 3, 15, 23, 24]);
// Group coordinate lookups by the first action in each family. A hit
// should not need the metadata for every attack on a garment's page.
export const CLASSIC_COMBAT_BANK = Object.freeze({
  7: 7, 8: 7,                       // Armed stances
  9: 9, 10: 9, 11: 9,               // Melee
  12: 12, 13: 12, 14: 12,           // Two-handed melee
  16: 16, 17: 16,                   // Spells
  18: 18, 19: 18,                   // Ranged attacks
  20: 20,                           // Recoil
  26: 26, 27: 26, 28: 26, 29: 26,   // Mounted attacks
  64: 64, 71: 64, 76: 64, 77: 64,   // Gargoyle flight
});

// Resolve chained AnimationSequence mappings without trusting a cycle.
export function animationAction(entry, group) {
  let id = group | 0;
  for (let i = 0; i < 4; i++) {
    const next = entry?.actionAliases?.[id];
    if (!Number.isInteger(next) || next === id) break;
    id = next;
  }
  return id;
}
