// Preview and placement share one generation of source rows. In particular
// the door and decoration stages need only one parse of the same large file.
import { readContentJSON } from './_content-layers.js';

const catalogues = new Map();
export function worldCatalog(file, normalize) {
  const cached = catalogues.get(file);
  if (cached) return cached;
  let rows = readContentJSON(file);
  if (!Array.isArray(rows)) throw new Error('Expected an array of world placements.');
  if (normalize) rows = normalize(rows);
  catalogues.set(file, rows);
  return rows;
}

// Node retains the ES modules of retired script generations. Release their
// large arrays when the old CreateWorld commands are deactivated.
export function clearWorldCatalogs() {
  catalogues.clear();
}
