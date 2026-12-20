import fs from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import registerData from '../../scripts/src/data.js';
import { studioDefinition } from '../src/admin/item-studio-routes.js';
import * as items from '../src/content/items/index.js';
import { effectiveSkill, effectiveStat } from '../src/combat-formulas.js';
import { World } from '../src/world/world.js';
import * as templates from '../src/world/templates.js';
import { createItem, rehydrateWorldItemDefinitions } from '../src/world/items.js';
import { resolveItemType } from '../src/world/item-types.js';
import { pileWeight } from '../src/world/weight.js';

const definitionId = 'studio.test.tunic';
const point = { map: 1, x: 120, y: 80, z: 0 };

// Exercise the real local path without touching the operator's catalogue.
function load(row) {
  const root = fs.mkdtempSync(join(tmpdir(), 'nodeuo-studio-'));
  try {
    fs.mkdirSync(join(root, 'local/custom'), { recursive: true });
    fs.writeFileSync(join(root, 'local/custom/items.json'), JSON.stringify([row]));
    return registerData({ templates, catalog: { items }, log: vi.fn() }, join(root, 'config'));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

it('loads an Item Studio definition and refreshes the same ID through the production data loader', () => {
  const world = new World();
  const wearer = world.createMobile({ ...point, str: 50, skills: { 26: 40 } });
  wearer.client = { sendSystemMessage: vi.fn() };
  const worn = { ...point, layer: 5, parent: wearer.serial };
  const firstLook = {
    classicAnimationId: 438, paperdollGumpId: 50438,
    paperdollMaleGumpId: 50439, paperdollFemaleGumpId: 60439,
    originalsAnimationItemId: 0x1517, originalsPaperdollItemId: 0x1efd,
  };
  const first = studioDefinition({
    definitionId, name: 'Amber tunic', artId: 0x1517, hue: 37, weight: 2.5,
    equipLayer: 5, slot: 'shirt', ...firstLook,
    itemStudio: {
      statBonuses: { str: 7 }, skillBonuses: [{ skill: 26, value: 3.2 }],
      effects: { onUse: [{ type: 'message', text: 'Amber' }] },
    },
  }, null, false, []);
  const secondLook = {
    classicAnimationId: 439, paperdollGumpId: 50439,
    paperdollMaleGumpId: 50440, paperdollFemaleGumpId: 60440,
    originalsAnimationItemId: 0x1efd, originalsPaperdollItemId: 0x1517,
  };
  const second = studioDefinition({
    name: 'Jade tunic', artId: 0x1efd, hue: 98, weight: 4, ...secondLook,
    itemStudio: {
      statBonuses: { str: -4 }, skillBonuses: [{ skill: 26, value: 8.5 }],
      effects: { onUse: [{ type: 'message', text: 'Jade' }] },
    },
  }, first, false, []);
  let unload = load(first);
  try {
    const original = templates.spawn(world, definitionId, worn);
    expect(resolveItemType(definitionId.toUpperCase())).toMatchObject(first);
    expect(original).toMatchObject({ ...firstLook, name: first.name, itemId: first.artId, hue: 37, equipLayer: 5 });
    expect(pileWeight(original)).toBe(2.5);
    expect(effectiveStat(wearer, 'str')).toBe(57);
    expect(effectiveSkill(wearer, 26)).toBe(43.2);
    expect(templates.useItem(world, original, wearer)).toBe(true);

    unload();
    expect(templates.getTemplate(definitionId)).toBeUndefined();
    expect(items.getItemByDefinition(definitionId)).toBeUndefined();
    expect(resolveItemType(definitionId)).toBeNull();
    expect(effectiveStat(wearer, 'str')).toBe(50);
    unload = load(second);
    rehydrateWorldItemDefinitions(world);
    expect(resolveItemType(definitionId)).toMatchObject(second);
    expect(original).toMatchObject({ ...secondLook, itemId: second.artId });
    expect(effectiveStat(wearer, 'str')).toBe(46);
    expect(effectiveSkill(wearer, 26)).toBe(48.5);
    expect(templates.useItem(world, original, wearer)).toBe(true);

    const newWearer = world.createMobile({ ...point, str: 50, skills: { 26: 40 } });
    const spawned = templates.spawn(world, definitionId, { ...worn, parent: newWearer.serial });
    newWearer.client = { sendSystemMessage: vi.fn() };
    expect(effectiveStat(newWearer, 'str')).toBe(46);
    expect(effectiveSkill(newWearer, 26)).toBe(48.5);
    const direct = createItem(world, { definitionId, ...point });
    for (const item of [spawned, direct]) {
      expect(item).toMatchObject({ ...secondLook, name: second.name, hue: 98, itemId: second.artId, equipLayer: 5 });
      expect(pileWeight(item)).toBe(4);
      expect(item.itemStudio).toBeUndefined();
      expect(templates.useItem(world, item, newWearer)).toBe(true);
    }
    expect(wearer.client.sendSystemMessage.mock.calls).toEqual([['Amber'], ['Jade']]);
    expect(newWearer.client.sendSystemMessage.mock.calls).toEqual([['Jade'], ['Jade']]);
    expect(wearer).toMatchObject({ str: 50, skills: { 26: 40 } });
  } finally {
    unload();
  }
});

it('retains the catalogue entry and clears old visual overrides when the editor removes the custom models', () => {
  const world = new World();
  const original = studioDefinition({
    definitionId, name: 'Cotton tunic', artId: 0x1517, equipLayer: 5, weight: 3,
    classicAnimationId: 438, paperdollGumpId: 50438,
    originalsAnimationItemId: 0x1efd, originalsPaperdollItemId: 0x1efd,
  }, null, false, []);
  const plain = studioDefinition({
    classicAnimationId: null, paperdollGumpId: null,
    originalsAnimationItemId: null, originalsPaperdollItemId: null,
  }, original, false, []);
  let unload = load(original);
  try {
    const existing = createItem(world, { ...point, definitionId });
    expect(existing.classicAnimationId).toBe(438);
    unload();
    unload = load(plain);
    rehydrateWorldItemDefinitions(world);
    expect(existing).toMatchObject({
      classicAnimationId: 0, paperdollGumpId: 0, originalsAnimationItemId: 0, originalsPaperdollItemId: 0,
    });
    expect(createItem(world, { ...point, definitionId })).toMatchObject({
      name: original.name, itemId: original.artId, weight: 3, equipLayer: 5,
    });
    expect(resolveItemType(definitionId)).toMatchObject(plain);
  } finally {
    unload();
  }
});
