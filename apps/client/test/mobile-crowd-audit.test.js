// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { marchReloads } from '../../../tools/audit/mobile-crowd-march.mjs';
import { originalArtReplacement } from '../src/assets/gfxv2.js';
import { originalArtShardKey, originalArtShardPath } from '../src/assets/original-art-index.js';

afterEach(() => vi.unstubAllGlobals());

const walk = 'gfxv2/ai4x/hd/mobiles/068/8-256-32-66.png';
const fidget = 'gfxv2/ai4x/hd/mobiles/072/12-256-32-66.png';
const path = source => originalArtShardPath(originalArtShardKey(source), 'a'.repeat(16));
const file = path(walk);
const miss = { file, cached: false, inFlight: false, entries: 32, sameCache: true, inserted: 1 };

describe('Originals march residency checks', () => {
  it('distinguishes an actual LRU eviction from a second fetch while resident', async () => {
    const cache = new Map([[file, { replacements: { [walk]: {} } }]]);
    for (let i = 0; i < 31; i++) cache.set('other-' + i, {});
    const resident = [...cache.keys()];
    const shards = Object.fromEntries([walk, fidget].map(source => [originalArtShardKey(source), { file: path(source) }]));
    const manager = { _originalArt: { schemaVersion: 2, shards }, _originalArtShards: cache };
    const manifestChecks = [];
    vi.stubGlobal('fetch', async url => {
      manifestChecks.push({
        file: url, cached: cache.has(url), sameCache: manager._originalArtShards === cache,
        inFlight: manager._originalArtShardLoads.has(url), entries: cache.size,
        inserted: [...cache.keys()].filter(key => !resident.includes(key)).length,
      });
      return Response.json({ schemaVersion: 1, format: 'nodeuo.original-art-shard',
        key: originalArtShardKey(url === file ? walk : fidget), replacements: {} });
    });
    await originalArtReplacement(manager, fidget, 5);
    expect(cache.has(file)).toBe(false);
    await originalArtReplacement(manager, walk, 1);
    await originalArtReplacement(manager, walk, 1);
    expect(manifestChecks).toHaveLength(2);
    expect(manifestChecks[1]).toEqual(miss);
    expect(marchReloads({ resident, manifestChecks }, [{ file: path(fidget) }, { file }]))
      .toEqual({ reloaded: [], evicted: [file] });
  });

  it.each([{ cached: true }, { inFlight: true }, { sameCache: false }, { entries: 31 }, { inserted: 0 }])(
    'requires eviction evidence for a file cached at the start (%o)', changes => {
      const row = { resident: [file], manifestChecks: [{ ...miss, ...changes }] };
      expect(marchReloads(row, [{ file }]).reloaded).toEqual([file]);
    },
  );

  it('never exempts images, unobserved GETs, live cache hits or duplicate requests', () => {
    const image = '/custom/nodeuo-originals/art/mobiles/fit.png';
    const row = { resident: [file, image], manifestChecks: [] };
    expect(marchReloads(row, [{ file }, { file: image }]).reloaded).toEqual([file, image]);
    expect(marchReloads({ ...row, manifestChecks: [miss] }, [{ file }, { file }]).reloaded).toEqual([file]);
    expect(marchReloads({ resident: [], manifestChecks: [{ ...miss, cached: true }] }, [{ file }]).reloaded).toEqual([file]);
  });
});
