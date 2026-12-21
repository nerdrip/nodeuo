// Lazy UO asset orchestrator: metadata, atlases, ranged map blocks and caches.

import 'pixi.js/ktx2';
import { Assets, Texture, Rectangle, setKTXTranscoderPath } from 'pixi.js';
import { bus } from '../core/event-bus.js';
import { AsyncWorkPool, clientRuntimeProfile, ResourceTelemetry } from '../shared/runtime-governor.js';
import { canRenderWearables, isDeadBody, raceForBody } from '../shared/bodies.js';
import { staticArtEntry, staticArtId } from '../shared/tiledata.js';
import { fetchJsonVerified } from './asset-fetch.js';
import { FacetAssets } from './facet-assets.js';
import { trimClassicAtlases } from './classic-atlas-cache.js';
import { mobileStrip, prepareMobileStrip } from './classic-mobile-atlas.js';
import {
  classicPose, loadClassicPosePage, prepareClassicPoses, prepareCombatSheet, usesClassicCycle, warmClassicCycle,
} from './classic-poses.js';
import { applyAssetOverrideManifest, loadCustomMobileFrame, loadGraphicOverride } from './asset-overrides.js';
import { canPrepareGfxV2Image, graphicsVersion, disposeGfxV2Texture, trimOriginalTextures } from './gfxv2.js';
import { leafRoofPlacement } from './originals-roof-placements.js';
import { BODY_FALLBACK, genericMobileBody, idleAction, resolvedMobileBody } from './mobile-atlas.js';
import { animationAction, CLASSIC_COMBAT_BANK } from '@uo/protocol/animation';
import { classicEquipmentAction, equipmentAnimationBody, equipmentFrameAt, resolveEquipmentConversion } from './equipment-art.js';
import { validModelId } from './equipment-presentation.js';
import { originalCreatureDefinitionKey, originalTribalPaintReferenceBody } from './originals-creature-animations.js';
import { loadOriginalCreature } from './originals-creature-stream.js';
import {
  initializeCharacterCreation,
  initializeLogin,
  initializeWorld,
  loadWorldAssets,
} from './asset-initialization.js';

const BASE = '/assets';
setKTXTranscoderPath({
  jsUrl: `${BASE}/ktx/libktx.js`,
  wasmUrl: `${BASE}/ktx/libktx.wasm`,
});
const MOBILE_FRAME_CACHE_MAX = 8192;
const MOBILE_FRAME_CACHE_TRIM = 256;
const EQUIP_ANIM_CACHE_MAX = 8192;
const EQUIP_ANIM_CACHE_TRIM = 512;
const ATLAS_PRELOAD_MAX_PER_IDLE = 2;
const MOBILE_CYCLE_PREFETCH_CONCURRENCY = 2;
const ATLAS_PAGE_CACHE_MAX = 96;
const ATLAS_PAGE_CACHE_TRIM = 8;
// Upper-bound estimate for decoded GPU residency. PNG pages become RGBA8 on
// upload (4 bytes/pixel); KTX2 may use less, so this remains conservative.
const ATLAS_PAGE_CACHE_BUDGET_BYTES = 768 * 1024 * 1024;
const ATLAS_PAGE_CACHE_TRIM_BYTES = 64 * 1024 * 1024;
// Verified native long clocks with start 0 and an exact frame table.
const snowyFirSequence = [
  0, 1, 4, 5, ...Array(5).fill(6), 109, ...Array(5).fill(7), 8, 9, 10, ...Array(12).fill(0),
];
const ORIGINALS_LONG_STATIC_CLOCKS = new Map([
  [0x4ba9, { interval: 3, frames: [...snowyFirSequence, ...snowyFirSequence] }],
  [0xa725, { interval: 2, frames: [ // Gargish totem
    ...Array(23).fill(0), 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14,
    ...Array(13).fill(0), 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14,
  ] }],
  [0xadb2, { interval: 2, frames: [ // Pond frog, left start
    ...Array(15).fill(0), 1, 2, ...Array(13).fill(-9), -8, -7,
    ...Array(9).fill(-6), -5, -4, ...Array(18).fill(-3), -2, -1,
  ] }],
  [0xa005, { interval: 2, frames: [ // Valentine's table candle, followed by smoke
    ...Array.from({ length: 18 }, () => [0, 1, 2]).flat(), 3, 4, 5, 6, 7, 8, 9, 10,
  ] }],
]);

// The same numeric body and group can identify stock, creature and equipment art.
function mobileFrameCacheKey(body, action, direction, frame, artSource = 0) {
  return ((body & 0xfffff) * 0x1000000)
       + ((action & 0xff) << 16)
       + ((direction & 0xff) << 8)
       + (frame & 0xff)
       + artSource * 0x100000000000;
}

function equipAnimCacheKey(bodyType, itemId, fallbackHue, graphicsVersion) {
  // Bit 48 separates the pre-conversion Originals tracks from Classic.
  return (graphicsVersion === 'originals' ? 0x1000000000000 : 0)
       + ((bodyType & 0xffff) * 0x100000000)
       + ((itemId & 0xffff) * 0x10000)
       + (fallbackHue & 0xffff);
}

function waitForAssetIdle(timeout = 24) {
  if (typeof globalThis.requestIdleCallback === 'function') {
    return new Promise((resolve) => {
      globalThis.requestIdleCallback(resolve, { timeout });
    });
  }
  return new Promise((resolve) => setTimeout(resolve, 0));
}

class AssetManager extends FacetAssets {
  constructor() {
    super();
    this.graphicsVersion = graphicsVersion();
    this.gfxV2Stats = { requests: 0, decoded: 0, shared: 0, prepared: 0, failures: 0,
      liveTextures: 0, liveBytes: 0, peakBytes: 0, pngBytes: 0, evicted: 0, restored: 0 };
    this._gfxV2RetryAt = new Map();
    /** @type {{count:number,width:number,height:number,hues:any[]} | null} */
    this.huesMeta = null;
    /** @type {Texture | null} */
    this.huesTexture = null;
    /** @type {{landCount:number, staticCount:number, land:any[], statics:any[]} | null} */
    this.tiledata = null;
    /** @type {{count:number,pageCount:number,tileW:number,tileH:number,tilesPerRow:number,tiles:Record<number, any>} | null} */
    this.landAtlas = null;
    /** @type {{pageCount:number,atlasW:number,atlasH:number,tiles:Record<number, any>} | null} */
    this.staticAtlas = null;
    /** @type {{pageCount:number,atlasW:number,atlasH:number,tiles:Record<number, any>} | null} */
    this.gumpAtlas = null;
    /** @type {{pageCount:number,atlasW:number,atlasH:number,tiles:Record<number, any>} | null} */
    this.mobilesAtlas = null;
    /** Lazy, immutable mobile metadata shards keyed by their content-addressed file. */
    this._mobileShardLoads = new Map();
    this._cycleLoads = new Map();
    this._shardRetries = new Map();
    this._mobileLoadedShards = new Set();
    this._mobileFailedShards = new Set();
    this.mobileShardStats = { requested: 0, loaded: 0, failed: 0, bytes: 0 };
    /** @type {{pageCount:number,atlasW:number,atlasH:number,tiles:Record<number, any>} | null} */
    this.texmapAtlas = null;
    /** @type {{count:number, multis:Record<number, {id:number,x:number,y:number,z:number,visible:boolean}[]>} | null} */
    this.multis = null;
    /** @type {{count:number, entries:Record<number, {start:number,count:number,interval:number,frames:number[]}>} | null} */
    this.animdata = null;
    /** @type {Record<number, string> | null} cliloc id → text */
    this.cliloc = null;

    // Texture caches with a soft cap. Pixi reference-counts atlas pages,
    // but unbounded sub-region Textures still hold per-frame metadata; we
    // evict oldest when the cap is hit. Caps chosen empirically — 99% of
    // sessions stay below them.
    this._landTextures   = new Map(); // up to 4096
    this._staticTextures = new Map(); // up to 4096
    this._gumpTextures   = new Map(); // up to 2048
    this.mobileRevision = 0;
    this._mobileTextures = new Map(); // up to 8192 (packed body/action/dir/frame keys)
    this._texmapTextures = new Map(); // up to 1024
    this._equipAnimCache = new Map(); // packed art set/bodyType/itemId/fallbackHue -> { animBody, hue }
    this.mobileFrameStats = {
      calls: 0, hits: 0, misses: 0, pageMisses: 0, created: 0, cycles: 0, sharedCycles: 0,
      sampled: 0, totalSampleMs: 0, lastSampleMs: 0, maxSampleMs: 0,
      buckets: new Uint32Array(5),
    };
    this.assetPreloadStats = {
      jobs: 0, completed: 0, batches: 0, maxBatchSize: 0,
      concurrency: 0, maxPerIdle: 0,
    };
    this._landTextureLoads = new Map();
    this._staticTextureLoads = new Map();
    this._gumpTextureLoads = new Map();
    this._texmapTextureLoads = new Map();
    this._missingLandTextures = new Set();
    this._missingStaticTextures = new Set();
    this._missingGumpTextures = new Set();
    this._missingTexmapTextures = new Set();
    this._missingAssetCounts = new Map();
    this._placeholderTextures = new Map();
    this.runtimeProfile = clientRuntimeProfile;
    this.resourceTelemetry = new ResourceTelemetry();
    this._decodePool = new AsyncWorkPool(clientRuntimeProfile.decodeConcurrency);
    this._cursorCanvasCache = new Map(); // cursorName|scale → processed canvas
    /** @type {Map<string, Texture>} atlas page textures by 'land:N' / 'static:N' / 'gump:N' */
    this._atlasPages = new Map();
    /** @type {Map<string, Promise<Texture | null>>} */
    this._atlasPageLoads = new Map();
    /** @type {Map<string, Promise<void>>} in-flight unloads by atlas page key */
    this._atlasPageUnloads = new Map();
    /** @type {Map<string, number>} cached sub-textures currently retaining a page */
    this._atlasPageUseCounts = new Map();
    /** @type {Map<string, number>} conservative decoded GPU bytes per page */
    this._atlasPageBytes = new Map();
    /** Per-page evidence for atlas packing and prefetch decisions. This is
     * bounded by physical atlas page cardinality, not by rendered frames. */
    this._atlasPageTelemetry = new Map();
    /** Verdata-style remap tables. Populated by `applyPatches()` once
     *  init() pulls /assets/patches.json. Maps SOURCE id → REPLACEMENT id;
     *  consulted at the top of every texture lookup so a single JSON
     *  manifest can rebrand custom shard art without rebuilding atlases.
     *  Per-id `hueOverride` mappings are kept on a sibling Map. */
    this._patches = {
      gumps:   new Map(),    // gumpId → alt-gumpId
      statics: new Map(),    // itemId → alt-itemId
      hues:    new Map(),    // hueIdx → { rgb } user overlay (future use)
    };
    /** Per-shard decoded PNG overrides authored in Admin > Assets. */
    this._assetOverrides = {
      land: new Map(), static: new Map(), gump: new Map(), texmap: new Map(),
    };
    this._assetOverrideTiledataBase = { land: new Map(), static: new Map() };
    this._assetOverrideTiledataOwner = { land: null, static: null };
    this._assetOverrideMultiBase = new Map();
    this._assetOverrideMultiOwner = null;
    this._overrideTextureLoads = new Map();
    /** Custom mobile bodies are direct PNG frame cycles and deliberately live
     * outside the extracted UO atlas. Re-extraction can replace the native
     * atlas without changing these definitions or their textures. */
    this._customMobileBodies = new Map();
    this._customMobileTextureLoads = new Map();

    bus.on('assets:trim-inactive', () => this.trimInactiveResources());
  }

  async initLogin(opts = {}) { return initializeLogin(this, opts); }

  async initCharacterCreation() { return initializeCharacterCreation(this); }

  async init(opts = {}) { return initializeWorld(this, opts); }

  async _initWorld(opts = {}) { return loadWorldAssets(this, opts); }

  _invalidateMobileArt() {
    this.mobileRevision++;
    for (const value of this._mobileTextures.values()) this._releaseCachedTexture(value);
    this._mobileTextures.clear();
    this._customMobileTextureLoads.clear();
    this._cycleLoads.clear();
    this._equipAnimCache.clear();
  }

  configureMobileAtlas(atlas) {
    this._invalidateMobileArt();
    this.mobilesAtlas = atlas ? { ...atlas, bodies: { ...(atlas.bodies ?? {}) } } : null;
    this._classicPoses = null;
    this._classicMovement = null;
    this._classicCombat = null;
    this._classicPoseReady = prepareClassicPoses(this, this.mobilesAtlas);
    this._mobileShardLoads.clear();
    this._shardRetries.clear();
    this._mobileLoadedShards.clear();
    this._mobileFailedShards.clear();
    this.mobileShardStats = { requested: 0, loaded: 0, failed: 0, bytes: 0 };
    return this.mobilesAtlas;
  }

  _mobileShardRow(body) {
    const atlas = this.mobilesAtlas;
    if (!atlas?.shards || !Number.isInteger(atlas.shardSize)) return null;
    return atlas.shards[Math.floor((body | 0) / atlas.shardSize)] ?? null;
  }

  async _loadMobileShardForBody(body) {
    const atlas = this.mobilesAtlas;
    const row = this._mobileShardRow(body);
    if (!row?.file || this._mobileLoadedShards.has(row.file)) return !!row;
    if ((this._shardRetries.get(row.file) ?? 0) > performance.now()) return false;
    let job = this._mobileShardLoads.get(row.file);
    if (!job) {
      this.mobileShardStats.requested++;
      job = fetchJsonVerified(`${BASE}/${row.file}`, {
        sha256: row.sha256, bytes: Number(row.bytes),
      }).then((shard) => {
        if (atlas !== this.mobilesAtlas) return false;
        const expectedGroup = Math.floor((body | 0) / atlas.shardSize);
        if ((shard?.schemaVersion | 0) !== 1
          || shard.group !== expectedGroup
          || shard.shardSize !== this.mobilesAtlas.shardSize
          || !shard.bodies || typeof shard.bodies !== 'object') {
          throw new Error(`invalid mobile atlas shard ${row.file}`);
        }
        Object.assign(this.mobilesAtlas.bodies, shard.bodies);
        this._mobileLoadedShards.add(row.file);
        this._mobileFailedShards.delete(row.file);
        this._shardRetries.delete(row.file);
        this.mobileShardStats.loaded++;
        this.mobileShardStats.bytes += Number(row.bytes) || 0;
        return true;
      }).catch((error) => {
        if (atlas !== this.mobilesAtlas) return false;
        this._mobileFailedShards.add(row.file);
        // Keep a missing shard from generating a request for every sprite
        // on every frame. Successful reload and atlas replacement reset it.
        this._shardRetries.set(row.file, performance.now() + 1500);
        this.mobileShardStats.failed++;
        console.warn('[assets] mobile shard load failed:', row.file, error?.message ?? error);
        return false;
      }).finally(() => {
        if (this._mobileShardLoads.get(row.file) === job) this._mobileShardLoads.delete(row.file);
      });
      this._mobileShardLoads.set(row.file, job);
    }
    return job;
  }

  /** Load the requested logical body and every possible resolution target. */
  async ensureMobileBody(body, equipment = false) {
    if (!this.mobilesAtlas) return false;
    const requested = body | 0;
    let custom = this._specificMobileBody(requested, equipment);
    if (custom?.shard) {
      const revision = this.mobileRevision;
      await loadOriginalCreature(this, requested, custom);
      if (revision !== this.mobileRevision || this.graphicsVersion !== 'originals') return false;
      custom = this._specificMobileBody(requested, equipment);
      if (custom?.shard) return false;
    }
    if (custom && !custom.nativeFallback) return true;
    if (!this.mobilesAtlas.shards) return !!custom || !!this.mobilesAtlas.bodies?.[requested];
    const candidates = new Set([requested]);
    const alias = this.mobilesAtlas.aliases?.[requested];
    const aliasBody = alias?.body ?? alias?.trueBody;
    if (Number.isInteger(aliasBody)) candidates.add(aliasBody);
    const fallback = equipment === false ? BODY_FALLBACK[requested] : null;
    if (Number.isInteger(fallback)) candidates.add(fallback);
    const generic = equipment === false ? genericMobileBody(requested) : null;
    if (generic != null) candidates.add(generic);
    await Promise.all([...candidates].map((id) => this._loadMobileShardForBody(id)));
    return !!custom || !!this.mobilesAtlas.bodies?.[resolvedMobileBody(this.mobilesAtlas, requested)];
  }

  /**
   * Whether every metadata shard that can affect resolution of `body` has
   * already landed. A missing body before that point is only a transient miss
   * and must not be cached by the renderer as "this equipment has no art".
   */
  isMobileBodyMetadataReady(body, equipment = false) {
    const atlas = this.mobilesAtlas;
    if (!atlas) return false;
    const custom = this._specificMobileBody(body, equipment);
    if (custom?.shard) return false;
    if (custom && !custom.nativeFallback) return true;
    if (!atlas.shards) return true;

    const requested = body | 0;
    const candidates = new Set([requested]);
    const alias = atlas.aliases?.[requested];
    const aliasBody = alias?.body ?? alias?.trueBody;
    if (Number.isInteger(aliasBody)) candidates.add(aliasBody);
    const fallback = equipment === false ? BODY_FALLBACK[requested] : null;
    if (Number.isInteger(fallback)) candidates.add(fallback);

    for (const candidate of candidates) {
      const row = this._mobileShardRow(candidate);
      if (row?.file && !this._mobileLoadedShards.has(row.file)) return false;
    }
    return true;
  }

  /** Some equipment has item and paperdoll art without a world sprite. */
  isNonVisualEquipment(body, wearer = true) {
    // Archive jewelry and talismans may lack a mobtypes entry altogether.
    // Once their metadata is loaded, the presence of a renderable bank
    // determines whether they participate in a fitted world composition.
    return body >= 400 && this.isMobileBodyMetadataReady(body, wearer) && !this._mobileBodyEntry(body, wearer);
  }

  async prefetchMobileBodies(bodies) {
    await Promise.all([...new Set(bodies ?? [])].map((body) => this.ensureMobileBody(body)));
  }

  /** Resolve a multi id (house/boat/etc.) to its tile list, or null. */
  multiTiles(multiId) {
    return this.multis?.multis?.[multiId] ?? null;
  }

  /** Reverse-lookup: graphic id → house component role. Mirrors what
   *  CUO `HouseCustomizationManager.SeekGraphicInCustomHouseObjectListWithCategory`
   *  does — given any wall/door/floor/stair/roof/misc/teleporter graphic
   *  the player can place via the housing system, return its role label.
   *
   *  Used by tile-renderer (roof-cut-off confirmation), doors.js (auto-
   *  detect door pieces without a hand-curated list), and house-manager
   *  (bounds inference). Built lazily on first call.
   *
   *  Returns one of: 'wall', 'door', 'floor', 'stair', 'roof', 'misc',
   *  'teleporter', or `null` when the graphic isn't in any housedata
   *  table. */
  houseRole(graphicId) {
    if (!this.housedata) return null;
    if (!this._houseRoleMap) this._buildHouseRoleMap();
    return this._houseRoleMap.get(graphicId | 0) ?? null;
  }

  /** Door piece lookup. Housedata stores 8 CLOSED facings/hinges for
   *  each door style. Runtime open art is `closedId + 1`, so callers
   *  should use this to identify the closed style/piece, not as an
   *  open/closed flag. Returns `{ category, pieceIdx }` or null.
   *
   *  Mirrors CUO's `HouseCustomizationManager.Doors` array iteration
   *  used by `BaseDoor.OnClick`. Replaces our hand-curated 17-entry
   *  table in apps/scripts/src/items/doors.js. */
  doorPiece(graphicId) {
    if (!this.housedata?.doors) return null;
    if (!this._doorPieceMap) this._buildDoorPieceMap();
    return this._doorPieceMap.get(graphicId | 0) ?? null;
  }

  /** Suppinfo lookup — returns the per-graphic adjacency / support entry
   *  from `suppinfo.txt` (1900 entries). Used by walkability to confirm
   *  whether a tile can support a standing mobile (`directSupports !== 0`).
   *
   *  Returns `{ top, bottom, directSupports, cangoW, cangoN, cangoNWC,
   *  adjUN, adjLN, adjUE, adjLE, adjUS, adjLS, adjUW, adjLW }` or null. */
  suppInfo(graphicId) {
    if (!this.housedata?.suppinfo) return null;
    if (!this._suppInfoMap) this._buildSuppInfoMap();
    return this._suppInfoMap.get(graphicId | 0) ?? null;
  }

  _buildSuppInfoMap() {
    /** @type {Map<number, any>} */
    const map = new Map();
    for (const e of this.housedata?.suppinfo ?? []) {
      if (Number.isFinite(e?.tileNumber)) map.set(e.tileNumber | 0, e);
    }
    this._suppInfoMap = map;
  }

  /** Get the 8 CLOSED pieces for a door category id. */
  doorCategoryPieces(category) {
    return this.housedata?.doors?.find?.((c) => c.category === category)?.styles?.[0]?.pieces ?? null;
  }

  _buildHouseRoleMap() {
    /** @type {Map<number, string>} */
    const map = new Map();
    const add = (role, list) => {
      if (!Array.isArray(list)) return;
      for (const cat of list) {
        for (const style of cat.styles ?? []) {
          for (const piece of style.pieces ?? []) {
            if (piece > 0 && !map.has(piece)) map.set(piece, role);
          }
        }
      }
    };
    add('wall',       this.housedata?.walls);
    add('door',       this.housedata?.doors);
    add('floor',      this.housedata?.floors);
    add('stair',      this.housedata?.stairs);
    add('roof',       this.housedata?.roofs);
    add('misc',       this.housedata?.misc);
    add('teleporter', this.housedata?.teleprts);
    this._houseRoleMap = map;
  }

  _buildDoorPieceMap() {
    /** @type {Map<number, {category:number, pieceIdx:number}>} */
    const map = new Map();
    for (const cat of this.housedata?.doors ?? []) {
      for (const style of cat.styles ?? []) {
        const pieces = style.pieces ?? [];
        for (let i = 0; i < pieces.length; i++) {
          const g = pieces[i] | 0;
          if (g > 0 && !map.has(g)) map.set(g, { category: cat.category, pieceIdx: i });
        }
      }
    }
    this._doorPieceMap = map;
  }

  /** Compute the *current* animated graphic for a static id. Mirrors
   *  CUO AnimDataLoader.CalculateCurrentGraphic(). Returns the original
   *  id if the tile is not in the animation table.
   *
   *  DEFENSIVE clamps:
   *    - Unverified records suppress offsets outside ±32 and limit
   *      long tables to 16 steps. Extraction garbage can otherwise show
   *      unrelated art. A verified native table preserves every slot,
   *      including the snowy fir's separate frame at 0x4C16. */
  currentAnimatedGraphic(graphicId, nowMs) {
    const e = this.animdata?.entries?.[graphicId];
    if (!e || e.count <= 0) return graphicId;
    let count = e.count | 0;
    const frames = e.frames;
    const known = count >= 60 && this.graphicsVersion === 'originals'
      ? ORIGINALS_LONG_STATIC_CLOCKS.get(graphicId) : undefined;
    const verified = known && e.count === known.frames.length && e.interval === known.interval && e.start === 0
      && Array.isArray(frames) && frames.length === known.frames.length
      && known.frames.every((offset, i) => frames[i] === offset);
    if (count >= 60 && !verified) {
      let last = 0;
      for (let i = 0; i < frames.length; i++) {
        if (frames[i] !== 0) last = i + 1;
      }
      count = Math.min(16, Math.max(1, last));
    }
    // CUO `Game/Managers/AnimatedStaticsManager.cs:67,91-93`:
    //   `delay = ITEM_EFFECT_ANIMATION_DELAY (50) * 2 = 100 ms`
    //   `next  = delay * FrameInterval`
    // We used to multiply by 50 → animated flames / candles / moongates
    // looped twice as fast as on real UO. Per-frame factor is 100 ms.
    // A zero interval uses the same default delay as interval one.
    const intervalMs = Math.max(1, e.interval | 0) * 100;
    const frame = Math.floor(nowMs / intervalMs) % count;
    const off = frames[frame] | 0;
    const safeOff = !verified && (off > 32 || off < -32) ? 0 : off;
    return graphicId + safeOff;
  }

  // ---------------------------------------------------------------------
    // Cursors — paint a named cursor sprite onto a 2D canvas.

  /** Resolve a cursor entry by name (e.g. `'walk-n'`, `'target-neutral'`,
   *  `'default'`). Returns `{ x, y, w, h, hotspotX, hotspotY }` or null. */
  cursorMeta(name) {
    return this.originalCursorMeta(name) ?? this.cursorsManifest?.cursors?.[name] ?? null;
  }

  originalCursorMeta(name) {
    if (this.graphicsVersion !== 'originals') return null;
    return this._originalsCursorAtlas?.atlas.cells[name] ?? null;
  }

  /** Paint a named cursor sprite into a cached canvas. Returns
   *  the canvas (callers can append to a DOM div for follow-mouse use)
   *  or null if the manifest / atlas isn't loaded yet.
   *
   *  Bigger than the source by `scale` (default 1) — cursor sprites
   *  are tiny (16×16 to 32×32) and look pixelated at native size on
   *  high-DPI screens. `scale = 2` gives a comfortable size without
   *  losing UO's pixel-art feel.
   */
  paintCursor(name, scale = 2) {
    const original = this.originalCursorMeta(name);
    const cacheKey = `${original ? 'originals' : 'classic'}|${name}|${scale}`;
    const cached = this._cursorCanvasCache.get(cacheKey);
    if (cached) return cached;
    if (original) {
      const { atlas, image } = this._originalsCursorAtlas;
      const { x, y, w, h } = original;
      const canvas = document.createElement('canvas');
      canvas.width = w * scale;
      canvas.height = h * scale;
      canvas.style.width = `${canvas.width / atlas.scale}px`;
      canvas.style.height = `${canvas.height / atlas.scale}px`;
      canvas.style.imageRendering = 'auto';
      const ctx = canvas.getContext('2d');
      if (!ctx) return null;
      ctx.drawImage(image, x, y, w, h, 0, 0, canvas.width, canvas.height);
      this._cursorCanvasCache.set(cacheKey, canvas);
      return canvas;
    }
    const meta = this.cursorMeta(name);
    if (!meta || !this.cursorsImage) return null;
    if (!this.cursorsImage.complete || this.cursorsImage.naturalWidth === 0) {
      // Atlas image still loading — caller should retry next frame.
      return null;
    }
    // Two-step paint:
    //   1. Blit the source slice 1:1 into a small scratch canvas so we
    //      can post-process pixel data (drop UO's blue "shadow" pixels
    //      that bleed around several cursor sprites).
    //   2. Upsample to the final size with imageSmoothingEnabled=false
    //      so the pixel-art stays crisp.
    const scratch = document.createElement('canvas');
    scratch.width = meta.w; scratch.height = meta.h;
    const sctx = scratch.getContext('2d');
    if (!sctx) return null;
    sctx.imageSmoothingEnabled = false;
    sctx.drawImage(this.cursorsImage, meta.x, meta.y, meta.w, meta.h, 0, 0, meta.w, meta.h);
    try {
      const img = sctx.getImageData(0, 0, meta.w, meta.h);
      const px = img.data;
      // UO art uses a dark-blue / dark-purple shadow band around many
      // cursor sprites. Drop any
      // pixel where blue dominates by a wide margin AND overall
      // brightness is low — that's the shadow halo, not real cursor
      // colour. We only touch pixels that aren't already transparent.
      // Also strip decorative green dots from walk cursors where green dominates by
      // a wide margin AND red/blue are low. Same threshold logic.
      for (let i = 0; i < px.length; i += 4) {
        if (px[i + 3] === 0) continue;
        const r = px[i], g = px[i + 1], b = px[i + 2];
        // Strong blue + dark = halo. Threshold tuned conservatively so
        // legitimate blue ink (target-self crystal) survives.
        if (b > 60 && r < 40 && g < 40 && (b - r) > 30 && (b - g) > 30) {
          px[i + 3] = 0;
          continue;
        }
        // Strong green-only = decorative direction dot on walk-cursors.
        // target-beneficial sprite has lighter green ink so we gate
        // on r/b being low to avoid clipping that.
        if (g > 80 && r < 40 && b < 40 && (g - r) > 40 && (g - b) > 40) {
          px[i + 3] = 0;
        }
      }
      sctx.putImageData(img, 0, 0);
    } catch { /* CORS-tainted canvas; skip the post-process */ }
    const w = meta.w * scale;
    const h = meta.h * scale;
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(scratch, 0, 0, meta.w, meta.h, 0, 0, w, h);
    this._cursorCanvasCache.set(cacheKey, canvas);
    return canvas;
  }

  // ---------------------------------------------------------------------
  // Cliloc — numbered string lookup with `~N_arg~` interpolation.

  /**
   * Resolve a cliloc id to text. Optional `args` is the tab-delimited
   * argument list ServUO sends in 0xC1 / 0xCC; placeholders look like
   * `~1_THING~` / `~2_VERB~` and are replaced positionally. Falls back
   * to the literal `#NNNN` placeholder when the entry is missing.
   *
   * @param {number} id
   * @param {string} [args]
   */
  cl(id, args = '') {
    const text = this.cliloc?.[id];
    if (!text) return `#${id}`;
    if (!args) return text;
    const parts = args.split('\t');
    return text.replace(/~(\d+)_[^~]*~/g, (_m, n) => {
      const i = parseInt(n, 10) - 1;
      return parts[i] ?? '';
    });
  }

  // ---------------------------------------------------------------------
  // Land / static / gump → Pixi Texture

  /** Cap a cache map by evicting the oldest key once `max` is reached.
   *  Map insertion preserves insertion order, so the first key is the LRU. */
  _capCache(map, max) {
    if (map.size <= max) return;
    while (map.size > max) {
      const k = map.keys().next().value;
      const t = map.get(k);
      this._releaseCachedTexture(t);
      map.delete(k);
      this.resourceTelemetry.note(this._cacheKind(map), 'evict');
    }
  }

  _cacheKind(map) {
    if (map === this._landTextures) return 'land';
    if (map === this._staticTextures) return 'static';
    if (map === this._gumpTextures) return 'gump';
    if (map === this._mobileTextures) return 'anim';
    if (map === this._texmapTextures) return 'texmap';
    return 'unknown';
  }

  _cacheLimit(kind, fallback) {
    if (kind === 'mobile') return this.runtimeProfile?.cacheLimits?.anim
      ?? this.runtimeProfile?.cacheLimits?.mobile ?? fallback;
    return this.runtimeProfile?.cacheLimits?.[kind] ?? fallback;
  }

  _releaseCachedTexture(value) {
    const texture = value?.texture ?? value;
    const pageKey = texture?._uoAtlasPageKey;
    const dispose = () => {
      if (texture?._uoGfxV2) { disposeGfxV2Texture(this, texture); return; }
      try { texture?.destroy?.(false); } catch { /* ignore */ }
      if (!pageKey) return;
      const refs = Math.max(0, (this._atlasPageUseCounts.get(pageKey) || 0) - 1);
      if (refs === 0) this._atlasPageUseCounts.delete(pageKey);
      else this._atlasPageUseCounts.set(pageKey, refs);
    };
    // Never invalidate a texture underneath a visible pooled Sprite.
    // SpritePool invokes this callback after its final live assignment
    // releases the texture; until then the atlas page remains protected.
    if ((texture?._uoLiveSpriteRefs | 0) > 0) {
      texture._uoDisposeWhenUnused = dispose;
      return;
    }
    dispose();
  }

  /** Move a cache hit to the back of the Map so `_capCache` evicts the
   *  least recently used sub-texture instead of whichever id was inserted
   *  first during login/chunk bootstrap. */
  _touchCache(map, key, value) {
    if (!value || !map.has(key)) return value;
    this.resourceTelemetry.note(this._cacheKind(map), 'hit');
    map.delete(key);
    map.set(key, value);
    const texture = value.texture ?? value;
    if (texture._uoGfxV2Image) texture._uoGfxV2Image.usedAt = performance.now();
    this._touchAtlasPageForCached(value);
    return value;
  }

  _atlasPageKey(kind, pageIndex) {
    if (kind === 'poses') return pageIndex.key;
    return `${kind}:${pageIndex | 0}`;
  }

  _touchAtlasPageKey(key) {
    const tex = this._atlasPages.get(key);
    if (!tex) return null;
    const telemetry = this._atlasPageTelemetry.get(key);
    if (telemetry) { telemetry.touches++; telemetry.lastUsedAt = Date.now(); }
    this._atlasPages.delete(key);
    this._atlasPages.set(key, tex);
    return tex;
  }

  _getAtlasPageSync(kind, pageIndex) {
    return this._touchAtlasPageKey(this._atlasPageKey(kind, pageIndex));
  }

  _registerSubTexture(tex, pageKey) {
    if (!tex || !pageKey) return tex;
    tex._uoAtlasPageKey = pageKey;
    this._atlasPageUseCounts.set(pageKey, (this._atlasPageUseCounts.get(pageKey) || 0) + 1);
    this._touchAtlasPageKey(pageKey);
    return tex;
  }

  _touchAtlasPageForCached(value) {
    const tex = value?.texture ?? value;
    const key = tex?._uoAtlasPageKey;
    if (key) this._touchAtlasPageKey(key);
  }

  _atlasBytesTotal() {
    let total = 0;
    for (const key of this._atlasPages.keys()) total += this._atlasPageBytes.get(key) || 0;
    return total;
  }

  _capAtlasPages(max = this.runtimeProfile?.atlasPages ?? ATLAS_PAGE_CACHE_MAX, protectedKey = null) {
    let bytes = this._atlasBytesTotal();
    const byteLimit = this.runtimeProfile?.atlasBytes ?? ATLAS_PAGE_CACHE_BUDGET_BYTES;
    const overCount = this._atlasPages.size > max;
    const overBytes = bytes > byteLimit;
    if (!overCount && !overBytes) return;
    const target = Math.max(0, max - ATLAS_PAGE_CACHE_TRIM);
    const byteTarget = Math.max(0, byteLimit - Math.min(ATLAS_PAGE_CACHE_TRIM_BYTES, byteLimit / 4));
    for (const key of this._atlasPages.keys()) {
      if (this._atlasPages.size <= target && bytes <= byteTarget) break;
      // The caller is about to create a sub-texture from this freshly loaded
      // page. Evicting it here returned a Texture that the sync lookup could
      // no longer find on the very next line, causing an endless reload loop.
      if (key === protectedKey) continue;
      const size = this._atlasPageBytes.get(key) ?? 0;
      if (this._unloadAtlasPage(key)) bytes -= size;
    }
  }

  _unloadAtlasPage(key) {
    if (this._atlasPageUseCounts.get(key) || this._atlasPageLoads.has(key) || this._atlasPageUnloads.has(key)) return false;
    const tex = this._atlasPages.get(key);
    if (!tex) return false;
    this._atlasPages.delete(key);
    this._atlasPageBytes.delete(key);
    // Discard local copies, but retain download counts across evictions.
    const stats = this._atlasPageTelemetry.get(key);
    if (stats?.compact && !stats.loads) this._atlasPageTelemetry.delete(key);
    const url = tex._uoAtlasPageUrl;
    if (url) {
      const unload = Assets.unload(url)
        .catch(e => console.warn(`[assets] atlas page unload failed ${key}`, e?.message ?? e))
        .finally(() => this._atlasPageUnloads.delete(key));
      this._atlasPageUnloads.set(key, unload);
    } else {
      try { tex.destroy?.(true); } catch { /* ignore */ }
      tex._uoPoseBitmap?.close();
    }
    return true;
  }

  get atlasPageStats() {
    let used = 0, payloadBytes = 0;
    for (const [key, page] of this._atlasPages) {
      if ((this._atlasPageUseCounts.get(key) || 0) > 0) used++;
      // CompressedSource keeps each transcoded mip as a typed array.
      // Browser-backed images have no portable byte size, so use RGBA8.
      const levels = page.source?.resource;
      payloadBytes += Array.isArray(levels) && levels.length && levels.every(v => v?.byteLength > 0)
        ? levels.reduce((sum, level) => sum + level.byteLength, 0) : (this._atlasPageBytes.get(key) ?? 0);
    }
    const telemetry = [...this._atlasPageTelemetry.values()];
    return {
      pages: this._atlasPages.size,
      used,
      unused: this._atlasPages.size - used,
      unloading: this._atlasPageUnloads.size,
      limit: this.runtimeProfile?.atlasPages ?? ATLAS_PAGE_CACHE_MAX,
      estimatedBytes: this._atlasBytesTotal(),
      payloadBytes,
      loads: telemetry.reduce((sum, row) => sum + (row.loads ?? 1), 0),
      compactPages: telemetry.filter(row => row.compact && this._atlasPages.has(row.key)).length,
      travelTarget: this.runtimeProfile?.classicAtlasBytes,
      byteLimit: this.runtimeProfile?.atlasBytes ?? ATLAS_PAGE_CACHE_BUDGET_BYTES,
      overByteBudget: this._atlasBytesTotal() > (this.runtimeProfile?.atlasBytes ?? ATLAS_PAGE_CACHE_BUDGET_BYTES),
      transferredBytes: telemetry.reduce((sum, row) => sum + row.transferredBytes, 0),
      loadMs: Number(telemetry.reduce((sum, row) => sum + row.loadMs, 0).toFixed(2)),
      formats: telemetry.reduce((out, row) => { out[row.format] = (out[row.format] ?? 0) + 1; return out; }, {}),
      // Top pages make the admin heatmap useful without uploading a giant
      // per-frame trace. Zero-touch rows reveal wasted prefetches.
      hotPages: telemetry.slice().sort((a, b) => b.touches - a.touches).slice(0, 32).map((row) => ({ ...row })),
      wastedPrefetches: telemetry.filter((row) => row.prefetched && row.touches === 0).length,
    };
  }

  _noteMissingTexture(kind, id, set) {
    const numericId = id | 0;
    if (set.has(numericId)) return;
    set.add(numericId);
    const key = `${kind}:${numericId}`;
    const prev = this._missingAssetCounts.get(key);
    this._missingAssetCounts.set(key, {
      kind,
      id: numericId,
      count: (prev?.count ?? 0) + 1,
    });
    this.resourceTelemetry.missing(kind, numericId);
  }

  get missingAssetStats() {
    const top = [...this._missingAssetCounts.values()]
      .sort((a, b) => (b.count - a.count) || a.kind.localeCompare(b.kind) || (a.id - b.id));
    const byKind = Object.create(null);
    for (const entry of top) byKind[entry.kind] = (byKind[entry.kind] | 0) + 1;
    return {
      total: top.length,
      byKind,
      top: top.slice(0, 16).map((entry) => ({ ...entry })),
    };
  }

  clearMissingAssetStats() {
    this._missingAssetCounts.clear();
  }

  /** Deterministic placeholder per resource kind and size. Missing assets
   * remain visually stable across frames and never masquerade as another
   * body/item. The diagnostic catalog still records the original id. */
  placeholderTexture(kind, width = 32, height = 32) {
    const w = Math.max(4, Math.min(256, width | 0 || 32));
    const h = Math.max(4, Math.min(256, height | 0 || 32));
    const key = `${String(kind)}:${w}x${h}`;
    if (this._placeholderTextures.has(key)) return this._placeholderTextures.get(key);
    if (typeof document === 'undefined') return Texture.WHITE;
    const palette = { land: ['#18384b', '#376477'], static: ['#342b3e', '#8a7198'],
      gump: ['#292b30', '#9a8b67'], mobile: ['#392829', '#a66e6e'], texmap: ['#28362e', '#6f927d'] };
    const [fill, edge] = palette[kind] ?? ['#2d3035', '#888e97'];
    const canvas = document.createElement('canvas'); canvas.width = w; canvas.height = h;
    const ctx = canvas.getContext('2d'); ctx.fillStyle = fill; ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = edge; ctx.lineWidth = Math.max(1, Math.round(Math.min(w, h) / 16));
    ctx.strokeRect(.5, .5, w - 1, h - 1); ctx.beginPath(); ctx.moveTo(3, 3); ctx.lineTo(w - 3, h - 3); ctx.moveTo(w - 3, 3); ctx.lineTo(3, h - 3); ctx.stroke();
    const texture = Texture.from(canvas); texture._uoPlaceholderKind = String(kind);
    this._placeholderTextures.set(key, texture); return texture;
  }

  diagnosticsSnapshot() {
    return {
      profile: this.runtimeProfile,
      atlas: this.atlasPageStats,
      caches: {
        land: this._landTextures.size, static: this._staticTextures.size,
        gump: this._gumpTextures.size, mobile: this._mobileTextures.size,
        texmap: this._texmapTextures.size,
      },
      missing: this.missingAssetStats,
      telemetry: this.resourceTelemetry.snapshot(),
      preload: { ...this.assetPreloadStats },
      originals: { ...this.gfxV2Stats },
      originalCreatures: { ...this._creatureStats },
      decodePool: { ...this._decodePool.stats, limit: this._decodePool.limit },
    };
  }

  trimTravelTextures(now) {
    if (this.graphicsVersion === 'originals') trimOriginalTextures(this, now);
    else if (this.graphicsVersion === 'classic') trimClassicAtlases(this, now);
  }

  /** Release cold, unreferenced resources after a long-hidden tab. */
  trimInactiveResources() {
    trimOriginalTextures(this, performance.now(), true);
    if (this.graphicsVersion === 'classic') trimClassicAtlases(this, performance.now(), true);
    for (const [kind, map] of [
      ['land', this._landTextures], ['static', this._staticTextures],
      ['gump', this._gumpTextures], ['mobile', this._mobileTextures],
      ['texmap', this._texmapTextures],
    ]) this._capCache(map, Math.max(64, Math.floor(this._cacheLimit(kind, map.size) / 2)));
    this._capAtlasPages(Math.max(16, Math.floor((this.runtimeProfile?.atlasPages ?? 96) / 2)));
    return this.diagnosticsSnapshot();
  }

  /** Get a Pixi Texture for a land tile id. Returns null if not in atlas. */
  async landTexture(id) {
    id = id | 0;
    let tex = this._landTextures.get(id);
    if (tex) return this._touchCache(this._landTextures, id, tex);
    const override = await this._loadGraphicOverride(
      'land', id, this._landTextures, this._cacheLimit('land', 4096),
    );
    if (override) return override;
    this.resourceTelemetry.note('land', 'miss');
    if (this._missingLandTextures.has(id)) return null;
    const pending = this._landTextureLoads.get(id);
    if (pending) return pending;
    const meta = this.landAtlas?.tiles[id];
    if (!meta) {
      this._noteMissingTexture('land', id, this._missingLandTextures);
      return null;
    }
    const load = (async () => {
      const page = await this._loadAtlasPage('land', meta.page);
      if (!page) return null;
      const cached = this._landTextures.get(id);
      if (cached) return this._touchCache(this._landTextures, id, cached);
      tex = new Texture({
        source: page.source,
        frame: new Rectangle(meta.u, meta.v, this.landAtlas.tileW, this.landAtlas.tileH),
      });
      this._registerSubTexture(tex, page._uoAtlasPageKey);
      this._landTextures.set(id, tex);
      this._capCache(this._landTextures, this._cacheLimit('land', 4096));
      return tex;
    })();
    this._landTextureLoads.set(id, load);
    try {
      return await load;
    } finally {
      if (this._landTextureLoads.get(id) === load) this._landTextureLoads.delete(id);
    }
  }

  /** Synchronous land-art resolver for chunk mount hot paths. Returns
   *  null when the atlas page is not resident yet; callers can then fall
   *  back to async `landTexture()`. */
  landTextureSync(id) {
    id = id | 0;
    let tex = this._landTextures.get(id);
    if (tex) return this._touchCache(this._landTextures, id, tex);
    if (this._assetOverrides?.land?.has(id)) return null;
    this.resourceTelemetry.note('land', 'miss');
    if (this._missingLandTextures.has(id)) return null;
    const meta = this.landAtlas?.tiles[id];
    if (!meta) {
      this._noteMissingTexture('land', id, this._missingLandTextures);
      return null;
    }
    const page = this._getAtlasPageSync('land', meta.page);
    if (!page) return null;
    tex = new Texture({
      source: page.source,
      frame: new Rectangle(meta.u, meta.v, this.landAtlas.tileW, this.landAtlas.tileH),
    });
    this._registerSubTexture(tex, page._uoAtlasPageKey);
    this._landTextures.set(id, tex);
    this._capCache(this._landTextures, this._cacheLimit('land', 4096));
    return tex;
  }

  /** Apply a verdata-style patch manifest. Shape:
   *    { gumps: { "0x08AC": 0x08B0 }, statics: { ... }, hues: { ... } }
   *  Numeric keys parsed via Number() so both `"0x08AC"` and `2220`
   *  shapes work. Patches are additive — calling again merges. */
  applyPatches(patches) {
    if (!patches || typeof patches !== 'object') return;
    const parseId = (k) => {
      if (typeof k === 'number') return k | 0;
      const s = String(k).trim();
      if (s.startsWith('0x') || s.startsWith('0X')) return parseInt(s, 16) | 0;
      return parseInt(s, 10) | 0;
    };
    const mergeIdMap = (target, src) => {
      if (!src) return;
      for (const [k, v] of Object.entries(src)) {
        target.set(parseId(k), parseId(v));
      }
    };
    mergeIdMap(this._patches.gumps,   patches.gumps);
    mergeIdMap(this._patches.statics, patches.statics);
    if (patches.hues && typeof patches.hues === 'object') {
      for (const [k, v] of Object.entries(patches.hues)) {
        this._patches.hues.set(parseId(k), v);   // raw rgb override blob
      }
    }
    // Drop any already-resolved textures whose source ids were just
    // remapped — otherwise the cached texture wins on the next lookup
    // and the patch never takes effect.
    if (patches.gumps) {
      for (const k of Object.keys(patches.gumps)) {
        const id = parseId(k);
        this._releaseCachedTexture(this._gumpTextures.get(id));
        this._gumpTextures.delete(id);
        this._gumpTextureLoads.delete(id);
        this._missingGumpTextures.delete(id);
      }
    }
    if (patches.statics) {
      for (const k of Object.keys(patches.statics)) {
        const id = parseId(k);
        this._releaseCachedTexture(this._staticTextures.get(id));
        this._staticTextures.delete(id);
        this._staticTextureLoads.delete(id);
        this._missingStaticTextures.delete(id);
      }
    }
  }

  /** Install same-id PNG replacements produced by the admin asset editor.
   * They remain separate from remaps so removing one restores atlas art. */
  applyAssetOverrides(manifest) {
    // A reload can change the animation key in TileData without changing
    // the item graphic sent over the wire.
    this._invalidateMobileArt();
    return applyAssetOverrideManifest(this, manifest);
  }

  async _loadGraphicOverride(kind, id, cache, limit) {
    return loadGraphicOverride(this, kind, id, cache, limit);
  }

  // Only paintings which are already on the visible queue. Never start a
  // fallback atlas, a custom shard override or a placement-specific roof.
  prepareOriginalStatic(id) {
    if (this.graphicsVersion !== 'originals' || !this._assetOverrides.static.get(id)?.gfxV2
        || this._staticTextures.has(id) || this._overrideTextureLoads.has(`static:${id}`)) return null;
    this.gfxV2Stats.prepared++;
    return loadGraphicOverride(this, 'static', id, this._staticTextures, this._cacheLimit('static', 4096), null, 1);
  }

  /** Audit #46 P2 — VerData applier. CUO `VerdataLoader.cs` reads each
   *  `{ fileId, blockId, data }` entry: fileId 0x04 = art (gump/static),
   *  fileId 0x07 = gump.mul, fileId 0x14 = hue. Our extractor (`packages/
   *  extractor/verdata.js`) writes the raw entries; this applier walks
   *  them and either remaps the resource id (when the patch shape is
   *  `{id: replacementId}`) or stores the raw blob for later texture
   *  uploads. For our atlas-driven pipeline the simplest route is to
   *  treat each entry as a remap stub so the existing `applyPatches`
   *  invalidation hooks fire. Shards that ship binary verdata typically
   *  also ship the pre-extracted atlas; this hook is the safety net. */
  /**
   * Audit rev.9 P2 — load the multimap.png world-overview backdrop
   * lazily on first WorldMap open. Returns a `HTMLImageElement` that's
   * cached for subsequent calls. Returns `null` when the file isn't
   * shipped (extractor skipped or shard slim install).
   */
  loadMultimapImage() {
    if (this._multimapImage) return this._multimapImage;
    if (!this.multimapMeta) return null;
    const img = new Image();
    img.src = `${this._multimapBase}/multimap.png`;
    img.decoding = 'async';
    this._multimapImage = img;
    return img;
  }
  /**
   * Audit rev.9 P2 — load a single unifont bank (atlas PNG + glyph
   * record buffer) on demand. The records buffer is base64 in JSON, we
   * decode it into a `Map<code, {x,y,w,h,ox,oy}>` for O(1) glyph lookup.
   * Used by chat-manager / world-text when a UnicodeSpeech (0xAE) packet
   * arrives with a language code that needs a non-Latin glyph bank.
   */
  async loadUnifont(index) {
    if (!this.unifontIndex?.fonts) return null;
    if (this.unifontBanks.has(index)) return this.unifontBanks.get(index);
    const meta = this.unifontIndex.fonts.find((f) => f.index === index);
    if (!meta) return null;
    const BASE = this._multimapBase;
    let perFont;
    try {
      const res = await fetch(`${BASE}/${meta.manifest}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      perFont = await res.json();
    } catch (e) {
      console.warn(`[assets] unifont-${index}.json load failed:`, e?.message);
      return null;
    }
    // Decode base64 → Uint8Array → Map<code, glyph>.
    const glyphs = new Map();
    const recordsBin = (() => {
      try {
        const bin = atob(perFont.records ?? '');
        const arr = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
        return arr;
      } catch { return new Uint8Array(0); }
    })();
    const view = new DataView(recordsBin.buffer);
    const count = perFont.glyphCount | 0;
    for (let k = 0; k < count; k++) {
      const off = k * 12;
      if (off + 12 > recordsBin.length) break;
      const code = view.getUint16(off, true);
      const x = view.getUint16(off + 2, true);
      const y = view.getUint16(off + 4, true);
      const w = view.getUint8(off + 6);
      const h = view.getUint8(off + 7);
      const ox = view.getInt8(off + 8);
      const oy = view.getInt8(off + 9);
      glyphs.set(code, { x, y, w, h, ox, oy });
    }
    const atlas = new Image();
    atlas.src = `${BASE}/${perFont.file}`;
    atlas.decoding = 'async';
    const bank = {
      atlas, atlasW: perFont.atlasW, atlasH: perFont.atlasH,
      lineHeight: perFont.lineHeight | 0,
      glyphs,
    };
    this.unifontBanks.set(index, bank);
    return bank;
  }
  applyVerdataPatches(verdata) {
    if (!verdata?.entries?.length) return;
    let nGumps = 0, nStatics = 0, nHues = 0;
    for (const e of verdata.entries) {
      const fileId = e.fileId | 0;
      const blockId = e.blockId | 0;
      if (fileId === 0x04 /* art / statics */) {
        // No replacement id encoded — flush the cached texture so the
        // next load picks up the patched payload from the extracted
        // atlas (which the extractor should have rebuilt with verdata
        // applied). Defensive: skip if the cache key is absent.
        this._releaseCachedTexture(this._staticTextures.get(blockId));
        this._staticTextures.delete(blockId);
        this._staticTextureLoads.delete(blockId);
        this._missingStaticTextures.delete(blockId);
        nStatics++;
      } else if (fileId === 0x07 /* gump */) {
        this._releaseCachedTexture(this._gumpTextures.get(blockId));
        this._gumpTextures.delete(blockId);
        this._gumpTextureLoads.delete(blockId);
        this._missingGumpTextures.delete(blockId);
        nGumps++;
      } else if (fileId === 0x14 /* hue */) {
        // Hues are tiny (88 B per entry); we store the raw blob keyed
        // by index so hue lookups can override the base palette.
        this._patches.hues.set(blockId, e.data);
        nHues++;
      }
    }
    if (nGumps || nStatics || nHues) {
      console.log(`[assets] verdata.json applied: ${nGumps} gump + ${nStatics} static + ${nHues} hue overrides`);
    }
  }

  mapStaticPlacementTexture(facet, id, x, y, z) {
    const normal = this._assetOverrides.static.get(id);
    if (!normal?.gfxV2 || this._patches?.statics?.has(id)) return null;
    const placement = leafRoofPlacement(this, facet, id, x, y, z);
    if (!placement) return null;
    return placement.then(art => {
      if (!art || art.width !== normal.width || art.height !== normal.height || art.scale !== normal.scale
        || this._assetOverrides.static.get(id) !== normal || this._patches?.statics?.has(id)) return null;
      return loadGraphicOverride(this, 'static', id, this._staticTextures, this._cacheLimit('static', 4096), art);
    });
  }

  async staticTexture(id) {
    const sourceId = id | 0;
    const directOverride = await this._loadGraphicOverride(
      'static', sourceId, this._staticTextures, this._cacheLimit('static', 4096),
    );
    if (directOverride) return directOverride;
    // Verdata-style remap. Patch table is empty for unpatched shards so
    // this Map.get() is O(1) and essentially free.
    const remapped = this._patches?.statics?.get(id | 0);
    if (remapped != null) id = remapped;
    id = id | 0;
    if (!this._assetOverrides?.static?.has(id)) id = staticArtId(this.staticAtlas, id);
    const remappedOverride = await this._loadGraphicOverride(
      'static', id, this._staticTextures, this._cacheLimit('static', 4096),
    );
    if (remappedOverride) return remappedOverride;
    let tex = this._staticTextures.get(id);
    if (tex) return this._touchCache(this._staticTextures, id, tex);
    this.resourceTelemetry.note('static', 'miss');
    if (this._missingStaticTextures.has(id)) return null;
    const pending = this._staticTextureLoads.get(id);
    if (pending) return pending;
    const meta = staticArtEntry(this.staticAtlas, id);
    if (!meta) {
      this._noteMissingTexture('static', id, this._missingStaticTextures);
      return null;
    }
    const load = (async () => {
      const page = await this._loadAtlasPage('static', meta.page);
      if (!page) return null;
      const cached = this._staticTextures.get(id);
      if (cached) return this._touchCache(this._staticTextures, id, cached);
      tex = new Texture({
        source: page.source,
        frame: new Rectangle(meta.u, meta.v, meta.w, meta.h),
      });
      tex._uoAtlasPageUrl = page._uoAtlasPageUrl;
      tex._uoAtlasPageKind = page._uoAtlasPageKind;
      tex._uoAtlasPageKey = page._uoAtlasPageKey;
      this._registerSubTexture(tex, page._uoAtlasPageKey);
      this._staticTextures.set(id, tex);
      this._capCache(this._staticTextures, this._cacheLimit('static', 4096));
      return tex;
    })();
    this._staticTextureLoads.set(id, load);
    try {
      return await load;
    } finally {
      if (this._staticTextureLoads.get(id) === load) this._staticTextureLoads.delete(id);
    }
  }

  /** Synchronous static-art resolver for render hot paths. Returns null
   *  when the atlas page is not loaded yet; callers can then schedule the
   *  async `staticTexture()` path without allocating a Promise every
   *  animation frame. */
  staticTextureSync(id) {
    const sourceId = id | 0;
    const sourceOverride = this._staticTextures.get(sourceId);
    if (sourceOverride?._uoAssetOverride) {
      return this._touchCache(this._staticTextures, sourceId, sourceOverride);
    }
    if (this._assetOverrides?.static?.has(sourceId)) return null;
    const remapped = this._patches?.statics?.get(id | 0);
    if (remapped != null) id = remapped;
    id = id | 0;
    if (!this._assetOverrides?.static?.has(id)) id = staticArtId(this.staticAtlas, id);
    let tex = this._staticTextures.get(id);
    if (tex) return this._touchCache(this._staticTextures, id, tex);
    if (this._assetOverrides?.static?.has(id)) return null;
    this.resourceTelemetry.note('static', 'miss');
    if (this._missingStaticTextures.has(id)) return null;
    const meta = staticArtEntry(this.staticAtlas, id);
    if (!meta) {
      this._noteMissingTexture('static', id, this._missingStaticTextures);
      return null;
    }
    const page = this._getAtlasPageSync('static', meta.page);
    if (!page) return null;
    tex = new Texture({
      source: page.source,
      frame: new Rectangle(meta.u, meta.v, meta.w, meta.h),
    });
    tex._uoAtlasPageUrl = page._uoAtlasPageUrl;
    tex._uoAtlasPageKind = page._uoAtlasPageKind;
    tex._uoAtlasPageKey = page._uoAtlasPageKey;
    this._registerSubTexture(tex, page._uoAtlasPageKey);
    this._staticTextures.set(id, tex);
    this._capCache(this._staticTextures, this._cacheLimit('static', 4096));
    return tex;
  }

  /** Resolve a stretched-land Texmap (texmaps.mul). Indexed by the
   *  texId stored on each LandTile in tiledata. Returns null if no
   *  texmap atlas exists or the id has no stretched texture (most
   *  flat decorative tiles like roads / dungeon floors). */
  async texmapTexture(texId) {
    texId = texId | 0;
    if (!texId) return null;
    let tex = this._texmapTextures.get(texId);
    if (tex) return this._touchCache(this._texmapTextures, texId, tex);
    const override = await this._loadGraphicOverride(
      'texmap', texId, this._texmapTextures, this._cacheLimit('texmap', 1024),
    );
    if (override) return override;
    if (!this.texmapAtlas) return null;
    this.resourceTelemetry.note('texmap', 'miss');
    if (this._missingTexmapTextures.has(texId)) return null;
    const pending = this._texmapTextureLoads.get(texId);
    if (pending) return pending;
    const meta = this.texmapAtlas.tiles[texId];
    if (!meta) {
      this._noteMissingTexture('texmap', texId, this._missingTexmapTextures);
      return null;
    }
    const load = (async () => {
      const page = await this._loadAtlasPage('texmap', meta.page);
      if (!page) return null;
      const cached = this._texmapTextures.get(texId);
      if (cached) return this._touchCache(this._texmapTextures, texId, cached);
      tex = new Texture({
        source: page.source,
        frame: new Rectangle(meta.u, meta.v, meta.w, meta.h),
      });
      this._registerSubTexture(tex, page._uoAtlasPageKey);
      this._texmapTextures.set(texId, tex);
      this._capCache(this._texmapTextures, this._cacheLimit('texmap', 1024));
      return tex;
    })();
    this._texmapTextureLoads.set(texId, load);
    try {
      return await load;
    } finally {
      if (this._texmapTextureLoads.get(texId) === load) this._texmapTextureLoads.delete(texId);
    }
  }

  /** Sync lookup for a gump's natural pixel dimensions. Returns null
   *  when the atlas isn't loaded yet or the id is missing. Used by
   *  WindowGump-derived constructors to size their chrome to the real
   *  container/paperdoll/etc. art instead of guessing at a fixed
   *  width × height. Cheap — just a dictionary read. */
  gumpSize(id) {
    const override = this._assetOverrides?.gump?.get(id | 0);
    if (override?.width && override?.height) {
      return { w: override.width | 0, h: override.height | 0 };
    }
    if (!this.gumpAtlas) return null;
    const meta = this.gumpAtlas.tiles[id];
    if (!meta) return null;
    return { w: meta.w | 0, h: meta.h | 0 };
  }

  async gumpTexture(id, { classic = false } = {}) {
    const sourceId = id | 0;
    const loadOverride = requested => classic && this._assetOverrides?.gump?.get(requested)?.gfxV2
      ? null : this._loadGraphicOverride('gump', requested, this._gumpTextures, this._cacheLimit('gump', 2048));
    const directOverride = await loadOverride(sourceId);
    if (directOverride) return directOverride;
    if (!this.gumpAtlas) return null;
    // Verdata-style remap (see applyPatches). Allows a shard to swap
    // e.g. the spellbook chrome 0x08AC for a custom 0x08B0 without
    // rebuilding the atlas.
    const remapped = this._patches?.gumps?.get(id | 0);
    if (remapped != null) id = remapped;
    id = id | 0;
    if (sourceId !== id) {
      const remappedOverride = await loadOverride(id);
      if (remappedOverride) return remappedOverride;
    }
    // Keep an atlas crop separate from an already-cached generated override.
    const key = classic && this._assetOverrides?.gump?.get(id)?.gfxV2 ? `classic:${id}` : id;
    let tex = this._gumpTextures.get(key);
    if (tex) return this._touchCache(this._gumpTextures, key, tex);
    this.resourceTelemetry.note('gump', 'miss');
    if (this._missingGumpTextures.has(id)) return null;
    const pending = this._gumpTextureLoads.get(key);
    if (pending) return pending;
    const meta = this.gumpAtlas.tiles[id];
    if (!meta) {
      this._noteMissingTexture('gump', id, this._missingGumpTextures);
      return null;
    }
    const load = (async () => {
      const page = await this._loadAtlasPage('gump', meta.page);
      if (!page) return null;
      const cached = this._gumpTextures.get(key);
      if (cached) return this._touchCache(this._gumpTextures, key, cached);
      tex = new Texture({
        source: page.source,
        frame: new Rectangle(meta.u, meta.v, meta.w, meta.h),
      });
      tex._uoAtlasPageUrl = page._uoAtlasPageUrl;
      tex._uoAtlasPageKind = page._uoAtlasPageKind;
      tex._uoAtlasPageKey = page._uoAtlasPageKey;
      this._registerSubTexture(tex, page._uoAtlasPageKey);
      this._gumpTextures.set(key, tex);
      this._capCache(this._gumpTextures, this._cacheLimit('gump', 2048));
      return tex;
    })();
    this._gumpTextureLoads.set(key, load);
    try {
      return await load;
    } finally {
      if (this._gumpTextureLoads.get(key) === load) this._gumpTextureLoads.delete(key);
    }
  }

  /** Walk Body.def aliases + atlas manifest to find the (meta, frameCount,
   *  page-key, realBody) tuple for a given (body, action, direction, frame).
   *  Returns null if the body / action / dir is unknown. Pure lookup —
   *  doesn't touch the page cache.
   *
   *  Incomplete archives can leave empty or stub MUL slots when the
   *  corresponding AnimationFrame UOP file is missing. When the resolved
   *  frame is an actual placeholder (at most 2×2 px) for a Monster /
   *  Animal body, we substitute a known-good generic body so the user
   *  sees something plausible instead of "two pixels of hair". A 9×13
   *  rat/cat frame is valid art, not a broken UOP stub. The
   *  remap table below is hand-curated — extend it as new broken
   *  bodies surface. */
  _mobileFrameMeta(body, action, direction, frame, equipment = false, wearerFrames = 0) {
    if (!this.mobilesAtlas) return null;
    if (equipment === false && this.graphicsVersion === 'originals') {
      const header = this._specificMobileBody(body);
      if (header?.shard) {
        // Never show a cached native substitute while the authored art loads.
        if (!header.pending || header.revision !== this.mobileRevision) void this.ensureMobileBody(body);
        return null;
      }
    }
    if (this.mobilesAtlas.shards && !this.mobilesAtlas.bodies?.[body | 0]
        && !this.isMobileBodyMetadataReady(body, equipment)) {
      // The renderer remains synchronous; start the deduplicated fetch and let
      // its normal next-frame retry consume the body once the shard lands.
      void this.ensureMobileBody(body, equipment);
    }
    const meta = this._tryMobileFrame(body, action, direction, frame, equipment, wearerFrames);
    const isPlaceholder = meta && meta.meta.w <= 2 && meta.meta.h <= 2;
    // Never flash another creature while the requested creature's own art
    // metadata is in its first load, even if the substitute is already cached.
    if (!meta || isPlaceholder || meta.realBody !== (body | 0)) {
      const nativeShard = this._mobileShardRow(body);
      if (nativeShard?.file && this._mobileShardLoads.has(nativeShard.file)
        && !this._mobileFailedShards.has(nativeShard.file)) return null;
    }
    if (meta && !isPlaceholder) return meta;
    if (equipment !== false) return null;
    // Fallback: pick a substitute body from BODY_FALLBACK and retry.
    const sub = BODY_FALLBACK[body | 0];
    if (sub != null) {
      const alt = this._tryMobileFrame(sub, action, direction, frame, equipment);
      if (alt) return alt;
    }
    // Last-ditch: generic "monster" body so the sprite isn't a 1×1 dot.
    if (!meta) {
      const generic = genericMobileBody(body);
      if (generic != null) {
        const alt = this._tryMobileFrame(generic, action, direction, frame, equipment);
        if (alt) return alt;
      }
    }
    return meta;
  }

  /** Clothing must match the body's action and facing. A whole mobile may
   *  fall back to a safe idle or walk pose in the same animation bank. */
  _tryMobileFrame(body, action, direction, frame, equipment = false, wearerFrames = 0) {
    // Broken/partial Body.def files occasionally point at a body that was
    // not extracted even though the requested body has complete frames
    // (notably Gibberling 307 -> Gorilla 29). Prefer the alias only when its
    // target actually exists, otherwise retain the original before trying a
    // curated same-family fallback. This prevents intermittent daemon/llama
    // substitutions when atlas pages stream in.
    const custom = this._specificMobileBody(body, equipment, action);
    if (custom?.shard) {
      // An alternate body selected by the fallback chain may itself be cold.
      if (!custom.pending || custom.revision !== this.mobileRevision) void this.ensureMobileBody(body);
      return null;
    }
    let realBody = body | 0;
    let b = custom;
    if (!b) {
      realBody = resolvedMobileBody(this.mobilesAtlas, body);
      if (!this.mobilesAtlas.bodies?.[realBody]) {
        if (this.mobilesAtlas.bodies?.[body | 0]) realBody = body | 0;
        else {
          const fallback = equipment === false ? BODY_FALLBACK[body | 0] : null;
          if (fallback != null) realBody = resolvedMobileBody(this.mobilesAtlas, fallback);
        }
      }
      b = this.mobilesAtlas?.bodies?.[realBody];
    }
    if (!b) return null;
    let resolvedAction = this._resolveMobileActionAlias(b, action, realBody, direction, equipment);
    let dirFrames = b.actions?.[resolvedAction]?.dirs?.[direction];
    if (!dirFrames?.length) {
      if (equipment !== false) return null;
      const idle = idleAction(realBody, this.mobileBodyInfo(realBody));
      const options = idle === 25 ? [25, 1, 22, 0] : [idle, 0];
      for (const candidate of options) {
        const alt = this._resolveMobileActionAlias(b, candidate);
        const frames = b.actions?.[alt]?.dirs?.[direction];
        if (frames?.length) { resolvedAction = alt; dirFrames = frames; break; }
      }
      if (!dirFrames?.length) {
        for (const candidate of [resolvedAction, ...options]) {
          const alt = this._resolveMobileActionAlias(b, candidate);
          const dirs = b.actions?.[alt]?.dirs;
          const found = Object.keys(dirs ?? {}).find(d => dirs[d]?.length);
          if (found == null) continue;
          direction = Number(found);
          resolvedAction = alt;
          dirFrames = dirs[found];
          break;
        }
        if (!dirFrames?.length) return null;
      }
    }
    const frameCount = dirFrames.length;
    // Hair, clothing and armor can have a different number of authored
    // poses to the wearer. Sample one cycle per body cycle, never wrap a
    // shorter overlay in the middle of a stride. Preserve exact native keys.
    const cycle = equipment !== false && wearerFrames > 1 ? wearerFrames : frameCount;
    const phase = (((frame | 0) % cycle) + cycle) % cycle;
    const actualFrame = cycle === frameCount ? phase : Math.floor(phase * frameCount / cycle);
    const meta = dirFrames[actualFrame] ?? (equipment !== false && this.graphicsVersion === 'classic'
      ? equipmentFrameAt(dirFrames, actualFrame) : dirFrames[0]);
    if (!meta) return null;
    return {
      realBody,
      action: resolvedAction,
      direction,
      frame: actualFrame,
      meta,
      frameCount,
      artSource: this._scopedMobileArtSource(body, b),
    };
  }

  _resolveMobileActionAlias(bodyEntry, action, realBody, direction, equipment = false) {
    if (equipment !== false && this.graphicsVersion === 'classic' && !this._customMobileBodies.has(realBody)) {
      return classicEquipmentAction(bodyEntry, this.mobilesAtlas.mobTypes?.[realBody], equipment, action, direction);
    }
    return animationAction(bodyEntry, action);
  }

  equipmentArtContext(body, wearer, itemId) {
    const source = this._originalEquipmentAnimations?.get(body | 0);
    if (this.graphicsVersion === 'originals' && source?.gargish
      && raceForBody(wearer) === 'gargoyle' && source.items.includes(itemId | 0)) return source;
    return wearer;
  }

  _specificMobileBody(body, equipment = false, action = null) {
    const id = body | 0;
    const custom = this._customMobileBodies.get(id);
    if (custom || this.graphicsVersion !== 'originals') return custom;
    if (equipment === false) {
      const original = this._originalCreatureAnimations?.get(id);
      if (original?.retryAt && original.retryAt > performance.now()) return undefined;
      if (original?.nativeFallback && action !== null && !Object.hasOwn(original.actions, action | 0)) return undefined;
      return original;
    }
    const headwear = this._originalEquipmentAnimations?.get(id);
    if (headwear?.gargish) return equipment === headwear ? headwear : null;
    if (!headwear || equipment === true) return headwear;
    // Draw the shared People placement on human and elf anatomy only.
    const race = raceForBody(equipment);
    return race === 'human' || race === 'elf' ? headwear : null;
  }

  _scopedMobileArtSource(body, entry) {
    if (entry === this._originalCreatureAnimations?.get(body | 0)) return 1;
    return entry === this._originalEquipmentAnimations?.get(body | 0) ? 2 : 0;
  }

  _mobileBodyEntry(body, equipment = false, action = null) {
    if (!this.mobilesAtlas) return null;
    const custom = this._specificMobileBody(body, equipment, action);
    if (custom) return { realBody: body | 0, body: custom, artSource: this._scopedMobileArtSource(body, custom) };
    let realBody = resolvedMobileBody(this.mobilesAtlas, body);
    if (equipment === false && !this.mobilesAtlas.bodies?.[realBody] && BODY_FALLBACK[body | 0] != null) {
      realBody = BODY_FALLBACK[body | 0];
    }
    const b = this.mobilesAtlas.bodies?.[realBody];
    return b ? { realBody, body: b } : null;
  }

  /** Body animation type/flags from mobtypes.txt, emitted by the extractor. */
  mobileBodyInfo(body, equipment = false) {
    if (!this.mobilesAtlas) return null;
    const custom = this._specificMobileBody(body, equipment);
    if (custom) {
      const info = { type: custom.type, custom: true, name: custom.name };
      if (custom.flags !== undefined) info.flags = custom.flags;
      // Hand-painted birds may declare the high bank without movement
      // flags. Inherit flight only when the pack has its own flight cycle.
      else if (custom.type === 'MONSTER' && custom.actions?.[19]
          && (this.mobilesAtlas.mobTypes?.[body]?.flags & 8)) info.flags = 8;
      return info;
    }
    const resolved = resolvedMobileBody(this.mobilesAtlas, body);
    const realBody = this.mobilesAtlas.bodies?.[resolved]
      ? resolved
      : (BODY_FALLBACK[body | 0] ?? body);
    // Body.def and same-family replacements may cross animation banks.
    // Legacy metadata only had a reliable exception for the bullfrog.
    if (realBody !== (body | 0) && this.mobilesAtlas.bodies?.[realBody] &&
        (this.mobilesAtlas.animationLayout >= 2 || ((body | 0) === 0x51 && realBody === 0x50))) {
      return this.mobilesAtlas.mobTypes?.[realBody] ?? this.mobilesAtlas.mobTypes?.[body] ?? null;
    }
    return this.mobilesAtlas.mobTypes?.[body]
      ?? this.mobilesAtlas.mobTypes?.[realBody]
      ?? null;
  }

  /** Resolve Body.def's replacement hue with the same precedence as CUO's
   * `AnimationsLoader.ReplaceBody`. Bodyconv/UOP/exact mount bodies retain
   * the server hue because their Body.def alias is intentionally bypassed. */
  mobileRenderHue(body, serverHue = 0) {
    if (!this.mobilesAtlas) return serverHue | 0;
    const requested = body | 0;
    const art = this._specificMobileBody(requested);
    if (art) return art.authoredHue === (serverHue | 0) ? 0 : serverHue | 0;
    if (resolvedMobileBody(this.mobilesAtlas, requested) === requested) return serverHue | 0;
    const alias = this.mobilesAtlas.aliases?.[requested];
    return Number.isFinite(alias?.hue) ? (alias.hue | 0) : (serverHue | 0);
  }

  mobileRenderBody(body, equipment = false) {
    if (this._specificMobileBody(body, equipment)) return body | 0;
    return resolvedMobileBody(this.mobilesAtlas, body | 0);
  }

  mobileDefinitionArtBody(body, definitionId) {
    if (this.graphicsVersion !== 'originals' || this._customMobileBodies.has(body)) return body;
    const key = originalCreatureDefinitionKey(body, definitionId);
    const variant = this._originalCreatureDefinitions?.get(key);
    // Alternate art IDs need not exist in the native atlas. Use the actual
    // server body during a failed variant's retry window.
    return variant && this._specificMobileBody(variant) ? variant : body;
  }

  /** Exact manifest probe for animation group selection. Unlike
   *  `_tryMobileFrame()`, this does not fall back to stand/walk/any-action:
   *  callers use it to pick the best CUO group remap before texture lookup.
   */
  mobileActionExists(body, action, direction = null, equipment = false) {
    const entry = this._mobileBodyEntry(body, equipment, action);
    if (!entry) return false;
    const actions = entry.body.actions ?? {};
    const actionKey = String(this._resolveMobileActionAlias(entry.body, action, entry.realBody, direction, equipment));
    if (!Object.prototype.hasOwnProperty.call(actions, actionKey)) return false;
    if (direction == null) return true;
    const dirs = actions[actionKey]?.dirs ?? {};
    const dirKey = String(direction | 0);
    return !!dirs[dirKey]?.length;
  }

  /** Leave a slot in each pool for newly visible art. Never add to a backlog. */
  canPrepareCreature() {
    const decode = this._decodePool, metadata = this._creaturePool;
    return this.graphicsVersion === 'originals' && !!this.mobilesAtlas
      && !decode.stats.queued && decode.limit - decode.active >= 2
      && (!metadata || (!metadata.stats.queued && metadata.limit - metadata.active >= 2))
      && canPrepareGfxV2Image(this);
  }

  /** Warm just the first pose. A speculative hit must not reorder the visible LRU. */
  async prepareCreatureFrame(body, group, direction, current) {
    if (this.graphicsVersion !== 'originals' || !this.mobilesAtlas || !current()
        || !Number.isInteger(body) || body < 1 || body > 65535 || raceForBody(body) || isDeadBody(body)
        || !Number.isInteger(group) || !Number.isInteger(direction) || direction < 0 || direction > 4) return false;
    const entry = this._specificMobileBody(body);
    if (!entry || entry.nativeFallback || this._scopedMobileArtSource(body, entry) !== 1) return false;
    const revision = this.mobileRevision, creatures = this._originalCreatureAnimations;
    if (entry.shard) {
      if (!this.canPrepareCreature()) return false;
      await loadOriginalCreature(this, body, entry, 3);
      if (!current() || this.mobileRevision !== revision || this._originalCreatureAnimations !== creatures) return false;
      const loaded = this._specificMobileBody(body);
      if (!loaded || loaded.shard || loaded !== creatures.get(body)) return false;
    }
    // Resolve the same alias and facing (including front-only clips) as a draw,
    // without probing native shards, substitute bodies or equipment.
    const info = this._tryMobileFrame(body, group, direction, 0);
    if (info?.artSource !== 1 || !info.meta.customFile) return false;
    const key = mobileFrameCacheKey(info.realBody, info.action, info.direction, info.frame, info.artSource);
    const cached = this._mobileTextures.get(key);
    if (cached) return !!cached.texture && !cached.texture.destroyed;
    if (!current() || !this.canPrepareCreature()) return false;
    const frame = await this._loadCustomMobileFrame(info, key, 3, current);
    return !!frame?.texture && !frame.texture.destroyed && revision === this.mobileRevision && current();
  }

  async _loadCustomMobileFrame(info, key, priority = 0, current) {
    return loadCustomMobileFrame(this, info, key, MOBILE_FRAME_CACHE_MAX, priority, current);
  }

  /** Synchronous variant — returns `{ texture, cx, cy, w, h, frameCount }`
   *  if the underlying atlas page is already loaded into memory, OR null
   *  when it isn't (caller should treat null as "wait + prefetch"). The
   *  cache stores fully-resolved Pixi Textures so subsequent ticks hit
   *  zero-cost. Mirrors `mobileFrameTexture` but never awaits.
   *
   *  This is the primary entry point for the per-frame renderer hot path
   *  — the async variant is kept for one-off uses (corpse render, drag
   *  preview) where blocking on the texture load is acceptable. */
  mobileFrameTextureSync(body, action, direction, frame, equipment = false, wearerFrames = 0) {
    const stats = this.mobileFrameStats;
    stats.calls = (stats.calls + 1) >>> 0;
    const t0 = ((stats.calls & 63) === 0 && typeof performance !== 'undefined')
      ? performance.now()
      : -1;
    if (!this.mobilesAtlas) {
      stats.misses++;
      this._recordMobileFrameSample(t0);
      return null;
    }
    // Run the full meta resolution (including fallbacks) so the cache
    // keys against the BODY WE ACTUALLY RENDER. Without this every
    // tick re-ran the substitution path because cache misses on the
    // alias-only key.
    const info = this._mobileFrameMeta(body, action, direction, frame, equipment, wearerFrames);
    if (!info) {
      stats.misses++;
      this._recordMobileFrameSample(t0);
      return null;
    }
    const key = mobileFrameCacheKey(info.realBody, info.action, info.direction, info.frame, info.artSource);
    const cached = this._mobileTextures.get(key);
    if (cached) {
      stats.hits++;
      this._touchCache(this._mobileTextures, key, cached);
      this._recordMobileFrameSample(t0);
      return cached;
    }
    stats.misses++;
    if (info.meta.customFile || this._originalsFromClassic) {
      void this._loadCustomMobileFrame(info, key);
      stats.pageMisses++;
      this._recordMobileFrameSample(t0);
      return null;
    }
    // Page must already be in `_atlasPages` — the sync path can't await.
    // Touch the page LRU directly; async `_loadAtlasPage()` covers misses.
    const pose = classicPose(this, info.realBody, info.action, info.frameCount, info.meta);
    const compact = pose && this._touchAtlasPageKey(pose.page.key);
    const page = compact ?? mobileStrip(this, info.realBody, info.meta) ?? this._getAtlasPageSync('mobiles', info.meta.page);
    if (!page) {
      stats.pageMisses++;
      this._recordMobileFrameSample(t0);
      return null;
    }
    const wrapped = this._cacheMobileAtlasFrame(info, key, page, compact && pose);
    this._recordMobileFrameSample(t0);
    return wrapped;
  }

  _cacheMobileAtlasFrame(info, key, page, pose = null) {
    if (!pose && this.graphicsVersion === 'classic' && page._uoAtlasTop == null) {
      page = prepareMobileStrip(this, info, page);
    }
    const tex = new Texture({
      source: page.source,
      frame: new Rectangle(pose?.x ?? info.meta.u, pose?.y ?? (info.meta.v - (page._uoAtlasTop ?? 0)), info.meta.w, info.meta.h),
    });
    if (page._uoAtlasTop != null) {
      tex._uoAtlasOriginalFrame = new Rectangle(info.meta.u, info.meta.v, info.meta.w, info.meta.h);
    }
    // A KTX2 subtexture has no CPU pixels. Keep the local atlas URL for the
    // optional side-by-side reference in the bestiary, as for static art.
    tex._uoAtlasPageUrl = page._uoReferenceUrl ?? page._uoAtlasPageUrl;
    this._registerSubTexture(tex, page._uoAtlasPageKey ?? this._atlasPageKey('mobiles', info.meta.page));
    const wrapped = {
      texture: tex,
      cx: info.meta.cx, cy: info.meta.cy,
      w: info.meta.w, h: info.meta.h,
      frameCount: info.frameCount,
    };
    this._mobileTextures.set(key, wrapped);
    this.mobileFrameStats.created++;
    // Hard-cap LRU drain — earlier code only evicted ONE entry per
    // insert, so a city full of unique bodies (PvP, polymorph, mount
    // variety) drove the Map past 8192 indefinitely (single-step
    // eviction can't keep up with bursts). Drain to a soft floor so
    // we don't churn on every set when sitting at the cap.
    const mobileLimit = this._cacheLimit('mobile', MOBILE_FRAME_CACHE_MAX);
    if (this._mobileTextures.size > mobileLimit) {
      const target = Math.max(1, mobileLimit - Math.min(MOBILE_FRAME_CACHE_TRIM, Math.floor(mobileLimit / 8)));
      while (this._mobileTextures.size > target) {
        const k = this._mobileTextures.keys().next().value;
        const v = this._mobileTextures.get(k);
        this._releaseCachedTexture(v);
        this._mobileTextures.delete(k);
        this.resourceTelemetry.note('mobile', 'evict');
      }
    }
    return wrapped;
  }

  _recordMobileFrameSample(t0) {
    if (t0 < 0 || typeof performance === 'undefined') return;
    const dt = performance.now() - t0;
    const stats = this.mobileFrameStats;
    stats.sampled++;
    stats.totalSampleMs += dt;
    stats.lastSampleMs = dt;
    if (dt > stats.maxSampleMs) stats.maxSampleMs = dt;
    const b = stats.buckets;
    if (dt < 0.05) b[0]++;
    else if (dt < 0.15) b[1]++;
    else if (dt < 0.5) b[2]++;
    else if (dt < 1.5) b[3]++;
    else b[4]++;
  }

  isMobileCycleLoading(body, action, direction, equipment = false) {
    return this._cycleLoads.get(equipment)?.has(`${this.graphicsVersion}:${body}:${action}:${direction}`) ?? false;
  }

  /** Async preload — given a (body, action, direction), kick off page
   *  loads for EVERY frame in that cycle so the next sync lookup is a
   *  guaranteed hit. Used by mobile-renderer when the action / direction
   *  changes so the very next tick has all textures ready. Returns a
   *  promise that resolves when all frames in this cycle are cached.
   */
  prefetchMobileCycle(body, action, direction, equipment = false) {
    if (!this.mobilesAtlas) return Promise.resolve();
    // Metadata, native pages and individual Originals frames are all shared.
    // Keep wearer objects distinct from numbers and from creature lookups.
    let jobs = this._cycleLoads.get(equipment);
    if (!jobs) this._cycleLoads.set(equipment, jobs = new Map());
    const key = `${this.graphicsVersion}:${body}:${action}:${direction}`;
    let pending = jobs.get(key);
    if (pending) {
      this.mobileFrameStats.sharedCycles++;
      return pending;
    }
    this.mobileFrameStats.cycles++;
    pending = this._warmMobileCycle(body, action, direction, equipment).finally(() => {
      jobs.delete(key);
      if (!jobs.size && this._cycleLoads.get(equipment) === jobs) this._cycleLoads.delete(equipment);
    });
    jobs.set(key, pending);
    return pending;
  }

  async _warmMobileCycle(body, action, direction, equipment) {
    const atlas = this.mobilesAtlas;
    const pack = this.graphicsVersion, revision = this.mobileRevision;
    await this.ensureMobileBody(body, equipment);
    if (atlas !== this.mobilesAtlas || pack !== this.graphicsVersion || revision !== this.mobileRevision) return;
    const entry = this._mobileBodyEntry(body, equipment, action);
    const realBody = entry?.realBody;
    const b = entry?.body;
    if (b?.shard) return;
    const resolvedAction = b && this._resolveMobileActionAlias(b, action, realBody, direction, equipment);
    const dirFrames = b?.actions?.[resolvedAction]?.dirs?.[direction];
    if (!dirFrames?.length) {
      // The sync lookup may have selected an alternate pose or facing.
      // Warm that page too, otherwise a cold fallback can stay invisible.
      if (equipment === false) await this.mobileFrameTexture(body, action, direction, 0);
      return;
    }
    // Collect unique page indices across the whole cycle so we make at
    // most one `_loadAtlasPage` call per page (typically all frames of
    // one direction live on the same page).
    const pages = new Set();
    const customLoads = [];
    for (let frame = 0; frame < dirFrames.length; frame++) {
      const meta = dirFrames[frame];
      if (!meta) continue;
      if (!meta.customFile && !this._originalsFromClassic) {
        if (typeof meta.page === 'number' && !mobileStrip(this, realBody, meta)) pages.add(meta.page);
        continue;
      }
      const info = { realBody, action: resolvedAction, direction, frame, meta, frameCount: dirFrames.length };
      const key = mobileFrameCacheKey(realBody, resolvedAction, direction, frame, entry.artSource);
      // Start each pose promptly. Future PNGs can wait behind visible
      // terrain and actors until the renderer asks for their exact frame.
      customLoads.push(this._loadCustomMobileFrame(info, key, frame === 0 ? 0 : 2));
    }
    if (customLoads.length) await Promise.all(customLoads);
    if (revision !== this.mobileRevision || pack !== this.graphicsVersion) return;
    if (pages.size && usesClassicCycle(this, realBody, resolvedAction)) {
      await warmClassicCycle(this, realBody, resolvedAction, dirFrames, pages, 0);
      if (!pages.size || revision !== this.mobileRevision || pack !== this.graphicsVersion) return;
    }
    // A town arrival can reveal dozens of outfits while terrain preloads
    // still occupy the queue. Only the opening idle page is foreground work.
    const first = dirFrames[0]?.page;
    const idle = (action === 4 || action === 25) && (equipment !== false || canRenderWearables(body));
    const compactIdle = (resolvedAction === 4 || resolvedAction === 25) && dirFrames.length === 1
      && dirFrames[0] && classicPose(this, realBody, resolvedAction, 1, dirFrames[0]);
    if (pack === 'classic' && pages.has(first) && (idle || compactIdle)) {
      pages.delete(first);
      await this._loadMobileFramePage(realBody, resolvedAction, dirFrames.length, dirFrames[0], 0);
      if (revision !== this.mobileRevision || pack !== this.graphicsVersion) return;
    }
    await this._runAtlasPreloadQueue(
      pages,
      MOBILE_CYCLE_PREFETCH_CONCURRENCY,
      null,
      'mobiles',
    );
  }

  // Only for the local player's likely next steps. Never speculate on
  // full pages, even if a download fails or a bank is incomplete.
  async prepareClassicStride(body, action, direction, equipment = false) {
    if (!this._classicMovement?.shards.size || !this.isMobileBodyMetadataReady(body, equipment)) return;
    const info = this._mobileFrameMeta(body, action, direction, 0, equipment);
    if (!info || info.meta.customFile || !usesClassicCycle(this, info.realBody, info.action)
        || mobileStrip(this, info.realBody, info.meta)) return;
    const revision = this.mobileRevision;
    const pages = new Set([info.meta.page]);
    await warmClassicCycle(this, info.realBody, info.action, [info.meta], pages, 3);
    // Keep an ordinary cache reference so idle warmup cleanup cannot
    // immediately discard the player's movement sheets at a long stop.
    if (!pages.size && revision === this.mobileRevision && this.graphicsVersion === 'classic') {
      this.mobileFrameTextureSync(body, action, direction, 0, equipment);
    }
  }

  // Predict only an exact combat pose on a known body. Never resolve a
  // missing attack to an idle, another facing or a substitute creature.
  async prepareClassicCombat(body, group, direction, equipment = false, current) {
    if (this.graphicsVersion !== 'classic' || !this.mobilesAtlas || this._originalsFromClassic
        || !Number.isInteger(body) || body < 1 || body > 65535 || this._customMobileBodies.has(body)
        || !Number.isInteger(group) || group < 0 || group > 255
        || !Number.isInteger(direction) || direction < 0 || direction > 4) return false;
    const atlas = this.mobilesAtlas, revision = this.mobileRevision;
    const active = () => this.mobilesAtlas === atlas && this.mobileRevision === revision
      && this.graphicsVersion === 'classic' && (!current || current());
    // A just-equipped weapon can still be waiting on its visible pose's
    // metadata. Join that request without starting a speculative body load.
    if (!this.isMobileBodyMetadataReady(body, equipment)) {
      const pending = this._mobileShardLoads.get(this._mobileShardRow(body)?.file);
      if (!pending) return false;
      await pending;
      if (!active() || !this.isMobileBodyMetadataReady(body, equipment)) return false;
    }
    const realBody = resolvedMobileBody(atlas, body);
    const entry = atlas.bodies?.[realBody];
    const action = animationAction(entry, group);
    if (!entry || CLASSIC_COMBAT_BANK[action] == null || !usesClassicCycle(this, realBody, action)) return false;
    const frames = entry.actions?.[action]?.dirs?.[direction];
    if (!Array.isArray(frames) || !frames.length) return false;
    for (const meta of frames) {
      if (!meta || meta.customFile || !Number.isInteger(meta.page) || mobileStrip(this, realBody, meta)) return false;
    }
    if (!active()) return false;
    const key = mobileFrameCacheKey(realBody, action, direction, 0);
    const cached = this._mobileTextures.get(key);
    if (cached) return !!cached.texture && !cached.texture.destroyed;
    const pose = await prepareCombatSheet(this, realBody, action, frames, active);
    if (!pose || !active()) return false;
    const page = this._atlasPages.get(pose.page.key);
    if (!page || page.destroyed) return false;
    // A visible request or another wearer may have completed meanwhile.
    const info = { realBody, meta: frames[0], frameCount: frames.length };
    const ready = this._mobileTextures.get(key) ?? this._cacheMobileAtlasFrame(info, key, page, pose);
    return !!ready?.texture && !ready.texture.destroyed;
  }

  async _loadMobileFramePage(body, action, count, meta, priority) {
    if (mobileStrip(this, body, meta)) return;
    if (usesClassicCycle(this, body, action)) {
      const revision = this.mobileRevision;
      const pages = new Set([meta.page]);
      await warmClassicCycle(this, body, action, [meta], pages, priority);
      if (!pages.size || revision !== this.mobileRevision || this.graphicsVersion !== 'classic') return;
      return this._loadAtlasPage('mobiles', meta.page, priority);
    }
    const pose = classicPose(this, body, action, count, meta);
    if (pose && this._atlasPages.has(pose.page.key)) return;
    const nativeKey = this._atlasPageKey('mobiles', meta.page);
    if (pose && !this._atlasPages.has(nativeKey) && !this._atlasPageLoads.has(nativeKey)) {
      const revision = this.mobileRevision;
      if (await this._loadAtlasPage('poses', pose.page, priority)) return;
      if (revision !== this.mobileRevision || this.graphicsVersion !== 'classic') return;
    }
    await this._loadAtlasPage('mobiles', meta.page, priority);
  }

  /** Resolve a single anim frame to a Texture. Walks Body.def aliases.
   *  Returns `{ texture, cx, cy, w, h, frameCount }` or null.
   *  Async — for renderer hot path use `mobileFrameTextureSync`. */
  async mobileFrameTexture(body, action, direction, frame, equipment = false) {
    const revision = this.mobileRevision, pack = this.graphicsVersion;
    await this.ensureMobileBody(body, equipment);
    if (revision !== this.mobileRevision || pack !== this.graphicsVersion) return null;
    const info = this._mobileFrameMeta(body, action, direction, frame, equipment);
    if (!info) return null;
    if (info.meta.customFile || this._originalsFromClassic) {
      const key = mobileFrameCacheKey(info.realBody, info.action, info.direction, info.frame, info.artSource);
      return this._loadCustomMobileFrame(info, key);
    }
    // Ensure the page is loaded, then defer to the sync path which
    // handles caching + texture construction.
    await this._loadMobileFramePage(info.realBody, info.action, info.frameCount, info.meta, 1);
    if (revision !== this.mobileRevision || pack !== this.graphicsVersion) return null;
    return this.mobileFrameTextureSync(body, action, direction, frame, equipment);
  }

  /** Convenience for the old static-frame caller: returns the body's
   *  Idle action / direction 0 / frame 0. */
  async mobileTexture(body) {
    await this.ensureMobileBody(body);
    return this.mobileFrameTexture(body, idleAction(body, this.mobileBodyInfo(body)), 0, 0);
  }

  equipmentConversion(bodyType, itemId) {
    return resolveEquipmentConversion(this.mobilesAtlas, this.tiledata, this.graphicsVersion, bodyType, itemId);
  }

  /** Resolve an equipped item to its animation body and applied hue. */
  resolveEquipAnim(bodyType, itemId, fallbackHue = 0, classicAnimationId) {
    if (this.graphicsVersion === 'classic' && validModelId(classicAnimationId)) {
      // Two definitions may share a ground graphic but wear different tracks.
      // Keep the item-keyed cache for ordinary gear and apply racial conversion
      // to the chosen track just as for TileData.
      const conversion = resolveEquipmentConversion(this.mobilesAtlas, this.tiledata, this.graphicsVersion,
        bodyType, itemId, classicAnimationId);
      return { animBody: conversion?.animBody === 0xffff ? 0 : conversion?.animBody ?? classicAnimationId,
        hue: fallbackHue || conversion?.hue || 0 };
    }
    const key = equipAnimCacheKey(bodyType, itemId, fallbackHue, this.graphicsVersion);
    const cached = this._equipAnimCache.get(key);
    if (cached) return this._touchCache(this._equipAnimCache, key, cached);
    const conversion = this.equipmentConversion(bodyType, itemId);
    // CUO only takes Equipconv's file hue when the equipped item itself is
    // unhued. The previous reversed precedence repainted dyed clothing.
    const resolved = {
      animBody: equipmentAnimationBody(this, itemId, conversion, bodyType),
      hue: conversion ? fallbackHue || conversion.hue || 0 : fallbackHue,
    };
    this._equipAnimCache.set(key, resolved);
    if (this._equipAnimCache.size > EQUIP_ANIM_CACHE_MAX) {
      const target = EQUIP_ANIM_CACHE_MAX - EQUIP_ANIM_CACHE_TRIM;
      while (this._equipAnimCache.size > target) {
        this._equipAnimCache.delete(this._equipAnimCache.keys().next().value);
      }
    }
    return resolved;
  }

  /** Map a living body → its corpse rendering body via Corpse.def. */
  resolveCorpseBody(body) {
    const corpse = this.mobilesAtlas?.corpseConv?.[body];
    if (!corpse || this.graphicsVersion !== 'originals' || this._customMobileBodies.has(body)) return corpse ?? null;
    const aliasBody = this.mobilesAtlas.aliases?.[body]?.trueBody;
    const original = this._specificMobileBody(body);
    const groups = original?.type === 'MONSTER' ? [2, 3] : original?.type === 'ANIMAL' ? [8, 12]
      : original && originalTribalPaintReferenceBody(body) ? [21, 22] : [];
    if (corpse.corpseBody === aliasBody && groups.length && groups.every(group => original.actions[group])) {
      return { ...corpse, corpseBody: body, authored: true };
    }
    return corpse;
  }

  async _loadAtlasPage(kind, pageIndex, priority = 1) {
    const key = this._atlasPageKey(kind, pageIndex);
    const tex = this._touchAtlasPageKey(key);
    if (tex) return tex;
    const unloading = this._atlasPageUnloads.get(key);
    if (unloading) {
      try { await unloading; } catch { /* best effort */ }
      const afterUnload = this._touchAtlasPageKey(key);
      if (afterUnload) return afterUnload;
    }
    const pending = this._atlasPageLoads.get(key);
    if (pending) {
      if (priority < 3) this._decodePool.promote(`atlas:${key}`, priority);
      return pending;
    }
    const load = this._decodePool.run(
      `atlas:${key}`, () => this._loadAtlasPageUncached(kind, pageIndex, key, priority), { priority },
    );
    this._atlasPageLoads.set(key, load);
    try {
      return await load;
    } finally {
      if (this._atlasPageLoads.get(key) === load) this._atlasPageLoads.delete(key);
    }
  }

  async _runAtlasPreloadQueue(jobs, concurrency = 2, onSettled = null, fixedKind = null) {
    if (!jobs) return;
    if (!jobs.length && !(jobs instanceof Set)) return;
    const list = [];
    if (jobs instanceof Set) {
      for (const page of jobs) list.push({ kind: fixedKind, page });
    } else {
      for (const job of jobs) list.push(fixedKind ? { kind: fixedKind, page: job } : job);
    }
    if (list.length === 0) return;
    const requestedConcurrency = Math.max(1, concurrency | 0 || 1);
    const maxPerIdle = Math.max(1, Math.min(
      list.length,
      requestedConcurrency,
      ATLAS_PRELOAD_MAX_PER_IDLE,
    ));
    this.assetPreloadStats = {
      jobs: list.length,
      completed: 0,
      batches: 0,
      maxBatchSize: 0,
      concurrency: requestedConcurrency,
      maxPerIdle,
    };
    for (let cursor = 0; cursor < list.length;) {
      await waitForAssetIdle();
      const batch = [];
      while (batch.length < maxPerIdle && cursor < list.length) {
        batch.push(list[cursor++]);
      }
      this.assetPreloadStats.batches++;
      if (batch.length > this.assetPreloadStats.maxBatchSize) {
        this.assetPreloadStats.maxBatchSize = batch.length;
      }
      await Promise.allSettled(batch.map(async (job) => {
        const kind = job?.kind ?? fixedKind;
        const page = job?.page;
        try {
          if (kind != null && Number.isFinite(page)) await this._loadAtlasPage(kind, page | 0, 3);
        } catch (e) {
          console.warn(`[assets] atlas preload failed ${kind}:${page}`, e?.message ?? e);
        } finally {
          this.assetPreloadStats.completed++;
          onSettled?.();
        }
      }));
    }
  }

  async _loadAtlasPageUncached(kind, pageIndex, key, priority = 1) {
    if (kind === 'poses') return loadClassicPosePage(this, pageIndex);
    let tex = null;
    // Padding widths used by each extractor (must match the file names).
    const PAD = { land: 2, static: 3, gump: 3, mobiles: 2, texmap: 2 };
    const padding = PAD[kind] ?? 2;
    const stem = `${kind}-atlas-${String(pageIndex).padStart(padding, '0')}`;
    // Prefer compressed `.ktx2` (Basis Universal) when the extractor
    // produced it — Pixi v8 ships a KTX2 loader that uploads BC7/ETC2C
    // directly to the GPU, halving VRAM and skipping the PNG-decode
    // burst on the main thread (~150 ms × 60 mobile pages on first
    // boot). PNG remains the canonical format; KTX2 is opt-in via the
    // extractor `--ktx2` flag. Standard-pipeline BasisU encoding stays
    // a P3 asset-build task, not a runtime-client gap.
    const mobilePage = kind === 'mobiles' ? this.mobilesAtlas?.pages?.[pageIndex] : null;
    const immutableMobileFile = /^mobiles-atlas-page-\d+-[a-f0-9]{16}\.png$/i.test(mobilePage?.file ?? '')
      ? mobilePage.file : null;
    const immutableMobileKtx2 = /^mobiles-atlas-page-\d+-[a-f0-9]{16}\.ktx2$/i.test(mobilePage?.ktx2?.file ?? '')
      ? mobilePage.ktx2.file : null;
    const candidates = immutableMobileFile
      ? [...(immutableMobileKtx2 ? [`${BASE}/${immutableMobileKtx2}`] : []), `${BASE}/${immutableMobileFile}`]
      : [`${BASE}/${stem}.ktx2`, `${BASE}/${stem}.png`];
    for (const url of candidates) {
      const started = performance.now();
      try {
        // HEAD pre-flight: file must exist AND be the expected binary
        // type. Vite's dev server falls back to index.html (200,
        // text/html) for any path that doesn't match a file on disk —
        // we filter that out so we don't try to parse HTML as a texture.
        const head = await fetch(url, { method: 'HEAD' });
        if (!head.ok) continue;
        const ct = (head.headers.get('content-type') || '').toLowerCase();
        if (ct.startsWith('text/') || ct.includes('html')) continue;
        tex = await Assets.load(url);
        // Pixi v8 warns + returns a falsy value when no parser matches
        // (e.g. .ktx2 without the basis transcoder registered). Treat
        // that as a load failure and fall through to the next candidate.
        if (!tex || !tex.source) { tex = null; continue; }
        // Pixel-art sampling: keep edges crisp at zoom > 1.
        try { tex.source.scaleMode = 'nearest'; } catch { /* ignore */ }
        tex._uoAtlasPageKey = key;
        tex._uoAtlasPageKind = kind;
        tex._uoAtlasPageUrl = url;
        // The compressed and PNG versions have independent content hashes.
        if (kind === 'mobiles') tex._uoReferenceUrl = candidates.at(-1);
        this._atlasPages.set(key, tex);
        const source = tex.source;
        const width = source?.pixelWidth || source?.width || tex.width || 0;
        const height = source?.pixelHeight || source?.height || tex.height || 0;
        this._atlasPageBytes.set(key, Math.max(0, width * height * 4));
        const existing = this._atlasPageTelemetry.get(key);
        this._atlasPageTelemetry.set(key, {
          key, kind, page: pageIndex | 0, url,
          loads: (existing?.loads ?? 0) + 1,
          format: url.endsWith('.ktx2') ? 'ktx2' : 'png',
          transferredBytes: Number(head.headers.get('content-length')) || 0,
          decodedBytes: Math.max(0, width * height * 4),
          loadMs: Number((performance.now() - started).toFixed(2)),
          loadedAt: Date.now(), lastUsedAt: existing?.lastUsedAt ?? 0,
          touches: existing?.touches ?? 0,
          prefetched: Number(priority) >= 3,
        });
        this._capAtlasPages(this.runtimeProfile?.atlasPages ?? ATLAS_PAGE_CACHE_MAX, key);
        return tex;
      } catch (e) {
        // KTX2 may be unsupported by the runtime even when the file
        // exists (older browser without WASM transcoder). Fall through
        // to the next candidate silently; the PNG fallback covers it.
        if (url.endsWith('.png')) console.warn(`[assets] missing atlas page ${url}`, e?.message);
      }
    }
    return null;
  }
}

export const assets = new AssetManager();
