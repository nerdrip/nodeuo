import { afterEach, describe, expect, it, vi } from 'vitest';
import { World } from '../src/world/world.js';
import { createItem, setItemParent } from '../src/world/items.js';
import { executeSpellGraph } from '../src/systems/spells/composer.js';
import { buildSpellSchemaPedestalScript } from '../../scripts/src/items/scripts/functional/spell-schema.js';

function setup(options = {}) {
  const world = new World();
  const point = { x: 100, y: 100, z: 0, map: 1 };
  const user = world.createMobile({ ...point, name: 'Scribe' });
  user.accountName = 'Scribe';
  user.client = { mobile: user, sendSystemMessage: vi.fn() };
  const target = world.createMobile({ ...point, x: 108, y: 108, name: 'Scout' });
  const item = createItem(world, { ...point, itemId: 0x1223, script: 'spell-schema-pedestal' });
  const draft = {
    id: 'custom:light', spellId: 10020, name: 'Light', target: 'mobile', requiredRank: 3,
    mana: 25, range: 8, cooldownMs: 2000, graph: { nodes: [], edges: [] }, ...options,
  };
  Object.assign(item, { schemaCharge: 100, schemaOwnerAccount: 'scribe', schemaSpellId: draft.spellId });
  const house = { ownerSerial: user.serial, lockdowns: new Set(), secures: new Set() };
  const profile = { level: 3, admin: false };
  const executePublished = vi.fn((_id, ctx) => {
    executeSpellGraph(draft, ctx);
    return { ok: true, draft };
  });
  const api = {
    targeting: { request: vi.fn() },
    combat: { damage: vi.fn() },
    spellComposer: { getPublished: vi.fn(() => draft), profile: () => profile, executePublished },
    houses: { houseAt: () => house },
  };
  const script = buildSpellSchemaPedestalScript(api);
  script.onCreate(world, item);
  const use = () => script.onUse(world, item, user);
  const pick = (entity = target) => api.targeting.request.mock.lastCall[1]({ serial: entity.serial });
  const tick = () => script.onTick(world, item);
  return { world, user, item, target, draft, house, profile, api, script, use, pick, tick, executePublished };
}

afterEach(() => vi.useRealTimers());

describe('Arcane Schema Pedestal', () => {
  it.each([
    { itemId: 0x0F13 }, { definitionId: 'Ruby', artId: 0x0F13 },
    { definitionId: 'ruby', itemId: 0x1079 }, { tagId: 'gem-ruby', itemId: 0x0F13 },
  ])('charges from ruby stacks including old saved items %j', data => {
    const { world, user, item, script } = setup();
    const gem = createItem(world, { ...data, amount: 2 });
    expect(script.onDrop(world, item, gem, user)).toBe(true);
    expect(item.schemaCharge).toBe(300);
    expect(world.items.has(gem.serial)).toBe(false);
  });

  it.each([
    { itemId: 0x1079 }, { itemId: 0x1079, definitionId: 'hide' },
    { itemId: 0x0F13, definitionId: 'quest-gem' }, { itemId: 0x0F13, script: 'quest-marker' },
  ])('refuses hides and ruby lookalikes %j', data => {
    const { world, user, item, script } = setup();
    const other = createItem(world, data);
    expect(script.onDrop(world, item, other, user)).toEqual({ handled: true, consumeHeld: false });
    expect(item.schemaCharge).toBe(100);
    expect(world.items.get(other.serial)).toBe(other);
  });

  it('returns a rejected scroll to the backpack without replacing the current program', () => {
    const { world, user, item, script, profile, api } = setup();
    profile.level = 2;
    const pack = createItem(world, { itemId: 0x0E75, parent: user.serial, layer: 21 });
    const scroll = createItem(world, {
      itemId: 0x1F2D, script: 'custom-spell-scroll', customSpellId: 10020, parent: user.serial,
    });
    user.client.heldItem = scroll;
    api.game = {
      inventory: { findBackpack: () => pack },
      item: { setParent: (child, parent) => setItemParent(world, child, parent.serial) },
    };
    item.schemaSpellId = 10019;
    expect(script.onDrop(world, item, scroll, user)).toEqual({ handled: true, consumeHeld: false });
    expect(item.schemaSpellId).toBe(10019);
    expect(world.items.get(scroll.serial)).toBe(scroll);
    expect(scroll.parent).toBe(pack.serial);
    expect(user.client.sendSystemMessage).toHaveBeenLastCalledWith(expect.stringContaining('rank 3'));
  });

  it.each([
    ['rank lost', ({ profile }) => { profile.level = 1; }],
    ['account changed', ({ user }) => { user.accountName = 'another'; }],
    ['owner changed', ({ item }) => { item.schemaOwnerAccount = 'another'; }],
    ['edition changed', ({ api, draft }) => { api.spellComposer.getPublished.mockReturnValue({ ...draft, id: 'other' }); }],
    ['pedestal removed', ({ world, item }) => { world.items.delete(item.serial); }],
    ['pedestal moved to backpack', ({ item }) => { item.parent = 123; }],
  ])('ignores a stale target cursor after %s', (_reason, change) => {
    const fixture = setup();
    fixture.use();
    change(fixture);
    fixture.pick();
    expect(fixture.item.schemaActive).toBe(false);
    expect(fixture.item.schemaTargetSerial).toBeFalsy();
  });

  it.each([
    ['outside the authored range', 8, { x: 109 }],
    ['outside the pedestal range', 50, { y: 113 }],
    ['on a different facet', 8, { map: 0 }],
  ])('stops without paying when a mobile is %s and permits retargeting', (_reason, range, moved) => {
    const { item, user, target, use, pick, tick, executePublished } = setup({ range });
    use();
    pick();
    expect(item.schemaActive).toBe(true);
    Object.assign(target, moved);
    tick();
    expect(executePublished).not.toHaveBeenCalled();
    expect(item).toMatchObject({ schemaActive: false, schemaTargetSerial: 0, schemaCharge: 100 });
    use();
    pick(user);
    tick();
    expect(executePublished).toHaveBeenCalledOnce();
    expect(item.schemaCharge).toBe(75);
  });

  it('checks rank again before resume and execution, preserving admin access', () => {
    const { profile, item, use, pick, tick, executePublished } = setup();
    use();
    pick();
    profile.level = 2;
    tick();
    expect(item.schemaActive).toBe(false);
    use();
    expect(item.schemaActive).toBe(false);
    expect(executePublished).not.toHaveBeenCalled();
    profile.admin = true;
    use();
    tick();
    expect(executePublished).toHaveBeenCalledOnce();
    expect(item.schemaCharge).toBe(75);
  });

  it('uses the registered rank for an older edition and rejects a missing research profile', () => {
    const { api, use, item } = setup({ requiredRank: undefined, target: 'self' });
    api.systems = { spells: { getSpell: () => ({ requiredSpellcraftRank: 4 }) } };
    use();
    expect(item.schemaActive).toBe(false);
    api.spellComposer.profile = undefined;
    use();
    expect(item.schemaActive).toBe(false);
  });

  it('cannot bypass the published recovery by pausing and resuming', () => {
    vi.useFakeTimers();
    const { use, pick, tick, item, executePublished } = setup();
    use();
    pick();
    tick();
    use();
    use();
    vi.advanceTimersByTime(1999);
    tick();
    expect(item.schemaActive).toBe(true);
    expect(executePublished).toHaveBeenCalledOnce();
    vi.advanceTimersByTime(1);
    tick();
    expect(executePublished).toHaveBeenCalledTimes(2);
  });

  it('does not resume a stale transmutation or spend charge after a decoration is secured', () => {
    const { world, user, item, house, use, pick, tick, executePublished } = setup({
      graph: { nodes: [{ id: 'decor', type: 'transform', config: { artId: 1, hue: 0 } }], edges: [] },
    });
    const decor = createItem(world, { x: 101, y: 100, map: 1, itemId: 0x0EED });
    use();
    pick(decor);
    expect(item.schemaActive).toBe(false);
    house.lockdowns.add(decor.serial);
    use();
    pick(decor);
    expect(item.schemaActive).toBe(true);
    use();
    house.ownerSerial = user.serial + 1;
    use();
    expect(item.schemaActive).toBe(false);
    house.ownerSerial = user.serial;
    use();
    pick(decor);
    tick();
    expect(decor.itemId).toBe(1);
    item.schemaNextRunAt = 0;
    house.secures.add(decor.serial);
    tick();
    expect(executePublished).toHaveBeenCalledOnce();
    expect(item).toMatchObject({ schemaActive: false, schemaCharge: 75 });
  });

  it('runs self programs only for the owner near the pedestal', () => {
    const { user, item, use, tick, executePublished } = setup({ target: 'self', range: 0 });
    use();
    tick();
    expect(executePublished).toHaveBeenCalledWith(10020, expect.objectContaining({ caster: user, target: user }));
    user.x += 13;
    item.schemaNextRunAt = 0;
    tick();
    expect(executePublished).toHaveBeenCalledOnce();
    expect(item.schemaActive).toBe(false);
  });

  it.each([false, true])('rechecks the target when a delayed graph node fires (moved = %s)', moved => {
    vi.useFakeTimers();
    const { world, api, target, use, pick, tick } = setup({
      graph: {
        nodes: [
          { id: 'wait', type: 'delay', config: { ms: 100 } },
          { id: 'damage', type: 'damage', config: { scope: 'target', amount: 5, element: 'fire' } },
        ],
        edges: [{ from: 'wait', to: 'damage' }],
      },
    });
    use();
    pick();
    tick();
    expect(api.combat.damage).not.toHaveBeenCalled();
    if (moved) target.map = 0;
    vi.advanceTimersByTime(100);
    if (moved) expect(api.combat.damage).not.toHaveBeenCalled();
    else expect(api.combat.damage).toHaveBeenCalledWith(world, target, 5, expect.any(Object));
  });
});
