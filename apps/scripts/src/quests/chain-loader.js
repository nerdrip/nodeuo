// Quest chain loader — reads scripts/data/world/quest-chains.json (major
// multi-stage quest chains) and exposes them via `api.systems.questChains` for player commands.
//
// Each chain is a multi-stage definition with an intro line, ordered
// stages (each with kill/collect/visit/talk/use/craft/special objectives),
// and a reward block (gold, fame, skill, items, mastery, virtue).

import { readContentJSON } from '../_content-layers.js';
import path from 'node:path';
import url from 'node:url';

const HERE = path.dirname(url.fileURLToPath(import.meta.url));
const DATA = path.resolve(HERE, '../data/world/quest-chains.json');

const _state = new Map();   // chainId → loaded chain definition

export function loadChains() {
  try {
    const json = readContentJSON(DATA);
    _state.clear();
    for (const [id, def] of Object.entries(json)) {
      _state.set(id, { id, ...def });
    }
  } catch (e) {
    console.warn('quest-chains: load failed', e.message);
  }
  return _state.size;
}

export function listChains() { return [..._state.values()]; }
export function getChain(id) { return _state.get(id) ?? null; }

const PLAYABLE_KINDS = new Set(['slay', 'collect', 'talk', 'visit', 'craft', 'tithe']);
// A target requires a concrete source of progress. Never enable the whole
// "special" or "use" category for content that has no producer yet.
const ACTIONS = new Set([
  'cast:animate-dead', 'use:training-dummy', 'use:soulforge', 'use:arcane-circle',
  'special:meditate-2h', 'escort:zento:isamu-jima',
  'use:puzzle-chest', 'use:puzzle-lever', 'use:sapling',
  'use:beggars-robe', 'special:receive-charity', 'use:trinity-stone-puzzle',
  'use:exodus-summoning-altar',
  'imbue:any-tier-1', 'imbue:any-tier-2', 'imbue:any-tier-3', 'imbue:artifact-tier',
  'special:tame-dog', 'special:tame-wolf', 'special:tame-goat', 'special:tame-polar-bear',
  'special:peacemaking-on-dragon', 'special:provoke-daemon-on-balron',
  'special:inspire-in-party', 'special:tribulation-on-mob', 'special:despair-on-tribulating',
  'special:resilience-in-combat', 'special:invigorate-3-allies', 'special:whispering-on-boss',
]);
export function unavailableObjectives(def) {
  const missing = new Set();
  for (const stage of def?.stages ?? []) for (const obj of stage.objectives ?? []) {
    if (PLAYABLE_KINDS.has(obj.kind) || ACTIONS.has(objectiveKey(obj))) continue;
    if (obj.kind === 'give' && obj.target === 'honest-beggar' && obj.resource === 'gold') continue;
    if (obj.kind === 'deliver' && obj.target === 'bucket' && obj.npc === 'well-keeper') continue;
    missing.add(obj.kind);
  }
  return [...missing];
}

/** Initialize per-player chain progress. */
function _progressFor(mob, chainId) {
  if (!mob._chainQuests) mob._chainQuests = {};
  return mob._chainQuests[chainId];
}

export function startChain(mob, chainId) {
  const def = _state.get(chainId);
  if (!def) return { ok: false, reason: 'no-such-chain' };
  const unavailable = unavailableObjectives(def);
  if (unavailable.length) return { ok: false, reason: 'content-unavailable', unavailable };
  mob._chainQuests ??= {};
  if (mob._chainQuests[chainId]) return { ok: false, reason: 'already-active' };
  mob._chainQuests[chainId] = {
    stage: 0, objIdx: 0,
    counters: {},
    startedAt: Date.now(),
    completed: false,
  };
  return { ok: true, def };
}

export function statusOf(mob, chainId) {
  return _progressFor(mob, chainId) ?? null;
}

// Content can supply either an exact quest kind or one of the local
// monster templates. Keep the saved progress under the original key.
const SLAY_KINDS = new Map([
  ['corrupt-treefellow',['corrupted-treefellow']],
  ['navrey-night-eyes',['navrey']],
  ['brigand-captain',['brigand-leader']],
  ['deep-sea-creature',['deep-sea-serpent','kraken']],
  ['solen-warrior',['red-solen-warrior','black-solen-warrior']],
  ['stygian-fiend',['stygian-drake']],
]);

export function slayKinds(target, side = 'red') {
  const key = identity(target);
  if (key === 'solen-opposing-worker') {
    return [key, side === 'black' ? 'red-solen-worker' : 'black-solen-worker'];
  }
  return [key, ...(SLAY_KINDS.get(key) ?? [])];
}

/** Advance a kill-objective; returns whether the current stage completed. */
export function recordKill(mob, kind, serial = 0) {
  if (!mob?._chainQuests) return [];
  const advanced = [];
  for (const [id, prog] of Object.entries(mob._chainQuests)) {
    if (prog.completed) continue;
    const def = _state.get(id);
    const stage = def?.stages?.[prog.stage];
    if (!stage) continue;
    for (const obj of stage.objectives ?? []) {
      if (obj.kind !== 'slay' || !slayKinds(obj.target, prog.solenSide).includes(identity(kind))) continue;
      if (obj.target === 'duel-opponent') {
        // A duel is personal. A bystander cannot finish another player's
        // trial by killing a different challenger or replaying a death.
        if (!serial || prog.duelSerial !== serial) continue;
        delete prog.duelSerial;
      }
      const key = `slay:${obj.target}`;
      const before = prog.counters[key] ?? 0;
      prog.counters[key] = Math.min(before + 1, obj.count ?? 1);
      if (before !== prog.counters[key] && _isStageComplete(prog, stage)) {
        advanced.push({ chainId: id, stage: prog.stage });
      }
    }
  }
  return advanced;
}

export function recordCollect(mob, resource, amount = 1) {
  if (!mob?._chainQuests) return [];
  const advanced = [];
  for (const [id, prog] of Object.entries(mob._chainQuests)) {
    if (prog.completed) continue;
    const def = _state.get(id);
    const stage = def?.stages?.[prog.stage];
    if (!stage) continue;
    for (const obj of stage.objectives ?? []) {
      if (obj.kind !== 'collect' || obj.resource !== resource) continue;
      const key = `collect:${obj.resource}`;
      prog.counters[key] = (prog.counters[key] ?? 0) + amount;
      if (prog.counters[key] >= (obj.count ?? 1)) {
        advanced.push({ chainId: id, stage: prog.stage });
      }
    }
  }
  return advanced;
}

export function recordTalk(mob, npcName) {
  if (!mob?._chainQuests) return [];
  const advanced = [];
  for (const [id, prog] of Object.entries(mob._chainQuests)) {
    if (prog.completed) continue;
    const def = _state.get(id);
    const stage = def?.stages?.[prog.stage];
    if (!stage) continue;
    for (const obj of stage.objectives ?? []) {
      if (obj.kind !== 'talk') continue;
      if (id === 'solen-hive' && obj.npc === 'solen-matriarch-red') {
        const match = /^(?:solen-matriarch-(red|black)|(red|black)-solen-queen-npc)$/.exec(identity(npcName));
        if (!match || prog.solenSide) continue;
        prog.solenSide = match[1] ?? match[2];
      } else if (identity(obj.npc) !== identity(npcName)) continue;
      prog.counters[`talk:${obj.npc}`] = 1;
      advanced.push({ chainId: id, stage: prog.stage });
    }
  }
  return advanced;
}

export function recordVisit(mob, region) {
  if (!mob?._chainQuests) return [];
  const advanced = [];
  for (const [id, prog] of Object.entries(mob._chainQuests)) {
    if (prog.completed) continue;
    const def = _state.get(id);
    const stage = def?.stages?.[prog.stage];
    if (!stage) continue;
    for (const obj of stage.objectives ?? []) {
      if (obj.kind !== 'visit' || identity(obj.region) !== identity(region)) continue;
      prog.counters[`visit:${obj.region}`] = 1;
      advanced.push({ chainId: id, stage: prog.stage });
    }
  }
  return advanced;
}

const OBJECTIVE_KINDS = new Set([
  'slay', 'collect', 'talk', 'visit', 'special', 'use', 'craft', 'cast',
  'imbue', 'tithe', 'escort', 'give', 'deliver',
]);

function objectiveKey(obj) {
  const target = obj.target ?? obj.resource ?? obj.npc ?? obj.region ?? obj.spell
    ?? (obj.kind === 'escort' ? `${obj.fromRegion}:${obj.toRegion}` : 'global');
  return `${obj.kind}:${target}`;
}

function identity(value) {
  return String(value ?? '').trim().toLowerCase().replace(/[\s_]+/g, '-');
}

const GEMS = new Set(['amber','amethyst','citrine','diamond','emerald','ruby','sapphire','star-sapphire','tourmaline']);
const RESOURCE_IDS = new Map([
  ['scroll-blank',['blank-scroll']], ['grave-dust',['reagent-grave-dust']],
  ['moondust',['moondust-shard']], ['solen-hive-egg',['solen-egg','red-solen-egg','black-solen-egg']],
  ['chain-tunic',['chain-chest']], ['wooden-bow',['bow']],
  ['studded-leather-tunic',['studded-tunic','studded-chest']],
  ['explosion-potion',['potion-explosion']], ['lesser-heal-potion',['potion-lesser-heal']],
  ['greater-cure-potion',['potion-greater-cure']], ['bounty-ticket',['q-bounty-ticket']],
  ['rare-fish',['q-rare-fish-trophy']],
]);

function isResource(key, wanted, item) {
  const id = identity(String(key).replace(/([a-z0-9])([A-Z])/g,'$1-$2'));
  if (id === wanted) return true;
  if (wanted === 'any-gem') return GEMS.has(id.replace(/^gem-/, ''));
  if (RESOURCE_IDS.get(wanted)?.includes(id)) return true;
  // A dyed generic item does not meet a material-specific objective.
  const material = identity(item?.resource ?? item?.material);
  if (wanted==='barbed-leather-tunic') return ['leather-tunic','leather-chest'].includes(id) && material==='barbed';
  if (wanted==='yew-composite-bow') return id==='composite-bow' && material==='yew';
  return false;
}

export function collectionCount(items, resource) {
  const wanted = identity(resource);
  if (!wanted) return 0;
  let total = 0;
  for (const item of items ?? []) {
    // Older untyped resources only carry a name. A renamed, typed item must
    // still match its original definition, template or tag.
    const keys = [item?.definitionId, item?.template, item?.tagId].filter(Boolean);
    if (!keys.length && !item?.container && !item?.script) keys.push(item?.name);
    if (keys.some((value) => isResource(value, wanted, item))) {
      total += Math.max(1, item.amount | 0);
    }
  }
  return total;
}

/** Authenticated game-action bridge for content systems with no dedicated
 * chain method. Call only after the authoritative action succeeded. */
export function recordAction(mob, kind, target, amount = 1, uniqueSerial = 0, onlyChain = null) {
  if (!mob?._chainQuests || !OBJECTIVE_KINDS.has(kind)) return [];
  const gained = Math.max(0, Math.min(1_000_000, Number(amount) || 0));
  if (!gained) return [];
  const advanced = [];
  for (const [id, prog] of Object.entries(mob._chainQuests)) {
    if (prog.completed || (onlyChain && onlyChain!==id)) continue;
    const stage = _state.get(id)?.stages?.[prog.stage];
    if (!stage) continue;
    for (const obj of stage.objectives ?? []) {
      if (obj.kind !== kind || objectiveKey(obj) !== `${kind}:${target}`) continue;
      const key = objectiveKey(obj);
      const required = obj.count ?? obj.amount ?? 1;
      if ((prog.counters[key] ?? 0) >= required) continue;
      if (uniqueSerial) {
        const used = ((prog.used ??= {})[key] ??= []);
        if (used.includes(uniqueSerial)) continue;
        used.push(uniqueSerial);
      }
      prog.counters[key] = Math.min(required, (prog.counters[key] ?? 0) + gained);
      if (_isStageComplete(prog, stage)) advanced.push({ chainId: id, stage: prog.stage });
    }
  }
  return advanced;
}

export function objectiveProgress(prog, obj, items = []) {
  const key = objectiveKey(obj);
  const required = obj.count ?? obj.amount ?? 1;
  const current = obj.kind === 'collect'
    ? Math.max(prog.counters[key] ?? 0, collectionCount(items, obj.resource))
    : (prog.counters[key] ?? 0);
  return { current, required, done: OBJECTIVE_KINDS.has(obj.kind) && current >= required };
}

function _isStageComplete(prog, stage, items = []) {
  return (stage.objectives ?? []).every(obj => objectiveProgress(prog, obj, items).done);
}

/** Try to advance — returns `{ ok, stage, reward, completedChain }`. */
export function advanceStage(mob, chainId, items = [], deliver = null) {
  const prog = _progressFor(mob, chainId);
  if (!prog) return { ok: false, reason: 'not-active' };
  if (prog.completed) return { ok: false, reason: 'completed' };
  const def = _state.get(chainId);
  const stage = def?.stages?.[prog.stage];
  if (!stage) return { ok: false, reason: 'no-stage' };
  if (!_isStageComplete(prog, stage, [...items])) return { ok: false, reason: 'objectives' };
  // Award stage reward.
  const reward = stage.reward ?? {};
  if (prog.settling) return { ok:false, reason:'already-settling' };
  if (deliver) {
    Object.defineProperty(prog, 'settling', {value:true, configurable:true});
    try {
      if (!deliver(reward)) return { ok:false, reason:'reward-delivery' };
    } finally { delete prog.settling; }
  }
  delete prog.used;
  prog.stage++;
  // Reset counters for new stage.
  prog.counters = {};
  const completedChain = prog.stage >= def.stages.length;
  if (completedChain) {
    prog.completed = true;
    prog.completedAt = Date.now();
  }
  return { ok: true, stage: stage.id, reward, completedChain };
}

/** Default register — wires loader to `api.systems.questChains`. */
export default function register(api) {
  const count = loadChains();
  if (api.systems) {
    api.systems.questChains = {
      list: listChains, get: getChain,
      start: startChain, status: statusOf,
      recordKill, recordCollect, recordTalk, recordVisit, recordAction, collectionCount,
      unavailableObjectives, objectiveProgress,
      advance: advanceStage,
    };
  }
  api.log?.(`quest-chains: loaded ${count} chains`);
  return () => {
    if (api.systems?.questChains) delete api.systems.questChains;
  };
}
