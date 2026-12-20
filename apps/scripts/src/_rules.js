export function normalizeSkillValue(value) {
  const n = Number(value) || 0;
  return n > 120 ? n / 10 : n;
}

export function effectiveSkill(mob, skillId, fallback = 0) {
  const read = mob?._world?._combat?.effectiveSkill;
  return read ? read(mob, skillId, fallback) : normalizeSkillValue(mob?.skills?.[skillId] ?? fallback);
}

export function equippedStat(mob, stat, fallback = 0) {
  return mob?._world?._combat?.equippedStat?.(mob, stat, fallback) ?? mob?.[stat] ?? fallback;
}

export function raceOf(mob) {
  if (!mob || !mob.client) return null;
  const body = mob.body | 0;
  if (body === 0x25D || body === 0x25E) return 'elf';
  if (body === 0x29A || body === 0x29B || body === 0x666 || body === 0x667) return 'gargoyle';
  if (body === 0x190 || body === 0x191) return 'human';
  return null;
}

export function racialManaRegenMul(mob) {
  return raceOf(mob) === 'elf' ? 1.2 : 1;
}
