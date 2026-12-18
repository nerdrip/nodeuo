import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import sharp from '../safe-sharp.js';

const cli = fileURLToPath(new URL('../extract.js', import.meta.url));
const digest = data => createHash('sha256').update(data).digest('hex');
const bodies = [400, 542];
// Walk, run, stand, melee swing, directed spell, recoil.
const actions = new Map([[0, 2], [2, 2], [4, 1], [9, 7], [16, 7], [20, 5]]);
const expand = channel => (channel << 3) | (channel >> 2);

// Synthetic People MUL. A single 16-pixel run marks the top of each 16×4
// frame. RGB identifies the wearer and facing, action, and frame respectively.
function writeAnimation(src) {
  const peopleOffset = body => 35000 + (body - 400) * 175;
  const idx = Buffer.alloc(peopleOffset(bodies.at(-1) + 1) * 12, 0xff);
  const entries = [];
  let position = 0;
  for (const body of bodies) for (const [action, count] of actions) for (let dir = 0; dir < 5; dir++) {
    const entry = Buffer.alloc(516 + count * (4 + 32));
    entry.writeUInt32LE(count, 512);
    for (let i = 0; i < count; i++) {
      const color = (((body === 400 ? 16 : 0) + dir) << 10) | (action << 5) | (i + 1);
      entry.writeUInt16LE(color, (i + 1) * 2);
      const offset = 516 + 4 * count + 32 * i;
      entry.writeUInt32LE(offset - 512, 516 + i * 4);
      [2, -1, 16, 4].forEach((value, j) => entry.writeInt16LE(value, offset + 2 * j));
      entry.writeUInt32LE((((-2 & 1023) << 22) | ((-3 & 1023) << 12) | 16) >>> 0, offset + 8);
      entry.fill(i + 1, offset + 12, offset + 28);
      entry.writeUInt32LE(0x7fff7fff, offset + 28);
    }
    const offset = (peopleOffset(body) + action * 5 + dir) * 12;
    idx.writeUInt32LE(position, offset);
    idx.writeUInt32LE(entry.length, offset + 4);
    entries.push(entry);
    position += entry.length;
  }
  writeFileSync(join(src, 'mobtypes.txt'), '400 HUMAN 0\n542 EQUIPMENT 0\n');
  writeFileSync(join(src, 'anim.idx'), idx);
  writeFileSync(join(src, 'anim.mul'), Buffer.concat(entries));
}

test('clean anim CLI publishes standing, movement and combat art and repairs a partial output', async t => {
  const root = mkdtempSync(join(tmpdir(), 'nodeuo-poses-cli-'));
  t.after(() => {
    assert.match(basename(root), /^nodeuo-poses-cli-/);
    rmSync(root, { recursive: true, force: true });
  });
  const src = join(root, 'source'), out = join(root, 'new assets'), folder = join(out, 'classic-poses');
  mkdirSync(src);
  writeAnimation(src);
  writeFileSync(join(src, 'Prof.txt'), 'Begin\nTrueName Archer\nEnd\n');
  const run = args => {
    execFileSync(process.execPath, [cli, ...args], { cwd: root, windowsHide: true });
    assert.ok(!existsSync(join(out, 'professions.json')), '--only must not run unrelated extractors');
  };
  run(['--src', src, '--out', out, '--only', 'anim']);
  const native = JSON.parse(readFileSync(join(out, 'mobiles-atlas-index.json')));
  const nativePng = readFileSync(join(out, native.pages[0].file));
  assert.equal(digest(nativePng), native.pages[0].sha256);
  const marker = () => JSON.parse(readFileSync(join(folder, 'current.json')));
  const current = marker();
  assert.equal(current.schemaVersion, 3);
  assert.equal(current.source, native.revision);
  assert.equal(current.inventory, digest(JSON.stringify(current.files)));
  const read = name => {
    const bytes = readFileSync(join(folder, name));
    assert.equal(bytes.length, current.files[name]);
    assert.ok(name.includes(digest(bytes)), name);
    return bytes;
  };
  const index = read(`index-${current.sha256}.json`);
  assert.equal(index.length, current.bytes);
  const idle = JSON.parse(index);
  const loadBank = (kind, row) => {
    const data = read(`${kind}-${row.sha256}.json`);
    assert.equal(data.length, row.bytes);
    return JSON.parse(data);
  };
  assert.equal(idle.movement[0].file, native.pages[0].file);
  assert.equal(idle.combat[0].file, native.pages[0].file);
  const moving = loadBank('movement', idle.movement[0]);
  const refs = idle.combat[0].banks;
  assert.deepEqual(Object.keys(refs), ['9', '16', '20']);
  assert.equal(current.combatShards, 3);
  const combat = Object.fromEntries(Object.entries(refs).map(([id, ref]) => [id, loadBank('combat', ref)]));
  const byAction = { 0: moving, 2: moving, 4: idle, ...combat };
  assert.equal(current.idlePages, idle.pages.length);
  assert.equal(current.movementPages, moving.pages.length);
  assert.equal(current.combatPages, Object.values(combat).reduce((sum, bank) => sum + bank.pages.length, 0));
  const banks = [[idle, 10], [moving, 40], [combat[9], 70], [combat[16], 70], [combat[20], 50]];
  for (const [bank, count] of banks) {
    assert.equal(bank.schemaVersion, 1);
    assert.equal(bank.format, 'nodeuo.classic-poses');
    assert.equal(bank.sources[0].file, native.pages[0].file);
    assert.equal(bank.sources[0].frames.length, count);
    assert.equal(new Set(bank.sources[0].frames.map(frame => frame[4])).size, bank.pages.length);
  }
  // Only decode the occupied corner of the full 4096² source page.
  const rects = banks.flatMap(([bank]) => bank.sources[0].frames);
  const width = Math.max(...rects.map(([u, , w]) => u + w));
  const height = Math.max(...rects.map(([, v, , h]) => v + h));
  const original = await sharp(nativePng).extract({ left: 0, top: 0, width, height }).raw().toBuffer();
  const images = new Map();
  for (const body of bodies) {
    const shard = native.shards[Math.floor(body / native.shardSize)];
    const bytes = readFileSync(join(out, shard.file));
    assert.equal(digest(bytes), shard.sha256);
    const clips = JSON.parse(bytes).bodies[body].actions;
    for (const [action, count] of actions) for (let dir = 0; dir < 5; dir++) {
      const bank = byAction[action];
      const frames = clips[action].dirs[dir];
      assert.equal(frames.length, count);
      for (const [step, frame] of frames.entries()) {
        assert.deepEqual([frame.page, frame.w, frame.h, frame.cx, frame.cy], [0, 16, 4, 2, -1]);
        const rect = bank.sources[0].frames.find(([u, v]) => u === frame.u && v === frame.v);
        assert.ok(rect, `missing body ${body}, action ${action}, direction ${dir}, frame ${step}`);
        const [, , w, h, page, x, y] = rect;
        assert.deepEqual([w, h], [16, 4]);
        const sheet = bank.pages[page];
        if (!images.has(sheet.file)) {
          assert.match(sheet.file, /^poses-[a-f0-9]{64}\.png$/);
          assert.equal(sheet.bytes, current.files[sheet.file]);
          const { data, info } = await sharp(read(sheet.file)).raw().toBuffer({ resolveWithObject: true });
          assert.deepEqual([info.width, info.height, info.channels], [sheet.w, sheet.h, 4]);
          images.set(sheet.file, data);
        }
        const start = (y * sheet.w + x) * 4;
        const color = Buffer.from([expand((body === 400 ? 16 : 0) + dir), expand(action), expand(step + 1), 255]);
        const pixels = images.get(sheet.file);
        assert.deepEqual(pixels.subarray(start, start + w * 4), Buffer.alloc(w * 4, color));
        assert.equal(pixels[start + sheet.w * 4 + 3], 0);
        for (let dy = 0; dy < h; dy++) {
          const from = ((frame.v + dy) * width + frame.u) * 4, to = start + dy * sheet.w * 4;
          assert.deepEqual(pixels.subarray(to, to + w * 4), original.subarray(from, from + w * 4));
        }
      }
    }
  }
  unlinkSync(join(folder, `movement-${idle.movement[0].sha256}.json`));
  unlinkSync(join(folder, moving.pages[0].file));
  unlinkSync(join(folder, `combat-${refs[9].sha256}.json`));
  unlinkSync(join(folder, combat[20].pages[0].file));
  run([`--src=${src}`, `--out=${out}`, '--only=anim']);
  assert.deepEqual(marker(), current);
  for (const file of Object.keys(current.files)) read(file);

  // An old movement-only inventory must not be reused for the same MUL revision.
  const old = { ...current, schemaVersion: 2, files: { ...current.files } };
  delete old.combatPages;
  delete old.combatShards;
  for (const [action, ref] of Object.entries(refs)) {
    delete old.files[`combat-${ref.sha256}.json`];
    for (const page of combat[action].pages) delete old.files[page.file];
  }
  old.inventory = digest(JSON.stringify(old.files));
  writeFileSync(join(folder, 'current.json'), JSON.stringify(old));
  run(['--src', src, '--out', out, '--only', 'anim']);
  assert.deepEqual(marker(), current);
});
