import { staticEntry, landEntry, isNoDrawStatic } from '../shared/tiledata.js';
import { sampleBuilding, buildingHints } from './diorama-buildings.js';
import { unnamedArt } from './diorama-relief.js';
import { sampleFigure, swatch } from './diorama-life.js';
import { bindEquipment } from './diorama-hand-model.js';
import { localExhibit } from './diorama-exhibits.js';
import { cutPassages, uncutLand } from './diorama-caverns.js';
export { buildDiorama } from './diorama-mesh.js';

export function samplePeople(scene, world, assets, origin, now, activePoseFor, maxOthers = 79, focus = 0) {
  const p = world.player;
  if (!p || world.mapId !== origin.map) return [];
  const sample = (m, anim) =>
    sampleFigure(m, world, assets, origin, anim, now, activePoseFor?.(m.serial, now));
  const people = [sample(p, scene._mobiles?.sprites?.get(p.serial)?._anim)];
  const candidates = [];
  const mobiles =
    world.mobilesNear?.(origin.ox, origin.oz, origin.map, origin.half, true) ?? world.mobiles.values();
  for (const m of mobiles) {
    if (
      m.serial === p.serial ||
      (m.map != null && m.map !== origin.map) ||
      m.hidden ||
      !Number.isFinite(m.x) ||
      !Number.isFinite(m.y) ||
      Math.abs(m.x - origin.ox) > origin.half ||
      Math.abs(m.y - origin.oz) > origin.half
    )
      continue;
    const mobile = scene._mobiles?.sprites?.get(m.serial);
    const sprite = mobile?.container;
    if (sprite?.visible && sprite.parent && (sprite.worldAlpha ?? sprite.alpha) > 0.1)
      candidates.push({ m, anim: mobile._anim });
  }
  // Preserve stable actor spans in ordinary scenes. When the actor budget is
  // exceeded, a new target at the player's feet must beat distant bystanders.
  if (candidates.length > maxOthers) {
    const distance = ({ m }) => m.serial === focus ? -1 : (m.x - p.x) ** 2 + (m.y - p.y) ** 2;
    candidates.sort((a, b) => distance(a) - distance(b));
    candidates.length = maxOthers;
  }
  for (const { m, anim } of candidates) people.push(sample(m, anim));
  for (const actor of people) {
    if (actor.species !== 'dragon' || actor.self) continue;
    const mob = world.mobiles.get(actor.serial);
    if (mob?.hp > 0 && mob.hpMax > 0 && mob.hp <= mob.hpMax * 0.5)
      actor.enrage = mob.hp <= mob.hpMax * 0.2 ? 2 : 1;
  }
  if (origin.overrides?.equipment || origin.overrides?.outfit) {
    // Keep imported geometry out of crowd LOD. In a crowd the local
    // character can still inspect their own equipment while moving.
    for (const actor of people) {
      if (
        actor.self ||
        (people.length <= 12 && (actor.x - people[0].x) ** 2 + (actor.z - people[0].z) ** 2 <= 64)
      )
        bindEquipment(actor, origin.overrides);
    }
  }
  return people;
}
function* nearbyObjects(world, { ox, oz, map, half }) {
  const live = world.itemsNear?.(ox, oz, map, half) ?? world.items.values();
  for (const item of live) {
    if (
      item.parent ||
      (item.map != null && item.map !== map) ||
      !Number.isFinite(item.x) ||
      !Number.isFinite(item.y) ||
      (item.z != null && !Number.isFinite(item.z)) ||
      Math.abs(item.x - ox) > half ||
      Math.abs(item.y - oz) > half
    )
      continue;
    if (item.multiId == null && (item.hidden || item.flags & 0x80)) continue;
    yield item;
  }
}

// Keep scalar values because the client mutates item instances in place.
// The spatial revision also changes when unrelated objects move off camera.
const visibleFields = ['serial', 'itemId', 'multiId', 'x', 'y', 'z', 'hue', 'amount'];
const shipFields = ['serial', 'itemId', 'multiId', 'hue'];
export function sameScenery(world, origin, previous) {
  let i = 0;
  for (const item of nearbyObjects(world, origin)) {
    const ship =
      item.multiId != null && item.serial && origin.houses?.some((h) => h.boat && h.serial === item.serial);
    for (const field of ship ? shipFields : visibleFields) if (previous[i++] !== item[field]) return false;
  }
  return i === previous.length;
}

// All network data comes from the current UO session. Only transferable
// geometry inputs leave the main thread. Clients keep their native view range.
export function sampleNeighbourhood(
  scene,
  world,
  assets,
  radius = 16,
  custom,
  { capture, includePeople = true, previous, stats, localCatalogue = false } = {},
) {
  const p = world.player;
  if (!p) throw Error('Enter the world first.');
  const ox = p.x | 0,
    oz = p.y | 0,
    map = world.mapId;
  const surface = assets.landAt(ox, oz, map)?.z ?? p.z ?? 0;
  const height = surface - p.z >= 16 ? p.z : surface;
  const ground = [],
    objects = [],
    houses = [];
  const half = Math.max(6, Math.min(25, radius | 0));
  const origin = { map, ox, oz, height, half };
  const near = (x, z) => Math.abs(x - ox) <= half && Math.abs(z - oz) <= half;
  const y = (h) => ((h ?? height) - height) / 7;
  // Reuse only known samples from the overlapping part of the previous
  // footprint. Rebase in integer UO elevations to avoid cumulative drift.
  const reuse = previous?.map === map && previous.half === half ? previous : null;
  const side = 2 * half + 2;
  let landHits = 0,
    missingLand = 0;
  for (let x = -half; x <= half + 1; x++)
    for (let z = -half; z <= half + 1; z++) {
      if (reuse) {
        const i = x + ox - reuse.ox + half,
          j = z + oz - reuse.oz + half;
        let old = i >= 0 && i < side && j >= 0 && j < side && reuse.ground[i * side + j];
        if (reuse.tunnels && old) old = uncutLand(old);
        if (old?.known) {
          landHits++;
          ground.push(
            old.x === x && old.z === z && reuse.height === height
              ? old
              : {
                  x,
                  z,
                  y: y(reuse.height + Math.round(old.y * 7)),
                  id: old.id,
                  name: old.name,
                  flags: old.flags,
                  known: true,
                },
          );
          continue;
        }
      }
      const t = assets.landAt(ox + x, oz + z, map);
      if (!t && ox + x >= 0 && oz + z >= 0) missingLand++;
      const land = t && landEntry(assets.tiledata, t.id);
      ground.push({
        x,
        z,
        y: y(t?.z),
        id: t?.id,
        name: land?.name?.toLowerCase() ?? '',
        flags: land?.flags ?? 0,
        known: !!t,
      });
    }
  if (stats) {
    stats.landHits += landHits;
    stats.landReads += ground.length - landHits;
  }
  let truncated = false;
  const seen = new Map(),
    hints = new Map();
  function add(id, x, z, h, hue, serial, amount) {
    if (
      !Number.isInteger(id) ||
      id <= 0 ||
      id >= 0xffff ||
      !near(x, z) ||
      isNoDrawStatic(assets.tiledata, id)
    )
      return;
    if (objects.length >= 9216) {
      truncated = true;
      return;
    }
    // Unknown live shard graphics still need a pickable relief. Do not
    // invent scenery for missing map records or replace no-draw markers.
    const row = staticEntry(assets.tiledata, id) ?? (serial ? {} : null);
    const key = [x, z, h, id].join('/');
    if (!row) return;
    // Live objects are sampled first. A static copy of a door is redundant,
    // but separate stacks sharing graphic and tile have distinct serials.
    const previousObject = seen.get(key);
    if (previousObject && (!serial || serial === previousObject.serial)) return;
    if (!hints.has(id)) {
      const hint = buildingHints(id, assets);
      if (!row.name && unnamedArt(assets, id)) hint.unnamed = true;
      if (localCatalogue && !row.name) {
        const exhibit = localExhibit(id, row);
        if (exhibit) hint.exhibit = exhibit;
      }
      hints.set(id, hint);
    }
    objects.push({
      id,
      x: x - ox,
      z: z - oz,
      y: y(h),
      hue,
      color: swatch(assets, hue),
      serial,
      amount,
      name: row.name?.trim().toLowerCase() ?? '',
      height: row.height ?? 0,
      flags: row.flags ?? 0,
      layer: row.layer ?? 0,
      ...hints.get(id),
    });
    seen.set(key, objects.at(-1));
  }
  // Live targets and nearby blocks take priority over distant statics in
  // unusually dense cities. The old west-to-east cutoff lost whole streets.
  const pending = [];
  for (const item of nearbyObjects(world, origin)) {
    let fields = visibleFields;
    if (item.multiId == null) {
      pending.push(item);
    } else if (houses.length < 32) {
      const h = sampleBuilding(item, assets, origin, custom?.get(item.serial));
      if (h?.boat && h.serial) fields = shipFields;
      if (h) houses.push(h);
    }
    if (capture) for (const field of fields) capture.push(item[field]);
  }
  for (const item of pending) add(item.itemId, item.x, item.y, item.z, item.hue, item.serial, item.amount);
  let gaps = 0;
  const blocks = [];
  for (let cx = (ox - half) >> 3; cx <= (ox + half) >> 3; cx++)
    for (let cz = (oz - half) >> 3; cz <= (oz + half) >> 3; cz++) {
      blocks.push({ cx, cz, d: (cx * 8 + 3.5 - ox) ** 2 + (cz * 8 + 3.5 - oz) ** 2 });
    }
  for (const { cx, cz } of blocks.sort((a, b) => a.d - b.d)) {
    const entries = assets.staticsAt(cx, cz, map);
    if (entries == null) gaps++;
    for (const a of entries ?? []) add(a.id, cx * 8 + a.x, cz * 8 + a.y, a.z, a.hue);
  }
  const tunnels = cutPassages(ground, objects, half, y(p.z));
  return {
    ...origin,
    sampleZ: p.z,
    ...tunnels,
    truncated,
    objects,
    people: includePeople ? samplePeople(scene, world, assets, origin) : [],
    ground,
    houses,
    gaps,
    missingLand,
    underground:
      tunnels.insideTunnel ||
      world.lastRegionKind === 'dungeon' ||
      world.lastRegionKind === 'crypt' ||
      ground.some((t) => t.x === 0 && t.z === 0 && t.name === 'cave') ||
      objects.filter((o) => Math.abs(o.x) < 10 && Math.abs(o.z) < 10 && o.name.startsWith('dungeon '))
        .length >= 3,
    night: world.lightLevel >= 12,
  };
}
