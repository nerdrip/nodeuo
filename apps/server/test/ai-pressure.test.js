import { afterEach, describe, expect, it, vi } from 'vitest';
import { World } from '../src/world/world.js';
import { AIScheduler } from '../src/world/ai.js';
import { playerBand, playerCells, PlayerLists } from '../src/world/ai-proximity.js';
import registerGuards from '../../scripts/src/npcs/ai/faction-guard-ai.js';

afterEach(() => vi.restoreAllMocks());

function setup(count) {
  const world = new World();
  const spawn = (x, y, map = 1) => world.createMobile({ map, x, y, hp: 100 });
  const ai = new AIScheduler(world, { tickBudgetMs: 1000, unicodeSpeechPacket: () => new Uint8Array() });
  world._ai = ai;
  const players = Array.from({ length: count }, (_, i) => {
    const mob = spawn(63 + (i % 8), 63 + (i >> 3));
    mob.client = { send() {} };
    return mob;
  });
  world.enableOnlineMobileIndex();
  return { world, ai, spawn, players };
}

describe('AI pulse under player interest', () => {
  it('matches exact distances at cell and facet boundaries, including a ghost observer', () => {
    const { world, players } = setup(1);
    const player = players[0];
    player.ghost = true;
    for (const x of [0, 15, 16, 47, 48, 63, 64, 7167]) {
      player.x = x;
      const cells = playerCells(world);
      for (const dx of [-49, -48, -25, -24, 0, 24, 25, 48, 49]) {
        for (const dy of [-49, -48, 0, 24, 48, 49]) {
          const mob = { map: 1, x: x + dx, y: player.y + dy };
          const distance = Math.max(Math.abs(dx), Math.abs(dy));
          expect(playerBand(cells, mob)).toBe(distance <= 24 ? 24 : distance <= 48 ? 48 : Infinity);
          expect(playerBand(cells, { ...mob, map: 0 })).toBe(Infinity);
        }
      }
    }
  });

  it.each([1, 96])('keeps the last active pack ticking with %i players and no population scans', (count) => {
    const { world, spawn, ai } = setup(count);
    const date = vi.spyOn(Date, 'now');
    const hits = [];
    ai.registerBehavior({
      name: 'watch',
      tick(_ctx, mob) {
        hits.push(ai.nearestOnline(mob, 18)?.target);
      },
    });
    for (let i = 0; i < 2048; i++) ai.attach(spawn(500 + i, 500), 'watch');
    for (let i = 0; i < 64; i++) ai.attach(spawn(63, 63), 'watch');
    const all = vi.spyOn(world.mobiles, 'values');
    const sectors = vi.spyOn(world.sectors, 'mobileSerialsNear');
    const old = vi.spyOn(world.sectors, 'nearestOnlineDistance');
    const online = vi.spyOn(world, 'onlineMobiles');
    for (let i = 0; i < 17; i++) {
      date.mockReturnValue(10000 + i * 500);
      ai._tickAll();
    }
    expect(hits).toHaveLength(17 * 64);
    expect(hits.every((target) => target?.client)).toBe(true);
    expect(all).not.toHaveBeenCalled();
    expect(sectors).not.toHaveBeenCalled();
    expect(old).not.toHaveBeenCalled();
    expect(online).toHaveBeenCalledTimes(9);
    // At 0s and 4s, then the next cold check is at 12s plus staggering.
    expect(ai.runtimeSnapshot().hibernating).toBe(2048 * 2);
  });

  it('wakes on same-layer login even in the deepest sleep interval', () => {
    const { world, spawn, ai } = setup(1);
    const clock = vi.spyOn(Date, 'now');
    const tick = vi.fn();
    const mob = spawn(1000, 1000);
    ai.registerBehavior({ name: 'watch', tick });
    ai.attach(mob, 'watch');
    for (const t of [1000, 5000, 14000, 31000]) {
      clock.mockReturnValue(t);
      ai._tickAll();
    }
    const binding = ai.bindings.get(mob.serial);
    expect(binding.nextEligibleAt).toBeGreaterThanOrEqual(63000);
    const observer = spawn(1002, 1002);
    observer.client = { send() {} };
    observer.nodeUOWorldLayer = 'private';
    world.markMobileOnline(observer);
    expect(playerBand(playerCells(world), mob)).toBe(Infinity);
    ai._tickAll();
    expect(tick).not.toHaveBeenCalled();
    world.markMobileOffline(observer);
    delete observer.nodeUOWorldLayer;
    world.markMobileOnline(observer);
    ai._tickAll();
    expect(tick).toHaveBeenCalledOnce();
    expect(binding.sleepDepth).toBe(0);
  });

  it('checks direct script writes at both ends of passive batches and resolves same-serial replacements', () => {
    const { ai, world, spawn, players } = setup(1);
    const date = vi.spyOn(Date, 'now').mockReturnValue(10000);
    const visits = [];
    ai.registerBehavior({ name: 'watch', tick: (_ctx, mob) => visits.push(mob) });
    const actors = Array.from({ length: 135 }, () => spawn(1200, 1200));
    for (const m of actors) ai.attach(m, 'watch');
    ai._tickAll();
    expect(visits).toHaveLength(0);
    actors[31].combatant = players[0].serial;
    ai.bindings.get(actors[32].serial).state.targetSerial = players[0].serial;
    actors[63]._fleeingUntil = 12000;
    actors[64]._aiForceActive = true;
    actors[95]._peacefulUntil = 12000;
    actors[96].mounted = true;
    const replacement = { ...actors[127], combatant: players[0].serial };
    world.mobiles.set(replacement.serial, replacement);
    world.removeMobile(actors[128].serial);
    actors[134].combatant = players[0].serial;
    date.mockReturnValue(10500);
    ai._tickAll();
    expect(visits).toEqual([actors[31], actors[32], actors[63], actors[64], replacement, actors[134]]);
    expect(visits[4]).toBe(replacement);
    expect(ai.diagnostics.get(actors[95].serial).status).toBe('peaceful');
    expect(ai.diagnostics.get(actors[96].serial).status).toBe('mounted');
    expect(ai.bindings.has(actors[128].serial)).toBe(false);
    expect(ai.runtimeSnapshot().sleepSkips).toBe(126);
  });

  it('reuses bounded scratch arrays without retaining players or stale cells as population shrinks', () => {
    const { world, players } = setup(8);
    const lists = new PlayerLists();
    const first = playerCells(world, lists);
    expect(playerBand(first, players[0])).toBe(24);
    lists.release(first);
    expect(lists.free.length).toBeGreaterThan(0);
    for (const row of lists.free) expect(row.every(m => m === null)).toBe(true);
    for (const m of players.slice(1)) world.markMobileOffline(m);
    Object.assign(players[0], { x: 900, y: 900 });
    const next = playerCells(world, lists);
    expect(playerBand(next, players[1])).toBe(Infinity);
    for (const row of next.values()) expect([...row]).toEqual([players[0]]);
    const snapshots = new Map(Array.from({ length: 200 }, (_, i) => [i, [players[0]]]));
    lists.release(snapshots);
    expect(lists.free.length).toBeLessThanOrEqual(128);
  });

  it('serves explicit wake-ups and combat before the cold sweep, including repeated wakes and rebinds', () => {
    const { ai, spawn, players } = setup(1);
    const date = vi.spyOn(Date, 'now').mockReturnValue(10000);
    const order = [];
    ai.registerBehavior({ name: 'watch', tick: (_ctx, mob) => order.push(mob.serial) });
    const cold = spawn(900, 900), fighter = spawn(63, 63), woken = spawn(800, 800);
    fighter.combatant = players[0].serial;
    for (const mob of [cold, fighter, woken]) ai.attach(mob, 'watch');
    ai._tickAll();
    expect(order).toEqual([fighter.serial]);
    ai.wake(woken);
    ai.wake(woken);
    ai.bindings.get(cold.serial).state.targetSerial = players[0].serial;
    date.mockReturnValue(10500);
    ai._tickAll();
    expect(order.slice(1)).toEqual([fighter.serial, woken.serial, cold.serial]);
    const replaced = vi.fn();
    ai.registerBehavior({ name: 'replacement', tick: replaced });
    ai.attach(fighter, 'replacement');
    ai.detach(woken);
    const before = order.length;
    date.mockReturnValue(11000);
    ai._tickAll();
    expect(replaced).toHaveBeenCalledOnce();
    expect(order.slice(before)).toEqual([cold.serial]);
  });

  it('rotates a saturated combat queue and still discovers direct script writes under a one-tick budget', () => {
    const { ai, spawn, players } = setup(1);
    const date = vi.spyOn(Date, 'now').mockReturnValue(10000);
    const order = [];
    ai.registerBehavior({ name: 'watch', tick: (_ctx, mob) => order.push(mob.serial) });
    const sleeper = spawn(900, 900), fighters = [spawn(62, 63), spawn(63, 63)], nearby = spawn(64, 63);
    for (const m of [sleeper, ...fighters, nearby]) ai.attach(m, 'watch');
    ai._tickAll();
    order.length = 0;
    ai.maxTicksPerPulse = 1;
    sleeper.combatant = players[0].serial;
    for (const m of fighters) ai.wake(m, players[0]);
    for (let i = 1; i <= 16; i++) {
      date.mockReturnValue(10000 + 500 * i);
      ai._tickAll();
      expect(order).toHaveLength(i);
    }
    expect(order.slice(0, 2)).toEqual(fighters.map(m => m.serial));
    expect(order.slice(0, 4)).toContain(sleeper.serial);
    for (const m of [sleeper, ...fighters, nearby]) expect(order).toContain(m.serial);
    expect(ai.runtimeSnapshot().deferredSweeps).toBeGreaterThan(0);
  });

  it('drops a self-detached actor and never repeats a wake within the same pulse', () => {
    const { ai, spawn } = setup(1);
    const date = vi.spyOn(Date, 'now').mockReturnValue(10000);
    const first = spawn(62, 63), second = spawn(63, 63);
    const seen = [];
    ai.registerBehavior({ name: 'watch', tick(_ctx, mob) {
      seen.push(mob.serial);
      if (mob === second) {
        ai.wake(first);
        ai.detach(second);
      }
    } });
    for (const m of [first, second]) {
      ai.attach(m, 'watch');
      ai.wake(m);
    }
    ai._tickAll();
    date.mockReturnValue(10500);
    ai._tickAll();
    expect(seen).toEqual([first.serial, second.serial, first.serial]);
    expect(ai.runtimeSnapshot()).toMatchObject({ urgentPending: 0, nearbyPending: 1 });
    expect(ai.diagnostics.has(second.serial)).toBe(false);
  });

  it('does not charge a nearby actor for a turn denied by the clock', () => {
    const { ai, spawn, players } = setup(1);
    const date = vi.spyOn(Date, 'now').mockReturnValue(10000);
    let ms = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => ms);
    const seen = [];
    ai.registerBehavior({ name: 'costly', tick: (_ctx, mob) => { ms += 15; seen.push(mob.serial); } });
    const fighters = [spawn(62, 63), spawn(63, 63)], near = spawn(65, 63);
    for (const mob of [...fighters, near]) ai.attach(mob, 'costly');
    ai._tickAll();
    seen.length = 0;
    ai.tickBudgetMs = 12;
    for (const mob of fighters) ai.wake(mob, players[0]);
    for (let i = 1; i <= 5; i++) {
      date.mockReturnValue(10000 + 500 * i);
      ai._tickAll();
    }
    expect(seen).toHaveLength(5);
    expect(seen).toContain(near.serial);
    expect(ai.runtimeSnapshot().budgetYields).toBeGreaterThan(0);
  });

  it('shares one player snapshot per map, cell and radius without wrapping custom coordinates', () => {
    const { ai, world, players, spawn } = setup(1);
    const snapshots = vi.spyOn(world.sectors, 'candidateSerialsNear');
    const mob = spawn(63, 63);
    for (const [map, x, y] of [[17, 63, 63], [1, 8255, 63], [1, 63, 8255], [1, 63, -8129]]) {
      expect(ai.nearestOnline({ map, x, y }, 1)).toBeNull();
    }
    expect(ai.nearestOnline(mob, 1).target).toBe(players[0]);
    expect(ai.nearestOnline({ ...mob, x: 62 }, 1).target).toBe(players[0]);
    expect(ai.nearestOnline(mob, 2).target).toBe(players[0]);
    expect(ai.nearestOnline(mob, 64).target).toBe(players[0]);
    expect(snapshots).toHaveBeenCalledTimes(7);
  });

  it('rechecks cached targets for death, disconnect, hostility and map changes', () => {
    const { ai, players, spawn } = setup(5);
    const mob = spawn(63, 63);
    expect(ai.nearestOnline(mob).target).toBe(players[0]);
    players[0].client = null;
    players[1].hp = 0;
    players[2].map = 0;
    players[3].ghost = true;
    expect(ai.nearestOnline(mob).target).toBe(players[4]);
    expect(ai.nearestOnline(mob, 18, () => false)).toBeNull();
  });

  it('reuses only sector membership across pulses and rechecks faction, health, layer and position', () => {
    const { ai, world, players, spawn } = setup(3);
    const date = vi.spyOn(Date, 'now');
    const snapshots = vi.spyOn(world.sectors, 'candidateSerialsNear');
    const observer = spawn(63, 63);
    const targets = [];
    ai.registerBehavior({
      name: 'watch',
      tick: () => targets.push(ai.nearestOnline(observer, 12, null, 'blue')?.target),
    });
    ai.attach(observer, 'watch');
    const pulse = () => {
      date.mockReturnValue(10000 + targets.length * 500);
      ai._tickAll();
      return targets.at(-1);
    };
    players[0].faction = 'blue';
    players[1].faction = players[2].faction = 'red';
    players[1].hp = 0;
    expect(pulse()).toBe(players[2]);
    players[1].hp = 100;
    expect(pulse()).toBe(players[1]);
    players[1].nodeUOWorldLayer = 'private';
    expect(pulse()).toBe(players[2]);
    players[2].faction = 'blue';
    expect(pulse()).toBeUndefined();
    players[1].nodeUOWorldLayer = 'base';
    players[1].x = 70;
    players[2].faction = 'red';
    world.sectors.moveMobile(players[1]);
    expect(pulse()).toBe(players[2]);
    expect(snapshots).toHaveBeenCalledOnce();
    world.markMobileOffline(players[2]);
    expect(pulse()).toBe(players[1]);
    expect(snapshots).toHaveBeenCalledTimes(2);
    world.sectors.clear();
    players[0].faction = 'red';
    world.sectors.addMobile(players[0]);
    expect(pulse()).toBe(players[0]);
    expect(snapshots).toHaveBeenCalledTimes(3);
  });

  it('invalidates both proximity and cached candidates when a player teleports during a pulse', () => {
    const { world, ai, spawn, players } = setup(1);
    const probe = spawn(63, 63);
    const destination = spawn(512, 512);
    const seen = [];
    ai.registerBehavior({
      name: 'travel',
      tick() {
        seen.push(ai.nearestOnline(destination)?.target);
        Object.assign(players[0], { x: 512, y: 512 });
        world.sectors.moveMobile(players[0]);
      },
    });
    ai.registerBehavior({
      name: 'arrival',
      tick() {
        seen.push(ai.nearestOnline(destination)?.target);
      },
    });
    ai.attach(probe, 'travel');
    ai.attach(destination, 'arrival');
    ai._tickAll();
    expect(seen).toEqual([undefined, players[0]]);
  });

  it('only considers online faction opponents and still reports the nearest intruder', () => {
    const { world, ai, spawn, players } = setup(4);
    registerGuards({ world, ai });
    const guard = spawn(62, 63);
    guard.faction = players[0].faction = 'ally';
    players[1].hp = 0;
    players[2].faction = players[3].faction = 'rival';
    const all = vi.spyOn(world.mobiles, 'values');
    ai.attach(guard, 'faction-guard');
    ai._tickAll();
    expect(ai.bindings.get(guard.serial).state.currentTargetSerial).toBe(players[2].serial);
    expect(all).not.toHaveBeenCalled();
  });

  it('keeps faction guards behind collision and drops hidden, neutral or converted opponents', () => {
    const { world, ai, spawn, players } = setup(3);
    const damage = vi.fn();
    registerGuards({ world, ai, combat: { damage } });
    const guard = spawn(59, 63);
    guard.faction = 'ally';
    players[1].faction = 'rival';
    players[2].faction = 'rival';
    players[2].nodeUOWorldLayer = 'private';
    const step = vi.spyOn(ai, 'stepMobile').mockReturnValue(false);
    vi.spyOn(ai, 'findPath').mockReturnValue(null);
    ai.attach(guard, 'faction-guard');
    const state = ai.bindings.get(guard.serial).state;
    const tick = now => ai.behaviors.get('faction-guard').tick({ world, now }, guard, state);
    tick(5000);
    expect(state.currentTargetSerial).toBe(players[1].serial);
    expect(step).toHaveBeenCalled();
    expect(guard.x).toBe(59);
    players[1].hidden = true;
    tick(6000);
    expect(state.currentTargetSerial).toBe(0);
    players[1].hidden = false;
    players[1].faction = 'ally';
    tick(7000);
    expect(state.currentTargetSerial).toBe(0);
    expect(damage).not.toHaveBeenCalled();
  });

  it('keeps the latest 256 pulse timings and names the slowest behavior of an overrun', () => {
    const { ai, spawn } = setup(1);
    let elapsed = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => elapsed);
    ai.tickBudgetMs = 12;
    ai.registerBehavior({
      name: 'slow',
      tick() {
        elapsed += 40;
      },
    });
    ai.attach(spawn(63, 63), 'slow');
    ai._tickAll();
    expect(ai.runtimeSnapshot()).toMatchObject({
      pulseP99Ms: 40,
      worstOverrun: { slowestBehavior: 'slow', slowestMs: 40 },
    });
    for (let i = 1; i <= 256; i++) ai._recordPulse(i);
    expect(ai.runtimeSnapshot()).toMatchObject({ pulseSamples: 256, pulseP95Ms: 244, pulseP99Ms: 254 });
  });
});
