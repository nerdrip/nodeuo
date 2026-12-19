import { createHash, randomUUID } from 'node:crypto';
import { link, mkdir, readFile, readdir, realpath, rename, stat, unlink, writeFile } from 'node:fs/promises';
import { basename, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { imagegenShardKey } from '../../apps/client/src/assets/gfxv2-imagegen-index.js';
import { ORIGINALS_FILE, ORIGINALS_ROOT, ORIGINALS_FORMAT, ORIGINALS_SHARD_FORMAT, ORIGINALS_PAPERDOLL_FIT_FORMAT, ORIGINALS_PAPERDOLL_FIT_PATH, isOriginalsRecordMap, originalsOutfitKey, validOriginalsDyeMix,
  isCanonicalPaperdollRegistration, originalArtShardKey, originalArtShardPath, validOriginalArtShardPath } from '../../apps/client/src/assets/original-art-index.js';
import { originalsFitEquipmentChoices } from '../../apps/client/src/assets/originals-fit-action-equipment.js';
import { validOriginalsFitItemOverrides } from '../../apps/client/src/assets/originals-fit-item-overrides.js';
import {
  gargishEquipmentBinding, originalCreatureDefinitionKey, originalFrontOnlyAnimalBank, originalGhostFrameGeometry, originalGhostReferenceBody,
  originalHumanoidCreatureBody, originalTribalPaintReferenceBody,
  ORIGINAL_SPECTRAL_ARMOUR_BODY, ORIGINAL_TIMBER_WOLF_BODY,
  parseOriginalCreatureAnimation, parseOriginalEquipmentAnimation,
} from '../../apps/client/src/assets/originals-creature-animations.js';
import { BODY_GARGOYLE_FEMALE, BODY_GARGOYLE_MALE, isHumanoidBody, paperdollBodyGump } from '../../apps/client/src/shared/bodies.js';
import { retryImagegenFileIo, withImagegenCliLock } from './gfxv2-imagegen-cli-lock.mjs';
import { readOriginalsAuxiliaryBundle } from './nodeuo-originals-auxiliary.mjs';
import { LEGACY_ORIGINALS_ARCHIVE, ORGANIZED_ORIGINALS_LAYOUT,
  originalsCatalogDirectory, originalsPublishedArtPath } from './nodeuo-originals-art-path.mjs';
import { originalsMobileDirectory, readOriginalsMobileRoutes } from './nodeuo-originals-art-routes.mjs';
import { normalizeOriginalsDye, originalsDyeProfile, originalsDyeTarget, originalsFitDyeTargets,
  readOriginalsDyeReference } from './nodeuo-originals-dye.mjs';
import { fitLocalPath, readWearableFit, verifyWearableFitImage } from './nodeuo-originals-fits.mjs';
import { readOriginalsLeafRoofBundle } from './nodeuo-originals-leaf-roofs.mjs';
import sharp from './safe-sharp.js';

const root = resolve(import.meta.dirname, '../..');
const publicDirectory = resolve(root, 'apps/client/public');
const defaultRuntime = resolve(publicDirectory, 'custom/nodeuo-originals');
const defaultWorkspace = resolve(root, '.profiles/nodeuo-originals');
const scale = 4;
const tileKinds = new Set(['land', 'static', 'gump', 'texmap']);
const digest = (...buffers) => buffers.reduce((hash, buffer) => hash.update(buffer), createHash('sha256')).digest('hex');
const json = async path => JSON.parse(await readFile(path, 'utf8'));
const indexNumber = number => Number.isSafeInteger(number) && number >= 0;
const dimension = number => Number.isSafeInteger(number) && number >= 1 && number <= 4096;
const anchorOffset = number => Number.isSafeInteger(number) && Math.abs(number) <= 4096;
const rawImage = ({ data, info }) => sharp(data, { raw: info });

export function rewriteFitArt(fit, place) {
  for (const [body, actions] of Object.entries(fit.frames)) {
    const role = Number(body) === fit.wearer ? 'body' : `equipment-${body}`;
    for (const [action, dirs] of Object.entries(actions)) {
      for (const [direction, rows] of Object.entries(dirs)) {
        const directory = `mobiles/fitted/body-${fit.wearer}/${role}/group-${action.padStart(2, '0')}/dir-${direction}`;
        for (const row of rows) row.file = place(row.file, directory);
      }
    }
  }
  for (const row of Object.values(fit.paperdolls)) {
    row.file = place(row.file, `gumps/paperdolls/body-${fit.wearer}`);
  }
}

function targetResolver(assets) {
  const cache = new Map();
  const load = file => {
    if (!cache.has(file)) cache.set(file, json(resolve(assets, file)));
    return cache.get(file);
  };
  return async target => {
    if (target?.key) {
      const shard = typeof target.key === 'string' && imagegenShardKey(target.key);
      if (!shard || !dimension(target.w) || !dimension(target.h))
        throw new Error(`Invalid explicit target ${JSON.stringify(target)}`);
      if (shard.startsWith('mobiles/') && (target.cx !== undefined || target.cy !== undefined)) {
        if (![target.cx, target.cy].every(anchorOffset)) throw new Error(`Invalid mobile anchor for ${target.key}`);
        return { key: target.key, w: target.w, h: target.h, flip: target.flip, cx: target.cx, cy: target.cy };
      }
      return { key: target.key, w: target.w, h: target.h, flip: target.flip };
    }

    const catalog = await load('nodeuo-originals-support/index.json');
    if (!catalog.complete || catalog.scale !== scale) throw new Error('A complete GFX v2 4× catalog is required');
    const { kind, id, body, action, direction, frame } = target ?? {};
    let record;
    if (tileKinds.has(kind) && indexNumber(id)) {
      record = (await load(catalog.metadata[kind])).tiles[id];
    } else if (kind === 'mobiles' && [body, action, direction, frame].every(indexNumber)) {
      const index = await load(catalog.mobileIndex);
      const file = index.shards[Math.floor(body / index.shardSize)]?.file;
      if (file) record = (await load(file)).bodies[body]?.actions[action]?.dirs[direction]?.[frame];
    }
    const key = record?.customFile ?? record?.file;
    if (!key || !imagegenShardKey(key) || !dimension(record.w) || !dimension(record.h))
      throw new Error(`Missing or invalid catalog target ${JSON.stringify(target)}`);
    if (kind === 'mobiles' && [target.w, target.h, target.cx, target.cy].some(value => value !== undefined)) {
      const { w = record.w, h = record.h, cx, cy } = target;
      // Placement uses cx from the left edge and cy from the bottom edge.
      if (![w, h].every(dimension) || ![cx, cy].every(anchorOffset))
        throw new Error(`Invalid original mobile geometry for ${key}`);
      return { key, w, h, cx, cy, flip: target.flip };
    }
    return { key, w: record.w, h: record.h, flip: target.flip, originalFile: record.originalFile };
  };
}

function removeMagenta({ data, info }) {
  const { width, height } = info;
  const pixels = width * height;
  const queue = new Uint32Array(pixels);
  let pending = 0;
  function visit(pixel, strong = false) {
    const from = pixel * 4;
    const magenta = Math.min(data[from], data[from + 2]);
    if (!data[from + 3] || magenta < (strong ? 145 : 115) || magenta - data[from + 1] < (strong ? 95 : 55)) return;
    data.fill(0, from, from + 4);
    queue[pending++] = pixel;
  }
  // Strong chroma is a background key even inside closed handles and rings.
  // Lower the threshold only where a pixel touches a known background area.
  for (let pixel = 0; pixel < pixels; pixel++) visit(pixel, true);
  for (let x = 0; x < width; x++) { visit(x); visit(pixels - width + x); }
  for (let y = 1; y < height - 1; y++) { visit(y * width); visit(y * width + width - 1); }
  for (let cursor = 0; cursor < pending; cursor++) {
    const pixel = queue[cursor];
    if (pixel % width) visit(pixel - 1);
    if (pixel % width !== width - 1) visit(pixel + 1);
    if (pixel >= width) visit(pixel - width);
    if (pixel < pixels - width) visit(pixel + width);
  }
}

function alphaBounds({ data, info }, allowEmpty = false) {
  const { width, height } = info;
  let left = width, top = height, right = -1, bottom = -1, opaque = 0;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    if (!data[(y * width + x) * 4 + 3]) continue;
    left = Math.min(left, x); top = Math.min(top, y);
    right = Math.max(right, x); bottom = Math.max(bottom, y);
    opaque++;
  }
  if (!opaque) {
    if (allowEmpty) return { opaque, rect: null };
    throw new Error('The source cell has no visible pixels');
  }
  return { opaque, rect: { left, top, width: right - left + 1, height: bottom - top + 1 } };
}

export function blendEdges({ data, info: { width, height } }) {
  function blend(a, b, factor) {
    for (let channel = 0; channel < 4; channel++) {
      const first = a * 4 + channel, last = b * 4 + channel;
      const delta = (data[first] - data[last]) * factor;
      data[first] = Math.round(data[first] - delta);
      data[last] = Math.round(data[last] + delta);
    }
  }
  const horizontal = Math.max(1, Math.floor(width / 10));
  for (let x = 0; x < horizontal; x++) {
    const factor = 0.5 * (1 - x / horizontal) ** 2;
    for (let y = 0; y < height; y++) blend(y * width + x, (y + 1) * width - x - 1, factor);
  }
  const vertical = Math.max(1, Math.floor(height / 10));
  for (let y = 0; y < vertical; y++) {
    const factor = 0.5 * (1 - y / vertical) ** 2;
    for (let x = 0; x < width; x++) blend(y * width + x, (height - y - 1) * width + x, factor);
  }
}

export function projectDiamond({ data, info }) {
  const { width, height } = info;
  const projected = Buffer.alloc(data.length);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    // Project a square material onto the client's flat land footprint.
    const u = (x + 0.5) / width + (y + 0.5) / height - 0.5;
    const v = (y + 0.5) / height - (x + 0.5) / width + 0.5;
    if (u < 0 || u > 1 || v < 0 || v > 1) continue;
    const sourceX = u * (width - 1), sourceY = v * (height - 1);
    const left = Math.floor(sourceX), top = Math.floor(sourceY);
    const right = Math.min(width - 1, left + 1), bottom = Math.min(height - 1, top + 1);
    const fx = sourceX - left, fy = sourceY - top;
    for (let channel = 0; channel < 4; channel++) {
      const near = data[(top * width + left) * 4 + channel] * (1 - fx) + data[(top * width + right) * 4 + channel] * fx;
      const far = data[(bottom * width + left) * 4 + channel] * (1 - fx) + data[(bottom * width + right) * 4 + channel] * fx;
      projected[(y * width + x) * 4 + channel] = Math.round(near * (1 - fy) + far * fy);
    }
  }
  return { data: projected, info };
}

async function loadCell(tile, directory, images) {
  const { image, crop, fit, shape, keyColor, exactPng = false, nativeEmpty = false } = tile;
  if (typeof image !== 'string' || !image.trim()) throw new Error('A source image path is required');
  if (fit && !['cover', 'contain'].includes(fit)) throw new Error(`Invalid fit ${fit}`);
  if (shape && shape !== 'diamond') throw new Error(`Invalid shape ${shape}`);
  if (keyColor && keyColor !== 'magenta') throw new Error(`Invalid color key ${keyColor}`);
  if (typeof exactPng !== 'boolean') throw new Error('exactPng must be a boolean');
  if (typeof nativeEmpty !== 'boolean' || (nativeEmpty && !exactPng)) {
    throw new Error('A native empty slot requires an exact PNG');
  }
  if (exactPng && (crop || fit || shape || keyColor || tile.trim || tile.seamless)) {
    throw new Error('An exact PNG cannot request image transformations');
  }
  const path = resolve(directory, image);
  let bytes;
  if (exactPng) {
    bytes = await readFile(path);
  } else {
    if (!images.has(path)) images.set(path, readFile(path));
    bytes = await images.get(path);
  }
  const pipeline = sharp(bytes);
  if (exactPng) {
    const meta = await pipeline.metadata();
    if (meta.format !== 'png' || meta.space !== 'srgb' || meta.depth !== 'uchar'
      || !meta.hasAlpha || meta.channels !== 4 || meta.hasProfile || (meta.pages ?? 1) !== 1) {
      throw new Error('An exact PNG must be a single 8-bit sRGB RGBA image');
    }
  }
  if (crop) {
    if (!Array.isArray(crop) || crop.length !== 4 || !crop.every(indexNumber) || !crop[2] || !crop[3])
      throw new Error(`Invalid crop ${JSON.stringify(crop)}`);
    const [left, top, width, height] = crop;
    pipeline.extract({ left, top, width, height });
  }
  const cell = await pipeline.toColourspace('srgb').ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const source = digest(`${cell.info.width}x${cell.info.height}:`, cell.data);
  if (keyColor) removeMagenta(cell);
  const { opaque, rect } = alphaBounds(cell, nativeEmpty);
  const pixels = cell.info.width * cell.info.height;
  if (nativeEmpty && opaque) throw new Error('A native empty slot requires a fully transparent PNG');
  if (keyColor && opaque === pixels) throw new Error('Color key did not produce a transparent background');
  if ((shape || tile.seamless) && opaque !== pixels) throw new Error('Terrain material cells must be opaque');
  if (exactPng) return { source, exact: { path, bytes, width: cell.info.width, height: cell.info.height } };
  const bitmap = rawImage(cell);
  if (tile.trim) bitmap.extract(rect);
  return { source, bitmap };
}

async function renderTile(bitmap, tile, { fit, flip, w, h }) {
  const resized = await bitmap.clone().resize(w * scale, h * scale, {
    fit,
    position: fit === 'contain' ? 'south' : 'centre',
    background: { r: 0, g: 0, b: 0, alpha: 0 },
  }).raw().toBuffer({ resolveWithObject: true });
  if (tile.seamless) blendEdges(resized);
  return rawImage(tile.shape === 'diamond' ? projectDiamond(resized) : resized).flop(flip).png().toBuffer();
}

async function publishFile(path, bytes) {
  const temporary = `${path}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporary, bytes, { flag: 'wx' });
    const timeout = basename(path) === 'index.json' ? 30_000 : undefined;
    await retryImagegenFileIo(() => rename(temporary, path), timeout);
  } catch (error) {
    await unlink(temporary).catch(() => {});
    throw error;
  }
}

async function publishPaperdollFitDescriptor(runtime, descriptor, fit, save = publishFile) {
  const { wearer, paperdolls, dyeMix } = fit;
  const itemOverrides = fit.itemOverrides && Object.fromEntries(
    Object.entries(fit.itemOverrides).map(([id, { gumpId }]) => [id, { gumpId }]),
  );
  const bytes = JSON.stringify({
    schemaVersion: 1, format: ORIGINALS_PAPERDOLL_FIT_FORMAT, wearer, paperdolls, itemOverrides, dyeMix,
  }) + '\n';
  const paperdoll = `${ORIGINALS_ROOT}fits/paperdoll-${wearer}-${digest(bytes)}.json`;
  await save(fitLocalPath(runtime, paperdoll), bytes);
  return { ...descriptor, paperdoll };
}

async function readManifest(runtime, allowMissing = false) {
  try {
    const bytes = await readFile(resolve(runtime, 'index.json'));
    const index = JSON.parse(bytes);
    if (index?.format !== ORIGINALS_FORMAT || ![1, 2].includes(index.schemaVersion)
      || !isOriginalsRecordMap(index.schemaVersion === 1 ? index.replacements : index.shards))
      throw new Error('Invalid NodeUO Originals index');
    return { index, bytes };
  } catch (error) {
    if (!allowMissing || error.code !== 'ENOENT') throw error;
    return { index: { schemaVersion: 2, format: ORIGINALS_FORMAT, shards: {}, counts: countRows({}) }, bytes: null };
  }
}

function countRows(replacements) {
  const rows = Object.values(replacements);
  const sources = new Set(), files = new Set();
  for (const row of rows) {
    if (row.source) sources.add(row.source);
    if (row.file) files.add(row.file);
  }
  return { sourceCells: sources.size, outputFiles: files.size, replacementTargets: rows.length };
}

const manifestBytes = index => JSON.stringify(index, null, 2) + '\n';
const referenceRevision = shards => digest(JSON.stringify(
  Object.keys(shards).sort().map(key => [key, shards[key].file, shards[key].count]),
));
const localShardPath = (runtime, url) => resolve(runtime, url.slice(ORIGINALS_ROOT.length));

async function readShard(runtime, key, descriptor) {
  const path = descriptor?.file;
  if (!validOriginalArtShardPath(path, key)) throw new Error(`Invalid Originals shard path for ${key}`);
  const bytes = await readFile(localShardPath(runtime, path));
  if (originalArtShardPath(key, digest(bytes)) !== path) throw new Error(`Originals shard contents changed: ${path}`);
  const shard = JSON.parse(bytes);
  if (shard?.schemaVersion !== 1 || shard.format !== ORIGINALS_SHARD_FORMAT || shard.key !== key
    || !isOriginalsRecordMap(shard.replacements)) throw new Error(`Invalid Originals shard ${path}`);
  const sources = Object.keys(shard.replacements);
  if (sources.length !== descriptor.count || sources.some(source => originalArtShardKey(source) !== key))
    throw new Error(`Invalid Originals shard membership in ${path}`);
  return shard.replacements;
}

// Read-only tools can stream and discard one validated shard at a time
// instead of materialising the entire replacement catalogue.
export { readManifest as readOriginalsManifest, readShard as readOriginalsShard };

export async function readOriginalsIndex(runtime = defaultRuntime) {
  const { index } = await readManifest(runtime);
  if (index.schemaVersion === 1) return { ...index, counts: countRows(index.replacements) };
  const replacements = {};
  for (const [key, descriptor] of Object.entries(index.shards)) {
    Object.assign(replacements, await readShard(runtime, key, descriptor));
  }
  const counts = countRows(replacements);
  if (Object.keys(counts).some(key => counts[key] !== index.counts?.[key])) throw new Error('Originals index totals do not match its shards');
  return { ...index, replacements, counts };
}

function shardGroups(replacements) {
  const groups = new Map();
  for (const [source, row] of Object.entries(replacements)) {
    const key = originalArtShardKey(source);
    if (!key) throw new Error(`Cannot shard Originals source ${source}`);
    if (!groups.has(key)) groups.set(key, {});
    groups.get(key)[source] = row;
  }
  return groups;
}

async function publishShard(runtime, key, replacements, save = publishFile) {
  const bytes = JSON.stringify({ schemaVersion: 1, format: ORIGINALS_SHARD_FORMAT, key, replacements });
  const file = originalArtShardPath(key, digest(bytes));
  await save(localShardPath(runtime, file), bytes);
  return { file, count: Object.keys(replacements).length };
}

export async function migrateOriginalsIndex({ runtime = defaultRuntime, workspace = defaultWorkspace } = {}) {
  return withImagegenCliLock({ workspace, command: 'accept', key: runtime }, async () => {
    const { index } = await readManifest(runtime);
    if (index.schemaVersion === 2) return { migrated: false, ...index.counts, shards: Object.keys(index.shards).length };
    const { replacements, ...metadata } = index;
    const shards = {};
    await mkdir(resolve(runtime, 'manifests'), { recursive: true });
    for (const [key, rows] of shardGroups(replacements)) shards[key] = await publishShard(runtime, key, rows);
    const next = { ...metadata, schemaVersion: 2, shards, counts: countRows(replacements) };
    await publishFile(resolve(runtime, 'index.json'), manifestBytes(next));
    return { migrated: true, ...next.counts, shards: Object.keys(shards).length };
  });
}

export async function organizeOriginalsArt({
  runtime = defaultRuntime, workspace = defaultWorkspace, assets = resolve(publicDirectory, 'assets'),
  archive = resolve(publicDirectory, '..', LEGACY_ORIGINALS_ARCHIVE), planOnly = false, report = () => {},
  existingFileIds,
} = {}) {
  return withImagegenCliLock({ workspace, command: 'accept', key: runtime }, async () => {
    const { index, bytes } = await readManifest(runtime);
    if (index.schemaVersion !== 2) throw new Error('Shard the Originals index before organizing art');
    const oldArt = /\/art\/(?:catalog\/|authored\/|wearable-fits\/|[^/]+\.png$)/;
    const links = new Map(), directories = new Map(), totals = {};
    const save = async (path, contents) => {
      if (existingFileIds) {
        const previous = await readFile(path).catch(error => {
          if (error.code !== 'ENOENT') throw error;
          return null;
        });
        if (previous) {
          if (!previous.equals(Buffer.from(contents))) throw new Error(`Conflicting staged manifest: ${path}`);
          return;
        }
      }
      await publishFile(path, contents);
    };
    const stage = (file, directory) => {
      if (!ORIGINALS_FILE.test(file)) throw new Error(`Invalid art path: ${file}`);
      if (!oldArt.test(file)) return file;
      const target = originalsPublishedArtPath(basename(file), directory);
      if (!links.has(target)) {
        links.set(target, file);
        const category = directory.split('/')[0];
        totals[category] = (totals[category] ?? 0) + 1;
      }
      return target;
    };

    if (index.artLayout !== ORGANIZED_ORIGINALS_LAYOUT) {
      const mobileRoutes = await readOriginalsMobileRoutes(assets, index.creatureAnimations);
      const shards = {}, outputFiles = new Set();
      for (const [key, descriptor] of Object.entries(index.shards)) {
        const rows = await readShard(runtime, key, descriptor);
        for (const [source, row] of Object.entries(rows)) {
          row.file = stage(row.file, originalsCatalogDirectory(source, mobileRoutes));
          outputFiles.add(row.file);
        }
        if (!planOnly) shards[key] = await publishShard(runtime, key, rows, save);
      }
      const stageFit = async (wearer, descriptor) => {
        const { fit } = await readWearableFit(runtime, Number(wearer), descriptor);
        rewriteFitArt(fit, stage);
        const body = JSON.stringify(fit) + '\n';
        const file = `${ORIGINALS_ROOT}fits/fit-${wearer}-${digest(body)}.json`;
        const next = { ...descriptor, file };
        if (planOnly) return next;
        await save(fitLocalPath(runtime, file), body);
        return publishPaperdollFitDescriptor(runtime, next, fit, save);
      };
      const wearableFits = {};
      for (const [wearer, descriptor] of Object.entries(index.wearableFits ?? {})) {
        wearableFits[wearer] = await stageFit(wearer, descriptor);
      }
      const wearableOutfits = {};
      if (index.wearableOutfits !== undefined) {
        if (!isOriginalsRecordMap(index.wearableOutfits)) throw new Error('Invalid Originals outfit registry');
        for (const [wearer, registry] of Object.entries(index.wearableOutfits)) {
          if (!isOriginalsRecordMap(registry)) throw new Error(`Invalid Originals outfit registry for body ${wearer}`);
          const outfits = wearableOutfits[wearer] = {};
          for (const [key, descriptor] of Object.entries(registry)) {
            if (originalsOutfitKey(key.split('-').map(Number)) !== key) throw new Error(`Invalid Originals outfit key: ${key}`);
            outfits[key] = await stageFit(wearer, descriptor);
          }
        }
      }
      for (const registry of [index.creatureAnimations, index.equipmentAnimations]) {
        for (const [id, animation] of Object.entries(registry ?? {})) {
          for (const [group, { dirs }] of Object.entries(animation.actions)) {
            for (const [direction, rows] of Object.entries(dirs)) {
              const directory = originalsMobileDirectory(Number(id), Number(group), Number(direction),
                { kind: animation.type, name: animation.name });
              for (const row of rows) if (row) row.file = stage(row.file, directory);
            }
          }
        }
      }
      const counts = { ...index.counts, outputFiles: outputFiles.size };
      let alreadyLinked = 0, unscannedSources = 0;
      if (existingFileIds) {
        for (const [target, file] of links) {
          const to = fitLocalPath(runtime, target), from = fitLocalPath(runtime, file);
          const sourceId = existingFileIds.get(from);
          if (!sourceId) {
            // Art may have been published while the read-only snapshot was
            // running. Link these sources through the normal live check.
            unscannedSources++;
            continue;
          }
          const targetId = existingFileIds.get(to);
          if (targetId && targetId !== sourceId) throw new Error(`Conflicting art in the link inventory: ${to}`);
          if (targetId) {
            links.delete(target);
            alreadyLinked++;
          }
        }
      }
      const planned = links.size + alreadyLinked;
      report({ phase: 'planned', links: planned, alreadyLinked, unscannedSources, remaining: links.size, categories: totals, counts });
      if (planOnly) return { planned, alreadyLinked, unscannedSources, remaining: links.size, categories: totals, counts };
      const jobs = links.entries();
      let completed = 0;
      const workers = Array.from({ length: 24 }, async () => {
        for (const [target, file] of jobs) {
          const to = fitLocalPath(runtime, target), from = fitLocalPath(runtime, file);
          const directory = dirname(to);
          if (!directories.has(directory)) directories.set(directory, mkdir(directory, { recursive: true }));
          await directories.get(directory);
          try {
            await retryImagegenFileIo(() => link(from, to));
          } catch (error) {
            if (error.code !== 'EEXIST') throw error;
            const [existing, original] = await Promise.all([stat(to, { bigint: true }), stat(from, { bigint: true })]);
            if (existing.dev !== original.dev || existing.ino !== original.ino) {
              if (!basename(file).match(/^[0-9a-f]{64}\.png$/) ||
                digest(await readFile(to)) !== basename(file, '.png')) throw new Error(`Conflicting art: ${to}`, { cause: error });
            }
          }
          if (++completed % 50000 === 0) report({ phase: 'linking', completed: completed + alreadyLinked, total: planned });
        }
      });
      const results = await Promise.allSettled(workers);
      for (const result of results) if (result.status === 'rejected') throw result.reason;

      await mkdir(archive, { recursive: true });
      await writeFile(resolve(archive, 'index.json'), bytes, { flag: 'wx' }).catch(error => {
        if (error.code !== 'EEXIST') throw error;
      });
      await publishFile(resolve(runtime, 'index.json'), manifestBytes({ ...index, counts, shards, wearableFits,
        ...(index.wearableOutfits === undefined ? {} : { wearableOutfits }),
        artLayout: ORGANIZED_ORIGINALS_LAYOUT, updatedAt: new Date().toISOString() }));
      report({ phase: 'published', links: completed + alreadyLinked, counts });
    } else if (planOnly) {
      return { planned: 0, counts: index.counts };
    }

    // Archive the previous layout after the new index has taken effect. Hard
    // links keep the old revisions available without a second copy of the PNGs.
    const art = await realpath(resolve(runtime, 'art'));
    const previous = await realpath(archive);
    const archived = [];
    for (const folder of ['catalog', 'authored', 'wearable-fits']) {
      const from = resolve(art, folder), to = resolve(previous, folder);
      const checked = await realpath(from).catch(error => {
        if (error.code !== 'ENOENT') throw error;
        return null;
      });
      if (!checked) continue;
      if (checked !== from || dirname(to) !== previous) throw new Error(`Unexpected legacy directory: ${from}`);
      await retryImagegenFileIo(() => rename(from, to));
      archived.push(folder);
    }
    return { linked: links.size, categories: totals, archived, archive };
  });
}

const sameRow = (previous, row) => ['file', 'w', 'h', 'scale', 'source', 'cx', 'cy', 'dyeMode']
  .every(field => previous?.[field] === row[field]);

async function publishFlat(runtime, index, updates, importedTargets) {
  let addedTargets = 0, changed = false;
  for (const [key, row] of Object.entries(updates)) {
    const previous = index.replacements[key];
    if (row === null) {
      if (!previous) continue;
      delete index.replacements[key];
      changed = true;
    } else if (!sameRow(previous, row)) {
      if (!previous) addedTargets++;
      index.replacements[key] = row;
      changed = true;
    }
  }
  const counts = countRows(index.replacements);
  if (changed) {
    Object.assign(index, { counts, updatedAt: new Date().toISOString() });
    await publishFile(resolve(runtime, 'index.json'), manifestBytes(index));
  }
  return { ...counts, addedTargets, importedTargets };
}

async function publishSharded(runtime, workspace, state, updates, importedTargets) {
  const { index } = state;
  const shards = { ...index.shards };
  const changes = [];
  let addedTargets = 0;
  await mkdir(resolve(runtime, 'manifests'), { recursive: true });
  for (const [key, batch] of shardGroups(updates)) {
    const replacements = shards[key] ? await readShard(runtime, key, shards[key]) : {};
    const start = changes.length;
    for (const [source, row] of Object.entries(batch)) {
      const previous = replacements[source];
      if (row === null) {
        if (!previous) continue;
        delete replacements[source];
      } else {
        if (sameRow(previous, row)) continue;
        if (!previous) addedTargets++;
        replacements[source] = row;
      }
      changes.push([previous, row]);
    }
    if (changes.length !== start) {
      if (Object.keys(replacements).length) shards[key] = await publishShard(runtime, key, replacements);
      else delete shards[key];
    }
  }
  if (!changes.length) return { ...index.counts, addedTargets, importedTargets };

  // The private reference table makes duplicate counts exact without loading
  // unrelated shards in each incremental import. The public index is authoritative.
  const { DatabaseSync, backup } = await import('node:sqlite');
  const cachePath = resolve(workspace, `references-${digest(resolve(runtime)).slice(0, 16)}.sqlite`);
  const schema = `CREATE TABLE IF NOT EXISTS state (singleton INTEGER PRIMARY KEY, revision TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS refs (kind TEXT NOT NULL, value TEXT NOT NULL, uses INTEGER NOT NULL,
      PRIMARY KEY (kind, value)) WITHOUT ROWID;`;
  const revision = referenceRevision(index.shards);
  let database = new DatabaseSync(cachePath);
  let activeTransaction = false;
  try {
    database.exec(schema);
    const kinds = ['sourceCells', 'outputFiles'];
    const rebuild = database.prepare('SELECT revision FROM state WHERE singleton = 1').get()?.revision !== revision
      || kinds.some(kind => !Number.isSafeInteger(index.counts?.[kind]) || index.counts[kind] < 0);
    if (rebuild) {
      // The public shards are authoritative. Rebuild stale counts in memory
      // and write a sequential snapshot instead of clearing a large old table.
      database.close();
      database = new DatabaseSync(':memory:');
      database.exec(schema);
    }
    database.exec('BEGIN IMMEDIATE');
    activeTransaction = true;
    const counts = {
      sourceCells: rebuild ? 0 : index.counts.sourceCells,
      outputFiles: rebuild ? 0 : index.counts.outputFiles,
      replacementTargets: Object.values(shards).reduce((sum, descriptor) => sum + descriptor.count, 0),
    };
    const bump = database.prepare(`INSERT INTO refs VALUES (?, ?, ?)
      ON CONFLICT (kind, value) DO UPDATE SET uses = uses + excluded.uses RETURNING uses`);
    const remove = database.prepare('DELETE FROM refs WHERE kind = ? AND value = ?');
    const adjust = (kind, value, by) => {
      const { uses } = bump.get(kind, value, by);
      if (uses < 0) throw new Error(`Invalid reference count for ${kind}: ${value}`);
      if (uses === 0) {
        remove.run(kind, value);
        counts[kind]--;
      } else if (uses === by) {
        counts[kind]++;
      }
    };
    const countRefs = (row, by) => {
      if (row?.source) adjust('sourceCells', row.source, by);
      if (row?.file) adjust('outputFiles', row.file, by);
    };
    if (rebuild) {
      for (const [key, descriptor] of Object.entries(index.shards)) {
        for (const row of Object.values(await readShard(runtime, key, descriptor))) countRefs(row, 1);
      }
    }
    for (const [previous, row] of changes) { countRefs(previous, -1); countRefs(row, 1); }
    const publication = manifestBytes({ ...index, shards, counts, updatedAt: new Date().toISOString() });
    database.prepare('INSERT OR REPLACE INTO state VALUES (1, ?)').run(referenceRevision(shards));
    database.exec('COMMIT');
    activeTransaction = false;
    if (rebuild) {
      const temporary = `${cachePath}.${randomUUID()}.tmp`;
      try {
        await backup(database, temporary);
        await retryImagegenFileIo(() => rename(temporary, cachePath));
      } finally {
        await unlink(temporary).catch(() => {});
      }
    }
    // If a failure occurs before this rename, the next writer sees the old
    // shard pointers and rebuilds its private refcounts from the old public catalog.
    await publishFile(resolve(runtime, 'index.json'), publication);
    return { ...counts, addedTargets, importedTargets };
  } finally {
    if (activeTransaction) database.exec('ROLLBACK');
    database.close();
  }
}

export async function importOriginals(recipePath, {
  assets = resolve(publicDirectory, 'assets'),
  runtime = defaultRuntime,
  workspace = defaultWorkspace,
  lockTimeoutMs,
} = {}) {
  const path = resolve(recipePath);
  return withImagegenCliLock({ workspace, command: 'accept', key: path, timeoutMs: lockTimeoutMs }, async () => {
    const state = await readManifest(runtime, true);
    return importOriginalsRecipe(path, { assets, runtime, workspace, state });
  });
}

async function importOriginalsRecipe(path, { assets, runtime, workspace, state }) {
  const organized = state.index.artLayout === ORGANIZED_ORIGINALS_LAYOUT;
  let mobileRoutes;
  const { tiles } = await json(path);
  if (!Array.isArray(tiles) || !tiles.length) throw new Error('The recipe needs at least one tile');
  const findTarget = targetResolver(assets);
  const planned = new Set();
  const jobs = [];
  const activeShards = new Map();
  for (const tile of tiles) {
    if (!Array.isArray(tile?.targets) || !tile.targets.length) throw new Error('Each tile needs at least one target');
    const targets = await Promise.all(tile.targets.map(findTarget));
    let dyeMode;
    if (tile.expectedFile !== undefined) {
      if (!tile.exactPng || targets.length !== 1 || typeof tile.expectedFile !== 'string'
        || !ORIGINALS_FILE.test(tile.expectedFile)) throw new Error('Expected file guard requires one exact target');
      const { key } = targets[0];
      let active = state.index.replacements?.[key];
      if (state.index.schemaVersion === 2) {
        const bucket = originalArtShardKey(key);
        const descriptor = state.index.shards[bucket];
        if (descriptor && !activeShards.has(bucket)) activeShards.set(bucket, await readShard(runtime, bucket, descriptor));
        active = activeShards.get(bucket)?.[key];
      }
      if (active?.file !== tile.expectedFile) throw new Error(`Unexpected current Originals file for ${key}`);
      // A guarded repaint keeps the registered target's runtime colour treatment.
      dyeMode = active.dyeMode;
    }
    for (const { key, flip, originalFile } of targets) {
      if (planned.has(key)) throw new Error(`Duplicate recipe target ${key}`);
      if (typeof (flip ?? tile.flip ?? false) !== 'boolean') throw new Error(`Invalid flip for ${key}`);
      if (tile.nativeEmpty) {
        if (!originalFile) throw new Error(`Native empty slot has no catalog source: ${key}`);
        const original = await sharp(resolve(assets, originalFile))
          .toColourspace('srgb').ensureAlpha().raw().toBuffer({ resolveWithObject: true });
        if (alphaBounds(original, true).opaque) throw new Error(`Catalog source is visible: ${key}`);
      }
      planned.add(key);
    }
    jobs.push({ tile, targets, dyeMode });
  }

  const indexPath = resolve(runtime, 'index.json');
  const images = new Map();
  const updates = {};
  const writes = new Map();
  const directories = new Map();
  const importTile = async ({ tile, targets, dyeMode }) => {
    const { source, bitmap, exact } = await loadCell(tile, dirname(path), images);
    const rendered = new Map();
    const rows = {};
    for (const { key, w, h, cx, cy, flip: targetFlip } of targets) {
      const fit = tile.fit ?? (tile.shape || tile.seamless || key.includes('/texmap/') ? 'cover' : 'contain');
      const flip = targetFlip ?? tile.flip ?? false;
      const size = `${w}x${h}:${fit}:${flip}`;
      if (!rendered.has(size)) {
        if (exact && (flip || exact.width !== w * scale || exact.height !== h * scale)) {
          throw new Error(`Exact PNG does not match the registered geometry for ${key}`);
        }
        const png = exact?.bytes ?? await renderTile(bitmap, tile, { fit, flip, w, h });
        rendered.set(size, { png, filename: `${digest(png)}.png` });
      }
      const { png, filename } = rendered.get(size);
      if (organized && key.startsWith('gfxv2/ai4x/hd/mobiles/')) {
        mobileRoutes ??= readOriginalsMobileRoutes(assets, state.index.creatureAnimations);
      }
      const file = originalsPublishedArtPath(filename, organized
        ? originalsCatalogDirectory(key, key.includes('/mobiles/') ? await mobileRoutes : undefined) : undefined);
      const destination = fitLocalPath(runtime, file);
      if (exact?.path !== destination) {
        if (!writes.has(file)) {
          const directory = dirname(destination);
          if (!directories.has(directory)) directories.set(directory, mkdir(directory, { recursive: true }));
          writes.set(file, directories.get(directory).then(() => publishFile(destination, png)));
        }
        await writes.get(file);
      }
      rows[key] = { file, w, h, scale, source };
      if (dyeMode !== undefined) rows[key].dyeMode = dyeMode;
      if (cx !== undefined) Object.assign(rows[key], { cx, cy });
    }
    return rows;
  };
  const batchSize = 8;
  for (let offset = 0; offset < jobs.length; offset += batchSize) {
    // Keep the recipe order and let all outstanding writes settle before failing the import.
    const batch = await Promise.allSettled(jobs.slice(offset, offset + batchSize).map(importTile));
    for (const result of batch) {
      if (result.status === 'rejected') throw result.reason;
      Object.assign(updates, result.value);
    }
  }

  const summary = state.index.schemaVersion === 1
    ? await publishFlat(runtime, state.index, updates, planned.size)
    : await publishSharded(runtime, workspace, state, updates, planned.size);
  return { index: indexPath, ...summary };
}

export async function publishOriginalsWearableFits(path, {
  runtime = defaultRuntime, workspace = defaultWorkspace, lockTimeoutMs, reuseActive = false,
} = {}) {
  path = resolve(path);
  const bundle = await json(path);
  if (bundle?.schemaVersion !== 1 || bundle.staged !== true || !isOriginalsRecordMap(bundle.wearableFits)
      || !Object.keys(bundle.wearableFits).length) throw new Error('Expected a staged Originals fit bundle');
  const stage = resolve(dirname(path), 'custom/nodeuo-originals');
  const stagedPlans = await Promise.all(Object.entries(bundle.wearableFits)
    .map(async ([wearer, descriptor]) => {
      const items = descriptor?.items;
      const outfit = originalsOutfitKey(items);
      if (items !== undefined && !outfit) throw new Error(`Invalid outfit scope for body ${wearer}`);
      return { ...(await readWearableFit(stage, Number(wearer), descriptor)), outfit };
    }));
  return withImagegenCliLock({ workspace, command: 'accept', key: path, timeoutMs: lockTimeoutMs }, async () => {
    const { index } = await readManifest(runtime, true);
    const organizedLayout = index.artLayout === ORGANIZED_ORIGINALS_LAYOUT;
    const reuseOrganizedArt = reuseActive && organizedLayout;
    const images = new Map();
    const reusable = new Map();
    const plans = stagedPlans.map(plan => {
      const rewrites = new Map();
      let changed = false;
      rewriteFitArt(plan.fit, (sourceFile, directory) => {
        if (rewrites.has(sourceFile)) return rewrites.get(sourceFile);
        const source = { ...plan.images.get(sourceFile), file: sourceFile };
        const flat = /^\/custom\/nodeuo-originals\/art\/([^/]+)$/.exec(sourceFile);
        const file = organizedLayout ? originalsPublishedArtPath(basename(sourceFile), directory)
          : flat ? originalsPublishedArtPath(flat[1]) : sourceFile;
        rewrites.set(sourceFile, file);
        if (file !== sourceFile) changed = true;
        const row = { ...source, file };
        const previous = images.get(file)?.row;
        if (previous && (previous.w !== row.w || previous.h !== row.h)) throw new Error(`Conflicting fit dimensions for ${file}`);
        images.set(file, { source, row });
        return file;
      });
      if (!changed) return plan;
      const bytes = JSON.stringify(plan.fit) + '\n';
      return { ...plan, bytes, file: `${ORIGINALS_ROOT}fits/fit-${plan.fit.wearer}-${digest(bytes)}.json` };
    });
    for (const { fit, file, outfit } of plans) {
      const descriptor = outfit ? index.wearableOutfits?.[fit.wearer]?.[outfit] : index.wearableFits?.[fit.wearer];
      if (!descriptor || (descriptor.file === file && !reuseOrganizedArt)) continue;
      const { fit: previous, images: priorImages } = await readWearableFit(runtime, fit.wearer, descriptor);
      if (reuseOrganizedArt) {
        for (const [file, row] of priorImages) reusable.set(file, row);
      }
      if (descriptor.file === file) continue;
      for (const [body, actions] of Object.entries(previous.frames)) {
        for (const [action, directions] of Object.entries(actions)) for (const [direction, clip] of Object.entries(directions)) {
          if ((fit.frames[body]?.[action]?.[direction]?.length ?? 0) < clip.length) {
            throw new Error(`New fit omits the existing ${body}/${action}/${direction} clip for body ${fit.wearer}`);
          }
        }
      }
      for (const [action, requirements] of Object.entries(previous.requiredEquipment ?? {})) {
        const next = fit.requiredEquipment?.[action];
        const candidates = next ? originalsFitEquipmentChoices(next) : [];
        for (const layers of originalsFitEquipmentChoices(requirements)) {
          if (!candidates.some(choice => Object.keys(choice).length === Object.keys(layers).length
            && Object.entries(choice).every(([layer, bodies]) =>
              layers[layer]?.every(body => bodies.includes(body))))) {
            const slots = Object.keys(layers).join(',');
            throw new Error(`New fit omits the existing ${action}/${slots} equipment requirement for body ${fit.wearer}`);
          }
        }
      }
      for (const [body, actions] of Object.entries(previous.equipmentActionOverrides ?? {})) {
        if (actions.some(action => !fit.equipmentActionOverrides?.[body]?.includes(action))) {
          throw new Error(`New fit omits an equipment action override for animation body ${body} on wearer ${fit.wearer}`);
        }
      }
      if (previous.supplementalActions?.some(action => !fit.supplementalActions?.includes(action))) {
        throw new Error(`New fit omits the existing supplemental actions for body ${fit.wearer}`);
      }
      if (previous.directEquipmentActions?.some(action => !fit.directEquipmentActions?.includes(action))) {
        throw new Error(`New fit omits a direct equipment action for body ${fit.wearer}`);
      }
      if (previous.mountedRider && !fit.mountedRider) {
        throw new Error(`New fit omits existing mounted rider support for body ${fit.wearer}`);
      }
      if (previous.mountedRider && fit.mountedRiderTracks
        && (!previous.mountedRiderTracks
          || previous.mountedRiderTracks.some(body => !fit.mountedRiderTracks.includes(body)))) {
        throw new Error(`New fit omits a mounted equipment track for body ${fit.wearer}`);
      }
      for (const [itemId, binding] of Object.entries(previous.itemOverrides ?? {})) {
        const next = fit.itemOverrides?.[itemId];
        if (!next || (binding.body !== undefined && next.body === undefined)) {
          throw new Error(`New fit omits item ${itemId} on wearer ${fit.wearer}`);
        }
      }
      if (Object.keys(previous.paperdolls).some(id => !fit.paperdolls[id])) throw new Error(`New fit omits paperdoll art for ${fit.wearer}`);
    }
    const directories = new Map();
    const existing = new Map();
    const installedContent = new Map();
    let reusedArtFiles = 0;
    async function install(source, row, target, directory, sameContent) {
      const input = sameContent ? await sameContent : source;
      const inputRoot = sameContent ? runtime : stage;
      const bytes = sameContent ? null : await verifyWearableFitImage(stage, source);
      if (!directories.has(directory)) directories.set(directory, mkdir(directory, { recursive: true }));
      await directories.get(directory);
      if (reuseOrganizedArt) {
        try {
          await retryImagegenFileIo(() => link(fitLocalPath(inputRoot, input.file), target));
          return row;
        } catch (error) {
          if (error.code === 'EEXIST') {
            await verifyWearableFitImage(runtime, row);
            return row;
          }
          if (!['EXDEV', 'EPERM', 'ENOSYS', 'ENOTSUP', 'EMLINK'].includes(error.code)) throw error;
        }
      }
      await publishFile(target, bytes ?? await verifyWearableFitImage(inputRoot, input));
      return row;
    }
    const pending = images.values();
    const writes = await Promise.allSettled(Array.from({ length: 12 }, async () => {
      for (const { source, row } of pending) {
        const target = fitLocalPath(runtime, row.file);
        const directory = dirname(target);
        const previous = reusable.get(row.file);
        let present = true;
        if (reuseOrganizedArt) {
          if (!existing.has(directory)) {
            existing.set(directory, readdir(directory, { withFileTypes: true })
              .then(entries => new Set(entries.filter(entry => entry.isFile()).map(entry => entry.name)))
              .catch(error => {
                if (error.code !== 'ENOENT') throw error;
                return new Set();
              }));
          }
          present = (await existing.get(directory)).has(basename(target));
          // Active fits only point to immutable, hash-named PNGs that passed
          // the normal publisher. Each directory is listed once per extension.
          if (present && previous?.w === row.w && previous?.h === row.h) {
            reusedArtFiles++;
            continue;
          }
        }
        if (present) {
          try {
            await verifyWearableFitImage(runtime, row);
            continue;
          } catch (error) {
            if (error.code !== 'ENOENT') throw error;
          }
        }
        const signature = reuseOrganizedArt && /-([0-9a-f]{24,64})\.png$/.exec(row.file)?.[1];
        const key = signature ? `${signature}/${row.w}/${row.h}` : null;
        const sameContent = key && installedContent.get(key);
        const installation = install(source, row, target, directory, sameContent);
        // Different authored poses can encode identical pixels with different
        // anchors. Keep each known path and give it the already verified bytes.
        if (key && !sameContent) installedContent.set(key, installation);
        await installation;
      }
    }));
    const failed = writes.find(result => result.status === 'rejected');
    if (failed) throw failed.reason;
    await mkdir(resolve(runtime, 'fits'), { recursive: true });
    for (const plan of plans) await publishFile(fitLocalPath(runtime, plan.file), plan.bytes);
    const wearableFits = { ...index.wearableFits };
    const wearableOutfits = { ...index.wearableOutfits };
    for (const { fit, file, outfit } of plans) {
      const descriptor = await publishPaperdollFitDescriptor(runtime, { file }, fit);
      if (outfit) wearableOutfits[fit.wearer] = { ...wearableOutfits[fit.wearer], [outfit]: descriptor };
      else wearableFits[fit.wearer] = descriptor;
    }
    await publishFile(resolve(runtime, 'index.json'), manifestBytes({ ...index, wearableFits,
      ...(Object.keys(wearableOutfits).length ? { wearableOutfits } : {}) }));
    return { wearers: plans.map(plan => plan.fit.wearer), artFiles: images.size,
      ...(reuseOrganizedArt ? { reusedArtFiles } : {}),
      animationRows: plans.reduce((total, plan) => total + plan.animationRows, 0),
      paperdollRows: plans.reduce((total, plan) => total + Object.keys(plan.fit.paperdolls).length, 0) };
  });
}

/** Add paperdoll-only manifests to an installed pack using its signed fits. */
export async function publishOriginalsPaperdollFits({
  runtime = defaultRuntime, workspace = defaultWorkspace, lockTimeoutMs,
} = {}) {
  return withImagegenCliLock({ workspace, command: 'accept', key: runtime, timeoutMs: lockTimeoutMs }, async () => {
    const { index } = await readManifest(runtime);
    const plans = new Map();
    let updated = false;
    async function prepare(wearer, descriptor) {
      if (!plans.has(descriptor.file)) {
        const { fit } = await readWearableFit(runtime, Number(wearer), descriptor);
        plans.set(descriptor.file, await publishPaperdollFitDescriptor(runtime, descriptor, fit));
      }
      const { paperdoll } = plans.get(descriptor.file);
      updated ||= paperdoll !== descriptor.paperdoll;
      return { ...descriptor, paperdoll };
    }
    for (const [wearer, descriptor] of Object.entries(index.wearableFits ?? {})) {
      index.wearableFits[wearer] = await prepare(wearer, descriptor);
    }
    for (const [wearer, outfits] of Object.entries(index.wearableOutfits ?? {})) {
      for (const [key, descriptor] of Object.entries(outfits)) outfits[key] = await prepare(wearer, descriptor);
    }
    if (updated) await publishFile(resolve(runtime, 'index.json'), manifestBytes(index));
    return { paperdollManifests: new Set([...plans.values()].map(({ paperdoll }) => paperdoll)).size };
  });
}

/** Publish separately registered 2-D item plates independently of world animation. */
export async function publishCanonicalOriginalsPaperdolls(path, {
  runtime = defaultRuntime, workspace = defaultWorkspace, lockTimeoutMs,
} = {}) {
  path = resolve(path);
  const stage = resolve(dirname(path), 'custom/nodeuo-originals');
  const bundle = await json(path);
  if (bundle?.schemaVersion !== 1 || bundle.staged !== true || !isOriginalsRecordMap(bundle.paperdollFits)
    || !Object.keys(bundle.paperdollFits).length) throw new Error('Expected a staged canonical paperdoll bundle');
  const images = new Map();
  const plans = await Promise.all(Object.entries(bundle.paperdollFits).map(async ([wearer, { file }]) => {
    const body = Number(wearer);
    if (!isHumanoidBody(body) || ORIGINALS_PAPERDOLL_FIT_PATH.exec(file)?.[1] !== wearer) {
      throw new Error(`Invalid canonical descriptor for body ${wearer}`);
    }
    const original = await readFile(fitLocalPath(stage, file));
    if (!file.endsWith(`${digest(original)}.json`)) throw new Error(`Paperdoll manifest changed: ${file}`);
    const fit = JSON.parse(original);
    if (fit.schemaVersion !== 1 || fit.format !== ORIGINALS_PAPERDOLL_FIT_FORMAT || !isCanonicalPaperdollRegistration(fit.registration)
      || fit.wearer !== body || !isOriginalsRecordMap(fit.paperdolls) || !fit.paperdolls[paperdollBodyGump(body, 'originals')]
      || !validOriginalsDyeMix(fit.dyeMix) || !validOriginalsFitItemOverrides(fit.itemOverrides, {}, fit.paperdolls, body)) {
      throw new Error(`Invalid canonical paperdoll manifest ${file}`);
    }
    for (const [id, row] of Object.entries(fit.paperdolls)) {
      if (!/^[1-9]\d{0,4}$/.test(id) || Number(id) > 65535 || !row || row.scale !== 4
        || row.w !== 260 || row.h !== 237 || !ORIGINALS_FILE.test(row.file)
        || (row.dyeMode !== undefined && !['full', 'partial', 'skin'].includes(row.dyeMode))) {
        throw new Error(`Invalid canonical paperdoll plate ${wearer}/${id}`);
      }
      const target = `${ORIGINALS_ROOT}art/gumps/paperdolls/canonical/${basename(row.file)}`;
      if (!images.has(target)) images.set(target, { ...row });
      row.file = target;
    }
    const bytes = JSON.stringify(fit) + '\n';
    return { wearer, bytes, file: `${ORIGINALS_ROOT}fits/paperdoll-${wearer}-${digest(bytes)}.json` };
  }));

  return withImagegenCliLock({ workspace, command: 'accept', key: runtime, timeoutMs: lockTimeoutMs }, async () => {
    const { index } = await readManifest(runtime);
    await mkdir(resolve(runtime, 'art/gumps/paperdolls/canonical'), { recursive: true });
    const entries = images.entries();
    const installed = await Promise.allSettled(Array.from({ length: 8 }, async () => {
      for (const [url, source] of entries) {
        const target = fitLocalPath(runtime, url);
        try {
          await verifyWearableFitImage(runtime, { ...source, file: url });
          continue;
        } catch (error) {
          if (error.code !== 'ENOENT') throw error;
        }
        let origin = runtime;
        let bytes;
        try { bytes = await verifyWearableFitImage(runtime, source); }
        catch (error) {
          if (error.code !== 'ENOENT') throw error;
          origin = stage;
          bytes = await verifyWearableFitImage(stage, source);
        }
        try { await retryImagegenFileIo(() => link(fitLocalPath(origin, source.file), target)); }
        catch (error) {
          if (!['EXDEV', 'EPERM', 'ENOSYS', 'ENOTSUP', 'EMLINK'].includes(error.code)) throw error;
          await publishFile(target, bytes);
        }
      }
    }));
    const failure = installed.find(result => result.status === 'rejected');
    if (failure) throw failure.reason;
    await mkdir(resolve(runtime, 'fits'), { recursive: true });
    const paperdollFits = { ...index.paperdollFits };
    let updated = false;
    for (const { wearer, bytes, file } of plans) {
      await publishFile(fitLocalPath(runtime, file), bytes);
      updated ||= paperdollFits[wearer]?.file !== file;
      paperdollFits[wearer] = { file };
    }
    if (updated) await publishFile(resolve(runtime, 'index.json'), manifestBytes({
      ...index, paperdollFits, updatedAt: new Date().toISOString(),
    }));
    return { wearers: plans.map(({ wearer }) => Number(wearer)), artFiles: images.size, updated };
  });
}

async function verifyScopedOrdinaryGeometry(assets, body, geometry, type, label, complete = false) {
  const catalog = await json(resolve(assets, 'nodeuo-originals-support/index.json'));
  const index = await json(resolve(assets, catalog.mobileIndex));
  const conversion = index.bodyConv?.[body];
  const shard = index.shards?.[Math.floor(body / index.shardSize)];
  if (!catalog.complete || catalog.scale !== scale || !conversion || !shard || index.mobTypes?.[body]?.type !== type
    || geometry.archive?.fileIndex !== conversion.fileIndex || geometry.archive?.indexInFile !== conversion.indexInFile) {
    throw new Error(`Incorrect native ${label} archive for body ${body}`);
  }
  const actions = (await json(resolve(assets, shard.file))).bodies?.[body]?.actions;
  const byAction = Map.groupBy(geometry.slots, row => row.action);
  if (complete && (!actions || Object.entries(actions).some(([action, { dirs }]) =>
    Object.values(dirs).some(clip => clip.some(Boolean)) && !byAction.has(Number(action))))) {
    throw new Error(`Incomplete native ${label} groups for body ${body}`);
  }
  for (const [action, rows] of byAction) {
    const dirs = actions?.[action]?.dirs;
    if (!dirs || (!complete && Object.keys(dirs).length !== 5) || Object.values(dirs).flat().filter(Boolean).length !== rows.length) {
      throw new Error(`Incomplete native ${label} action ${body}/${action}`);
    }
    for (const row of rows) {
      const frame = dirs[row.direction]?.[row.frame];
      if (!frame || row.source !== frame.customFile || ['w','h','cx','cy'].some(key => row[key] !== frame[key])) {
        throw new Error(`Incorrect native ${label} frame ${body}/${action}/${row.direction}/${row.frame}`);
      }
    }
  }
  return actions;
}

// The current player ghost bodies have no stock animation bank. Register the
// original silhouette at the canonical living body's floor and height instead.
async function verifyAuthoredGhostGeometry(assets, body, geometry) {
  const reference = originalGhostReferenceBody(body);
  const catalog = await json(resolve(assets, 'nodeuo-originals-support/index.json'));
  const index = await json(resolve(assets, catalog.mobileIndex));
  const shard = index.shards?.[Math.floor(reference / index.shardSize)];
  if (!catalog.complete || catalog.scale !== scale || !shard || geometry.referenceBody !== reference || geometry.archive !== undefined) {
    throw new Error(`Incorrect player ghost anchor reference for body ${body}`);
  }
  const idle = (await json(resolve(assets, shard.file))).bodies?.[reference]?.actions?.[4]?.dirs;
  for (const row of geometry.slots) {
    const anchor = idle?.[row.direction]?.[0];
    if (!anchor || row.source !== anchor.customFile || Object.entries(originalGhostFrameGeometry(body, anchor)).some(([field, value]) => row[field] !== value)) {
      throw new Error(`Incorrect player ghost frame ${body}/${row.action}/${row.direction}/${row.frame}`);
    }
  }
}

async function verifyTribalPaintGeometry(assets, body, geometry) {
  const reference = originalTribalPaintReferenceBody(body);
  const catalog = await json(resolve(assets, 'nodeuo-originals-support/index.json'));
  const index = await json(resolve(assets, catalog.mobileIndex));
  const shard = index.shards?.[Math.floor(reference / index.shardSize)];
  if (!catalog.complete || catalog.scale !== scale || !shard || index.aliases?.[body]?.trueBody !== reference
    || index.mobTypes?.[body]?.type !== 'HUMAN' || geometry.sourceBody !== reference || geometry.source !== shard.file) {
    throw new Error(`Incorrect tribal paint animation reference for body ${body}`);
  }
  const { actions } = (await json(resolve(assets, shard.file))).bodies[reference];
  const slots = new Map(geometry.slots.map(row => [`${row.action}/${row.direction}/${row.frame}`, row.source]));
  for (const [action, { dirs }] of Object.entries(actions)) {
    for (const [direction, rows] of Object.entries(dirs)) {
      for (const [phase, row] of rows.entries()) {
        const key = `${action}/${direction}/${phase}`;
        if (!row?.customFile || row.customFile !== slots.get(key)) throw new Error(`Incorrect tribal paint phase ${body}/${key}`);
        slots.delete(key);
      }
    }
  }
  if (slots.size) throw new Error(`Unexpected tribal paint phases for body ${body}`);
}

async function verifyFrontOnlyAnimalSlots(assets, body, bank, geometry) {
  const label = bank === ORIGINAL_TIMBER_WOLF_BODY ? 'Timber Wolf' : `animal bank ${bank}`;
  const catalog = await json(resolve(assets, 'nodeuo-originals-support/index.json'));
  const index = await json(resolve(assets, catalog.mobileIndex));
  const shard = index.shards?.[Math.floor(bank / index.shardSize)];
  if (!catalog.complete || catalog.scale !== scale || !shard || index.mobTypes?.[bank]?.type !== 'ANIMAL'
    || (body !== bank && index.aliases?.[body]?.trueBody !== bank)
    || geometry.type !== 'ANIMAL' || geometry.sourceBody !== bank || geometry.source !== shard.file) {
    throw new Error(`Incorrect native ${label} archive`);
  }
  const actions = (await json(resolve(assets, shard.file))).bodies?.[bank]?.actions;
  const expected = new Map();
  for (const [action, { dirs }] of Object.entries(actions ?? {})) {
    for (const [direction, rows] of Object.entries(dirs)) {
      rows.forEach((frame, phase) => {
        if (frame?.customFile) expected.set(`${action}/${direction}/${phase}`, frame.customFile);
      });
    }
  }
  if (!expected.size || expected.size !== geometry.slots.length) throw new Error(`Incomplete native ${label} frame set`);
  for (const { action, direction, frame, source } of geometry.slots) {
    if (expected.get(`${action}/${direction}/${frame}`) !== source || !source) {
      throw new Error(`Incorrect native ${label} frame ${action}/${direction}/${frame}`);
    }
  }
}

async function verifyCreatureDefinitionSlots(assets, body, geometry, type) {
  const { variantOf, slots } = geometry;
  const { body: base, definitionId } = variantOf ?? {};
  const definitions = await json(resolve(root, 'apps/scripts/src/data/config/monsters.json'));
  if (!originalCreatureDefinitionKey(base, definitionId) || body === base
    || !definitions.some(row => row.definitionId === definitionId && (row.bodyId ?? row.body) === base)) {
    throw new Error(`Invalid configured creature variant for body ${body}`);
  }
  const catalog = await json(resolve(assets, 'nodeuo-originals-support/index.json'));
  const index = await json(resolve(assets, catalog.mobileIndex));
  const sourceBody = base === 147 && definitionId === 'harrower-tentacle' && index.aliases?.[147]?.trueBody === 57
    ? 57 : base;
  const shard = index.shards?.[Math.floor(sourceBody / index.shardSize)];
  if (!catalog.complete || catalog.scale !== scale || !shard || index.mobTypes?.[body]
    || index.mobTypes?.[base]?.type !== type || geometry.sourceBody !== sourceBody || geometry.source !== shard.file) {
    throw new Error(`Incorrect source bank for ${definitionId}`);
  }
  const bank = (await json(resolve(assets, shard.file))).bodies?.[sourceBody];
  const lookup = new Map(slots.map(row => [`${row.action}/${row.direction}/${row.frame}`, row]));
  for (const [action, { dirs }] of Object.entries(bank?.actions ?? {})) {
    for (const [direction, rows] of Object.entries(dirs)) {
      for (const [phase, row] of rows.entries()) {
        if (!row) continue;
        const key = `${action}/${direction}/${phase}`;
        const slot = lookup.get(key);
        if (!slot || ['w','h','cx','cy'].some(field => row[field] !== slot[field])) {
          throw new Error(`Incorrect source phase ${key} for ${definitionId}`);
        }
        lookup.delete(key);
      }
    }
  }
  if (lookup.size) throw new Error(`Unexpected source phases for ${definitionId}`);
}

async function verifyCompleteNativeCreatureTiming(assets, body, geometry) {
  const catalog = await json(resolve(assets, 'nodeuo-originals-support/index.json'));
  const index = await json(resolve(assets, catalog.mobileIndex));
  const shard = index.shards?.[Math.floor(body / index.shardSize)];
  const source = index.mobTypes?.[body];
  const archive = index.bodyConv?.[body];
  // Crimson Dragon's installed UOP bank is flagged as legacy in mobtypes.
  const crimsonDragon = body === 197 && source?.type === 'MONSTER' && source.flags === 0
    && archive?.fileIndex === 4 && archive.indexInFile === body
    && geometry.archive?.fileIndex === archive.fileIndex && geometry.archive.indexInFile === archive.indexInFile;
  const uopSource = [10000, 10008, 12000, 0x10000, 0x10008].includes(source?.flags);
  const winged = geometry.flags === 0x10008;
  const wingedSource = [10008, 0x10008].includes(source?.flags) || (body === 753 && source?.flags === 10000);
  if (!catalog.complete || catalog.scale !== scale || !shard || !source
    || (!uopSource && !crimsonDragon) || (geometry.flags !== 0x10000 && !(winged && wingedSource))
    || geometry.sourceBody !== body || geometry.source !== shard.file
    || geometry.type !== source.type || geometry.nativeFlags !== source.flags) {
    throw new Error(`Incorrect exact native timing reference for body ${body}`);
  }
  const actions = (await json(resolve(assets, shard.file))).bodies?.[body]?.actions;
  if (!actions || (winged && !actions[19])) throw new Error(`Incorrect exact native timing reference for body ${body}`);
  const slots = new Map(geometry.slots.map(row => [`${row.action}/${row.direction}/${row.frame}`, row]));
  for (const [action, { dirs }] of Object.entries(actions ?? {})) {
    for (const [direction, rows] of Object.entries(dirs)) {
      for (const [phase, row] of rows.entries()) {
        if (!row) continue;
        const key = `${action}/${direction}/${phase}`;
        const staged = slots.get(key);
        if (!staged || ['w','h','cx','cy'].some(field => row[field] !== staged[field])) {
          throw new Error(`Incorrect exact native timing at ${body}/${key}`);
        }
        slots.delete(key);
      }
    }
  }
  if (slots.size) throw new Error(`Unexpected exact native timing phases for body ${body}`);
}

async function verifyHumanoidCreatureGeometry(assets, body, geometry) {
  const spectralArmour = body === ORIGINAL_SPECTRAL_ARMOUR_BODY;
  const nativeType = spectralArmour ? 'EQUIPMENT' : undefined;
  const catalog = await json(resolve(assets, 'nodeuo-originals-support/index.json'));
  const index = await json(resolve(assets, catalog.mobileIndex));
  const shard = index.shards?.[Math.floor(body / index.shardSize)];
  if (!catalog.complete || index.mobTypes?.[body]?.type !== nativeType
    || geometry.sourceBody !== body || geometry.source !== shard?.file) {
    throw new Error(`Incorrect humanoid animation source for body ${body}`);
  }
  const { actions } = (await json(resolve(assets, shard.file))).bodies[body];
  const slots = new Map(geometry.slots.map(slot => [`${slot.action}/${slot.direction}/${slot.frame}`, slot]));
  for (const [action, { dirs }] of Object.entries(actions)) {
    for (const [direction, rows] of Object.entries(dirs)) {
      for (const [phase, native] of rows.entries()) {
        const key = `${action}/${direction}/${phase}`;
        // The equipment bank has one transparent strike frame. Keep its time slot.
        const source = native ?? (spectralArmour && key === '11/4/4' ? rows[phase - 1] : null);
        const slot = slots.get(key);
        if (!source || !slot || ['w','h','cx','cy'].some(field => slot[field] !== source[field])) {
          throw new Error(`Incorrect humanoid animation phase ${body}/${key}`);
        }
        slots.delete(key);
      }
    }
  }
  if (slots.size) throw new Error(`Humanoid animation ${body} contains unexpected phases`);
}

async function prepareScopedAnimation(path, assets, equipment) {
  path = resolve(path);
  const folder = dirname(path);
  const bundle = await json(path);
  const { body, type, name, recipe, geometry } = bundle;
  if (bundle.schemaVersion !== 1 || !indexNumber(body) || typeof recipe !== 'string' || typeof geometry !== 'string') {
    throw new Error('Expected an Originals scoped animation bundle with geometry');
  }
  const recipePath = resolve(folder, recipe);
  const [nativeBytes, { tiles }] = await Promise.all([readFile(resolve(folder, geometry)), json(recipePath)]);
  const native = JSON.parse(nativeBytes);
  if (!Array.isArray(native.slots) || !native.slots.length || !Array.isArray(tiles)) {
    throw new Error(`No animation frames supplied for body ${body}`);
  }
  const key = ({ action, direction, frame }) => `${action}/${direction}/${frame}`;
  const required = new Map(native.slots.map(slot => [key(slot),slot]));
  const frontOnlyBank = !equipment && originalFrontOnlyAnimalBank(body);
  const humanoidCreature = !equipment && originalHumanoidCreatureBody(body) && type === 'HUMAN';
  if (native.body !== body || native.slotCount !== required.size || native.slots.length !== required.size || tiles.length !== required.size
    || !native.slots.every(row => row.body === body && dimension(row.w) && dimension(row.h)
      && anchorOffset(row.cx) && anchorOffset(row.cy))) {
    throw new Error(`Incorrect native animation set for body ${body}`);
  }
  let gargishActions;
  if (equipment) {
    const { statics } = await json(resolve(assets,'tiledata.json'));
    const binding = gargishEquipmentBinding(body);
    const layer = binding?.[0] ?? 6;
    if (native.type !== type || !Array.isArray(native.items) || !native.items.every(item =>
      statics?.[item]?.animId === body && statics[item].layer === layer)) {
      throw new Error(`Incorrect ${binding ? 'Gargish equipment' : 'headwear'} placement data for body ${body}`);
    }
    if (binding) {
      gargishActions = await verifyScopedOrdinaryGeometry(assets, body, native, 'EQUIPMENT', 'Gargish equipment', true);
    }
  } else if (native.variantOf !== undefined) {
    await verifyCreatureDefinitionSlots(assets, body, native, type);
  } else if (frontOnlyBank && type === 'ANIMAL') {
    await verifyFrontOnlyAnimalSlots(assets, body, frontOnlyBank, native);
  } else if (humanoidCreature) {
    await verifyHumanoidCreatureGeometry(assets, body, native);
  } else if (type === 'HUMAN') {
    if (originalGhostReferenceBody(body)) await verifyAuthoredGhostGeometry(assets, body, native);
    else if (originalTribalPaintReferenceBody(body)) await verifyTribalPaintGeometry(assets, body, native);
    else {
      const label = body === BODY_GARGOYLE_MALE || body === BODY_GARGOYLE_FEMALE ? 'gargoyle' : 'elf';
      await verifyScopedOrdinaryGeometry(assets, body, native, 'HUMAN', label);
    }
  }
  const images = new Map();
  const actions = gargishActions ? Object.fromEntries(Object.entries(gargishActions).map(([action, { dirs }]) =>
    [action, { dirs: Object.fromEntries(Object.entries(dirs).map(([direction, clip]) =>
      [direction, Array(clip.length).fill(null)])) }])) : {};
  for (let offset = 0; offset < tiles.length; offset += 12) {
    await Promise.all(tiles.slice(offset, offset + 12).map(async tile => {
      const { image, targets } = tile;
      const target = targets?.[0];
      const slot = target && required.get(key(target));
      if (typeof image !== 'string' || targets?.length !== 1 || target.kind !== 'mobiles' || target.body !== body
        || ![target.action, target.direction, target.frame].every(indexNumber) || target.action > 79 || target.direction > 4
        || target.frame > 63 || !slot
        || ((equipment || (type === 'HUMAN' && !humanoidCreature) || frontOnlyBank)
          && ['w','h','cx','cy'].some(field => target[field] !== slot[field]))) {
        throw new Error(`Unexpected animation target for body ${body}`);
      }
      required.delete(key(target));
      const { w, h, cx, cy, action, direction, frame } = target;
      const bytes = await readFile(resolve(dirname(recipePath), image));
      const metadata = await sharp(bytes).metadata();
      if (metadata.format !== 'png' || !metadata.hasAlpha || metadata.width !== w * scale || metadata.height !== h * scale) {
        throw new Error(`Incorrect 4× geometry for ${image}`);
      }
      const file = originalsPublishedArtPath(`${digest(bytes)}.png`);
      images.set(file, bytes);
      const { dirs } = actions[action] ??= { dirs: {} };
      (dirs[direction] ??= [])[frame] = { file, scale, w, h, cx, cy };
    }));
  }
  const animation = { type, name, actions };
  if (equipment) {
    animation.items = native.items;
    animation.placementGeometry = digest(nativeBytes);
  } else animation.nativeGeometry = digest(nativeBytes);
  if (native.type !== undefined && native.type !== type) throw new Error(`Incorrect native animation type for body ${body}`);
  if (native.flags !== undefined) animation.flags = native.flags;
  if (native.authoredHue !== undefined) animation.authoredHue = native.authoredHue;
  if (native.actionAliases !== undefined) animation.actionAliases = native.actionAliases;
  if (native.variantOf !== undefined) animation.variantOf = native.variantOf;
  if (native.emptyLeadingFrameAction !== undefined) {
    const clips = Object.values(actions[native.emptyLeadingFrameAction]?.dirs ?? {});
    for (const clip of clips) {
      if (clip[0] === undefined) clip[0] = null;
    }
    animation.emptyLeadingFrameAction = native.emptyLeadingFrameAction;
  }
  const parse = equipment ? parseOriginalEquipmentAnimation : parseOriginalCreatureAnimation;
  if (required.size || !parse(body,animation)) throw new Error(`Incomplete scoped animation ${body}`);
  return { body, type, name, animation, actions, native, images, frameCount: tiles.length };
}

async function installScopedAnimation(runtime, assets, organizedLayout, registry, plan, equipment) {
  const { body, type, name, animation, actions, native, images, frameCount } = plan;
  const current = registry[body];
  if (animation.variantOf || current?.variantOf) {
    const { body: base, definitionId } = animation.variantOf ?? {};
    if (!base || (current && (current.variantOf?.body !== base || current.variantOf?.definitionId !== definitionId))
      || Object.entries(registry).some(([id, row]) =>
        Number(id) !== body && row.variantOf?.body === base && row.variantOf?.definitionId === definitionId)) {
      throw new Error(`Conflicting definition binding for animation body ${body}`);
    }
  }
  let restoredNativeTiming = false;
  for (const [action, { dirs }] of Object.entries(current?.actions ?? {})) {
    const replacement = animation.actions[action] ?? animation.actions[animation.actionAliases?.[action]];
    for (const [direction, frames] of Object.entries(dirs)) {
      const length = replacement?.dirs[direction]?.length ?? 0;
      if (length >= frames.length) continue;
      if (!length || equipment || ![0x10000, 0x10008].includes(animation.flags) || !animation.actions[action]) {
        throw new Error(`New scoped animation omits ${body}/${action}/${direction}`);
      }
      // A measured source bank may replace artificially extended legacy clips.
      if (!restoredNativeTiming) await verifyCompleteNativeCreatureTiming(assets, body, native);
      restoredNativeTiming = true;
    }
  }
  if (organizedLayout) {
    const placements = new Map();
    for (const [action, { dirs }] of Object.entries(actions)) {
      for (const [direction, rows] of Object.entries(dirs)) {
        const directory = originalsMobileDirectory(body, Number(action), Number(direction), { kind: type, name });
        for (const row of rows) {
          if (!row) continue;
          const source = row.file;
          if (!placements.has(source)) {
            const file = originalsPublishedArtPath(basename(source), directory);
            placements.set(source, file);
            images.set(file, images.get(source));
            images.delete(source);
          }
          row.file = placements.get(source);
        }
      }
    }
  }
  const directories = new Map();
  const pending = images.entries();
  const writes = await Promise.allSettled(Array.from({ length: 8 }, async () => {
    for (const [file, bytes] of pending) {
      const target = fitLocalPath(runtime, file);
      const directory = dirname(target);
      if (!directories.has(directory)) directories.set(directory, mkdir(directory, { recursive: true }));
      await directories.get(directory);
      await publishFile(target, bytes);
    }
  }));
  const failed = writes.find(result => result.status === 'rejected');
  if (failed) throw failed.reason;
  registry[body] = animation;
  return { body, type, frameCount, outputFiles: images.size, groups: Object.keys(actions).length };
}

async function publishScopedAnimations(paths, {
  runtime = defaultRuntime, workspace = defaultWorkspace, assets = resolve(publicDirectory, 'assets'), lockTimeoutMs,
} = {}, equipment = false) {
  if (!paths.length) throw new Error('Provide at least one scoped animation bundle');
  const plans = [];
  const bodies = new Set();
  for (const path of paths) {
    const plan = await prepareScopedAnimation(path, assets, equipment);
    if (bodies.has(plan.body)) throw new Error(`Duplicate animation body ${plan.body}`);
    bodies.add(plan.body);
    plans.push(plan);
  }
  return withImagegenCliLock({ workspace, command: 'accept', key: resolve(paths[0]), timeoutMs: lockTimeoutMs }, async () => {
    const { index } = await readManifest(runtime);
    const organizedLayout = index.artLayout === ORGANIZED_ORIGINALS_LAYOUT;
    const registry = equipment ? 'equipmentAnimations' : 'creatureAnimations';
    const scoped = { ...index[registry] };
    const results = [];
    for (const plan of plans) {
      results.push(await installScopedAnimation(runtime, assets, organizedLayout, scoped, plan, equipment));
      plan.images.clear();
    }
    await publishFile(resolve(runtime, 'index.json'), manifestBytes({ ...index, [registry]: scoped }));
    return results;
  });
}

export async function publishOriginalsCreatureAnimation(path, options) {
  return (await publishScopedAnimations([path], options))[0];
}

export function publishOriginalsCreatureAnimations(paths, options) {
  return publishScopedAnimations(paths, options);
}

export async function publishOriginalsEquipmentAnimation(path, options) {
  return (await publishScopedAnimations([path], options, true))[0];
}

export async function publishOriginalsAuxiliary(path, { runtime = defaultRuntime, assets = resolve(publicDirectory, 'assets') } = {}) {
  const { index, files, cursorNames, lightIds } = await readOriginalsAuxiliaryBundle(resolve(path), assets);
  const folder = resolve(runtime, 'auxiliary');
  await mkdir(folder, { recursive: true });
  await Promise.all(files.map(([name, bytes]) => publishFile(resolve(folder, name), bytes)));
  await publishFile(resolve(folder, 'index.json'), index);
  return { cursors: cursorNames.length, lights: lightIds.length, output: folder };
}

export async function publishOriginalsLeafRoofPlacements(path, {
  runtime = defaultRuntime, workspace = defaultWorkspace, assets = resolve(publicDirectory, 'assets'),
} = {}) {
  const { descriptor, files, placements, artFiles } = await readOriginalsLeafRoofBundle(resolve(path), assets);
  return withImagegenCliLock({ workspace, command: 'accept', key: runtime }, async () => {
    const { index } = await readManifest(runtime);
    for (const [file, bytes] of files) {
      const target = resolve(runtime, file.slice(ORIGINALS_ROOT.length));
      try {
        if (!(await readFile(target)).equals(bytes)) throw new Error('Published leaf roof file has changed: ' + file);
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
        await mkdir(dirname(target), { recursive: true });
        await publishFile(target, bytes);
      }
    }
    const published = index.leafRoofPlacements?.file !== descriptor.file;
    if (published) {
      await publishFile(resolve(runtime, 'index.json'), manifestBytes({
        ...index, leafRoofPlacements: descriptor, updatedAt: new Date().toISOString(),
      }));
    }
    return { file: descriptor.file, placements, artFiles, published };
  });
}

export async function holdOriginalsWearableFits({ runtime = defaultRuntime, workspace = defaultWorkspace } = {}) {
  return withImagegenCliLock({ workspace, command: 'accept', key: runtime }, async () => {
    const { index } = await readManifest(runtime);
    const { wearableFits, wearableOutfits, ...active } = index;
    const wearers = [...new Set([...Object.keys(wearableFits ?? {}), ...Object.keys(wearableOutfits ?? {})])].map(Number);
    if (!wearers.length) return { wearers };
    const bytes = manifestBytes({ wearableFits, wearableOutfits });
    const folder = resolve(workspace, 'held-fits');
    const archive = resolve(folder, `${digest(bytes).slice(0, 20)}.json`);
    await mkdir(folder, { recursive: true });
    await publishFile(archive, bytes);
    await publishFile(resolve(runtime, 'index.json'), manifestBytes(active));
    return { wearers, archive };
  });
}

/** Prepare grayscale materials without changing any geometry or replacing the signed source PNGs. */
export async function publishOriginalsDye(scope, {
  assets = resolve(publicDirectory, 'assets'), runtime = defaultRuntime, workspace = defaultWorkspace, lockTimeoutMs,
  fullCatalog = false,
} = {}) {
  if (!['catalog', 'fits'].includes(scope)) throw new Error('Dye scope must be catalog or fits');
  const withWriteLock = callback => withImagegenCliLock({ workspace, command: 'accept', key: runtime,
    timeoutMs: lockTimeoutMs }, callback);
  async function prepareScope() {
    const state = await readManifest(runtime);
    const { index } = state;
    const { statics } = await json(resolve(assets, 'tiledata.json'));
    const references = new Map(), writes = new Map(), modes = {};
    let inspected = 0;
    async function prepare(row, targets, fit = false) {
      if (!ORIGINALS_FILE.test(row?.file)) throw new Error('Invalid authored dye PNG path');
      if (row.dyeMode) return row;
      inspected++;
      for (const target of targets) {
        const reference = await readOriginalsDyeReference(assets, target, references);
        if (!reference) continue;
        const profile = originalsDyeProfile(reference, target);
        if (!profile) return row;
        const originalPath = fitLocalPath(runtime, row.file);
        const bytes = await readFile(originalPath);
        const dye = await normalizeOriginalsDye(bytes, reference, target, profile);
        if (!dye) return row;
        let { file } = row;
        if (dye.bytes !== bytes) {
          const hash = digest(dye.bytes);
          const name = fit ? basename(file).replace(/-[a-f0-9]{16,64}\.png$/, `-${hash.slice(0, 24)}.png`) : `${hash}.png`;
          file = `${file.slice(0, file.lastIndexOf('/') + 1)}${name}`;
          if (!writes.has(file)) writes.set(file, publishFile(fitLocalPath(runtime, file), dye.bytes));
          await writes.get(file);
        }
        modes[dye.dyeMode] = (modes[dye.dyeMode] ?? 0) + 1;
        return { ...row, file, dyeMode: dye.dyeMode };
      }
      return row;
    }
    if (scope === 'catalog') {
      const updates = {};
      const previous = new Map();
      async function scan(replacements) {
        const pending = Object.entries(replacements).values();
        await Promise.all(Array.from({ length: 8 }, async () => {
          for (const [key, row] of pending) {
            const target = originalsDyeTarget(key, statics, fullCatalog);
            if (!target) continue;
            const next = await prepare(row, [target]);
            if (next !== row) {
              updates[key] = next;
              previous.set(key, row);
            }
          }
        }));
      }
      if (index.schemaVersion === 1) await scan(index.replacements);
      else for (const [key, pointer] of Object.entries(index.shards)) {
        if (/^(?:gump|static)\//.test(key)) await scan(await readShard(runtime, key, pointer));
      }
      if (previous.size) await withWriteLock(async () => {
        const latest = await readManifest(runtime);
        const byShard = new Map();
        for (const [source, row] of previous) {
          let current = latest.index.replacements?.[source];
          if (latest.index.schemaVersion === 2) {
            const key = originalArtShardKey(source);
            if (!byShard.has(key)) {
              const pointer = latest.index.shards[key];
              byShard.set(key, pointer && await readShard(runtime, key, pointer));
            }
            current = byShard.get(key)?.[source];
          }
          if (!sameRow(current, row)) throw new Error(`Originals source changed during dye preparation: ${source}`);
        }
        if (latest.index.schemaVersion === 1) await publishFlat(runtime, latest.index, updates, inspected);
        else await publishSharded(runtime, workspace, latest, updates, inspected);
      });
    } else {
      const plans = new Map();
      async function prepareFit(wearer, descriptor) {
        if (plans.has(descriptor.file)) return plans.get(descriptor.file);
        const { fit } = await readWearableFit(runtime, Number(wearer), descriptor);
        let changed = false;
        const parts = Object.entries(fit.paperdolls).values();
        await Promise.all(Array.from({ length: 8 }, async () => {
          for (const [id, row] of parts) {
            const next = await prepare(row, originalsFitDyeTargets(fit, Number(id), statics), true);
            if (next === row) continue;
            fit.paperdolls[id] = next;
            changed = true;
          }
        }));
        let next = descriptor;
        if (changed) {
          const bytes = JSON.stringify(fit) + '\n';
          next = { ...descriptor, file: `${ORIGINALS_ROOT}fits/fit-${wearer}-${digest(bytes)}.json` };
          await publishFile(fitLocalPath(runtime, next.file), bytes);
          next = await publishPaperdollFitDescriptor(runtime, next, fit);
        }
        plans.set(descriptor.file, next);
        return next;
      }
      const wearableFits = { ...index.wearableFits };
      const wearableOutfits = { ...index.wearableOutfits };
      for (const [wearer, descriptor] of Object.entries(wearableFits)) wearableFits[wearer] = await prepareFit(wearer, descriptor);
      for (const [wearer, outfits] of Object.entries(wearableOutfits)) {
        wearableOutfits[wearer] = {};
        for (const [key, descriptor] of Object.entries(outfits)) {
          wearableOutfits[wearer][key] = await prepareFit(wearer, descriptor);
        }
      }
      if (Object.keys(modes).length) await publishFile(resolve(runtime, 'index.json'), manifestBytes({ ...index, wearableFits, wearableOutfits }));
    }
    return { scope, inspected, modes, pngsWritten: writes.size };
  }
  return scope === 'fits' ? withWriteLock(prepareScope) : prepareScope();
}

export async function holdOriginalsTargets(recipes, { assets = resolve(publicDirectory, 'assets'),
  runtime = defaultRuntime, workspace = defaultWorkspace } = {}) {
  if (!recipes.length) throw new Error('Expected at least one Originals recipe to hold');
  const planned = new Map();
  const findTarget = targetResolver(assets);
  for (const recipe of recipes) {
    const path = resolve(recipe);
    const { tiles } = await json(path);
    if (!Array.isArray(tiles) || !tiles.length) throw new Error('The recipe needs at least one tile');
    for (const tile of tiles) {
      if (!Array.isArray(tile?.targets) || !tile.targets.length) throw new Error('Each tile needs at least one target');
      const targets = await Promise.all(tile.targets.map(findTarget));
      const { source } = await loadCell(tile, dirname(path), new Map());
      for (const { key } of targets) {
        if (planned.has(key)) throw new Error(`Repeated hold target ${key}`);
        planned.set(key, source);
      }
    }
  }
  return withImagegenCliLock({ workspace, command: 'accept', key: runtime }, async () => {
    const state = await readManifest(runtime);
    const { index } = state;
    const { replacements } = await readOriginalsIndex(runtime);
    const held = {};
    const updates = {};
    let skipped = 0;
    for (const [key, source] of planned) {
      const current = replacements[key];
      if (!current) continue;
      if (current.source !== source) { skipped++; continue; }
      held[key] = current;
      updates[key] = null;
    }
    const heldTargets = Object.keys(held).length;
    if (!heldTargets) return { heldTargets, skipped };
    const bytes = manifestBytes({ replacements: held });
    const folder = resolve(workspace, 'held-targets');
    const archive = resolve(folder, `${digest(bytes).slice(0, 20)}.json`);
    await mkdir(folder, { recursive: true });
    await publishFile(archive, bytes);
    const { sourceCells, outputFiles, replacementTargets } = index.schemaVersion === 1
      ? await publishFlat(runtime, index, updates, 0)
      : await publishSharded(runtime, workspace, state, updates, 0);
    return { heldTargets, skipped, archive, sourceCells, outputFiles, replacementTargets };
  });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [option, path, ...extra] = process.argv.slice(2);
  const releaseQueue = { lockTimeoutMs: 3_600_000 };
  const multiple = option === '--hold-targets' || option === '--creatures';
  if (!option || (extra.length && !multiple) || ['--fits', '--extend-fits', '--canonical-paperdolls', '--creature', '--creatures', '--equipment', '--auxiliary', '--leaf-roofs', '--hold-targets'].includes(option) !== Boolean(path)) {
    throw new Error('Usage: node packages/extractor/nodeuo-originals.mjs <recipe.json> | --migrate | --organize[-plan] | --dye-catalog[-all] | --dye-fits | --paperdoll-fits | --canonical-paperdolls <bundle.json> | --fits <bundle.json> | --extend-fits <bundle.json> | --creature <bundle.json> | --creatures <bundle.json> … | --equipment <bundle.json> | --hold-fits | --hold-targets <recipe.json> … | --auxiliary <index.json> | --leaf-roofs <bundle.json>');
  }
  const result = option === '--dye-catalog' || option === '--dye-fits' || option === '--dye-catalog-all'
    ? await publishOriginalsDye(option === '--dye-fits' ? 'fits' : 'catalog', { ...releaseQueue, fullCatalog: option.endsWith('-all') })
    : option === '--paperdoll-fits' ? await publishOriginalsPaperdollFits(releaseQueue)
    : option === '--canonical-paperdolls' ? await publishCanonicalOriginalsPaperdolls(path, releaseQueue)
    : option === '--migrate' ? await migrateOriginalsIndex()
    : option === '--organize' || option === '--organize-plan' ? await organizeOriginalsArt({
      planOnly: option === '--organize-plan', report: event => console.log(JSON.stringify(event)),
    })
    : option === '--fits' || option === '--extend-fits'
      ? await publishOriginalsWearableFits(path, { ...releaseQueue, reuseActive: option === '--extend-fits' })
      : option === '--creature' ? await publishOriginalsCreatureAnimation(path)
        : option === '--creatures' ? await publishOriginalsCreatureAnimations([path, ...extra], releaseQueue)
        : option === '--equipment' ? await publishOriginalsEquipmentAnimation(path)
        : option === '--hold-fits' ? await holdOriginalsWearableFits()
          : option === '--hold-targets' ? await holdOriginalsTargets([path, ...extra])
            : option === '--auxiliary' ? await publishOriginalsAuxiliary(path)
              : option === '--leaf-roofs' ? await publishOriginalsLeafRoofPlacements(path) : await importOriginals(option, releaseQueue);
  console.log(JSON.stringify(result, null, 2));
}
