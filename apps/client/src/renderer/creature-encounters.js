import { assets } from '../assets/asset-manager.js';
import { predictedCreatureBounds } from '../assets/creature-visibility.js';
import { clientPerformanceGovernor } from '../shared/runtime-governor.js';
import { world } from '../world/world.js';
import { camera } from './camera.js';
import { TILE_W, worldToScreenX, worldToScreenY } from './iso.js';
import { animationFacing } from './mobile-animation.js';

// Keep one tile around the largest possible silhouette on the ordinary
// rendering path. Include space above the head for the overhead label.
function distance(x, y, bounds) {
  const horizontal = Math.abs(x) - camera.viewW / (2 * camera.zoom) - Math.max(64, bounds.halfWidth);
  const vertical = Math.abs(y) - camera.viewH / (2 * camera.zoom)
    - (y > 0 ? Math.max(78, bounds.above) + 24 : bounds.below);
  return Math.max(horizontal, vertical) - TILE_W;
}

function eligible(mob) {
  return !mob.hidden && !(mob.flags & 0x80) && mob.visible !== false && !mob.isDead;
}

function spareTime() {
  return !globalThis.document?.hidden && !globalThis.navigator?.connection?.saveData
    && clientPerformanceGovernor.level !== 'critical';
}

// The ordinary mobile traversal already visits the entire server range.
// Consider only actors awaiting their first pose, without a second scan.
export class CreatureEncounters {
  stats = { started: 0, ready: 0, used: 0 };
  prepared = new WeakMap();
  frame = 0;

  begin(now, lead) {
    this.frame++;
    this.now = now;
    this.best = null;
    this.score = Infinity;
    this.enabled = !!world.player && assets.graphicsVersion === 'originals'
      && !!assets._originalArt?.creatureAnimationShards && camera.zoom > 0;
    this.predict = this.enabled && spareTime();
    // Reuse the terrain stream's 400 ms projection of a real step. A
    // teleport, a facing change or a camera pan alone has no stride.
    const moving = this.predict && lead?.until > now && world.player.offsetEndAt > now;
    this.dx = moving ? worldToScreenX(lead.dx, lead.dy) * lead.tiles : 0;
    this.dy = moving ? worldToScreenY(lead.dx, lead.dy) * lead.tiles : 0;
  }

  defer(sprite, mob) {
    const anim = sprite._anim;
    const bounds = predictedCreatureBounds(assets, anim.body);
    if (!bounds) return false;
    const x = sprite.container.x - camera.cx;
    const y = sprite.container.y - camera.cy;
    const gap = distance(x, y, bounds);
    if (gap <= 0) return false;
    if (!this.predict || !eligible(mob)) return true;
    // In addition to camera motion, account for the remaining part of a
    // creature's own interpolated stride. Never extrapolate a turn packet.
    const walking = mob.offsetEndAt > this.now;
    if (!walking && !this.dx && !this.dy) return true;
    const next = distance(x - this.dx - (walking ? mob.offsetX : 0),
      y - this.dy - (walking ? mob.offsetY : 0), bounds);
    if (next > 0) return true;
    if (this.pending) {
      if (this.pending.mob === mob) this.pending.seen = this.frame;
      return true;
    }
    const prepared = this.prepared.get(mob);
    if (prepared && prepared.until > this.now && this.matches(prepared, anim)) return true;
    const score = gap / (gap - next);
    if (score < this.score) {
      this.score = score;
      this.best = sprite;
    }
    return true;
  }

  matches(pose, anim) {
    return pose.revision === assets.mobileRevision && pose.body === anim.body
      && pose.direction === anim.direction && pose.group === anim.currentGroupId();
  }

  entered(mob, anim, resolved) {
    const pose = this.prepared.get(mob);
    if (pose?.ready && resolved && anim.frame === 0 && this.matches(pose, anim)) this.stats.used++;
    this.prepared.delete(mob);
  }

  finish() {
    const sprite = this.best;
    if (!sprite || this.pending || !assets.canPrepareCreature()) return;
    const mob = world.mobiles.get(sprite.serial);
    if (!mob) return;
    const anim = sprite._anim;
    const pose = { body: anim.body, direction: anim.direction, group: anim.currentGroupId(),
      revision: assets.mobileRevision, mob, seen: this.frame };
    const player = world.player;
    const map = player.map ?? world.mapId;
    this.pending = pose;
    const current = () => this.pending === pose && pose.seen === this.frame && spareTime()
      && world.player === player && (player.map ?? world.mapId) === map && (mob.map ?? map) === map
      && world.mobiles.get(mob.serial) === mob && eligible(mob)
      && animationFacing(mob.direction) === pose.direction
      && assets.mobileDefinitionArtBody(mob.body, mob.definitionId) === pose.body && this.matches(pose, anim);
    // Let all visible actors submit their ordinary animation jobs first.
    queueMicrotask(async () => {
      try {
        if (!current() || !assets.canPrepareCreature()) return;
        this.stats.started++;
        const ready = await assets.prepareCreatureFrame(pose.body, pose.group, pose.direction, current);
        if (current()) {
          // A failed request should not monopolize every subsequent frame.
          // Recheck old successes too, as the texture cache can evict them.
          pose.ready = ready;
          pose.until = this.now + (ready ? 3000 : 250);
          this.prepared.set(mob, pose);
          if (ready) this.stats.ready++;
        }
      } catch {
        // A speculative miss must never interrupt the visible render path.
      } finally {
        if (this.pending === pose) this.pending = null;
      }
    });
  }

  destroy() {
    this.pending = this.best = null;
  }
}
