// Data-driven registration.
//
// Reads JSON definitions from ./data/ and populates the shared registries
// provided by the server (item templates, loot tables, monster templates).
// This mirrors ServUO's `Data/` folder: authoring is done as plain data,
// scripts only supply behavior.
//
// Files consumed (all optional):
//   data/config/items.json         — array of ItemTemplate
//   data/config/loot-tables.json   — array of LootTable
//   data/config/monsters.json      — array of MonsterTemplate
//   data/config/npcs.json          — array of NpcTemplate
//   data/local/{custom,overrides}/{items,monsters,npcs}.json — local layers
//   data/config/skills.json        — array of SkillEntry
//   data/config/gumps.json         — visual server-gump definitions
//   data/config/server-gump-catalog.json — source-linked server-gump inventory

import fs from 'node:fs';
import { readContentJSON } from './_content-layers.js';
import path from 'node:path';
import url from 'node:url';
import { registerLifecycleScripts } from './items/behaviors/lifecycle-scripts.js';
import { createServerGumpRegistry } from './gumps/definition-runtime.js';
import { readDefinitionLayers } from './_definition-layers.js';
import { checkOutfitVariants } from './_studio-outfits.js';
// Shared housedata accessor — shared with the in-game client and the
// admin editor so all three surfaces resolve `houseRole` / `doorPiece`
// identically. See apps/client/src/shared/housedata.js.
import { buildHousedataAccessor } from '../../client/src/shared/housedata.js';

const here = path.dirname(url.fileURLToPath(import.meta.url));
const configDir = path.join(here, 'data/config');

function readJson(relPath) {
  const full = path.join(here, relPath);
  if (!fs.existsSync(full)) return null;
  try {
    return readContentJSON(full);
  } catch (e) {
    console.error(`[data-loader] failed to parse ${relPath}: ${e.message}`);
    return null;
  }
}

/** Validate the canonical item-config identity contract before registering a
 * single row. Shared art ids are deliberately allowed; stable definition ids
 * are the only unique gameplay keys. */
export function validateItemConfig(items) {
  if (!Array.isArray(items)) throw new Error('items.json must contain an array');
  const ids = new Set();
  const errors = [];
  for (let index = 0; index < items.length; index++) {
    const item = items[index];
    const at = `items[${index}]`;
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      errors.push(`${at} must be an object`);
      continue;
    }
    const id = typeof item.definitionId === 'string' ? item.definitionId.trim() : '';
    if (!id) errors.push(`${at} missing definitionId`);
    else if (ids.has(id)) errors.push(`${at} duplicates definitionId '${id}'`);
    else ids.add(id);
    if (!Number.isInteger(item.artId) || item.artId <= 0 || item.artId > 0xFFFF) {
      errors.push(`${id || at} has invalid artId`);
    }
    if (item.hue != null && (!Number.isInteger(item.hue) || item.hue < 0 || item.hue > 0xFFFF)) {
      errors.push(`${id || at} has invalid hue`);
    }
    for (const field of ['paperdollGumpId', 'paperdollMaleGumpId', 'paperdollFemaleGumpId']) {
      if (item[field] != null && (!Number.isInteger(item[field]) || item[field] < 0 || item[field] > 0xFFFF)) {
        errors.push(`${id || at} has invalid ${field}`);
      }
    }
    for (const field of ['classicAnimationId', 'originalsAnimationItemId', 'originalsPaperdollItemId']) {
      if (item[field] != null && (!Number.isInteger(item[field]) || item[field] < 1 || item[field] > 0xFFFF)) {
        errors.push(`${id || at} has invalid ${field}`);
      }
    }
    if (item.equipLayer != null && (!Number.isInteger(item.equipLayer) || item.equipLayer < 0 || item.equipLayer > 29)) {
      errors.push(`${id || at} has invalid equipLayer`);
    }
    if (Object.hasOwn(item, 'itemId')) {
      errors.push(`${id || at} must use artId, not itemId, in canonical config`);
    }
    if (!Object.hasOwn(item, 'script')) {
      errors.push(`${id || at} must declare script explicitly (string or null)`);
    } else if (item.script !== null && (typeof item.script !== 'string' || !item.script.trim())) {
      errors.push(`${id || at} has invalid script`);
    }
  }
  if (errors.length) throw new Error(`invalid item config:\n${errors.join('\n')}`);
  return { count: items.length, definitions: ids.size };
}

/** Mobiles follow the same identity split as items: definitionId is the only
 * gameplay key, while bodyId and hue are freely reusable presentation data. */
export function validateMobileConfig(mobiles, label = 'mobiles') {
  if (!Array.isArray(mobiles)) throw new Error(`${label}.json must contain an array`);
  const ids = new Set();
  const errors = [];
  for (let index = 0; index < mobiles.length; index++) {
    const mobile = mobiles[index];
    const at = `${label}[${index}]`;
    if (!mobile || typeof mobile !== 'object' || Array.isArray(mobile)) {
      errors.push(`${at} must be an object`);
      continue;
    }
    const id = typeof mobile.definitionId === 'string' ? mobile.definitionId.trim() : '';
    if (!id) errors.push(`${at} missing definitionId`);
    else if (ids.has(id)) errors.push(`${at} duplicates definitionId '${id}'`);
    else ids.add(id);
    if (!Number.isInteger(mobile.bodyId) || mobile.bodyId <= 0 || mobile.bodyId > 0xFFFF) {
      errors.push(`${id || at} has invalid bodyId`);
    }
    if (mobile.hue != null && (!Number.isInteger(mobile.hue) || mobile.hue < 0 || mobile.hue > 0xFFFF)) {
      errors.push(`${id || at} has invalid hue`);
    }
    if (mobile.outfit && typeof mobile.outfit==='object' && !Array.isArray(mobile.outfit)) {
      try { checkOutfitVariants(mobile.outfit,mobile.bodyId); }
      catch (error) { errors.push(`${id || at} · ${error.message}`); }
    }
    if (Object.hasOwn(mobile, 'kind')) {
      errors.push(`${id || at} must use definitionId, not kind, in canonical config`);
    }
    if (Object.hasOwn(mobile, 'body')) {
      errors.push(`${id || at} must use bodyId, not body, in canonical config`);
    }
  }
  if (errors.length) throw new Error(`invalid ${label} config:\n${errors.join('\n')}`);
  return { count: mobiles.length, definitions: ids.size };
}

// A minimal script host can use the merged rows directly. The server keeps
// both layers so script registrations after this loader cannot erase edits.
function registerLayered(registry, layers, register, unregister, disposers) {
  const rows = registry.installLocal ? layers.defaults : layers.rows;
  for (const row of rows) register.call(registry, row);
  disposers.push(() => {
    for (const row of rows) unregister.call(registry, row.definitionId);
  });
  if (registry.installLocal && (layers.overrides.length || layers.custom.length)) {
    disposers.push(registry.installLocal([...layers.overrides, ...layers.custom]));
  }
}

/** @param {import('@uo/server/src/scripts.js').ScriptAPI} api */
export default function register(api, definitionsDir = configDir) {
  const disposers = [];

  // Validate all three catalogues before installing any handlers.
  const items = api.templates && readDefinitionLayers(definitionsDir, 'items');
  const monsters = api.monsters && readDefinitionLayers(definitionsDir, 'monsters');
  const npcs = api.npcs && readDefinitionLayers(definitionsDir, 'npcs');
  if (items) validateItemConfig(items.rows);
  if (monsters) validateMobileConfig(monsters.rows, 'monsters');
  if (npcs) validateMobileConfig(npcs.rows, 'npcs');

  // PHASE BN: register all built-in item lifecycle scripts BEFORE the
  // template loader runs so items.json `script: 'torch'` references
  // resolve. The disposer pulls them back out on hot-reload.
  const itemScripts = api.itemScripts;
  const beforeScripts = new Set(itemScripts?.all?.().map((s) => s.name) ?? []);
  registerLifecycleScripts(api);
  const addedScripts = itemScripts?.all?.()
    .map((s) => s.name)
    .filter((n) => !beforeScripts.has(n)) ?? [];
  api.log(`data: ${addedScripts.length} item lifecycle scripts registered`);
  disposers.push(() => {
    for (const name of addedScripts) itemScripts?.unregister?.(name);
  });

  // --- Item templates -------------------------------------------------
  if (items) {
    registerLayered(api.templates, items, api.templates.registerTemplate, api.templates.unregisterTemplate, disposers);
    const definitions = [];
    const itemCatalog = api.catalog?.items;
    for (const t of items.rows) {
      // Direct creation and save rehydration also need edited definitions
      // when they have no weapon stats or no longer use a custom model.
      if (itemCatalog?.registerItem && (t.weapon || t.studioDefinition || t.classicAnimationId
          || t.originalsAnimationItemId || t.originalsPaperdollItemId)) {
        definitions.push(itemCatalog.registerItem(t));
      }
    }
    api.log(`data: ${items.rows.length} item templates from items.json`);
    disposers.push(() => {
      for (const definition of definitions) {
        itemCatalog.unregisterItem?.(definition.definitionId, definition);
      }
    });
  }

  // --- Loot tables ----------------------------------------------------
  const tables = readJson('data/config/loot-tables.json');
  if (tables && api.loot) {
    const registered = [];
    for (const t of tables) {
      try {
        api.loot.register(t);
        registered.push(t.name);
      } catch (e) {
        api.log(`data: loot table ${t.name} failed: ${e.message}`);
      }
    }
    api.log(`data: ${registered.length} loot tables from loot-tables.json`);
    disposers.push(() => {
      for (const name of registered) api.loot.unregister(name);
    });
  }

  // --- Monster templates ---------------------------------------------
  if (monsters) {
    registerLayered(api.monsters, monsters, api.monsters.register, api.monsters.unregister, disposers);
    api.log(`data: ${monsters.rows.length} monster templates from monsters.json`);
  }

  // --- NPC templates --------------------------------------------------
  if (npcs) {
    registerLayered(api.npcs, npcs, api.npcs.register, api.npcs.unregister, disposers);
    api.log(`data: ${npcs.rows.length} npc templates from npcs.json`);
  }

  // --- House component data (walls/doors/floors/stairs/roofs/misc) ----
  // Accessor logic now lives in `apps/client/src/shared/housedata.js`
  // so the client (in-game placemulti preview) and the admin editor
  // (house customization gump) share the same role / pieceIdx tables.
  // We still load + parse the JSON here because the script API needs
  // an in-process accessor; the shared module is parameterised on the
  // parsed JSON so it works identically on server + browser.
  const housedata = readJson('data/config/housedata.json');
  if (housedata && api) {
    const acc = buildHousedataAccessor(housedata);
    if (acc) {
      api.housedata = { raw: housedata, ...acc };
      api.log(`data: housedata loaded (shared accessor; ${(housedata.doors ?? []).length} door categories)`);
      disposers.push(() => { delete api.housedata; });
    }
  }

  // --- Skills ---------------------------------------------------------
  const skills = readJson('data/config/skills.json');
  if (skills && api.skills) {
    const registered = [];
    for (const s of skills) {
      try {
        api.skills.register(s);
        registered.push(s.id);
      } catch (e) {
        api.log(`data: skill ${s.id} (${s.name}) failed: ${e.message}`);
      }
    }
    api.log(`data: ${registered.length} skills from skills.json`);
    disposers.push(() => {
      for (const id of registered) api.skills.unregister(id);
    });
  }

  // --- Data-driven server gumps --------------------------------------
  // The layout compiler lives in gumps/definition-runtime.js; this loader
  // owns only the hot-reloadable canonical records shared with Content Studio.
  const gumpDefinitions = readJson('data/config/gumps.json');
  const sourceLinkedGumps = readJson('data/config/server-gump-catalog.json');
  if ((Array.isArray(gumpDefinitions) || Array.isArray(sourceLinkedGumps)) && api.systems) {
    const previous = api.systems.gumpDefinitions;
    const previousResolver = api.systems.resolveServerGumpOverride;
    const { registry, resolve: resolver } = createServerGumpRegistry([
      ...(Array.isArray(gumpDefinitions) ? gumpDefinitions : []),
      ...(Array.isArray(sourceLinkedGumps) ? sourceLinkedGumps : []),
    ], message => api.log?.(message));
    api.systems.gumpDefinitions = registry;
    api.systems.resolveServerGumpOverride = resolver;
    disposers.push(() => {
      if (api.systems.gumpDefinitions === registry) {
        if (previous === undefined) delete api.systems.gumpDefinitions;
        else api.systems.gumpDefinitions = previous;
      }
      if (api.systems.resolveServerGumpOverride === resolver) {
        if (previousResolver === undefined) delete api.systems.resolveServerGumpOverride;
        else api.systems.resolveServerGumpOverride = previousResolver;
      }
    });
  }

  return () => {
    for (const d of disposers.reverse()) {
      try { d(); } catch (e) { console.error('[data-loader] disposer threw:', e); }
    }
  };
}
