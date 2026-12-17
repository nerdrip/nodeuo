// Local, short-lived formations. No global pack table or world scan. The
// cache holds serials only and never survives a script reload or world save.
import { nearbyMobiles } from '../../_spatial.js';
import { mobileBySerial } from '../../_entities.js';
import { direction, distance, eligible, retreat, step, visible } from './_pursuit.js';

const census = new WeakMap();
const kinds = /^(?:wrong-|magincia-)?(orc|ratman|brigand|goblin|lizardman|drow|troll)(?:ish)?(?:-|$)/;
const wolves = /^(?:wolf|timber-wolf|dire-wolf|grey-wolf|gray-wolf|white-wolf)$/;
const family = m => m.aiGroup || m.packId || m.team || (wolves.test(m.kind) ? 'wolf' : kinds.exec(m.kind)?.[1]);
const able = m => m && m.hp > 0 && !m.ghost && !m.dead && !m.client && !m.isPlayer &&
  !m.hidden && !(m.flags & 0x80) && !m.controlled && !m.controlMaster && !m.summonedBy &&
  !m.ownerSerial && !m.vendorKind && !m.mounted;
const rank = m => m.title?.startsWith?.('Captain of ') ? 2 : /-(captain|chief|lord|leader)$/.test(m.kind) ? 1 : 0;
const leads = (a, b) => rank(a) > rank(b) || (rank(a) === rank(b) && a.serial < b.serial);
const combatants = new Set(['aggressive', 'mage', 'archer', 'predator', 'melee', 'orc-scout']);

function allied(mob, other, group, now) {
  return other !== mob && able(other) && other.map === mob.map && distance(mob, other) <= 8
    && Math.abs((mob.z ?? 0) - (other.z ?? 0)) <= 8
    && (mob.nodeUOWorldLayer || 'base') === (other.nodeUOWorldLayer || 'base')
    && (mob.team || 0) === (other.team || 0) && family(other) === group
    && !(other._peacefulUntil > now || other._provokedUntil > now);
}

export function formation(api, ctx, mob, state, target, role) {
  if (state.tactic) state.tactic = null;
  const group = family(mob);
  if (!target || !group || !able(mob) || mob._provokedUntil > ctx.now || mob._peacefulUntil > ctx.now) return;
  const { world, now } = ctx;
  let roster = census.get(mob);
  if (!roster || roster.until <= now || roster.target !== target.serial) {
    roster = { until: now + 1500, target: target.serial, ids: [] };
    census.set(mob, roster);
    let budget = 32;
    for (const other of nearbyMobiles(world, mob, mob, 8)) {
      if (--budget < 0 || roster.ids.length >= 7) break;
      if (!allied(mob, other, group, now) || !visible(api, mob, other)) continue;
      const b = api.ai.bindings?.get(other.serial);
      if (!combatants.has(b?.behavior)) continue;
      roster.ids.push(other.serial);
      if (!b.state?.targetSerial && distance(other, target) <= 8 && eligible(api, other, target)
        && visible(api, other, target)) api.ai.wake?.(other, target);
    }
  }
  const previous = state.leaderSerial;
  if (previous && previous !== mob.serial && state.rallyTarget === target.serial && state.rallyUntil > now) {
    const former = mobileBySerial(world, previous);
    if (!former || former.dead || former.hp <= 0) state.fallBackUntil = now + 1400;
  }
  let leader = mob, place = 0, patient = null, blocked = false, size = 1;
  const aim = direction(target.x - mob.x, target.y - mob.y);
  const dist = distance(mob, target);
  for (const id of roster.ids) {
    const ally = mobileBySerial(world, id);
    if (!allied(mob, ally, group, now)) continue;
    size++;
    if (leads(ally, leader)) leader = ally;
    if (leads(ally, mob)) place++;
    if (role === 'cast' && ally.hp < ally.hpMax * 0.45 && !ally.poisoned && !(ally._mortalStrikeUntil > now)
      && (!patient || ally.hp * patient.hpMax < patient.hp * ally.hpMax)
      && visible(api, mob, ally)) patient = ally;
    if (role === 'shoot' && distance(mob, ally) < dist
      && direction(ally.x - mob.x, ally.y - mob.y) === aim) blocked = true;
  }
  state.leaderSerial = leader.serial;
  state.rallyTarget = target.serial;
  state.rallyUntil = now + 3000;
  if (state.fallBackUntil > now) {
    state.tactic = 'regroup';
    retreat(api, ctx, mob, state, target);
    return { moved: true };
  }
  if (size === 1) return;
  state.tactic = role === 'cast' ? 'cover' : role === 'shoot' ? 'aim' : place ? 'flank' : 'hold';
  // Wingmen fan out on alternate shoulders, leaving the leader to engage
  // head-on. A failed side step always falls through to normal pathfinding.
  const side = place & 1 ? 1 : -1;
  const flank = role === 'close' && place && dist >= 2 && dist <= 5 && distance(leader, target) <= dist
    && direction(leader.x - target.x, leader.y - target.y) === ((aim + 4) & 7);
  const clear = blocked && dist >= 4 && dist <= 8 && !(state.repositionAt > now);
  if ((flank || clear) && !(state.nextStepAt > now) && !state.route
    && step(api, mob, (aim + side * (clear ? 2 : 1)) & 7)) {
    state.nextStepAt = now + 400;
    if (clear) {
      state.tactic = 'clear shot';
      state.repositionAt = now + 3000;
    }
    ctx.broadcastMove?.(mob);
    return { moved: true };
  }
  return { patient, size };
}
