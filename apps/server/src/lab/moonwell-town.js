// Additive town plan. Old saves retain their NPCs, player buildings, ground
// items and inventories. The same coordinates are used for new settlements.
import { plantClimates } from './climates.js';
import { residentOutfit } from './resident-outfit.js';
export const townRevision = 5;
// In revision 2 the launcher could leave a completely empty building list.
// Reuse the same footprints on fresh starts and on recovery. Occupied lots
// get a nearby alternative only when founding a town or repairing that bug.
const originalLots = [
  [-22, -30, 0x7a],
  [15, -29, 0x64],
  [28, -29, 0x66],
  [-11, 2, 0x6a],
  [2, -11, 0x66],
  [15, 15, 0x68],
  [28, 15, 0x64],
  [-50, 35, 0x6a],
  [-22, 12, 0x64],
];
const extraLots = [
  [-11, -11, 0x68],
  [14, -8, 0x6a],
  [-10, 16, 0x66],
  [-47, -47, 0x6a],
];

function* nearby(x, y, radius) {
  yield [x, y];
  for (let r = 1; r <= radius; r++) {
    for (let i = -r; i <= r; i++) {
      yield [x + i, y - r];
      yield [x + i, y + r];
      if (Math.abs(i) < r) {
        yield [x - r, y + i];
        yield [x + r, y + i];
      }
    }
  }
}
const paving = { amber: 0x500, grey: 0x4fc, dark: 0x515 };
export function isTownPaving(id) {
  // Both the original footpaths and all four variants of each new stone.
  return (id >= 0x50d && id <= 0x51c) || (id >= paving.grey && id < paving.amber + 4);
}

export function furnishTown(ctx, origin, zones, marker) {
  const { world } = ctx;
  const buildings = [...(marker.buildings ?? [])];
  const onSite = (obj) =>
    obj.map === origin.map && Math.abs(obj.x - origin.x) < 90 && Math.abs(obj.y - origin.y) < 90;
  const ground = new Map(),
    protectedTiles = new Set();
  const key = (x, y) => (x + 128) * 256 + y + 128;
  const reserve = (x1, y1, x2, y2) => {
    for (let x = x1; x <= x2; x++) for (let y = y1; y <= y2; y++) protectedTiles.add(key(x, y));
  };
  for (const item of world.items.values()) {
    if (item.parent || !onSite(item)) continue;
    const x = item.x - origin.x,
      y = item.y - origin.y;
    const oldGate = item.itemId === 0xf6c && x === 0 && y === -3 && item.name === 'Moonwell  /  [lab';
    const oldSign =
      item.itemId === 0xb97 &&
      zones
        .slice(0, 10)
        .some(
          (zone) =>
            item.x === zone.x - 4 && item.y === zone.y + 4 && item.name === zone.name + ' / [lab ' + zone.id,
        );
    if (item.movable === false && (oldGate || oldSign)) item.name = item.name.replace('[lab', '[gmland');
    ground.set(key(x, y), item);
  }
  for (const house of ctx.houses.houses.values()) {
    if (house.map !== origin.map) continue;
    reserve(
      Math.max(-90, house.x1 - origin.x),
      Math.max(-90, house.y1 - origin.y),
      Math.min(90, house.x2 - origin.x),
      Math.min(90, house.y2 - origin.y),
    );
  }
  const residents = [...world.mobiles.values()].filter(
    (m) =>
      !m.isPlayer &&
      onSite(m) &&
      [400, 401].includes(m.body) &&
      (m.vendorKind || m.isVendor || m.kind === 'healer' || m.kind === 'innkeeper'),
  );
  const caretaker = residents.find((m) => m.kind === 'innkeeper') ?? residents[0];
  const oldTown = marker.revision >= 2;
  const recover = Array.isArray(marker.buildings) && !buildings.length;
  const lots = recover ? [...originalLots, ...extraLots] : oldTown ? [] : extraLots;
  const editor = ctx.systems.multiEditor;
  const catalog = lots.length ? editor?.catalog?.() : null;
  const missing = !editor?.place || (catalog && !catalog.some((h) => h.kind === 'house' && h.tileCount > 0));
  if (missing && marker.housingPending) return null;
  if (caretaker && editor && !missing) {
    const occupied = new Set(
      [...world.mobiles.values()].filter(onSite).map((m) => key(m.x - origin.x, m.y - origin.y)),
    );
    for (const [cx, cy, multiId] of lots) {
      const blueprint = catalog?.find((h) => h.id === multiId && h.tileCount);
      if (catalog && !blueprint) continue;
      const [x1, y1, x2, y2] = blueprint?.bounds ?? [-3, -3, 4, 4];
      candidates: for (const [x, y] of nearby(cx, cy, recover ? 4 : 0)) {
        for (let a = x + x1; a <= x + x2; a++)
          for (let b = y + y1; b <= y + y2; b++)
            if (!free(a, b) || occupied.has(key(a, b))) continue candidates;
        const placed = editor.place(caretaker, {
          x: origin.x + x,
          y: origin.y + y,
          z: 0,
          map: origin.map,
          multiId,
        });
        if (!placed.ok) continue;
        buildings.push(placed.serial);
        reserve(x + x1, y + y1, x + x2, y + y2);
        break;
      }
    }
  }
  const updated = { ...marker, buildings, revision: townRevision, housingPending: !!(recover && missing) };
  let created = 0;
  const place = (x, y, itemId, props = {}) => {
    const it = world.createItem({
      itemId,
      x: origin.x + x,
      y: origin.y + y,
      z: 0,
      map: origin.map,
      movable: false,
      ...props,
    });
    created++;
    ground.set(key(x, y), it);
    return it;
  };
  function free(x, y) {
    const k = key(x, y);
    return !ground.has(k) && !protectedTiles.has(k);
  }
  const put = (x, y, id, props) => free(x, y) && place(x, y, id, props);
  const lamp = (x, y) => put(x, y, 0xb20, { name: 'Green Acres lantern', light: 1 });
  const bush = (x, y) => put(x, y, (x + y) & 1 ? 0xc8f : 0xc90);
  const flowers = (x, y) => put(x, y, [0xc4a, 0xc48, 0xc4c, 0xc4d][(x + 3 * y) & 3]);
  function tree(x, y, pink = false) {
    if (!free(x, y)) return;
    place(x, y, pink ? 0x2476 : 0xcf8);
    place(x, y, pink ? 0x2471 + ((x + y) & 3) : 0xcf9, { z: 1 });
  }
  function standard(x, y, art) {
    if (!free(x, y)) return;
    place(x, y, 0xdb);
    place(x, y, art, { z: 9, name: 'Banner of Green Acres' });
  }
  function stone(x, y, color = 'grey') {
    const offset = (x * 17 + y * 29 + x * y) & 3;
    put(x, y, paving[color] + offset);
  }
  function walk(x1, y1, x2, y2) {
    const dx = Math.sign(x2 - x1),
      dy = Math.sign(y2 - y1);
    for (let i = 0; i <= Math.max(Math.abs(x2 - x1), Math.abs(y2 - y1)); i++) {
      for (const side of [-1, 0, 1])
        stone(x1 + i * dx + side * dy, y1 + i * dy + side * dx, side ? 'dark' : 'grey');
    }
  }
  // Only install this extension once. A missing catalogue may require a
  // separate housing retry, but never a second pass over existing scenery.
  if ((marker.revision ?? 0) < 3) {
    const occupants = new Set(
      [...world.mobiles.values()].filter(onSite).map((m) => key(m.x - origin.x, m.y - origin.y)),
    );
    const garden = (x, y, id) => !occupants.has(key(22 + x, 21 + y)) && put(22 + x, 21 + y, id);
    // A jade-inlaid terrace at the end of Lantern Row. The benches flank
    // the path, leaving the central landing and house doors unobstructed.
    for (const side of [-1, 1]) {
      for (let i = 3; i <= 9; i++) {
        garden(side * i, 0, 0x514);
        garden(side * i, 2, 0x514);
        if (i % 3) garden(side * i, 1, 0x510);
      }
      for (let i = 0; i < 3; i++) garden(side * (3 + i), 6, 0x459);
      for (const i of [2, 6]) garden(side * i, 6, 0x2378);
      for (const i of [3, 4, 5]) {
        garden(side * i, 7, 0xc8f);
        garden(side * i, 8, i === 4 ? 0xc4a : 0xc4c);
      }
    }
    for (let x = -6; x <= 6; x++)
      for (let y = 4; y <= 9; y++) {
        const r = Math.abs(x) + Math.abs(y - 6);
        if (r <= 3 || y <= 5) garden(x, y, r === 3 ? 0x510 : r === 1 ? 0x50d : 0x511);
      }
  }
  if ((marker.revision ?? 0) < 4) {
    const here=new Set([...world.mobiles.values()].filter(onSite).map(m=>key(m.x-origin.x,m.y-origin.y)));
    plantClimates((x,y)=>free(x,y)&&!here.has(key(x,y)),place);
  }
  // The guild's unlocked sample chest is separate from the three skill
  // checks. Leave houses, player items and characters in older saves alone.
  if ((marker.revision ?? 0) < 5) {
    const here = new Set([...world.mobiles.values()].filter(onSite).map(m => key(m.x-origin.x,m.y-origin.y)));
    const clear = (x,y) => free(x,y) && !here.has(key(x,y));
    if (clear(-56,42) && clear(-55,42)) {
      const box = place(-56,42,0xe42,{name:'The night market',gumpId:0x49});
      for (const [i,itemId] of [0xeed,0xf0c,0x100f,0xf26,0xef4].entries()) {
        world.createItem({parent:box.serial, itemId, amount:i===0?37:1,gridX:30+i*25,gridY:58});
        created++;
      }
      for (const [y,itemId] of [[40,0x99a],[41,0xf0d],[43,0x9c7],[44,0xb1a]]) {
        if(!clear(-56,y))continue;
        place(-56,y,0xb34);
        place(-56,y,itemId,{z:6});
      }
      for(const [x,y,id] of [[-56,39,0xe77],[-56,45,0xe3c],[-57,40,0xb20],[-57,44,0xb20],
        [-57,42,0x1589],[-58,40,0xcf8],[-58,44,0xcf8]]) {
        if(clear(x,y))place(x,y,id,id===0xb20?{light:1}:{});
      }
    }
  }
  // Never replay the original scenery pass over a furnished town.
  if (oldTown) return { ...updated, created: (marker.created ?? 0) + created };
  // Moonwell court. A brass compass in a dark octagonal border, flanked
  // by a pair of heraldic pillars and two small cherry gardens.
  for (const s of [-1, 1]) {
    standard(-4 + s * 2, -4 - s * 2, s > 0 ? 0x1589 : 0x158a);
    const side = (a, b) => (s === 1 ? [a, b] : [b, a]);
    tree(...side(-6, 3), true);
    tree(...side(-6, 7), false);
    tree(...side(6, 5), true);
    tree(...side(9, 4), false);
    for (const [x, y] of [
      [-6, 2],
      [-6, 4],
      [-5, 5],
      [6, 4],
      [6, 6],
    ])
      bush(...side(x, y));
    for (const [x, y] of [
      [-5, 3],
      [-5, 4],
      [-4, 5],
      [5, 4],
      [5, 6],
      [6, 3],
    ])
      flowers(...side(x, y));
    put(...side(-4, -2), 0x1228, { name: 'Guardian of Moonwell' });
    put(...side(4, -3), 0x11ca);
    put(...side(6, -2), 0x11cb);
    lamp(...side(6, 2));
    lamp(...side(-6, -3));
    for (const [x, y] of [
      [-4, -10],
      [-5, -16],
      [-6, -21],
      [6, -17],
      [6, -25],
      [17, -5],
      [28, -5],
      [10, 8],
      [12, 11],
    ])
      tree(...side(x, y), x === 6 || y === -5);
  }
  for (let x = -6; x <= 6; x++)
    for (let y = -6; y <= 6; y++) {
      const r = Math.abs(x) + Math.abs(y);
      if (r > 8) continue;
      const color = r === 8 ? 'dark' : r === 6 || Math.abs(x) === Math.abs(y) ? 'amber' : 'grey';
      stone(x, y, color);
    }
  // The western inn interrupts the road to the arena. Take the path past
  // its front steps rather than laying paving under the building.
  for (const road of [
    [-34, 0, -17, 0],
    [-17, 0, -17, 7],
    [-17, 7, -5, 7],
    [-5, 0, -5, 7],
    [6, 0, 34, 0],
    [-22, -20, -22, 21],
    [22, -20, 22, 21],
    [-22, -20, 22, -20],
    [-22, 21, 22, 21],
    [0, 6, 0, 21],
    [-5, -20, -5, -5],
    [-5, -57, -5, -39],
    [-5, -39, 22, -39],
    [22, -39, 22, -34],
    [22, -24, 22, -20],
    [-47, -39, -5, -39],
    [-48, -35, -48, -12],
    [-48, -12, -42, -12],
    [-42, -12, -42, -4],
    [-42, 4, -42, 12],
    [-48, 12, -42, 12],
    [-48, 12, -48, 42],
    [-48, 42, -22, 42],
    [-22, 25, -22, 42],
    [22, -34, 22, -24],
    [27, -20, 32, -20],
  ])
    walk(...road);
  for (const pos of zones) {
    if (!['market', 'academy', 'lamps', 'crypt', 'stables', 'thieves', 'arena'].includes(pos.id)) continue;
    const x = pos.x - origin.x,
      y = pos.y - origin.y;
    const noble = ['academy', 'lamps'].includes(pos.id);
    for (let a = -5; a <= 5; a++)
      for (let b = -3; b <= 3; b++) {
        if (Math.abs(a) + Math.abs(b) > 7) continue;
        stone(x + a, y + b, Math.abs(a) === 5 || Math.abs(b) === 3 ? (noble ? 'amber' : 'dark') : 'grey');
      }
    for (const sign of [-1, 1]) {
      const edge = x + sign * 7;
      tree(edge, y + 4, noble);
      for (const v of [3, 5]) {
        bush(edge, y + v);
        flowers(edge - sign, y + v);
      }
      put(x + sign * 4, y + 4, 0x11ca);
      if (noble) standard(x + sign * 5, y - 4, 0x1591);
    }
  }
  for (const [x, y] of [
    [-30, -2],
    [-24, -10],
    [-24, 9],
    [24, -10],
    [24, 9],
    [-11, 9],
    [11, -2],
    [31, 2],
    [-11, -18],
    [11, -18],
    [-13, 23],
    [12, 23],
    [-2, 13],
    [-3, -13],
    [-50, -20],
    [-50, 28],
    [-29, 44],
  ]) {
    lamp(x, y);
    put(x + 1, y, 0x11cb);
  }
  // An orchard beyond the market. Keep the staging area south of the
  // orchard open for foundations. Each fruit crown belongs to its trunk.
  for (const [x, trunk] of [
    [33, 0xd94],
    [37, 0xd9c],
    [41, 0xda4],
  ]) {
    for (const y of [-31, -27, -23, -18]) {
      if (!free(x, y)) continue;
      place(x, y, trunk);
      place(x, y, trunk + 2, { z: 1 });
      flowers(x + 1, y);
    }
  }
  for (const i of [-1, 1]) {
    lamp(31, -20 + 2 * i);
    put(32, -20 + 2 * i, 0x993);
    put(33, -20 + 2 * i, 0xe77);
  }
  // A stone ring, archery targets and cedar groves frame the arena.
  for (let x = -7; x <= 7; x++)
    for (let y = -7; y <= 7; y++) {
      const r2 = x * x + y * y;
      if (r2 <= 50) stone(-42 + x, y, r2 >= 38 ? 'dark' : r2 >= 28 ? 'amber' : 'grey');
    }
  for (const y of [-4, 0, 4]) put(-50, y, 0x100a);
  for (const [x, y] of [
    [-54, -9],
    [-55, -6],
    [-57, -10],
    [-56, 7],
    [-59, 6],
    [-55, 10],
    [-31, -12],
    [-33, -15],
    [-29, -15],
    [-33, 12],
    [-31, 14],
    [-29, 11],
  ]) {
    if (!free(x, y)) continue;
    place(x, y, 0xcd6);
    place(x, y, 0xcd7, { z: 1 });
    bush(x - 1, y + 1);
  }
  // Decorate the approach to each of the practical stations.
  for (let i = -7; i <= 7; i++) {
    stone(i, -57, i % 5 === 0 ? 'amber' : 'grey');
    if (Math.abs(i) < 2) continue;
    for (const side of [-1, 1]) {
      if (i % 2) flowers(i, side * 9);
      else bush(i, side * 9);
      if (i % 3 === 0) lamp(-42 + i, side * 8);
    }
  }
  for (const x of [-30, -15, 0, 15, 30])
    for (const s of [-1, 1]) {
      standard(x, -57 + 3 * s, 0x1594);
      for (let i = -1; i <= 1; i++) stone(x, -57 + i, 'amber');
    }
  for (const x of [-56, -40]) for (const y of [-43, -36]) tree(x, y);
  put(-54, -40, 0xb43);
  put(-54, -39, 0xb44);
  put(-42, -39, 0x14e7);
  for (const x of [-49, -35]) {
    standard(x, -7, 0x158c);
    standard(x, 7, 0x158c);
  }
  for (const [x, y, id] of [
    [-27, -24, 0x19aa],
    [-17, -24, 0x19aa],
    [-28, -23, 0x129f],
    [-16, -23, 0x129f],
    [14, -22, 0xe3c],
    [14, -23, 0xe3d],
    [29, -21, 0xe77],
    [29, -22, 0xe77],
    [30, -21, 0xe3e],
    [29, -23, 0xe3f],
    [-27, 17, 0x12ae],
    [-17, 17, 0x12ae],
    [-21, 16, 0x19bb],
    [-23, 16, 0x19bb],
    [-52, 38, 0xe77],
    [-53, 38, 0xe3c],
  ])
    put(x, y, id);

  for (const m of residents) {
    const role = m.vendorKind || m.kind;
    const hue =
      { mage: 0x482, innkeeper: 0x489, banker: 0x47e, healer: 0x47e, blacksmith: 0x455 }[role] ?? 0x59d;
    const missing = residentOutfit(ctx.items.childrenOf(world, m.serial));
    const wear = (layer, itemId, color) => {
      if (missing(layer, itemId)) world.createItem({ parent: m.serial, itemId, layer, hue: color, movable: false });
    };
    wear(3, 0x170b, 0x21c);
    wear(4, 0x1539, 0x3ba);
    wear(5, 0x1517, hue);
    wear(11, 0x203b, 0x455);
    if (role === 'mage' || role === 'healer') wear(22, 0x1f03, hue);
    if (role === 'blacksmith' || role === 'innkeeper') wear(19, 0x153d, 0x21c);
  }
  return { ...updated, created: (marker.created ?? 0) + created };
}
