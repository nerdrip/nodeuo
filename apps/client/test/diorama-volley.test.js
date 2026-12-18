import { afterEach, describe, expect, it, vi } from 'vitest';
import { EventBus } from '../src/core/event-bus.js';
import { createDioramaEffects } from '../src/renderer/diorama-effects.js';

const origin = { map: 1, ox: 500, oz: 500, height: 7 };
function render(spell, offset, count) {
  const events = new EventBus();
  const player = { serial: 1, x: 500, y: 500, z: 7 };
  const effects = createDioramaEffects({ mapId: 1, player }, events);
  for (let i = 0; i < count; i++) {
    events.emit('fx:graphic', { type: 2, sx: 500 + offset + i, sy: 502, sz: 7, ...spell });
  }
  const frame = effects.frame(origin, 1190);
  effects.dispose();
  return frame;
}

describe('3D spell volleys', () => {
  afterEach(() => vi.restoreAllMocks());

  it.each([
    ['school and signature', { graphic: 0x3728, spellId: 4 }],
    ['school and lightning', { graphic: 0x3779, spellId: 42, type: 1 }],
    ['plain aura', { graphic: 0x3740 }],
  ])('skips invisible particles but keeps both ends of a full volley for %s', (_, spell) => {
    vi.spyOn(performance, 'now').mockReturnValue(1000);
    // Count geometry work, not wall time. Rendering every layer and clipping
    // at upload would produce the same vertices but cost 22 full effects.
    const cosine = vi.spyOn(Math, 'cos');
    const newest = render(spell, 21, 1);
    const fullCost = cosine.mock.calls.length;
    const oldest = render(spell, 0, 1);
    cosine.mockClear();
    const volley = render(spell, 0, 22);
    expect(cosine.mock.calls.length).toBeLessThan(fullCost * 20);
    expect(volley.data).toHaveLength(2200 * 8);
    expect(volley.data.subarray(0, newest.data.length)).toEqual(newest.data);
    expect(volley.data.subarray(-52 * 8)).toEqual(oldest.data.subarray(0, 52 * 8));
    expect(volley.light).toEqual(newest.light);
    expect(volley.skyFlash).toBe(newest.skyFlash);
    expect(volley.bursts.map((light) => light.x)).toEqual([21, 20, 19, 18]);
  });
});
