import { describe, it, expect } from 'vitest';
import { createDioramaEffects } from '../src/renderer/diorama-effects.js';
import { contactField } from '../src/renderer/diorama-ground.js';
import { drawGesture } from '../src/renderer/diorama-gesture.js';
import { createGeometry } from '../src/renderer/diorama-geometry.js';
function setup() {
  const player = { serial: 1, x: 500, y: 500, z: 7 };
  const world = {
    player,
    mobiles: new Map([
      [1, player],
      [2, { serial: 2, x: 504, y: 500, z: 7 }],
    ]),
    mapId: 1,
  };
  const handlers = new Map();
  const fx = createDioramaEffects(world, {
    on(key, fn) {
      handlers.set(key, fn);
      return () => handlers.delete(key);
    },
  });
  return { fx, handlers, origin: { map: 1, ox: 500, oz: 500, height: 7 } };
}
describe('First person combat feedback', () => {
  it('uses the confirmed bearing for the camera hands without steering the camera', () => {
    const { fx, handlers, origin } = setup();
    handlers.get('damage:apply')({ serial: 1, source: 2, amount: 4 });
    const now = performance.now() + 85;
    const { motion } = fx.frame(origin, now);
    expect(motion.bearing).toEqual({ x: 1, z: 0 });
    const draw = impactPush => drawGesture(createGeometry(2200), { humanoid: true, gear: {} },
      { ...motion, impactPush, impactFront: 0 });
    const left = draw(-1), right = draw(1);
    expect(left.data.some((v, i) => Math.abs(v - right.data[i]) > 0.05)).toBe(true);
    expect(fx.frame(origin, now, true).motion).toBeNull();
    fx.dispose();
  });
  it('only animates the local human on a server action, stops on reduced motion and expiry', () => {
    const { fx, handlers, origin } = setup();
    const act = handlers.get('anim:custom');
    act({ serial: 2, action: 16 });
    act({ serial: 1, action: 12, staticFrame: 0 });
    expect(fx.active).toBe(false);
    const hand = createGeometry(1600),
      hero = { humanoid: true, gear: {} };
    for (const action of [9, 16]) {
      act({ serial: 1, action });
      const { motion } = fx.frame(origin, performance.now() + 220);
      expect(motion.kind).toBe(action === 9 ? 'attack' : 'cast');
      expect(drawGesture(hand, { ...hero, ghost: true }, motion)).toBeUndefined();
      const mesh = drawGesture(hand, hero, motion);
      expect(mesh.limited).toBe(false);
      expect(mesh.data.length).toBeGreaterThan(0);
      expect(mesh.data.every(Number.isFinite)).toBe(true);
      hand.reset();
      expect(fx.frame(origin, performance.now() + 1000).motion).toBeNull();
    }
    act({ serial: 1, action: 17 });
    expect(fx.frame(origin, performance.now() + 10, true).motion).toBeNull();
    fx.dispose();
  });
  it('projectiles track the correct origin after streaming or teleporting', () => {
    const { fx, handlers, origin } = setup();
    handlers.get('fx:graphic')({ type: 0, graphic: 0x36bd, sourceSerial: 1, targetSerial: 2 });
    const now = performance.now() + 120;
    const a = fx.frame(origin, now).light;
    expect(a[0]).toBeGreaterThan(0);
    expect(a[0]).toBeLessThan(4);
    expect(a[3]).toBeGreaterThan(0);
    const b = fx.frame({ ...origin, ox: 504 }, now).light;
    expect(a[0] - b[0]).toBeCloseTo(4);
    handlers.get('player:teleported')();
    expect(fx.active).toBe(false);
    fx.dispose();
    expect(handlers.size).toBe(0);
  });
  it('never draws missing targets, different maps or expired events', () => {
    const { fx, handlers, origin } = setup();
    handlers.get('damage:apply')({ serial: 12345, amount: 10 });
    expect(fx.active).toBe(false);
    handlers.get('damage:apply')({ serial: 1, amount: 5 });
    expect(fx.frame({ ...origin, map: 0 }, performance.now()).data.length).toBe(0);
    handlers.get('combat:swing')({ attacker: 1, defender: 2 });
    expect(fx.frame(origin, performance.now() + 5000).data.length).toBe(0);
    fx.dispose();
  });
  it('bounds damage and particle bursts and respects reduced motion', () => {
    const { fx, handlers, origin } = setup();
    for (let i = 0; i < 200; i++) handlers.get('fx:graphic')({ type: 3, graphic: 0x3728, sourceSerial: 2 });
    const normal = fx.frame(origin, performance.now() + 160);
    expect(normal.data.length).toBe(2200 * 8);
    expect(normal.data.every(Number.isFinite)).toBe(true);
    const reduced = fx.frame(origin, performance.now() + 160, true);
    expect(reduced.data.length).toBeLessThanOrEqual(22 * 8);
    expect(reduced.light[3]).toBe(0);
    fx.dispose();
  });
  it('retains the player cast and incoming missile when other spells overflow the queue', () => {
    const { fx, handlers, origin } = setup();
    const cast = handlers.get('fx:graphic');
    cast({ type: 0, graphic: 0x36bd, sourceSerial: 1, targetSerial: 2 });
    cast({ type: 0, graphic: 0x374a, sourceSerial: 2, targetSerial: 1 });
    for (let i = 0; i < 30; i++) {
      cast({ type: 0, graphic: 0x37cc, sourceSerial: 2, tx: 500 + i % 8, ty: 497, tz: 7 });
    }
    const now = performance.now() + 124;
    const frame = fx.frame(origin, now);
    const cores = [];
    for (let i = 0; i < frame.data.length; i += 8)
      if (frame.data[i + 6] < 0) cores.push(frame.data[i + 3]);
    expect(cores).toHaveLength(22);
    expect(cores).toContain(1);
    expect(cores).toContain(Math.fround(0.53));
    expect(fx.frame(origin, now, true).data).toHaveLength(22 * 8);
    expect(fx.frame(origin, now + 3000).data).toHaveLength(0);
    fx.dispose();
  });
  it('only replaces player effects with newer player effects when all slots are occupied', () => {
    const { fx, handlers, origin } = setup();
    const cast = handlers.get('fx:graphic');
    for (let i = 0; i < 22; i++)
      cast({ type: 0, graphic: 0x36bd, sourceSerial: 1, targetSerial: 2 });
    cast({ type: 0, graphic: 0x37cc, sourceSerial: 2, tx: 500, ty: 497, tz: 7 });
    cast({ type: 0, graphic: 0x374a, sourceSerial: 2, targetSerial: 1 });
    const { data } = fx.frame(origin, performance.now() + 100, true);
    const red = data.filter((_, i) => i % 8 === 3);
    expect(red).toHaveLength(22);
    expect(red.filter(r => r === 1)).toHaveLength(21);
    expect(red).toContain(Math.fround(0.53));
    fx.dispose();
  });
  it('shades the house footprint and avoids darkening the whole field', () => {
    const field = contactField({ houses: [{ boat: false, w: 7, d: 7, x: 0, z: 0 }], objects: [] });
    expect(field.length).toBe(256 * 256);
    expect(field[128 * 256 + 128]).toBeGreaterThan(100);
    expect(field[23 * 256 + 23]).toBe(0);
  });
});
