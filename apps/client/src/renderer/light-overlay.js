// Lighting overlay — a single full-screen rect that darkens the world
// view based on `world.lightLevel`. Mirrors ClassicUO's Renderer
// LightSystem. Audit rev.4 P2 — full `light.mul` decoder + tiledata
// `lightIndex` cross-reference now live in `light-points.js` (~100
// emission masks). The overlay here handles the global darkness rect
// + day/night cycle; per-static glows are layered on top via
// `lightPoints.tick()` from the game scene.
//
// Point lights are handled in two passes:
//   1. `light-points.js` renders the warm additive glow sprites.
//   2. This overlay receives the current visible light apertures and
//      erases soft sprite apertures into a bounded light map, so a
//      held torch actually reveals world pixels instead of painting a
//      pale fog over night.
//
// 0x4F OverallLight payload: 0 = daylight, 30 = pitch black night.
// We map linearly to alpha 0..0.85.

import { Container, Graphics, Sprite, Texture, RenderTexture } from 'pixi.js';
import { world } from '../world/world.js';
import { gameHour } from '../world/sky.js';
import { bus } from '../core/event-bus.js';
import { profile } from '../managers/profile-manager.js';
import { seasonManager, Season } from '../managers/season-manager.js';

const MAX_DARKNESS = 0.85;
const MAX_LIGHT_MAP_SIZE = 768;
const MAX_APERTURES = 64;

// One shared soft aperture. The old Graphics.circle().cut() implementation
// fed overlapping holes to Earcut four times per flicker frame. Triangulating
// intersecting polygons can take hundreds of milliseconds (or much longer).
// Erasing pooled sprite quads into a small texture has bounded linear cost.
function apertureTexture() {
  const canvas = typeof OffscreenCanvas !== 'undefined'
    ? new OffscreenCanvas(128, 128) : document.createElement('canvas');
  canvas.width = canvas.height = 128;
  const ctx = canvas.getContext('2d');
  const gradient = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
  gradient.addColorStop(0, 'rgba(255,255,255,0.88)');
  gradient.addColorStop(0.32, 'rgba(255,255,255,0.78)');
  gradient.addColorStop(0.55, 'rgba(255,255,255,0.54)');
  gradient.addColorStop(0.78, 'rgba(255,255,255,0.26)');
  gradient.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, 128, 128);
  const texture = Texture.from(canvas);
  texture.source.scaleMode = 'linear';
  return texture;
}

export function seasonOverlayTint(season) {
  switch (season | 0) {
    case Season.Spring:     return { color: 0x8cff9c, alpha: 0.035 };
    case Season.Summer:     return { color: 0xb8ff80, alpha: 0.025 };
    case Season.Fall:       return { color: 0xff9040, alpha: 0.08 };
    case Season.Winter:     return { color: 0x88aaff, alpha: 0.10 };
    case Season.Desolation: return { color: 0x404044, alpha: 0.18 };
    default:                return null;
  }
}

export function darknessOverlayColor(level, useAlternativeLights = false, hour = null) {
  const t = Math.max(0, Math.min(30, Number(level) || 0)) / 30;
  if (useAlternativeLights) {
    // CUO's alternative-light mode keeps dark areas cooler and less
    // sepia, which reads better on shards with many custom coloured
    // emitters. This only changes the darkness wash; point lights stay
    // per-emitter tinted in light-points.js.
    const r = Math.round(0x34 * (1 - t) + 0x04 * t);
    const g = Math.round(0x4a * (1 - t) + 0x0c * t);
    const b = Math.round(0x58 * (1 - t) + 0x26 * t);
    return (r << 16) | (g << 8) | b;
  }
  // Only a synchronized shard clock can distinguish the two twilights.
  // Fade the warm wash to zero at either end of the two-hour transition.
  const warm = hour == null ? 0 : Math.max(0, 1 - Math.min(Math.abs(hour - 5), Math.abs(hour - 23)));
  const dawn = hour < 6;
  const moon = hour == null ? 0 : Math.max(0, Math.min(1, (t - .4) / .4));
  const r = Math.round(0x50 * (1 - t) * (1 - .68 * moon) + warm * (dawn ? 16 : 60));
  const g = Math.round(0x40 * (1 - t) + warm * (dawn ? 9 : -6));
  const b = Math.round(0x48 * (1 - t) + 0x18 * t + warm * (dawn ? 31 : -17) + moon * 7);
  return (r << 16) | (g << 8) | b;
}

// 0x4E PersonalLight (server -> client) carries a per-mobile light level
// for the player's own avatar — independent of the global 0x4F overall
// light level. ClassicUO `LightSystem.cs` renders the personal light as
// a localized additive disc anchored to the player's tile, NOT a
// uniform reduction of the global darkness rect. Earlier our overlay
// subtracted `personalLightLevel` from `overall` (line ~135), which
// brightened the ENTIRE viewport when a torch was lit. Personal
// light is handled by light-points.js. Cache the latest packet on the
// current character in case it arrives before the scene is mounted.
export let personalLightLevel = 0;
bus.on('atmosphere:personal-light', ({ serial, level }) => {
  if (!world.player || serial !== world.player.serial) return;
  personalLightLevel = Math.max(0, Math.min(30, level | 0));
  world.player.personalLightLevel = personalLightLevel;
});

export class LightOverlay {
  /** @param {import('pixi.js').Container} parent  the UI overlay layer */
  constructor(parent, renderer) {
    this.parent = parent;
    this._renderer = renderer;
    this._gfx = new Sprite(Texture.WHITE);
    this._gfx.zIndex = 1; // above world, below DOM/UI gumps
    this._seasonGfx = new Graphics();
    this._seasonGfx.zIndex = 3;
    this._seasonGfx.eventMode = 'none';
    this._lightMapStage = new Container();
    this._lightMapStage.eventMode = 'none';
    this._mapBackground = new Sprite(Texture.WHITE);
    this._lightMapStage.addChild(this._mapBackground);
    this._apertureSprites = [];
    this.frameStats = { redraws: 0, lastMs: 0, maxMs: 0, mapWidth: 0, mapHeight: 0, apertures: 0 };
    // Defensively opt out of pointer events so the full-viewport dim
    // rect never absorbs clicks meant for the world / gumps beneath
    // (gump-control hit-testing in UIManager walks the picked tree
    // from `pickAtScreen` so a Graphics with `eventMode: 'auto'`
    // would intercept input on the entire game viewport — user
    // report 2026-05-19 commands stopped working after night).
    this._gfx.eventMode = 'none';
    this.parent.addChild(this._gfx);
    this.parent.addChild(this._seasonGfx);
    this._lastLevel = -1;
    this._lastW = 0;
    this._lastH = 0;
    this._lastPlayerLevel = -1;
    this._lastSeason = -1;
    this._lastAltLight = null;
    this._lastApertureRevision = -1;
    this._lastApertureCount = -1;
    this._displayLevel = null;
    this._lastTickAt = 0;
    this._syncProfileFlags();
    // Invalidate the redraw cache whenever season flips so the tint
    // wash repaints next tick instead of waiting for an unrelated
    // level / viewport change.
    this._seasonSub = bus.on('season:changed', () => { this._lastLevel = -1; });
    this._profileSub = bus.on('profile:changed', ({ path } = {}) => {
      if (!path || path.startsWith('debug.')
          || path.startsWith('light.')
          || path.startsWith('graphics.')) {
        this._syncProfileFlags();
      }
    });
    this._profileResetSub = bus.on('profile:reset', () => this._syncProfileFlags());
    this._profileBoundSub = bus.on('profile:bound', () => this._syncProfileFlags());
  }

  _syncProfileFlags() {
    this._skipLighting = profile.get('debug.skipLighting') === true;
    this._dayNightCycle = profile.get('light.dayNightCycle') === true;
    this._customLight = profile.get('light.custom') === true;
    this._customLightLevel = Math.max(0, Math.min(30, profile.get('light.level') ?? 12));
    this._customLightType = profile.get('light.type') | 0;
    this._useDarkNights = profile.get('light.useDarkNights') !== false;
    this._useAlternativeLights = profile.get('graphics.useAlternativeLights') === true;
    this._lastLevel = -1;
  }

  destroy() {
    this._seasonSub?.();
    this._profileSub?.();
    this._profileResetSub?.();
    this._profileBoundSub?.();
    this._gfx.destroy();
    this._seasonGfx.destroy();
    this._lightMapStage.destroy({ children: true });
    this._lightMap?.destroy(true);
    this._apertureTexture?.destroy(true);
  }

  // Both render passes need the same darkness, including the player's
  // custom slider, synthetic nights, caves and the animated transition.
  advanceLightLevel(now = performance.now()) {
    if (this._skipLighting) return 0;
    let overall = Math.max(0, Math.min(30, world.lightLevel | 0));
    // Day/night cycle — CUO `World.SetLightLevel` is server-pushed once
    // per real-time hour. When the shard never pushes 0x4F and the user
    // enabled `light.dayNightCycle`, we run a 20-minute synthetic cycle
    // so the client doesn't sit at flat noon forever. Range [4..28] —
    // never quite full dark (so torches stay readable) nor full white.
    const serverLightIsFresh = world.lastLightPacketAt > 0
      && Date.now() - world.lastLightPacketAt < Math.max(60_000, world.skyClock?.period || 0);
    if (this._dayNightCycle && !this._customLight && !serverLightIsFresh) {
      const period = 1200_000;          // 20 min in ms
      const t = (Date.now() % period) / period;        // 0..1
      // Cosine — high noon at t=0.25, midnight at t=0.75.
      const cyc = 0.5 - 0.5 * Math.cos(2 * Math.PI * (t + 0.25));
      overall = Math.max(overall, Math.round(4 + 24 * cyc));
    }
    // Audit #34 P3 #11 — CUO Options "Day & Night" panel:
    //   UseCustomLightLevel: bool — when true, override server level
    //   LightLevel: 0..30 slider value
    //   LightLevelType: 0 = absolute (replace), 1 = minimum (clamp)
    // Without the toggle, players had no way to brighten a dungeon
    // when their character's torch broke. Defaults to off so existing
    // shards stay on server light truth.
    if (this._customLight) {
      const custom = this._customLightLevel;
      if (this._customLightType === 1) {
        // Minimum: cap effective darkness at the slider value.
        overall = Math.min(overall, custom);
      } else {
        // Absolute: replace.
        overall = custom;
      }
    }
    // Audit rev.4 P3 — dungeon dark flag. CUO `GameSceneLight.cs`
    // forces overall light to 26 (deep darkness) when the player's
    // current tile is flagged as dungeon (FLAG_DUNGEON in the canon
    // tiledata bit table) and the user hasn't opted out via
    // `light.useDarkNights = false`. We piggyback on the existing
    // region-tracker `_lastRegionKind` set in game-scene.
    if (world.player) {
      const rk = world.lastRegionKind;
      if ((world.underMountain || rk === 'cave' || rk === 'dungeon') && this._useDarkNights) {
        overall = Math.max(overall, 26);
      }
    }
    // Ease server/admin changes over a short interval. The target remains
    // authoritative; only the visual overlay interpolates between packets.
    if (this._displayLevel == null) this._displayLevel = overall;
    const dt = this._lastTickAt ? Math.max(0, Math.min(100, now - this._lastTickAt)) : 16;
    this._lastTickAt = now;
    const blend = 1 - Math.exp(-dt / 420);
    this._displayLevel += (overall - this._displayLevel) * blend;
    if (Math.abs(overall - this._displayLevel) < 0.01) this._displayLevel = overall;
    return this._displayLevel;
  }

  /** Draw inside the game viewport. The scene shares its interpolated
   *  light level with the point lights before submitting the apertures. */
  tick(viewX, viewY, viewW, viewH, apertures = null, overall = this.advanceLightLevel()) {
    if (this._skipLighting) {
      if (this._lastSkippedLighting !== true) {
        this._gfx.visible = false;
        this._seasonGfx.visible = false;
        this._lastSkippedLighting = true;
        this._lastLevel = -1;
      }
      return;
    }
    this._lastSkippedLighting = false;
    const apertureItems = apertures?.items ?? apertures ?? [];
    const apertureCount = Math.min(MAX_APERTURES, Math.max(0, apertures?.count ?? apertureItems.length ?? 0));
    const apertureRevision = apertureCount > 0 ? (apertures?.revision ?? 0) : 0;
    // ClassicUO parity — overlay darkness is now a function ONLY of
    // overall + region + custom. Personal light is rendered by
    // `light-points.js` as a localized additive disc on the player
    // tile so the brightness clearing is bounded to that disc's
    // radius instead of washing the entire viewport.
    const altLights = this._useAlternativeLights;
    const hour = !this._customLight && world.skyClock?.period ? gameHour(world.skyClock, Date.now()) : null;
    const color = darknessOverlayColor(overall, altLights, hour);
    const sId = seasonManager.season | 0;
    const hasApertures = apertureCount > 0;
    if (Math.abs(overall - this._lastLevel) < 0.005
        && altLights === this._lastAltLight
        && color === this._lastOverlayColor
        && sId === this._lastSeason
        && apertureRevision === this._lastApertureRevision
        && apertureCount === this._lastApertureCount
        && viewX === this._lastX && viewY === this._lastY
        && viewW === this._lastW && viewH === this._lastH) return;
    const redrawStart = performance.now();
    this._lastLevel = overall;
    this._lastAltLight = altLights;
    this._lastOverlayColor = color;
    this._lastSeason = sId;
    this._lastApertureRevision = apertureRevision;
    this._lastApertureCount = apertureCount;
    this._lastX = viewX;
    this._lastY = viewY;
    this._lastW = viewW;
    this._lastH = viewH;

    const effective = overall;
    const alpha = (effective / 30) * MAX_DARKNESS;
    this._gfx.visible = alpha > 0 && viewW > 0 && viewH > 0;
    if (this._gfx.visible) {
      if (hasApertures && this._renderer) {
        this._renderLightMap(viewX, viewY, viewW, viewH, apertureItems, apertureCount);
        this._gfx.texture = this._lightMap;
      } else this._gfx.texture = Texture.WHITE;
      this._gfx.position.set(viewX, viewY);
      this._gfx.width = viewW;
      this._gfx.height = viewH;
      this._gfx.tint = color;
      this._gfx.alpha = alpha;
    }
    // Seasonal mood tint — a faint full-screen wash on top of the
    // light overlay. Spring/Summer are subtle green-bright bias, Fall
    // is amber, Winter is cool blue, Desolation is grey-brown.
    const t = seasonOverlayTint(sId);
    this._seasonGfx.visible = !!t && viewW > 0 && viewH > 0;
    this._seasonGfx.clear();
    if (t) {
      this._seasonGfx.rect(viewX, viewY, viewW, viewH).fill({ color: t.color, alpha: t.alpha });
    }
    const ms = performance.now() - redrawStart;
    Object.assign(this.frameStats, { redraws: this.frameStats.redraws + 1, lastMs: ms,
      maxMs: Math.max(ms, this.frameStats.maxMs), apertures: apertureCount });
  }

  _renderLightMap(viewX, viewY, viewW, viewH, items, count) {
    const resolution = Math.min(0.5, MAX_LIGHT_MAP_SIZE / Math.max(viewW, viewH));
    if (!this._lightMap || viewW !== this._mapW || viewH !== this._mapH) {
      // Detach before destroying the previous GPU source on viewport resize.
      this._gfx.texture = Texture.WHITE;
      this._lightMap?.destroy(true);
      this._lightMap = RenderTexture.create({ width: viewW, height: viewH, resolution });
      this._lightMap.source.scaleMode = 'linear';
      this._mapW = viewW; this._mapH = viewH;
      this.frameStats.mapWidth = this._lightMap.source.pixelWidth;
      this.frameStats.mapHeight = this._lightMap.source.pixelHeight;
    }
    this._mapBackground.width = viewW;
    this._mapBackground.height = viewH;
    for (let i = 0; i < count; i++) {
      const a = items[i];
      let sprite = this._apertureSprites[i];
      if (!sprite) {
        this._apertureTexture ??= apertureTexture();
        sprite = new Sprite(this._apertureTexture);
        sprite.anchor.set(0.5);
        sprite.blendMode = 'erase';
        sprite.eventMode = 'none';
        this._lightMapStage.addChild(sprite);
        this._apertureSprites.push(sprite);
      }
      const radius = Math.max(0, Number(a?.radius) || 0);
      sprite.visible = radius >= 3;
      if (!sprite.visible) continue;
      sprite.position.set(a.x - viewX, a.y - viewY);
      sprite.width = sprite.height = radius * 2;
      sprite.alpha = Math.max(0, Math.min(1, a.strength ?? 1));
    }
    for (let i = count; i < this._apertureSprites.length; i++) this._apertureSprites[i].visible = false;
    this._renderer.render({ container: this._lightMapStage, target: this._lightMap, clear: true });
  }
}
