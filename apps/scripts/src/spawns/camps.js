// Random world camps — ServUO `Multis/Camps/`. Each entry registers
// a spawner group that drops a small NPC pack at a fixed location with
// a campfire prop. The camp tag drives a script that decorates the
// area with tents/chests at first spawn (separate item-script
// registers `camp-decoration`).
//
// Maps:
//   0 = Felucca, 1 = Trammel. These groups belong to Trammel.

import { addLandGroup } from './_placement.js';

const RETIRED_CAMPS = {
  'camp-ratman-1': [1, 1650, 1730, 1680, 1760],
  'camp-merchant-1': [1, 2070, 1310, 2090, 1330],
  'camp-pirate-1': [1, 4200, 2900, 4230, 2930],
};

export default function register(api) {
  if (!api.spawner?.add) {
    api.log('spawn/camps: api.spawner.add unavailable');
    return () => {};
  }

  const vendor = (kind) => ({ kind, spawnAs: 'vendor' });
  const camps = [
    // Brigand / bandit camps along Brit-Yew road
    { id: 'camp-brigand-yew',     map: 1, rect: { x1: 980,  y1: 1340, x2: 1010, y2: 1370 }, maxCount: 5, respawnMs: [600_000, 1_200_000], kinds: ['brigand', 'brigand', 'brigand-leader'] },
    { id: 'camp-brigand-britain', map: 1, rect: { x1: 1810, y1: 1480, x2: 1840, y2: 1510 }, maxCount: 5, respawnMs: [600_000, 1_200_000], kinds: ['brigand', 'brigand', 'brigand-leader'] },

    // Healer camps — friendly NPCs
    { id: 'camp-healer-britain', map: 1, rect: { x1: 1490, y1: 1660, x2: 1500, y2: 1670 }, maxCount: 2, respawnMs: [1_800_000, 3_600_000], kinds: [vendor('healer'), vendor('wanderinghealer')] },
    { id: 'camp-healer-vesper',  map: 1, rect: { x1: 2880, y1:  680, x2: 2900, y2:  700 }, maxCount: 2, respawnMs: [1_800_000, 3_600_000], kinds: [vendor('healer'), vendor('wanderinghealer')] },

    // Mage tower camp — small group of mage NPCs around a fire
    { id: 'camp-mage-tower-1', map: 1, rect: { x1: 2840, y1:  830, x2: 2860, y2:  850 }, maxCount: 4, respawnMs: [900_000, 1_800_000], kinds: [vendor('wanderer'), vendor('wanderer'), 'evil-mage'] },

    // Orc camps — Orc + Orc Lord + Orc Mage
    { id: 'camp-orc-yew',     map: 1, rect: { x1: 580,  y1: 1450, x2: 620,  y2: 1490 }, maxCount: 6, respawnMs: [600_000, 1_200_000], kinds: ['orc', 'orc', 'orc-lord', 'orc-mage'] },
    { id: 'camp-orc-shame',   map: 1, rect: { x1: 510,  y1: 1530, x2: 550,  y2: 1570 }, maxCount: 6, respawnMs: [600_000, 1_200_000], kinds: ['orc', 'orc', 'orc-captain'] },

    // Lizardman camps — Lizardman + Shaman
    { id: 'camp-lizardman-1', map: 1, rect: { x1: 1310, y1: 2360, x2: 1340, y2: 2390 }, maxCount: 5, respawnMs: [600_000, 1_200_000], kinds: ['lizardman', 'lizardman', 'lizardman-shaman'] },

    // Ratman camps
    { id: 'camp-ratman-1',    map: 1, rect: { x1: 1740, y1: 1510, x2: 1770, y2: 1540 }, maxCount: 5, respawnMs: [600_000, 1_200_000], kinds: ['ratman', 'ratman', 'ratman-archer'] },

    // Banker / merchant camp (caravans)
    { id: 'camp-merchant-1',  map: 1, rect: { x1: 2070, y1: 1280, x2: 2090, y2: 1300 }, maxCount: 4, respawnMs: [3_600_000, 7_200_000], kinds: [vendor('banker'), vendor('wanderer'), vendor('wanderer')] },

    // Pirate camp (coastal)
    { id: 'camp-pirate-1',    map: 1, rect: { x1: 4380, y1: 3080, x2: 4410, y2: 3110 }, maxCount: 5, respawnMs: [900_000, 1_800_000], kinds: ['pirate', 'pirate-captain'] },
  ];

  for (const c of camps) addLandGroup(api, c, RETIRED_CAMPS[c.id]);
  api.log(`spawn/camps: registered ${camps.length} camp groups`);

  return () => {
    for (const c of camps) api.spawner.remove?.(c.id, { preserveRuntime: true });
  };
}
