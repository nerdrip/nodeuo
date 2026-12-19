import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mobileIncoming } from '@uo/protocol';
import { World } from '../src/world/world.js';
import { createScriptGameApi } from '../src/script-game-api.js';
import { NpcRegistry } from '../src/world/npcs.js';
import { restoreWorld, snapshotWorld } from '../src/world/persistence.js';
import registerMobiles from '../../scripts/src/npcs/00-servuo-mobile-catalog.js';
import registerVendors from '../../scripts/src/npcs/vendors/vendor.js';
import registerNamed, { NAMED_NPCS } from '../../scripts/src/npcs/vendors/named.js';
import registerTrainer from '../../scripts/src/npcs/vendors/trainer.js';
import { applyNpcOutfit } from '../../scripts/src/npcs/vendors/_spawn.js';

const data = file => JSON.parse(readFileSync(new URL(`../../scripts/src/data/${file}.json`, import.meta.url)));
const point = { x: 100, y: 120, z: 5, map: 1 };
const disposers = [];
afterEach(() => {
  for (const dispose of disposers.splice(0).reverse()) dispose();
});

function fixture(previous) {
  const world = new World();
  if (previous) restoreWorld(world, JSON.parse(JSON.stringify(snapshotWorld(previous))));
  const commands = new Map();
  const shops = new Map();
  const api = {
    world, game: createScriptGameApi({ world }), npcs: new NpcRegistry(),
    commands: { register: cmd => commands.set(cmd.name, cmd), unregister: key => commands.delete(key) },
    vendors: { register: row => shops.set(row.vendorSerial, row) }, protocol: { mobileIncoming }, log: vi.fn(),
  };
  for (const row of data('config/npcs')) api.npcs.register(row);
  disposers.push(registerMobiles(api), registerNamed(api), registerVendors(api));
  return { api, commands, world, shops, worn: mob => [...api.game.inventory.equipped(mob)] };
}

describe('NPC clothing and identity', () => {
  it('covers humanoids in the NPC, shop, regional and named catalogs without a live item registry', () => {
    const { api, world, commands, worn } = fixture();
    const templates = new Map(data('config/items').filter(row => row.clothing).map(row => [row.artId, row.equipLayer]));
    const failures = [];
    function check(id, mob) {
      const items = worn(mob);
      if (![400, 401, 605, 606, 666, 667].includes(mob.body)) {
        if (items.length) failures.push([id, 'non-humanoid']);
        return;
      }
      const layers = new Set(items.map(item => item.layer));
      if (!layers.has(22) && (![5, 13, 17].some(layer => layers.has(layer))
        || ![4, 23, 24].some(layer => layers.has(layer)))) failures.push([id, 'uncovered']);
      if (items.length !== layers.size) failures.push([id, 'duplicate layers']);
      for (const item of items) {
        if (item.movable || (templates.has(item.itemId) && templates.get(item.itemId) !== item.layer)) {
          failures.push([id, item.itemId, item.layer]);
        }
      }
    }
    for (const id of new Set([...api.npcs.kinds(), ...api.vendors.kinds()])) check(id, api.vendors.spawnAt(id, point));
    for (const npc of data('world/regional-npcs')) check(npc.id, api.vendors.spawnAt(npc.vendorKind, { ...point, ...npc }));
    const state = { sendSystemMessage: vi.fn() };
    for (const id of Object.keys(NAMED_NPCS)) {
      const before = world.mobiles.size;
      commands.get('spawnnamed').run({ args: [id], sender: point, state });
      expect(world.mobiles.size).toBe(before + 1);
      const mob = [...world.mobiles.values()].at(-1);
      if (id === 'queen-zhah') expect(mob.body).toBe(667);
      check(id, mob);
    }
    expect(failures).toEqual([]);
    expect(api.log.mock.calls.filter(([line]) => /failed|threw/.test(line))).toEqual([]);
  });

  it('connects named merchants, bankers, healers and teachers to their advertised services', () => {
    const { api, commands, world, shops } = fixture();
    const skills = new Map(data('config/skills').map(skill => [skill.id, skill.name.toLowerCase()]));
    api.ai = { attach: vi.fn() };
    const state = { sendSystemMessage: vi.fn() };
    const trainers = [];
    for (const [id, cfg] of Object.entries(NAMED_NPCS)) {
      if (!['vendor', 'healer', 'banker', 'trainer'].includes(cfg.behavior)) continue;
      commands.get('spawnnamed').run({ args: [id], sender: point, state });
      const mob = [...world.mobiles.values()].at(-1);
      expect(mob, id).toMatchObject({
        name: cfg.name, body: cfg.body, npcKind: cfg.role, notoriety: 7, invulnerable: true,
        aiBehavior: cfg.behavior, _listensToSpeech: true,
      });
      if (cfg.behavior === 'vendor') {
        expect(shops.get(mob.serial)?.listStock().length, id).toBeGreaterThan(0);
        expect(mob._speechKeywords).toContain('buy');
      } else if (cfg.behavior === 'healer') {
        expect(mob.canHearGhosts).toBe(true);
        expect(mob._speechKeywords).toContain('resurrect');
      } else if (cfg.behavior === 'banker') {
        expect(mob._speechKeywords).toContain('bank');
      } else {
        expect(mob.teaches?.length, id).toBeGreaterThan(0);
        for (const skill of mob.teaches) {
          expect(skills.has(skill), id).toBe(true);
          expect(mob._speechKeywords, id).toContain(skills.get(skill));
        }
        trainers.push(mob);
      }
    }
    // Older [spawnnamed saves had no vendorKind and used text skill
    // names or omitted the teachable skills altogether.
    for (const serial of shops.keys()) delete world.mobiles.get(serial).vendorKind;
    for (const mob of trainers) {
      mob.teaches = mob.teaches.length > 1 ? mob.teaches.map(skill => skills.get(skill)) : undefined;
    }
    const next = fixture(world);
    next.api.ai = { attach: vi.fn() };
    disposers.push(registerTrainer(next.api));
    for (const trainer of trainers) {
      const mob = next.world.mobiles.get(trainer.serial);
      expect(next.api.ai.attach).toHaveBeenCalledWith(mob, 'trainer');
      expect(mob._speechKeywords).toEqual(trainer._speechKeywords);
    }
    expect(next.shops.size).toBe(shops.size);
  });

  it('sends one complete 0x78 on the GM shortcut, using the same clothes as a world spawn', () => {
    const { api, commands, world, worn } = fixture();
    const mobile = world.createMobile({ ...point, name: 'GM', body: 401 });
    const state = { mobile, send: vi.fn(), sendSystemMessage: vi.fn() };
    mobile.client = state;
    commands.get('armorer').run({ state });
    const smith = [...world.mobiles.values()].find(m => m.vendorKind === 'armorer');
    const clothing = worn(smith);
    expect(clothing.map(it => it.layer).sort((a, b) => a - b)).toEqual([3, 4, 5, 6, 12]);
    expect(state.send).toHaveBeenCalledTimes(1);
    expect(state.send).toHaveBeenCalledWith(mobileIncoming({ ...smith, equipment: clothing }));
    const remote = api.vendors.spawnAt('armorer', { ...point, map: 4 });
    expect(worn(remote).map(i => i.itemId)).toEqual(clothing.map(i => i.itemId));
    expect(state.send).toHaveBeenCalledTimes(1);
  });

  it('keeps concrete NPC identity and chooses the right outfit through ServUO aliases', () => {
    const { api, worn } = fixture();
    for (const [key, definitionId, vendorKind, layer, art] of [
      ['AnimalTrainer', 'animal-trainer', 'animal_trainer', 20, 0x1515],
      ['GypsyAnimalTrainer', 'gypsy-animal-trainer', 'animal_trainer', 20, 0x1515],
      ['GypsyBanker', 'gypsy-banker', 'banker', 17, 0x1f7b],
      ['Minter', 'minter', 'banker', 17, 0x1f7b],
      ['Banker-Female', 'banker-female', 'banker', 17, 0x1f7b],
      ['GargishWanderingHealer', 'gargish-wandering-healer', 'healer', 13, 0x406],
    ]) {
      expect(api.vendors.hasKind(key)).toBe(true);
      const npc = api.vendors.spawnAt(key, point);
      expect(npc).toMatchObject({ definitionId, vendorKind, npcKind: key.toLowerCase() });
      expect(worn(npc)).toContainEqual(expect.objectContaining({ layer, itemId: art }));
    }
  });

  it('repairs incomplete outfits once, preserving custom items and packs after restart', () => {
    const before = new World();
    const smith = before.createMobile({ ...point, name: 'Hank', body: 400 });
    smith.vendorKind = 'armorer';
    const pants = before.createItem({ itemId: 0x152e, hue: 123, parent: smith.serial, layer: 4 });
    const teller = before.createMobile({ ...point, name: 'Mary', body: 401 });
    teller.vendorKind = 'banker';
    const pack = before.createItem({ itemId: 0x0e75, parent: teller.serial, layer: 21 });
    const gargoyle = before.createMobile({ ...point, name: 'Yara', body: 667 });
    gargoyle.vendorKind = 'gargish_armorer';
    before.createItem({ itemId: 0x1517, parent: gargoyle.serial, layer: 5 });
    before.createItem({ itemId: 0x152e, parent: gargoyle.serial, layer: 4 });
    const first = fixture(before);
    expect(first.worn(smith).filter(i => i.layer === 4)).toMatchObject([{ serial: pants.serial, hue: 123 }]);
    expect(first.worn(smith).find(i => i.layer === 5)?.itemId).toBe(0x1517);
    expect(first.worn(teller).find(i => i.layer === 21)?.serial).toBe(pack.serial);
    expect(first.worn(teller).find(i => i.layer === 17)?.itemId).toBe(0x1f7b);
    expect(first.worn(gargoyle).find(i => i.layer === 13)?.itemId).toBe(0x405);
    expect(first.worn(gargoyle).find(i => i.layer === 7)?.itemId).toBe(0x407);
    const second = fixture(first.world);
    expect([...second.world.items.keys()]).toEqual([...first.world.items.keys()]);
  });

  it('distinguishes banking from trade and unbinds destroyed shops', () => {
    const world = new World();
    const shops = new Map();
    const api = {
      world, commands: { register() {}, unregister() {} },
      vendors: { register: row => shops.set(row.vendorSerial, row), unregister: serial => shops.delete(serial) },
    };
    disposers.push(registerVendors(api));
    const banker = api.vendors.spawnAt('banker', point);
    const gypsy = api.vendors.spawnAt('GypsyBanker', point);
    const local = api.vendors.spawnAt('wanderer', point);
    expect(shops.get(banker.serial).listStock().some(row => row.definitionId === 'CommodityDeed')).toBe(true);
    expect(gypsy._speechKeywords).toContain('bank');
    expect(shops.has(gypsy.serial)).toBe(false);
    expect(local._speechKeywords).not.toContain('buy');
    expect(shops.has(local.serial)).toBe(false);
    world.destroyMobile(banker.serial);
    expect(shops.size).toBe(0);
  });

  it('respects explicit equipment, opt-outs and occupied layers', () => {
    const { api, worn, world } = fixture();
    const mob = world.createMobile(point);
    applyNpcOutfit(api, mob, 'none');
    applyNpcOutfit(api, mob, 'naked');
    expect(worn(mob)).toEqual([]);
    const robe = { itemId: 0x1f03, layer: 22, hue: 457 };
    applyNpcOutfit(api, mob, [robe, { ...robe, hue: 125 }, { itemId: 0x0e75, layer: 21 }]);
    expect(worn(mob)).toMatchObject([robe]);
  });

  it('restores large saves in batches and ignores removed or replaced actors during a world rebuild', () => {
    const world = new World();
    const actors = Array.from({ length: 100 }, () =>
      Object.assign(world.createMobile(point), { vendorKind: 'armorer' }));
    const pending = [];
    const bound = new Map();
    const api = {
      world, commands: { register() {}, unregister() {} },
      vendors: { register: row => bound.set(row.vendorSerial, row) },
      lifecycle: { setImmediate: callback => pending.push(callback) },
    };
    disposers.push(registerVendors(api));
    expect(pending).toHaveLength(1);
    pending.shift()();
    expect(bound.size).toBeGreaterThan(0);
    expect(bound.size).toBeLessThan(actors.length);
    const removed = actors.at(-1);
    const reused = actors.at(-2);
    world.destroyMobile(removed.serial);
    world.mobiles.set(reused.serial, { ...reused, vendorKind: 'banker' });
    const incoming = api.vendors.spawnAt('banker', point);
    expect(bound.has(incoming.serial)).toBe(true);
    while (pending.length) pending.shift()();
    expect(bound.size).toBe(actors.length - 1);
    for (const { serial } of [removed, reused]) {
      expect(bound.has(serial)).toBe(false);
      expect([...world.items.values()].some(i => i.parent === serial)).toBe(false);
    }
    const stock = bound.get(actors[0].serial).listStock();
    stock[0].amount = 0;
    expect(bound.get(actors[1].serial).listStock()[0].amount).toBeGreaterThan(0);
  });
});
