// Resource regen — a slow background tick that nudges HP, Mana and Stam
// back up toward their max values. Called from main.js at a 1 Hz cadence.
//
// ServUO uses skill-influenced regen (Healing/Anatomy + Meditation +
// Focus); we approximate with a simpler linear curve plus a Meditation
// boost on mana. Ghosts and dead mobiles don't regen — they have to
// resurrect first.

import { healthUpdate, manaUpdate, staminaUpdate } from '@uo/protocol';
import { effectiveSkill, racialManaRegenMul } from './combat-formulas.js';
import { equippedStat } from './world/item-studio.js';
import { hasActiveRegenEffect } from './world/regen-effects.js';

const SKILL_MEDITATION = 47;
const SKILL_FOCUS      = 51;

// ENGINE NOTE — regen FORMULAS are settable from scripts via
// `setFormulas({ hpPerSecond, manaPerSecond, stamPerSecond })`. The
// engine ships baked-in defaults (below) so the server boots usable
// even without scripts; production shards override per-tier balance
// from apps/scripts/src/systems/regen.js.

let _hpFn = null, _manaFn = null, _stamFn = null;

export function setFormulas(formulas = {}) {
  // Hot-reload cleanup passes explicit nulls. The old implementation only
  // accepted functions, so unloading the script left closures from the old
  // module installed forever.
  if (Object.hasOwn(formulas, 'hpPerSecond')) {
    _hpFn = typeof formulas.hpPerSecond === 'function' ? formulas.hpPerSecond : null;
  }
  if (Object.hasOwn(formulas, 'manaPerSecond')) {
    _manaFn = typeof formulas.manaPerSecond === 'function' ? formulas.manaPerSecond : null;
  }
  if (Object.hasOwn(formulas, 'stamPerSecond')) {
    _stamFn = typeof formulas.stamPerSecond === 'function' ? formulas.stamPerSecond : null;
  }
}

/**
 * Per-second regen rates (units of pool restored per second). HP rate scales
 * with hpMax so high-HP creatures don't take 5 minutes to top off; stam
 * scales with dex; mana scales with int and gets a meditation kicker.
 */
function hpPerSecondDefault(mob) {
  if ((mob.hp ?? 0) <= 0 || mob.ghost) return 0;
  const max = mob.hpMax ?? 50;
  if (mob.hp >= max) return 0;
  // PHASE DP: Camping "rested" buff doubles HP regen for the duration.
  // PHASE DS: 'sated' (food) also doubles regen. Stacking with rested
  // multiplies — players who eat AND camp get 4× regen, the canonical
  // ServUO "well-prepared adventurer" combo.
  let mult = 1;
  if (hasEffect(mob, 'rested')) mult *= 2;
  if (hasEffect(mob, 'sated'))  mult *= 2;
  const toughness = (mob._toughnessUntil ?? 0) > Date.now()
    ? ((mob._toughnessRegen | 0) || 2) : 0;
  const resilience = (mob._resilienceUntil ?? 0) > Date.now() ? 5 : 0;
  return Math.max(0.1, (max / 100) * mult + toughness + resilience);
}

function hasEffect(mob, name) {
  const fx = mob?.effects;
  if (!fx) return false;
  // BUGFIX #87 (PHASE DS): regen ticks at 1 Hz but the status-effect
  // sweeper runs less often (every few seconds). Between sweeps an
  // expired effect would still be in `mob.effects` — players got a
  // few extra ticks of food/rest regen after the buff really should
  // have ended. Honour expiresAt directly here so the regen path is
  // tightly clamped to wall-clock duration.
  const now = Date.now();
  if (fx instanceof Map) {
    const e = fx.get(name);
    if (!e) return false;
    return !e.expiresAt || e.expiresAt > now;
  }
  if (Array.isArray(fx)) {
    return fx.some((e) => e?.name === name && (!e.expiresAt || e.expiresAt > now));
  }
  const e = fx[name];
  return Boolean(e) && (!e.expiresAt || e.expiresAt > now);
}

function stamPerSecondDefault(mob) {
  if ((mob.hp ?? 0) <= 0 || mob.ghost) return 0;
  const max = mob.stamMax ?? mob.dex ?? 50;
  if ((mob.stam ?? 0) >= max) return 0;
  const resilience = (mob._resilienceUntil ?? 0) > Date.now() ? 5 : 0;
  return Math.max(0.5, equippedStat(mob, 'dex', 50) / 50 + resilience);
}

function manaPerSecondDefault(mob) {
  if ((mob.hp ?? 0) <= 0 || mob.ghost) return 0;
  const max = mob.manaMax ?? mob.int ?? 50;
  if ((mob.mana ?? 0) >= max) return 0;
  const base = equippedStat(mob, 'int', 50) / 50;
  const med = effectiveSkill(mob, SKILL_MEDITATION) / 100;
  const focus = effectiveSkill(mob, SKILL_FOCUS) / 200;
  const resilience = (mob._resilienceUntil ?? 0) > Date.now() ? 5 : 0;
  return Math.max(0.2, base * (1 + med + focus) * racialManaRegenMul(mob) + resilience);
}

// Dispatchers — call script-supplied formula if registered, else default.
function hpPerSecond(mob) { return (_hpFn ?? hpPerSecondDefault)(mob); }
function manaPerSecond(mob) { return (_manaFn ?? manaPerSecondDefault)(mob); }
function stamPerSecond(mob) { return (_stamFn ?? stamPerSecondDefault)(mob); }

// Runtime damage must pass through the same shields, observer broadcasts
// and death pipeline as an ordinary hit. Keep a direct fallback for worlds
// without a combat module (e.g. isolated script and preview environments).
function pulseDamage(world, mob, amount, damageType, changed, details = null) {
  const before = mob.hp;
  if (world._combat?.damage) {
    const damage = world._combat.damage(world, mob, amount, damageType, details);
    if (damage > 0) changed.hp = false; // combat already published final HP
  } else {
    mob.hp = Math.max(0, before - amount);
    changed.hp = mob.hp !== before;
    if (mob.hp === 0) world._corpse?.killMobile?.(world, mob);
  }
  if (mob.hp < before) {
    try { _onDoTDamage?.(world, mob, before - mob.hp); } catch { /* advisory */ }
  }
}

/**
 * Walk every mobile in the world, accumulating fractional regen on
 * `_regenAcc` and rolling whole-unit gains into hp/mana/stam. Sends
 * 0xA1/0xA2/0xA3 updates to the owning client only when a value changed
 * (avoids spamming the wire).
 *
 * @param {import('./world/world.js').World} world
 * @param {number} elapsedMs  ms since the previous tick (for fractional accumulation)
 */
export function regenTick(world, elapsedMs) {
  tickMobiles(world, world.mobiles.values(), elapsedMs);
}

function tickMobiles(world, mobiles, elapsedMs, batch = null) {
  const elapsedSeconds = elapsedMs / 1000;
  const now = Date.now();
  // 1-Hz callback runs against world.mobiles.values() (~11.7k after
  // createworld). 99 % of those NPCs sit at full pools with no DoT,
  // so the cheapest correctness-preserving optimisation is to skip
  // the per-mob math when every relevant condition reads as a no-op.
  // Each kept field is a tagged scalar — the read is essentially free
  // and the early-continue lets the JIT pop the iteration immediately.
  for (const mob of mobiles) {
    if (mob.ghost || (mob.hp ?? 0) <= 0) continue;
    let seconds = elapsedSeconds;
    // On leaving the priority set, the next batch must credit only time
    // since the last pulse, not a second full cycle of regeneration.
    const lastPulse = batch?.lastPulse.get(mob);
    if (lastPulse != null) {
      seconds = Math.min(seconds, (batch.clockMs - lastPulse) / 1000);
      batch.lastPulse.delete(mob);
      if (seconds <= 0) continue;
    }
    const hpMax = mob.hpMax ?? 50;
    const maMax = mob.manaMax ?? 50;
    const stMax = mob.stamMax ?? 50;
    // Audit #40 P2 #15 — Mana Drain refund poll. The spell schedules a
    // 5-s setTimeout to return the drained mana; if the server saved
    // and restarted inside that window the timer died and the target
    // permanently lost the mana. Now we poll on the 1Hz tick and
    // refund whenever the timer has expired but the amount is still
    // stamped on the mob.
    let refunded = false;
    if (mob._manaDrainAmount && now >= (mob._manaDrainUntil ?? 0)) {
      const before = mob.mana;
      mob.mana = Math.min(mob.manaMax ?? 50, (mob.mana ?? 0) + mob._manaDrainAmount);
      refunded = mob.mana !== before;
      mob._manaDrainAmount = 0;
      mob._manaDrainUntil = 0;
    }
    if ((mob.hp ?? 0) >= hpMax
        && (mob.mana ?? 0) >= maMax
        && (mob.stam ?? 0) >= stMax
        && !refunded && !mob._regenAcc && !mob.lichFormUntil
        && !mob._bleedUntil && !mob._burnUntil
        && !mob._despairUntil && !mob._etherealBurstUntil && !mob._shadowUntil
        && !mob._invigorateUntil
        && !mob._mortalStrikeUntil
        && !mob.effects) {
      continue;
    }
    const acc = mob._regenAcc ?? (mob._regenAcc = { hp: 0, mana: 0, stam: 0 });

    if ((mob._etherealBurstUntil ?? 0) > now && (mob._etherealBurstPool ?? 0) > 0) {
      const burst = Math.min(mob._etherealBurstPool, (100 / 6) * seconds);
      acc.mana += burst;
      mob._etherealBurstPool = Math.max(0, mob._etherealBurstPool - burst);
    } else if (mob._etherealBurstUntil) {
      mob._etherealBurstUntil = 0;
      mob._etherealBurstPool = 0;
    }

    // Mortal Strike — Bushido / Necromancy effect that blocks all
    // hp regen for `mob._mortalStrikeUntil` ms (ServUO StatusEffect.cs:
    // MortalStrike duration = 6s). Mana / stam still tick to match
    // ServUO's MortalStrike.Effect implementation. Cleared once expired.
    const mortalActive = mob._mortalStrikeUntil && Date.now() < mob._mortalStrikeUntil;
    acc.hp += mortalActive ? 0 : hpPerSecond(mob) * seconds;
    acc.mana += manaPerSecond(mob) * seconds;
    if (now >= (mob._staminaRecoveryAt ?? 0)) acc.stam += stamPerSecond(mob) * seconds;
    if (!mortalActive && mob._mortalStrikeUntil) mob._mortalStrikeUntil = 0;

    const changed = { hp: false, mana: refunded, stam: false };

    if ((mob._despairUntil ?? 0) > now && (mob.hp | 0) > 0) {
      if ((mob._despairNextTickAt ?? 0) <= now) {
        const despair = Math.max(1, (mob._despairDmg | 0) || 10);
        mob._despairNextTickAt = now + 2_000;
        pulseDamage(world, mob, despair, 'energy', changed);
        // A full regen point accumulated just before a lethal pulse cannot
        // resurrect the victim or restore mana in the ghost form.
        if (mob.ghost || mob.hp <= 0) continue;
      }
    } else if (mob._despairUntil) {
      mob._despairUntil = 0;
      mob._despairDmg = 0;
      mob._despairNextTickAt = 0;
    }
    if (mob._shadowUntil && mob._shadowUntil <= now) {
      mob._shadowUntil = 0;
      mob.hidden = false;
    }
    if ((mob._invigorateUntil ?? 0) > now) {
      if ((mob._invigorateNextHealAt ?? 0) <= now && (mob.hp | 0) > 0) {
        const before = mob.hp | 0;
        mob.hp = Math.min(mob.hpMax ?? 50, before + 10);
        mob._invigorateNextHealAt = now + 4_000;
        if (mob.hp !== before) changed.hp = true;
      }
    } else if (mob._invigorateUntil) {
      mob._invigorateUntil = 0;
      mob._invigorateNextHealAt = 0;
    }

    if (acc.hp >= 1) {
      const gain = Math.floor(acc.hp);
      acc.hp -= gain;
      const max = mob.hpMax ?? 50;
      const before = mob.hp ?? 0;
      mob.hp = Math.min(max, before + gain);
      if (mob.hp !== before) changed.hp = true;
    }
    if (acc.mana >= 1) {
      const gain = Math.floor(acc.mana);
      acc.mana -= gain;
      const max = mob.manaMax ?? 50;
      const before = mob.mana ?? 0;
      mob.mana = Math.min(max, before + gain);
      if (mob.mana !== before) changed.mana = true;
    }
    if (acc.stam >= 1) {
      const gain = Math.floor(acc.stam);
      acc.stam -= gain;
      const max = mob.stamMax ?? 50;
      const before = mob.stam ?? 0;
      mob.stam = Math.min(max, before + gain);
      if (mob.stam !== before) changed.stam = true;
    }

    // Audit #32 P1 #4 — Lich Form HP drain. ServUO `LichForm.cs:84-87`
    // ticks `--m.Hits` every 2 seconds for the duration of the form
    // (and grants +13 mana regen / various resists). Was a no-op flag.
    // Mana regen is handled via the manaPerSecond curve already; we
    // just need the HP drain. Throttled to one tick per 2s via
    // `_lichDrainAt`.
    if ((mob.lichFormUntil ?? 0) > now) {
      if ((mob._lichDrainAt ?? 0) <= now && (mob.hp | 0) > 1) {
        mob.hp -= 1;
        mob._lichDrainAt = now + 2000;
        changed.hp = true;
      }
    } else if (mob.lichFormUntil) {
      mob.lichFormUntil = 0;
      mob._lichDrainAt = 0;
    }
    // Bushido Confidence — `confidenceUntil` + `confidenceRegen` set by
    // the spell (`systems/spells/bushido.js:402`). ServUO `Confidence`
    // grants 4-6 HP per second for 8 s. Was dead-code before; bug-hunt
    // #4 A2 fix. Counter-Attack / Evasion already have read-paths in
    // combat-formulas, so only Confidence needed a tick consumer.
    if ((Number(mob.confidenceUntil) || 0) > now) {
      const heal = mob.confidenceRegen | 0;
      if (heal > 0 && (mob.hp | 0) > 0) {
        const max = mob.hpMax ?? 50;
        const before = mob.hp ?? 0;
        mob.hp = Math.min(max, before + heal);
        if (mob.hp !== before) changed.hp = true;
      }
    } else if (mob.confidenceUntil) {
      mob.confidenceUntil = 0;
      mob.confidenceRegen = 0;
    }

    // Bleed / burn DoT — Mastery abilities (CalledShot, FlamingShot)
    // and a few necro effects stamp a `_bleedUntil` / `_burnUntil`
    // expiry on the target. Without this tick the timer counted down
    // but no damage ever fired, which is why "Headshot bleed" felt
    // free. ~3 hp/sec for the duration of the effect (matches
    // ServUO `BleedAttack` 4-pulse damage at 8s). Reuses the outer
    // `now` so the per-mob path takes one clock read.
    // DoT damage scales by the stamped `_bleedDmg` / `_burnDmg` field
    // (defaults 3/4 for legacy callers). Bug-hunt #8 #10 follow-up:
    // ServUO scales BleedAttack damage by attacker's Anatomy + SS;
    // callers that want that variability stamp the dmg field at cast
    // time. Without it we keep the flat tier.
    // Date.now() > 2^31 → don't use `| 0` (truncates to int32 → negative).
    if ((mob._bleedUntil ?? 0) > now && (mob.hp | 0) > 0) {
      const bleed = Math.max(1, (mob._bleedDmg | 0) || 3);
      pulseDamage(world, mob, bleed, 'physical', changed, { damageType: 'physical', impact: { bleed: true } });
      if (mob.ghost || mob.hp <= 0) continue;
    } else if (mob._bleedUntil) {
      mob._bleedUntil = 0;
      mob._bleedDmg = 0;
    }
    if ((mob._burnUntil ?? 0) > now && (mob.hp | 0) > 0) {
      const burn = Math.max(1, (mob._burnDmg | 0) || 4);
      pulseDamage(world, mob, burn, 'fire', changed);
      if (mob.ghost || mob.hp <= 0) continue;
    } else if (mob._burnUntil) {
      mob._burnUntil = 0;
      mob._burnDmg = 0;
    }

    if (mob.client) {
      if (changed.hp) {
        mob.client.send(healthUpdate({
          serial: mob.serial, current: mob.hp, max: mob.hpMax ?? 50,
        }));
      }
      if (changed.mana) {
        mob.client.send(manaUpdate({
          serial: mob.serial, current: mob.mana, max: mob.manaMax ?? 50,
        }));
      }
      if (changed.stam) {
        mob.client.send(staminaUpdate({
          serial: mob.serial, current: mob.stam, max: mob.stamMax ?? 50,
        }));
      }
    }
    if (changed.hp || changed.mana || changed.stam) world.markMobileVitals?.(mob);
  }
}

/** Round-robin production wrapper. It caps work per event-loop turn while
 * preserving the elapsed time for a complete pass, so a 12k-NPC world no
 * longer creates a single 1 Hz spike and does not regenerate more slowly. */
export function regenTickBudgeted(world, elapsedMs, maxMobiles = 1024) {
  // Connected players need every 1 Hz pulse even on a 12k NPC shard.
  // A 12-second batch could erase a whole bleed effect before its first
  // tick or instantly refund the stamina of an entire run.
  const indexed = world._onlineMobilesAuthoritative;
  const budget = Math.max(1, maxMobiles | 0);
  let state = world._regenBudgetState;
  if (!state?.iterator) {
    state = world._regenBudgetState = {
      iterator: world.mobiles.values(), cycleElapsedMs: Math.max(0, elapsedMs),
      nextCycleElapsedMs: 0, completedCycles: 0,
      clockMs: 0, lastPulse: new WeakMap(),
    };
  }
  state.nextCycleElapsedMs += Math.max(0, elapsedMs);
  state.clockMs += Math.max(0, elapsedMs);
  const priority = indexed ? Array.from(world.onlineMobiles()) : [];
  if (world._regenEffects?.size) {
    for (const serial of world._regenEffects) {
      const mob = world.mobiles.get(serial);
      if (!mob || mob.ghost || mob.hp <= 0) world._regenEffects.delete(serial);
      else if (!indexed || !mob.client) priority.push(mob);
    }
  }
  if (priority.length) {
    tickMobiles(world, priority, elapsedMs);
    const now = Date.now();
    for (const mob of priority) {
      state.lastPulse.set(mob, state.clockMs);
      if (!hasActiveRegenEffect(mob, now)) world._regenEffects?.delete(mob.serial);
    }
  }
  const selected = [];
  let completed = false;
  for (let scanned = 0; scanned < budget; scanned++) {
    const next = state.iterator.next();
    if (next.done) { completed = true; break; }
    if (state.lastPulse.get(next.value) === state.clockMs) continue;
    selected.push(next.value);
  }
  if (selected.length) {
    tickMobiles(world, selected, Math.max(1, state.cycleElapsedMs), state);
  }
  if (completed) {
    state.iterator = world.mobiles.values();
    state.cycleElapsedMs = Math.max(1, state.nextCycleElapsedMs);
    state.nextCycleElapsedMs = 0;
    state.completedCycles++;
  }
  return { processed: selected.length, remaining: !completed, completedCycles: state.completedCycles };
}

/** Optional script observer for HP lost to a periodic damage pulse. */
let _onDoTDamage = null;
export function setDotBroadcaster(fn) { _onDoTDamage = fn || null; }
