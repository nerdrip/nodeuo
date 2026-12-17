// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { assets } from '../src/assets/asset-manager.js';
import { bus } from '../src/core/event-bus.js';
import { handleNodeUOJsonMessage } from '../src/net/nodeuo-modern.js';
import { world } from '../src/world/world.js';

vi.mock('../src/assets/asset-manager.js', () => ({ assets: {
  prefetchMobileCycle: vi.fn(async () => {}),
  prefetchMobileBodies: vi.fn(),
  staticTexture: vi.fn(),
  _customMobileBodies: new Map([[9, {}]]),
} }));

const bounded = { type: 'MONSTER', bounds: { halfWidth: 40, above: 75, below: 5 } };
const compact = { creatureAnimationShards: {
  6: bounded, 7: { type: 'ANIMAL' }, 8: { ...bounded, nativeFallback: true },
  9: bounded, 400: { ...bounded, type: 'HUMAN' },
} };

function dispatch(payload) {
  for (const feature of ['map.prefetch', 'world.region-prefetch']) {
    expect(handleNodeUOJsonMessage({}, { feature, payload })).toBe(true);
  }
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.clearAllMocks();
  delete world.nodeUORegionPrefetch;
});

describe('NodeUO mobile prefetch hints', () => {
  it.each([
    ['originals', compact, [7, 8, 9, 400]],
    ['classic', compact, [6, 7, 8, 9, 400]],
    ['originals', { creatureAnimations: {} }, [6, 7, 8, 9, 400]],
  ])('defers only predictable bodies in %s with %j', (graphicsVersion, art, expected) => {
    Object.assign(assets, { graphicsVersion, _originalArt: art });
    const emit = vi.spyOn(bus, 'emit');
    const payload = { bodies: Object.freeze([6, 7, 8, 9, 400]), items: [21, 22] };
    dispatch(payload);
    expect(assets.prefetchMobileCycle.mock.calls).toEqual(expected.flatMap(id => [[id, 0, 0], [id, 0, 4]]));
    expect(assets.prefetchMobileBodies.mock.calls).toEqual([[expected]]);
    expect(assets.staticTexture.mock.calls).toEqual([[21], [22]]);
    expect(emit).toHaveBeenCalledWith('map:prefetch', payload);
    expect(emit).toHaveBeenCalledWith('world:region-prefetch', payload);
    expect(world.nodeUORegionPrefetch).toBe(payload);
  });

  it('caps the original input before skipping predicted bodies', () => {
    Object.assign(assets, { graphicsVersion: 'originals', _originalArt: compact });
    const bodies = Array(129).fill(6);
    bodies[64] = 7;
    bodies[128] = 8;
    dispatch({ bodies });
    expect(assets.prefetchMobileCycle).not.toHaveBeenCalled();
    expect(assets.prefetchMobileBodies.mock.calls).toEqual([[[7]]]);
  });
});
