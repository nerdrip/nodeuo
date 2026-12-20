import { describe, expect, it, vi } from 'vitest';
import registerGive from '../../scripts/src/commands/admin/give.js';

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
