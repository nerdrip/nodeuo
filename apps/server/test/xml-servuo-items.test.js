import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { applyXmlSpawners, deleteXmlSpawners, tickXmlItems } from '../../scripts/src/commands/admin/xmlload.js';
import { createScriptGameApi } from '../src/script-game-api.js';
import { Spawner } from '../src/spawner.js';
import { resolveItemType } from '../src/world/item-types.js';
import { restoreWorld, snapshotWorld } from '../src/world/persistence.js';
import { World } from '../src/world/world.js';

function setup(previous) {
  const world = new World();
  if (previous) restoreWorld(world, JSON.parse(JSON.stringify(snapshotWorld(previous.world))));
  return {
    world, game: createScriptGameApi({ world }), spawner: new Spawner(world, () => null),
    itemTypes: { resolve: resolveItemType }, vendors: { hasKind: kind => kind === 'wanderer' },
  };
}

const catalog = JSON.parse(readFileSync(new URL('../../scripts/src/data/world/xmlspawners.json', import.meta.url), 'utf8'));
function oldOccupant(api, raw, extra = {}) {
  const index = catalog.findIndex(sp => sp.isRunning && sp.kinds.some(entry => entry.name === raw));
  const { map, x1: x, y1: y } = catalog[index];
  const spawnerId = `xml-${map}-${x}-${y}-${index}`;
  api.world._xmlSpawnersApplied.add(spawnerId);
  const fields = raw === 'SerpentNest' ? { kind: 'giant-serpent', name: 'a giant serpent', body: 21 }
    : raw === 'pumpkin' ? { kind: 'pumpkin-head', name: 'a pumpkin head', body: 1246, hue: 75 }
      : { name: 'Aasin', body: 400, hue: 33770 };
  const mob = api.world.createMobile({ map, x, y, ...fields });
  if (!fields.kind) Object.assign(mob, { kind: 'wanderer', vendorKind: 'wanderer', npcKind: 'wanderer', title: '' });
  return Object.assign(mob, { spawnerId, homeX: x, homeY: y, _xmlSpawnerEntry: raw }, extra);
}

function dressWanderer(api, mob) {
  for (const [itemId, layer, hue] of [[0x1517, 5, 904], [0x152e, 4, 954], [0x170b, 3, 0]]) {
    api.game.item.create({ itemId, layer, hue, parent: mob.serial, map: mob.map, x: 0, y: 0, z: 0, movable: false });
  }
}

describe('ServUO items in XML population', () => {
  it('retires old placeholders on restart only after installing their matching item in scope', () => {
    const old = setup();
    const nest = oldOccupant(old, 'SerpentNest');
    const snake = oldOccupant(old, 'SerpentNest', { _xmlSpawnerEntry: 'giantserpent' });
    const pumpkin = oldOccupant(old, 'pumpkin');
    const mushroom = oldOccupant(old, 'MiniatureMushroom');
    dressWanderer(old, mushroom);
    for (const raw of ['ExodusChest', 'NestWithEgg', 'mushroomtrap', 'PowerGenerator', 'eggs', 'barrelofbarley']) {
      oldOccupant(old, raw);
    }
    const api = setup(old);
    const restore = { restoreOnly: true };
    applyXmlSpawners(api, { ...restore, facets: [5], fileFilter: 'medusasnest' });
    expect(api.world.mobiles.has(nest.serial)).toBe(false);
    expect(api.spawner.groups.get(nest.spawnerId).spawnedSerials).toEqual(new Set([snake.serial]));
    expect(api.world.mobiles.size).toBe(9);
    api.itemScripts = { get: () => null };
    applyXmlSpawners(api, restore);
    expect([...api.world.mobiles.keys()]).toEqual([snake.serial, pumpkin.serial, mushroom.serial]);
    delete api.itemScripts;
    applyXmlSpawners(api, restore);
    expect([...api.world.mobiles.keys()]).toEqual([snake.serial]);
    expect([...api.world.items.values()].every(item => item.parent == null)).toBe(true);
    const restart = setup(api);
    expect(applyXmlSpawners(restart, restore).items).toBe(0);
    expect([...restart.world.mobiles.keys()]).toEqual([snake.serial]);
    expect([...restart.world.items.keys()]).toEqual([...api.world.items.keys()]);
  });

  it('keeps the previous occupant if no replacement item could be placed', () => {
    const old = setup();
    const mob = oldOccupant(old, 'ExodusChest');
    const api = setup(old);
    api.game = { ...api.game, item: { ...api.game.item, create: () => null } };
    expect(applyXmlSpawners(api, { restoreOnly: true })).toMatchObject({ itemGroups: 1, items: 0 });
    expect(api.world.mobiles.has(mob.serial)).toBe(true);
  });

  it('preserves players, pets, edited NPCs, any other inventory and mismatched sources', () => {
    const old = setup();
    for (const extra of [
      { isPlayer: true, accountName: 'user' }, { controlMaster: 1 }, { bonded: true }, { playerVendor: { owner: 1 } },
      { title: 'guide' }, { name: 'Special guide' }, { vendorKind: 'banker' }, { _customTitle: 'host' },
      { _xmlSpawnerEntry: 'Exoduschest' }, { _xmlSpawnerEntry: 'NestWithEgg' }, { map: 1 },
      { spawnerId: 'xml-2-wrong' }, { _xmlAttach: { quest: 1 } },
    ]) oldOccupant(old, 'ExodusChest', extra);
    const edited = oldOccupant(old, 'ExodusChest');
    dressWanderer(old, edited);
    const shirt = old.game.inventory.findEquipped(edited, 5);
    shirt.crafterSerial = 1;
    const owner = oldOccupant(old, 'ExodusChest');
    const pack = old.game.item.create({ itemId: 0x0e75, parent: owner.serial, layer: 21 });
    const coins = old.game.item.create({ itemId: 0x0eed, amount: 500, parent: pack.serial });
    const api = setup(old);
    expect(applyXmlSpawners(api, { restoreOnly: true }).items).toBe(1);
    expect([...api.world.mobiles.keys()]).toEqual([...old.world.mobiles.keys()]);
    expect(api.world.items.get(shirt.serial)).toMatchObject({ parent: edited.serial, crafterSerial: 1 });
    expect(api.world.items.get(coins.serial)).toMatchObject({ parent: pack.serial, amount: 500 });
  });

  it('creates item sources, including eggs and nests in mixed groups, without extra people or monsters', () => {
    const api = setup();
    applyXmlSpawners(api);
    const expected = new Map([
      ['MiniatureMushroom', [84, { itemId: 0x0d16, blessed: true, script: 'food' }]],
      ['Pumpkin', [192, { itemId: 0x0c6a, script: 'food', stackable: true }]],
      ['Eggs', [20, { itemId: 0x09b5, weight: 1, stackable: true }]],
      ['BarrelOfBarley', [4, { itemId: 4014, weight: 25 }]],
      ['SerpentNest', [4, { itemId: 0x2233, hue: 0x456, movable: false }]],
      ['ExodusChest', [12, { itemId: 0x2df3, gumpId: 0x10c, locked: true, trapPower: 100, visible: false }]],
      ['MushroomTrap', [16, { itemId: 0x1125, movable: false }]],
      ['PowerGenerator', [4, { itemId: 0x73, hue: 0x451, movable: false }]],
      ['NestWithEgg', [7, { itemId: 3518, hue: 449, movable: false }]],
    ]);
    const mobileNames = new Set([...api.spawner.groups.values()].flatMap(g => g.kinds.map(k => k.raw.toLowerCase())));
    const items = [...api.world.items.values()];
    for (const [definition, [count, spec]] of expected) {
      expect(mobileNames.has(definition.toLowerCase()), definition).toBe(false);
      const spawned = items.filter(item => item.definitionId === definition);
      expect(spawned, definition).toHaveLength(count);
      expect(spawned[0]).toMatchObject(spec);
    }
    const children = items.filter(item => item._xmlSpawnerEntry?.component);
    expect(children).toHaveLength(37);
    const generator = items.find(item => item.definitionId === 'PowerGenerator');
    const panel = children.find(it => it._xmlSpawnerEntry.anchor === generator.serial && it.itemId === 0xbdc);
    expect(panel).toMatchObject({ x: generator.x + 1, y: generator.y, z: generator.z - 2, hue: 0x835 });
    const nest = [...api.world._xmlItemGroups.values()].find(group => group.spec.definitionId === 'SerpentNest');
    const snakes = api.spawner.groups.get(nest.parentId);
    expect(snakes.maxCount).toBe(4);
    expect(snakes.kinds.map(k => k.kind)).toEqual(['giant-serpent']);
    const ids = [...api.world.items.keys()];
    expect(applyXmlSpawners(api).items).toBe(0);
    expect([...api.world.items.keys()]).toEqual(ids);
  });

  it('places XML add-ons from visible components even when the controller has no inventory art', () => {
    const api = setup();
    api.itemTypes.resolve = name => ({ definitionId:name, itemId:0, artId:0 });
    expect(applyXmlSpawners(api, { facets:[5], fileFilter:'vof1_nest' }).items).toBe(7);
    const pieces = [...api.world.items.values()];
    expect(pieces).toHaveLength(28);
    expect(pieces.filter(item=>item.itemId===3518)).toHaveLength(7);
    expect(pieces.every(item=>item.itemId>1)).toBe(true);
  });

  it('repairs missing components and cleans up orphaned pieces on tick, restore and wipe', () => {
    const opts = { facets: [5], fileFilter: 'vof1_nest' };
    const first = setup();
    expect(applyXmlSpawners(first, opts).items).toBe(7);
    expect(first.world.items.size).toBe(28);
    const restored = setup(first);
    expect(applyXmlSpawners(restored, opts).items).toBe(0);
    expect([...restored.world.items.keys()]).toEqual([...first.world.items.keys()]);
    const roots = [...restored.world.items.values()].filter(item => item.definitionId === 'NestWithEgg');
    const nest = roots[0];
    const egg = nest._xmlSpawnerEntry.parts[2];
    restored.game.item.destroy(egg);
    tickXmlItems(restored);
    const replacement = restored.world.items.get(nest._xmlSpawnerEntry.parts[2]);
    expect(replacement).toMatchObject({ itemId: 16831, x: nest.x + 1, y: nest.y + 1, z: nest.z + 15 });
    expect(replacement.serial).not.toBe(egg);
    restored.game.item.destroy(nest);
    const now = Date.now();
    tickXmlItems(restored, now);
    expect(restored.world.items.size).toBe(24);
    restored.game.item.destroy(roots[1]);
    const loaded = setup(restored);
    expect(applyXmlSpawners(loaded, opts).items).toBe(0);
    expect(loaded.world.items.size).toBe(20);
    expect(tickXmlItems(loaded, now + 700_000)).toBe(2);
    expect(loaded.world.items.size).toBe(28);
    deleteXmlSpawners(loaded, opts);
    expect(loaded.world.items.size).toBe(0);
  });
});
