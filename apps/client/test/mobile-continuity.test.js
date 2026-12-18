// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Container, Texture } from 'pixi.js';
import { assets } from '../src/assets/asset-manager.js';
import { world } from '../src/world/world.js';
import { MobileRenderer } from '../src/renderer/mobile-renderer.js';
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
  targetManager.lastTarget = previous.lastTarget;
  targetManager.lastAttack = previous.lastAttack;
  vi.restoreAllMocks();
});

describe('2D crowd continuity', () => {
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
