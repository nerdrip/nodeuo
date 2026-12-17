import { describe, it, expect } from 'vitest';
import { RainField, retention } from '../src/renderer/rain-field.js';
import { worldToScreenX, worldToScreenY } from '../src/renderer/iso.js';
import { groundTrace } from '../src/world/ground-traces.js';
import { regionalMarks } from '../src/renderer/diorama-regional-marks.js';

const p = { x: 1429, y: 1682, z: 5 };
const roofs = [
  { ...p, z: 20, isRoof: true },
  { ...p, x: p.x + 1, z: 25, isCeilingSurface: true },
  { ...p, y: p.y + 1, z: 9, isWall: true },
];
describe('Local precipitation and ground history', () => {
  it('shelters an elevated interior while leaving the street visible at any zoom', () => {
    const f = new RainField({ _roofScopeScratch: roofs });
    f.update(p, 1, 1, true, 1, true);
    for (const zoom of [0.5, 1, 1.75, 2]) {
      const cam = {
        cx: worldToScreenX(p.x, p.y),
        cy: worldToScreenY(p.x, p.y, p.z),
        viewX: 24,
        viewY: 40,
        viewW: 1000,
        viewH: 700,
        zoom,
      };
      expect(f.hidden(524, 390, cam)).toBe(true);
      expect(f.hidden(524 + 22 * zoom, 390 + 22 * zoom, cam)).toBe(true);
      expect(f.hidden(524 - 22 * zoom, 390 + 22 * zoom, cam)).toBe(false);
    }
    expect(f.damp(p.x, p.y, 5, {}, 10)).toBe(0);
    expect(f.covered(p.x, p.y, 21)).toBe(false);
  });
  it('retains moisture locally, drains porous tiles first and forgets the old facet', () => {
    const f = new RainField({});
    f.update(p, 0, 500, true, 1, false);
    f.update(p, 0, 6000, true, 0, false);
    const wet = (name) => f.damp(p.x, p.y, p.z, { name }, 20000);
    expect(f.damp(p.x + 15, p.y - 15, p.z, { name: 'stone' }, 20000)).toBeCloseTo(wet('stone'));
    expect(f.damp(p.x + 24, p.y, p.z, { name: 'stone' }, 20000)).toBe(0);
    expect(wet('stone')).toBeGreaterThan(wet('grass'));
    expect(wet('sand')).toBe(0);
    expect(retention({ name: 'lava' })).toBe(0);
    for (let i = 1; i <= 180; i++) f.update({ ...p, x: p.x + i * 8 }, 0, 6000 + i * 10, true, 1, false);
    expect(f.wet.size).toBeLessThanOrEqual(128);
    f.update(p, 1, 9500, true, 0, false);
    expect(f.wet.size).toBe(0);
  });
  it('reuses deterministic marks across renderers and excludes missing terrain', () => {
    const s = { id: 'a', kind: 'rut', map: 1, x: 12, y: 10, z: 0, intensity: 1, radius: 1 };
    const draw = () => {
      const out = [];
      groundTrace(s, (...args) => out.push(args));
      return out;
    };
    expect(draw()).toHaveLength(10);
    expect(draw()).toEqual(draw());
    const model = {
      map: 1,
      ox: 12,
      oz: 10,
      half: 2,
      height: 0,
      ground: Array.from({ length: 36 }, () => ({ known: true, y: 0 })),
    };
    const a = regionalMarks(model, { scars: [s] });
    expect(a).toBeTruthy();
    expect(regionalMarks(model, { scars: [s] })).toBe(a);
    expect(regionalMarks({ ...model, ground: [{}] }, { scars: [s] })).toBeNull();
    expect(regionalMarks(model, { scars: [{ ...s, map: 0 }] })).toBeNull();
  });
});
