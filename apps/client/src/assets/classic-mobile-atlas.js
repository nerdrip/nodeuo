import { canCopyAtlasBlocks } from './atlas-blocks.js';
import { registerCompactAtlas } from './classic-atlas-cache.js';

// Classic packs the actions of each body next to each other on a page.
// One horizontal strip preserves all directions and frame registration
// without allocating a new Texture for every possible future pose.
function stripKey(manager, body, page) {
  return `mobiles:${page}:body:${body}:${manager.mobileRevision}`;
}

function contains(top, width, height, meta) {
  return meta.u >= 0 && meta.v >= top && meta.w > 0 && meta.h > 0
    && meta.u + meta.w <= width && meta.v + meta.h <= top + height;
}

export function mobileStrip(manager, body, meta) {
  if (manager.graphicsVersion !== 'classic') return null;
  const strip = manager._atlasPages.get(stripKey(manager, body, meta.page));
  return strip && contains(strip._uoAtlasTop, strip.width, strip.height, meta) ? strip : null;
}

function bodyRows(entry, page, width, height) {
  let first = height, end = 0;
  for (const action of Object.values(entry.actions ?? {})) {
    for (const frames of Object.values(action?.dirs ?? {})) {
      if (!Array.isArray(frames)) continue;
      for (const meta of frames) {
        if (!meta || meta.customFile || meta.page !== page) continue;
        if (!contains(0, width, height, meta)) return null;
        first = Math.min(first, meta.v);
        end = Math.max(end, meta.v + meta.h);
      }
    }
  }
  // Keep a filtering border and align both ends to complete 4x4 blocks.
  const top = Math.floor(Math.max(0, first - 1) / 4) * 4;
  const bottom = Math.ceil(Math.min(height, end + 1) / 4) * 4;
  if (!end || bottom - top > height / 4) return null;
  return { top, bottom };
}

export function prepareMobileStrip(manager, info, full) {
  const { realBody, meta } = info;
  const { source } = full;
  const entry = manager.mobilesAtlas?.bodies?.[realBody];
  if (!entry || manager._customMobileBodies.has(realBody) || !canCopyAtlasBlocks(source)) return full;
  const key = stripKey(manager, realBody, meta.page);
  const page = manager._atlasPageTelemetry.get(full._uoAtlasPageKey);
  if (!page || page.compact || manager._atlasPages.has(key) || full._uoSkippedBodies?.has(entry)) return full;
  const { pixelWidth: width, pixelHeight: height } = source;
  const rows = bodyRows(entry, meta.page, width, height);
  // In a crowd, don't keep copying strips if the original page is already
  // needed for a dense body or the strips would exceed half of that page.
  let retained = 0;
  for (const p of manager._atlasPageTelemetry.values()) {
    if (p.compact && p.kind === 'mobiles' && p.page === meta.page) retained += p.decodedBytes;
  }
  if (!rows || !contains(rows.top, width, rows.bottom - rows.top, meta)
      || manager._atlasPageUseCounts.get(page.key)
      || retained + width * (rows.bottom - rows.top) * 4 > width * height * 2) {
    (full._uoSkippedBodies ??= new WeakSet()).add(entry);
    return full;
  }
  // These formats use 16 bytes per 4x4 block. Copy, since a view into
  // the original buffer would keep all of its rows alive after unload.
  const bytes = source.resource[0];
  const data = new Uint8Array(bytes.subarray(rows.top * width, rows.bottom * width));
  const strip = registerCompactAtlas(manager, page, key, source, { width, height: rows.bottom - rows.top, data });
  strip._uoAtlasTop = rows.top;
  strip._uoReferenceUrl = full._uoReferenceUrl ?? full._uoAtlasPageUrl;
  return strip;
}
