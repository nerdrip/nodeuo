// @vitest-environment happy-dom
import { Texture } from 'pixi.js';
import { describe, expect, it } from 'vitest';
import { LandMeshPool, SpritePool, spriteLeaseValid } from '../src/renderer/sprite-pool.js';

function land(pool, size = 8, indices = [0, 1, 2]) {
  return pool.acquire(Texture.EMPTY, new Float32Array(size), new Float32Array(size), new Uint32Array(indices));
}

describe('render pool quarantine', () => {
  it('keeps already safe sprites available behind newer releases while world rendering is paused', () => {
    let ms = 0, frame = 11;
    const pool = new SpritePool(4, 80, () => ms, () => frame);
    const a = pool.acquire(), b = pool.acquire(), c = pool.acquire();
    const generation = b._uoPoolGeneration;
    pool.release(a);
    pool.release(b);
    frame += 2;
    ms = 80;
    pool.release(c);
    expect(pool.acquire()).toBe(b);
    expect(spriteLeaseValid(b, generation)).toBe(false);
    pool.release(b);
    ms += 90000;
    expect(pool.acquire()).toBe(a);
    frame++;
    const fresh = pool.acquire();
    expect([a, b, c]).not.toContain(fresh);
    frame++;
    expect(pool.acquire()).toBe(b);
    expect(pool.acquire()).toBe(c);
    expect(pool.stats()).toEqual({ free: 0, active: 4, cap: 4, allocs: 4, reuses: 4 });
    for (const sp of [a, b, c, fresh]) pool.release(sp);
    pool.destroyAll();
  });

  it('requires both clocks even when the frame deadline rolls over to zero', () => {
    let ms = 0, frame = 0xfffffffe;
    const pool = new LandMeshPool(4, 120, () => ms, () => frame);
    const older = land(pool), newer = land(pool);
    pool.release(older);
    ms = 120;
    const early = land(pool);
    expect(early).not.toBe(older);
    pool.release(newer);
    frame = 0xffffffff;
    const oneFrame = land(pool);
    expect(oneFrame).not.toBe(older);
    frame = 0;
    expect(land(pool)).toBe(older);
    ms = 240;
    expect(land(pool)).toBe(newer);
    for (const mesh of [older, newer, early, oneFrame]) pool.release(mesh);
    pool.destroyAll();
  });

  it('shares one cap across mesh shapes and destroys both ready and waiting entries on teardown', () => {
    let ms = 0, frame = 0;
    const pool = new LandMeshPool(4, 120, () => ms, () => frame);
    const a = land(pool), b = land(pool), coast = land(pool, 202), c = land(pool), excess = land(pool, 18);
    for (const mesh of [a, b, coast]) pool.release(mesh);
    ms = 120;
    frame = 2;
    pool.release(c);
    pool.release(excess);
    expect(excess.destroyed).toBe(true);
    const slope = land(pool, 8, [0, 1, 3, 0, 3, 2]);
    expect(slope).toBe(b);
    expect([...slope.geometry.indexBuffer.data]).toEqual([0, 1, 3, 0, 3, 2]);
    expect(land(pool, 202)).toBe(coast);
    pool.release(slope);
    pool.release(coast);
    expect(pool.stats()).toEqual({ free: 4, active: 0, cap: 4, allocs: 5, reuses: 2 });
    pool.destroyAll();
    for (const mesh of [a, b, c, coast]) expect(mesh.destroyed).toBe(true);
    expect(pool.stats().free).toBe(0);
  });
});
