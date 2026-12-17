// Never open a source database, even read-only SQLite can create sidecars.
// Only disposable, byte-verified copies go through the shard's boot code.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { constants, copyFileSync, createReadStream, existsSync, lstatSync, mkdirSync, mkdtempSync,
  readdirSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { World } from '../../apps/server/src/world/world.js';
import { AccountDB } from '../../apps/server/src/net/accounts.js';
import { loadWorldSync, saveWorldSync, SAVE_VERSION } from '../../apps/server/src/world/persistence.js';
import { getSchemaValueSync, loadAccountsSync, loadWorldSnapshotSync, verifyWorldDatabaseSync, WORLD_DATABASE_FILE } from '../../apps/server/src/world/sqlite-store.js';
import { scanWorldIntegrity } from '../../apps/server/src/systems/operational-diagnostics.js';

function outside(source, target) {
  const relative = path.relative(source, target);
  return path.isAbsolute(relative) || relative === '..' || relative.startsWith('..' + path.sep);
}

async function fingerprint(root, copyTo) {
  let files = 0, bytes = 0;
  const digest = createHash('sha256');
  async function visit(prefix) {
    for (const name of readdirSync(path.join(root, prefix)).sort()) {
      const key = path.join(prefix, name);
      const file = path.join(root, key);
      const stat = lstatSync(file);
      assert(!stat.isSymbolicLink() && (stat.isDirectory() || stat.isFile()), 'Unsupported link or special file in save');
      digest.update(JSON.stringify([key, stat.isDirectory() ? 'directory' : stat.size]));
      if (stat.isDirectory()) {
        if (copyTo) mkdirSync(path.join(copyTo, key), { mode: 0o700 });
        await visit(key);
      } else {
        for await (const chunk of createReadStream(file)) digest.update(chunk);
        if (copyTo) copyFileSync(file, path.join(copyTo, key), constants.COPYFILE_EXCL);
        files++;
        bytes += stat.size;
      }
    }
  }
  await visit('');
  return { files, bytes, sha256: digest.digest('hex') };
}

// Drop the potentially large preflight snapshot before loading the live object graph.
function preflight(dir) {
  const stored = loadWorldSnapshotSync(dir, { startup: true });
  if (stored.exists) {
    assert(!stored.corruptRows && stored.snapshot.version <= SAVE_VERSION, 'Corrupt or unsupported input snapshot');
    assert(verifyWorldDatabaseSync(dir).ok, 'Damaged input database');
  }
  const legacyFile = path.join(dir, 'accounts.json');
  let accounts = stored.snapshot ? loadAccountsSync(dir) : [];
  if (!accounts.length && existsSync(legacyFile) &&
      (!stored.snapshot || getSchemaValueSync(dir, 'legacy_accounts_imported') !== '1')) {
    accounts = JSON.parse(readFileSync(legacyFile, 'utf8'));
    assert(Array.isArray(accounts), 'Malformed legacy accounts');
  }
  for (const account of accounts) {
    const serials = (account.characters ?? []).filter(x => x != null).map(x => Number(x.mobileSerial));
    assert(serials.every(id => Number.isInteger(id) && id > 0 && id < 0x40000000) &&
      new Set(serials).size === serials.length, 'Invalid or duplicate character slot');
  }
  return { input: stored.exists ? 'sqlite' : 'legacy-players', accounts: accounts.length,
    mobiles: stored.snapshot?.mobiles.length, items: stored.snapshot?.items.length };
}

// Report counts and compare internal digests. Never print account data.
function boot(dir, checkpoint) {
  const world = new World();
  assert(loadWorldSync(world, dir), 'No populated SQLite or legacy player snapshot');
  const db = new AccountDB(dir);
  db.load();
  const integrity = scanWorldIntegrity(world);
  assert(integrity.ok, 'World integrity check failed');
  const bound = new Set();
  const identity = createHash('sha256');
  const add = row => identity.update(JSON.stringify(row));
  for (const name of [...db.accounts.keys()].sort()) {
    const account = db.accounts.get(name);
    add([name, account.hash, account.accessLevel, account.characters.map(x => x?.mobileSerial)]);
    for (const slot of account.characters) {
      if (!slot) continue;
      const mob = world.mobiles.get(slot.mobileSerial);
      assert(mob && !bound.has(mob.serial), 'Missing or multiply bound character');
      assert(!mob.accountName || mob.accountName.toLowerCase() === name, 'Character belongs to another account');
      bound.add(mob.serial);
    }
  }
  const bySerial = (a, b) => a.serial - b.serial;
  for (const m of [...world.mobiles.values()].sort(bySerial)) {
    if (m.accountName || m.isPlayer) assert(bound.has(m.serial), 'Unbound player character');
    add([m.serial, m.accountName, m.name, m.body, m.ownerSerial, m.x, m.y, m.z, m.map]);
  }
  for (const i of [...world.items.values()].sort(bySerial)) {
    add([i.serial, i.itemId, i.parent, i.amount, i.layer, i.hue, i.x, i.y, i.z, i.map]);
  }
  const counts = { accounts: db.accounts.size, characters: bound.size, mobiles: world.mobiles.size, items: world.items.size };
  if (checkpoint) {
    db.saveSync();
    saveWorldSync(world, dir);
  }
  assert(verifyWorldDatabaseSync(dir).ok, 'SQLite integrity or foreign key check failed');
  return { counts, identity: identity.digest('hex') };
}

export async function rehearseMigration({ source, backup } = {}) {
  assert(source && !lstatSync(source).isSymbolicLink(), 'Select an offline save directory with --source');
  const dir = realpathSync(source);
  const temp = realpathSync(tmpdir());
  assert(outside(dir, temp), 'Source must not contain the temporary directory');
  const files = readdirSync(dir);
  assert(files.includes(WORLD_DATABASE_FILE) || files.some(name => /^players\.json(?:\.gz)?(?:\.bak)?$/.test(name)), 'Missing world.sqlite or legacy players save');
  let destination;
  if (backup !== undefined) {
    assert(backup, 'Select a new backup directory');
    const requested = path.resolve(backup);
    destination = path.join(realpathSync(path.dirname(requested)), path.basename(requested));
    assert(outside(dir, destination) && !existsSync(destination), 'Backup must be a new directory outside the source');
  }
  const scratch = mkdtempSync(path.join(temp, 'nodeuo-rehearsal-'));
  try {
    const original = await fingerprint(dir, scratch);
    assert.deepEqual(await fingerprint(scratch), original, 'Copy differs from source');
    const { input, accounts, mobiles, items } = preflight(scratch);
    const before = boot(scratch, true);
    assert.equal(before.counts.accounts, accounts, 'Account count changed on first boot');
    if (input === 'sqlite') {
      assert.equal(before.counts.mobiles, mobiles, 'Mobile count changed on first boot');
      assert.equal(before.counts.items, items, 'Item count changed on first boot');
    }
    const after = boot(scratch, false);
    assert.deepEqual(before.counts, after.counts, 'Save counts changed on restart');
    assert(before.identity === after.identity, 'Roster, owner, position or inventory changed on restart');
    if (destination) {
      mkdirSync(destination, { mode: 0o700 });
      assert.deepEqual(await fingerprint(dir, destination), original, 'Source changed during backup');
      assert.deepEqual(await fingerprint(destination), original, 'Backup differs from source');
    }
    assert.deepEqual(await fingerprint(dir), original, 'Source changed during rehearsal');
    return { input, original, backupVerified: Boolean(destination), before: before.counts, after: after.counts,
      targetVersion: SAVE_VERSION, integrity: true, sourceUnchanged: true };
  } finally {
    if (path.dirname(scratch) === temp && path.basename(scratch).startsWith('nodeuo-rehearsal-')) {
      rmSync(scratch, { recursive: true, force: true, maxRetries: 3 });
    }
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { values } = parseArgs({ options: { source: { type: 'string' }, backup: { type: 'string' } } });
  try {
    console.log(JSON.stringify(await rehearseMigration(values), null, 2));
  } catch (error) {
    console.error('Rehearsal failed. ' + (error instanceof assert.AssertionError ? error.message.split('\n')[0]
      : 'Check input format, permissions, schema and disk space.'));
    process.exitCode = 1;
  }
}
