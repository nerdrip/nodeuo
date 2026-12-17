// @vitest-environment happy-dom
import { webcrypto } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { originalArtCatalog } from '../src/assets/gfxv2.js';
import { prepareLoginGraphics, probeLoginGraphics } from '../src/assets/login-graphics.js';
import { createCreatureCatalog, CREATURE_SHARD_ROOT } from '../scripts/originals-creature-catalog.mjs';

const full = '/custom/nodeuo-originals/index.json';
const compact = CREATURE_SHARD_ROOT + 'catalog.json';
const frame = { file: '/custom/nodeuo-originals/art/crow.png', scale: 4, w: 17, h: 12, cx: 8, cy: -2 };
const dirs = Object.fromEntries([0, 1, 2, 3, 4].map(d => [d, [frame]]));
const art = {
  schemaVersion: 2, format: 'nodeuo.original-art', shards: { first: {} },
  creatureAnimations: { 6: { type: 'MONSTER', name: 'Crow', actions: { 1: { dirs } } } },
};

function install({ encoded = false, size = 12345 } = {}) {
  const { catalog } = createCreatureCatalog(art);
  catalog.sourceBytes = 12345;
  const meta = document.createElement('meta');
  meta.name = 'nodeuo-originals';
  meta.content = 'creatures-v1';
  document.head.append(meta);
  vi.stubGlobal('crypto', webcrypto);
  const requests = [];
  vi.stubGlobal('fetch', async (path, opts) => {
    requests.push([opts.method ?? 'GET', path]);
    if (path === full && opts.method === 'HEAD') return new Response(null, { headers: {
      'content-type': 'application/json', 'content-length': String(size), etag: '"published"',
      ...(encoded ? { 'content-encoding': 'br' } : {}),
    } });
    if (path === '/assets/nodeuo-originals-support/index.json') {
      return Response.json({ schemaVersion: 1, format: 'nodeuo.gfxv2', complete: true, scale: 4 });
    }
    if (path === compact) return Response.json(catalog);
    if (path === full) return Response.json(art);
    throw new Error('Unexpected request');
  });
  return { requests, meta, catalog };
}

afterEach(() => {
  document.querySelector('meta[name="nodeuo-originals"]')?.remove();
  vi.unstubAllGlobals();
});

describe('Originals creature catalog negotiation', () => {
  it.each([false, true])('shares the selected catalog and leaves creatures cold (encoded HEAD %s)', async encoded => {
    const { requests, catalog } = install({ encoded, size: encoded ? 789 : 12345 });
    const manager = {};
    const probe = await probeLoginGraphics();
    expect(requests).toEqual([['HEAD', full], ['GET', '/assets/nodeuo-originals-support/index.json']]);
    await Promise.all([prepareLoginGraphics(manager, probe), prepareLoginGraphics(manager, probe)]);
    expect(await manager._originalArtPromise).toEqual(catalog);
    expect(requests.slice(2)).toEqual([['GET', compact]]);
  });

  it('uses the full publication when the static catalog has a different source size', async () => {
    const { requests } = install({ size: 12346 });
    const manager = {};
    await prepareLoginGraphics(manager);
    expect(await manager._originalArtPromise).toEqual(art);
    expect(requests.slice(2)).toEqual([['GET', compact], ['GET', full]]);
  });

  it.each(['legacy host', 'no Web Crypto'])('uses only the original route with %s', async mode => {
    const { requests, meta } = install();
    if (mode === 'legacy host') meta.remove();
    else vi.stubGlobal('crypto', {});
    expect(await originalArtCatalog()).toEqual(art);
    expect(requests).toEqual([['GET', full]]);
  });

  it.each([
    { file: 'https://example.invalid/creature.json' },
    { bytes: -1 }, { flags: 123 }, { actionAliases: { 2: 2 } }, { nativeFallback: true },
    { actions: { 1: [1, 1, 1, 0, 1] } }, { actions: { 1: [65, 1, 1, 1, 1] } },
  ])('rejects invalid creature headers before any shard can be fetched (%j)', async fields => {
    const { requests, catalog } = install();
    Object.assign(catalog.creatureAnimationShards[6], fields);
    expect(await originalArtCatalog()).toEqual(art);
    expect(requests).toEqual([['GET', compact], ['GET', full]]);
  });
});
