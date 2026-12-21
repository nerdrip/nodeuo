// Electron main process. Spawns a single window that hosts the launcher UI
// and proxies child-process control (start/stop) plus log streams via IPC.
//
// Each "service" is a named pnpm command we can spawn. Output (stdout +
// stderr) is fanned out to all renderer windows via `service:log` IPC
// events. Stopping a service kills the whole process tree on Windows
// so a parent `cmd /c pnpm ...` doesn't orphan its node child.

const { app, BrowserWindow, dialog, ipcMain, shell } = require('electron');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const http = require('node:http');
const https = require('node:https');
const net = require('node:net');
const { randomBytes } = require('node:crypto');

// Repo root = three dirs above this file (apps/control-panel/src/main.cjs).
const REPO_ROOT = path.resolve(__dirname, '..', '..', '..');
const CONTROL_PANEL_SMOKE = process.env.UO_CONTROL_PANEL_SMOKE === '1';

// Canonical defaults — match the values hard-coded in tools/bats/*.bat so the
// GUI launcher and the shell launchers behave identically out of the box.
// Renderer reads these via the `defaults` IPC call to pre-fill its Settings
// form (placeholder + value); user overrides flow back via env-override.
const DEFAULTS = Object.freeze({
  UO_SRC:             'D:\\Games\\Electronic Arts\\Ultima Online Classic',
  UO_HOST:            '127.0.0.1',
  UO_PORT:            '2593',
  UO_TCP_PORT:        '2594',
  UO_ADMIN_HOST:      '127.0.0.1',
  UO_ADMIN_PORT:      '2596',
  UO_ADMIN_USER:      'admin',
  UO_ADMIN_PASS:      '',
  UO_ADMIN_HTTPS_TERMINATED: '0',
  UO_BOOTSTRAP_ADMIN_PASSWORD: '',
  UO_BRIDGE_HOST:     '127.0.0.1',
  UO_BRIDGE_PORT:     '2595',
  UO_BRIDGE_DEFAULT:  '',                 // empty = open relay; client picks target
  UO_SHARD_NAME:      'UO-Node',
  UO_CHARACTER_SLOTS: '5',
  UO_HUFFMAN:         '1',
  UO_DEV_AUTO_ACCEPT: '1',
  KTX2_TOKTX:         '',                 // optional absolute path to toktx.exe
});

/**
 * Service catalogue. Each entry knows its label (tab + button text), the
 * command to run, env vars to inject, and `ports` (TCP ports the service
 * will bind). `group` puts the button into a labelled toolbar section.
 *
 * `ports` is the source of truth for mutual exclusion: if another tracked
 * service shares a port with the one we're starting, stop it first. This is what
 *      makes `server` and `admin` (both UO_PORT) feel like radio buttons
 *      in the UI — clicking either silently swaps the other off without
 *      the operator having to chase down a port-in-use error.
 */
const SERVICES = {
  // ---- SERVER ---------------------------------------------------------
  // WS-only by default. Raw-TCP listener (port 2594) for legacy UO
  // clients (Razor/CUO desktop) is opt-in via the toolbar "TCP 2594"
  // checkbox — when checked, the renderer injects UO_TCP_PORT into the
  // env override on click. Without this guard, starting a browser-only
  // session also opened port 2594. Keep that listener disabled by
  // default so native clients can still be enabled with a single
  // click on the TCP checkbox.
  //
  // The optional raw TCP port is added only when the checkbox enables it.
  'server': {
    group: 'server',
    label: 'Start Server',
    cmd: 'pnpm', args: ['--filter', '@uo/server', 'dev'],
    env: {
      UO_HOST: DEFAULTS.UO_HOST,
      UO_PORT: DEFAULTS.UO_PORT,
    },
    ports: [Number(DEFAULTS.UO_PORT)],
    info: `WS ${DEFAULTS.UO_PORT}. Browser play. Tick "TCP ${DEFAULTS.UO_TCP_PORT}" in the toolbar to also accept ClassicUO/Razor/OSI clients. Mutually exclusive with "Server + Admin" — they share UO_PORT.`,
  },
  // ---- ADMIN (hidden — co-started by CLIENT's "+ Admin" toggle) ------
  // Same pnpm filter as 'server' but adds the admin-panel env so the
  // panel listens on UO_ADMIN_PORT alongside game traffic. Originally
  // surfaced as its own "Server + Admin" toolbar button alongside the
  // plain server. The client group now starts the admin service
  // when its "+ Admin" checkbox is enabled. The co-start list
  // below controls this dependency, so the toolbar no longer needs
  // a separate button to launch the server with the admin panel.
  // We keep the SERVICE entry (with `hidden: true` so the renderer
  // skips drawing a button) so:
  //   • the co-start path can still spawn it
  //   • `running.has('admin')` mutual exclusion vs 'server' still works
  //   • an operator can `pnpm --filter @uo/server dev` with these env
  //     vars set manually if they're bypassing the launcher
  'admin': {
    group: 'admin',
    hidden: true,
    label: 'Server + Admin',
    cmd: 'pnpm', args: ['--filter', '@uo/server', 'dev'],
    env: {
      UO_HOST: DEFAULTS.UO_HOST,
      UO_PORT: DEFAULTS.UO_PORT,
      UO_ADMIN_HOST: DEFAULTS.UO_ADMIN_HOST,
      UO_ADMIN_PORT: DEFAULTS.UO_ADMIN_PORT,
      UO_ADMIN_USER: DEFAULTS.UO_ADMIN_USER,
    },
    ports: [Number(DEFAULTS.UO_PORT), Number(DEFAULTS.UO_ADMIN_PORT)],
    info: `Co-started by Browser Client when "+ Admin" is ticked. Admin panel at http://${DEFAULTS.UO_ADMIN_HOST}:${DEFAULTS.UO_ADMIN_PORT}/.`,
  },
  // ---- CLIENT ---------------------------------------------------------
  // Co-starts the `admin` service so an admin account that logs into
  // the in-game client can open the admin panel in a second browser
  // tab without us asking them to also start a separate button. The
  // game client surfaces an "Open Admin Panel" link on login (gated by
  // `accessLevel === Admin`) that points at the co-started admin port.
  // The renderer can opt out of this dependency with the "+ Admin" toggle.
  'client': {
    group: 'client',
    label: 'Start Web Client',
    cmd: 'pnpm', args: ['--filter', '@uo/client', 'dev'],
    ports: [5173],
    info: `Vite dev on http://localhost:5173. Admin server is co-started by the SERVER group's "+ Admin" toggle (admin is part of @uo/server, not @uo/client).`,
  },
  // ---- ASSETS ---------------------------------------------------------
  'extract': {
    group: 'assets',
    label: 'Extract Assets',
    cmd: 'node', args: ['packages/extractor/extract.js', '--src', DEFAULTS.UO_SRC, '--out', 'apps/client/public/assets'],
    env: { UO_SRC: DEFAULTS.UO_SRC },
    ports: [],                                 // no listener
    exclusiveGroup: 'assets-write',
    requiresUoSource: ['anim.mul', 'anim.idx', 'Bodyconv.def', 'Body.def', 'mobtypes.txt'],
    info: `One-shot selectable UO mul/uop -> apps/client/public/assets. Open Scope to choose any of 23 asset steps, the animation-only preset, optional ServUO data and KTX2. Source: ${DEFAULTS.UO_SRC}.`,
    oneShot: true,
  },
  'ktx2-tool-install': {
    group: 'tools',
    label: 'Install KTX2 Tool',
    cmd: 'node', args: ['packages/extractor/ktx2-tool.js', '--install'],
    env: {},
    ports: [],
    info: 'Download/install Khronos KTX-Software so the toktx encoder is available for KTX2 atlas compression.',
    oneShot: true,
  },
  'ktx2-tool-check': {
    group: 'tools',
    label: 'Check KTX2 Tool',
    cmd: 'node', args: ['packages/extractor/ktx2-tool.js', '--check'],
    env: {},
    ports: [],
    info: 'Check whether the toktx encoder is available and print the path/version.',
    oneShot: true,
  },
  // ---- DEPENDENCIES ---------------------------------------------------
  'deps-install': {
    group: 'deps',
    label: 'Install Project Deps',
    cmd: 'pnpm', args: ['install'],
    env: {},
    ports: [],
    info: 'Run pnpm install for the whole workspace. Use after pulling the repo or changing package.json.',
    oneShot: true,
  },
  'deps-update': {
    group: 'deps',
    label: 'Update Project Deps',
    cmd: 'pnpm', args: ['update', '-r'],
    env: {},
    ports: [],
    info: 'Run pnpm update -r for the workspace. This can update pnpm-lock.yaml according to package.json ranges.',
    oneShot: true,
  },
  // ---- BRIDGE (hidden — auto-started via Client TCP toggle) -----------
  // The browser client → raw-TCP shard bridge. No longer rendered as a
  // separate button group; the Client toolbar's "TCP" checkbox starts
  // this service automatically alongside Vite. Listed here (with
  // `hidden: true` so the renderer skips drawing a button) so the IPC
  // start path can still spawn it. The reverse-proxy "bridge-in"
  // variant was removed entirely — it was a niche reverse-proxy that
  // nobody used in practice; if anyone needs it back, run
  // `pnpm --filter @uo/bridge start:debug` with UO_BRIDGE_DIRECTION=in
  // from the shell.
  'bridge-out': {
    group: 'bridge',
    hidden: true,
    label: 'Client TCP Bridge',
    cmd: 'pnpm', args: ['--filter', '@uo/bridge', 'start'],
    env: {
      UO_BRIDGE_HOST: DEFAULTS.UO_BRIDGE_HOST,
      UO_BRIDGE_PORT: DEFAULTS.UO_BRIDGE_PORT,
      UO_BRIDGE_DIRECTION: 'out',
    },
    ports: [Number(DEFAULTS.UO_BRIDGE_PORT)],
    info: 'The Client TCP toggle starts a local WebSocket bridge to the selected TCP shard. Packet dumps are off by default.',
  },
};

const GAME_FIELDS = ['UO_SRC', 'UO_HOST', 'UO_PORT', 'UO_TCP_PORT', 'UO_SHARD_NAME',
  'UO_CHARACTER_SLOTS', 'UO_BOOTSTRAP_ADMIN_PASSWORD'];
const SERVICE_FIELDS = {
  server: GAME_FIELDS,
  admin: [...GAME_FIELDS, 'UO_ADMIN_HOST', 'UO_ADMIN_PORT', 'UO_ADMIN_USER',
    'UO_ADMIN_PASS', 'UO_ADMIN_HTTPS_TERMINATED'],
  assets: ['UO_SRC', 'KTX2_TOKTX'],
  tools: ['KTX2_TOKTX'],
  bridge: ['UO_BRIDGE_PORT', 'UO_BRIDGE_DEFAULT'],
};

// Renderer settings are untrusted. Keep process options and service credentials
// out of IPC overrides, and scope inherited shard settings even on Windows.
function serviceEnvironment(service, overrides) {
  const fields = SERVICE_FIELDS[service.group] ?? [];
  if (typeof overrides !== 'object' || Array.isArray(overrides)
    || Object.entries(overrides).some(([key, value]) =>
      !fields.includes(key) || typeof value !== 'string' || value.includes('\0'))) return null;
  const shard = service.group === 'server' || service.group === 'admin';
  const env = {};
  for (const [key, value] of Object.entries(process.env)) {
    const name = key.toUpperCase();
    if (name === 'UO_CONTROL_TOKEN' || name === 'UO_TCP_PORT') continue;
    if (name.startsWith('UO_ADMIN_') && service.group !== 'admin'
        && !(shard && name === 'UO_ADMIN_USER')) continue;
    if (name === 'UO_BOOTSTRAP_ADMIN_PASSWORD' && !shard) continue;
    env[fields.includes(name) ? name : key] = value;
  }
  return Object.assign(env, service.env, overrides);
}

function validServiceArgs(id, args) {
  if (!Array.isArray(args)) return false;
  if (args.length === 0) return true;
  const stepList = (value) => typeof value === 'string' && /^[a-z][a-z0-9-]*(,[a-z][a-z0-9-]*)*$/.test(value);
  if (id !== 'extract' || args[0] !== '--only' || !stepList(args[1])) return false;
  if (args.length === 2) return true;
  if (args[2] !== '--ktx2') return false;
  return args.length === 3 || (args.length === 5 && args[3] === '--ktx2-only' && stepList(args[4]));
}

/** @type {Map<string, { proc: import('child_process').ChildProcess }>} */
const running = new Map();

let mainWin = null;
let quittingAfterServices = false;
let startQueue = Promise.resolve();
let pendingStarts = 0;
let stopAllPromise = null;

function createWindow() {
  mainWin = new BrowserWindow({
    width: 1180, height: 760,
    minWidth: 900, minHeight: 620,
    show: !CONTROL_PANEL_SMOKE,
    title: 'UO-Node Control Panel',
    autoHideMenuBar: true,
    backgroundColor: '#1a1410',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      sandbox: true,
    },
  });
  mainWin.loadFile(path.join(__dirname, 'renderer.html'));
  // The privileged preload belongs only to the local launcher document.
  // Open external links through the narrow HTTP(S) IPC action instead.
  mainWin.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  mainWin.webContents.on('will-navigate', (event) => event.preventDefault());
  mainWin.webContents.on('will-attach-webview', (event) => event.preventDefault());
  if (CONTROL_PANEL_SMOKE) {
    mainWin.webContents.once('did-finish-load', async () => {
      try {
        const result = await mainWin.webContents.executeJavaScript(`(async () => {
          await window.__uoControlPanelReady;
          return {
            title: document.title,
            serviceButtons: document.querySelectorAll('.svc-btn').length,
            extractSteps: document.querySelectorAll('[data-extract-step]').length,
            hasLogs: Boolean(document.getElementById('pane')),
            hasSettings: Boolean(document.getElementById('settings-bar')),
            initFailed: document.getElementById('pane')?.textContent?.startsWith('init failed:') ?? true,
          };
        })()`);
        const ok = result.title === 'UO-Node Control Panel'
          && result.serviceButtons >= 6
          && result.extractSteps === 23
          && result.hasLogs
          && result.hasSettings
          && !result.initFailed;
        const screenshotPath = String(process.env.UO_CONTROL_PANEL_SMOKE_SCREENSHOT || '').trim();
        if (screenshotPath) {
          await new Promise((resolve) => setTimeout(resolve, 100));
          const image = await mainWin.webContents.capturePage();
          fs.writeFileSync(path.resolve(REPO_ROOT, screenshotPath), image.toPNG());
        }
        console.log(`[control-panel-smoke] ${JSON.stringify({ ok, ...result })}`);
        app.exit(ok ? 0 : 1);
      } catch (error) {
        console.error(`[control-panel-smoke] ${error.stack || error.message}`);
        app.exit(1);
      }
    });
  }
  // Stop every running service when the window closes — avoids orphaned
  // node processes hanging around after the launcher quits.
  mainWin.on('closed', () => {
    void stopAll().then((result) => {
      if (!result.ok && process.platform === 'darwin') reportStopFailure(result);
    });
  });
}

function reportStopFailure(result) {
  const reasons = result.results?.filter((entry) => !entry.ok).map((entry) => entry.error).join('\n')
    || result.error || 'One or more services did not stop.';
  if (BrowserWindow.getAllWindows().length === 0) createWindow();
  dialog.showErrorBox('Services are still running', reasons);
}

app.whenReady().then(() => {
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('before-quit', (event) => {
  if (quittingAfterServices || (running.size === 0 && pendingStarts === 0)) return;
  event.preventDefault();
  void stopAll().then((result) => {
    if (!result.ok) {
      reportStopFailure(result);
      return;
    }
    quittingAfterServices = true;
    app.quit();
  }, (error) => {
    reportStopFailure({ error: error.message });
  });
});

// ---- IPC -------------------------------------------------------------------

ipcMain.handle('defaults', () => DEFAULTS);

ipcMain.handle('list-services', () => {
  // Filter to plain values (no callable refs) so the IPC marshaller is
  // happy. Add `running` flag so the UI can render correct button state.
  const out = {};
  for (const [id, s] of Object.entries(SERVICES)) {
    out[id] = {
      label: s.label,
      group: s.group ?? 'other',
      info: s.info,
      fields: SERVICE_FIELDS[s.group] ?? [],
      env: s.env || {},
      oneShot: !!s.oneShot,
      hidden: !!s.hidden,
      coStart: Array.isArray(s.coStart) ? [...s.coStart] : [],
      running: running.has(id),
    };
  }
  return out;
});

ipcMain.handle('start-service', (_e, { id, envOverride, options }) => {
  return startService(id, envOverride || {}, options || {});
});

ipcMain.handle('stop-service', (_e, { id }) => stopService(id));

ipcMain.handle('stop-all', () => stopAll());

ipcMain.handle('kill-port', (_e, { port }) => {
  const number = Number(port);
  if (!Number.isInteger(number) || number < 1 || number > 65_535) {
    return { ok: false, error: 'Invalid TCP port.' };
  }
  return { ok: true, killed: killByPort(number) };
});

ipcMain.handle('open-url', async (_e, { url }) => {
  let target;
  try { target = new URL(String(url ?? '')); }
  catch { return { ok: false, error: 'Invalid URL.' }; }
  if (!['http:', 'https:'].includes(target.protocol)) {
    return { ok: false, error: 'Only HTTP(S) links can be opened.' };
  }
  await shell.openExternal(target.href);
  return { ok: true };
});

ipcMain.handle('preflight-status', (_e, { sourcePath, toktxPath } = {}) => {
  return getPreflightStatus(sourcePath, toktxPath);
});

// Renderer-side fetches are deliberately sandboxed and cannot reliably probe
// localhost from a file:// Electron page (CORS varies between Electron
// versions). Keep the probe in the main process, restrict it to loopback, and
// expose only a tiny status object. The launcher uses this before opening the
// admin panel so a stale browser shell cannot masquerade as a working editor.
ipcMain.handle('probe-http', (_e, { url, timeoutMs } = {}) => {
  return probeLoopbackHttp(url, timeoutMs);
});

ipcMain.handle('choose-directory', async (_e, { defaultPath } = {}) => {
  const result = await dialog.showOpenDialog(mainWin, {
    title: 'Select Ultima Online Classic folder',
    defaultPath: defaultPath || DEFAULTS.UO_SRC,
    properties: ['openDirectory'],
  });
  return { ok: !result.canceled, path: result.filePaths?.[0] ?? null };
});

// ---- service spawn ---------------------------------------------------------

function probeLoopbackHttp(rawUrl, timeoutMs = 1_500) {
  let url;
  try { url = new URL(String(rawUrl ?? '')); }
  catch { return Promise.resolve({ ok: false, error: 'invalid URL' }); }
  if (!['http:', 'https:'].includes(url.protocol)
      || !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)) {
    return Promise.resolve({ ok: false, error: 'only loopback HTTP probes are allowed' });
  }
  const client = url.protocol === 'https:' ? https : http;
  const boundedTimeout = Math.max(100, Math.min(10_000, Number(timeoutMs) || 1_500));
  return new Promise((resolve) => {
    let settled = false;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      resolve(result);
    };
    const request = client.request(url, {
      method: 'GET',
      headers: { accept: 'text/plain', connection: 'close' },
    }, (response) => {
      response.resume();
      finish({
        ok: response.statusCode >= 200 && response.statusCode < 400,
        status: response.statusCode ?? 0,
      });
    });
    request.setTimeout(boundedTimeout, () => {
      request.destroy(new Error(`timeout after ${boundedTimeout}ms`));
    });
    request.on('error', (error) => finish({ ok: false, error: error.message }));
    request.end();
  });
}

function getPreflightStatus(sourcePath, toktxPath) {
  const source = String(sourcePath || DEFAULTS.UO_SRC).trim();
  const required = SERVICES.extract.requiresUoSource;
  let sourceNames = null;
  if (source && fs.existsSync(source)) {
    try { sourceNames = new Set(fs.readdirSync(source).map((name) => name.toLowerCase())); }
    catch { sourceNames = null; }
  }
  const missingSourceFiles = sourceNames
    ? required.filter((name) => !sourceNames.has(name.toLowerCase()))
    : [...required];
  const toktx = findToktxFast(toktxPath, process.env);
  return {
    uoSourceReady: Boolean(sourceNames && missingSourceFiles.length === 0),
    missingSourceFiles,
    servuoReady: fs.existsSync(path.join(REPO_ROOT, 'templates', 'ServUO')),
    ktx2Ready: Boolean(toktx),
    ktx2Path: toktx,
  };
}

function startService(id, envOverride, options = {}) {
  if (stopAllPromise) return Promise.resolve({ ok: false, error: 'Services are stopping. Try again when shutdown finishes.' });
  pendingStarts++;
  // Port probing and graceful swaps await I/O. Serialize starts so two quick
  // clicks cannot spawn duplicate children or race over the same game port.
  const result = startQueue.then(() => performStartService(id, envOverride, options));
  startQueue = result.catch(() => {}).finally(() => { pendingStarts--; });
  return result;
}

async function performStartService(id, envOverride, options = {}) {
  if (stopAllPromise) return { ok: false, error: 'Services are stopping.' };
  if (typeof id !== 'string' || !Object.hasOwn(SERVICES, id)) return { ok: false, error: 'Unknown service.' };
  const s = SERVICES[id];
  if (running.has(id)) return { ok: false, error: `${s.label} is already running.` };
  if (!validServiceArgs(id, options.extraArgs ?? [])) {
    return { ok: false, error: 'Invalid extraction options.' };
  }
  const env = serviceEnvironment(s, envOverride);
  if (!env) return { ok: false, error: 'Invalid settings for this service.' };
  if (id === 'server' || id === 'admin') {
    const slots = Number(env.UO_CHARACTER_SLOTS ?? DEFAULTS.UO_CHARACTER_SLOTS);
    if (!Number.isInteger(slots) || slots < 1 || slots > 7) {
      return { ok: false, error: 'UO_CHARACTER_SLOTS must be an integer from 1 to 7.' };
    }
    env.UO_CHARACTER_SLOTS = String(slots);
    env.UO_CONTROL_TOKEN = randomBytes(32).toString('hex');
    const local = (host) => ['127.0.0.1', '::1', 'localhost'].includes(String(host).toLowerCase());
    const publicGameBind = !local(env.UO_HOST)
      || (env.UO_TCP_PORT && !local(env.UO_TCP_HOST ?? env.UO_HOST));
    if (id === 'admin' && env.NODE_ENV !== 'production' && local(env.UO_ADMIN_HOST)
        && !publicGameBind && env.UO_ADMIN_PASS == null) env.UO_ADMIN_PASS = 'admin';
    if (publicGameBind) {
      env.UO_DEV_AUTO_ACCEPT = '0';
      emitLog(id, '[launcher] LAN bind disables automatic account creation. Use an existing account or set a bootstrap Admin password.\n');
    }
  }
  if (id === 'bridge-out' && env.UO_BRIDGE_DEFAULT) {
    const target = String(env.UO_BRIDGE_DEFAULT).trim().replace(/^tcp:\/\//i, '');
    const match = /^([^:/]+):(\d+)$/.exec(target);
    const port = Number(match?.[2]);
    if (!match || !Number.isInteger(port) || port < 1 || port > 65_535) {
      return { ok: false, error: 'UO_BRIDGE_DEFAULT must be a target in host:port form.' };
    }
    env.UO_BRIDGE_DEFAULT = target;
    env.UO_BRIDGE_ALLOW = target;
  }
  const portSettings = id === 'server' || id === 'admin'
    ? ['UO_PORT', 'UO_TCP_PORT', ...(id === 'admin' ? ['UO_ADMIN_PORT'] : [])]
    : id === 'bridge-out' ? ['UO_BRIDGE_PORT'] : [];
  for (const name of portSettings) {
    if (env[name] == null || env[name] === '') continue;
    const port = Number(env[name]);
    if (!Number.isInteger(port) || port < 1 || port > 65_535) {
      return { ok: false, error: `${name} must be a TCP port from 1 to 65535.` };
    }
  }
  const servicePorts = resolveServicePorts(id, s, env);

  // Check ports unrelated to tracked services before stopping a running
  // server. A blocked admin port must not take down a healthy game server.
  const trackedPorts = new Set([...running.values()].flatMap((entry) => entry.ports));
  for (const port of servicePorts) {
    if (trackedPorts.has(port)) continue;
    if (!await portIsAvailable(port)) {
      return { ok: false, error: `Port ${port} is already in use. Stop its owner or use the explicit Kill stray action.` };
    }
  }

  if (s.exclusiveGroup) {
    for (const otherId of running.keys()) {
      if (SERVICES[otherId]?.exclusiveGroup !== s.exclusiveGroup) continue;
      const error = `Cannot start ${s.label}: ${SERVICES[otherId].label} is still writing the asset directory.`;
      emitLog(id, `[launcher] ${error}\n`, true);
      return { ok: false, error };
    }
  }

  // Co-start dependencies: services that declare `coStart: ['admin', …]`
  // start the listed services first. The browser client lists `admin`
  // so the panel is already listening on the configured admin port
  // by the time the player logs in and the in-game UI surfaces
  // the "Open Admin Panel" link. Each co-start runs through this same
  // entrypoint so mutual exclusion and port checks apply normally.
  //
  // `options.skipCoStart` lets the renderer override the default per
  // click — the CLIENT group's "+ Admin" checkbox passes
  // `skipCoStart: ['admin']` when unticked so the operator can spin up
  // a thin Vite without the admin server attached. Persists in the
  // renderer's localStorage so the choice survives launcher restarts.
  const skipSet = new Set(Array.isArray(options.skipCoStart) ? options.skipCoStart : []);
  if (Array.isArray(s.coStart)) {
    // Diagnostic — log what we got from the IPC + what we'll do.
    // These two lines distinguish a toggle state that never reached
    // the main process from a state that the launcher received
    // but interpreted incorrectly.
    emitLog(id, `[launcher] co-start list for "${id}" = [${s.coStart.join(', ')}]; skipCoStart from renderer = [${[...skipSet].join(', ') || '(none)'}]`);
    for (const otherId of s.coStart) {
      if (skipSet.has(otherId)) {
        emitLog(id, `[launcher] co-start: skipping "${otherId}" (operator opt-out)`);
        continue;
      }
      if (!SERVICES[otherId]) {
        emitLog(id, `[launcher] co-start: WARN — no SERVICES entry for "${otherId}"`);
        continue;
      }
      if (running.has(otherId)) {
        emitLog(id, `[launcher] co-start: "${otherId}" already running, skip spawn`);
        continue;
      }
      emitLog(id, `[launcher] co-start: bringing up "${otherId}" alongside "${id}"`);
      const started = await performStartService(otherId, envOverride);
      if (!started.ok) return started;
    }
  }

  // Mutual exclusion: any RUNNING service that binds the same port as
  // the one we're starting gets stopped first. This is what makes the
  // 'server' / 'admin' pair behave like radio buttons in the UI —
  // clicking either silently swaps the other off. It also stops the
  // less-obvious case (e.g. starting 'admin' while a stale 'server'
  // is still cleaning up its port) from producing the cryptic
  // "EADDRINUSE" the operator would otherwise have to chase.
  //
  // Co-started services are excluded from this swap — they were just
  // brought up by us above, killing them would defeat the coStart.
  const wantPorts = new Set(servicePorts);
  const coStarted = new Set(Array.isArray(s.coStart) ? s.coStart : []);
  for (const [otherId, entry] of running) {
    if (otherId === id) continue;
    if (coStarted.has(otherId)) continue;
    const other = SERVICES[otherId];
    const otherPorts = entry.ports ?? other?.ports ?? [];
    if (!otherPorts.length) continue;
    const overlap = otherPorts.some((p) => wantPorts.has(p));
    if (overlap) {
      emitLog(id, `[launcher] auto-stopping "${otherId}" (port conflict on ${otherPorts.filter((p) => wantPorts.has(p)).join(', ')})`);
      const stopped = await stopService(otherId);
      if (!stopped.ok) return { ok: false, error: `${other.label} did not stop: ${stopped.error}` };
    }
  }

  // An untracked listener might belong to an unrelated app. The renderer
  // offers an explicit "Kill stray" action if the operator wants that.
  for (const port of servicePorts) {
    if (!await portIsAvailable(port)) {
      const error = `Port ${port} is already in use. Stop its owner or use the explicit Kill stray action.`;
      emitLog(id, `[launcher] ${error}\n`, true);
      return { ok: false, error };
    }
  }

  if (Array.isArray(s.requiresUoSource)) {
    const onlyArgIndex = Array.isArray(options.extraArgs)
      ? options.extraArgs.indexOf('--only')
      : -1;
    const selectedSteps = onlyArgIndex >= 0
      ? String(options.extraArgs[onlyArgIndex + 1] ?? '').split(',').map((step) => step.trim()).filter(Boolean)
      : null;
    const isServUOStep = (step) => step === 'decoration'
      || step === 'xmlspawner'
      || step.startsWith('servuo-');
    // The checkbox UI can run a narrow asset subset or only the in-repo
    // ServUO refresh. UO_SRC is needed only when at least one selected step
    // actually reads retail client files; KTX2 works on existing output.
    const needsUoSource = selectedSteps == null
      || selectedSteps.some((step) => step !== 'ktx2' && !isServUOStep(step));
    const needsAnimationConfig = selectedSteps == null || selectedSteps.includes('anim');
    if (!needsUoSource) {
      emitLog(id, '[launcher] extraction preflight — selected steps do not read UO_SRC.\n');
    }
    const source = String(env.UO_SRC ?? '').trim();
    let sourceNames = null;
    if (needsUoSource && source && fs.existsSync(source)) {
      try { sourceNames = new Set(fs.readdirSync(source).map((name) => name.toLowerCase())); }
      catch { sourceNames = null; }
    }
    const requiredFiles = needsAnimationConfig ? s.requiresUoSource : [];
    const missing = !needsUoSource
      ? []
      : !sourceNames
        ? [...requiredFiles]
        : requiredFiles.filter((name) => !sourceNames.has(name.toLowerCase()));
    if (needsUoSource && (!sourceNames || missing.length)) {
      const error = !source || !fs.existsSync(source)
        ? `UO_SRC does not exist: ${source || '(empty)'}`
        : `UO_SRC is incomplete; missing: ${missing.join(', ')}`;
      emitLog(id, `[launcher] extraction preflight failed — ${error}\n`, true);
      return { ok: false, error };
    }
    if (needsUoSource) emitLog(id, `[launcher] extraction preflight OK — ${source}\n`);
    if (needsAnimationConfig && ![...(sourceNames ?? [])].some((name) => /^animationframe.*\.uop$/i.test(name))) {
      emitLog(id, '[launcher] warning: no AnimationFrame*.uop files; modern bodies may have only legacy fallback art.\n', true);
    }
    if (needsAnimationConfig && !sourceNames?.has('animationsequence.uop')) {
      emitLog(id, '[launcher] warning: AnimationSequence.uop is absent; modern action remaps will use identity groups.\n', true);
    }
  }
  const extraArgs = Array.isArray(options.extraArgs) ? options.extraArgs : [];
  const onlyIndex = extraArgs.indexOf('--only');
  const onlySteps = onlyIndex >= 0
    ? String(extraArgs[onlyIndex + 1] ?? '').split(',').map((step) => step.trim())
    : [];
  const wantsKtx2 = id === 'extract'
    && (extraArgs.includes('--ktx2') || onlySteps.includes('ktx2'));
  if (wantsKtx2) {
    const toktx = findToktxFast(env.KTX2_TOKTX, env);
    if (!toktx) {
      const error = 'KTX2 is selected, but toktx is unavailable. Use TOOLS -> Install KTX2 Tool, configure KTX2_TOKTX, or untick KTX2.';
      emitLog(id, `[launcher] ${error}\n`, true);
      return { ok: false, error };
    }
    emitLog(id, `[launcher] KTX2 tool preflight OK — ${toktx}\n`);
  }
  // Args may carry tokens we want to substitute from the resolved env
  // (extractor's --src argument, mainly). Replace any literal default
  // path with the merged value so a UO_SRC override actually changes
  // where the extractor reads from.
  let args = s.args.map((a) => {
    if (a === DEFAULTS.UO_SRC && env.UO_SRC) return env.UO_SRC;
    return a;
  });
  // `options.extraArgs` carries the explicit checkbox scope (`--only`),
  // optional KTX2 post-processing and future per-launch flags. The renderer
  // sends an explicit list even for a full pass, so the visible selection is
  // always the source of truth for what the extractor will touch.
  if (Array.isArray(options.extraArgs) && options.extraArgs.length) {
    args = [...args, ...options.extraArgs];
    emitLog(id, `[launcher] extraArgs from renderer: [${options.extraArgs.join(', ')}]`);
  }
  // Only pnpm's Windows .cmd shim needs a shell, and its arguments are fixed
  // service definitions. User-selected paths and extraction flags go to node
  // directly, so cmd.exe cannot reinterpret them as shell commands.
  const shell = process.platform === 'win32' && s.cmd === 'pnpm';
  if (stopAllPromise) return { ok: false, error: 'Services are stopping.' };
  const proc = spawn(s.cmd, args, {
    cwd: REPO_ROOT,
    env,
    shell,
    windowsHide: true,
    detached: process.platform !== 'win32',
  });
  running.set(id, { proc, env, ports: servicePorts });
  emitLog(id, `[launcher] starting ${s.cmd} ${args.join(' ')} (cwd=${REPO_ROOT})\n`);
  emitLog(id, `[launcher] env override: ${Object.keys(envOverride).join(', ') || '(none)'}\n`);

  proc.stdout.setEncoding('utf8');
  proc.stderr.setEncoding('utf8');
  proc.stdout.on('data', (chunk) => emitLog(id, chunk));
  proc.stderr.on('data', (chunk) => emitLog(id, chunk, true));
  proc.on('exit', (code, signal) => {
    emitLog(id, `[launcher] exited code=${code} signal=${signal ?? ''}\n`, code !== 0);
    running.delete(id);
    if (mainWin && !mainWin.isDestroyed()) {
      mainWin.webContents.send('service:state', { id, running: false });
    }
  });
  proc.on('error', (error) => {
    emitLog(id, `[launcher] spawn failed: ${error.message}\n`, true);
    running.delete(id);
    if (mainWin && !mainWin.isDestroyed()) {
      mainWin.webContents.send('service:state', { id, running: false });
    }
  });
  if (mainWin && !mainWin.isDestroyed()) {
    mainWin.webContents.send('service:state', { id, running: true });
  }
  return { ok: true, pid: proc.pid };
}

function resolveServicePorts(id, service, env) {
  const ports = new Set(service.ports || []);
  const replaceDefault = (defaultValue, configuredValue) => {
    const configured = Number(configuredValue);
    if (!Number.isInteger(configured) || configured < 1 || configured > 65_535) return;
    const fallback = Number(defaultValue);
    if (Number.isInteger(fallback) && configured !== fallback) ports.delete(fallback);
    ports.add(configured);
  };
  if (id === 'server' || id === 'admin') {
    replaceDefault(DEFAULTS.UO_PORT, env.UO_PORT);
    if (env.UO_TCP_PORT) replaceDefault(DEFAULTS.UO_TCP_PORT, env.UO_TCP_PORT);
  }
  if (id === 'admin') replaceDefault(DEFAULTS.UO_ADMIN_PORT, env.UO_ADMIN_PORT);
  if (id === 'bridge-out') replaceDefault(DEFAULTS.UO_BRIDGE_PORT, env.UO_BRIDGE_PORT);
  return [...ports];
}

/**
 * Fast launcher-side KTX2 preflight. The extractor's comprehensive lookup is
 * useful as a CLI diagnostic, but recursively scanning Program Files from a
 * synchronous Electron IPC handler can freeze the whole window for a minute.
 * The panel only checks explicit config, PATH and its own installer directory.
 */
function findToktxFast(preferred, env) {
  const configured = String(preferred ?? '').trim();
  const candidates = [];
  if (configured) candidates.push(configured);
  // These are the same installation roots used by ktx2-tool.js, but each is
  // already narrowed to a KTX-specific directory. Searching inside them is
  // fast and recognises the normal Khronos installer location without the
  // minute-long freeze caused by scanning all of Program Files.
  const roots = [
    path.join(REPO_ROOT, 'tools', 'ktx-software'),
    env.ProgramFiles && path.join(env.ProgramFiles, 'KTX-Software'),
    env.ProgramFiles && path.join(env.ProgramFiles, 'Khronos Group', 'KTX-Software'),
    env['ProgramFiles(x86)'] && path.join(env['ProgramFiles(x86)'], 'KTX-Software'),
    env.LOCALAPPDATA && path.join(env.LOCALAPPDATA, 'Programs', 'KTX-Software'),
  ].filter(Boolean);
  for (const root of roots) {
    const found = findFileLimited(root, 'toktx.exe', 5);
    if (found) candidates.push(found);
  }
  candidates.push('toktx');
  for (const command of [...new Set(candidates)]) {
    if ((/[\\/]/.test(command) || /\.exe$/i.test(command)) && !fs.existsSync(command)) continue;
    const check = spawnSync(command, ['--version'], {
      cwd: REPO_ROOT,
      env,
      encoding: 'utf8',
      windowsHide: true,
      timeout: 2500,
    });
    if (!check.error && check.status === 0) return command;
  }
  return null;
}

function findFileLimited(root, fileName, depth) {
  if (depth < 0 || !fs.existsSync(root)) return null;
  let entries;
  try { entries = fs.readdirSync(root, { withFileTypes: true }); }
  catch { return null; }
  const direct = entries.find((entry) => entry.isFile() && entry.name.toLowerCase() === fileName.toLowerCase());
  if (direct) return path.join(root, direct.name);
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const nested = findFileLimited(path.join(root, entry.name), fileName, depth - 1);
    if (nested) return nested;
  }
  return null;
}

async function portIsAvailable(port) {
  if (!Number.isInteger(port) || port < 1 || port > 65_535) return false;
  const hasListener = (host) => new Promise((resolve) => {
    const socket = net.connect({ port, host });
    socket.once('connect', () => { socket.destroy(); resolve(true); });
    socket.once('error', () => resolve(false));
    socket.setTimeout(500, () => { socket.destroy(); resolve(false); });
  });
  if (await hasListener('127.0.0.1') || await hasListener('::1')) return false;
  const canBind = (host, ipv6Only = false) => new Promise((resolve) => {
    const probe = net.createServer();
    probe.once('error', (error) => resolve(error.code === 'EAFNOSUPPORT'));
    probe.listen({ port, host, ipv6Only }, () => probe.close(() => resolve(true)));
  });
  return await canBind('0.0.0.0') && await canBind('::', true);
}

function waitForProcessExit(proc, timeoutMs) {
  if (proc.exitCode != null || proc.signalCode != null) return Promise.resolve(true);
  return new Promise((resolve) => {
    const timer = setTimeout(() => finish(false), timeoutMs);
    const finish = (exited) => {
      clearTimeout(timer);
      proc.off('exit', onExit);
      proc.off('close', onExit);
      resolve(exited);
    };
    const onExit = () => finish(true);
    proc.once('exit', onExit);
    proc.once('close', onExit);
  });
}

function requestControlShutdown(env) {
  return new Promise((resolve) => {
    const configuredHost = String(env.UO_HOST ?? '127.0.0.1').trim();
    const host = configuredHost === '0.0.0.0' ? '127.0.0.1'
      : configuredHost === '::' ? '::1' : configuredHost;
    const request = http.request({
      host,
      port: Number(env.UO_PORT),
      method: 'POST',
      path: '/internal/shutdown',
      timeout: 3_000,
      headers: {
        Authorization: `Bearer ${env.UO_CONTROL_TOKEN}`,
        'Content-Length': 0,
      },
    }, (response) => {
      response.resume();
      resolve(response.statusCode === 202
        ? { ok: true }
        : { ok: false, error: `control endpoint returned HTTP ${response.statusCode}` });
    });
    request.on('error', (error) => resolve({ ok: false, error: error.message }));
    request.on('timeout', () => request.destroy(new Error('control endpoint timed out')));
    request.end();
  });
}

async function stopService(id) {
  const entry = running.get(id);
  if (!entry) return { ok: true };
  if (entry.stopPromise) return entry.stopPromise;
  entry.stopPromise = (async () => {
    emitLog(id, `[launcher] stopping pid=${entry.proc.pid}...`);
    if (id === 'server' || id === 'admin') {
      const reply = await requestControlShutdown(entry.env);
      if (!reply.ok) {
        const error = `Graceful shutdown failed: ${reply.error}. Server remains running to protect world data.`;
        emitLog(id, `[launcher] ${error}\n`, true);
        return { ok: false, error };
      }
      if (!await waitForProcessExit(entry.proc, 30_000)) {
        const error = 'Server did not exit within 30 seconds after accepting shutdown.';
        emitLog(id, `[launcher] ${error}\n`, true);
        return { ok: false, error };
      }
      return { ok: true };
    }
    if (process.platform === 'win32') {
      const killer = spawn('taskkill', ['/pid', String(entry.proc.pid), '/f', '/t'], { windowsHide: true });
      killer.on('error', (error) => emitLog(id, `[launcher] taskkill failed: ${error.message}\n`, true));
    } else {
      try { process.kill(-entry.proc.pid, 'SIGTERM'); }
      catch (error) {
        if (error.code !== 'ESRCH') emitLog(id, `[launcher] process group shutdown failed: ${error.message}\n`, true);
      }
    }
    const exited = await waitForProcessExit(entry.proc, 8_000);
    return exited ? { ok: true } : { ok: false, error: `${SERVICES[id].label} did not exit.` };
  })();
  try { return await entry.stopPromise; }
  finally { entry.stopPromise = null; }
}

/** Kill an untracked listener only after the operator selects "Kill stray". */
function killByPort(port) {
  if (process.platform !== 'win32') return 0;
  const result = spawnSync('netstat', ['-ano', '-p', 'TCP'], {
    windowsHide: true, encoding: 'utf8', timeout: 5_000,
  });
  if (result.error || result.status !== 0) return 0;
  const pids = new Set();
  for (const line of result.stdout.split(/\r?\n/)) {
    const columns = line.trim().split(/\s+/);
    if (columns.length < 5 || columns[0] !== 'TCP' || columns[3] !== 'LISTENING') continue;
    const localPort = Number(columns[1].slice(columns[1].lastIndexOf(':') + 1));
    if (localPort === port && /^\d+$/.test(columns[4])) pids.add(columns[4]);
  }
  let killed = 0;
  for (const pid of pids) {
    const outcome = spawnSync('taskkill', ['/pid', pid, '/f', '/t'], {
      windowsHide: true, stdio: 'ignore', timeout: 5_000,
    });
    if (outcome.status === 0) killed++;
  }
  return killed;
}

/** Stop every tracked service. UI exposes a "Stop all" button. */
function stopAll() {
  if (stopAllPromise) return stopAllPromise;
  stopAllPromise = (async () => {
    await startQueue;
    const results = await Promise.all([...running.keys()].map((id) => stopService(id)));
    return { ok: results.every((result) => result.ok), results };
  })().finally(() => { stopAllPromise = null; });
  return stopAllPromise;
}

function emitLog(id, chunk, isErr = false) {
  if (!mainWin || mainWin.isDestroyed()) return;
  // Strip ANSI escape codes — our renderer is plain HTML, the colour
  // codes look like garbage there.
  const clean = String(chunk).replace(/\x1b\[[0-9;]*m/g, '');
  mainWin.webContents.send('service:log', { id, text: clean, err: isErr });
}

// Bring extractor logs through too.
void fs;
