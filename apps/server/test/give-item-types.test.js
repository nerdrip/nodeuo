import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import registerGive from '../../scripts/src/commands/admin/give.js';
import registerMultis from '../../scripts/src/systems/servuo-p1-multis.js';
import * as templates from '../src/world/templates.js';
import { resolveItemType } from '../src/world/item-types.js';

describe('ServUO item type authoring boundary', () => {
  it('distinguishes authored IDs starting with a number from raw graphics', () => {
    let give;
    const giveItem = vi.fn((mob,data) => ({...data}));
    const template = { definitionId: '3-wishes', artId: 0x1517, label: 'Wishes', hue: 123 };
    registerGive({
      commands: { register: command => { give=command.run; } },
      game: { mobile: { giveItem } },
      templates: { get: () => template },
    });
    const ctx = { sender: {serial:1}, state: {sendSystemMessage:vi.fn()} };
    for (const id of ['3-wishes','0x1517','5400']) give({...ctx,args:[id]});
    expect(giveItem.mock.calls[0][1]).toMatchObject({definitionId:'3-wishes', itemId:0x1517, hue:123});
    expect(giveItem.mock.calls[1][1]).not.toHaveProperty('definitionId');
    expect(giveItem.mock.calls[2][1].itemId).toBe(5400);
  });
  it('keeps canonical classes, inventory deeds and their placed structures distinct', () => {
    const rows = JSON.parse(readFileSync(new URL('../../scripts/src/data/config/items.json', import.meta.url)));
    let give;
    const giveItem = vi.fn((_mobile, data) => ({...data}));
    const sendSystemMessage = vi.fn();
    const run = name => give({ args: [name], sender: { serial: 1 }, state: { sendSystemMessage } });
    templates._resetTemplatesForTest();
    rows.forEach(templates.registerTemplate);
    const unload = registerMultis({ templates });
    try {
      registerGive({
        commands: { register: command => { give = command.run; } },
        game: { mobile: { giveItem } },
        templates: { get: templates.getTemplate },
        itemTypes: { resolve: resolveItemType },
      });
      const expected = [
        ['EnhancedBandage','enhanced-bandage'], ['FirstAidBelt','first-aid-belt'],
        ['KhaldunFirstAidBelt','khaldun-first-aid-belt'], ['FountainOfLife','fountain-of-life'],
        ['DungeonHitchingPost','dungeon-hitching-post'],
      ];
      for (const [cls, id] of expected) {
        const row = rows.find(row=>row.definitionId===id);
        expect(templates.getTemplate(cls.toLowerCase())).toBe(templates.getTemplate(id));
        expect(resolveItemType(cls, {templateLookup:templates.getTemplate}).definitionId).toBe(cls);
        expect(resolveItemType(id, {templateLookup:templates.getTemplate}).definitionId).toBe(id);
        run(cls);
        expect(giveItem.mock.calls.at(-1)[1]).toMatchObject({definitionId:id,itemId:row.artId,script:row.script});
      }
      expect(templates.getTemplate('ICommodity')).toBeUndefined();
      expect(templates.getTemplate('FountainOfLifeDeed')).toBeUndefined();
      run('FountainOfLifeDeed');
      expect(giveItem.mock.calls.at(-1)[1]).toMatchObject({definitionId:'FountainOfLifeDeed',itemId:0x14F0});
      run('SmallBoatDeed');
      expect(giveItem.mock.calls.at(-1)[1]).toMatchObject({definitionId:'small-boat-deed',itemId:0x14F2});
      run('StoneWorkshopDeed');
      expect(giveItem.mock.calls.at(-1)[1]).toMatchObject({definitionId:'stone-workshop-deed',itemId:0x14F0,_deedMulti:0xA0});
      for (const cls of ['SmallBoat','SmallDockedBoat','SmallShop','GothicRoseCastle']) {
        expect(templates.getTemplate(cls)).toBeUndefined();
      }
      giveItem.mockClear();
      run('SmallBoat');
      expect(sendSystemMessage).toHaveBeenLastCalledWith(expect.stringContaining('deed'));
      run('PaintedCavesTele');
      expect(sendSystemMessage).toHaveBeenLastCalledWith(expect.stringContaining('hidden world marker'));
      run('Fists');
      run('0x10000');
      expect(giveItem).not.toHaveBeenCalled();
    } finally {
      unload();
      templates._resetTemplatesForTest();
    }
  });

  it('creates inherited ServUO definitions by stable class id', () => {
    const registered = new Map();
    const giveItem = vi.fn((_mobile, data) => ({ serial: 0x40000001, ...data }));
    const api = {
      commands: {
        register: (command) => registered.set(command.name, command),
        unregister: (name) => registered.delete(name),
      },
      game: { mobile: { giveItem } },
      templates: { get: () => null },
      itemTypes: {
        resolve: (name) => name === 'AloronsBustier' ? {
          definitionId: name, artId: 0x7823, itemId: 0x7823,
          name: "Aloron's Armor", hue: 0, servuoClass: name,
        } : null,
      },
    };
    registerGive(api);
    const sendSystemMessage = vi.fn();
    registered.get('give').run({
      args: ['AloronsBustier'], sender: { serial: 1 }, state: { sendSystemMessage },
    });

    expect(giveItem).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      definitionId: 'AloronsBustier', itemId: 0x7823, servuoClass: 'AloronsBustier',
    }), expect.objectContaining({ randomGrid: true }));
    expect(sendSystemMessage).toHaveBeenCalledWith(expect.stringContaining("Aloron's Armor"));
  });
});
