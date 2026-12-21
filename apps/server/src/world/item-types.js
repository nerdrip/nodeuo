// Item-type resolver — bridges stable ServUO definition ids (BlackPearl,
// RefreshPotion, IronIngot, …) to concrete art ids (UO graphic ids).
//
// Source data: `apps/scripts/src/data/config/item-types.json`, produced by
// `packages/extractor/servuo-item-types.js`. Multi indices and invisible
// roots are kept separate from inventory sprites. State-specific lookups
// must not mutate the cached definition or replace an authored override.
//
// Resolution chain in `resolve()`:
//   1. Direct hit on the loaded JSON map (case-sensitive, ServUO-style).
//   2. Case-insensitive fallback for tooling that lower-cased names.
//   3. Caller's optional template registry — for hand-authored items.
//   4. Heuristic split: "RefreshPotion" → "Refresh" + "Potion" — try
//      the suffix as a base type (potion → 0xF0E generic graphic).
//
// Returns `null` when nothing matches; callers decide whether to skip
// the entry or substitute a sentinel graphic.

import { lazyCatalog } from './content-catalog.js';
import { beverageArtId } from '../../../scripts/src/_beverage-art.js';

// The native template remains addressable while a local edit is active.
// Restoring the default can then refresh saved copies by stable identity.
const authored = new Map();
const nativeTemplates = new Map();
export function setAuthoredType(key, row, native) {
  if (native) nativeTemplates.set(key, native);
  else nativeTemplates.delete(key);
  if (row?.studioDefinition) authored.set(key, { ...row, name:row.label ?? row.definitionId });
  else authored.delete(key);
}
export function clearAuthoredTypes() { authored.clear(); nativeTemplates.clear(); }

export function defaultItemType(id, script) {
  const key = String(id).toLowerCase();
  const template = nativeTemplates.get(key);
  if (template) return template;
  if (script) return script;
  const types = load();
  return types[id] ?? types[_ciIndex[key]];
}

export { studioEquipLayer } from '../../../scripts/src/_item-types.js';

let _ciIndex = null;        // case-insensitive lookup

const load = lazyCatalog('config/item-types.json', () => ({}), raw => {
  const types = Object.create(null);
  _ciIndex = Object.create(null);
  for (const [key, value] of Object.entries(raw)) {
    if (!value || typeof value !== 'object') continue;
    const definitionId = String(value.definitionId ?? value.id ?? key);
    const artId = Number(value.artId ?? value.itemId);
    if (!Number.isInteger(artId) || artId < 0 || artId > 0xFFFF) continue;
    types[key] = {
      ...value,
      definitionId,
      id: definitionId,
      artId,
      // Runtime-only backwards-compatible wire graphic alias.
      itemId: artId,
      name: value.name ?? definitionId,
      hue: Number(value.hue ?? 0) | 0,
    };
    _ciIndex[key.toLowerCase()] = key;
  }
  return types;
});

// Last-ditch fallback graphics for common base types — when neither the
// JSON nor the template registry recovers an itemId, the suffix of the
// type name often hints at category. These keep the spawn pipeline
// from outright failing on rare ServUO subclasses.
const SUFFIX_FALLBACK = [
  ['Potion',     0xF0E],   // generic potion bottle
  ['Scroll',     0x1F4D],  // scroll graphic
  ['Bandage',    0x0E21],
  ['Bag',        0x0E76],
  ['Chest',      0x0E40],
  ['Ingot',      0x1BF2],
  ['Log',        0x1BDD],
  ['Hide',       0x1078],
  ['Cloth',      0x1766],
  ['Sword',      0x13B6],
  ['Bow',        0x13B2],
  ['Crossbow',   0x0F4F],
  ['Dagger',     0x0F51],
  ['Axe',        0x0F49],
  ['Mace',       0x0FB4],
  ['Shield',     0x1B72],
  ['Helm',       0x140E],
  ['Robe',       0x1F03],
];

function withAppearance(row, opts) {
  const art = row.servuoArt;
  if (opts.content != null || opts.quantity != null) {
    const id = beverageArtId(row.definitionId, opts.content, opts.quantity, opts.currentId);
    if (id !== undefined) {
      // A disposable bottle is gone when the last serving is consumed.
      if (id === 0) return null;
      const brand = row.definitionId === 'SmugglersLiquor' && Object.keys(art?.hues ?? {})
        .find(label=>label.replaceAll(' ','').toLowerCase()===String(opts.content).replaceAll(' ','').toLowerCase());
      return {...row, artId:id, itemId:id, hue:brand ? art.hues[brand] : row.hue};
    }
  }
  if (opts.variant != null && art?.variants && Object.hasOwn(art.variants, opts.variant)) {
    const id = art.variants[opts.variant];
    if (art.kind === 'multi') return {...row,multiId:id};
    if (art.kind === 'variant') {
      const selected = {...row, artId:id, itemId:id, hue:art.hues?.[opts.variant] ?? row.hue};
      if (row.equipLayer && id !== row.artId) {
        // A different wand uses its own tile animation and natural gumps.
        for (const key of ['paperdollGumpId','paperdollMaleGumpId','paperdollFemaleGumpId']) delete selected[key];
      }
      return selected;
    }
  }
  return row;
}

/**
 * Resolve a ServUO type name to an unambiguous definition. `itemId` is kept
 * as a compatibility alias of `artId` for callers that build UO packets.
 *
 * @param {string} typeName        ServUO class name (e.g. "BlackPearl")
 * @param {Object} [opts]
 * @param {string|number} [opts.content] Drink name or beverage enum.
 * @param {number} [opts.quantity] Servings remaining.
 * @param {number} [opts.currentId] Preserve a valid vessel orientation.
 * @param {string} [opts.variant] Named ServUO state, facing or design.
 * @param {(name:string)=>any} [opts.templateLookup]  optional fallback that
 *   takes a type name and returns `{ itemId }`-shaped row from the
 *   server's hand-authored template registry.
 * @returns {{definitionId:string, id:string, artId:number, itemId:number, name:string, hue:number, script?:string|null, base?:string} | null}
 */
export function resolveItemType(typeName, opts = {}) {
  if (!typeName) return null;
  const override = authored.get(String(typeName).toLowerCase());
  if (override) return override.servuoArt ? withAppearance(override,opts) : override;
  const map = load();
  if (map[typeName]) return withAppearance(map[typeName],opts);
  const ci = _ciIndex[String(typeName).toLowerCase()];
  if (ci) return withAppearance(map[ci],opts);
  // Optional template lookup (script-side authored items).
  const t = opts.templateLookup?.(typeName);
  const templateArtId = t?.artId ?? t?.itemId;
  if (t && Number.isFinite(templateArtId)) {
    const definitionId = String(t.definitionId ?? t.id ?? t.name ?? typeName);
    return {
      definitionId, id: definitionId,
      artId: templateArtId, itemId: templateArtId,
      name: t.label ?? t.name ?? definitionId,
      hue: t.hue ?? 0, script: t.script ?? null,
    };
  }
  // Suffix heuristic — the type name often ends with the base type.
  for (const [suffix, graphic] of SUFFIX_FALLBACK) {
    if (typeName.endsWith(suffix)) {
      return {
        definitionId: String(typeName), id: String(typeName),
        artId: graphic, itemId: graphic, name: String(typeName), hue: 0,
        script: null, _fromSuffix: suffix,
      };
    }
  }
  return null;
}

export function allItemTypes() { return load(); }

/** Diagnostic — list type names that resolve. */
export function knownItemTypeCount() { return Object.keys(load()).length; }
