import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  createClientRuntimeProfile, FrameTaskScheduler, ResourceTelemetry,
  SessionEpoch, AsyncGenerationOwner, validateTextureRegion,
  clampLayoutRect, migrateLayoutScale, buildClientQualityReport, clientQualityReportMarkdown,
  AdaptiveQualityController,
  postPrioritizedTask,
} from '../src/shared/runtime-governor.js';

const low = createClientRuntimeProfile({ navigator: { deviceMemory: 2, hardwareConcurrency: 2 } });
const high = createClientRuntimeProfile({ navigator: { deviceMemory: 16, hardwareConcurrency: 16 } });
assert.equal(low.tier, 'low');
assert.equal(high.tier, 'high');
assert.ok(low.atlasBytes < high.atlasBytes && low.chunkPopulates < high.chunkPopulates);
assert.ok(low.originalsBytes < high.originalsBytes);
assert.ok(low.originalsPngBytes > 0 && low.originalsPngBytes <= low.originalsBytes / 4);
assert.ok(high.originalsPngBytes > 0 && high.originalsPngBytes <= high.originalsBytes / 4);
assert.ok(low.cacheLimits.gump < high.cacheLimits.gump);
assert.equal(await postPrioritizedTask(() => 42, { priority: 'background' }), 42);
const abortedTask = new AbortController(); abortedTask.abort();
await assert.rejects(postPrioritizedTask(() => 0, { signal: abortedTask.signal }), { name: 'AbortError' });

let now = 0;
const scheduler = new FrameTaskScheduler({ now: () => (now += 0.2), budgetMs: 1 });
const seen = [];
scheduler.schedule('prefetch', () => seen.push('prefetch'), { priority: 3, owner: 'chunk' });
scheduler.schedule('visible', () => seen.push('old'), { priority: 0, owner: 'chunk' });
scheduler.schedule('visible', () => seen.push('visible'), { priority: 0, owner: 'chunk' });
scheduler.schedule('cancelled', () => seen.push('bad'), { priority: 1, owner: 'old-scene' });
assert.equal(scheduler.cancelOwner('old-scene'), 1);
scheduler.drain(10);
assert.deepEqual(seen, ['visible', 'prefetch']);
assert.equal(scheduler.stats.cancelled, 2, 'dedupe and owner cancellation are both counted');
const initialBudget = scheduler.budgetMs;
for (let i = 0; i < 20; i++) scheduler.observeFrame(40);
assert.ok(scheduler.budgetMs < initialBudget, 'streaming budget adapts down after slow frames');

const quality = new AdaptiveQualityController({ sampleSize: 60, evaluateEvery: 10, recoveryWindows: 2 });
let evaluation = null;
for (let i = 0; i < 60; i++) evaluation = quality.observeFrame(70, i) ?? evaluation;
assert.equal(evaluation.level, 'critical');
assert.equal(quality.qualityScale(), 0.4);
for (let i = 0; i < 180; i++) evaluation = quality.observeFrame(16, 1_000 + i) ?? evaluation;
assert.equal(evaluation.level, 'nominal', 'quality should recover gradually after sustained healthy frames');
assert.ok(quality.snapshot().transitions >= 3, 'critical recovery passes through degraded to prevent oscillation');

const telemetry = new ResourceTelemetry();
telemetry.note('gump', 'hit'); telemetry.note('gump', 'miss'); telemetry.note('gump', 'evict');
assert.equal(telemetry.missing('static', 42), true);
assert.equal(telemetry.missing('static', 42), false);
const snapshot = telemetry.snapshot();
assert.deepEqual(snapshot.resources.gump, { hits: 1, misses: 1, evictions: 1, requests: 3 });
assert.equal(snapshot.missing[0].count, 2);

const epoch = new SessionEpoch();
const captured = epoch.capture();
let calls = 0;
const guarded = epoch.guard(captured, () => calls++);
guarded(); epoch.advance(); guarded();
assert.equal(calls, 1, 'callbacks from retired sessions must be ignored');
const owner = new AsyncGenerationOwner();
const ownerGeneration = owner.capture();
let guardedCalls = 0;
owner.guard(ownerGeneration, () => guardedCalls++)(); owner.invalidate(); owner.guard(ownerGeneration, () => guardedCalls++)();
assert.equal(guardedCalls, 1);
assert.equal(validateTextureRegion({ u: 2, v: 3, w: 8, h: 9 }, { width: 16, height: 16 }).ok, true);
assert.equal(validateTextureRegion({ u: 12, v: 3, w: 8, h: 9 }, { width: 16, height: 16 }).ok, false);

assert.deepEqual(clampLayoutRect({ x: 999, y: -10, width: 300, height: 200 }, { width: 800, height: 600 }), {
  x: 768, y: 0, width: 300, height: 200,
});
assert.deepEqual(migrateLayoutScale({ x: 100, y: 100, width: 200, height: 100 }, 1, 2, { width: 800, height: 600 }), {
  x: 50, y: 50, width: 100, height: 50,
});

const report = buildClientQualityReport({ profile: low, assets: { diagnosticsSnapshot: () => ({ ok: true }) }, scheduler });
assert.equal(report.runtime.tier, 'low');
assert.equal(report.assets.ok, true);
assert.ok(report.performance?.level, 'quality report should expose adaptive performance pressure');
assert.match(clientQualityReportMarkdown(report), /Runtime tier: low/);

const tileSource = [
  '../src/renderer/tile-renderer.js',
  '../src/renderer/chunk-visual.js',
].map((file) => readFileSync(new URL(file, import.meta.url), 'utf8')).join('\n');
assert.match(tileSource, /clientRuntimeProfile\.chunkPopulates/);
assert.match(tileSource, /CHUNK_DIRECTION_VECTORS/);
assert.match(tileSource, /\(tier \| 0\) \* 10_000/);
assert.match(tileSource, /this\._mountBatchSize/);
assert.match(tileSource, /diagnosticsSnapshot\(\)/);
assert.match(tileSource, /this\._streamFrameEma/);
assert.match(tileSource, /_chunkIntersectsViewport/);
assert.match(tileSource, /_mountChunkShimmer\(terrain\)[\s\S]*?worldToScreenY\(wx, wy, tile\.z/,
  'chunk shimmer must follow each terrain tile height');
assert.match(tileSource, /if \(activeChunkShimmers\.size \|\| activeChunkReveals\.size\)/);
assert.doesNotMatch(tileSource, /Ticker\.shared\.add/, 'chunk shimmer must use the application frame loop');
assert.match(tileSource, /const staticsPromise = assets\.fetchStatics/);
assert.doesNotMatch(
  tileSource,
  /gfx\.poly\(\[topX, topY, rightX, rightY, botX, botY, leftX, leftY\]/,
  'loading placeholder must not regress to one giant z=0 chunk polygon',
);

const assetSource = readFileSync(new URL('../src/assets/asset-manager.js', import.meta.url), 'utf8');
assert.match(assetSource, /trimInactiveResources\(\)/);
assert.match(assetSource, /diagnosticsSnapshot\(\)/);
assert.match(assetSource, /this\.runtimeProfile\?\.atlasBytes/);

const netSource = readFileSync(new URL('../src/net/net-client.js', import.meta.url), 'utf8');
assert.match(netSource, /SessionEpoch/);
assert.match(netSource, /net:session-reset/);
assert.match(netSource, /frame-watchdog/);

const commandPanelSource = readFileSync(new URL('../src/managers/command-panel.js', import.meta.url), 'utf8');
assert.match(commandPanelSource, /world\.commandCatalogue/);
assert.match(commandPanelSource, /this\._el\.style\.width = '44px'/);
const modernHandlerSource = readFileSync(new URL('../src/net/nodeuo-modern.js', import.meta.url), 'utf8');
assert.match(modernHandlerSource, /world\.commandCatalogue = catalogue/);
const gameSceneSource = readFileSync(new URL('../src/scenes/game-scene.js', import.meta.url), 'utf8');
assert.match(gameSceneSource, /el\.hidden = true/);
assert.match(gameSceneSource, /if \(!this\._hud \|\| this\._hud\.hidden \|\| this\._hudBody\?\.hidden\) return/);
const loginSceneSource = readFileSync(new URL('../src/scenes/login-scene.js', import.meta.url), 'utf8');
assert.match(loginSceneSource, /role="progressbar"/);
assert.match(loginSceneSource, /async _warmInitialTerrain\(\)/);

console.log('[smoke:runtime-wave2] ok');
