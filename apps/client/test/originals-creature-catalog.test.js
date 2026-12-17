import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  createCreatureCatalog, CREATURE_SHARD_NAME, CREATURE_SHARD_ROOT,
} from '../scripts/originals-creature-catalog.mjs';
import { RUNTIME_VERSION, sourceVersion } from '../scripts/originals-runtime.mjs';
import { parseOriginalCreatureAnimation } from '../src/assets/originals-creature-animations.js';

const frame = { file: '/custom/nodeuo-originals/art/crow.png', scale: 4, w: 17, h: 12, cx: 8, cy: -2 };
const dirs = Object.fromEntries([0, 1, 2, 3, 4].map(d => [d, [frame]]));
const crow = { name: 'Kruk śnieżny', type: 'MONSTER', actions: { 1: { dirs } } };
const index = {
  format: 'nodeuo.original-art', schemaVersion: 2,
  shards: { 'land/00': '/custom/nodeuo-originals/manifests/land-00-0123456789abcdef.json' },
  wearableFits: { 400: { fit: 'classic' } },
  equipmentAnimations: { 713: { type: 'EQUIPMENT', name: 'Cap', actions: { 1: { dirs } } } },
  creatureAnimations: { 6: crow },
};

describe('Originals creature startup catalogue', () => {
  it('keeps the source intact, preserves equipment and emits deterministic content-addressed raw banks', () => {
    const snapshot = structuredClone(index);
    const { catalog, shards } = createCreatureCatalog(index);
    expect(index).toEqual(snapshot);
    expect(catalog).not.toHaveProperty('creatureAnimations');
    expect(catalog.shards).toEqual(index.shards);
    expect(catalog.wearableFits).toEqual(index.wearableFits);
    expect(catalog.equipmentAnimations).toEqual(index.equipmentAnimations);
    const bytes = Buffer.from(JSON.stringify({ schemaVersion: 1, body: 6, animation: crow }));
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    const name = `creature-6-${sha256}.json`;
    expect(name).toMatch(CREATURE_SHARD_NAME);
    expect(CREATURE_SHARD_ROOT).toBe('/custom/nodeuo-originals/runtime/');
    expect(catalog.creatureAnimationShards[6]).toEqual({
      file: CREATURE_SHARD_ROOT + name, bytes: bytes.length, sha256,
      type: 'MONSTER', name: crow.name, actions: { 1: [1, 1, 1, 1, 1] },
      bounds: { halfWidth: 9, above: 10, below: 2 },
    });
    expect(shards.size).toBe(1);
    expect(shards.get(name)).toEqual(bytes);
    expect(createCreatureCatalog(JSON.parse(JSON.stringify(index)))).toEqual({ catalog, shards });
  });

  it('covers both sides of off-centre anchors and the full height of every pose', () => {
    const later = { ...dirs,
      2: [frame, { ...frame, w: 60, cx: -12, h: 48, cy: 6 }],
      4: [{ ...frame, cy: -80 }],
    };
    const left = { ...frame, cx: 53, cy: -50 };
    const { catalog } = createCreatureCatalog({
      ...index,
      creatureAnimations: {
        6: { ...crow, actions: { ...crow.actions, 18: { dirs: later } } },
        225: { type: 'ANIMAL', name: 'Wolf', actions: { 4: { dirs: { 0: [left] } } } },
        637: { type: 'HUMAN', name: 'Spectral Armour',
          actions: Object.fromEntries(Array.from({ length: 35 }, (_, i) => [i, { dirs }])) },
      },
    });
    const headers = catalog.creatureAnimationShards;
    expect(headers[6].bounds).toEqual({ halfWidth: 72, above: 54, below: 80 });
    expect(headers[225].bounds).toEqual({ halfWidth: 53, above: 0, below: 50 });
    expect(headers[637]).not.toHaveProperty('bounds');
  });

  it('invalidates cached catalogues independently of the negotiated protocol', () => {
    const version = sourceVersion(fileURLToPath(import.meta.url));
    expect(RUNTIME_VERSION).toBe('creatures-v1');
    expect(version.startsWith(RUNTIME_VERSION + ':')).toBe(true);
    expect(version.endsWith(':bounds1')).toBe(true);
  });

  it('keeps definition bindings, UOP flags, hues and physical aliases before loading frames', () => {
    const variant = {
      ...crow, flags: 0x10000, authoredHue: 123, variantOf: { body: 6, definitionId: 'winter-crow' },
      actionAliases: { 13: 1 }, nativeGeometry: true,
    };
    const { catalog, shards } = createCreatureCatalog({
      ...index, creatureAnimations: { 6: crow, 19500: variant },
    });
    const entry = catalog.creatureAnimationShards[19500];
    expect(entry).toMatchObject({
      flags: 0x10000, authoredHue: 123, variantOf: variant.variantOf, actionAliases: { 13: 1 },
    });
    expect(entry).not.toHaveProperty('nativeGeometry');
    const { animation, body } = JSON.parse(shards.get(entry.file.slice(CREATURE_SHARD_ROOT.length)));
    expect(animation).toEqual(variant);
    expect(parseOriginalCreatureAnimation(body, animation)).toEqual(parseOriginalCreatureAnimation(19500, variant));
  });

  it('retains native frame timing, direction gaps and derived playable fallback for v1', () => {
    const gaps = Object.fromEntries([0, 1, 2, 3, 4].map(dir => {
      const clip = Array(15).fill(frame);
      if ([0, 1, 3].includes(dir)) clip[0] = null;
      return [dir, clip];
    }));
    const { catalog, shards } = createCreatureCatalog({
      format: index.format, schemaVersion: 1, replacements: { grass: frame.file },
      creatureAnimations: {
        14: { ...crow, emptyLeadingFrameAction: 12, actions: { 12: { dirs: gaps } } },
        225: { type: 'ANIMAL', name: 'Wolf', actions: { 4: { dirs: { 0: [frame] } } } },
        605: { type: 'HUMAN', name: 'Elf', actions: { 4: { dirs } } },
      },
    });
    expect(catalog.replacements).toEqual({ grass: frame.file });
    const headers = catalog.creatureAnimationShards;
    expect(headers[14].actions[12]).toEqual([15, 15, 15, 15, 15]);
    expect(headers[14].bounds).toEqual({ halfWidth: 9, above: 10, below: 2 });
    expect(headers[225].actions[4]).toEqual([1, 0, 0, 0, 0]);
    expect(headers[605].nativeFallback).toBe(true);
    expect(headers[605]).not.toHaveProperty('bounds');
    const record = JSON.parse(shards.get(headers[14].file.slice(CREATURE_SHARD_ROOT.length)));
    expect(record.animation.actions[12].dirs[0][0]).toBeNull();
  });

  it('omits rejected banks and never derives a filename from untrusted input', () => {
    const { catalog, shards } = createCreatureCatalog({
      ...index, creatureAnimations: {
        6: crow, '06': crow, '../7': crow, 65536: crow,
        7: { ...crow, actions: { 1: { dirs: { 0: [frame] } } } },
        8: { ...crow, variantOf: { body: 8, definitionId: 'self' } },
      },
    });
    expect(Object.keys(catalog.creatureAnimationShards)).toEqual(['6']);
    expect(shards.size).toBe(1);
    expect('../creature-6-' + 'a'.repeat(64) + '.json').not.toMatch(CREATURE_SHARD_NAME);
  });

  it('declines missing creature maps and unsupported catalogues', () => {
    for (const invalid of [null, { creatureAnimations: null }, { creatureAnimations: [] },
      { format: 'other' }, { schemaVersion: 3 }, { shards: {} }, { schemaVersion: 1 }]) {
      expect(createCreatureCatalog(invalid && { ...index, ...invalid })).toBeNull();
    }
  });
});
