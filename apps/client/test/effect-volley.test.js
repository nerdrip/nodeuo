import { Container, Texture } from 'pixi.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { assets } from '../src/assets/asset-manager.js';
import { bus } from '../src/core/event-bus.js';
import { profile } from '../src/managers/profile-manager.js';
import { camera } from '../src/renderer/camera.js';
import { EffectRenderer } from '../src/renderer/effect-renderer.js';
import { lightPoints } from '../src/renderer/light-points.js';
import { clientPerformanceGovernor } from '../src/shared/runtime-governor.js';
import { world } from '../src/world/world.js';

const arrow = 0x36e4;
const me = { serial: 12345, x: 0, y: 0, z: 0 };
let fx, parent, settings, previous;

function spell(extra = {}) {
  bus.emit('fx:graphic', { type: 2, sx: 1, sy: 0, sz: 0, graphic: arrow, lifetime: 1000, ...extra });
}

beforeEach(() => {
  settings = { 'graphics.effectsQuality': 'low', 'graphics.atmosphereProfile': 'enhanced' };
  previous = { player: world.player, mobiles: world.mobiles, pressure: clientPerformanceGovernor.level, x: camera.cx };
  world.player = me;
  world.mobiles = new Map([[me.serial, me]]);
  clientPerformanceGovernor.level = 'nominal';
  vi.spyOn(profile, 'get').mockImplementation(key => settings[key]);
  vi.spyOn(assets, 'staticTextureSync').mockReturnValue(Texture.WHITE);
  vi.spyOn(assets, 'staticTexture').mockResolvedValue(Texture.WHITE);
  vi.spyOn(assets, 'currentAnimatedGraphic').mockImplementation((id, ms) => id + Math.floor(ms / 100));
  parent = new Container();
  fx = new EffectRenderer(parent);
});

afterEach(() => {
  fx.destroy();
  parent.destroy();
  world.player = previous.player;
  world.mobiles = previous.mobiles;
  clientPerformanceGovernor.level = previous.pressure;
  camera.cx = previous.x;
  vi.restoreAllMocks();
});

describe('2D spell volleys', () => {
  it('shares each frame but preserves individual trajectories, timing and sprite state', () => {
    for (let i = 0; i < 60; i++) spell({ type: 0, tx: 4, ty: i, tz: 0, scale: i + 1 });
    fx.tick(.11);
    expect(assets.currentAnimatedGraphic).toHaveBeenCalledTimes(2);
    expect(assets.staticTextureSync).toHaveBeenCalledTimes(2);
    expect(new Set(fx.effects.map(e => e.sprite.x)).size).toBe(60);
    expect(fx.effects[1].sprite.scale.x).toBe(2);
    spell({ renderMode: 6 });
    fx.tick(.01);
    expect(fx.effects[0]._renderedGraphic).toBe(arrow + 1);
    expect(fx.effects.at(-1)._renderedGraphic).toBe(arrow);
    expect(fx.effects.at(-1).sprite.tint).toBe(0x6688cc);
    expect(fx.effects[0].sprite.tint).toBe(0xffffff);
    expect(fx.frames.textures.size).toBe(0);
  });

  it('joins one cold request, excluding expired and recycled slots', async () => {
    const load = Promise.withResolvers();
    assets.staticTextureSync.mockReturnValue(null);
    assets.staticTexture.mockReturnValue(load.promise);
    for (let i = 0; i < 60; i++) spell({ lifetime: i === 0 ? 10 : 1000 });
    const recycled = fx.effects[0];
    fx.tick(.02);
    spell({ type: 1 });
    expect(fx.effects.at(-1)).toBe(recycled);
    expect(assets.staticTexture).toHaveBeenCalledTimes(1);
    load.resolve(Texture.WHITE);
    await load.promise;
    expect(fx.effects.filter(e => e.sprite)).toHaveLength(59);
    expect(recycled.sprite).toBeNull();
    expect(fx.frames.loads.size).toBe(0);
  });

  it('ignores a late frame after both a newer frame and a return to the last ready frame', async () => {
    const load = Promise.withResolvers();
    assets.staticTexture.mockReturnValue(load.promise);
    assets.staticTextureSync.mockImplementation(id => id === arrow + 1 ? null : Texture.WHITE);
    assets.currentAnimatedGraphic.mockImplementation((id, ms) => {
      if (ms < 100) return id;
      if (ms < 200) return arrow + 1;
      return id === arrow ? arrow + 2 : id;
    });
    spell();
    spell({ graphic: 123 });
    fx.tick(.11);
    fx.tick(.11);
    load.resolve(Texture.EMPTY);
    await load.promise;
    expect(fx.effects.map(e => e._renderedGraphic)).toEqual([arrow + 2, 123]);
    for (const e of fx.effects) expect(e.sprite.texture).toBe(Texture.WHITE);
  });

  it('cleans up a failed initial load and a pending one on scene destruction', async () => {
    assets.staticTextureSync.mockReturnValue(null);
    assets.staticTexture.mockRejectedValueOnce(Error('unavailable'));
    spell();
    spell();
    await Promise.resolve();
    expect(fx.effects).toHaveLength(0);
    spell();
    fx.destroy();
    await Promise.resolve();
    expect(parent.children).toHaveLength(0);
    expect(fx.frames.loads.size).toBe(0);
  });

  it('keeps player effects and newest remote spells through overflow and an automatic tier drop', () => {
    settings['graphics.effectsQuality'] = 'high';
    spell({ sourceSerial: me.serial });
    for (let i = 1; i <= 230; i++) spell({ sourceSerial: i });
    expect(fx.effects).toHaveLength(200);
    spell({ graphic: 0 });
    spell({ targetSerial: me.serial, sourceSerial: 500 });
    settings['graphics.effectsQuality'] = 'auto';
    clientPerformanceGovernor.level = 'critical';
    fx.tick(.01);
    expect(fx.effects.map(e => e.info.sourceSerial)).toEqual([
      me.serial, 500, ...Array.from({ length: 78 }, (_, i) => 153 + i),
    ]);
    for (let i = 0; i < 80; i++) spell({ sourceSerial: me.serial, i });
    bus.emit('fx:particle', { sx: 3, sy: 1 });
    expect(fx.effects).toHaveLength(80);
    expect(fx.effects.every((e, i) => e.info.i === i)).toBe(true);
    expect(parent.children).toHaveLength(80);
  });

  it('retains the local impact and its sound once even under a full remote volley', async () => {
    const sfx = vi.fn();
    const off = bus.on('audio:sfx', sfx);
    try {
      spell({ type: 0, targetSerial: me.serial, explodeEffect: 0x36cb, explodeSound: 77, lifetime: 50 });
      for (let i = 0; i < 110; i++) spell();
      fx.tick(.07);
      await Promise.resolve();
      for (let i = 0; i < 110; i++) spell();
      fx.tick(.05);
      expect(fx.effects[0].info.graphic).toBe(0x36cb);
      expect(sfx).toHaveBeenCalledExactlyOnceWith({ sound: 77, x: 0, y: 0, z: 0 });
    } finally { off(); }
  });

  it('reserves the light and trace budgets for on-screen effects, with the player first', () => {
    settings['graphics.effectsQuality'] = 'high';
    const initial = lightPoints._sources.size;
    for (let i = 0; i < 6; i++) spell({ sx: 100 });
    for (let i = 0; i < 8; i++) spell({ sx: 2 });
    spell({ sourceSerial: me.serial });
    fx.tick(.1);
    expect(fx.effects[0]._ember).toBeTruthy();
    expect(fx.effects[0]._trace).toBeTruthy();
    expect(fx.effects.filter(e => e._ember)).toHaveLength(3);
    expect(fx.effects.filter(e => e._trace)).toHaveLength(4);
    expect(fx.effects.slice(1, 7).every(e => !e._ember && !e._trace && e.sprite.visible)).toBe(true);
    camera.cx = 5000;
    fx.tick(.1);
    expect(fx.effects.every(e => !e._ember && !e._trace)).toBe(true);
    expect(lightPoints._sources.size).toBe(initial);
  });

  it('shares immutable lightning paths without clearing other bolts on recycle or flickering in steady mode', () => {
    settings['graphics.noFlicker'] = true;
    vi.spyOn(Math, 'random').mockReturnValue(.2);
    for (let i = 0; i < 80; i++) spell({ type: 1, sx: i, lifetime: i ? 350 : 30 });
    fx.tick(.02);
    const first = fx.effects[0]._lightning, last = fx.effects.at(-1)._lightning;
    const shared = first.context;
    expect(last.context).toBe(shared);
    expect(last.x).not.toBe(first.x);
    fx.tick(.09);
    bus.emit('fx:particle', { sx: 2, sy: 3 });
    fx.tick(.1);
    expect(fx.effects.at(-1)._burst).toBe(first);
    expect(first.context).not.toBe(shared);
    expect(last.context).toBe(shared);
    expect(shared.instructions).toHaveLength(3);
    for (const stroke of shared.instructions) {
      expect(stroke.data.path.instructions.some(p => p.action === 'poly')).toBe(true);
    }
    expect(last.alpha).toBe(1);
    fx.tick(1);
    expect(parent.children).toHaveLength(0);
    expect(shared.listenerCount('update')).toBe(0);
  });

  it.each([['low', 'fx:particle', 4], ['high', 'fx:hued-short', 6], ['high', 'fx:particle', 9]])(
    'batches the sparks of a %s %s into one stroke after both rings', (quality, event, count) => {
      settings['graphics.effectsQuality'] = quality;
      bus.emit(event, { sx: 1, sy: 0, sz: 1 });
      fx.tick(.1);
      const { instructions } = fx.effects[0]._burst.context;
      expect(instructions).toHaveLength(3);
      const sparks = instructions[2].data.path.instructions;
      expect(sparks.filter(p => p.action === 'lineTo')).toHaveLength(count);
    },
  );
});
