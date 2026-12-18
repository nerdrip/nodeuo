import { describe, expect, it, vi } from 'vitest';
import { combat } from '../src/net/handlers.js';
import { Stage } from '../src/net/net-state.js';
import { World } from '../src/world/world.js';
import {
  childrenOf as itemChildren, containerChildren, containerChildrenRecursive, createItem, destroyItem, setItemParent,
} from '../src/world/items.js';
import { createWorldOpsApi } from '../src/world/ops-api.js';
import { createWorldQueryApi } from '../src/world/query-api.js';
import { createScriptGameApi } from '../src/script-game-api.js';
import { childrenOf, descendantsOf, hasChildren } from '../../scripts/src/_inventory.js';
import { nearbyMobiles } from '../../scripts/src/_spatial.js';
import { applySpellDamage } from '../../scripts/src/spells/_helpers.js';

function fixture() {
  const world = new World();
  const caster = world.createMobile({ name: 'caster', body: 400, x: 10, y: 15, z: 0, map: 1 });
  const target = world.createMobile({ name: 'target', body: 400, x: 12, y: 14, z: 0, map: 1 });
  const query = createWorldQueryApi(world);
  const game = createScriptGameApi({ world, query, ops: createWorldOpsApi(world) });
  return { world, caster, target, game, query, combat: { damage: vi.fn() } };
}

describe('spell and inventory lookups', () => {
  it('avoids scanning ground items for empty equipment and inventory leaves on every hit', () => {
    const api = fixture();
    const { world, caster, target, game, query } = api;
    const pack = createItem(world, { itemId: 0x0e75, parent: target.serial, layer: 21 });
    const contents = Array.from({ length: 32 }, () => createItem(world, { itemId: 0x0f7a, parent: pack.serial }));
    for (let i = 0; i < 2048; i++) {
      const serial = 0x48000000 + i;
      world.items.set(serial, { serial, itemId: 1, x: i, y: 1, z: 0, map: 1, parent: null });
    }
    world.enableSpatialIndexes();
    const scans = vi.spyOn(world.items, 'values');
    const unrelated = vi.fn();
    Object.defineProperty(api, 'unrelated', { enumerable: true, get: unrelated });

    for (let i = 0; i < 64; i++) {
      applySpellDamage(api, target, 33, caster, { circle: 7 });
      expect([...nearbyMobiles(api, caster, caster, 3)]).toEqual([target]);
    }
    expect(api.combat.damage).toHaveBeenCalledTimes(64);
    expect([...descendantsOf(api, target)]).toEqual([pack, ...contents]);
    expect([...game.inventory.equipped(caster)]).toEqual([]);
    expect([...query.childrenOf(caster)]).toEqual([]);
    expect([...childrenOf(world, caster)]).toEqual([]);
    expect(unrelated).not.toHaveBeenCalled();
    expect(scans).not.toHaveBeenCalled();
  });

  it('skips empty quivers and bare armour slots without a world scan and prefers quiver ammunition', () => {
    const { world, caster, target } = fixture();
    caster.client = { stage: Stage.InWorld, combatant: target.serial, nextSwingAt: 0, send() {}, sendSystemMessage() {} };
    caster.flags |= 0x40;
    caster.youngOptOut = true;
    caster._weapon = { range: 8, ammoId: 0x0f3f, skill: 'Archery' };
    const pack = createItem(world, { itemId: 0x0e75, parent: caster.serial, layer: 21 });
    const quiver = createItem(world, { itemId: 0x2b02, parent: caster.serial, layer: 22, tagId: 'elven-quiver' });
    const arrows = parent => createItem(world, { itemId: 0x0f3f, parent: parent.serial, amount: 5, stackable: true });
    const packed = arrows(pack);
    world.enableSpatialIndexes();
    world.markMobileOnline(caster);
    const scans = vi.spyOn(world.items, 'values');
    const random = vi.spyOn(Math, 'random').mockReturnValue(0);
    try {
      combat._decayDurability(world, caster, target);
      random.mockReturnValue(.999);
      combat.tick(world);
      expect(packed.amount).toBe(4);
      const worn = arrows(quiver);
      caster.client.nextSwingAt = 0;
      combat.tick(world);
      expect([worn.amount, packed.amount]).toEqual([4, 4]);
      expect(scans).not.toHaveBeenCalled();
    } finally { random.mockRestore(); }
  });

  it('tracks ground, equipped and packed items with or without the operations facade', () => {
    const { world, caster, target, game, query } = fixture();
    const direct = createScriptGameApi({ world });
    world.enableSpatialIndexes();
    const scans = vi.spyOn(world.items, 'values');
    const pack = createItem(world, { itemId: 0x0e75, parent: target.serial, layer: 21 });
    const item = createItem(world, { itemId: 0x140e, layer: 6 });
    setItemParent(world, item, caster.serial);
    expect([...game.inventory.equipped(caster)]).toEqual([item]);
    game.item.move(item, { parent: pack.serial });
    expect([...direct.inventory.childrenOf(caster)]).toEqual([]);
    expect([...query.childrenOf(pack)]).toEqual([item]);
    direct.item.move(item, { parent: null });
    expect(hasChildren(world, pack)).toBe(false);
    expect([...query.childrenOf(pack)]).toEqual([]);
    direct.item.setParent(item, caster);
    expect([...childrenOf(world, caster)]).toEqual([item]);
    direct.item.destroy(item);
    game.item.destroy(pack);
    expect([...query.childrenOf(caster)]).toEqual([]);
    expect([...direct.inventory.childrenOf(target)]).toEqual([]);
    expect(world.items.size).toBe(0);
    expect(world.parentIndexComplete()).toBe(true);
    expect(scans).not.toHaveBeenCalled();
  });

  it('observes changes to spell focusing between hits, including changing target', () => {
    const api = fixture();
    const { world, caster, target, game } = api;
    world.enableSpatialIndexes();
    const sash = createItem(world, { itemId: 0x1541, parent: caster.serial, layer: 17 });
    sash.spellFocusing = true;
    const hit = (victim) => applySpellDamage(api, victim, 33, caster, { circle: 7 });
    hit(target);
    hit(target);
    expect(caster._spellFocusingOffset).toBe(-12);
    game.item.setParent(sash, null);
    hit(target);
    expect(sash.spellCastCount).toBe(2);
    game.item.setParent(sash, caster);
    hit(caster);
    expect(sash.spellCastTargetSerial).toBe(caster.serial);
    expect(sash.spellCastCount).toBe(1);
    expect(caster._spellFocusingOffset).toBe(-6);
  });

  it('rebuilds raw imports at boot and falls back on raw writes to both missing and existing buckets', () => {
    const { world, caster, target, query } = fixture();
    const direct = createScriptGameApi({ world });
    const first = { serial: 0x48000001, itemId: 1, parent: caster.serial };
    const second = { serial: 0x48000002, itemId: 1, parent: caster.serial };
    const third = { serial: 0x48000003, itemId: 1, parent: target.serial };
    world.items.set(first.serial, first);
    expect([...query.childrenOf(caster)]).toEqual([first]);
    world.enableSpatialIndexes();
    expect(world._childrenByParent.get(caster.serial)).toEqual(new Set([first.serial]));
    world.items.set(second.serial, second);
    world.items.set(third.serial, third);
    expect(world.parentIndexComplete()).toBe(false);
    expect(hasChildren(world, target)).toBe(true);
    for (const inventory of [query, direct.inventory, { childrenOf: (parent) => childrenOf(world, parent) }]) {
      expect([...inventory.childrenOf(caster)]).toEqual([first, second]);
      expect([...inventory.childrenOf(target)]).toEqual([third]);
    }
    world.enableSpatialIndexes();
    expect(world.parentIndexComplete()).toBe(true);
    world._childrenByParent.clear();
    expect([...query.childrenOf(caster)]).toEqual([first, second]);
    world.enableSpatialIndexes();
    world.items = new Map(world.items);
    expect(world.parentIndexComplete()).toBe(false);
  });

  it('preserves legacy container walks and mobile cleanup after raw writes into an initially empty world', () => {
    const { world, caster } = fixture();
    world.enableSpatialIndexes();
    const pack = { serial: 0x48000001, itemId: 1, parent: caster.serial, gumpId: 60 };
    const child = { serial: 0x48000002, itemId: 2, parent: pack.serial };
    world.items.set(pack.serial, pack);
    world.items.set(child.serial, child);
    expect([...itemChildren(world, caster.serial)]).toEqual([pack]);
    expect([...containerChildren(world, pack.serial)]).toEqual([child]);
    expect([...containerChildrenRecursive(world, caster.serial)]).toEqual([pack, child]);
    world.destroyMobile(caster.serial);
    expect(world.items.size).toBe(0);
    expect(world.parentIndexComplete()).toBe(true);
  });

  it('keeps the index usable while orphaned contents are moved or removed', () => {
    const { world, caster, query } = fixture();
    const bag = createItem(world, { itemId: 0x0e75, parent: caster.serial });
    const kept = createItem(world, { itemId: 1, parent: bag.serial });
    const removed = createItem(world, { itemId: 2, parent: bag.serial });
    world.enableSpatialIndexes();
    const scans = vi.spyOn(world.items, 'values');
    destroyItem(world, bag.serial);
    expect(world.parentIndexComplete()).toBe(true);
    expect([...query.childrenOf(bag)]).toEqual([kept, removed]);
    setItemParent(world, kept, caster.serial);
    destroyItem(world, removed.serial);
    expect(world._childrenByParent.has(bag.serial)).toBe(false);
    expect([...query.childrenOf(bag)]).toEqual([]);
    expect([...query.childrenOf(caster)]).toEqual([kept]);
    expect(scans).not.toHaveBeenCalled();
  });
});
