// Offline production-catalogue check. No shard sockets, timers or save directories.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { World } from '../../apps/server/src/world/world.js';
import { AIScheduler } from '../../apps/server/src/world/ai.js';
import { MonsterRegistry } from '../../apps/server/src/world/monsters.js';
import { NpcRegistry } from '../../apps/server/src/world/npcs.js';
import { findPath } from '../../apps/server/src/world/pathfind.js';
import { landProvider } from '../../apps/server/src/world/land-provider.js';
import { resolveItemType } from '../../apps/server/src/world/item-types.js';
import * as scripts from '../../apps/server/src/world/item-scripts.js';
import * as templates from '../../apps/server/src/world/templates.js';
import * as catalog from '../../apps/server/src/content/items/index.js';
import * as statusEffects from '../../apps/server/src/status-effects.js';
import * as quests from '../../apps/server/src/systems/quests/quests.js';
import * as mlQuests from '../../apps/server/src/systems/quests/mlquests.js';
import { Spawner } from '../../apps/server/src/spawner.js';
import { createScriptGameApi } from '../../apps/server/src/script-game-api.js';
import { CommandRegistry } from '../../apps/server/src/net/commands.js';
import { vendors, buildScriptCombatApi } from '../../apps/server/src/net/handlers.js';
import * as protocol from '../../packages/protocol/src/index.js';
import data from '../../apps/scripts/src/data.js';
import books from '../../apps/scripts/src/items/loaders/books-extended.js';
import generatedMobiles from '../../apps/scripts/src/npcs/00-servuo-mobile-catalog.js';
import npcQuests from '../../apps/scripts/src/npcs/servuo-p1-mobiles.js';
import vendor from '../../apps/scripts/src/npcs/vendors/vendor.js';
import banker from '../../apps/scripts/src/npcs/vendors/banker.js';
import healer from '../../apps/scripts/src/npcs/vendors/healer.js';
import aggressive from '../../apps/scripts/src/npcs/ai/aggressive.js';
import { hasNpcClothing } from '../../apps/scripts/src/npcs/vendors/_spawn.js';
import encounters from '../../apps/scripts/src/quests/xml-encounters.js';
import { CITADEL_QUESTS } from '../../apps/scripts/src/items/scripts/world/citadel.js';
import { PRIDE } from '../../apps/scripts/src/items/scripts/world/kurak.js';
import { applyXmlSpawners } from '../../apps/scripts/src/commands/admin/xmlload.js';

const source = JSON.parse(readFileSync(new URL('../../apps/scripts/src/data/world/xmlspawners.json', import.meta.url), 'utf8'));
const world = new World();
const ctx = {};
const spawner = new Spawner(world, (w, kind, pos) => ctx.spawnFactory(w, kind, pos));
const api = {
  world, ctx, spawner, protocol, vendors, statusEffects, quests, mlQuests, events:world.events,
  systems: { quests, mlQuests }, catalog: { items: catalog }, commands: new CommandRegistry(),
  templates: { ...templates, get: templates.getTemplate },
  itemTypes: { resolve:resolveItemType },
  itemScripts: {
    register:scripts.registerItemScript, unregister:scripts.unregisterItemScript,
    get:scripts.getItemScript, all:scripts.allItemScripts, dispatch:scripts.dispatchItemEvent,
  },
  monsters:new MonsterRegistry(), npcs:new NpcRegistry(),
  ai:new AIScheduler(world, {}), game:createScriptGameApi({ world, protocol }), combat:buildScriptCombatApi(world),
  log(message) { if (/failed|missing/i.test(message)) console.warn(message); },
};
const dispose = [];
try {
  for (const register of [data, books, generatedMobiles, npcQuests, banker, healer, vendor, aggressive, encounters]) {
    const cleanup = register(api);
    if (typeof cleanup === 'function') dispose.push(cleanup);
  }
  assert.equal(typeof ctx.spawnFactory, 'function');
  assert.equal(typeof api.vendors.hasKind, 'function');
  for (const def of [PRIDE, ...CITADEL_QUESTS]) {
    assert.ok(mlQuests.getQuest(def.id)?.objectives?.length, 'Missing quest ' + def.id);
  }
  const first = applyXmlSpawners(api);
  // One XML group can contain several treasure levels and monster kinds.
  // Count each source index exactly once, with mobile definitions taking
  // precedence over treasure-only groups.
  const chestIndices = new Set();
  for (const item of world.items.values()) {
    if (item._xmlTreasureId) chestIndices.add(Number(item._xmlTreasureId.split('-').at(-1)));
  }
  const omitted = [], kinds = new Map(), unresolved = new Map(), directives = [];
  const auxiliary = [...world._xmlItemGroups.values()].filter(group => group.parentId);
  let mobileRefs = 0;
  let active=0, mobiles=0, treasureOnly=0, mixed=0, itemGroups=0;
  source.forEach((row, i) => {
    if (!row.isRunning) return;
    active++;
    const id = 'xml-' + [row.map,row.x1,row.y1,i].join('-');
    if (spawner.groups.has(id)) {
      mobiles++;
      if (chestIndices.has(i)) mixed++;
      const entries = spawner.groups.get(id).kinds;
      mobileRefs += entries.length;
      for (const entry of entries) {
        const { kind, spawnAs } = entry;
        const resolved = spawnAs === 'vendor' ? api.vendors.hasKind(kind)
          : spawnAs === 'npc' ? api.npcs.get(kind) : api.monsters.get(kind);
        assert.ok(resolved, 'Missing live definition ' + kind + ' in ' + id);
        kinds.set((spawnAs ?? 'monster') + ':' + kind, { entry, row });
      }
      const names = new Set(entries.map(entry => entry.raw));
      for (const part of auxiliary) if (part.parentId === id) names.add(part.sp.kinds[0].name);
      for (const { name } of row.kinds) {
        if (names.has(name) || /^treasure\s*level\s*[1-5]/i.test(name.trim())) continue;
        if (/^set,/i.test(name)) { directives.push({index:i, name}); continue; }
        unresolved.set(name, 1 + (unresolved.get(name) ?? 0));
      }
    } else if (chestIndices.has(i)) treasureOnly++;
    else if (world._xmlItemGroups.has(id)) itemGroups++;
    else omitted.push({ index:i, name:row.name, kinds:row.kinds.map(k=>k.name) });
  });

  const pending = [], serials = new Set(), fences = new Set(), cubs = new Set();
  let slots=0;
  for (const group of world._xmlItemGroups.values()) {
    if (group.spec.script) assert.ok(api.itemScripts.get(group.spec.script), 'Missing ' + group.spec.script);
    for (const slot of group.slots) {
      slots++;
      if (!slot.serial) { pending.push(group.id + ' ' + group.spec.definitionId); continue; }
      const item = world.items.get(slot.serial);
      assert.equal(item?._xmlSpawnerEntry?.itemGroup, group.id, 'Invalid XML item ' + slot.serial);
      assert.ok(!serials.has(slot.serial), 'Duplicate XML item ' + slot.serial);
      serials.add(slot.serial);
      if (item.script === 'enclosure-door') {
        assert.equal(item.cage.pieces.length, 10);
        for (const serial of item.cage.pieces) {
          assert.equal(world.items.get(serial)?.enclosure, item.serial);
          fences.add(serial);
        }
        assert.equal(world.mobiles.get(item.cage.cub)?._xmlData?.enclosure, item.serial);
        const cub = world.mobiles.get(item.cage.cub);
        const home = findPath({facet:cub.map,sx:cub.x,sy:cub.y,sz:cub.z,gx:354,gy:1894,maxNodes:16000,goalRadius:2});
        assert.ok(home, 'No route to the Kurak camp from ' + cub.x + ',' + cub.y);
        cubs.add(item.cage.cub);
      }
    }
  }
  const components = new Set();
  for (const item of world.items.values()) {
    const source = item._xmlSpawnerEntry;
    if (!source?.component) continue;
    const parent = world.items.get(source.anchor);
    assert.ok(serials.has(source.anchor) && parent?._xmlSpawnerEntry?.parts?.includes(item.serial),
      'Orphan XML component ' + item.serial);
    assert.equal(parent._xmlSpawnerEntry.itemGroup, source.itemGroup);
    components.add(item.serial);
  }
  const ids = [...world.items.keys()], mobIds = [...world.mobiles.keys()];
  const second = applyXmlSpawners(api);
  const localMaps = [...new Set(source.map(row=>row.map))].filter(map => landProvider.landAt(map,0,0)).sort();
  const auxiliarySlots = auxiliary.reduce((n, group) => n + group.slots.length, 0);
  console.log(JSON.stringify({ active, mobiles, mobileRefs, distinctKinds:kinds.size,
    extraEntriesInMobileGroups:Object.fromEntries(unresolved), ignoredDirectives:directives,
    treasureOnly, mixed, itemGroups, primarySlots:slots-auxiliarySlots, auxiliarySlots, slots,
    fences:fences.size, components:components.size, cubs:cubs.size, localMaps, first, second, omitted, pending }, null, 2));
  assert.equal(active, source.length, 'Unexpected disabled XML entries');
  assert.equal(first.added, mobiles);
  assert.equal(first.itemGroups, itemGroups);
  assert.equal(first.auxiliaryGroups ?? 0, auxiliary.length);
  assert.equal(unresolved.size, 0, 'Unresolved entries in mobile groups');
  assert.equal(first.items, serials.size);
  assert.equal(first.chests + first.items + fences.size + components.size, ids.length);
  assert.equal(cubs.size, mobIds.length);
  assert.equal(first.dropped, omitted.length);
  assert.equal(mobiles + treasureOnly + itemGroups, active, 'Unresolved XML groups');
  assert.deepEqual(second, { added:0, dropped:0, chests:0, itemGroups:0, items:0 });
  assert.deepEqual([...world.items.keys()], ids);
  assert.deepEqual([...world.mobiles.keys()], mobIds);
  assert.equal(spawner.groups.size, mobiles);
  if (process.argv.includes('--require-full')) assert.deepEqual(pending, [], 'Unfilled XML item slots');
  // Probe each distinct factory dispatch once, after checking the import
  // itself. This exercises constructors, not the spawner's timed placement.
  if (process.argv.includes('--probe-kinds')) {
    const failed = [], uncovered = [];
    for (const [label, { entry, row }] of kinds) {
      try {
        const mob = ctx.spawnFactory(world, entry.kind, {
          map:row.map, x:Math.floor((row.x1+row.x2)/2), y:Math.floor((row.y1+row.y2)/2),
          z:entry.z ?? 0, spawnAs:entry.spawnAs,
        });
        if (!mob?.serial || world.mobiles.get(mob.serial) !== mob) failed.push(label);
        else if ([400,401,605,606,666,667].includes(mob.body) && !hasNpcClothing(api, mob)) uncovered.push(label);
      } catch (error) {
        failed.push(label + ' ' + error.message);
      }
    }
    console.log(JSON.stringify({ factoryProbes:kinds.size, failed, uncovered }));
    assert.deepEqual(failed, [], 'Unusable factory results');
    assert.deepEqual(uncovered, [], 'Missing humanoid outfits');
  }
} finally {
  for (const fn of dispose.reverse()) fn();
}
