import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const {
  GameController, clientPerfStats, isSuspendedFrameGap, recordClientLongTask,
} = await import('../src/core/game-controller.js');

assert.equal(isSuspendedFrameGap(16.7, false), false, 'normal rendered frames feed performance adaptation');
assert.equal(isSuspendedFrameGap(91_285, false), true, 'background-resume gaps do not trigger a WebGL resize');
assert.equal(isSuspendedFrameGap(16.7, true), true, 'hidden-tab ticks are excluded from renderer quality samples');

const beforeCount = clientPerfStats.longTaskCount;
const beforeHead = clientPerfStats.longTaskHead;

const entry = recordClientLongTask(72.5, 1234, 72.5, 18.25);

assert.equal(clientPerfStats.longTaskCount, beforeCount + 1);
assert.equal(clientPerfStats.longTaskHead, (beforeHead + 1) >>> 0);
assert.equal(clientPerfStats.lastLongTaskMs, 72.5);
assert.ok(clientPerfStats.maxLongTaskMs >= 72.5);
assert.equal(entry.at, 1234);
assert.equal(entry.ms, 72.5);
assert.equal(entry.frameMs, 72.5);
assert.equal(entry.lagMs, 18.25);
assert.equal(clientPerfStats.longTaskHistory[beforeHead % clientPerfStats.longTaskHistory.length], entry);

let inactiveTrimRan = false;
const controller = Object.create(GameController.prototype);
controller._lastTickAt = 0;
controller.scene = null;
controller._inactiveTrimTimer = setTimeout(() => { inactiveTrimRan = true; }, 10);
controller._tick();
await new Promise((resolve) => setTimeout(resolve, 25));
assert.equal(inactiveTrimRan, true, 'a hidden-tab frame must not cancel inactive asset trimming');

const mobileRenderer = readFileSync(new URL('../src/renderer/mobile-renderer.js', import.meta.url), 'utf8');
assert.ok(mobileRenderer.includes('let sortDirty = false'), 'MobileRenderer should separate z-order dirtiness from visibility changes');
assert.ok(mobileRenderer.includes('sortDirty = true'), 'MobileRenderer should mark sort dirtiness on add/zIndex changes');
assert.ok(!mobileRenderer.includes('let dirty = false'), 'MobileRenderer should not use a generic dirty flag for sort scheduling');

const tileRenderer = [
  '../src/renderer/tile-renderer.js',
  '../src/renderer/chunk-visual.js',
].map((file) => readFileSync(new URL(file, import.meta.url), 'utf8')).join('\n');
assert.ok(tileRenderer.includes('MAX_ADD_CHILD_BATCH'), 'TileRenderer should batch chunk sprite mounts');
assert.ok(tileRenderer.includes('_addChunkSprites'), 'TileRenderer should centralize chunk sprite mounting');
assert.ok(tileRenderer.includes('sprites.sort((a, b) => _zIndexOf(a) - _zIndexOf(b))'), 'Chunk sprites should be locally z-sorted before mounting');
assert.ok(tileRenderer.includes('const textures = new ChunkTextureBatch(assets)') &&
  tileRenderer.includes('const tile = textures.landAt(wx, wy)'), 'Chunk land should read the shared terrain sample');
const { ChunkTextureBatch } = await import('../src/renderer/chunk-texture-batch.js');
const edited = { id: 21, z: 8 };
let samples = 0;
const terrain = new ChunkTextureBatch({ landAt(x, y) {
  samples++;
  return x === 14 && y === 25 ? edited : null;
} });
terrain.sampleGround(10, 20, 8);
assert.equal(terrain.landAt(14, 25), edited, 'Chunk terrain must retain the overlay-aware result');
assert.equal(terrain.landAt(15, 25), null);
assert.equal(samples, 81, 'Each shared corner should be sampled once');
assert.ok(!tileRenderer.includes("createShimmer(w, h, { drawHighlight: false })"), 'World chunks must not use rectangular UI shimmers');
assert.ok(tileRenderer.includes('this.loadPad = 1'), 'TileRenderer should retain only the prefetched warm ring');

console.log('[smoke:client-perf] ok');
