// All observations belong to the local player. No packet generation, world
// searches or requests for status. A new FieldNotes instance owns each trip.
export const limits = { notes: 60, tasks: 24, stock: 8, timers: 6, trail: 500, route: 96, records: 12 };

const integer = (n, max = 65535) => Number.isInteger(n) && n >= 0 && n <= max;
const validPoint = p => integer(p?.x) && integer(p.y) && integer(p.map, 255);
const trim = (s, n) => typeof s === 'string' ? s.slice(0, n).trim() : '';

// Separate from profile JSON so private notes never become part of a
// settings export, legacy profile migration, atlas share or paper chart.
export function readNotebook(raw) {
  let data;
  try { data = JSON.parse(raw); } catch { /* Corrupt or unavailable storage. */ }
  const rows = (name, count) => Array.isArray(data?.[name]) ? data[name].slice(0, count) : [];
  return {
    notes: rows('notes', limits.notes).filter(n =>
      validPoint(n) && trim(n.text, 180) && integer(n.at, 8640000000000000)
    ).map(n => ({ map: n.map, x: n.x, y: n.y, text: trim(n.text, 180), at: n.at })),
    tasks: rows('tasks', limits.tasks).filter(t =>
      trim(t?.text, 60) && integer(t.goal, 999) && t.goal && integer(t.done, t.goal)
    ).map(t => ({ text: trim(t.text, 60), done: t.done, goal: t.goal })),
    stock: rows('stock', limits.stock).filter(t =>
      trim(t?.name, 60) && integer(t.itemId) && integer(t.hue) && integer(t.min, 60000) && t.min
    ).map(t => ({ name: trim(t.name, 60), itemId: t.itemId, hue: t.hue, min: t.min })),
    records: rows('records', limits.records).filter(r =>
      trim(r?.key, 1600) && Array.isArray(r.splits) && r.splits.length >= 2 && r.splits.length <= limits.route &&
      r.splits.every((ms, i) => integer(ms, Number.MAX_SAFE_INTEGER) && (!i || ms > r.splits[i - 1]))
    ).map(r => ({ key: trim(r.key, 1600), splits: r.splits })),
    large: data?.large === true,
    left: data?.left === true,
    radius: [0, 2, 5].includes(data?.radius) ? data.radius : 2,
    threshold: [0, 25, 50].includes(data?.threshold) ? data.threshold : 25,
  };
}

// The first unacknowledged walking request retains the tile the player
// occupied before prediction. Turns have no positional effect.
export function observedTile(player, mapId, pendingMoves) {
  let pos = player;
  if (pendingMoves?.size) {
    for (const move of pendingMoves.values()) {
      if (move.prev) { pos = move.prev; break; }
    }
  }
  return { x: pos.x, y: pos.y, map: player.map ?? mapId };
}

const distance = (a, b) => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));
const winds = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
export function bearing(from, to) {
  if (from.map !== to.map) return null;
  const tiles = distance(from, to);
  const degrees = Math.atan2(to.x - from.x, from.y - to.y) * 180 / Math.PI;
  return { tiles, direction: tiles ? winds[(Math.round(degrees / 45) + 8) % 8] : 'Here', degrees };
}

export class Compass {
  constructor(label, points) {
    this.label = label;
    this.steps = points.filter(validPoint).slice(0, limits.route).map(({ x, y, map }) => ({ x, y, map }));
    this.index = 0;
  }
  get target() { return this.steps[this.index]; }
  update(from, radius) {
    while (this.target) {
      const arrow = bearing(from, this.target);
      if (!arrow || arrow.tiles > radius) return arrow;
      this.index++;
    }
    return null;
  }
}

// Personal, local practice only. Meet every point in order. Never compare
// different facets, routes, directions or arrival radii under one record.
export class RouteTrial extends Compass {
  constructor(points, radius, records) {
    super('Time trial', points);
    this.radius = radius;
    this.key = this.steps[0]?.map + '/' + radius + '/' + this.steps.map(p => p.x + ',' + p.y).join('/');
    this.best = records.find(r => r.key === this.key && r.splits.length === this.steps.length)?.splits;
    this.splits = [];
    if (this.steps.length < 2 || this.steps.length !== points.length ||
        this.steps.some((p, i) => p.map !== this.steps[0].map ||
          (i && distance(p, this.steps[i - 1]) <= radius * 2))) {
      this.invalid = 'Use at least two points on one facet. Leave more than twice the arrival radius between them.';
    }
  }
  update(from, _radius, now, trip) {
    if (this.invalid || !this.target) return null;
    if (this.index && (this.gaps !== trip.gaps || this.deaths !== trip.deaths)) {
      this.invalid = 'Trial ended after a travel break or death.';
      return null;
    }
    const arrow = bearing(from, this.target);
    if (!arrow || arrow.tiles > this.radius || trip.dead) return arrow;
    if (!this.index) {
      this.started = now;
      this.gaps = trip.gaps;
      this.deaths = trip.deaths;
    }
    this.splits.push(Math.round(now - this.started));
    this.index++;
    if (this.target) return bearing(from, this.target);
    this.newBest = !this.best || this.splits.at(-1) < this.best.at(-1);
    return null;
  }
  record(records) {
    if (!this.newBest || this.recorded) return false;
    this.recorded = true;
    const i = records.findIndex(r => r.key === this.key);
    if (i !== -1) records.splice(i, 1);
    records.unshift({ key: this.key, splits: this.splits.slice() });
    records.length = Math.min(records.length, limits.records);
    return true;
  }
  elapsed(now) {
    return this.target ? (this.index ? now - this.started : 0) : this.splits.at(-1);
  }
}

// Restrict this to known backpack descendants. Other open bags may be
// shop inventories, bank boxes, corpses or somebody else's containers.
export function supplies(world, stock) {
  const pack = world.player?.equipment?.get(21)?.serial;
  const items = stock.map(s => ({ ...s, count: 0 }));
  if (!items.length || !pack) return items;
  for (const piece of world.descendantsOf(pack)) {
    const match = items.find(s => s.itemId === piece.itemId && s.hue === (piece.hue ?? 0));
    if (match) match.count += piece.amount || 1;
  }
  return items;
}

export class Journey {
  constructor(start, now, player) {
    this.camp = start;
    this.started = now;
    this.trail = [start];
    this.tiles = this.gaps = this.deaths = 0;
    this.spent = this.gained = this.received = this.largestHit = 0;
    this.dealt = null;
    this.health = [];
    this.skills = new Map();
    this.dead = !!player.isDead;
    this.sample(start, now, player);
  }
  skill({ id, base }) {
    if (!integer(id, 255) || !integer(base)) return;
    const first = this.skills.get(id)?.first ?? base;
    this.skills.set(id, { first, base });
  }
  damage({ serial, source, amount }, me) {
    if (!me || !integer(amount) || !amount) return;
    if (serial === me) {
      this.received += amount;
      this.largestHit = Math.max(this.largestHit, amount);
    } else if (source === me) {
      // Only an explicit source identifies an outgoing hit.
      this.dealt = (this.dealt ?? 0) + amount;
    }
  }
  sample(point, now, p) {
    const prev = this.trail.at(-1);
    const moved = distance(point, prev);
    if (this.interrupted || point.map !== prev.map || moved > 5) {
      this.interrupted = false;
      this.gaps++;
      this.trail = [point];
    } else if (moved) {
      this.tiles += moved;
      this.trail.push(point);
      if (this.trail.length > limits.trail) this.trail.shift();
    }
    if (p.isDead && !this.dead) {
      this.deaths++;
      this.fall = point;
    }
    this.dead = !!p.isDead;
    if (Number.isFinite(p.gold)) {
      if (this.gold != null) {
        this.gained += Math.max(0, p.gold - this.gold);
        this.spent += Math.max(0, this.gold - p.gold);
      }
      this.gold = p.gold;
    }
    const hp = p.hp ?? p.hits;
    const max = p.hpMax ?? p.hitsMax;
    this.percent = Number.isFinite(hp) && max > 0 ? Math.min(100, Math.max(0, hp / max * 100)) : null;
    if (this.percent != null) this.low = Math.min(this.low ?? 100, this.percent);
    const second = Math.floor((now - this.started) / 1000);
    if (second !== this.second) {
      this.second = second;
      this.health.push({ second, hp: this.percent });
      while (this.health[0].second <= second - 60) this.health.shift();
    }
  }
  backtrack() {
    const points = [];
    let prev = this.trail.at(-1);
    for (let i = this.trail.length - 2; i >= 0 && points.length < limits.route; i--) {
      if (i === 0 || distance(prev, this.trail[i]) >= 6) {
        prev = this.trail[i];
        points.push(prev);
      }
    }
    return points;
  }
}

// Absolute deadlines keep hidden tabs from gaining time. Expiry is latched
// so the user can review alarms even after a long pause.
export class FieldTimer {
  constructor(name, seconds, now) {
    this.name = name;
    this.duration = seconds * 1000;
    this.restart(now);
  }
  restart(now, ms = this.duration) {
    this.period = ms;
    this.deadline = now + ms;
    this.paused = null;
  }
  left(now) { return this.paused ?? Math.max(0, this.deadline - now); }
  toggle(now) {
    if (this.paused != null) this.restart(now, this.paused);
    else if (this.left(now)) this.paused = this.left(now);
  }
}

export function duration(ms) {
  const s = Math.max(0, Math.floor(ms / 1000));
  const pad = x => String(x).padStart(2, '0');
  return (s >= 3600 ? Math.floor(s / 3600) + ':' : '') + pad(Math.floor(s / 60) % 60) + ':' + pad(s % 60);
}
