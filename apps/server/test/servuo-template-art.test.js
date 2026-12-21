import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { World } from '../src/world/world.js';
import { resolveItemType } from '../src/world/item-types.js';
import { registerTemplate, spawn, unregisterTemplate } from '../src/world/templates.js';
import { beverageArtId } from '../../scripts/src/_beverage-art.js';

const templates = JSON.parse(readFileSync(new URL('../../scripts/src/data/config/items.json', import.meta.url), 'utf8'));

function checkSpawns(art) {
  const world = new World();
  for (const [definitionId, itemId] of Object.entries(art)) {
    const row = templates.find(t => t.definitionId === definitionId);
    registerTemplate(row);
    try {
      const item = spawn(world, definitionId, {x: 100, y: 200, z: 0, map: 0});
      expect(item, definitionId).toMatchObject({definitionId, itemId});
      if (row.script) expect(item.script).toBe(row.script);
      if (row.gumpId) expect(item.gumpId).toBe(row.gumpId);
    } finally {
      unregisterTemplate(definitionId);
    }
  }
}

it('spawns native resources and containers with the same graphics as their ServUO types', () => {
  const types = {
    'raw-ribs':'RawRibs', ruby:'Ruby', sapphire:'Sapphire', emerald:'Emerald', diamond:'Diamond',
    'dragon-scale':'RedScales', 'wooden-chest':'WoodenChest', 'metal-chest':'MetalChest', barrel:'Barrel',
    'ankh-west':'AnkhWest', 'paroxysmus-iron-gate':'ParoxysmusIronGate', 'prism-of-light-pillar':'PrismOfLightPillar',
  };
  checkSpawns(Object.fromEntries(Object.entries(types).map(([id,name]) => [id,resolveItemType(name).artId])));
});

it('uses the placed decoration or inventory sprite for templates with selectable art', () => {
  // HangingSkeletonDeed offers 0x1A03 first. The parameterless C# constructor
  // uses a banner, which is not one of the skeletons offered at placement.
  checkSpawns({
    scroll:0x1F2D, wine:beverageArtId('BeverageBottle','Wine',1), coral:0x3AF9,
    banner:0x15AE, 'craftable-house-item':464, 'decorative-shield':0x156C, guildstone:0xED6,
    'hanging-skeleton':0x1A03, 'holiday-potted-plant':0x11C8, 'reward-brazier':0x19AA, 'reward-potted-cactus':0x1E0F,
  });
});
