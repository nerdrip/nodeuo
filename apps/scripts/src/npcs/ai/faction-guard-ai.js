import { mobileBySerial } from '../../_entities.js';
import { onlineMobiles } from '../../_spatial.js';
import { approach, direction, distance, eligible, face, step, visible } from './_pursuit.js';
// Faction Guard AI — ServUO `Mobiles/AI/FactionGuard.cs` + faction
// stronghold guards.
//
// Behavior:
//   • Stationary — anchored to the stronghold tile at spawn (home).
//   • Tracks intruders within range 12 whose `faction` differs from
//     the guard's own. Same-faction allies and unaligned players are
//     ignored.
//   • Engages: closes to range 2 with melee swing, or casts a single
//     spell from a small whitelist if `_factionGuardMage` is set.
//   • Calls for help: on first engagement of a target, broadcasts a
//     "Help me!" speech in range 8 so nearby allied guards converge.
//   • Returns home: if the target lapses out of range or dies, the
//     guard walks back to its home tile and resumes idle.
//
// Spawn flow — `tagFactionNpc(mob, factionKey)` first, then attach
// this behavior via `api.ai.attach(mob, 'faction-guard')`. Optional
// per-mob flag: `_factionGuardMage: true` switches melee → ranged spell
// (Lightning preferred).

const ENGAGE_RANGE = 12;
const MELEE_RANGE = 2;
const SPELL_RANGE = 8;
const HOME_RETURN_LEASH = 16;
const SWING_INTERVAL = 1500;

export default function register(api) {
  if (!api.ai?.registerBehavior) return () => {};

  api.ai.registerBehavior({
    name: 'faction-guard',
    tick(ctx, mob, state) {
      if (!mob || (mob.hp ?? 0) <= 0) return;
      // Pin the home tile on first tick.
      state.home ??= { x: mob.x, y: mob.y, z: mob.z, map: mob.map };
      state.lastSwingAt ??= 0;
      state.currentTargetSerial ??= 0;

      const myFaction = mob.faction;
      if (!myFaction) return;                  // not tagged → idle

      // Recheck faction membership, line of sight and online status even
      // during a swing cooldown. A cached serial grants no targeting rights.
      const enemy = other => other?.client && other.faction && other.faction !== myFaction
        && eligible(api, mob, other) && visible(api, mob, other);
      let target = state.currentTargetSerial
        ? mobileBySerial(ctx.world, state.currentTargetSerial)
        : null;
      if (!target || distance(target, mob) > ENGAGE_RANGE || !enemy(target)) {
        target = null;
        state.currentTargetSerial = 0;
      }

      // Scan for a new target if needed.
      if (!target) {
        let best = null; let bestDist = ENGAGE_RANGE + 1;
        if (api.ai.nearestOnline) best = api.ai.nearestOnline(mob, ENGAGE_RANGE, enemy, myFaction)?.target;
        else for (const cand of onlineMobiles(ctx.world)) {
          const d = distance(cand, mob);
          if (d < bestDist && enemy(cand)) { bestDist = d; best = cand; }
        }
        if (best) {
          target = best;
          state.currentTargetSerial = target.serial >>> 0;
          // Call for help — broadcast a help-speech in CALL_FOR_HELP_RANGE.
          try {
            ctx.broadcastSpeech?.(mob, 'Help, brethren! Intruder!', 0x03B2);
          } catch { /* */ }
        }
      }

      // No target — return home if we've wandered.
      if (!target) {
        const dh = Math.max(Math.abs(mob.x - state.home.x), Math.abs(mob.y - state.home.y));
        if (dh === 1) {
          if (step(api, mob, direction(state.home.x - mob.x, state.home.y - mob.y))) ctx.broadcastMove?.(mob);
        } else if (dh > 1) {
          approach(api, ctx, mob, state, state.home);
        }
        return;
      }

      // Engage. Mage variant: cast at SPELL_RANGE; melee: close to 2.
      const dist = Math.max(Math.abs(target.x - mob.x), Math.abs(target.y - mob.y));
      const combat = api.combat ?? ctx.world._combat;
      if (mob._factionGuardMage && dist <= SPELL_RANGE) {
        if (ctx.now - state.lastSwingAt >= SWING_INTERVAL) {
          state.lastSwingAt = ctx.now;
          const dmg = 15 + Math.floor(Math.random() * 11);
          face(ctx, mob, target);
          combat?.animate?.(ctx.world, mob, 16);
          combat?.damage?.(ctx.world, target, dmg, { attacker: mob, damageType: 'energy' });
          ctx.broadcastEffect?.(mob, target, 0x379F, 8, 12, 0x481);
        }
        return;
      }
      // Melee — step toward target.
      if (dist > MELEE_RANGE || Math.abs(target.z - mob.z) > 8) {
        if (distance(state.home, mob) < HOME_RETURN_LEASH) approach(api, ctx, mob, state, target);
        else approach(api, ctx, mob, state, state.home);
        return;
      }
      if (ctx.now - state.lastSwingAt >= SWING_INTERVAL) {
        state.lastSwingAt = ctx.now;
        const dmg = 18 + Math.floor(Math.random() * 9);
        face(ctx, mob, target);
        if (combat?.animate) combat.animate(ctx.world, mob, 9);
        else ctx.broadcastAnimate?.(mob, 9);
        if (!combat?.rollHit || combat.rollHit(ctx.world, mob, target)) combat?.damage?.(ctx.world, target, dmg, mob);
      }
    },
  });

  return () => api.ai.unregisterBehavior?.('faction-guard');
}
