// The engine's catalogues live longer than any one script generation.
// GM Land runs in a separate process with its own scripts and local edits.
import path from 'node:path';
import { readContentJSON } from '../../../scripts/src/_content-layers.js';

let dataRoot = path.resolve(import.meta.dirname, '../../../scripts/src/data');
let generation = 0;

export function selectContentRoot(scriptsDir) {
  dataRoot = path.resolve(scriptsDir, 'data');
  generation++;
}

// Keep file reads and stat calls off the name, item and loot hot paths.
// A reload also invalidates a previously absent or unreadable catalogue.
export function lazyCatalog(relative, empty, normalize = value => value) {
  let version = -1;
  let value;
  function load() {
    if (version === generation) return value;
    try { value = normalize(readContentJSON(path.join(dataRoot, relative)) ?? empty()); }
    catch (error) {
      if (error.code !== 'ENOENT') console.warn(`[${relative}] catalogue load failed:`, error.message);
      value = normalize(empty());
    }
    version = generation;
    return value;
  }
  load.clear = () => { version = -1; };
  return load;
}
