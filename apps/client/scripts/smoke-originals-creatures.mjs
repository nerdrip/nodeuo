// Run against Vite dev or preview with a published Originals pack.
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { CREATURE_SHARD_ROOT } from './originals-creature-catalog.mjs';
import { ORIGINALS_ROOT } from '../src/assets/original-art-index.js';

const url = new URL(process.env.GFXV2_SMOKE_URL || 'http://127.0.0.1:5173/?runtimeAudit=1');
url.searchParams.delete('graphicsVersion');
const catalog = CREATURE_SHARD_ROOT + 'catalog.json';
const index = ORIGINALS_ROOT + 'index.json';
const browser = await chromium.launch({
  headless: true,
  ...(process.env.WORLD_AUDIT_BROWSER ? { channel: process.env.WORLD_AUDIT_BROWSER } : {}),
});

try {
  const page = await browser.newPage({ serviceWorkers: 'block' });
  const errors = [], gets = [];
  page.on('pageerror', error => errors.push(error.message));
  page.context().on('request', request => {
    const path = new URL(request.url()).pathname;
    if (path.startsWith(ORIGINALS_ROOT) && request.method() === 'GET') gets.push(path);
  });
  const count = path => gets.filter(file => file === path).length;
  const shards = () => gets.filter(path => path.startsWith(CREATURE_SHARD_ROOT + 'creature-'));
  await page.addInitScript(() => performance.setResourceTimingBufferSize(10000));
  await page.goto(url.href);
  await page.waitForFunction(() => document.querySelector('#m-graphics option[value="originals"]')?.disabled === false);
  const encounters = process.argv.includes('--encounters');
  const assets = await page.evaluateHandle(async () => {
    const entry = performance.getEntriesByType('resource').findLast(({ name }) => {
      const path = new URL(name).pathname;
      return path === '/src/assets/asset-manager.js' || path.startsWith('/assets/asset-manager-');
    });
    const module = await import(entry?.name ?? '/src/assets/asset-manager.js');
    return module.assets ?? Object.values(module).find(value => typeof value?.mobileFrameTexture === 'function');
  });
  const graphics = page.locator('#m-graphics');
  assert.equal(await graphics.inputValue(), 'classic');
  assert.equal(count(catalog), 0);
  await graphics.selectOption('originals');
  await page.waitForFunction(manager => Boolean(manager._originalArtPromise), assets, { timeout: 90000 });

  // The actual character creation path loads the atlas index without the
  // world's eager horse and player poses. Select two unrequested walk clips.
  const cases = await assets.evaluate(async manager => {
    await manager.initCharacterCreation();
    const art = manager._originalArt;
    if (manager.graphicsVersion !== 'originals' || !art?.creatureAnimationShards || art.creatureAnimations) {
      throw Error('Expected the compact Originals catalog');
    }
    const entries = Object.entries(art.creatureAnimationShards);
    const choose = variant => {
      for (const [id, row] of entries) {
        if (variant ? !row.variantOf : row.variantOf || row.type !== 'ANIMAL') continue;
        const group = row.flags & 0x10000 ? 22 : 0;
        const frames = row.actions[group]?.[0];
        if (!(frames > 1)) continue;
        const body = Number(id);
        const binding = row.variantOf;
        if (binding && manager.mobileDefinitionArtBody(binding.body, binding.definitionId) !== body) continue;
        if (!manager._originalCreatureAnimations.get(body)?.shard || !manager.mobileActionExists(body, group, 0)) {
          throw Error('Expected a cold, selectable walk clip for ' + body);
        }
        return { body, group, frames, binding, shard: row.file, bytes: row.bytes };
      }
      throw Error('Install a pack with ' + (variant ? 'a named creature variant' : 'an animal walk cycle'));
    };
    return [choose(false), choose(true)];
  });
  assert.equal(count(index), 0, 'The full published index must stay on the server');
  assert.equal(count(catalog), 1);
  assert.deepEqual(shards(), [], 'Reading animation headers must not fetch frame data');

  const samples = [];
  for (const fixture of cases) {
    const result = await assets.evaluate(async (manager, { body, group, frames, binding }) => {
      const resolve = () => binding ? manager.mobileDefinitionArtBody(binding.body, binding.definitionId) : body;
      const start = performance.now();
      if (manager.mobileFrameTextureSync(resolve(), group, 0, 0)) throw Error('Unexpected substitute on cold lookup');
      const users = await Promise.all(Array.from({ length: 16 }, () => manager.mobileFrameTexture(resolve(), group, 0, 0)));
      const firstMs = performance.now() - start;
      const frame = users[0], texture = frame?.texture;
      const loaded = manager._originalCreatureAnimations.get(body);
      const row = loaded?.actions[group]?.dirs[0]?.[0];
      if (loaded?.shard || resolve() !== body || !row?.customFile || texture?._uoGfxV2File !== row.customFile ||
          frame.frameCount !== frames || texture.source.resolution !== 4 || !(texture.source.resource instanceof ImageBitmap) ||
          texture.source.resource.width !== row.w * 4 || texture.source.resource.height !== row.h * 4) {
        throw Error('Missing or incorrect authored frame for ' + body);
      }
      if (users.some(value => value !== frame)) throw Error('Concurrent callers did not share the same frame');
      const warm = performance.now();
      await manager.ensureMobileBody(body);
      if (manager.mobileFrameTextureSync(resolve(), group, 0, 0) !== frame ||
          await manager.mobileFrameTexture(resolve(), group, 0, 0) !== frame) throw Error('Cached frame changed');
      return { file: row.customFile, firstMs, repeatMs: performance.now() - warm };
    }, fixture);
    samples.push({ ...fixture, ...result });
    assert.deepEqual(shards(), samples.map(sample => sample.shard), 'Expected one metadata fetch per creature');
    assert.equal(count(result.file), 1, 'Expected one PNG fetch across concurrent and repeated lookups');
  }
  assert.equal(count(index), 0);
  assert.equal(count(catalog), 1);
  assert.deepEqual(errors, []);

  // Verified JSON may be fetched inside the dedicated worker. Its resource
  // timing entries belong to that worker, not to the window.
  const paths = [catalog, ...samples.flatMap(sample => [sample.shard, sample.file])];
  const contexts = [page, ...page.workers().filter(worker => worker.url().includes('json-worker'))];
  const resources = (await Promise.all(contexts.map(context => context.evaluate(paths =>
    performance.getEntriesByType('resource').flatMap(entry => {
      const path = new URL(entry.name).pathname;
      return paths.includes(path) && entry.decodedBodySize ? [{
        path, encodedBytes: entry.encodedBodySize, decodedBytes: entry.decodedBodySize,
        transferBytes: entry.transferSize, ms: entry.duration,
      }] : [];
    }), paths)))).flat();
  for (const sample of samples) {
    assert.equal(resources.find(entry => entry.path === sample.shard)?.decodedBytes, sample.bytes);
  }
  console.log(JSON.stringify({ usersPerClip: 16, fullIndexGets: count(index), samples, resources }, null, 2));
  if (encounters) {
    const { checkEncounter } = await import('./smoke-creature-encounter.mjs');
    await checkEncounter(assets, gets);
    assert.equal(count(index), 0);
    assert.deepEqual(errors, []);
  }
} finally {
  await browser.close();
}
