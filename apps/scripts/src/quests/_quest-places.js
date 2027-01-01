import { readContentJSON } from '../_content-layers.js';

// The layer merger needs stable row IDs. The same definition drives placement,
// the in-game guide, and the admin preview for this script generation.
export function readLocations(file) {
  const rows = readContentJSON(new URL('../data/world/' + file + '.json', import.meta.url));
  const result = new Map();
  for (const row of rows) {
    const { id, name, map, x, y, z } = row;
    if (typeof id !== 'string' || !/^[a-z][a-z0-9-]{0,62}$/.test(id) || Object.hasOwn(Object.prototype, id)
        || result.has(id) || typeof name !== 'string' || !name.trim()
        || ![map,x,y,z].every(Number.isInteger) || map < 0 || map > 5 || x < 0 || y < 0 || z < -128 || z > 127
        || x >= [7168,7168,2304,2560,1448,1280][map] || y >= [4096,4096,1600,2048,1448,4096][map]) {
      throw new Error('Invalid or duplicate ' + file + ' location ' + id);
    }
    result.set(id, row);
  }
  return result;
}

export function questActors() {
  const people = {};
  for (const [id, row] of readLocations('quest-actors')) {
    const { name, city, kind, body, outfit, questGiver, map, x, y, z } = row;
    if (!Number.isInteger(body) || body < 1 || body > 65535 ||
        (kind !== undefined && !/^[a-zA-Z][a-zA-Z0-9-]*$/.test(kind))) throw Error('Invalid actor ' + id);
    people[id] = { name, city, kind: kind ?? id, body, outfit, questGiver,
      mapHint: { map, x, y, z }, fromCatalogue: true };
  }
  return people;
}

export const actorKey = id => 'quest-actor:' + id;
export const actorId = npc => typeof npc?._worldContentSeed === 'string'
  && npc._worldContentSeed.startsWith('quest-actor:') ? npc._worldContentSeed.slice(12) : null;
