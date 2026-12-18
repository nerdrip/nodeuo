import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Container } from 'pixi.js';
import { bus } from '../src/core/event-bus.js';
import { profile } from '../src/managers/profile-manager.js';
import { WorldTextRenderer } from '../src/renderer/world-text.js';
import { world } from '../src/world/world.js';

describe('WorldTextRenderer combat numbers', () => {
  let renderer, parent, now;
  const hit = (serial, amount, extra) => bus.emit('damage:apply', { serial, amount, ...extra });
  const tick = ms => renderer.tick(0, now += ms);

  beforeEach(() => {
    now = 100;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    vi.spyOn(profile, 'get').mockImplementation(key => key === 'video.enhanced2D');
    for (let serial = 1; serial <= 33; serial++) {
      world.mobiles.set(serial, { serial, x: 15, y: 10, z: 2 });
    }
    world.player = world.mobiles.get(1);
    parent = new Container();
    renderer = new WorldTextRenderer(parent);
  });
  afterEach(() => {
    renderer.destroy();
    parent.destroy();
    world.mobiles.clear();
    world.player = null;
    vi.restoreAllMocks();
  });

  it('keeps values, elemental colours, tags, movement and the original fade clock', () => {
    hit(1, 21);
    hit(2, 77, { critical: true, damageType: 'poison' });
    hit(2, 13, { damageType: { fire: 15, cold: 85 } });
    bus.emit('heal:apply', { serial: 2, amount: 4 });
    tick(50);
    expect(renderer.entries.map(e => [e.node.text, e.hue, e.stackIndex])).toEqual([
      ['-21', 0xc40e0e, 0], ['Crit · Poison -77', 0xffd577, 0], ['-13', 0x4080ff, 1], ['+4', 0x60d060, 2],
    ]);
    const node = renderer.entries[2].node;
    expect(node.alpha).toBeCloseTo(0.5);
    world.mobiles.get(2).x++;
    tick(250);
    expect([node.x, node.y, node.alpha]).toEqual([132, 540, 1]);
    tick(1000);
    expect(node.alpha).toBeCloseTo(0.5);
    tick(200);
    expect(renderer.hasActive()).toBe(false);
    expect(parent.children).toHaveLength(0);
  });

  it('mounts only the final ten values on a single target, each on a distinct row', () => {
    const add = vi.spyOn(parent, 'addChild');
    for (let i = 1; i <= 512; i++) hit(2, i);
    tick(120);
    expect(add).toHaveBeenCalledTimes(10);
    expect(parent.children.map(n => n.text)).toEqual(Array.from({ length: 10 }, (_, i) => '-' + (503 + i)));
    expect(parent.children.map(n => n.y)).toEqual(Array.from({ length: 10 }, (_, i) => 538 - 14 * i));
  });

  it('respects the global cap and detaches discarded Text nodes from the shared Pixi style', () => {
    const add = vi.spyOn(parent, 'addChild');
    for (let wave = 0; wave < 3; wave++) {
      for (let i = 1; i <= 1024; i++) hit(2 + (i % 32), i);
      tick(150);
      expect(parent.children).toHaveLength(256);
      expect(parent.children[0].text).toBe('-769');
      expect(parent.children.at(-1).text).toBe('-1024');
      const style = parent.children[0].style;
      expect(style.listenerCount('update')).toBe(256);
      tick(1500);
      expect(style.listenerCount('update')).toBeLessThanOrEqual(96);
      expect(renderer._bySerial.size).toBe(0);
    }
    expect(add).toHaveBeenCalledTimes(3 * 256);
  });

  it('shares the entity budget with speech without taking damage rows or moving survivors', () => {
    bus.emit('chat:unicode', { serial: 2, text: 'Watch out!' });
    hit(2, 20);
    tick(400);
    hit(2, 21);
    tick(100);
    const survivor = renderer.entries.at(-1);
    expect(survivor.stackIndex).toBe(1);
    tick(1000);
    hit(2, 22);
    tick(10);
    expect(survivor.stackIndex).toBe(1);
    expect(renderer.entries.at(-1).stackIndex).toBe(0);
    hit(1, 1);
    for (let i = 23; i <= 31; i++) hit(2, i);
    tick(10);
    expect(renderer.entries.filter(e => e.serial === 2).map(e => e.text)).toEqual(
      Array.from({ length: 10 }, (_, i) => '-' + (22 + i)));
    expect(renderer.entries.find(e => e.serial === 1).node.text).toBe('-1');
  });

  it('avoids stale or unanchored numbers and disposes pending entries and subscriptions', () => {
    hit(99, 50);
    hit(100, 51);
    tick(300);
    expect(parent.children).toHaveLength(0);
    world.mobiles.set(99, { x: 10, y: 10, z: 0 });
    tick(900);
    expect(parent.children.map(n => n.text)).toEqual(['-50']);
    expect(parent.children[0].alpha).toBeCloseTo(0.75);
    hit(2, 52);
    renderer.destroy();
    hit(2, 53);
    expect(renderer.hasActive()).toBe(false);
    expect(renderer._bySerial.size).toBe(0);
    expect(parent.children).toHaveLength(0);
  });
});
