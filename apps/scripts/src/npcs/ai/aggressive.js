// Aggressive monster behavior — scans nearby players, chases the closest one
// within aggro range, and melee-swings at them on a fixed cadence. Uses
// `api.combat.damage` + `api.combat.animate`, so damage and take-hit visuals
// reuse the same wire packets players already see.
//
// Creature stats live in data/config/monsters.json and are loaded via data.js into
// `api.monsters`. This script is purely behavior + a spawn command.

import { applyOutfit } from '../../items/behaviors/clothing-presets.js';
import { _OUTFIT_TABLE_FOR_TEST as OUTFIT_TABLE } from '../vendors/_spawn.js';
import { allMobiles, nearbyClients, sendToClientsNear } from '../../_spatial.js';
import { equipped } from '../../_inventory.js';
import { approach, face, focus, inReach, isHumanoid, meleeDamage, retreat } from './_pursuit.js';
import { createMobile } from '../../_mobiles.js';
import { stampStealable } from '../../items/definitions/stealable-pool.js';
import { restoreStockAppearance } from './_stock-appearances.js';
import { formation } from './_warband.js';
// Monster archetypes (kind name → ServUO `names.xml` pool). Each kind
// rolls a unique name on spawn so dungeons stop being staffed with twenty
// identical "a daemon"s. Adding more pools is mechanical — append the
// kind on the left and the matching `<namelist type="…">` on the right.
const MONSTER_NAME_POOLS = {
  daemon: 'daemon', 'arch-daemon': 'daemon', 'arch-demon': 'daemon',
  'evil-mage': 'evil mage', 'evil-mage-lord': 'evil mage lord',
  'ancient-lich': 'ancient lich', lich: 'ancient lich', 'lich-lord': 'ancient lich',
  'shadow-knight': 'shadow knight', 'demon-knight': 'demon knight',
  'darknight-creeper': 'darknight creeper', impaler: 'impaler',
  'ethereal-warrior': 'ethereal warrior', centaur: 'centaur', pixie: 'pixie',
  ratman: 'ratman', 'ratman-archer': 'ratman', 'ratman-mage': 'ratman',
  lizardman: 'lizardman', savage: 'savage', 'savage-rider': 'savage rider',
  'savage-shaman': 'savage shaman', 'golem-controller': 'golem controller',
};

// Humanoid body ids that should pull from the human male/female pool
// when there's no monster-specific pool. 400/401 = canon human; 605/606
// elf; 666/667 gargoyle (npc-names.js inferRace handles the routing).
const HUMANOID_BODIES = new Set([400, 401, 605, 606, 666, 667]);

function configuredAiBehavior(cfg = {}) {
  const requested = (typeof cfg.ai === 'string' && cfg.ai.trim()) ||
    (typeof cfg.behavior === 'string' && cfg.behavior.trim());
  if (requested) {
    // Names preserved from ServUO's AIType enum which do not have separate
    // Node behaviors. Map them to the equivalent runtime implementation.
    if (requested === 'melee') return 'aggressive';
    if (requested === 'passive') {
      const body = cfg.body | 0;
      return body >= 200 && body < 400 ? 'animal' : 'wander';
    }
    return requested;
  }
  // The extracted ServUO catalogue historically lost AIType.AI_Animal.
  // Recover it for passive low-body creatures instead of attaching the
  // melee aggressor loop to cats, rabbits, cows and rats.
  const body = cfg.body | 0;
  if (body >= 200 && body < 400 && (cfg.aggroRange ?? 6) <= 0) return 'animal';
  return 'aggressive';
}

export function desiredAiForMob(mob, cfg) {
  // Wild-template AI must never override ownership. The deferred
  // reconciliation pass used to turn freshly summoned daemons/elementals
  // hostile again one event-loop turn after `summonOne` attached pet AI.
  if (mob.controlled && (mob.controlMaster >>> 0)) return 'pet';
  const configured = configuredAiBehavior(cfg);
  const saved = typeof mob.aiBehavior === 'string' ? mob.aiBehavior.trim() : '';
  if (mob.xmlAiOverride && saved === mob.xmlAiOverride) return saved;
  // Older startup code replaced an unavailable-yet specialised behavior
  // with `aggressive` and persisted that fallback. Recover from config.
  if (!saved || (saved === 'aggressive' && configured !== 'aggressive')) return configured;
  return saved;
}

function freshAiState(mob, kind, previous = null) {
  return {
    targetSerial: 0, nextAttackAt: 0, nextStepAt: 0, nextCastAt: 0, nextSwingAt: 0, fleeUntil: 0,
    home: { x: mob.homeX ?? mob.x, y: mob.homeY ?? mob.y },
    kind,
    ...(previous ?? {}),
  };
}

/** Correct temporary fallback bindings after the remaining AI modules have
 * registered. This shard-wide pass runs once per script generation. */
function reconcileAiBindings(api) {
  let corrected = 0;
  for (const mob of allMobiles(api)) {
    if (mob.isPlayer || mob.client || mob.vendorKind || !mob.kind) continue;
    const cfg = api.monsters.get(mob.kind);
    if (!cfg) continue;
    if (restoreStockAppearance(mob, cfg)) {
      api.world?.markEntityProperties?.(mob, 'mobile');
    }
    let desired = desiredAiForMob(mob, cfg);
    if (desired.startsWith('graph:') && !api.ai?.behaviors?.has?.(desired)) {
      desired = mob.xmlAiOverride || configuredAiBehavior(cfg);
      if (api.ai?.behaviors?.has?.(desired)) mob.aiBehavior = desired;
    }
    if (!api.ai?.behaviors?.has?.(desired)) continue;
    const binding = api.ai.bindings?.get?.(mob.serial);
    if (binding?.behavior === desired) continue;
    try {
      api.ai.attach(mob, desired, freshAiState(mob, mob.kind, binding?.state));
      mob.aiBehavior = desired;
      if (mob.kind === 'rat' && (mob.body | 0) === 238 && mob.name === 'a giant rat') {
        mob.name = cfg.name ?? 'a rat';
      }
      corrected++;
    } catch (e) {
      api.log?.(`[aggressive] AI reconcile ${mob.kind}/${desired} failed: ${e.message}`);
    }
  }
  if (corrected) api.log?.(`npcs/aggressive: restored ${corrected} specialised AI binding(s)`);
  return corrected;
}


/** Heuristic preset picker for humanoid monsters. Templates in
 *  monsters.json don't ship an outfit field, so brigands / evil-mages /
 *  ronin / chaos dragoons all spawned naked through `[xmlload` and
 *  `spawner.tick`. Map cfg metadata (name keywords + magery + body) to
 *  one of the OUTFIT presets defined in items/clothing-presets.js. */
function pickHumanoidPreset(kind, cfg) {
  const HUMAN_BODIES = new Set([400, 401, 0x190, 0x191]);
  if (!HUMAN_BODIES.has(cfg.body | 0)) return null;
  const name = (kind || cfg.name || '').toLowerCase();
  // Order matters — most specific first.
  if (name.includes('mage')   || name.includes('lich')  || name.includes('necro')
      || name.includes('zealot') || (cfg.magery | 0) >= 60) {
    return 'mage';
  }
  if (name.includes('ninja')  || name.includes('ronin') || name.includes('shadow')) {
    return 'bandit';
  }
  if (name.includes('brigand') || name.includes('bandit') || name.includes('thief')
      || name.includes('pirate') || name.includes('rogue')) {
    return 'bandit';
  }
  if (name.includes('knight')  || name.includes('warrior') || name.includes('dragoon')
      || name.includes('paladin') || name.includes('champion')) {
    return 'warrior';
  }
  if (name.includes('lord') || name.includes('noble') || name.includes('king')
      || name.includes('queen') || name.includes('count')) {
    return 'noble';
  }
  // Fallback for nameless humanoid spawns.
  return 'peasant';
}

/** @param {import('@uo/server/src/scripts.js').ScriptAPI} api */
export default function register(api) {
  if (!api.ai || !api.combat || !api.protocol) {
    api.log('npc/aggressive: ai/combat/protocol missing; skipping');
    return () => {};
  }
  if (!api.monsters) {
    api.log('npc/aggressive: api.monsters missing; skipping');
    return () => {};
  }

  const FALLBACK = {
    name: 'a monster', body: 0x0011, hue: 0, hp: 50, str: 30, notoriety: 5,
    aggroRange: 6, attackInterval: 2000,
  };
  const cfgFor = (kind) => api.monsters.get(kind) ?? FALLBACK;

  api.ai.registerBehavior({
    name: 'aggressive',
    initState() {
      return {
        targetSerial: 0,
        nextAttackAt: 0,
        nextStepAt: 0,
        nextCastAt: 0,
        home: null,
        kind: null,
        fleeUntil: 0,
        route: null,
      };
    },
    tick(ctx, mob, state) {
      const cfg = cfgFor(state.kind ?? mob.kind);
      const now = ctx.now;
      const target = focus(api, ctx, mob, state, cfg, 6, true);
      if (formation(api, ctx, mob, state, target, 'close')?.moved || !target) return;

      // Flee in short bursts. Extending the same window on every tick made
      // wounded creatures run forever, even after the attacker had left.
      const threshold = Math.max(0, 0.2 - (cfg.bravery ?? 0) * 0.05);
      if (
        mob.hpMax < 500 &&
        mob.hp <= mob.hpMax * threshold &&
        (!state.fleeUntil || now >= state.fleeUntil + 10000)
      ) {
        state.fleeUntil = mob._fleeingUntil = now + 3000;
      }
      if (now < (state.fleeUntil ?? 0)) {
        retreat(api, ctx, mob, state, target);
        return;
      }

      const dx = target.x - mob.x;
      const dy = target.y - mob.y;
      const dist = Math.max(Math.abs(dx), Math.abs(dy));

      // Spellcaster branch: if the mob has a spell list, prefer ranged casts
      // once we're in sight but out of melee reach. Keeps us from closing
      // into melee for free damage and gives the player time to respond to
      // visible cast animations. Mana is regenerated by regen.js.
      if (cfg.spells && cfg.spells.length > 0 && dist >= 2 && dist <= (cfg.spellRange ?? 10)) {
        if (now >= (state.nextCastAt ?? 0)) {
          const spell = pickSpell(cfg.spells, mob);
          if (spell) {
            face(ctx, mob, target);
            castAtTarget(api, mob, target, spell);
            state.nextCastAt = now + (cfg.castInterval ?? 2500);
            return;
          }
        }
      }

      if (!inReach(mob, target)) {
        approach(api, ctx, mob, state, target);
        return;
      }
      if (now < (state.nextAttackAt ?? 0)) return;
      state.nextAttackAt = now + (cfg.attackInterval ?? 2000);
      face(ctx, mob, target);
      api.combat.animate(ctx.world, mob, isHumanoid(mob) ? 0x09 : 0x04);
      // Use the shared swing formulas so monsters and players play by the
      // same rules. A monster's `weaponSkill` is a hint that effectiveSkill
      // falls back to when the mobile has no skills dict.
      if (
        api.combat.rollHit
          ? !api.combat.rollHit(ctx.world, mob, target)
          : api.combat.hitChance && Math.random() >= api.combat.hitChance(mob, target)
      )
        return;
      const dmg = meleeDamage(api, mob, target, cfg);
      // The server's damage hook owns death and corpse creation.
      const dealt = api.combat.damage(ctx.world, target, dmg, mob);
      if (target.ghost || target.hp <= 0) state.targetSerial = 0;
      else if (dealt !== 0) api.combat.animate(ctx.world, target, 0x14, { frameCount: 5 });
    },
  });

  api.commands.register({
    name: 'spawnmob',
    access: 'Admin',
    help: '[spawnmob <kind> — direct mobile spawn; use [mobs for the visual catalogue.',
    run(ctx, args) {
      const kinds = api.monsters.kinds();
      if (!args[0]) {
        ctx.state.sendSystemMessage('Choose a creature in the visual [mobs catalogue, or use [spawnmob <kind>.');
        return;
      }
      const kind = args[0].trim().toLowerCase();
      if (!api.monsters.get(kind)) {
        ctx.state.sendSystemMessage(`Unknown kind. Try: ${kinds.join(', ')}.`);
        return;
      }
      const mob = spawnAggressive(api, ctx.world, kind, {
        x: ctx.sender.x, y: ctx.sender.y, z: ctx.sender.z, map: ctx.sender.map,
      });
      if (mob) ctx.state.sendSystemMessage(`Spawned ${api.monsters.get(kind).name} (0x${mob.serial.toString(16)}).`);
    },
  });

  if (api.spawner && api.ctx) {
    api.ctx.spawnFactory = (world, kind, pos) => {
      // XML can name a non-shop NPC. Use the existing townsfolk factory,
      // retaining the concrete class for dialog and quest lookups.
      if (pos?.spawnAs === 'npc') {
        const npc = api.npcs?.get?.(kind);
        if (!npc || !api.vendors?.spawnAt) return null;
        const mob = api.vendors.spawnAt(kind, { ...pos, name: npc.name, title: npc.title ?? '' });
        if (mob) {
          mob.kind = mob.definitionId = npc.definitionId;
          mob.servuoClass = npc.servuoClass;
        }
        return mob;
      }
      // A few service NPCs (e.g. healers) also have hostile namesakes.
      if (pos?.spawnAs !== 'vendor' && api.monsters.get(kind)) {
        return spawnAggressive(api, world, kind, pos);
      }
      // Vendor fallback — ServUO XmlSpawner files (`Spawns/trammel.xml`
      // et al.) declare banker / blacksmith / tailor / etc. as the
      // spawn kind. Those aren't monsters; they live in vendor.js
      // VENDOR_KINDS. Route them to `api.vendors.spawnAt` so the bank
      // gets its banker even though the spawner was registered with a
      // non-monster kind. The resulting mob keeps `spawnerId` stamped
      // by the spawner so respawn after death works the same way.
      if (api.vendors?.hasKind?.(kind)) {
        try { return api.vendors.spawnAt(kind, pos); }
        catch (e) { api.log?.(`[spawnFactory] vendor ${kind} threw: ${e.message}`); return null; }
      }
      return null;
    };
  }

  // Reattach `aggressive` AI to every saved-and-restored monster. The
  // behavior binding lives ONLY in the in-memory `ai.bindings` Map —
  // persistence.js round-trips the mob's `kind` field but not the AI
  // binding itself, so a server restart leaves every wild creature
  // standing dumbly. Walk world.mobiles, find anyone with a known
  // monster `kind` that isn't a player, and re-attach. Mirrors the
  // identical pass in npcs/vendor.js (line 1127).
  //
  // Backfill: legacy saves predating the `mob.kind` stamp (PHASE HQ)
  // landed on disk WITHOUT the field. A simple name → kind reverse
  // index lets us recover the binding so old orcs/wolves/lichs aren't
  // permanently inert. Build the index once, look up by exact name —
  // skip ambiguous templates that share a name (rare, mostly bosses).
  const kindByName = new Map();
  for (const k of api.monsters.kinds?.() ?? []) {
    const cfg = api.monsters.get(k);
    if (!cfg?.name) continue;
    if (kindByName.has(cfg.name)) {
      kindByName.set(cfg.name, null);     // mark ambiguous
    } else {
      kindByName.set(cfg.name, k);
    }
  }
  let reattached = 0;
  let backfilled = 0;
  for (const mob of allMobiles(api)) {
    if (mob.isPlayer || mob.client) continue;
    if (mob.vendorKind) continue;          // vendors handle themselves
    if (api.ai?.bindings?.has?.(mob.serial)) continue;
    let kind = mob.kind;
    if (!kind && mob.name) {
      const guess = kindByName.get(mob.name);
      if (guess && api.monsters.get(guess)) {
        kind = guess;
        mob.kind = kind;                   // stamp so next save round-trips it
        backfilled++;
      }
    }
    if (!kind) continue;
    const cfg = api.monsters.get(kind);
    if (!cfg) continue;
    stampStealable(mob);
    // Persisted `mob.aiBehavior` wins (set by spawnAggressive). Saves
    // predating the field fall back to the cfg.ai dispatch table just
    // like a fresh spawn. Unknown behavior name → generic aggressive.
    const desiredAi = desiredAiForMob(mob, cfg);
    const aiBehavior = api.ai?.behaviors?.has?.(desiredAi) ? desiredAi : 'aggressive';
    // Preserve the intended behavior even if its module is registered later
    // in this same script-load pass. A deferred reconciliation below swaps
    // the temporary aggressive binding once all AI modules are available.
    mob.aiBehavior = desiredAi;
    try {
      api.ai.attach(mob, aiBehavior, freshAiState(mob, kind));
      reattached++;
    } catch (e) { console.error('[aggressive] reattach AI threw:', e); }
  }
  if (reattached > 0) {
    api.log?.(`npcs/aggressive: reattached AI to ${reattached} restored monster(s)${backfilled ? ` (${backfilled} backfilled by name)` : ''}`);
  }

  // Script initialization is synchronous after the imports finish. Wait
  // one turn for later AI handlers, and coalesce reloads in the same turn.
  let pending = false;
  const scheduleReconcile = () => {
    if (pending || !api.lifecycle?.setTimeout) return;
    pending = true;
    api.lifecycle.setTimeout(() => {
      pending = false;
      reconcileAiBindings(api);
    }, 0);
  };
  scheduleReconcile();
  api.lifecycle?.event?.('scripts:reloaded', scheduleReconcile);

  return () => {
    api.ai.unregisterBehavior('aggressive');
    api.commands.unregister?.('spawnmob');
    if (api.ctx && api.ctx.spawnFactory) api.ctx.spawnFactory = null;
  };
}

/**
 * Create an aggressive mobile with loot/gold/behavior attached and broadcast
 * it to nearby players. Shared by `[spawnmob` and the global spawner.
 */
function spawnAggressive(api, world, kind, pos) {
  const cfg = api.monsters.get(kind);
  if (!cfg) return null;
  // Roll a personal name when there's a matching pool. Three buckets:
  //   - monster-archetype pool (daemon, lich, savage, etc.) per
  //     MONSTER_NAME_POOLS — overrides cfg.name when present.
  //   - humanoid body (400/401/605/606/666/667) without an archetype pool
  //     → pull from the per-race human pool ("Aldwin", "Brigitte").
  //   - everything else (rats, dragons, named bosses) keeps cfg.name.
  // pos.name (when provided by a caller) always wins — that's how
  // regional-npcs + boss-spawners pin canon characters in place.
  let displayName = pos?.name ?? null;
  if (!displayName) {
    const poolKey = MONSTER_NAME_POOLS[kind];
    if (poolKey) displayName = api.names?.pickMonster?.(poolKey);
    if (!displayName && HUMANOID_BODIES.has(cfg.body | 0)) {
      displayName = api.names?.pickForMob?.({ body: cfg.body });
    }
  }

  if (!displayName) displayName = cfg.name;
  const mob = createMobile(api, world, {
    definitionId: cfg.definitionId ?? kind,
    name: displayName, bodyId: cfg.bodyId ?? cfg.body, hue: cfg.hue ?? 0,
    x: pos.x, y: pos.y, z: pos.z, map: pos.map,
    notoriety: cfg.notoriety,
    hp: cfg.hp, hpMax: cfg.hp,
    str: cfg.str,
    // `weaponSkill` is consumed by combat-formulas.effectiveWeaponSkill as a
    // fallback for mobiles without a `skills` dict. Roughly a third of str
    // matches the "untrained but big" feel — wolves brawl, dragons swing.
    weaponSkill: cfg.weaponSkill ?? Math.min(100, Math.floor((cfg.str ?? 30) * 0.7)),
    armor: cfg.armor ?? Math.floor((cfg.str ?? 30) / 10),
    // Spellcasters need mana + int so regen.js can refill their mana pool
    // between casts. Non-casters leave these undefined (regen short-circuits
    // when manaMax is missing).
    int: cfg.int,
    mana: cfg.mana ?? cfg.manaMax,
    manaMax: cfg.manaMax,
    tameable: !!cfg.tameable,
    tameMinSkill: cfg.tameMinSkill,
    tameMaxSkill: cfg.tameMaxSkill,
    controlSlots: cfg.controlSlots ?? 1,
  });
  // Stamp `kind` so persistence MOBILE_EXT_KEYS round-trips it; without
  // this the AI reattach pass at script-load can't tell what behavior
  // each restored mob should run, and every wild creature stands inert.
  mob.definitionId = cfg.definitionId ?? kind;
  mob.kind = mob.definitionId;
  mob.homeX = pos.x; mob.homeY = pos.y;
  const [goldLo, goldHi] = cfg.gold ?? [0, 0];
  mob.gold = goldLo + Math.floor(Math.random() * Math.max(1, goldHi - goldLo + 1));
  // Named loot table (resolved by corpse.dropLoot via the loot registry).
  // Wave 9: bosses + champions chain a rare-drop table for artifact /
  // high-budget magic-item drops. Identification heuristic:
  //   - cfg.specialAbilities present (extracted boss flag), or
  //   - cfg.loot === 'boss-hoard' / 'champion-hoard' (authored bosses), or
  //   - cfg.rare === true (manual override on a regular monster).
  // The runtime accepts mob.lootTable as `string` OR `string[]`.
  let lootTables = cfg.loot ?? null;
  const isBoss = !!cfg.specialAbilities || cfg.loot === 'boss-hoard' || cfg.rare === true;
  const isChampion = cfg.loot === 'champion-hoard';
  if (isBoss || isChampion) {
    const base = Array.isArray(lootTables) ? [...lootTables] : (lootTables ? [lootTables] : []);
    const rare = isChampion ? 'champion-rare-drop' : 'boss-rare-drop';
    if (!base.includes(rare)) base.push(rare);
    lootTables = base;
  }
  mob.lootTable = lootTables;
  // ServUO `BaseCreature.AIType` dispatches to one of ~14 specialized
  // BaseAI subclasses (MageAI / NecromancerAI / ArcherAI / NinjaAI /
  // ThiefAI / BerserkerAI / AnimalAI / OrcScoutAI / …). Our equivalent
  // is a `cfg.ai` string on each monsters.json template — 284 entries
  // declare it but the previous code always attached the generic
  // `aggressive` behavior, so liches / mystics / archers / ronin all
  // ran the melee-only loop (with the small `cfg.spells` branch
  // partially compensating for casters). Honour `cfg.ai` when the
  // matching behavior is registered; fall back to `aggressive` for
  // anything unknown so a stray `ai: "noodle"` typo doesn't make the
  // mob inert. The behavior name is stamped on `mob.aiBehavior` so
  // re-attach after restart picks the right one (handled below).
  const desiredAi = configuredAiBehavior(cfg);
  const aiBehavior = api.ai?.behaviors?.has?.(desiredAi) ? desiredAi : 'aggressive';
  mob.aiBehavior = desiredAi;
  // Keep the shared timers explicit for lightweight script hosts.
  api.ai.attach(mob, aiBehavior, freshAiState(mob, kind));
  // PHASE CY: per-spawn paragon roll. ServUO's BaseCreature flags ~5%
  // of natural spawns as paragon; they get ×4 HP, ×2 damage, an
  // orange hue, and "a paragon ..." prefix on their name. Plus a
  // beefier loot drop (handled by the corpse.dropLoot multiplier when
  // `mob.paragon` is set).
  if (api.systems?.paragons?.maybeParagon) {
    api.systems.paragons.maybeParagon(mob, cfg);
  }
  stampStealable(mob);
  // Dress humanoids. Templates in monsters.json don't ship outfits so
  // brigands / evil-mages / ronin / chaos-dragoons spawned NAKED
  // through every spawner path (xmlload, classic dungeons, spawner
  // ticks at end of [createworld). Pick a preset by kind/cfg
  // heuristic and apply via the existing clothing-presets helper.
  // Templates may explicitly opt out by setting `outfit: 'none'`.
  if (cfg.outfit !== 'none') {
    const preset = cfg.outfit ?? pickHumanoidPreset(kind, cfg);
    if (preset && typeof preset === 'string') {
      const def = OUTFIT_TABLE?.[preset];
      if (def) {
        try { applyOutfit(api, world, mob, def); }
        catch (e) { api.log?.(`[spawnAggressive] outfit ${preset} failed: ${e.message}`); }
      }
    }
  }
  // Most spawns on a large shard have no observers. Skip the inventory
  // lookup and both packet builders for them, encode just once otherwise.
  const observers = [...nearbyClients(api, mob)];
  if (!observers.length) return mob;
  const equipment = [];
  for (const it of equipped(api, mob)) {
    equipment.push({
      serial: it.serial, itemId: it.itemId, layer: it.layer, hue: it.hue ?? 0,
    });
  }
  const incoming = api.protocol.mobileIncoming({
    serial: mob.serial, body: mob.body, x: mob.x, y: mob.y, z: mob.z,
    direction: mob.direction, hue: mob.hue, flags: mob.flags,
    notoriety: mob.notoriety, equipment,
  });
  // 0xA1 healthUpdate seeds m.hp / m.hpMax on the client. Without it
  // health-lines-manager.draw() short-circuits per-mob (`if (typeof
  // m.hp !== 'number')`) and the overhead HP bar never appears. 0x78 mobileIncoming
  // doesn't carry HP fields, so we have to send a separate 0xA1.
  const healthPkt = api.protocol.healthUpdate?.({
    serial: mob.serial,
    current: mob.hp ?? mob.hpMax ?? 1,
    max: mob.hpMax ?? mob.hp ?? 1,
  });
  // BUGFIX #67 (PHASE CY): visibility-gate. spawnAggressive runs on
  // EVERY natural spawner tick — ~10 per minute on a populated shard.
  // The previous global loop was probably the worst single source of
  // wasted bandwidth; a 50-player shard with one spawn meant 50
  // mobileIncoming packets all but one of them dropped on the
  // visibility-cull on the receiving side. Filter at the source.
  for (const other of observers) {
    other.client.send(incoming);
    if (healthPkt) other.client.send(healthPkt);
  }
  return mob;
}

/**
 * Pick a spell from the mob's spell list that we can currently afford.
 * Weighted random across affordable entries; returns null if none fit the
 * current mana pool so the caller falls back to melee.
 */
function pickSpell(spells, mob) {
  const mana = mob.mana ?? 0;
  const affordable = spells.filter((s) => (s.mana ?? 0) <= mana);
  if (affordable.length === 0) return null;
  // Equal weights for now — if we want dragon to favor Fireball over
  // Magic Arrow later, add `weight:` per spell.
  return affordable[Math.floor(Math.random() * affordable.length)];
}

/**
 * Emit a ranged spell attack: cast anim on the caster, moving projectile
 * effect from caster→target, sound, and damage through combat.damage so
 * the target's own status bar refreshes identically to any other hit.
 */
function castAtTarget(api, mob, target, spell) {
  mob.mana = Math.max(0, (mob.mana ?? 0) - (spell.mana ?? 0));
  api.combat.animate(api.world, mob, spell.castAnim ?? (isHumanoid(mob) ? 0x10 : 12));
  const fx = api.protocol.huedEffect({
    kind: api.protocol.EffectKind?.Moving ?? 0,
    from: mob.serial,
    to: target.serial,
    itemId: spell.graphicId ?? 0x36e4,
    fromX: mob.x,
    fromY: mob.y,
    fromZ: mob.z,
    toX: target.x,
    toY: target.y,
    toZ: target.z,
    speed: spell.fxSpeed ?? 7,
    duration: 0,
    fixedDirection: 1,
    explodes: spell.explodes ?? 0,
    hue: spell.hue ?? 0,
    renderMode: 0,
  });
  sendToClientsNear(api, mob, fx);
  if (spell.soundId != null) {
    const pkt = api.protocol.playSound({ soundId: spell.soundId, x: target.x, y: target.y, z: target.z });
    sendToClientsNear(api, target, pkt);
  }
  const [lo, hi] = spell.damage ?? [6, 12];
  const dmg = lo + Math.floor(Math.random() * Math.max(1, hi - lo + 1));
  const dealt = api.combat.damage(api.world, target, dmg, mob);
  if (dealt !== 0 && !target.ghost && target.hp > 0) {
    api.combat.animate(api.world, target, 0x14, { frameCount: 5 });
  }
}
