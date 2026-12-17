import { afterEach, describe, expect, it, vi } from 'vitest';
import { World } from '../src/world/world.js';
import { AIScheduler } from '../src/world/ai.js';
import { playerBand, playerCells } from '../src/world/ai-proximity.js';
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
