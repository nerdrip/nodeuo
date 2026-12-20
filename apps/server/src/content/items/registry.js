// Item catalogue registry — kept separate from the loader to avoid a
// circular dependency with `./index.js`.
//
// Canonical identity model:
//   definitionId  stable gameplay/content identity (string)
//   artId          UO static-art graphic sent to the client (number)
//   serial         runtime instance identity (allocated by World)
//
// Legacy content used numeric `id` as the graphic and optional `tagId` as
// the real identity. registerItem() normalises both formats, so old scripts
// keep working while new definitions cannot confuse identity with artwork.

/** Latest definition per stable gameplay identity. */
const byDefinition = new Map();
// Keep only the latest script registration behind each active Studio edit.
// Both loaders must receive their own object for identity-checked disposal.
const underStudio = new Map();
/** Optional legacy/content aliases. */
const byTag = new Map();
/** Every distinct gameplay definition sharing an art id. */
const byArtAll = new Map();

function slug(value) {
  return String(value ?? '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function artIdOf(def) {
  const value = def?.artId ?? def?.itemId ?? (typeof def?.id === 'number' ? def.id : undefined);
  const artId = Number(value);
  if (!Number.isInteger(artId) || artId < 0 || artId > 0xFFFF) {
    throw new Error(`item definition ${def?.definitionId ?? def?.tagId ?? def?.id ?? def?.name ?? '<unknown>'} missing valid artId`);
  }
  return artId;
}

function definitionIdOf(def, artId) {
  const explicit = def?.definitionId
    ?? (typeof def?.id === 'string' ? def.id : null)
    ?? def?.tagId
    ?? def?.servuoClass;
  if (explicit != null && String(explicit).trim()) return String(explicit).trim();
  const label = slug(def?.name ?? def?.title ?? def?.label);
  return label ? `${label}@${artId.toString(16)}` : `art:${artId.toString(16)}`;
}

/**
 * Register either a canonical `{ definitionId, artId, name, hue, script }`
 * row or a legacy `{ id:<art>, tagId, name }` row. Returns the normalised
 * definition so loaders and tests can inspect the unambiguous shape.
 */
export function registerItem(def) {
  if (!def || typeof def !== 'object') throw new Error('item definition must be an object');
  const artId = artIdOf(def);
  const definitionId = definitionIdOf(def, artId);
  const normalized = {
    ...def,
    id: definitionId,
    definitionId,
    artId,
    script: def.script ?? null,
    // itemId remains a read-only-by-convention compatibility alias for code
    // that deals with the UO wire graphic. New content should use artId.
    itemId: artId,
  };

  const previous = byDefinition.get(definitionId);
  if (previous?.studioDefinition && !normalized.studioDefinition) {
    // data.js may load before items/definitions/*. Keep the authored data
    // visible and take executable hooks only from the current native script.
    syncHooks(previous, underStudio.get(definitionId), normalized);
    underStudio.set(definitionId, normalized);
    return normalized;
  }
  if (normalized.studioDefinition) {
    if (previous && !previous.studioDefinition) underStudio.set(definitionId, previous);
    syncHooks(normalized, null, underStudio.get(definitionId));
  }
  publish(definitionId, normalized);
  return normalized;
}

function syncHooks(edited, previous, current) {
  if (previous) {
    for (const [key, fn] of Object.entries(previous)) {
      if (typeof fn === 'function' && edited[key] === fn) delete edited[key];
    }
  }
  if (current) {
    for (const [key, fn] of Object.entries(current)) {
      if (typeof fn === 'function') edited[key] = fn;
    }
  }
}

function publish(definitionId, next, restoring = false) {
  const previous = byDefinition.get(definitionId);
  if (previous) {
    const oldList = byArtAll.get(previous.artId);
    if (oldList) {
      const remaining = oldList.filter((entry) => entry !== previous);
      if (remaining.length) byArtAll.set(previous.artId, remaining);
      else byArtAll.delete(previous.artId);
    }
    for (const [tag, value] of byTag) {
      if (value === previous) byTag.delete(tag);
    }
  }

  if (!next) {
    byDefinition.delete(definitionId);
    return;
  }
  byDefinition.set(definitionId, next);
  if (next.tagId && (!restoring || !byTag.has(String(next.tagId)))) byTag.set(String(next.tagId), next);
  byTag.set(definitionId, next);
  const list = byArtAll.get(next.artId) ?? [];
  list.push(next);
  byArtAll.set(next.artId, list);
}

/** Remove a definition and every lookup alias owned by it. `expected` makes
 * hot-reload disposal race-safe: an older script generation cannot remove a
 * newer replacement that reused the same definition id. */
export function unregisterItem(id, expected = null) {
  const definitionId = typeof id === 'object'
    ? String(id?.definitionId ?? id?.id ?? '')
    : String(id ?? '');
  const current = byDefinition.get(definitionId);
  if (!current) return false;
  const underlying = underStudio.get(definitionId);
  if (expected && current !== expected) {
    if (expected !== underlying) return false;
    syncHooks(current, underlying, null);
    underStudio.delete(definitionId);
    return true;
  }
  underStudio.delete(definitionId);
  publish(definitionId, underlying, true);
  return true;
}

/** Gameplay lookup accepts stable definition identity only. Numeric artwork
 * lookup is intentionally unsupported because one graphic can represent any
 * number of unrelated item definitions. Tooling can use itemVariants(). */
export function getItem(id) {
  return typeof id === 'string' ? (byDefinition.get(id) ?? byTag.get(id)) : undefined;
}
export function getItemByDefinition(id) { return byDefinition.get(String(id)); }
export function getDefaultItemByDefinition(id) {
  const row = getItemByDefinition(id);
  return row?.studioDefinition ? underStudio.get(row.definitionId) : row;
}
export function allItemDefinitions() { return [...byDefinition.values()]; }
/** Studio must still see the native script entry while its edit is active.
 * A brand new local definition has no corresponding native entry. */
export function defaultItemDefinitions() {
  const rows = [];
  for (const id of byDefinition.keys()) {
    const source = getDefaultItemByDefinition(id);
    if (source) rows.push(source);
  }
  return rows;
}
export function getItemByTag(tag) { return byTag.get(String(tag)); }
export function itemVariants(artId) { return byArtAll.get(Number(artId)) ?? []; }
export function itemsOfKind(kind) {
  return Array.from(byDefinition.values()).filter((item) => item.kind === kind);
}
