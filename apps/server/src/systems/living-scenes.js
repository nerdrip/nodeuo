import { NodeUODelivery, NodeUOJsonKind } from '@uo/nodeuo-protocol';
import { sendNodeUOFeature } from '../net/handlers/nodeuo-modern.js';
import { canQueryMobile, queryTarget } from '../net/handlers/query-visibility.js';
import { clientUpdateRange, inWorldLayer } from '../world/visibility.js';
import { clean, distance, online } from './frontier-common.js';
import { sceneEmitters } from './regional-audio.js';
import { visibleRegion } from './regional-scenes.js';
import { partItem } from './living-yards.js';

import { auroraSnapshot, currentSong } from './aurora.js';
import { watchSnapshot } from './harbour-watch.js';
import { vessel } from './tide-route.js';
import { calendarAt } from './realm-calendar.js';
import { forgeScene, sameForges } from './minoc-forges.js';
export const negotiated = (state) => !!state?.nodeUOJsonTransport && !!state.supportsNodeUO?.('world.living');

export function homeOf({ houses, wards }, m) {
  const h = houses?.houseAt?.(m.x, m.y, m.map);
  if (!h || h.editing || wards?.concealed?.(h, m) || !inWorldLayer(m, h)) return null;
  const role = houses.roleOf(h, m.serial);
  if (role === 'banned' || (!h.isPublic && !['owner', 'coowner', 'friend'].includes(role))) return null;
  return h;
}

export function homeRecord(ctx, house) {
  const site = house && ctx.world._livingWorld?.places?.homes[house.id];
  return site &&
    house.ownerSerial === site.owner &&
    site.map === house.map &&
    ctx.houses.houseAt(site.x, site.y, site.map) === house
    ? site
    : null;
}

function viewOf(site, parts, actor) {
  const { id, name, x, y, z, map, radius, phase, health, spell } = site;
  const history =
    site.owner && site.owner !== actor.serial
      ? []
      : site.history.slice(0, 5).map(({ at, text }) => ({ at, text }));
  return { id, name, x, y, z, map, radius, phase, health, spell, history, parts };
}
// Yards occupy fixed pads. Build each map's coarse index once per pulse,
// even when hundreds of viewers share the same district.
function yardIndex(world) {
  const cells = new Map();
  for (const yard of Object.values(world._livingWorld?.places?.yards ?? {})) {
    const key = yard.map * 16777216 + (yard.y >> 5) * 2048 + (yard.x >> 5);
    let cell = cells.get(key);
    if (!cell) cells.set(key, (cell = []));
    cell.push(yard);
  }
  return cells;
}
function* nearbyYards(cells, actor, reach) {
  if (!cells.size) return;
  for (let y = Math.max(0, actor.y - reach) >> 5; y <= Math.min(65535, actor.y + reach) >> 5; y++)
    for (let x = Math.max(0, actor.x - reach) >> 5; x <= Math.min(65535, actor.x + reach) >> 5; x++) {
      const rows = cells.get(actor.map * 16777216 + y * 2048 + x);
      if (rows) yield* rows;
    }
}
function visibleSites(ctx, state, cells) {
  const { mobile: actor } = state,
    ledger = ctx.world._livingWorld?.places;
  if (!ledger) return [];
  const sites = [];
  const home = homeRecord(ctx, homeOf(ctx, actor));
  if (home?.spell && distance(actor, home) <= home.radius && Math.abs(actor.z - home.z) <= 8)
    sites.push(viewOf(home, [], actor));
  for (const yard of nearbyYards(cells, actor, clientUpdateRange(state))) {
    if (distance(actor, yard) > clientUpdateRange(state) || Math.abs(actor.z - yard.z) > 16) continue;
    const parts = [];
    for (const part of yard.parts) {
      if (!state._visibleItems?.has(part.serial)) continue;
      const item = partItem(ctx, part);
      if (!item || queryTarget(state, item.serial) !== item) continue;
      const { serial, kind, x, y, z, phase } = part;
      parts.push({ serial, kind, x, y, z, phase });
    }
    if (parts.length) sites.push(viewOf(yard, parts, actor));
  }
  return sites;
}

const crafts = new Map([
  ['blacksmith', 'hammer'],
  ['carpenter', 'hammer'],
  ['baker', 'cook'],
  ['innkeeper', 'cook'],
  ['mage', 'read'],
  ['herbalist', 'read'],
]);
function residentTask(m, r) {
  if (r.activity === 'Waiting for iron') return 'read';
  if (r.mode === 'shelter' || r.mode === 'rebuild') return r.mode;
  if (r.mode === 'home') return 'sleep';
  if (r.mode === 'rest') return 'read';
  if (['At the counter', 'Market', 'Afternoon delivery', 'Collecting supplies'].includes(r.activity))
    return 'trade';
  return crafts.get(m.vendorKind) ?? 'trade';
}

// Shared work ends before any viewer-specific access check. Per-actor house
// access, wards, layer and visibility always remain server-authoritative.
function resident(m, r) {
  if (!r) return;
  const { x, y, z, map } = r.destination;
  const atWork =
    Math.max(Math.abs(x - m.x), Math.abs(y - m.y)) <= (r.goalRadius ?? 1) && Math.abs(z - m.z) <= 8;
  const rest = r.mode === 'home' || r.mode === 'rest';
  const task = atWork ? residentTask(m, r) : 'walk';
  return {
    serial: m.serial,
    name: clean(r.name),
    activity: clean(r.duty ?? r.activity, 54),
    mode: r.mode,
    destination: { x, y, z, map },
    next: clean(r.next, 52),
    task,
    seated: atWork && rest,
    lit: atWork && task !== 'sleep' && (r.hour >= 18 || r.hour < 7 || ['shelter', 'rebuild'].includes(task)),
  };
}

export function observe(ctx, state, now, cache = new Map(), cells = yardIndex(ctx.world)) {
  const actor = state.mobile;
  const residents = [];
  const sites = visibleSites(ctx, state, cells);
  for (const serial of state._visibleMobiles ?? []) {
    if (residents.length >= 24) break;
    const m = ctx.world.mobiles.get(serial);
    if (!m?.vendorKind || !canQueryMobile(state, m) || m.flags & 0x80 || m.hidden || m.dead || m.ghost)
      continue;
    const h = ctx.houses?.houseAt?.(m.x, m.y, m.map);
    if (h && (ctx.wards?.concealed?.(h, actor) || (!h.isPublic && h !== homeOf(ctx, actor)))) continue;
    if (!cache.has(serial)) {
      const plan = ctx.systems?.livingWorld?.inspect(serial, now, undefined, undefined, true);
      cache.set(serial, resident(m, plan));
    }
    const row = cache.get(serial);
    if (!row) continue;
    const { x, y, map } = row.destination;
    const house = ctx.houses?.houseAt?.(x, y, map);
    if (house && house !== homeOf(ctx, actor)) continue;
    residents.push(row);
  }
  return { viewer: actor.serial, map: actor.map, sites, residents };
}

// Compare only the public fields in the snapshot. Avoid JSON serialization
// for every idle spectator. A dropped latest frame is repaired by heartbeat.
const sameList = (a, b, test) => a.length === b.length && a.every((x, i) => test(x, b[i]));
const samePoint = (a, b) => a.x === b.x && a.y === b.y && a.z === b.z;
const samePart = (a, b) =>
  a.serial === b.serial && a.kind === b.kind && a.phase === b.phase && samePoint(a, b);
const sameSite = (a, b) =>
  a.id === b.id &&
  a.phase === b.phase &&
  a.health === b.health &&
  a.spell === b.spell &&
  a.name === b.name &&
  a.radius === b.radius &&
  samePoint(a, b) &&
  sameList(a.parts, b.parts, samePart) &&
  sameList(a.history, b.history, (p, q) => p.at === q.at && p.text === q.text);
const sameResident = (a, b) =>
  a.serial === b.serial &&
  a.name === b.name &&
  a.activity === b.activity &&
  a.mode === b.mode &&
  a.next === b.next &&
  a.task === b.task &&
  a.seated === b.seated &&
  a.lit === b.lit &&
  samePoint(a.destination, b.destination);
const sameLiving = (a, b) =>
  sameList(a.sites, b.sites, sameSite) && sameList(a.residents, b.residents, sameResident);
const sameSound = (a, b) =>
  a.serial === b.serial &&
  a.soundId === b.soundId &&
  a.gain === b.gain &&
  a.loop === b.loop &&
  a.intervalMs === b.intervalMs &&
  samePoint(a, b);
const sameAudio = (a, b) => sameList(a.emitters, b.emitters, sameSound);
const sameId = (a, b) => a.id === b.id;
const sameRegion = (a, b) =>
  sameForges(a.forges, b.forges) &&
  a.aurora?.stones[0].serial === b.aurora?.stones[0].serial &&
  a.aurora?.phase === b.aurora?.phase && a.aurora?.note === b.aurora?.note &&
  a.signalWatch?.lights[0].serial === b.signalWatch?.lights[0].serial &&
  a.signalWatch?.lights.findIndex((l) => !l.lit) === b.signalWatch?.lights.findIndex((l) => !l.lit) &&
  a.ghostShip?.serial === b.ghostShip?.serial && a.ghostShip?.x===b.ghostShip?.x && a.ghostShip?.y===b.ghostShip?.y &&
  a.calendar?.index === b.calendar?.index &&
  a.calendar?.at === b.calendar?.at &&
  a.calendar?.span === b.calendar?.span &&
  sameList(a.fronts, b.fronts, sameId) && sameList(a.scars, b.scars, sameId);
function publicEffect(r) {
  const { id, kind, map, x, y, z, startedAt, expiresAt, intensity, radius, dx, dy } = r;
  return { id, kind, map, x, y, z, startedAt, expiresAt, intensity, radius, dx, dy };
}
function lane(feature, same) {
  const last = new WeakMap();
  const phase = feature === 'world.living' ? 0 : feature === 'world.audio-scene' ? 2 : 4;
  return {
    forget: (state) => last.delete(state),
    publish(state, now, payload, active) {
      const before = last.get(state);
      if (!active && !before?.active) return;
      if (
        before &&
        before.until > now &&
        before.payload.viewer === payload.viewer &&
        before.payload.map === payload.map &&
        same(before.payload, payload)
      )
        return;
      if (
        sendNodeUOFeature(state, {
          feature,
          kind: NodeUOJsonKind.Snapshot,
          payload,
          delivery: NodeUODelivery.Latest,
          replace: feature,
          ttlMs: 5000,
        })
      )
        last.set(state, {
          payload,
          // A common weather cue can populate an entire town in one tick.
          // Stagger the first refresh across viewers and channels. Changes
          // and clears remain immediate. Steady state stays at 12 seconds.
          until:
            now +
            (!before || before.until > now || before.populated !== active
              ? 6000 + ((payload.viewer + phase) % 7) * 1000
              : 12000),
          active: active || !!before?.populated,
          populated: active,
        });
    },
  };
}

export function createSceneSender(ctx) {
  const life = lane('world.living', sameLiving),
    weather = lane('world.environment', sameRegion),
    audio = lane('world.audio-scene', sameAudio);
  function publish(actor, now, cache, cells, pulse) {
    const state = actor.client;
    if (!state) return;
    if (!state.nodeUOJsonTransport || !online(ctx.world, actor)) {
      life.forget(state);
      weather.forget(state);
      audio.forget(state);
      return;
    }
    let scene;
    const viewer = actor.serial,
      map = actor.map;
    if (negotiated(state)) {
      scene = observe(ctx, state, now, cache, cells);
      life.publish(state, now, scene, !!(scene.sites.length || scene.residents.length));
    } else life.forget(state);
    const environment = state.supportsNodeUO?.('world.environment');
    const sound = state.supportsNodeUO?.('world.audio-scene');
    const forges = (environment || sound) && forgeScene(state, now);
    if (environment) {
      const region = visibleRegion(state, pulse);
      let calendar = calendarAt(ctx.world, actor, now);
      // Authored UO regions retain their own season (including Desolation).
      if (calendar && ctx.regions?.at?.(actor.map, actor.x, actor.y)?.at(-1)?.season != null) calendar = undefined;
      const tide=ctx.world._livingWorld?.tide;
      const aurora = auroraSnapshot(currentSong(ctx.world), actor, now);
      const signalWatch = tide?.watch && watchSnapshot(ctx.world, actor, clientUpdateRange(state), now);
      const ship=tide?.kind==='haunt'&&!tide.retiring&&vessel(ctx.world,tide);
      const ghostShip=ship&&distance(actor,ship)<=clientUpdateRange(state)?{serial:ship.serial,x:ship.x,y:ship.y,z:ship.z,map,intensity:1}:null;
      weather.publish(
        state,
        now,
        {
          regional: true,
          ...(forges && { forges }),
          ...(ghostShip&&{ghostShip}),
          ...(aurora && { aurora }),
          ...(signalWatch && { signalWatch }),
          ...(calendar && {calendar}),
          viewer,
          map,
          at: now,
          fronts: region?.fronts.map(publicEffect) ?? [],
          scars: region?.scars.map(publicEffect) ?? [],
        },
        !!(region || calendar || ghostShip || signalWatch || aurora || forges),
      );
    } else weather.forget(state);
    if (sound) {
      const emitters = sceneEmitters(state, 18, scene?.residents, scene?.sites, 8, forges);
      audio.publish(state, now, { spatial: true, viewer, map, emitters }, emitters.length > 0);
    } else audio.forget(state);
  }
  return {
    publish(actor, now = Date.now(), cache = new Map()) {
      publish(actor, now, cache, yardIndex(ctx.world), ctx.regionalScenes?.prepare(now));
    },
    tick(now) {
      const cache = new Map();
      const cells = yardIndex(ctx.world);
      const pulse = ctx.regionalScenes?.prepare(now);
      for (const actor of ctx.world.onlineMobiles()) {
        try {
          publish(actor, now, cache, cells, pulse);
        } catch (error) {
          if (!actor.client?._closed) ctx.log?.warn?.('Living scene delivery failed', error);
        }
      }
    },
  };
}
