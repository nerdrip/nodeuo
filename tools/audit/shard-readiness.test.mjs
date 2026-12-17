import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import { World } from '../../apps/server/src/world/world.js';
import { saveWorldSync, snapshotWorld } from '../../apps/server/src/world/persistence.js';
import { rehearsePopulation } from './shard-population.mjs';
import { rehearseMigration } from './shard-migration.mjs';

test('seeded players exercise every activity and retain their inventory', () => {
  const options = { players: 13, rounds: 3, seed: 123 };
  const report = rehearsePopulation(options);
  assert(report.hits > 0 && report.damage >= report.hits && report.restored);
  assert.deepEqual(Object.keys(report.actionMs).sort(), ['bank', 'combat', 'movement', 'portal', 'trade']);
  for (const action of Object.values(report.actionMs)) assert.equal(action.calls, 39);
  assert.equal(rehearsePopulation(options).digest, report.digest);
  assert.notEqual(rehearsePopulation({ ...options, seed: 124 }).digest, report.digest);
  assert.throws(() => rehearsePopulation({ players: 0 }));
});

function fixture(t, legacy = false, foreign = false) {
  const dir = mkdtempSync(path.join(tmpdir(), 'nodeuo-readiness-test-'));
  t.after(() => {
    if (path.dirname(dir) === path.resolve(tmpdir()) && path.basename(dir).startsWith('nodeuo-readiness-test-')) {
      rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
    }
  });
  const source = path.join(dir, 'offline');
  mkdirSync(source);
  const world = new World();
  const player = world.createMobile({ name: 'Sailor', x: 120, y: 120, z: 0, map: 1 });
  player.accountName = foreign ? 'not-owner' : 'owner';
  player.isPlayer = true;
  const pack = world.createItem({ itemId: 0x0E75, parent: player.serial, layer: 21 });
  world.createItem({ itemId: 0x0EED, amount: 25, parent: pack.serial });
  if (legacy) writeFileSync(path.join(source, 'players.json.gz'), gzipSync(JSON.stringify(snapshotWorld(world))));
  else saveWorldSync(world, source);
  writeFileSync(path.join(source, 'accounts.json'), JSON.stringify([{ username: 'owner', hash: 'fixture-only',
    mobileSerial: player.serial, accessLevel: 'Player' }]));
  return { source, backup: path.join(dir, 'rollback') };
}

for (const legacy of [true, false]) {
  test('offline ' + (legacy ? 'legacy' : 'SQLite') + ' rehearsal retains a byte-identical rollback copy', async t => {
    const { source, backup } = fixture(t, legacy);
    const files = readdirSync(source);
    const report = await rehearseMigration({ source, backup });
    assert.equal(report.input, legacy ? 'legacy-players' : 'sqlite');
    assert(report.backupVerified && report.sourceUnchanged && report.integrity);
    assert.deepEqual(report.before, { accounts: 1, characters: 1, mobiles: 1, items: 2 });
    assert.deepEqual(report.after, report.before);
    assert.deepEqual(readdirSync(source), files);
    assert.deepEqual(readdirSync(backup), files);
    for (const file of files) assert.deepEqual(readFileSync(path.join(source, file)), readFileSync(path.join(backup, file)));
    await assert.rejects(rehearseMigration({ source, backup }), /new directory/);
    await assert.rejects(rehearseMigration({ source, backup: path.join(source, 'child') }), /outside/);
    await assert.rejects(rehearseMigration({ source: path.dirname(source) }), /Missing world/);
  });
}

test('rehearsal rejects inconsistent ownership and unreadable SQLite', async t => {
  const { source, backup } = fixture(t, false, true);
  await assert.rejects(rehearseMigration({ source, backup }), /another account/);
  writeFileSync(path.join(source, 'world.sqlite'), 'broken');
  await assert.rejects(rehearseMigration({ source, backup }));
  assert.deepEqual(readdirSync(path.dirname(source)), ['offline']);
});
