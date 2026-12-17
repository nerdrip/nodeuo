// Opt-in tests against trusted, operator-supplied Windows applications.
// Never discover or execute binaries from the repository automatically.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { randomBytes } from 'node:crypto';
import { cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import { Participant } from './mixed-shard-clients.mjs';

const root = path.resolve(import.meta.dirname, '../..');
const { values } = parseArgs({ options: {
  'require-all': { type: 'boolean' },
  'classic-only': { type: 'boolean' },
  'servuo-only': { type: 'boolean' },
} });
assert(!(values['classic-only'] && values['servuo-only']), 'Select only one direction or run both');
assert(!(values['require-all'] && (values['classic-only'] || values['servuo-only'])), '--require-all needs both directions');
const host = '127.0.0.1';
const data = process.env.UO_SRC;
if (data) assert(!/[\r\n]/.test(data), 'Invalid game data path');
const env = Object.fromEntries(Object.entries(process.env).filter(([name]) =>
  /^(?:PATH|PATHEXT|TEMP|TMP|SYSTEMROOT|WINDIR|COMSPEC|NUMBER_OF_PROCESSORS|PROCESSOR_ARCHITECTURE|PROGRAMFILES(?:\(X86\))?|PROGRAMDATA|COMMONPROGRAMFILES|LOCALAPPDATA|APPDATA|USERPROFILE|HOMEDRIVE|HOMEPATH)$/i.test(name)
));
const childApps = new Map();
const localPorts = new Set();

async function nextPort() {
  for (;;) {
    const listener = createServer();
    listener.listen(0, host);
    await once(listener, 'listening');
    const { port } = listener.address();
    await new Promise(resolve => listener.close(resolve));
    if (!localPorts.has(port)) { localPorts.add(port); return port; }
  }
}

function launch(program, args, cwd, options = {}) {
  const app = spawn(program, args, { cwd, windowsHide: true, env: { ...env, ...options }, stdio: 'pipe' });
  app.output = '';
  app.on('error', () => { app.failed = true; });
  app.stdin.on('error', () => { app.failed = true; });
  // Keep the tail only in memory. Desktop and server logs can contain logins.
  for (const stream of [app.stdout, app.stderr]) stream.on('data', chunk => {
    app.output = (app.output + chunk).slice(-16000);
  });
  childApps.set(app, new Promise(resolve => app.once('close', resolve)));
  return app;
}

async function until(app, label, check, seconds = 55) {
  const deadline = Date.now() + seconds * 1000;
  while (Date.now() < deadline) {
    if (app.failed || app.exitCode != null || app.signalCode) throw Error(label + ' exited before readiness');
    if (check()) return;
    await wait(125);
  }
  throw Error('Timed out waiting for ' + label);
}

async function stop() {
  for (const [app, closed] of [...childApps].reverse()) {
    if (app.pid && app.exitCode == null && !app.signalCode) app.kill();
    await closed;
    childApps.delete(app);
  }
}

function copy(source, dest, entry) {
  const from = path.join(source, entry), to = path.join(dest, entry);
  if (!existsSync(from)) return;
  cpSync(from, to, { recursive: true, force: false, errorOnExist: true, filter(file) {
    const stat = lstatSync(file);
    if (!stat.isDirectory() && !stat.isFile()) throw Error('Use an installation without links in the copied data');
    return true;
  } });
}

// A disposable scripted player creates the character first. Only the second
// entry can be attributed to ClassicUO. Do not copy previous login settings.
async function classic(dir, source, account, password) {
  for (const file of readdirSync(source)) {
    if (/^(?:ClassicUO\.exe(?:\.config)?|[^/\\]+\.dll(?:\.config)?)$/i.test(file)) copy(source, dir, file);
  }
  copy(source, dir, 'Data/Client');
  const tcpPort = await nextPort();
  const shard = launch(process.execPath, [path.join(root, 'apps/server/src/main.js')], dir, {
    UO_HOST: host, UO_PORT: '0', UO_ALLOW_EPHEMERAL_PORT: '1', UO_TCP_HOST: host, UO_TCP_PORT: String(tcpPort),
    UO_SAVE_DIR: path.join(dir, 'shard'), UO_SCRIPT_WATCH: '0', UO_DEV_AUTO_ACCEPT: '1', UO_HUFFMAN: '1', UO_LOG_PACKETS: '0',
  });
  await until(shard, 'NodeUO TCP', () => shard.output.includes('TCP listening on ' + host + ':' + tcpPort));
  const name = 'Rowan Ash';
  const player = new Participant({ transport: 'tcp', username: account, password, name }, { create: [] });
  try { await player.enter({ tcpPort }, false); } finally { await player.close(); }
  const marker = name + ' (' + player.identity.serial.toString(16) + ') entered world';
  await until(shard, 'seed character', () => shard.output.includes(marker));
  await wait(1600);
  shard.output = '';
  writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({
    username: account, ip: host, port: tcpPort, ultimaonlinedirectory: path.resolve(data),
    clientversion: process.env.NODEUO_CLASSIC_VERSION || '7.0.114.40',
    autologin: true, saveaccount: false, login_music: false, is_win_maximized: false,
    fps: 30, plugins: [], encryption: 0, lastservernum: 1,
  }));
  // The generated credentials are single-use, loopback-only and expire with this directory.
  const desktop = launch(path.join(dir, 'ClassicUO.exe'), [
    '-username', account, '-password', password, '-autologin', 'true',
    '-skiploginscreen', 'true', '-lastcharactername', name,
  ], dir);
  await until(desktop, 'ClassicUO world entry', () => shard.output.includes(marker));
  await wait(1200);
  assert.equal(desktop.exitCode, null, 'ClassicUO closed after login');
  assert.equal(shard.exitCode, null, 'NodeUO closed after login');
  return { entered: true, transport: 'tcp', sameCharacter: true };
}

async function servuo(dir, source, account, password) {
  for (const file of ['ServUO.exe', 'ServUO.exe.config', 'Scripts.dll', 'Ultima.dll',
    'zlibwapi32.dll', 'zlibwapi64.dll', 'Data', 'Spawns', 'RevampedSpawns']) copy(source, dir, file);
  mkdirSync(path.join(dir, 'Config'));
  // Configuration and account storage are deliberately new. Dynamic compilation
  // is disabled to keep package restore and build steps out of this check.
  for (const file of ['ChampionSpawns.xml','Honesty.cfg','Expansion.cfg','Client.cfg']) {
    copy(source, dir, 'Config/' + file);
  }
  const port = await nextPort(), bridgePort = await nextPort();
  const cfg = (file, value) => writeFileSync(path.join(dir, 'Config', file + '.cfg'), value + '\n');
  cfg('Compiler', 'Dynamic=False');
  cfg('Server', 'Name=NodeUOTrial\nListen=' + host + '\nAddress=' + host + '\nPort=' + port);
  cfg('DataPath', 'CustomPath=' + path.resolve(data));
  cfg('AutoSave', 'Enabled=False');
  cfg('AutoRestart', 'Enabled=False');
  const shard = launch(path.join(dir, 'ServUO.exe'), [], dir);
  shard.stdin.write('n\r\n');
  await until(shard, 'ServUO loopback', () => shard.output.split(/\r?\n/).some(line =>
    /Listening/i.test(line) && line.includes(host) && line.includes(String(port))), 90);
  const { chromium } = await import('../../apps/client/node_modules/playwright/index.mjs');
  const { createServer: createVite } = await import('../../apps/client/node_modules/vite/dist/node/index.js');
  const vite = await createVite({ root: path.join(root, 'apps/client'), server: { host, port: 0, watch: null, hmr: false } });
  let browser;
  try {
    await vite.listen();
    const origin = 'http://' + host + ':' + vite.httpServer.address().port;
    const endpoint = 'ws://' + host + ':' + bridgePort + '/bridge';
    const bridge = launch(process.execPath, [path.join(root, 'apps/bridge/src/main.js')], dir, {
      UO_BRIDGE_HOST: host, UO_BRIDGE_PORT: String(bridgePort),
      UO_BRIDGE_ALLOW: host + ':' + port, UO_BRIDGE_ORIGINS: origin, NODE_ENV: 'production',
    });
    await until(bridge, 'WebSocket bridge', () => bridge.output.includes(endpoint));
    browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || 'msedge' });
    const page = await browser.newPage({ viewport: { width: 1440, height: 940 } });
    page.setDefaultTimeout(45000);
    await page.goto(origin, { waitUntil: 'domcontentloaded' });
    await page.fill('#m-account', account);
    await page.fill('#m-password', password);
    await page.click('.uo-connection-settings summary');
    await page.selectOption('#m-mode', 'bridge');
    await page.fill('#m-host', host);
    await page.fill('#m-port', String(port));
    await page.fill('#m-bridge', endpoint);
    await page.click('#m-login');
    await page.waitForSelector('#cs-new,#ss-next');
    if (await page.locator('#ss-next').isVisible()) await page.click('#ss-next');
    await page.click('#cs-new');
    await page.fill('#cc-name', 'Rowan Ash');
    for (const id of ['cc-next', 'cc-next', 'cc-finish']) await page.click('#' + id);
    await page.waitForFunction(() => {
      if (!window.__uo?.world?.player?.serial || !window.__uo?.gc?.scene?._tiles) return false;
      const { world, gc } = window.__uo;
      const { x, y } = world.player;
      for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) {
        if (!gc.scene._tiles.visuals.get((((y >> 3) + j) << 16) | ((x >> 3) + i))?.ready) return false;
      }
      return true;
    }, undefined, { timeout: 90000 });
    assert.equal(await page.evaluate(() => Boolean(window.__uo.net.nodeUONegotiated)), false);
    return { entered: true, transport: 'bridge', tilesReady: 9, negotiated: false };
  } finally { try { await browser?.close(); } finally { await vite.close(); } }
}

const results = {};
for (const [key, source, program, task, omit] of [
  ['ClassicUO', process.env.NODEUO_CLASSIC_DIR, 'ClassicUO.exe', classic, values['servuo-only']],
  ['ServUO', process.env.NODEUO_SERVUO_DIR, 'ServUO.exe', servuo, values['classic-only']],
]) {
  if (omit) continue;
  if (process.platform !== 'win32' || !source || !existsSync(path.join(source, program)) ||
      !data || !existsSync(path.join(data, 'client.exe'))) {
    results[key] = { status: 'skipped', reason: 'Requires Windows, UO_SRC and an explicit application directory.' };
    continue;
  }
  const dir = mkdtempSync(path.join(tmpdir(), 'nodeuo-interop-'));
  const original = realpathSync(dir);
  const start = Date.now();
  try {
    console.log('[interop] starting ' + key);
    const detail = await task(dir, source, 'Trial' + randomBytes(4).toString('hex'), randomBytes(10).toString('hex'));
    results[key] = { status: 'passed', ...detail, ms: Date.now() - start };
  } catch (error) {
    // IPC exceptions can include a command line. Do not surface credential values.
    const reason = error.message.startsWith('Timed out waiting for ') ? error.message :
      error.name === 'TimeoutError' ? 'Client UI timeout' : 'Failed during application setup or world entry';
    results[key] = { status: 'failed', reason };
  } finally {
    await stop();
    if (realpathSync(dir) === original && path.dirname(original) === realpathSync(tmpdir()) &&
        path.basename(original).startsWith('nodeuo-interop-')) {
      rmSync(dir, { recursive: true, force: true, maxRetries: 8 });
    }
  }
}
mkdirSync(path.join(root, 'artifacts'), { recursive: true });
writeFileSync(path.join(root, 'artifacts/classic-interop.json'), JSON.stringify(results, null, 2) + '\n');
console.log(JSON.stringify(results));
if (Object.values(results).some(r => r.status === 'failed' || (values['require-all'] && r.status !== 'passed'))) process.exitCode = 1;
