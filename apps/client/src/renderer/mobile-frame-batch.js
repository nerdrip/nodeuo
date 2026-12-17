import { assets } from '../assets/asset-manager.js';

// War-mode equipment fallback. Equipment overlays (cloaks, sleeves,
// hats, etc.) frequently ship in the atlas with only the peaceful
// People-group frames. When the body's animation context resolves to
// a war-mode / combat group, this table points back to the equivalent
// peaceful group so the cloak still has a frame to draw instead of
// freezing on the last peace-mode texture. Mirrors CUO
// PEOPLE_GROUP IDs (see mobile-animation.js):
//   0  walk      1  walkArmed   2  run         3  runArmed
//   4  idle      5  fidget      6  fidget2     7  idleWar
//   8  idleWar2H 9  attack     10  attackUnarmed  11  attackUnarmed2
//   12 attack2H  13 attack2HWide 14 attack2HJab  15 walkWar
//   16 cast      17 castArea    18 attackBow   19 attackXbow
//   20 getHit    21 die1         22 die2
const WAR_TO_PEACE_FALLBACK = {
  // Idle / walk variants
  7: 4, 8: 4, 15: 0,
  // Attack variants — fall back to nearest peace anim when atlas
  // doesn't ship the war frames for a worn item.
  9: 5, 10: 5, 11: 5, 12: 5, 13: 5, 14: 5,
  16: 4, 17: 4, 18: 4, 19: 4, 20: 4,
  // Walk-armed / run-armed often ship in atlas, but if not fall to bare.
  1: 0, 3: 2,
};

// A missing bank can be skipped. A cold bank must still hold the first
// outfit for its short grace period, including for the second wearer.
export const PENDING_LAYER = Object.freeze({ texture: null });

// Entries live only for the synchronous visit of visible actors. This shares
// frame selection and failed lookups, never sprites, hue, mirroring or clocks.
// The outer key keeps distinct authored equipment objects separate.
export class MobileFrameBatch {
  _context(wearer) {
    this.contexts ??= new Map();
    let cache = this.contexts.get(wearer);
    if (!cache) {
      cache = { frames: new Map(), warming: new Set() };
      this.contexts.set(wearer, cache);
    }
    return cache;
  }

  warm(body, group, direction, wearer = false) {
    const { warming } = this._context(wearer);
    const key = `${body}:${group}:${direction}`;
    if (warming.has(key)) return;
    warming.add(key);
    if (wearer === false) assets.prefetchMobileCycle(body, group, direction).catch(() => {});
    else assets.prefetchMobileCycle(body, group, direction, wearer).catch(() => {});
  }

  read(body, group, direction, frame, wearer = false, count = 0) {
    const { frames } = this._context(wearer);
    const key = `${body}:${group}:${direction}:${frame}:${count}`;
    const previous = frames.get(key);
    if (previous !== undefined && !previous?.texture?.destroyed) return previous;
    let result;
    if (wearer === false) result = assets.mobileFrameTextureSync(body, group, direction, frame);
    else if (count > 1) result = assets.mobileFrameTextureSync(body, group, direction, frame, wearer, count);
    else result = assets.mobileFrameTextureSync(body, group, direction, frame, wearer);
    if (!result?.texture || result.texture.destroyed) {
      if (wearer === false) {
        this.warm(body, group, direction);
        result = null;
      } else if (!assets.isMobileBodyMetadataReady(body, wearer)) {
        void assets.ensureMobileBody(body, wearer);
        result = PENDING_LAYER;
      } else if (assets.mobileActionExists(body, group, direction, wearer)) {
        this.warm(body, group, direction, wearer);
        result = PENDING_LAYER;
      } else {
        const fallback = WAR_TO_PEACE_FALLBACK[group];
        result = fallback != null && assets.mobileActionExists(body, fallback, direction, wearer)
          ? this.read(body, fallback, direction, frame, wearer, count) : null;
      }
    }
    frames.set(key, result);
    return result;
  }
}
