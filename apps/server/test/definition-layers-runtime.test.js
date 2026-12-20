import fs from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import * as protocol from '@uo/protocol';
import { ScriptRuntime } from '../src/scripts.js';
import { createScriptGameApi } from '../src/script-game-api.js';
import registerData from '../../scripts/src/data.js';
import { registerMobileTypes } from '../../scripts/src/_mobile-types.js';
import registerAggressive from '../../scripts/src/npcs/ai/aggressive.js';
import registerVendors from '../../scripts/src/npcs/vendors/vendor.js';
import registerBanker from '../../scripts/src/npcs/vendors/banker.js';
import * as items from '../src/content/items/index.js';
import * as templates from '../src/world/templates.js';
import { NpcRegistry } from '../src/world/npcs.js';
import { MonsterRegistry } from '../src/world/monsters.js';
import { World } from '../src/world/world.js';
import { resolveItemType } from '../src/world/item-types.js';
import { studioForItem } from '../src/world/item-studio.js';
import { rehydrateWorldItemDefinitions } from '../src/world/items.js';
import { snapshotWorld, restoreWorld } from '../src/world/persistence.js';
import { killMobile, setLootRegistry } from '../src/corpse.js';
import { effectiveResistance } from '../src/world/attributes.js';
import { applyNpcOutfit } from '../../scripts/src/npcs/vendors/_spawn.js';
import { chooseOutfitVariant } from '../../scripts/src/_studio-outfits.js';

const point = { map: 1, x: 120, y: 80, z: 0 };
const disposers = [];
afterEach(() => {
  for (const dispose of disposers.splice(0).reverse()) dispose();
});

function fixture() {
  const root = fs.mkdtempSync(join(tmpdir(), 'nodeuo-definitions-'));
  disposers.push(() => fs.rmSync(root, { force: true, recursive: true }));
  const commands = new Map();
  const api = {
    templates, catalog: { items }, world: new World(), ctx: {}, spawner: {},
    npcs: new NpcRegistry(), monsters: new MonsterRegistry(), log: vi.fn(),
    vendors: { register: vi.fn() }, combat: {}, protocol: {},
    ai: { registerBehavior: vi.fn(), unregisterBehavior: vi.fn(), behaviors: new Map([['wander', {}]]), attach: vi.fn() },
    commands: { register: cmd => commands.set(cmd.name, cmd), unregister: key => commands.delete(key) },
    names: { pickForMob: () => 'An unrelated random name' },
  };
  function write(relative, data) {
    fs.mkdirSync(join(root, relative, '..'), { recursive: true });
    fs.writeFileSync(join(root, relative + '.json'), JSON.stringify(data));
  }
  function load() {
    const unload = registerData(api, join(root, 'config'));
    disposers.push(unload);
    return () => { disposers.splice(disposers.indexOf(unload), 1); unload(); };
  }
  function spawn(command, ...args) {
    const before = api.world.mobiles.size;
    commands.get(command).run({ sender: point, world: api.world, state: { sendSystemMessage: vi.fn() } }, args);
    expect(api.world.mobiles.size).toBe(before + 1);
    return [...api.world.mobiles.values()].at(-1);
  }
  return { root, api, write, load, spawn };
}

const tunic = {
  definitionId: 'studio.test.layered', artId: 0x1517, name: 'Cotton tunic', hue: 35,
  script: null, weight: 1, equipLayer: 5, clothing: true, slot: 'shirt',
};
const edited = {
  ...tunic, artId: 0x1efd, name: 'Jade tunic', hue: 98, weight: 4, equipLayer: 13,
  slot: 'torso', paperdollGumpId: 50321, classicAnimationId: 321, originalsAnimationItemId: 0x1efd,
  itemStudio: { statBonuses: { str: 7 } },
};

it('restores a shipped template, applied bonuses and appearance on saved copies without resetting player state', () => {
  const { api, write, load } = fixture();
  const { world } = api;
  write('config/items', [tunic]);
  let unload = load();
  const wearer = world.createMobile(point);
  const old = templates.spawn(world, tunic.definitionId, { ...point, parent: wearer.serial, layer: 5 });
  expect(old._studioDefaults).toBeUndefined();
  unload();
  write('local/overrides/items', [edited]);
  unload = load();
  rehydrateWorldItemDefinitions(world);
  expect(old).toMatchObject({ name: edited.name, hue: 98, layer: 13, weight: 4, paperdollGumpId: 50321 });
  expect(studioForItem(old).statBonuses).toEqual({ str: 7 });
  const named = templates.spawn(world, tunic.definitionId, { ...point, hue: 77 });
  named.name = 'A personal engraving';
  named.itemId = 220; // stateful graphic flip
  const saved = JSON.parse(JSON.stringify(snapshotWorld(world)));
  unload();
  write('local/overrides/items', []);
  load();
  const restored = new World();
  restoreWorld(restored, saved);
  rehydrateWorldItemDefinitions(restored);
  const copy = restored.items.get(old.serial);
  expect(copy).toMatchObject({ name: tunic.name, hue: 35, layer: 5, weight: 1, slot: 'shirt',
    artId: tunic.artId, itemId: tunic.artId, equipLayer: 5, paperdollGumpId: 0,
    classicAnimationId: 0, originalsAnimationItemId: 0 });
  expect(copy._studioDefaults).toBeUndefined();
  expect(studioForItem(copy)).toBeUndefined();
  expect(restored.items.get(named.serial)).toMatchObject({ name: named.name, hue: 77, itemId: 220, artId: tunic.artId });
  expect(rehydrateWorldItemDefinitions(restored).items).toBe(0);
});

it('keeps script defaults and hooks accessible while a local edit takes priority in both item registries', () => {
  const { api, write, load } = fixture();
  const id = edited.definitionId;
  write('local/overrides/items', [edited]);
  write('local/custom/items', [{ ...tunic, definitionId: 'studio.new' }]);
  const unload = load();
  const onCreate = vi.fn();
  const effect = vi.fn();
  const native = items.registerItem({ ...tunic, effect });
  templates.registerTemplate({ ...tunic, onCreate });
  disposers.push(() => { templates.unregisterTemplate(id); items.unregisterItem(id, native); });
  expect(items.defaultItemDefinitions()).toContain(native);
  expect(items.defaultItemDefinitions().some(t => t.definitionId === 'studio.new')).toBe(false);
  expect(items.getItem(id)).toMatchObject({ effect, artId: edited.artId });
  expect(resolveItemType(id)).toMatchObject({ artId: edited.artId });
  expect(templates.getDefaultTemplate(id).artId).toBe(tunic.artId);
  expect(templates.spawn(api.world, id, point)).toMatchObject({ name: edited.name, itemId: edited.artId });
  expect(onCreate).toHaveBeenCalledOnce();
  unload();
  expect(items.getItem(id)).toBe(native);
  expect(templates.getTemplate(id).artId).toBe(tunic.artId);
  expect(templates.getTemplate('studio.new')).toBeUndefined();
});

it('keeps script and imported mobile IDs in the default layer and switches their active aliases on restore', () => {
  const { api, write, load } = fixture();
  write('local/overrides/npcs', [{ definitionId: 'test-elder', name: 'Iris', bodyId: 605 }]);
  write('local/overrides/monsters', [{ definitionId: 'test-beast', name: 'Aeris', bodyId: 85 }]);
  const unload = load();
  disposers.push(registerMobileTypes(api, [
    { kind: 'test-elder', name: 'Ada', body: 400, role: 'npc', servuoClass: 'OldVillager' },
  ]));
  api.monsters.register({ kind: 'test-beast', body: 22, servuoClass: 'OldBeast' });
  expect(api.npcs.defaultDefinitions()[0].bodyId).toBe(400);
  expect(api.npcs.get('OldVillager').bodyId).toBe(605);
  expect(api.monsters.defaultDefinitions()[0].bodyId).toBe(22);
  expect(api.monsters.get('OldBeast').bodyId).toBe(85);
  expect(api.monsters.variants(22)).toEqual([]);
  expect(api.npcs.kinds()).toEqual(['test-elder']);
  unload();
  expect(api.npcs.get('OldVillager').bodyId).toBe(400);
  expect(api.monsters.get('OldBeast').bodyId).toBe(22);
});

it('spawns local NPC and monster definitions from distinct catalogues, including service shortcuts and outfits', () => {
  const { api, write, load, spawn } = fixture();
  const banker = { definitionId: 'banker', name: 'Nina', bodyId: 401, vendorKind: 'banker', behavior: 'banker',
    title: 'the teller', hue: 21, outfit: [{ template: tunic.definitionId, hue: 25 }],
    stats: { str: [65, 65], int: 95, hp: 100, hpMax: 190 }, dex: 85, flags: ['invulnerable'] };
  write('config/npcs', [{ ...banker, name: 'Tina' }]);
  write('local/overrides/npcs', [banker]);
  write('local/custom/items', [tunic]);
  write('local/custom/npcs', [{ ...banker, definitionId: 'test-merchant', bodyId: 667 }]);
  write('local/custom/monsters', [{ definitionId: 'test-beast', name: 'Black thorn', bodyId: 605, ai: 'wander',
    hue: 54, hp: 89, hpMax: 103, dex: 72, notoriety: 6, loot: 'gold', gold: [21, 21], outfit: 'none',
    ar: 42, fame: 1900, karma: -2300, resists: { phys: 30, fire: 40, pois: 14, engy: 45 } }]);
  load();
  disposers.push(registerAggressive(api), registerBanker(api), registerVendors(api));
  for (const npc of [spawn('spawnnpc', 'test-merchant'), spawn('banker'),
    api.ctx.spawnFactory(api.world, 'test-merchant', point)]) {
    expect(npc).toMatchObject({ name: 'Nina', vendorKind: 'banker', title: 'the teller',
      aiBehavior: 'banker', str: 65, int: 95, dex: 85, hp: 100, hpMax: 190, invulnerable: true });
    expect(npc._speechKeywords).toContain('bank');
    expect([...api.world.items.values()].filter(i => i.parent === npc.serial))
      .toMatchObject([{ itemId: tunic.artId, layer: 5, hue: 25 }]);
  }
  const mob = spawn('spawnmob', 'test-beast');
  expect(mob).toMatchObject({ name: 'Black thorn', body: 605, hue: 54, hp: 89, hpMax: 103, dex: 72,
    lootTable: 'gold', gold: 21, aiBehavior: 'wander', armor: 42, fame: 1900, karma: -2300 });
  mob.armor += 13; // a temporary buff
  const restored = new World();
  restoreWorld(restored, JSON.parse(JSON.stringify(snapshotWorld(api.world))));
  const saved = restored.mobiles.get(mob.serial);
  expect(saved.armor).toBe(42);
  expect(effectiveResistance(saved)).toMatchObject({ physical: 30, fire: 40, poison: 14, energy: 45 });
  expect(api.npcs.defaultDefinitions().map(t => t.name)).toEqual(['Tina']);
});

it('resolves native script shields and library clothing for a custom outfit, including paperdoll art', () => {
  const { api } = fixture();
  const shield = items.registerItem({ definitionId: 'legacy.shield', artId: 0x1b72, kind: 'shield', layer: 11 });
  disposers.push(() => items.unregisterItem(shield.definitionId, shield));
  api.itemTypes = { resolve: id => id === 'library.shirt' ? { definitionId: id, artId: 0x1517, equipLayer: 5,
    paperdollGumpId: 50211, paperdollFemaleGumpId: 60211 } : null };
  const mob = api.world.createMobile({ ...point, body: 401 });
  applyNpcOutfit(api, mob, [{ template: 'legacy.shield' }, { template: 'library.shirt' }], { authored: true });
  expect([...api.world.items.values()]).toMatchObject([
    { definitionId: 'legacy.shield', layer: 2, equipLayer: 2, itemId: 0x1b72 },
    { definitionId: 'library.shirt', layer: 5, equipLayer: 5, paperdollGumpId: 50211, paperdollFemaleGumpId: 60211 },
  ]);
});

it('keeps the trade apron when only a smith’s title changes and honours a new preset', () => {
  const { api, write, load, spawn } = fixture();
  const smith = { definitionId: 'blacksmith', vendorKind: 'blacksmith', bodyId: 400, outfit: 'warrior' };
  write('config/npcs', [smith]);
  write('local/overrides/npcs', [{ ...smith, title: 'the master smith' }]);
  const unload = load();
  disposers.push(registerVendors(api));
  const layers = mob => [...api.world.items.values()].filter(i => i.parent === mob.serial).map(i => i.layer);
  expect(api.vendors.automaticOutfit('blacksmith')).toContainEqual(expect.objectContaining({ template: 'full-apron' }));
  expect(layers(spawn('spawnnpc', 'blacksmith'))).toContain(17);
  unload();
  write('local/overrides/npcs', [{ ...smith, outfit: 'mage' }]);
  load();
  expect(layers(spawn('spawnnpc', 'blacksmith'))).toContain(22);
});

const outfits = { variants: [
  { name: 'Day', weight: 1, items: [{ template: tunic.definitionId, hue: 0 }, { itemId: 0x170b, layer: 3, hue: 12 }] },
  { name: 'Night', weight: 3, items: [{ itemId: 0x1f03, layer: 22, hue: 35 }, { itemId: 0x1718, layer: 6, hue: 44 }] },
] };

it('draws one complete outfit by relative weight without consuming randomness for a single choice', () => {
  const [day, night] = outfits.variants;
  for (const [roll, expected] of [[0, day], [0.24999, day], [0.25, night], [0.99999, night]]) {
    const random = vi.fn(() => roll);
    expect(chooseOutfitVariant(outfits, random)).toBe(expected);
    expect(random).toHaveBeenCalledOnce();
  }
  const random = vi.fn();
  expect(chooseOutfitVariant({ variants: [night] }, random)).toBe(night);
  for (const bad of [null, 'none', [], { variants: [] }, { variants: [{ ...day, weight: 0 }] }]) {
    expect(chooseOutfitVariant(bad, random)).toBeNull();
  }
  expect(random).not.toHaveBeenCalled();
});

it('uses each profession’s pool at spawn and keeps service defaults, appearance and explicit placements intact', () => {
  const { api, write, load, spawn } = fixture();
  const banker = { definitionId: 'banker', bodyId: 400, vendorKind: 'banker', behavior: 'banker',
    outfit: 'noble', hue: 33770, title: 'the banker' };
  const mage = { definitionId: 'mage', name: 'a mage', bodyId: 605, vendorKind: 'mage',
    behavior: 'vendor', outfit: 'mage', hue: 302, title: 'the mage' };
  const farmer = { definitionId: 'farmer', bodyId: 401, vendorKind: 'farmer', outfit: 'peasant' };
  write('config/npcs', [banker, mage, farmer]);
  write('local/overrides/npcs', [
    { ...banker, outfit: outfits },
    { ...mage, outfit: { variants: [outfits.variants[1]] } },
    { ...farmer, outfit: { variants: [{ name: 'Field', weight: 1, items: [{ itemId: 0x1716, layer: 6 }] }] } },
  ]);
  write('local/custom/npcs', [{ ...banker, definitionId: 'test.gargoyle', name: 'Mira', bodyId: 667, outfit: outfits }]);
  write('local/custom/items', [{ ...tunic, defaultHue: 123, originalsAnimationItemId: 0x1517, paperdollGumpId: 50211 }]);
  load();
  disposers.push(registerAggressive(api), registerBanker(api), registerVendors(api));
  const random = vi.spyOn(Math, 'random').mockReturnValue(0);
  disposers.push(() => random.mockRestore());
  const worn = mob => [...api.world.items.values()].filter(i => i.parent === mob.serial);
  for (const teller of [spawn('banker'), api.vendors.spawnAt('banker', point), api.vendors.spawnAt('Minter', point)]) {
    expect(teller._speechKeywords).toContain('bank');
    expect(teller).toMatchObject({ title: 'the banker', body: 400, hue: 33770 });
    expect(worn(teller)).toMatchObject([
      { definitionId: tunic.definitionId, hue: 0, layer: 5, paperdollGumpId: 50211, originalsAnimationItemId: 0x1517 },
      { itemId: 0x170b, hue: 12, layer: 3 },
    ]);
  }
  expect(spawn('banker')).toMatchObject({ invulnerable: true, notoriety: 7 });
  const custom = spawn('spawnnpc', 'test.gargoyle');
  expect(custom).toMatchObject({ name: 'Mira', body: 667, vendorKind: 'banker' });
  expect(worn(custom)).toMatchObject([{ layer: 5 }, { layer: 3 }]);
  const wizard = api.ctx.spawnFactory(api.world, 'mage', { ...point, spawnAs: 'vendor' });
  expect(wizard).toMatchObject({ name: 'An unrelated random name', body: 605, title: 'the mage', hue: 302 });
  expect(worn(wizard)).toMatchObject(outfits.variants[1].items);
  expect(worn(api.vendors.spawnAt('farmer', point))).toMatchObject([{ itemId: 0x1716, layer: 6 }]);
  const fixed = [{ itemId: 0x1517, layer: 5, hue: 83 }];
  const placed = api.vendors.spawnAt('banker', { ...point, body: 401, name: 'Ada', outfit: fixed });
  expect(placed).toMatchObject({ body: 401, name: 'Ada' });
  expect(worn(placed)).toMatchObject(fixed);
  expect(worn(api.vendors.spawnAt('banker', { ...point, body: 59 }))).toEqual([]);
  random.mockReturnValue(0.9);
  expect(worn(spawn('spawnnpc', 'banker'))).toMatchObject(outfits.variants[1].items);
});

it('keeps partial outfits of vendors and humanoid mobs through profile restore and world reload', () => {
  const { api, write, load, spawn } = fixture();
  const farmer = { definitionId: 'farmer', bodyId: 400, vendorKind: 'farmer', outfit: 'peasant' };
  const mage = { definitionId: 'test.mage', name: 'a mage', bodyId: 606, ai: 'melee', hp: 100, hue: 45 };
  write('config/npcs', [farmer]);
  write('config/monsters', [mage]);
  write('local/overrides/npcs', [{ ...farmer, outfit: outfits }]);
  write('local/overrides/monsters', [{ ...mage, outfit: outfits }]);
  write('local/custom/items', [tunic]);
  const unload = load();
  const disposeAi = registerAggressive(api), disposeVendors = registerVendors(api);
  const random = vi.spyOn(Math, 'random').mockReturnValue(0);
  disposers.push(() => random.mockRestore());
  const npc = spawn('spawnnpc', 'farmer');
  const mob = spawn('spawnmob', mage.definitionId);
  expect(mob).toMatchObject({ name: 'An unrelated random name', body: 606, hue: 45 });
  const inventory = world => [...world.items.values()].map(({ serial, parent, layer, itemId, hue }) =>
    ({ serial, parent, layer, itemId, hue }));
  const original = inventory(api.world);
  for (const actor of [npc, mob]) {
    expect(original.filter(row => row.parent === actor.serial)).toMatchObject([{ layer: 5, hue: 0 }, { layer: 3, hue: 12 }]);
  }
  disposeAi();
  disposeVendors();
  random.mockReturnValue(0.9);
  // An old placement without any outfit marker must not draw a new
  // variant when the edited definition is loaded for the first time.
  const legacy = api.world.createMobile({ ...point, body: 400 });
  legacy.vendorKind = 'farmer';
  const next = new World();
  restoreWorld(next, JSON.parse(JSON.stringify(snapshotWorld(api.world))));
  api.world = next;
  const stopAi = registerAggressive(api), stopVendors = registerVendors(api);
  expect(inventory(next)).toEqual(original);
  next.destroyMobile(legacy.serial);
  stopAi();
  stopVendors();
  unload();
  write('local/overrides/npcs', []);
  write('local/overrides/monsters', []);
  load();
  disposers.push(registerAggressive(api), registerVendors(api));
  expect(inventory(next)).toEqual(original);
  const fresh = spawn('spawnnpc', 'farmer');
  expect(inventory(next).filter(i => i.parent === fresh.serial).map(i => i.layer)).toContain(4);
});

it('rolls explicit drops and named rare tables independently while the live loot registry is active', () => {
  const { api, write, load, spawn } = fixture();
  write('local/custom/monsters', [{ definitionId: 'test-loot', name: 'Sentry', bodyId: 85, hp: 90, rare: true,
    loot: [{ itemId: 0xf0a, min: 4, max: 4, chance: 1 }, { itemId: 0xf0b, min: 2, max: 2, chance: 0 }] }]);
  load();
  disposers.push(registerAggressive(api));
  const registry = { roll: vi.fn(() => []) };
  setLootRegistry(registry);
  disposers.push(() => setLootRegistry(null));
  const mob = spawn('spawnmob', 'test-loot');
  killMobile(api.world, mob);
  expect(registry.roll).toHaveBeenCalledOnce();
  expect(registry.roll.mock.calls[0][2]).toBe('boss-rare-drop');
  const drops = [...api.world.items.values()].filter(item => item.originKind === 'loot');
  expect(drops).toMatchObject([{ itemId: 0xf0a, amount: 4 }]);
});

it('reloads a civic outfit and goods in an existing shop without replenishing it or changing its prices', async () => {
  const { root, api, write } = fixture();
  const shops = new Map();
  const { world } = api;
  const shirt = { ...tunic, definitionId: 'shirt' };
  const bandage = { definitionId: 'bandage', name: 'bandage', artId: 0xe21, hue: 0, script: 'bandage' };
  write('config/items', [shirt, bandage]);
  // Run the real generation/disposal path around a private data directory.
  fs.writeFileSync(join(root, 'data.js'), 'export default api => api.registerData(api);');
  fs.writeFileSync(join(root, 'vendor.js'), 'export default api => api.registerVendors(api);');
  const runtime = new ScriptRuntime(root, {
    ...api, protocol, game: createScriptGameApi({ world }), itemTypes: { resolve: resolveItemType },
    vendors: { get: serial => shops.get(serial), register: shop => shops.set(shop.vendorSerial, shop) },
    registerData: scoped => registerData(scoped, join(root, 'config')), registerVendors,
  });
  world.events.on('scripts:reloaded', () => rehydrateWorldItemDefinitions(world));
  try {
    await runtime.load();
    expect(runtime.profile.errors).toEqual([]);
    const shopkeeper = runtime.api.vendors.spawnAt('provisioner', point);
    const stock = shops.get(shopkeeper.serial);
    const goods = stock.listStock().find(entry => entry.definitionId === 'bandage');
    const worn = [...world.items.values()].find(i => i.parent === shopkeeper.serial && i.layer === 5);
    expect(worn.itemId).toBe(shirt.artId);
    goods.currentStock = goods.amount = 7;
    goods.price = 11;
    write('local/overrides/items', [
      { ...shirt, artId: 0x1efd, paperdollGumpId: 53211 },
      { ...bandage, artId: 0xf0a, name: 'Blue gauze', hue: 55, script: null },
    ]);
    await runtime.load({ emitEvent: true });
    expect(worn).toMatchObject({ itemId: 0x1efd, paperdollGumpId: 53211 });
    expect(goods).toMatchObject({ itemId: 0xf0a, description: 'Blue gauze', price: 11, currentStock: 7 });
    const buyer = world.createMobile(point);
    const pack = world.createItem({ itemId: 0xe75, layer: 21, parent: buyer.serial, gumpId: 0x3c });
    stock.onBuy({ mobile: buyer, account: { accessLevel: 'Admin' }, sendSystemMessage: vi.fn(), send: vi.fn() },
      [{ serial: goods.serial, amount: 1 }]);
    const bought = [...world.items.values()].find(i => i.parent === pack.serial);
    expect(bought).toMatchObject({ name: 'Blue gauze', itemId: 0xf0a, hue: 55 });
    expect(bought.script).toBeFalsy();
    write('local/overrides/items', []);
    await runtime.load({ emitEvent: true });
    expect(goods).toMatchObject({ itemId: 0xe21, script: 'bandage', price: 11, currentStock: 6 });
    expect(worn).toMatchObject({ itemId: shirt.artId, paperdollGumpId: 0 });
    expect(bought).toMatchObject({ itemId: 0xe21, hue: 0, script: 'bandage' });
  } finally { await runtime.dispose(); }
});
