// The same three sources drive the game, visual studios and JSON editors.
// A local override is a complete definition. Removing it reveals the current
// shipped record, including changes introduced by a server upgrade.
import fs from 'node:fs';
import path from 'node:path';

export const definitionKinds = ['items', 'npcs', 'monsters'];
export const definitionKey = row => row.definitionId.trim().toLowerCase();

export function definitionPaths(kind) {
  if (!definitionKinds.includes(kind)) throw new Error('Unknown definition catalogue');
  return {
    defaults: 'config/' + kind + '.json',
    overrides: 'local/overrides/' + kind + '.json',
    custom: 'local/custom/' + kind + '.json',
  };
}

function readArray(root, relative) {
  let text;
  try { text = fs.readFileSync(path.join(root, relative), 'utf8'); }
  catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }
  const rows = JSON.parse(text);
  if (!Array.isArray(rows)) throw new Error(relative + ' must contain an array');
  return rows;
}

export function readDefinitionLayers(configDir, kind) {
  const paths = definitionPaths(kind);
  const root = path.dirname(path.resolve(configDir));
  const defaults = readArray(root, paths.defaults);
  const ids = new Set();
  function key(row, file) {
    if (typeof row?.definitionId !== 'string' || !row.definitionId.trim()) throw new Error(file + ' missing definitionId');
    const id = definitionKey(row);
    if (ids.has(id)) throw new Error(file + ' duplicates definitionId ' + id);
    ids.add(id);
    return id;
  }
  for (const row of defaults) key(row, paths.defaults);
  const custom = readArray(root, paths.custom).map(row => {
    key(row, paths.custom);
    return { ...row, studioDefinition:true };
  });
  const local = new Map();
  // Overrides may also shadow script registrations or the import library.
  const overrides = readArray(root, paths.overrides).map(row => {
    if (typeof row?.definitionId !== 'string' || !row.definitionId.trim()) throw new Error(paths.overrides + ' missing definitionId');
    const id = definitionKey(row);
    if (local.has(id)) throw new Error(paths.overrides + ' duplicates definitionId ' + id);
    const data = { ...row, studioDefinition:true };
    local.set(id, data);
    return data;
  });
  for (const row of custom) {
    if (local.has(definitionKey(row))) throw new Error('Custom definition also has an override: ' + row.definitionId);
  }
  const rows = defaults.map(row => {
    const id = definitionKey(row);
    const replacement = local.get(id);
    if (!replacement) return row;
    local.delete(id);
    return replacement;
  });
  return { defaults, overrides, custom, rows:rows.concat([...local.values()], custom) };
}

export function readDefinitionRows(configDir, kind) {
  return readDefinitionLayers(configDir, kind).rows;
}
