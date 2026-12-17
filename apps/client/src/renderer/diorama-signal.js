// The watch is a cue for the three real UO fixtures. It never manufactures
// actors, terrain, or illumination on the strength of the region event.
import { liveWick, sweepAngle } from './signal-wick.js';

export function watchLight(world, model) {
  const cue = world?.signalWatch;
  if (
    !cue?.complete ||
    !model ||
    model.underground ||
    cue.map !== model.map ||
    cue.map !== world.mapId ||
    cue.lights?.length !== 3 ||
    !cue.lights.every((l) => l?.lit)
  )
    return 0;
  const lamp = cue.lights[2];
  if (!lamp?.serial || !lamp.lit) return 0;
  return liveWick(world, cue, lamp) ? lamp.serial : 0;
}
const cell = (x, z) => 4 * ((Math.round(z) + 32) * 64 + Math.round(x) + 32);
function ceiling(field, x, z) {
  return ((field?.[cell(x, z) + 2] ?? 0) - 128) / 7;
}

// Britain harbour opens east through south-east. Trace the centre ray
// against the same worker fields as the window pass. Cache no live state.
export function sweepPath(post, field, air, view, ray) {
  if (
    !post ||
    !field ||
    !air ||
    !view.first ||
    view.dead ||
    !(view.night > 0.24) ||
    post.y <= ceiling(field, post.x, post.z) ||
    post.y > (view.cutawayY ?? Infinity)
  )
    return false;
  const { x, y, z } = post;
  const angle = sweepAngle(view.time, view.still);
  const u = Math.cos(angle),
    v = Math.sin(angle);
  const descent = 0.281;
  let length = 15.5,
    water = false;
  for (let d = 0.53; d < length; d += 0.31) {
    const a = x + u * d,
      b = z + v * d;
    const k = cell(a, b);
    const top = (air[k + 1] - 128) / 7,
      beam = y - d * descent;
    const roof = (field[k + 2] - 128) / 7;
    const sea = field[k] === 2 && field[k + 3] !== 255;
    if (
      Math.max(Math.abs(a), Math.abs(b)) > 29 ||
      roof > beam ||
      (air[k + 2] >= 147 && top > beam) ||
      (!sea && (air[k] - 128) / 7 > beam)
    ) {
      length = d - 0.32;
      break;
    }
    if (sea && d > 1) water = true;
  }
  if (!water || length < 1.6) return false;
  ray[0] = u;
  ray[1] = v;
  ray[2] = length;
  ray[3] = descent;
  return true;
}

// Order by camera distance without changing ownership of shadow slices.
// The first omitted light defines a narrow transition band, so walking
// towards the thirteenth lamp never switches a full-strength light off.
export function selectLights(lamps, eye, cutaway, capacity, watch, world, anchor, field, forges) {
  let eligible = 0;
  for (const l of lamps) {
    l.score = Infinity;
    l.forgePower = forges?.find(h => h.serial === l.serial)?.power;
    if (l.forgePower === 0) continue;
    if (l.y > cutaway) continue;
    if (l.serial && world?.items) {
      const o = world.items.get(l.serial);
      if (
        !o ||
        o.parent ||
        o.hidden ||
        o.itemId !== l.art ||
        // A wall sconce projects its flame slightly in front of its tile.
        o.x !== Math.round(l.x) + anchor[0] ||
        o.y !== Math.round(l.z) + anchor[2] ||
        (o.z ?? 0) !== l.baseZ + Math.round(anchor[1] * 7) ||
        (o.map ?? world.mapId) !== world.mapId
      )
        continue;
    }
    eligible++;
    l.score = watch && l.serial === watch ? -1 : (eye.x - l.x) ** 2 + (eye.z - l.z) ** 2 + (eye.y - l.y) ** 2;
  }
  if (eligible < lamps.length || eligible > capacity || watch) lamps.sort((a, b) => a.score - b.score);
  const n = Math.min(eligible, capacity);
  const bound = n < eligible ? Math.sqrt(lamps[n].score) : Infinity;
  for (let i = 0; i < n; i++) {
    const l = lamps[i];
    const d = Math.sqrt(Math.max(0, l.score));
    // Keep an inner pool even if a ring of lamps is exactly equidistant.
    const t = l.score < 0 ? 1 : Math.min(1, Math.max((bound - d) / 1.44, 1 - d * 0.25));
    const covered = ceiling(field, l.x, l.z) > l.y;
    l.strength = t * t * (3 - 2 * t) * (l.forgePower ?? 1);
    l.covered = covered;
  }
  return n;
}
