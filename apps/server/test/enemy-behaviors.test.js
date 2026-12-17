import { describe, it, expect, vi, afterEach } from 'vitest';
import * as protocol from '@uo/protocol';
import { World } from '../src/world/world.js';
import { AIScheduler } from '../src/world/ai.js';
import { MonsterRegistry } from '../src/world/monsters.js';
import { rollDamage } from '../src/combat-formulas.js';
import * as statusEffects from '../src/status-effects.js';
import weaken from '../../scripts/src/spells/magery/circle1/weaken.js';
import strength from '../../scripts/src/spells/magery/circle2/strength.js';
import bless from '../../scripts/src/spells/magery/circle3/bless.js';
import curse from '../../scripts/src/spells/magery/circle4/curse.js';
import { landProvider } from '../src/world/land-provider.js';
import { createScriptGameApi } from '../src/script-game-api.js';
import monsters from '../../scripts/src/data/config/monsters.json';
import aggressive, { desiredAiForMob } from '../../scripts/src/npcs/ai/aggressive.js';
import boss from '../../scripts/src/npcs/ai/boss-ai.js';
import archer from '../../scripts/src/npcs/ai/archer-ai.js';
import mage from '../../scripts/src/npcs/ai/mage-ai.js';
import necro from '../../scripts/src/npcs/ai/necro-ai.js';
import necromage from '../../scripts/src/npcs/ai/necromage-ai.js';
import predator from '../../scripts/src/npcs/ai/predator-ai.js';
import berserk from '../../scripts/src/npcs/ai/berserk-ai.js';
import scout from '../../scripts/src/npcs/ai/orc-scout-ai.js';
import thief from '../../scripts/src/npcs/ai/thief-ai.js';
import ninja from '../../scripts/src/npcs/ai/ninja-ai.js';
import { approach } from '../../scripts/src/npcs/ai/_pursuit.js';

afterEach(() => vi.restoreAllMocks());

function setup(kind, range = 5, overrides = {}) {
  vi.spyOn(landProvider, 'landAt').mockReturnValue({ tileId: 3, z: 0 });
  vi.spyOn(landProvider, 'staticsAt').mockReturnValue([]);
  const world = new World();
  const api = {
    world,
    game: createScriptGameApi({ world, protocol }),
    protocol,
    ctx: {},
    spawner: {},
    commands: { register: vi.fn() },
    ai: new AIScheduler(world, {}),
    monsters: new MonsterRegistry(),
    combat: { damage: vi.fn(() => 5), animate: vi.fn(), rollDamage: () => 5, rollHit: () => true },
    poison: { applyPoison: vi.fn() },
  };
  const entry = monsters.find((x) => x.definitionId === kind);
  api.monsters.register({ ...entry, ...overrides });
  for (const register of [
    aggressive,
    boss,
    archer,
    mage,
    necro,
    necromage,
    predator,
    berserk,
    scout,
    thief,
    ninja,
  ])
    register(api);
  const pos = { map: 1, x: 80, y: 80, z: 0 };
  const spawn = (offset = 0) => api.ctx.spawnFactory(world, kind, { ...pos, y: pos.y + offset });
  const mob = spawn();
  function playerAt(x, y = 80) {
    const player = world.createMobile({ ...pos, x, y, hp: 100, hpMax: 100, name: 'Scout', body: 400 });
    player.isPlayer = true;
    player.client = { mobile: player, send: vi.fn() };
    world.markMobileOnline(player);
    return player;
  }
  const player = playerAt(80 + range);
  const binding = api.ai.bindings.get(mob.serial);
  const ctx = { world, now: 10000, broadcastMove: vi.fn() };
  const tick = (actor = mob) => {
    const b = api.ai.bindings.get(actor.serial);
    api.ai.behaviors.get(b.behavior).tick(ctx, actor, b.state);
    ctx.now += 500;
  };
  return { api, ctx, mob, player, playerAt, spawn, tick, binding, state: binding.state };
}

describe('wild creature scripts through the real spawn factory', () => {
  it('rallies an orc warband, heals its commander and retreats briefly on his death', () => {
    const { api, mob, player, spawn, tick, state } = setup('orc-mage');
    const captain = spawn(1);
    captain.kind = 'orc-lord';
    captain.hp = 5;
    const pet = spawn(-1);
    pet.hp = 1;
    pet.controlMaster = player.serial;
    const mana = mob.mana;
    tick();
    expect(api.ai.bindings.get(captain.serial).state.targetSerial).toBe(player.serial);
    expect(api.ai.bindings.get(pet.serial).state.targetSerial).toBe(0);
    tick();
    expect(state.tactic).toBe('heal ally');
    expect(state.leaderSerial).toBe(captain.serial);
    expect(captain.hp).toBeGreaterThan(5);
    expect(mob.mana).toBe(mana - 11);
    expect(pet.hp).toBe(1);
    api.world.destroyMobile(captain.serial);
    tick();
    expect(state.tactic).toBe('regroup');
    for (let i = 0; i < 4; i++) tick();
    expect(state.tactic).not.toBe('regroup');
  });

  it('repositions a ratman archer around a blocked shooting lane and then fires', () => {
    const { api, mob, spawn, tick, state } = setup('ratman-archer');
    const ally = spawn();
    ally.x += 2;
    api.world.sectors.moveMobile(ally);
    const y = mob.y;
    tick();
    expect(state.tactic).toBe('clear shot');
    expect(mob.y).not.toBe(y);
    tick();
    expect(api.combat.damage).toHaveBeenCalled();
  });
  it.each([
    [weaken, 200, 9],
    [strength, 190, 11],
    [curse, 200, 9],
    [bless, 190, 11],
  ])('applies Magery %o once to natural damage and restores it on removal', (spell, str, expected) => {
    const { api, mob, player, tick, ctx } = setup('orc', 1, {
      str, dmgMin: 10, dmgMax: 10, ai: 'aggressive',
    });
    api.combat.rollDamage = rollDamage;
    api.statusEffects = statusEffects;
    spell.cast(api, { sender: player }, mob);
    spell.cast(api, { sender: player }, mob);
    tick();
    expect(api.combat.damage).toHaveBeenLastCalledWith(api.world, player, expected, mob);
    expect(statusEffects.remove(mob, spell.name)).toBe(true);
    expect(mob.str).toBe(str);
    ctx.now += 5000;
    tick();
    expect(api.combat.damage).toHaveBeenLastCalledWith(api.world, player, 10, mob);
  });

  it.each(['aggressive', 'boss'])('uses the crimson dragon melee range on the %s path', (ai) => {
    const { api, mob, player, tick } = setup('crimson-dragon', 0, { ai });
    api.combat.rollDamage = rollDamage;
    tick();
    expect(api.combat.damage).toHaveBeenCalledTimes(1);
    const amount = api.combat.damage.mock.calls[0][2];
    expect(amount).toBeGreaterThanOrEqual(8);
    expect(amount).toBeLessThanOrEqual(10);
    expect(api.combat.damage).toHaveBeenCalledWith(api.world, player, amount, mob);
  });

  it('attacks without waiting for a player hit and maintains the melee cooldown', () => {
    const { api, mob, player, tick, state } = setup('orc', 3);
    tick();
    expect(state.targetSerial).toBe(player.serial);
    expect(mob.x).toBe(81);
    tick();
    tick();
    tick();
    expect(mob.x).toBe(82);
    expect(api.combat.damage).toHaveBeenCalledTimes(1);
  });
  it('keeps script overrides on XML spawns and honours the documented behavior field', () => {
    expect(desiredAiForMob({}, { behavior: 'archer' })).toBe('archer');
    expect(desiredAiForMob({ aiBehavior: 'aggressive', xmlAiOverride: 'aggressive' }, { ai: 'mage' })).toBe(
      'aggressive',
    );
  });
  it('leaves lethal hit handling to the server damage pipeline', () => {
    const { api, player, tick, state } = setup('orc', 1);
    api.corpse = { killMobile: vi.fn() };
    api.combat.damage.mockImplementationOnce((world, target) => {
      target.hp = 0;
      target.ghost = true;
      api.corpse.killMobile(world, target);
      return 80;
    });
    tick();
    expect(state.targetSerial).toBe(0);
    expect(api.corpse.killMobile).toHaveBeenCalledTimes(1);
    expect(api.combat.animate.mock.calls.some(([, actor]) => actor === player)).toBe(false);
  });
  it('casts across an unwalkable tile if vision and range still permit it', () => {
    const { api, tick } = setup('charybdis', 7);
    vi.spyOn(api.ai, 'stepMobile').mockReturnValue(false);
    vi.spyOn(api.ai, 'findPath').mockReturnValue(null);
    tick();
    tick();
    expect(api.combat.damage).toHaveBeenCalledTimes(1);
  });
  it('uses the reaction beat before firing a classic projectile and never shoots through walls', () => {
    const { api, player, tick, state } = setup('ratman-archer');
    tick();
    expect(api.combat.damage).not.toHaveBeenCalled();
    tick();
    expect(api.combat.damage).toHaveBeenCalledTimes(1);
    expect(player.client.send.mock.calls.some(([p]) => p[0] === 0x70 && p[1] === 0)).toBe(true);
    vi.spyOn(api.ai, 'canSee').mockReturnValue(false);
    player.x = 78;
    for (let i = 0; i < 10; i++) tick();
    expect(state.targetSerial).toBe(0);
    expect(api.combat.damage).toHaveBeenCalledTimes(1);
  });
  it('abandons lost, hidden, allied or remote players and goes home', () => {
    const { api, mob, player, tick, state } = setup('orc');
    tick();
    tick();
    expect(mob.x).toBe(82);
    player.hidden = true;
    tick();
    expect(state.targetSerial).toBe(0);
    expect(mob.x).toBe(81);
    player.hidden = false;
    mob.team = player.team = 8;
    tick();
    expect(state.targetSerial).toBe(0);
    player.team = 0;
    tick();
    expect(state.targetSerial).toBe(player.serial);
    player.x += 100;
    tick();
    expect(state.targetSerial).toBe(0);
    expect(api.combat.damage).not.toHaveBeenCalled();
  });
  it('retains a real detour until its steps have translated the actor', () => {
    const { api, ctx, mob, state } = setup('orc');
    const point = { x: 85, y: 80 };
    const step = api.ai.stepMobile.bind(api.ai);
    vi.spyOn(api.ai, 'stepMobile').mockImplementation((m, d) =>
      m.x === 80 && m.y === 80 && d === 2 ? false : step(m, d),
    );
    const route = vi.spyOn(api.ai, 'findPath').mockReturnValue([0, 0, 2, 2]);
    for (let i = 0; i < 4; i++) {
      approach(api, ctx, mob, state, point);
      ctx.now += 500;
    }
    expect([mob.x, mob.y]).toEqual([82, 78]);
    expect(route).toHaveBeenCalledTimes(1);
    expect(ctx.broadcastMove).toHaveBeenCalledTimes(4);
  });
  it('does not consume steps or repeat a movement packet on a rejected path', () => {
    const { api, ctx, tick } = setup('orc');
    vi.spyOn(api.ai, 'stepMobile').mockReturnValue(false);
    const route = vi.spyOn(api.ai, 'findPath').mockReturnValue(null);
    tick();
    tick();
    expect(route).toHaveBeenCalledTimes(1);
    expect(ctx.broadcastMove).not.toHaveBeenCalled();
  });
  it.each(['charybdis', 'ancient-lich'])('%s can close and swing with an empty mana pool', (kind) => {
    const { api, mob, tick } = setup(kind, 3);
    mob.mana = 0;
    for (let i = 0; i < 5; i++) tick();
    expect(mob.x).toBe(82);
    expect(api.combat.damage).toHaveBeenCalledTimes(1);
  });
  it('casts cheaper projectiles first and stronger ones as the target weakens', () => {
    const { api, ctx, mob, player, tick } = setup('charybdis');
    mob.mana = 30;
    tick();
    expect(mob.mana).toBe(30);
    tick();
    expect(mob.mana).toBe(24);
    expect(api.combat.animate).toHaveBeenCalledWith(ctx.world, mob, 12);
    player.hp = 10;
    ctx.now += 3000;
    tick();
    expect(mob.mana).toBe(15);
  });
  it('honours the legacy spellbook and applies poison via the real API method', () => {
    const { api, mob, player, tick } = setup('ancient-lich', 5, {
      spells: [{ mana: 7, damage: [6, 6], effect: { name: 'poison', data: { level: 2 } } }],
    });
    mob.mana = 40;
    tick();
    tick();
    expect(mob.mana).toBe(33);
    expect(api.poison.applyPoison).toHaveBeenCalledWith(player, 2, mob);
  });
  it.each([1, 6])('spreads three wolves from range %i into stable melee positions without A*', (range) => {
    const { api, mob, player, spawn, tick } = setup('wolf', range, { ai: 'predator' });
    const pack = [mob, spawn(), spawn()];
    const path = vi.spyOn(api.ai, 'findPath');
    const positions = () => pack.map((w) => [w.x, w.y]);
    for (let i = 0; i < 10; i++) pack.forEach(tick);
    const settled = positions();
    expect(new Set(settled.map(String)).size).toBe(3);
    for (const [x, y] of settled) {
      expect(Math.max(Math.abs(x - player.x), Math.abs(y - player.y))).toBe(1);
    }
    api.combat.damage.mockClear();
    for (let i = 0; i < 10; i++) pack.forEach(tick);
    expect(positions()).toEqual(settled);
    expect(new Set(api.combat.damage.mock.calls.map(([, , , hit]) => hit.attacker.serial)).size).toBe(3);
    expect(path).not.toHaveBeenCalled();
  });
  it('keeps biting if a crowded wolf cannot move to either side', () => {
    const { api, spawn, tick } = setup('wolf', 1, { ai: 'predator' });
    const mate = spawn();
    const step = vi.spyOn(api.ai, 'stepMobile').mockReturnValue(false);
    tick(mate);
    expect(step.mock.calls.length).toBeLessThanOrEqual(4);
    expect(api.combat.damage).toHaveBeenCalledTimes(1);
  });
  it('wolves pick injured prey and alert idle wild packmates without targeting one another', () => {
    const { api, playerAt, spawn, tick, state } = setup('wolf', 2, { ai: 'predator' });
    const mate = spawn(2),
      pet = spawn(-2);
    pet.controlled = true;
    const injured = playerAt(85);
    injured.hp = 5;
    tick();
    expect(state.targetSerial).toBe(injured.serial);
    expect(api.ai.bindings.get(mate.serial).state.targetSerial).toBe(injured.serial);
    expect(api.ai.bindings.get(pet.serial).state.targetSerial).toBe(0);
  });
  it('uses a ready ranged special if the first boss ability is too short, and closes on cooldown', () => {
    const { api, mob, tick, state } = setup('orc', 5, {
      ai: 'boss',
      specialAbilities: ['GraspingClaw', 'DragonBreath'],
    });
    tick();
    tick();
    expect(mob.x).toBe(81);
    expect(api.combat.damage).toHaveBeenCalledTimes(1);
    expect(state.cooldowns.DragonBreath).toBeGreaterThan(10000);
    expect(state.cooldowns.GraspingClaw).toBeUndefined();
    tick();
    expect(mob.x).toBe(82);
  });
  it('keeps the normal template behavior for a GM boss without specials', () => {
    const { api, player } = setup('orc', 5, { ai: 'mage', boss: true });
    const command = api.commands.register.mock.calls.find(([spec]) => spec.name === 'spawnboss')[0];
    command.run({ sender: player, state: { sendSystemMessage: vi.fn() }, args: ['orc'] });
    const spawned = [...api.world.mobiles.values()].at(-1);
    expect(spawned.kind).toBe('orc');
    expect(api.ai.bindings.get(spawned.serial).behavior).toBe('mage');
  });
  it.each(['orc-scout', 'thief', 'berserk', 'predator', 'ninja'])(
    '%s defends itself when cornered',
    (behavior) => {
      const { api, tick } = setup('orc', 1, { ai: behavior });
      vi.spyOn(api.ai, 'stepMobile').mockReturnValue(false);
      tick();
      tick();
      expect(api.combat.damage).toHaveBeenCalled();
    },
  );
});
