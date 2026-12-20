import { childrenOf } from '../world/items.js';
import { ground, point } from '../systems/frontier-common.js';
import { residentOutfit } from './resident-outfit.js';

const outfits = [
  [
    [3, 0x170b, 0x21c],
    [4, 0x1539, 0x3ba],
    [5, 0x1517, 0x455],
    [11, 0x203b, 0x455],
    [16, 0x203e, 0x455],
    [19, 0x153d, 0x21c],
  ],
  [
    [3, 0x170b, 0x21c],
    [4, 0x1539, 0x3ba],
    [5, 0x1517, 0x47e],
    [11, 0x203d, 0x461],
    [17, 0x1fa1, 0x53a],
    [12, 0x153b, 0x21c],
  ],
  [
    [3, 0x170b, 0x21c],
    [11, 0x203c, 0x465],
    [22, 0x1f03, 0x59d],
    [20, 0x1515, 0x4f2],
  ],
];

export function dressResident(world, m, index) {
  // Vendor templates can include an outfit of their own. Supply missing
  // layers only and keep them tied to the same merchant through saves.
  const missing = residentOutfit(childrenOf(world, m.serial));
  for (const [layer, itemId, hue] of outfits[index])
    if (missing(layer, itemId)) {
      world.createItem({
        parent: m.serial,
        map: m.map,
        x: 0,
        y: 0,
        z: 0,
        itemId,
        hue,
        layer,
        movable: false,
      });
    }
  m.invulnerable = true;
  m.sex = index === 0 ? 0 : 1;
}

export function furnishCourt(ctx, yard, free) {
  const { world } = ctx,
    editor = ctx.systems?.multiEditor;
  const at = (x, y) => point(yard.x + x, yard.y + y);
  // Use existing house placement, including the same footprint and
  // collision checks as the workshop. Decorative homes stay optional.
  const catalogue = editor?.catalog?.();
  const cottages = [
    [-6, -10, 0x64],
    [6, -10, 0x68],
    [-11, 0, 0x6a],
  ];
  for (const [i, [x, y, multiId]] of cottages.entries()) {
    const owner = world.mobiles.get(yard.crew[i]);
    const lot = catalogue?.find((row) => row.kind === 'house' && row.id === multiId && row.tileCount > 0);
    if (!owner || !lot || !editor.place) continue;
    const [x1, y1, x2, y2] = lot.bounds ?? [-3, -3, 4, 4];
    let clear = true;
    for (let dx = x1; dx <= x2 && clear; dx++)
      for (let dy = y1; dy <= y2 && clear; dy++) clear = free(at(x + dx, y + dy));
    if (clear) editor.place(owner, { ...at(x, y), multiId });
  }
  const install = (x, y, id, name = 'Ember Yard') => {
    const p = at(x, y);
    if (free(p)) return ground(world, p, id, name);
  };
  // Frame the road with mature trees. Trunks support their own canopy.
  for (const [x, y] of [
    [-13, -8],
    [-1, -10],
    [2, -9],
    [11, -8],
    [-9, 7],
    [9, 6],
    [12, -2],
    [9, 2],
    [-7, -5],
    [-5, 7],
    [4, 8],
  ]) {
    if (install(x, y, 0xcf8, 'Old oak')) ground(world, { ...at(x, y), z: 1 }, 0xcf9, 'Oak leaves');
    for (let j = 0; j < 3; j++) install(x + j - 1, y + 1, [0xc8f, 0xc4d, 0xc48][j]);
  }
  for (const side of [-1, 1]) {
    const put = (x, y, id) => install(side * x, y, id);
    for (let n = 0; n < 6; n++) {
      put(2 + n, -4, 0x4fc + (n & 3));
      put(1, -4 - n, 0x500 + (n & 3));
      put(4 + n, 0, 0x515 + (n & 3));
      put(4 + n, 4, 0x4fc + (n & 3));
      put(1, 4 + n, 0x4fc + (n & 3));
      if (n > 0) put(0, 4 + n, 0x500 + (n & 3));
    }
    put(2, -5, 0xb20);
    put(3, -5, 0x11ca);
    put(4, -5, 0xc4a);
    put(5, -4, 0x4fc);
    put(5, -3, 0xe77);
    put(6, -3, 0xe3c);
    put(3, 5, 0xc8f);
    put(2, 5, 0xc4c);
    put(2, 6, 0xb20);
  }
}
