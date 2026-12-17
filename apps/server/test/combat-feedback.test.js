import { it, expect, vi } from 'vitest';
import { World } from '../src/world/world.js';
import { effects } from '../src/net/handlers/presentation.js';
import { rollDamage } from '../src/combat-formulas.js';

it('reports real criticals and resistance with no second damage roll or change in balance', () => {
  const attacker = () => ({
    isPlayer: true,
    str: 100,
    skills: {},
    lightningStrikeUntil: Date.now() + 10000,
    _weapon: { minDamage: 41, maxDamage: 49, damageBreakdown: { fire: 100 } },
  });
  const m = attacker(),
    def = { resist: { fire: 60 } },
    impact = {},
    rng = vi.fn(() => 0.35);
  expect(rollDamage(m, def, rng, m, impact)).toBe(rollDamage(attacker(), def, () => 0.35));
  expect(impact).toMatchObject({ resisted: true, critical: true });
  expect(rng).toHaveBeenCalledTimes(1);
  expect(m.lightningStrikeUntil).toBe(0);
});

it('sends one native 0x70 per arrow or bolt only to peers who see both actors', () => {
  const world = new World();
  const client = (x, map = 1) => {
    const m = world.createMobile({ x, y: 200, z: 0, map });
    m.client = { mobile: m, send: vi.fn() };
    world.markMobileOnline(m);
    return m;
  };
  const attacker = client(100),
    defender = client(103),
    observer = client(104),
    distant = client(301),
    other = client(103, 0);
  for (const [ammo, id] of [
    [0xf3f, 0xf42],
    [0x1bfb, 0x1bfe],
  ]) {
    effects.shoot(world, attacker, defender, ammo);
    const [bytes] = observer.client.send.mock.lastCall;
    expect(bytes).toHaveLength(28);
    expect(bytes[0]).toBe(0x70);
    expect((bytes[10] << 8) | bytes[11]).toBe(id);
  }
  expect(attacker.client.send).toHaveBeenCalledTimes(2);
  expect(defender.client.send).toHaveBeenCalledTimes(2);
  defender.hidden = true;
  effects.shoot(world, attacker, defender, 0xf3f);
  expect(observer.client.send).toHaveBeenCalledTimes(2);
  effects.playAt(world, attacker, { itemId: 0x3728 });
  expect(other.client.send).not.toHaveBeenCalled();
  expect(distant.client.send).not.toHaveBeenCalled();
});
