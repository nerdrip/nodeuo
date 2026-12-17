import { imagegenShardKey } from './gfxv2-imagegen-index.js';

export const ORIGINALS_ROOT = '/custom/nodeuo-originals/';
export const ORIGINALS_FORMAT = 'nodeuo.original-art';
export const ORIGINALS_SHARD_FORMAT = 'nodeuo.original-art-shard';
export function originalsRevision(index) {
  if (index?.format !== ORIGINALS_FORMAT || ![1, 2].includes(index.schemaVersion)) return null;
  const updated = Date.parse(index.updatedAt);
  const stamp = Number.isFinite(updated)
    ? new Date(updated).toISOString().slice(0, 16).replace('T', ' ') + ' UTC' : 'undated';
  return 'v' + index.schemaVersion + ' · ' + stamp;
}
export const ORIGINALS_PAPERDOLL_FIT_FORMAT = 'nodeuo.original-paperdoll-fit';
export const ORIGINALS_PAPERDOLL_FIT_PATH = /^\/custom\/nodeuo-originals\/fits\/paperdoll-(\d{1,5})-[a-f0-9]{64}\.json$/;
export const ORIGINALS_FILE = /^\/custom\/nodeuo-originals\/art\/(?:[a-z0-9_-]+\/)*[a-z0-9_-]+\.png$/i;

export function isCanonicalPaperdollRegistration(value) {
  return value === 'classic' || value === 'front';
}

export function originalArtShardKey(source) {
  if (typeof source !== 'string') return null;
  const page = /^gfxv2\/ai4x\/hd\/mobiles\/(\d{3})\//.exec(source)?.[1];
  return imagegenShardKey(source, page ? { [page]: 8 } : undefined);
}

export function originalArtShardPath(key, hash) {
  return `${ORIGINALS_ROOT}manifests/${key.replace('/', '-')}-${hash.slice(0, 16)}.json`;
}

// Group nearby source pages so common combinations of clothing and armour
// do not need a separate download for each direction and frame.
export function restBucket(key) {
  return Math.floor(Number(key.slice('mobiles/'.length, 'mobiles/'.length + 3)) / 8);
}

export function validOriginalArtShardPath(file, key) {
  const match = typeof file === 'string' && /^\/custom\/nodeuo-originals\/manifests\/((?:land|static|gump|texmap)-[a-f0-9]{2,6}|mobiles-\d{3}-0[0-7])-[a-f0-9]{16}\.json$/.exec(file);
  return Boolean(match && typeof key === 'string' && match[1] === key.replace('/', '-'));
}

export function isOriginalsRecordMap(value) {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

export function originalsOutfitKey(items) {
  if (!Array.isArray(items) || !items.length || items.length > 29
    || items.some(id => !Number.isInteger(id) || id < 1 || id > 0xffff)) return null;
  return items.slice().sort((a, b) => a - b).join('-');
}

export function validOriginalsDyeMix(value) {
  return value === undefined || (typeof value === 'number' && value >= 0 && value <= 1);
}
