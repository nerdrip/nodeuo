import { Graphics } from 'pixi.js';
import { lightPoints } from './light-points.js';

// Keep the original sprite, its depth key and the normal roof/wall checks.
// The point light belongs to the item renderer. We only scale that lease.
export class ForgeFires {
  constructor(tiles) {
    this.tiles = tiles;
    this.active = new Map();
  }
  release(id, lease) {
    lightPoints.forgePower.delete(lease.light);
    const sp = lease.sprite;
    if (!sp.destroyed && sp._uoPoolGeneration === lease.generation && sp.tint === lease.applied)
      sp.tint = lease.tint;
    lease.sparks?.destroy();
    this.active.delete(id);
  }
  tick(scene, now, motion) {
    for (const [id, lease] of this.active) {
      if (!scene?.hearths.some(h => h.serial === id) || this.tiles.items.get(id)?.sprite !== lease.sprite ||
          lease.sprite._uoPoolGeneration !== lease.generation || lease.sprite.destroyed)
        this.release(id, lease);
    }
    if (!scene) return;
    for (const h of scene.hearths) {
      const sp = this.tiles.items.get(h.serial)?.sprite;
      if (!sp?.parent || sp.destroyed) continue;
      let lease = this.active.get(h.serial);
      if (!lease) {
        lease = { sprite: sp, generation: sp._uoPoolGeneration, light: sp._lightId, tint: sp.tint };
        this.active.set(h.serial, lease);
      }
      const heat = h.heat;
      const flash = motion ? h.flare : 0;
      if (lease.light) lightPoints.forgePower.set(lease.light, heat * (1.3 + flash * .5));
      // Banked coals are dark blue-grey. Leave selection/target tints alone.
      if (sp.tint === lease.applied || sp.tint === lease.tint) {
        const tint = heat === 1 || lease.tint !== 0xffffff ? lease.tint :
          ((58 + 197 * heat) << 16) | ((72 + 183 * heat) << 8) | (97 + 158 * heat);
        sp.tint = lease.applied = tint;
      }
      const hot = motion && heat > 0 && sp.visible && sp.renderable && sp.alpha > .25;
      if (!hot) {
        if (lease.sparks) lease.sparks.visible = false;
        continue;
      }
      if (!lease.sparks) {
        const g = lease.sparks = this.tiles.parent.addChild(new Graphics());
        g.eventMode = 'none';
        g.blendMode = 'add';
      }
      const g = lease.sparks;
      g.visible = true;
      g.zIndex = sp.zIndex + .1;
      g.position.set(sp.x, sp.y - (h.order >= 3 ? 34 : 24));
      g.clear();
      const breath = (.93 + .07 * Math.sin(now * .008 + h.order)) * heat;
      g.ellipse(0, 0, 18, 8).fill({ color: 0xff5012, alpha: .19 * breath + .12 * flash });
      g.ellipse(0, -1, 10, 4).fill({ color: 0xffb028, alpha: .42 * breath + .2 * flash });
      for (let i = 0; i < 7; i++) {
        const t = (now * (.00074 + i * .000051) + i * .618 + h.order * .43) % 1;
        const x = Math.sin(i * 43 + t * 5) * (4 + 8 * t);
        g.ellipse(x, -t * (20 + 4 * i), .78, 1.45).fill({
          color: i % 2 ? 0xffb348 : 0xff6424, alpha: (1 - t) * breath,
        });
      }
      if (flash > 0) {
        const t = 1 - flash;
        for (let i = 0; i < 12; i++) {
          const vx = (i - 5.5) * 7, vy = 38 + (i * 47 % 51);
          const x = vx * t, y = 72 * t * t - vy * t;
          if (y > 8) continue;
          g.moveTo(x, y).lineTo(x - vx * .06, y - (144 * t - vy) * .06);
        }
        g.stroke({ width: 1.2, color: 0xffd079, alpha: flash });
      }
    }
  }
  destroy() {
    for (const [id, lease] of this.active) this.release(id, lease);
  }
}
