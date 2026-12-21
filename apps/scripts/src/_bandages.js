// The belt, the fountain and the healing skill must agree on what they
// can consume. Their ServUO metadata lists related types as well as the
// item itself, e.g. a FirstAidBelt also mentions EnhancedBandage.
export const BANDAGE_ITEM_ID = 0x0E21;
export const ENHANCED_BANDAGE_HUE = 0x08A5;
export const ENHANCED_BANDAGE_BONUS = 10;

function isType(item, id, cls) {
  const primary = item.servuoClass ?? item.servuoClasses?.[0];
  return primary === cls || item.definitionId === cls || item.definitionId === id || item.tagId === id;
}

export function isFirstAidBelt(item) {
  return !!item && (item.firstAidBelt === true || item.script === 'first-aid-belt'
    || isType(item, 'first-aid-belt', 'FirstAidBelt')
    || isType(item, 'khaldun-first-aid-belt', 'KhaldunFirstAidBelt'));
}

export function isBandageItem(item, graphic = BANDAGE_ITEM_ID) {
  if (!item || isFirstAidBelt(item)) return false;
  if (item.script === 'bandage' || isType(item, 'bandage', 'Bandage')
    || isType(item, 'enhanced-bandage', 'EnhancedBandage')) return true;
  // Old saves may only have a graphic. Never consume a different
  // definition merely because it shares a bandage's illustration.
  return !item.definitionId && !item.tagId && !item.script && !item.servuoClass
    && (item.itemId === BANDAGE_ITEM_ID || item.itemId === graphic);
}

export function bandageHealingBonus(item) {
  const explicit = Number(item.bandageHealingBonus);
  if (explicit > 0) return explicit;
  if (isType(item, 'enhanced-bandage', 'EnhancedBandage')
    || (item.itemId === BANDAGE_ITEM_ID && item.hue === ENHANCED_BANDAGE_HUE)
    || /enhanced bandage/i.test(item.name ?? '')) return ENHANCED_BANDAGE_BONUS;
  return 0;
}

export function isEnhancedBandage(item) {
  return isBandageItem(item) && bandageHealingBonus(item) > 0;
}
