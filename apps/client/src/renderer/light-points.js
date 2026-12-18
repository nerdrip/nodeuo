// LightPoints — per-source point lights painted as additive radial
// gradients on top of the world layer at night. Mirrors ClassicUO's
// Renderer/Lights system at MVP scope (no per-tile per-direction
// normals).
//
// Strategy:
//   1. Maintain a registry of "light sources" — { x, y, radius, hue, attached? }
//      where `attached` may be a serial that pins the light to a moving mobile
//      (equipped torch, lantern, personal light).
//   2. Every frame, update pooled additive sprites for visible sources.
//      `visibleApertures()` feeds the bounded LightOverlay render texture,
//      which reveals the world beneath each emitter without triangulation.
//   3. In daylight, only the glowing glass of lit street lamps remains.
//
// Emission shapes come from light.mul; moving/personal lights use one
// shared smooth radial texture. Geometry and sprites are reused.

import { Assets, Container, Sprite, Texture, Graphics, Rectangle } from 'pixi.js';
import { worldToScreenX, worldToScreenY } from './iso.js';
import { world } from '../world/world.js';
import { camera } from './camera.js';
import { bus } from '../core/event-bus.js';
import { profile } from '../managers/profile-manager.js';
import { loadOriginalsAuxiliary } from '../assets/originals-auxiliary.js';
import { FLAG_DOOR, FLAG_LIGHT_SRC } from '../shared/tiledata-flags.js';
import { staticEntry } from '../shared/tiledata.js';
import { assets } from '../assets/asset-manager.js';
import { atmosphere, flashAllowed } from './atmosphere-settings.js';

// Keep the shadow mask steady and modulate the local glow, projected
// panes and reflected highlights together. A long draft under the faster
// motion keeps neighbouring torches from breathing in unison.
export function flameDrift(now, phase, flicker) {
  const draft = Math.sin(now * .0029 + phase);
  const flutter = Math.sin(now * .0107 + phase * 1.7 + draft * .84);
  return Math.min(.09, flicker) * (.93 * draft + .67 * flutter + .31 * Math.sin(now * .021 + phase));
}

const TILE_PX = 22;          // approx world->screen radius scale per tile
const HELD_LIGHT_LAYERS = [1, 2]; // one-handed / two-handed equipment layers
const LAND_COUNT = 0x4000;
const LIGHT_CULL_TILES = 24;
const LIGHT_MAX_VISIBLE = 160;
const LIGHT_MAX_APERTURES = 64;
const LIGHT_DEFAULT_TINT = 0xfff2d0;
const LIGHT_SECTOR_SHIFT = 4; // 16x16 tiles
const OCCLUSION_CACHE_INITIAL = 256;
const STREET_LAMPS = new Set([0x0b20, 0x0b22, 0x0b24]);

const _originalLightTextures = new Map();
const _legacyLightTextures = new Map();
let _legacyLightEntries;
// Fallback radial-gradient texture used when a light source has no
// matching `light.mul` shape (e.g. attached personal-light, curated
// entries without a lightIndex). Smooth quadratic falloff, NO rings.
let _fallbackRadialTex = null;
function _buildFallbackRadialTexture() {
  if (_fallbackRadialTex) return _fallbackRadialTex;
  // Attached/player lights are frequently enlarged to a 300-400 px disc.
  // A 64 px source combined with the client's nearest-neighbour pixel-art
  // policy produced the large square mosaic visible around the avatar.
  // Keep this procedural light comfortably above its largest display size;
  // it is a single shared texture, so the extra memory is negligible.
  const SIZE = 256, R0 = SIZE / 2;
  const data = new Uint8ClampedArray(SIZE * SIZE * 4);
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const d = Math.hypot(x - R0, y - R0) / R0;
      // Smooth quadratic falloff. Avoid a hard centre plateau because
      // held/personal light sits directly on top of the avatar and a
      // saturated core reads like a yellow ring around the player.
      const t = Math.min(1, d);
      const v = Math.max(0, 255 * (1 - t * t)) | 0;
      const i = (y * SIZE + x) * 4;
      data[i] = data[i + 1] = data[i + 2] = v;
      // Alpha gate — fully transparent outside the falloff envelope
      // so additive blend doesn't tint the inert ring.
      data[i + 3] = v > 0 ? 255 : 0;
    }
  }
  try {
    const canvas = (typeof OffscreenCanvas !== 'undefined')
      ? new OffscreenCanvas(SIZE, SIZE)
      : document.createElement('canvas');
    if (!canvas.width) canvas.width = SIZE;
    if (!canvas.height) canvas.height = SIZE;
    const ctx = canvas.getContext('2d');
    const img = new ImageData(data, SIZE, SIZE);
    ctx.putImageData(img, 0, 0);
    _fallbackRadialTex = Texture.from(canvas);
    try { _fallbackRadialTex.source.scaleMode = 'linear'; } catch { /* Pixi backend */ }
  } catch { /* extremely old browsers — leave null and skip lights */ }
  return _fallbackRadialTex;
}

/** Decode a single `light.mul` entry (base64 0..31 intensities) into a
 *  Pixi Texture. ClassicUO `LightsLoader.cs:32-71` produces the same
 *  grayscale RGBA: `intensity = pixel * 8`, R=G=B=intensity, alpha=255
 *  where non-zero. The greyscale texture is then `tint`-ed per emitter
 *  at draw time so a torch glows amber, lava glows red, etc. */
function _buildLightTexture(entry) {
  const w = entry.w | 0, h = entry.h | 0;
  if (!w || !h) return null;
  let buf;
  try {
    buf = (typeof atob === 'function')
      ? Uint8Array.from(atob(entry.pixels), (c) => c.charCodeAt(0))
      : Buffer.from(entry.pixels, 'base64');
  } catch { return null; }
  if (!buf || buf.length < w * h) return null;
  const rgba = new Uint8ClampedArray(w * h * 4);
  // CUO `LightsLoader.cs:56` uses `v << 3` which produces 0..248 —
  // accurate but our dim-rect overlay attenuates the additive
  // contribution before it reaches the framebuffer, so the visible
  // glow ends up too subtle vs CUO's multiply-LRT composite. Boost
  // the per-pixel luminance via `Math.min(255, v * 10)` so the
  // brightest pixels saturate at 255 and the falloff stays in the
  // bright half of the curve. Outer-ring softness preserved by the
  // texture's own pixel grid — no rings introduced.
  for (let i = 0; i < w * h; i++) {
    const v = buf[i] | 0;        // 0..31 (already normalised in lights.json)
    const lum = Math.min(255, v * 10);
    rgba[i * 4]     = lum;
    rgba[i * 4 + 1] = lum;
    rgba[i * 4 + 2] = lum;
    rgba[i * 4 + 3] = v > 0 ? 255 : 0;
  }
  try {
    const canvas = (typeof OffscreenCanvas !== 'undefined')
      ? new OffscreenCanvas(w, h)
      : document.createElement('canvas');
    if (!canvas.width) canvas.width = w;
    if (!canvas.height) canvas.height = h;
    const ctx = canvas.getContext('2d');
    ctx.putImageData(new ImageData(rgba, w, h), 0, 0);
    const tex = Texture.from(canvas);
    // Light masks are continuous intensity fields, not pixel art. Global
    // nearest sampling turns individual light.mul texels into dark squares.
    try { tex.source.scaleMode = 'linear'; } catch { /* Pixi backend */ }
    return tex;
  } catch { return null; }
}

export function lightTextureMode(lightIndex, attachedToPlayer = false) {
  // Equipment/personal lights move with the avatar and are scaled far beyond
  // their native light.mul dimensions. Use the smooth radial field there;
  // retain canonical shaped masks for fixed lamps, forges and windows.
  return attachedToPlayer || !lightIndex ? 'radial' : 'mask';
}

function pointLightTexture(lightIndex, isPersonalAttached) {
  if (lightTextureMode(lightIndex, isPersonalAttached) === 'radial') return _fallbackRadialTex;
  const original = _originalLightTextures.get(lightIndex);
  if (original) return original;
  if (!_legacyLightTextures.has(lightIndex)) {
    const entry = _legacyLightEntries?.[lightIndex];
    _legacyLightTextures.set(lightIndex, entry ? _buildLightTexture(entry) : null);
  }
  return _legacyLightTextures.get(lightIndex) || _fallbackRadialTex;
}

class LightPoints {
  constructor() {
    /** @type {Map<string, { x:number, y:number, z:number, radius:number, color:number, attachedSerial?:number, lightIndex?:number, screenOffsetY?:number, flicker?:number, pulse?:number, pulseSpeed?:number, phase?:number }>} */
    this._sources = new Map();
    this._nextId = 1;
    /** Container with `blendMode='add'` that holds one Sprite per
     *  visible light source. ClassicUO renders the same way (sprite
     *  per light, additive blend into the LRT — `GameScene.cs:1095`). */
    this._layer = null;
    /** Pool of reusable Sprites — grown lazily, hidden when no light
     *  occupies that slot this frame. Avoids GC churn on every tick. */
    this._spritePool = [];
    this._visibleSlots = 0;
    this._parent = null;
    this._equipmentLightIds = new Map();
    this._equipmentLiveMarks = new Map();
    this._equipmentSpecCache = new WeakMap();
    this._sourceSectors = new Map();
    this._sourceSectorById = new Map();
    this._attachedSourceIds = new Set();
    // Resident street lamps must not blink out at the old 14-tile
    // profile limit when zooming out or panning across town.
    this._streetLampSlots = new Set();
    this._candidateSources = [];
    this._candidateSourceSlots = [];
    this._apertures = [];
    this._apertureRevision = 0;
    this._apertureSignature = '';
    this._sourceSlots = new Map();
    this._sourceSlotIds = [];
    this._sourceSprites = [];
    this.forgePower = new Map();
    this._freeSourceSlots = [];
    this._sourceCapacity = 0;
    this._sourceX = new Float32Array(0);
    this._sourceY = new Float32Array(0);
    this._sourceZ = new Float32Array(0);
    this._sourceRadius = new Float32Array(0);
    this._sourceFlicker = new Float32Array(0);
    this._sourcePulse = new Float32Array(0);
    this._sourcePulseSpeed = new Float32Array(0);
    this._sourcePhase = new Float32Array(0);
    this._sourceColor = new Uint32Array(0);
    this._sourceAttachedSerial = new Uint32Array(0);
    this._sourceLightIndex = new Uint32Array(0);
    this._sourceScreenOffsetY = new Float32Array(0);
    this._equipmentScanId = 0;
    this._lastEquipmentScanAt = -Infinity;
    this._syncProfileFlags();
    this.equipmentLightStats = {
      scans: 0, cacheHits: 0, cacheMisses: 0,
    };
    this.lightFrameStats = {
      ticks: 0,
      candidates: 0,
      visible: 0,
      apertures: 0,
      blocked: 0,
      lastMs: 0,
      maxMs: 0,
      occlusionCalls: 0,
      occlusionHits: 0,
      occlusionMisses: 0,
      occlusionCapacity: OCCLUSION_CACHE_INITIAL,
    };
  }

  _syncProfileFlags() {
    const maxVisible = Number(profile.get('graphics.lightMaxVisible'));
    const cullTiles = Number(profile.get('graphics.lightCullTiles'));
    const intensity = Number(profile.get('graphics.lightOverlay') ?? 0.5);
    this._intensity = Number.isFinite(intensity) ? Math.max(0, Math.min(1, intensity)) : 0.5;
    this._skipLighting = profile.get('debug.skipLighting') === true;
    this._useOcclusion = profile.get('light.shadows') !== false
      && profile.get('experimental.enableShadows') !== false
      && profile.get('graphics.shadowsEnabled') !== false;
    this._useColoredLights = profile.get('graphics.useColoredLights') !== false;
    this._noFlicker = profile.get('graphics.noFlicker') === true;
    this._maxVisible = Number.isFinite(maxVisible)
      ? Math.max(16, Math.min(512, maxVisible | 0))
      : LIGHT_MAX_VISIBLE;
    this._lightCullTiles = Number.isFinite(cullTiles)
      ? Math.max(6, Math.min(64, cullTiles | 0))
      : LIGHT_CULL_TILES;
  }

  _growSourceBuffers(minCapacity) {
    if (minCapacity <= this._sourceCapacity) return;
    let next = this._sourceCapacity || 16;
    while (next < minCapacity) next <<= 1;
    const grow = (current, Type) => {
      const out = new Type(next);
      if (current?.length) out.set(current);
      return out;
    };
    this._sourceX = grow(this._sourceX, Float32Array);
    this._sourceY = grow(this._sourceY, Float32Array);
    this._sourceZ = grow(this._sourceZ, Float32Array);
    this._sourceRadius = grow(this._sourceRadius, Float32Array);
    this._sourceFlicker = grow(this._sourceFlicker, Float32Array);
    this._sourcePulse = grow(this._sourcePulse, Float32Array);
    this._sourcePulseSpeed = grow(this._sourcePulseSpeed, Float32Array);
    this._sourcePhase = grow(this._sourcePhase, Float32Array);
    this._sourceColor = grow(this._sourceColor, Uint32Array);
    this._sourceAttachedSerial = grow(this._sourceAttachedSerial, Uint32Array);
    this._sourceLightIndex = grow(this._sourceLightIndex, Uint32Array);
    this._sourceScreenOffsetY = grow(this._sourceScreenOffsetY, Float32Array);
    this._sourceCapacity = next;
  }

  _allocateSourceSlot(id, src) {
    let slot = this._sourceSlots.get(id);
    if (slot !== undefined) return slot;
    slot = this._freeSourceSlots.length ? this._freeSourceSlots.pop() : this._sourceSlotIds.length;
    this._growSourceBuffers(slot + 1);
    this._sourceSlotIds[slot] = id;
    this._sourceSlots.set(id, slot);
    this._writeSourceSlot(slot, src);
    return slot;
  }

  _freeSourceSlot(id) {
    const slot = this._sourceSlots.get(id);
    if (slot === undefined) return;
    this._sourceSlots.delete(id);
    this._sourceSlotIds[slot] = null;
    this._sourceSprites[slot] = null;
    this._sourceX[slot] = 0;
    this._sourceY[slot] = 0;
    this._sourceZ[slot] = 0;
    this._sourceRadius[slot] = 0;
    this._sourceFlicker[slot] = 0;
    this._sourcePulse[slot] = 0;
    this._sourcePulseSpeed[slot] = 0;
    this._sourcePhase[slot] = 0;
    this._sourceColor[slot] = 0;
    this._sourceAttachedSerial[slot] = 0;
    this._sourceLightIndex[slot] = 0;
    this._sourceScreenOffsetY[slot] = 0;
    this._freeSourceSlots.push(slot);
  }

  _writeSourceSlot(slot, src) {
    if (slot === undefined || !src) return;
    this._growSourceBuffers(slot + 1);
    this._sourceX[slot] = Number(src.x) || 0;
    this._sourceY[slot] = Number(src.y) || 0;
    this._sourceZ[slot] = Number(src.z) || 0;
    this._sourceRadius[slot] = Number(src.radius) || 0;
    this._sourceFlicker[slot] = Number(src.flicker) || 0;
    this._sourcePulse[slot] = Number(src.pulse) || 0;
    this._sourcePulseSpeed[slot] = Number(src.pulseSpeed) || 0;
    this._sourcePhase[slot] = Number(src.phase) || 0;
    this._sourceColor[slot] = (src.color ?? LIGHT_DEFAULT_TINT) >>> 0;
    this._sourceAttachedSerial[slot] = src.attachedSerial ? (src.attachedSerial >>> 0) : 0;
    this._sourceLightIndex[slot] = src.lightIndex ? (src.lightIndex >>> 0) : 0;
    this._sourceScreenOffsetY[slot] = Number(src.screenOffsetY) || 0;
    this._sourceSprites[slot] = src.sprite;
  }

  _sourceBySlot(slot) {
    const id = this._sourceSlotIds[slot];
    return id == null ? null : this._sources.get(id);
  }

  _hideAll() {
    for (let i = 0; i < this._visibleSlots; i++) {
      const spr = this._spritePool[i];
      if (spr?.visible) spr.visible = false;
    }
    this._visibleSlots = 0;
  }

  _sourceSectorKey(x, y) {
    const sx = (x | 0) >> LIGHT_SECTOR_SHIFT;
    const sy = (y | 0) >> LIGHT_SECTOR_SHIFT;
    return ((sy & 0xffff) * 0x10000) + (sx & 0xffff);
  }

  _attachedMobile(serial) {
    const s = serial >>> 0;
    if (!s) return null;
    return world.mobiles.get(s) || (((world.player?.serial >>> 0) === s) ? world.player : null);
  }

  _indexSource(id, src) {
    if (!id || !src) return;
    if (src.attachedSerial) {
      this._attachedSourceIds.add(id);
      return;
    }
    if (STREET_LAMPS.has(src.fixtureId)) {
      this._streetLampSlots.add(this._sourceSlots.get(id));
      return;
    }
    const key = this._sourceSectorKey(src.x, src.y);
    let set = this._sourceSectors.get(key);
    if (!set) { set = new Set(); this._sourceSectors.set(key, set); }
    set.add(id);
    this._sourceSectorById.set(id, key);
  }

  _unindexSource(id) {
    if (!id) return;
    this._attachedSourceIds.delete(id);
    this._streetLampSlots.delete(this._sourceSlots.get(id));
    const key = this._sourceSectorById.get(id);
    if (key === undefined) return;
    const set = this._sourceSectors.get(key);
    if (set) {
      set.delete(id);
      if (set.size === 0) this._sourceSectors.delete(key);
    }
    this._sourceSectorById.delete(id);
  }

  _collectCandidateSourceSlots(px, py, radius, daylight = false) {
    const out = this._candidateSourceSlots;
    out.length = 0;
    // Rank street lights before dense fields, windows and lava. When a
    // lamp row alone exceeds the budget, prefer those nearest the camera
    // (including a manual pan), independent of chunk loading order.
    for (const slot of this._streetLampSlots) out.push(slot);
    if (out.length > Math.min(this._maxVisible, LIGHT_MAX_APERTURES)) {
      const distance = slot => {
        const x = this._sourceX[slot], y = this._sourceY[slot];
        const dx = worldToScreenX(x, y) - camera.cx;
        const dy = worldToScreenY(x, y, this._sourceZ[slot]) - camera.cy;
        return dx * dx + dy * dy;
      };
      out.sort((a, b) => distance(a) - distance(b));
    }
    if (daylight) return out;
    // Reserve room in the bounded aperture pass for mobiles, including
    // NPCs, before filling it with potentially hundreds of lava tiles.
    for (const id of this._attachedSourceIds) {
      const slot = this._sourceSlots.get(id);
      if (slot === undefined) continue;
      const m = this._attachedMobile(this._sourceAttachedSerial[slot]);
      if (m && (Math.abs(m.x - px) > radius || Math.abs(m.y - py) > radius)) continue;
      if (m && m === world.player) out.unshift(slot);
      else out.push(slot);
    }
    const sxLo = ((px - radius) | 0) >> LIGHT_SECTOR_SHIFT;
    const sxHi = ((px + radius) | 0) >> LIGHT_SECTOR_SHIFT;
    const syLo = ((py - radius) | 0) >> LIGHT_SECTOR_SHIFT;
    const syHi = ((py + radius) | 0) >> LIGHT_SECTOR_SHIFT;
    for (let sy = syLo; sy <= syHi; sy++) {
      for (let sx = sxLo; sx <= sxHi; sx++) {
        const set = this._sourceSectors.get(((sy & 0xffff) * 0x10000) + (sx & 0xffff));
        if (!set) continue;
        for (const id of set) {
          const slot = this._sourceSlots.get(id);
          if (slot !== undefined) out.push(slot);
        }
      }
    }
    return out;
  }

  _collectCandidateSources(px, py, radius) {
    const slots = this._collectCandidateSourceSlots(px, py, radius);
    const out = this._candidateSources;
    out.length = 0;
    for (let i = 0; i < slots.length; i++) {
      const src = this._sourceBySlot(slots[i]);
      if (src) out.push(src);
    }
    return out;
  }

  /** Mount the lights container under a Pixi parent (typically the
   *  `worldOverlay` layer so the additive sprites composite ON TOP of
   *  the night dim rect). */
  install(parent) {
    if (this._layer) this.destroy();
    this._syncProfileFlags();
    this._profileSub = bus.on('profile:changed', ({ path } = {}) => {
      if (!path || path.startsWith('graphics.')
          || path.startsWith('light.')
          || path.startsWith('experimental.')
          || path.startsWith('debug.')) {
        this._syncProfileFlags();
      }
    });
    this._profileResetSub = bus.on('profile:reset', () => this._syncProfileFlags());
    this._profileBoundSub = bus.on('profile:bound', () => this._syncProfileFlags());
    this._parent = parent;
    this._layer = new Container();
    this._layer.blendMode = 'add';
    parent.sortableChildren = true;
    this._layer.zIndex = 2;
    // Mounted on `worldOverlay` (the same screen-space layer as the
    // night dim rect). The sprite coords are computed in iso world-
    // pixel space by `worldToScreen()`, so we apply the camera
    // transform manually inside `tick()`. Mounting here puts the
    // additive composite AFTER the dim rect in the GPU pipeline so
    // brightening overcomes the night alpha instead of being
    // attenuated by it.
    parent.addChild(this._layer);
    // Clip mask — the dim rect on LightOverlay is sized to the
    // game-viewport rect (camera.viewX..viewW × viewY..viewH), but
    // a light Sprite placed near the player can overflow that rect
    // and bleed into the chrome / sidebar UI. Pixi v8 supports a Graphics
    // mask on a Container — we resize it every tick to track
    // `camera.viewX/viewW/...`. Mounted as a child so transforms
    // sync with the layer's parent space.
    this._clipMask = new Graphics();
    this._maskW = -1;
    // Explicitly opt out of pointer events on the mask + layer so
    // nothing in the lights pipeline absorbs clicks that should
    // reach gump controls / chat input underneath.
    this._clipMask.eventMode = 'none';
    this._layer.eventMode = 'none';
    this._layer.addChild(this._clipMask);
    this._layer.mask = this._clipMask;
    // Build the fallback texture now (synchronous, cheap) so the
    // first tick has something to draw even if lights.json is still
    // resolving for the per-emitter shapes.
    _buildFallbackRadialTexture();
    // ClassicUO parity — personal light (0x4E PersonalLight) renders
    // as a localized additive disc anchored to the player tile, NOT
    // as a uniform reduction of the overall darkness rect (which is
    // what `light-overlay.js` used to do, washing the entire viewport
    // when a torch was lit). Manage a single attached source keyed
    // off `_personalLightId`; sync its radius to the latest 0x4E
    // level whenever the packet arrives.
    this._personalLightId = null;
    // Buffer the latest personal level if the packet arrives before
    // `world.player` binds (login race) — apply it on world:login-complete.
    this._pendingPersonalLevel = null;
    if (world.player?.personalLightLevel > 0) this._syncPersonalLight(world.player.personalLightLevel);
    this._equipmentSub = bus.on('mobile:equip', ({ layer } = {}) => {
      if (HELD_LIGHT_LAYERS.includes(layer)) this._lastEquipmentScanAt = -Infinity;
    });
    this._personalSub = bus.on('atmosphere:personal-light', ({ serial, level }) => {
      if (!world.player) {
        this._pendingPersonalLevel = { serial, level: level | 0 };
        return;
      }
      if (serial !== world.player.serial) return;
      this._syncPersonalLight(level | 0);
    });
    this._loginSub = bus.on('world:login-complete', () => {
      const pending = this._pendingPersonalLevel;
      if (pending && pending.serial === world.player?.serial) this._syncPersonalLight(pending.level);
      this._pendingPersonalLevel = null;
    });
  }

  /** Map a 0x4E personal light level (0..30, higher = brighter in
   *  the OSI/CUO convention) to a tile-radius for the additive disc.
   *  ServUO `BaseLight.Light` ships values around 8-11 for hand-held
   *  lights, 25 for Night Sight. CUO renders these as roughly 5-12
   *  tile radii. We clamp generously so even max-bright doesn't
   *  light up the entire viewport. */
  _syncPersonalLight(level) {
    this._lastEquipmentScanAt = -Infinity;
    if (level <= 0) {
      if (this._personalLightId) {
        this._unindexSource(this._personalLightId);
        this._sources.delete(this._personalLightId);
        this._freeSourceSlot(this._personalLightId);
        this._personalLightId = null;
      }
      return;
    }
    // 0..30 → ~3..9 tile radius. Torch (9) → ~5 tiles, lantern (11)
    // → ~5.6 tiles, night sight (25) → ~8.5 tiles. Tuned so a torch
    // in hand carves a small clearing around the player without
    // illuminating off-screen lamps.
    const radius = Math.max(2, Math.min(9, 2 + level * 0.28));
    if (!this._personalLightId) {
      const player = world.player;
      this._personalLightId = `lp_personal`;
      const src = {
        x: player?.x ?? 0, y: player?.y ?? 0, z: player?.z ?? 0,
        radius, color: 0xffe0a0,
        attachedSerial: player?.serial ?? 0,
      };
      this._sources.set(this._personalLightId, src);
      this._allocateSourceSlot(this._personalLightId, src);
      this._indexSource(this._personalLightId, src);
    } else {
      const src = this._sources.get(this._personalLightId);
      if (src) {
        src.radius = radius;
        const slot = this._sourceSlots.get(this._personalLightId);
        if (slot !== undefined) this._writeSourceSlot(slot, src);
      }
    }
  }

  destroy() {
    this._personalSub?.(); this._personalSub = null;
    this._equipmentSub?.(); this._equipmentSub = null;
    this._loginSub?.();    this._loginSub    = null;
    this._profileSub?.(); this._profileSub = null;
    this._profileResetSub?.(); this._profileResetSub = null;
    this._profileBoundSub?.(); this._profileBoundSub = null;
    if (this._layer) {
      try { this._layer.destroy({ children: true }); } catch { /* ignore */ }
      this._layer = null;
    }
    this._spritePool.length = 0;
    this._parent = this._clipMask = this._personalLightId = null;
    this._lastEquipmentScanAt = -Infinity;
    this._apertures.length = 0;
    this._commitApertures();
    this._visibleSlots = 0;
    this._equipmentLightIds.clear();
    this._equipmentLiveMarks.clear();
    this._equipmentSpecCache = new WeakMap();
    this._sourceSectors.clear();
    this._sourceSectorById.clear();
    this._attachedSourceIds.clear();
    this._streetLampSlots.clear();
    this._candidateSources.length = 0;
    this._candidateSourceSlots.length = 0;
    this._sourceSlots.clear();
    this._sourceSlotIds.length = 0;
    this._sourceSprites.length = 0;
    this.forgePower.clear();
    this._freeSourceSlots.length = 0;
    this._sources.clear();
  }

  /**
   * Register a static light source (torch on the wall, fire pit). Returns
   * a token used to remove the source later. `lightIndex` (when supplied
   * by `staticLightSpec`) is the canonical CUO `light.mul` shape — used
   * to pick the matching emission texture in `tick()`. Sources with no
   * lightIndex fall back to the radial-gradient texture so the disc
   * still has smooth falloff (NOT bullseye rings).
   */
  add({ x, y, z = 0, radius = 4, color = 0xffd070, attachedSerial, lightIndex = 0,
        screenOffsetY = 0, flicker = 0, pulse = 0, pulseSpeed = 0, sprite = null, fixtureId = 0 }) {
    const n = this._nextId++;
    const id = n;
    const src = {
      x, y, z, radius, color, attachedSerial, lightIndex, screenOffsetY,
      flicker, pulse, pulseSpeed, sprite, fixtureId,
      phase: (n * 2.399963229728653) % (Math.PI * 2),
    };
    this._sources.set(id, src);
    this._allocateSourceSlot(id, src);
    this._indexSource(id, src);
    return id;
  }

  /** Update a previously added source's position / parameters in-place. */
  update(id, patch) {
    const src = this._sources.get(id);
    if (!src) return;
    const attachmentChanges = Object.prototype.hasOwnProperty.call(patch, 'attachedSerial')
      && patch.attachedSerial !== src.attachedSerial;
    // Projectiles move every frame but seldom cross a sector boundary.
    // Attached lights and street lamps use separate indexes.
    const sector = patch.x != null || patch.y != null ? this._sourceSectorById.get(id) : undefined;
    const needsReindex = attachmentChanges || (sector !== undefined
      && this._sourceSectorKey(patch.x ?? src.x, patch.y ?? src.y) !== sector);
    if (needsReindex) this._unindexSource(id);
    if (patch.x != null) src.x = patch.x;
    if (patch.y != null) src.y = patch.y;
    if (patch.z != null) src.z = patch.z;
    if (patch.radius != null) src.radius = patch.radius;
    if (patch.color != null) src.color = patch.color;
    if (Object.prototype.hasOwnProperty.call(patch, 'attachedSerial')) {
      src.attachedSerial = patch.attachedSerial ? (patch.attachedSerial >>> 0) : undefined;
    }
    if (patch.lightIndex != null) src.lightIndex = patch.lightIndex;
    if (patch.screenOffsetY != null) src.screenOffsetY = patch.screenOffsetY;
    if (patch.flicker != null) src.flicker = patch.flicker;
    if (patch.pulse != null) src.pulse = patch.pulse;
    if (patch.pulseSpeed != null) src.pulseSpeed = patch.pulseSpeed;
    if (needsReindex) this._indexSource(id, src);
    const slot = this._sourceSlots.get(id);
    if (slot !== undefined) this._writeSourceSlot(slot, src);
  }

  remove(id) {
    this.forgePower.delete(id);
    this._unindexSource(id);
    this._sources.delete(id);
    this._freeSourceSlot(id);
  }

  size() { return this._sources.size; }

  // Read only. These survived the same roof, floor, wall and hidden-mobile
  // checks as the light sprites, so secondary passes cannot reveal a lamp.
  get visibleLights() { return this._apertures; }

  /** Current frame's screen-space light cut-outs for LightOverlay. */
  visibleApertures() {
    return {
      revision: this._apertureRevision,
      items: this._apertures,
      count: this._apertures.length,
    };
  }

  _commitApertures() {
    let signature = `${this._apertures.length}|`;
    for (let i = 0; i < this._apertures.length; i++) {
      const a = this._apertures[i];
      signature += `${Math.round(a.x)},${Math.round(a.y)},${Math.round(a.radius)},${Math.round(a.strength * 20)};`;
    }
    if (signature !== this._apertureSignature) {
      this._apertureSignature = signature;
      this._apertureRevision++;
    }
  }

  /** Per-frame draw — one Sprite per visible light, additive blend, native
   *  `light.mul` falloff shape (greyscale alpha-tint). Mirrors ClassicUO
   *  `GameScene.PrepareLightsRendering` line 1058+ as closely as Pixi v8
   *  + WebGL2 allow: same per-emitter `light.Texture`, same additive
   *  pass, same per-emitter hue tint. CUO composites the result via a
   *  multiply-blend against the world; we composite via additive on top
   *  of the existing dim rect (worldOverlay layering) — perceptually
   *  the same effect at our scale, simpler shader pipeline. */
  tick(now = performance.now(), level = world.lightLevel) {
    if (!this._layer) return;
    const tickStart = performance.now();
    const apertures = this._apertures;
    apertures.length = 0;
    if (this._skipLighting || this._intensity === 0) {
      this._hideAll();
      this._commitApertures();
      this._recordFrameStats(tickStart, 0, 0);
      return;
    }
    const darknessFactor = Math.max(0, Math.min(1, (level - 3) / 8));
    // At twilight an entire street of overlapping lamps should not be
    // brighter than noon. Let their pools grow until full night.
    const streetFactor = Math.max(0, Math.min(1, (level - 3) / 18));
    const daylight = darknessFactor <= 0;
    const player = world.player;
    if ((daylight && !this._streetLampSlots.size) || !player) {
      this._hideAll();
      this._commitApertures();
      this._recordFrameStats(tickStart, 0, 0);
      return;
    }
    if (!daylight) this._syncEquipmentLights(now);
    _beginOcclusionFrame(player.x | 0, player.y | 0, player.z | 0);
    // Disabling the optional wall-shadow pass must not expose the
    // contents of a covered building on top of its roof.
    const useOcclusion = this._useOcclusion;
    const useColoredLights = this._useColoredLights;

    // Manual camera transform — `_layer` lives on the untransformed
    // `worldOverlay`. Mirrors camera.js:197-209.
    const zoom = camera?.zoom ?? 1;
    const cx = camera?.cx ?? 0;
    const cy = camera?.cy ?? 0;
    const ox = camera ? camera.viewX + camera.viewW / 2 - cx * zoom : 0;
    const oy = camera ? camera.viewY + camera.viewH / 2 - cy * zoom : 0;
    // Resize clip mask to the current viewport so additive sprites
    // never bleed onto the chrome / sidebar. Cheap (one rect refresh
    // per frame; Pixi caches the geometry until invalidated).
    if (this._clipMask && camera) {
      const vx = camera.viewX | 0, vy = camera.viewY | 0;
      const vw = Math.max(1, camera.viewW | 0);
      const vh = Math.max(1, camera.viewH | 0);
      if (this._maskX !== vx || this._maskY !== vy
          || this._maskW !== vw || this._maskH !== vh) {
        this._clipMask.clear();
        this._clipMask.rect(vx, vy, vw, vh).fill({ color: 0xffffff });
        this._maskX = vx; this._maskY = vy;
        this._maskW = vw; this._maskH = vh;
      }
    }

    let slot = 0;
    let apertureCount = 0;
    let blockedByOcclusion = 0;
    const playerX = player.x | 0;
    const playerY = player.y | 0;
    const cullTiles = this._lightCullTiles || LIGHT_CULL_TILES;
    const maxVisible = this._maxVisible || LIGHT_MAX_VISIBLE;
    const candidateSlots = this._collectCandidateSourceSlots(playerX, playerY, cullTiles, daylight);
    const candidateCount = candidateSlots.length;
    const protectExposure = profile.get('video.enhanced2D') === true && !daylight;
    const flames = protectExposure && !this._noFlicker && flashAllowed() && atmosphere().surfaces > 0;
    const probe = this.inspectedTile;
    if (probe) probe.result = 'no-source';
    for (let i = 0; i < candidateSlots.length; i++) {
      const sourceSlot = candidateSlots[i] | 0;
      const fixture = this._sourceSprites[sourceSlot];
      const watch = probe && probe.x === this._sourceX[sourceSlot] && probe.y === this._sourceY[sourceSlot]
        && probe.z === this._sourceZ[sourceSlot];
      if (watch) probe.result = 'culled';
      if (fixture && (!fixture.parent || !fixture.visible || fixture.renderable === false || fixture.destroyed)) continue;
      const streetLamp = this._streetLampSlots.has(sourceSlot);
      let x = this._sourceX[sourceSlot];
      let y = this._sourceY[sourceSlot];
      let z = this._sourceZ[sourceSlot];
      const heat = this.forgePower.size ? this.forgePower.get(this._sourceSlotIds[sourceSlot]) ?? 1 : 1;
      if (heat <= 0) continue;
      const radius = this._sourceRadius[sourceSlot] * Math.sqrt(heat);
      const color = this._sourceColor[sourceSlot] >>> 0;
      const attachedSerial = this._sourceAttachedSerial[sourceSlot] >>> 0;
      const lightIndex = this._sourceLightIndex[sourceSlot] >>> 0;
      const flicker = this._sourceFlicker[sourceSlot];
      const pulse = this._sourcePulse[sourceSlot];
      const pulseSpeed = this._sourcePulseSpeed[sourceSlot];
      const phase = this._sourcePhase[sourceSlot];
      // Read mobile lerp offsets for smooth follow. `m.offsetX/Y/Z` are
      // sub-tile residuals from `beginMoveStep` — adding them to the
      // world-screen position makes the light glide with the avatar
      // through the 200-400 ms walk lerp instead of jumping tile-to-tile.
      // Used purely as a screen-
      // pixel patch added below; the tile coords stay as-is so the
      // tile-distance cull from the player's tile still works.
      let lerpOffX = 0, lerpOffY = 0;
      if (attachedSerial) {
        const m = this._attachedMobile(attachedSerial);
        if (!m || m.isDead || m.dead || m.ghost || (m !== player && m.hidden)) continue;
        if (m !== player && (m.map ?? 1) !== (player.map ?? world.mapId ?? 1)) continue;
        if (this._equipmentLightIds.get(attachedSerial) === this._sourceSlotIds[sourceSlot]
            && !this._mobileEquipmentLightSpecCached(m)) continue;
        x = m.x; y = m.y; z = m.z;
        lerpOffX = m.offsetX | 0;
        lerpOffY = m.offsetY | 0;
      }
      // Cull by tile distance to player.
      if (!streetLamp && (Math.abs(x - playerX) > cullTiles || Math.abs(y - playerY) > cullTiles)) continue;
      // Vertical (z) cull — a light source on a different floor /
      // building interior shouldn't leak to the player outside. UO Z
      // units are ½-foot increments and a typical floor-to-ceiling
      // is 20 Z (the Britain bank floor sits at z=20). Player standing
      // outside at z=0 can't see a torch on the bank's first-floor
      // tile (z=20) until they step inside the bank's entrance, which
      // brings them up to the same z. Skip personal light
      // (always rendered at the player) — only world-static / attached
      // mobile lights are gated.
      const playerZ = player.z | 0;
      const isPersonalAttached = !!attachedSerial && attachedSerial === (player.serial >>> 0);
      if (!isPersonalAttached && Math.abs((z | 0) - playerZ) > 10) continue;
      if (slot >= maxVisible && !isPersonalAttached) {
        if (watch) probe.result = 'budget';
        continue;
      }

      // Resolve the per-emitter texture. ClassicUO uses light.mul
      // entry indexed by `lightIndex` from tiledata (`AddLight` line
      // 466); we fall back to the smooth radial gradient when the
      // emitter has no .mul shape mapped (personal light from 0x4E,
      // curated entries without an index hint).
      const tex = pointLightTexture(lightIndex, isPersonalAttached);
      if (!tex) continue;
      const shade = tex._uoOriginalAuxiliaryPolarity === 'shade';

      const spX = worldToScreenX(x, y);
      const spY = worldToScreenY(x, y, z);
      // Add lerp offsets (in iso world-pixel space already) so an
      // attached mobile's light glides through the walk animation
      // instead of snapping to the destination tile on each step.
      const sx = Math.round(ox + (spX + lerpOffX) * zoom);
      const sy = Math.round(oy + (spY + lerpOffY - 22 + this._sourceScreenOffsetY[sourceSlot]) * zoom);
      // Scale the native texture so it covers `radius` tiles
      // diametrically. `radius * TILE_PX * 2` is the disc's screen
      // diameter at zoom 1; dividing by the texture's native width
      // produces the per-axis scale factor. Camera zoom applied
      // separately since `_layer` is untransformed.
      const targetDiameter = radius * TILE_PX * 2 * zoom;
      // Glass is 84–87 px above the foot of the pole. Keep its warm
      // highlight at the bulb, but centre the soft night opening between
      // the glass and the pavement, even at the edge of the viewport.
      const poolY = streetLamp ? sy + Math.round((44 - this._sourceScreenOffsetY[sourceSlot]) * .5 * zoom) : sy;
      const baseRadiusPx = Math.max(8, targetDiameter * 0.55);
      if (camera && (
        sx + baseRadiusPx < camera.viewX - 4
        || sx - baseRadiusPx > camera.viewX + camera.viewW + 4
        || poolY + baseRadiusPx < camera.viewY - 4
        || sy - baseRadiusPx > camera.viewY + camera.viewH + 4
      )) continue;
      // Suppress both the additive sprite and the hole in the night
      // overlay. The latter alone can light up a roof at full darkness.
      // The avatar is not the camera. A distant house between an outdoor
      // lamp and the player cannot extinguish its local pool on the other
      // side of town. Keep the roof test unconditional and wall shadows
      // within the light's physical reach (a tile diagonal is 22√2 px).
      const inReach = !streetLamp || world.playerIndoors
        || 2 * ((x - playerX) ** 2 + (y - playerY) ** 2) <= radius ** 2;
      const covered = _blockedAt(x, y, z, true);
      if (covered
          || (inReach && useOcclusion && !isPersonalAttached && !_rayOcclusion(x, y, playerX, playerY, z, playerZ))) {
        if (watch) probe.result = covered ? 'roof' : 'wall';
        blockedByOcclusion++;
        continue;
      }
      let scale = targetDiameter / Math.max(8, tex.width);
      let alpha = Math.min(1, heat);
      const flame = flames && flicker > 0 ? flameDrift(now, phase, flicker) : 0;
      if (flicker > 0 && !this._noFlicker && !protectExposure) {
        const f = Math.sin(now * 0.011 + phase)
                + 0.45 * Math.sin(now * 0.027 + phase * 1.7);
        const wobble = f * flicker;
        scale *= 1 + wobble;
        alpha *= Math.max(0.72, Math.min(1.16, 1 + wobble * 1.4));
      }
      if (pulse > 0) {
        const speed = pulseSpeed || 0.003;
        const p = 0.5 + 0.5 * Math.sin(now * speed + phase);
        scale *= 1 + pulse * p;
        alpha *= 0.82 + 0.24 * p;
      }
      alpha = Math.max(0, Math.min(1, alpha * (streetLamp ? streetFactor : darknessFactor)));

      if(protectExposure && !shade && !isPersonalAttached && apertureCount) {
        // Compress additive bloom only where several bright pools coincide.
        let overlap=0;
        for(let j=apertureCount-1;j>=Math.max(0,apertureCount-8);j--){
          const a=apertures[j];
          if(Math.abs(a.tileZ-z)>7)continue;
          const d2=(a.tileX-x)**2+(a.tileY-y)**2;
          if(d2<10)overlap+=a.strength*(1-d2*.1);
        }
        alpha/=1+.32*Math.min(3,overlap);
      }
      if (!daylight && !shade && (apertureCount < LIGHT_MAX_APERTURES || isPersonalAttached)) {
        const aperture = {
          x: sx,
          y: poolY,
          tileX: x, tileY: y, tileZ: z,
          streetLamp,
          flame,
          color: useColoredLights ? color : LIGHT_DEFAULT_TINT,
          attachedSerial,
          groundX: spX + lerpOffX, groundY: spY + lerpOffY,
          elevation: 22 - this._sourceScreenOffsetY[sourceSlot],
          radius: Math.max(8, Math.max(tex.width, tex.height) * scale * 0.5),
          strength: alpha * Math.min(1, this._intensity * 2),
        };
        if (apertureCount < LIGHT_MAX_APERTURES) {
          apertures.push(aperture);
          apertureCount++;
        } else {
          // Keep the player's light even in an unusually dense crowd.
          apertures[LIGHT_MAX_APERTURES - 1] = aperture;
        }
      }

      // Daylight retains a small glass halo, without a night aperture or
      // secondary surface shadows until darkness actually arrives.
      scale *= 1 + flame * .46;
      alpha *= 1 + flame * 1.6;
      if (streetLamp) scale *= 0.26 + 0.74 * streetFactor;
      let spr = this._spritePool[slot];
      if (!spr) {
        spr = new Sprite(tex);
        spr.anchor.set(0.5);
        spr.eventMode = 'none';
        this._layer.addChild(spr);
        this._spritePool.push(spr);
      } else if (spr.texture !== tex) {
        spr.texture = tex;
      }
      const blendMode = shade ? 'normal' : 'add';
      if (spr.blendMode !== blendMode) spr.blendMode = blendMode;
      if (!spr.visible) spr.visible = true;
      if (spr.x !== sx) spr.x = sx;
      if (spr.y !== sy) spr.y = sy;
      if (spr._uoLightScale !== scale) {
        spr.scale.set(scale, scale);
        spr._uoLightScale = scale;
      }
      // CUO tints the grayscale .mul pixels with the emitter's hue
      // (Game/Renderer:hued shader, GameScene.cs:1117). Pixi v8 `tint`
      // multiplies RGB channels of the texture — for a pure-greyscale
      // texture this is identical to the CUO formula.
      const tint = shade ? 0x000000 : useColoredLights ? color : LIGHT_DEFAULT_TINT;
      if (spr.tint !== tint) spr.tint = tint;
      // The soft aperture already reveals the underlying sprite at up to
      // 88% daylight. Keep the warm tint below clipping on skin and cloth.
      const spriteAlpha = this._intensity * (streetLamp ? 0.27 + 0.17 * alpha
        : alpha * (shade ? 0.92 : isPersonalAttached ? 0.28 : 0.36));
      if (spr.alpha !== spriteAlpha) spr.alpha = spriteAlpha;
      if (watch) probe.result = daylight ? 'glass' : apertureCount >= LIGHT_MAX_APERTURES ? 'budget' : 'lit';
      slot++;
    }
    candidateSlots.length = 0;
    // Hide pooled sprites that weren't claimed this frame.
    for (let i = slot; i < this._visibleSlots; i++) {
      const spr = this._spritePool[i];
      if (spr?.visible) spr.visible = false;
    }
    this._visibleSlots = slot;
    this._commitApertures();
    this._recordFrameStats(tickStart, candidateCount, slot, apertureCount, blockedByOcclusion);
  }

  _recordFrameStats(tickStart, candidates, visible, apertures = 0, blocked = 0) {
    const stats = this.lightFrameStats;
    stats.ticks++;
    stats.candidates = candidates | 0;
    stats.visible = visible | 0;
    stats.apertures = apertures | 0;
    stats.blocked = blocked | 0;
    const ms = Math.max(0, performance.now() - tickStart);
    stats.lastMs = ms;
    if (ms > stats.maxMs) stats.maxMs = ms;
    stats.occlusionCalls = _occlusionFrameCalls | 0;
    stats.occlusionHits = _occlusionFrameHits | 0;
    stats.occlusionMisses = _occlusionFrameMisses | 0;
    stats.occlusionCapacity = _occlusionCacheKeys.length | 0;
  }

  _syncEquipmentLights(now) {
    if (now - this._lastEquipmentScanAt < 250) return;
    this._lastEquipmentScanAt = now;
    const scanId = ((this._equipmentScanId + 1) >>> 0) || 1;
    this._equipmentScanId = scanId;
    this.equipmentLightStats.scans++;
    const player = world.player;
    const map = player?.map ?? world.mapId ?? 1;
    const visitMobile = (mob) => {
      if (!mob || mob.isDead || mob.dead || mob.ghost || (mob !== player && mob.hidden)) return;
      const serial = mob.serial >>> 0;
      const spec = this._mobileEquipmentLightSpecCached(mob);
      if (!spec) return;
      if (mob === world.player && this._personalLightId) return;
      this._equipmentLiveMarks.set(serial, scanId);
      let lightId = this._equipmentLightIds.get(serial);
      if (!lightId) {
        lightId = this.add({
          x: mob.x | 0, y: mob.y | 0, z: mob.z | 0,
          radius: spec.radius, color: spec.color,
          attachedSerial: serial,
          lightIndex: spec.lightIndex,
          flicker: spec.flicker,
          pulse: spec.pulse,
          pulseSpeed: spec.pulseSpeed,
        });
        this._equipmentLightIds.set(serial, lightId);
      } else {
        this.update(lightId, {
          radius: spec.radius,
          color: spec.color,
          lightIndex: spec.lightIndex,
          attachedSerial: serial,
          flicker: spec.flicker,
          pulse: spec.pulse,
          pulseSpeed: spec.pulseSpeed,
        });
      }
    };
    if (player && typeof world.forEachMobileNear === 'function') {
      world.forEachMobileNear(player.x | 0, player.y | 0, map, this._lightCullTiles, false, visitMobile);
    } else {
      const mobiles = player && typeof world.mobilesNear === 'function'
        ? world.mobilesNear(player.x | 0, player.y | 0, map, this._lightCullTiles, false)
        : world.mobiles.values();
      for (const mob of mobiles) visitMobile(mob);
    }
    for (const [serial, lightId] of this._equipmentLightIds) {
      if (this._equipmentLiveMarks.get(serial) === scanId) continue;
      this.remove(lightId);
      this._equipmentLightIds.delete(serial);
      this._equipmentLiveMarks.delete(serial);
    }
  }

  _mobileEquipmentLightSpecCached(mob) {
    if (!mob?.equipment) return null;
    const eqA = mob.equipment.get?.(HELD_LIGHT_LAYERS[0]);
    const eqB = mob.equipment.get?.(HELD_LIGHT_LAYERS[1]);
    const aId = eqA?.itemId | 0;
    const aHue = eqA?.hue | 0;
    const bId = eqB?.itemId | 0;
    const bHue = eqB?.hue | 0;
    const cached = this._equipmentSpecCache.get(mob);
    if (cached
        && cached.aId === aId && cached.aHue === aHue
        && cached.bId === bId && cached.bHue === bHue) {
      this.equipmentLightStats.cacheHits++;
      return cached.spec;
    }
    const spec = mobileEquipmentLightSpec(mob);
    this._equipmentSpecCache.set(mob, { aId, aHue, bId, bHue, spec });
    this.equipmentLightStats.cacheMisses++;
    return spec;
  }
}

// Audit #46 P3 — light occlusion sampler. Walks a Bresenham-style line
// from (x0,y0) to (x1,y1) on the tile grid checking for tall surface
// statics that would block line-of-sight from the light source.
// Returns 1.0 = unblocked, 0.0 = blocked. Cached per-frame.
let _lightOcclusionFrame = 0;
let _occlusionTargetX = 0;
let _occlusionTargetY = 0;
let _occlusionTargetZ = 0;
let _occlusionCacheKeys = new Float64Array(OCCLUSION_CACHE_INITIAL);
let _occlusionCacheValues = new Float32Array(OCCLUSION_CACHE_INITIAL);
let _occlusionCacheGeneration = new Uint32Array(OCCLUSION_CACHE_INITIAL);
let _occlusionGeneration = 1;
let _occlusionCount = 0;
let _occlusionFrameCalls = 0;
let _occlusionFrameHits = 0;
let _occlusionFrameMisses = 0;
const _occlusionFallbackCache = new Map();

function _beginOcclusionFrame(targetX = 0, targetY = 0, targetZ = 0) {
  _lightOcclusionFrame = (_lightOcclusionFrame + 1) >>> 0;
  _occlusionGeneration = (_occlusionGeneration + 1) >>> 0;
  if (_occlusionGeneration === 0) {
    _occlusionCacheGeneration.fill(0);
    _occlusionGeneration = 1;
  }
  _occlusionCount = 0;
  _occlusionFrameCalls = 0;
  _occlusionFrameHits = 0;
  _occlusionFrameMisses = 0;
  _occlusionFallbackCache.clear();
  _occlusionTargetX = targetX | 0;
  _occlusionTargetY = targetY | 0;
  _occlusionTargetZ = targetZ | 0;
}

function _occlusionSourceKey(x, y, lightZ, playerZ) {
  // Exact numeric key for the common light->current-player path. Map
  // coords fit in 16 bits and z in 8 bits; the packed value stays under
  // JS's 53-bit integer precision ceiling. This avoids allocating a
  // string for every visible light on every frame.
  return ((x & 0xffff)
        + (y & 0xffff) * 0x10000
        + (((lightZ | 0) + 128) & 0xff) * 0x100000000
        + (((playerZ | 0) + 128) & 0xff) * 0x10000000000);
}

function _hashOcclusionKey(key) {
  let h = key | 0;
  h ^= (key / 0x100000000) | 0;
  h = Math.imul(h ^ (h >>> 16), 0x7feb352d);
  h = Math.imul(h ^ (h >>> 15), 0x846ca68b);
  return (h ^ (h >>> 16)) >>> 0;
}

function _growOcclusionCache() {
  const oldKeys = _occlusionCacheKeys;
  const oldValues = _occlusionCacheValues;
  const oldGeneration = _occlusionCacheGeneration;
  const oldGen = _occlusionGeneration;
  const nextCap = Math.min(4096, oldKeys.length << 1);
  if (nextCap <= oldKeys.length) return;
  _occlusionCacheKeys = new Float64Array(nextCap);
  _occlusionCacheValues = new Float32Array(nextCap);
  _occlusionCacheGeneration = new Uint32Array(nextCap);
  const oldCount = _occlusionCount;
  _occlusionCount = 0;
  for (let i = 0; i < oldKeys.length; i++) {
    if (oldGeneration[i] !== oldGen) continue;
    _setOcclusionCachedValue(oldKeys[i], oldValues[i]);
  }
  _occlusionCount = oldCount;
}

function _getOcclusionCachedValue(key) {
  const keys = _occlusionCacheKeys;
  const generation = _occlusionCacheGeneration;
  const mask = keys.length - 1;
  let idx = _hashOcclusionKey(key) & mask;
  for (let probe = 0; probe < keys.length; probe++) {
    if (generation[idx] !== _occlusionGeneration) return undefined;
    if (keys[idx] === key) return _occlusionCacheValues[idx];
    idx = (idx + 1) & mask;
  }
  return undefined;
}

function _setOcclusionCachedValue(key, value) {
  if ((_occlusionCount + 1) * 2 >= _occlusionCacheKeys.length) _growOcclusionCache();
  const keys = _occlusionCacheKeys;
  const generation = _occlusionCacheGeneration;
  const mask = keys.length - 1;
  let idx = _hashOcclusionKey(key) & mask;
  for (let probe = 0; probe < keys.length; probe++) {
    if (generation[idx] !== _occlusionGeneration) {
      generation[idx] = _occlusionGeneration;
      keys[idx] = key;
      _occlusionCacheValues[idx] = value;
      _occlusionCount++;
      return;
    }
    if (keys[idx] === key) {
      _occlusionCacheValues[idx] = value;
      return;
    }
    idx = (idx + 1) & mask;
  }
}

function _rayOcclusion(x0, y0, x1, y1, lightZ, playerZ) {
  // Per-frame cache key.
  _occlusionFrameCalls++;
  const targetMatches = (x1 | 0) === _occlusionTargetX
    && (y1 | 0) === _occlusionTargetY
    && (playerZ | 0) === _occlusionTargetZ;
  let key;
  let cached;
  if (targetMatches) {
    key = _occlusionSourceKey(x0, y0, lightZ, playerZ);
    cached = _getOcclusionCachedValue(key);
  } else {
    key = `${x0},${y0},${x1},${y1},${lightZ | 0},${playerZ | 0}`;
    cached = _occlusionFallbackCache.get(key);
  }
  if (cached !== undefined) {
    _occlusionFrameHits++;
    return cached;
  }
  _occlusionFrameMisses++;
  // Traverse between tile centres. Don't sample the source (wall sconce)
  // or receiver, or expand the ray by an entire tile on either side:
  // a lamp standing *beside* a house should still light the street.
  const dx = Math.abs((x1 | 0) - (x0 | 0));
  const dy = Math.abs((y1 | 0) - (y0 | 0));
  const stepX = Math.sign(x1 - x0), stepY = Math.sign(y1 - y0);
  let x = x0 | 0, y = y0 | 0;
  let ix = 0, iy = 0;
  let blocked = false;
  while (ix < dx || iy < dy) {
    const crossing = (2 * ix + 1) * dy - (2 * iy + 1) * dx;
    const t = crossing <= 0 ? (ix + 0.5) / dx : (iy + 0.5) / dy;
    const z = lightZ + (playerZ - lightZ) * t;
    // At an exact corner the diagonal is sealed only if both side
    // neighbours block it.
    if (crossing === 0 && _blockedAt(x + stepX, y, z) && _blockedAt(x, y + stepY, z)) {
      blocked = true;
      break;
    }
    if (crossing <= 0) { x += stepX; ix++; }
    if (crossing >= 0) { y += stepY; iy++; }
    if ((ix < dx || iy < dy) && _blockedAt(x, y, z)) { blocked = true; break; }
  }
  const scalar = blocked ? 0.0 : 1.0;
  if (targetMatches) _setOcclusionCachedValue(key, scalar);
  else _occlusionFallbackCache.set(key, scalar);
  return scalar;
}

export function sampleLightOcclusionForTests(x0, y0, x1, y1, lightZ = 0, playerZ = 0) {
  _beginOcclusionFrame(x1, y1, playerZ);
  const first = _rayOcclusion(x0, y0, x1, y1, lightZ, playerZ);
  const second = _rayOcclusion(x0, y0, x1, y1, lightZ, playerZ);
  return {
    first,
    second,
    calls: _occlusionFrameCalls,
    hits: _occlusionFrameHits,
    misses: _occlusionFrameMisses,
    capacity: _occlusionCacheKeys.length,
  };
}

function _blocksLight(entry, baseZ, overhead) {
  if (!entry || entry.isTransparent || entry.sprite?.visible === false || entry.sprite?.destroyed) return false;
  const z = entry.z | 0;
  // Match the roof cut. A hidden roof inside a building must never
  // extinguish lamps in the room. Keep raised floors and tables visible.
  if (overhead) return (entry.isRoof && z >= baseZ + 5) || (entry.isCeilingSurface && z >= baseZ + 15);
  if (entry.isRoof || entry.isCeilingSurface || entry.isOpenDoor) return false;
  // Tall trees, other lamp posts and furnishings are not room boundaries.
  if (!entry.isWall && !entry.isDoor && !(staticEntry(assets.tiledata, entry.id)?.flags & FLAG_DOOR)) return false;
  const height = entry.height || (entry.isWall ? 20 : 0);
  const rayZ = baseZ + 8;
  return height >= 8 && z <= rayZ && z + height >= rayZ;
}

function _blockedAt(x, y, baseZ, overhead = false) {
  const tr = globalThis.__tileRenderer;
  if (!tr) return false;
  const dynamic = tr.dynamicTallsAt?.(x, y);
  if (dynamic) for (const t of dynamic) {
    if (_blocksLight(t, baseZ, overhead)) return true;
  }
  const key = ((y >> 3) << 16) | ((x >> 3) & 0xffff);
  const vis = tr.visuals?.get(key);
  const statics = vis?.tallStaticsAt?.(x, y) ?? vis?._tallStatics;
  if (statics) for (const t of statics) {
    if (t.x === x && t.y === y && _blocksLight(t, baseZ, overhead)) return true;
  }
  return false;
}

export const lightPoints = new LightPoints();

// ---------------------------------------------------------------------------
// Fixed palettes for native animations and server-created effects.
// Keep unlit poses out of each bank, even without tiledata.
const STATIC_LIGHTS = new Map([
  [0x0E68, [4, 0xFFB060]], // glowing rune
  [0x0A28, [3, 0xFFE0A0]], // lit candle
  // Lamp posts. The mask is centred on the glass, 16 px from the
  // top of the 100 / 103 px native sprite. Odd IDs are the dark poses.
  [0x0B20, [5, 0xFFD080, 2, '', -40]],
  [0x0B22, [5, 0xFFD080, 2, '', -40]],
  [0x0B24, [5, 0xFFD080, 2, '', -43]],
  [0x0DE3, [6, 0xFFA040]], [0x0DE4, [6, 0xFFA040]], // campfire
  [0x0FB1, [4, 0xFF7030]], [0x197E, [4, 0xFF7030]], // forge
  // Braziers (functional.js declares them as light sources).
  [0x0E31, [5, 0xFFB060]], [0x0E32, [5, 0xFFB060]],
  [0x0E33, [5, 0xFFB060]],
  // Moongates / summoned gates — these are animated statics, but many
  // classic data sets do not tag them as LightSource. Give them a
  // coloured pulsing glow so public gates read like portals at night.
  [0x0F6C, [7, 0x70A4FF, 2, 'pulse']], // blue public moongate
  [0x0DDA, [7, 0xFF5868, 2, 'pulse']], // red public moongate
  [0x1FD4, [7, 0x7CA8FF, 2, 'pulse']], // Tokuno public moongate
  [0x1AF3, [7, 0x8CB4FF, 2, 'pulse']], // summon moongate
  [0x1FEB, [7, 0x8CB4FF, 2, 'pulse']], // summon moongate alt frame
]);

// Three native animation frames per lit fixture.
for (const base of [0x09FD, 0x0A02, 0x0A07, 0x0A0C, 0x0A0F, 0x0A12]) {
  for (let id = base; id < base + 3; id++) STATIC_LIGHTS.set(id, [4, 0xFFB060]);
}
for (const base of [0x0A15, 0x0A1A, 0x0A22, 0x0E2E]) {
  for (let id = base; id < base + 3; id++) STATIC_LIGHTS.set(id, [5, 0xFFD080]);
}
for (const base of [0x0B1A, 0x1854, 0x1858]) {
  for (let id = base; id < base + 3; id++) STATIC_LIGHTS.set(id, [3, 0xFFE0A0]);
}
for (let id = 0x0B1D; id <= 0x0B1F; id++) STATIC_LIGHTS.set(id, [4, 0xFFD080, 2, '', 12]);
for (let id = 0x0B26; id <= 0x0B28; id++) STATIC_LIGHTS.set(id, [5, 0xFFD080, 2, '', -36]);

// Lava tile graphics — broader radius, deeper red.
for (let id = 0x12EE; id <= 0x134B; id++) STATIC_LIGHTS.set(id, [3, 0xFF5020, 2, 'flicker']);
for (let id = 0x1A19; id <= 0x1A75; id++) STATIC_LIGHTS.set(id, [3, 0xFF5020, 2, 'flicker']);

// Spell fields are server-created statics on many shards. They are also
// animated, so a low-radius coloured glow makes the field readable in
// dark dungeons without lighting the whole screen.
for (let id = 0x398C; id <= 0x399A; id++) STATIC_LIGHTS.set(id, [3, 0xFF6038, 2, 'flicker']);
STATIC_LIGHTS.set(0x3E27, [3, 0xFF6038, 2, 'flicker']);
STATIC_LIGHTS.set(0x3E31, [3, 0xFF6038, 2, 'flicker']);
for (let id = 0x3946; id <= 0x395A; id++) STATIC_LIGHTS.set(id, [3, 0x70A0FF, 2, 'pulse']);
for (let id = 0x3914; id <= 0x3924; id++) STATIC_LIGHTS.set(id, [3, 0x62D870, 2, 'pulse']);

function _dynamicLightParams(mode) {
  switch (mode) {
    case 'pulse':   return { pulse: 0.10, pulseSpeed: 0.0032 };
    case 'flicker': return { flicker: 0.055 };
    default:        return { flicker: 0.035 };
  }
}

function _staticLightSpecFromEntry(entry, fallbackMode = '') {
  const mode = entry[3] || fallbackMode;
  return {
    radius: entry[0],
    color: entry[1],
    peak: 31,
    lightIndex: entry[2] ?? 2,
    screenOffsetY: entry[4] ?? 0,
    ..._dynamicLightParams(mode),
  };
}

let _tiledataLightMap = new Map();

async function loadOriginalPointLightTextures(manager) {
  const atlas = (await loadOriginalsAuxiliary(manager))?.lights;
  if (!atlas) return null;
  try {
    const texture = await Assets.load(atlas.file);
    if (texture.width !== atlas.w || texture.height !== atlas.h) return null;
    texture.source.scaleMode = 'linear';
    for (const [id, { x, y, w, h, polarity }] of Object.entries(atlas.cells)) {
      const frame = new Texture({ source: texture.source, frame: new Rectangle(x, y, w, h) });
      frame._uoOriginalAuxiliaryFile = atlas.file;
      frame._uoOriginalAuxiliaryLight = Number(id);
      frame._uoOriginalAuxiliaryPolarity = polarity;
      _originalLightTextures.set(Number(id), frame);
    }
    return atlas.cells;
  } catch { return null; }
}

export async function configurePointLightArt(tiledata, lights, manager) {
  _originalLightTextures.clear();
  _legacyLightTextures.clear();
  _legacyLightEntries = lights?.entries;
  _tiledataLightMap = new Map();
  const originals = await loadOriginalPointLightTextures(manager);
  if (!tiledata?.statics) return;
  const measuredByLightIndex = new Map();
  for (let id = 0; id < tiledata.statics.length; id++) {
    const entry = tiledata.statics[id];
    if (!entry || (entry.flags & FLAG_LIGHT_SRC) === 0) continue;
    // Non-wearable map lights encode their light.mul mask in the
    // layer byte. Equipped lights have an explicit index that wins.
    const index = (entry.lightIndex | 0) || (entry.layer | 0);
    if (!index) continue;
    const authored = originals?.[index];
    const legacy = _legacyLightEntries?.[index];
    const hasLegacyExtent = legacy?.w > 0 && legacy?.h > 0;
    if (!authored && !hasLegacyExtent) continue;
    let extent;
    if (!entry.lightIndex && hasLegacyExtent) {
      // The layer-based mask already carries its diameter in world
      // pixels. Defer decoding the pixels until a visible tile uses it.
      extent = { radius: Math.max(1, Math.min(20, Math.max(legacy.w, legacy.h) / (TILE_PX * 2))), peak: 31 };
    } else {
      // Installed extents preserve placement and radius for existing maps.
      // Original pack metadata supplies a radius if there is no legacy bank.
      extent = measuredByLightIndex.get(index);
      if (!extent) {
        extent = hasLegacyExtent ? measureLightGrid(legacy)
          : { radius: Math.max(1, Math.min(20, Math.round(authored.radius / 11))), peak: authored.peak };
        measuredByLightIndex.set(index, extent);
      }
    }
    const spec = [extent.radius, 0xFFC078, extent.peak, index];
    if (!STATIC_LIGHTS.has(id)) _tiledataLightMap.set(id, spec);
    const localId = id >= LAND_COUNT ? id - LAND_COUNT : id;
    if (localId !== id && !tiledata.statics[localId] && !STATIC_LIGHTS.has(localId)) _tiledataLightMap.set(localId, spec);
  }
}

/** Decode base64 grid of 0..31 intensities into radius + peak.
 *  Returns `{ radius, peak }` with reasonable fallbacks when the
 *  payload is malformed. */
export function measureLightGrid(entry) {
  const fallback = { radius: Math.max(1, Math.round(Math.max(entry.w, entry.h) / 2)), peak: 31 };
  try {
    const buf = (typeof atob === 'function')
      ? Uint8Array.from(atob(entry.pixels), (c) => c.charCodeAt(0))
      : Buffer.from(entry.pixels, 'base64');
    if (!buf?.length) return fallback;
    const w = entry.w | 0;
    const h = entry.h | 0;
    const cx = w / 2, cy = h / 2;
    let radius = 0, peak = 0;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const v = buf[y * w + x] | 0;
        if (!v) continue;
        if (v > peak) peak = v;
        const dx = x - cx, dy = y - cy;
        const d = Math.sqrt(dx * dx + dy * dy);
        if (d > radius) radius = d;
      }
    }
    if (!peak || !radius) return fallback;
    // Quantize radius to tiles (≈22 px per tile in iso). Light system
    // works in tile units, not pixels.
    const tileR = Math.max(1, Math.min(20, Math.round(radius / 11)));
    return { radius: tileR, peak };
  } catch { return fallback; }
}

/** Lookup helper for tile-renderer / mobile-renderer. Returns
 *  `{ radius, color }` or `null` for non-emitters. Order:
 *   1. Curated `STATIC_LIGHTS` (per-emitter color overrides — lava /
 *      forge / Halloween lanterns).
 *   2. `lights.json` × `tiledata.json` cross-reference (every static
 *      with FLAG_LIGHT_SRC). Default warm-amber color.
 *   3. null — non-emitter. */
export function staticLightSpec(itemId) {
  const e = STATIC_LIGHTS.get(itemId | 0);
  // ClassicUO `GameScene.AddLight` (lines 489-512) hardcodes lightIndex 2
  // for the canonical torch/lamp graphic ranges. We mirror that here so
  // curated entries pick a sensible light.mul shape — without a hint
  // they'd fall through to the radial-gradient fallback.
  if (e) {
    const spec = _staticLightSpecFromEntry(e);
    if (STREET_LAMPS.has(itemId | 0)) spec.fixtureId = itemId | 0;
    return spec;
  }
  if (_tiledataLightMap) {
    const t = _tiledataLightMap.get(itemId | 0);
    if (t) {
      return {
        radius: t[0],
        color: t[1],
        peak: t[2] ?? 31,
        lightIndex: t[3] ?? 0,
        flicker: 0.025,
      };
    }
  }
  return null;
}

export function mobileEquipmentLightSpec(mob) {
  if (!mob?.equipment) return null;
  let best = null;
  for (const layer of HELD_LIGHT_LAYERS) {
    const eq = mob.equipment.get?.(layer);
    const spec = eq ? staticLightSpec(eq.itemId | 0) : null;
    if (!spec) continue;
    if (!best || (spec.radius | 0) > (best.radius | 0)) best = spec;
  }
  return best;
}
