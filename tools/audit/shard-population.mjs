// Seeded, in-process workload. Exercise gameplay code without sockets or a live shard.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';
import * as protocol from '../../apps/server/node_modules/@uo/protocol/src/index.js';
import { World } from '../../apps/server/src/world/world.js';
import * as items from '../../apps/server/src/world/items.js';
import { resolveItemType } from '../../apps/server/src/world/item-types.js';
import { restoreWorld, snapshotWorld } from '../../apps/server/src/world/persistence.js';
import { createScriptGameApi } from '../../apps/server/src/script-game-api.js';
import { scanWorldIntegrity } from '../../apps/server/src/systems/operational-diagnostics.js';
import { swingOutcome, rollDamage } from '../../apps/server/src/combat-formulas.js';
import registerVendors from '../../apps/scripts/src/npcs/vendors/vendor.js';
import { bankGold, withdraw } from '../../apps/scripts/src/_bank.js';
import publicGate from '../../apps/scripts/src/items/scripts/world/public-moongate.js';

function validate(world) {
  const result = scanWorldIntegrity(world);
  assert(result.ok, JSON.stringify(result.issues.slice(0, 3)));
}

function inventory(world, actors) {
  return actors.map(({ mob, pack, box, spent, bought, drawn }) => {
    const player = world.mobiles.get(mob.serial);
    const purse = items.totalGold(world, pack.serial);
    const bank = items.totalGold(world, box.serial);
    assert.equal(world.items.get(pack.serial)?.parent, player.serial);
    assert.equal(world.items.get(box.serial)?.parent, player.serial);
    assert.equal(bank + purse + spent, 1000);
    assert.equal(purse, drawn - spent);
    let roots = 0;
    for (const item of items.containerChildren(world, pack.serial)) {
      if (item.itemId === 0x0F86) roots += item.amount;
    }
    assert.equal(roots, bought, 'purchased items went missing');
    return [player.accountName, player.map, player.x, player.y, purse, bank, roots];
  });
}

function stats(values) {
  values.sort((a, b) => a - b);
  const at = p => +values[Math.ceil(p * values.length) - 1].toFixed(4);
  return { calls: values.length, p50: at(0.5), p95: at(0.95), p99: at(0.99), max: at(1) };
}

export function rehearsePopulation({ players = 240, rounds = 10, seed = 1138 } = {}) {
  for (const [value, min, max] of [[players, 1, 1000], [rounds, 1, 20], [seed, 0, 0xffffffff]]) {
    assert(Number.isSafeInteger(value) && value >= min && value <= max, 'Invalid population settings');
  }
  let random = seed;
  const rng = () => (random = (Math.imul(random, 1664525) + 1013904223) >>> 0) / 4294967296;
  const world = new World();
  const vendors = new Map(), actors = [];
  const timings = { movement: [], combat: [], trade: [], bank: [], portal: [] };
  let hits = 0, damage = 0, packets = 0;
  const api = {
    world, items, protocol, game: createScriptGameApi({ world, protocol }),
    itemTypes: { resolve: resolveItemType }, commands: { register() {}, unregister() {} },
    vendors: { register: vendor => vendors.set(vendor.vendorSerial, vendor) },
    ai: { registerBehavior() {}, unregisterBehavior() {}, attach() {} },
    gumps: { send(_state, view, respond) {
      assert.equal(view.gumpId, 0xF00FA7E0);
      respond({ buttonId: 100 });
    } },
  };
  const gateScript = publicGate(api);
  // Group players in markets. Gate travel at each end moves the crowd across
  // sector boundaries and back, so stale spatial indexes are observable.
  let pair;
  for (let i = 0; i < players; i++) {
    if (i % 12 === 0) {
      const town = Math.floor(i / 12);
      pair = [0, 1].map(side => {
        const pos = { x: 100 + (town % 12) * 50 + side * 1200, y: 120 + Math.floor(town / 12) * 50, z: 0, map: 1 };
        const npc = world.createMobile({ ...pos, name: 'Merchant' });
        npc.vendorKind = 'mage';
        const dummy = world.createMobile({ ...pos, name: 'Practice target' });
        dummy.hits = dummy.hitsMax = 10000;
        const gate = items.createItem(world, { ...pos, itemId: 0x0F6C });
        return { pos, npc, dummy, gate };
      });
      for (const side of [0, 1]) pair[side].gate.gateNetwork = [{ ...pair[1 - side].pos, name: 'Market' }];
    }
    const mob = world.createMobile({ ...pair[0].pos, name: 'Scout' + i });
    mob.accountName = 'scout' + i;
    mob.isPlayer = true;
    mob.client = { mobile: mob, account: { accessLevel: 'Player' }, send() { packets++; }, sendSystemMessage() {} };
    const pack = items.createItem(world, { itemId: 0x0E75, parent: mob.serial, layer: 21, gumpId: 0x3C });
    const box = items.createItem(world, { itemId: 0x09AB, parent: mob.serial, layer: 29, gumpId: 0x4A });
    items.createItem(world, { itemId: 0x0EED, amount: 1000, parent: box.serial });
    actors.push({ mob, pack, box, pair, spent: 0, drawn: 0, bought: 0 });
  }

  const dispose = registerVendors(api);
  const start = performance.now();
  function time(key, action) {
    const before = performance.now();
    action();
    timings[key].push(performance.now() - before);
  }
  try {
    for (let round = 0; round < rounds; round++) {
      const side = round % 2;
      for (const actor of actors) {
        const { mob, box, pair } = actor;
        const { pos, dummy, npc, gate } = pair[side];
        time('movement', () => {
          assert(api.game.mobile.move(mob, { ...pos, x: pos.x + (rng() < 0.5 ? -1 : 1) }));
          assert.equal(Math.abs(mob.x - pos.x), 1);
        });
        time('combat', () => {
          if (swingOutcome(mob, dummy, rng()) === 'hit') {
            const amount = rollDamage(mob, dummy, rng);
            assert(amount >= 1 && amount < dummy.hits);
            dummy.hits -= amount;
            hits++;
            damage += amount;
          }
        });
        const vendor = vendors.get(npc.serial);
        const row = vendor.listStock().find(entry => entry.itemId === 0x0F86);
        const units = 1 + Math.floor(2 * rng());
        const cost = row.price * units;
        time('bank', () => {
          assert(withdraw(api, mob, box, cost));
          actor.drawn += cost;
          assert.equal(bankGold(api, box), 1000 - actor.drawn);
        });
        time('trade', () => {
          vendor.onBuy(mob.client, [{ serial: row.serial, amount: units }]);
          actor.bought += units;
          actor.spent += cost;
        });
        time('portal', () => {
          gateScript.onUse(world, gate, mob);
          assert.equal(mob.x, pair[1 - side].pos.x);
          assert.equal(mob.y, pair[1 - side].pos.y);
          assert([...world.sectors.mobileSerialsNear(mob.map, mob.x, mob.y, 2)].includes(mob.serial));
          assert(![...world.sectors.mobileSerialsNear(mob.map, pos.x, pos.y, 2)].includes(mob.serial));
        });
      }
    }
  } finally { dispose(); }
  const elapsedMs = +(performance.now() - start).toFixed(2);
  validate(world);
  const rows = inventory(world, actors);
  const restored = new World();
  restoreWorld(restored, JSON.parse(JSON.stringify(snapshotWorld(world))));
  validate(restored);
  assert.deepEqual(inventory(restored, actors), rows);
  const digest = createHash('sha256').update(JSON.stringify({ rows, hits, damage })).digest('hex');
  return {
    players, rounds, seed, digest, elapsedMs, hits, damage, packets, restored: true,
    actionMs: Object.fromEntries(Object.entries(timings).map(([name, values]) => [name, stats(values)])),
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { values } = parseArgs({ options: { players: { type: 'string' }, rounds: { type: 'string' }, seed: { type: 'string' } } });
  const result = rehearsePopulation(Object.fromEntries(Object.entries(values).map(([k, v]) => [k, Number(v)])));
  console.log(JSON.stringify(result, null, 2));
}
