import { TRIANGLE_SIZE } from './diorama-geometry.js';

// Keep one terrain layer and at most 8 MiB of expensive, self-contained
// props per view. No GPU buffers, serial numbers or live item references.
const MAX_PROP_BYTES = 8 * 1024 * 1024;

function occupied(model) {
  const size = model.half * 2 + 1;
  const bits = new Uint8Array(size * size);
  for (const o of model.objects) bits[(o.x + model.half) * size + o.z + model.half] = 1;
  return bits;
}

function sameTerrain(a, b) {
  if (
    !a ||
    a.map !== b.map ||
    a.ox !== b.ox ||
    a.oz !== b.oz ||
    a.height !== b.height ||
    a.half !== b.half ||
    a.underground !== b.underground ||
    a.masonry !== b.masonry ||
    a.houses !== b.houses ||
    a.ground.length !== b.ground.length
  )
    return false;
  for (let i = 0; i < a.ground.length; i++) {
    const p = a.ground[i],
      q = b.ground[i];
    if (
      p !== q &&
      (p.id !== q.id || p.y !== q.y || p.known !== q.known || p.flags !== q.flags || p.name !== q.name
        || p.tunnel !== q.tunnel || p.passage !== q.passage || p.crown !== q.crown)
    )
      return false;
  }
  for (let i = 0; i < a.occupied.length; i++) if (a.occupied[i] !== b.occupied[i]) return false;
  return true;
}

export function createSceneryCache() {
  let previous,
    terrain,
    missing,
    bytes = 0;
  const props = new Map();
  return function begin(model) {
    const stats = { terrain: 0, props: 0, triangles: 0 };
    if (previous?.map !== model.map) {
      props.clear();
      bytes = 0;
    }
    return {
      stats,
      ground(g, draw) {
        const { map, ox, oz, height, half, underground, ground } = model;
        const state = {
          map,
          ox,
          oz,
          height,
          half,
          underground,
          ground,
          occupied: occupied(model),
          masonry: underground && model.objects.some((o) => o.name?.startsWith('dungeon ')),
          houses: JSON.stringify(model.houses.filter((h) => !h.boat).map((h) => [h.x, h.y, h.z, h.w, h.d])),
        };
        if (terrain && sameTerrain(previous, state) && g.append(terrain)) {
          stats.terrain++;
          stats.triangles += terrain.data.length / TRIANGLE_SIZE;
        } else {
          missing = draw(g, model);
          terrain = !g.full && g.count <= 40000 ? g.snapshot(0) : null;
        }
        previous = state;
        return missing;
      },
      prop(g, key, o, draw) {
        const cached = props.get(key);
        if (cached) {
          props.delete(key);
          props.set(key, cached);
          if (g.append(cached, o.x - cached.x, o.y - cached.y, o.z - cached.z)) {
            stats.props++;
            stats.triangles += cached.data.length / TRIANGLE_SIZE;
            return;
          }
          return draw();
        }
        const start = g.count;
        const section = g.section(null, draw);
        if (g.full || g.count === start || g.count - start > 10000) return;
        const part = g.snapshot(start);
        part.animated = section.animated;
        part.x = o.x;
        part.y = o.y;
        part.z = o.z;
        bytes += part.data.byteLength;
        while (bytes > MAX_PROP_BYTES) {
          const oldest = props.keys().next().value;
          bytes -= props.get(oldest).data.byteLength;
          props.delete(oldest);
        }
        props.set(key, part);
      },
    };
  };
}
