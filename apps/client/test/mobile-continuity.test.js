// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Container, ImageSource, Texture } from 'pixi.js';
import { assets } from '../src/assets/asset-manager.js';
import * as characterAtlas from '../src/assets/originals-character-atlas.js';
import { warmCharacterSet } from '../src/assets/originals-character-set.js';
import { world } from '../src/world/world.js';
import { MobileRenderer } from '../src/renderer/mobile-renderer.js';
import { TileRenderer } from '../src/renderer/tile-renderer.js';
import { FieldTargets } from '../src/renderer/field-targets.js';
import { depthKey, LAYER_ITEM } from '../src/renderer/iso.js';
import { CHARACTER_FALL_MS, corpseManager } from '../src/managers/corpse-manager.js';
import { profile } from '../src/managers/profile-manager.js';
import { bus } from '../src/core/event-bus.js';
import { targetManager } from '../src/managers/target-manager.js';

function enhanced() {
  const read = profile.get.bind(profile);
  vi.spyOn(profile, 'get').mockImplementation((path) => (path === 'video.enhanced2D' ? true : read(path)));
}
function mount() {
  world.equipOnMobile(player, 25, { serial: 0x40100025, itemId: 0x3e9f, hue: 0 });
}
const serial = 0x16a8;
const bodies = [];
let renderer, player, previous, frameCalls, clock, waiting, textures;
function join(i) {
  const mob = Object.assign(world.ensureMobile(serial + i), {
    body: 400,
    map: 1,
    direction: 4,
    isPlayer: !i,
  });
  bodies.push(mob);
  for (const layer of [3, 5, 6, 9, 11, 13, 17, 19, 20, 22]) {
    world.equipOnMobile(mob, layer, { serial: 0x4000ab00 + i * 32 + layer, itemId: 500 + layer, hue: 0 });
  }
  return mob;
}
function tick(ms = 16) {
  renderer.update(0, (clock += ms));
  return renderer.sprites.get(serial);
}

beforeEach(() => {
  previous = {
    player: world.player,
    graphics: assets.graphicsVersion,
    atlas: assets.mobilesAtlas,
    revision: assets.mobileRevision,
    movement: assets._classicMovement,
    huesTexture: assets.huesTexture,
    huesMeta: assets.huesMeta,
    tiledata: assets.tiledata,
    lastTarget: targetManager.lastTarget,
    lastAttack: targetManager.lastAttack,
  };
  assets.graphicsVersion = 'classic';
  renderer = new MobileRenderer(new Container());
  world.player = player = join(0);
  frameCalls = 0;
  clock = 1000;
  waiting = new Set();
  textures = new Map();
  vi.spyOn(assets, 'resolveEquipAnim').mockImplementation((b, id, hue) => ({ animBody: id, hue }));
  vi.spyOn(assets, 'isMobileBodyMetadataReady').mockReturnValue(true);
  vi.spyOn(assets, 'mobileActionExists').mockReturnValue(true);
  vi.spyOn(assets, 'prefetchMobileCycle').mockResolvedValue();
  vi.spyOn(assets, 'mobileFrameTextureSync').mockImplementation((body, action, direction, frame) => {
    frameCalls++;
    if (waiting.has(body)) return null;
    const key = [body, action, direction, frame].join('/');
    if (!textures.has(key)) textures.set(key, new Texture({ source: Texture.WHITE.source }));
    return { texture: textures.get(key), w: 24, h: 60, cx: 12, cy: -4, frameCount: body === 200 ? 10 : 5 };
  });
});
afterEach(() => {
  renderer.destroy();
  for (const mob of bodies) world.removeEntity(mob.serial);
  bodies.length = 0;
  for (const tex of textures.values()) tex.destroy(false);
  world.player = previous.player;
  assets.graphicsVersion = previous.graphics;
  assets.mobilesAtlas = previous.atlas;
  assets.mobileRevision = previous.revision;
  assets._classicMovement = previous.movement;
  assets.huesTexture = previous.huesTexture;
  assets.huesMeta = previous.huesMeta;
  assets.tiledata = previous.tiledata;
  targetManager.lastTarget = previous.lastTarget;
  targetManager.lastAttack = previous.lastAttack;
  vi.restoreAllMocks();
});

describe('2D crowd continuity', () => {
  describe('compact character actions and outfits', () => {
    let catalog;
    beforeEach(() => {
      catalog = assets._originalArt;
      assets.graphicsVersion = 'originals';
    });
    afterEach(() => {
      assets._originalArt = catalog;
      vi.unstubAllGlobals();
    });

    async function prepare(groups, saddle = false, counts = {}, allowBare = false) {
      const wearer = player.body;
      for (const mob of bodies) {
        for (const layer of [...mob.equipment.keys()]) if (layer !== 5) world.unequipFromMobile(mob, layer);
      }
      const file = '/custom/nodeuo-originals/characters/world-' + wearer + '-' + '0'.repeat(64) + '.json';
      assets._originalArt = { characterSets: { [wearer]: { world: file } } };
      const clips = {};
      for (const group of groups) {
        clips[group] = {};
        for (let d = 0; d < 5; d++) {
          clips[group][d] = Array.from({ length: counts[group] ?? (group === 255 ? 1 : 5) }, (_, i) =>
            ({ x: d * 100 + i * 10, y: group * 10, w: 10, h: 10, cx: 5, cy: 9,
              points: saddle && group >= 23 && group <= 29
                ? { saddle: [4 + i, 5], knee: [10, 7], grip: [2, 4, 18] }
                : saddle ? { grip: [2, 4, 18] } : undefined }));
        }
      }
      const entry = {
        format: 'nodeuo.character-world', schemaVersion: 1, wearer,
        atlases: [{ file: 'art/characters/test.png', w: 500, h: 2560, scale: 1 }],
        layouts: { clips },
        parts: { base: { atlas: 0, layout: 'clips' }, shirt: { atlas: 0, layout: 'clips', dx: 50 } },
        looks: [{ body: 'base', slots: { 5: [{ items: [505], part: 'shirt' }] } }],
      };
      if (saddle) {
        const shield = {};
        for (let d = 0; d < 5; d++) {
          shield[d] = [{ x: d * 10, y: 0, w: 10, h: 10, cx: 6, cy: 7, turn: 30, sx: 0.75, sy: 1.2 }];
        }
        entry.layouts.shield = { '*': shield };
        entry.parts.shield = { atlas: 0, layout: 'shield', attach: 'grip' };
        entry.looks[0].slots[1] = [{ part: 'shield', items: [501] }];
        entry.looks[0].slots[2] = [{ part: 'shield', items: [502, 0x0f62, 0x26bc, 0x1443, 0x143e, 0x1439,
          0x0df0, 0x13b2, 0x1b7a, 0x1403] }];
        entry.looks[0].optional = [1, 2];
      }
      if (allowBare) entry.looks[0].optional = [5];
      vi.stubGlobal('fetch', vi.fn(async () => Response.json(entry)));
      vi.spyOn(characterAtlas, 'originalCharacterFrame').mockImplementation((manager, sheet, { x, y }) => {
        const key = y / 10 + ':' + x;
        if (waiting.has(key)) return null;
        if (!textures.has(key)) textures.set(key, new Texture({ source: Texture.WHITE.source }));
        return textures.get(key);
      });
      expect(await warmCharacterSet(assets, wearer)).toBeTruthy();
    }

    function checkPose(vis, group, direction = 1, phase = 0) {
      const key = group + ':';
      const x = 100 * direction + 10 * phase;
      expect(vis._sprite.texture).toBe(textures.get(key + x));
      expect(vis._equipSprites.get(5).texture).toBe(textures.get(key + (x + 50)));
      expect(vis._equipGroup).toBe(group);
    }

    it('uses the compact ground bank even where a native gesture, bow, spell or fall is missing', async () => {
      const groups = [4, 5, 6, 16, 17, 18, 19, 20, 21, 22, 30, 31, 32, 33, 34];
      await prepare(groups);
      assets.mobileActionExists.mockImplementation((body, group) => group === 4);
      const vis = tick();
      for (const action of groups) {
        bus.emit('anim:custom', { serial, action, frameCount: 7, staticFrame: 6 });
        checkPose(tick(), action, 1, 4);
      }
      for (const [action, group] of [['cast',16], ['castArea',17], ['attackBow',18], ['attackXbow',19],
        ['getHit',20], ['die1',21], ['die2',22]]) {
        bus.emit('anim:custom', { serial, action, frameCount: 7, staticFrame: 3 });
        checkPose(tick(), group, 1, 2);
      }
      expect(vis._characterCache.group).toBe(22);
      expect(assets.mobileFrameTextureSync).not.toHaveBeenCalled();
      await Promise.resolve();
      expect(assets.prefetchMobileCycle).not.toHaveBeenCalled();
    });

    it('alternates both resting gestures and keeps combat and flight stances intact', async () => {
      await prepare([4, 5, 6, 7]);
      const vis = tick();
      for (const group of [5, 6, 5]) {
        vis._anim._idleFidgetIn = 0;
        checkPose(tick(), group);
        for (let i = 0; i < 7; i++) renderer.update(0.1, clock += 100);
        checkPose(vis, 4);
      }
      player.warMode = true;
      vis._anim._idleFidgetIn = 0;
      checkPose(tick(), 7);
    });

    it('chooses a matching two-handed attack only for a generic ground swing on a known outfit', async () => {
      await prepare([4, 9, 12, 13, 14, 18, 19, 25, 26], true);
      const statics = {};
      assets.tiledata = { statics };
      const vis = tick();
      const weapon = (itemId, animId, layer = 2, flags = 0x404002) => {
        statics[itemId] = { animId, layer, flags };
        world.equipOnMobile(player, 2, { itemId, serial: 0x40100002, hue: 0 });
      };
      const attack = (action = 9) => {
        bus.emit('anim:custom', { serial, action, frameCount: 7, staticFrame: 3 });
        tick();
        return vis._equipGroup;
      };
      for (const [id, anim, group, layer] of [
        [0x0f62, 641, 14], [0x1443, 612, 12], [0x143e, 624, 13], [0x0df0, 617, 13],
        [0x26bc, 932, 14, 1], [0x1439, 646, 12, 1], [0x1b7a, 577, 9], [0x1403, 639, 9],
        [0x13b2, 575, 9, 1], [502, 9000, 9],
      ]) {
        weapon(id, anim, layer);
        expect(attack()).toBe(group);
        checkPose(vis, group, 1, 2);
      }
      weapon(0x0f62, 641, 2, 0);
      expect(attack()).toBe(9);
      weapon(0x0f62, 641);
      for (const action of [12, 13, 14, 18, 19]) expect(attack(action)).toBe(action);
      world.equipOnMobile(player, 1, { serial: 0x40100001, itemId: 501, hue: 0 });
      expect(attack()).toBe(9);
      world.unequipFromMobile(player, 1);
      mount();
      expect(attack()).toBe(26);
      world.unequipFromMobile(player, 25);
      weapon(0x7777, 641);
      expect(attack()).toBe(9);
      expect(vis._characterCache).toBeNull();
      weapon(0x0f62, 641);
      assets.graphicsVersion = 'classic';
      expect(attack()).toBe(9);
    });

    it('maps a combat walk to the same part of a shorter armed or unarmed run', async () => {
      await prepare([2, 3, 4, 7, 15], true, { 2: 3, 3: 3 });
      player.warMode = true;
      const vis = tick();
      for (const armed of [false, true]) {
        if (armed) world.equipOnMobile(player, 2, { serial: 0x40100002, itemId: 502, hue: 0 });
        vis.markMoving(clock, false, 400);
        tick();
        vis._anim.frame = 4;
        tick();
        expect([vis._equipGroup, vis._equipFrame, vis._anim.frame]).toEqual([15, 4, 4]);
        checkPose(vis, 15, 1, 4);
        vis.markMoving(clock, true, 200);
        const group = armed ? 3 : 2;
        waiting.add(group + ':120');
        checkPose(tick(), 15, 1, 4);
        checkPose(tick(), 15, 1, 4);
        waiting.clear();
        checkPose(tick(), group, 1, 2);
        vis.markMoving(clock, false, 400);
        checkPose(tick(), 15, 1, 3);
      }
    });

    it.each([0, 7])('plays a reversed compact server gesture down to zero with count %i', async frameCount => {
      await prepare([4, 31]);
      const vis = tick();
      bus.emit('anim:custom', { serial, action: 31, frameCount, delay: 50, reverse: true });
      const steps = frameCount || 5;
      for (let f = steps - 1; f >= 0; f--) {
        checkPose(tick(), 31, 1, 4 - Math.floor((steps - 1 - f) * 5 / steps));
        renderer.update(0.05, clock += 50);
      }
      checkPose(vis, 4);
    });

    it.each([false, true])('shows every pose of a short timed cast (reverse %s) without prolonging it', async reverse => {
      await prepare([4, 16]);
      const vis = tick();
      bus.emit('anim:custom', { serial, action: 16, frameCount: 3, delay: 100, reverse });
      tick();
      for (let frame = 0; frame < 5; frame++) {
        checkPose(vis, 16, 1, reverse ? 4 - frame : frame);
        expect(vis._anim._frameCountOverride).toBe(3);
        const ms = frame ? 60 : 61;
        renderer.update(ms / 1000, clock += ms);
      }
      checkPose(vis, 4);
    });

    it('spreads a shorter weapon clip evenly over the seven server ticks', async () => {
      await prepare([4, 14]);
      const vis = tick();
      bus.emit('anim:custom', { serial, action: 14, frameCount: 7, delay: 50 });
      tick();
      for (let frame = 0; frame < 5; frame++) {
        checkPose(vis, 14, 1, frame);
        const ms = frame ? 70 : 71;
        renderer.update(ms / 1000, clock += ms);
      }
      checkPose(vis, 4);
    });

    it.each([666, 667])('plays flying attacks, spells, hits and blocks on compact body %i', async wearer => {
      player.body = wearer;
      player.isFlying = true;
      await prepare([64, 65, 66, 67, 68, 69, 70, 71, 76]);
      const vis = tick();
      vis._anim._idleFidgetIn = 0;
      checkPose(tick(), 64);
      expect(vis._anim.action).toBe('idle');
      for (const [action, group] of [['flyAttack',66], [64,66], [9,66], [14,66], [18,67], ['attackBow',67],
        [19,68], ['attackXbow',68], [16,69], ['cast',69], [17,70], ['castArea',70],
        [20,71], ['getHit',71], ['block',76], ['parry',76], ['dodge',71], [76,76]]) {
        bus.emit('anim:custom', { serial, action, frameCount: 7, staticFrame: 6 });
        checkPose(tick(), group, 1, 4);
      }
      expect(assets.mobileFrameTextureSync).not.toHaveBeenCalled();
    });

    it('plays takeoff and landing on witnessed toggles only and lets a spell interrupt', async () => {
      player.body = 666;
      await prepare([4, 64, 69, 72, 75]);
      const vis = tick();
      player.isFlying = true;
      checkPose(tick(), 75);
      renderer.update(0.084, clock += 84);
      checkPose(vis, 75, 1, 1);
      bus.emit('anim:custom', { serial, action: 16, frameCount: 1, delay: 20 });
      checkPose(tick(), 69);
      renderer.update(0.021, clock += 21);
      checkPose(vis, 64);
      player.isFlying = false;
      checkPose(tick(), 72);
      for (let i = 0; i < 5; i++) renderer.update(0.084, clock += 84);
      checkPose(vis, 4);
      player.isFlying = true;
      tick();
      vis.markMoving(clock, false, 400);
      expect(vis._anim.action).toBe('walk');
    });

    it.each([[400, 4], [401, 2], [605, 0], [606, 6], [666, 5], [667, 7]])(
      'hands the fall of body %i to the pickable item with its original facing and clothing',
      async (wearer, direction) => {
        const group = wearer % 2 ? 22 : 21, d = Math.abs(direction - 3);
        const corpse = 0x40100038;
        const parent = new Container(), tiles = Object.assign(Object.create(TileRenderer.prototype), {
          parent, items: new Map(), _deleteDynamicTalls: vi.fn(),
        });
        const scene = { _worldLayer: parent, _tiles: tiles, _mobiles: renderer, _isInsideGameViewport: () => true };
        const picker = new FieldTargets(scene, world, assets);
        picker.maskFor = () => null;
        const frames = [];
        let now = 100;
        vi.spyOn(performance, 'now').mockImplementation(() => now);
        vi.stubGlobal('requestAnimationFrame', callback => frames.push(callback));
        player.body = wearer;
        player.direction = direction;
        await prepare([4, 21, 22], true);
        world.equipOnMobile(player, 2, { serial: 0x40100002, itemId: 502, hue: 0 });
        const mobile = tick();
        const it = Object.assign(world.ensureItem(corpse), { isCorpse: true, itemId: 0x2006, amount: wearer,
          x: player.x, y: player.y, z: player.z });
        try {
          player.dead = true;
          corpseManager.add(corpse, serial, direction, group === 22);
          bus.emit('mobile:death-anim', { serial, running: group === 22 });
          // A second packet announces a generic fall even for a running
          // owner, then replaces it with a ghost lacking the old gear.
          bus.emit('anim:custom', { serial, action: 21, frameCount: 5 });
          world.unequipFromMobile(player, 5);
          world.unequipFromMobile(player, 2);
          player.body = 402;
          corpseManager.remove(0, serial);
          await tiles._mountItem(it);
          const item = tiles.items.get(corpse), root = item.sprite;
          const sign = direction < 3 ? -1 : 1;
          expect(item.children).toHaveLength(2);
          expect(root.zIndex).toBe(depthKey(it.x, it.y, it.z, LAYER_ITEM));
          expect(root.scale.x).toBe(sign);
          expect(item.children[1].rotation).toBeCloseTo(sign * Math.PI / 6);
          expect(item.children[1].zIndex).toBeGreaterThan(root.zIndex);
          expect(root.x).toBe(mobile.container.x);
          expect(root.y).toBe(mobile.container.y);
          const check = phase => {
            tick();
            expect(mobile.container.visible).toBe(false);
            expect(root.texture).toBe(textures.get(group + ':' + (100 * d + 10 * phase)));
            expect(item.children[0].texture).toBe(textures.get(group + ':' + (100 * d + 10 * phase + 50)));
            picker.tick(now);
            expect(picker.pick('item', root.x, root.y - 0.5)?.serial).toBe(corpse);
          };
          check(0);
          for (let frame = 1; frame < 5; frame++) {
            now += CHARACTER_FALL_MS / 5;
            for (const fn of frames.splice(0)) fn(now);
            check(frame);
          }
          now += CHARACTER_FALL_MS / 5;
          tick();
          expect(mobile.container.visible).toBe(true);
          expect(mobile._anim.body).toBe(402);
          expect(root.texture._uoLiveSpriteRefs).toBe(1);
          // Item refresh must not replay the animation.
          await tiles._mountItem(it);
          expect(item.sprite.texture).toBe(textures.get(group + ':' + (100 * d + 40)));
          expect(it.parent).toBe(0);
          expect(it.amount).toBe(wearer);
        } finally {
          tiles.items.get(corpse)?.destroy();
          parent.destroy();
          corpseManager.remove(corpse, serial);
          world.removeEntity(corpse);
        }
      });

    it('displays the final frame on arrival and stops updating a corpse after it is removed', async () => {
      await prepare([21, 22], false, {}, true);
      const parent = new Container(), tiles = Object.assign(Object.create(TileRenderer.prototype), {
        parent, items: new Map(), _deleteDynamicTalls: vi.fn(),
      });
      const corpse = 0x40100038;
      const item = Object.assign(world.ensureItem(corpse), { isCorpse: true, itemId: 0x2006, amount: 400, layer: 0x85 });
      const frames = [];
      vi.stubGlobal('requestAnimationFrame', callback => frames.push(callback));
      try {
        await tiles._mountItem(item);
        const vis = tiles.items.get(corpse);
        expect(vis.sprite.texture).toBe(textures.get('22:240'));
        expect(vis.children).toHaveLength(0);
        expect(frames).toHaveLength(0);
        corpseManager.add(corpse, serial, 4);
        await tiles._mountItem(item);
        expect(vis.sprite.texture).toBe(textures.get('21:100'));
        expect(frames).toHaveLength(1);
        const old = vis.sprite.texture;
        vis.destroy();
        for (const fn of frames.splice(0)) fn(performance.now() + 200);
        expect(parent.children).toHaveLength(0);
        expect(frames).toHaveLength(0);
        expect(old._uoLiveSpriteRefs).toBe(0);
      } finally {
        tiles.items.get(corpse)?.destroy();
        parent.destroy();
        corpseManager.remove(corpse, serial);
        world.removeEntity(corpse);
      }
    });

    it('keeps the native item and ghost visible when the compact fall is missing', async () => {
      await prepare([4]);
      const parent = new Container(), tiles = Object.assign(Object.create(TileRenderer.prototype), {
        parent, items: new Map(), _deleteDynamicTalls: vi.fn(),
      });
      const corpse = 0x40100038;
      const item = Object.assign(world.ensureItem(corpse), { isCorpse: true, itemId: 0x2006, amount: 400 });
      const root = tick();
      const native = new Texture({ source: Texture.WHITE.source });
      vi.spyOn(assets, 'mobileFrameTexture').mockResolvedValue({ texture: native, w: 1, h: 1, frameCount: 1 });
      vi.stubGlobal('requestAnimationFrame', vi.fn());
      try {
        player.dead = true;
        corpseManager.add(corpse, serial, 4);
        bus.emit('mobile:death-anim', { serial, running: false });
        await tiles._mountItem(item);
        expect(tiles.items.get(corpse).sprite.texture).toBe(native);
        tick();
        expect(root.container.visible).toBe(true);
      } finally {
        tiles.items.get(corpse)?.destroy();
        parent.destroy();
        native.destroy(false);
        corpseManager.remove(corpse, serial);
        world.removeEntity(corpse);
      }
    });

    it('matches all eight mount facings, then follows slow and fast strides without native rider clips', async () => {
      await prepare([23, 24, 25]);
      assets.mobileActionExists.mockImplementation((body, group) => body !== 400 || group < 23);
      mount();
      const vis = tick();
      for (let d = 0; d < 8; d++) {
        player.direction = d;
        tick();
        checkPose(vis, 25, [3, 2, 1, 0, 1, 2, 3, 4][d]);
        for (const sp of [vis._mountSprite, vis._sprite, vis._equipSprites.get(5)]) {
          expect(sp.scale.x).toBe(d < 3 ? -1 : 1);
        }
      }
      player.direction = 4;
      for (const run of [false, true]) {
        vis.markMoving(clock, run, 100);
        vis._anim.frame = 3;
        tick();
        checkPose(vis, run ? 24 : 23, 1, 3);
        expect(vis._mountAnim.frame).toBe(6);
      }
      expect(assets.mobileFrameTextureSync.mock.calls.every(([body]) => body === 200)).toBe(true);
    });

    it('uses the rider attack banks, falling back atomically for unmounted actions and cold dismounts', async () => {
      await prepare([4, 16, 25, 26, 27, 28, 29]);
      mount();
      const vis = tick();
      for (const [action, group] of [['attack', 26], ['attackBow', 27], ['attackXbow', 28],
        [9, 26], [13, 26], [18, 27], [19, 28], [28, 28], [29, 29]]) {
        vis._anim.setAction(action);
        checkPose(tick(), group);
      }
      vis._anim.setAction(16);
      expect(tick()._sprite.texture).toBe(textures.get('400/16/1/0'));
      expect(vis._equipSprites.get(5).texture).toBe(textures.get('505/16/1/0'));
      vis._anim.setAction('idle');
      checkPose(tick(), 25);
      waiting.add('4:150');
      world.unequipFromMobile(player, 25);
      expect(tick()._mountSprite).toBeNull();
      expect(vis._sprite.texture).toBe(textures.get('400/4/1/0'));
      expect(vis._equipSprites.get(5).texture).toBe(textures.get('505/4/1/0'));
      waiting.clear();
      checkPose(tick(), 4);
    });

    it('locks the registered saddle to all eight facings and puts the near flank under the shield', async () => {
      await prepare([25], true);
      world.equipOnMobile(player, 2, { serial: 0x40100002, itemId: 502, hue: 0 });
      mount();
      const vis = tick();
      const index = sp => vis.container.getChildIndex(sp);
      for (let d = 0; d < 8; d++) {
        player.direction = d;
        tick();
        const { _sprite: rider, _mountSprite: horse, _mountFront: front, _equipSprites: gear } = vis;
        const anchor = vis._characterCache.pose.body.points.get('saddle');
        expect(rider.x + rider.scale.x * anchor.x).toBeCloseTo(vis._saddleX);
        expect(rider.y + anchor.y).toBe(vis._saddleY);
        expect(vis._saddleX).toBeCloseTo([-1, 0, 2, 0, -2, 0, 1, 0][d]);
        for (const sp of gear.values()) expect([sp.x, sp.y]).toEqual([rider.x, rider.y]);
        expect(index(horse)).toBeLessThan(index(rider));
        if (d === 1 || d === 5) {
          expect(front).toBeNull();
          expect(horse.texture._uoLiveSpriteRefs).toBe(1);
        } else {
          expect(front.texture).toBe(horse.texture);
          expect(horse.texture._uoLiveSpriteRefs).toBe(2);
          expect(front.scale.x).toBe(horse.scale.x);
          expect(index(front)).toBeGreaterThan(index(gear.get(5)));
          expect(index(front)).toBeLessThan(index(gear.get(2)));
          const positions = front.geometry.getBuffer('aPosition').data;
          const uvs = front.geometry.getBuffer('aUV').data;
          for (let i = 0; i < uvs.length; i++) {
            expect(uvs[i]).toBeGreaterThanOrEqual(0);
            expect(uvs[i]).toBeLessThanOrEqual(1);
            expect(uvs[i] * (i % 2 ? 60 : 24)).toBeCloseTo(positions[i] + (i % 2 ? 56 : 12), 4);
          }
        }
      }
      const old = vis._mountSprite.texture, mesh = vis._mountFront;
      assets.graphicsVersion = 'classic';
      tick();
      expect(mesh.destroyed).toBe(true);
      expect(old._uoLiveSpriteRefs).toBe(1);
      expect(vis._mountFront).toBeNull();
      expect(vis._sprite.x).toBe(0);
      expect(vis._sprite.y).toBe(0);
      world.unequipFromMobile(player, 25);
      tick();
      expect(old._uoLiveSpriteRefs).toBe(0);
    });

    it.each([
      [0x3ec7, 1254, 1, 18],
      [0x3ec8, 1255, 18, 18],
      [0x3ec9, 1069, 10, 3],
      [0x3eda, 1424, -6, 9],
      [0x3ede, 1651, -9, 0],
    ])('registers painted mount item %i separately from native geometry', async (itemId, id, seat, native) => {
      await prepare([25], true);
      world.equipOnMobile(player, 25, { serial: 0x40100025, itemId, hue: 0 });
      player.direction = 5;
      const read = assets.mobileFrameTextureSync.getMockImplementation();
      assets.mobileFrameTextureSync.mockImplementation((body, ...args) => {
        const frame = read(body, ...args);
        if (body === id) frame.texture._uoGfxV2File = '/custom/nodeuo-originals/art/mobs/' + id + '/test.png';
        return frame;
      });
      const vis = tick();
      expect(vis._saddleY).toBe(-46 + seat);
      expect(vis._sprite.y - 4).toBe(vis._saddleY);
      expect(vis._mountSprite.y).toBe(0);
      assets.graphicsVersion = 'classic';
      tick();
      expect(vis._sprite.y).toBe(native);
      expect(vis._equipSprites.get(5).y).toBe(native);
    });

    it('matches numeric ride groups to the server clock and retains the complete pair through a cold turn', async () => {
      await prepare([23, 24, 25], true);
      mount();
      const vis = tick();
      for (const action of [23, 24]) {
        bus.emit('anim:custom', { serial, action, frameCount: 12, staticFrame: 8 });
        tick();
        expect(vis._mountAnim.action).toBe(action === 23 ? 'walk' : 'run');
        expect(vis._mountAnim.frame).toBe(6);
        checkPose(vis, action, 1, 3);
      }
      const horse = vis._mountSprite.texture, rider = vis._sprite.texture, shirt = vis._equipSprites.get(5).texture;
      waiting.add(200);
      player.direction = 7;
      tick();
      expect(vis._sprite.texture).toBe(rider);
      expect(vis._equipSprites.get(5).texture).toBe(shirt);
      expect(vis._mountSprite.texture).toBe(horse);
      expect(vis._mountFront.texture).toBe(horse);
      waiting.clear();
      tick();
      checkPose(vis, 24, 4, 3);
      expect(vis._mountFront.texture).toBe(vis._mountSprite.texture);
      expect(horse._uoLiveSpriteRefs).toBe(0);
    });

    it('shows a complete standing outfit when a mount stays unavailable, then restores the saddle', async () => {
      await prepare([4, 25], true);
      mount();
      waiting.add(200);
      const vis = tick();
      expect(vis._sprite).toBeNull();
      tick(350);
      checkPose(vis, 4);
      expect(vis._mountSprite).toBeNull();
      expect(vis._sprite.y).toBe(0);
      expect(vis._equipSprites.get(5).visible).toBe(true);
      tick();
      checkPose(vis, 4);
      waiting.clear();
      tick();
      checkPose(vis, 25);
      expect(vis._mountSprite.visible).toBe(true);
      expect(vis._mountFront.texture).toBe(vis._mountSprite.texture);
      expect(vis._sprite.y - 4).toBe(vis._saddleY);
      const horse = vis._mountSprite.texture;
      waiting.add(200);
      player.direction = 6;
      tick();
      tick(349);
      checkPose(vis, 25);
      tick(1);
      checkPose(vis, 4, 3);
      expect(vis._mountSprite).toBeNull();
      expect(vis._mountFront).toBeNull();
      expect(horse._uoLiveSpriteRefs).toBe(0);
      expect(vis._equipSprites.get(5).x).toBe(0);
      expect(vis._equipSprites.get(5).y).toBe(0);
    });

    it('resets the same worn sprite after a rotated and mirrored grip returns to native equipment', async () => {
      await prepare([25], true);
      world.equipOnMobile(player, 2, { serial: 0x40100002, itemId: 502, hue: 0 });
      mount();
      const vis = tick(), sp = vis._equipSprites.get(2);
      for (const dir of [4, 2]) {
        player.direction = dir;
        tick();
        const sign = dir === 2 ? -1 : 1;
        expect(vis._equipSprites.get(2)).toBe(sp);
        expect(sp.rotation).toBeCloseTo(sign * Math.PI / 6);
        expect([sp.scale.x, sp.scale.y]).toEqual([sign * 0.75, 1.2]);
        const grip = sp.toGlobal({ x: 6 - 10 * sp.anchor.x, y: 7 - 10 * sp.anchor.y });
        const hand = vis._sprite.toGlobal({ x: 2 - 5, y: 4 - 9 });
        expect(grip.x).toBeCloseTo(hand.x);
        expect(grip.y).toBeCloseTo(hand.y);
      }
      // Unsupported seated spell, then dismount into Classic. Neither may
      // retain the Originals stretch, rotation or saddle translation.
      vis._anim.setAction('cast');
      tick();
      expect(vis._equipSprites.get(2)).toBe(sp);
      expect([sp.scale.x, sp.scale.y, sp.x, sp.y]).toEqual([-1, 1, 0, 0]);
      expect(sp.rotation).toBeCloseTo(0);
      vis._anim.setAction('idle');
      tick();
      expect(sp.rotation).toBeCloseTo(-Math.PI / 6);
      player.direction = 4;
      assets.graphicsVersion = 'classic';
      world.unequipFromMobile(player, 25);
      tick();
      expect(vis._equipSprites.get(2)).toBe(sp);
      expect([sp.scale.x, sp.scale.y, sp.rotation, sp.x, sp.y]).toEqual([1, 1, 0, 0, 0]);
    });

    it('keeps the horse running under a mounted attack and stays in the saddle at rest', async () => {
      await prepare([24, 25, 26, 27, 28, 29], true);
      mount();
      const vis = tick();
      player.moveRunning = true;
      vi.spyOn(player, 'tickMoveStep').mockReturnValue(true);
      tick();
      for (const action of [26, 27, 28, 29]) {
        bus.emit('anim:custom', { serial, action, frameCount: 7, delay: 500 });
        const phase = vis._mountAnim.frame;
        renderer.update(0.081, (clock += 81));
        expect(vis._mountAnim.action).toBe('run');
        expect(vis._mountAnim.frame).toBe(phase + 1);
        checkPose(vis, action);
        expect(vis._sprite.y - 4).toBe(vis._saddleY);
      }
      vis._anim.frame = 6;
      vis._anim._frameAt = 0.499;
      renderer.update(0.002, (clock += 2));
      const lastStep = vis._mountAnim.frame;
      tick();
      expect(vis._mountAnim.frame).toBe(lastStep);
      checkPose(vis, 24, 1, 2);
      player.tickMoveStep.mockReturnValue(false);
      vis._mountAnim._idleFidgetIn = 0;
      renderer.update(0.081, (clock += 81));
      expect(vis._mountAnim.action).toBe('idle');
      expect(vis._mountAnim._currentGroupId).toBe(2);
    });

    it.each([666, 667])('uses compact flight timing on %i and never mistakes an attack for a hover', async wearer => {
      player.body = wearer;
      player.isFlying = true;
      await prepare([4, 62, 63, 64, 65]);
      const vis = tick();
      checkPose(vis, 64);
      expect(vis._anim._frameCount).toBe(5);
      player.warMode = true;
      checkPose(tick(), 65);
      for (const run of [false, true]) {
        vis.markMoving(clock, run, 100);
        vis._anim.frame = 2;
        checkPose(tick(), run ? 63 : 62, 1, 2);
      }
      vis._anim.setAction('flyAttack');
      expect(tick()._sprite.texture).toBe(textures.get(wearer + '/64/1/0'));
      expect(vis._characterCache).toBeNull();
      player.warMode = player.isFlying = false;
      vis._anim.setAction('idle');
      checkPose(tick(), 4);
    });

    it.each([[400, 4], [666, 8]])('only seats stationary NPCs and applies the %i chair offset immediately', async (body, lift) => {
      const npc = join(1);
      player.body = npc.body = body;
      await prepare([4, 64, 255]);
      const chairs = vi.spyOn(assets, 'staticsAt').mockReturnValue([{ id: 0x0b4e, x: npc.x & 7, y: npc.y & 7 }]);
      const local = tick();
      const other = renderer.sprites.get(npc.serial);
      checkPose(local, 4);
      checkPose(other, 255);
      expect(other.container.y).toBe(local.container.y - lift);
      if (body === 666) {
        npc.isFlying = true;
        tick();
        checkPose(other, 64);
        expect(other.container.y).toBe(local.container.y);
        npc.isFlying = false;
      }
      chairs.mockReturnValue([]);
      tick();
      checkPose(other, 4);
      expect(other.container.y).toBe(local.container.y);
    });

    it('keeps native poses for missing special clips and Classic', async () => {
      const npc = join(1);
      await prepare([4]);
      vi.spyOn(assets, 'staticsAt').mockReturnValue([{ id: 0x0b4e, x: npc.x & 7, y: npc.y & 7 }]);
      mount();
      const rider = tick(), seated = renderer.sprites.get(npc.serial);
      expect(seated._sprite.texture).toBe(textures.get('400/4/1/0'));
      expect(rider._sprite.texture).toBe(textures.get('400/25/1/0'));
      expect(characterAtlas.originalCharacterFrame).not.toHaveBeenCalled();
      assets.graphicsVersion = 'classic';
      world.unequipFromMobile(player, 25);
      tick();
      expect(characterAtlas.originalCharacterFrame).not.toHaveBeenCalled();
    });

    it('uses the native flight fallback when only the compact ground pose is supported', async () => {
      player.body = 666;
      await prepare([4, 19]);
      checkPose(tick(), 4);
      player.isFlying = true;
      const vis = tick();
      expect(vis._characterCache).toBeNull();
      expect(vis._sprite.texture).toBe(textures.get('666/19/1/0'));
      expect(vis._equipSprites.get(5).texture).toBe(textures.get('505/19/1/0'));
    });
  });

  it('switches registered clothing and depth together, retaining a warm pose only during a short atlas miss', async () => {
    const catalog = assets._originalArt;
    assets.graphicsVersion = 'originals';
    const file = '/custom/nodeuo-originals/characters/world-400-' + '0'.repeat(64) + '.json';
    assets._originalArt = { characterSets: { 400: { world: file } } };
    for (const layer of [...player.equipment.keys()]) if (layer !== 5) world.unequipFromMobile(player, layer);
    const entry = {
      format: 'nodeuo.character-world', schemaVersion: 1, wearer: 400,
      atlases: [{ file: 'art/characters/test.png', w: 360, h: 240, scale: 4 }],
      layouts: { rest: { 4: { 1: [{ x: 0, y: 0, w: 120, h: 240, cx: 64, cy: 232 }] } } },
      parts: {
        base: { atlas: 0, layout: 'rest' }, cape: { atlas: 0, layout: 'rest', dx: 120, z: -1 },
        linen: { atlas: 0, layout: 'rest', dx: 240 },
      },
      looks: [{ body: 'base', slots: { 5: [{ items: [505], part: 'cape' }] } }, { body: 'linen', slots: {} }],
    };
    vi.stubGlobal('fetch', vi.fn(async () => Response.json(entry)));
    const ready = new Set([0, 120]);
    for (const x of [0, 120, 240]) textures.set(x, new Texture({ source: Texture.WHITE.source }));
    const lookup = vi.spyOn(characterAtlas, 'originalCharacterFrame')
      .mockImplementation((manager, sheet, rect) => ready.has(rect.x) ? textures.get(rect.x) : null);
    try {
      await warmCharacterSet(assets, 400);
      const sprite = tick();
      expect(sprite._sprite.texture).toBe(textures.get(0));
      const position = sp => sprite.container.getChildIndex(sp);
      expect(position(sprite._equipSprites.get(5))).toBeLessThan(position(sprite._sprite));
      tick();
      expect(lookup).toHaveBeenCalledTimes(2);
      world.unequipFromMobile(player, 5);
      tick();
      expect(sprite._sprite.texture).toBe(textures.get(0));
      expect(sprite._equipSprites.get(5).visible).toBe(true);
      ready.add(240);
      tick(80);
      expect(sprite._sprite.texture).toBe(textures.get(240));
      expect(sprite._equipSprites.size).toBe(0);
      expect(frameCalls).toBe(0);
      ready.delete(120);
      world.equipOnMobile(player, 5, { serial: 0x40100005, itemId: 505, hue: 0 });
      tick();
      expect(sprite._sprite.texture).toBe(textures.get(240));
      tick(400);
      expect(sprite._characterCache).toBeNull();
      expect(sprite._sprite.texture).not.toBe(textures.get(0));
      expect(frameCalls).toBeGreaterThan(0);
      ready.add(120);
      tick();
      expect(sprite._sprite.texture).toBe(textures.get(0));
      assets.graphicsVersion = 'classic';
      tick();
      expect(sprite._characterCache).toBeNull();
      expect(sprite._sprite.texture).not.toBe(textures.get(0));
    } finally {
      assets._originalArt = catalog;
      vi.unstubAllGlobals();
    }
  });

  it.each([400, 401, 605, 606])('dyes Originals body %i and its garments at the same resolution after a fallback', body => {
    assets.graphicsVersion = 'originals';
    assets.huesTexture = Texture.WHITE;
    assets.huesMeta = { count: 1024 };
    player.body = body;
    player.hue = 12;
    player.equipment.get(22).hue = 73;
    const vis = tick();
    const quality = sprite => {
      const filter = sprite.filters[0];
      return [filter.resolution, filter.resources.hueUniforms.uniforms.uPremultiplied];
    };
    expect(quality(vis._sprite)).toEqual([1, 0]);
    const source = new ImageSource({ resource: document.createElement('canvas'), resolution: 4 });
    const art = new Texture({ source });
    art._uoGfxV2 = true;
    textures.set('original', art);
    assets.mobileFrameTextureSync.mockReturnValue({ texture: art, w: 24, h: 60, cx: 12, cy: -4, frameCount: 5 });
    assets.mobileRevision++;
    tick();
    expect(quality(vis._sprite)).toEqual([2, 1]);
    expect(quality(vis._equipSprites.get(22))).toEqual([2, 1]);
    assets.graphicsVersion = 'classic';
    tick();
    expect(quality(vis._sprite)).toEqual([1, 0]);
    player.hue = 0;
    tick();
    expect(vis._sprite.filters?.length ?? 0).toBe(0);
  });

  it.each(['classic', 'originals'])('shares cold lookups within one update and retries on the next in %s', (pack) => {
    enhanced();
    assets.graphicsVersion = pack;
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    for (let i = 1; i < 12; i++) join(i);
    const garments = [...player.equipment.values()].map((item) => item.itemId);
    const reads = () => assets.mobileFrameTextureSync.mock.calls.map(([id]) => id).sort((a, b) => a - b);
    waiting.add(400);
    waiting.add(522);
    tick();
    expect(reads()).toEqual([400]);

    waiting.delete(400);
    assets.mobileFrameTextureSync.mockClear();
    tick();
    expect(reads()).toEqual([400, ...garments]);
    for (const mob of bodies) expect(renderer.sprites.get(mob.serial)._sprite).toBeNull();

    waiting.delete(522);
    assets.mobileFrameTextureSync.mockClear();
    tick();
    expect(reads()).toEqual(garments);
    for (const mob of bodies) {
      const visual = renderer.sprites.get(mob.serial);
      expect(visual._sprite.visible).toBe(true);
      expect(visual._equipSprites.size).toBe(garments.length);
      expect(visual._equipSprites.get(22).visible).toBe(true);
    }
  });
  it('retries a missing layer on independent sprite ticks outside the scene update', () => {
    enhanced();
    waiting.add(522);
    const visual = tick();
    visual.tick(0, player, true, false, clock + 16);
    expect(visual._sprite).toBeNull();
    waiting.clear();
    visual.tick(0, player, true, false, clock + 32);
    expect(visual._sprite.visible).toBe(true);
    expect(visual._equipSprites.get(22).visible).toBe(true);
  });
  it('shares the first complete pose while keeping each facing and dye on its own sprites', () => {
    enhanced();
    assets.huesTexture = Texture.WHITE;
    assets.huesMeta = { count: 1024 };
    const other = join(1);
    player.direction = 0;
    other.direction = 6;
    player.hue = 12;
    other.hue = 27;
    player.equipment.get(22).hue = 73;
    other.equipment.get(22).hue = 94;
    const first = tick();
    const second = renderer.sprites.get(other.serial);
    const hue = (sprite) => sprite.filters[0].resources.hueUniforms.uniforms.uHueIndex + 1;
    const a = first._equipSprites.get(22);
    const b = second._equipSprites.get(22);
    expect(first._sprite.texture).toBe(second._sprite.texture);
    expect(a.texture).toBe(b.texture);
    expect([first._sprite.scale.x, second._sprite.scale.x, a.scale.x, b.scale.x]).toEqual([-1, 1, -1, 1]);
    expect([hue(first._sprite), hue(second._sprite), hue(a), hue(b)]).toEqual([12, 27, 73, 94]);
    expect(frameCalls).toBe(1 + player.equipment.size);
  });
  it('keeps distinct art contexts and wearer cycle lengths separate for the same garment', () => {
    enhanced();
    assets.graphicsVersion = 'originals';
    join(1).body = 401;
    join(2).body = 605;
    join(3).body = 605;
    const shared = {};
    const alternate = {};
    vi.spyOn(assets, 'equipmentArtContext').mockImplementation((_body, wearer) =>
      wearer === 401 ? alternate : shared,
    );
    const lookup = assets.mobileFrameTextureSync.getMockImplementation();
    assets.mobileFrameTextureSync.mockImplementation((body, group, direction, frame, context, count) => {
      const result = lookup(body, group, direction, frame);
      if (body === 605) result.frameCount = 8;
      if (body === 522) result.cx = context === alternate ? 6 : count === 8 ? 18 : 12;
      return result;
    });
    tick();
    const anchors = bodies.map((mob) => renderer.sprites.get(mob.serial)._equipSprites.get(22).anchor.x);
    expect(anchors).toEqual([0.5, 0.25, 0.75, 0.75]);
    expect(assets.mobileFrameTextureSync.mock.calls.filter(([body]) => body === 522)).toHaveLength(3);
  });
  it('keeps animation phases, actions and directions independent across a mixed arrival', () => {
    // The player entered 100 ms earlier, so only that idle pose advances a frame.
    renderer.update(0.1, (clock += 100));
    join(1);
    join(2).warMode = true;
    join(3).direction = 6;
    join(4);
    frameCalls = 0;
    renderer.update(0.1, (clock += 100));
    const poses = ['4/1/1', '4/1/0', '7/1/0', '4/3/0', '4/1/0'];
    for (const [i, pose] of poses.entries()) {
      const visual = renderer.sprites.get(serial + i);
      expect(visual._sprite.texture).toBe(textures.get('400/' + pose));
      expect(visual._equipSprites.get(22).texture).toBe(textures.get('522/' + pose));
    }
    expect(frameCalls).toBe(4 * (1 + player.equipment.size));
  });
  it.each(['classic', 'originals'])('reuses unchanged equipment at a crowded stop in %s', (pack) => {
    assets.graphicsVersion = pack;
    for (let i = 1; i < 72; i++) join(i);
    const visual = tick();
    expect(renderer.sprites.size).toBe(72);
    for (let i = 0; i < 8; i++) tick();
    frameCalls = 0;
    const start = performance.now();
    for (let i = 0; i < 120; i++) tick();
    if (process.env.NODEUO_PLAZA) console.log(pack, frameCalls, (performance.now() - start).toFixed(2));
    expect(frameCalls).toBe(0);
    player.direction = 2;
    tick();
    expect(visual._equipSprites.get(22).scale.x).toBe(-1);
    world.equipOnMobile(player, 22, { serial: 0x40100022, itemId: 522, hue: 73 });
    tick();
    expect(visual._equipSprites.get(22)._uoMobileDye).toBe(73);
  });
  it.each(['classic', 'originals'])(
    'publishes the first cloth and body together in %s without waiting indefinitely',
    (pack) => {
      enhanced();
      assets.graphicsVersion = pack;
      waiting.add(522);
      const vis = tick();
      expect(vis._sprite).toBeNull();
      waiting.clear();
      tick();
      expect(vis._sprite.visible).toBe(true);
      expect(vis._equipSprites.get(22).visible).toBe(true);
      const late = join(1);
      waiting.add(522);
      tick();
      tick(65);
      const delayed = renderer.sprites.get(late.serial);
      expect(delayed._sprite.visible).toBe(true);
      expect(delayed._equipSprites.has(22)).toBe(false);
      waiting.clear();
      tick();
      expect(delayed._equipSprites.get(22).visible).toBe(true);
    },
  );
  it('does not delay a combatant for an optional layer', () => {
    enhanced();
    player.warMode = true;
    waiting.add(522);
    expect(tick()._sprite.visible).toBe(true);
  });

  it('keeps the previous Originals outfit through a cold turn and releases it on the correct facing', () => {
    assets.graphicsVersion = 'originals';
    vi.spyOn(player, 'tickMoveStep').mockReturnValue(true);
    vi.spyOn(assets, 'isMobileCycleLoading').mockImplementation(id => waiting.has(id));
    player.direction = 2;
    const vis = tick();
    const body = vis._sprite.texture;
    const cloak = vis._equipSprites.get(22);
    expect(vis._sprite.scale.x).toBe(-1);
    waiting.add(522);
    player.direction = 6;
    tick();
    tick(200);
    expect(vis._sprite.texture).toBe(body);
    expect(cloak.visible).toBe(true);
    expect(cloak.scale.x).toBe(-1);
    waiting.clear();
    tick();
    expect(vis._equipDirection).toBe(3);
    expect(vis._sprite.scale.x).toBe(1);
    expect(cloak.scale.x).toBe(1);
    expect(vis._sprite.texture).toBe(textures.get('400/0/3/0'));
    expect(cloak.texture).toBe(textures.get('522/0/3/0'));
  });
  it.each([9, 16, 20])('holds a dressed pose while combat group %i streams and starts every layer together', action => {
    const vis = tick();
    const before = vis._sprite.texture;
    const outfit = vis._equipSprites.get(22);
    const previousLayer = outfit.texture;
    waiting.add(503);
    waiting.add(522);
    assets.prefetchMobileCycle.mockClear();
    bus.emit('anim:custom', { serial, action, frameCount: 5 });
    tick();
    expect(vis._sprite.texture).toBe(before);
    expect(outfit.visible).toBe(true);
    expect(outfit.texture).toBe(previousLayer);
    for (const body of [503, 522]) {
      expect(assets.prefetchMobileCycle).toHaveBeenCalledWith(body, action, 1, 400);
    }
    waiting.clear();
    tick(50);
    expect(vis._sprite.texture).toBe(textures.get('400/' + action + '/1/0'));
    expect(outfit.texture).toBe(textures.get('522/' + action + '/1/0'));
    expect(outfit.visible).toBe(true);
  });

  it('bounds a late combat layer without stopping the clock or delaying an interrupted animation', () => {
    const vis = tick();
    const before = vis._sprite.texture;
    waiting.add(522);
    bus.emit('anim:custom', { serial, action: 9, frameCount: 7 });
    tick();
    expect(vis._sprite.texture).toBe(before);
    renderer.update(0.07, (clock += 70));
    expect(vis._sprite.texture).toBe(before);
    renderer.update(0.06, (clock += 60));
    expect(vis._sprite.texture).toBe(textures.get('400/9/1/1'));
    waiting.clear();
    tick();
    expect(vis._equipSprites.get(22).texture).toBe(textures.get('522/9/1/1'));
    waiting.add(522);
    bus.emit('mobile:death-anim', { serial, running: false });
    tick();
    expect(vis._equipGroup).toBe(21);
  });

  it('keeps the previous outfit during a slow war stance download without blocking a ready swing', () => {
    const vis = tick();
    const before = vis._sprite.texture;
    waiting.add(522);
    vi.spyOn(assets, 'isMobileCycleLoading').mockImplementation((id, group) => id === 522 && group === 7);
    player.warMode = true;
    tick();
    tick(225);
    expect(vis._sprite.texture).toBe(before);
    expect(vis._equipSprites.get(22).visible).toBe(true);
    waiting.clear();
    bus.emit('anim:custom', { serial, action: 9, frameCount: 7 });
    tick();
    expect(vis._sprite.texture).toBe(textures.get('400/9/1/0'));
    expect(vis._equipSprites.get(22).texture).toBe(textures.get('522/9/1/0'));
  });

  it('waits past the grace period only for an active remote combat download and joins the current frame', () => {
    const remote = join(1);
    tick();
    const vis = renderer.sprites.get(remote.serial);
    const before = vis._sprite.texture;
    waiting.add(522);
    const loading = vi.spyOn(assets, 'isMobileCycleLoading').mockImplementation(body => body === 522);
    bus.emit('anim:custom', { serial: remote.serial, action: 16, frameCount: 7 });
    tick();
    for (let i = 0; i < 3; i++) renderer.update(0.09, (clock += 90));
    expect(loading).toHaveBeenCalledWith(522, 16, 1, 400);
    expect(vis._sprite.texture).toBe(before);
    expect(vis._equipSprites.get(22).visible).toBe(true);
    waiting.clear();
    loading.mockReturnValue(false);
    tick();
    expect(vis._sprite.texture).toBe(textures.get('400/16/1/2'));
    expect(vis._equipSprites.get(22).texture).toBe(textures.get('522/16/1/2'));
  });

  it.each([[16, 522], [9, 400]])('presents the entire late local group %i once inside the original deadline', (action, cold) => {
    const vis = tick();
    const before = vis._sprite.texture;
    waiting.add(cold);
    vi.spyOn(assets, 'isMobileCycleLoading').mockImplementation(body => waiting.has(body));
    bus.emit('anim:custom', { serial, action, frameCount: 7 });
    tick();
    for (let i = 0; i < 4; i++) renderer.update(0.1, (clock += 100));
    expect(vis._sprite.texture).toBe(before);
    expect(vis._equipSprites.get(22).visible).toBe(true);
    waiting.clear();
    renderer.update(0.055, (clock += 55));
    for (let frame = 0; frame < 7; frame++) {
      expect(vis._sprite.texture).toBe(textures.get('400/' + action + '/1/' + frame));
      expect(vis._equipSprites.get(22).texture).toBe(textures.get('522/' + action + '/1/' + frame));
      expect(vis._anim.action).toBe(action);
      renderer.update(frame === 0 ? 0.061 : 0.06, (clock += frame === 0 ? 61 : 60));
    }
    expect(vis._anim.action).toBe('idle');
    expect(vis._anim._customDelayMs).toBe(0);
  });

  it.each([[675, 9, 5], [1750, 'idle', 0]])('does not replay a local attack after a %i ms stall', (ms, action, frame) => {
    const vis = tick();
    waiting.add(400);
    bus.emit('anim:custom', { serial, action: 9, frameCount: 7 });
    tick();
    waiting.clear();
    renderer.update(ms / 1000, (clock += ms));
    expect(vis._anim.action).toBe(action);
    expect(vis._equipFrame).toBe(frame);
    expect(vis._equipGroup).toBe(action === 'idle' ? 4 : 9);
  });

  it('drops the pending opening when a fresh action with scripted timing replaces it', () => {
    const vis = tick();
    waiting.add(400);
    bus.emit('anim:custom', { serial, action: 9, frameCount: 7 });
    tick();
    bus.emit('anim:custom', { serial, action: 16, frameCount: 7, delay: 80 });
    for (let i = 0; i < 3; i++) renderer.update(0.08, (clock += 80));
    waiting.clear();
    tick();
    expect(vis._equipGroup).toBe(16);
    expect(vis._equipFrame).toBe(3);
    expect(vis._anim._customDelayMs).toBe(80);
  });

  it('keeps the outfit visible through a late idle fidget and lets combat interrupt it immediately', () => {
    const vis = tick();
    const before = vis._sprite.texture;
    waiting.add(522);
    vis._anim._idleFidgetIn = 0;
    for (let i = 0; i < 5; i++) renderer.update(0.1, (clock += 100));
    expect(vis._anim.action).toBe('fidget');
    expect(vis._sprite.texture).toBe(before);
    expect(vis._equipSprites.get(22).visible).toBe(true);
    waiting.clear();
    bus.emit('anim:custom', { serial, action: 20, frameCount: 5 });
    tick();
    expect(vis._sprite.texture).toBe(textures.get('400/20/1/0'));
    expect(vis._equipSprites.get(22).texture).toBe(textures.get('522/20/1/0'));
  });

  it('holds a complete mount through a cold turn and remaps stride before display', () => {
    enhanced();
    mount();
    const vis = tick();
    expect(vis._mountSprite.alpha).toBe(1);
    const body = vis._sprite.texture,
      horse = vis._mountSprite.texture;
    waiting.add(200);
    player.direction = 6;
    tick();
    expect(vis._sprite.texture).toBe(body);
    expect(vis._mountSprite.texture).toBe(horse);
    expect(vis._mountSprite.visible).toBe(true);
    waiting.clear();
    tick();
    expect(vis._sprite.texture).not.toBe(body);
    expect(vis._mountSprite.texture).not.toBe(horse);
    vis.markMoving(clock, true, 100);
    vis._anim.frame = 3;
    tick();
    expect(vis._mountAnim.frame).toBe(vis._anim.frame * 2);
    expect(vis._mountAnim.frame).toBeGreaterThan(0);
    tick(90);
    expect(vis._mountAnim.action).toBe('idle');
    expect(vis._anim.action).toBe('idle');
  });
  it('prepares distinct nearby poses before gear, bounding both and keeping room for the player', async () => {
    assets.mobilesAtlas = { bodies: {} };
    const frame = vi.spyOn(assets, 'mobileFrameTexture').mockResolvedValue(null);
    for (let i = 0; i < 48; i++) {
      const m = join(i + 1);
      m.body = [400, 401, 605, 606][Math.floor(i / 12)];
      m.direction = i % 8;
      bus.emit('mobile:incoming', m);
    }
    player.body = 606;
    bus.emit('mobile:incoming', player);
    await Promise.resolve();
    const requests = frame.mock.calls;
    const poses = requests.filter(([, , , , context]) => context === false);
    expect(poses).toEqual(requests.slice(0, 13));
    expect(new Set(poses.map(pose => pose.join('/'))).size).toBe(13);
    expect(poses.some(([id]) => id === player.body)).toBe(true);
    expect(requests.length - poses.length).toBeLessThanOrEqual(5 * player.equipment.size);
    expect(requests.some(([, , , , wearer]) => wearer === player.body)).toBe(true);
    // The limit on speculative outfits must not suppress a later arrival.
    frame.mockClear();
    bus.emit('mobile:incoming', bodies[5]);
    await Promise.resolve();
    expect(frame.mock.calls.some(([, , , , wearer]) => wearer === 400)).toBe(true);
  });
  it('prepares compact strides once for the current player after the outfit, skipping bystanders and turns', async () => {
    assets.mobilesAtlas = { bodies: {} };
    assets._classicMovement = { shards: new Map([[0, {}]]) };
    const gate = Promise.withResolvers();
    vi.spyOn(assets, 'mobileFrameTexture').mockReturnValue(gate.promise);
    const warm = vi.spyOn(assets, 'prepareClassicStride').mockResolvedValue();
    const other = join(1);
    other.body = 401;
    bus.emit('mobile:incoming', other);
    bus.emit('mobile:incoming', player);
    await Promise.resolve();
    expect(warm).not.toHaveBeenCalled();
    gate.resolve(null);
    await vi.waitFor(() => expect(warm).toHaveBeenCalledTimes(2 * (1 + player.equipment.size)));
    expect(warm).toHaveBeenCalledWith(400, 0, 1, false);
    expect(warm).toHaveBeenCalledWith(522, 2, 1, 400);
    expect(warm.mock.calls.some(([id, , , wearer]) => id === 401 || wearer === 401)).toBe(false);
    warm.mockClear();
    player.direction = 6;
    renderer.preparation.observe(player);
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(warm).not.toHaveBeenCalled();
    player.warMode = true;
    renderer.preparation.observe(player);
    await vi.waitFor(() => expect(warm).toHaveBeenCalledTimes(1 + player.equipment.size));
    expect(warm).toHaveBeenCalledWith(400, 15, 3, false);
  });
  it('abandons pending stride work when the old outfit is replaced', async () => {
    assets.mobilesAtlas = { bodies: {} };
    assets._classicMovement = { shards: new Map([[0, {}]]) };
    const gate = Promise.withResolvers();
    vi.spyOn(assets, 'mobileFrameTexture').mockReturnValue(gate.promise);
    const warm = vi.spyOn(assets, 'prepareClassicStride').mockResolvedValue();
    bus.emit('mobile:incoming', player);
    await Promise.resolve();
    player._equipmentRevision++;
    gate.resolve(null);
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(warm).not.toHaveBeenCalled();
  });
  it('prepares just the final arrival and the predicted resting bank before the first stop', async () => {
    assets.mobilesAtlas = { bodies: {} };
    const frame = vi.spyOn(assets, 'mobileFrameTexture').mockResolvedValue(null);
    bus.emit('mobile:incoming', player);
    mount();
    bus.emit('mobile:equip', { mobile: player.serial });
    bus.emit('mobile:equip', { mobile: player.serial });
    await Promise.resolve();
    expect(frame.mock.calls.filter(([body]) => body === 400)).toEqual([[400, 25, 1, 0, false]]);
    expect(frame).toHaveBeenCalledWith(522, 25, 1, 0, 400);
    expect(frame.mock.calls.some(([body]) => body === 200)).toBe(true);
    frame.mockClear();
    tick();
    await Promise.resolve();
    expect(frame).not.toHaveBeenCalled();
    player.direction = 6;
    tick();
    await Promise.resolve();
    expect(frame).toHaveBeenCalledWith(400, 25, 3, 0, false);
  });
  it('reuses fully authored Originals frames and drops them on a new art index', () => {
    const file = '/custom/nodeuo-originals/fits/fit-400-aaaaaaaaaaaaaaaa.json';
    const frames = {};
    const before = {
      _originalArt: assets._originalArt,
      _originalWearableManifests: assets._originalWearableManifests,
      _mobileTextures: assets._mobileTextures,
    };
    try {
      assets.graphicsVersion = 'originals';
      assets._originalArt = { wearableFits: { 400: { file } } };
      assets._originalWearableManifests = new Map([[file, { fit: { file, wearer: 400, frames } }]]);
      assets._mobileTextures = new Map();
      vi.spyOn(assets, 'mobileRenderBody').mockImplementation((body) => body);
      vi.spyOn(assets, 'isNonVisualEquipment').mockReturnValue(false);
      for (const id of [400, ...[...player.equipment.values()].map((item) => item.itemId)]) {
        const rows = [];
        for (let i = 0; i < 5; i++) {
          const row = {
            file: '/custom/nodeuo-originals/art/400-' + id + '-' + i + '.png',
            scale: 4,
            w: 24,
            h: 60,
            cx: 12,
            cy: -4,
          };
          const texture = new Texture({ source: Texture.WHITE.source });
          textures.set(row.file, texture);
          assets._mobileTextures.set('wearable-fit:' + file + ':400:' + id + ':4:1:' + i, {
            ...row,
            texture,
          });
          rows.push(row);
        }
        frames[id] = { 4: { 1: rows } };
      }
      const vis = tick();
      expect(vis._sprite.texture).toBe(textures.get('/custom/nodeuo-originals/art/400-400-0.png'));
      expect(vis._equipSprites.get(22).texture).toBe(
        textures.get('/custom/nodeuo-originals/art/400-522-0.png'),
      );
      assets.resolveEquipAnim.mockClear();
      tick();
      expect(assets.resolveEquipAnim).not.toHaveBeenCalled();
      assets._originalArt = {};
      tick();
      expect(vis._resolvedFit).toBeNull();
      expect(vis._equipSprites.get(22).texture).toBe(textures.get('522/4/1/0'));
    } finally {
      Object.assign(assets, before);
    }
  });

  it('uses a fitted Originals walk without downloading an extra wardrobe during a cold turn', () => {
    const file = '/custom/nodeuo-originals/fits/fit-400-aaaaaaaaaaaaaaaa.json';
    const frames = {};
    const saved = {
      _originalArt: assets._originalArt, _mobileTextures: assets._mobileTextures,
      _originalWearableManifests: assets._originalWearableManifests,
      _originalWearableTextureLoads: assets._originalWearableTextureLoads,
    };
    try {
      assets.graphicsVersion = 'originals';
      const vis = tick();
      const standing = vis._sprite.texture;
      assets._originalArt = { wearableFits: { 400: { file } } };
      assets._originalWearableManifests = new Map([[file, { fit: { file, wearer: 400, frames } }]]);
      assets._mobileTextures = new Map();
      vi.spyOn(assets, 'mobileRenderBody').mockImplementation(body => body);
      vi.spyOn(assets, 'isNonVisualEquipment').mockReturnValue(false);
      vi.spyOn(player, 'tickMoveStep').mockReturnValue(true);
      player.direction = 6;
      const key = (id, frame) => 'wearable-fit:' + file + ':400:' + id + ':0:3:' + frame;
      for (const id of [400, ...[...player.equipment.values()].map(item => item.itemId)]) {
        const rows = Array.from({ length: 5 }, (_, i) => {
          const row = { file: '/custom/nodeuo-originals/art/' + id + '-' + i + '.png', scale: 4, w: 24, h: 60, cx: 12, cy: -4 };
          const texture = new Texture({ source: Texture.WHITE.source });
          textures.set(key(id, i), texture);
          assets._mobileTextures.set(key(id, i), { ...row, texture });
          return row;
        });
        frames[id] = { 0: { 3: rows } };
      }
      const cloak = key(522, 0), late = assets._mobileTextures.get(cloak);
      const next = assets._mobileTextures.get(key(522, 1));
      assets._originalWearableTextureLoads = new Map();
      for (let frame = 0; frame < 5; frame++) {
        assets._mobileTextures.delete(key(522, frame));
        assets._originalWearableTextureLoads.set(key(522, frame), Promise.resolve());
      }
      assets.mobileFrameTextureSync.mockClear();
      tick();
      expect(vis._sprite.texture).toBe(standing);
      expect(vis._equipSprites.get(22).visible).toBe(true);
      assets._mobileTextures.set(cloak, late);
      tick();
      expect(vis._sprite.texture).toBe(textures.get(key(400, 0)));
      expect(vis._equipSprites.get(22).texture).toBe(late.texture);
      expect(assets.mobileFrameTextureSync.mock.calls.map(([id]) => id)).toEqual([400]);

      // The next cloak is late. Its previous complete pose may be used for
      // this facing only, without shifting the gait clock or a new garment.
      player.offsetStartAt = clock;
      player.offsetEndAt = clock + 400;
      renderer.update(0.09, (clock += 90));
      expect(vis._anim.frame).toBe(1);
      expect(vis._equipFrame).toBe(0);
      expect(vis._sprite.texture).toBe(textures.get(key(400, 0)));
      expect(vis._equipSprites.get(22).texture).toBe(late.texture);
      // The garment arrives within the current step. Publish the exact
      // pose together, without waiting for another movement or equipment event.
      assets._mobileTextures.set(key(522, 1), next);
      assets._originalWearableTextureLoads.delete(key(522, 1));
      tick();
      expect(vis._anim.frame).toBe(1);
      expect(vis._equipFrame).toBe(1);
      expect(vis._sprite.texture).toBe(textures.get(key(400, 1)));
      expect(vis._equipSprites.get(22).texture).toBe(next.texture);
      assets.resolveEquipAnim.mockClear();
      tick();
      expect(assets.resolveEquipAnim).not.toHaveBeenCalled();
      world.equipOnMobile(player, 22, { serial: 0x40100022, itemId: 523, hue: 11 });
      tick();
      expect(vis._anim.frame).toBe(1);
      expect(vis._equipFrame).toBe(1);
      expect(vis._equipSprites.get(22).texture).toBe(textures.get('523/0/3/1'));
      expect(vis._equipSprites.get(22)._uoMobileDye).toBe(11);
    } finally {
      Object.assign(assets, saved);
    }
  });
  it('rechecks native frames after a same-pack art revision', () => {
    const vis = tick();
    frameCalls = 0;
    tick();
    expect(frameCalls).toBe(0);
    assets.mobileRevision++;
    tick();
    expect(frameCalls).toBe(11);
    expect(vis._equipSprites.size).toBe(10);
  });
  it('retires long-hidden actors in bounded slices without losing world state', () => {
    for (let i = 1; i <= 12; i++) join(i);
    tick();
    const old = renderer.sprites.get(serial + 1);
    for (const mob of bodies.slice(1)) {
      mob.x = 120;
      world.reindexMobile(mob, 0, 0, mob.map);
    }
    tick();
    expect(old.container.visible).toBe(false);
    tick(8100);
    expect(renderer.sprites.size).toBe(5);
    expect(old.container.destroyed).toBe(true);
    tick();
    expect(renderer.sprites.size).toBe(1);
    expect(world.mobiles.get(serial + 1)).toBe(bodies[1]);
    bodies[1].x = 0;
    world.reindexMobile(bodies[1], 120, 0, 1);
    tick();
    expect(renderer.sprites.get(serial + 1)._equipSprites.size).toBe(10);
  });
  it('keeps focus and combat distinct and respects an explicit 0xAA clear', () => {
    enhanced();
    const npc = join(1);
    targetManager.lastAttack = null;
    targetManager.lastTarget = { serial: npc.serial };
    tick();
    const vis = renderer.sprites.get(npc.serial);
    expect(vis._haloStyle).toBe('selected');
    const halo = vis._combatHalo;
    targetManager.confirmAttack(npc.serial);
    tick();
    expect(vis._haloStyle).toBe('attack');
    expect(vis._combatHalo).toBe(halo);
    targetManager.confirmAttack(0);
    tick();
    expect(vis._haloStyle).toBe('selected');
    targetManager.lastTarget = null;
    tick();
    expect(halo.visible).toBe(false);
  });
});
