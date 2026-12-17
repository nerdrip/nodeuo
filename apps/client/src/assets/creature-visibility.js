import { canRenderWearables } from '../shared/bodies.js';

// Only banks with known extents across every pose can safely wait outside
// the viewport. An override may give the same body entirely different art.
export function predictedCreatureBounds(assets, body) {
  if (assets.graphicsVersion !== 'originals' || assets._customMobileBodies?.has(body)) return null;
  const row = assets._originalArt?.creatureAnimationShards?.[body];
  if (!row || row.type === 'HUMAN' || row.nativeFallback || canRenderWearables(body)) return null;
  const b = row.bounds;
  return b && Number.isInteger(b.halfWidth) && b.halfWidth > 0 && b.halfWidth <= 8192
    && Number.isInteger(b.above) && b.above >= 0 && b.above <= 8192
    && Number.isInteger(b.below) && b.below >= 0 && b.below <= 4096 ? b : null;
}
