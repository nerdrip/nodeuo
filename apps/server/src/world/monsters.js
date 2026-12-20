// Monster template registry.
//
// Analogous to ItemTemplate but for mobiles. Scripts declare creature types
// by plain data (the JSON under apps/scripts/src/data/config/monsters.json), then
// `npcs/aggressive.js` looks up by definitionId when `[spawnmob` or the global
// spawn factory fires.
//
// Fields mirror ServUO's BaseCreature props (body, hue, hits, stats,
// behavior tuning) without the class hierarchy.

import { MobileRegistry } from './mobile-registry.js';

/**
 * @typedef {Object} MonsterTemplate
 * @property {string} definitionId         stable gameplay key (e.g. 'orc')
 * @property {string} name                 display name
 * @property {number} bodyId               animation body id (presentation only)
 * @property {number} [hue]
 * @property {number} hp
 * @property {number} str
 * @property {number} [dex]
 * @property {number} [int]
 * @property {number} notoriety            1=innocent, 5=enemy, 6=murderer
 * @property {number} [aggroRange]
 * @property {number} [attackInterval]
 * @property {[number, number]} [gold]     gold pile min..max
 * @property {string} [loot]               loot table name
 * @property {string} [behavior]           AI behavior to attach (default 'aggressive')
 */

const casterBehaviors = new Set([
  'mage', 'necro', 'necromage', 'mystic', 'spellweaving', 'spellbinder', 'samurai', 'paladin',
]);

export class MonsterRegistry extends MobileRegistry {
  constructor() {
    super();
    /** @type {Map<string, MonsterTemplate>} */
    this.aliases = new Map();
    /** @type {Map<string, Set<string>>} */
    this.aliasesByKind = new Map();
  }

  /** @param {MonsterTemplate} tmpl */
  register(tmpl) {
    const definitionId = String(tmpl?.definitionId ?? tmpl?.kind ?? '').trim();
    if (!definitionId) throw new Error('monster template needs definitionId');
    const bodyId = Number(tmpl?.bodyId ?? tmpl?.body);
    if (!Number.isInteger(bodyId) || bodyId < 0 || bodyId > 0xFFFF) {
      throw new Error(`monster ${definitionId} missing valid bodyId`);
    }
    // ServUO extraction sources use all of `Tamable`, `MinTameSkill`
    // and older NodeUO's authored `tameable/tameMinSkill` spellings.
    // Normalize once at the registry boundary so taming, paragons,
    // admin filters and spawn factories cannot disagree.
    const normalized = {
      ...tmpl,
      definitionId,
      kind: definitionId, // compatibility alias for existing commands / AI
      bodyId,
      body: bodyId,       // UO wire/rendering alias; never a registry key
      script: tmpl.script ?? tmpl.behavior ?? tmpl.ai ?? 'aggressive',
    };
    normalized.tameable = !!(tmpl.tameable ?? tmpl.tamable);
    // ServUO AI_Use stewards wait for interaction, never hunt visitors.
    if (tmpl.ai === 'use' && tmpl.servuoClass === 'Steward') {
      normalized.ai = normalized.behavior = 'idle';
      if (!tmpl.script) normalized.script = 'idle';
    }
    // Imported casters often define only intelligence. Let them start with
    // their own pool, preserving authored partial or deliberately empty mana.
    if (casterBehaviors.has(tmpl.ai ?? tmpl.behavior)) {
      const max = Number(tmpl.manaMax ?? tmpl.mana ?? tmpl.int ?? 50);
      normalized.manaMax = Number.isFinite(max) ? Math.min(65535, Math.max(0, Math.trunc(max))) : 50;
      const current = Number(tmpl.mana ?? normalized.manaMax);
      normalized.mana = Number.isFinite(current) ? Math.min(normalized.manaMax, Math.max(0, current)) : 0;
    }
    normalized.tamable = normalized.tameable; // compatibility for old scripts
    const rawMin = tmpl.tameMinSkill ?? tmpl.tameSkill ?? tmpl.minTameSkill;
    if (rawMin != null) {
      const n = Number(rawMin) || 0;
      normalized.tameMinSkill = n > 120 ? n / 10 : n;
      const rawMax = tmpl.tameMaxSkill;
      if (rawMax != null) {
        const m = Number(rawMax) || 0;
        normalized.tameMaxSkill = m > 120 ? m / 10 : m;
      } else {
        // Linear chance model: ordinary creatures reach certainty around
        // GM skill; end-game creatures remain challenging near 120.
        normalized.tameMaxSkill = Math.max(100, normalized.tameMinSkill + 20);
      }
    }
    this.unregister(normalized.definitionId);
    this.templates.set(normalized.definitionId, normalized);
    // The extractor also records inheritance in servuoClasses. A parent
    // class is not an alias: CasinoCashier must never claim "Banker".
    const aliases = new Set([
      normalized.servuoClass,
      ...(Array.isArray(normalized.servuoClasses)
        ? normalized.servuoClasses.filter((name) => name !== normalized.servuoBaseClass)
        : []),
    ].filter(Boolean));
    for (const alias of aliases) {
      this.aliases.set(String(alias), normalized);
      this.aliases.set(String(alias).toLowerCase(), normalized);
    }
    this.aliasesByKind.set(normalized.definitionId, aliases);
  }

  unregister(kind) {
    const aliases = this.aliasesByKind.get(kind);
    if (aliases) {
      for (const alias of aliases) {
        for (const key of [String(alias), String(alias).toLowerCase()]) {
          if (this.aliases.get(key)?.definitionId === kind) this.aliases.delete(key);
        }
      }
      this.aliasesByKind.delete(kind);
    }
    this.templates.delete(kind);
  }

  getDefault(kind) {
    const key = String(kind ?? '');
    const lower = key.toLowerCase();
    return this.templates.get(key) ?? this.templates.get(lower) ?? this.aliases.get(key) ?? this.aliases.get(lower);
  }

}
