// Negotiated presentation only. Never change weather packets or authoritative
// entity tables. All allocations are made at snapshot time, not per draw.
import { decodeCalendar } from './realm-cycle.js';
import { readForges, sampleForges } from './forge-scene.js';
const fronts = new Set(['rain', 'storm', 'snow', 'fog']);
const scars = new Set(['ash', 'scorch', 'bloom', 'frost', 'rubble', 'rut', 'tracks']);
const none = Object.freeze([]);
const empty = Object.freeze({ front: null, scars: none, emitters: none });
const bound = (x, lo, hi) => Number.isFinite(x) && x >= lo && x <= hi;
const integer = (n, lo, hi) => Number.isInteger(n) && bound(n, lo, hi);
const point = (p) => p && integer(p.x, 0, 65535) && integer(p.y, 0, 65535) && integer(p.z, -128, 127);
const valid = (w, p) => p && w.player && p.viewer === w.player.serial && p.map === w.mapId;
const clamp = (t) => Math.max(0, Math.min(1, t));
const ease = (t) => t * t * (3 - 2 * t);
const state = (w) => (w.nodeUORegional ??= { view: { front: null, scars: [], emitters: none } });

function polar(w, p) {
  if (
    !point(p) ||
    p.map !== w.mapId ||
    !integer(p.radius, 4, 96) ||
    !integer(p.seed, 1, 65535) ||
    !integer(p.phase, 0, 3) ||
    !integer(p.note, -1, 2) ||
    !Array.isArray(p.stones) ||
    p.stones.length !== 3
  )
    return null;
  const stones = [];
  for (const a of p.stones) {
    if (
      !point(a) ||
      !integer(a.serial, 1, 0x7fffffff) ||
      Math.max(Math.abs(p.x - a.x), Math.abs(p.y - a.y), Math.abs(p.z - a.z)) > 4 ||
      stones.some((b) => a.serial === b.serial)
    )
      return null;
    const { serial, x, y, z } = a;
    stones.push({ serial, x, y, z });
  }
  const { map, x, y, z, phase, seed, radius, note } = p;
  return { map, x, y, z, phase, seed, radius, note, stones, intensity: 0 };
}
function samplePolar(w) {
  const a = w.aurora;
  if (!a) return;
  const d = Math.hypot(w.player.x - a.x, w.player.y - a.y);
  a.intensity = ease(clamp((a.radius - d) / 16));
}
function signals(w, watch) {
  if (!watch || watch.map !== w.mapId || !Array.isArray(watch.lights) || watch.lights.length !== 3)
    return null;
  const lights = [];
  let dark = false;
  for (const l of watch.lights) {
    if (
      !point(l) ||
      !integer(l.serial, 1, 0x7fffffff) ||
      typeof l.lit !== 'boolean' ||
      (dark && l.lit) ||
      lights.some((a) => a.serial === l.serial)
    )
      return null;
    dark = !l.lit;
    const { serial, x, y, z, lit } = l;
    lights.push({ serial, x, y, z, lit });
  }
  return watch.complete === !dark ? { map: watch.map, lights, complete: !dark } : null;
}

function segments(rows, map, weather) {
  const validKinds = weather ? fronts : scars;
  const output = [];
  for (const p of rows.slice(0, weather ? 4 : 12)) {
    if (
      !point(p) ||
      p.map !== map ||
      !validKinds.has(p.kind) ||
      typeof p.id !== 'string' ||
      p.id.length > 64 ||
      !integer(p.radius, 1, weather ? 256 : 12) ||
      !bound(p.intensity, 0, 1) ||
      !bound(p.dx, -4, 4) ||
      !bound(p.dy, -4, 4) ||
      !Number.isSafeInteger(p.startedAt) ||
      !Number.isSafeInteger(p.expiresAt) ||
      p.expiresAt <= p.startedAt
    )
      continue;
    const { id, kind, x, y, z, radius, dx, dy, intensity, startedAt, expiresAt } = p;
    const view = { id, kind, x, y, z, map, radius, dx, dy, intensity, windX: 0, windY: 0, wetness: 0 };
    output.push({ x, y, intensity, startedAt, expiresAt, view });
  }
  return output;
}

export function acceptRegionalScene(w, p, now = Date.now()) {
  if (!valid(w, p) || !Number.isSafeInteger(p.at) || !Array.isArray(p.fronts) || !Array.isArray(p.scars))
    return false;
  const s = state(w);
  if (valid(w, s.weather) && s.weather.at > p.at && s.weather.until > now) return false;
  // Discard implausible offsets after sleep or a local clock adjustment.
  // Never extrapolate the first unclocked packet beyond its own timestamp.
  const skew = p.at - now;
  const sync = w.nodeUOClock?.offsetMs;
  const offset = Number.isFinite(sync) && Math.abs(sync - skew) < 5000 ? sync : skew;
  w.aurora = polar(w, p.aurora);
  samplePolar(w);
  w.signalWatch = signals(w, p.signalWatch);
  const forges = readForges(w, p);
  w.minocForges = sampleForges(w, forges, p.at);
  const ship = p.ghostShip;
  w.maritime =
    point(ship) && ship.map === w.mapId && integer(ship.serial, 1, 0x7fffffff) && bound(ship.intensity, 0, 1)
      ? {
          ghostShip: {
            map: ship.map,
            x: ship.x,
            y: ship.y,
            z: ship.z,
            serial: ship.serial,
            intensity: ship.intensity,
          },
        }
      : null;
  s.weather = {
    viewer: p.viewer,
    map: p.map,
    at: p.at,
    until: now + 20000,
    offset,
    forges,
    calendar: decodeCalendar(p.calendar),
    fronts: segments(p.fronts, p.map, true),
    scars: segments(p.scars, p.map, false),
  };
  return true;
}

export function acceptRegionalAudio(w, p, now = Date.now()) {
  if (!valid(w, p) || !Array.isArray(p.emitters)) return false;
  const emitters = [];
  for (const e of p.emitters.slice(0, 8)) {
    if (
      !point(e) ||
      !integer(e.serial, 1, 0x7fffffff) ||
      !integer(e.soundId, 0, 65534) ||
      !bound(e.gain, 0, 1)
    )
      continue;
    const { serial, soundId, x, y, z, gain } = e;
    emitters.push({
      serial,
      soundId,
      x,
      y,
      z,
      map: p.map,
      gain,
      loop: e.loop === true,
      intervalMs: integer(e.intervalMs, 1000, 60000) ? e.intervalMs : 8000,
    });
  }
  state(w).audio = { viewer: p.viewer, map: p.map, until: now + 20000, emitters };
  return true;
}

export function regionalScene(w, now = Date.now()) {
  const s = w?.nodeUORegional;
  if (!s) return empty;
  const { weather, audio, view } = s;
  view.emitters = valid(w, audio) && audio.until > now ? audio.emitters : none;
  view.front = null;
  view.scars.length = 0;
  if (!valid(w, weather) || weather.until <= now) {
    if (w.aurora) w.aurora = null;
    if (w.signalWatch) w.signalWatch = null;
    if (w.minocForges) w.minocForges = null;
    if (w.maritime) w.maritime = null;
    return view;
  }
  samplePolar(w);
  const at = Math.max(weather.at, now + weather.offset);
  if (weather.forges) w.minocForges = sampleForges(w, weather.forges, at);
  for (const entry of weather.fronts) {
    const p = entry.view;
    if (at < entry.startedAt || at >= entry.expiresAt) continue;
    const elapsed = (at - entry.startedAt) * 0.001;
    p.x = entry.x + p.dx * elapsed;
    p.y = entry.y + p.dy * elapsed;
    const distance = Math.hypot(w.player.x - p.x, w.player.y - p.y);
    const edge = ease(clamp((1 - distance / p.radius) * 2));
    const fade = ease(
      clamp(
        Math.min(at - entry.startedAt, entry.expiresAt - at) /
          Math.min(3000, (entry.expiresAt - entry.startedAt) * 0.3),
      ),
    );
    p.intensity = entry.intensity * edge * fade;
    if (p.intensity <= 0 || p.intensity <= (view.front?.intensity ?? 0)) continue;
    const speed = Math.max(0.4, Math.hypot(p.dx, p.dy));
    p.windX = (p.dx / speed) * p.intensity;
    p.windY = (p.dy / speed) * p.intensity;
    p.wetness = p.kind === 'storm' || p.kind === 'rain' ? p.intensity : 0;
    view.front = p;
  }
  for (const entry of weather.scars) {
    const p = entry.view;
    if (at < entry.startedAt || at >= entry.expiresAt || Math.abs(w.player.z - p.z) > 16) continue;
    p.intensity =
      entry.intensity *
      ease(clamp((entry.expiresAt - at) / Math.min(60000, (entry.expiresAt - entry.startedAt) * 0.35)));
    view.scars.push(p);
  }
  return view;
}
