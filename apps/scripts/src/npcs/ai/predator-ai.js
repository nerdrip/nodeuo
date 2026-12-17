// PredatorAI — wolves, panthers, dire wolves, pack-hunting beasts.
// Pure-melee aggressive AI with two ServUO-PredatorAI tweaks:
//   1. "Pack call" — when a predator engages, every same-kind predator
//      within `packRange` switches to the same target. Mirrors ServUO's
//      `BaseCreature.OnDamage` propagation through PackInstinctType.
//   2. Prey selection — prefers low-HP mobiles within sight (wolves
//      cull the weak). HP-fraction is the tiebreaker over distance.
//
// Config (per-mob via monsters.json `predator`):
//   { packRange: 8, attackInterval: 1500, damage: [4, 10] }
//
// State: { home, targetSerial, nextSwingAt, nextStepAt, kind }.

import { nearbyMobiles } from '../../_spatial.js';
import { formation } from './_warband.js';
import { approach, direction, distance, face, focus, inReach, step } from './_pursuit.js';

const dx = [0, 1, 1, 1, 0, -1, -1, -1];
const dy = [-1, -1, 0, 1, 1, 1, 0, -1];
const shoulders = [1, -1, 2, -2];

// Only inspect the final step or a bite. A pack member already in place
// holds its ground. On an existing stack the lowest serial keeps the tile.
function flank(api, ctx, mob, state, target) {
  const range = distance(mob, target);
  if (range > 2 || ctx.now < (state.nextStepAt ?? 0) || (range === 2 && state.route)) return false;
  const forward = direction(target.x - mob.x, target.y - mob.y);
  let occupied = 0;
  let crowded = range === 0;
  let inspected = 0;
  for (const other of nearbyMobiles(ctx.world, mob, mob, 1)) {
    if (++inspected > 32) return false;
    if (
      other.ghost ||
      other.hp <= 0 ||
      !inReach(mob, other) ||
      (other.nodeUOWorldLayer ?? 'base') !== (mob.nodeUOWorldLayer ?? 'base')
    )
      continue;
    const x = other.x - mob.x,
      y = other.y - mob.y;
    if (x || y) occupied |= 1 << direction(x, y);
    else if (other.serial < mob.serial) crowded = true;
  }
  if (range === 2 ? !(occupied & (1 << forward)) : !crowded) return false;
  const bias = mob.serial & 1 ? 1 : -1;
  for (const offset of shoulders) {
    const d = (forward + bias * offset) & 7;
    if (occupied & (1 << d)) continue;
    const gap = Math.max(Math.abs(mob.x + dx[d] - target.x), Math.abs(mob.y + dy[d] - target.y));
    if (gap !== 1 || !step(api, mob, d)) continue;
    state.nextStepAt = ctx.now + 350;
    state.route = null;
    ctx.broadcastMove?.(mob);
    return true;
  }
  // Keep the normal pursuit fallback in narrow aisles and around corners.
  return false;
}

function findPrey(api, ctx, mob, range, accept) {
  let best = null,
    bestScore = Infinity;
  const candidates = nearbyMobiles(api, mob, mob, range);
  for (const other of candidates) {
    // Keep companions and other wild creatures out of prey selection.
    // Defenders can still retaliate when explicitly woken by an attacker.
    if (!other.client || !accept(other)) continue;
    const d = distance(mob, other);
    // Score = distance + 10 * hpFraction (wolves prefer wounded).
    const hpFrac = (other.hp ?? 1) / Math.max(1, other.hpMax ?? 1);
    const score = d + 10 * hpFrac;
    if (score < bestScore) {
      best = other;
      bestScore = score;
    }
  }
  return best;
}

function callPack(api, leader, target, kind, packRange) {
  for (const other of nearbyMobiles(api, leader, leader, packRange)) {
    if (
      other.kind !== kind ||
      other.controlled || other.controlMaster || other.summonedBy || other.ownerSerial ||
      (other.team || 0) !== (leader.team || 0) ||
      other.client ||
      other.ghost ||
      other.hp <= 0 ||
      (other.nodeUOWorldLayer ?? 'base') !== (leader.nodeUOWorldLayer ?? 'base') ||
      distance(other, leader) > packRange
    )
      continue;
    const binding = api.ai.bindings?.get(other.serial);
    if (binding?.behavior !== 'predator' || binding.state?.targetSerial) continue;
    if (api.ai.canTarget && !api.ai.canTarget(other, target)) continue;
    if (api.ai.canSee && (!api.ai.canSee(leader, other) || !api.ai.canSee(other, target))) continue;
    // Wake the real binding. The scheduler did not read the old _aiState
    // side channel, and stale calls could resurrect a dead target.
    api.ai.wake?.(other, target);
  }
}

/** @param {import('@uo/server/src/scripts.js').ScriptAPI} api */
export default function register(api) {
  if (!api.ai || !api.combat || !api.monsters) {
    api.log?.('npc/predator-ai: missing api deps; skipping');
    return () => {};
  }
  const FALLBACK = {
    name: 'a wolf',
    body: 0xe1,
    hue: 0,
    hp: 50,
    aggroRange: 10,
    attackInterval: 1500,
    predator: { packRange: 8, damage: [4, 10] },
  };
  const cfgFor = (kind) => api.monsters.get(kind) ?? FALLBACK;

  api.ai.registerBehavior({
    name: 'predator',
    initState() {
      return { kind: null, targetSerial: 0, nextSwingAt: 0, nextStepAt: 0, home: null };
    },
    tick(ctx, mob, state) {
      const cfg = cfgFor(state.kind ?? mob.kind);
      const pred = cfg.predator ?? FALLBACK.predator;
      const now = ctx.now;
      const prior = state.targetSerial;
      const target = focus(api, ctx, mob, state, cfg, 10, false, findPrey);
      if (formation(api, ctx, mob, state, target, 'close')?.moved || !target) return;
      if (prior !== target.serial) callPack(api, mob, target, mob.kind ?? state.kind, pred.packRange ?? 8);
      if (!inReach(mob, target)) {
        if (!flank(api, ctx, mob, state, target)) approach(api, ctx, mob, state, target, 350);
        return;
      }
      if (now >= (state.nextSwingAt ?? 0)) {
        if (flank(api, ctx, mob, state, target)) return;
        state.nextSwingAt = now + (pred.attackInterval ?? cfg.attackInterval ?? 1500);
        face(ctx, mob, target);
        api.combat.animate?.(ctx.world, mob, 0x05); // bite frame
        const [lo, hi] = cfg.predator?.damage ?? [cfg.dmgMin ?? 4, cfg.dmgMax ?? 10];
        const dmg = lo + Math.floor(Math.random() * (hi - lo + 1));
        if (api.combat.damage && (!api.combat.rollHit || api.combat.rollHit(ctx.world, mob, target))) {
          api.combat.damage(ctx.world, target, dmg, { attacker: mob, type: 'physical' });
        }
      }
    },
  });

  return () => api.ai.unregisterBehavior('predator');
}
