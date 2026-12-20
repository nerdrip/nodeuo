// A vendor template can put the same garment in a different slot from
// the lab preset. Keep the original item and fill only missing clothing.
export function residentOutfit(items) {
  const slots = new Set();
  let apron = false;
  for (const { layer, itemId } of items) {
    slots.add(layer);
    if ([12, 17, 19, 22].includes(layer)
      && ((itemId >= 0x153b && itemId <= 0x153e) || (layer === 12 && itemId === 0x1539))) apron = true;
  }
  return (layer, itemId) => !slots.has(layer) && !(apron && (itemId === 0x153b || itemId === 0x153d));
}
