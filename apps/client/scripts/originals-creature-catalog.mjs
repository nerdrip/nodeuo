import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import { isOriginalsRecordMap, ORIGINALS_FORMAT, ORIGINALS_ROOT } from '../src/assets/original-art-index.js';
import { parseOriginalCreatureAnimation } from '../src/assets/originals-creature-animations.js';

export const CREATURE_SHARD_ROOT = `${ORIGINALS_ROOT}runtime/`;
export const CREATURE_SHARD_NAME = /^creature-([1-9]\d{0,4})-([a-f0-9]{64})\.json$/;

// Keep synchronous animation selection possible before the frame data arrives.
// A native gap occupies a frame of its own. Only absent directions count as zero.
function actionLengths(actions) {
  const lengths = {};
  for (const [action, { dirs }] of Object.entries(actions)) {
    lengths[action] = Array.from({ length: 5 }, (_, dir) => dirs[dir]?.length ?? 0);
  }
  return lengths;
}

// Build in memory from the published catalogue. All world art, wearable fits
// and equipment banks remain available to clients on the first request.
export function createCreatureCatalog(index) {
  if (index?.format !== ORIGINALS_FORMAT || ![1, 2].includes(index.schemaVersion)) return null;
  const records = index.schemaVersion === 1 ? index.replacements : index.shards;
  if (!isOriginalsRecordMap(records) || !Object.keys(records).length ||
      !isOriginalsRecordMap(index.creatureAnimations)) return null;

  const { creatureAnimations, ...catalog } = index;
  const shards = new Map();
  catalog.creatureAnimationShards = {};
  for (const [id, animation] of Object.entries(creatureAnimations)) {
    const body = Number(id);
    if (String(body) !== id) continue;
    const parsed = parseOriginalCreatureAnimation(body, animation);
    if (!parsed) continue;

    // Keep the original frame schema for the client's existing parser.
    const bytes = Buffer.from(JSON.stringify({ schemaVersion: 1, body, animation }));
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    const filename = `creature-${body}-${sha256}.json`;
    const { actions, ...metadata } = parsed;
    catalog.creatureAnimationShards[id] = {
      file: CREATURE_SHARD_ROOT + filename, bytes: bytes.length, sha256,
      ...metadata, actions: actionLengths(actions),
    };
    shards.set(filename, bytes);
  }
  return { catalog, shards };
}
