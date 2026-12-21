// Item templates + AI scheduler basic tests.

import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { World } from '../src/world/world.js';
import { registerTemplate, spawn, useItem, _resetTemplatesForTest, templateNames, getTemplate, unregisterTemplate, installLocal } from '../src/world/templates.js';
import { AIScheduler } from '../src/world/ai.js';
import { MonsterRegistry } from '../src/world/monsters.js';

describe('item templates', () => {
  beforeEach(() => _resetTemplatesForTest());
  afterEach(() => _resetTemplatesForTest());

  it('spawns with defaults and overrides', () => {
    registerTemplate({ name: 'torch', itemId: 0x0A25, label: 'a torch', hue: 0 });
    const world = new World();
    const item = spawn(world, 'torch', { x: 100, y: 200, z: 0, hue: 7 });
    expect(item.itemId).toBe(0x0A25);
    expect(item.x).toBe(100);
    expect(item.hue).toBe(7);
    expect(item.name).toBe('a torch');
  });

  it('invokes onUse via useItem', () => {
    let used = 0;
    registerTemplate({
      name: 'lever',
      itemId: 0x108C,
      onUse() { used++; },
    });
    const world = new World();
    const item = spawn(world, 'lever', { x: 0, y: 0, z: 0 });
    const mob = world.createMobile({ name: 'Tester' });
    expect(useItem(world, item, mob)).toBe(true);
    expect(used).toBe(1);
  });

  it('useItem on non-templated items returns false', () => {
    const world = new World();
    const item = world.items.get(0) ?? { serial: 0, itemId: 0, template: undefined };
    expect(useItem(world, { ...item, template: undefined }, { name: 't' })).toBe(false);
  });

  it('templateNames reflects registrations', () => {
    registerTemplate({ name: 'a', itemId: 1 });
    registerTemplate({ name: 'b', itemId: 2 });
    expect(templateNames()).toEqual(['a', 'b']);
  });

  it('keeps class ownership across registration order, reloads and local edits', () => {
    const world = new World();
    const bandage = { definitionId:'enhanced-bandage', artId:0x0E21, servuoClass:'EnhancedBandage' };
    const fountain = { definitionId:'fountain-of-life', artId:0x2AC0, servuoClass:'FountainOfLife',
      servuoClasses:['FountainOfLife','EnhancedBandage','FountainOfLifeDeed','BaseAddonContainer'] };
    registerTemplate(bandage);
    registerTemplate(fountain);
    expect(spawn(world,'EnhancedBandage',{x:0,y:0,z:0})).toMatchObject({definitionId:bandage.definitionId,artId:bandage.artId});
    expect(getTemplate('FountainOfLifeDeed')).toBeUndefined();
    const dispose = installLocal([{...bandage,artId:5},{...fountain,artId:6}]);
    expect(getTemplate('EnhancedBandage').artId).toBe(5);
    expect(getTemplate('FountainOfLife').artId).toBe(6);
    expect(getTemplate('BaseAddonContainer')).toBeUndefined();
    dispose();
    registerTemplate({name:'legacy',itemId:7,servuoClasses:['EnhancedBandage']});
    expect(getTemplate('EnhancedBandage').artId).toBe(bandage.artId);
    unregisterTemplate('enhanced-bandage');
    expect(getTemplate('EnhancedBandage').artId).toBe(7);
    registerTemplate(bandage);
    unregisterTemplate('legacy');
    expect(getTemplate('EnhancedBandage').artId).toBe(bandage.artId);
  });

  it('resolves ServUO aliases for spawning without polluting template names', () => {
    registerTemplate({ name: 'gift-box', itemId: 0x232A, servuoClasses: ['GiftBox', 'GiftBoxRectangle'] });
    const world = new World();
    const item = spawn(world, 'GiftBox', { x: 1, y: 2, z: 0 });
    expect(item.itemId).toBe(0x232A);
    expect(templateNames()).toEqual(['gift-box']);
    expect(getTemplate('GiftBoxRectangle').artId).toBe(0x232A);
  });
});

describe('monster templates', () => {
  it('resolves ServUO mobile aliases without adding duplicate kind names', () => {
    const monsters = new MonsterRegistry();
    monsters.register({ kind: 'coconut-crab', name: 'coconut crab', body: 1510, servuoClasses: ['CoconutCrab', 'HungryCoconutCrab'] });
    expect(monsters.get('CoconutCrab')?.kind).toBe('coconut-crab');
    expect(monsters.get('hungrycoconutcrab')?.kind).toBe('coconut-crab');
    expect(monsters.kinds()).toEqual(['coconut-crab']);
  });
});

describe('AIScheduler', () => {
  it('pauses a production scheduler while no players are online', () => {
    const world = new World();
    const npc = world.createMobile({ name: 'Sleeper', x: 100, y: 100 });
    let ticks = 0;
    const ai = new AIScheduler(world, {
      pauseWhenNoPlayers: true,
      mobileMovingPacket: () => new Uint8Array(),
      unicodeSpeechPacket: () => new Uint8Array(),
    });
    ai.registerBehavior({ name: 'counter', tick: () => ticks++ });
    ai.attach(npc, 'counter');
    ai._tickAll();
    expect(ticks).toBe(0);

    const player = world.createMobile({ name: 'Player', x: 101, y: 100 });
    player.client = { send() {} };
    ai._tickAll();
    expect(ticks).toBe(1);
  });

  it('ticks bound mobiles and honors detach', () => {
    const world = new World();
    const mob = world.createMobile({ name: 'Crier', x: 100, y: 100 });
    let ticks = 0;
    const ai = new AIScheduler(world, {
      mobileMovingPacket: () => new Uint8Array(),
      unicodeSpeechPacket: () => new Uint8Array(),
    });
    ai.registerBehavior({ name: 'counter', tick: () => ticks++ });
    ai.attach(mob, 'counter');
    ai._tickAll();
    ai._tickAll();
    expect(ticks).toBe(2);
    expect(ai.inspect(mob.serial)).toMatchObject({
      behavior: 'counter', status: 'active', tickCount: 2, lastError: null,
    });
    ai.detach(mob);
    ai._tickAll();
    expect(ticks).toBe(2);
  });

  it('captures behavior errors without stopping the scheduler', () => {
    const world = new World();
    const mob = world.createMobile({ name: 'Broken AI' });
    const ai = new AIScheduler(world, {
      mobileMovingPacket: () => new Uint8Array(), unicodeSpeechPacket: () => new Uint8Array(),
    });
    ai.registerBehavior({ name: 'broken', tick() { throw new Error('boom'); } });
    ai.attach(mob, 'broken', { phase: 'test' });
    expect(() => ai._tickAll()).not.toThrow();
    expect(ai.inspect(mob.serial)).toMatchObject({
      behavior: 'broken', status: 'error', state: { phase: 'test' }, tickCount: 1,
    });
    expect(ai.inspect(mob.serial).lastError).toContain('boom');
  });

  it('skips binding for missing mobiles without throwing', () => {
    const world = new World();
    const mob = world.createMobile({ name: 'Ghost' });
    const ai = new AIScheduler(world, {
      mobileMovingPacket: () => new Uint8Array(),
      unicodeSpeechPacket: () => new Uint8Array(),
    });
    ai.registerBehavior({ name: 'noop', tick() {} });
    ai.attach(mob, 'noop');
    world.removeMobile(mob.serial);
    expect(() => ai._tickAll()).not.toThrow();
    expect(ai.bindings.has(mob.serial)).toBe(false);
  });

  it('unregisterBehavior detaches bound mobiles', () => {
    const world = new World();
    const mob = world.createMobile({ name: 'A' });
    const ai = new AIScheduler(world, {
      mobileMovingPacket: () => new Uint8Array(),
      unicodeSpeechPacket: () => new Uint8Array(),
    });
    ai.registerBehavior({ name: 'x', tick() {} });
    ai.attach(mob, 'x');
    ai.unregisterBehavior('x');
    expect(ai.bindings.has(mob.serial)).toBe(false);
  });

  it('hibernates distant NPCs and wakes them when a player enters the area', () => {
    const world = new World();
    const npc = world.createMobile({ name: 'Sleeper', x: 10, y: 10, map: 1 });
    const player = world.createMobile({ name: 'Player', x: 200, y: 200, map: 1 });
    player.client = { send() {} };
    let ticks = 0;
    const ai = new AIScheduler(world, {
      mobileMovingPacket: () => new Uint8Array(), unicodeSpeechPacket: () => new Uint8Array(),
    });
    world._ai = ai;
    ai.registerBehavior({ name: 'lod-counter', tick: () => ticks++ });
    ai.attach(npc, 'lod-counter');

    ai._tickAll();
    expect(ticks).toBe(0);
    expect(ai.inspect(npc.serial)?.status).toBe('hibernating');

    player.x = 11; player.y = 10;
    world.sectors.moveMobile(player);
    ai._tickAll();
    expect(ticks).toBe(1);
    expect(ai.runtimeSnapshot()).toMatchObject({ wakeups: 1, hibernating: 1 });
  });

  it('wakes a damaged NPC toward its attacker and isolates a broken behavior', () => {
    const world = new World();
    const npc = world.createMobile({ name: 'Broken', x: 10, y: 10, map: 1 });
    const attacker = world.createMobile({ name: 'Attacker', x: 11, y: 10, map: 1 });
    const ai = new AIScheduler(world, {
      mobileMovingPacket: () => new Uint8Array(), unicodeSpeechPacket: () => new Uint8Array(),
    });
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      ai.registerBehavior({ name: 'always-broken', tick() { throw new Error('AI failed'); } });
      ai.attach(npc, 'always-broken', {});
      expect(ai.wake(npc, attacker)).toBe(true);
      expect(ai.bindings.get(npc.serial).state.targetSerial).toBe(attacker.serial);
      ai._tickAll(); ai._tickAll(); ai._tickAll(); ai._tickAll();
      expect(ai.runtimeSnapshot().behaviors['always-broken']).toMatchObject({ calls: 3, errors: 3 });
      expect(ai.inspect(npc.serial)?.status).toBe('circuit-open');
    } finally {
      error.mockRestore();
    }
  });
});
