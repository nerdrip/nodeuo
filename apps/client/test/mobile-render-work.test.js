// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Container, Graphics, ImageSource, Texture } from 'pixi.js';
import { assets } from '../src/assets/asset-manager.js';
import { detectChairUnder, MobileRenderer } from '../src/renderer/mobile-renderer.js';
import { world } from '../src/world/world.js';

const frame = { w: 24, h: 60, cx: 12, cy: -4, frameCount: 1 };
const serial = 0x7ffc;
const previous = { player: world.player, sun: world.sun, graphics: assets.graphicsVersion };
let renderer;
let original;

function actor() {
  assets.graphicsVersion = 'classic';
  world.sun = { skew: 0.5, height: 0.5, opacity: 0.45 };
  world.player = Object.assign(world.ensureMobile(serial), { body: 400, map: 1, isPlayer: true });
  vi.spyOn(assets, 'mobileFrameTextureSync').mockReturnValue({ ...frame, texture: Texture.WHITE });
  renderer = new MobileRenderer(new Container());
  renderer.update(0, 1000);
  const sprite = renderer.sprites.get(serial);
  sprite._updateShadow(frame, false);
  sprite._updateAura(0xffcc00, false, true, 0);
  sprite._updateCombatHalo(true, true, 0);
  return sprite;
}

afterEach(() => {
  renderer?.destroy();
  renderer = null;
  original?.destroy(true);
  original = null;
  world.removeEntity(serial);
  world.player = previous.player;
  world.sun = previous.sun;
  assets.graphicsVersion = previous.graphics;
  vi.restoreAllMocks();
});

describe('2D mobile rendering work', () => {
  it('projects cropped Originals people around the foot pivot through turns and changes of frame margins', () => {
    const sprite = actor();
    world.player.body = 606;
    assets.graphicsVersion = 'originals';
    original = new Texture({ source: new ImageSource({ resource: document.createElement('canvas'), resolution: 4 }) });
    original._uoGfxV2 = true;
    const positions = sprite._shadow.geometry.getBuffer('aPosition');
    for (const [direction, w, h, cx, cy] of [[6, 24, 61, 13, -5], [0, 24, 61, 13, -5], [1, 26, 60, 10, -2]]) {
      world.player.direction = direction;
      assets.mobileFrameTextureSync.mockReturnValue({ texture: original, frameCount: 1, w, h, cx, cy });
      renderer.update(0, 1016);
      const [x0, y0, x1, , x2, y2] = positions.data;
      const u = (direction < 3 ? w - cx : cx) / w;
      const v = (h + cy) / h;
      expect(x0 + u * (x1 - x0) + v * (x2 - x0)).toBeCloseTo(0);
      expect(y0 + v * (y2 - y0)).toBeCloseTo(0);
    }
    world.player.body = 200;
    renderer.update(0, 1032);
    expect([...positions.data].slice(4)).toEqual([-10, -8, 16, -8]);
  });

  it('pulses existing rings without rebuilding geometry or uploading unchanged shadows', () => {
    const sprite = actor();
    world.sun.skew = 1 / 7;
    world.sun.height = 1 / 9;
    sprite._updateShadow(frame, false);
    const positions = vi.spyOn(sprite._shadow.geometry.getBuffer('aPosition'), 'update');
    const uvs = vi.spyOn(sprite._shadow.geometry.getBuffer('aUV'), 'update');
    const ellipses = vi.spyOn(Graphics.prototype, 'ellipse');
    for (let i = 1; i <= 120; i++) {
      sprite._updateShadow(frame, false);
      sprite._updateAura(0xffcc00, false, true, i * 16);
      sprite._updateCombatHalo(true, true, i * 16);
    }
    expect({
      positionUploads: positions.mock.calls.length,
      uvUploads: uvs.mock.calls.length,
      ellipsesDrawn: ellipses.mock.calls.length,
    }).toEqual({ positionUploads: 0, uvUploads: 0, ellipsesDrawn: 0 });
    const pulse = 0.5 + 0.5 * Math.sin(120 * 16 / 320);
    expect(sprite._aura.children[0].alpha).toBeCloseTo(0.25 + 0.15 * pulse);
    expect(sprite._aura.children[1].alpha).toBeCloseTo(0.5 + 0.2 * pulse);
    expect(sprite._combatHalo.alpha).toBeCloseTo(0.7 + 0.2 * Math.sin(120 * 16 / 280));
    sprite._updateAura(null, false, false, 2000);
    sprite._updateCombatHalo(false, true, 2000);
    expect(sprite._aura.visible).toBe(false);
    expect(sprite._combatHalo.visible).toBe(false);
    sprite._updateAura(0xffcc00, true, true, 2016);
    expect(sprite._aura.visible).toBe(true);
    expect(sprite._aura.tint).toBe(0x40c0ff);
  });

  it('updates UVs on mirroring, vertices on projection or frame changes, and opacity independently', () => {
    const sprite = actor();
    const pos = sprite._shadow.geometry.getBuffer('aPosition');
    const uv = sprite._shadow.geometry.getBuffer('aUV');
    const positions = vi.spyOn(pos, 'update');
    const uvs = vi.spyOn(uv, 'update');
    world.sun.opacity = 0.25;
    sprite._updateShadow(frame, true);
    expect(sprite._shadow.alpha).toBeCloseTo(0.25);
    expect(positions).not.toHaveBeenCalled();
    expect(uvs).toHaveBeenCalledTimes(1);
    expect([...uv.data]).toEqual([1,0,0,0,1,1,0,1]);
    world.sun.skew = -0.5;
    sprite._updateShadow(frame, true);
    expect(positions).toHaveBeenCalledTimes(1);
    expect(pos.data[0]).toBe(-42);
    sprite._updateShadow({ ...frame, w: 30 }, true);
    expect(positions).toHaveBeenCalledTimes(2);
    expect(uvs).toHaveBeenCalledTimes(1);
    expect(pos.data[6]).toBe(18);
    sprite._updateShadow(null, false);
    expect(sprite._shadow.visible).toBe(false);
    sprite._updateShadow(frame, false);
    expect(sprite._shadow.visible).toBe(true);
    expect([...uv.data]).toEqual([0,0,1,0,0,1,1,1]);
  });

  it('reads static rows once per decoded block for every NPC and honours replacements', () => {
    let rowsRead = 0;
    const block = new Proxy(Array.from({ length: 64 }, (_, i) => ({
      x: i % 8, y: Math.floor(i / 8), id: i === 63 ? 0x0b4e : 0x0fb4,
    })), {
      get(target, key) {
        if (typeof key === 'string' && key !== 'length') rowsRead++;
        return target[key];
      },
    });
    const lookup = vi.spyOn(assets, 'staticsAt').mockReturnValue(block);
    for (let frame = 0; frame < 120; frame++) {
      for (let i = 0; i < 64; i++) {
        const sitting = detectChairUnder({ x: i % 8, y: Math.floor(i / 8) });
        if (sitting !== (i === 63)) throw Error('Incorrect chair position');
      }
    }
    expect(rowsRead).toBe(64);
    lookup.mockReturnValue([{ x: 7, y: 7, id: 0x0fb4 }]);
    expect(detectChairUnder({ x: 7, y: 7 })).toBe(false);
  });
});
