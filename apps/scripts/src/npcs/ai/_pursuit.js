// Wild combatants share target validation, bounded pursuit and tile movement.
// Only the scheduler moves the actor, applying terrain and walk hooks as usual.
import { mobileBySerial } from '../../_entities.js';
import { nearbyClients } from '../../_spatial.js';

export const distance = (a, b) => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));
export const isHumanoid = (mob) => [400, 401, 605, 606, 666, 667].includes(mob.body ?? mob.bodyId);
export const direction = (dx, dy) => (Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) + 10) & 7;
export const inReach = (a, b) => distance(a, b) <= 1 && Math.abs((a.z ?? 0) - (b.z ?? 0)) <= 8;

export function face(ctx, mob, target) {
  const d = direction(target.x - mob.x, target.y - mob.y);
  if ((mob.direction & 7) === d) return;
  mob.direction = d;
  ctx.broadcastMove?.(mob);
}

// A pure turn is successful in the movement API. Retry only that case, and
// advance the cached route only when a tile really changed.
export function step(api, mob, d) {
  const x = mob.x,
    y = mob.y;
  if (!api.ai.stepMobile?.(mob, d)) return false;
  if (mob.x === x && mob.y === y && (mob.direction & 7) === d) api.ai.stepMobile(mob, d);
  return x !== mob.x || y !== mob.y;
}

export function approach(api, ctx, mob, state, point, delay = 400) {
  const now = ctx.now;
  if (now < (state.nextStepAt ?? 0) || distance(mob, point) <= 1) return false;
  state.nextStepAt = now + delay;
  const dir = direction(point.x - mob.x, point.y - mob.y);
  const plan = state.route;
  if (
    plan &&
    (plan.map !== mob.map ||
      plan.x !== mob.x ||
      plan.y !== mob.y ||
      distance(point, plan.goal) > 1 ||
      now >= plan.expires)
  )
    state.route = null;
  if (!state.route) {
    if (step(api, mob, dir)) {
      ctx.broadcastMove?.(mob);
      return true;
    }
    const path = api.ai.findPath?.(mob, point.x, point.y, { maxNodes: 250 });
    if (!path?.length) {
      // A refused path (pulse budget) must not send a pack back into A* on
      // the same pulse. Spread retries and avoid oscillating on a wall.
      state.nextStepAt = now + 850 + (mob.serial % 5) * 110;
      return false;
    }
    state.route = { path, index: 0, goal: { x: point.x, y: point.y }, map: mob.map, expires: now + 5000 };
  }
  const route = state.route;
  if (!step(api, mob, route.path[route.index])) {
    state.route = null;
    return false;
  }
  route.x = mob.x;
  route.y = mob.y;
  if (++route.index >= route.path.length) state.route = null;
  ctx.broadcastMove?.(mob);
  return true;
}

export function retreat(api, ctx, mob, state, threat) {
  if (ctx.now < (state.nextStepAt ?? 0)) return false;
  state.route = null;
  state.nextStepAt = ctx.now + 400;
  const dir = direction(mob.x - threat.x, mob.y - threat.y);
  // Alternate which shoulder is tried first across a group of archers.
  const bias = mob.serial & 1 ? 1 : -1;
  for (const d of [dir, (dir + bias) & 7, (dir - bias) & 7]) {
    if (!step(api, mob, d)) continue;
    ctx.broadcastMove?.(mob);
    return true;
  }
  return false;
}

export function eligible(api, mob, other) {
  if (!other) return false;
  if (api.systems?.expeditionTruce?.(mob,other)) return false;
  if (api.ai.canTarget) return api.ai.canTarget(mob, other);
  // Lightweight script hosts and tests may not expose scheduler queries.
  return (
    other !== mob &&
    other.map === mob.map &&
    !other.ghost &&
    !other.hidden &&
    !(other.flags & 0x80) &&
    other.hp > 0 &&
    (!other.isPlayer || !!other.client) &&
    (!mob.team || mob.team !== other.team) &&
    mob.summonedBy !== other.serial &&
    mob.controlMaster !== other.serial &&
    (mob.nodeUOWorldLayer ?? 'base') === (other.nodeUOWorldLayer ?? 'base')
  );
}
export const visible = (api, mob, target) => api.ai.canSee?.(mob, target) ?? true;

function nearest(api, ctx, mob, range, accept) {
  if (api.ai.nearestOnline) return api.ai.nearestOnline(mob, range, accept)?.target;
  let best,
    near = range + 1;
  for (const other of nearbyClients(api.world ? api : ctx.world, mob, mob, range)) {
    const d = distance(mob, other);
    if (d < near && accept(other)) {
      best = other;
      near = d;
    }
  }
  return best;
}

// Do not read an unseen opponent's new position to plan a route. Once line
// of sight breaks, search only the last observed tile for up to four seconds.
export function focus(api, ctx, mob, state, cfg, defaultRange, group = false, choose = nearest) {
  const home = (state.home ??= { x: mob.homeX ?? mob.x, y: mob.homeY ?? mob.y });
  const range = cfg.aggroRange ?? defaultRange;
  const leash = Math.max(12, range + 6);
  const prior = state.targetSerial;
  const now = ctx.now;
  let target = prior ? mobileBySerial(ctx.world, prior) : null;
  if (
    target &&
    (!eligible(api, mob, target) || distance(mob, target) > leash || distance(home, target) > leash + 4)
  )
    target = null;
  if (target && !visible(api, mob, target)) {
    const seen = state.lastSeen;
    if (seen?.serial === prior && seen.map === mob.map && now - seen.at <= 4000 && distance(mob, seen) > 1) {
      approach(api, ctx, mob, state, seen);
      return null;
    }
    target = null;
  }
  if (!target) {
    state.targetSerial = 0;
    if (prior) state.route = null;
    state.lastSeen = null;
    if (range > 0 && distance(home, mob) <= leash) {
      const accept = (other) =>
        distance(mob, other) <= range &&
        distance(home, other) <= leash + 4 &&
        eligible(api, mob, other) &&
        visible(api, mob, other);
      const shared = group && api.ai.groupTarget?.(mob, now);
      target = shared && accept(shared) ? shared : choose(api, ctx, mob, range, accept);
    }
    if (!target) {
      approach(api, ctx, mob, state, home, 600);
      return null;
    }
    state.route = null;
    state.targetSerial = target.serial;
    state.focusAt = now;
    if (group) api.ai.publishGroupTarget?.(mob, target);
  }
  const seen = (state.lastSeen ??= {});
  seen.serial = target.serial;
  seen.at = now;
  seen.x = target.x;
  seen.y = target.y;
  seen.map = mob.map;
  return target;
}

// Resolve against the live template so reloaded and restored creatures
// have the same attack range as new spawns.
export function meleeDamage(api, mob, target, cfg) {
  if (api.combat.rollDamage) return api.combat.rollDamage(mob, target, undefined, cfg);
  const { dmgMin, dmgMax } = cfg;
  if (Number.isSafeInteger(dmgMin) && Number.isSafeInteger(dmgMax) &&
      dmgMin >= 0 && dmgMax > 0 && dmgMax >= dmgMin)
    return Math.max(1, dmgMin + Math.floor(Math.random() * (dmgMax - dmgMin + 1)));
  return Math.max(1, Math.floor((cfg.str ?? 30) / 10));
}

// Empty spellbooks and pinned archers still have a normal close attack.
// Sharing a cooldown prevents a cast and a melee hit on successive frames.
export function closeAttack(api, ctx, mob, state, cfg, target, readyAt) {
  if (!inReach(mob, target)) {
    approach(api, ctx, mob, state, target);
    return;
  }
  if (ctx.now < (state[readyAt] ?? 0)) return;
  state[readyAt] = ctx.now + (cfg.attackInterval ?? 2000);
  face(ctx, mob, target);
  api.combat.animate?.(ctx.world, mob, isHumanoid(mob) ? 0x09 : 0x04);
  if (api.combat.rollHit && !api.combat.rollHit(ctx.world, mob, target)) return;
  const dmg = meleeDamage(api, mob, target, cfg);
  api.combat.damage(ctx.world, target, dmg, mob);
}
