import { originalCharacterFrame } from './originals-character-atlas.js';
import { HUMANOID_BODIES } from '../shared/bodies.js';
import { parseCharacterSet, sampleCharacterPose } from './originals-character-pose.js';
export { CHARACTER_CUFFS, parseCharacterSet, reusableCharacterPose } from './originals-character-pose.js';

const WORLD_PATH = /^\/custom\/nodeuo-originals\/characters\/world-(\d{3})-[a-f0-9]{64}\.json$/;
const catalogs = new WeakMap();

function request(manager, wearer) {
  const catalog = manager._originalArt;
  const file = catalog?.characterSets?.[wearer]?.world;
  if (manager.graphicsVersion !== 'originals' || !HUMANOID_BODIES.has(wearer) || manager._customMobileBodies?.has(wearer)
      || typeof file !== 'string' || Number(WORLD_PATH.exec(file)?.[1]) !== wearer) return null;
  let cache = catalogs.get(catalog);
  if (!cache) catalogs.set(catalog, cache = new Map());
  const previous = cache.get(wearer);
  if (previous?.file === file && (!previous.retryAt || previous.retryAt > Date.now())) return previous;
  const entry = { file, looks: null };
  cache.set(wearer, entry);
  entry.promise = fetch(file, { cache: 'force-cache', signal: AbortSignal.timeout(8000) })
    .then(async response => {
      if (!response.ok || !response.headers.get('content-type')?.includes('json')) throw new Error('Character set unavailable');
      entry.looks = parseCharacterSet(await response.json(), wearer);
      return entry.looks;
    }).catch(() => {
      entry.retryAt = Date.now() + 10000;
      return null;
    });
  return entry;
}

export function warmCharacterSet(manager, wearer) {
  return request(manager, wearer)?.promise ?? null;
}

export function characterPose(manager, wearer, equipment, group, direction, frame, override = 0, pending = null) {
  return sampleCharacterPose(request(manager, wearer)?.looks, equipment, group, direction, frame, override, pending,
    (atlas, rect) => originalCharacterFrame(manager, atlas, rect));
}
