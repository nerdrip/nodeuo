import { afterEach, describe, expect, it, vi } from 'vitest';
import registerClothing from '../../scripts/src/items/definitions/clothing.js';
import registerConsumables from '../../scripts/src/items/definitions/consumables.js';
import {
  allItemDefinitions, getItemByDefinition, getItemByTag, itemVariants, registerItem, unregisterItem,
} from '../src/content/items/index.js';
import { World } from '../src/world/world.js';
import { createItem } from '../src/world/items.js';
import { useItem } from '../src/world/templates.js';

const owned = [];
function add(row) {
  const registration = registerItem(row);
  owned.push(registration);
  return registration;
}
function dispose(row) { return unregisterItem(row.definitionId, row); }
afterEach(() => {
  while (owned.length) dispose(owned.pop());
});

function native(register, name) {
  let registration;
  register({ catalog: { items: { registerItem(row) {
    if (row.name === name) registration = add(row);
  } } } });
  expect(registration).toBeDefined();
  return registration;
}

describe('Item Studio catalogue priority', () => {
  const definitionId = 'robe@1f03';
  const robe = { studioDefinition: true, definitionId, name: 'Sage robe', artId: 0x1f04, tagId: 'sage-robe' };
  it('keeps an edited robe visible when the clothing script loads later and restores the script on removal', () => {
    const edited = add(robe);
    const scripted = native(registerClothing, 'Robe');
    expect(scripted.definitionId).toBe(definitionId);
    expect(edited).not.toBe(scripted);
    expect(getItemByDefinition(definitionId)).toBe(edited);
    expect(getItemByTag('sage-robe')).toBe(edited);
    expect(itemVariants(0x1f03)).not.toContain(scripted);
    expect(itemVariants(0x1f04)).toContain(edited);
    expect(allItemDefinitions().filter(row => row.definitionId === definitionId)).toEqual([edited]);
    expect(dispose(edited)).toBe(true);
    expect(dispose(edited)).toBe(false);
    expect(getItemByDefinition(definitionId)).toBe(scripted);
    expect(getItemByTag('sage-robe')).toBeUndefined();
    expect(itemVariants(0x1f03)).toContain(scripted);
    expect(itemVariants(0x1f04)).not.toContain(edited);
    expect(dispose(scripted)).toBe(true);
    expect(getItemByDefinition(definitionId)).toBeUndefined();
  });

  it.each([true, false])('keeps the native potion effect in both load orders (studio first %s)', studioFirst => {
    const edit = () => add({
      studioDefinition: true, definitionId: 'refresh-potion@f0b', artId: 0x0f07, name: 'Restoring tonic',
    });
    const first = studioFirst ? edit() : null;
    const scripted = native(registerConsumables, 'Refresh Potion');
    const edited = first ?? edit();
    expect(edited.effect).toBe(scripted.effect);
    const world = new World();
    const tonic = createItem(world, { definitionId: edited.definitionId, x: 1, y: 1, z: 0 });
    expect(tonic).toMatchObject({ name: edited.name, itemId: edited.artId });
    const user = { stam: 10, stamMax: 65 };
    expect(useItem(world, tonic, user)).toBe(true);
    expect(user.stam).toBe(65);
    expect(dispose(scripted)).toBe(true);
    expect(getItemByDefinition(edited.definitionId)).toBe(edited);
    expect(edited.effect).toBeUndefined();
    expect(dispose(edited)).toBe(true);
    expect(getItemByDefinition(edited.definitionId)).toBeUndefined();
  });

  it('ignores stale disposers across reloads, replaces native hooks and restores only the latest tags', () => {
    const firstScript = add({ definitionId, artId: 0x1f03, tagId: 'old-script', onUse: vi.fn(), effect: vi.fn() });
    const firstEdit = add(robe);
    const secondEdit = add({ ...robe, tagId: 'fresh-edit' });
    expect(secondEdit.onUse).toBe(firstScript.onUse);
    const secondScript = add({ definitionId, artId: 0x1f03, tagId: 'fresh-script', onUse: vi.fn() });
    expect(dispose(firstScript)).toBe(false);
    expect(dispose(firstEdit)).toBe(false);
    expect(getItemByTag('old-script')).toBeUndefined();
    expect(getItemByTag('sage-robe')).toBeUndefined();
    expect(getItemByTag('fresh-edit')).toBe(secondEdit);
    expect(secondEdit.onUse).toBe(secondScript.onUse);
    expect(secondEdit.effect).toBeUndefined();
    expect(dispose(secondEdit)).toBe(true);
    expect(getItemByTag('fresh-edit')).toBeUndefined();
    expect(getItemByTag('fresh-script')).toBe(secondScript);
    expect(getItemByDefinition(definitionId)).toBe(secondScript);
    expect(dispose(secondScript)).toBe(true);
    const plain = native(registerClothing, 'Robe');
    expect(getItemByDefinition(definitionId)).toBe(plain);
    expect(getItemByTag('fresh-script')).toBeUndefined();
  });

  it('does not steal a tag reused by another definition while the script was hidden', () => {
    const plain = add({ definitionId, artId: 0x1f03, tagId: 'shared-tag' });
    const edited = add(robe);
    const newer = add({ definitionId: 'new-robe', artId: 0x1f03, tagId: 'shared-tag' });
    dispose(edited);
    expect(getItemByDefinition(definitionId)).toBe(plain);
    expect(getItemByTag('shared-tag')).toBe(newer);
    dispose(plain);
    expect(getItemByTag('shared-tag')).toBe(newer);
  });
});
