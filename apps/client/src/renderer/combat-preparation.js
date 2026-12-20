import { assets } from '../assets/asset-manager.js';
import { bus } from '../core/event-bus.js';
import { canRenderWearables } from '../shared/bodies.js';
import { WORN_LAYERS } from '../shared/layers.js';
import { clientPerformanceGovernor } from '../shared/runtime-governor.js';
import { activeCombatCues } from '../world/combat-cues.js';
import { world } from '../world/world.js';
import { animationFacing } from './mobile-animation.js';
import { mobileAppearance } from './mobile-preparation.js';

// Match the numeric 0x6E groups sent by the shard, including seated
// archery. Thrown weapons use the ordinary ranged group even on a mount.
const bolts = new Set([0x0f4f, 0x0f50, 0x13fc, 0x13fd, 0x26c3, 0x26cd]);
const arrows = new Set([0x13b1, 0x13b2, 0x26c2, 0x26cc, 0x27a5, 0x27ae, 0x2d1e, 0x2d2b, 0x2d32, 0x2d33]);
const thrown = new Set([0x27a4, 0x4067, 0x4068, 0x26ac]);

function swingGroup(equipment, mount) {
  for (const layer of [1, 2]) {
    const item = equipment?.get(layer)?.itemId;
    if (bolts.has(item)) return mount ? 28 : 19;
    if (arrows.has(item)) return mount ? 27 : 18;
    if (thrown.has(item)) return 18;
  }
  return mount ? 26 : 9;
}

function enabled() {
  return assets.graphicsVersion === 'classic' && assets._classicCombat?.size
    && !globalThis.document?.hidden && !globalThis.navigator?.connection?.saveData
    && !world.playerGhost;
}

function nearby(mob, player) {
  return mob && mob !== player && !mob.isDead && mob.hp !== 0 && !mob.hidden && mob.visible !== false && !mob.ghost
    && (mob.map ?? world.mapId) === (player.map ?? world.mapId)
    && Math.max(Math.abs(mob.x - player.x), Math.abs(mob.y - player.y)) <= 12;
}

// One slot per local gesture, plus one opponent. Each sheet already
// contains the other facings. A turn alone never schedules another job.
export class CombatPreparation {
  slots = new Map();
  seen = new WeakSet();

  constructor(sprites) {
    this.sprites = sprites;
    this.off = [
      bus.on('player:warmode', () => this.observe(world.player)),
      bus.on('combat:attack-request', ({ serial }) => this.attack(serial)),
      bus.on('combat:telegraphs', () => this.telegraphs()),
      bus.on('spell:aim', spell => this.aim(spell)),
      bus.on('diorama:spell', spell => this.aim(spell, true)),
    ];
  }

  observe(player) {
    if (!player?.warMode || player.isDead || !enabled()) {
      if (this.war) {
        this.war = null;
        this.slots.delete('opponent');
        for (const [slot, job] of this.slots) if (job.warOnly) this.slots.delete(slot);
      }
      return;
    }
    const last = this.war;
    if (last && last.player === player && last.equipment === player._equipmentRevision
        && last.body === player.body && last.art === assets.mobileRevision) return;
    if (!assets.isMobileBodyMetadataReady(player.body)) return;
    this.war = { player, equipment: player._equipmentRevision, body: player.body, art: assets.mobileRevision };
    this.prepare(player, 'swing', true);
    this.prepare(player, 'hit', true);
  }

  aim(spell, sent = false) {
    clearTimeout(this.timer);
    const player = world.player;
    if (!spell?.id || !player || player.isDead || !enabled()) return;
    if (sent) this.prepare(player, 'cast');
    else this.timer = setTimeout(() => {
      if (world.player === player) this.prepare(player, 'cast');
    }, 90);
  }

  attack(serial) {
    const player = world.player;
    const target = world.mobiles.get(serial >>> 0);
    if (!player || !enabled() || !nearby(target, player)) {
      this.slots.delete('opponent');
      if (!player?.warMode) this.slots.delete('swing');
      return;
    }
    this.prepare(player, 'swing');
    this.prepare(target, 'hit');
  }

  telegraphs() {
    const player = world.player;
    if (!player || !enabled()) return;
    // The world has validated IDs, visibility, map and expiry already.
    for (const cue of activeCombatCues(world)) {
      if (cue.shape !== 'target' || this.seen.has(cue)) continue;
      this.seen.add(cue);
      if (cue.sourceSerial === player.serial) this.attack(cue.targetSerial);
      else if (cue.targetSerial === player.serial) {
        this.prepare(player, 'hit');
        const attacker = world.mobiles.get(cue.sourceSerial);
        if (nearby(attacker, player)) this.prepare(attacker, 'swing');
      }
    }
  }

  prepare(mob, gesture, warOnly = false) {
    const player = world.player;
    if (!player || player.isDead || mob.isDead || !enabled()) return;
    if (mob !== player && this.slots.get('opponent')?.mob !== mob) this.slots.delete('opponent');
    if (!canRenderWearables(mob.body)) return;
    // A slow frame after travel can keep the governor critical for several
    // seconds. Reserve low-priority work for direct local input in that case.
    if (mob !== player && clientPerformanceGovernor.level === 'critical') return;
    const slot = mob === player ? gesture : 'opponent';
    const old = this.slots.get(slot);
    const revision = mob._equipmentRevision, art = assets.mobileRevision, body = mob.body;
    const map = mob.map ?? world.mapId;
    const now = performance.now();
    if (old?.mob === mob && old.gesture === gesture && old.revision === revision && old.art === art
        && old.body === body && old.map === map && now - old.time < 3000) {
      if (!warOnly) old.warOnly = false;
      return;
    }
    const job = { mob, gesture, revision, art, body, map, time: now, warOnly };
    this.slots.set(slot, job);
    const current = () => this.slots.get(slot) === job && enabled() && assets.mobileRevision === art
      && player === world.player && !player.isDead && (!job.warOnly || player.warMode)
      && !mob.isDead && mob.body === body && mob._equipmentRevision === revision && (mob.map ?? world.mapId) === map
      && (mob === player || (clientPerformanceGovernor.level !== 'critical'
        && world.mobiles.get(mob.serial) === mob && nearby(mob, player)));
    // Collapse successive attack requests before resolving any wardrobe.
    queueMicrotask(() => {
      if (!current()) return;
      const pose = mobileAppearance(mob);
      const group = gesture === 'cast' ? 16 : gesture === 'hit' ? 20 : swingGroup(pose.equipment, pose.mount);
      const facing = animationFacing(mob.direction);
      const warm = (id, wearer) => {
        void assets.prepareClassicCombat(id, group, facing, wearer, current).catch(() => {});
      };
      warm(pose.body, false);
      const sprite = this.sprites.get(mob.serial);
      const covered = sprite?._equipRevision === revision ? sprite._coveredLayers : 0;
      for (const layer of WORN_LAYERS) {
        const item = pose.equipment?.get(layer);
        if (!item || (covered & (1 << layer))) continue;
        const { animBody } = assets.resolveEquipAnim(body, item.itemId, item.hue, item.classicAnimationId);
        if (animBody) warm(animBody, assets.equipmentArtContext(animBody, body, item.itemId));
      }
    });
  }

  destroy() {
    clearTimeout(this.timer);
    for (const unsubscribe of this.off) unsubscribe();
    this.slots.clear();
    this.war = null;
  }
}
