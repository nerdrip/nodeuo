// Equipment keeps its server graphic and serial for picking and dragging.
// Only rendering resolves an optional model, independently for each surface.
export const validModelId = id => Number.isInteger(id) && id > 0 && id <= 0xffff;

export function animationItemId(item, version = 'originals', choices) {
  const id = item?.originalsAnimationItemId;
  return version === 'originals' && validModelId(id) && (!choices || choices.has(id)) ? id : item?.itemId;
}

export function paperdollItemId(item, version = 'originals') {
  const id = item?.originalsPaperdollItemId;
  return version === 'originals' && validModelId(id) ? id : item?.itemId;
}
