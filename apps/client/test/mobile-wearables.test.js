// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Container, Texture } from 'pixi.js';
import { assets } from '../src/assets/asset-manager.js';
import { equipmentPaperdollGump } from '../src/assets/equipment-art.js';
import { MobileRenderer } from '../src/renderer/mobile-renderer.js';
import { isLayerCovered, worldLayerOrder } from '../src/renderer/mobile-layer-order.js';
import { world } from '../src/world/world.js';

describe('wearable art lookup', () => {
  it('keeps retired shirts, robes and ninja pants separate from later creature and Gargoyle banks', () => {
    const manager = new assets.constructor();
    manager.configureMobileAtlas({ animationLayout: 2, mobTypes: {
      733: { type: 'MONSTER', flags: 65536 }, 732: { type: 'MONSTER', flags: 65536 },
      693: { type: 'EQUIPMENT', flags: 65536 }, 713: { type: 'MONSTER', flags: 65536 },
      468: { type: 'EQUIPMENT' }, 605: { type: 'HUMAN', flags: 0x20000 },
    }, aliases: { 759: { trueBody: 468 } } });
    manager.graphicsVersion = 'classic';
    manager.tiledata = { statics: {
      0x265f: { animId: 733 }, 0x25ef: { animId: 732 }, 0x2652: { animId: 693 },
      0x090a: { animId: 693 }, 0x26a1: { animId: 713 }, 0x26ad: { animId: 759 }, 0x256a: { animId: 605 },
    } };
    manager.gumpAtlas = { tiles: { 50468: {}, 50434: {}, 60423: {}, 60693: {} } };
    expect(manager.resolveEquipAnim(400, 0x265f).animBody).toBe(434);
    expect(manager.resolveEquipAnim(400, 0x25ef).animBody).toBe(469);
    expect(manager.resolveEquipAnim(400, 0x2652).animBody).toBe(423);
    expect(manager.resolveEquipAnim(666, 0x090a).animBody).toBe(693);
    expect(manager.resolveEquipAnim(400, 0x256a).animBody).toBe(576);
    expect(equipmentPaperdollGump(manager, 401, 0x2652)).toBe(60423);
    expect(equipmentPaperdollGump(manager, 400, 0x26ad)).toBe(50468);
    expect(manager.resolveEquipAnim(400, 0x26a1).animBody).toBe(411);
    manager.graphicsVersion = 'originals';
    manager._originalEquipmentAnimations = new Map([[713, { items: [0x26a1] }]]);
    expect(manager.resolveEquipAnim(400, 0x26a1).animBody).toBe(713);
  });

  it('uses the TileData animation key and leaves fitted Originals tracks intact', () => {
    const manager = new assets.constructor();
    manager.mobilesAtlas = {
      equipConv: {
        401: {
          423: { animBody: 842, gump: 423, hue: 8 },
          866: { animBody: 867, gump: 60867, hue: 0 },
        },
      },
    };
    manager.tiledata = {
      statics: {
        10129: { animId: 423 },
        866: { animId: 469 },
        969: { animId: 0 },
      },
    };
    manager.graphicsVersion = 'classic';
    expect(manager.resolveEquipAnim(401, 10129)).toEqual({ animBody: 842, hue: 8 });
    expect(manager.resolveEquipAnim(401, 10129, 65)).toEqual({ animBody: 842, hue: 65 });
    expect(manager.resolveEquipAnim(400, 10129).animBody).toBe(423);
    expect(manager.resolveEquipAnim(401, 866).animBody).toBe(469);
    expect(manager.resolveEquipAnim(401, 969).animBody).toBe(0);
    manager.graphicsVersion = 'originals';
    expect(manager.resolveEquipAnim(401, 10129, 65).animBody).toBe(423);
    manager.graphicsVersion = 'classic';
    manager.configureMobileAtlas({ equipConv: { 401: { 423: { animBody: 501, hue: 0 } } } });
    expect(manager.resolveEquipAnim(401, 10129, 65).animBody).toBe(501);
    manager.tiledata.statics[10129].animId = 469;
    manager.applyAssetOverrides({ schemaVersion: 2, static: {} });
    expect(manager.resolveEquipAnim(401, 10129, 65).animBody).toBe(469);
  });

  it('handles dedicated Gargoyle robes, explicitly invisible layers and female paperdoll plates', () => {
    const manager = new assets.constructor();
    manager.graphicsVersion = 'classic';
    manager.mobilesAtlas = {
      bodies: { 342: {} },
      equipConv: {
        667: {
          865: { animBody: 65535, gump: 60885, hue: 0 },
        },
      },
    };
    manager.tiledata = { statics: { 0x1f03: { animId: 469 }, 0x2650: { animId: 865 } } };
    manager.gumpAtlas = { tiles: { 50885: {}, 60885: {} } };
    expect(manager.resolveEquipAnim(667, 0x1f03).animBody).toBe(342);
    expect(manager.resolveEquipAnim(400, 0x1f03).animBody).toBe(469);
    expect(manager.resolveEquipAnim(667, 0x2650).animBody).toBe(0);
    expect(equipmentPaperdollGump(manager, 667, 0x2650)).toBe(60885);
  });

  it('honours the same individual clothing order as the paperdoll', () => {
    const gear = new Map([[13, { itemId: 0x1234 }]]);
    const order = (body) => worldLayerOrder(3, body, gear, { 0x1234: { animId: 0x399 } });
    expect(order(401).indexOf(13)).toBeLessThan(order(401).indexOf(5));
    expect(order(400).indexOf(13)).toBeGreaterThan(order(400).indexOf(5));
    expect(order(401)).toHaveLength(23);
    expect(order(401)).not.toContain(21);
  });

  it('uses the visual track for occlusion on the map independently of paperdoll coverage', () => {
    const mob = { body: 400, equipment: new Map([[4, { itemId: 1, classicAnimationId: 0x513,
      originalsAnimationItemId: 2 }]]) };
    const mask = version => isLayerCovered(mob, 3, { 2: { animId: 0x514 } }, -1, false, version);
    expect(mask('classic')).toBe(true);
    expect(mask('originals')).toBe(true);
    expect(mask()).toBe(false);
    mob.equipment.get(4).classicAnimationId = 0;
    expect(mask('classic')).toBe(false);
  });

  it('occludes the fitted spellbook behind a cape on both sides of the rear three-quarter view', () => {
    const gear = new Map([[1, { itemId: 0x0efa }], [20, { itemId: 0x1515 }]]);
    const behind = (direction, fitted) => {
      const order = worldLayerOrder(direction, 605, gear, {}, fitted, 'originals');
      expect(new Set(order).size).toBe(23);
      return order.indexOf(1) < order.indexOf(20);
    };
    expect(behind(0, true)).toBe(true);
    expect(behind(6, true)).toBe(true);
    expect(behind(6, false)).toBe(false);
    expect(behind(7, false)).toBe(false);
    expect(behind(3, true)).toBe(false);
    expect(behind(5, true)).toBe(false);
    gear.get(1).itemId = 0x0f61;
    expect(behind(6, true)).toBe(false);
  });

  it('draws the Watch handle under the fingers and the far blade behind the shield in profile', () => {
    const kit = new Map([[1, 0x0f61], [2, 0x1b76], [7, 0x1414], [19, 0x1410]]
      .map(([layer, itemId]) => [layer, { itemId }]));
    for (let d = 0; d < 8; d++) {
      const order = worldLayerOrder(d, 400, kit, { 0x1410: { animId: 528 } }, true);
      expect(new Set(order).size).toBe(23);
      const held = order.filter(layer => [1, 2, 7, 19].includes(layer));
      if (d === 1 || d === 5) expect(held).toEqual([1, 2, 19, 7]);
      else if (d >= 2 && d <= 4) expect(held).toEqual([19, 1, 7, 2]);
      else expect(held).toEqual([2, 19, 1, 7]);
      const classic = worldLayerOrder(d, 400, kit, {}, false);
      expect(classic.indexOf(1)).toBeGreaterThan(classic.indexOf(7));
    }
    kit.get(1).itemId = 0x0efa;
    const unrelated = worldLayerOrder(5, 400, kit, {}, true);
    expect(unrelated.indexOf(1)).toBeGreaterThan(unrelated.indexOf(7));
  });

  it.each([0x2d1e, 0x26c3, 0x1b7a])('hides the forward grip of elf kit %i behind the vest only from the rear', offhand => {
    const gear = new Map([[2, { itemId: offhand }], [7, { itemId: 0x2fc6 }],
      [19, { itemId: 0x2fc8 }], [13, { itemId: 0x2fc5 }]]);
    const sword = offhand === 0x1b7a;
    if (sword) gear.set(1, { itemId: 0x2d22 });
    const statics = { 0x2fc8: { animId: 989 }, 0x2fc5: { animId: 978 } };
    for (let d = 0; d < 8; d++) {
      const order = worldLayerOrder(d, 605, gear, statics, true);
      expect(new Set(order).size).toBe(23);
      expect(order.indexOf(19)).toBeLessThan(order.indexOf(7));
      expect(order.indexOf(7) < order.indexOf(13)).toBe([0, 6, 7].includes(d));
      if (sword) {
        expect(order.indexOf(1)).toBeLessThan(order.indexOf(7));
        if ([1, 5].includes(d)) expect(order.indexOf(1)).toBeLessThan(order.indexOf(2));
      }
      const classic = worldLayerOrder(d, 605, gear, statics, false);
      expect(classic.indexOf(7)).toBeGreaterThan(classic.indexOf(13));
    }
  });

  it('shows the watch boots below fitted greaves without bypassing other covers', () => {
    const equipment = new Map([[3, { itemId: 0x170b }], [4, { itemId: 0x1411 }]]);
    const covered = fitted => isLayerCovered({ body: 400, equipment }, 3, {}, -1, fitted);
    expect(covered(false)).toBe(true);
    expect(covered(true)).toBe(false);
    equipment.set(24, { itemId: 0x1234 });
    expect(covered(true)).toBe(true);
    equipment.delete(24);
    equipment.get(3).itemId = 0x170f;
    expect(covered(true)).toBe(true);
  });

  it.each([[400, 0x1b76, 0x1410, 528], [606, 0x1b7a, 0x2fc8, 989]])(
    'keeps the forearm connected to the fist inside a fitted shield on body %i',
    (body, shield, arms, animId) => {
      const equipment = new Map([[2, { itemId: shield }], [19, { itemId: arms }]]);
      const rank = (direction, fitted) => {
        const order = worldLayerOrder(direction, body, equipment, { [arms]: { animId } }, fitted);
        expect(new Set(order).size).toBe(23);
        return [2, 19, 7].map(layer => order.indexOf(layer));
      };
      for (let direction = 0; direction < 8; direction++) {
        const [plate, arm, fist] = rank(direction, true);
        const inner = [0, 1, 5, 6, 7].includes(direction);
        expect(plate < arm).toBe(inner);
        expect(plate < fist).toBe(inner);
        const [classicPlate, classicArm, classicFist] = rank(direction, false);
        expect(classicPlate).toBeGreaterThan(Math.max(classicArm, classicFist));
      }
      equipment.get(2).itemId = 0x2d1e;
      expect(rank(7, true)).toEqual(rank(7, false));
    },
  );
});

describe('2D equipment streaming', () => {
  let renderer, mob, now, lookup, blocked, previous;
  const textures = new Map();
  function wear(layer, itemId) {
    world.equipOnMobile(mob, layer, { serial: 0x40001200 + layer, itemId, hue: 0 });
  }
  function tick() {
    renderer.update(0, (now += 16));
    return renderer.sprites.get(mob.serial);
  }
  beforeEach(() => {
    previous = { player: world.player, tiledata: assets.tiledata, graphics: assets.graphicsVersion };
    assets.tiledata = { statics: { 0x1f03: { animId: 469 } } };
    assets.graphicsVersion = 'classic';
    renderer = new MobileRenderer(new Container());
    mob = world.player = Object.assign(world.ensureMobile(0x1eff), {
      body: 400,
      map: 1,
      direction: 4,
      isPlayer: true,
    });
    now = 1000;
    blocked = new Set();
    vi.spyOn(assets, 'resolveEquipAnim').mockImplementation((_body, id, hue) => ({ animBody: id, hue }));
    vi.spyOn(assets, 'isMobileBodyMetadataReady').mockReturnValue(true);
    vi.spyOn(assets, 'mobileActionExists').mockImplementation((id) => !blocked.has(id));
    vi.spyOn(assets, 'prefetchMobileCycle').mockResolvedValue();
    lookup = vi.spyOn(assets, 'mobileFrameTextureSync').mockImplementation((id) => {
      if (blocked.has(id)) return null;
      if (!textures.has(id)) textures.set(id, new Texture({ source: Texture.WHITE.source }));
      return { texture: textures.get(id), w: 24, h: 60, cx: 12, cy: -4, frameCount: 1 };
    });
  });
  afterEach(() => {
    renderer.destroy();
    world.removeEntity(mob.serial);
    world.player = previous.player;
    assets.graphicsVersion = previous.graphics;
    assets.tiledata = previous.tiledata;
    vi.restoreAllMocks();
    for (const texture of textures.values()) texture.destroy(false);
    textures.clear();
  });

  it('retries missing layers after the first pose and applies occlusion only when the covering item arrives', () => {
    wear(13, 513);
    wear(19, 526);
    wear(22, 0x1f03);
    blocked.add(0x1f03);
    const layers = tick()._equipSprites;
    expect(layers.has(22)).toBe(false);
    expect(layers.get(13).visible).toBe(true);
    expect(layers.get(19).visible).toBe(true);
    blocked.clear();
    mob.direction = 2;
    tick();
    expect(layers.get(22).visible).toBe(true);
    expect(layers.get(22).scale.x).toBe(-1);
    expect(layers.get(13).visible).toBe(false);
    expect(layers.get(19).visible).toBe(false);
    world.unequipFromMobile(mob, 22);
    tick();
    expect(layers.get(13).visible).toBe(true);
    expect(layers.get(19).visible).toBe(true);
  });

  it('shows ready layers during metadata loads and never displays an unequipped or replaced layer', () => {
    const load = vi.spyOn(assets, 'ensureMobileBody').mockResolvedValue(true);
    assets.isMobileBodyMetadataReady.mockImplementation((id) => !blocked.has(id));
    wear(20, 468);
    wear(5, 539);
    const layers = tick()._equipSprites;
    const former = layers.get(5);
    world.unequipFromMobile(mob, 20);
    wear(5, 553);
    wear(3, 477);
    blocked.add(553);
    tick();
    expect(load).toHaveBeenCalledWith(553, 400);
    expect(layers.has(20)).toBe(false);
    expect(layers.has(5)).toBe(false);
    expect(former.parent).toBeNull();
    expect(layers.get(3).visible).toBe(true);
    blocked.clear();
    tick();
    expect(layers.get(5).texture).toBe(textures.get(553));
  });

  it('uses the original facing for cloaks even when the animation directions are identical', () => {
    wear(6, 558);
    wear(20, 468);
    wear(5, 539);
    const sprite = tick();
    const z = (layer) => sprite.container.getChildIndex(sprite._equipSprites.get(layer));
    for (const direction of [0, 6, 1, 2, 3, 4, 5, 7]) {
      mob.direction = direction;
      tick();
      if (direction === 0) expect(z(20)).toBeGreaterThan(z(6));
      else if (direction === 3) expect(z(20)).toBeLessThan(z(5));
      else {
        expect(z(20)).toBeGreaterThan(z(5));
        expect(z(20)).toBeLessThan(z(6));
      }
    }
  });

  it('paints Classic spellbooks beneath the cloak in every rear view, preserving weapons and uncovered books', () => {
    wear(20, 0x1515);
    wear(1, 0x0efa);
    const sprite = tick();
    const z = layer => sprite.container.getChildIndex(sprite._equipSprites.get(layer));
    for (const direction of [0, 6, 7, 1, 2, 3, 4, 5]) {
      mob.direction = direction;
      tick();
      expect(z(1) < z(20)).toBe([0, 6, 7].includes(direction));
    }
    mob.direction = 7;
    wear(1, 0x0f61);
    tick();
    expect(z(1)).toBeGreaterThan(z(20));
    wear(1, 0x2253);
    tick();
    expect(z(1)).toBeLessThan(z(20));
    assets.graphicsVersion = 'originals';
    tick();
    expect(z(1)).toBeGreaterThan(z(20));
    assets.graphicsVersion = 'classic';
    tick();
    expect(z(1)).toBeLessThan(z(20));
    world.unequipFromMobile(mob, 20);
    tick();
    expect(sprite._equipSprites.get(1).visible).toBe(true);
  });

  it('keeps the boat pilot marker out of mounted groups and supports custom mount art', () => {
    assets.tiledata.statics[0x3e96] = { animId: 200 };
    assets.tiledata.statics[0x4900] = { animId: 212 };
    wear(25, 0x3e96);
    const sprite = tick();
    expect(sprite._mountSprite).toBeNull();
    expect(sprite._anim._currentGroupId).toBe(4);
    wear(25, 0x4900);
    tick();
    expect(sprite._mountSprite.texture).toBe(textures.get(212));
    expect(sprite._anim._currentGroupId).toBe(25);
  });

  it('keeps rider layers in the mounted bank and hides stale mounts while a replacement loads', () => {
    wear(20, 468);
    wear(25, 0x3e9f);
    const sprite = tick();
    expect(lookup).toHaveBeenCalledWith(468, 25, 1, 0, 400);
    expect(sprite._mountSprite.texture).toBe(textures.get(200));
    expect(sprite._mountSprite.visible).toBe(true);
    blocked.add(0x7a);
    blocked.add(468);
    wear(25, 0x3eb4);
    mob.direction = 6;
    tick();
    expect(sprite._mountSprite.visible).toBe(false);
    expect(sprite._equipSprites.get(20).visible).toBe(false);
    expect(lookup.mock.calls.filter(([id]) => id === 468).every(([, group]) => group === 25)).toBe(true);
    blocked.clear();
    mob.hidden = true;
    tick();
    expect(sprite._mountSprite.visible).toBe(true);
    expect(sprite._mountSprite.texture).toBe(textures.get(0x7a));
    expect(sprite._sprite.y).toBe(-9);
    expect(sprite._equipSprites.get(20).y).toBe(-9);
    expect(sprite.container.alpha).toBe(0.5);
    world.unequipFromMobile(mob, 25);
    tick();
    expect(sprite._mountSprite).toBeNull();
    expect(sprite._sprite.y).toBe(0);
    expect(sprite._equipSprites.get(20).y).toBe(0);
  });
});
