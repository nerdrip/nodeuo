import { ImageSource, Texture } from 'pixi.js';
import { fetchJsonVerified } from './asset-fetch.js';

const root = '/assets/classic-poses/';
const digest = /^[a-f0-9]{64}$/;
const dimension = n => Number.isInteger(n) && n > 0 && n <= 1024;

// Match the exact native rectangle after Body.def, action aliases and
// facing selection. Optional KTX2 encodings can change without moving a
// pixel in the underlying PNG, so use the immutable PNG as the identity.
export function classicPoseIndex(atlas, data) {
  if (data?.format !== 'nodeuo.classic-poses' || data.schemaVersion !== 1 ||
      !Array.isArray(data.pages) || !Number.isSafeInteger(atlas?.atlasW)) return null;
  const pages = data.pages.map((row, id) => {
    if (!/^poses-[a-f0-9]{64}\.png$/.test(row?.file) || !dimension(row.w) || !dimension(row.h)
        || !Number.isInteger(row.bytes) || row.bytes <= 0 || row.bytes > 8 * 1024 * 1024) return null;
    return { ...row, atlas, id, key: 'mobiles:' + row.file };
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

// Never gate world initialization on the optional index. An early request
// can still use the ordinary atlas and its existing frame cache.
export async function prepareClassicPoses(manager, atlas) {
  if (manager.graphicsVersion !== 'classic' || !atlas?.pages || !globalThis.crypto?.subtle) return;
  const tag = globalThis.document?.querySelector?.('meta[name="nodeuo-classic-poses"]');
  if (!tag) return;
  const [sha256, size] = tag.content.split(':');
  const bytes = Number(size);
  if (!digest.test(sha256) || !Number.isSafeInteger(bytes) || bytes <= 0 || bytes > 4 * 1024 * 1024) return;
  try {
    const data = await fetchJsonVerified(root + 'index-' + sha256 + '.json', { sha256, bytes });
    if (atlas === manager.mobilesAtlas && manager.graphicsVersion === 'classic') {
      manager._classicPoses = classicPoseIndex(atlas, data);
    }
  } catch { /* Older deployments and partial updates retain the native path. */ }
}

export function classicPose(manager, body, action, count, meta) {
  if (!manager._classicPoses || manager.graphicsVersion !== 'classic' || count !== 1 ||
      (action !== 4 && action !== 25) || manager._customMobileBodies.has(body)) return null;
  const pose = manager._classicPoses.get(meta.page)?.get(meta.v * manager.mobilesAtlas.atlasW + meta.u);
  return pose && !pose.page.failed && pose.w === meta.w && pose.h === meta.h ? pose : null;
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
