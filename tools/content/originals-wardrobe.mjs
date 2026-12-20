// Assemble the optional Originals pack without any Classic animation input.
import { wardrobeItems, wardrobeVariants } from './originals-wardrobe-items.mjs';
import { wardrobeDesigns } from './originals-wardrobe-designs.mjs';
import { inspectWardrobe } from './originals-wardrobe-coverage.mjs';
import { paperdoll } from './originals-wardrobe-portraits.mjs';
import { wardrobeWorld } from './originals-wardrobe-world.mjs';
import { readFile, mkdir, readdir, writeFile, rename } from 'node:fs/promises';
import { join, resolve, dirname } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import { withImagegenCliLock } from '../../packages/extractor/gfxv2-imagegen-cli-lock.mjs';
import { parseCharacterSet } from '../../apps/client/src/assets/originals-character-set.js';
import { originalArtShardPath, validOriginalArtShardPath } from '../../apps/client/src/assets/original-art-index.js';
import { originalTribalPaintReferenceBody, originalHumanoidCreatureBody } from '../../apps/client/src/assets/originals-creature-animations.js';
import { validOriginalsFitItemOverrides } from '../../apps/client/src/assets/originals-fit-item-overrides.js';

const root = resolve(import.meta.dirname, '../..');
const base = join(root, 'apps/client/public/custom/nodeuo-originals');
const workspace = join(root, '.profiles/nodeuo-originals');
const head = '/custom/nodeuo-originals/';
const hash = data => createHash('sha256').update(data).digest('hex');
const json = data => Buffer.from(JSON.stringify(data) + '\n');
const images = new Map();

function asset(pattern, bytes) {
  const name = pattern.replace('HASH', hash(bytes));
  images.set(name, bytes);
  return head + name;
}

function assertRetired(index) {
  assert.equal(index.format, 'nodeuo.original-art');
  for (const body of [...Object.keys(entries), '402', '403']) {
    assert(!index.wearableFits?.[body] && !index.wearableOutfits?.[body] && !index.creatureAnimations?.[body],
      'Retire old character animations before installing the new pack');
  }
  assert(!Object.keys(index.equipmentAnimations ?? {}).length, 'Retire old equipment first');
  for (const [body, creature] of Object.entries(index.creatureAnimations ?? {})) {
    if (creature.type === 'HUMAN') {
      assert(originalTribalPaintReferenceBody(+body) || originalHumanoidCreatureBody(+body), 'Unexpected human bank ' + body);
    }
  }
}

// Check the deployed files independently of the lookup path. Old overlays
// could survive in a mixed monster page even after retiring the fit index.
async function verify() {
  const file = join(base, 'index.json');
  const snapshot = await readFile(file);
  const index = JSON.parse(snapshot);
  assertRetired(index);
  for (const [body, entry] of Object.entries(entries)) assert.deepEqual(index.characterSets?.[body], entry);
  for (const [name, data] of images) assert.equal(hash(await readFile(join(base, name))), hash(data), name);
  const banks = join(base, 'art/mobiles');
  const list = path => readdir(path).catch(error => {
    if (error.code === 'ENOENT') return [];
    throw error;
  });
  // Two Savage monsters live in the historical player directory.
  const monsters = ['0183-savage-warrior', '0184-savage-huntress'];
  for (const name of await list(banks)) assert.equal(name, 'player', 'Obsolete bank ' + name);
  for (const name of await list(join(banks, 'player'))) assert(monsters.includes(name), 'Obsolete player ' + name);
  let pages = 0;
  for (const [key, shard] of Object.entries(index.shards)) {
    if (!key.startsWith('mobiles/')) continue;
    assert(validOriginalArtShardPath(shard.file, key), key);
    const bytes = await readFile(join(base, shard.file.slice(head.length)));
    assert.equal(shard.file, originalArtShardPath(key, hash(bytes)), key);
    const page = JSON.parse(bytes);
    assert.equal(page.key, key);
    for (const { file: frame } of Object.values(page.replacements)) {
      assert(frame.startsWith(head + 'art/mobs/')
        || monsters.some(name => frame.startsWith(head + 'art/mobiles/player/' + name + '/')), frame);
    }
    pages++;
  }
  assert.equal(hash(await readFile(file)), hash(snapshot), 'Publication changed during verification');
  return { verified: true, pages, files: images.size, bodies: Object.keys(entries), coverage, index: hash(snapshot) };
}

async function publish(entries, expected) {
  const file = join(base, 'index.json');
  const previous = await readFile(file);
  const index = JSON.parse(previous);
  assert.equal(hash(previous), expected, 'Originals index changed, review before publishing');
  assertRetired(index);
  for (const [name, data] of images) {
    const path = join(base, name);
    await mkdir(dirname(path), { recursive: true });
    try {
      await writeFile(path, data, { flag: 'wx' });
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
    }
    assert.equal(hash(await readFile(path)), hash(data), name);
  }
  index.characterSets = { ...index.characterSets, ...entries };
  index.updatedAt = new Date().toISOString();
  const next = file + '.' + randomUUID() + '.tmp';
  await writeFile(next, json(index), { flag: 'wx' });
  assert.equal(hash(await readFile(file)), expected);
  await rename(next, file);
}

const entries = {};
const coverage = {};
const { statics } = JSON.parse(await readFile(join(root, 'apps/client/public/assets/tiledata.json')));
const itemTypes = JSON.parse(await readFile(join(root, 'apps/scripts/src/data/config/item-types.json')));
const variants = wardrobeDesigns(wardrobeVariants(wardrobeItems(statics, itemTypes), statics), statics);
const worldFor = await wardrobeWorld(variants, asset);
for (const body of [400, 401, 605, 606, 666, 667]) {
  const world = await worldFor(body);
  const doll = await paperdoll(body, variants, asset);
  assert(parseCharacterSet(world, body), 'Invalid world manifest ' + body);
  coverage[body] = await inspectWardrobe(world, doll, variants, file => images.get(file.slice(head.length)));
  for (const overrides of [doll.itemOverrides, ...Object.values(doll.layerOverrides)]) {
    assert(validOriginalsFitItemOverrides(overrides, {}, doll.paperdolls, body));
  }
  entries[body] = {
    world: asset('characters/world-' + body + '-HASH.json', json(world)),
    paperdoll: asset('fits/paperdoll-' + body + '-HASH.json', json(doll)),
  };
}

const expected = process.argv[3];
if (process.argv[2] === '--verify' && process.argv.length === 3) {
  console.log(JSON.stringify(await verify()));
} else if (process.argv[2] === '--publish' && /^[a-f0-9]{64}$/.test(expected) && process.argv.length === 4) {
  await withImagegenCliLock({ workspace, command: 'accept', key: base }, () => publish(entries, expected));
} else if (process.argv.length > 2) {
  throw new Error('Use --verify, --publish <current sha256 of index.json> or no arguments for a dry run');
}
if (process.argv[2] !== '--verify') console.log(JSON.stringify({ entries, coverage, files: Object.fromEntries([...images].map(([key, data]) => [key, data.length])),
  bytes: [...images.values()].reduce((sum, data) => sum + data.length, 0), index: hash(await readFile(join(base, 'index.json'))) }));
