// Animated mobile renderer. Each visible mobile owns:
//   - a MobileAnimation state machine (action / direction / frame)
//   - one Pixi Sprite that swaps Textures as frames advance
//   - a name plate Text overlay
//
// The state machine is driven by world events:
//   - mobile:incoming / mobile:moving → setDirection + Walk action
//   - mobile:idle (synthesized after a short movement grace) → Idle
//   - mobile:anim (0x6E / 0xE2 from server) → setAction(custom, oneShot=true)

import { CLASSIC_COMBAT_BANK } from '@uo/protocol/animation';
import { Container, Graphics, Text, TextStyle, MeshSimple, ColorMatrixFilter } from 'pixi.js';
import { UI_FONT_FAMILY, UI_TEXT_RESOLUTION } from '../ui/text-quality.js';

// Shared TextStyle for every name-plate — client perf round 2 #15.
// Pixi v8 caches glyph rasters per TextStyle, so reusing a singleton
// across N mob sprites cuts the canvas-cache cost from O(N) to O(1).
const NAME_PLATE_STYLE = new TextStyle({
  fill: 0xf0e8c0, fontSize: 13,
  fontFamily: UI_FONT_FAMILY, fontWeight: 650,
  stroke: { color: 0x000000, width: 2, join: 'round' },
});
import { worldToScreenX, worldToScreenY, depthKey, LAYER_MOBILE } from './iso.js';
import { camera } from './camera.js';
import { world } from '../world/world.js';
import { assets } from '../assets/asset-manager.js';
import { animationItemId } from '../assets/equipment-presentation.js';
import { applyHueTo, applyMountHueTo } from './hue-filter.js';
import { MobileAnimation, Action, ANIMATION_PRIORITY, resolveGroup, resolveRenderableGroup } from './mobile-animation.js';
import { bus } from '../core/event-bus.js';
import { audio } from '../managers/audio-manager.js';
import { lightPoints } from './light-points.js';
import { atmosphere, shadowVector } from './atmosphere-settings.js';
import { auraManager } from '../managers/aura-manager.js';
import { targetManager } from '../managers/target-manager.js';
import { CHARACTER_FALL_MS, corpseManager } from '../managers/corpse-manager.js';
import { garmentState } from '../world/garment-weather.js';
import { profile } from '../managers/profile-manager.js';
import { acquireSprite, releaseSprite, retainTexture, releaseTexture } from './sprite-pool.js';
import { MobilePreparation, mountBodyFor } from './mobile-preparation.js';
import { MobileFrameBatch, PENDING_LAYER } from './mobile-frame-batch.js';
import { CombatPreparation } from './combat-preparation.js';
import { CreatureEncounters } from './creature-encounters.js';
import { mountInfoForItem } from '../shared/mount-data.js';
import { originalTribalPaintReferenceBody } from '../assets/originals-creature-animations.js';
import { CHARACTER_CUFFS, characterPose, reusableCharacterPose } from '../assets/originals-character-set.js';
import { originalMobileFit, originalSupplementalMobileFit, originalsFitDescriptor, PENDING_FIT, warmOriginalWearableFit } from '../assets/originals-wearable-fit.js';
import { GARGOYLE_FLIGHT_FRAME_COUNT, originalsGargoyleFlightAction } from '../assets/originals-fit-supplemental-actions.js';
import { pickLayerOrder, worldLayerOrder, isLayerCovered } from './mobile-layer-order.js';
import { LAYER_BACKPACK, LAYER_MOUNT, LAYER_HAIR, LAYER_HELM, LAYER_ROBE, LAYER_ONE_HANDED, LAYER_TWO_HANDED,
  isHeadCoveredByRobe } from '../shared/layers.js';
import { FLAG_WEAPON } from '../shared/tiledata-flags.js';
import { BODY_HUMAN_MALE, BODY_HUMAN_FEMALE, BODY_ELF_FEMALE, BODY_ELF_MALE,
  BODY_GARGOYLE_FEMALE, BODY_GARGOYLE_MALE, canRenderWearables } from '../shared/bodies.js';

// Shared shadow indices buffer — every MobileSprite reuses it (Pixi only
// reads it on geometry construction). Saves an allocation per mob.
const SHADOW_INDICES = new Uint32Array([0, 1, 2, 1, 3, 2]);

// Grace after interpolation before returning to idle. One slow browser frame
// is enough to bridge adjacent steps without holding a run pose after release.
const WALK_LATCH_SLACK_MS = 80;

const ORIGINALS_MOBILE_HUE = { resolution: 2, premultiplied: true };
const ORIGINALS_PEOPLE = new Set([BODY_HUMAN_MALE, BODY_HUMAN_FEMALE, BODY_ELF_MALE, BODY_ELF_FEMALE]);
const ORIGINALS_ELF_HOOD_TRACKS = new Set([898, 987, 65019]);
const highResolutionMobile = texture => texture?._uoGfxV2 && texture.source?.resolution > 1;
const equipmentHueOptions = texture => highResolutionMobile(texture) ? ORIGINALS_MOBILE_HUE : undefined;

// Compact-only group. Never ask a native body or its overlays for a chair clip.
const SEATED_GROUP = 255;

// All sixteen coats in the Originals horse rig share saddle registration.
// Positions in logical pixels relative to the projected tile, before mirroring.
// The back stays almost still at a walk. At a gallop the saddle drops and
// slides backwards during extension, particularly in the two side views.
const HORSE_RIG = new Set([114, 115, 116, 117, 118, 119, 120, 121, 177, 178, 179, 190, 200, 204, 226, 228]);
// A few other painted backs sit substantially higher or lower than the
// canonical mount table assumes (e.g. wild tiger vs amber riding tiger).
// Use their measured seat heights only on the matching Originals mounts.
const PAINTED_BACK_OFFSETS = new Map([
  [187, -10], [193, -10], [194, -5], [195, -7], [276, -4], [284, -7],
  [791, -7], [794, -5], [1069, 10], [1254, 1], [1407, 8], [1408, -5],
  [1410, 6], [1424, -6], [1440, 12], [1510, -6], [1549, -8], [1553, 6],
  [1638, -8], [1651, -9],
]);
const AT_REST = [[0, -49], [-2, -48], [0, -46], [1, -49], [0, -49]];
const LEFT_STEP = [[0, -49], [-2, -48], [1, -46], [1, -49], [0, -49]];
const RIGHT_STEP = [[0, -49], [-1, -48], [0, -46], [1, -49], [0, -49]];
const COLLECTED = [[0, -49], [-2, -45], [1, -44], [0, -48], [0, -49]];
const EXTENDED = [[0, -49], [0, -43], [2, -42], [1, -47], [0, -48]];
const SADDLE = [LEFT_STEP, AT_REST, RIGHT_STEP, RIGHT_STEP, LEFT_STEP];
const GALLOP = [COLLECTED, COLLECTED, EXTENDED, EXTENDED, COLLECTED];
const FOREGROUND_INDICES = new Uint32Array([0, 1, 2, 1, 3, 2, 2, 3, 4, 3, 5, 4, 4, 5, 6,
  5, 7, 6, 6, 7, 8, 7, 9, 8, 8, 9, 10, 9, 11, 10]);

// Six horizontal sections of the mount in front of the rider. Only reveal
// the neck between the reins and the flank beyond the near knee. A profile
// already hides the far leg in the painting and needs no extra draw.
function foregroundSections(d, knee) {
  const edge = Math.max(2, Math.min(12, Math.abs(knee) - 5));
  switch (d) {
    case 0: return [[-60,-14,14], [-15,-9,9], [-8,-6,6], [0,-5,5], [6,-edge,edge], [28,-edge,edge]];
    case 1: return [[-32,-32,-21], [-10,-32,-12], [-6,-32,-6], [-2,-32,-2], [4,-32,1], [28,-32,0]];
    case 3: return [[-6,10,32], [-4,6,32], [-1,3,32], [1,0,32], [8,-2,32], [28,0,32]];
    case 4: return [[-3,-3,3], [-1,-5,5], [1,-7,7], [5,-edge,edge], [15,-edge,edge], [28,-edge,edge]];
  }
}

function gargoyleAirGroup(anim, flight) {
  if (flight != null) return flight;
  const action = anim.action;
  if (action === 'block' || action === 'parry' || action === 'flyBlock') return 76;
  // Only the semantic hover selector uses 64 in this set. A native
  // attack (64) arriving over the wire still means a flying attack.
  const group = resolveGroup(anim.body, action);
  if (group === 64 || (group >= 9 && group <= 14)) return 66;
  if (group === 18 || group === 19) return group + 49;
  if (group === 16 || group === 17) return group + 53;
  if (group === 77) return 69;
  if (group === 20) return 71;
  if ((group >= 66 && group <= 72) || group === 75 || group === 76
      || group === 21 || group === 22 || group === 62 || group === 63) return group;
  return null;
}

// The shard sends 9 for generic melee, including two-handed weapons.
// The Weapon flag also appears on shields, bows and lights. Only select a
// variant for a known two-handed animation track with the other hand free.
const HEAVY_SWING = new Set([519, 583, 611, 612, 613, 634, 653, 660, 960, 1028, 1047]);
const WIDE_SWING = new Set([526, 614, 617, 624, 628, 648, 659, 676, 677, 930, 933, 935, 1027, 1041, 1042]);
const THRUST = new Set([636, 641, 663, 675, 934, 1040]);

function meleeGroup(equipment, look, direction) {
  const item = animationItemId(equipment?.get(LAYER_TWO_HANDED), 'originals', look?.slots.get(LAYER_TWO_HANDED));
  if (!item || equipment.has(LAYER_ONE_HANDED) || !look?.slots.get(LAYER_TWO_HANDED)?.has(item)) return 9;
  const tile = assets.tiledata?.statics?.[item];
  if (!(tile?.flags & FLAG_WEAPON)) return 9;
  let group;
  if (tile.layer === LAYER_TWO_HANDED) {
    group = THRUST.has(tile.animId) ? 14 : WIDE_SWING.has(tile.animId) ? 13 : HEAVY_SWING.has(tile.animId) ? 12 : 9;
  } else {
    // weapons.js equips this pike and these hammers in the opposite bank.
    group = item === 0x26bc ? 14 : item === 0x1439 || item === 0x143d ? 12 : 9;
  }
  return look.body.get(group)?.[direction] ? group : 9;
}

function characterGroup(anim, sitting, flight, equipment, look) {
  const gargoyle = anim.body === BODY_GARGOYLE_FEMALE || anim.body === BODY_GARGOYLE_MALE;
  if (anim.isFlying) return gargoyle ? gargoyleAirGroup(anim, flight) : null;
  if (sitting) return SEATED_GROUP;
  if (anim.isMounted) {
    // A missing native riding bank may map to a pedestrian. Look up the
    // intended rider group directly and let an incomplete set fall through.
    const group = resolveGroup(anim.body, anim.action, anim);
    // Thrown weapons and older shards send the ground combat numbers
    // even while mounted. Preserve the server timing on the seated clip.
    if (group >= 9 && group <= 14) return 26;
    if (group === 18 || group === 19) return group + 9;
    return group >= 23 && group <= 29 ? group : null;
  }
  // A missing native emote or death direction does not make the matching
  // compact pose unavailable. Only the eventual fallback needs that bank.
  if (anim.action === 9) return meleeGroup(equipment, look, anim.direction);
  if (anim.action === Action.Run) return anim.armed ? 3 : 2;
  const group = resolveGroup(anim.body, anim.action, anim);
  if (gargoyle && (group === 72 || group === 75)) return group;
  if (group === SEATED_GROUP || (group >= 23 && group <= 29) || group >= 62) return null;
  return group;
}

const isStrideGroup = group => (group >= 0 && group <= 3) || group === 15 || group === 23 || group === 24
  || group === 62 || group === 63;

class MobileSprite {
  constructor(serial) {
    this.serial = serial >>> 0;
    this.container = new Container();
    this.container.label = `mob(${this.serial.toString(16)})`;
    this._body = new Graphics();
    this._dir = new Graphics();
    /** @type {Sprite | null} */
    this._sprite = null;
    /** @type {Map<number, Sprite>} layer id -> overlay sprite (eq) */
    this._equipSprites = new Map();
    /** @type {number} */
    this._spriteHue = -1;
    this._spriteHueOptions = undefined;
    this._equipRevision = -1;
    this._readyLayers = 0;
    this._coveredLayers = 0;
    /** @type {MeshSimple | null} sheared half-height shadow under feet */
    this._shadow = null;
    /** @type {Container | null} aura ring under feet (party / notoriety) */
    this._aura = null;
    /** @type {Sprite | null} mount sprite (Layer 25) — drawn beneath body */
    this._mountSprite = null;
    /** @type {MobileAnimation} dedicated state machine for the mount */
    this._mountAnim = new MobileAnimation();
    this._mountBody = 0;
    this._mountHueApplied = -1;
    this._riderOffsetX = 0;
    this._riderOffsetY = 0;
    /** desaturate + alpha filter applied while mob is hidden / dead */
    this._dimFilter = null;
    /** monotone X+Y so we can detect whole-tile crossings for footstep audio */
    this._lastTileX = 0;
    this._lastTileY = 0;
    this._stepIndex = 0;
    this._anim = new MobileAnimation();
    /** ms timestamp of last mobile:moving event */
    this._lastMoveAt = 0;
    this._moveDurationMs = 400;
    /** @type {Text} */
    this._label = new Text({
      text: '', style: NAME_PLATE_STYLE, resolution: UI_TEXT_RESOLUTION, roundPixels: true,
    });
    this._label.anchor.set(0.5, 1);
    // Y is set dynamically in tick() using the body's current frame
    // height — `-22` was the old static fallback that put the label
    // under the chin for tall (78px) human bodies. Will be overwritten
    // every tick once we have a meta.h.
    this._label.position.set(0, -78);
    this.container.addChild(this._body, this._dir, this._label);
    this._stackDirty = true;
    this._lastStackDir = -1;
    this._seenStamp = 0;
  }

  /** One-shot custom action driven by 0x6E / 0xE2. */
  playAction(action, opts = {}) {
    // CUO `Mobile.SetAnimation(action, delay, frameCount, repeatCount)`
    // — server-scripted long emotes ship a custom frame count + delay
    // so the visual length matches the gameplay timer (axe swing 3 s,
    // staff cast 4 s). Previously we ignored everything except the
    // action id, so every custom anim collapsed to default speed.
    const accepted = this._anim.setAction(action, {
      oneShot: opts.oneShot ?? true,
      frameCount: opts.frameCount,
      repeatCount: opts.repeatCount,
      delay: opts.delay,
      reverse: opts.reverse,
      staticFrame: opts.staticFrame,
      priority: opts.priority ?? ANIMATION_PRIORITY.Server,
      holdLastFrame: opts.holdLastFrame,
      preserveOpening: this.serial === world.player?.serial && canRenderWearables(world.player.body) && assets.graphicsVersion === 'classic'
        && action >= 9 && action <= 19 && CLASSIC_COMBAT_BANK[action] != null,
    });
    if (accepted && opts.reverse && opts.staticFrame == null && assets.graphicsVersion === 'originals'
        && this._characterCache?.wearer === this._anim.body) {
      const { body, isFlying, inWarMode, direction } = this._anim;
      const group = characterGroup(this._anim, false, originalsGargoyleFlightAction(body, action, isFlying, inWarMode),
        this._characterCache.equipment, this._characterCache.pose.fit);
      const count = this._characterCache.pose.fit.body.get(group)?.[direction]?.length;
      if (count) {
        this._anim._frameCount = count;
        this._anim.frame = (this._anim._frameCountOverride || count) - 1;
      }
    }
  }

  /** Build / refresh the drop-shadow mesh. Mirrors CUO Batcher2D
   *  `DrawShadow` (Batcher2D.cs:308-361) — a sheared half-height copy of
   *  the body bitmap, painted with SHADER_SHADOW (black tint, 45 %α).
   *  All coords are mesh-local (origin = body anchor / tile centre):
   *    topY = -h - cy + 0.5h - 10 = -0.5h - cy - 10
   *    botY = topY + 0.5h
   *    skew = 0.5h to the right at top vertices */
  _updateShadow(meta, mirror, mob, anchorAtFeet = false) {
    if (!meta || meta.w <= 0 || meta.h <= 0) {
      if (this._shadow) this._shadow.visible = false;
      return;
    }
    const { w, h, cx, cy } = meta;
    // Use the interpolated feet rather than the newest acknowledged tile.
    // Otherwise the shadow flips one step early when crossing a torch.
    const ox = mob?.offsetX || 0, oy = mob?.offsetY || 0;
    const sun = mob && atmosphere().shadows
      ? shadowVector(world.sun, mob.x + (oy + ox) / 44, mob.y + (oy - ox) / 44,
        mob.z, mob.serial, lightPoints.visibleLights)
      : world.sun;
    const slope = sun?.skew ?? .5, height = sun?.height ?? .5;
    const skew = h * slope;
    // Originals frames can have asymmetric crops and varying transparent
    // margins. Project about the same foot pivot as the sprite, including
    // when the UVs flip, so the shadow does not jump with the crop.
    const botY = anchorAtFeet ? -cy * height : -cy - 10;
    const topY = botY - h * height;
    const left = anchorAtFeet ? (mirror ? cx - w : -cx) + cy * slope : -cx;
    const right = left + w;
    // The projected quad and the facing change independently. Compare at
    // buffer precision: a fractional sun angle otherwise dirties the mesh
    // every frame even when its Float32 coordinates have not changed.
    const mesh = this._shadow?.destroyed ? null : this._shadow;
    const positions = mesh?.geometry.getBuffer('aPosition');
    const verts = positions?.data ?? new Float32Array(8);
    if (!positions || verts[0] !== Math.fround(left + skew) || verts[1] !== Math.fround(topY)
        || verts[2] !== Math.fround(right + skew) || verts[4] !== Math.fround(left)
        || verts[5] !== Math.fround(botY) || verts[6] !== Math.fround(right)) {
      verts[0] = left + skew;  verts[1] = topY;
      verts[2] = right + skew; verts[3] = topY;
      verts[4] = left;         verts[5] = botY;
      verts[6] = right;        verts[7] = botY;
      positions?.update();
    }
    const uv = mesh?.geometry.getBuffer('aUV');
    const uvs = uv?.data ?? new Float32Array(8);
    const u = mirror ? 1 : 0;
    if (!uv || uvs[0] !== u) {
      uvs[0] = uvs[4] = u;
      uvs[2] = uvs[6] = 1 - u;
      uvs[5] = uvs[7] = 1;
      uv?.update();
    }
    if (!mesh) {
      this._disposeShadow();
      this._shadow = new MeshSimple({
        texture: this._sprite.texture,
        vertices: verts, uvs, indices: SHADOW_INDICES,
      });
      this._shadow.autoUpdate = false;
      this._shadow.onRender = null;
      this._shadow.tint = 0x000000;
      this._shadow.alpha = 0.45;
      retainTexture(this._shadow.texture);
      this.container.addChild(this._shadow);
      this._stackDirty = true;
    } else if (mesh.texture !== this._sprite.texture) {
      // Rebind an animated frame without constructing a new GPU mesh per step.
      const old = mesh.texture;
      mesh.texture = this._sprite.texture;
      retainTexture(mesh.texture);
      releaseTexture(old);
    }
    this._shadow.alpha = sun?.opacity ?? .45;
    if (anchorAtFeet && this._riderOffsetY) {
      this._shadow.position.set(this._riderOffsetX - this._riderOffsetY * slope, this._riderOffsetY * height);
    }
    this._shadow.visible = true;
  }

  _disposeShadow() {
    const shadow = this._shadow;
    if (!shadow) return;
    const texture = shadow.texture;
    this._shadow = null;
    if (!shadow.destroyed) shadow.destroy();
    releaseTexture(texture);
  }

  /** Audit #36 P3 #13 — yellow-orange halo under the current combat
   *  target. CUO `TargetManager.LastAttack` is reflected as a ground
   *  ring so the player knows who they're locked onto in a crowd.
   *  Renders a thin elliptical outline distinct from the party aura. */
  _updateCombatHalo(isTarget, alive, now, style = 'classic') {
    if (!isTarget || !alive) {
      if (this._combatHalo) this._combatHalo.visible = false;
      return;
    }
    if (!this._combatHalo) {
      this._combatHalo = new Graphics();
      this.container.addChildAt(this._combatHalo, 0);    // beneath sprite
      this._stackDirty = true;
    }
    if (this._haloStyle !== style) {
      this._haloStyle = style;
      const g = this._combatHalo.clear();
      if (style === 'classic') g.ellipse(0, -2, 26, 11).stroke({ color: 0xff8030, width: 2 });
      else {
        const color = style === 'attack' ? 0xff7846 : 0x7be6d6;
        g.ellipse(0, -2, 25, 10).stroke({ color: 0x130d0a, width: 3.5, alpha: .9 });
        g.ellipse(0, -2, 25, 10).stroke({ color, width: 1.5 });
        for (const sign of [-1, 1]) {
          g.poly([19*sign, -2, 31*sign, -7, 29*sign, -2, 31*sign, 3])
            .fill({ color }).stroke({ color: 0x150d09, width: 1.5 });
          g.circle(25*sign, -2, 1.65).fill(0xfff0c4);
        }
      }
    }
    const pulse = 0.5 + 0.5 * Math.sin(now / 280);
    this._combatHalo.alpha = style === 'classic' ? 0.5 + pulse * 0.4 : 0.94;
    this._combatHalo.visible = true;
  }

  /** Aura ring under feet — coloured glow used by CUO when party-aura
   *  or noto-aura is enabled (MobileView.cs:52-63). We render a soft
   *  ellipse Graphics; cheap and matches CUO visual at MVP scope. */
  _updateAura(notoColor, isParty, alive, now) {
    const enabled = alive && notoColor != null;
    if (!enabled) {
      if (this._aura) this._aura.visible = false;
      return;
    }
    if (!this._aura) {
      // Separate alpha curves on two stable shapes avoid invalidating
      // Pixi's geometry and tessellating both ellipses on every pulse.
      this._aura = new Container();
      this._aura.addChild(
        new Graphics().ellipse(0, -2, 24, 10).fill(0xffffff),
        new Graphics().ellipse(0, -2, 16, 6).fill(0xffffff),
      );
      this.container.addChild(this._aura);
      this._stackDirty = true;
    }
    const color = isParty ? 0x40c0ff : notoColor;
    // Bigger / pulsing for the local player so it's findable on a
    // crowded screen — animation atlases are tiny (22×39 idle frame)
    // and at low zoom the avatar otherwise vanishes into the floor.
    const pulse = 0.5 + 0.5 * Math.sin(now / 320);
    if (this._aura.tint !== color) this._aura.tint = color;
    this._aura.children[0].alpha = 0.25 + pulse * 0.15;
    this._aura.children[1].alpha = 0.5 + pulse * 0.2;
    this._aura.visible = true;
  }

  /** Apply transient selection/range/damage tint to the assembled mobile.
   *  Body, equipment and mount are separate Pixi sprites; tinting only the
   *  body made clothing remain brightly coloured and also left a stale gray
   *  tint after an entity returned into range. */
  _setVisualTint(tint) {
    if (this._sprite) this._sprite.tint = tint;
    if (this._mountSprite) this._mountSprite.tint = tint;
    if (this._mountFront) this._mountFront.tint = tint;
    for (const sp of this._equipSprites.values()) sp.tint = tint;
  }

  /** Mark this mobile as moving — animation switches to Walk. */
  markMoving(now = performance.now(), running = false, durationMs = running ? 200 : 400) {
    this._lastMoveAt = now;
    this._moveDurationMs = Math.max(1, durationMs | 0);
    const action = running ? Action.Run : Action.Walk;
    if (this._anim.action !== action) {
      this._anim.setAction(action, { priority: ANIMATION_PRIORITY.Locomotion });
    }
  }

  /** Per-frame update. */
  tick(dt, mob, isPlayer, partyContains = false, now = performance.now(), encounters = null, frames = new MobileFrameBatch()) {
    // Movement interpolation — Mobile.offsetX/Y decays from old-tile
    // delta (-22,-22 etc) to 0 over walk animation. Sprite slides
    // instead of teleporting. Logical (x,y) is already the new tile.
    const stillLerping = mob.tickMoveStep(now);
    // Multi-step deque — when the current lerp ends and there are more
    // pending steps queued (NPC multi-tile MoveTo), start the next.
    const startedQueuedStep = (mob.queuedStepCount ?? mob.steps?.length ?? 0) > 0
      ? mob.drainNextStep(now)
      : false;
    // The compact corpse item owns the fall, even if a fresh ghost with
    // the same serial replaces the owner in the very same network flush.
    // Only yield once the item has a real, pickable body. A walking ghost
    // or a resurrected character always regains control immediately.
    const fall = this._corpseFall;
    if (fall) {
      if (!mob.isDead || stillLerping || startedQueuedStep || assets.graphicsVersion !== 'originals'
          || performance.now() >= fall.fallAt + (mob.body === fall.body && !isPlayer ? 500 : CHARACTER_FALL_MS)) {
        this._corpseFall = null;
      } else if (fall.compactReady) {
        this.container.visible = false;
        return;
      }
    }
    // Select the body before its gait. setBody resets the animation, which
    // would otherwise turn a newly observed moving animal's first pose idle.
    const renderBody = (mob.isDead && (mob.body === 0x190 || mob.body === 0x191))
      ? mob.body + 2
      : assets.mobileDefinitionArtBody(mob.body, mob.definitionId);
    this._anim.setBody(renderBody);
    const isMovingNow = stillLerping || startedQueuedStep || mob.offsetEndAt > now;
    if (isMovingNow) {
      this._lastMoveAt = now;
      const durationMs = (mob.offsetEndAt ?? 0) - (mob.offsetStartAt ?? 0);
      if (durationMs > 0) this._moveDurationMs = durationMs;
      const locomotion = mob.moveRunning ? Action.Run : Action.Walk;
      if (this._anim.action !== locomotion) {
        this._anim.setAction(locomotion, { priority: ANIMATION_PRIORITY.Locomotion });
      }
    }
    // NB: do NOT zero `_lastMoveAt` the moment a lerp ends. Continuous
    // RMB-walk fires `markMoving()` each cadence step (~200-400 ms);
    // the previous lerp routinely finishes 1-2 frames before the next
    // markMoving lands. Snapping to Idle in that gap caused the
    // animation to jerk because the next `setAction(Walk)` resets
    // `frame=0` (Idle→Walk is not a locomotion-preserving transition)
    // so the legs jerked back to the start frame each step. The
    // movement-latch gate further down handles the legitimate "user
    // actually stopped walking" case after a short frame gap.
    void stillLerping;
    const projX = worldToScreenX(mob.x, mob.y);
    const projY = worldToScreenY(mob.x, mob.y, mob.z);
    // CUO MobileView.cs:43 lifts mobiles 3 px above the tile floor.
    // Math.round on the final screen position kills sub-pixel shimmer
    // during walk lerp — offsetX/Y are fractional (decay 22→0 over
    // the step) and Pixi's `roundPixels` flag is honoured per sprite
    // only, not for the whole container subtree. Equipment overlays
    // inherit container.position so rounding here also stabilises
    // the cloak / staff / body lockstep.
    // Audit rev.4 P2 — hurt recoil shake. CUO `MobileView` does a
    // brief sprite jitter on hit; we add a 2-3px horizontal oscillation
    // for 280 ms after `damage:apply`. The jitter wraps the existing
    // walk-lerp offsetX so it doesn't fight the walk animation.
    let shakeX = 0;
    const recoilUntil = mob._hurtRecoilUntil | 0;
    if (recoilUntil > now) {
      const t = (recoilUntil - now) / 280;     // 1 -> 0
      // Decaying sinusoid; 3 cycles total across 280ms feels like a hit.
      shakeX = Math.round(Math.sin((1 - t) * Math.PI * 6) * 3 * t);
    }
    // At 3x a whole world-pixel step translates to a visible three-pixel
    // jump. Quantize once at the final render resolution, before gear offsets.
    const grid = camera.pixelMotion ? camera.zoom : 1;
    const previousSeatLift = mob.sitPoseOffsetY | 0;
    const lift = 3 + mob.offsetZ + previousSeatLift;
    this.container.position.set(
      Math.round((projX + mob.offsetX + shakeX) * grid) / grid,
      grid === 1 ? Math.round(projY + mob.offsetY - lift) : Math.round((projY + mob.offsetY) * grid) / grid - lift,
    );

    this._anim.setDirection(mob.direction & 7);
    // People-body group selectors (CUO MobileAnimation::CorrectAnimationGroup):
    // mounted bodies use OnmountRideSlow/Fast (23/24); war-mode walk
    // uses WalkWarmode (15) instead of WalkUnarmed (0); equipped weapon
    // promotes Idle/Walk to the *Armed* groups. Without this the
    // ridden character animated as "running alongside" the mount and
    // war-mode walk used the peaceful idle gait.
    const wearsGear = !mob.isDead && canRenderWearables(mob.body);
    // Classic shards also place a boat pilot marker in the mount slot.
    // Keep pilots and unresolved custom mounts in an ordinary standing pose.
    const mount = wearsGear && mob.equipment?.get?.(LAYER_MOUNT);
    const mountItem = mount && mount.itemId !== 0x3e96 ? mount.itemId : 0;
    const mountInfo = mountItem ? mountInfoForItem(mountItem) : null;
    const mountBody = mountBodyFor(mountItem, mountInfo);
    const riding = !!mountBody;
    const oneHanded = wearsGear && mob.equipment?.get?.(1);
    const twoHanded = wearsGear && mob.equipment?.get?.(2);
    const armed = !!(oneHanded || twoHanded);
    // 2H detection: layer 2 is the "TwoHanded" wear slot but it's also
    // the shield slot. Mirror CUO Mobile.IsTwoHanded — only treat the
    // layer-2 item as a 2H weapon when its tiledata has the Weapon
    // flag (bit 0x2). A shield occupies the same layer but lacks the
    // flag, so the war stance falls through to the 1H pose (group 7).
    const tlFlags = twoHanded
      ? (assets.tiledata?.statics?.[animationItemId(twoHanded, assets.graphicsVersion)]?.flags | 0)
      : 0;
    const armed2H = !!twoHanded && (tlFlags & 0x2) !== 0;
    // Play a transition only for a change witnessed in an already loaded
    // character set. Movement and combat can interrupt this cosmetic beat.
    const previous = this._characterCache;
    if (previous?.wearer === renderBody && assets.graphicsVersion === 'originals' && !riding
        && (renderBody === BODY_GARGOYLE_MALE || renderBody === BODY_GARGOYLE_FEMALE)
        && this._anim.isFlying !== !!mob.isFlying && !isMovingNow && !mob.frozen
        && (this._anim.action === Action.Idle || this._anim._priority === ANIMATION_PRIORITY.Fidget)
        && !profile.get('ui.reducedMotion')) {
      const group = mob.isFlying ? 75 : 72;
      if (previous.pose.fit.body.get(group)?.[this._anim.direction]) {
        this._anim.setAction(group, { oneShot: true, priority: ANIMATION_PRIORITY.Fidget, delay: 84 });
      }
    }
    this._anim.setContext({
      isMounted: riding,
      // Mobile.warMode is the field name in world.js (set from
      // FLAG_WARMODE in the 0x77 / 0x78 decoder). My initial port
      // read mob.inWarMode which never existed — every mobile read as
      // peaceful regardless of the actual war-mode flag.
      inWarMode: !!mob.warMode,
      // Gargoyle flying — CUO `Mobile.IsFlying` (0xBF subop 0x32 ack +
      // ToggleGargoyleFly macro). When set, resolveGroup remaps walk/
      // idle/attack to the fly* labels.
      isFlying: !!mob.isFlying,
      armed,
      armed2H,
      run: this._anim.action === Action.Run || !!mob.moveRunning,
      moveDurationMs: isMovingNow ? this._moveDurationMs : 0,
    });
    // Paralyze freeze — set the anim-side flag so tick() pins frame 0.
    // CUO mirrors the same gate in Mobile.IsParalyzed.
    this._anim.frozen = !!mob.frozen;

    // Footstep sound on full-tile crossings (CUO `Mobile.PlayFootstepSounds`).
    // Throttled to 1 sound per 280 ms so a running player (200 ms/step)
    // does not fire 5 sounds per second. The limit gives ~3.5 footsteps
    // per second max, which matches the sprite's walk-cycle pacing
    // (8-frame run anim @ 70ms/frame = 560ms full cycle, 2 footsteps
    // per cycle ≈ 280ms apart). Hidden mobs / dead mobs stay silent.
    if (this._lastTileX !== mob.x || this._lastTileY !== mob.y) {
      const moved = (this._lastTileX !== 0 || this._lastTileY !== 0)
        && Math.max(Math.abs(this._lastTileX-mob.x),Math.abs(this._lastTileY-mob.y))===1;
      this._lastTileX = mob.x;
      this._lastTileY = mob.y;
      // CUO `Mobile.cs:529-568` `ProcessFootstepsSound` gates on
      // `IsHuman && !IsHidden && !IsDead && !IsFlying`. Without the
      // human gate every rat / scorpion / deer in view played the
      // walking-leather-boots sound. Audit #37 P2 #6: Body ids
      // 0x190..0x193 (Human), 0x025D/0x025E (Elf), 0x029A/0x029B
      // (Gargoyle) are all PEOPLE-table humanoids per CUO
      // `Mobile.IsHuman`. Was: only the human range matched, so Elf
      // and Gargoyle characters walked silently and had no shadow.
      // 0x190..0x193 are the
      // canonical human bodies (male + female + GM + GM-female).
      const _body = mob.body | 0;
      const isHuman = (_body >= 0x190 && _body <= 0x193)
                   || (_body === 0x025D || _body === 0x025E)
                   || (_body === 0x029A || _body === 0x029B);
      if (moved && isHuman && !mob.hidden && !mob.isDead) {
        const nowMs = now;
        const running = this._anim?.action === Action.Run || !!mob.moveRunning;
        const FOOTSTEP_MIN_INTERVAL_MS = riding
          ? 170
          : (running ? 170 : 330);
        if (!this._lastFootstepAt || (nowMs - this._lastFootstepAt) >= FOOTSTEP_MIN_INTERVAL_MS) {
          this._lastFootstepAt = nowMs;
          audio.playFootstep?.(mob,this._stepIndex++,running);
        }
      }
    }
    // Sit-anim: when the mob stands on a chair / throne static, swap the
    // walking/idle action to a static "sitting" pose. Mirrors CUO
    // SittingInfoData detection (Mobile.IsSitting check). MVP: detect a
    // chair static at the same tile and override frame to Idle frame 0.
    const canSit = this._anim.action === Action.Idle
      || this._anim.action === Action.Walk
      || this._anim.action === Action.Run;
    const originals = assets.graphicsVersion === 'originals';
    const compact = originals && wearsGear && assets._originalArt?.characterSets?.[renderBody]?.world
      && !assets._customMobileBodies.has(renderBody);
    const sitting = !isPlayer && !riding && canSit && !isMovingNow
      && !(compact && this._anim.isFlying) && detectChairUnder(mob);
    if (sitting && this._anim.action !== Action.Idle) {
      this._anim.setAction(Action.Idle, { priority: ANIMATION_PRIORITY.Locomotion });
      this._anim._frameAt = 0;
    }
    if (!sitting && (this._anim.action === Action.Walk || this._anim.action === Action.Run)) {
      // A full extra tile duration leaves the final Run frame on screen
      // after release (especially conspicuous at low FPS). One short frame
      // gap still bridges consecutive step requests without a gait reset.
      const movementLatchMs = WALK_LATCH_SLACK_MS;
      if (now - this._lastMoveAt > movementLatchMs) {
        this._anim.setAction(Action.Idle);
      }
    }
    // Movement and queued steps above must keep advancing even outside the
    // camera. Only hold the first ordinary pose, never an action or death.
    if (!this._sprite && encounters?.enabled && !isPlayer && mob !== world.player && !mob.isDead
      && !wearsGear && canSit && !this._anim._oneShot && encounters.defer(this, mob)) {
      this._anim.deferred = true;
      this.container.visible = false;
      return;
    }
    const entering = this._anim.deferred;
    if (entering) {
      this._anim.resumePose();
      this.container.visible = true;
    }
    if (sitting) {
      this._anim.frame = 0;          // hold first idle frame
      // Audit rev.4 P3 — sit-pose Y offset. CUO `MobileView.cs:18`
      // (SIT_OFFSET_Y = 4) lifts the body 4 px so the seat art shows.
      // We stash it on the mob so the position.set() above picks it
      // Audit #46 P3 — per-anim-group sit Y offset. Humans (PEOPLE 400+)
      // settle 4 px; gargoyles (665-667) sit deeper (8 px); animals
      // (200-399) much less (1-2 px). CUO `MobileView.cs` table.
      const b = mob.body | 0;
      let dy = 4;
      if (b >= 665 && b <= 667) dy = 8;
      else if (b >= 200 && b < 400) dy = 1;
      else if (b < 200) dy = 2;
      mob.sitPoseOffsetY = dy;
    } else {
      this._anim.tick(dt, now, compact && previous?.wearer === renderBody ? previous.pose.fit.body : null);
      if (mob.sitPoseOffsetY) mob.sitPoseOffsetY = 0;
    }

    // Resolve body and equipment synchronously. An unavailable overlay must
    // never hold the body on a running frame and make the mobile levitate.
    const paintReference = originals ? originalTribalPaintReferenceBody(renderBody) : undefined;
    const tribalPaint = paintReference !== undefined && !assets._customMobileBodies.has(renderBody)
      && assets.mobileRenderBody(renderBody) === renderBody;
    const supplemental = originals && !riding
      ? originalsGargoyleFlightAction(renderBody, this._anim.action, this._anim.isFlying, this._anim.inWarMode) : null;
    // A compact character can run without decoding a legacy body frame.
    // The animation state machine still owns direction, timers and one-shots.
    const wasSeated = compact && this._characterCache?.group === SEATED_GROUP;
    let character = compact && !tribalPaint
      ? this._resolveCharacter(mob, renderBody, now, sitting, supplemental) : null;
    // Apply the seat lift on the same tick as a compact pose transition.
    if (wasSeated || (sitting && character)) {
      this.container.y += previousSeatLift - (mob.sitPoseOffsetY | 0);
    }
    // Resolve both halves before publishing the rider. During a cold turn
    // keep the previous complete pair. A missing mount must not make an
    // actor invisible forever: draw its standing outfit until recovery.
    const mountedPose = riding && character?.body?.points?.has('saddle') ? character : null;
    let mountedFrame;
    if (mountedPose) {
      try {
        mountedFrame = this._mountFrame(mob, dt, mountBody, frames, mountedPose, isMovingNow);
      } catch (e) {
        if (!this._mountWarned) { console.warn('[mobile] mount frame failed', e); this._mountWarned = true; }
      }
      if (!mountedFrame) {
        this._mountMissingSince ??= now;
        const standing = now - this._mountMissingSince >= 350
          && characterPose(assets, renderBody, mob.equipment, 4, this._anim.direction, 0);
        character = standing || PENDING_FIT;
      }
    }
    if (!mountedPose || mountedFrame) this._mountMissingSince = null;
    let resolved = null;
    if (!character) resolved = this._anim.resolveTextureSync(frames);
    else if (character !== PENDING_FIT) {
      resolved = { texture: character.body.texture, meta: character.body, mirror: this._anim.mirror };
    }
    if (entering) encounters?.entered(mob, this._anim, resolved);
    // A dressed pedestrian with a known fit should not request a second
    // full wardrobe just because the next facing's PNGs haven't arrived.
    const sameOutfit = this._equipRevision === mob._equipmentRevision && this._drawnBody === renderBody;
    const gait = originals && wearsGear && sameOutfit && this._readyLayers && this._sprite?.visible
      && this._drawnPack === 'originals' && !riding && !this._drawnRiding && !tribalPaint && supplemental === null
      && (this._anim.action === Action.Walk || this._anim.action === Action.Run);
    // Give up after three ordinary walk intervals if the fit stalls.
    const preferFit = gait && (this._waitStarted == null || now - this._waitStarted < 1200);
    const choice = character ?? (wearsGear && (resolved || supplemental !== null) && !sitting
      ? this._resolveOriginalWearableFit(mob, renderBody, supplemental, tribalPaint ? paintReference : undefined, preferFit) : null);
    const pendingFit = choice === PENDING_FIT;
    const fitted = pendingFit ? null : choice;
    if (character || !fitted) this._resolvedFit = null;
    if (!character && fitted && supplemental !== null) {
      this._anim._frameCount = GARGOYLE_FLIGHT_FRAME_COUNT;
      this._anim.frame %= GARGOYLE_FLIGHT_FRAME_COUNT;
    }
    // A fitted outfit is published atomically by originalMobileFit.
    if (!character && fitted && (!resolved || !tribalPaint)) {
      resolved = { texture: fitted.body.texture, meta: fitted.body, mirror: this._anim.mirror };
    }
    let awaitingPose = pendingFit;
    if (pendingFit) this._waitStarted ??= now;
    else if (!mountedPose && resolved && wearsGear && mob.equipment?.size && !mob.isDead) {
      const changedGroup = this._equipGroup !== this._anim._currentGroupId;
      // A resident body strip can beat the clothing PNGs. Keep the last
      // dressed pose briefly, without stopping the server animation clock.
      const classicTransition = changedGroup && sameOutfit && this._readyLayers && this._sprite?.visible
        && assets.graphicsVersion === 'classic' && this._drawnPack === 'classic'
        && this._drawnRiding === riding && (!riding || this._drawnMount === mountBody)
        && (CLASSIC_COMBAT_BANK[this._anim._currentGroupId] != null
          || (this._anim.action === Action.Fidget && this._anim._priority === ANIMATION_PRIORITY.Fidget));
      const arrival = !this._sprite || (riding && sameOutfit && this._mountSprite && this._drawnMount === mountBody
        && (this._mountDir !== (mob.direction & 7) || changedGroup));
      const transition = classicTransition || (gait && !fitted && (changedGroup || this._equipDirection !== this._anim.direction
        || this._equipMirror !== this._anim.mirror || !!this._originalWearableFit));
      awaitingPose = (transition || (arrival && profile.get('video.enhanced2D') === true))
        && this._posePending(mob, mountBody, fitted, now, frames, transition);
    }
    if (awaitingPose) resolved = null;
    if (!resolved) {
      if (!awaitingPose && this._anim._opening) this._anim.holdOpening(now);
      const waitingForBody = preferFit && !awaitingPose && (this._originalWearableFit
        || originalsFitDescriptor(assets, assets.mobileRenderBody(renderBody), mob.equipment));
      const staleForm = mountedPose && this._sprite?.visible
        && (this._drawnBody !== renderBody || this._drawnPack !== assets.graphicsVersion);
      if (staleForm || (!pendingFit && !waitingForBody)) {
        this._handleColdPose(mob, renderBody, wearsGear, riding ? mountBody : 0, frames);
      }
    } else {
      if (this._anim._opening) this._anim.presentOpening();
      this._warmingPose = null;
      this._waitStarted = null;
      this._drawnBody = renderBody;
      this._drawnPack = assets.graphicsVersion;
      this._drawnRiding = mountedPose ? !!mountedFrame : riding;
    }
    if (resolved) {
      this._originalWearableBodyMeta = fitted ? resolved.meta : null;
      if (!this._sprite) {
        const sp = acquireSprite(resolved.texture);
        this._sprite = sp;
        this.container.addChildAt(sp, 0);
        this._body.visible = false;
        this._dir.visible = false;
        this._stackDirty = true;
      } else if (this._sprite.texture !== resolved.texture) {
        this._sprite.texture = resolved.texture;
      }
      // Defensive — somewhere in the equipment / shadow / aura updates
      // a stale Pixi state could flip these flags. Force them every
      // frame so the body is always painted.
      this._sprite.visible = true;
      this._sprite.alpha   = 1;
      if (this._sprite.scale.y !== 1) this._sprite.scale.y = 1;
      // Anchor uses the (cx, cy) baked into each .mul frame so the
      // sprite's foot-on-tile pixel aligns with the iso tile centre.
      // Mirrors CUO MobileView.cs:706-715:
      //   x -= cx                  (or  width-cx  when mirrored)
      //   y -= height + cy
      // Pixi flips around the anchor so we keep anchor.x = cx/w in
      // both modes and just toggle scale.x.
      const m = resolved.meta;
      if (m && m.w > 0 && m.h > 0) {
        this._sprite.anchor.set(m.cx / m.w, (m.h + m.cy) / m.h);
      } else {
        this._sprite.anchor.set(0.5, 1);
      }
      this._sprite.scale.x = resolved.mirror ? -1 : 1;
      // Hue-recolour when it changes. We deliberately DO NOT auto-apply
      // a default skin tone for unhued human bodies any more: with the
      // fragment-shader filter active on the SPRITE, the partial-hue
      // path was rewriting every grey pixel to whatever the LUT row
      // for hue 0x03EA stored — and on this build the filter pipeline
      // came out near-white for unset hues, which let the body sprite
      // visually disappear against the parchment / sand floor. The
      // canonical UO bitmap for body 0x190 already ships with skin
      // tone, so leaving mob.hue at 0 (no filter) renders correctly.
      const bodyDye = character?.body.dye;
      const skinHue = assets.mobileRenderHue?.(renderBody, mob.hue) ?? (mob.hue | 0);
      const effectiveHue = bodyDye === 'none' ? 0 : (skinHue || (bodyDye === 'skin' ? 0x841c : 0));
      const hueMode = effectiveHue === 0 ? 0 : bodyDye === 'partial' || bodyDye === 'skin' ? 2 : 1;
      // A low-resolution fallback can give way to a fitted body without
      // any hue change. Sample skin edges in the same pass quality as cloth.
      const originalPerson = originals && ORIGINALS_PEOPLE.has(renderBody)
        && !assets._customMobileBodies.has(renderBody) && highResolutionMobile(resolved.texture);
      const hueOptions = character || originalPerson ? ORIGINALS_MOBILE_HUE : undefined;
      if ((effectiveHue !== this._spriteHue || hueOptions !== this._spriteHueOptions
          || this._spriteHueMode !== hueMode || this._spriteDyeMix !== character?.body.mix)
          && assets.huesTexture && assets.huesMeta) {
        applyHueTo(this._sprite, effectiveHue, hueMode, assets.huesTexture, assets.huesMeta.count,
          character ? { ...hueOptions, dyeMix: character.body.mix } : hueOptions);
        this._spriteHue = effectiveHue;
        this._spriteHueOptions = hueOptions;
        this._spriteHueMode = hueMode;
        this._spriteDyeMix = character?.body.mix;
      }
      // Hidden riders and mounts share the container's translucency.
      try {
        if (this._drawnRiding) this._refreshMount(mob, dt, mount, mountBody, mountInfo?.riderOffsetY ?? 0, frames,
          mountedPose, mountedFrame);
        else if (this._mountSprite || this._mountBody) this._clearMount();
      } catch (e) {
        this._clearMount();
        if (!this._mountWarned) { console.warn('[mobile] mount render failed', e); this._mountWarned = true; }
      }
      // CUO draws the mount at the tile origin, then applies the mount-table
      // offset to the rider and every worn layer. Keeping that as one shared
      // offset prevents shirts/robes from hovering away from the body on
      // unicorns, skeletal steeds and newer tall mounts.
      const riderX = this._riderOffsetX, riderY = this._riderOffsetY;
      this._sprite.position.set(riderX, riderY);
      this._body.position.set(riderX, riderY);
      this._dir.position.set(riderX, riderY);
      if (this._shadow) this._shadow.position.set(riderX, riderY);
      const equipmentGroup = mountedPose && !mountedFrame ? 4 : supplemental;
      this._refreshEquipment(mob, renderBody, wearsGear, fitted, equipmentGroup, resolved.mirror, riderY, frames, riderX);
      this._published = true;

      // Hidden / dead — desaturate + alpha. CUO uses
      // `EnableBlackWhiteEffect` shader for the dead variant; we share a
      // ColorMatrixFilter on this mob's container. Living-and-hidden uses
      // 50% alpha so the player can still spot themselves but enemies
      // visually fade. Dead applies fully desaturated (alpha 0.6 to keep
      // the avatar visible while the world filter dims everything).
      const wantsDeadFilter = !!mob.isDead;
      if (wantsDeadFilter) {
        if (!this._dimFilter) {
          this._dimFilter = new ColorMatrixFilter();
          this._dimFilter.desaturate();
          // One container pass keeps body, clothing and mount visually
          // coherent and is cheaper than one filter pass per equipment layer.
          this.container.filters = [this._dimFilter];
        }
        this.container.alpha = 0.6;
      } else if (this._dimFilter) {
        this.container.filters = null;
        // Client audit #4 A1 — Pixi v8 ColorMatrixFilter holds a GPU
        // uniform buffer + compiled program; nulling without destroy()
        // leaked an instance every hide/unhide toggle.
        try { this._dimFilter.destroy?.(); } catch { /* ignore */ }
        this._dimFilter = null;
        this.container.alpha = mob.hidden ? 0.5 : 1;
      } else {
        // Hidden living mobiles use translucency, not the death grayscale.
        this.container.alpha = mob.hidden ? 0.5 : 1;
      }
      // Hit-flash — short red tint after taking damage. Reads
      // `_hitFlashUntil` set by the damage bus listener in
      // MobileRenderer.update. ~200 ms duration; sprite tint clears
      // when timer elapses. Pixi sprite.tint is GPU-cheap (single
      // uniform) so we don't bother with a filter.
      const flashUntil = mob._hitFlashUntil | 0;
      let visualTint = 0xFFFFFF;
      if (flashUntil > now) {
        const t = Math.max(0, Math.min(1, (flashUntil - now) / 200));
        // Lerp from white→red: high red, low green/blue at t=1, full white at t=0
        const r = 255;
        const gB = Math.round(64 + 191 * (1 - t));
        visualTint = (r << 16) | (gB << 8) | gB;
      }
      // Selection outline — when this mobile is our target, lerp a
      // faint gold tint over the sprite. Cheaper than a real Pixi filter
      // (no extra render pass) and reads as "this one is selected".
      // Suppress while a hit-flash is active so the red flash wins.
      if (!(flashUntil > now) && (mob._isLastTarget || mob._isLastAttack)) {
        // Keep selection feedback static. Pulsing tint on the assembled body
        // and every equipment layer looked like the avatar itself was
        // flickering; the separate ground halo already carries animation.
        visualTint = 0xfff0d0;
      }
      if (!(flashUntil > now) && !mob._isLastTarget && !mob._isLastAttack && mob._outOfRangeNoColor) {
        visualTint = 0x8c8c8c;
      }
      this._setVisualTint(visualTint);
      if (visualTint === 0xffffff && !mob.isDead) {
        const coat = garmentState(mob);
        if (coat && now - coat.time < 1200 && profile.get('video.enhanced2D') && profile.get('video.fieldWeather') === 'full') {
          for (const [layer, sp] of this._equipSprites) {
            if (layer === 20 || layer === 22 || layer === 23 || layer === 3 || layer === 5
                || layer === CHARACTER_CUFFS || (layer === 17 && this._equipSprites.get(CHARACTER_CUFFS)?._uoMobileSourceLayer === 17)) {
              sp.tint = coat.fabric;
            }
            else if (layer === 6 || layer === 13 || layer === 19) sp.tint = coat.metal;
          }
        }
      }

      // Drop shadow + aura — both sit BELOW the body sprite. CUO
      // ShadowsEnabled+ShadowsMobile and PartyAura/Notoriety toggles
      // are skipped here; we always show shadow on living humans, aura
      // only for party members + the local player. Suppress on dead
      // mobs and when sitting (CUO Mobile.IsDead / IsSitting branches).
      // Wrapped: a Pixi runtime hiccup in MeshSimple/Graphics must NOT
      // stop the body sprite from rendering — we'd lose the avatar.
      try {
        const isAlive = !mob.isDead;
        const _b = mob.body | 0;
        const isHuman = (_b >= 0x190 && _b <= 0x193)
                     || (_b === 0x025D || _b === 0x025E)
                     || (_b === 0x029A || _b === 0x029B);
        if (isAlive && (isHuman || atmosphere().shadows) && !sitting && !mob.hidden
            && profile.get('experimental.enableShadows') !== false) {
          this._updateShadow(resolved.meta, resolved.mirror, mob, !!character || (originalPerson && !riding));
        } else if (this._shadow) {
          this._shadow.visible = false;
        }
        // AuraManager decides — always-on (mode 3), war-mode only (1),
        // ctrl+shift (2), or off (0). Player always gets gold so they
        // can find themselves in a crowd.
        const wantsAura = isPlayer || auraManager.shouldPaint(mob, isPlayer, partyContains);
        const notoColor = wantsAura ? auraManager.colorFor(mob, isPlayer, partyContains) : null;
        this._updateAura(notoColor, partyContains, isAlive, now);
        // Attack-last intentionally survives an explicit 0xAA clear. The
        // live marker follows the current target, never the macro history.
        const combat = (targetManager.lastAttack >>> 0) === (mob.serial >>> 0);
        const focus = combat || (!targetManager.lastAttack && targetManager.lastTarget?.serial === mob.serial);
        const field = focus && profile.get('video.enhanced2D') === true;
        this._updateCombatHalo(!isPlayer && (combat || field), isAlive, now,
          field ? (combat ? 'attack' : 'selected') : 'classic');
      } catch (e) {
        if (!this._fxWarned) {
          console.warn('[mobile] shadow/aura failed', e);
          this._fxWarned = true;
        }
      }
      // Normalise z-order at the end of every tick so the body sprite
      // never gets stranded behind equipment / shadow / aura. Pixi
      // container children are drawn lowest-index first; we want:
      //   aura → shadow → body → equipment (per-direction order) → label
      const stackDir = mob.direction & 7;
      if (this._stackDirty || this._lastStackDir !== stackDir) {
        this._restackChildren(mob, stackDir);
        this._stackDirty = false;
        this._lastStackDir = stackDir;
      }
    } else if (!this._sprite) {
      // Fallback shimmer: subtle dark drop-shadow ellipse at the
      // mobile's feet. Marcin reported the previous magenta crosshair
      // (intended as a debug aid) was visually jarring — every NPC /
      // player flashed bright pink for ~100 ms while the body sprite
      // resolved. The ellipse here reads as "something is loading
      // here" without screaming for attention; the verbose console
      // log below still fires so the actual symptom is debuggable.
      this._body.clear();
      this._body.ellipse(0, -2, 16, 7).fill({ color: 0x000000, alpha: 0.35 });
      this._dir.clear();
      // Verbose log on every transition so the user can paste it back
      // for debugging. Debounced to once per second so we don't spam
      // the console in the hot path.
      if (!awaitingPose && (!this._fallbackAt || now - this._fallbackAt > 1000)) {
        this._fallbackAt = now;
        console.warn('[mobile] fallback — body=0x' + (mob.body || 0).toString(16) +
          ' action=' + this._anim.action + ' dir=' + this._anim.direction +
          ' frame=' + this._anim.frame + ' atlas?=' + !!assets.mobilesAtlas +
          ' bodyInAtlas?=' + !!assets.mobilesAtlas?.bodies?.[mob.body || 0] +
          ' isPlayer=' + isPlayer);
      }
    }

    // Always show a label for the local player — until 0x77/0x78 brings
    // a name we fall back to the serial so the avatar is locatable.
    const labelText = mob.name || (isPlayer ? `0x${mob.serial.toString(16)}` : '');
    if (this._label.text !== labelText) this._label.text = labelText;
    // Park the label above the head: container origin is foot-on-tile,
    // body sprite extrudes upward by `meta.h + meta.cy`. Add ~6px of
    // breathing room. Falls back to a sensible static height when the
    // sprite hasn't resolved yet (early tick / atlas miss).
    const meta = this._originalWearableBodyMeta ?? this._anim._currentMeta;
    const headY = (meta && meta.h > 0 ? -(meta.h + meta.cy + 6) : -78)
      + this._riderOffsetY;
    if (this._label.y !== headY) this._label.y = headY;
    // Publish the head pixel offset on the Mobile so other overlays
    // (world-text speech bubbles, future damage popups) can sit above
    // the actual sprite top instead of a static -28 that lands in the
    // middle of a 60-px human body.
    mob._spriteHeadOffset = headY;
  }

  /** Enforce child draw order on the mob container. Called at the end
   *  of every successful tick so newly-mounted shadow / aura / equipment
   *  sprites don't accidentally land at indices that hide the body. */
  _restackChildren(mob, direction) {
    const c = this.container;
    let idx = 0;
    const place = (child) => {
      if (!child || child.parent !== c) return;
      if (c.getChildIndex(child) !== idx) c.setChildIndex(child, idx);
      idx++;
    };
    place(this._combatHalo);
    place(this._aura);
    place(c._fieldContact);
    place(this._shadow);
    place(this._mountSprite);   // mount sits BELOW the rider human
    if (this._characterOrder) {
      for (const layer of this._characterOrder) {
        if (this._mountFront && layer === this._mountFrontBefore) place(this._mountFront);
        place(layer === 0 ? this._sprite : this._equipSprites.get(layer));
      }
      if (this._mountFront && this._mountFrontBefore == null) place(this._mountFront);
    } else place(this._sprite);
    place(this._body);  // legacy fallback Graphics — invisible once sprite is up
    place(this._dir);
    if (!this._characterOrder && this._equipSprites.size) {
      const fittedPerson = !!this._originalWearableFit && ORIGINALS_PEOPLE.has(mob.body);
      const order = worldLayerOrder(direction, mob.body, mob.equipment, assets.tiledata?.statics,
        fittedPerson, assets.graphicsVersion);
      for (const layer of order) place(this._equipSprites.get(layer));
    }
    place(this._label);
  }

  _clearMount() {
    this._clearMountFront();
    if (this._mountSprite) {
      releaseSprite(this._mountSprite);
      this._mountSprite = null;
      this._stackDirty = true;
    }
    this._mountBody = 0;
    this._mountHueApplied = -1;
    this._riderOffsetX = 0;
    this._riderOffsetY = 0;
  }

  // Only wait on streaming layers. Missing artwork never blocks display.
  _posePending(mob, mountBody, fitted, now, frames, transition) {
    const { action, direction, frame } = this._anim;
    if (!transition && (mob.warMode || (action !== Action.Idle && action !== Action.Walk && action !== Action.Run)))
      return false;
    // A cosmetic fidget can start on the tick a hit ends. It can expire
    // unseen if its outfit never arrives. A swing or a change to combat
    // stance can wait longer only for a download already in flight.
    this._waitStarted ??= now;
    const elapsed = now - this._waitStarted;
    if (!transition && elapsed >= 64) return false;
    const streamingOnly = transition && action !== Action.Fidget && elapsed >= 100;
    const moving = assets.graphicsVersion === 'originals' && (action === Action.Walk || action === Action.Run);
    if (streamingOnly && !moving && !this._anim._oneShot && !(action === Action.Idle && mob.warMode)) return false;
    if (mountBody && !transition) {
      const group = resolveRenderableGroup(mountBody, action, { run: action === Action.Run }, direction);
      if (!frames.read(mountBody, group, direction, frame)?.texture) return true;
    }
    if (fitted) return false;
    for (const [layer, item] of mob.equipment) {
      if (layer <= 0 || layer === LAYER_BACKPACK || layer >= LAYER_MOUNT) continue;
      if (transition && !(this._readyLayers & ~this._coveredLayers & (1 << layer))) continue;
      const model = animationItemId(item, assets.graphicsVersion);
      const { animBody } = assets.resolveEquipAnim(mob.body, model, item.hue, item.classicAnimationId);
      if (!animBody) continue;
      let loading = false;
      if (streamingOnly || this._anim._opening) {
        const context = assets.equipmentArtContext?.(animBody, mob.body, model) ?? mob.body;
        loading = assets.isMobileCycleLoading(animBody, this._anim._currentGroupId, direction, context);
        if (streamingOnly && !loading) continue;
      }
      if (this._equipmentFrame(mob, item, animBody, frames) === PENDING_LAYER) {
        if (loading && this._anim._opening) this._anim.holdOpening(now);
        return true;
      }
    }
    return false;
  }

  _handleColdPose(mob, body, wearsGear, mountBody, frames) {
    // Don't retain the previous form or a rider without a mount while a
    // transformation is cold. A turn in the same form keeps its intact pose.
    const incompatible = this._drawnBody !== body || this._drawnPack !== assets.graphicsVersion
      || this._drawnRiding !== !!mountBody;
    if (incompatible) {
      if (this._sprite) this._sprite.visible = false;
      if (this._shadow) this._shadow.visible = false;
      this._originalWearableBodyMeta = null;
      this._readyLayers = 0;
      this._outfitComplete = false;
    }
    if (this._mountSprite && (incompatible || this._drawnMount !== mountBody)) this._clearMount();
    for (const [layer, sp] of this._equipSprites) {
      const current = wearsGear && mob.equipment?.get(layer === CHARACTER_CUFFS ? sp._uoMobileSourceLayer : layer);
      if (!current || current.itemId !== sp._uoMobileItem || current.hue !== sp._uoMobileDye) {
        releaseSprite(sp);
        this._equipSprites.delete(layer);
        this._readyLayers &= ~(1 << layer);
        this._outfitComplete = false;
        this._stackDirty = true;
      } else if (incompatible) sp.visible = false;
    }
    if (!wearsGear || !mob.equipment?.size) return;
    const { direction, action } = this._anim;
    const group = this._anim.currentGroupId();
    const key = `${assets.graphicsVersion}:${body}:${direction}:${group}:${mountBody}:${mob._equipmentRevision}`;
    if (this._warmingPose === key) return;
    this._warmingPose = key;
    // Start dependencies now instead of waiting for the body to resolve.
    if (assets.graphicsVersion === 'originals') {
      void warmOriginalWearableFit(assets, assets.mobileRenderBody(body), mob.equipment);
    }
    if (mountBody) {
      const gait = action === Action.Run || action === Action.Walk ? action : Action.Idle;
      const mountGroup = resolveRenderableGroup(mountBody, gait, { run: gait === Action.Run }, direction);
      frames.warm(mountBody, mountGroup, direction);
    }
    for (const [layer, item] of mob.equipment) {
      if (layer <= 0 || layer === LAYER_BACKPACK || layer >= LAYER_MOUNT) continue;
      const model = animationItemId(item, assets.graphicsVersion);
      const { animBody } = assets.resolveEquipAnim(mob.body, model, item.hue, item.classicAnimationId);
      if (!animBody) continue;
      const context = assets.equipmentArtContext?.(animBody, mob.body, model) ?? mob.body;
      const gargoyle = mob.body === BODY_GARGOYLE_FEMALE || mob.body === BODY_GARGOYLE_MALE;
      const bank = gargoyle && !mountBody ? this._anim.currentGroupId(animBody, context) : group;
      frames.warm(animBody, bank, direction, context);
    }
  }

  _mountFrame(mob, dt, mountBody, frames, pose, moving) {
    // (Re)compute frame parameters whenever body or direction changes.
    if (this._mountBody !== mountBody) {
      this._mountAnim.setBody(mountBody);
      this._mountBody = mountBody;
      this._mountHueApplied = -1;
    }
    // Mount is in lock-step with the human's facing + walk action.
    const wantDir = mob.direction & 7;
    const group = pose && this._anim._currentGroupId;
    const ridingAction = group === 23 || group === 24;
    // A mobile:anim packet may name a numeric ride group. Attack phases
    // belong to the arms, so an ongoing step keeps its own horse clock.
    const wantAct = ridingAction ? (group === 24 ? Action.Run : Action.Walk)
      : pose && moving ? (mob.moveRunning ? Action.Run : Action.Walk)
      : this._anim.action === Action.Run ? Action.Run
      : this._anim.action === Action.Walk ? Action.Walk : Action.Idle;
    this._mountAnim.setDirection(wantDir);
    this._mountAnim.setAction(wantAct);
    this._mountAnim.setContext({
      run: wantAct === Action.Run,
      moveDurationMs: (wantAct === Action.Walk || wantAct === Action.Run)
        ? this._moveDurationMs
        : 0,
    });
    this._mountAnim.frozen = this._anim.frozen;
    const follow = pose ? ridingAction : wantAct !== Action.Idle;
    const clock = ridingAction && this._anim._frameCountOverride
      ? { frame: pose.phase, frozen: this._anim.frozen, _frameAt: this._anim._frameAt,
        _frameCount: this._anim._frameCountOverride } : this._anim;
    if (follow) this._mountAnim.followStride(clock);
    else {
      // Grazing/fidgets have no registered saddle and can throw off a shot.
      if (pose) this._mountAnim._idleFidgetIn = Math.max(1, this._mountAnim._idleFidgetIn);
      this._mountAnim.tick(dt);
    }
    const coldStride = follow && !this._mountAnim._frameCount;
    let resolved = this._mountAnim.resolveTextureSync(frames);
    if (resolved && coldStride && this._mountAnim._frameCount !== clock._frameCount) {
      // Only the first lookup tells us this direction's actual frame count.
      // Remap now, before showing the horse one beat out of phase on a turn.
      this._mountAnim.followStride(clock);
      resolved = this._mountAnim.resolveTextureSync(frames);
    }
    return resolved;
  }

  _refreshMount(mob, dt, eq, mountBody, riderOffsetY, frames, pose, mountedFrame) {
    this._riderOffsetX = 0;
    this._riderOffsetY = riderOffsetY;
    if (!pose) this._clearMountFront();
    const resolved = mountedFrame ?? this._mountFrame(mob, dt, mountBody, frames);
    const wantDir = mob.direction & 7;
    if (!resolved) {
      // Only a nearby frame from this mount and facing is safe to retain.
      if (this._mountSprite && (this._drawnMount !== mountBody || this._mountDir !== wantDir)) {
        this._mountSprite.visible = false;
      }
      return;
    }
    this._drawnMount = mountBody;
    this._mountDir = wantDir;
    if (!this._mountSprite) {
      this._mountSprite = acquireSprite(resolved.texture);
      this.container.addChild(this._mountSprite);
      this._stackDirty = true;
      // Fade-in transition on first appear (mounting). 250 ms ramp
      // from alpha 0 → 1 so the rider doesn't pop onto a horse the
      // moment 0x2E equipUpdate arrives.
      const sp = this._mountSprite;
      const generation = sp._uoPoolGeneration;
      sp.alpha = 0;
      const t0 = performance.now();
      const fade = () => {
        if (!sp || sp.destroyed || sp._uoPoolGeneration !== generation || this._mountSprite !== sp) return;
        const t = (performance.now() - t0) / 250;
        if (t >= 1) { sp.alpha = 1; return; }
        sp.alpha = t;
        requestAnimationFrame(fade);
      };
      // A new actor arrives already mounted. A transparent horse under
      // an opaque rider makes the first stride look like levitation.
      if (pose || !this._published || profile.get('ui.reducedMotion')) sp.alpha = 1;
      else try { fade(); } catch { sp.alpha = 1; }
    } else if (this._mountSprite.texture !== resolved.texture) {
      this._mountSprite.texture = resolved.texture;
    }
    this._mountSprite.visible = true;
    const m = resolved.meta;
    if (m && m.w > 0 && m.h > 0) {
      this._mountSprite.anchor.set(m.cx / m.w, (m.h + m.cy) / m.h);
    } else {
      this._mountSprite.anchor.set(0.5, 1);
    }
    this._mountSprite.scale.x = resolved.mirror ? -1 : 1;
    this._mountSprite.scale.y = 1;
    this._mountSprite.position.set(0, 0);
    const mountHue = assets.mobileRenderHue?.(mountBody, eq.hue) ?? (eq.hue | 0);
    if (mountHue !== this._mountHueApplied && assets.huesTexture && assets.huesMeta) {
      applyMountHueTo(this._mountSprite, mountHue, assets.huesTexture, assets.huesMeta.count);
      this._mountHueApplied = mountHue;
    }
    if (pose) this._placeRider(pose, m, riderOffsetY);
  }

  _clearMountFront() {
    const mesh = this._mountFront;
    if (!mesh) return;
    const texture = mesh.texture, geometry = mesh.geometry;
    this._mountFront = null;
    mesh.destroy();
    geometry.destroy(true);
    releaseTexture(texture);
    this._stackDirty = true;
  }

  _placeRider(pose, meta, offset) {
    const anim = this._mountAnim, dir = anim.direction;
    const horse = HORSE_RIG.has(this._mountBody);
    const sp = this._mountSprite;
    if (!horse && sp.texture._uoGfxV2File?.startsWith('/custom/nodeuo-originals/art/mobs/')) {
      offset = PAINTED_BACK_OFFSETS.get(this._mountBody) ?? offset;
    }
    const contact = horse && anim.action === Action.Run ? GALLOP[anim.frame]
      : horse && anim.action === Action.Walk ? SADDLE[anim.frame] : null;
    const [x, y] = (contact ?? AT_REST)[dir];
    const saddle = pose.body.points.get('saddle'), sign = anim.mirror ? -1 : 1;
    this._saddleX = x * sign;
    this._saddleY = y + offset;
    this._riderOffsetX = (x - saddle.x) * sign;
    this._riderOffsetY = this._saddleY - saddle.y;
    if (dir === 2 || !(meta?.w > 0 && meta.h > 0)) {
      this._clearMountFront();
      return;
    }
    const before = pose.order.find(layer => pose.layers.get(layer)?.z >= (dir === 0 ? 16 : 10));
    if (this._mountFrontBefore !== before) this._stackDirty = true;
    this._mountFrontBefore = before;
    const knee = pose.body.points.get('knee');
    const dx = knee ? knee.x - saddle.x : 12;
    const mesh = this._mountFront;
    if (mesh) {
      mesh.scale.x = sign;
      mesh.alpha = sp.alpha;
      if (mesh.filters?.[0] !== sp.filters?.[0]) mesh.filters = sp.filters;
      if (mesh.texture === sp.texture && mesh.seat === contact && mesh.direction === dir && mesh.knee === dx) return;
    }
    const positions = mesh?.geometry.getBuffer('aPosition'), uv = mesh?.geometry.getBuffer('aUV');
    const vertices = positions?.data ?? new Float32Array(24);
    const uvs = uv?.data ?? new Float32Array(24);
    const { w, h, cx, cy } = meta;
    // Clip to the actual mount crop. The front and rear pieces sample the
    // same texels at the exact same screen position without a second atlas.
    let i = 0;
    for (const [dy, left, right] of foregroundSections(dir, dx)) {
      const v = Math.max(0, Math.min(h, h + cy + this._saddleY + dy));
      for (const side of [left, right]) {
        const u = Math.max(0, Math.min(w, cx + x + side));
        vertices[i] = u - cx;
        uvs[i++] = u / w;
        vertices[i] = v - h - cy;
        uvs[i++] = v / h;
      }
    }
    if (!mesh) {
      const front = new MeshSimple({ texture: sp.texture, vertices, uvs, indices: FOREGROUND_INDICES });
      this._mountFront = front;
      front.autoUpdate = false;
      front.onRender = null;
      if (sp.filters?.length) front.filters = sp.filters;
      front.alpha = sp.alpha;
      front.scale.x = sign;
      retainTexture(sp.texture);
      this.container.addChild(front);
      this._stackDirty = true;
    } else {
      positions.update();
      uv.update();
      if (mesh.texture !== sp.texture) {
        const old = mesh.texture;
        mesh.texture = sp.texture;
        retainTexture(sp.texture);
        releaseTexture(old);
      }
    }
    this._mountFront.direction = dir;
    this._mountFront.seat = contact;
    this._mountFront.knee = dx;
  }

  _resolveCharacter(mob, wearer, now, sitting, flight) {
    const anim = this._anim;
    const prev = this._characterCache;
    const look = prev?.wearer === wearer && prev.index === assets._originalArt ? prev.pose.fit : null;
    const group = characterGroup(anim, sitting, flight, mob.equipment, look);
    if (group === null) return null;
    const mode = sitting ? 'seat' : anim.isMounted ? 'ride' : anim.isFlying ? 'fly' : 'ground';
    // Keep the walk/run phase across cycles of different lengths. Only
    // commit it when the whole outfit is ready; retries must not rescale it.
    let frame = anim.frame;
    if (prev?.wearer === wearer && prev.mode === mode && prev.group !== group
        && isStrideGroup(group) && isStrideGroup(prev.group) && !anim._oneShot && !anim.frozen
        && !prev.override && anim.frame > 0) {
      const count = prev.pose.fit.body.get(group)?.[anim.direction]?.length;
      if (count && count !== prev.pose.count) {
        frame = Math.floor((anim.frame % prev.pose.count) * count / prev.pose.count);
      }
    }
    // On release of a mounted one-shot the rider clock starts at zero.
    // Resume the horse's actual footfall instead of snapping back to phase 0.
    if ((group === 23 || group === 24) && !anim._oneShot && !anim.frozen && prev?.mode === 'ride'
        && prev.wearer === wearer && prev.group >= 25 && prev.pose.body.points?.has('saddle')
        && this._mountAnim.action === anim.action && this._mountAnim._frameCount > 0) {
      const count = prev.pose.fit.body.get(group)?.[anim.direction]?.length;
      if (count) {
        frame = Math.round(this._mountAnim.frame * count / this._mountAnim._frameCount) % count;
        anim._frameAt = this._mountAnim._frameAt;
      }
    }
    const sampled = anim._frameCountOverride && prev?.wearer === wearer && !isStrideGroup(group)
      ? anim.compactActionFrame(prev.pose.fit.body.get(group)?.[anim.direction]?.length) : null;
    const displayed = sampled ?? frame;
    let pose;
    if (prev && prev.wearer === wearer && prev.index === assets._originalArt && prev.art === assets.mobileRevision
        && prev.equipment === mob.equipment && prev.revision === mob._equipmentRevision
        && prev.frame === displayed && prev.sampled === sampled && prev.override === anim._frameCountOverride
        && prev.group === group && prev.direction === anim.direction
        && !assets._customMobileBodies?.has(wearer) && reusableCharacterPose(prev.pose, mob.equipment)) {
      pose = prev.pose;
    }
    if (!pose) {
      // Avoid flashing the old face between two compatible costumes while a
      // new sheet decodes. Unsupported actions and unknown gear skip the wait.
      const retain = prev && prev.mode === mode && prev.wearer === wearer && prev.index === assets._originalArt
        && prev.art === assets.mobileRevision && this._sprite?.visible && !this._sprite.texture.destroyed
        && (this._waitStarted == null || now - this._waitStarted < 350);
      pose = characterPose(assets, wearer, mob.equipment, group, anim.direction, displayed,
        sampled == null ? anim._frameCountOverride : 0, retain ? PENDING_FIT : null);
      if (pose === PENDING_FIT) return pose;
      if (!pose) return null;
      this._characterCache = { pose, wearer, group, mode, index: assets._originalArt, art: assets.mobileRevision,
        equipment: mob.equipment, revision: mob._equipmentRevision, frame: displayed, sampled,
        direction: anim.direction, override: anim._frameCountOverride };
    }
    anim.frame = frame;
    anim._compactResolved = true;
    anim._currentTex = null;
    anim._currentGroupId = group;
    anim._frameCount = pose.count;
    return pose;
  }

  /** Mount one Pixi Sprite per equipped layer (idempotent). Each sprite
   *  rides on top of the base body sprite; the renderer ticks them
   *  every frame so action/dir/frame stay synced. */
  _resolveOriginalWearableFit(mob, renderBody, supplemental = null, paintReference, moving = false) {
    if (assets.graphicsVersion !== 'originals') return null;
    const wearer = paintReference ?? assets.mobileRenderBody(renderBody);
    const previous = this._resolvedFit;
    if (previous && this._outfitComplete && previous.index === assets._originalArt && previous.wearer === wearer
        && previous.paint === paintReference && previous.renderBody === renderBody
        && previous.action === this._anim.action && previous.mounted === this._anim.isMounted
        && previous.supplemental === supplemental && previous.group === this._anim._currentGroupId
        && previous.frame === this._anim.frame && previous.count === this._anim._frameCount
        && previous.direction === this._anim.direction && previous.equipment === mob._equipmentRevision
        && previous.art === assets.mobileRevision && previous.tiles === assets.tiledata
        && !previous.result.body.texture.destroyed) {
      let valid = true;
      for (const layer of previous.result.layers.values()) {
        if (layer.texture.destroyed) { valid = false; break; }
      }
      if (valid) return previous.result;
    }
    const file = originalsFitDescriptor(assets, wearer, paintReference ? undefined : mob.equipment);
    if (!file) return null;
    const equipment = [];
    for (const layer of pickLayerOrder(this._anim.direction)) {
      const item = mob.equipment?.get?.(layer);
      if (!item) continue;
      const itemId = animationItemId(item, assets.graphicsVersion);
      const { animBody } = assets.resolveEquipAnim(mob.body, itemId, item.hue, item.classicAnimationId);
      equipment.push({ layer, itemId, animBody, body: assets.mobileRenderBody(animBody, mob.body),
        nonVisual: !animBody || assets.isNonVisualEquipment(animBody, mob.body),
        action: supplemental ?? this._anim.currentGroupId(animBody, mob.body) });
    }
    const result = supplemental !== null
      ? originalSupplementalMobileFit(assets, wearer, supplemental, this._anim.direction, this._anim.frame, equipment, file)
      : originalMobileFit(assets, wearer, this._anim.currentGroupId(renderBody), this._anim.direction,
        this._anim.frame, this._anim._frameCount, equipment, false, file, this._anim.isMounted, moving);
    if (result === PENDING_FIT) return result;
    // A previous complete pose may stand in while one garment decodes.
    // Retry that phase on the next tick, even if the gait clock did not move.
    this._resolvedFit = result && (!moving || result.phase === this._anim.frame) ? {
      result, index: assets._originalArt, wearer, renderBody, paint: paintReference, supplemental,
      group: this._anim._currentGroupId, action: this._anim.action,
      direction: this._anim.direction, frame: this._anim.frame, count: this._anim._frameCount,
      mounted: this._anim.isMounted, equipment: mob._equipmentRevision, art: assets.mobileRevision,
      tiles: assets.tiledata,
    } : null;
    return result;
  }

  _equipmentFrame(mob, item, body, frames) {
    const context = assets.equipmentArtContext?.(body, mob.body, animationItemId(item, assets.graphicsVersion)) ?? mob.body;
    const { direction, frame } = this._anim;
    // Conventional overlays use the wearer's exact animation, particularly
    // when riding. A missing riding pose cannot be replaced by standing art.
    // Gargoyles have a distinct UOP bank for wearable actions.
    const gargoyle = mob.body === BODY_GARGOYLE_FEMALE || mob.body === BODY_GARGOYLE_MALE;
    const group = gargoyle && !this._anim.isMounted
      ? this._anim.currentGroupId(body, context) : this._anim._currentGroupId;
    const count = this._anim._frameCount;
    return frames.read(body, group, direction, frame, context, count > 1 ? count : 0);
  }

  _refreshEquipment(mob, renderBody, wearsGear, fitted, supplemental, mirror, riderY, frames, riderX = 0) {
    let equipment = wearsGear ? mob.equipment : null;
    const order = fitted?.order;
    const cuffs = order && fitted.layers.get(CHARACTER_CUFFS);
    if (cuffs && equipment?.has(cuffs.sourceLayer)) {
      equipment = new Map(equipment).set(CHARACTER_CUFFS, equipment.get(cuffs.sourceLayer));
    }
    if (order !== this._characterOrder) {
      if (!order || this._characterOrder?.length !== order.length
          || order.some((layer, i) => layer !== this._characterOrder[i])) this._stackDirty = true;
      this._characterOrder = order;
    }
    if (!order) this._characterCache = null;
    if (!equipment?.size && !this._equipSprites.size) return;
    const fit = fitted?.fit ?? null;
    const group = (fitted ? supplemental : null) ?? this._anim._currentGroupId;
    const displayedFrame = fitted?.phase ?? this._anim.frame;
    const direction = this._anim.direction;
    const outfitChanged = this._equipRevision !== mob._equipmentRevision || this._wearer !== renderBody
      || this._originalWearableFit !== fit || this._equipGraphics !== assets.graphicsVersion;
    const poseChanged = this._wearer !== renderBody || this._originalWearableFit !== fit
      || this._equipArt !== assets.mobileRevision || this._equipAtlas !== assets.mobilesAtlas
      || this._equipGraphics !== assets.graphicsVersion
      || this._equipDirection !== direction || this._equipMirror !== mirror || this._equipGroup !== group;
    // At a crowded stop most ticks share a fully resolved pose. Retain the
    // live sprites rather than visiting the atlas and its LRU for every layer.
    // Missing layers still retry on every tick, including late arrivals.
    if (!outfitChanged && !poseChanged && this._outfitComplete && equipment?.size
        && this._equipArt === assets.mobileRevision && this._equipAtlas === assets.mobilesAtlas
        && this._equipHueTable === assets.huesTexture && this._equipTiles === assets.tiledata
        && this._equipFrame === displayedFrame && this._equipCount === this._anim._frameCount
        && this._equipLift === riderY && this._equipLateral === riderX && this._equipSize === equipment.size) {
      let valid = true;
      for (const [layer, sp] of this._equipSprites) {
        const item = equipment.get(layer);
        if (!item || item.itemId !== sp._uoMobileItem || item.hue !== sp._uoMobileDye
            || sp.texture?.destroyed || (fitted && fitted.layers.get(layer)?.texture !== sp.texture)) {
          valid = false;
          break;
        }
      }
      if (valid) return;
    }
    this._outfitComplete = false;
    this._equipArt = assets.mobileRevision;
    this._equipAtlas = assets.mobilesAtlas;
    this._equipHueTable = assets.huesTexture;
    this._equipTiles = assets.tiledata;
    this._equipCount = this._anim._frameCount;
    this._equipFrame = displayedFrame;
    this._equipLift = riderY;
    this._equipLateral = riderX;
    this._equipSize = equipment?.size;
    this._equipRevision = mob._equipmentRevision;
    this._equipGraphics = assets.graphicsVersion;
    this._wearer = renderBody;
    this._originalWearableFit = fit;
    this._equipDirection = direction;
    this._equipMirror = mirror;
    this._equipGroup = group;
    if (outfitChanged) this._stackDirty = true;

    for (const [layer, sp] of this._equipSprites) {
      const current = equipment?.get(layer);
      if (current && current.itemId === sp._uoMobileItem && current.hue === sp._uoMobileDye) continue;
      releaseSprite(sp);
      this._equipSprites.delete(layer);
    }
    if (!equipment?.size) {
      this._readyLayers = 0;
      return;
    }

    // Visit worn items even when no sprite has been created yet. A missing
    // direction, a cold page or an invisible accessory must not prevent
    // unrelated layers from being drawn or recovering after a turn.
    let ready = 0, complete = true;
    for (const [layer, item] of equipment) {
      if (layer <= 0 || layer === LAYER_BACKPACK || (layer >= LAYER_MOUNT && !(cuffs && layer === CHARACTER_CUFFS))) continue;
      let sp = this._equipSprites.get(layer);
      const native = order ? null : assets.resolveEquipAnim(mob.body,
        animationItemId(item, assets.graphicsVersion), item.hue, item.classicAnimationId);
      const animBody = native?.animBody;
      const tex = fitted ? fitted.layers.get(layer) : animBody && this._equipmentFrame(mob, item, animBody, frames);
      const bit = 1 << layer;
      if (!tex?.texture || tex.texture.destroyed) {
        if (animBody && !fitted) complete = false;
        if (sp && !sp.texture?.destroyed && !poseChanged && !fitted && (this._readyLayers & bit)) {
          ready |= bit;
          if (sp.x !== riderX) sp.x = riderX;
          if (sp.y !== riderY) sp.y = riderY;
        }
        continue;
      }
      ready |= bit;
      if (!sp) {
        sp = acquireSprite(tex.texture);
        sp._uoMobileItem = item.itemId;
        sp._uoMobileDye = item.hue;
        sp._uoMobileEquipmentHue = -1;
        this.container.addChild(sp);
        this._equipSprites.set(layer, sp);
        this._stackDirty = true;
      }
      const previous = sp.texture;
      sp._uoMobileSourceLayer = tex.sourceLayer ?? layer;
      const options = equipmentHueOptions(tex.texture);
      const hue = order ? (tex.dye === 'none' ? 0 : item.hue | 0) : native.hue;
      const mode = order && (tex.dye === 'partial' || tex.dye === 'skin') ? 2 : 1;
      const mix = order ? tex.mix : tex.texture._uoDyeMix;
      if (tex.texture !== previous) sp.texture = tex.texture;
      if ((sp._uoMobileEquipmentHue !== hue || options !== equipmentHueOptions(previous)
          || sp._uoMobileDyeMode !== mode || sp._uoMobileDyeMix !== mix) && assets.huesTexture && assets.huesMeta) {
        applyHueTo(sp, hue, mode, assets.huesTexture, assets.huesMeta.count, { ...options, dyeMix: mix });
        sp._uoMobileEquipmentHue = hue;
        sp._uoMobileDyeMode = mode;
        sp._uoMobileDyeMix = mix;
      }
      if (tex.w > 0 && tex.h > 0) {
        const x = tex.cx / tex.w, y = (tex.h + tex.cy) / tex.h;
        if (sp.anchor.x !== x || sp.anchor.y !== y) sp.anchor.set(x, y);
      } else sp.anchor.set(0.5, 1);
      // Mirror the whole rig, including the direction of rotation. Reset
      // transforms when a sprite is reused for a different item or pack.
      const t = order && tex.transform;
      const sign = mirror ? -1 : 1;
      const scale = sign * (t?.sx ?? 1);
      if (sp.scale.x !== scale) sp.scale.x = scale;
      if (sp.scale.y !== (t?.sy ?? 1)) sp.scale.y = t?.sy ?? 1;
      const rotation = sign * (t?.angle ?? 0);
      if (sp.rotation !== rotation) sp.rotation = rotation;
      if (sp.x !== riderX) sp.x = riderX;
      if (sp.y !== riderY) sp.y = riderY;
    }
    if (outfitChanged || ready !== this._readyLayers) {
      this._readyLayers = ready;
      let covered = 0;
      const statics = assets.tiledata?.statics;
      if (statics && !order) {
        const fittedPerson = !!fit && ORIGINALS_PEOPLE.has(mob.body);
        for (const layer of this._equipSprites.keys()) {
          if (isLayerCovered(mob, layer, statics, ready, fittedPerson, assets.graphicsVersion)) covered |= 1 << layer;
        }
      }
      const robeId = animationItemId(equipment.get(LAYER_ROBE), assets.graphicsVersion);
      if ((fit?.wearer === BODY_ELF_MALE || fit?.wearer === BODY_ELF_FEMALE)
          && fitted.layers.has(LAYER_ROBE) && isHeadCoveredByRobe(robeId)
          && ORIGINALS_ELF_HOOD_TRACKS.has(fit.itemOverrides?.[robeId]?.body)) {
        covered |= (1 << LAYER_HAIR) | (1 << LAYER_HELM);
      }
      this._coveredLayers = covered;
    }
    this._outfitComplete = complete;
    const visible = ready & ~this._coveredLayers;
    for (const [layer, sp] of this._equipSprites) sp.visible = !!(visible & (1 << layer));
  }

  destroy() {
    if (this._dimFilter) {
      this.container.filters = null;
      try { this._dimFilter.destroy?.(); } catch { /* ignore */ }
      this._dimFilter = null;
    }
    for (const sp of this._equipSprites.values()) releaseSprite(sp);
    this._equipSprites.clear();
    if (this._sprite) {
      releaseSprite(this._sprite);
      this._sprite = null;
    }
    this._clearMount();
    this._disposeShadow();
    this.container._fieldContact?.removeFromParent();
    this.container.destroy({ children: true });
  }
}

/** Common chair / throne / stool static graphic ids — taken from CUO
 *  SittingInfos seed data. When a non-player mobile stands on a tile
 *  that contains one of these statics the renderer holds Idle frame 0
 *  (the sitting pose). Players are excluded so the local avatar doesn't
 *  freeze when crossing a tile that happens to host a chair static. */
const CHAIR_GRAPHICS = new Set([
  0x0459, 0x045A, 0x045B, 0x045C,             // marble chairs
  0x0B2C, 0x0B2D, 0x0B2E, 0x0B2F,             // basic wooden chairs
  0x0B30, 0x0B31, 0x0B32, 0x0B33, 0x0B4E,     // benches / fancy chairs
  0x0B4F, 0x0B50, 0x0B51, 0x0B52, 0x0B53,
  0x0B54, 0x0B55, 0x0B56, 0x0B57,
  0x1218, 0x1219, 0x121A, 0x121B,             // stools
]);

// A decoded static block is shared by all nearby actors. The facet
// loader replaces its array on reload, releasing this 8x8 seat mask.
const chairRows = new WeakMap();

export function detectChairUnder(mob) {
  const cx = Math.floor(mob.x / 8);
  const cy = Math.floor(mob.y / 8);
  // Only use blocks already fetched by the renderer. This cache also
  // serves byte-range maps, which never populate the whole-file buffer.
  const list = assets.staticsAt?.(cx, cy);
  if (!Array.isArray(list) || !list.length) return false;
  let rows = chairRows.get(list);
  if (rows === undefined) {
    rows = null;
    for (const it of list) {
      if (!CHAIR_GRAPHICS.has(it.id)) continue;
      rows ??= new Uint8Array(8);
      rows[it.y] |= 1 << it.x;
    }
    chairRows.set(list, rows);
  }
  return !!(rows && (rows[mob.y & 7] & (1 << (mob.x & 7))));
}


export class MobileRenderer {
  /** @param {import('pixi.js').Container} parent */
  constructor(parent) {
    this.parent = parent;
    /** @type {Map<number, MobileSprite>} */
    this.sprites = new Map();
    this._seenStamp = 0;
    /** @type {Set<number>} party member serials — drives aura colour */
    this.party = new Set();

    this.preparation = new MobilePreparation();
    this.combat = new CombatPreparation(this.sprites);
    this.encounters = new CreatureEncounters();
    this._unsubs = [
      bus.on('mobile:incoming', mob => this.preparation.offer(mob)),
      bus.on('mobile:equip', info => this.preparation.offer(world.mobiles.get(info.mobile >>> 0))),
      bus.on('mobile:update', mob => { if (mob === world.player) this.preparation.offer(mob); }),
      bus.on('mobile:moving', (m) => {
        if (m === world.player) this.preparation.offer(m);
        const sp = this.sprites.get(m.serial);
        const now = performance.now();
        // 0x77 is also used for a facing-only turn, body refresh and
        // notoriety update. Only latch locomotion when a real interpolated
        // step exists; otherwise animals "walked/jumped" in place whenever
        // their AI merely turned toward a target.
        const hasStep = typeof m.hasActiveMoveStep === 'function'
          ? m.hasActiveMoveStep(now)
          : ((m.offsetEndAt ?? 0) > now || (m.queuedStepCount ?? 0) > 0);
        if (sp && hasStep) {
          const durationMs = Math.max(1, (m.offsetEndAt ?? 0) - (m.offsetStartAt ?? 0));
          sp.markMoving(now, !!m.moveRunning, durationMs);
        }
      }),
      bus.on('anim:custom', ({ serial, action, frameCount, repeatCount, delay, reverse, staticFrame }) => {
        const sp = this.sprites.get(serial >>> 0);
        // Audit #40 client P1 #4 — forward the `reverse` flag so
        // emote animations that step backwards (e.g. holstering)
        // play in the right direction. Was: silently dropped.
        if (sp) sp.playAction(action, { frameCount, repeatCount, delay, reverse, staticFrame });
      }),
      // Audit #32 P1 #1 — play Die1/Die2 one-shot when a 0xAF arrives.
      // CUO sets the death anim BEFORE the corpse replaces the mobile;
      // we do it on the existing sprite so the player sees a fall
      // animation instead of an instant teleport into the corpse.
      bus.on('mobile:death-anim', ({ serial, running }) => {
        const sp = this.sprites.get(serial >>> 0);
        if (!sp) return;
        if (assets.graphicsVersion === 'originals') sp._corpseFall = corpseManager.getFallingAppearance(serial);
        sp.playAction(running ? 'die2' : 'die1', {
          repeatCount: 1,
          oneShot: true,
          priority: ANIMATION_PRIORITY.Death,
          holdLastFrame: true,
        });
      }),
      bus.on('party:update', ({ members }) => {
        this.party.clear();
        for (const m of members ?? []) this.party.add(m.serial >>> 0);
      }),
      // Damage → 200 ms red hit-flash + 280 ms sprite-shake recoil +
      // GetHit anim frame play. CUO `MobileView` plays the `Hit` action
      // frame on `_lastActionIndex = HitReact` for 250-400ms.
      // Audit #46 P2 — rev.5 wired tint+shake but never played the
      // wince frame. Now also call `setAction('getHit', oneShot)` so
      // the sprite actually animates the recoil pose.
      bus.on('damage:apply', ({ serial }) => {
        const m = world.mobiles.get((serial ?? 0) >>> 0);
        if (!m) return;
        const now = performance.now();
        m._hitFlashUntil = now + 200;
        m._hurtRecoilUntil = now + 280;
        // Find the sprite's anim ctx and trigger one-shot GetHit (group
        // 20 People / 13 High / inferred via resolveGroup). Skip when
        // already in an animation that should not be interrupted (cast,
        // die). The sprite manager owns the per-mob anim state.
        try {
          const sprite = this.sprites?.get(m.serial >>> 0);
          if (sprite?._anim?.setAction) {
            sprite._anim.setAction('getHit', {
              oneShot: true,
              priority: ANIMATION_PRIORITY.Hit,
            });
          }
        } catch { /* best-effort */ }
      }),
    ];
  }

  /** Sync sprites with `world.mobiles`; advance animations. */
  update(dt, now = performance.now(), lead = null) {
    let seenStamp = (this._seenStamp + 1) >>> 0;
    if (seenStamp === 0) {
      for (const sprite of this.sprites.values()) sprite._seenStamp = 0;
      seenStamp = 1;
    }
    this._seenStamp = seenStamp;
    // Camera-bound culling: skip the per-frame tick for any mobile that
    // sits beyond the largest negotiated view radius. Outside
    // that radius the server hasn't sent us up-to-date 0x77 anyway, so
    // we'd be ticking a stale sprite. Cuts roughly 30 % off the
    // mob-renderer cost in dense cities (50+ NPCs in vendor squares)
    // without changing visible behaviour.
    const player = world.player;
    this.preparation.observe(player);
    this.combat.observe(player);
    this.encounters.begin(now, lead);
    const px = player ? player.x : 0;
    const py = player ? player.y : 0;
    const CULL_RADIUS = Math.max(24, Math.min(64, world.viewRange | 0));
    const noColorOutOfRange = profile.get('graphics.noColorObjectsOutOfRange') === true;
    const colorRange = Math.max(1, (world.viewRange | 0) || 18);
    const map = player?.map ?? world.mapId ?? 1;
    let sortDirty = false;
    const frames = new MobileFrameBatch();
    const visit = (m) => {
      if (player && (m.map ?? map) !== map) return undefined;
      const dx = m.x - px, dy = m.y - py;
      if (player && (dx > CULL_RADIUS || dx < -CULL_RADIUS ||
          dy > CULL_RADIUS || dy < -CULL_RADIUS)) return undefined;
      let sprite = this.sprites.get(m.serial);
      if (!sprite) {
        sprite = new MobileSprite(m.serial);
        this.parent.addChild(sprite.container);
        this.sprites.set(m.serial, sprite);
        sortDirty = true;
      }
      sprite._seenStamp = seenStamp;
      sprite._lastDrawn = now;
      if (!sprite.container.visible && !sprite._anim.deferred) sprite.container.visible = true;
      const inParty = this.party.has(m.serial >>> 0);
      m._outOfRangeNoColor = noColorOutOfRange && player && m !== player
        && (Math.abs(dx) > colorRange || Math.abs(dy) > colorRange);
      try { sprite.tick(dt ?? 1 / 60, m, m.isPlayer, inParty, now, this.encounters, frames); }
      catch (e) { console.error('[mob-renderer] tick threw', e); }
      // CUO Chunk.cs:194 nudges Mobile priorityZ by +1 so mobs render
      // ABOVE same-tile floor decorations. Bumped to +2 to clear
      // height>0 statics at the same tile.
      //
      // WALK-LERP DEPTH: during a step the sprite renders at
      // an interpolated screen position (proj + offsetX/offsetY) while
      // mob.x/y is already NEW. If we depth-sort with NEW (x+y), the
      // OLD tile (with HIGHER row when walking N) draws ABOVE the
      // sprite and covers its legs for the whole lerp.
      //
      // Approach 1 (fractional row from offsetY) was wrong: it pinned
      // mobile depth to the *current* visual row, which is BELOW NEW
      // when walking S — making the NEW tile draw above the sprite
      // (regression on every direction).
      //
      // Approach 2 (this one): mobile depth = MAX(oldRow, newRow). The
      // sprite always sorts at the further-from-camera of the two
      // tiles it occupies during transition. Correct in both cases:
      //   • walk N: max(20, 19) = 20 → mobile sorts at OLD row →
      //             OLD-tile static loses (layer tie-break favours
      //             mobile=8 over static=4) → no leg cover.
      //   • walk S: max(20, 21) = 21 → mobile sorts at NEW row →
      //             same instant-snap behaviour as before; tile at
      //             (x+1, y+1) row 22 still wins (correct iso).
      // Never reconstruct the old row from offsetStartY. That screen-space
      // value includes elevation (`dz * 4`), so a normal 5-z stair produced
      // round((22 + 20) / 22) == 2 and sorted the avatar a whole extra row
      // toward the camera — in front of the stairwell wall. Mobile keeps the
      // exact logical start/end rows for the active step instead.
      const newRow = Number.isFinite(m.moveSortEndRow)
        ? m.moveSortEndRow
        : (m.x + m.y);
      const oldRow = Number.isFinite(m.moveSortStartRow)
        ? m.moveSortStartRow
        : newRow;
      const effRow = oldRow > newRow ? oldRow : newRow;
      const mzBias = (m.z | 0) + 2;
      const z = depthKey(effRow, 0, mzBias, LAYER_MOBILE);
      if (sprite.container.zIndex !== z) {
        sprite.container.zIndex = z;
        sortDirty = true;
      }
      return undefined;
    };
    if (player && world.forEachMobileNear) {
      world.forEachMobileNear(px, py, map, CULL_RADIUS, true, visit);
    } else {
      const nearby = player && world.mobilesNear
        ? world.mobilesNear(px, py, map, CULL_RADIUS, true)
        : world.mobiles.values();
      for (const m of nearby) visit(m);
    }
    this.encounters.finish();
    // Long routes can leave dormant actors in the world's serial table.
    // Drop only the visuals and their atlas references. Pace the work to
    // avoid a teardown spike on teleport. A returning actor rehydrates.
    let retire = 8;
    for (const [serial, sprite] of this.sprites) {
      const idle = serial !== player?.serial && now - (sprite._lastDrawn ?? now) > 8000;
      if (!world.mobiles.has(serial) || (idle && retire > 0)) {
        if (idle) retire--;
        sprite.destroy(); this.sprites.delete(serial);
        continue;
      }
      if (sprite._seenStamp !== seenStamp && sprite.container.visible) {
        sprite.container.visible = false;
      }
    }
    if (!this.parent.sortableChildren) this.parent.sortableChildren = true;
    // zIndex changes only on tile/depth transitions, not on every lerp frame.
    // Sort immediately when dirty: delaying by 32 ms exposed a wrong layer for
    // one or two frames when a mobile crossed behind a wall or tall static.
    if (sortDirty) {
      this.parent.sortChildren();
      this._lastSortAt = now;
      this._sortPending = false;
    }
  }

  destroy() {
    this.preparation.destroy();
    this.combat.destroy();
    this.encounters.destroy();
    for (const u of this._unsubs) u();
    this._unsubs.length = 0;
    for (const s of this.sprites.values()) s.destroy();
    this.sprites.clear();
  }
}
