// Nearby actors only need the first pose. For our own player, wait for
// the outfit to load before preparing the small Classic movement sheets.
import { assets } from '../assets/asset-manager.js';
import { animationItemId } from '../assets/equipment-presentation.js';
import { bus } from '../core/event-bus.js';
import { predictedCreatureBounds } from '../assets/creature-visibility.js';
import { warmOriginalWearableFit } from '../assets/originals-wearable-fit.js';
import { characterPose, warmCharacterSet } from '../assets/originals-character-set.js';
import { world } from '../world/world.js';
import { mountInfoForItem } from '../shared/mount-data.js';
import { LAYER_MOUNT, LAYER_BACKPACK } from '../shared/layers.js';
import { BODY_GARGOYLE_FEMALE, BODY_GARGOYLE_MALE, canRenderWearables } from '../shared/bodies.js';
import { Action, resolveRenderableGroup, animationFacing } from './mobile-animation.js';

export function mountBodyFor(mountItem, info) {
  const body = info?.body ?? (mountItem && assets.tiledata?.statics?.[mountItem]?.animId | 0);
  return body > 0 && body < 0xffff ? body : 0;
}

const MAX_NEARBY = 48;
const MAX_BODY_POSES = 12;
const MAX_OUTFITS = 4;
const NEARBY_RADIUS = 7;

// Initial 0x78 snapshots can arrive while LoginScene is streaming the map,
// before MobileRenderer subscribes. Queue the same sheets the first visible
// frame will need, without waiting for them or starting a second wardrobe.
export function prepareArrivalCharacters() {
  const player = world.player;
  const catalog = assets._originalArt;
  if (!player || assets.graphicsVersion !== 'originals' || !catalog?.characterSets) return;
  const offered = new Map();
  function offer(mob) {
    if (!mob?.body || mob.isDead || world.player !== player || catalog !== assets._originalArt) return;
    if (mob !== player && ((mob.map ?? 1) !== (player.map ?? 1)
      || Math.abs(mob.x - player.x) > NEARBY_RADIUS || Math.abs(mob.y - player.y) > NEARBY_RADIUS
      || (!offered.has(mob) && offered.size >= MAX_NEARBY))) return;
    const body = assets.mobileDefinitionArtBody(mob.body, mob.definitionId);
    if (!catalog.characterSets[body]?.world) return;
    const key = [body, mob._equipmentRevision].join('/');
    if (offered.get(mob) === key) return;
    const load = warmCharacterSet(assets, body);
    if (!load) return;
    offered.set(mob, key);
    void load.then(looks => {
      if (!looks || world.player !== player || catalog !== assets._originalArt || offered.get(mob) !== key
        || world.mobiles.get(mob.serial) !== mob || mob.isDead) return;
      // All actions of a compact character share the idle sheet.
      characterPose(assets, body, mob.equipment, 4, animationFacing(mob.direction), 0);
    });
  }
  offer(player);
  for (const mob of world.mobilesNear(player.x, player.y, player.map, NEARBY_RADIUS)) offer(mob);
  const arrivals = bus.on('mobile:incoming', offer);
  const changes = bus.on('mobile:equip', info => offer(world.mobiles.get(info.mobile >>> 0)));
  return () => { arrivals(); changes(); };
}

export function mobileAppearance(mob) {
  const body = assets.mobileDefinitionArtBody(mob.body, mob.definitionId);
  const equipment = canRenderWearables(mob.body) ? mob.equipment : null;
  const item = equipment?.get(LAYER_MOUNT)?.itemId;
  const id = item && item !== 0x3e96 ? item : 0;
  const mount = id ? mountBodyFor(id, mountInfoForItem(id)) : 0;
  const offhand = equipment?.get(2);
  const context = {
    isMounted: !!mount,
    inWarMode: !!mob.warMode,
    isFlying: !!mob.isFlying,
    armed: !!(equipment?.has(1) || offhand),
    armed2H: !!(assets.tiledata?.statics?.[animationItemId(offhand, assets.graphicsVersion)]?.flags & 2),
  };
  return { body, equipment, mount, context };
}

function prepareRestPose(mob, direction, poses, outfits) {
  const { body, equipment, mount, context } = mobileAppearance(mob);
  const group = resolveRenderableGroup(body, Action.Idle, context, direction);
  if (!mount && !context.isFlying && assets.graphicsVersion === 'originals'
    && assets._originalArt?.characterSets?.[body]?.world) {
    const catalog = assets._originalArt;
    const load = warmCharacterSet(assets, body);
    // A matching atlas already covers the entire outfit, even while its
    // PNGs are decoding. Keep ordinary warmup for unsupported equipment.
    if (load && characterPose(assets, body, equipment, group, direction, 0, 0, true)) return true;
    load?.then(looks => {
      if (looks && catalog === assets._originalArt && world.mobiles.get(mob.serial) === mob) {
        characterPose(assets, body, mob.equipment, group, direction, 0);
      }
    });
  }
  const key = `${body}:${group}:${direction}`;
  let rest;
  if (!poses.has(key)) {
    if (mob !== world.player && poses.size >= MAX_BODY_POSES) return false;
    poses.add(key);
    rest = assets.mobileFrameTexture(body, group, direction, 0, false).catch(() => {});
  }
  if (equipment?.size) {
    if (mob !== world.player && outfits.length >= MAX_OUTFITS) return false;
    outfits.push({ mob, direction, body, mount, group, context, rest });
  }
  return true;
}

function prepareOutfit({ mob, direction, body, mount, group, context, rest }, preparation) {
  const equipment = mob.equipment;
  const local = mob === world.player && assets.graphicsVersion === 'classic' && !context.isFlying;
  const ready = local ? [rest, assets._classicPoseReady] : null;
  const layers = local ? [[body, false]] : null;
  if (mount) {
    const bank = resolveRenderableGroup(mount, Action.Idle, null, direction);
    void assets.mobileFrameTexture(mount, bank, direction, 0, false).catch(() => {});
  }
  if (assets.graphicsVersion === 'originals') {
    void warmOriginalWearableFit(assets, assets.mobileRenderBody(body), equipment);
  }
  const gargoyle = mob.body === BODY_GARGOYLE_FEMALE || mob.body === BODY_GARGOYLE_MALE;
  for (const [layer, item] of equipment) {
    if (layer <= 0 || layer === LAYER_BACKPACK || layer >= LAYER_MOUNT) continue;
    const model = animationItemId(item, assets.graphicsVersion);
    const { animBody } = assets.resolveEquipAnim(mob.body, model, item.hue, item.classicAnimationId);
    if (!animBody) continue;
    const wearer = assets.equipmentArtContext(animBody, mob.body, model);
    const bank =
      gargoyle && !mount ? resolveRenderableGroup(animBody, Action.Idle, context, direction, wearer) : group;
    const pose = assets.mobileFrameTexture(animBody, bank, direction, 0, wearer).catch(() => {});
    ready?.push(pose);
    layers?.push([animBody, wearer]);
  }
  if (!local) return;
  const art = assets.mobileRevision, revision = mob._equipmentRevision;
  const key = [mob.serial, body, art, revision, mount, context.inWarMode].join('/');
  if (preparation.strides === key) return;
  preparation.strides = key;
  void Promise.all(ready).then(() => {
    if (preparation.disposed || preparation.strides !== key || mob !== world.player || mob.isDead
        || mob._equipmentRevision !== revision || assets.mobileRevision !== art
        || assets.graphicsVersion !== 'classic' || !assets._classicMovement?.shards.size) return;
    for (const [id, wearer] of layers) {
      const walk = resolveRenderableGroup(id, Action.Walk, context, direction, wearer);
      const run = resolveRenderableGroup(id, Action.Run, { ...context, run: true }, direction, wearer);
      void assets.prepareClassicStride(id, walk, direction, wearer).catch(() => {});
      if (run !== walk) void assets.prepareClassicStride(id, run, direction, wearer).catch(() => {});
    }
  });
}

export class MobilePreparation {
  pending = new Set();
  recent = new WeakMap();
  // Local prediction starts movement before a remote 0x77 can arrive.
  // Request the new facing's resting pose while the stride is playing.
  observe(mob) {
    if (!mob || !assets.mobilesAtlas) return;
    if (
      mob === this.rider &&
      this.facing === mob.direction &&
      this.revision === mob._equipmentRevision &&
      this.warMode === mob.warMode &&
      this.flying === mob.isFlying &&
      this.art === assets.mobileRevision &&
      this.body === mob.body
    )
      return;
    this.rider = mob;
    this.facing = mob.direction;
    this.revision = mob._equipmentRevision;
    this.warMode = mob.warMode;
    this.flying = mob.isFlying;
    this.body = mob.body;
    this.art = assets.mobileRevision;
    this.offer(mob);
  }
  // Collapse a 0x78 followed by several 0x2E packets. Inspect a crowd for
  // distinct humanoid facings without preparing a full outfit for everyone.
  offer(mob) {
    if (!mob || !assets.mobilesAtlas || this.disposed || mob.isDead || !mob.body) return;
    const p = world.player;
    if (
      mob !== p &&
      (!p ||
        this.pending.size >= MAX_NEARBY ||
        (this.pending.size >= MAX_OUTFITS && !canRenderWearables(mob.body)) ||
        p.map !== mob.map ||
        Math.abs(p.x - mob.x) > NEARBY_RADIUS ||
        Math.abs(p.y - mob.y) > NEARBY_RADIUS)
    )
      return;
    if (!this.pending.size) queueMicrotask(() => this.flush());
    this.pending.add(mob);
  }
  flush() {
    const now = performance.now();
    const poses = new Set(), outfits = [];
    for (const mob of this.pending) {
      if (!mob.body || mob.isDead || world.mobiles.get(mob.serial) !== mob) continue;
      // The renderer ranks streamed creatures after movement and direction
      // updates have settled. A nearby offscreen actor may be walking away.
      if (mob !== world.player && assets.graphicsVersion === 'originals'
        && predictedCreatureBounds(assets, assets.mobileDefinitionArtBody(mob.body, mob.definitionId))) continue;
      const direction = animationFacing(mob.direction);
      const key = [
        direction,
        mob.body,
        mob.definitionId,
        mob._equipmentRevision,
        mob.isFlying,
        mob.warMode,
        assets.graphicsVersion,
        assets.mobileRevision,
      ].join('/');
      const old = this.recent.get(mob);
      if (old?.key === key && now - old.time < 3000) continue;
      if (prepareRestPose(mob, direction, poses, outfits)) this.recent.set(mob, { key, time: now });
    }
    this.pending.clear();
    for (const outfit of outfits) prepareOutfit(outfit, this);
  }
  destroy() {
    this.disposed = true;
    this.rider = null;
    this.pending.clear();
  }
}
