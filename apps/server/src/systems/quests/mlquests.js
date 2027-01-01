import { adjustKarma, adjustFame } from '../../notoriety.js';
import { normalizeSkillValue } from '../../combat-formulas.js';
import { creditGold, resolveBackpack } from '../economy/market-delivery.js';

// MLQuests (Mondain's Legacy quest framework). Port of ServUO
// `Scripts/Services/MondainsLegacyQuests/` core scaffolding —
// BaseQuest.cs, Objectives, Rewards, BaseEscort.cs, NPC quest giver.
//
// Objective types include the following:
//   slay      — kill N of <kind>
//   collect   — bring N of <itemType> to NPC
//   escort    — walk a quest NPC from <fromRegion> to <toRegion>
//   deliver   — give <itemType> to <recipient> NPC
//   talk      — speak <keyword> near <npcSerial>
//   rescue    — bring a surviving creature to safety
//   story     — obtain a signed receipt from a physical scenario
//
// A quest is a JS object:
//   {
//     id, title, description,
//     giverKind,                // NPC kind that hands it out
//     objectives: [{type, ...args}],
//     rewards: [{type, ...args}],   // gold, item, fame, karma, skill
//     unique: false,             // can be retaken
//   }
//
// Player progress: `mob.mlQuests = [{ id, progress: {...}, acceptedAt }]`.

const _registry = new Map();
const normalized = new WeakSet();

function normalizeQuest(def) {
  const row = Object.freeze({
    id: def.id,
    title: def.title ?? def.id,
    description: def.description ?? '',
    giverKind: def.giverKind ?? null,
    objectives: (def.objectives ?? []).map((o) => ({ ...o })),
    rewards: (def.rewards ?? []).map((r) => ({ ...r })),
    servuoClass: def.servuoClass ?? def.className ?? null,
    servuoClasses: Array.isArray(def.servuoClasses) ? def.servuoClasses.slice() : undefined,
    sourcePath: def.sourcePath ?? null,
    cliloc: def.cliloc ? { ...def.cliloc } : undefined,
    refuseCliloc: def.refuseCliloc ?? null,
    uncompleteCliloc: def.uncompleteCliloc ?? null,
    completeCliloc: def.completeCliloc ?? null,
    rewardChoices: (def.rewardChoices ?? []).map((r) => ({ ...r })),
    chain: def.chain ?? null,
    requires: def.requires ?? null,
    extracted: !!def.extracted,
    unavailableReason: def.unavailableReason ?? (def.extracted && !def.objectives?.length ? 'no objectives' : null),
    unique: !!def.unique,
  });
  normalized.add(row);
  return row;
}

/** Register a quest definition. Throws on duplicate ID. */
export function registerQuest(def) {
  if (!def?.id) throw new Error('Quest needs an id');
  if (_registry.has(def.id)) throw new Error(`Duplicate quest id: ${def.id}`);
  _registry.set(def.id, normalizeQuest(def));
  return _registry.get(def.id);
}

/** Explicit authored override for a lower-fidelity extracted definition.
 * Kept separate from registerQuest so accidental duplicate IDs still fail. */
export function replaceQuest(def) {
  if (!def?.id) throw new Error('Quest needs an id');
  // Restoring a previous script on unload must restore its identity too.
  // Its disposer removes only the exact definition that it registered.
  _registry.set(def.id, normalized.has(def) ? def : normalizeQuest(def));
  return _registry.get(def.id);
}

/** Lookup. */
export function getQuest(id) { return _registry.get(id) ?? null; }
export function listQuests() { return [..._registry.values()]; }
export function unregisterQuest(id) { return _registry.delete(id); }

/** Return hydrated journal rows for a mobile. */
export function listActive(mob) {
  if (!mob?.mlQuests) return [];
  return mob.mlQuests.map((progress) => ({
    ...(getQuest(progress.id) ?? {}),
    ...progress,
    progress: { ...(progress.progress ?? {}) },
  }));
}

/** Begin `questId` for `mob`. Returns { ok, reason }. */
export function offer(mob, questId, issuer = null) {
  const def = getQuest(questId);
  if (!def) return { ok: false, reason: 'no-such-quest' };
  if (def.unavailableReason) return { ok: false, reason: 'content-unavailable' };
  // Physical scenarios issue through the currently registered script only.
  // The generic speech and escort commands cannot start one remotely.
  if (def.objectives.some(o => o.type === 'story') && issuer !== def) return { ok: false, reason: 'visit-dispatch' };
  if (!mob.mlQuests) mob.mlQuests = [];
  if (def.requires) {
    const prerequisite = mob.mlQuests.find((q) => q.id === def.requires);
    if (!prerequisite?.turnedIn) {
      return { ok: false, reason: 'prerequisite-not-complete', requires: def.requires };
    }
  }
  const index = mob.mlQuests.findIndex((q) => q.id === questId);
  const existing = mob.mlQuests[index];
  if (existing) {
    if (!existing.completed) return { ok: false, reason: 'already-active' };
    if (def.unique) return { ok: false, reason: 'already-completed' };
    if (!existing.turnedIn && (def.rewards.length || def.rewardChoices.length)) {
      return { ok: false, reason: 'reward-pending' };
    }
    // A repeat is a new run. Do not retain rewardChoice or turnedIn from
    // the previous attempt, or allow its outstanding gump to claim this one.
    mob.mlQuests[index] = { id: questId, ..._initProgress(def), acceptedAt: Date.now() };
    return { ok: true, def };
  }
  mob.mlQuests.push({
    id: def.id,
    ..._initProgress(def),
    acceptedAt: Date.now(),
  });
  return { ok: true, def };
}

function _initProgress(def) {
  const progress = {};
  for (const o of def.objectives) {
    if (o.type === 'slay' || o.type === 'collect') progress[o.type + ':' + (o.kind ?? o.itemType)] = 0;
    else if (o.type === 'story') progress.story = null;
    else if (o.type === 'escort') progress.escort = false;
    else if (o.type === 'rescue') progress['rescue:' + o.kind] = 0;
    else if (o.type === 'deliver') progress['deliver:' + (o.itemType ?? '?')] = false;
    else if (o.type === 'talk') progress['talk:' + (o.keyword ?? '?')] = false;
  }
  return { progress, completed: false };
}

/** Bump a `slay`/`collect` counter and check completion. */
export function trackKill(mob, kind) {
  if (!mob.mlQuests) return [];
  const advanced = [];
  for (const q of mob.mlQuests) {
    if (q.completed) continue;
    const def = getQuest(q.id);
    if (!def) continue;
    for (const obj of def.objectives) {
      if (obj.type !== 'slay' || (obj.kind !== kind && !obj.variants?.includes(kind))) continue;
      const key = 'slay:' + obj.kind;
      if (q.progress[key] >= (obj.count ?? 1)) continue;
      q.progress[key] = (q.progress[key] ?? 0) + 1;
      if (q.progress[key] >= (obj.count ?? 1)) advanced.push({ q, def, objective: obj });
      _maybeComplete(q, def);
    }
  }
  return advanced;
}

export function trackCollect(mob, itemType, amount = 1) {
  if (!mob.mlQuests) return [];
  const out = [];
  for (const q of mob.mlQuests) {
    if (q.completed) continue;
    const def = getQuest(q.id);
    if (!def) continue;
    for (const obj of def.objectives) {
      if (obj.type !== 'collect' || obj.itemType !== itemType) continue;
      const key = 'collect:' + itemType;
      q.progress[key] = Math.min(obj.count ?? 1, (q.progress[key] ?? 0) + amount);
      _maybeComplete(q, def);
      out.push({ q, def });
    }
  }
  return out;
}

export function trackTalk(mob, npcSerial, keyword, questId = null) {
  if (!mob.mlQuests) return [];
  const out = [];
  for (const q of mob.mlQuests) {
    if (q.completed || q.turnedIn || (questId != null && q.id !== questId)) continue;
    const def = getQuest(q.id);
    if (!def) continue;
    for (const obj of def.objectives) {
      if (obj.type !== 'talk') continue;
      if (obj.npcSerial && obj.npcSerial !== npcSerial) continue;
      if (obj.keyword && String(obj.keyword).toLocaleLowerCase('en-US')
        !== String(keyword ?? '').toLocaleLowerCase('en-US')) continue;
      q.progress['talk:' + (obj.keyword ?? '?')] = true;
      _maybeComplete(q, def);
      out.push({ q, def });
    }
  }
  return out;
}

export function trackEscortArrive(mob, region, questId = null) {
  if (!mob.mlQuests) return [];
  const out = [];
  for (const q of mob.mlQuests) {
    if (q.completed || (questId != null && q.id !== questId)) continue;
    const def = getQuest(q.id);
    if (!def) continue;
    for (const obj of def.objectives) {
      if (obj.type !== 'escort' || obj.toRegion !== region) continue;
      q.progress.escort = true;
      _maybeComplete(q, def);
      out.push({ q, def });
    }
  }
  return out;
}

/** Only call after a living, released NPC reaches its rescue point. */
export function trackRescue(mob, questId, kind) {
  const q = mob?.mlQuests?.find(entry => entry.id === questId);
  const def = getQuest(questId);
  const goal = def?.objectives.find(o => o.type === 'rescue' && o.kind === kind);
  if (!q || !goal || q.completed || q.turnedIn) return false;
  const key = 'rescue:' + kind;
  q.progress[key] = Math.min(goal.count ?? 1, (q.progress[key] ?? 0) + 1);
  _maybeComplete(q, def);
  return true;
}

// Only a server-side scenario can seal the receipt. An old placeholder's
// completed bit, a talk keyword and an unscoped escort arrival cannot do so.
export function trackStoryArrival(mob, questId, destination) {
  const def = getQuest(questId);
  const q = mob?.mlQuests?.find(entry => entry.id === questId);
  const goal = def?.objectives.find(o => o.type === 'story');
  if (!goal || !q || q.turnedIn || q.completed || def.unavailableReason ||
      !destination || goal.destination !== destination || q.story?.owner !== mob.serial ||
      q.story?.id !== questId || q.story.acceptedAt !== q.acceptedAt) return false;
  q.progress.story = destination;
  _maybeComplete(q, def);
  if (!q.completed) q.progress.story = null;
  return q.completed;
}

function validReceipt(mob, q, def) {
  const goal = def.objectives.find(o => o.type === 'story');
  return !goal || (goal.destination && goal.destination === q.progress?.story &&
    q.story?.owner === mob.serial && q.story?.id === q.id && q.story.acceptedAt === q.acceptedAt);
}

// The journal works on copies, while hand-in must revalidate the live row.
// Never let a cached collection count override the current backpack contents.
export function refreshCollection(q, def, counts) {
  if (q.turnedIn || def.unavailableReason) return;
  for (const [itemType, amount] of counts) q.progress['collect:' + itemType] = amount;
  q.completed = false;
  _maybeComplete(q, def);
  if (!q.completed) delete q.completedAt;
}

function _maybeComplete(q, def) {
  if (def.unavailableReason || !def.objectives.length) return;
  for (const obj of def.objectives) {
    if (obj.type === 'slay' || obj.type === 'rescue') {
      const key = obj.type + ':' + obj.kind;
      if ((q.progress[key] ?? 0) < (obj.count ?? 1)) return;
    } else if (obj.type === 'collect') {
      const key = 'collect:' + obj.itemType;
      if ((q.progress[key] ?? 0) < (obj.count ?? 1)) return;
    } else if (obj.type === 'escort') {
      if (!q.progress.escort) return;
    } else if (obj.type === 'story') {
      if (!obj.destination || q.progress.story !== obj.destination) return;
    } else if (obj.type === 'deliver') {
      if (!q.progress['deliver:' + obj.itemType]) return;
    } else if (obj.type === 'talk') {
      if (!q.progress['talk:' + (obj.keyword ?? '?')]) return;
    } else return;
  }
  q.completed = true;
  q.completedAt ??= Date.now();
}

/** Hand-in: applies rewards to mob. Returns rewards delivered, or [] if
 *  the quest isn't completed yet. */
export function turnIn(mob, questId) {
  if (!mob.mlQuests) return [];
  const q = mob.mlQuests.find((x) => x.id === questId);
  if (!q || !q.completed || q.turnedIn) return [];
  const def = getQuest(questId);
  if (!def || def.unavailableReason || !validReceipt(mob, q, def)) return [];
  // NPC vendors spend actual coins from the backpack. Pay before applying
  // permanent rewards so a failed allocation leaves the quest claimable.
  const gold = def.rewards.reduce((sum, r) => r.type === 'gold' ? sum + (r.amount ?? 0) : sum, 0);
  if (gold > 0) {
    if (mob._world) {
      if (!resolveBackpack(mob._world, mob) || !creditGold(mob._world, mob, gold)) return [];
    } else mob.gold = (mob.gold ?? 0) + gold;
  }
  for (const r of def.rewards) {
    switch (r.type) {
      case 'fame': adjustFame(mob, r.amount ?? 0); break;
      case 'karma': adjustKarma(mob, r.amount ?? 0); break;
      case 'skill': {
        const id = r.skillId | 0;
        const cap = r.cap ?? 100;
        const skills = mob.skills ?? {};
        const cur = normalizeSkillValue(skills[id] ?? skills[String(id)] ?? 0);
        if (cur < cap) {
          mob.skills ??= {};
          mob.skills[id] = Math.min(cap, cur + (r.amount ?? r.points ?? 0));
        }
        break;
      }
      case 'mastery': {
        // Unlock a Skill Mastery / Bard Mastery for the player. We
        // record it on the mob so the mastery cast path (cast.js) can
        // gate access. ServUO uses `Mobile.MasteryInfo`; we model a
        // flat Set keyed by `<school>:<spell>`.
        mob.masteryUnlocked ??= new Set();
        if (Array.isArray(mob.masteryUnlocked)) mob.masteryUnlocked = new Set(mob.masteryUnlocked);
        const tag = `${r.school ?? 'bard'}:${(r.spell ?? '').toLowerCase()}`;
        mob.masteryUnlocked.add(tag);
        break;
      }
      case 'virtue': {
        // Bump a virtue track. Virtues system reads `mob.virtues[name]`.
        mob.virtues ??= {};
        const v = (mob.virtues[r.virtue] ?? 0) + (r.amount ?? 0);
        mob.virtues[r.virtue] = Math.min(20000, v);
        break;
      }
      // 'item' reward is delivered through the item factory by the caller.
    }
  }
  q.turnedIn = true;
  q.turnedInAt = Date.now();
  return def.rewards.slice();
}

/** Drop a quest from the player's log. */
export function abandon(mob, questId) {
  if (!mob.mlQuests) return false;
  const idx = mob.mlQuests.findIndex((x) => x.id === questId);
  if (idx < 0 || mob.mlQuests[idx].turnedIn) return false;
  mob.mlQuests.splice(idx, 1);
  return true;
}

/** Clear (tests). */
export function clearAll() { _registry.clear(); }

// ---- Default escort framework ---------------------------------------------
//
// `BaseEscort.cs` in ServUO ships a generic NPC that follows the player
// from one region to another and rewards on arrival. We expose a helper
// to register an escort quest in two lines.

// ---- Turn-in gump --------------------------------------------------------
//
// ServUO `MondainQuestGump` opens when a player double-clicks the quest
// NPC after completing objectives. It lists rewards (some are choice-only,
// e.g. "pick one weapon or one armor") and a Confirm/Decline button.
// Quest defs may declare `rewardChoices: [{ key, label, item: {...} }]`
// — gump rendering surfaces a radio list; selection drives `turnIn`.

/** Build a layout string for the turn-in gump. */
export function buildTurnInGump(def, _q) {
  const lines = [];
  lines.push('{ resizepic 0 0 5054 400 280 }');
  lines.push(`{ text 20 14 1153 0 }`);          // title
  lines.push(`{ text 20 36 1152 1 }`);          // description
  const rewardSummary = (def.rewards ?? [])
    .map((r) => r.type === 'gold' ? `${r.amount}gp`
              : r.type === 'fame' ? `+${r.amount} fame`
              : r.type === 'karma' ? `+${r.amount} karma`
              : r.type === 'skill' ? `+${r.amount} skill #${r.skillId}`
              : r.type ?? '?').join(', ');
  lines.push(`{ text 20 80 1149 2 }`);          // "Rewards:"
  lines.push(`{ text 20 102 1149 3 }`);
  // Reward choices (radio list)
  let y = 130;
  const choices = def.rewardChoices ?? [];
  for (let i = 0; i < choices.length; i++) {
    lines.push(`{ radio 20 ${y} 9720 9721 ${i === 0 ? 1 : 0} ${100 + i} }`);
    lines.push(`{ text 50 ${y + 2} 1149 ${4 + i} }`);
    y += 24;
  }
  // Buttons
  lines.push(`{ button 240 240 4023 4024 1 0 1 }`);  // Confirm
  lines.push(`{ button 320 240 4017 4018 1 0 2 }`);  // Decline
  const texts = [
    def.title,
    def.description ?? '',
    'Rewards:',
    rewardSummary,
    ...choices.map((c) => c.label || c.key),
  ];
  return { layout: lines.join(' '), texts };
}

/** Open the turn-in gump for a player. Caller passes the netcode
 *  `gumps.send(state, gump, cb)` reference so we don't import the
 *  net layer from here. */
export function openTurnInGump(gumps, state, mob, questId) {
  const q = mob.mlQuests?.find((x) => x.id === questId);
  if (!q || !q.completed || q.turnedIn) return false;
  const def = getQuest(questId);
  if (!def || def.unavailableReason || !validReceipt(mob, q, def)) return false;
  const gump = buildTurnInGump(def, q);
  gump.definitionId = 'server-engine:systems-quests-mlquests:open-turn-in-gump';
  gumps.send(state, gump, (resp) => {
    if (resp?.buttonId !== 1 || q.turnedIn || !mob.mlQuests?.includes(q)
        || getQuest(questId) !== def) return;
    let chosenKey = null;
    if (def.rewardChoices?.length) {
      // Find the first switch that was selected; gump radio switches
      // carry switchIDs 100..100+N.
      const sw = resp.switches?.find((s) => s >= 100 && s < 100 + def.rewardChoices.length);
      chosenKey = def.rewardChoices[sw - 100]?.key;
      if (!chosenKey) return;
    }
    const rewards = turnIn(mob, questId);
    if (!q.turnedIn) return;
    if (chosenKey) {
      mob.client?.sendSystemMessage?.(`You chose: ${chosenKey}.`);
      // Spawning of the chosen item is left to the caller — we record
      // the choice on the quest entry for downstream handlers.
      q.rewardChoice = chosenKey;
    }
    if (rewards.length) {
      mob.client?.sendSystemMessage?.(`Quest "${def.title}" complete!`);
    }
  });
  return true;
}

export function registerEscort({
  id,
  title,
  npcKind,
  fromRegion,
  toRegion,
  goldReward = 500,
  fameReward = 250,
  rewards = null,
  unique = false,
  replace = false,
}) {
  const defaultRewards = [];
  if ((goldReward ?? 0) > 0) defaultRewards.push({ type: 'gold', amount: goldReward });
  if ((fameReward ?? 0) > 0) defaultRewards.push({ type: 'fame', amount: fameReward });
  return (replace ? replaceQuest : registerQuest)({
    id,
    title: title ?? `Escort ${npcKind}`,
    description: `Escort ${npcKind} from ${fromRegion} to ${toRegion}.`,
    giverKind: npcKind,
    objectives: [{ type: 'escort', fromRegion, toRegion }],
    rewards: rewards ?? defaultRewards,
    unique,
  });
}
