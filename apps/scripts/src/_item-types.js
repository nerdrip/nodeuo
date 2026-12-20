// Several legacy scripts use their own slot numbers, e.g. shields on 11.
// Normalize them consistently in the editor and when restoring a saved item.
export function studioEquipLayer(row) {
  const slot = row.kind === 'shield' ? 2 : row.category === 'talisman' ? 9
    : row.kind === 'jewelry' ? ({ring:8,necklace:10,bracelet:14,earrings:18})[row.slot]
      : row.kind === 'armor' && row.layer === 21 ? 12 : undefined;
  const layer = row.equipLayer ?? slot ?? row.layer;
  if (Number.isInteger(layer) && layer >= 1 && layer <= 24 && layer !== 21) return layer;
}

// Script loaders need the native definition when replacing and restoring a
// template. The same key may currently resolve to a local Studio edit.
export function getDefaultTemplate(templates, key) {
  if (templates.getDefaultTemplate) return templates.getDefaultTemplate(key);
  return templates.getTemplate?.(key) ?? templates.get?.(key);
}
