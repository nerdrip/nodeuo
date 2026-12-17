import { scriptCosts } from './performance-lab-routes.js';

// This is intentionally a small in-memory observer. No account data, event
// payloads, entity references or script state survive a sample.
const WINDOW = 300_000, CAPACITY = 4096;
const label = (text) => typeof text === 'string' ? text.slice(0, 88) : '';
const source = (file) => label(file?.replace?.(/\\/g, '/').split('/').slice(-2).join('/'));
const online = (m) => m && (!m.isPlayer || m.client);
const bounded = (query, key, fallback, min, max) => {
  const value = Number(query.get(key) || fallback);
  return Number.isInteger(value) ? Math.min(max, Math.max(min, value)) : fallback;
};

function activity(world, signal) {
  const ring = new Array(CAPACITY), spells = new Map();
  let cursor = 0, evictedAt = 0;
  function record(m, kind, value = 1) {
    if (!m || !Number.isInteger(m.x) || !Number.isInteger(m.y) || !(value > 0) || !Number.isSafeInteger(value)) return;
    if (ring[cursor]) evictedAt = ring[cursor].at;
    ring[cursor] = { at: Date.now(), map: m.map | 0, x: m.x, y: m.y, kind, value };
    cursor = (cursor + 1) % CAPACITY;
  }
  function time({ spellId, name, elapsed, failed }) {
    if (!Number.isInteger(spellId) || !Number.isFinite(elapsed) || elapsed < 0) return;
    let row = spells.get(spellId);
    if (!row) {
      if (spells.size >= 512) return;
      row = { spellId, name: label(name), calls: 0, errors: 0, totalMs: 0, maxMs: 0 };
      spells.set(spellId, row);
    }
    row.calls++;
    if (failed) row.errors++;
    row.totalMs += elapsed;
    row.maxMs = Math.max(row.maxMs, elapsed);
  }
  if (world?.events?.on && signal && !signal.aborted) {
    const off = [
      world.events.on('mobile:killed', (e) => record(e.victim ?? e.mobile, 'deaths')),
      world.events.on('combat:damage', (e) => record(e.victim, 'hits')),
      world.events.on('spell:resolved', (e) => record(e.player, 'casts')),
      world.events.on('vendor:trade', (e) => record(e.vendor, e.type === 'sell' ? 'paid' : 'spent', e.gold)),
      world.events.on('spell:profiled', time),
    ];
    signal.addEventListener('abort', () => off.forEach((f) => f?.()), { once: true });
  }
  return {
    spells,
    collect(now, visible, cell) {
      for (const e of ring) {
        if (!e || e.at < now - WINDOW || !visible(e)) continue;
        const row = cell(e);
        row[e.kind] += e.value;
        row.events++;
      }
      return evictedAt > 0 && evictedAt >= now - WINDOW;
    },
  };
}

function summary(m, ai) {
  const id = m.serial, diag = ai?.diagnostics?.get(id);
  return {
    serial: id, name: label(m.name), kind: label(m.kind || m.vendorKind),
    player: Boolean(m.isPlayer), x: m.x, y: m.y, z: m.z | 0, hp: m.hp | 0, hpMax: m.hpMax | 0,
    behavior: label(ai?.bindings?.get(id)?.behavior), status: label(diag?.status),
    calls: diag?.tickCount ?? 0, lastMs: diag?.lastTickMs ?? 0, totalMs: diag?.totalTickMs ?? 0,
  };
}

function detail(m, world, ai, route) {
  const binding = ai?.bindings?.get(m.serial), diag = ai?.diagnostics?.get(m.serial);
  const targetSerial = (binding?.state?.targetSerial ?? m.combatant ?? 0) >>> 0;
  const target = targetSerial && world.mobiles.get(targetSerial);
  const tracked = online(target) && m.map === target.map;
  const history = (diag?.history ?? []).slice(-8).map((s) => ({
    at: s.at, behavior: label(s.behavior), x: s.x | 0, y: s.y | 0, hp: s.hp | 0, target: s.target >>> 0,
  }));
  return {
    ...summary(m, ai), mana: m.mana | 0, stam: m.stam | 0,
    script: source(ai?.behaviorSources?.get(binding?.behavior)),
    tactic: label(binding?.state?.tactic), leader: binding?.state?.leaderSerial >>> 0,
    lastAt: diag?.lastTickAt ?? 0, skipped: diag?.skippedCount ?? 0, history,
    target: tracked ? { serial: targetSerial, name: label(target.name), x: target.x, y: target.y,
      distance: Math.max(Math.abs(m.x - target.x), Math.abs(m.y - target.y)) } : null,
    missingTarget: Boolean(targetSerial && !tracked),
    route: binding && tracked ? route(m, target) : null,
  };
}

export function registerInspectorRoutes(routes, { world, ai, scriptRuntime, signal }) {
  const events = activity(world, signal);
  let profile, recentRoute;
  const preview = (m, target) => {
    if (!ai?.previewRoute) return null;
    const now = Date.now(), key = [m.serial, m.map, m.x, m.y, m.z, target.serial, target.x, target.y, target.z].join(':');
    if (recentRoute && now - recentRoute.at < 500) {
      return recentRoute.key === key ? recentRoute.value : { reason: 'Route budget busy', points: [] };
    }
    recentRoute = { at: now, key, value: null };
    try {
      return recentRoute.value = ai.previewRoute(m, target, { diagnostic: true, maxNodes: 512 });
    } catch {
      return { reason: 'Pathfinding unavailable', points: [] };
    }
  };
  routes.push({
    method: 'GET', path: '/api/performance-lab/inspector',
    run({ session, query }) {
      if (session?.accessLevel !== 'Admin') return { error: 'Admin access required.' };
      const now = Date.now(), radius = bounded(query, 'radius', 32, 12, 96);
      const serial = bounded(query, 'serial', 0, 0, 0x7fffffff);
      const selected = world.mobiles.get(serial);
      const focus = online(selected) && query.get('follow') === '1' ? selected : null;
      const map = focus?.map ?? bounded(query, 'map', 1, 0, 5);
      const x = focus?.x ?? bounded(query, 'x', 2490, 0, 7167);
      const y = focus?.y ?? bounded(query, 'y', 548, 0, 4095);
      const visible = (m) => m.map === map && Math.abs(m.x - x) <= radius && Math.abs(m.y - y) <= radius;
      const size = Math.max(2, Math.ceil(radius / 8)), cells = new Map();
      function cell(m) {
        const a = Math.floor(m.x / size) * size, b = Math.floor(m.y / size) * size;
        const key = b * 65536 + a;
        if (!cells.has(key)) cells.set(key, {
          x: a, y: b, players: 0, npcs: 0, ms: 0, events: 0, deaths: 0, hits: 0, casts: 0, spent: 0, paid: 0,
        });
        return cells.get(key);
      }
      let visited = 0, players = 0, npcs = 0, truncated = false;
      const actors = [], costs = [];
      const serials = world.sectors?.mobileSerialsNear(map, x, y, radius) ?? world.mobiles.keys();
      for (const id of serials) {
        if (++visited > 1500) { truncated = true; break; }
        const m = world.mobiles.get(id);
        if (!online(m) || !visible(m)) continue;
        const row = cell(m), diag = ai?.diagnostics?.get(id);
        if (m.isPlayer) { players++; row.players++; }
        else {
          npcs++;
          row.npcs++;
          if (diag?.tickCount) costs.push({ id, total: diag.totalTickMs ?? 0 });
          if (now - diag?.lastTickAt <= 5000) row.ms += diag.lastTickMs;
        }
        if (actors.length < 240) actors.push(summary(m, ai));
      }
      const clipped = events.collect(now, visible, cell);
      const active = online(selected) && visible(selected) ? detail(selected, world, ai, preview) : null;
      if (!profile || now - profile.at >= 4000) {
        const scripts = scriptCosts(scriptRuntime, ai);
        profile = {
          at: now, scripts: scripts.top.map((s) => ({ ...s, file: source(s.file), kind: label(s.kind) })),
          spells: [...events.spells.values()].sort((a, b) => b.totalMs - a.totalMs).slice(0, 8).map((s) => ({ ...s })),
        };
      }
      return {
        at: now, map, x, y, radius, size, players, npcs, truncated, clipped, actors, active,
        cells: [...cells.values()], profile,
        costs: costs.sort((a, b) => b.total - a.total).slice(0, 8).map(({ id }) => summary(world.mobiles.get(id), ai)),
      };
    },
  });
}
