// The same floor art anchors both the visual cut and mouse picking. A
// mountaintop alone is never evidence of a walkable surface underneath.
export const isCaveFloor = (id) => (id >= 0x53b && id <= 0x553 && id !== 0x550) || id === 0x56a;
export const CAVE_FLOOR_TOLERANCE = 3;
export const CAVE_CUT_HEIGHT = 10;

export function caveFloorAt(assets, x, y, z) {
  const rows = assets.staticsAt?.(x >> 3, y >> 3);
  let floor = null;
  let gap = CAVE_FLOOR_TOLERANCE + 1;
  for (const tile of rows ?? []) {
    if (tile.x !== (x & 7) || tile.y !== (y & 7) || !isCaveFloor(tile.id)) continue;
    const distance = Math.abs(tile.z - z);
    if (distance < gap) {
      floor = tile.z;
      gap = distance;
    }
  }
  return floor;
}
