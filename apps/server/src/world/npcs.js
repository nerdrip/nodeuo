// NPC template registry.
//
// Sibling of MonsterRegistry but for non-hostile, scripted townsfolk —
// vendors, guards, quest-givers, ambient NPCs. Mirrors how ServUO splits
// `BaseCreature` (monsters.json) from `BaseVendor`/`BaseHumanoid`
// (npcs.json).
//
// Behaviour for an NPC kind is wired by scripts (apps/scripts/src/npcs/),
// which read this registry to find spawn-time defaults: body, hue, name,
// title, etc. The raw data lives in `apps/scripts/src/data/config/npcs.json`.

/**
 * @typedef {Object} NpcTemplate
 * @property {string} definitionId         stable gameplay key (e.g. 'town-crier')
 * @property {string} name                 display name (or first name)
 * @property {string} [title]              shown after name on overhead/paperdoll
 * @property {number} bodyId               0x190 male / 0x191 female / animal id
 * @property {number} [hue]
 * @property {number} [hp]                 default 50
 * @property {number} [str]
 * @property {number} [dex]
 * @property {number} [int]
 * @property {number} [notoriety]          default 1 (Innocent)
 * @property {string} [vocation]           'crier' | 'guard' | 'beggar' | 'merchant' | …
 * @property {string} [behavior]           AI behaviour name (default: 'wander' or 'idle')
 * @property {Array<{itemId:number, layer:number, hue?:number}>} [outfit]  starter equipment
 * @property {{ table?: string, gold?: [number, number] }} [drops]         on death
 */

// XmlSpawner uses both PascalCase class names and lower-case compact
// spellings. Do not index inherited classes (Minter inherits Banker).
const compact = key => String(key ?? '').replace(/[-_]/g, '').toLowerCase();
const aliases = npc => new Set([npc.definitionId, npc.servuoClass].filter(Boolean).map(compact));

export class NpcRegistry {
  constructor() {
    /** @type {Map<string, NpcTemplate>} */
    this.templates = new Map();
    this.aliases = new Map();
  }

  /** @param {NpcTemplate} tmpl */
  register(tmpl) {
    const definitionId = String(tmpl?.definitionId ?? tmpl?.kind ?? '').trim();
    if (!definitionId) throw new Error('npc template needs definitionId');
    const bodyId = Number(tmpl?.bodyId ?? tmpl?.body);
    if (!Number.isInteger(bodyId) || bodyId < 0 || bodyId > 0xFFFF) {
      throw new Error(`npc ${definitionId} missing valid bodyId`);
    }
    this.unregister(definitionId);
    const npc = {
      ...tmpl,
      definitionId,
      kind: definitionId, // compatibility alias; body art never selects behavior
      bodyId,
      body: bodyId,
      script: tmpl.script ?? tmpl.behavior ?? tmpl.ai ?? 'idle',
    };
    this.templates.set(definitionId, npc);
    for (const alias of aliases(npc)) {
      const candidates = this.aliases.get(alias) ?? new Set();
      candidates.add(npc);
      this.aliases.set(alias, candidates);
    }
  }

  unregister(kind) {
    const npc = this.templates.get(kind);
    if (!npc) return;
    for (const alias of aliases(npc)) {
      const candidates = this.aliases.get(alias);
      candidates.delete(npc);
      if (!candidates.size) this.aliases.delete(alias);
    }
    this.templates.delete(kind);
  }

  get(kind) {
    const exact = this.templates.get(kind) ?? this.templates.get(String(kind ?? '').toLowerCase());
    if (exact) return exact;
    const candidates = this.aliases.get(compact(kind));
    if (candidates?.size === 1) return candidates.values().next().value;
  }
  kinds() { return [...this.templates.keys()].sort(); }

  variants(bodyId) {
    const id = Number(bodyId);
    return [...this.templates.values()].filter((template) => template.bodyId === id);
  }
}
