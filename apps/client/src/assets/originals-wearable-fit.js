import { deferGfxRetry, GfxV2TransportTimeoutError, loadGfxV2Texture, trackGfxV2Texture } from './gfxv2.js';
import { ORIGINALS_FILE, ORIGINALS_PAPERDOLL_FIT_FORMAT, ORIGINALS_PAPERDOLL_FIT_PATH,
  isCanonicalPaperdollRegistration, originalsOutfitKey, validOriginalsDyeMix } from './original-art-index.js';
import { HUMANOID_BODIES, livingPaperdollBody, paperdollBodyGump } from '../shared/bodies.js';
import { LAYER_BACKPACK, LAYER_BEARD, LAYER_CLOAK, LAYER_FACE, LAYER_HAIR, LAYER_HELM, LAYER_MOUNT,
  LAYER_ROBE, LAYER_SHIRT, LAYER_TORSO, LAYER_TUNIC, WORN_LAYERS } from '../shared/layers.js';
import { matchesOriginalsFitActionEquipment, validOriginalsDirectEquipmentActions, validOriginalsFitActionEquipment,
  validOriginalsFitEquipmentActionOverrides, validOriginalsMountedRider } from './originals-fit-action-equipment.js';
import { GARGOYLE_FLIGHT_FRAME_COUNT, validOriginalsFitSupplementalActions } from './originals-fit-supplemental-actions.js';
import { validOriginalsFitItemOverrides } from './originals-fit-item-overrides.js';

const MANIFEST_PATH = /^\/custom\/nodeuo-originals\/fits\/fit-(\d{1,5})-([0-9a-f]{16,64})\.json$/;
const FIT_FORMAT = 'nodeuo.original-wearable-fit';
const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const validInteger = (n, min, max) => Number.isInteger(n) && n >= min && n <= max;
const textureKey = (fit, id) => `wearable-fit:${fit.file}:${fit.wearer}:${id}`;
const validManifest = (file, wearer) => typeof file === 'string' && Number(MANIFEST_PATH.exec(file)?.[1]) === wearer;

// A fit is opt-in from the Originals root index. The fit manifest stores
// frames[animation body][action][direction][frame] and paperdolls[gump ID].
// Fitted pieces live behind these scoped manifests, outside the flat overrides.
function selectOriginalsFit(manager, wearer, equipment) {
  if (manager.graphicsVersion !== 'originals' || !validInteger(wearer, 1, 65535)
    || manager._customMobileBodies?.has(wearer)) return null;
  const outfits = manager._originalArt?.wearableOutfits?.[wearer];
  const key = outfits && equipment?.size
    ? originalsOutfitKey([...equipment].filter(([layer]) => Number(layer) !== LAYER_MOUNT).map(([, item]) => item?.itemId))
    : null;
  const scoped = key && outfits[key];
  if (validManifest(scoped?.file, wearer)) return scoped;
  const general = manager._originalArt?.wearableFits?.[wearer];
  return validManifest(general?.file, wearer) ? general : null;
}

export function originalsFitDescriptor(manager, wearer, equipment) {
  return selectOriginalsFit(manager, wearer, equipment)?.file ?? null;
}

/** Start the optional outfit manifest while the native body is streaming. */
export function warmOriginalWearableFit(manager, wearer, equipment) {
  const file = originalsFitDescriptor(manager, wearer, equipment);
  if (file) return requestFitManifest(manager, wearer, file).promise;
  return null;
}

export function originalsPaperdollFitDescriptor(manager, wearer, equipment) {
  return selectCharacterPaperdoll(manager, wearer, equipment)?.file ?? standardPaperdollFitDescriptor(manager, wearer, equipment);
}

export function hasCharacterPaperdoll(manager, wearer, equipment) {
  return selectCharacterPaperdoll(manager, wearer, equipment) !== null;
}

// Keep the previous selection available for aliases and as an all-or-nothing
// fallback when the new figure cannot supply every visible plate.
export function standardPaperdollFitDescriptor(manager, wearer, equipment) {
  return canonicalPaperdollFitDescriptor(manager, wearer) ?? legacyPaperdollFitDescriptor(manager, wearer, equipment);
}

function selectCharacterPaperdoll(manager, wearer, equipment) {
  if (manager.graphicsVersion !== 'originals' || !HUMANOID_BODIES.has(wearer)
    || manager._customMobileBodies?.has(wearer)) return null;
  const set = manager._originalArt?.characterSets?.[wearer];
  if (!set) return null;
  const valid = file => typeof file === 'string' && Number(ORIGINALS_PAPERDOLL_FIT_PATH.exec(file)?.[1]) === wearer;
  const base = valid(set.paperdoll) ? set.paperdoll : null;
  if (isRecord(set.paperdollOutfits) && equipment?.size) {
    // Both UI surfaces use the raw equipment map. The backpack has a
    // separate inventory control and mounts never enter the frontal pose.
    const items = [];
    let face = -1;
    for (const [layer, item] of equipment) {
      if (Number(layer) === LAYER_FACE) face = items.length;
      if (Number(layer) !== LAYER_MOUNT && Number(layer) !== LAYER_BACKPACK) items.push(item?.itemId);
    }
    const key = originalsOutfitKey(items);
    if (key && valid(set.paperdollOutfits[key])) return { file: set.paperdollOutfits[key], key, base };
    if (face !== -1) {
      // Only accept the shorter key after the manifest opts into ignoring
      // facial markers. A regular equipped face retains its original behavior.
      items.splice(face, 1);
      const noFace = originalsOutfitKey(items);
      if (noFace && valid(set.paperdollOutfits[noFace])) {
        return { file: set.paperdollOutfits[noFace], key: noFace, base, skipFace: true };
      }
    }
  }
  return base ? { file: base, key: null, base } : null;
}

export function canonicalPaperdollFitDescriptor(manager, wearer) {
  if (manager.graphicsVersion !== 'originals' || !validInteger(wearer, 1, 65535)
    || manager._customMobileBodies?.has(wearer)) return null;
  const file = manager._originalArt?.paperdollFits?.[wearer]?.file;
  return typeof file === 'string' && Number(ORIGINALS_PAPERDOLL_FIT_PATH.exec(file)?.[1]) === wearer ? file : null;
}

export function originalPaperdollWearer(manager, body, equipment) {
  if (manager._customMobileBodies?.has(body | 0)) return body | 0;
  if (selectCharacterPaperdoll(manager, body, equipment)) return body;
  const liveBody = livingPaperdollBody(body);
  return canonicalPaperdollFitDescriptor(manager, liveBody) ? liveBody : manager.mobileRenderBody(body);
}

function legacyPaperdollFitDescriptor(manager, wearer, equipment) {
  const descriptor = selectOriginalsFit(manager, wearer, equipment);
  const file = descriptor?.paperdoll;
  if (typeof file === 'string' && Number(ORIGINALS_PAPERDOLL_FIT_PATH.exec(file)?.[1]) === wearer) return file;
  return descriptor?.file ?? null;
}

// A manifest is shared by every wearer of a kit. A smaller FIFO than
// the visible wardrobe evicted pending loads before the next render tick,
// so an entire crowd could get stuck on unrelated fallback equipment.
// The current catalog contains 32 scoped fits and six base fits.
const FIT_MANIFEST_LIMIT = 48;

function requestFitManifest(manager, wearer, file) {
  const cache = manager._originalWearableManifests ??= new Map();
  if (!cache.has(file)) {
    const entry = { fit: null };
    entry.promise = fetch(file, { cache: 'force-cache' }).then(async response => {
      if (!response.ok || !response.headers.get('content-type')?.includes('json')) return null;
      const data = await response.json();
      if (data?.schemaVersion !== 1 || data.format !== FIT_FORMAT || data.complete !== true
        || data.wearer !== wearer || !isRecord(data.frames) || !isRecord(data.paperdolls)
        || !isRecord(data.frames[wearer]) || !Object.keys(data.frames[wearer]).length
        || !validOriginalsFitActionEquipment(data.requiredEquipment, data.frames, wearer)
        || !validOriginalsFitEquipmentActionOverrides(data.equipmentActionOverrides, data.frames, wearer)
        || !validOriginalsDirectEquipmentActions(data.directEquipmentActions, data.frames, wearer)
        || !validOriginalsMountedRider(data.mountedRider, data.frames, wearer, data.requiredEquipment, data.mountedRiderTracks)
        || !validOriginalsFitSupplementalActions(data.supplementalActions, data.frames, wearer)
        || !validOriginalsFitItemOverrides(data.itemOverrides, data.frames, data.paperdolls, wearer, data.directEquipmentActions)
        || !validOriginalsDyeMix(data.dyeMix)) return null;
      entry.fit = { file, wearer, frames: data.frames, paperdolls: data.paperdolls, itemOverrides: data.itemOverrides,
        requiredEquipment: data.requiredEquipment, equipmentActionOverrides: data.equipmentActionOverrides,
        supplementalActions: data.supplementalActions, mountedRider: data.mountedRider,
        mountedRiderTracks: data.mountedRiderTracks, directEquipmentActions: data.directEquipmentActions,
        dyeMix: data.dyeMix };
      return entry.fit;
    }).catch(() => null);
    cache.set(file, entry);
    while (cache.size > FIT_MANIFEST_LIMIT) cache.delete(cache.keys().next().value);
  }
  return cache.get(file);
}

function validArt(row, mobile) {
  return row?.scale === 4 && typeof row.file === 'string' && ORIGINALS_FILE.test(row.file)
    && validInteger(row.w, 1, 4096) && validInteger(row.h, 1, 4096)
    && (mobile ? validInteger(row.cx, -4096, 4096) && validInteger(row.cy, -4096, 4096)
      : row.w === 260 && row.h === 237);
}

function requestPaperdollManifest(manager, wearer, file) {
  if (!ORIGINALS_PAPERDOLL_FIT_PATH.test(file)) return requestFitManifest(manager, wearer, file).promise;
  const cache = manager._originalPaperdollManifests ??= new Map();
  if (!cache.has(file)) {
    const request = fetch(file, { cache: 'force-cache' }).then(async response => {
      if (!response.ok || !response.headers.get('content-type')?.includes('json')) return null;
      const { schemaVersion, format, wearer: publishedWearer, paperdolls, itemOverrides, dyeMix, registration,
        outfitKey, complete, layerOverrides, ignoreFace } = await response.json();
      if (schemaVersion !== 1 || format !== ORIGINALS_PAPERDOLL_FIT_FORMAT || publishedWearer !== wearer
        || !isRecord(paperdolls) || !Object.keys(paperdolls).length
        || !validOriginalsFitItemOverrides(itemOverrides, {}, paperdolls, wearer)
        || !validOriginalsDyeMix(dyeMix)) return null;
      return { file, wearer, paperdolls, itemOverrides, dyeMix, registration, outfitKey, complete, layerOverrides, ignoreFace };
    }).catch(() => null);
    cache.set(file, request);
    while (cache.size > 12) cache.delete(cache.keys().next().value);
  }
  return cache.get(file);
}

function loadFitTexture(manager, fit, identity, row, mobile, priority = 0) {
  const cache = mobile ? manager._mobileTextures : manager._gumpTextures;
  const key = textureKey(fit, identity);
  const cached = cache.get(key);
  if (cached) return Promise.resolve(cached);
  const pending = manager._originalWearableTextureLoads ??= new Map();
  const failures = manager._originalWearableTextureFailures ??= new Set();
  if (failures.has(key) || manager._gfxV2RetryAt?.get(key) > Date.now()) return Promise.resolve(null);
  if (!pending.has(key)) {
    const load = manager._decodePool.run(key, async () => {
      // Old canonical plates stay neutral at zero. Character-set skin
      // retains the marker used by both portraits to choose a default hue.
      const useNeutral = isCanonicalPaperdollRegistration(fit.registration) && row.dyeMode === 'skin'
        && !fit.characterPaperdoll;
      const dyeMode = useNeutral ? 'partial' : row.dyeMode;
      const texture = await loadGfxV2Texture(manager, row.file, {
        scale: row.scale, width: row.w, height: row.h, mobile, dyeMode,
      });
      const bodyPlate = mobile ? identity.startsWith(`${fit.wearer}:`)
        : identity === `gump:${paperdollBodyGump(fit.wearer)}`;
      if (!bodyPlate && fit.dyeMix !== undefined) texture._uoDyeMix = fit.dyeMix;
      const value = mobile ? { texture, w: row.w, h: row.h, cx: row.cx, cy: row.cy } : texture;
      cache.set(key, value);
      manager._gfxV2RetryAt?.delete(key);
      trackGfxV2Texture(manager, texture, cache, key);
      const kind = mobile ? 'mobile' : 'gump';
      manager._capCache(cache, manager._cacheLimit(kind, mobile ? 8192 : 2048));
      return value;
    }, { priority }).catch(error => {
      if (error instanceof GfxV2TransportTimeoutError) deferGfxRetry(manager, key);
      else {
        manager._gfxV2RetryAt?.delete(key);
        failures.add(key);
        if (failures.size > 256) failures.delete(failures.values().next().value);
      }
      return null;
    }).finally(() => pending.delete(key));
    pending.set(key, load);
  }
  return pending.get(key);
}

function validMobileFitCycle(rows, frameCount) {
  return Array.isArray(rows) && rows.length === frameCount && rows.every(row => validArt(row, true));
}

function mobileFitClips(fit, wearer, action, direction, frameCount, equipment, mountedTracks) {
  const requests = [{ layer: null, body: wearer, action }, ...equipment];
  const direct = mountedTracks || fit.directEquipmentActions?.includes(action);
  const clips = [];
  for (const slot of requests) {
    const itemBody = fit.itemOverrides?.[slot.itemId]?.body;
    // An authored raw-item binding can supply art for an item whose native
    // equipment bank has no world sprites. Ignore unregistered items as before.
    if (slot.nonVisual && itemBody === undefined) continue;
    if (direct && slot.layer !== null) {
      const body = slot.animBody ?? slot.body;
      const track = itemBody ?? body;
      if (mountedTracks && !mountedTracks.includes(track)) return null;
      const rows = fit.frames[track]?.[action]?.[direction];
      if (!validMobileFitCycle(rows, frameCount)) return null;
      clips.push({ layer: slot.layer, body, track, id: `${track}:${action}:${direction}`, rows });
      continue;
    }
    if (itemBody !== undefined) {
      const rows = fit.frames[itemBody]?.[action]?.[direction];
      if (!validMobileFitCycle(rows, frameCount)) return null;
      clips.push({ layer: slot.layer, body: slot.animBody ?? slot.body, track: itemBody,
        id: `${itemBody}:${action}:${direction}`, rows });
      continue;
    }
    // A fitted item can supply its own animation before Body.def aliases it to another piece.
    if (slot.animBody !== undefined && slot.animBody !== slot.body
      && fit.equipmentActionOverrides?.[slot.animBody]?.includes(action)) {
      const authored = fit.frames[slot.animBody]?.[action]?.[direction];
      if (validMobileFitCycle(authored, frameCount)) {
        clips.push({ layer: slot.layer, body: slot.animBody, id: `${slot.animBody}:${action}:${direction}`, rows: authored });
        continue;
      }
    }
    const selectedAction = fit.equipmentActionOverrides?.[slot.body]?.includes(action) ? action : slot.action;
    const rows = fit.frames[slot.body]?.[selectedAction]?.[direction];
    if (!validMobileFitCycle(rows, frameCount)) return null;
    clips.push({ layer: slot.layer, body: slot.body, id: `${slot.body}:${selectedAction}:${direction}`, rows });
  }
  return matchesOriginalsFitActionEquipment(fit.requiredEquipment, action, clips) ? clips : null;
}

function hasCustomEquipment(manager, equipment) {
  return equipment.some(({ body, animBody }) => manager._customMobileBodies?.has(body)
    || manager._customMobileBodies?.has(animBody));
}

function hasShardGump(manager, id) {
  const override = manager._assetOverrides?.gump?.get(id);
  return Boolean(override && !override.gfxV2);
}

const canonicalPaperdollOverride = (manager, id) => hasShardGump(manager, id) || manager._patches?.gumps?.has(id);

// A moving actor can keep its previous, fully dressed pose while the next
// one streams. Null still means the renderer must try its ordinary layers.
export const PENDING_FIT = Symbol('pending outfit');

/** Publish only complete outfits. The normal path waits for every cycle. */
export function originalMobileFit(manager, wearer, bodyAction, direction, frame, frameCount, equipment, supplemental = false,
  file = originalsFitDescriptor(manager, wearer), mounted = false, moving = false) {
  if (!file || !Number.isInteger(frame) || !validInteger(frameCount, 1, 64) || !validInteger(direction, 0, 4)) return null;
  if (hasCustomEquipment(manager, equipment)) return null;
  const fit = requestFitManifest(manager, wearer, file).fit;
  if (!fit || (supplemental && !fit.supplementalActions?.includes(bodyAction))
    || (mounted && (!fit.mountedRider || bodyAction < 23 || bodyAction > 29))) return null;
  const clips = mobileFitClips(fit, wearer, bodyAction, direction, frameCount, equipment,
    mounted ? fit.mountedRiderTracks : undefined);
  if (!clips) return null;
  const selection = ((frame % frameCount) + frameCount) % frameCount;
  const cache = manager._mobileTextures;
  const allReady = new Map();
  const missing = [];
  let incomplete = false, failed = false, missingPhases;
  for (const { layer, id, rows } of clips) {
    const selected = cache.get(textureKey(fit, `${id}:${selection}`));
    allReady.set(layer, selected);
    for (const [i, row] of rows.entries()) {
      const identity = `${id}:${i}`;
      const key = textureKey(fit, identity);
      if (cache.has(key)) continue;
      incomplete = true;
      if (moving) {
        missingPhases ??= new Uint8Array(frameCount);
        missingPhases[i] = 1;
      }
      if (manager._originalWearableTextureLoads?.has(key)) continue;
      if (moving && (manager._originalWearableTextureFailures?.has(key)
          || manager._gfxV2RetryAt?.get(key) > Date.now())) failed = true;
      missing.push({ identity, row, phase: (i - selection + frameCount) % frameCount });
    }
  }
  let phase = selection;
  if (incomplete) {
    // The fitted cycle replaces a drawable native outfit atomically.
    // Let neighbouring actors' first frames through before an idle refit.
    const priority = supplemental || bodyAction === 4 || bodyAction === 25 ? 1 : 0;
    // Queue complete phases. Only the first pose is foreground work.
    // Give the opposite footfall priority over the rest of the stride.
    if (moving) missing.sort((a, b) => a.phase - b.phase);
    for (const { identity, row, phase: offset } of missing) {
      const next = frameCount >= 4 && offset === Math.floor(frameCount / 2) ? 1 : 2;
      void loadFitTexture(manager, fit, identity, row, true, moving && offset > 0 ? next : priority);
    }
    if (!moving || failed) return null;
    // Show the latest complete phase in this facing while the exact pose
    // is cold. Never change the movement clock or mix body and gear phases.
    while (missingPhases[phase]) {
      phase = (phase + frameCount - 1) % frameCount;
      if (phase === selection) return PENDING_FIT;
    }
    if (phase !== selection) {
      for (const { layer, id } of clips) {
        allReady.set(layer, cache.get(textureKey(fit, `${id}:${phase}`)));
      }
    }
  }
  const body = allReady.get(null);
  allReady.delete(null);
  return { fit, body, layers: allReady, phase };
}

export function originalSupplementalMobileFit(manager, wearer, action, direction, frame, equipment, file) {
  return originalMobileFit(manager, wearer, action, direction, frame, GARGOYLE_FLIGHT_FRAME_COUNT, equipment, true, file);
}

/** Load a detached one-shot appearance as one complete body and equipment set. */
export async function loadOriginalMobileFitCycles(manager, wearer, action, direction, equipment) {
  const file = originalsFitDescriptor(manager, wearer);
  if (!file || !validInteger(direction, 0, 4) || hasCustomEquipment(manager, equipment)) return null;
  const fit = await requestFitManifest(manager, wearer, file).promise;
  const count = fit?.frames[wearer]?.[action]?.[direction]?.length;
  if (!validInteger(count, 1, 64)) return null;
  const clips = mobileFitClips(fit, wearer, action, direction, count, equipment);
  if (!clips) return null;
  const loaded = await Promise.all(clips.map(async ({ layer, id, rows }) => [layer, await Promise.all(
    rows.map((row, frame) => loadFitTexture(manager, fit, `${id}:${frame}`, row, true, 1)),
  )]));
  if (loaded.some(([, rows]) => rows.some(row => !row || row.texture.destroyed))) return null;
  return new Map(loaded);
}

export function originalPaperdollFitKey(gumpId, itemId, layer) {
  if (itemId === undefined) return gumpId;
  return layer === undefined ? `${gumpId}:${itemId}` : `${gumpId}:${itemId}:${layer}`;
}

function layerBinding(fit, layer, itemId) {
  return fit.layerOverrides?.[layer]?.[itemId]?.gumpId ?? fit.itemOverrides?.[itemId]?.gumpId;
}

function validLayerOverrides(fit) {
  if (fit.layerOverrides === undefined) return true;
  return isRecord(fit.layerOverrides) && Object.entries(fit.layerOverrides).every(([layer, items]) =>
    String(Number(layer)) === layer && WORN_LAYERS.includes(Number(layer))
    && validOriginalsFitItemOverrides(items, {}, fit.paperdolls, fit.wearer));
}

// A cloak in characterSets is an entire back plate. Older paperdolls use
// a pre-cut overlay, so preserve the native order on every fallback.
export function paperdollStack(fit, rows) {
  if (!fit?.characterPaperdoll) return rows;
  const visible = rows.filter(row => !fit.coveredLayers?.has(row.layer));
  const cloak = visible.find(row => row.layer === LAYER_CLOAK);
  return cloak ? [cloak, ...visible.filter(row => row !== cloak)] : visible;
}

function characterPaperdollParts(manager, wearer, parts, fit, equipment) {
  const bodyId = paperdollBodyGump(wearer);
  if (fit?.registration !== 'front' || (fit.complete !== undefined && fit.complete !== true) || !parts.has(bodyId)) return null;
  if (!validLayerOverrides(fit) || (fit.ignoreFace !== undefined && typeof fit.ignoreFace !== 'boolean')) return null;
  const layers = new Map();
  for (const [layer, eq] of equipment ?? []) {
    if (eq?.itemId) layers.set(eq.itemId, Number(layer));
  }
  const coveredLayers = new Set();
  for (const { gumpId, itemId, layer = layers.get(itemId) } of parts.values()) {
    if (layer === LAYER_FACE && fit.ignoreFace) coveredLayers.add(LAYER_FACE);
    const plate = fit.paperdolls[layerBinding(fit, layer, itemId) ?? gumpId];
    if (layer === LAYER_HELM) {
      if (plate?.coversHair === true) coveredLayers.add(LAYER_HAIR);
      if (plate?.coversBeard === true) coveredLayers.add(LAYER_BEARD);
    }
    if (plate?.coversShirt === true && [LAYER_TORSO, LAYER_TUNIC, LAYER_ROBE].includes(layer)) {
      coveredLayers.add(LAYER_SHIRT);
    }
  }
  const visible = new Map();
  const items = [];
  const bindings = new Set([bodyId]);
  for (const [key, part] of parts) {
    const { gumpId, itemId, layer = layers.get(itemId) } = part;
    if (layer === LAYER_FACE && fit.ignoreFace) continue;
    // A helmet can mask a worn item without changing the exact outfit key.
    if (key !== bodyId) items.push(itemId);
    if (coveredLayers.has(layer)) continue;
    if (canonicalPaperdollOverride(manager, gumpId)) return null;
    const mapped = layerBinding(fit, layer, itemId);
    visible.set(key, { ...part, plateId: mapped ?? gumpId });
    const dye = fit.paperdolls[mapped ?? gumpId]?.dyeMode;
    if (dye !== undefined && dye !== 'skin' && dye !== 'partial' && dye !== 'full') return null;
    if (key === bodyId) continue;
    if ((mapped ?? gumpId) === bodyId || (mapped !== undefined && canonicalPaperdollOverride(manager, mapped))) return null;
    // A tailored outfit binds each visible item to its own clickable plate.
    if (fit.outfitKey !== undefined) {
      if (mapped === undefined || bindings.has(mapped)) return null;
      bindings.add(mapped);
    }
  }
  if (fit.outfitKey !== undefined && (typeof fit.outfitKey !== 'string' || originalsOutfitKey(items) !== fit.outfitKey)) return null;
  return { visible, coveredLayers };
}

/** Load the visible layers together when using a pose-specific fit. */
export async function originalPaperdollFit(manager, wearer, requests, file, isCurrent = null, equipment = null) {
  const selection = selectCharacterPaperdoll(manager, wearer, equipment);
  if (file === undefined) file = selection?.file ?? standardPaperdollFitDescriptor(manager, wearer, equipment);
  if (!file || (isCurrent && !isCurrent())) return null;
  const parts = new Map();
  let count = 0;
  for (const request of requests) {
    count++;
    const { gumpId, itemId, layer } = typeof request === 'number' ? { gumpId: request } : request;
    parts.set(originalPaperdollFitKey(gumpId, itemId, layer), { gumpId, itemId, layer });
  }
  if (file === selection?.file) {
    const active = isCurrent;
    isCurrent = () => {
      if (active && !active()) return false;
      const current = selectCharacterPaperdoll(manager, wearer, equipment);
      return current?.file === selection.file && current.key === selection.key && current.base === selection.base
        && current.skipFace === selection.skipFace;
    };
    const candidates = new Set([file, selection.base].filter(Boolean));
    for (const candidate of candidates) {
      const manifest = await requestPaperdollManifest(manager, wearer, candidate);
      if (!isCurrent()) return null;
      if (candidate === file && selection.key && manifest?.outfitKey !== selection.key) continue;
      if (candidate === file && selection.skipFace && manifest?.ignoreFace !== true) continue;
      const plates = characterPaperdollParts(manager, wearer, parts, manifest, equipment);
      if (count !== parts.size || !plates) continue;
      // Keep origin-specific dye and preview policy out of the shared manifest cache.
      const fit = { ...manifest, characterPaperdoll: true, coveredLayers: plates.coveredLayers };
      const fitted = await loadPaperdollPlates(manager, wearer, plates.visible, fit, isCurrent);
      if (fitted) return fitted;
      if (!isCurrent()) return null;
    }
    const previous = standardPaperdollFitDescriptor(manager, wearer, equipment);
    if (!previous || candidates.has(previous)) return null;
    file = previous;
  }
  const canonical = canonicalPaperdollFitDescriptor(manager, wearer);
  if (file === canonical) {
    const fit = await requestPaperdollManifest(manager, wearer, file);
    if (isCurrent && !isCurrent()) return null;
    const bodyId = paperdollBodyGump(wearer);
    if (fit?.registration === 'front') {
      // The atlas uses a different pose. A missing frontal layer switches the
      // complete appearance, including the body, to Classic registration.
      if (parts.has(bodyId) && ![...parts.values()].some(({ gumpId }) => canonicalPaperdollOverride(manager, gumpId))) {
        const fitted = await loadPaperdollPlates(manager, wearer, parts, fit, isCurrent);
        if (fitted) return fitted;
      }
      if (isCurrent && !isCurrent()) return null;
      const rows = await Promise.all([...parts].map(async ([key, { gumpId }]) =>
        [key, await manager.gumpTexture(gumpId, { classic: true }).catch(() => null)]));
      return isCurrent && !isCurrent() ? null : { fit: null, textures: new Map(rows) };
    }
    if (fit?.registration === 'classic' && validArt(fit.paperdolls[bodyId], false)) {
      const rows = await Promise.all([...parts].map(async ([key, { gumpId, itemId }]) =>
        [key, await fittedPaperdollTexture(manager, fit, gumpId, itemId)]));
      if (isCurrent && !isCurrent()) return null;
      const textures = new Map(rows);
      if (textures.get(bodyId)) return { fit, textures };
    }
  }
  if ([...parts.values()].some(({ gumpId }) => hasShardGump(manager, gumpId))) return null;
  const legacy = file === canonical ? legacyPaperdollFitDescriptor(manager, wearer, equipment) : file;
  const general = legacyPaperdollFitDescriptor(manager, wearer);
  const candidates = new Set([legacy, general].filter(Boolean));
  for (const candidate of candidates) {
    if (isCurrent && !isCurrent()) return null;
    const fit = await requestPaperdollManifest(manager, wearer, candidate);
    if (!fit || fit.registration === 'front') continue;
    const fitted = await loadPaperdollPlates(manager, wearer, parts, fit, isCurrent);
    if (fitted) return fitted;
  }
  return null;
}

async function loadPaperdollPlates(manager, wearer, parts, fit, isCurrent) {
  const ids = [...parts.values()].map(({ gumpId, itemId, plateId }) => plateId ?? fit.itemOverrides?.[itemId]?.gumpId ?? gumpId);
  const plates = ids.map(id => fit.paperdolls[id]);
  if (plates.some(row => !validArt(row, false))) return null;
  while (!isCurrent || isCurrent()) {
    const textures = await Promise.all(plates.map((row, i) => loadFitTexture(manager, fit, `gump:${ids[i]}`, row, false)));
    if (isCurrent && !isCurrent()) return null;
    const missing = ids.filter((id, i) => !textures[i] || textures[i].destroyed);
    if (!missing.length) {
      return { fit, textures: new Map([...parts.keys()].map((key, index) => [key, textures[index]])) };
    }
    if (!isCurrent || fit.registration === 'front') return null;
    // Keep the entire registered figure on fallback until every plate is ready.
    // Only failed transports receive a retry deadline from the texture loader.
    const retries = missing.map(id => manager._gfxV2RetryAt?.get(textureKey(fit, `gump:${id}`)));
    if (retries.some(time => !Number.isFinite(time))) return null;
    const delay = Math.max(0, Math.max(...retries) - Date.now());
    await new Promise(resolve => setTimeout(resolve, delay));
  }
  return null;
}

export async function fittedPaperdollTexture(manager, fit, gumpId, itemId, layer) {
  const mapped = fit?.characterPaperdoll ? layerBinding(fit, layer, itemId) : fit?.itemOverrides?.[itemId]?.gumpId;
  if (fit?.characterPaperdoll && ((fit.outfitKey !== undefined && mapped === undefined)
    || (layer === LAYER_FACE && fit.ignoreFace))) return null;
  const selectedGump = mapped ?? gumpId;
  const row = fit?.paperdolls?.[selectedGump];
  const overridden = isCanonicalPaperdollRegistration(fit?.registration)
    ? canonicalPaperdollOverride(manager, gumpId) : hasShardGump(manager, gumpId);
  if (validArt(row, false) && !overridden) {
    const texture = await loadFitTexture(manager, fit, `gump:${selectedGump}`, row, false);
    if (texture && !texture.destroyed) return texture;
  }
  return fit?.registration === 'classic' ? manager.gumpTexture(gumpId, { classic: true }).catch(() => null) : null;
}
