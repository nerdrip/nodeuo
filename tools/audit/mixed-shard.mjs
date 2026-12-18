import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import net from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { setTimeout as sleep } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import { parseLoginMaxWaiting } from '../../apps/server/src/net/login-work.js';
import { loadWorldSnapshotSync } from '../../apps/server/src/world/sqlite-store.js';
import { patrol, voyage, eventPatrol, stepMs } from './mixed-patrol.mjs';
import { assessSoak, soakLimits, soakMonitor } from './mixed-soak.mjs';
import { summarizeEntry, serverEntry, drainLogins, driverClock } from './mixed-entry.mjs';
import { Participant, waitFor } from './mixed-shard-clients.mjs';
import { siegeEncounters, dragonEncounter, relogWave, inspectPossessions } from './mixed-siege.mjs';

const { values } = parseArgs({
  options: {
    groups: { type: 'string' },
    ipv6: { type: 'boolean' },
    rounds: { type: 'string', default: '12' },
    save: { type: 'boolean' },
    siege: { type: 'boolean' },
    waves: { type: 'string' },
    label: { type: 'string' },
    seconds: { type: 'string' },
    soak: { type: 'boolean' },
    p95: { type: 'string' },
    'rss-mib': { type: 'string' },
    'retained-mib': { type: 'string' },
    slow: { type: 'boolean' },
    events: { type: 'boolean' },
    spectator: { type: 'boolean' },
    'fixed-crowd': { type: 'boolean' },
    'login-waves': { type: 'string' },
    'max-waiting': { type: 'string' },
  },
});
const limits = values.soak ? soakLimits(values) : null;
if (values.soak) {
  assert.ok(!values.slow && !values['login-waves'] && !values.waves, 'Use --soak with a timed patrol');
  values.seconds ??= '7200';
  values.label ??= 'soak-' + Date.now();
} else {
  assert.ok([values.p95, values['rss-mib'], values['retained-mib']].every(v => v === undefined),
    'Movement and memory budgets require --soak');
}
const loginWaves = Number(values['login-waves'] ?? 0);
const maxWaiting = parseLoginMaxWaiting(values['max-waiting']);
if (values['login-waves'] !== undefined) {
  assert.ok(
    Number.isInteger(loginWaves) && loginWaves >= 1 && loginWaves <= 10,
    '--login-waves requires 1..10 reconnects',
  );
  assert.ok(
    !values.events && !values.slow && !values.siege && !values.save && !values.waves && !values.seconds,
    'Only --groups, --ipv6, --max-waiting and --label apply to --login-waves',
  );
}
const seconds = Number(values.seconds ?? 0);
const paced = values.seconds !== undefined;
if (paced) {
  const [min, max] = values.soak ? [35, 28800] : [10, 1200];
  assert.ok(Number.isInteger(seconds) && seconds >= min && seconds <= max, '--seconds range is ' + min + '..' + max);
  assert.equal(values.waves, undefined, 'use siege mode for relog waves');
  values.siege = true;
  if (seconds >= 35) values.save = true;
}
const groups = Number(values.groups ?? (values.siege ? 3 : 1)),
  rounds = paced ? (seconds * 1000) / stepMs : Number(values.rounds);
const waves = Number(values.waves ?? (values.siege && !paced ? Math.min(rounds, 2) : 0));
assert.ok(Number.isInteger(groups) && groups >= 1 && groups <= 26, '--groups must be 1..26');
assert.ok(Number.isInteger(rounds) && rounds >= 1 && (paced || rounds <= 255), '--rounds must be 1..255');
assert.ok(Number.isInteger(waves) && waves >= 0 && waves <= Math.min(rounds, 12), 'invalid wave count');
if (values.siege)
  assert.ok(groups >= 2 && (paced || waves >= 1), '--siege requires at least two groups and one wave');
else assert.equal(waves, 0, '--waves requires --siege');
if (values['fixed-crowd']) assert.ok(values.spectator, '--fixed-crowd requires --spectator');
if (values.spectator) assert.ok(paced && !values.events && !values.soak && groups >= 22,
  '--spectator requires --seconds and at least 22 groups without --events or --soak');
if (values.events) assert.ok(paced, '--events requires an independent patrol with --seconds');
if (values.slow)
  assert.ok(groups >= 2 && !paced, '--slow needs two or more groups outside the capacity test');
const { label } = values;
if (label !== undefined) assert.match(label, /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,62}$/);
const reportPath = label
  ? 'artifacts/audit/mixed-runs/' + label + '.json'
  : 'artifacts/audit/mixed-shard.json';
if (label) assert.ok(!existsSync(reportPath), 'Choose a fresh label to preserve earlier reports');
const host = values.ipv6 ? '::1' : '127.0.0.1';
const authority = values.ipv6 ? '[::1]' : host;
const controlToken = randomBytes(32).toString('hex');
const saveDir = mkdtempSync(join(tmpdir(), 'nodeuo-mixed-shard-'));
const kinds = ['tcp', 'ws', 'nodeuo'];
const identities = Array.from({ length: groups }, (_, i) =>
  kinds.map((transport, j) => ({
    transport,
    name: 'Walker ' + String.fromCharCode(65 + j, 97 + i),
    username: transport + '-audit-' + i,
    password: randomBytes(12).toString('hex'),
  })),
).flat();
const metrics = Object.fromEntries(
  kinds.map((kind) => [kind, { create: [], reconnect: [], ping: [], move: [], status: [], skills: [] }]),
);
const startedAt = performance.now();
const samples = [];
const phaseCosts = new Map();
const report = {
  schema: 2,
  entries: [],
  label,
  runtime: {
    node: process.version,
    platform: process.platform,
    arch: process.arch,
    release: JSON.parse(readFileSync('package.json', 'utf8')).version,
  },
  scenario: {
    mode: paced ? 'capacity' : values.siege ? 'siege' : 'mixed',
    groups,
    waves,
    rounds,
    save: !!values.save,
  },
  phasesMs: {},
  retainedHeap: [],
  waves: [],
  checks: {},
  ok: false,
  groups,
  clients: identities.length,
  rounds: 0,
  autosaves: 0,
  worldAcks: 0,
  worldDeltas: 0,
  rejected: 0,
};
if (loginWaves) report.scenario = { mode: 'entry', groups, reconnects: loginWaves };
if (values.ipv6) report.scenario.ipv6 = true;
if (values['max-waiting'] !== undefined) report.scenario.maxWaiting = maxWaiting;
if (values.slow) report.scenario.slow = true;
if (values.events) report.scenario.events = true;
if (values.spectator) {
  report.scenario.spectator = true;
  report.adaptiveCrowd = !values['fixed-crowd'];
}
if (values.soak) Object.assign(report.scenario, { mode: 'soak', seconds });
let server;
let clients = [];
function stats(numbers) {
  const ordered = [...numbers].sort((a, b) => a - b);
  const at = (q) => Number((ordered[Math.ceil(q * ordered.length) - 1] ?? 0).toFixed(3));
  return { count: numbers.length, p50: at(0.5), p95: at(0.95), p99: at(0.99), max: at(1) };
}
async function start() {
  const probe = net.createServer().listen(0, host);
  await once(probe, 'listening');
  const tcpPort = probe.address().port;
  await new Promise((resolve) => probe.close(resolve));
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([name]) => !/^(UO_|NODEUO_|NODE_OPTIONS$)/i.test(name)),
  );
  if (values['fixed-crowd']) env.UO_ADAPTIVE_CROWD = '0';
  if (values['max-waiting'] !== undefined) env.UO_LOGIN_MAX_WAITING = String(maxWaiting);
  Object.assign(env, {
    UO_ADMIN_USER: identities[2].username,
    UO_BOOTSTRAP_ADMIN_PASSWORD: identities[2].password,
    UO_HOST: host,
    UO_TCP_HOST: host,
    UO_TCP_PORT: String(tcpPort),
    UO_PORT: '0',
    UO_ALLOW_EPHEMERAL_PORT: '1',
    UO_SAVE_DIR: saveDir,
    UO_SCRIPT_WATCH: '0',
    UO_DEV_AUTO_ACCEPT: '1',
    UO_CONTROL_TOKEN: controlToken,
    UO_HUFFMAN: '1',
    UO_LOG_PACKETS: '0',
    NODE_ENV: 'development',
    NODEUO_AUDIT_SLOW: values.slow ? '1' : '0',
    UO_SAVE_INTERVAL_MS: values.save ? '30000' : '0',
  });
  const child = spawn(
    process.execPath,
    ['--expose-gc', '--import', './tools/audit/mixed-shard-telemetry.mjs', 'apps/server/src/main.js'],
    { env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe', 'ipc'] },
  );
  const current = (server = { child, host, tcpPort, output: '', saves: [], saveFailed: false });
  // Track completed intervals independently of the bounded log tail. Lines
  // can span multiple pipe reads on long or heavily loaded stages.
  createInterface({ input: child.stdout }).on('line', (line) => {
    const m = /\[uo-node\] auto-saved \(interval;.*?, ([\d.]+)ms\)/.exec(line);
    if (m) current.saves.push(Number(m[1]));
  });
  createInterface({ input: child.stderr }).on('line', (line) => {
    if (/\[uo-node\] (?:auto-save|auxiliary save) failed:/.test(line)) current.saveFailed = true;
  });
  child.on('error', (error) => {
    current.error = error;
  });
  child.on('message', (message) => {
    if (message.type === 'patrol-costs') current.patrolCosts = message.costs;
    if (message.type === 'entry') current.entry = message.value;
    if (message.type === 'telemetry') {
      samples.push(message.sample);
      current.monitor?.sample(message.sample, current.saves.length - current.startSaves);
    }
    if (message.type === 'baseline') current.baseline = message.bytes;
    if (message.type === 'costs') {
      current.costs = message.rows;
      report.retainedHeap.push(message.heap);
    }
  });
  function capture(chunk) {
    current.output = (current.output + chunk.toString()).slice(-256000);
  }
  child.stdout.on('data', capture);
  child.stderr.on('data', capture);
  await waitFor(
    () => {
      if (current.error) throw current.error;
      if (child.exitCode != null) throw new Error('Shard startup failed');
      if (!current.output.includes('[uo-node] ready in ')) return false;
      current.port = Number(/listening on ws:\/\/\S+:(\d+) /.exec(current.output)?.[1]);
      return current.port;
    },
    'server readiness',
    45000,
  );
}
async function connect(reconnect) {
  clients = identities.map((id) => new Participant(id, metrics[id.transport]));
  const driver = driverClock();
  const results = await Promise.allSettled(
    clients.map((client) => client.enter(server, reconnect, !!loginWaves)),
  );
  const wave = summarizeEntry(clients, reconnect ? 'reconnect' : 'create', stats);
  wave.driver = driver();
  report.entries.push(wave);
  const failure = results.find((r) => r.status === 'rejected');
  if (failure || loginWaves) wave.server = await serverEntry(server);
  if (loginWaves && !failure) {
    assert.equal(wave.server.auth?.maxWaiting, maxWaiting, 'Unexpected login queue limit');
    assert.equal(wave.server.auth?.concurrency, 2, 'Unexpected login worker count');
    assert.equal(wave.server.connections, identities.length, 'Unexpected number of live transports');
    assert.equal(wave.server.negotiated, groups, 'Missing server-side world acceptance');
  }
  if (failure) {
    const first = Object.entries(wave.transports).find(([, t]) => t.errors.length);
    throw Error('Login failed: ' + first[0] + ' ' + JSON.stringify(first[1].errors[0]));
  }
}
async function encounters() {
  // Only one administrator is provisioned. The TCP and WS players act through
  // ordinary game packets and receive no elevated permissions.
  const [buyer, opponent, staff] = clients;
  const encounters = (report.encounters = {});
  staff.speak('[vendor provisioner');
  await sleep(200);
  encounters.purchase = await buyer.buy();
  encounters.pvpSwingMs = await opponent.swing(buyer.identity.serial);
  encounters.teleportMs = await staff.teleport({ x: 1630, y: 1680, z: 10 });
  staff.received.delete(0x78);
  staff.speak('[mobs crimson-dragon');
  const boss = (await staff.take(0x78)).packet;
  encounters.bossSwingMs = await staff.swing(new DataView(boss.buffer).getUint32(3));
  encounters.returnMs = await staff.teleport(staff.spawn);
}
function accountFor(client) {
  if (client.identity.transport === 'nodeuo')
    assert.ok(client.worldAcks > 0, 'Missing negotiated world updates');
  report.worldAcks += client.worldAcks;
  report.worldDeltas += client.worldDeltas;
  report.rejected += client.rejected;
}
async function stop() {
  for (const client of clients) accountFor(client);
  server.child.send({ type: 'costs' });
  await waitFor(() => server.costs, 'AI and script counters');
  for (const { label, calls, totalMs, maxMs } of server.costs) {
    const row = phaseCosts.get(label) ?? { label, calls: 0, totalMs: 0, maxMs: 0 };
    row.calls += calls;
    row.totalMs += totalMs;
    row.maxMs = Math.max(row.maxMs, maxMs);
    phaseCosts.set(label, row);
  }
  await Promise.all(clients.map((client) => client.close()));
  clients = [];
  const shutdownStart = performance.now();
  const response = await fetch(`http://${authority}:${server.port}/internal/shutdown`, {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + controlToken },
    signal: AbortSignal.timeout(5000),
  });
  await response.arrayBuffer();
  assert.equal(response.status, 202);
  await waitFor(() => server.child.exitCode != null || server.child.signalCode != null, 'shutdown', 30000);
  assert.equal(server.child.exitCode, 0);
  assert.equal(server.saveFailed, false, 'An interval or auxiliary save failed.');
  assert.ok(server.output.includes('[uo-node] final save written'));
  report.phasesMs[server.restarted ? 'secondShutdown' : 'firstShutdown'] = performance.now() - shutdownStart;
  server = undefined;
}
function inventory() {
  const { snapshot } = loadWorldSnapshotSync(saveDir);
  const purchases = report.encounters.purchases ?? [
    { ...report.encounters.purchase, owner: identities[0].serial },
  ];
  const nested = inspectPossessions(snapshot, identities, purchases);
  const worn = identities.map(({ serial, name }) => {
    const mob = snapshot.mobiles.find((m) => m.serial === serial);
    assert.equal(mob?.name, name);
    const items = snapshot.items
      .filter((item) => item.parent === serial)
      .map((item) => item.serial)
      .sort((a, b) => a - b);
    assert.ok(items.length >= 3, 'equipped inventory not persisted');
    return { serial, items };
  });
  let ship;
  if (values.soak && values.events) {
    const hulls = snapshot.items.filter(item => item.boat?.ownerSerial === identities[2].serial);
    assert.equal(hulls.length, 1, 'Expected one persistent voyage hull');
    const { serial, x, y, z, map, boat } = hulls[0];
    assert.ok(boat.anchored && boat.planks.length, 'Ship must be anchored with a plank');
    for (const id of boat.planks)
      assert.ok(snapshot.items.some(item => item.serial === id && item.boatPlank?.boatSerial === serial),
        'Missing plank on the patrol ship');
    ship = { serial, x, y, z, map, facing: boat.facing, planks: boat.planks };
  }
  return {
    ship,
    worn,
    nested,
    positions: identities.map(({ serial }) => {
      const actor = snapshot.mobiles.find((m) => m.serial === serial);
      return { x: actor.x, y: actor.y, z: actor.z };
    }),
  };
}
async function runScenario() {
  await start();
  report.phasesMs.startup = performance.now() - startedAt;
  const loginAt = performance.now();
  await connect(false);
  report.phasesMs.login = performance.now() - loginAt;
  if (loginWaves) {
    for (let i = 0; i < loginWaves; i++) {
      await drainLogins(server, clients);
      clients = [];
      await connect(true);
    }
    await drainLogins(server, clients);
    clients = [];
    await stop();
    report.phasesMs.total = performance.now() - startedAt;
    report.ok = true;
    return;
  }
  if (values.slow) {
    const { slowProbe } = await import('./mixed-slow.mjs');
    report.slow = await slowProbe(server, clients);
  }
  const encounterAt = performance.now();
  if (values.siege)
    report.encounters = await siegeEncounters(clients, (report.spellTrace = {}), values.events);
  else await encounters();
  if (paced && !values.events) report.encounters.voyage = await voyage(clients[2]);
  report.phasesMs.encounters = performance.now() - encounterAt;
  report.checks.encounters = !values.events;
  if (values.soak) {
    const vendors = new Set(report.encounters.purchases.map(p => p.vendorSerial));
    assert.equal(vendors.size, 1, 'Expected one provisioner for all purchases');
    server.child.send({ type: 'baseline', vendorSerial: report.encounters.purchases[0].vendorSerial });
    const baseline = await waitFor(() => server.baseline, 'connected heap baseline');
    server.startSaves = server.saves.length;
    server.monitor = soakMonitor(metrics, stats, baseline, limits, row => {
      console.log('[mixed-soak]', label, JSON.stringify(row));
    });
    report.soak = server.monitor.report;
    report.soak.fixedCounter = true;
  }
  const walkingAt = Date.now();
  const saves = () => server.saves.length;
  if (paced) {
    const count = saves();
    if (values.events) {
      const staff = clients[2];
      const walkers = clients.filter((client) => client !== staff);
      const controller = new AbortController();
      try {
        [report.stage] = await Promise.all([
          patrol(walkers, rounds, metrics, samples, stats, controller.signal),
          eventPatrol(
            staff,
            seconds,
            report.encounters,
            () => dragonEncounter(staff, report.spellTrace),
            controller.signal,
          ),
        ]);
      } finally {
        controller.abort();
      }
    } else if (values.spectator) {
      const { spectatorPatrol } = await import('./mixed-spectator.mjs');
      server.child.send({ type: 'measure-patrol', enabled: true });
      report.stage = await spectatorPatrol(clients, rounds, metrics, samples, stats);
      server.child.send({ type: 'measure-patrol', enabled: false });
      report.stage.callsMs = await waitFor(() => server.patrolCosts, 'spectator call samples');
      assert.equal(report.stage.crowd.staged > 0, report.adaptiveCrowd, 'unexpected distant queue activity');
      report.checks.spectator = true;
    } else report.stage = await patrol(clients, rounds, metrics, samples, stats);
    report.checks.encounters = true;
    report.stage.saves = saves() - count;
    report.stage.saveMs = stats(server.saves.slice(count));
    server.monitor?.end(report.stage.saves);
    server.monitor = null;
    report.rounds = rounds;
  }
  while (report.rounds < rounds) {
    await sleep(450);
    if (
      report.waves.length < waves &&
      report.rounds === Math.floor(((report.waves.length + 1) * rounds) / (waves + 1))
    ) {
      report.waves.push(
        await relogWave(clients, server, metrics, accountFor, report.waves.length, report.rounds),
      );
    } else await Promise.all(clients.map((client) => client.step(report.rounds)));
    report.rounds++;
  }
  // Skip the first report after the encounters; it also covers setup.
  const walking = samples.filter((s) => s.at >= walkingAt && Number.isFinite(s.intervalP99Ms)).slice(1);
  report.walkingIntervals = stats(walking.map((s) => s.intervalP99Ms));
  assert.equal(report.waves.length, waves);
  report.checks.relog = true;
  report.phasesMs.movement = Date.now() - walkingAt;
  // Match exact workload counts. A slow machine must not execute fewer
  // movements just because the next scheduled save came sooner.
  if (values.save) await waitFor(saves, 'interval save', 45000);
  report.autosaves = saves();
  report.autosaveMs = stats(server.saves);
  await stop();
  const saved = inventory();
  const restartAt = performance.now();
  await start();
  server.restarted = true;
  await connect(true);
  for (const [index, client] of clients.entries()) {
    const { x, y, z } = client.spawn;
    assert.deepEqual({ x, y, z }, saved.positions[index], 'saved coordinates changed at restart');
  }
  report.checks.positions = true;
  report.phasesMs.restart = performance.now() - restartAt;
  await sleep(450);
  await Promise.all(clients.map((client) => client.step(0)));
  await stop();
  const restored = inventory();
  if (saved.ship) {
    assert.deepEqual(restored.ship, saved.ship, 'Ship changed across restart');
    report.checks.ship = true;
  }
  assert.deepEqual(restored.worn, saved.worn);
  assert.deepEqual(restored.nested, saved.nested);
  report.checks.inventory = true;
  report.inventoryItems = saved.nested.length;
  report.phasesMs.total = performance.now() - startedAt;
  const rows = [...phaseCosts.values()].filter((row) => row.calls);
  const summarize = (entries) => {
    const calls = entries.reduce((n, r) => n + r.calls, 0);
    const totalMs = entries.reduce((n, r) => n + r.totalMs, 0);
    return {
      calls,
      totalMs,
      maxMs: Math.max(0, ...entries.map((r) => r.maxMs)),
      meanMs: calls ? totalMs / calls : 0,
    };
  };
  report.ai = summarize(rows.filter((row) => row.label === 'ai'));
  const scripts = rows.filter((row) => row.label !== 'ai');
  report.scripts = {
    ...summarize(scripts),
    top: scripts.sort((a, b) => b.totalMs - a.totalMs).slice(0, 12),
  };
  report.byTransportMs = Object.fromEntries(
    kinds.map((kind) => [
      kind,
      Object.fromEntries(Object.entries(metrics[kind]).map(([key, arr]) => [key, stats(arr)])),
    ]),
  );
  report.profiler = Object.fromEntries(
    ['eventLoopP99Ms', 'gcP99Ms', 'rssBytes', 'heapUsedBytes', 'eventLoopUtilizationPercent'].map((key) => [
      key,
      stats(samples.map((s) => s[key])),
    ]),
  );
  assert.ok(report.worldDeltas > 0, 'Missing negotiated world deltas');
  assert.equal(report.rejected, 0, 'Unexpected movement rejection');
  const expectedMoves =
    identities.length +
    (report.stage?.walkers ?? identities.length) * report.rounds -
    (report.stage?.missed ?? 0) -
    report.waves.reduce((n, row) => n + row.count, 0);
  assert.equal(
    kinds.reduce((n, k) => n + metrics[k].move.length, 0),
    expectedMoves,
  );
  report.checks.movement = true;
  if (values.soak) {
    Object.assign(report.soak, assessSoak(report));
    assert.equal(report.soak.reasons.length, 0, report.soak.reasons.join(', '));
    report.checks.soak = true;
  }
  report.ok = true;
}
try {
  await runScenario();
} catch (error) {
  // Keep the failed phase diagnosable without preserving account data.
  if (values.soak) {
    report.interrupted = {
      elapsedMs: Math.round(performance.now() - startedAt),
      saves: server?.saves.length,
      saveFailed: server?.saveFailed,
      transportMoves: Object.fromEntries(kinds.map(kind => [kind, metrics[kind].move.length])),
      completedWindows: report.soak?.windows.length ?? 0,
    };
  }
  if (!report.phasesMs.login) {
    report.loginProgress = Object.fromEntries(kinds.map((kind) => [kind, metrics[kind].create.length]));
    report.tcpProgress = clients
      .filter((c) => c.socket)
      .map((c) => ({
        read: c.socket.bytesRead,
        written: c.socket.bytesWritten,
        closed: c.socket.destroyed,
      }));
  }
  if (server && !loginWaves)
    console.error(
      server.output
        .split('\n')
        .filter((line) => /error|failed|warn/i.test(line))
        .slice(-8)
        .join('\n')
        .replaceAll(controlToken, '***'),
    );
  throw error;
} finally {
  await Promise.allSettled(clients.map((client) => client.close()));
  if (server?.child.pid && server.child.exitCode == null && server.child.signalCode == null) {
    server.child.kill('SIGKILL');
    await waitFor(() => server.child.exitCode != null || server.child.signalCode != null, 'child cleanup');
  }
  rmSync(saveDir, { recursive: true, force: true, maxRetries: 4 });
  mkdirSync('artifacts/audit/mixed-runs', { recursive: true });
  writeFileSync(reportPath, JSON.stringify(report, null, 2) + '\n', { flag: label ? 'wx' : 'w' });
  if (loginWaves) {
    console.table(
      report.entries.flatMap((e, wave) =>
        Object.entries(e.transports).map(([transport, row]) => ({
          wave,
          transport,
          ready: row.ready,
          errors: row.errors.length,
          driverLag: e.driver.maxLagMs,
          accountP95: row.phasesMs.account0xA8?.p95,
          readyP95: row.phasesMs.total?.p95,
          firstFailure: row.errors[0]?.phase ?? '-',
        })),
      ),
    );
    console.log(reportPath);
  } else console.log(report);
}
