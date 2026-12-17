import { Worker, workerData, parentPort } from 'node:worker_threads';
import { DatabaseSync } from 'node:sqlite';
import { lstatSync, realpathSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import path from 'node:path';

const summary = () => ({ mobiles: 0, items: 0, dead: 0, gold: 0 });
const totals = () => ({ added: 0, removed: 0, moved: 0, updated: 0 });
const validKind = /^[a-z0-9][a-z0-9_-]{0,64}$/i;
function open(root, id) {
  const file = path.join(root, id, 'save', 'world.sqlite');
  const stat = lstatSync(file);
  if (!stat.isFile() || stat.nlink !== 1 || realpathSync(file) !== file || stat.size > 512 * 1024 * 1024)
    throw Error('Invalid checkpoint.');
  // Checkpoints are made after a clean shutdown. Immutable reads neither
  // create SQLite sidecars nor acquire a writer lock. Refuse an incomplete
  // checkpoint instead of silently ignoring any unmerged WAL transactions.
  if (['-wal', '-journal'].some((ext) => lstatSync(file + ext, { throwIfNoEntry: false })?.size))
    throw Error('Incomplete checkpoint.');
  return new DatabaseSync(pathToFileURL(file).href + '?mode=ro&immutable=1', { readOnly: true });
}

// Read the saved ledger relative to its own clock. Expiry must not depend
// on when the admin compares the saves. Never export text or actor IDs.
function ledgerSummary(db) {
  const row = db.prepare(`
    SELECT updated_at, octet_length(payload) AS bytes,
      CASE WHEN octet_length(payload) <= 16777216 THEN json_extract(payload, '$.worldMeta.livingWorld') END AS ledger
    FROM world_meta WHERE id = 1`).get();
  if (row && (row.bytes > 16 * 1024 * 1024 || row.ledger?.length > 2_000_000)) return null;
  const ledger = row?.ledger == null ? {} : JSON.parse(row.ledger);
  if (ledger.version != null && ledger.version !== 1) return null;
  const raid = ledger.minocRaid;
  const phase = ['defence', 'freight', 'won', 'lost'].includes(raid?.phase) ? raid.phase : 'idle';
  const count = (rows) => Array.isArray(rows) ? rows.length : 0;
  const crisis = ledger.ironCrisis;
  const at = row?.updated_at;
  return {
    phase,
    raiders: phase === 'defence' ? count(raid.guards) : 0,
    carrying: phase === 'freight' && Number.isSafeInteger(raid.carrier) && raid.carrier > 0,
    ingotsNeeded: crisis?.until > at && Number.isSafeInteger(crisis.remaining) ? Math.max(0, crisis.remaining) : 0,
    shipments: count(ledger.shipments),
    news: count(ledger.news),
    notices: Array.isArray(ledger.advertisements)
      ? ledger.advertisements.filter((a) => Number.isSafeInteger(a?.at) && a.at > at - 86_400_000).length : 0,
    queuedEditions: count(ledger.morningEditions),
  };
}
function* rows(db, count, kinds) {
  db.exec('PRAGMA trusted_schema = OFF; PRAGMA query_only = ON;');
  if (db.prepare('PRAGMA user_version').get().user_version !== 1) throw Error('Unsupported checkpoint.');
  count.ledger = ledgerSummary(db);
  const statement = db.prepare('SELECT serial,kind,map,x,y,z,parent,payload FROM entities ORDER BY serial');
  for (const row of statement.iterate()) {
    if (count.mobiles + count.items >= 150000 || row.payload.length > 2_000_000) throw Error('Checkpoint too large.');
    const data = JSON.parse(row.payload);
    if (row.kind === 0) {
      count.mobiles++;
      if (data.dead || data.ghost || data.hp === 0) count.dead++;
      const kind = data.definitionId || data.kind;
      if (!data.isPlayer && !data.accountName && typeof kind === 'string' && validKind.test(kind)
          && (kinds.has(kind) || kinds.size < 128)) {
        kinds.set(kind, (kinds.get(kind) || 0) + 1);
      }
    } else {
      count.items++;
      if (data.itemId === 0x0eed) count.gold += Math.max(0, data.amount ?? 1);
    }
    yield row;
  }
}
function compare({ root, ids }) {
  const a = open(root, ids[0]);
  let b;
  try {
    b = open(root, ids[1]);
    const before = summary(), after = summary(), creatures = new Map(), unused = new Map();
    const counts = { mobiles: totals(), items: totals() }, changes = [];
    const left = rows(a, before, unused), right = rows(b, after, creatures);
    let l = left.next().value, r = right.next().value;
    // Merge ordered streams. Never load an entire save or read accounts.
    while (l || r) {
      const row = !r || (l && l.serial < r.serial) ? l : r;
      const from = l?.serial === row.serial ? l : null;
      const to = r?.serial === row.serial ? r : null;
      const type = row.kind === 0 ? 'mobiles' : 'items';
      let action;
      if (!from) action = 'added';
      else if (!to) action = 'removed';
      else if (['map','x','y','z','parent'].some((key) => from[key] !== to[key])) action = 'moved';
      else if (from.payload !== to.payload) action = 'updated';
      if (action) {
        counts[type][action]++;
        const position = (s) => !s ? null : s.parent ? ['container', s.parent] : [s.map, s.x, s.y, s.z];
        if (changes.length < 48) changes.push({ serial: row.serial, type, action, from: position(from), to: position(to) });
      }
      if (from) l = left.next().value;
      if (to) r = right.next().value;
    }
    return { before, after, counts, changes, templates: [...creatures].sort((a,b) => b[1] - a[1]).slice(0, 40) };
  } finally { a.close(); b?.close(); }
}
if (workerData?.job === 'checkpoint-diff') {
  try { parentPort.postMessage(compare(workerData)); }
  catch { parentPort.postMessage(null); }
}

export function compareCheckpoints(root, ids, signal) {
  if (!Array.isArray(ids) || ids.length !== 2 || ids[0] === ids[1] ||
      !ids.every((id) => typeof id === 'string' && /^[a-f0-9-]{36}$/.test(id)))
    throw Error('Choose two different checkpoints.');
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL(import.meta.url), {
      execArgv: [], workerData: { job: 'checkpoint-diff', root, ids },
      resourceLimits: { maxOldGenerationSizeMb: 96 },
    });
    function stop() {
      reject(Error('Checkpoint comparison stopped.'));
      void worker.terminate();
    }
    const timer = setTimeout(stop, 12_000);
    signal.addEventListener('abort', stop, { once: true });
    worker.once('message', (result) => {
      if (result) resolve(result);
      else reject(Error('Checkpoints must be complete GM Land saves within the comparison limits.'));
    });
    worker.once('error', () => reject(Error('Checkpoint comparison failed.')));
    worker.once('exit', () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', stop);
      reject(Error('Checkpoint comparison ended without a report.'));
    });
  });
}
