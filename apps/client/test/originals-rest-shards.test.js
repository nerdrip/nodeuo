// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchJsonVerified } from '../src/assets/asset-fetch.js';
import { originalArtReplacement } from '../src/assets/gfxv2.js';
import { originalArtShardKey, originalArtShardPath } from '../src/assets/original-art-index.js';

vi.mock('../src/assets/asset-fetch.js', () => ({ fetchJson: vi.fn(), fetchJsonVerified: vi.fn() }));
afterEach(() => {
  vi.unstubAllGlobals();
  fetchJsonVerified.mockReset();
});

// Standing and walking share an ordinary manifest. The mounted pose is on a
// different atlas page, but belongs to the same group of eight pages.
const stand = 'gfxv2/ai4x/hd/mobiles/064/0-256-32-66.png';
const walk = 'gfxv2/ai4x/hd/mobiles/064/8-256-32-66.png';
const ride = 'gfxv2/ai4x/hd/mobiles/069/420-256-32-66.png';
const art = group => ({
  file: `/custom/nodeuo-originals/art/mobiles/player/400/group-${group}/dir-1/frame.png`,
  cx: 16, cy: -4, w: 32, h: 66, scale: 4,
});
const standing = art('04'), mounted = art('25'), walking = art('00');
const shard = (key, replacements) => ({
  schemaVersion: 1, format: 'nodeuo.original-art-shard', key, replacements,
});

function setup() {
  const sha256 = 'a'.repeat(64);
  const row = { file: `/custom/nodeuo-originals/runtime/rest-8-${sha256}.json`, sha256, bytes: 512 };
  const normal = originalArtShardKey(stand), riding = originalArtShardKey(ride);
  const path = originalArtShardPath(normal, 'b'.repeat(16));
  const ridePath = originalArtShardPath(riding, 'c'.repeat(16));
  const manager = { _originalArt: {
    schemaVersion: 2, format: 'nodeuo.original-art',
    shards: { [normal]: { file: path }, [riding]: { file: ridePath } },
    mobileRestShards: { 8: row },
  } };
  const fetch = vi.fn(async url => {
    if (url === path) return Response.json(shard(normal, { [stand]: standing, [walk]: walking }));
    if (url === ridePath) return Response.json(shard(riding, { [ride]: mounted }));
    return new Response(null, { status: 404 });
  });
  vi.stubGlobal('fetch', fetch);
  fetchJsonVerified.mockResolvedValue(shard('rest/8', { [stand]: standing, [ride]: mounted }));
  const lookup = (file, action) => originalArtReplacement(manager, file, action);
  return { manager, lookup, fetch, row, path, ridePath };
}

describe('Originals standing and mounted idle art', () => {
  it('shares one verified request across pages, simultaneous actors and subsequent poses', async () => {
    const { manager, lookup, fetch, row } = setup();
    const poses = await Promise.all([lookup(stand, 4), lookup(ride, 25), lookup(stand, 4)]);
    expect(poses).toEqual([standing, mounted, standing]);
    expect(await lookup(ride, 25)).toEqual(mounted);
    expect(fetchJsonVerified).toHaveBeenCalledTimes(1);
    expect(fetchJsonVerified).toHaveBeenCalledWith(row.file, expect.objectContaining({
      sha256: row.sha256, bytes: row.bytes,
    }));
    expect(fetch).not.toHaveBeenCalled();
    expect(manager._originalArtShardLoads.size).toBe(0);
  });

  it('falls back only for the omitted pose and keeps the remaining verified entries', async () => {
    const { lookup, fetch, path } = setup();
    fetchJsonVerified.mockResolvedValue(shard('rest/8', { [ride]: mounted }));
    expect(await Promise.all([lookup(stand, 4), lookup(stand, 4)])).toEqual([standing, standing]);
    expect(await lookup(ride, 25)).toEqual(mounted);
    expect(await lookup(stand, 4)).toEqual(standing);
    expect(fetchJsonVerified).toHaveBeenCalledTimes(1);
    expect(fetch.mock.calls.map(([url]) => url)).toEqual([path]);
  });

  it('recovers from a rejected digest without retrying the bad file for every actor or page', async () => {
    const { lookup, fetch, path, ridePath } = setup();
    fetchJsonVerified.mockRejectedValue(new Error('SHA-256 mismatch'));
    expect(await Promise.all([lookup(stand, 4), lookup(stand, 4)])).toEqual([standing, standing]);
    expect(await lookup(ride, 25)).toEqual(mounted);
    expect(await lookup(stand, 4)).toEqual(standing);
    expect(fetchJsonVerified).toHaveBeenCalledTimes(1);
    expect(fetch.mock.calls.map(([url]) => url)).toEqual([path, ridePath]);
  });

  it('rejects a verified payload for another page group', async () => {
    const { lookup, fetch, path } = setup();
    fetchJsonVerified.mockResolvedValue(shard('rest/7', { [stand]: mounted }));
    expect(await lookup(stand, 4)).toEqual(standing);
    expect(fetchJsonVerified).toHaveBeenCalledTimes(1);
    expect(fetch.mock.calls.map(([url]) => url)).toEqual([path]);
  });

  it('uses the original path directly for an unindexed page group', async () => {
    const { manager, lookup, fetch, ridePath } = setup();
    delete manager._originalArt.mobileRestShards[8];
    expect(await lookup(ride, 25)).toEqual(mounted);
    expect(fetchJsonVerified).not.toHaveBeenCalled();
    expect(fetch.mock.calls.map(([url]) => url)).toEqual([ridePath]);
  });

  it.each([
    ['foreign URL', { file: 'https://other.invalid/rest.json' }],
    ['mismatched hash in filename', { sha256: 'd'.repeat(64) }],
    ['oversized descriptor', { bytes: 8 * 1024 * 1024 + 1 }],
  ])('skips an unsafe rest descriptor (%s) before requesting it', async (_label, patch) => {
    const { lookup, fetch, row, path } = setup();
    Object.assign(row, patch);
    expect(await lookup(stand, 4)).toEqual(standing);
    expect(fetchJsonVerified).not.toHaveBeenCalled();
    expect(fetch.mock.calls.map(([url]) => url)).toEqual([path]);
  });

  it('uses the ordinary manifest for motion and reuses it for pending and cached idle poses', async () => {
    const { lookup, fetch, path } = setup();
    expect(await Promise.all([lookup(walk, 0), lookup(stand, 4)])).toEqual([walking, standing]);
    expect(await lookup(stand, 4)).toEqual(standing);
    expect(await lookup(walk)).toEqual(walking);
    expect(fetchJsonVerified).not.toHaveBeenCalled();
    expect(fetch.mock.calls.map(([url]) => url)).toEqual([path]);
  });

  it('keeps verified rest poses available when the movement manifest fails', async () => {
    const { lookup, fetch } = setup();
    expect(await lookup(stand, 4)).toEqual(standing);
    fetch.mockResolvedValueOnce(new Response(null, { status: 503 }));
    expect(await Promise.all([lookup(walk, 0), lookup(stand, 4)])).toEqual([undefined, standing]);
    expect(await lookup(stand, 4)).toEqual(standing);
    expect(fetchJsonVerified).toHaveBeenCalledOnce();
    expect(fetch).toHaveBeenCalledOnce();
  });
});
