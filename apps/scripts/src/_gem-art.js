// ServUO Resource classes. Mining, shop stock and Schema costs share the same IDs.
export const GEM_ART = Object.freeze({
  Citrine: 0x0F15, Amber: 0x0F25, Tourmaline: 0x0F18,
  Amethyst: 0x0F16, Sapphire: 0x0F11, Emerald: 0x0F10,
  Ruby: 0x0F13, Diamond: 0x0F26, 'Star Sapphire': 0x0F0F,
});

export function isRuby(item) {
  // Old saves can contain a ruby with hide artwork. Never consume a hide
  // or a different definition just because it shares an item's picture.
  const key = String(item?.definitionId || item?.tagId || '').toLowerCase();
  if (key) return key === 'ruby' || key === 'gem-ruby';
  return !item?.script && Number(item?.artId ?? item?.itemId) === GEM_ART.Ruby;
}
