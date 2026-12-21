import { afterEach, describe, expect, it, vi } from 'vitest';
import { World } from '../src/world/world.js';
import * as items from '../src/world/items.js';
import { resolveItemType } from '../src/world/item-types.js';
import { createScriptGameApi } from '../src/script-game-api.js';
import * as mlQuests from '../src/systems/quests/mlquests.js';
import registerVendor, { VENDOR_KINDS } from '../../scripts/src/npcs/vendors/vendor.js';
import registerResources from '../../scripts/src/items/definitions/resources.js';
import registerQuests from '../../scripts/src/quests/_bulk-quests.js';
import { gatherMLProgress, handInGathered } from '../../scripts/src/quests/_gather.js';
import buildHeal from '../../scripts/src/items/scripts/consumables/potion-heal.js';

const disposers = [];
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  for (const dispose of disposers.splice(0)) dispose();
});

function shop(restored = true, vendorKind = 'provisioner') {
  const world = new World();
  const point = { x: 100, y: 100, z: 0, map: 1 };
  const buyer = world.createMobile({ ...point, name: 'Fisher' });
  buyer.accountName = 'fisher';
  const state = { mobile: buyer, sendSystemMessage: vi.fn(), send: vi.fn() };
  const pack = items.createItem(world, { itemId: 0x0E75, parent: buyer.serial, layer: 21, gumpId: 0x3C });
  const put = data => items.createItem(world, { parent: pack.serial, ...data });
  if (restored) {
    const npc = world.createMobile({ ...point, name: 'Merchant' });
    npc.vendorKind = vendorKind;
  }
  let vendor;
  const commands = new Map();
  const api = {
    world, events:world.events, items, game: createScriptGameApi({ world }),
    itemTypes: { resolve: resolveItemType },
    commands: { register: c => commands.set(c.name, c), unregister: c => commands.delete(c) },
    vendors: { register: binding => { vendor = binding; } },
    protocol: { mobileIncoming: () => [], containerContentUpdate: () => [], removeEntity: () => [] },
    ai: { registerBehavior() {}, unregisterBehavior() {}, attach() {} },
  };
  disposers.push(registerVendor(api));
  if (!restored) commands.get('vendor').run({ state, sender: buyer }, [vendorKind]);
  const stock = name => vendor.listStock().find(entry => entry.description === name);
  return { world, api, vendor, state, stock, put, buyer };
}

describe('NPC trade after spawn and reload', () => {
  it('keeps the jeweler’s gold and silver rings distinct from stock to backpack', () => {
    const { state, world, vendor, stock, put } = shop(true, 'jeweler');
    put({ itemId: 0x0EED, amount: 500 });
    for (const [name, definitionId, price] of [['gold ring', 'GoldRing', 95], ['silver ring', 'SilverRing', 75]]) {
      const { artId: itemId, equipLayer } = resolveItemType(definitionId);
      const row = stock(name);
      expect(row).toMatchObject({ definitionId, itemId, price, equipLayer });
      vendor.onBuy(state, [{ serial: row.serial, amount: 1 }]);
      expect([...world.items.values()].find(item => item.definitionId === definitionId))
        .toMatchObject({ itemId, equipLayer, stackable: false });
    }
  });

  it('sells the same gems as the ServUO catalogue and mining resources', () => {
    const { state, world, vendor, stock, put } = shop(true, 'jeweler');
    const resources = [];
    registerResources({ catalog: { items: { registerItem: row => resources.push(row) } } });
    const gems = resources.filter(row => row.tagId.startsWith('gem-'));
    expect(gems).toHaveLength(9);
    for (const gem of gems) {
      const imported = resolveItemType(gem.name.replaceAll(' ', ''));
      expect(gem.id, gem.name).toBe(imported.artId);
    }
    put({ itemId: 0x0EED, amount: 5000 });
    for (const name of ['sapphire', 'ruby', 'emerald', 'diamond', 'tourmaline']) {
      const row = stock(name);
      const itemId = gems.find(gem => gem.tagId === 'gem-' + name).id;
      expect(row.itemId, name).toBe(itemId);
      vendor.onBuy(state, [{ serial: row.serial, amount: 2 }]);
      expect([...world.items.values()].find(item => item.definitionId === name))
        .toMatchObject({ itemId, amount: 2, stackable: true });
    }
  });

  it('sells individual sheets for tradable player charts', () => {
    const { state, buyer, world, vendor, put, api } = shop(true, 'cartographer');
    const row = vendor.listStock().find(entry => entry.itemId === 0x14eb);
    put({ itemId: 0x0eed, amount: 100 });
    vendor.onBuy(state, [{ serial: row.serial, amount: 2 }]);
    const pack = api.game.inventory.findBackpack(buyer);
    const paper = [...items.childrenOf(world, pack.serial)].filter(item => item.definitionId === 'cartographer-paper');
    expect(paper).toHaveLength(2);
    for (const sheet of paper) {
      expect(sheet.amount).toBe(1);
      expect(sheet.accountBound).toBeFalsy();
    }
    expect(items.totalGold(world, pack.serial)).toBe(100 - 2 * row.price);
  });
  it.each([['mage', 'reagent-mandrake'], ['herbalist', 'MandrakeRoot']])(
    'accepts five real mandrakes bought from a %s for the Mad Scientist and leaves lookalikes alone',
    (kind, definitionId) => {
      const { state, buyer, world, vendor, put, api } = shop(true, kind);
      api.mlQuests = mlQuests;
      api.log = vi.fn();
      disposers.push(registerQuests(api));
      const { ok, def } = mlQuests.offer(buyer, 'heartwood-mad-scientist');
      expect(ok).toBe(true);
      const [entry] = buyer.mlQuests;
      const pristine = put({ definitionId: 'pristine-mandrake', itemId: 0x0F86, amount: 5, hue: 0x481 });
      const fake = put({ name: 'mandrake root', itemId: 0x0F86, amount: 5 });
      const gold = put({ itemId: 0x0EED, amount: 500 });
      const row = vendor.listStock().find(item => item.itemId === 0x0F86);
      vendor.onBuy(state, [{ serial: row.serial, amount: 4 }]);
      expect(gold.amount).toBe(500 - 4 * row.price);
      gatherMLProgress(api, buyer, entry, def);
      expect(entry.progress['collect:mandrake-root']).toBe(4);
      expect(entry.completed).toBe(false);
      vendor.onBuy(state, [{ serial: row.serial, amount: 1 }]);
      const takes = gatherMLProgress(api, buyer, entry, def);
      expect(entry.completed).toBe(true);
      expect([...takes.values()].reduce((a, b) => a + b, 0)).toBe(5);
      for (const item of takes.keys()) expect(item.definitionId).toBe(definitionId);
      handInGathered(api, buyer, takes);
      for (const item of takes.keys()) expect(world.items.has(item.serial)).toBe(false);
      for (const item of [pristine, fake]) expect(world.items.get(item.serial)?.amount).toBe(5);
    },
  );

  it.each([['scribe', 'Arcane Schema Codex'], ['tailor', 'long pants']])(
    'delivers two independently usable items for %s / %s and rejects a repeat when full',
    (kind, name) => {
      const { state, buyer, world, vendor, stock, put, api } = shop(true, kind);
      const row = stock(name);
      row.currentStock = 4;
      const pack = api.game.inventory.findBackpack(buyer);
      pack.capacity = 3;
      const gold = put({ itemId: 0x0EED, amount: 2000 });
      const order = [{ serial: row.serial, amount: 2 }];
      vendor.onBuy(state, order);
      vendor.onBuy(state, order);
      const purchases = [...world.items.values()].filter(i => i.name === name);
      expect(purchases).toHaveLength(2);
      for (const item of purchases) expect(item).toMatchObject({ amount: 1, parent: pack.serial });
      expect(row.currentStock).toBe(2);
      expect(gold.amount).toBe(2000 - 2 * row.price);
    },
  );

  it('settles the quoted harbour price even across a change of watch, without modifying stock prices', () => {
    const { state, world, vendor, put } = shop(true, 'mage');
    const npc = world.mobiles.get(vendor.vendorSerial);
    Object.assign(npc, { x: 2895, y: 676, map: 1 });
    const pearl = vendor.listStock().find(entry => entry.itemId === 0x0F7A);
    const original = pearl.price;
    const gold = put({ itemId: 0x0EED, amount: 500 });
    world._vesper = { supply: 30 };
    const price = vendor.quoteStock().find(row => row.serial === pearl.serial).price;
    expect(price).toBeGreaterThan(original);
    const picks = [{ serial: pearl.serial, amount: 1 }];
    vendor.onBuy(state, picks, new Map([[pearl.serial, original]]));
    expect(gold.amount).toBe(500 - original);
    vendor.onBuy(state, picks);
    expect(gold.amount).toBe(500 - original - price);
    expect(pearl.price).toBe(original);
  });

  it.each([true, false])('does not debit an exhausted row or lose a discount on rejected orders (restored = %s)', restored => {
    const { state, buyer, world, vendor, stock, put } = shop(restored);
    const soldOut = stock('scroll of magic');
    const bandage = stock('bandage');
    const npc = world.mobiles.get(vendor.vendorSerial);
    const trades=[];
    world.events.on('vendor:trade',({gold,type})=>trades.push({gold,type}));
    npc._haggledBy = new Map([[buyer.serial, { pct: 0.1, expiresAt: Date.now() + 10_000 }]]);
    soldOut.currentStock = 0;
    const gold = put({ itemId: 0x0EED, amount: 40 });
    vendor.onBuy(state, [{ serial: soldOut.serial, amount: 1 }]);
    expect(gold.amount).toBe(40);
    expect(npc._haggledBy.has(buyer.serial)).toBe(true);
    vendor.onBuy(state, [{ serial: soldOut.serial, amount: 1 }, { serial: bandage.serial, amount: 5 }]);
    expect(gold.amount).toBe(31);
    expect(trades).toEqual([{type:'buy',gold:9}]);
    expect(npc._haggledBy.has(buyer.serial)).toBe(false);
    expect([...world.items.values()].find(i => i.definitionId === 'bandage'))
      .toMatchObject({ amount: 5, itemId: 0x0E21, script: 'bandage' });
  });

  it('rolls back a partial order if the second constructor throws', () => {
    const { state, api, vendor, stock, put, world } = shop();
    const gold = put({ itemId: 0x0EED, amount: 90 });
    const initialSize = world.items.size;
    const game = api.game;
    api.game = { ...game, mobile: { giveItem: (mob, data, opts) => {
      if (data.name === 'bandage') throw new Error('test allocation failure');
      return game.mobile.giveItem(mob, data, opts);
    } } };
    vendor.onBuy(state, ['scroll of magic', 'bandage'].map(name => ({ serial: stock(name).serial, amount: 1 })));
    expect(world.items.size).toBe(initialSize);
    expect(gold.amount).toBe(90);
  });

  it('preserves the protected metadata of purchased codices', () => {
    const { state, vendor, stock, put, world } = shop(true, 'scribe');
    put({ itemId: 0x0EED, amount: 300 });
    vendor.onBuy(state, [{ serial: stock('Arcane Schema Codex').serial, amount: 1 }]);
    const book = [...world.items.values()].find(i => i.definitionId === 'spell-schema-codex');
    expect(book).toMatchObject({ accountBound: true, boundAccount: 'fisher', blessed: true, newbied: true });
  });

  it('sells once for the quoted price and retains full containers and bound items', () => {
    const { state, vendor, stock, put, world } = shop();
    const trades=[];
    world.events.on('vendor:trade',({gold,type})=>trades.push({gold,type}));
    const { itemId } = stock('bandage');
    const price = vendor.listSellable().find(row => row.itemId === itemId).price;
    const bound = put({ itemId, accountBound: true });
    const filled = put({ itemId, gumpId: 0x3C });
    put({ parent: filled.serial, itemId: 1 });
    const goods = put({ itemId, amount: 4 });
    vendor.onSell(state, [bound, filled, goods, goods].map(({ serial }) => ({ serial, amount: 2 })));
    expect(trades).toEqual([{type:'sell',gold:2*price}]);
    expect(world.items.has(bound.serial)).toBe(true);
    expect(world.items.has(filled.serial)).toBe(true);
    expect(goods.amount).toBe(2);
    expect([...world.items.values()].find(i => i.itemId === 0x0EED)?.amount).toBe(2 * price);
  });

  it('does not remove goods if the second gold pile cannot be created', () => {
    const { api, state, vendor, stock, put, world } = shop();
    const { itemId } = stock('scroll of magic');
    const goods = put({ itemId, amount: 10_000 });
    const game = api.game;
    let calls = 0;
    api.game = { ...game, mobile: { giveItem: (...args) => ++calls === 2 ? null : game.mobile.giveItem(...args) } };
    vendor.onSell(state, [{ serial: goods.serial, amount: 10_000 }]);
    expect(calls).toBe(2);
    expect(world.items.get(goods.serial)?.amount).toBe(10_000);
    expect([...world.items.values()].some(i => i.itemId === 0x0EED)).toBe(false);
  });

  it('uses the same reagent and tool art as the skills consuming them', () => {
    const art = new Map([['bandage', 0x0E21], ['spider silk', 0x0F8D], ['sulfurous ash', 0x0F8C],
      ['scribe pen', 0x0FBF], ['blank scroll', 0x0E34], ['lesser heal potion', 0x0F0C],
      ['greater heal potion', 0x0F0C], ['cure potion', 0x0F07], ['refresh potion', 0x0F0B]]);
    for (const [kind, vendor] of Object.entries(VENDOR_KINDS)) {
      for (const row of vendor.stock.filter(s => art.has(s.name))) {
        expect(row.itemId, kind + ' ' + row.name).toBe(art.get(row.name));
      }
    }
  });

  it.each([
    ['lesser heal potion', 6, 3000],
    ['heal potion', 13, 8000],
    ['greater heal potion', 20, 10000],
  ])('buys and applies %s with its own strength and recovery', (name, amount, delay) => {
    const { state, buyer, world, vendor, stock, put, api } = shop(true, 'healer');
    put({ itemId: 0x0EED, amount: 500 });
    vendor.onBuy(state, [{ serial: stock(name).serial, amount: 2 }]);
    const potion = [...world.items.values()].find(i => i.name === name);
    expect(potion.script).toBe('potion-heal');
    const script = buildHeal(api);
    vi.useFakeTimers();
    vi.spyOn(Math, 'random').mockReturnValue(0);
    buyer.hpMax = buyer.hp = 100;
    expect(script.onUse(world, potion, buyer)).toBe(false);
    buyer.hp = 10;
    buyer.poisoned = true;
    expect(script.onUse(world, potion, buyer)).toBe(false);
    expect(potion.amount).toBe(2);
    buyer.poisoned = false;
    expect(script.onUse(world, potion, buyer)).toBe(true);
    expect(buyer.hp).toBe(10 + amount);
    vi.advanceTimersByTime(delay - 1);
    expect(script.onUse(world, potion, buyer)).toBe(false);
    vi.advanceTimersByTime(1);
    expect(script.onUse(world, potion, buyer)).toBe(true);
    expect(buyer.hp).toBe(10 + 2 * amount);
  });
});
