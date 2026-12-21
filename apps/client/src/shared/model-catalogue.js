import {
  MAX_RIG_FACES,
  RIG_LICENCES,
  SHA256,
  VISUAL_KEY,
  normalizeRigControls,
  normalizeRigMesh,
} from './model-rig.js';
// The studio, server and isolated worker speak only this numeric, declarative format.
// Only bounded pixel streams, geometry and sampled poses can be published.
// No source GLB, external URL, image container, JS or extension is executed.
export const MODEL_KINDS = { art: 'Item / static', body: 'Mobile body', multi: 'Multi' };
// Built-in rigs are reusable as animated bodies or stationary sculptures.
export const MODEL_CREATURES = {
  wyrm: [12, 'Dragon', '#824239'],
  demon: [9, 'Daemon', '#993e37'],
  troll: [53, 'Troll', '#757a5a'],
  orc: [7, 'Orc', '#6a784d'],
  skeleton: [50, 'Skeleton', '#bbae94'],
  earth: [14, 'Earth elemental', '#89654f'],
  fire: [15, 'Fire elemental', '#f79860'],
  serpent: [21, 'Serpent', '#477265'],
};
export const MODEL_SHAPES = {
  beacon: 'Wayfarer’s lantern',
  shrine: 'Runic obelisk',
  arch: 'Masonry gateway',
  sentinel: 'Clockwork guardian',
  tower: 'Watchtower',
  ...Object.fromEntries(Object.entries(MODEL_CREATURES).map(([key, [, name]]) => [key, name])),
  glb: 'Imported GLB',
};
export const MODEL_MATERIALS = {
  plain: [0, 'Paint'],
  oak: [3, 'Oak'],
  masonry: [4, 'Ashlar'],
  plaster: [5, 'Plaster'],
  shingle: [6, 'Shingles'],
  brick: [8, 'Brick'],
  iron: [16, 'Iron'],
  glow: [18, 'Arcane glow'],
  cloth: [15, 'Cloth'],
  leather: [37, 'Leather'],
  scales: [26, 'Scales'],
  fur: [27, 'Fur'],
};
export const OUTFIT_LAYERS = [3, 4, 5, 7, 10, 13, 17, 19, 20, 22, 23, 24];
export const OUTFIT_SURFACES = ['plain', 'cloth', 'leather', 'iron', 'glow'];
export const MAX_MODEL_BYTES = 1024 * 1024;
export const MAX_FACES = 2400;
export const MAX_GRIP_FACES = 450;
export const MAX_GRIP_SCALE = 2;
export const MAX_CATALOGUE_FACES = 12000;
export const MODEL_RANGE = { scale: [0.1, 8], yaw: [-180, 180], lift: [-2, 4] };
export const ANCHOR_RANGE = { anchorX: [-8, 8], anchorY: [-8, 8], anchorZ: [-8, 8] };
export const MODEL_VARIANTS = {
  base: 'All instances',
  hue: 'Exact UO hue',
  facet: 'Map facet',
  stack: 'Stack of two or more',
  equipped: 'Equipped (hand or head)',
  outfit: 'Clothing finish',
  attack: 'Attacking',
  hit: 'Taking a hit',
  walk: 'Moving',
  species: 'Creature family',
  definition: 'Specific NodeUO definition',
};
export const VARIANTS_BY_KIND = {
  art: ['base', 'hue', 'stack', 'facet', 'equipped', 'outfit'],
  body: ['base', 'species', 'definition', 'hue', 'attack', 'hit', 'walk'],
  multi: ['base', 'facet'],
};
export const variantKey = (entry) => {
  const variant = entry.variant ?? 'base';
  return ['hue', 'facet', 'species', 'definition'].includes(variant) ? variant + '/' + entry.match : variant;
};
export const modelKey = (entry) => entry.kind + '/' + entry.id + '/' + variantKey(entry);
export const MAX_ENTRIES = 256;

function check(condition, message) {
  if (!condition) throw Error(message);
}
function options(value, table, label) {
  check(typeof value === 'string' && Object.hasOwn(table, value), 'Unknown ' + label + '.');
  return value;
}
function slug(value) {
  check(
    typeof value === 'string' && value.length <= 96 && VISUAL_KEY.test(value),
    'Use a lowercase key with letters, digits and hyphens.',
  );
  return value;
}
function packedMesh(mesh) {
  const { vertices, faces } = mesh ?? {};
  check(
    Array.isArray(vertices) &&
      vertices.length >= 9 &&
      vertices.length <= MAX_FACES * 9 &&
      vertices.length % 3 === 0,
    'Invalid GLB vertex list.',
  );
  check(
    Array.isArray(faces) && faces.length >= 4 && faces.length <= MAX_FACES * 4 && faces.length % 4 === 0,
    'Invalid GLB triangle list.',
  );
  for (let i = 0; i < vertices.length; i++) {
    const n = vertices[i];
    check(Number.isInteger(n) && n >= -10000 && n <= 10000, 'Invalid GLB coordinate.');
  }
  for (let i = 0; i < faces.length; i++) {
    const n = faces[i];
    check(
      Number.isInteger(n) && n >= 0 && n < (i % 4 === 3 ? 0x1000000 : vertices.length / 3),
      'Invalid GLB index or material colour.',
    );
  }
  // An invisible model after quantization must not replace a real object.
  let visible = false;
  for (let i = 0; i < faces.length && !visible; i += 4) {
    const a = faces[i] * 3,
      b = faces[i + 1] * 3,
      c = faces[i + 2] * 3;
    for (let j = 0; j < 3; j++) {
      const k = (j + 1) % 3;
      if (
        (vertices[b + j] - vertices[a + j]) * (vertices[c + k] - vertices[a + k]) !==
        (vertices[b + k] - vertices[a + k]) * (vertices[c + j] - vertices[a + j])
      ) {
        visible = true;
        break;
      }
    }
  }
  check(visible, 'The imported mesh has no visible triangles.');
  return { vertices, faces };
}
export function normalizeModel(record) {
  const { kind, id, shape, material, color, scale, yaw, lift } = record ?? {};
  options(kind, MODEL_KINDS, 'ID type');
  check(Number.isInteger(id) && id >= 0 && id <= 65535, 'Enter a UO ID between 0 and 65535.');
  if (record.variant === 'outfit') {
    check(shape === 'garment' && OUTFIT_SURFACES.includes(material), 'Choose a valid clothing finish.');
    check(
      scale === 1 && lift === 0 && yaw === 0 && !record.anchorX && !record.anchorY && !record.anchorZ,
      'Use the original clothing fit.',
    );
  } else options(shape, MODEL_SHAPES, 'model');
  options(material, MODEL_MATERIALS, 'material');
  if (material === 'scales' || material === 'fur')
    check(
      shape === 'glb' && (record.mesh?.rig || (record.asset && !record.mesh)),
      'Use scales and fur only on skinned mobile models.',
    );
  check(typeof color === 'string' && /^#[\da-f]{6}$/i.test(color), 'Invalid model colour.');
  const result = { kind, id, shape, material, color: color.toLowerCase(), scale, yaw, lift };
  const variant = record.variant ?? 'base';
  check(VARIANTS_BY_KIND[kind].includes(variant), 'Invalid variant for this model family.');
  if (variant !== 'base') result.variant = variant;
  if (variant === 'species' || variant === 'definition') result.match = slug(record.match);
  if (record.pack) result.pack = slug(record.pack);
  if (variant === 'hue' || variant === 'facet') {
    const max = variant === 'hue' ? 65535 : 255;
    check(
      Number.isInteger(record.match) && record.match >= 0 && record.match <= max,
      'Enter a ' + variant + ' between 0 and ' + max + '.',
    );
    result.match = record.match;
  }
  for (const [key, [min, max]] of Object.entries(ANCHOR_RANGE)) {
    const value = record[key];
    if (value === undefined || value === 0) continue;
    check(
      Number.isFinite(value) && value >= min && value <= max,
      'Enter the ' + key.at(-1) + ' anchor between ' + min + ' and ' + max + '.',
    );
    result[key] = value;
  }
  for (const [key, [a, b]] of Object.entries(MODEL_RANGE)) {
    check(
      Number.isFinite(result[key]) && result[key] >= a && result[key] <= b,
      `Enter ${key} between ${a} and ${b}.`,
    );
  }
  if (variant === 'equipped') {
    check(shape === 'glb', 'Import a GLB to replace a held or worn model.');
    check(scale <= MAX_GRIP_SCALE, 'Equipped models support a scale up to ' + MAX_GRIP_SCALE + '.');
    for (const axis of ['anchorX', 'anchorY', 'anchorZ', 'lift'])
      check(Math.abs(result[axis] ?? 0) <= 1, 'Keep equipped anchors and lift between -1 and 1.');
  }
  if (shape === 'glb') {
    if (record.credit != null) {
      check(
        typeof record.credit === 'string' &&
          record.credit.length <= 180 &&
          !/[\p{Cc}\p{Cf}]/u.test(record.credit),
        'Use up to 180 plain-text characters for the asset credit.',
      );
      if (record.credit.trim()) result.credit = record.credit.trim();
    }
    if (record.license != null && record.license !== '') {
      check(RIG_LICENCES.includes(record.license), 'Invalid model licence.');
      result.license = record.license;
    }
    if (record.mesh?.rig || (record.asset != null && !record.mesh)) {
      check(kind === 'body', 'Choose a mobile body to use a rigged model.');
      if (record.mesh?.rig) result.mesh = normalizeRigMesh(record.mesh);
      else {
        check(typeof record.asset === 'string' && SHA256.test(record.asset), 'Invalid model asset digest.');
        check(
          Number.isInteger(record.faceCount) && record.faceCount >= 1 && record.faceCount <= MAX_RIG_FACES,
          'Invalid rig triangle count.',
        );
        result.asset = record.asset;
        result.faceCount = record.faceCount;
      }
      normalizeRigControls(record, result, result.mesh);
      return result;
    }
    result.mesh = packedMesh(record.mesh);
    if (variant === 'equipped')
      check(
        result.mesh.faces.length <= MAX_GRIP_FACES * 4,
        'Use up to ' + MAX_GRIP_FACES + ' triangles for equipped models.',
      );
    if (kind === 'body')
      check(result.mesh.faces.length <= 800 * 4, 'Use up to 800 triangles for a moving body.');
  }
  return result;
}
export function normalizeCatalogue(source) {
  check(
    (source?.schema === 1 || source?.schema === 2 || source?.schema === 3) &&
      Array.isArray(source.entries) &&
      source.entries.length <= MAX_ENTRIES,
    'Expected a version 1, 2 or 3 catalogue of at most ' + MAX_ENTRIES + ' models.',
  );
  const keys = new Set();
  let total = 0;
  const entries = source.entries.map((raw) => {
    const item = normalizeModel(raw);
    const key = modelKey(item);
    check(!keys.has(key), 'Duplicate mapping for ' + key + '.');
    keys.add(key);
    if (!item.mesh?.rig) total += (item.mesh?.faces.length ?? 0) / 4;
    check(total <= MAX_CATALOGUE_FACES, 'Imported models exceed the catalogue triangle budget.');
    return item;
  });
  // An old renderer must never apply a conditional replacement globally.
  const disabledPacks = source.disabledPacks ?? [];
  check(Array.isArray(disabledPacks) && disabledPacks.length <= MAX_ENTRIES, 'Invalid disabled pack list.');
  if (
    disabledPacks.length ||
    entries.some(
      (e) =>
        e.mesh?.rig ||
        e.asset ||
        e.pack ||
        e.license ||
        e.variant === 'species' ||
        e.variant === 'definition' ||
        e.variant === 'outfit' ||
        e.material === 'cloth',
    )
  ) {
    const result = { schema: 3, entries };
    if (disabledPacks.length) result.disabledPacks = [...new Set(disabledPacks.map(slug))].sort();
    return result;
  }
  const extended = entries.some((e) => e.variant || e.anchorX || e.anchorY || e.anchorZ || e.credit);
  return { schema: extended ? 2 : 1, entries };
}

export function catalogueCost(data) {
  const compact = data.entries.some((item) => item.mesh?.rig)
    ? {
        ...data,
        entries: data.entries.map((item) =>
          item.mesh?.rig
            ? { ...item, mesh: undefined, asset: '0'.repeat(64), faceCount: item.mesh.faces.length / 4 }
            : item,
        ),
      }
    : data;
  const bytes = new TextEncoder().encode(JSON.stringify(compact) + '\n').byteLength;
  const faces = data.entries.reduce(
    (n, item) => n + (item.mesh?.rig ? 0 : (item.mesh?.faces.length ?? 0) / 4),
    0,
  );
  return { bytes, faces, assignments: data.entries.length };
}
