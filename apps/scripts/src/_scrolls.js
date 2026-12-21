// ServUO gives Reactive Armor the first graphic, although it is spell 7
// in NodeUO. The remaining circles follow spellbook order.
const FIRST_CIRCLE = [0x1F2E, 0x1F2F, 0x1F30, 0x1F31, 0x1F32, 0x1F33, 0x1F2D, 0x1F34];

export function mageryScrollArt(spellId) {
  return FIRST_CIRCLE[spellId - 1] ?? (0x1F2D + spellId - 1);
}
