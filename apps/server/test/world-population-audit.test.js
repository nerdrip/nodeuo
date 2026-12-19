import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { RegionRegistry } from '../src/regions.js';
import { Spawner } from '../src/spawner.js';
import { MonsterRegistry } from '../src/world/monsters.js';
import { NpcRegistry } from '../src/world/npcs.js';
import { restoreWorld, snapshotWorld, splitSnapshot } from '../src/world/persistence.js';
import { World } from '../src/world/world.js';
import * as templates from '../src/world/templates.js';
import { applyXmlSpawners, deleteXmlSpawners, primeVendorSpawners } from '../../scripts/src/commands/admin/xmlload.js';
import { placeRegionalNpcs, deleteRegionalNpcs } from '../../scripts/src/spawns/regional-npcs.js';
import { hasNpcClothing } from '../../scripts/src/npcs/vendors/_spawn.js';
import { resolveItemType } from '../src/world/item-types.js';
import { landProvider } from '../src/world/land-provider.js';
import { resolveStep } from '../src/world/movement.js';
import registerMobiles from '../../scripts/src/npcs/00-servuo-mobile-catalog.js';
import registerAggressive from '../../scripts/src/npcs/ai/aggressive.js';
import registerVendors from '../../scripts/src/npcs/vendors/vendor.js';
import registerRegions from '../../scripts/src/regions/default.js';
import registerCamps from '../../scripts/src/spawns/camps.js';
import registerDefault from '../../scripts/src/spawns/default.js';
import registerDoom from '../../scripts/src/spawns/doom-gauntlet.js';
import registerLevers from '../../scripts/src/spawns/doom-lever-puzzle.js';
import registerSkyGarden from '../../scripts/src/spawns/tokuno-sky-garden.js';
import { applyRegisteredWorldContent } from '../../scripts/src/_world-content.js';
import * as doomLeverPuzzle from '../src/systems/bosses/doom-lever-puzzle.js';

const data = (file) => JSON.parse(readFileSync(new URL(`../../scripts/src/data/${file}.json`, import.meta.url), 'utf8'));

function fixture(previous) {
  const world = new World();
  if (previous) restoreWorld(world, JSON.parse(JSON.stringify(snapshotWorld(previous))));
  const api = {
    world, ctx: {}, monsters: new MonsterRegistry(), npcs: new NpcRegistry(), templates,
    itemTypes: { resolve: resolveItemType },
    ai: { registerBehavior() {}, unregisterBehavior() {}, attach() {} },
    combat: {}, vendors: { register() {} }, protocol: { mobileIncoming: vi.fn() },
    commands: { register() {}, unregister() {} }, log: vi.fn(),
    lifecycle: { setTimeout: vi.fn(), event: vi.fn(), setInterval: () => ({}) },
  };
  for (const row of data('config/monsters')) api.monsters.register(row);
  for (const row of data('config/npcs')) api.npcs.register(row);
  const items = data('config/items');
  for (const row of items) templates.registerTemplate(row);
  registerMobiles(api);
  api.spawner = new Spawner(world, (...args) => api.ctx.spawnFactory(...args));
  const disposeAi = registerAggressive(api);
  const disposeVendors = registerVendors(api);
  registerDefault(api);
  registerCamps(api);
  return {
    api,
    dispose() {
      disposeAi();
      disposeVendors();
      api.spawner.dispose();
      for (const row of items) templates.unregisterTemplate(row.definitionId);
    },
  };
}

describe('world population audit', () => {
  it('only follows unambiguous NPC class names, including after script reloads', () => {
    const npcs = new NpcRegistry();
    const register = (definitionId, servuoClass) => npcs.register({ definitionId, servuoClass, body: 400 });
    register('first-teller', 'TownBanker');
    expect(npcs.get('FirstTeller')?.definitionId).toBe('first-teller');
    expect(npcs.get('town_banker')?.definitionId).toBe('first-teller');
    register('second-teller', 'TownBanker');
    expect(npcs.get('TownBanker')).toBeUndefined();
    register('first-teller', 'TownMinter');
    expect(npcs.get('TownBanker')?.definitionId).toBe('second-teller');
    npcs.unregister('second-teller');
    expect(npcs.get('TownBanker')).toBeUndefined();
  });

  it('resolves and instantiates the XML, wilderness and camp catalogs without scheduling per-creature world scans', () => {
    const { api, dispose } = fixture();
    try {
      const { world, spawner } = api;
      const result = applyXmlSpawners(api);
      expect(result.added + result.itemGroups).toBeGreaterThan(6200);
      expect(result.chests).toBe(670);
      expect(result.dropped).toBeLessThanOrEqual(32);
      expect(applyXmlSpawners(api)).toMatchObject({ added: 0, chests: 0 });
      expect(spawner.validateIndex().ok).toBe(true);
      const facets = [[7168, 4096], [7168, 4096], [2304, 1600], [2560, 2048], [1448, 1448], [1280, 4096]];
      const examples = new Map();
      const unbounded = [];
      for (const group of spawner.groups.values()) {
        const [width, height] = facets[group.map];
        const r = group.rect;
        if (r.x1 < 0 || r.x2 >= width || r.y1 < 0 || r.y2 >= height || r.x1 > r.x2 || r.y1 > r.y2) {
          unbounded.push(group.id);
        }
        for (const raw of group.kinds) {
          const entry = spawner._normaliseKindEntry(raw);
          examples.set(`${entry.spawnAs || 'monster'}:${entry.kind}`, entry);
        }
      }
      expect(unbounded).toEqual([]);
      expect(examples.size).toBeGreaterThan(775);
      expect(examples.has('monster:nightmare')).toBe(true);
      expect(examples.has('monster:anchisaur')).toBe(true);
      expect(examples.has('monster:ratman-mage')).toBe(true);
      const spawned = new Map();
      const missing = [];
      const uncovered = [];
      for (const [label, { kind, spawnAs }] of examples) {
        const mob = api.ctx.spawnFactory(world, kind, { x: 100, y: 120, z: 0, map: 1, spawnAs });
        if (!mob) missing.push(label);
        else if ([400,401,605,606,666,667].includes(mob.body) && !hasNpcClothing(api, mob)) uncovered.push(label);
        spawned.set(label, mob);
      }
      expect(missing).toEqual([]);
      expect(uncovered).toEqual([]);
      expect(spawned.get('vendor:banker')?.vendorKind).toBe('banker');
      expect(spawned.get('vendor:healer')?.vendorKind).toBe('healer');
      expect(spawned.get('npc:hawkwind')?.name).toBe('Hawkwind');
      expect(api.lifecycle.setTimeout).toHaveBeenCalledTimes(1);
      expect(api.lifecycle.event).toHaveBeenCalledTimes(1);
      expect(api.protocol.mobileIncoming).not.toHaveBeenCalled();
      expect(api.log.mock.calls.filter(([line]) => /failed|threw/.test(line))).toEqual([]);
    } finally { dispose(); }
  }, 20_000);

  it('fills both Britain bank roles before the first tick and only replaces the missing one after a restart', () => {
    const first = fixture();
    const opts = { facets: [1], fileFilter: 'banker/minter' };
    const id = 'xml-1-1427-1683-4786';
    const staff = api => [...api.spawner.groups.get(id).spawnedSerials].map(s => api.world.mobiles.get(s));
    let restored;
    try {
      const { api } = first;
      const { world, spawner } = api;
      spawner.maxGroupsPerTick = 1;
      spawner.setDensity(0.1);
      const wild = spawner.add({ id: 'due-wild', map: 1, kinds: ['rat'], maxCount: 1,
        rect: { x1: 10, x2: 12, y1: 10, y2: 12 }, respawnMs: [1000, 1000], nextSpawnAt: 1 });
      applyXmlSpawners(api, opts);
      expect(primeVendorSpawners(api, { facets: [0] })).toBe(0);
      expect(primeVendorSpawners(api, opts)).toBeGreaterThanOrEqual(2);
      expect(primeVendorSpawners(api, opts)).toBe(0);
      expect(wild.spawnedSerials.size).toBe(0);
      expect(wild.nextSpawnAt).toBe(1);
      const pair = staff(api);
      expect(spawner.groups.get(id).centreZ).toBe(0);
      expect(pair.map(m => m.npcKind).sort()).toEqual(['banker', 'minter']);
      for (const mob of pair) {
        expect(Math.abs(mob.z)).toBeLessThanOrEqual(8);
        expect(mob).toMatchObject({ vendorKind: 'banker', _listensToSpeech: true, npcRole: 'banker' });
        expect(mob._speechKeywords).toContain('bank');
        expect(hasNpcClothing(api, mob)).toBe(true);
        if (landProvider.landAt(1, mob.x, mob.y)) {
          expect(resolveStep(1, mob.x, mob.y, mob.z, mob.x, mob.y)).toBe(mob.z);
        }
      }
      const minter = pair.find(m => m.npcKind === 'minter');
      minter.z = 20; // legacy save put a teller on the roof
      world.destroyMobile(pair.find(m => m !== minter).serial);
      first.dispose();
      restored = fixture(world);
      const next = restored.api;
      applyXmlSpawners(next, { restoreOnly: true });
      expect(next.world._xmlSpawnersApplied.size).toBe(world._xmlSpawnersApplied.size);
      expect(primeVendorSpawners(next)).toBe(1);
      expect(staff(next).map(m => m.npcKind).sort()).toEqual(['banker', 'minter']);
      expect(staff(next).find(m => m.serial === minter.serial)?.npcRole).toBe('banker');
      expect(Math.abs(next.world.mobiles.get(minter.serial).z)).toBeLessThanOrEqual(8);
      expect(primeVendorSpawners(next)).toBe(0);
      deleteXmlSpawners(next, opts);
      expect(next.world.mobiles.size).toBe(0);
      expect(next.world.items.size).toBe(0);
    } finally { (restored ?? first).dispose(); }
  });

  it('places every regional character on its own map and scopes removal to the requested facet', () => {
    const { api, dispose } = fixture();
    try {
      const entries = data('world/regional-npcs');
      const { world } = api;
      const legacy = api.vendors.spawnAt('wanderer', { name: 'Chief Maklak', map: 1, x: 1495, y: 1635, z: 0 });
      legacy._regionalId = 'Eodon Maklak';
      expect(placeRegionalNpcs(api)).toEqual({ placed: entries.length - 1, skipped: 1, errors: [] });
      expect(legacy.map).toBe(5);
      const actors = new Map([...world.mobiles.values()].map(m => [m._regionalId, m]));
      expect(actors.size).toBe(entries.length);
      expect(actors.get('Lakeshire Innkeeper').map).toBe(2);
      expect(actors.get('Makoto Bonsai Master').map).toBe(4);
      for (const entry of entries) {
        if (entry.region.startsWith('eodon-')) expect(actors.get(entry.id).map).toBe(5);
      }
      expect(placeRegionalNpcs(api).placed).toBe(0);
      expect(deleteRegionalNpcs(api, { facets: [2] }).removed).toBe(1);
      expect(world.mobiles.size).toBe(entries.length - 1);
    } finally { dispose(); }
  });

  it('moves a stranded caravan back to land on restore, keeping its banker and any roaming actors', () => {
    const world = new World();
    const spawn = x => Object.assign(world.createMobile({ map: 1, x, y: 1327, z: 0 }), {
      spawnerId: 'camp-merchant-1', homeX: 2088, homeY: 1327, homeZ: 0, vendorKind: 'banker',
    });
    const banker = spawn(2088);
    const roaming = spawn(2027);
    const follower = Object.assign(spawn(2086), { controlMaster: 55 });
    const { api, dispose } = fixture(world);
    try {
      const restored = api.world.mobiles.get(banker.serial);
      expect(restored).toMatchObject({ vendorKind: 'banker', _listensToSpeech: true, map: 1 });
      expect(restored.y).toBeLessThanOrEqual(1300);
      expect(restored.homeY).toBe(restored.y);
      expect(api.world.mobiles.get(roaming.serial).x).toBe(2027);
      expect(api.world.mobiles.get(follower.serial).y).toBe(1327);
      for (const group of api.spawner.groups.values()) {
        expect(group.walkable, group.id).toBe(true);
        const { x1, y1, x2, y2 } = group.rect;
        if (!landProvider.landAt(group.map, x1, y1)) continue;
        let floor = false;
        for (let x = x1; !floor && x <= x2; x += 10) {
          for (let y = y1; !floor && y <= y2; y += 10) {
            const pos = api.spawner.findCivicPosition({ x, y, map: group.map });
            floor = pos && pos.x >= x1 && pos.x <= x2 && pos.y >= y1 && pos.y <= y2;
          }
        }
        expect(floor, group.id).toBe(true);
      }
    } finally { dispose(); }
  });

  it('keeps imported chest ownership through a save, restore and XmlWipe', () => {
    const world = new World();
    const item = world.createItem({ itemId: 0x09ab, map: 1 });
    Object.assign(item, { script: 'treasure-chest', _xmlTreasureId: 'xml-treasure-1-1-2-1-9', isDecoration: true });
    world._treasureChestsApplied.add(item._xmlTreasureId);
    const restored = new World();
    restoreWorld(restored, splitSnapshot(world).items);
    expect(restored.items.get(item.serial)?._xmlTreasureId).toBe(item._xmlTreasureId);
    deleteXmlSpawners({ world: restored }, { facets: [1] });
    expect(restored.items.has(item.serial)).toBe(false);
  });

  it.each([
    [1, 5395, 126, 'Shame'], [1, 5456, 1862, 'Covetous'], [1, 5825, 599, 'Wrong'],
    [1, 5905, 22, 'Hythloth'], [1, 6308, 892, 'Painted Caves'], [3, 324, 64, 'Doom'],
    [3, 423, 430, 'Doom Gauntlet'],
    [4, 735, 1255, 'Zento'], [4, 1169, 998, 'Isamu-Jima'], [4, 270, 628, 'Homare-Jima'],
    [5, 750, 3440, 'Royal City'], [5, 946, 72, 'Stygian Abyss'],
    [5, 1128, 1207, 'Underworld'], [5, 35, 236, 'Tomb of Kings'],
  ])('finds the correct region on facet %i at %i,%i (%s)', (map, x, y, name) => {
    const regions = new RegionRegistry();
    registerRegions({ regions });
    expect(regions.primary(map, x, y)?.name).toBe(name);
    if (['Zento', 'Royal City'].includes(name)) expect(regions.isGuarded(map, x, y)).toBe(true);
  });

  it('places Doom levers on Malas and restores a closed puzzle after a mid-solve restart', () => {
    const world = new World();
    world._createWorldDone = false;
    const api = { world, systems: { doomLeverPuzzle } };
    const dispose = registerLevers(api);
    try {
      expect(applyRegisteredWorldContent(api, { facets: [1] }).added).toBe(0);
      expect(applyRegisteredWorldContent(api, { facets: [3] }).added).toBe(5);
      const lever = [...world.items.values()].find(i => i._leverIndex === 0);
      const seal = [...world.items.values()].find(i => i.name === 'Doom Gauntlet Seal');
      expect(lever).toMatchObject({ map: 3, x: 316, y: 64, z: 5 });
      expect(seal).toMatchObject({ map: 3, x: 324, y: 64, z: -1 });
      const puzzle = doomLeverPuzzle.getLeverPuzzle('doom-entrance');
      puzzle.secret = [true, false, false, false];
      puzzle.setLever(0, true);
      expect(seal.door.isOpen).toBe(true);
      expect(applyRegisteredWorldContent(api).added).toBe(0);
      expect(seal.door.isOpen).toBe(true);
      const restored = new World();
      restoreWorld(restored, snapshotWorld(world));
      restored._createWorldDone = false;
      const api2 = { world: restored, systems: { doomLeverPuzzle } };
      const dispose2 = registerLevers(api2);
      try {
        expect(applyRegisteredWorldContent(api2).added).toBe(0);
        expect(restored.items.get(seal.serial).door.isOpen).toBe(false);
      } finally { dispose2(); }
    } finally { dispose(); }
  });

  it('restores the Tokuno master, harvest timestamps and bonsai and only trades for a delivered reward', () => {
    const world = new World();
    world._createWorldDone = false;
    const player = world.createMobile({ ...data('world/spawns/tokuno-sky-garden').center, isPlayer: true });
    const pack = world.createItem({ itemId: 0x0e75, parent: player.serial, layer: 21 });
    let command;
    const giveItem = vi.fn(() => null);
    const api = {
      world, game: { mobile: { giveItem } },
      commands: { register(cmd) { command = cmd; }, unregister() {} },
    };
    const dispose = registerSkyGarden(api);
    try {
      expect(applyRegisteredWorldContent(api, { facets: [3] }).added).toBe(0);
      expect(applyRegisteredWorldContent(api, { facets: [4] }).added).toBe(1);
      const tree = world.createItem({ itemId: 10460, map: 4, x: 800, y: 1213, z: 25 });
      Object.assign(tree, { _skyGardenTree: true, _skyGardenOwner: player.serial, _skyGardenLastHarvestAt: Date.now() });
      for (let i = 0; i < 5; i++) world.createItem({ itemId: 10460, parent: pack.serial })._skyGardenBonsai = true;
      restoreWorld(world, snapshotWorld(world));
      expect(applyRegisteredWorldContent(api).added).toBe(0);
      const sender = world.mobiles.get(player.serial);
      const state = { sendSystemMessage: vi.fn() };
      command.run({ sender, state, args: ['harvest'] });
      expect(state.sendSystemMessage).toHaveBeenLastCalledWith(expect.stringContaining('Not ready'));
      command.run({ sender, state, args: ['turnin'] });
      expect(giveItem).toHaveBeenCalledTimes(1);
      expect([...world.items.values()].filter(i => i._skyGardenBonsai)).toHaveLength(5);
      const reward = {};
      giveItem.mockReturnValueOnce(reward);
      command.run({ sender, state, args: ['turnin'] });
      expect(reward.tokunoArtifact).toBe(true);
      expect([...world.items.values()].some(i => i._skyGardenBonsai)).toBe(false);
    } finally { dispose(); }
  });

  it('makes all Doom keys obtainable, usable from nested bags after restart and unregisters the kill hook', () => {
    const cfg = data('world/spawns/doom-gauntlet');
    const world = new World();
    world._createWorldDone = false;
    const player = world.createMobile({ ...cfg.darkAltar, isPlayer: true, name: 'Aria' });
    const pack = world.createItem({ itemId: 0x0e75, parent: player.serial, layer: 21 });
    const bag = world.createItem({ itemId: 0x0e76, parent: pack.serial });
    let command, kill;
    const removeHook = vi.fn();
    const api = {
      world, regions: new RegionRegistry(), spawner: new Spawner(world, () => null),
      commands: { register(cmd) { command = cmd; }, unregister() {} },
      corpse: { addKillHook(fn) { kill = fn; return removeHook; } },
    };
    registerRegions(api);
    registerDefault(api);
    const dispose = registerDoom(api);
    const kinds = api.spawner.groups.get('doom-gauntlet').kinds.map(([kind]) => kind);
    for (const key of cfg.gauntletKeys) {
      expect(kinds).toContain(key.bossKind);
      kill(world, { ...cfg.darkFather, kind: key.bossKind }, player);
    }
    const keys = [...world.items.values()].filter((item) => item._gauntletKey);
    expect(keys).toHaveLength(10);
    for (const key of keys) key.parent = bag.serial;
    restoreWorld(world, snapshotWorld(world));
    const sendSystemMessage = vi.fn();
    command.run({ args: ['summon'], sender: world.mobiles.get(player.serial), state: { sendSystemMessage } });
    expect(sendSystemMessage).toHaveBeenCalledWith('The Dark Father materializes!');
    expect([...world.mobiles.values()].find((m) => m._doomBoss)).toMatchObject(cfg.darkFather);
    expect(keys.some(({ serial }) => world.items.has(serial))).toBe(false);
    dispose();
    expect(removeHook).toHaveBeenCalledTimes(1);
  });
});
