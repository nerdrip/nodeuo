import { gfxV2Catalog, originalArtCatalog, saveGraphicsVersion, usesGfxV2 } from './gfxv2.js';
import { ORIGINALS_ROOT, originalsRevision } from './original-art-index.js';

const pending = new WeakMap();
export function originalsStatus(manager) {
  const revision = originalsRevision(manager._originalArt) ?? manager._loginOriginalsRevision;
  return revision ? 'Originals ' + revision : 'Originals index unreadable or incompatible. Using Classic.';
}

// An explicit change to Originals may overlap the login click. Share that
// read only while both probes still identify the same publication.
function readIndex(manager, stamp, sourceBytes) {
  if (stamp && manager._originalArtStamp === stamp && manager._originalArtPromise) return manager._originalArtPromise;
  const prior = pending.get(manager);
  if (prior && prior.stamp === stamp) return prior.art;
  const entry = { stamp, art: originalArtCatalog(sourceBytes) };
  pending.set(manager, entry);
  entry.art.finally(() => { if (pending.get(manager) === entry) pending.delete(manager); });
  return entry.art;
}

// The art index can exceed 80 MB. Check its headers before requesting even
// the small support catalog. Download it only on explicit selection or login.
export async function probeLoginGraphics() {
  const controller = new AbortController();
  let deadline;
  const timeout = new Promise((resolve) => {
    deadline = setTimeout(() => { controller.abort(); resolve(null); }, 5000);
  });
  const check = async () => {
    const response = await fetch(`${ORIGINALS_ROOT}index.json`, {
      method: 'HEAD', cache: 'no-cache', signal: controller.signal,
    });
    // Finish the empty HEAD response before the catalog lookup. Chromium
    // can otherwise report an abandoned probe after delivering its headers.
    // A HEAD response carries no index bytes regardless of Content-Length.
    await response.arrayBuffer?.();
    const mime = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
    if (!response.ok || response.status === 204 || response.headers.get('content-length') === '0'
      || (mime !== 'application/json' && mime !== 'text/json' && !mime?.endsWith('+json'))) return null;
    const catalog = await gfxV2Catalog();
    if (catalog?.scale !== 4) return null;
    const stamp = response.headers.get('etag') || response.headers.get('last-modified');
    const sourceBytes = response.headers.get('content-encoding') ? 0 : Number(response.headers.get('content-length'));
    return { catalog, stamp, ...(Number.isSafeInteger(sourceBytes) && sourceBytes > 0 ? { sourceBytes } : {}) };
  };
  try { return await Promise.race([check(), timeout]); }
  catch { return null; }
  finally { clearTimeout(deadline); }
}

export function restoreClassicGraphics(manager) {
  if (!usesGfxV2(manager.graphicsVersion)) return;
  manager.graphicsVersion = 'classic';
  saveGraphicsVersion('classic');
}

/** Recheck revisions at sign-in and share verified indexes with character
 * creation and world initialization. Never cache a failed catalog fetch. */
export async function prepareLoginGraphics(manager, probe = probeLoginGraphics()) {
  const available = await probe;
  if (!available) return 'classic';
  const { catalog, stamp } = available;
  const revision = catalog.finishedAt ?? catalog.startedAt ?? '';
  if (manager._gfxV2Revision && manager._gfxV2Revision !== revision) return 'reload';
  const art = readIndex(manager, stamp, available.sourceBytes);
  const originals = await art;
  if (!originals) return 'classic';
  if (manager._originalArt && (manager._originalArt.updatedAt !== originals.updatedAt
    || manager._originalArt.schemaVersion !== originals.schemaVersion
    || (stamp && manager._originalArtStamp && manager._originalArtStamp !== stamp))) return 'reload';
  manager._gfxV2IndexPromise = Promise.resolve(catalog);
  manager._originalArtPromise = art;
  manager._loginOriginalsRevision = originalsRevision(originals);
  manager._originalArtStamp = stamp;
  return 'originals';
}
