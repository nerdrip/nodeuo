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
const bodies = [400, 542], actions = [0, 2, 4];

// Synthetic People MUL. A single 16-pixel run marks the top of each 16×4
// frame. Red identifies the wearer, green the action/facing, blue the step.
function writeAnimation(src) {
  const peopleOffset = body => 35000 + (body - 400) * 175;
  const idx = Buffer.alloc(peopleOffset(bodies.at(-1) + 1) * 12, 0xff);
  const entries = [];
  let position = 0;
  for (const body of bodies) for (const action of actions) for (let dir = 0; dir < 5; dir++) {
    const count = action === 4 ? 1 : 2;
    const entry = Buffer.alloc(516 + count * (4 + 32));
    entry.writeUInt32LE(count, 512);
    for (let i = 0; i < count; i++) {
      const color = (body === 400 ? 0x7c00 : 0) | ((action * 5 + dir + 1) << 5) | (i * 31);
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

test('clean anim CLI publishes native, standing and moving frames and repairs a partial output', async t => {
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
  assert.equal(digest(readFileSync(join(out, native.pages[0].file))), native.pages[0].sha256);
  const marker = () => JSON.parse(readFileSync(join(folder, 'current.json')));
  const current = marker();
  assert.equal(current.schemaVersion, 2);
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
  const row = idle.movement[0];
  assert.equal(row.file, native.pages[0].file);
  const movementFile = `movement-${row.sha256}.json`;
  const movement = read(movementFile);
  assert.equal(movement.length, row.bytes);
  const moving = JSON.parse(movement);
  assert.equal(current.idlePages, idle.pages.length);
  assert.equal(current.movementPages, moving.pages.length);
  for (const bank of [idle, moving]) {
    assert.equal(bank.schemaVersion, 1);
    assert.equal(bank.format, 'nodeuo.classic-poses');
    assert.equal(bank.sources[0].file, native.pages[0].file);
    assert.equal(bank.sources[0].frames.length, bank === idle ? 10 : 40);
  }
  const images = new Map();
  for (const body of bodies) {
    const shard = native.shards[Math.floor(body / native.shardSize)];
    const bytes = readFileSync(join(out, shard.file));
    assert.equal(digest(bytes), shard.sha256);
    const clips = JSON.parse(bytes).bodies[body].actions;
    for (const action of actions) for (let dir = 0; dir < 5; dir++) {
      const bank = action === 4 ? idle : moving;
      const frames = clips[action].dirs[dir];
      assert.equal(frames.length, action === 4 ? 1 : 2);
      for (const [step, frame] of frames.entries()) {
        assert.deepEqual([frame.page, frame.w, frame.h, frame.cx, frame.cy], [0, 16, 4, 2, -1]);
        const [, , w, h, page, x, y] = bank.sources[0].frames.find(([u, v]) => u === frame.u && v === frame.v);
        assert.deepEqual([w, h], [16, 4]);
        const sheet = bank.pages[page];
        if (!images.has(sheet.file)) {
          assert.match(sheet.file, /^poses-[a-f0-9]{64}\.png$/);
          assert.equal(sheet.bytes, current.files[sheet.file]);
          const { data, info } = await sharp(read(sheet.file)).raw().toBuffer({ resolveWithObject: true });
          assert.deepEqual([info.width, info.height, info.channels], [sheet.w, sheet.h, 4]);
          images.set(sheet.file, data);
        }
        const start = (y * sheet.w + x) * 4, green = action * 5 + dir + 1;
        const color = Buffer.from([body === 400 ? 255 : 0, (green << 3) | (green >> 2), step * 255, 255]);
        const pixels = images.get(sheet.file);
        assert.deepEqual(pixels.subarray(start, start + w * 4), Buffer.alloc(w * 4, color));
        assert.equal(pixels[start + sheet.w * 4 + 3], 0);
      }
    }
  }
  unlinkSync(join(folder, movementFile));
  unlinkSync(join(folder, moving.pages[0].file));
  run([`--src=${src}`, `--out=${out}`, '--only=anim']);
  assert.deepEqual(marker(), current);
  for (const file of Object.keys(current.files)) read(file);
});
