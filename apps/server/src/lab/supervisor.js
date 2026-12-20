import path from 'node:path';
import fs from 'node:fs/promises';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { fork } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createServer } from 'node:net';
import { compareCheckpoints } from './checkpoint-diff.js';

const main = fileURLToPath(new URL('../main.js', import.meta.url));
// A filtered pnpm command runs in apps/server. Saved copies of placemulti
// and multigump can no longer resolve the client relative to their own file
// in .gm-land, so keep their original cwd/apps/client/public/assets lookup.
const sourceRoot = fileURLToPath(new URL('../../../../', import.meta.url));
const layoutNames = ['town', 'field'];
const uid = () => randomUUID();
const validId = (value) => /^[a-f0-9-]{36}$/.test(value);
async function readJson(file, fallback) {
  try {
    return JSON.parse(await fs.readFile(file, 'utf8'));
  } catch (e) {
    if (e.code === 'ENOENT') return fallback;
    throw e;
  }
}
async function writeJson(file, data) {
  const temp = file + '.' + uid();
  await fs.writeFile(temp, JSON.stringify(data), { flag: 'wx', mode: 0o600 });
  await fs.rename(temp, file);
}
async function freePort() {
  const s = createServer();
  return new Promise((resolve, reject) => {
    s.on('error', reject);
    s.listen(0, '127.0.0.1', () => {
      const port = s.address().port;
      s.close(() => resolve(port));
    });
  });
}
async function copyTree(from, to) {
  await fs.cp(from, to, {
    recursive: true,
    force: false,
    errorOnExist: true,
    filter: async (p) => {
      const file = path.basename(p);
      if (['.git', 'node_modules', '.script-studio-archive'].includes(file)) return false;
      if ((await fs.lstat(p)).isSymbolicLink()) throw Error('GM Land refuses linked files in snapshots.');
      return true;
    },
  });
}
// An older GM Land fork may contain unpublished edits. Allow only new
// entry points whose implementation lives on the current server. Updating
// existing scripts still requires the explicit refresh-scripts action.
const additionalScripts = [
  ['commands', 'system', 'frontier', 'atlas.js'],
  ['commands', 'housing', 'arcane-stage.js'],
];
async function safeEntry(file, directory) {
  const stat = await fs.lstat(file).catch((error) => {
    if (error.code !== 'ENOENT') throw error;
    return null;
  });
  if (!stat) return false;
  if (stat.isSymbolicLink() || (directory ? !stat.isDirectory() : !stat.isFile() || stat.nlink !== 1)
      || (await fs.realpath(file)).toLowerCase() !== file.toLowerCase())
    throw Error('Unsafe or linked GM Land script entry.');
  return true;
}
async function ensureScriptDirectory(root, parts, create) {
  if (!await safeEntry(root, true)) return null;
  let current = root;
  for (const part of parts) {
    current = path.join(current, part);
    if (!await safeEntry(current, true)) {
      if (!create) return null;
      // Check each component before descending. Never mkdir recursively
      // through an unchecked junction in a user-editable script tree.
      await fs.mkdir(current);
      if (!await safeEntry(current, true)) throw Error('Missing GM Land script directory.');
    }
  }
  return current;
}
async function addMissingScripts(source, scripts) {
  for (const parts of additionalScripts) {
    const parents = parts.slice(0, -1), name = parts.at(-1);
    const origin = await ensureScriptDirectory(source, parents, false);
    if (!origin) continue;
    const from = path.join(origin, name);
    if (!await safeEntry(from, false)) continue;
    const destination = await ensureScriptDirectory(scripts, parents, true);
    if (!destination) throw Error('Missing GM Land scripts.');
    const to = path.join(destination, name);
    if (await safeEntry(to, false)) continue;
    await fs.copyFile(from, to, fs.constants.COPYFILE_EXCL);
  }
}
const actions = new Set(['stop', 'start', 'reset', 'snapshot', 'restore', 'refresh-scripts', 'archive']);
export class LabSupervisor {
  constructor({ saveDir, scriptsDir }) {
    this.source = path.resolve(scriptsDir);
    this.primary = path.resolve(saveDir);
    this.root = path.resolve(
      this.source,
      '../.gm-land',
      createHash('sha256').update(this.primary).digest('hex').slice(0, 16),
    );
    this.manifest = path.join(this.root, 'index.json');
    this.child = null;
    this.phase = 'stopped';
    this.pending = new Map();
    this.staffSessions = new Map();
    this.info = null;
    this.error = '';
    this.index = { world: null, layout: 'town', checkpoints: [], scripts: null };
    this.busy = false;
  }
  async load() {
    this.index = await readJson(this.manifest, this.index);
    const i = this.index;
    if (
      (i.world && !validId(i.world)) ||
      (i.scripts && !validId(i.scripts)) ||
      !layoutNames.includes(i.layout) ||
      !Array.isArray(i.checkpoints) ||
      i.checkpoints.some((c) => !validId(c.id) || !layoutNames.includes(c.layout))
    )
      throw Error('Unrecognised GM Land index.');
  }
  async update(fields) {
    const next = { ...this.index, ...fields };
    await writeJson(this.manifest, next);
    this.index = next;
  }
  async status() {
    if (!this.busy && !this.child) await this.load();
    return {
      phase: this.phase,
      busy: this.busy,
      layout: this.index.layout,
      world: this.index.world,
      checkpoints: this.index.checkpoints,
      error: this.error,
      ports: this.ports ?? null,
      info: this.info,
    };
  }
  async compare(before, after) {
    if (this.busy || this.disposed || this.comparison) throw Error('GM Land is busy.');
    this.comparison = new AbortController();
    try {
      if (!this.child) await this.load();
      const ids = [before, after];
      if (!ids.every((id) => typeof id === 'string' && validId(id) && id !== this.index.world &&
          id !== this.index.scripts && this.index.checkpoints.some((c) => c.id === id)))
        throw Error('Choose two saved GM Land checkpoints.');
      if (this.disposed || this.busy) throw Error('GM Land is busy.');
      return await compareCheckpoints(this.root, ids, this.comparison.signal);
    } finally { this.comparison = null; }
  }
  // Keep the main session token and its authority check in this process only.
  async launch(session, authorize, target) {
    if (this.busy || !this.ports || this.phase !== 'online') throw Error('Start GM Land first.');
    const role = authorize();
    if (!role || !['game', 'panel', 'classic'].includes(target)) throw Error('Invalid GM Land launch.');
    const { token, account, source, freshUntil } = session;
    const login = 'staff_' + createHash('sha256')
      .update(JSON.stringify([source, account.toLowerCase(), session.created])).digest('hex').slice(0, 20);
    if (this.staffSessions.get(token)?.role !== role) this.revokeSession(token);
    const lease = this.staffSessions.get(token) ?? { id: uid(), authorize, role };
    this.staffSessions.set(token, lease);
    if (!this.leaseTimer) {
      this.leaseTimer = setInterval(() => {
        for (const [key, active] of this.staffSessions)
          if (active.authorize() !== active.role) this.revokeSession(key);
      }, 1000).unref();
    }
    const { admin, ws } = this.ports;
    const pass = await this.request('staff-pass', {
      id: lease.id, login, role, target, freshUntil, ws, displayName: account,
    });
    if (this.staffSessions.get(token) !== lease || authorize() !== role) throw Error('Session expired.');
    return { adminPort: admin, ...pass };
  }
  confirmSession(token, freshUntil) {
    const lease = this.staffSessions.get(token);
    if (lease && lease.authorize() === lease.role && this.child?.connected)
      this.child.send({ action: 'staff-confirm', data: { id: lease.id, freshUntil } }, () => {});
  }
  revokeSession(token) {
    const lease = this.staffSessions.get(token);
    if (!lease) return;
    this.staffSessions.delete(token);
    if (this.child?.connected)
      this.child.send({ action: 'staff-revoke', data: { id: lease.id } }, () => {});
    if (!this.staffSessions.size) {
      clearInterval(this.leaseTimer);
      this.leaseTimer = null;
    }
  }
  async request(action, data = {}) {
    if (!this.child?.connected || (this.phase !== 'online' && action !== 'shutdown'))
      throw Error('Start GM Land first.');
    const id = uid();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(Error('GM Land action timed out.'));
      }, 15000);
      this.pending.set(id, { resolve, reject, timer });
      this.child.send({ id, action, data }, (err) => {
        if (err) {
          this.pending.delete(id);
          clearTimeout(timer);
          reject(err);
        }
      });
    });
  }
  run(action, data = {}) {
    if (this.disposed || this.busy || this.comparison) throw Error('GM Land is busy.');
    if (!actions.has(action)) throw Error('Unknown management action.');
    if (action === 'start' && this.child) throw Error('GM Land is already running.');
    if (action === 'reset' && !layoutNames.includes(data.layout)) throw Error('Choose a layout.');
    this.busy = true;
    this.phase = action;
    this.error = '';
    this.task = this.transition(action, data)
      .catch((error) => {
        this.error = String(error.message).slice(0, 320);
        this.phase = this.child?.connected ? 'online' : 'stopped';
      })
      .finally(() => {
        this.busy = false;
      });
    return { accepted: true };
  }
  async transition(action, data) {
    await this.load();
    await fs.mkdir(this.root, { recursive: true });
    const realRoot = await fs.realpath(this.root);
    if (
      realRoot.toLowerCase() !== this.root.toLowerCase() ||
      [this.source, this.primary].some(
        (p) => p === realRoot || p.startsWith(realRoot + path.sep) || realRoot.startsWith(p + path.sep),
      )
    )
      throw Error('Unsafe or linked GM Land directory.');
    const selected = this.index.checkpoints.find((c) => c.id === data.id);
    if (action === 'archive') {
      if (!selected) throw Error('Checkpoint not found.');
      await this.update({ checkpoints: this.index.checkpoints.filter((c) => c.id !== selected.id) });
      this.phase = this.child ? 'online' : 'stopped';
      return;
    }
    if (action === 'restore' && !selected) throw Error('Checkpoint not found.');
    if (action === 'snapshot' && !this.index.world) throw Error('No world to save.');
    if (action === 'snapshot' && this.unclean)
      throw Error('Resume the interrupted world before saving a checkpoint.');
    if (action === 'snapshot' && this.index.checkpoints.length >= 12)
      throw Error('Maximum 12 checkpoints. Archive a checkpoint first.');
    if (this.child) await this.stop();
    if (action === 'stop') {
      this.phase = 'stopped';
      return;
    }
    // Data and outfit validation use these two pure shared modules.
    // Do not link the public asset directory into a writable script workspace.
    const shared = path.join(this.root, 'client/src/shared');
    await fs.mkdir(shared, { recursive: true });
    for (const name of ['housedata.js', 'layers.js']) {
      await fs.copyFile(
        fileURLToPath(new URL('../../../client/src/shared/' + name, import.meta.url)),
        path.join(shared, name),
      );
    }
    if (!this.index.scripts || action === 'refresh-scripts') {
      const id = uid(),
        scripts = path.join(this.root, id, 'src');
      await copyTree(this.source, scripts);
      await this.update({ scripts: id });
    }
    const save = (id) => path.join(this.root, id, 'save');
    if (action === 'snapshot') {
      const id = uid(),
        label = String(data.label || 'Green Acres')
          .trim()
          .slice(0, 60);
      await copyTree(save(this.index.world), save(id));
      await this.update({
        checkpoints: [{ id, label, layout: this.index.layout, at: Date.now() }, ...this.index.checkpoints],
      });
    }
    if (!this.index.world || action === 'reset' || action === 'restore') {
      const world = uid();
      if (action === 'restore') await copyTree(save(selected.id), save(world));
      else await fs.mkdir(save(world), { recursive: true });
      await this.update({
        world,
        layout:
          action === 'restore' ? selected.layout : layoutNames.includes(data.layout) ? data.layout : 'town',
      });
    }
    if (this.disposed) return;
    const runDir = save(this.index.world);
    const scripts = path.join(this.root, this.index.scripts, 'src');
    for (const dir of [runDir, scripts])
      if ((await fs.realpath(dir)).toLowerCase() !== dir.toLowerCase())
        throw Error('Unsafe linked GM Land directory.');
    await addMissingScripts(this.source, scripts);
    const tcp = await freePort();
    if (this.disposed) return;
    this.pass = randomBytes(12).toString('hex');
    // Keep parent credentials, hooks, integrations and remote bind addresses out of the rehearsal shard.
    const env = Object.fromEntries(
      Object.entries(process.env).filter(([key]) =>
        /^(PATH|SystemRoot|HOME|USERPROFILE|TEMP|TMP|TMPDIR|LANG|TZ|WINDIR|LOCALAPPDATA|APPDATA|COMSPEC|PATHEXT)$/i.test(
          key,
        ),
      ),
    );
    Object.assign(env, {
      UO_LAB_CHILD: '1',
      UO_LAB_SCRIPTS: scripts,
      UO_LAB_LAYOUT: this.index.layout,
      UO_SAVE_DIR: runDir,
      UO_HOST: '127.0.0.1',
      UO_PORT: '0',
      UO_ALLOW_EPHEMERAL_PORT: '1',
      UO_TCP_PORT: String(tcp),
      UO_ADMIN_PORT: '0',
      UO_ADMIN_HOST: '127.0.0.1',
      UO_ADMIN_PASS: this.pass,
      UO_BOOTSTRAP_ADMIN_PASSWORD: this.pass,
      UO_ADMIN_USER: 'architect',
      UO_ADMINS: '',
      UO_DEV_AUTO_ACCEPT: '0',
      UO_SCRIPT_WATCH: '0',
      // Cold, private copies of the data and door catalogs may be read under
      // simultaneous load from the main shard. Keep live callback limits intact.
      UO_SCRIPT_INIT_TIMEOUT_MS: '1500',
      UO_SHARD_NAME: 'GM Land',
    });
    this.phase = 'starting';
    const execArgv = [
      '--permission',
      '--allow-fs-read=*',
      '--allow-worker',
      '--allow-addons',
      '--allow-fs-write=' + runDir,
      '--allow-fs-write=' + scripts,
    ];
    const child = fork(main, [], {
      cwd: sourceRoot,
      env,
      execArgv,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
    });
    this.child = child;
    let lastError = '';
    child.stdout.resume();
    child.stderr.on('data', (chunk) => {
      lastError = (lastError + chunk.toString()).slice(-1400);
    });
    await new Promise((resolve, reject) => {
      let ready = false;
      const timer = setTimeout(() => {
        child.kill();
        reject(Error('GM Land startup timed out.'));
      }, 105_000);
      const close = (code) => {
        clearTimeout(timer);
        this.staffSessions.clear();
        clearInterval(this.leaseTimer);
        this.leaseTimer = null;
        this.child = null;
        this.info = null;
        this.ports = null;
        this.pass = null;
        if (!ready || code !== 0) {
          this.unclean = true;
          if (lastError)
            console.warn(
              '[gm-land] child exited',
              code,
              lastError.replaceAll(env.UO_ADMIN_PASS, '[redacted]'),
            );
          this.error = 'GM Land exited unexpectedly. Check the local server logs.';
          reject(Error(this.error));
        }
        if (!this.busy) this.phase = 'stopped';
        for (const entry of this.pending.values()) {
          clearTimeout(entry.timer);
          entry.reject(Error('GM Land stopped.'));
        }
        this.pending.clear();
      };
      child.once('close', close);
      child.once('error', (err) => {
        clearTimeout(timer);
        reject(err);
      });
      child.on('message', (message) => {
        if (message.ready) {
          clearTimeout(timer);
          ready = true;
          this.phase = 'online';
          this.unclean = false;
          this.ports = message.ports;
          this.info = message.info;
          resolve();
          return;
        }
        const entry = this.pending.get(message.id);
        if (!entry) return;
        this.pending.delete(message.id);
        clearTimeout(entry.timer);
        if (message.error) entry.reject(Error(message.error));
        else {
          if (message.info) this.info = message.info;
          entry.resolve(message.result ?? { ok: true });
        }
      });
    });
  }
  async stop() {
    const child = this.child;
    if (!child) return;
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(Error('Save did not finish. Checkpoint cancelled.')), 45_000);
      child.once('close', (code) => {
        clearTimeout(timer);
        code === 0 ? resolve() : reject(Error('GM Land did not save cleanly.'));
      });
      if (child.connected) child.send({ action: 'shutdown' }, () => {});
    });
  }
  dispose() {
    if (this.disposing) return this.disposing;
    this.disposed = true;
    this.comparison?.abort();
    this.disposing = (async () => {
      await this.task;
      await this.stop();
    })();
    return this.disposing;
  }
}
