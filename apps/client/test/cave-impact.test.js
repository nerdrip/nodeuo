// @vitest-environment happy-dom
import { describe, it, expect } from 'vitest';
import { Container } from 'pixi.js';
import { caveBed, caveCeiling, cutCaveLand } from '../src/renderer/cave-cut.js';
import { CombatImpacts, impactLabel, impactMaterial } from '../src/renderer/combat-impacts.js';
import { elementOf } from '../src/renderer/elemental-effects.js';

describe('the Minoc mine', () => {
  it('only hides overhead geometry on a confirmed cave floor and restores it on leaving', () => {
    const rock = { visible: true, _worldZ: 66, _uoKind: 'land-mesh' };
    const floor = {
      visible: true,
      _uoKind: 'static',
      _worldX: 2564,
      _worldY: 486,
      _worldZ: 0,
      _uoStaticArt: 0x53b,
    };
    const oldHidden = { ...rock, visible: false };
    const staticRock = { ...floor, _worldZ: 25, _uoStaticArt: 0x1363, renderable: true };
    const chunk = { ready: true, _sprites: [rock, oldHidden, floor, staticRock] };
    const land = { z: 66 };
    const cut = caveCeiling(land, chunk, 2564, 486, 0);
    expect(cut).toBe(10);
    expect(caveCeiling(land, chunk, 2564, 486, 66)).toBeNull();
    expect(caveCeiling(land, chunk, 2565, 486, 0)).toBeNull();
    cutCaveLand(chunk, cut);
    expect(rock.visible).toBe(false);
    expect(staticRock.renderable).toBe(false);
    expect(floor.visible).toBe(true);
    cutCaveLand(chunk, null);
    expect(rock.visible).toBe(true);
    expect(staticRock.renderable).toBe(true);
    expect(oldHidden.visible).toBe(false);
    const tiles = { visuals: new Map([[1, chunk]]), parent: new Container() };
    caveBed(tiles, 2564, 486, 0, 1);
    caveBed(tiles, 2564, 486, 0, 1);
    expect(tiles.parent.children).toHaveLength(1);
    caveBed(tiles);
    expect(tiles.parent.children).toHaveLength(0);
  });

  it('keeps combat readable when decoration is off and leaves unknown hues alone', () => {
    expect(impactLabel({ amount: 7, critical: true }, false)).toBe('-7');
    expect(impactLabel({ amount: 7, critical: true, resisted: true }, true)).toBe('Crit · Resist -7');
    expect(impactLabel({ amount: 4, damageType: 'poison' }, true)).toBe('Poison -4');
    expect(impactLabel({ amount: 2, bleed: true }, true)).toBe('Bleed -2');
    expect(impactMaterial('wooden shield')).toBe('wood');
    expect(impactMaterial('plate chest')).toBe('steel');
    expect(elementOf(0x376a, 0x4fe)).toBe('renewal');
    expect(elementOf(0x375a, 0x44)).toBe('blood');
    expect(elementOf(0x375a, 0x45)).toBeNull();
  });

  it('ignores a plain miss, drops hidden actors and releases the bounded spark pool', () => {
    const handlers = new Map();
    const parent = new Container(),
      m = { serial: 1, body: 401 };
    const view = { container: parent.addChild(new Container()) };
    const fx = new CombatImpacts(
      parent,
      { sprites: new Map([[1, view]]) },
      { mobiles: new Map([[1, m]]) },
      {
        on: (key, fn) => {
          handlers.set(key, fn);
          return () => handlers.delete(key);
        },
      },
    );
    const run = () => fx.tick(performance.now(), { id: 'enhanced' }, true);
    run();
    handlers.get('anim:custom')({ serial: 1, action: 'miss' });
    expect(fx.rows).toHaveLength(0);
    for (let i = 0; i < 50; i++) handlers.get('anim:custom')({ serial: 1, action: 'block' });
    run();
    expect(fx.rows.length).toBe(4);
    m.hidden = true;
    run();
    expect(fx.rows).toHaveLength(0);
    fx.destroy();
    expect(parent.children).toEqual([view.container]);
    expect(handlers.size).toBe(0);
  });
});
