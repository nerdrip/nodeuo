import { fork } from 'node:child_process';
import { EventEmitter } from 'node:events';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, expect, it, vi } from 'vitest';
import { LabSupervisor } from '../src/lab/supervisor.js';
import { readContentJSON } from '../../scripts/src/_content-layers.js';

vi.mock('node:child_process', () => ({ fork: vi.fn() }));

afterEach(() => {
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

it('resumes saved housing scripts with the same multi.json path from pnpm and the repository root', async () => {
  const root = await fs.mkdtemp(path.join(await fs.realpath(os.tmpdir()), 'nodeuo-lab-launch-'));
  const source = path.join(root, 'scripts', 'src');
  const lab = new LabSupervisor({ scriptsDir: source, saveDir: path.join(root, 'primary') });
  const server = fileURLToPath(new URL('../', import.meta.url));
  const catalogue = fileURLToPath(new URL('../../client/public/assets/multi.json', import.meta.url));
  const cwd = vi.spyOn(process, 'cwd');
  const start = async from => {
    cwd.mockReturnValue(from);
    const child = Object.assign(new EventEmitter(), { stdout: { resume() {} }, stderr: new EventEmitter() });
    vi.mocked(fork).mockImplementationOnce(() => {
      queueMicrotask(() => child.emit('message', { ready: true }));
      return child;
    });
    try {
      await lab.transition('start', {});
      const options = vi.mocked(fork).mock.lastCall[2];
      // This is the catalogue lookup in existing GM Land script snapshots.
      expect(path.resolve(options.cwd ?? process.cwd(), 'apps/client/public/assets/multi.json')).toBe(catalogue);
      const scripts = path.join(lab.root, lab.index.scripts, 'src');
      for (const name of ['housedata.js', 'layers.js']) {
        expect(await fs.readFile(path.join(scripts, '../../client/src/shared', name), 'utf8'))
          .toBe(await fs.readFile(new URL('../../client/src/shared/' + name, import.meta.url), 'utf8'));
      }
      const save = path.join(lab.root, lab.index.world, 'save');
      expect(options.env.UO_LAB_SCRIPTS).toBe(scripts);
      expect(options.env.UO_SAVE_DIR).toBe(save);
      expect(options.execArgv).toContain('--permission');
      expect(options.execArgv.filter(flag => flag.startsWith('--allow-fs-write='))).toEqual([
        '--allow-fs-write=' + save, '--allow-fs-write=' + scripts,
      ]);
      return scripts;
    } finally {
      child.emit('close', 0);
    }
  };
  try {
    const config = 'data/world/signs.json';
    const override = 'data/local/overrides/world/signs.json';
    const addition = 'data/local/custom/world/signs.json';
    for (const [file, rows] of [[config, [{ itemId:10 }]], [override, [{ key:0,value:{ itemId:11 } }]],
      [addition, [{ key:0,value:{ itemId:12 } }]]]) {
      await fs.mkdir(path.dirname(path.join(source, file)), { recursive:true });
      await fs.writeFile(path.join(source, file), JSON.stringify(rows));
    }
    const scripts = await start(path.resolve(server, '../..'));
    expect(readContentJSON(path.join(scripts, config))).toEqual([{ itemId:11 }, { itemId:12 }]);
    await fs.writeFile(path.join(scripts, override), '[]');
    const custom = path.join(scripts, 'placemulti.js');
    await fs.writeFile(custom, '// Private work in progress');
    expect(await start(server)).toBe(scripts);
    expect(readContentJSON(path.join(scripts, config))).toEqual([{ itemId:10 }, { itemId:12 }]);
    expect(readContentJSON(path.join(source, config))).toEqual([{ itemId:11 }, { itemId:12 }]);
    expect(await fs.readFile(custom, 'utf8')).toBe('// Private work in progress');
  } finally {
    cwd.mockRestore();
    await fs.rm(root, { recursive: true, force: true });
  }
});
