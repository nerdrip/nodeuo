// Local cartography. Distances use UO's eight-way movement metric. No
// elevation, passability, wraps or third-party positions are inferred here.
import { bearing } from './field-notes.js';

export const uint = (v, max = 65535) => Number.isInteger(v) && v >= 0 && v <= max;
export const valid = p => uint(p?.x) && uint(p?.y) && uint(p?.map, 255);
export const nameOf = v => typeof v === 'string' ? v.trim().slice(0, 40) : '';
export const range = (p, q) => Math.max(Math.abs(p.x - q.x), Math.abs(p.y - q.y));

export function route(points, loop, pace, stop, budget) {
  if (!points.length || points.some(p => !valid(p) || p.map !== points[0].map)) return null;
  const path = loop && points.length > 1 ? [...points, points[0]] : points;
  let length = 0, spent = 0, within = 0, longest = 0;
  const legs = path.map((p, i) => {
    const a = i ? path[i - 1] : p;
    const b = path[i + 1];
    const { tiles, direction } = bearing(a, p);
    const saved = b && i ? tiles + range(p, b) - range(a, b) : 0;
    length += tiles;
    longest = Math.max(longest, tiles);
    const arrival = Math.ceil(length / pace) + Math.max(0, i - 1) * stop;
    spent = arrival + (i && b ? stop : 0);
    if (spent <= budget * 60) within = i;
    return { point: p, tiles, direction, arrival, saved };
  });
  return { length, spent, within, longest, legs };
}

// Held–Karp with a fixed origin. A one-way plan also keeps its destination.
// The UI limits exact permutations independently of the 64-stop grid limit.
export function shortest(points, loop) {
  if (points.length < 3 || points.length > 11 || !route(points, loop, 1, 0, 0)) return null;
  const middle = points.slice(1, loop ? points.length : -1);
  const end = loop ? points[0] : points.at(-1);
  const n = middle.length;
  const last = (1 << n) - 1;
  const cost = new Float64Array((last + 1) * n).fill(Infinity);
  const prev = new Int16Array(cost.length).fill(-1);
  for (let mask = 1; mask <= last; mask++) {
    for (let i = 0; i < n; i++) {
      if (!(mask & (1 << i))) continue;
      const before = mask ^ (1 << i);
      const ix = mask * n + i;
      if (!before) cost[ix] = range(points[0], middle[i]);
      else for (let j = 0; j < n; j++) {
        const c = cost[before * n + j] + range(middle[j], middle[i]);
        if (c < cost[ix]) { cost[ix] = c; prev[ix] = j; }
      }
    }
  }
  let best = Infinity, at = -1;
  for (let i = 0; i < n; i++) {
    const c = cost[last * n + i] + range(middle[i], end);
    if (c < best) { best = c; at = i; }
  }
  let mask = last;
  const order = loop ? [] : [end];
  while (mask) {
    order.unshift(middle[at]);
    const old = at;
    at = prev[mask * n + at];
    mask ^= 1 << old;
  }
  return [points[0], ...order];
}

// Any tile in the intersection of the squares expanded by the minimum
// radius solves the minimax meeting problem. Use the centre of the bounds.
export function rendezvous(points) {
  if (!points.length || points.some(p => !valid(p) || p.map !== points[0].map)) return null;
  const mid = key => {
    const values = points.map(p => p[key]);
    return Math.floor((Math.min(...values) + Math.max(...values)) / 2);
  };
  const centre = { x: mid('x'), y: mid('y'), map: points[0].map };
  return { ...centre, distance: Math.max(...points.map(p => range(p, centre))) };
}

export function survey(here, pattern, side, gap) {
  if (!valid(here) || ![3, 5, 7].includes(side) || !uint(gap, 1000) || !gap) return null;
  const points = [];
  const add = (dx, dy) => points.push({
    x: here.x + gap * dx, y: here.y + gap * dy, map: here.map, name: 'Site ' + (points.length + 1),
  });
  const r = Math.floor(side / 2);
  if (pattern === 'Spiral') {
    add(0, 0);
    for (let i = 1; i <= r; i++) {
      for (let j = -i + 1; j <= i; j++) add(i, j);
      for (let j = i - 1; j >= -i; j--) add(j, i);
      for (let j = i - 1; j >= -i; j--) add(-i, j);
      for (let j = -i + 1; j <= i; j++) add(j, -i);
    }
  } else {
    for (let y = 0; y < side; y++) {
      for (let x = 0; x < side; x++) add(y % 2 ? r - x : x - r, y - r);
    }
  }
  return points.every(valid) ? points : null;
}

// A local range-finding game. The secret is a generated tile, not a world
// object. The display is deduced exclusively from the player's soundings.
export const modes = [
  { name: 'Harbour', radius: 5, charges: 8, tolerance: 2 },
  { name: 'Offshore', radius: 10, charges: 6, tolerance: 1 },
  { name: 'Blackwater', radius: 15, charges: 4, tolerance: 1 },
];

export class Echo {
  constructor(here, level, now, random = Math.random) {
    const mode = modes[level];
    const cells = [];
    for (let dy = -mode.radius; dy <= mode.radius; dy++) {
      for (let dx = -mode.radius; dx <= mode.radius; dx++) {
        const p = { x: here.x + dx, y: here.y + dy, map: here.map };
        if (valid(p) && range(here, p) >= mode.radius - 1) cells.push(p);
      }
    }
    this.level = level;
    this.mode = mode;
    this.origin = here;
    this.last = here;
    this.cells = cells;
    this.target = cells[Math.floor(random() * cells.length)];
    this.samples = [];
    this.started = now;
    this.walked = 0;
  }
  move(p, dead, now, interrupted = false) {
    if (this.end) return;
    if (dead || interrupted || p.map !== this.origin.map || range(this.last, p) > 5) {
      this.finish(dead ? 'Fallen' : 'Travel break', now);
      return;
    }
    this.walked += range(this.last, p);
    this.last = p;
  }
  ping(now) {
    if (this.end) return 'Start another hunt.';
    if (this.samples.length >= this.mode.charges) return 'No soundings left. Try a recovery.';
    if (this.samples.some(p => !range(p, this.last))) return 'Take a reading on a different tile.';
    const tiles = range(this.last, this.target);
    this.cells = this.cells.filter(p => range(this.last, p) === tiles);
    const last = this.samples.at(-1);
    const trend = !last ? 'First echo' : tiles === last.tiles ? 'Steady' : tiles < last.tiles ? 'Warmer' : 'Colder';
    this.samples.push({ ...this.last, tiles, trend });
    if (tiles <= this.mode.tolerance) this.finish('Found', now);
    return trend + ' · ' + tiles + ' tiles';
  }
  recover(now) {
    if (this.end) return;
    this.finish(range(this.last, this.target) <= this.mode.tolerance ? 'Found' : 'Missed', now);
  }
  hint() {
    if (this.end || this.hinted || this.level === 2) return;
    this.hinted = true;
    const axis = this.target.x >= this.origin.x;
    this.cells = this.cells.filter(p => (p.x >= this.origin.x) === axis);
  }
  finish(end, now) {
    if (this.end) return;
    this.end = end;
    this.ms = Math.max(0, Math.round(now - this.started));
    this.score = end === 'Found' ? Math.max(1, 500 + 50 * (this.mode.charges - this.samples.length)
      - Math.ceil(this.ms / 1000) - this.walked - (this.hinted ? 150 : 0)) : 0;
  }
}
