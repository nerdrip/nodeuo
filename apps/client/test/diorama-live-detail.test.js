import { describe, it, expect, vi } from 'vitest';
import { incomingBearing } from '../src/renderer/diorama-contact.js';
import { impact } from '../src/renderer/diorama-performance.js';
import { paintContact } from '../src/renderer/diorama-impact.js';
import { plantStep } from '../src/renderer/diorama-footing.js';
import { walkingPose } from '../src/renderer/diorama-skeleton.js';
import { drawFigures } from '../src/renderer/diorama-figures.js';
import { createGeometry } from '../src/renderer/diorama-geometry.js';
import { closeCombatLens } from '../src/renderer/diorama-camera.js';
import { cameraFrame } from '../src/renderer/diorama-gl.js';
import { mirrorRows, rainPlanes, waterMirror } from '../src/renderer/diorama-optics.js';
import { sceneLamps } from '../src/renderer/diorama-mesh.js';
import { forgeHeat } from '../src/renderer/diorama-workshops.js';
import { selectLights } from '../src/renderer/diorama-signal.js';

describe('Foot support and confirmed directional impacts', () => {
  it('pins the stance ankle through a turn and a rebased origin, releasing on another step', () => {
    const state = {};
    for (const [d, turn, origin] of [[0, 0, 16], [0.09, 0.19, 17], [0.18, 0.27, 17]]) {
      const m = {
        serial: 3, body: 400, dir: 4, humanoid: true, gear: {}, detailTier: 3, turn,
        x: 16 - origin, y: 0, z: d, trackX: 16, trackZ: d,
        ...walkingPose({ moving: true, x: 16, y: d }, 4, false),
      };
      plantStep(m, state, 33);
      expect(m.support).toBe(-1);
      const x = -0.119 + m.plantX, z = -m.stride + m.plantZ;
      expect(m.trackX + Math.cos(turn) * x + Math.sin(turn) * z).toBeCloseTo(16 - 0.119, 7);
      expect(m.trackZ - Math.sin(turn) * x + Math.cos(turn) * z).toBeCloseTo(0, 7);
      const g = createGeometry(14000);
      drawFigures(g, [m]);
      const data = g.finish().data;
      expect(data.length).toBeGreaterThan(0);
      expect(data.every(Number.isFinite)).toBe(true);
    }
    const m = { trackX: 16, trackZ: 1, dir: 4, stride: 0, lift: -0.09 };
    plantStep(m, state, 33);
    expect(m.support).toBe(1);
    expect(m.plantX).toBe(0);
    plantStep({ ...m, mounted: true }, state, 16);
    expect(state.plant).toBeNull();
  });

  it('moves the torso away from the contact and throws sparks on the incoming side', () => {
    const source = { serial: 2, x: 12, y: 10, map: 1 };
    const world = { player: { serial: 1, x: 10, y: 10 }, mapId: 1, mobiles: new Map([[2, source]]) };
    const event = { serial: 1, source: 2, amount: 9 };
    const bearing = incomingBearing(world, event);
    expect(bearing).toEqual({ x: 1, z: 0 });
    const actor = { dir: 4, serial: 1, gear: { 13: { name: 'plate' } } };
    const state = { impact: { bearing, start: 100, amount: 1, hardness: 1 } };
    impact(actor, state, 165);
    expect(actor.impactPush).toBe(-1);
    expect(actor.impactFront).toBeCloseTo(0);
    const light = paintContact(() => {}, [0, 1, 0], 0.02, 1, actor, 9, false, bearing);
    expect(light.centre[0]).toBeGreaterThan(0.17);
    const turned = { ...actor, dir: 6 };
    impact(turned, state, 180);
    expect(turned.impactFront).toBe(-1);
    expect(incomingBearing(world, { serial: 1 })).toBeUndefined();
    source.hidden = true;
    expect(incomingBearing(world, event)).toBeUndefined();
    source.hidden = false;
    source.map = 0;
    expect(incomingBearing(world, event)).toBeUndefined();
  });

  it('frames a bulky opponent without lens pumping across a brief gap in the reticle', () => {
    const lens = closeCombatLens();
    const eye = { x: 0, y: 1.6, z: 0 };
    const m = { serial: 7, x: 0, y: 0, z: -2.35 };
    lens(10, true, [m], eye, 0, 7);
    expect(lens(90, true, [m], eye, 0, 7)).toBe(1);
    m.species = 'troll';
    const close = lens(150, true, [m], eye, 0, 7);
    expect(close).toBeLessThan(1);
    expect(lens(210, true, [m], eye, 0, 0)).toBe(close);
    expect(lens(225, true, [], eye, 0, 0)).toBeGreaterThan(close);
    expect(lens(250, false, [m], eye, 0, 7)).toBe(1);
  });
});

describe('Local reflection and forge budgets', () => {
  it('draws the exposed raised paving as it dries and skips covered, dry and offscreen passes', () => {
    const model = { objects: [{ name: 'paver', x: 0, y: 1, z: -3 }], ground: [] };
    const field = new Uint8Array(64 * 64 * 4);
    const frame = pitch => cameraFrame({ first: true, yaw: 0, pitch, zoom: 1, eye: { x: 0, y: 2.6, z: 0 } }, 1200, 720);
    expect(mirrorRows(frame(0))).toBeLessThan(200);
    expect(mirrorRows(frame(1.1))).toBe(0);
    const stats = {}, gl = new Proxy({}, { get: (o, k) => o[k] ??= vi.fn() });
    gl.checkFramebufferStatus.mockReturnValue(gl.FRAMEBUFFER_COMPLETE);
    const mirror = waterMirror(gl, v => v, stats);
    mirror.scene(model, field);
    const draw = vi.fn();
    const render = (wet, pitch = 0) => mirror.draw(frame(pitch), null, 100, 1200, 720, wet, draw, 100);
    expect(render(0.36)).toBeCloseTo(1.118);
    expect(stats.mirrorPixels).toBeLessThan(512 * 320);
    expect(render(0)).toBeNull();
    expect(render(0.8, 1.1)).toBeNull();
    field[((32 - 3) * 64 + 32) * 4 + 2] = 128 + 7 * 4;
    expect(rainPlanes(model, field)).toEqual([]);
    mirror.scene(model, field);
    expect(render(1)).toBeNull();
    expect(draw).toHaveBeenCalledOnce();
    expect(gl.disable).toHaveBeenCalledWith(gl.SCISSOR_TEST);
  });

  it('cools and rekindles only the matching real forge on its own storey', () => {
    const serial = 0x40000001;
    const model = { map: 1, ox: 2466, oz: 552, height: -2 };
    const item = { itemId: 0x197e, x: 2468, y: 555, z: 5, serial };
    const h = { ...item, heat: 0, flare: 0 };
    const world = { mapId: 1, items: new Map([[serial, item]]), minocForges: { map: 1, hearths: [h] } };
    const lamps = sceneLamps([{ id: item.itemId, x: 2, y: 1, z: 3, serial }]);
    const choose = fires => selectLights(lamps, { x: 0, y: 1, z: 0 }, 40, 4, 0, world,
      [2466, -2 / 7, 552], null, fires);
    expect(choose(forgeHeat(world, model, lamps))).toBe(0);
    h.heat = h.flare = 1;
    const hot = forgeHeat(world, model, lamps);
    expect(hot[0]).toMatchObject({ x: 2, y: 2, z: 3, power: 1.87 });
    expect(choose(hot)).toBe(1);
    expect(lamps[0].strength).toBeCloseTo(1.87);
    expect(forgeHeat(world, model, lamps, true)[0].power).toBe(1);
    h.z = 0;
    expect(forgeHeat(world, model, lamps)).toBeUndefined();
    h.z = 5;
    item.hidden = true;
    expect(forgeHeat(world, model, lamps)).toBeUndefined();
    item.hidden = false;
    world.minocForges = null;
    expect(choose(forgeHeat(world, model, lamps))).toBe(1);
    expect(lamps[0].strength).toBe(1);
  });
});
