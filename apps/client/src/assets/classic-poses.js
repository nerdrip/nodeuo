import { ImageSource, Texture } from 'pixi.js';
import { animationBank, CLASSIC_COMBAT_BANK, CLASSIC_MOVEMENT_GROUPS } from '@uo/protocol/animation';
import { fetchJsonVerified } from './asset-fetch.js';

const root = '/assets/classic-poses/';
const digest = /^[a-f0-9]{64}$/;
const dimension = n => Number.isInteger(n) && n > 0 && n <= 1024;
const movement = new Set(CLASSIC_MOVEMENT_GROUPS);
const combatBanks = new Set(Object.values(CLASSIC_COMBAT_BANK));
const validRef = row => digest.test(row?.sha256) && Number.isSafeInteger(row.bytes)
  && row.bytes > 0 && row.bytes <= 4 * 1024 * 1024;

// Match the exact native rectangle after Body.def, action aliases and
// facing selection. Optional KTX2 encodings can change without moving a
// pixel in the underlying PNG, so use the immutable PNG as the identity.
export function classicPoseIndex(atlas, data, sheets = new Map()) {
  if (data?.format !== 'nodeuo.classic-poses' || data.schemaVersion !== 1 ||
      !Array.isArray(data.pages) || !Number.isSafeInteger(atlas?.atlasW)) return null;
  const pages = data.pages.map(row => {
    if (!/^poses-[a-f0-9]{64}\.png$/.test(row?.file) || !dimension(row.w) || !dimension(row.h)
        || !Number.isInteger(row.bytes) || row.bytes <= 0 || row.bytes > 8 * 1024 * 1024) return null;
    const shared = sheets.get(row.file);
    if (shared) return shared.w === row.w && shared.h === row.h && shared.bytes === row.bytes ? shared : null;
    const page = { ...row, atlas, id: sheets.size, key: 'mobiles:' + row.file };
    sheets.set(row.file, page);
    return page;
  });
  const sources = new Map();
  for (const [id, source] of Object.entries(data.sources ?? {})) {
    if (!source?.file || atlas.pages?.[id]?.file !== source.file || !Array.isArray(source.frames)) continue;
    const frames = new Map();
    for (const row of source.frames) {
      if (!Array.isArray(row) || row.length !== 7 || !row.every(Number.isSafeInteger)) continue;
      const [u, v, w, h, i, x, y] = row;
      const page = pages[i];
      if (!page || u < 0 || v < 0 || w < 1 || h < 1 || u + w > atlas.atlasW || v + h > atlas.atlasH ||
          x < 1 || y < 1 || x + w >= page.w || y + h >= page.h) continue;
      frames.set(v * atlas.atlasW + u, { w, h, page, x, y });
    }
    if (frames.size) sources.set(Number(id), frames);
  }
  return sources;
}

function cycleIndex(atlas, entries, sheets, bank) {
  const shards = new Map();
  for (const [id, row] of Object.entries(entries ?? {})) {
    const ref = bank == null ? row : row?.banks?.[bank];
    if (row?.file && row.file === atlas.pages[id]?.file && validRef(ref)) {
      shards.set(Number(id), { sha256: ref.sha256, bytes: ref.bytes });
    }
  }
  return { sheets, shards, prefix: bank == null ? 'movement' : 'combat' };
}

function cycles(manager, action) {
  if (movement.has(action)) return manager._classicMovement;
  return manager._classicCombat?.get(CLASSIC_COMBAT_BANK[action]);
}

// Never gate world initialization on the optional index. An early request
// can still use the ordinary atlas and its existing frame cache.
export async function prepareClassicPoses(manager, atlas) {
  if (manager.graphicsVersion !== 'classic' || !atlas?.pages || !globalThis.crypto?.subtle) return;
  const tag = globalThis.document?.querySelector?.('meta[name="nodeuo-classic-poses"]');
  if (!tag) return;
  const [sha256, size] = tag.content.split(':');
  const bytes = Number(size);
  if (!validRef({ sha256, bytes })) return;
  try {
    const data = await fetchJsonVerified(root + 'index-' + sha256 + '.json', { sha256, bytes, timeoutMs: 2000 });
    if (atlas === manager.mobilesAtlas && manager.graphicsVersion === 'classic') {
      const sheets = new Map();
      const poses = classicPoseIndex(atlas, data, sheets);
      if (!poses) return;
      manager._classicPoses = poses;
      manager._classicMovement = cycleIndex(atlas, data.movement, sheets);
      manager._classicCombat = new Map();
      for (const bank of combatBanks) {
        const lookup = cycleIndex(atlas, data.combat, sheets, bank);
        if (lookup.shards.size) manager._classicCombat.set(bank, lookup);
      }
    }
  } catch { /* Older deployments and partial updates retain the native path. */ }
}

export function classicPose(manager, body, action, count, meta) {
  if (!manager._classicPoses || manager.graphicsVersion !== 'classic' || manager._customMobileBodies.has(body)) return null;
  const frames = count === 1 && (action === 4 || action === 25)
    ? manager._classicPoses.get(meta.page)
    : cycles(manager, action)?.shards.get(meta.page)?.frames;
  if (!frames) return null;
  const pose = frames.get(meta.v * manager.mobilesAtlas.atlasW + meta.u);
  if (!pose || pose.page.failed || pose.w !== meta.w || pose.h !== meta.h) return null;
  return animationBank(body, manager.mobilesAtlas.mobTypes?.[body]) === 'people' ? pose : null;
}

export function usesClassicCycle(manager, body, action) {
  return manager.graphicsVersion === 'classic' && (movement.has(action) || CLASSIC_COMBAT_BANK[action] != null)
    && !manager._customMobileBodies.has(body)
    && animationBank(body, manager.mobilesAtlas?.mobTypes?.[body]) === 'people';
}

async function loadCycleIndex(atlas, id, row, sheets, prefix) {
  try {
    const { sha256, bytes } = row;
    const data = await fetchJsonVerified(root + prefix + '-' + sha256 + '.json', { sha256, bytes, timeoutMs: 2000 });
    row.frames = classicPoseIndex(atlas, data, sheets)?.get(id);
  } catch { /* Missing shards fall back once per atlas, not once per frame. */ }
}

// The packer places a complete direction on a single PNG, even when its
// original rectangles span multiple atlases. Verify that contract before
// speculating. A visible draw still has its ordinary per-page fallback.
export async function prepareCombatSheet(manager, body, action, frames, current) {
  if (!manager._classicPoses) await manager._classicPoseReady;
  const index = manager._classicCombat?.get(CLASSIC_COMBAT_BANK[action]);
  if (!index || !current()) return null;
  const ids = [...new Set(frames.map(frame => frame.page))];
  const nativeActive = id => {
    const key = manager._atlasPageKey('mobiles', id);
    return manager._atlasPages.has(key) || manager._atlasPageLoads.has(key);
  };
  if (ids.some(id => !index.shards.has(id) || nativeActive(id))) return null;
  await Promise.all(ids.map(id => {
    const row = index.shards.get(id);
    return row.ready ??= loadCycleIndex(manager.mobilesAtlas, id, row, index.sheets, index.prefix);
  }));
  if (!current() || ids.some(nativeActive)) return null;
  const first = classicPose(manager, body, action, frames.length, frames[0]);
  if (!first || !frames.every(meta => classicPose(manager, body, action, frames.length, meta)?.page === first.page))
    return null;
  const loaded = await manager._loadAtlasPage('poses', first.page, 3);
  return loaded ? first : null;
}

// Remove a native page from the caller's queue only when the entire
// requested part of its cycle is available. A cycle can span multiple
// native pages, and two shards can both reference the same compact sheet.
export async function warmClassicCycle(manager, body, action, frames, pages, priority) {
  const atlas = manager.mobilesAtlas, revision = manager.mobileRevision;
  const current = () => atlas === manager.mobilesAtlas && manager.graphicsVersion === 'classic'
    && revision === manager.mobileRevision;
  if (!manager._classicPoses) await manager._classicPoseReady;
  const index = cycles(manager, action);
  if (!current() || !index) return;
  const { shards, sheets, prefix } = index;
  await Promise.all([...pages].map(async id => {
    const row = shards.get(id);
    const nativeKey = manager._atlasPageKey('mobiles', id);
    if (!row || manager._atlasPages.has(nativeKey) || manager._atlasPageLoads.has(nativeKey)) return;
    row.ready ??= loadCycleIndex(atlas, id, row, sheets, prefix);
    await row.ready;
    if (!current() || !row.frames || manager._atlasPages.has(nativeKey) || manager._atlasPageLoads.has(nativeKey)) return;
    const needed = new Set();
    for (const meta of frames) {
      if (meta?.page !== id || meta.customFile) continue;
      const pose = classicPose(manager, body, action, frames.length, meta);
      if (!pose) return;
      needed.add(pose.page);
    }
    if (!needed.size) return;
    const loaded = await Promise.all([...needed].map(page => manager._loadAtlasPage('poses', page, priority)));
    if (loaded.every(Boolean)) pages.delete(id);
  }));
}

// Called inside the same bounded decode pool as full pages. Release that
// slot before falling back to the full page, including on single-core hosts.
export async function loadClassicPosePage(manager, page) {
  const current = () => manager.graphicsVersion === 'classic' && manager.mobilesAtlas === page.atlas;
  if (!current()) return null;
  const { key, file, bytes, w, h } = page;
  const url = root + file;
  const started = performance.now();
  let bitmap;
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(3000) });
    if (!response.ok) throw new Error('Missing Classic pose page');
    const data = await response.arrayBuffer();
    if (data.byteLength !== bytes) throw new Error('Invalid Classic pose page size');
    const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', data));
    if (Array.from(hash, b => b.toString(16).padStart(2, '0')).join('') !== file.slice(6, -4))
      throw new Error('Invalid Classic pose page hash');
    bitmap = await globalThis.createImageBitmap(new Blob([data], { type: 'image/png' }), { premultiplyAlpha: 'premultiply' });
    if (!current()) {
      bitmap.close();
      return null;
    }
    if (bitmap.width !== w || bitmap.height !== h) throw new Error('Invalid Classic pose dimensions');
    const source = new ImageSource({ resource: bitmap, scaleMode: 'nearest',
      alphaMode: 'premultiplied-alpha', autoGenerateMipmaps: false });
    const texture = new Texture({ source });
    texture._uoAtlasPageKey = key;
    texture._uoReferenceUrl = url;
    texture._uoPoseBitmap = bitmap;
    manager._atlasPages.set(key, texture);
    manager._atlasPageBytes.set(key, w * h * 4);
    const previous = manager._atlasPageTelemetry.get(key);
    manager._atlasPageTelemetry.set(key, {
      // Positive page IDs belong to native pages and their retained strips.
      key, kind: 'mobiles', page: -1 - page.id, compact: true, url, format: 'png',
      loads: (previous?.loads ?? 0) + 1, transferredBytes: bytes, decodedBytes: w * h * 4,
      loadMs: performance.now() - started, loadedAt: Date.now(),
      lastUsedAt: previous?.lastUsedAt ?? 0, touches: previous?.touches ?? 0,
    });
    manager._capAtlasPages(manager.runtimeProfile?.atlasPages, key);
    return texture;
  } catch {
    bitmap?.close();
    if (current()) page.failed = true;
    return null;
  }
}
