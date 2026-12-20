// Generated ServUO mobile definitions are registered as a low-priority
// compatibility layer.  Hand-authored NodeUO monsters/NPCs load first from
// data.js and always win; this file only fills genuinely absent kinds.

import { readContentJSON } from '../_content-layers.js';
import path from 'node:path';
import url from 'node:url';
import { registerMobileTypes } from '../_mobile-types.js';

const HERE = path.dirname(url.fileURLToPath(import.meta.url));
const FILE = path.resolve(HERE, '..', 'data', 'config', 'mobile-types.json');

function readDefinitions() {
  try {
    const rows = readContentJSON(FILE);
    return Array.isArray(rows) ? rows : [];
  } catch (error) {
    console.warn(`[servuo-mobile-catalog] load failed: ${error.message}`);
    return [];
  }
}

/** @param {import('@uo/server/src/scripts.js').ScriptAPI} api */
export default function register(api) {
  return registerMobileTypes(api, readDefinitions());
}
