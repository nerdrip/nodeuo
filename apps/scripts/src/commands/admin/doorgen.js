// The generator owns each threshold once. commands/housing/door.js handles
// interactions and keeps the closed position even when a leaf swings out.

import { existsSync } from 'node:fs';
import { worldCatalog } from '../../_world-catalog.js';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { allItems, onlineMobiles } from '../../_spatial.js';
import { createItem, destroyItemBySerial } from '../../_items.js';
import { doorThreshold } from '../../_door-motion.js';
import { hasChildren } from '../../_inventory.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
// admin → commands → src, then data/world/. Single-`..` left this at
// `commands/data/...` which never existed.
const DECO_PATH = resolve(__dirname, '..', '..', 'data', 'world', 'decorations.json');

const DOOR_RX = /(door|gate|portcullis)/i;
const TRANSPORT_GATE_RX = /(moongate|resgate|instanceexitgate)/i;

function looksLikeDoor(type) {
  return typeof type === 'string' && DOOR_RX.test(type) && !TRANSPORT_GATE_RX.test(type);
}

export function loadDoorEntries() {
  const entries = [], transportEntries = [];
  if (!existsSync(DECO_PATH)) return { entries, transportEntries };
  try {
    const all = worldCatalog(DECO_PATH);
    for (const e of all) {
      if (looksLikeDoor(e.type)) entries.push(e);
      else if (typeof e.type === 'string' && TRANSPORT_GATE_RX.test(e.type)) transportEntries.push(e);
    }
  } catch (e) { console.warn('[doorgen] read failed', e.message); }
  return { entries, transportEntries };
}

// The old and current Wrong decoration lists contain different closed
// graphics for the same two gates. One generated leaf owns each opening.
function doorKey(api, entry) {
  const { x, y, z } = entry.door ? doorThreshold(api, entry) : entry;
  return `${entry.map | 0}:${x | 0}:${y | 0}:${z | 0}`;
}

const isSecret = entry => /^Secret.*Door/i.test(entry.type ?? '');

function repairGeneratedDoors(api, { entries, transportEntries }, facets, restoreSecrets = false) {
  let repaired = 0;
  const world = api.world;
  const catalog = new Map(), existingKeys = new Set(), seen = new Map();
  for (const entry of entries) {
    const key = doorKey(api, entry);
    if (!catalog.has(key)) catalog.set(key, new Map());
    catalog.get(key).set(entry.itemId, entry);
  }
  const victims = [];
  for (const it of allItems({ world })) {
    if (it.script !== 'door' || !it.isDecoration || it.parent || (facets && !facets.has(it.map))) continue;
    const hit = transportEntries.some((e) => e.map === it.map
      && Math.abs((e.x | 0) - (it.x | 0)) <= 1
      && Math.abs((e.y | 0) - (it.y | 0)) <= 1
      && Math.abs((e.z | 0) - (it.z | 0)) <= 1
      && (it.itemId === e.itemId || it.itemId === e.itemId + 1));
    if (hit) {
      if (!hasChildren(api, it)) victims.push(it.serial);
      continue;
    }
    const key = doorKey(api, it);
    existingKeys.add(key);
    // Restrict repairs to exact generator output at a catalogued threshold.
    // Preserve renamed, keyed, repainted, scripted and house-owned leaves.
    const door = it.door;
    const variants = catalog.get(key);
    const row = variants?.get(door?.closedId);
    if (!row || !door || it.name || it.movable !== false || it.definitionId || it._multi != null ||
        it._multiInstance != null || it._customHouseId != null || it.owner || it.locked || it.linkSerial ||
        door.locked || door.keyId || door.secret || (it.hue ?? 0) !== (row.hue ?? 0) ||
        !row.facing || it.decoFacing !== row.facing || door.facing !== row.facing ||
        it.itemId !== row.itemId + Number(!!door.isOpen) || door.openId !== row.itemId + 1 ||
        hasChildren(api, it)) continue;
    // Earlier runs kept the wall art but lost the discovery flag. Only
    // repair unmodified generated leaves during an explicit placement.
    if (isSecret(row)) {
      if (restoreSecrets && door.secret == null && !door.linkSerial) {
        door.secret = true;
        repaired++;
      }
      continue;
    }
    // Keep an active or linked door over a fresh duplicate. Otherwise
    // prefer the first catalogue entry, as in a fresh world.
    const rank = door.isOpen || door.linkSerial ? 2 : Number(row.itemId === variants.keys().next().value);
    const previous = seen.get(key);
    if (!previous || previous.rank < rank) {
      if (previous) victims.push(previous.serial);
      seen.set(key, { serial: it.serial, rank });
    } else if (rank < 2) victims.push(it.serial);
  }
  for (const serial of victims) destroyItemBySerial(api, serial);
  if (victims.length) {
    api.log?.(`[doorgen] removed ${victims.length} duplicate or misclassified generated doors`);
  }
  return { existingKeys, removed: victims.length, repaired };
}

export function applyDoors(api, opts = {}) {
  const catalog = loadDoorEntries();
  const { entries } = catalog;
  if (!entries.length) {
    api.log?.(`[doorgen] no door entries in decorations.json (path: ${DECO_PATH})`);
    return { added: 0 };
  }
  const wantFacets = opts.facets ? new Set(opts.facets) : null;
  const world = api.world;
  if (!world._doorsApplied) world._doorsApplied = new Set();
  const { existingKeys, repaired } = repairGeneratedDoors(api, catalog, wantFacets, true);
  let added = 0;
  let skipped = 0;
  let failed = 0;
  for (const e of entries) {
    if (wantFacets && !wantFacets.has(e.map)) { skipped++; continue; }
    const key = doorKey(api, e);
    if (existingKeys.has(key)) { skipped++; continue; }
    let item;
    try {
      item = createItem(api, world, {
        itemId: e.itemId, hue: e.hue ?? 0,
        x: e.x, y: e.y, z: e.z, map: e.map,
        movable: false,
      });
    } catch (err) {
      failed++;
      if (failed <= 3) api.log?.(`[doorgen] createItem failed at (${e.x},${e.y},${e.z}) map=${e.map}: ${err.message}`);
      continue;
    }
    item.isDecoration = true;
    item.script = 'door';
    // House data lists closed hinges only. The next graphic is the
    // corresponding open leaf. A portcullis rises with its original art.
    const lift = e.itemId === 0x6f5 || e.itemId === 0x6f6;
    item.door = {
      closedId: e.itemId,
      openId: lift ? e.itemId : e.itemId + 1,
      ...(lift ? { portcullis: true } : {}),
      ...(isSecret(e) ? { secret: true } : {}),
      isOpen: false,
      facing: e.facing ?? null,
    };
    if (e.facing) item.decoFacing = e.facing;
    existingKeys.add(key);
    added++;
  }
  if (wantFacets) for (const f of wantFacets) world._doorsApplied.add(f);
  else for (const e of entries) world._doorsApplied.add(e.map);
  if (skipped || failed) {
    api.log?.(`[doorgen] +${added} (skipped=${skipped}, failed=${failed}, total=${entries.length})`);
  }
  return { added, skipped, failed, repaired };
}

export function deleteDoors(api, opts = {}) {
  const wantFacets = opts.facets ? new Set(opts.facets) : null;
  const world = api.world;
  let removed = 0;
  const victims = [];
  for (const it of allItems({ world })) {
    if (it.script !== 'door' || !it.isDecoration) continue;
    if (wantFacets && !wantFacets.has(it.map)) continue;
    victims.push(it.serial);
  }
  for (const s of victims) { destroyItemBySerial(api, s); removed++; }
  if (wantFacets) for (const f of wantFacets) world._doorsApplied?.delete(f);
  else world._doorsApplied?.clear();
  return { removed };
}

function refreshOnlineClients(api) {
  const refresh = api.ctx?.handlers?.refreshSurroundings;
  if (typeof refresh !== 'function') return 0;
  let count = 0;
  for (const mob of onlineMobiles(api)) {
    if (!mob?.client) continue;
    try {
      refresh(mob.client);
      count++;
    } catch (e) {
      api.log?.(`[doorgen] refresh client failed: ${e.message}`);
    }
  }
  return count;
}

function queueSave(api) {
  try {
    api.persistence?.requestSave?.(api.world, api.persistence.saveDir);
  } catch (e) {
    api.log?.(`[doorgen] save queue failed: ${e.message}`);
  }
}

export default function register(api) {
  if (!api.commands || !api.items) return () => {};
  // Run the migration at script load as well as during [doorgen], so a shard
  // with an existing persisted createworld save repairs blocked portals on
  // its next normal restart without requiring an admin command.
  // An empty shard has no generated doors to migrate. Parsing the entire
  // decoration catalogue here could exhaust the script startup budget.
  if (api.world?._groundItemCount !== 0 && repairGeneratedDoors(api, loadDoorEntries()).removed > 0) {
    refreshOnlineClients(api);
    queueSave(api);
  }
  api.commands.register({
    name: 'doorgen',
    help: '[doorgen — place every door / gate / portcullis from the decoration catalog.',
    access: 'Admin',
    run(ctx) {
      const r = applyDoors(api);
      const refreshed = refreshOnlineClients(api);
      queueSave(api);
      ctx.state.sendSystemMessage(`DoorGen: ${r.added} doors placed. Refreshed clients: ${refreshed}.`);
    },
  });
  api.commands.register({
    name: 'doorgendelete',
    help: '[doorgendelete — remove every doorgen-placed door.',
    access: 'Admin',
    run(ctx) {
      const r = deleteDoors(api);
      const refreshed = refreshOnlineClients(api);
      queueSave(api);
      ctx.state.sendSystemMessage(`DoorGenDelete: ${r.removed} doors removed. Refreshed clients: ${refreshed}.`);
    },
  });
  return () => {};
}
