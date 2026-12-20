import { mkdtempSync, mkdirSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { hasOriginals, originalLooks } from '../src/admin/originals-availability.js';

const dir = '/custom/nodeuo-originals/';
const hash = 'a'.repeat(64);
const world = dir + 'characters/world-400-' + hash + '.json';
const paperdoll = dir + 'fits/paperdoll-400-' + hash + '.json';
const index = { format:'nodeuo.original-art', schemaVersion:2, characterSets:{ 400:{ world, paperdoll } } };
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=', 'base64');
const art = name => ({ file:dir + 'art/' + name + '.png', w:1, h:1, scale:1 });
let root;
const write = (path, data) => writeFileSync(join(root, path), JSON.stringify(data));

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'nodeuo-pack-'));
  for (const folder of ['characters','fits','art']) mkdirSync(join(root, dir, folder), { recursive:true });
});
afterEach(() => rmSync(root, { recursive:true, force:true }));

it('omits Originals from an empty, malformed or inventory-only installation', () => {
  expect(hasOriginals(root)).toBe(false);
  writeFileSync(join(root, dir, 'index.json'), '{');
  expect(hasOriginals(root)).toBe(false);
  write(dir + 'index.json', { ...index, characterSets:{} });
  expect(originalLooks(root)).toEqual([]);
  write(dir + 'index.json', index);
  expect(hasOriginals(root)).toBe(false);
});

it('checks world and paperdoll art and detects installation, corruption and removal on refresh', () => {
  write(dir + 'index.json', index);
  write(world, {
    format:'nodeuo.character-world', wearer:400, atlases:[art('body'), art('gear')],
    parts:{ base:{ atlas:0 }, robe:{ atlas:1 } },
    looks:[{ body:'base', slots:{ 22:[{ part:'robe', items:[7935] }] } }],
  });
  write(paperdoll, {
    format:'nodeuo.original-paperdoll-fit', wearer:400, paperdolls:{ 12:art('front'), 4001:art('robe') },
    itemOverrides:{ 7935:{ gumpId:4001 } },
  });
  for (const name of ['body','gear','front','robe']) {
    expect(hasOriginals(root)).toBe(false);
    writeFileSync(join(root, art(name).file), png);
  }
  expect(hasOriginals(root)).toBe(true);
  expect(originalLooks(root)).toEqual([{ layer:22, artId:7935, part:'robe' }]);
  writeFileSync(join(root, art('gear').file), 'missing');
  expect(hasOriginals(root)).toBe(false);
  writeFileSync(join(root, art('gear').file), png);
  expect(hasOriginals(root)).toBe(true);
  unlinkSync(join(root, art('front').file));
  expect(hasOriginals(root)).toBe(false);
  writeFileSync(join(root, art('front').file), png);
  expect(hasOriginals(root)).toBe(true);
  unlinkSync(join(root, paperdoll));
  expect(originalLooks(root)).toEqual([]);
});
