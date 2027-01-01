// Exercise a real shard, including world setup, SQLite and a cold restart.
// Never accept a URL, credentials or save directory from the environment.
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { basename, dirname, join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const host = '127.0.0.1';
const reports = resolve('artifacts/audit/createworld');
mkdirSync(reports, { recursive: true });
const folder = realpathSync(reports);
const saveDir = mkdtempSync(join(folder, 'shard-'));
const user = 'local-world-audit';
const pass = randomBytes(24).toString('hex');
const token = randomBytes(32).toString('hex');
const generations = [];
let server;

// Compare the actual isolated save, including WAL, by serial. A net delta
// alone can hide a simultaneous recreation and disappearance.
let previous;
function compareItems(label) {
  const db = new DatabaseSync(join(saveDir,'world.sqlite'),{readOnly:true,timeout:5000});
  const current = new Map();
  const passages = new Set();
  try {
    for (const {serial,payload} of db.prepare('SELECT serial,payload FROM entities WHERE kind = 1').iterate()) {
      const row = JSON.parse(payload);
      const {definitionId,itemId,artId,script,map,x,y,z,parent,_worldContentSeed,spawnerId,decayAt,fieldExpiresAt,isDecoration}=row;
      if (script==='teleporter' && row.teleportTo && !parent) {
        const to=row.teleportTo;
        passages.add([map,x,y,z,to.map,to.x,to.y,to.z].join(','));
      }
      current.set(serial,{serial,definitionId,itemId,artId,script,map,x,y,z,parent,_worldContentSeed,spawnerId,decayAt,fieldExpiresAt,isDecoration});
    }
  } finally { db.close(); }
  const sample = (a,b) => [...a.values()].filter(row=>!b.has(row.serial));
  const added=previous ? sample(current,previous) : [], removed=previous ? sample(previous,current) : [];
  const groups = rows => Object.fromEntries(Object.entries(
    Object.groupBy(rows,row=>row._worldContentSeed ?? row.script ?? row.definitionId ?? 'other')
  ).map(([key,list])=>[key,list.length]));
  for (const route of ['1,4194,3260,5,5,1127,1215,5','5,1127,1215,5,1,4194,3261,5']) {
    assert.ok(passages.has(route),label+' missing Underworld route '+route);
  }
  const records = [...current.values()].filter(r=>r._worldContentSeed);
  const stable = {'quest-ledger':1,'import-sources':88,'restored-stories':26,'eight-secrets':8,'expedition-passages':4,'puzzle-trails':5};
  const counts = groups(records);
  for (const [seed,n] of Object.entries(stable)) assert.equal(counts[seed],n,label+' '+seed);
  for (const row of [...added,...removed]) assert.ok(!Object.hasOwn(stable,row._worldContentSeed),label+' '+row.script);
  const delta={label,counts,items:current.size,added:added.length,removed:removed.length,
    addedBySource:groups(added),removedBySource:groups(removed),
    addedSample:added.slice(0,20),removedSample:removed.slice(0,20)};
  (generations.at(-1).sqlite ??= []).push(delta);
  console.log('SQLite',label,current.size,'+'+added.length,'-'+removed.length);
  previous=current;
}

async function start() {
  const probe = createServer().listen(0, host);
  await once(probe, 'listening');
  const port = probe.address().port;
  await new Promise(done => probe.close(done));
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('UO_')));
  Object.assign(env, {
    UO_HOST: host, UO_ADMIN_HOST: host, UO_PORT: '0', UO_ALLOW_EPHEMERAL_PORT: '1',
    UO_ADMIN_PORT: String(port), UO_ADMIN_USER: user, UO_ADMIN_PASS: pass, UO_CONTROL_TOKEN: token,
    UO_SAVE_DIR: saveDir, UO_SAVE_INTERVAL_MS: '0', UO_SCRIPT_WATCH: '0',
    UO_SHUTDOWN_DEADLINE_MS: '180000', NODE_ENV: 'development',
    // Parsing the bundled tables may take much longer on busy CI hosts.
    UO_SCRIPT_INIT_TIMEOUT_MS: '5000',
  });
  const child = spawn(process.execPath, ['apps/server/src/main.js'], {
    env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
  });
  const state = server = { child, base: 'http://' + host + ':' + port, text: '' };
  const capture = data => { state.text += String(data); };
  child.stderr.on('data', capture);
  child.stdout.on('data', capture);
  const started = Date.now();
  while (!state.text.includes('[admin] panel on ' + state.base + '/') || !state.text.includes('[uo-node] ready in ')) {
    if (Date.now() - started > 120000 || child.exitCode != null) throw Error('Isolated shard startup failed');
    await delay(100);
  }
  state.port = Number(/listening on ws:\/\/127\.0\.0\.1:(\d+)/.exec(state.text)?.[1]);
  assert.ok(state.port);
  assert.doesNotMatch(state.text.split('\n').filter(l=>l.includes('scripts ready:')).join(''), /\b[1-9]\d* failed\b/);
  const auth = await fetch(state.base + '/api/auth/login', {
    method: 'POST', headers: { 'Content-Type': 'application/json', origin: state.base },
    body: JSON.stringify({ username: user, password: pass }),
  });
  assert.equal(auth.status, 200);
  state.cookie = auth.headers.get('set-cookie').split(';', 1)[0];
  const setup = await request('setup');
  const counts = setup.catalogue.stages.map(({id, counts}) => ({ id, counts }));
  const { adventures, quests } = setup.catalogue;
  assert.equal(quests.archived,0);
  assert.equal(quests.imports,154);
  assert.equal(quests.routed,154);
  assert.equal(quests.rewarded,154);
  assert.equal(new Set(adventures.map(q=>q.id)).size,154);
  for (const q of adventures) {
    assert.ok(q.payout && !q.reason && q.sites.length,q.id);
    for (const point of q.sites) assert.ok([point.map,point.x,point.y].every(Number.isInteger),q.id);
  }
  generations.push({ adventures, boot: status(setup), version: setup.catalogue.version, counts, quests: setup.catalogue.quests, seeds:setup.catalogue.seeds, runs: [] });
  console.log('Boot', generations.length, status(setup));
}

function status({ populated, appliedVersion, items, mobiles, groups }) {
  return { populated, appliedVersion, items, mobiles, groups };
}

async function request(path, body) {
  const response = await fetch(server.base + '/api/world/' + path, {
    method: body ? 'POST' : 'GET', headers: { origin: server.base, cookie: server.cookie, 'Content-Type': 'application/json' },
    body: body && JSON.stringify(body), signal: AbortSignal.timeout(240000),
  });
  return response.json();
}

async function apply(label) {
  const { catalogue, populated, revision } = await request('setup');
  const selection = { stages: catalogue.stages.map(s => s.id), facets: [0,1,2,3,4,5],
    version: catalogue.version, repair: populated, revision };
  const result = await request('cmd', { command: 'createworld', selection });
  generations.at(-1).runs.push({ label, ...result });
  console.log(label, result.ok, result.report?.added, result.status);
  if (!result.ok) console.error(result.error, result.messages);
  assert.equal(result.ok, true);
  assert.equal(result.status.appliedVersion, selection.version);
  assert.equal(result.persistence.saved, true);
  assert.equal(result.report.fullWorldRun, true);
  assert.equal(result.report.ran, selection.stages.length);
  assert.equal(result.report.failed,0);
  compareItems(label);
  return result.report;
}

async function stop() {
  const { child, port } = server;
  try {
    const response = await fetch('http://' + host + ':' + port + '/internal/shutdown', {
      method:'POST', headers: { Authorization: 'Bearer ' + token }, signal: AbortSignal.timeout(15000),
    });
    assert.equal(response.status, 202);
    if (child.exitCode == null) await once(child, 'exit', { signal: AbortSignal.timeout(200000) });
    assert.equal(child.exitCode, 0);
  } finally {
    if (child.exitCode == null && child.signalCode == null) {
      child.kill();
      await once(child, 'close', { signal: AbortSignal.timeout(20000) });
    }
  }
  server = null;
}

try {
  await start();
  assert.equal(generations[0].boot.populated, false);
  const populated = await apply('populate');
  const landmarks = populated.stages.find(s => s.id === 'RuntimeLandmarks');
  for (const id of ['quest-visits','quest-discoveries','quest-encounters','puzzle-trails',
    'quest-ledger','import-sources','import-hunts','restored-stories','eight-secrets','expedition-passages']) {
    const expected = generations[0].seeds.find(s=>s.id===id).counts.reduce((sum,n)=>sum+n,0);
    assert.ok(expected > 0);
    assert.equal(landmarks.seeds.find(s=>s.id===id)?.added, expected, id);
  }
  assert.equal((await apply('repair')).added, 0);
  await stop();
  compareItems('first shutdown');
  await start();
  assert.equal(generations[1].boot.populated, true);
  compareItems('cold boot');
  if (process.argv.includes('--observe-expiry')) {
    const fields = [...previous.values()].filter(r=>r.script==='crystal-field-tele');
    const due = Math.max(...fields.map(r=>r.fieldExpiresAt));
    assert.ok(Number.isFinite(due) && due-Date.now()<70000, 'Missing bounded XML field timers');
    await delay(Math.max(0,due-Date.now())+3500);
    const live=status(await request('setup'));
    console.log('After XML field timers', live.items);
    generations[1].afterExpiry=live;
  }
  assert.equal((await apply('restore')).added, 0);
  await stop();
  compareItems('final shutdown');
} finally {
  if (server) {
    console.error(server.text.split('\n').filter(l => /failed|error|createworld|script.*ready/i.test(l))
      .slice(-20).map(l => l.slice(0, 180)).join('\n'));
    await stop();
  }
  writeFileSync(join(folder, 'cycle.json'), JSON.stringify(generations, null, 2));
  assert.equal(dirname(realpathSync(saveDir)), folder);
  assert.match(basename(saveDir), /^shard-[a-zA-Z0-9]{6}$/);
  rmSync(saveDir, { recursive: true, force: true, maxRetries: 3 });
}
