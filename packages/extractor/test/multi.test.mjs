import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { hashFileName } from '../hash.js';
import { extractMulti } from '../multi.js';

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'classic-multis-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return {
    write(name, data) { writeFileSync(join(dir, name), data); },
    async extract() {
      await extractMulti(dir, dir);
      return JSON.parse(readFileSync(join(dir, 'multi.json'), 'utf8'));
    },
  };
}

function uopBlock(id, flags, extra = 0) {
  const block = Buffer.alloc(14 + extra * 4);
  block.writeUInt16LE(id, 0);
  block.writeInt16LE(-2, 2);
  block.writeInt16LE(7, 4);
  block.writeInt16LE(-5, 6);
  block.writeUInt16LE(flags, 8);
  block.writeUInt32LE(extra, 10);
  return block;
}

// One uncompressed entry, at blueprint ID 0 (a valid boat).
function uop(...blocks) {
  const header = Buffer.alloc(74 + 8);
  const length = 8 + blocks.reduce((size, block) => size + block.length, 0);
  header.write('MYP');
  header.writeBigUInt64LE(28n, 12);
  header.writeUInt32LE(1, 24);
  header.writeUInt32LE(1, 28);
  header.writeBigUInt64LE(74n, 40);
  header.writeUInt32LE(length, 52);
  header.writeUInt32LE(length, 56);
  header.writeBigUInt64LE(hashFileName('build/multicollection/000000.bin'), 60);
  header.writeInt32LE(blocks.length, 78);
  return Buffer.concat([header, ...blocks]);
}

test('UOP retains single-tile plans and the last 14-byte block after optional payloads', async t => {
  const { write, extract } = fixture(t);
  const expected = { id: 501, x: -2, y: 7, z: -5, visible: true };
  write('MultiCollection.uop', uop(uopBlock(501, 0)));
  assert.deepEqual(await extract(), { count: 1, multis: { 0: [expected] } });

  write('MultiCollection.uop', uop(uopBlock(500, 1, 2), uopBlock(501, 0x100)));
  assert.deepEqual((await extract()).multis[0], [{ ...expected, id: 500, visible: false }, expected]);
});

test('UOP rejects partial plans when a block or its optional payload is truncated', async t => {
  const { write, extract } = fixture(t);
  for (const extra of [0, 2]) {
    write('MultiCollection.uop', uop(uopBlock(500, 0), uopBlock(501, 0, extra).subarray(0, -1)));
    assert.deepEqual(await extract(), { count: 0, multis: {} });
  }
});

for (const stride of [12, 16]) {
  test(`MUL resolves an ambiguous 48-byte entry from the next ${stride}-byte entry`, async t => {
    const { write, extract } = fixture(t);
    const index = Buffer.alloc(36);
    index.writeInt32LE(48, 4);
    index.writeUInt32LE(48, 12);
    index.writeInt32LE(stride, 16);
    index.writeUInt32LE(48 + stride, 24);
    index.writeInt32LE(stride, 28); // Past EOF, never create a zero-filled tile.
    const data = Buffer.alloc(48 + stride, 0xFF);
    const expected = [];
    for (let pos = 0; pos < data.length; pos += stride) {
      const id = 100 + pos / stride;
      data.writeUInt16LE(id, pos);
      data.writeUInt32LE(pos === 0 ? 0 : 1, pos + 8);
      expected.push({ id, x: -1, y: -1, z: -1, visible: pos !== 0 });
    }
    write('multi.idx', index);
    write('multi.mul', data);
    assert.deepEqual(await extract(), {
      count: 2, multis: { 0: expected.slice(0, -1), 1: expected.slice(-1) },
    });
  });
}
