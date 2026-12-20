// ServUO-style skill gain. The chance to gain a 0.1-skill point on a use
// peaks where current skill is near the task's difficulty and tapers off
// in both directions:
//   - You can't learn from a task that's far below you (too easy).
//   - You almost never gain from a task that's far above you (too hard).
// And there's a soft total-skills cap (700.0 in OSI) past which only
// active-decay frees room for new gains; we keep the same idea but make
// the cap configurable.
//
// All skill values are stored as plain integers on a 0..120 scale (so
// 50.7 OSI = 50 here). Gains move the value up by 1 with the rolled
// chance — a coarser granularity than OSI's 0.1, but simpler and good
// enough for a Node-port shard.

import { baseSkill, normalizeSkillValue } from './combat-formulas.js';

const SKILL_CAP_TOTAL  = 720;     // OSI default 700.0 → we round up
const SKILL_CAP_SINGLE_DEFAULT = 100;  // base ceiling — power-scrolls raise it
const SKILL_CAP_SINGLE_MAX = 120;      // hard limit even with a +20 scroll
const BASE_GAIN_CHANCE = 0.50;    // peak chance at the sweet spot
const gainTelemetry = new Map();
const lastGainAt = new WeakMap();

function gainMetric(skillId) {
  const id = skillId | 0;
  const metric = gainTelemetry.get(id) ?? {
    skillId: id, attempts: 0, gains: 0, capped: 0, totalCapped: 0,
    failedRolls: 0, tooEasyOrHard: 0, anomalies: 0, lastGainAt: 0,
  };
  gainTelemetry.set(id, metric);
  return metric;
}

export function skillGainSnapshot() {
  return [...gainTelemetry.values()].map((entry) => ({ ...entry }));
}

/**
 * Per-skill ceiling for `mob`, honouring power-scroll consumption.
 * `mob.skillCaps?.[skillId]` is the consumed amount (set by the
 * `[powerscroll` admin command and the eventual scroll-use handler).
 * Default = SKILL_CAP_SINGLE_DEFAULT (100); maximum SKILL_CAP_SINGLE_MAX (120).
 */
export function skillCapFor(mob, skillId) {
  const consumed = (mob?.skillCaps?.[skillId] | 0);
  if (!consumed) return SKILL_CAP_SINGLE_DEFAULT;
  return Math.min(SKILL_CAP_SINGLE_MAX, consumed);
}

const STATS = ['str', 'dex', 'int'];
const STAT_VITALS = { str: 'hp', dex: 'stam', int: 'mana' };

// Skill entries in skills.json carry one primary stat. The standard
// ServUO player chance is 5%. Stat locks use the wire values 0/1/2.
// Only award permanent points against base stats, never temporary buffs.
export function tryGainStat(mob, primary, rng = Math.random) {
  const stat = primary?.toLowerCase?.();
  if (!STATS.includes(stat) || !mob?.isPlayer || mob.dead || mob.ghost || mob.hp <= 0) return null;
  if ((mob.statLocks?.[stat] ?? 0) !== 0 || rng() >= 0.05) return null;
  const base = { str: mob.str, dex: mob.dex, int: mob.int };
  for (const effect of mob.effects ?? []) {
    if (effect.name === 'trinsic-petal') base.str -= 5;
    const offsets = effect.data?.statDeltas;
    if (offsets) for (const key of STATS) base[key] -= offsets[key] ?? 0;
  }
  const total = base.str + base.dex + base.int;
  const cap = mob.statCap ?? 225;
  if (!Number.isFinite(total) || total > cap || base[stat] + 1 > (mob.statCaps?.[stat] ?? 100)) return null;
  const donor = total + 1 > cap
    ? STATS.find(key => mob.statLocks?.[key] === 1 && base[key] >= 11)
    : null;
  if (total + 1 > cap && !donor) return null;
  function adjust(key, delta) {
    mob[key] += delta;
    const vital = STAT_VITALS[key];
    const max = vital + 'Max';
    if (!Number.isFinite(mob[max])) return;
    // Preserve equipment and race bonuses. STR contributes 1 HP per
    // two points, DEX and INT contribute 1 stamina and mana per point.
    const change = key === 'str' ? Math.floor((base[key] + delta) / 2) - Math.floor(base[key] / 2) : delta;
    mob[max] = Math.max(1, mob[max] + change);
    if (mob[vital] > mob[max]) mob[vital] = mob[max];
  }
  if (donor) adjust(donor, -1);
  adjust(stat, 1);
  return { stat, donor };
}

/**
 * Bell-curve probability that a single use of `skillId` should bump the
 * value by 1. `difficulty` is the perceived task hardness on the same
 * 0..120 scale (e.g. opponent's combat skill, spell's circle midpoint).
 *
 * Curve:
 *   distance = clamp(difficulty - skill, -50, +50)
 *   pct      = max(0, 1 - distance² / 2500)
 *   chance   = BASE_GAIN_CHANCE * pct * (1 - skill/cap)
 *
 * The trailing factor zeroes out at the per-skill cap and gently slows
 * gains as you approach it — matches the late-game grind in OSI without
 * needing a full powerhour/exponential-fall table.
 *
 * `cap` defaults to SKILL_CAP_SINGLE_MAX (120) for backward compat with
 * the original 2-arg signature. Pass the per-mob cap (from skillCapFor)
 * when computing real gain odds — players without a power-scroll only
 * get headroom up to 100, which is what makes power-scrolls meaningful.
 */
export function gainChance(skill, difficulty, cap = SKILL_CAP_SINGLE_MAX) {
  const sk = Math.max(0, skill);
  const diff = Math.max(0, difficulty);
  const ceiling = Math.max(1, cap);
  const distance = Math.max(-50, Math.min(50, diff - sk));
  const pct = Math.max(0, 1 - (distance * distance) / 2500);
  const headroom = Math.max(0, 1 - sk / ceiling);
  return BASE_GAIN_CHANCE * pct * headroom;
}

/**
 * Sum of all numeric skill values on a mob (for the total-skills cap).
 */
function totalSkills(mob) {
  if (!mob?.skills) return 0;
  let sum = 0;
  for (const v of Object.values(mob.skills)) sum += normalizeSkillValue(v);
  return sum;
}

/**
 * Try to award +1 skill on `skillId` after a use against a task of the
 * given `difficulty`. Returns the **new skill value** if a gain
 * happened, or `null` otherwise.
 *
 *   - Returns `null` above the per-skill cap.
 *   - At the total cap, a successful gain requires an eligible skill
 *     marked down. Never debit a skill on a failed or impossible roll.
 *   - Optional `rng` lets tests pin the roll.
 *
 * The caller decides whether to surface the gain (system message,
 * 0x3A skill update) — keeping that out of here lets the function
 * stay pure and easy to test.
 *
 * @param {object} mob
 * @param {number} skillId
 * @param {number} difficulty
 * @param {() => number} [rng]
 * @returns {number | null}
 */
export function tryGain(mob, skillId, difficulty, rng = Math.random) {
  return tryGainWithDecay(mob, skillId, difficulty, rng)?.value ?? null;
}

/** Apply one training roll and return the new value and optional decreased skill, or null on failure.
 * @returns {{value: number, decay: {id: number, value: number} | null} | null}
 */
export function tryGainWithDecay(mob, skillId, difficulty, rng = Math.random) {
  const metric = gainMetric(skillId);
  metric.attempts++;
  if (!mob) return null;
  if (typeof rng === 'number') {
    const min = Number(difficulty) || 0;
    const max = Number(rng) || min;
    difficulty = (min + max) / 2;
    rng = Math.random;
  }
  if (!mob.skills) mob.skills = {};
  // Training and cap arithmetic must never write an equipment bonus back.
  const cur = baseSkill(mob, skillId);
  const cap = skillCapFor(mob, skillId);
  const lock = mob.skillLocks?.[skillId];
  if (cur >= cap || lock === 'locked' || lock === 'down' || lock === 1 || lock === 2) {
    metric.capped++;
    return null;
  }
  let chance = gainChance(cur, difficulty, cap);
  // Power Hour — `mob._powerHourUntil` set by consuming a Power Hour
  // scroll. 1.5× gain multiplier while active. ServUO ML-era event,
  // also used by Veteran Rewards (Skill Boost certificate).
  if ((mob._powerHourUntil ?? 0) > Date.now()) {
    chance = Math.min(1, chance * 1.5);
  }
  if (chance <= 0) { metric.tooEasyOrHard++; return null; }
  if (rng() >= chance) { metric.failedRolls++; return null; }
  // Legacy saves may contain fractional skill points. Pay only the exact
  // shortfall after applying both caps. If the shortfall cannot be funded,
  // the remaining free headroom can still be used without debiting a donor.
  const room = roundSkill(SKILL_CAP_TOTAL - totalSkills(mob));
  if (room < 0) { metric.totalCapped++; return null; }
  let gain = roundSkill(Math.min(1, cap - cur));
  const decay = gain > room ? decayForGain(mob, skillId, roundSkill(gain - room)) : null;
  if (!decay) gain = Math.min(room, gain);
  if (gain <= 0) { metric.totalCapped++; return null; }
  // Persist on the numeric key — baseSkill reads either form, but
  // numeric is the canonical storage shape.
  const next = roundSkill(cur + gain);
  mob.skills[skillId] = next;
  const now = Date.now();
  const previous = lastGainAt.get(mob) ?? 0;
  if (previous && now - previous < 100) metric.anomalies++;
  lastGainAt.set(mob, now);
  metric.gains++;
  metric.lastGainAt = now;
  return { value: next, decay };
}

// Avoid charging a fractional residue caused by adding decimal values.
function roundSkill(value) {
  return Math.round(value * 1e9) / 1e9;
}

/**
 * ServUO Skills.cs Atrophy — shave 1 point off any skill the player has
 * flagged `lock = 'down'`. Picks the highest such skill so progress
 * doesn't drain a near-zero skill (otherwise the gainer would always
 * win 1 point at the cost of nothing useful). Returns true when a
 * skill actually decayed; false means no down-locked skill could pay
 * the price (caller refuses the gain to enforce the total cap).
 *
 * Caller passes `excludeSkillId` (the skill currently trying to gain)
 * so we never decay the same skill we're rewarding — ServUO does the
 * same exclusion in its atrophy roll.
 *
 * @param {object} mob
 * @param {number} excludeSkillId
 * @returns {boolean} true if a skill was reduced
 */
export function tryDecay(mob, excludeSkillId) {
  return !!decayForGain(mob, excludeSkillId, 1);
}

function decayForGain(mob, excludeSkillId, cost) {
  if (!mob?.skills) return null;
  const locks = mob.skillLocks ?? null;
  if (!locks) return null;
  // ServUO `SkillCheck.cs:484 CheckReduceSkill` walks skills in id
  // order and decays the FIRST eligible down-locked skill with a
  // base ≥ the cost of the rewarding skill. Previously we picked the
  // highest-value down-locked skill, which "optimised" the player's
  // build for them — wrong. Walk in numeric id order.
  const ids = Object.keys(mob.skills).map(Number).sort((a, b) => a - b);
  for (const id of ids) {
    if (id === Number(excludeSkillId)) continue;
    if (locks[id] !== 'down' && locks[id] !== 1) continue;
    const v = normalizeSkillValue(mob.skills[id] ?? mob.skills[String(id)] ?? 0);
    if (v < cost) continue;
    mob.skills[id] = roundSkill(v - cost);
    return { id, value: mob.skills[id] };
  }
  return null;
}

/** Set a skill's lock state. ServUO `Mobile.Skills[id].Lock`. Modifies
 *  `mob.skillLocks` in place. Idempotent. */
export function setSkillLock(mob, skillId, lock) {
  if (!mob) return;
  if (lock !== 'up' && lock !== 'down' && lock !== 'locked') return;
  mob.skillLocks ||= {};
  mob.skillLocks[skillId] = lock;
}

export const SKILL_GAIN_CONST = {
  SKILL_CAP_SINGLE: SKILL_CAP_SINGLE_MAX,         // back-compat alias
  SKILL_CAP_SINGLE_DEFAULT,
  SKILL_CAP_SINGLE_MAX,
  SKILL_CAP_TOTAL,
  BASE_GAIN_CHANCE,
};
