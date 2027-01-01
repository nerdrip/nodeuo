// Standalone spawn sources for quest targets without a matching XML group.
// Coordinates follow the local facet files and the surrounding XML spawns.
// Charybdis fights at the tide line, as walking AI cannot enter deep water.
import { registerWorldContentSeed } from '../_world-content.js';

export const QUEST_ENCOUNTERS = [
  { kind: 'restless-corpse', map: 3, x: 2186, y: 1236, z: -90, radius: 9, count: 5, area: 'Umbra / Corrupted Forest' },
  { kind: 'stitched-monstrosity', map: 5, x: 853, y: 3612, z: -43, radius: 5, count: 1, area: 'Royal City / southern flats' },
  { kind: 'ethereal-warrior', map: 2, x: 2160, y: 1220, z: -60, radius: 6, count: 1, area: 'Twisted Weald' },
  { kind: 'lizard-hatchling', map: 1, x: 1772, y: 2918, z: 0, radius: 12, count: 8, area: 'Trinsic / western swamp' },
  { kind: 'pirate-spectre', map: 1, x: 3066, y: 744, z: 0, radius: 8, count: 4, area: 'Vesper / eastern beach' },
  { kind: 'charybdis', map: 1, x: 3236, y: 705, z: 1, radius: 4, count: 1, area: 'Vesper / tidal flats' },
  { kind: 'phantasm', map: 0, x: 5491, y: 1370, z: 0, radius: 7, count: 5, area: 'Khaldun' },
  { kind: 'bedlam-inmate', map: 3, x: 99, y: 1651, z: 0, radius: 9, count: 6, area: 'Bedlam / courtyard' },
  { kind: 'warden-of-bedlam', map: 3, x: 116, y: 1675, z: 0, radius: 4, count: 1, area: 'Bedlam / asylum' },
  { kind: 'royal-wraith', map: 5, x: 35, y: 159, z: 0, radius: 6, count: 6, area: 'Tomb of Kings / south' },
  { kind: 'boura-king', map: 5, x: 35, y: 99, z: -5, radius: 5, count: 1, area: 'Tomb of Kings / north' },
  { kind: 'experimental-construct', map: 5, x: 1145, y: 995, z: -43, radius: 7, count: 5, area: 'Underworld / laboratory' },
  { kind: 'maze-warden', map: 5, x: 1173, y: 860, z: 0, radius: 4, count: 1, area: 'Underworld / maze' },
  { kind: 'navrey-spiderling', map: 5, x: 1053, y: 864, z: -23, radius: 7, count: 7, area: 'Underworld / Navrey\'s Lair' },
  { kind: 'marauder-scout', map: 5, x: 981, y: 3466, z: -43, radius: 10, count: 5, area: 'Ter Mur / mine approach' },
  { kind: 'marauder', map: 5, x: 1006, y: 3448, z: -43, radius: 8, count: 8, area: 'Ter Mur / mining camp' },
  { kind: 'marauder-warlord', map: 5, x: 1028, y: 3415, z: -43, radius: 5, count: 1, area: 'Ter Mur / mine entrance' },
  { kind: 'corrupted-creature', map: 1, x: 6489, y: 897, z: 0, radius: 7, count: 4, area: 'Blighted Grove' },
  { kind: 'wandering-shade', map: 1, x: 5418, y: 1876, z: 0, radius: 5, count: 1, area: 'Covetous' },
  { kind: 'corrupted-root', map: 1, x: 810, y: 864, z: 0, radius: 8, count: 5, area: 'Yew / eastern forest' },
  { kind: 'vernix-the-defiler', map: 1, x: 921, y: 712, z: 0, radius: 6, count: 1, area: 'Yew Crypt' },
  { kind: 'ratman-chief', map: 1, x: 6170, y: 91, z: 0, radius: 6, count: 1, area: 'Sanctuary' },
  { kind: 'arena-dummy', map: 1, x: 2944, y: 3405, z: 1, radius: 4, count: 3, area: 'Serpent\'s Hold / west training ground' },
  { kind: 'eodon-tribesman', map: 5, x: 321, y: 1874, z: 0, radius: 11, count: 10, area: 'Eodon / Kurak lands' },
  { kind: 'eodon-warlord', map: 5, x: 362, y: 1848, z: 0, radius: 6, count: 1, area: 'Eodon / Kurak camp' },
  { kind: 'rogue', map: 1, x: 2696, y: 738, z: 0, radius: 9, count: 5, area: 'Vesper / west road' },
  { kind: 'renowned-forest-creature', map: 1, x: 747, y: 765, z: 0, radius: 6, count: 1, area: 'Yew / northern forest' },
  { kind: 'renowned-mountain-creature', map: 1, x: 980, y: 810, z: 0, radius: 6, count: 1, area: 'Yew / mountain pass' },
  { kind: 'renowned-dungeon-dweller', map: 1, x: 5425, y: 1992, z: 0, radius: 6, count: 1, area: 'Covetous / lower halls' },
];

const groupId = kind => 'quest-encounter:' + kind;

export default function register(api) {
  const { spawner, monsters } = api;
  if (!spawner?.add || !monsters?.get) return () => {};

  function apply({ facets } = {}) {
    const allowed = facets ? new Set(facets) : null;
    let added = 0, failed = 0;
    for (const { kind, map, x, y, z, radius, count } of QUEST_ENCOUNTERS) {
      if (allowed && !allowed.has(map)) continue;
      const id = groupId(kind);
      if (spawner.groups.has(id)) continue;
      const template = monsters.get(kind);
      if (!template || template.definitionId !== kind) {
        api.log?.('Missing quest monster ' + kind);
        failed++;
        continue;
      }
      spawner.add({
        id, map, maxCount: count, fixedCount: true, walkable: true,
        rect: { x1: x-radius, y1: y-radius, x2: x+radius, y2: y+radius },
        kinds: [{ kind, z, displayName: template.name }],
        proximityRange: 32, homeRange: Math.min(radius, 6),
        roaming: kind === 'arena-dummy' ? 'stationary' : 'home',
        // The normal server tick fills one slot at a time near online players.
        // Waking a sector cannot reset the cooldown of a slain named enemy.
        respawnMs: [10_000, 20_000],
        recoveryMs: count === 1 ? (template.boss ? 300_000 : 90_000) : 0,
      });
      added++;
    }
    return { added, failed };
  }

  function remove({ facets } = {}) {
    const allowed = facets ? new Set(facets) : null;
    let removed = 0;
    for (const { kind, map } of QUEST_ENCOUNTERS) {
      if (allowed && !allowed.has(map)) continue;
      const id = groupId(kind);
      if (!spawner.groups.has(id)) continue;
      spawner.remove(id, { despawn: true });
      removed++;
    }
    return { removed };
  }

  const preview = () => {
    const counts = Array(6).fill(0);
    for (const row of QUEST_ENCOUNTERS) counts[row.map]++;
    return { counts };
  };
  const unseed = registerWorldContentSeed(api, 'quest-encounters', { apply, remove, preview });
  const locations = new Map(QUEST_ENCOUNTERS.map(row => [row.kind, row]));
  api.systems.questEncounters = locations;
  // Rebuild runtime controllers only on an initialized shard. Spawner.add
  // adopts restored serials before allowing new creatures to be produced.
  // A partial XML import says nothing about selected quest encounters.
  // Their groups are dormant until a full population opens the spawn gate.
  if (api.world?._createWorldDone) apply();
  return () => {
    unseed();
    if (api.systems.questEncounters === locations) delete api.systems.questEncounters;
    for (const { kind } of QUEST_ENCOUNTERS) {
      spawner.remove(groupId(kind), { preserveRuntime: true });
    }
  };
}
