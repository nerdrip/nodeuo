import { afterEach, expect, it, vi } from 'vitest';
import { lightPoints as lights } from '../src/renderer/light-points.js';

afterEach(() => {
  vi.restoreAllMocks();
  lights.destroy();
});

it('updates projectile positions every frame but only moves the index at sector crossings', () => {
  const id = lights.add({ x: 10, y: 8 });
  const slot = lights._sourceSlots.get(id);
  const insert = vi.spyOn(lights, '_indexSource');
  const remove = vi.spyOn(lights, '_unindexSource');
  for (let step = 1; step <= 240; step++) {
    const x = 10 + step / 8;
    lights.update(id, { x, z: step / 16, radius: 3 + step / 16 });
    expect(lights._sourceX[slot]).toBe(x);
    expect(lights._sourceZ[slot]).toBe(step / 16);
    expect(lights._sourceRadius[slot]).toBe(3 + step / 16);
    expect(lights._collectCandidateSourceSlots(x, 8, 0)).toEqual([slot]);
    expect(lights._sourceSectors.size).toBe(1);
  }
  // The path starts in sector zero and crosses x=16 and x=32.
  expect(insert).toHaveBeenCalledTimes(2);
  expect(remove).toHaveBeenCalledTimes(2);
  lights.update(id, { y: 16 });
  expect(lights._collectCandidateSourceSlots(40, 8, 0)).toEqual([]);
  expect(lights._collectCandidateSourceSlots(40, 16, 0)).toEqual([slot]);
});

it('keeps attached lights and daylight lamps out of the sector index', () => {
  const id = lights.add({ x: 2, y: 1 });
  const lamp = lights.add({ x: 2, y: 1, fixtureId: 0x0b20 });
  lights.update(id, { attachedSerial: 42, x: 3 });
  lights.update(id, { y: 24 });
  lights.update(lamp, { x: 64 });
  expect(lights._sourceSectors.size).toBe(0);
  expect(lights._attachedSourceIds.has(id)).toBe(true);
  expect(lights._collectCandidateSourceSlots(0, 0, 0, true)).toEqual([lights._sourceSlots.get(lamp)]);
  lights.update(id, { attachedSerial: 0, x: 48 });
  expect(lights._attachedSourceIds.has(id)).toBe(false);
  expect(lights._collectCandidateSourceSlots(48, 24, 0)).toEqual([
    lights._sourceSlots.get(lamp), lights._sourceSlots.get(id),
  ]);
  lights.remove(id);
  expect(lights._sourceSectors.size).toBe(0);
});
