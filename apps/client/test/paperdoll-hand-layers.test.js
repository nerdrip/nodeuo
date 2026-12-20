import { describe, expect, it, vi } from 'vitest';
import { Texture } from 'pixi.js';
import { assets } from '../src/assets/asset-manager.js';
import { equipmentPaperdollGump } from '../src/assets/equipment-art.js';
import { LAYER_ARMS, LAYER_CLOAK, LAYER_HAIR, LAYER_PANTS, LAYER_ROBE, LAYER_SHIRT, LAYER_SHOES, LAYER_TORSO,
  paperdollLayerOrder } from '../src/shared/layers.js';
import { isLayerCovered } from '../src/ui/gumps/paperdoll-gump.js';
import { hidesPaperdollMainHand } from '../src/ui/gumps/paperdoll-hand-layers.js';

const item = itemId => ({ itemId });
const sword = item(0x0f5e);
const shield = item(0x1b7b);
const staff = item(0x13f8);
const statics = {
  0x1b7b: { layer: 2, animId: 576, flags: 0x00404002 },
  0x13f8: { layer: 2, animId: 628, flags: 0x00404002 },
  0xb1df: { layer: 2, animId: 582, flags: 0x00444002 },
};

describe('paperdoll hand coverage', () => {
  it('draws a sword alongside native shields and shield variants', () => {
    expect(hidesPaperdollMainHand(sword, shield, statics)).toBe(false);
    expect(hidesPaperdollMainHand(sword, item(0xb1df), statics)).toBe(false);
  });

  it('keeps the two-handed weapon precedence and the spellbook exception', () => {
    expect(hidesPaperdollMainHand(sword, staff, statics)).toBe(true);
    expect(hidesPaperdollMainHand(sword, staff, undefined)).toBe(true);
    expect(hidesPaperdollMainHand(item(0x0efa), staff, statics)).toBe(false);
    expect(hidesPaperdollMainHand(sword, null, statics)).toBe(false);
  });
});

describe('Classic paperdoll composition', () => {
  it('keeps definition-specific wear tracks out of the shared art cache and separates the two modes', () => {
    const manager = new assets.constructor();
    manager.graphicsVersion = 'classic';
    manager.tiledata = { statics: { 1: { animId: 611 }, 5399: { animId: 434 } } };
    manager.mobilesAtlas = { equipConv: { 606: { 1234: { animBody: 1235, hue: 17 } } } };
    manager.gumpAtlas = { tiles: { 60434: {} } };
    const eq = { itemId: 1, originalsPaperdollItemId: 5399, paperdollFemaleGumpId: 60077 };
    expect(manager.resolveEquipAnim(606, 1, 0).animBody).toBe(611);
    expect(manager.resolveEquipAnim(606, 1, 0, 1234)).toEqual({ animBody: 1235, hue: 17 });
    expect(manager.resolveEquipAnim(606, 1, 5, 1234).hue).toBe(5);
    expect(manager.resolveEquipAnim(606, 1, 0).animBody).toBe(611);
    expect(equipmentPaperdollGump(manager, 401, eq)).toBe(60077);
    expect(equipmentPaperdollGump(manager, 401, { ...eq, paperdollFemaleGumpId: 0, paperdollGumpId: 50077 })).toBe(50077);
    manager.graphicsVersion = 'originals';
    expect(manager.resolveEquipAnim(606, 1, 0, 1234).animBody).toBe(611);
    expect(equipmentPaperdollGump(manager, 401, eq)).toBe(60434);
  });

  it('uses the equipment animation IDs for worn armor and quiver ordering', () => {
    const graphics = { [LAYER_ARMS]: 0x210, [LAYER_TORSO]: 0x399, [LAYER_PANTS]: 0x200, [LAYER_CLOAK]: 0x380 };
    const order = paperdollLayerOrder(layer => graphics[layer] ?? 0, true);
    expect(order.indexOf(LAYER_ARMS)).toBeGreaterThan(order.indexOf(LAYER_TORSO));
    expect(order.indexOf(LAYER_TORSO)).toBeGreaterThan(order.indexOf(LAYER_SHIRT));
    expect(order.indexOf(LAYER_PANTS)).toBeGreaterThan(order.indexOf(LAYER_SHOES));
    expect(order.indexOf(LAYER_CLOAK)).toBeGreaterThan(order.indexOf(LAYER_ROBE));

    delete graphics[LAYER_ARMS];
    const alternative = paperdollLayerOrder(layer => graphics[layer] ?? 0, true);
    expect(alternative.indexOf(LAYER_TORSO)).toBeLessThan(alternative.indexOf(LAYER_SHIRT));
  });

  it('selects the converted equipment bank and tries its alternate gump when the preferred bank is absent', () => {
    const itemId = 12229;
    const manager = {
      tiledata: { statics: { [itemId]: { animId: 978 } } },
      mobilesAtlas: { equipConv: { 606: { 978: { gump: 997 } } } },
      gumpAtlas: { tiles: { 50997: {}, 60978: {} } },
      equipmentConversion: () => undefined,
    };
    expect(equipmentPaperdollGump(manager, 606, itemId)).toBe(50997);
    expect(equipmentPaperdollGump(manager, 400, itemId)).toBe(60978);
    expect(equipmentPaperdollGump(manager, 606, { itemId, paperdollGumpId: 50001 })).toBe(50001);
  });

  it('uses animation IDs for occlusion and respects raw open robe graphics and gargoyle hoods', () => {
    const statics = { 0x5000: { animId: 0x513 }, 0xa2cb: { animId: 0x5e2 } };
    const mob = { body: 400, equipment: new Map([[LAYER_PANTS, item(0x5000)], [LAYER_ROBE, item(0xa2cb)]]) };
    expect(isLayerCovered(mob, LAYER_SHOES, statics)).toBe(true);
    expect(isLayerCovered(mob, LAYER_ARMS, statics)).toBe(false);
    mob.equipment.set(LAYER_ROBE, item(0x7816));
    expect(isLayerCovered(mob, LAYER_HAIR, statics)).toBe(true);
    expect(isLayerCovered({ ...mob, body: 0x02b7 }, LAYER_HAIR, statics)).toBe(false);
  });

  it('keeps canonical fallback separate from generated flat artwork and gives shard art precedence', async () => {
    const manager = new assets.constructor();
    const id = 50978;
    const generated = new Texture({ source: Texture.WHITE.source });
    const custom = new Texture({ source: Texture.WHITE.source });
    manager.gumpAtlas = { tiles: { [id]: { page: 0, u: 0, v: 0, w: 1, h: 1 } } };
    manager._assetOverrides.gump.set(id, { gfxV2: true });
    manager._gumpTextures.set(id, generated);
    const load = vi.spyOn(manager, '_loadAtlasPage').mockResolvedValue(Texture.WHITE);
    const native = await manager.gumpTexture(id, { classic: true });
    expect(native).not.toBe(generated);
    expect(await manager.gumpTexture(id, { classic: true })).toBe(native);
    expect(await manager.gumpTexture(id)).toBe(generated);
    expect(load).toHaveBeenCalledExactlyOnceWith('gump', 0);

    manager._assetOverrides.gump.set(id, { file: 'custom/shard.png' });
    manager._gumpTextures.set(id, custom);
    expect(await manager.gumpTexture(id, { classic: true })).toBe(custom);
    for (const texture of [native, generated, custom]) texture.destroy(false);
  });
});
