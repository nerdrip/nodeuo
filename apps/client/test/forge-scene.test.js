// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import { Container, Sprite, Texture } from 'pixi.js';
import { acceptRegionalScene, regionalScene } from '../src/world/regional-scene.js';
import { RegionalAudio } from '../src/managers/regional-audio.js';
import { ForgeFires } from '../src/renderer/forge-fires.js';
import { lightPoints } from '../src/renderer/light-points.js';

const now = 1800000000000;
const point = { x: 2561, y: 487, z: 0, serial: 0x40000001, order: 0 };
const packet = (at, phase = 'relit', hearths = [point]) => ({
  at, viewer: 7, map: 1, fronts: [], scars: [],
  forges: { phase, litAt: phase === 'relit' ? now : 0, hearths },
});
const setup = () => ({
  mapId: 1, player: { x: 2563, y: 487, z: 0, serial: 7 },
  items: new Map([[point.serial, { ...point, itemId: 0xfb1, map: 1 }]]),
});

describe('Minoc smithy', () => {
  it('uses the server clock across snapshots, reconnects and expired visibility', () => {
    const w = setup();
    expect(acceptRegionalScene(w, packet(now - 100, 'banked'), now + 900)).toBe(true);
    expect(w.minocForges.hearths[0].heat).toBe(0);
    acceptRegionalScene(w, packet(now), now + 1000);
    regionalScene(w, now + 1750);
    expect(w.minocForges.hearths[0].heat).toBeCloseTo(.5);
    regionalScene(w, now + 2800);
    expect(w.minocForges.hearths[0]).toMatchObject({ heat: 1, flare: 1 });
    expect(acceptRegionalScene(w, packet(now - 90, 'banked'), now + 2800)).toBe(false);
    const joined = setup();
    acceptRegionalScene(joined, packet(now + 8000), now + 9000);
    expect(joined.minocForges.hearths[0]).toMatchObject({ heat: 1, flare: 0 });
    regionalScene(joined, now + 21500);
    expect(joined.minocForges.phase).toBe('working');
    regionalScene(joined, now + 29500);
    expect(joined.minocForges).toBeNull();
    w.items.clear();
    regionalScene(w, now + 3000);
    expect(w.minocForges).toBeNull();
  });

  it('discards duplicate, invalid and hidden fireboxes and clears them across facets', () => {
    const w = setup();
    for (const hearths of [[point, point], [{ ...point, serial: 1 }], [{ ...point, x: -1 }]]) {
      acceptRegionalScene(w, packet(now, 'working', hearths), now);
      expect(w.minocForges).toBeNull();
    }
    const it = w.items.get(point.serial);
    for (const change of [{ parent: 8 }, { hidden: true }, { x: 2562 }, { map: 0 }, { itemId: 0x19b9 }]) {
      w.items.set(point.serial, { ...it, ...change });
      acceptRegionalScene(w, packet(now), now);
      expect(w.minocForges).toBeNull();
    }
    w.items.set(point.serial, it);
    regionalScene(w, now + 1500);
    expect(w.minocForges.hearths).toHaveLength(1);
    w.mapId = 0;
    regionalScene(w, now + 1700);
    expect(w.minocForges).toBeNull();
  });

  it('times the hammer from the first blow and never replays it on heartbeat', () => {
    const w = setup(), playAt = vi.fn(async () => {});
    const audio = new RegionalAudio({ playAt });
    const sound = { ...point, map: 1, soundId: 42, gain: .72, intervalMs: 3600 };
    const tick = t => audio.update(w, [sound], t, { ambient: 1, exposure: 1 });
    acceptRegionalScene(w, packet(now + 500), now + 500);
    tick(0);
    tick(1250);
    expect(playAt).not.toHaveBeenCalled();
    tick(1350);
    acceptRegionalScene(w, packet(now + 2000), now + 2000);
    tick(1500);
    expect(playAt).toHaveBeenCalledTimes(1);
    for (let t = 1750; t <= 19500; t += 250) tick(t);
    expect(playAt).toHaveBeenCalledTimes(5);
    regionalScene(w, now + 19850);
    expect(w.minocForges.hearths[0].flare).toBe(0);
    w.items.clear();
    tick(20000);
    expect(audio.voices.size).toBe(0);
    expect(playAt).toHaveBeenCalledTimes(5);
  });

  it('preserves pooled sprite ownership and suppresses sparks in reduced motion', () => {
    const w = setup(), parent = new Container();
    const sprite = parent.addChild(new Sprite(Texture.WHITE));
    sprite._uoPoolGeneration = 1;
    sprite._lightId = 991;
    const effects = new ForgeFires({ parent, items: new Map([[point.serial, { sprite }]]) });
    acceptRegionalScene(w, packet(now, 'banked'), now);
    effects.tick(w.minocForges, 5, true);
    expect(lightPoints.forgePower.get(991)).toBe(0);
    expect(sprite.tint).not.toBe(0xffffff);
    acceptRegionalScene(w, packet(now + 1800), now + 1800);
    effects.tick(w.minocForges, 1800, false);
    expect(parent.children).toHaveLength(1);
    expect(sprite.tint).toBe(0xffffff);
    effects.tick(w.minocForges, 1900, true);
    expect(parent.children).toHaveLength(2);
    sprite._uoPoolGeneration++;
    sprite.tint = 0x123456;
    effects.destroy();
    expect(parent.children).toHaveLength(1);
    expect(sprite.tint).toBe(0x123456);
    expect(lightPoints.forgePower.has(991)).toBe(false);
    parent.destroy({ children: true });
  });
});
