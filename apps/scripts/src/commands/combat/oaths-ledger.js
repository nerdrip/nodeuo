// Receipts live on the character. Incomplete fights live only in this script
// generation and are keyed by both mobile instances, never recycled serials.
import { mobileBySerial } from '../../_entities.js';
import { equipped } from '../../_inventory.js';
import { normalizeSkillValue } from '../../_rules.js';
import { awardTitle, enabled } from '../system/_venture-page.js';

export const chapters = ['Steel', 'Footwork', 'The crucible', 'Bonds', 'Night watch'];
export const trials = [
  ['steel', 'Salt on steel', 'Finish with a melee weapon skill of 30+.',
    'Use a trained sword, mace or fencing weapon within one tile.', r => r.melee],
  ['bow', 'Over the surf', 'Finish with a ranged weapon from six tiles away or more.',
    'Train Archery or Throwing to 30. Check the range at impact.', r => r.bow],
  ['fist', 'Empty palms', 'Land the last strike barehanded with Wrestling 30+.',
    'Empty both hand slots and strike from an adjacent tile.', r => r.fist],
  ['wall', 'Harbour wall', 'Take a blow from this foe behind a shield with Parrying 30+.',
    'Wear an active off-hand shield. A full block deals no damage.', r => r.shield],

  ['anchor', 'The anchor', 'Deal damage three times from the same tile.',
    'Return to that spot for every personal hit, even damage ticks.', r => r.hits >= 3 && !r.moved],
  ['orbit', 'Circle of gulls', 'Damage one foe from three different bearings.',
    'Use the eight compass directions relative to your foe.', r => r.sides.size >= 3],
  ['close', 'Closing tide', 'Open from five tiles or farther, then finish within one.',
    'Your first damage sets the opening. Close in for the last hit.', r => r.open >= 5 && r.range <= 1],
  ['clean', 'Untorn coat', 'Hit a fresh foe twice or more without losing HP to it.',
    'Start at full foe HP. Other enemies do not break this oath.', r => r.fresh && r.hits >= 2 && !r.received],

  ['fire', 'Fire in the rain', 'Finish the fight with fire damage.',
    'Use a fire spell or weapon. The dominant damage type counts.', r => r.type === 'fire'],
  ['prism', 'Prism breaker', 'Deal two distinct damage types to one foe.',
    'Physical, fire, cold, poison and energy all count.', r => r.types.size >= 2],
  ['echo', 'A lingering echo', 'Deal both ordinary and periodic damage.',
    'Land a direct hit and a status tick credited to your character.', r => r.tick && r.direct],
  ['spark', 'White spark', 'Score a critical hit in a winning fight.',
    'Try Lightning Strike. A high damage roll alone does not count.', r => r.critical],

  ['study', 'Before the blade', 'Study a foe with a trained skill before your first hit.',
    'Try Anatomy, Animal Lore or Evaluating Intelligence nearby.', r => r.study],
  ['pack', 'Two sets of tracks', 'You and a tamed companion must each deal damage.',
    'Either may finish. Summons have their own oath.', r => r.pet],
  ['summon', 'Borrowed claws', 'Deal damage, then let your summoned ally finish.',
    'The last hit must be credited to a summon you own.', r => r.finish === 'summon'],
  ['care', 'The second hand', 'After your first hit, restore 5 HP to a party ally or pet.',
    'Heal one patient for at least 5 actual HP, then win the fight.', r => r.care],

  ['heart', 'A second wind', 'Take damage from this foe and heal yourself before victory.',
    'Restore at least 5 actual HP after the wound. Regen is excluded.', r => r.self],
  ['night', 'The last watch', 'Defeat a foe between 22:00 and 05:00 world time.',
    'The world clock at the killing blow decides the watch.', r => r.night],
  ['titan', 'The breakwater', 'Defeat a foe with 300+ maximum HP.',
    'Your own damage must cover half of its maximum HP.', r => r.max >= 300 && r.damage * 2 >= r.max],
  ['duet', 'The duet', 'Land both melee and ranged weapon strikes.',
    'Switch weapons in real time. Train both skills to 30.', r => r.swordHit && r.bowHit],
].map(([id, name, task, hint, met], i) => ({ id, name, task, hint, met, chapter: Math.floor(i / 4) }));

export const medals = [
  ['Keeper of Salt', 'Complete any oath.', score => score.total > 0],
  ['Warden of Five Ways', 'Complete one oath in every chapter.', score => score.byChapter.every(Boolean)],
  ['The Unbroken Bell', 'Complete all twenty oaths.', score => score.total === trials.length],
];
const byId = new Map(trials.map(row => [row.id, row]));
const skill = (m, id) => normalizeSkillValue(m.skills?.[id]);
const living = m => m.hp > 0 && !m.dead && !m.ghost && !m._arenaMatchId;
const gap = (a, b) => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));
const near = (a, b) => a.map === b.map && (a.nodeUOWorldLayer || 'base') === (b.nodeUOWorldLayer || 'base')
  && gap(a, b) <= 18;
const visible = m => !m.hidden && m.visible !== false && !(m.flags & 0x80);
const wild = m => m && m.hpMax >= 20 && [3, 5, 6].includes(m.notoriety)
  && !m.client && !m.isPlayer && !m.accountName && !m.vendorKind && !m.playerVendor && !m.invulnerable
  && !m.controlled && !m.controlMaster && !m.ownerSerial && !m.summoned && !m.isSummoned && !m.summonedBy
  && !m._summonExpiresAt && !m.summonedUntil && !m._arenaMatchId;
const mode = (api, enemy) => api.world.turnCombat?.active?.(enemy) ? 'Turns' : 'Real time';
const valid = (row, time) => row && time - row.last < 120_000 && time - row.start < 600_000;
const effects = new Set(['physical', 'fire', 'cold', 'poison', 'energy']);
const timed = m => m?.summoned || m?.summonedBy || m?.isSummoned || m?._summonExpiresAt || m?.summonedUntil;

export function scorecard(actor) {
  const { active, proofs = {}, revision = 0 } = actor._annals?.oaths ?? {};
  const byChapter = chapters.map((_, i) => trials.filter(t => t.chapter === i && proofs[t.id]).length);
  return { trial: byId.get(active), proofs, revision, byChapter, total: byChapter.reduce((a, b) => a + b, 0) };
}

function weaponEvidence(api, actor, range, options, row) {
  // Both ordinary swings and turn strikes send their rolled impact through
  // combat:damage before the death event. Spells must not inherit a sword.
  row.melee = row.bow = row.fist = false;
  if (!options?.impact || options.statusTick || options.spellStrike) return;
  const hands = [...equipped(api, actor)].filter(item => item.layer === 1 || item.layer === 2);
  const id = Number(actor._weapon?.skill);
  row.fist = range <= 1 && !hands.length && !actor._weapon && skill(actor, 44) >= 30;
  if (!hands.some(item => item.weapon?.skill === id) || skill(actor, id) < 30) return;
  row.melee = [41, 42, 43].includes(id) && range <= 1;
  const ranged = [32, 58].includes(id) && actor._weapon.range > 1 && range <= actor._weapon.range;
  row.bow = ranged && range >= 6;
  row.swordHit ||= row.melee;
  row.bowHit ||= ranged && range > 1;
}

export function createOaths(api, now = Date.now) {
  const sessions = new WeakMap();
  let closed = false;
  function online(m) {
    return !closed && m?.client && m.client.mobile === m && !m.client._closed
      && m.client.ctx?.world === api.world && m.client.stage === 'inWorld'
      && living(m) && enabled(m.client, 'oaths') && mobileBySerial(api, m.serial) === m;
  }
  function session(m) {
    const oath = m?._annals?.oaths;
    if (!oath?.active || !byId.has(oath.active)) return;
    if (!online(m)) {
      sessions.delete(m.client);
      return;
    }
    let s = sessions.get(m.client);
    if (!s || s.actor !== m || s.revision !== oath.revision) {
      s = { actor: m, revision: oath.revision, trial: byId.get(oath.active), fights: new Map() };
      sessions.set(m.client, s);
    }
    return s;
  }
  function choose(m, trial, revision) {
    const current = scorecard(m);
    if (!online(m) || api.world.turnCombat?.active?.(m) || revision !== current.revision
      || (trial && (byId.get(trial.id) !== trial || current.proofs[trial.id]))) return false;
    const ledger = (m._annals ??= {}).oaths ??= { proofs: {} };
    ledger.active = trial?.id ?? null;
    ledger.revision = current.revision + 1;
    sessions.delete(m.client);
    api.world.markEntityProperties?.(m, 'mobile');
    return true;
  }
  function witness(m, enemy) {
    const s = session(m);
    if (!s || !wild(enemy) || !near(m, enemy) || mobileBySerial(api, enemy.serial) !== enemy) return;
    const time = now();
    let row = s.fights.get(enemy);
    const system = mode(api, enemy);
    if (!valid(row, time) || row.system !== system || row.max !== enemy.hpMax) {
      // Studying precedes the attack that starts turn combat. Carry that
      // observation alone across the transition, never a previous hit.
      const study = valid(row, time) && row.study && !row.hits && system === 'Turns' && row.max === enemy.hpMax;
      row = { system, max: enemy.hpMax, start: time, damage: 0, hits: 0, received: 0, study,
        sides: new Set(), types: new Set() };
    }
    row.last = time;
    s.fights.delete(enemy);
    if (s.fights.size >= 8) s.fights.delete(s.fights.keys().next().value);
    s.fights.set(enemy, row);
    return row;
  }
  function study({ actor, target, skill: id }) {
    if (actor?._annals?.oaths?.active !== 'study' || ![2, 3, 17].includes(id) || !(skill(actor, id) > 0)
      || !target || !visible(target) || !living(target) || gap(actor, target) > 6) return;
    const row = witness(actor, target);
    if (row && !row.hits) row.study = true;
  }
  function care({ source, target, kind, amount }) {
    if (!(amount >= 5) || kind === 'cure' || !target || !source || !living(target) || !near(source, target)) return;
    const s = session(source);
    if (!s || !['heart', 'care'].includes(s.trial.id)) return;
    const team = source._party;
    const ally = team && target._party === team && team.members.includes(target.serial)
      && team.members.includes(source.serial) && target !== source;
    const pet = target.controlMaster === source.serial && target.controlled && !timed(target);
    const time = now();
    for (const [enemy, row] of s.fights) {
      if (!valid(row, time) || !near(source, enemy)) continue;
      if (row.received && source === target) row.self = true;
      if (row.hits && (ally || pet)) row.care = true;
    }
  }
  function owner(attacker) {
    if (!attacker || attacker.client || attacker.isPlayer) return attacker;
    const id = attacker.controlMaster || attacker.summonedBy;
    return id ? mobileBySerial(api, id) : null;
  }
  function damage({ attacker, target, amount, damageTypeName, options }) {
    if (!(amount > 0) || !target || !attacker || !(target.hp > 0)) return;
    const hp = Math.min(amount, target.hp); // event precedes the HP write
    if (target._annals?.oaths?.active && wild(attacker)) {
      const row = witness(target, attacker);
      if (!row) return;
      row.received += hp;
      if (target._hasShield && skill(target, 6) >= 30 && [...equipped(api, target)].some(i => i.layer === 2 && i.shield)) {
        row.shield = true;
      }
      return;
    }
    if (!wild(target)) return;
    const m = owner(attacker);
    if (!m?._annals?.oaths?.active) return;
    const row = witness(m, target);
    if (!row) return;
    row.lethal = hp === target.hp ? attacker : null;
    if (attacker !== m) {
      if (!near(m, attacker) || !living(attacker) || mobileBySerial(api, attacker.serial) !== attacker) {
        row.lethal = null;
        return;
      }
      if (timed(attacker)) row.finish = 'summon';
      else if (attacker.controlled) {
        row.pet = true;
        row.finish = 'pet';
      } else row.lethal = null;
      return;
    }
    row.finish = 'player';
    const point = [m.map, m.x, m.y, m.z].join('/');
    row.range = gap(m, target);
    if (!row.hits) {
      row.fresh = target.hp === target.hpMax;
      row.open = row.range;
      row.point = point;
    }
    row.hits++;
    row.damage += hp;
    row.moved ||= row.point !== point;
    if (row.range) {
      const angle = Math.atan2(m.y - target.y, m.x - target.x);
      row.sides.add((Math.round(angle * 4 / Math.PI) + 8) % 8);
    }
    row.type = damageTypeName;
    if (effects.has(row.type)) row.types.add(row.type);
    if (options?.statusTick) row.tick = true;
    else row.direct = true;
    row.critical ||= Boolean(options?.impact?.critical);
    if (['steel', 'bow', 'fist', 'duet'].includes(m._annals.oaths.active)) {
      weaponEvidence(api, m, row.range, options, row);
    }
  }
  function killed({ killer, victim }) {
    if (victim?.isPlayer || victim?.client) {
      sessions.delete(victim.client);
      return;
    }
    if (!wild(victim) || !(victim.hp <= 0)) return;
    const m = owner(killer);
    const s = session(m);
    if (!s) return;
    const row = s.fights.get(victim);
    s.fights.delete(victim);
    const time = now();
    if (!valid(row, time) || row.lethal !== killer || !near(m, victim) || row.max !== victim.hpMax
      || mobileBySerial(api, victim.serial) !== victim || mode(api, victim) !== row.system) return;
    const trial = s.trial;
    const hour = api.dayNight?.hourOfDay?.(time);
    row.night = Number.isFinite(hour) && (hour >= 22 || hour < 5);
    const reason = row.damage * 4 < row.max ? 'Deal at least a quarter of its maximum HP yourself.'
      : row.finish !== 'player' && trial.id !== 'summon' && !(trial.id === 'pack' && row.finish === 'pet')
        ? 'Land the finishing blow yourself.'
        : trial.met(row) ? null : trial.hint;
    if (reason) {
      s.last = reason;
      return;
    }
    const book = m._annals.oaths;
    book.proofs[trial.id] = { at: time, mode: row.system, hits: row.hits, damage: row.damage,
      max: row.max, finish: row.finish };
    book.revision++;
    book.active = null;
    sessions.delete(m.client);
    api.world.markEntityProperties?.(m, 'mobile');
    m.client.sendSystemMessage('Oath fulfilled: ' + trial.name + '. Open [oaths for your record.');
    const score = scorecard(m);
    for (const [title, , met] of medals) if (met(score)) awardTitle(api, m.client, title);
  }
  return {
    choose, online, close() { closed = true; },
    last: actor => session(actor)?.last,
    events: { 'combat:damage': damage, 'mobile:killed': killed, 'care:resolved': care, 'creature:studied': study },
  };
}
