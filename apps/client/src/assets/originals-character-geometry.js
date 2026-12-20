import { ORIGINALS_FILE, ORIGINALS_ROOT } from './original-art-index.js';

const CHARACTER_ROOT = ORIGINALS_ROOT + 'art/characters/';
const MAX_EDGE = 8192;

export function atlasPath(atlas) {
  const file = atlas?.file;
  if (typeof file !== 'string' || !positiveInt(atlas.scale, 8)
      || !positiveInt(atlas.w, MAX_EDGE) || !positiveInt(atlas.h, MAX_EDGE)) return null;
  const path = file.startsWith('art/') ? ORIGINALS_ROOT + file : file;
  return path.startsWith(CHARACTER_ROOT) && ORIGINALS_FILE.test(path) ? path : null;
}

function positiveInt(value, limit) {
  return Number.isInteger(value) && value > 0 && value <= limit;
}

export function validCharacterAtlas(atlas) {
  return !!atlasPath(atlas);
}

export function inside(atlas, frame) {
  return Number.isInteger(frame?.x) && frame.x >= 0
    && Number.isInteger(frame.y) && frame.y >= 0
    && positiveInt(frame.w, atlas.w - frame.x) && positiveInt(frame.h, atlas.h - frame.y);
}

export function validCharacterFrame(atlas, frame) {
  return validCharacterAtlas(atlas) && inside(atlas, frame);
}
