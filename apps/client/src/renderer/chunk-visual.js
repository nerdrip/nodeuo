import { Container, Sprite, Graphics, TextStyle } from 'pixi.js';
import { ChunkTextureBatch } from './chunk-texture-batch.js';
import { clientPerformanceGovernor } from '../shared/runtime-governor.js';
import { surfaceBeds } from './surface-beds.js';
import { mountRootShadows } from './originals-root-shadows.js';
import { bus } from '../core/event-bus.js';
import { camera } from './camera.js';
import { CHUNK_SIZE } from '../world/map.js';
import {
  TILE_W, TILE_HALF_W, TILE_HALF_H, Z_STEP, worldToScreenX, worldToScreenY,
  depthKey, LAYER_LAND, LAYER_STATIC,
} from './iso.js';
import { assets } from '../assets/asset-manager.js';
import { ORIGINALS_FILE } from '../assets/original-art-index.js';
import { applyHueTo, artworkHueMode } from './hue-filter.js';
import {
  acquireLandMesh, acquireSprite, releaseLandMesh, releaseSprite,
} from './sprite-pool.js';
import { seasonManager } from '../managers/season-manager.js';
import { profile as profileManager } from '../managers/profile-manager.js';
import { lightPoints, staticLightSpec } from './light-points.js';
import { originalsFreshGreenLadybugLight, originalsStaticFixtureLight, originalsSwitchableFixtureLight } from './originals-static-fixture-light.js';
import { isNoDrawStatic, landEntry, staticArtEntry, staticEntry } from '../shared/tiledata.js';
import { FLAG_IMPASSABLE, FLAG_PARTIAL_HUE, FLAG_WET } from '../shared/tiledata-flags.js';
import { isAnimdataStaticGraphic, updateStaticAnimation } from './static-animation.js';
import { DoorTileIndex } from './door-tile-index.js';
import { isOriginalsAcidPlane, isOriginalsPoolPaver, isOriginalsPoolPlane, isShorelineStatic,
  LAND_MESH_SUBDIVISIONS, SHORELINE_BACK_TILES, shorelineGround, shorelineMesh } from './water-shoreline.js';
import { restoreCaveLand } from './cave-cut.js';
import { indexLavaDecks, isOriginalsLavaPlane, lavaGround, lavaOverlayMesh } from './lava-overlay.js';
import {
  assignTallStructureBounds, boundsContains as _boundsContains, createTallStructureScratch,
  tallTileKey as _tallTileKey, tallStaticBounds,
} from './tall-structure.js';

export function releaseRenderObject(displayObject) {
  if (!displayObject) return;
  if (displayObject._uoKind === 'land') classicDiamonds.delete(displayObject);
  // The light follows the sprite's lease, including cancelled chunk loads,
  // changes to an unlit graphic and individual components of multis.
  if (displayObject._lightId) {
    lightPoints.remove(displayObject._lightId);
    displayObject._lightId = null;
  }
  if (displayObject instanceof Sprite) releaseSprite(displayObject);
  else if (displayObject._uoLandMeshPool) releaseLandMesh(displayObject);
  else { try { displayObject.destroy(); } catch { /* ignore */ } }
}

export function registerFixtureLight(sprite, id, x, y, z, dynamic = false) {
  const flags = staticEntry(assets.tiledata, id)?.flags ?? 0;
  const version = assets.graphicsVersion;
  const tex = sprite.texture;
  const switched = originalsSwitchableFixtureLight(id, version, tex, flags);
  if (switched === null) return;
  const spec = switched
    ?? (dynamic ? originalsFreshGreenLadybugLight(id, version, tex, flags, true) : null)
    ?? originalsStaticFixtureLight(id, version, tex, flags)
    ?? staticLightSpec(id);
  if (spec) sprite._lightId = lightPoints.add({ x, y, z, ...spec, sprite, fixtureId: id });
}

const poolPaverKey = (x, y, z) => (z * CHUNK_SIZE + y) * CHUNK_SIZE + x;

export const doorTileIndex = new DoorTileIndex({
  resolveDoorPiece: (itemId) => assets.doorPiece?.(itemId),
  chunkSize: CHUNK_SIZE,
});
export const EMPTY_ARRAY = Object.freeze([]);
export const STATIC_ANIM_TICK_MS = 50;
export const MAX_ADD_CHILD_BATCH = 256;
export const MAX_CHUNK_POPULATES = 3;
export const CHUNK_REVEAL_MS = 360;
export const CHUNK_REVEAL_STAGGER_MS = 18;
// Native texmaps are deliberately different, coarse colour fields intended
// for tall terrain.  On ordinary 1-8 Z rolling ground they form conspicuous
// blue/grey strips between the much richer art.mul grass diamonds.  Preserve
// the land-art look on gentle slopes; authored cliffs still use texmaps so a
// 20-35 Z face never exposes the scene background.
export const GENTLE_ART_SLOPE_DELTA = 8;
// At fractional backbuffer scales Pixi snaps adjacent sprite bounds
// independently. A classic 44px diamond can then lose its shared row of
// edge texels. Keep exact native sampling whenever the grid permits it.
const LAND_OVERLAP = (TILE_W + 2) / TILE_W;
const classicDiamonds = new Set();
const nativeDiamond = tex => tex?.width === TILE_W && tex.height === TILE_W
  && !tex._uoGfxV2 && tex._uoAtlasPageKey?.startsWith('land:');
let backingScale = 1;
let classicScale = 1;
function refreshDiamondScale() {
  const scale = backingScale < 1 || camera.zoom <= 0.5 ? LAND_OVERLAP : 1;
  if (scale === classicScale) return;
  classicScale = scale;
  for (const sprite of classicDiamonds) sprite.scale.set(scale);
}
bus.on('performance:render-scale-changed', ({ scale }) => {
  backingScale = scale;
  refreshDiamondScale();
});
bus.on('frame:tick', refreshDiamondScale);

export function flatLandScale(tex, dryFlat = true) {
  if (tex?._uoGfxV2 && tex.width === TILE_W && tex.height === TILE_W) return LAND_OVERLAP;
  return dryFlat && nativeDiamond(tex) ? classicScale : 1;
}
// A four-corner quad has a visible hard diagonal on saddle-shaped terrain.
// A 4x4 grid is still tiny (25 vertices) but approximates the bilinear UO
// height field closely enough that hills no longer read as folded cardboard.
export { LAND_MESH_SUBDIVISIONS };
export const FOLIAGE_STUMP_GRAPHIC = 0x0CCB;
export const FIELD_GRAPHIC_MIN = 0x398C;
export const FIELD_GRAPHIC_MAX = 0x399F;
export const FLAG_BACKGROUND = 0x00000001;
export const FLAG_TRANSPARENT = 0x00000004;
export const FLAG_TRANSLUCENT = 0x00000008;
export const FLAG_WALL = 0x00000010;
export const FLAG_SURFACE = 0x00000200;
export const FLAG_BRIDGE = 0x00000400;
export const FLAG_FOLIAGE = 0x00020000;
export const FLAG_ROOF = 0x10000000;
export const ROOF_DEBUG_LABEL_STYLE = new TextStyle({
  fill: 0xffd36a,
  fontSize: 12,
  fontFamily: 'Consolas, monospace',
  stroke: { color: 0x000000, width: 3 },
});

// One shared ticker drives every unresolved chunk and terrain reveal. A
// listener per chunk becomes surprisingly expensive during teleports, while
// this remains one O(visible-loading) pass and detaches when streaming ends.
export const activeChunkShimmers = new Set();
export const activeChunkReveals = new Set();

export function _chunkTransitionsTick(frameNow = performance.now()) {
  const now = Number(frameNow) || performance.now();
  for (const entry of activeChunkShimmers) {
    if (!entry.gfx || entry.gfx.destroyed) {
      activeChunkShimmers.delete(entry);
      continue;
    }
    const phase = ((now - entry.startedAt) % 1050) / 1050;
    const wave = phase * entry.phases.length;
    for (let i = 0; i < entry.phases.length; i++) {
      // Eight diagonal groups chase each other across the 8×8 tile grid.
      // Circular distance keeps the wave seamless at the period boundary.
      const rawDistance = Math.abs(wave - i);
      const distance = Math.min(rawDistance, entry.phases.length - rawDistance);
      const strength = Math.max(0, 1 - distance);
      entry.phases[i].alpha = 0.09 + strength * 0.48;
    }
  }
  for (const entry of activeChunkReveals) {
    let complete = true;
    const elapsed = now - entry.startedAt;
    for (const row of entry.sprites) {
      if (!row.sprite || row.sprite.destroyed) continue;
      const p = Math.max(0, Math.min(1, (elapsed - row.delay) / (entry.duration ?? CHUNK_REVEAL_MS)));
      const eased = p * p * (3 - 2 * p);
      row.sprite.alpha = row.finalAlpha * eased;
      if (p < 1) complete = false;
    }
    if (complete) {
      activeChunkReveals.delete(entry);
      entry.done?.();
    }
  }
}

export function _reducedMotionRequested() {
  return globalThis.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches
    || globalThis.localStorage?.getItem?.('uo.reduced-motion') === '1';
}

export const CHUNK_DIRECTION_VECTORS = Object.freeze([
  [0, -1], [1, -1], [1, 0], [1, 1],
  [0, 1], [-1, 1], [-1, 0], [-1, -1],
]);

// A roof, tower or tree can still be on screen after all 64 ground tiles
// have left it. Cache its projected extent with the decoded static block.
// Evicting a block or switching facets also releases the measurements.
const staticBounds = new WeakMap();
const emptyBounds = () => ({ left: Infinity, right: -Infinity, top: Infinity, bottom: -Infinity });

function includeStatic(bounds, wx, wy, z, width, height) {
  const x = worldToScreenX(wx, wy);
  const bottom = worldToScreenY(wx, wy, z) + TILE_HALF_H;
  bounds.left = Math.min(bounds.left, x - width / 2);
  bounds.right = Math.max(bounds.right, x + width / 2);
  bounds.top = Math.min(bounds.top, bottom - height);
  bounds.bottom = Math.max(bounds.bottom, bottom);
}

function staticExtent(rows, cx, cy) {
  let bounds = staticBounds.get(rows);
  if (bounds) return bounds;
  bounds = emptyBounds();
  for (const tile of rows) {
    const meta = staticArtEntry(assets.staticAtlas, tile.id);
    includeStatic(bounds, cx * CHUNK_SIZE + tile.x, cy * CHUNK_SIZE + tile.y, tile.z,
      meta?.w || TILE_W, meta?.h || TILE_W);
  }
  staticBounds.set(rows, bounds);
  return bounds;
}

/** Fast conservative screen intersection for an 8×8 isometric block.
 * `tileRadius` gives a square in world coordinates and consequently queues
 * roughly twice as many chunks as the rectangular viewport can show. This
 * projection test keeps an elevation/tall-art margin while discarding those
 * invisible corner chunks before they compete for range/atlas requests. */
export function _chunkIntersectsViewport(cx, cy, centerX, centerY, viewport, padPx = 0) {
  if (!viewport || !Number.isFinite(viewport.viewW) || !Number.isFinite(viewport.viewH)) return true;
  const zoom = Math.max(0.25, Number(viewport.zoom) || 1);
  const wx = cx * CHUNK_SIZE + CHUNK_SIZE / 2;
  const wy = cy * CHUNK_SIZE + CHUNK_SIZE / 2;
  const fallbackZ = Number(viewport.centerZ) || 0;
  const centerXOnScreen = worldToScreenX(centerX, centerY);
  const centerYOnScreen = worldToScreenY(centerX, centerY, fallbackZ);
  const sx = worldToScreenX(wx, wy) - centerXOnScreen;
  const halfW = viewport.viewW / (2 * zoom) + padPx;
  const halfH = viewport.viewH / (2 * zoom) + padPx;
  const dx = Math.abs(sx) - halfW - CHUNK_SIZE * TILE_HALF_W;
  let coldMargin = false;
  if (dx <= 64) {
    const sy = worldToScreenY(wx, wy, fallbackZ) - centerYOnScreen;
    const groundLimit = halfH + CHUNK_SIZE * TILE_HALF_H + 96;
    if (dx <= 0 && Math.abs(sy) <= groundLimit) return true;
    // A bridge or platform can sit well above the sampled terrain.
    const wz = assets.landAt(wx | 0, wy | 0)?.z ?? fallbackZ;
    const terrainY = worldToScreenY(wx, wy, wz) - centerYOnScreen;
    const top = Math.min(sy, terrainY);
    if (Math.max(sy, terrainY) >= -groundLimit) {
      if (dx <= 0 && top <= groundLimit) return true;
      coldMargin = top <= groundLimit + 128;
    }
  }
  const rows = assets.staticsAt(cx, cy);
  // Allow extra overhang until actual art dimensions arrive. Once loaded,
  // empty terrain and small props don't keep an entire extra ring active.
  if (coldMargin && (!rows || (rows.length && !staticBounds.get(rows)?.measured))) return true;
  if (!rows?.length) return false;
  const bounds = staticExtent(rows, cx, cy);
  return bounds.left <= centerXOnScreen + halfW && bounds.right >= centerXOnScreen - halfW
    && bounds.top <= centerYOnScreen + halfH && bounds.bottom >= centerYOnScreen - halfH;
}

export function _isFieldGraphic(id) {
  const g = id | 0;
  return g >= FIELD_GRAPHIC_MIN && g <= FIELD_GRAPHIC_MAX;
}

export function _isFoliageFlags(flags, id) {
  // 0x40 means impassable. Only use it within the classic vegetation
  // bank, where tree trunks have no foliage flag. Lamp posts and walls
  // must not turn into stumps when the vegetation controls are enabled.
  return (flags & FLAG_FOLIAGE) !== 0
    || ((flags & FLAG_IMPASSABLE) !== 0 && id >= 0x0c8f && id <= 0x0dac);
}

export function _fieldMode() {
  return String(profileManager?.get?.('ui.fieldsType') ?? 'classic').toLowerCase();
}

export function _shouldAnimateStaticGraphic(id) {
  if (_isFieldGraphic(id) && _fieldMode() === 'static') return false;
  return profileManager?.get?.('debug.skipAnimData') !== true
    && isAnimdataStaticGraphic(assets.tiledata, assets.animdata, id);
}

export function _profileStaticGraphic(id, flags) {
  const raw = id | 0;
  if (isNoDrawStatic(assets.tiledata, raw)) return 0;
  if (profileManager?.get?.('ui.hideVegetation') === true && _isFoliageFlags(flags, raw)) return 0;
  if (profileManager?.get?.('ui.treeToStumps') === true && _isFoliageFlags(flags, raw)) {
    const seasonal = seasonManager.remapStatic(raw);
    return seasonal !== raw ? seasonal : FOLIAGE_STUMP_GRAPHIC;
  }
  const seasonal = seasonManager.remapStatic(raw);
  return isNoDrawStatic(assets.tiledata, seasonal) ? 0 : seasonal;
}

export function _cotAlphaFor(x, y, playerX, playerY, radius, type) {
  if (!type || radius <= 0) return 1;
  const dx = (x | 0) - (playerX | 0);
  const dy = (y | 0) - (playerY | 0);
  const d2 = dx * dx + dy * dy;
  const r2 = radius * radius;
  if (d2 > r2) return 1;
  if ((type | 0) === 1) return 0.35;
  const d = Math.sqrt(d2);
  const t = Math.max(0, Math.min(1, d / radius));
  return 0.25 + t * 0.65;
}

export function _roofBoundsDebugId(bounds) {
  if (!bounds) return 'none';
  let h = 2166136261 >>> 0;
  h = Math.imul(h ^ (bounds.x0 | 0), 16777619) >>> 0;
  h = Math.imul(h ^ (bounds.y0 | 0), 16777619) >>> 0;
  h = Math.imul(h ^ (bounds.x1 | 0), 16777619) >>> 0;
  h = Math.imul(h ^ (bounds.y1 | 0), 16777619) >>> 0;
  return h.toString(16).slice(-6).toUpperCase();
}

export function _setNoColorTint(sp, on) {
  if (!sp || sp.destroyed) return;
  if (on) {
    if (sp._uoBaseTintForRange == null) sp._uoBaseTintForRange = sp.tint ?? 0xFFFFFF;
    sp.tint = 0x8c8c8c;
    return;
  }
  if (sp._uoBaseTintForRange != null) {
    sp.tint = sp._uoBaseTintForRange;
    sp._uoBaseTintForRange = null;
  }
}

export function _zIndexOf(displayObject) {
  const z = displayObject?.zIndex;
  return Number.isFinite(z) ? z : 0;
}

// A jump can retire thousands of objects interleaved by depth with live
// items. Partition the flat layer once, keeping the survivors in order.
// Pixi detaches the suffix (including render groups, layers and events).
// ChunkVisual.destroy still owns cleanup and return to the correct pool.
export function detachChunkSprites(parent, chunks) {
  const children = parent?.children;
  if (!children || children.length < 512 || !parent.removeChildren) return;
  const outgoing = new Set();
  for (const chunk of chunks) {
    for (const sprite of chunk._sprites ?? []) {
      if (sprite.parent === parent) outgoing.add(sprite);
    }
  }
  if (outgoing.size < 128) return;
  let keep = 0;
  const tail = [];
  for (const child of children) {
    if (outgoing.has(child)) tail.push(child);
    else children[keep++] = child;
  }
  for (let i = 0; i < tail.length; i++) children[keep + i] = tail[i];
  if (tail.length) parent.removeChildren(keep);
}

export class ChunkVisual {
  /** @param {import('pixi.js').Container} parent  flat tile layer (sortableChildren=true) */
  constructor(cx, cy, parent) {
    this.cx = cx; this.cy = cy;
    this.parent = parent;
    this._createdAt = performance.now();
    /** ready becomes true after fetchBlock + statics complete & sprites mounted */
    this.ready = false;
    // Recently visible chunks keep their sprites warm outside the viewport,
    // but do not burden the flat sortable world layer there.
    this._active = true;
    /** All sprites this chunk owns — added directly to the flat parent
     *  so cross-chunk z-sort works. We keep refs here for eviction. */
    /** @type {import('pixi.js').DisplayObject[]} */
    this._sprites = [];
    /** @type {{sprite: import('pixi.js').Sprite, baseId: number}[]} */
    this._animated = [];
    /** Wet static art rendered twice like CUO AnimatedWaterEffect. */
    this._water = [];
    this._wind = [];
    this._bridgeFaces = [];
    this.floorTiles = new Map();
    this.shorelineBackBlocks = null;
    this.lavaBackBlocks = null;
    /** Tall statics (potential roofs / upper walls) tracked for cut-off
     *  visibility when the player walks indoors.
     *  Each entry: { sprite, z, isRoof, x, y } in world coords. */
    this._tallStatics = [];
    this._tallStaticsByTile = new Map();
    this._tallStructureScratch = createTallStructureScratch();
    /** Foliage statics (trees, bushes) — fade when player walks behind. */
    this._foliage = [];
    // Queued chunks may leave the viewport before their data arrives.
    // Create the placeholder only once the real heights are available.
    this._shimmer = null;
  }

  /** Build a tile-accurate shimmer for the unresolved 8×8 block. A single
   *  convex chunk diamond looked like a giant blue ribbon on elevated land:
   *  it was drawn at z=0 and filled the empty space between 64 projected
   *  tiles. Eight interleaved Graphics groups instead follow the actual land
   *  Z and produce a visible diagonal loading wave. */
  _mountChunkShimmer(terrain) {
    if (!this._active || clientPerformanceGovernor.level === 'critical' || _reducedMotionRequested()) return;
    const gfx = new Container();
    const phases = Array.from({ length: 8 }, () => {
      const phase = new Graphics();
      phase.eventMode = 'none';
      phase.alpha = 0.09;
      gfx.addChild(phase);
      return phase;
    });
    gfx.zIndex = -1;
    gfx.eventMode = 'none';
    gfx.visible = false;
    this.parent.addChild(gfx);
    const entry = { gfx, phases, startedAt: performance.now() };
    activeChunkShimmers.add(entry);
    this._shimmer = {
      gfx,
      phases,
      entry,
      dispose() {
        activeChunkShimmers.delete(entry);
        try { gfx.destroy({ children: true }); } catch { /* already detached */ }
      },
    };
    const x0 = this.cx * CHUNK_SIZE;
    const y0 = this.cy * CHUNK_SIZE;
    let painted = 0;
    for (let dy = 0; dy < CHUNK_SIZE; dy++) {
      for (let dx = 0; dx < CHUNK_SIZE; dx++) {
        const wx = x0 + dx;
        const wy = y0 + dy;
        const tile = terrain.landAt(wx, wy);
        if (!tile) continue;
        const sx = worldToScreenX(wx, wy);
        const sy = worldToScreenY(wx, wy, tile.z | 0);
        // One-pixel breathing room makes the wave read as individual land
        // tiles instead of reconstructing the old solid chunk polygon.
        phases[Math.min(7, Math.floor((dx + dy) / 2))]
          .poly([sx, sy - 21, sx + 21, sy, sx, sy + 21, sx - 21, sy], true)
          .fill({ color: 0x756c5d, alpha: 1 });
        painted++;
      }
    }
    gfx.visible = painted > 0;
  }

  _disposeChunkShimmer(force = false) {
    if (this._landReveal && !force) return;
    if (!this._shimmer) return;
    try { this._shimmer.gfx.parent?.removeChild(this._shimmer.gfx); }
    catch { /* already detached */ }
    this._shimmer.dispose();
    this._shimmer = null;
  }

  _startLandReveal(sprites) {
    if (!this._shimmer || !this._active || !sprites.length ||
        clientPerformanceGovernor.level === 'critical' || _reducedMotionRequested()) {
      this._disposeChunkShimmer();
      return;
    }
    const entry = {
      startedAt: performance.now(),
      sprites: sprites.map((sprite) => ({
        sprite,
        finalAlpha: Number.isFinite(sprite.alpha) ? sprite.alpha : 1,
        // A full diagonal sweep (rather than four repeating bands) makes the
        // streamed block visibly assemble from its NW edge. The last tile is
        // settled in ~550 ms: clear enough to read, still below gameplay lag.
        delay: (
          ((sprite._worldX | 0) - this.cx * CHUNK_SIZE)
          + ((sprite._worldY | 0) - this.cy * CHUNK_SIZE)
        ) * CHUNK_REVEAL_STAGGER_MS,
      })),
      done: () => {
        if (this._landReveal !== entry) return;
        this._landReveal = null;
        this._disposeChunkShimmer(true);
      },
    };
    for (const row of entry.sprites) row.sprite.alpha = 0;
    this._landReveal = entry;
    activeChunkReveals.add(entry);
  }

  _cancelLandReveal() {
    if (!this._landReveal) return;
    activeChunkReveals.delete(this._landReveal);
    this._landReveal = null;
  }

  _addChunkSprites(sprites) {
    if (!Array.isArray(sprites) || sprites.length === 0) return;
    if (this._destroyed) {
      for (const sp of sprites) {
        releaseRenderObject(sp);
      }
      return;
    }
    sprites.sort((a, b) => _zIndexOf(a) - _zIndexOf(b));
    if (this._active) {
      for (let i = 0; i < sprites.length; i += MAX_ADD_CHILD_BATCH) {
        this.parent.addChild(...sprites.slice(i, i + MAX_ADD_CHILD_BATCH));
      }
    }
    this._sprites.push(...sprites);
  }

  setActive(active) {
    if (this._destroyed || this._active === !!active) return;
    this._active = !!active;
    if (!this._active && this._landReveal) {
      for (const row of this._landReveal.sprites) {
        row.sprite.alpha = row.finalAlpha;
      }
      this._cancelLandReveal();
      this._disposeChunkShimmer(true);
    }
    if (this._shimmer?.gfx) this._shimmer.gfx.renderable = this._active;
    if (this._shimmer?.entry) {
      if (this._active && !_reducedMotionRequested()) activeChunkShimmers.add(this._shimmer.entry);
      else activeChunkShimmers.delete(this._shimmer.entry);
    }
    for (let i = 0; i < this._sprites.length; i += MAX_ADD_CHILD_BATCH) {
      const batch = this._sprites.slice(i, i + MAX_ADD_CHILD_BATCH);
      if (this._active) this.parent.addChild(...batch);
      else {
        const attached = batch.filter((sprite) => sprite.parent === this.parent);
        if (attached.length) this.parent.removeChild(...attached);
      }
    }
  }

  async populate() {
    if (this.ready || this._destroyed) return;
    const facet = assets.currentFacet;
    // Start land and statics I/O together, but never make the visible terrain
    // wait for the heavier static index/data request. The old Promise.all
    // kept entire map holes on screen until doors, roofs and decorations had
    // also arrived. Neighbour blocks are still warmed before slope meshes are
    // built because their corner Z values are required for stretching.
    const blockPromises = [
      assets.fetchBlock(this.cx, this.cy),
      assets.fetchBlock(this.cx + 1, this.cy),
      assets.fetchBlock(this.cx, this.cy + 1),
      assets.fetchBlock(this.cx + 1, this.cy + 1),
    ];
    const staticsPromise = assets.fetchStatics(this.cx, this.cy).catch(() => []);
    const block = await blockPromises[0];
    if (!block || this._destroyed) { this._disposeChunkShimmer(); return; }
    await Promise.all(blockPromises.slice(1));
    if (this._destroyed) { this._disposeChunkShimmer(); return; }

    const x0 = this.cx * CHUNK_SIZE;
    const y0 = this.cy * CHUNK_SIZE;

    // Resolve every land + static sprite IN PARALLEL — atlas pages are
    // pre-loaded so each `mountLandSprite` await is just a Texture-create.
    /** @type {Promise<import('pixi.js').DisplayObject|null>[]} */
    const landPromises = [];
    const textures = new ChunkTextureBatch(assets);
    textures.sampleGround(x0, y0, CHUNK_SIZE);
    this._mountChunkShimmer(textures);
    this._surfaceBeds = surfaceBeds(textures, assets.tiledata);
    this.textureBatch = textures.stats;
    for (let dy = 0; dy < CHUNK_SIZE; dy++) {
      for (let dx = 0; dx < CHUNK_SIZE; dx++) {
        const wx = x0 + dx, wy = y0 + dy;
        // One authoritative terrain path. landAt() applies live map-editor
        // overlays and performs bounds checks; reading the raw block here
        // made rendered land disagree with walkability and slope neighbours.
        const tile = textures.landAt(wx, wy);
        if (!tile) continue;
        const id = tile.id | 0;
        const z = tile.z | 0;
        landPromises.push(this._mountLandSprite(seasonManager.remapLand(id), wx, wy, z, textures));
      }
    }
    // allSettled instead of all so a single failed land mesh (corrupt
    // texture / Pixi runtime hiccup) doesn't skip every static in the
    // chunk via a cascading rejection.
    const landSprites = await Promise.allSettled(landPromises);
    if (this._destroyed) {
      // Wrapper got destroyed mid-populate (TP, facet swap). Drop the
      // resolved sprites instead of orphaning them on the shared parent.
      for (const r of landSprites) {
        if (r.status === 'fulfilled' && r.value) {
          releaseRenderObject(r.value);
        }
      }
      return;
    }
    const mountedLand = [];
    for (const r of landSprites) {
      if (r.status !== 'fulfilled' || !r.value) continue;
      mountedLand.push(r.value);
    }
    this._addChunkSprites(mountedLand);
    // Reveal the opaque base over the still-pulsing isometric placeholder.
    // The shimmer disposes itself after the short diagonal fade completes.
    this._startLandReveal(mountedLand);
    const statics = await staticsPromise;
    if (this._destroyed) return;
    let lavaDecks, poolPavers;
    if (assets.graphicsVersion === 'originals' && Array.isArray(statics)) {
      const waterSections = new Map(), lavaSections = new Map();
      const add = (sections, x, y) => {
        if (x >= 0 && y >= 0) sections.set((y << 16) | (x & 0xffff), [x, y]);
      };
      let hasLava = false;
      for (const tile of statics) {
        const shore = isShorelineStatic(tile.id);
        if (shore || isOriginalsAcidPlane(tile.id) || isOriginalsPoolPlane(tile.id)) {
          if (tile.x === 0) add(waterSections, this.cx - 1, this.cy);
          if (shore && tile.x === 0 && tile.y === CHUNK_SIZE - 1) add(waterSections, this.cx - 1, this.cy + 1);
          if (tile.y === 0) add(waterSections, this.cx, this.cy - 1);
          if (shore && tile.y === 0 && tile.x === CHUNK_SIZE - 1) add(waterSections, this.cx + 1, this.cy - 1);
        }
        if (isOriginalsLavaPlane(tile.id)) {
          hasLava = true;
          if (tile.x === 0) add(lavaSections, this.cx - 1, this.cy);
          if (tile.y === 0) add(lavaSections, this.cx, this.cy - 1);
        }
        if (isOriginalsPoolPaver(tile.id)) {
          (poolPavers ??= new Set()).add(poolPaverKey(tile.x, tile.y, tile.z));
        }
      }
      const sections = new Map([...waterSections, ...lavaSections]);
      let neighbors = [];
      if (sections.size) {
        this.shorelineBackBlocks = new Set(waterSections.keys());
        this.lavaBackBlocks = new Set(lavaSections.keys());
        const [settled] = await Promise.all([
          Promise.allSettled([...lavaSections.values()].map(async ([cx, cy]) => ({
            cx, cy, statics: await assets.fetchStatics(cx, cy),
          }))),
          Promise.allSettled([...sections.values()].map(([x, y]) => assets.fetchBlock(x, y))),
        ]);
        neighbors = settled.flatMap(result => result.status === 'fulfilled' ? [result.value] : []);
      }
      if (this._destroyed) return;
      if (hasLava) {
        lavaDecks = indexLavaDecks([{ cx: this.cx, cy: this.cy, statics }, ...neighbors],
          id => staticEntry(assets.tiledata, id), CHUNK_SIZE);
      }
    }
    const staticPromises = [];
    if (Array.isArray(statics)) {
      for (const it of statics) {
        const wx = x0 + it.x, wy = y0 + it.y;
        // Skip placeholder "NODRAW" entries — art.mul reserves a debug
        // tile (black square with red "NO DRAW" caption) for every art
        // id whose slot was never filled by the original UO release.
        // The map files routinely reference these slots as scaffolding
        // for future content; rendering them shows up as a forest of
        // "NO DRAW" labels around the player. CUO's `Art.cs` skips
        // them via the same name check.
        // Atlas resolves the same texture via either local id OR
        // (id + 0x4000); tiledata follows the same dual layout (UO
        // SDK ships 65 536 static entries indexed by raw 16-bit ids).
        // Check both — the placeholder "NO DRAW" tile lives at the
        // GLOBAL slot for several IDs whose LOCAL entry is just empty
        // land scaffolding, and missing this fallback is exactly why
        // the user sees forests of "NO DRAW" labels at Britain.
        if (isNoDrawStatic(assets.tiledata, it.id)) continue;
        const tdEntry = staticEntry(assets.tiledata, it.id);
        const flags = tdEntry?.flags ?? 0;
        // Profile + season remap: winter / desolation collapse foliage
        // IDs onto a bare-stump graphic; `ui.treeToStumps` forces the
        // same readable low-visual-noise form year-round, and
        // `ui.hideVegetation` skips those sprites entirely.
        const remappedId = _profileStaticGraphic(it.id, flags);
        if (!remappedId) continue;
        const seasonHue = seasonManager.hueTint(it.id);
        const finalHue  = it.hue || seasonHue || 0;
        const pavedPool = poolPavers && isOriginalsPoolPlane(remappedId) && poolPavers.has(poolPaverKey(it.x, it.y, it.z));
        staticPromises.push(
          this._mountStaticSprite(remappedId, wx, wy, it.z, finalHue, lavaDecks, pavedPool, facet, textures)
            .then((sp) => ({ sp, it, wx, wy }))
            .catch(() => ({ sp: null, it, wx, wy })),
        );
      }
    }
    const staticResults = await Promise.all(staticPromises);
    if (this._destroyed) {
      for (const { sp } of staticResults) {
        if (!sp) continue;
        if (sp._uoWaterOverlay) releaseRenderObject(sp._uoWaterOverlay);
        sp._uoWaterOverlay = null;
        releaseRenderObject(sp);
      }
      return;
    }
    const mountedStatics = [];
    const extent = statics?.length ? emptyBounds() : null;
    for (const { sp, it, wx, wy } of staticResults) {
      if (!sp) continue;
      // The visible sprite can be seasonally remapped (e.g. tree to stump).
      // Target replies still need the original static graphic in this block.
      sp._uoTargetArt = it.id;
      // Suppress only the door leaf itself. Keep the rest of the block
      // mounted while a live door swings, including signs and lamp posts.
      const releaseDoor = doorTileIndex.trackStatic(it.id, wx, wy, it.z, sp);
      if (releaseDoor) (this._mapDoors ??= []).push(releaseDoor);
      // Include custom artwork whose footprint can exceed the classic atlas.
      if (extent) includeStatic(extent, wx, wy, it.z, sp.texture?.width || TILE_W, sp.texture?.height || TILE_W);
      // CUO uses raw tileId for tiledata lookups (Art.cs:34 only adds
      // 0x4000 for the ART side, not for behavioural metadata).
      const tdEntry = staticEntry(assets.tiledata, it.id);
      const flags = tdEntry?.flags ?? 0;
      const height = tdEntry?.height ?? 0;
      // CUO TileFlag (TileDataLoader.cs:404):
      //   Background = 0x1, Translucent = 0x4, Wall = 0x10,
      //   Roof = 0x10000000, Foliage = 0x40 / 0x20000.
      // Some retail UO art pieces have inconsistent flags — the housedata
      // tables (walls.txt / roof.txt / floors.txt) carry an authoritative
      // category that the housing system uses. We OR the housedata role
      // with the flag check so a graphic listed in roof.txt is treated
      // as a roof even if its tiledata flag is missing, and same for
      // walls. Mirrors how CUO's HouseCustomizationManager keeps
      // `Roofs / Walls / Floors` lists ordered by category.
      const role = assets.houseRole?.(it.id) ?? null;
      const isRoof        = (flags & FLAG_ROOF)       !== 0 || role === 'roof';
      const isWall        = (flags & FLAG_WALL)       !== 0 || role === 'wall';
      const isSurface     = (flags & FLAG_SURFACE)    !== 0 || role === 'floor';
      const isBackground  = (flags & FLAG_BACKGROUND) !== 0;
      const isTransparent = (flags & (FLAG_TRANSLUCENT | FLAG_TRANSPARENT | FLAG_FOLIAGE)) !== 0;
      // Bridges (TileFlag.Bridge = 0x400 in CUO) are stairs / ramps —
      // navigation surfaces that must NEVER be hidden by the indoor
      // cut-off. Augment with housedata.stairs membership: 19 categories
      // × 12 pieces = 228 staircase graphics whose tiledata flag may be
      // missing (retail UO has inconsistent stair tagging on the older
      // light-wood / dark-wood sets). Earlier they fell into the `tallStatic` bucket via
      // `height >= 5` and disappeared whenever the player walked
      // anywhere with a roof above them.
      const isBridge      = (flags & FLAG_BRIDGE) !== 0 || role === 'stair';
      if (isBridge || isSurface || flags & FLAG_WET) {
        const key = (wy & 7) * 8 + (wx & 7);
        let stack = this.floorTiles.get(key);
        if (!stack) this.floorTiles.set(key, stack = []);
        stack.push({ id:it.id, z:it.z, height:isBridge ? height*.5 : height });
      }
      // Port CUO Chunk.cs:247-269 priorityZ adjustments. Without these
      // a flat (X+Y, Z) sort treats every static at the same tile as
      // equal priority and lets adjacent decorations cover mobiles or
      // hides walls behind floors. Mirrors the canonical CUO order:
      //   Background → priorityZ − 1   (carpets, dirt, light shadow tiles)
      //   Height > 0 → priorityZ + 1   (tall stuff peeks above same-tile flat items)
      let priorityZ = it.z;
      if (isBackground) priorityZ -= 1;
      if (height > 0)   priorityZ += 1;
      // Bridges (wooden planks over water/chasm): force back to floor
      // priority. Without this they had height>0 → +1 priorityZ → sorted
      // ABOVE adjacent stone supports/walls and produced the visible
      // "plank-overlapping-wall" artefact at coastlines/bridge edges.
      // Bridges are navigation surfaces — they should sort with the
      // floor, not stack above neighbouring walls.
      if (isBridge) {
        priorityZ = it.z - 1;
        this._bridgeFaces.push({x:wx,y:wy,z:it.z,sprite:sp,bridge:true});
      }
      sp.zIndex = depthKey(wx, wy, priorityZ, LAYER_STATIC);
      if (sp._uoWaterOverlay) sp._uoWaterOverlay.zIndex = sp.zIndex + 0.25;
      mountedStatics.push(sp);
      if (sp._uoWaterOverlay) mountedStatics.push(sp._uoWaterOverlay);

      // Track every static that COULD cover a person-height mobile so
      // the circle-of-transparency loop can fade them. Skip bridges /
      // stairs entirely — they're floor-level navigation tiles that
      // never need the cut-off treatment, and they were vanishing the
      // moment the player walked beneath any roof.
      // Keep above-ground walls in the light index, including those
      // standing at Z=0. Submerged bridge supports stay out of roof cuts.
      if (!isBridge && !(isWall && it.z < 5 && (it.z < 0 || height < 8)) && (it.z >= 5 || isRoof || isWall || height >= 5)) {
        this._tallStatics.push({
          sprite: sp,
          id: it.id,
          z: it.z,
          height,
          isRoof,
          isWall,
          isSurface,
          isCeilingSurface: isSurface && !isBridge && !isWall && !isRoof && it.z >= 5,
          isTransparent,
          x: wx,
          y: wy,
          bounds: tallStaticBounds(wx, wy),
        });
      }
      // Foliage tracking — CUO `CheckIfBehindATree` fades trees covering
      // the player. Never include generic impassable objects here.
      const isFoliage = _isFoliageFlags(flags, it.id);
      if (isFoliage && it.z >= 0) {
        const tall = this._tallStatics.at(-1);
        if (tall?.sprite === sp) tall.isFoliage = true;
        this._foliage.push({ sprite: sp, x: wx, y: wy, z: it.z, tall: tall?.sprite === sp });
      }
      // Hanging signs have a short arc and share the reduced-motion wind gate.
      if (sp.anchor && /^(?:a |an )?(?:hanging |shop |tavern |inn )?sign$/i.test(tdEntry?.name ?? ''))
        this._wind.push({ sprite: sp, phase: (wx + wy * 0.61) * 0.46, strength: 0.013 });
      // Flex leaves and cloth from the base. Trunks may be tagged
      // impassable and share a tile with the foliage, so leave those fixed.
      if (sp.anchor && (flags & FLAG_FOLIAGE || /\b(?:leaves|foliage|banner|pennant|flag|smoke)\b/i.test(tdEntry?.name ?? ''))) {
        this._wind.push({ sprite:sp, phase:(wx + wy * .6) * .32, strength:isFoliage ? .021 : .064 });
      }
    }
    if (extent) {
      extent.measured = true;
      staticBounds.set(statics, extent);
    }
    if (assets.graphicsVersion === 'originals') {
      this._rootShadows = mountRootShadows(this, textures, assets.tiledata, mountedStatics);
    }
    this._addChunkSprites(mountedStatics);
    assignTallStructureBounds(this._tallStatics, this._tallStructureScratch);
    this._rebuildTallStaticIndex();
    this.ready = true;
    this._disposeChunkShimmer();
  }

  _rebuildTallStaticIndex() {
    this._tallStaticsByTile.clear();
    for (const t of this._tallStatics) {
      const key = _tallTileKey(t.x, t.y);
      let list = this._tallStaticsByTile.get(key);
      if (!list) {
        list = [];
        this._tallStaticsByTile.set(key, list);
      }
      list.push(t);
    }
  }

  tallStaticsAt(x, y) {
    return this._tallStaticsByTile.get(_tallTileKey(x, y)) ?? EMPTY_ARRAY;
  }

  async _mountLandSprite(id, wx, wy, z, textures = new ChunkTextureBatch(assets)) {
    // The map reserves land graphics 0–2 for non-rendered cells.
    if (id <= 2) return null;
    // Read the 4 corner Z heights for slope warping. Mirrors CUO
    // Land.ApplyStretch (Land.cs:96-162) — each land tile shares its
    // 4 corners with the 3 neighbours to the SE. When all 4 corners
    // are equal, render as a flat axis-aligned diamond Sprite. When
    // they differ, the diamond is warped onto a 4-vertex Mesh — that
    // is what gives UO its 3-D isometric look (slopes, hills, stairs)
    // instead of looking like an aerial top-down map.
    const zTop    = z;
    const zRight  = textures.landAt(wx + 1, wy)?.z ?? z;
    const zLeft   = textures.landAt(wx,     wy + 1)?.z ?? z;
    const zBottom = textures.landAt(wx + 1, wy + 1)?.z ?? z;
    const cornersDiffer = (zTop !== zRight) || (zTop !== zLeft) || (zTop !== zBottom);
    // ClassicUO Land.ApplyStretch does NOT stretch every tile whose four
    // corner heights differ. It first requires a valid texmaps.mul entry;
    // wet/no-texmap land and missing texmaps remain ordinary flat art.
    // Stretching raw 44x44 land-art across the 35-Z cliff jumps around
    // Trinsic (1869,2750) produced the huge blue polygons reported by the
    // user: a single water/shore diamond was pulled over ~140 screen px,
    // and dozens of adjacent tiles combined into one blocky sheet.
    const landInfo = landEntry(assets.tiledata, id);
    const texId = landInfo?.texId | 0;
    const hasTexmap = texId > 0 && !!assets.texmapAtlas?.tiles?.[texId];
    // ClassicUO stretches every non-flat land tile with a valid texmap,
    // including the authored 25–35 Z escarpments around Trinsic. Flattening
    // those transitions leaves the lower water and upper bank disconnected,
    // exposing the blue scene background as large coastline holes.
    const cornerDelta = Math.max(zTop, zRight, zLeft, zBottom)
      - Math.min(zTop, zRight, zLeft, zBottom);
    // A valid texmap owns the complete four-corner surface even at a steep
    // coast/cliff transition. Flattening the tile above an arbitrary Z cap
    // disconnects the upper sand bank from the water and leaves the exact
    // row of floating diamonds visible around Britain (1516,1631). The
    // subdivided mesh below keeps steep surfaces stable without changing the
    // authored corner heights.
    const stretched = cornersDiffer && hasTexmap;
    // CUO chooses the smoother diagonal for AverageZ; a four-corner mean
    // makes shoreline land sort too high and exposes dark saw-teeth between
    // the z=-5 water statics and z=0 bank.
    const avgZ = stretched
      ? (Math.abs(zTop - zBottom) <= Math.abs(zLeft - zRight)
          ? ((zTop + zBottom) >> 1)
          : ((zLeft + zRight) >> 1))
      : z;

    const centerX = worldToScreenX(wx, wy);
    const centerY = worldToScreenY(wx, wy, 0);        // Z baked into yOffsets
    // Canonical CUO path (LandView.cs:58-92):
    //   stretched + texmap available  → DrawStretchedLand (warped 64×64 colour map)
    //   stretched + no texmap         → art.mul diamond, warped to slope
    //   flat                          → art.mul diamond, axis-aligned sprite
    // The art.mul bitmap already encodes the proper 44×44 diamond
    // pattern for the terrain (grass swirls, sand grain, etc.) so flat
    // tiles MUST use it — texmaps are square colour maps and warp
    // unpredictably across an axis-aligned diamond, producing the
    // pin-striped / blurry-grass look the user reported.
    if (stretched) {
      // For normal hills use the same art.mul diamond as neighbouring flat
      // land, mapped into square slope coordinates.  This is an exact
      // inverse-diamond UV transform: on a flat quad it reproduces the Sprite
      // pixel-for-pixel, while on a slope it follows the height field without
      // the unrelated cyan/noisy texmap band visible around Britain farms.
      // Wet terrain stays on texmaps: transparent shore/water diamonds can
      // otherwise open pinholes along their alpha edge.
      const gentleArt = cornerDelta <= GENTLE_ART_SLOPE_DELTA
        && ((landInfo?.flags ?? 0) & FLAG_WET) === 0;
      if (gentleArt) {
        const art = textures.resolve(0, id);
        const artTex = art.texture ?? await art.pending;
        if (artTex) {
          return makeStretchedLandArt(artTex, centerX, centerY, wx, wy, avgZ,
                                      zTop, zRight, zLeft, zBottom);
        }
      }
      // Canonical CUO LandView path: stretched terrain is sampled from
      // texmaps.mul (a square colour map whose corners map onto the four
      // land vertices). Raw art.mul diamonds are only for flat land.
      const tmTex = await textures.resolve(2, texId).pending;
      if (tmTex) {
        return makeStretchedTexmap(tmTex, centerX, centerY, wx, wy, avgZ,
                                   zTop, zRight, zLeft, zBottom);
      }
      // A page can disappear between manifest lookup and async load. Fall
      // through to flat art, matching CUO's invalid-texmap safety path.
    }
    {
      const art = textures.resolve(0, id);
      const tex = art.texture ?? await art.pending;
      if (tex) {
        const sp = acquireSprite(tex);
        sp.anchor.set(0.5, 0.5);
        const dryFlat = !cornersDiffer && !((landInfo?.flags ?? 0) & FLAG_WET);
        if (dryFlat && nativeDiamond(tex)) classicDiamonds.add(sp);
        sp.scale.set(flatLandScale(tex, dryFlat));
        sp.position.set(centerX, centerY - z * Z_STEP);
        // Coastline seam fix: water tiles (UO ocean range 0xA8..0xCC)
        // get a -1 zIndex bias so when they sit at the same iso row
        // as a shoreline grass tile, the grass wins the tie-break and
        // the seam looks clean. Without this two adjacent tiles at
        // (X+Y)=row had identical depth and Pixi sortChildren picked
        // them in insertion order (visually random per chunk re-mount).
        const isWater = id >= 0xA8 && id <= 0xCC;
        sp.zIndex = depthKey(wx, wy, z, LAYER_LAND) + (isWater ? -1 : 0);
        sp._worldX = wx | 0; sp._worldY = wy | 0; sp._worldZ = z | 0; sp._uoKind = 'land';
        // Preserve authored-delta diagnostics even when an abrupt cliff is
        // intentionally rendered as flat land art. Runtime QA can still
        // identify/measure the source tile without forcing unsafe geometry.
        sp._uoLandX = wx | 0;
        sp._uoLandY = wy | 0;
        sp._uoLandCornerDelta = cornerDelta;
        sp._uoLandTextureMode = 'flat-art';
        return sp;
      }
    }
    // Some flat land IDs are represented only by a texmap. Originals can
    // sample the authored square on the same diamond at the native elevation.
    if (!cornersDiffer && hasTexmap && assets.graphicsVersion === 'originals') {
      const texture = await textures.resolve(2, texId).pending;
      if (ORIGINALS_FILE.test(texture?._uoGfxV2File ?? '')) {
        const mesh = makeStretchedTexmap(texture, centerX, centerY, wx, wy, avgZ, zTop, zRight, zLeft, zBottom);
        mesh._uoLandTextureMode = 'flat-texmap';
        mesh.zIndex -= 1; // Preserve the missing art tile's depth bias.
        return mesh;
      }
    }
    // Fallback: colored diamond so we never leave a gap. 1-pixel
    // padding on each axis closes seams between adjacent diamonds when
    // the GPU samples them with anti-aliasing.
    const g = new Graphics();
    const color = landIdFallbackColor(id);
    const HW = TILE_HALF_W + 1;
    const HH = TILE_HALF_H + 1;
    if (stretched) {
      // Warped fill — same vertex math as makeStretchedLand below.
      g.poly([
        0,           -zTop    * Z_STEP - HH + TILE_HALF_H,
        HW,           -zRight * Z_STEP,
        0,            -zBottom * Z_STEP + HH + TILE_HALF_H,
        -HW,          -zLeft   * Z_STEP,
      ], true);
    } else {
      g.poly([0, -HH, HW, 0, 0, HH, -HW, 0], true);
    }
    g.fill({ color, alpha: 1 });
    g.position.set(centerX, centerY);
    g.zIndex = depthKey(wx, wy, avgZ, LAYER_LAND) - 1;
    g._worldX = wx | 0; g._worldY = wy | 0; g._worldZ = avgZ | 0; g._uoKind = 'land-fallback';
    return g;
  }

  async _mountStaticSprite(id, wx, wy, z, hue, lavaDecks, pavedPool, facet, textures = new ChunkTextureBatch(assets)) {
    const placedArt = assets.mapStaticPlacementTexture(facet, id, wx, wy, z);
    let tex = placedArt && await placedArt;
    if (!tex) {
      const art = textures.resolve(1, id);
      tex = art.texture ?? await art.pending;
    }
    if (!tex) return null;
    const centerX = worldToScreenX(wx, wy);
    const centerY = worldToScreenY(wx, wy, z);
    const flags = staticEntry(assets.tiledata, id)?.flags ?? 0;
    let clip;
    const lava = isOriginalsLavaPlane(id);
    const wet = (flags & FLAG_WET) !== 0;
    const acid = wet && isOriginalsAcidPlane(id);
    const pool = wet && isOriginalsPoolPlane(id);
    if ((lava || (wet && isShorelineStatic(id)) || acid || pool) && assets.graphicsVersion === 'originals'
        && ORIGINALS_FILE.test(tex._uoGfxV2File ?? '')) {
      // The four dark pavers cover the same full diamond at the same Z.
      // Drop the submerged base and its wave together.
      if (pool && pavedPool) return null;
      const landAt = (x, y) => assets.landAt(x, y);
      const role = landId => landEntry(assets.tiledata, seasonManager.remapLand(landId));
      const hasTexmap = texId => Boolean(assets.texmapAtlas?.tiles?.[texId]);
      if (lava) {
        clip = lavaOverlayMesh(tex.width, tex.height, wx, wy, z,
          (x, y) => lavaGround(landAt, role, hasTexmap, x, y, z), lavaDecks);
      } else {
        // Acid shares the solid-earth and submerged-liquid distinction used
        // for lava, but has the fixed wet-overlay footprint of the coast.
        const groundAt = acid ? lavaGround : shorelineGround;
        const ground = [];
        for (const [dx, dy] of SHORELINE_BACK_TILES) {
          const sample = groundAt(landAt, role, hasTexmap, wx + dx, wy + dy, z);
          if (sample) ground.push({ dx, dy, ...sample });
        }
        if (ground.length || (!acid && !pool)) clip = shorelineMesh(tex.width, tex.height, ground, LAND_MESH_SUBDIVISIONS, id);
      }
      if (clip && !clip.indices.length) return null;
    }
    const makeSprite = animated => {
      if (clip) {
        // The base and wave use the same fixed cutoff. The animated UVs live
        // in a separate buffer so scrolling them never alters the shoreline.
        const vertices = animated ? new Float32Array(clip.vertices) : clip.vertices;
        const uvs = animated ? new Float32Array(clip.uvs) : clip.uvs;
        const indices = animated ? new Uint32Array(clip.indices) : clip.indices;
        const mesh = acquireLandMesh(tex, vertices, uvs, indices);
        mesh.autoUpdate = false;
        mesh.onRender = null;
        mesh.position.set(centerX - tex.width / 2, centerY + TILE_HALF_H - tex.height);
        return mesh;
      }
      const sprite = acquireSprite(tex);
      sprite.anchor.set(0.5, 1);
      sprite.position.set(centerX, centerY + TILE_HALF_H);
      return sprite;
    };
    const sp = makeSprite(false);
    sp.zIndex = depthKey(wx, wy, z, LAYER_STATIC);
    sp._worldX = wx | 0; sp._worldY = wy | 0; sp._worldZ = z | 0; sp._uoKind = 'static';
    sp._uoStaticArt = id;
    const mode = hue ? artworkHueMode(hue, tex, tex._uoGfxV2 && Boolean(flags & FLAG_PARTIAL_HUE)) : 0;
    if (mode && assets.huesTexture && assets.huesMeta) applyHueTo(sp, hue, mode, assets.huesTexture, assets.huesMeta.count,
      { premultiplied: Boolean(tex._uoGfxV2) });
    // Track animated statics — `tick(now)` swaps their texture each frame.
    // CRITICAL: gate on tiledata TileFlag.Animation BEFORE consulting
    // animdata. The animdata.mul ships entries for many art ids that are
    // NOT tagged as animated in tiledata (0x154d water barrel has frames
    // but is just ArticleA), so animating every animdata row morphs
    // ordinary objects into unrelated art. CUO gates the same way via
    // `TileDataLoader.StaticData[Graphic].IsAnimated`.
    if (_shouldAnimateStaticGraphic(id)) {
      this._animated.push({ sprite: sp, baseId: id });
    }
    // ClassicUO `DrawStaticAnimated(..., isWet:true)` paints wet statics a
    // second time with a slow sine/cosine scale. UO rivers are primarily
    // 0x1797..0x17B2 wet STATICS at z=-5 laid over lower land, so animating
    // land ids alone does nothing. Keep the base sharp and add a low-alpha
    // centred overlay to get motion without the harsh shoreline overdraw of
    // two fully opaque browser sprites.
    if (wet && profileManager?.get?.('graphics.animatedWater') !== false) {
      const overlay = makeSprite(true);
      overlay.zIndex = sp.zIndex + 0.25;
      overlay.alpha = 0.18;
      if (mode && assets.huesTexture && assets.huesMeta) applyHueTo(overlay, hue, mode, assets.huesTexture, assets.huesMeta.count,
        { premultiplied: Boolean(tex._uoGfxV2) });
      sp._uoWaterOverlay = overlay;
      this._water.push({ sprite: sp, overlay, id, x:wx, y:wy, z, phase: ((wx * 17 + wy * 31) & 63) / 63,
        clipUVs: clip ? new Float32Array(clip.uvs) : null, lastUVUpdate: -Infinity });
    }
    // Register a point light for known emitters (torches, fireplaces,
    // lava, etc.). Stored on the sprite so chunk eviction can release.
    if (!this._destroyed) registerFixtureLight(sp, id, wx, wy, z);
    return sp;
  }

  /** Per-frame: re-resolve animated static textures. Cheap sync lookup
   *  when atlas pages are warm; async fallback is scheduled at most once
   *  per pending frame id. */
  tick(nowMs, wind = 0) {
    if (this._wind?.length && (wind || this._hadWind)) {
      for (const w of this._wind) {
        w.sprite.skew.x = wind * w.strength * (Math.sin(nowMs*.0017+w.phase) + .25*Math.sin(nowMs*.0041+w.phase));
      }
      this._hadWind = !!wind;
    }
    if (!this._animated.length && !this._water.length) return;
    if (this._water.length) {
      const t = nowMs / 1000;
      const intensity = Math.max(0, Math.min(2, Number(profileManager?.get?.('graphics.waterIntensity') ?? 1)));
      for (const w of this._water) {
        if (!w.overlay || w.overlay.destroyed) continue;
        const phase = t + w.phase * 0.7;
        const scaleX = 1 + intensity * (0.045 + Math.sin(phase) * 0.025);
        const scaleY = 1 + intensity * (0.035 + Math.cos(phase) * 0.018);
        if (!w.clipUVs) w.overlay.scale.set(scaleX, scaleY);
        else if (nowMs - w.lastUVUpdate >= 72) {
          const buffer = w.overlay.geometry.getBuffer('aUV');
          for (let i = 0; i < w.clipUVs.length; i += 2) {
            buffer.data[i] = 0.5 + (w.clipUVs[i] - 0.5) / scaleX;
            buffer.data[i + 1] = 1 + (w.clipUVs[i + 1] - 1) / scaleY;
          }
          buffer.update();
          w.lastUVUpdate = nowMs;
        }
        w.overlay.alpha = Math.min(0.35, intensity * (0.14 + (Math.sin(phase * 0.8) + 1) * 0.035));
      }
    }
    for (const a of this._animated) updateStaticAnimation(a, assets, nowMs);
  }

  destroy() {
    // Set BEFORE freeing sprites so any in-flight populate awaits drop
    // their resolved sprites instead of pushing them onto a now-orphan
    // parent. See populate() for the matching `if (this._destroyed)`
    // guards after each await point.
    this._destroyed = true;
    if (this._mapDoors) {
      for (const release of this._mapDoors) release();
      this._mapDoors = null;
    }
    this._cancelLandReveal();
    this._disposeChunkShimmer(true);
    for (const a of this._animated) a.sprite = null;
    this._animated.length = 0;
    this._water.length = 0;
    this._surfaceBeds = null;
    this._rootShadows = null;
    this._wind.length = 0;
    this._bridgeFaces.length = 0;
    if (this._caveHidden) restoreCaveLand(this);
    this.floorTiles.clear();
    this._tallStatics.length = 0;
    this._tallStaticsByTile.clear();
    this._foliage.length = 0;
    for (const sp of this._sprites) {
      // Sprites and stretched-land meshes have separate bounded pools.
      if (sp?._uoWaterOverlay) sp._uoWaterOverlay = null;
      releaseRenderObject(sp);
    }
    this._sprites.length = 0;
  }
}

/** Stretched-land mesh using a 64×64 texmaps.mul texture. The texmap
 *  is an *axis-aligned* square colour map (not a diamond) — UV (0,0)
 *  is the texture corner that maps to the diamond's TOP vertex, then
 *  going clockwise: (1,0)→Right, (1,1)→Bottom, (0,1)→Left. CUO does
 *  this implicitly via _cornerOffsetX/Y in Batcher2D.cs:263-274. */
export function makeStretchedTexmap(tex, centerX, centerY, wx, wy, depthZ,
                             zTop, zRight, zLeft, zBottom) {
  // Texmap UV — the four square corners go to the four diamond corners.
  // CUO _cornerOffsetX = {0,1,0,1}, _cornerOffsetY = {0,0,1,1} mapped to
  // Top/Right/Left/Bottom respectively (Batcher2D.cs:263-274).
  //
  // We pull half a texel off each edge. Texmaps are packed shoulder-to-
  // shoulder in a 2048×2048 atlas with NO padding, so a UV of exactly 1
  // would sample the FIRST pixel of the next cell (a different terrain
  // texture entirely), producing the "noisy grass" / colour-bleed
  // artefact visible on flat fields. Standalone CUO textures don't
  // need this because GPU CLAMP_TO_EDGE catches them — atlases force us
  // to inset manually.
  const tw = tex.frame?.width  ?? tex.width  ?? 64;
  const th = tex.frame?.height ?? tex.height ?? 64;
  const insetU = 0.5 / tw;
  const insetV = 0.5 / th;
  const meshData = buildSmoothLandMesh(
    zTop, zRight, zLeft, zBottom,
    (u, v) => [
      insetU + u * (1 - 2 * insetU),
      insetV + v * (1 - 2 * insetV),
    ],
  );
  const { vertices, uvs, indices } = meshData;
  const mesh = acquireLandMesh(tex, vertices, uvs, indices);
  // Disable Pixi's per-frame onRender callback. Land vertices are
  // immutable for the lifetime of the mesh, so the auto-update
  // callback (which reads `this.geometry.getBuffer('aPosition')`) just
  // wastes a call. More importantly, it crashes after destroy(): the
  // RenderGroup keeps the onRender entry one frame past removeChild
  // and `geometry` is already null. Setting onRender=null removes it
  // from the renderGroup callback list entirely.
  mesh.autoUpdate = false;
  mesh.onRender = null;
  mesh.position.set(centerX - TILE_HALF_W, centerY - TILE_HALF_H);
  mesh.zIndex = depthKey(wx, wy, depthZ, LAYER_LAND);
  // Tiny diagnostic payload used by the exact-coordinate browser smoke. It
  // also makes a live renderer dump identify which authored cliff produced a
  // mesh without retaining any atlas/image data.
  mesh._uoLandX = wx | 0;
  mesh._uoLandY = wy | 0;
  mesh._worldX = wx | 0;
  mesh._worldY = wy | 0;
  mesh._worldZ = depthZ | 0;
  mesh._uoKind = 'land-mesh';
  mesh._uoLandTextureMode = 'texmap';
  mesh._uoLandCornerDelta = Math.max(zTop, zRight, zLeft, zBottom)
    - Math.min(zTop, zRight, zLeft, zBottom);
  return mesh;
}

/** Map an art.mul land diamond onto a gentle slope.  Parameter-space corners
 * are top/right/left/bottom; the UV transform below maps them to the matching
 * midpoints of the 44x44 diamond instead of sampling its transparent square
 * corners. */
export function makeStretchedLandArt(tex, centerX, centerY, wx, wy, depthZ,
                              zTop, zRight, zLeft, zBottom) {
  const tw = tex.frame?.width ?? tex.width ?? TILE_W;
  const th = tex.frame?.height ?? tex.height ?? TILE_W;
  const insetU = 0.5 / Math.max(1, tw);
  const insetV = 0.5 / Math.max(1, th);
  const loU = insetU, hiU = 1 - insetU;
  const loV = insetV, hiV = 1 - insetV;
  const meshData = buildSmoothLandMesh(
    zTop, zRight, zLeft, zBottom,
    (u, v) => {
      // Inverse isometric diamond: square (u,v) -> art-diamond (x,y).
      const artU = 0.5 + 0.5 * u - 0.5 * v;
      const artV = 0.5 * u + 0.5 * v;
      return [loU + artU * (hiU - loU), loV + artV * (hiV - loV)];
    },
  );
  const mesh = acquireLandMesh(tex, meshData.vertices, meshData.uvs, meshData.indices);
  initialiseLandMesh(mesh, centerX, centerY, wx, wy, depthZ,
                     zTop, zRight, zLeft, zBottom, 'art');
  return mesh;
}

/** Build a small bilinear grid for a land tile.  UO stores four shared corner
 * heights.  Two giant triangles expose their internal fold; subdividing the
 * same field changes no authored corner and adds no fake elevation, it only
 * removes the visible diagonal. */
export function buildSmoothLandMesh(zTop, zRight, zLeft, zBottom, uvAt) {
  const n = LAND_MESH_SUBDIVISIONS;
  const side = n + 1;
  const vertices = new Float32Array(side * side * 2);
  const uvs = new Float32Array(side * side * 2);
  let p = 0;
  for (let row = 0; row <= n; row++) {
    const v = row / n;
    for (let col = 0; col <= n; col++) {
      const u = col / n;
      const topEdge = zTop + (zRight - zTop) * u;
      const bottomEdge = zLeft + (zBottom - zLeft) * u;
      const z = topEdge + (bottomEdge - topEdge) * v;
      vertices[p] = TILE_HALF_W * (1 + u - v);
      vertices[p + 1] = TILE_HALF_H * (u + v) - z * Z_STEP;
      const uv = uvAt(u, v);
      uvs[p] = uv[0];
      uvs[p + 1] = uv[1];
      p += 2;
    }
  }
  const indices = new Uint32Array(n * n * 6);
  // Match CUO's AverageZ decision: triangulate through the less severe
  // opposing-corner pair, avoiding a pronounced ridge on saddle tiles.
  const diagonalTopBottom = Math.abs(zTop - zBottom) <= Math.abs(zLeft - zRight);
  let q = 0;
  for (let row = 0; row < n; row++) {
    for (let col = 0; col < n; col++) {
      const a = row * side + col;
      const b = a + 1;
      const c = a + side;
      const d = c + 1;
      if (diagonalTopBottom) {
        indices[q++] = a; indices[q++] = b; indices[q++] = d;
        indices[q++] = a; indices[q++] = d; indices[q++] = c;
      } else {
        indices[q++] = a; indices[q++] = b; indices[q++] = c;
        indices[q++] = b; indices[q++] = d; indices[q++] = c;
      }
    }
  }
  return { vertices, uvs, indices };
}

export function initialiseLandMesh(mesh, centerX, centerY, wx, wy, depthZ,
                            zTop, zRight, zLeft, zBottom, textureMode) {
  mesh.autoUpdate = false;
  mesh.onRender = null;
  mesh.position.set(centerX - TILE_HALF_W, centerY - TILE_HALF_H);
  mesh.zIndex = depthKey(wx, wy, depthZ, LAYER_LAND);
  mesh._uoLandX = wx | 0;
  mesh._uoLandY = wy | 0;
  mesh._worldX = wx | 0;
  mesh._worldY = wy | 0;
  mesh._worldZ = depthZ | 0;
  mesh._uoKind = 'land-mesh';
  mesh._uoLandTextureMode = textureMode;
  mesh._uoLandCornerDelta = Math.max(zTop, zRight, zLeft, zBottom)
    - Math.min(zTop, zRight, zLeft, zBottom);
}

/** Hash a land id to a stable RGB colour. id=0 used to be black which
 *  produced visible diagonal gaps between chunks; we map it to ocean
 *  blue instead. */
export function landIdFallbackColor(id) {
  if (!id) return 0x143a5a;                            // empty → ocean
  if (id >= 0xA8 && id <= 0xCC) return 0x143a5a;       // ocean
  if (id >= 0xC0 && id <= 0xE0) return 0x4d3a20;       // dirt
  if (id >= 0x21B && id <= 0x230) return 0x5e5b54;     // stone
  if (id < 0x40) return 0x1c4a22;                      // grass-ish
  let h = ((id * 0x9E3779B1) ^ (id << 5)) >>> 0;
  return ((h & 0x7f) + 0x40) << 16 | (((h >>> 8) & 0x7f) + 0x60) << 8 | (((h >>> 16) & 0x7f) + 0x40);
}

/** Visual layer for items the server placed via 0x1A / 0xF3 / multis.
 *  Mounted alongside terrain chunks but evicted independently. */
export class WorldItemSprite {
  constructor(serial) {
    this.serial = serial >>> 0;
    /** @type {Sprite | null} */
    this.sprite = null;
    /** for multis, an array of additional sprites (one per child tile) */
    this.children = [];
    this.mountGeneration = 0;
  }
  destroy() {
    this.mountGeneration = ((this.mountGeneration | 0) + 1) >>> 0;
    if (this.sprite) {
      releaseRenderObject(this.sprite);
    }
    for (const c of this.children) {
      releaseRenderObject(c);
    }
    this.children.length = 0;
    this.sprite = null;
  }
}
