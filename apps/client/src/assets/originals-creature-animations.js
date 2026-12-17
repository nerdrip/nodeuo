import { isOriginalsRecordMap, ORIGINALS_FILE } from './original-art-index.js';
import {
  BODY_ELF_FEMALE, BODY_ELF_MALE, BODY_GARGOYLE_FEMALE, BODY_GARGOYLE_MALE, BODY_HUMAN_FEMALE, BODY_HUMAN_MALE,
} from '../shared/bodies.js';

const creatureTypes = new Set(['MONSTER', 'ANIMAL', 'SEA', 'SEAMONSTER']);
const separateHeadwear = {
  713: [0x26a1,0x26a2],
  740: [0x269d,0x269e],
};
const gargishEquipment = {
  585: [19, [0x301, 0x4047]],
  586: [19, [0x302, 0x4048]],
  587: [13, [0x303, 0x4049]],
  588: [13, [0x304, 0x404a]],
  589: [4, [0x305, 0x404d]],
  590: [4, [0x306, 0x404e]],
  591: [19, [0x307, 0x404f]],
  592: [19, [0x308, 0x4050, 0xaeba, 0xaec9, 0xaed8]],
  593: [13, [0x309, 0x4051]],
  594: [13, [0x30a, 0x4052, 0xaeb7, 0xaec6, 0xaed5]],
  595: [7, [0x30b, 0x4053]],
  596: [7, [0x30c, 0x4054, 0xaeb9, 0xaec8, 0xaed7]],
  597: [4, [0x30d, 0x4055]],
  598: [4, [0x30e, 0x4056, 0xaeb8, 0xaec7, 0xaed6]],
  599: [19, [0x283, 0x4057]],
  600: [19, [0x284, 0x4058]],
  601: [13, [0x285, 0x4059]],
  602: [13, [0x286, 0x405a]],
  603: [7, [0x287, 0x405b]],
  604: [7, [0x288, 0x405c]],
  609: [4, [0x289, 0x405d]],
  610: [4, [0x28a, 0x405e]],
  654: [19, [0x403, 0x405f]],
  655: [19, [0x404, 0x4060]],
  656: [13, [0x405, 0x4061]],
  657: [13, [0x406, 0x4062]],
  658: [7, [0x407, 0x4063]],
  659: [7, [0x408, 0x4064]],
  660: [4, [0x409, 0x4065]],
  661: [4, [0x40a, 0x4066]],
  663: [7, [0x310, 0x404b]],
  664: [7, [0x311, 0x404c]],
  676: [2, [0x0905, 0x4070]],
};

export function gargishEquipmentBinding(body) {
  return gargishEquipment[body];
}
const USE_UOP_ANIMATION = 0x10000;
const UOP_FLYING_CREATURE = 0x10008;
const integer = (value, min, max) => Number.isInteger(value) && value >= min && value <= max;
const definitionIdPattern = /^[a-z0-9][a-z0-9-]{0,95}$/;
const ghostReferenceBodies = new Map([[0x0192, BODY_HUMAN_MALE], [0x0193, BODY_HUMAN_FEMALE]]);
const tribalPaintBodies = new Map([
  [183, BODY_HUMAN_MALE], [184, BODY_HUMAN_FEMALE], [185, BODY_HUMAN_MALE], [186, BODY_HUMAN_FEMALE],
]);
const gargoyleBodies = new Set([BODY_GARGOYLE_MALE, BODY_GARGOYLE_FEMALE]);
export const ORIGINAL_GHOST_GROUPS = Object.freeze([0, 2, 4]);
export const ORIGINAL_GHOST_FRAME_COUNT = 10;
export const ORIGINAL_TIMBER_WOLF_BODY = 225;
export const ORIGINAL_SPECTRAL_ARMOUR_BODY = 637;
const frontOnlyAnimalBanks = new Map([
  [23, ORIGINAL_TIMBER_WOLF_BODY], [25, ORIGINAL_TIMBER_WOLF_BODY], [34, ORIGINAL_TIMBER_WOLF_BODY],
  [98, ORIGINAL_TIMBER_WOLF_BODY], [99, ORIGINAL_TIMBER_WOLF_BODY], [100, ORIGINAL_TIMBER_WOLF_BODY],
  [ORIGINAL_TIMBER_WOLF_BODY, ORIGINAL_TIMBER_WOLF_BODY],
  [63, 214], [64, 214], [127, 214], [214, 214],
  [201, 201], [216, 216], [217, 217], [232, 232],
]);
const earthCastLeadingGaps = { action: 12, length: 15, directions: [0, 1, 3] };
const nativeLeadingFrameGaps = new Map([
  ...[14, 107, 108, 109, 110, 111, 112, 113, 161, 166].map(body => [body, earthCastLeadingGaps]),
  [829, { action: 23, length: 23, directions: [0, 1, 2, 3, 4], flags: USE_UOP_ANIMATION }],
  [1069, { type: 'ANIMAL', action: 23, length: 16, directions: [1, 2, 3, 4], flags: USE_UOP_ANIMATION }],
]);

export function originalFrontOnlyAnimalBank(body) {
  return frontOnlyAnimalBanks.get(body);
}

export function originalGhostReferenceBody(body) {
  return ghostReferenceBodies.get(body);
}

export function originalTribalPaintReferenceBody(body) {
  return tribalPaintBodies.get(body);
}

export function originalHumanoidCreatureBody(body) {
  return body === ORIGINAL_SPECTRAL_ARMOUR_BODY || body === 970;
}

export function originalGhostFrameGeometry(body, idle) {
  const w = body === 0x0192 ? 40 : 36;
  return { w, h: idle.h + idle.cy + 7, cx: w / 2, cy: -4 };
}

export function originalCreatureDefinitionKey(body, definitionId) {
  return integer(body, 1, 65535) && typeof definitionId === 'string' && definitionIdPattern.test(definitionId)
    ? `${body}/${definitionId}` : null;
}

function parseActions(source, maxAction, leadingFrameGap, allowNativeGaps = false, singleDirection, countsOnly = false) {
  if (!isOriginalsRecordMap(source) || !Object.keys(source).length) return null;
  const actions = {};
  for (const [action, value] of Object.entries(source)) {
    if (countsOnly && (!Array.isArray(value) || value.length !== 5 || !value.every(n => integer(n, 0, 64)))) return null;
    const directions = countsOnly ? Object.keys(value).filter(dir => value[dir])
      : isOriginalsRecordMap(value?.dirs) ? Object.keys(value.dirs) : [];
    const frontOnly = Number(action) === singleDirection?.action;
    if (!integer(Number(action), 0, maxAction) || String(Number(action)) !== action
      || !directions.length || (frontOnly ? directions.length !== 1 || directions[0] !== '0'
        : !allowNativeGaps && directions.length !== 5)
      || directions.some(direction => !/^[0-4]$/.test(direction))) return null;
    const dirs = {};
    for (const direction of directions) {
      if (countsOnly) {
        if (frontOnly && value[direction] !== singleDirection.frames) return null;
        dirs[direction] = { length: value[direction] };
        continue;
      }
      const clip = value.dirs[direction];
      if (!Array.isArray(clip) || !integer(clip.length, 1, 64)
        || (frontOnly && clip.length !== singleDirection.frames)) return null;
      const gapAction = Number(action) === leadingFrameGap?.action;
      const emptyFirst = gapAction && leadingFrameGap.directions.includes(Number(direction));
      if (gapAction && (clip.length !== leadingFrameGap.length || (emptyFirst && clip[0] !== null))) return null;
      const frames = emptyFirst ? [null] : [];
      for (let frame = frames.length; frame < clip.length; frame++) {
        const row = clip[frame];
        if (allowNativeGaps && row === null) {
          frames.push(null);
          continue;
        }
        if (!row || row.scale !== 4 || typeof row.file !== 'string' || !ORIGINALS_FILE.test(row.file)
          || !integer(row.w, 1, 4096) || !integer(row.h, 1, 4096)
          || !integer(row.cx, -4096, 4096) || !integer(row.cy, -4096, 4096)) return null;
        const { file, scale, w, h, cx, cy } = row;
        frames.push({ customFile: file, customScale: scale, w, h, cx, cy });
      }
      dirs[direction] = frames;
    }
    actions[action] = { dirs };
  }
  return actions;
}

export function parseOriginalCreatureAnimation(body, source) {
  return parseCreature(body, source, false);
}

// Keep exactly the same body, action and variant restrictions in both paths.
export function parseOriginalCreatureHeader(body, source) {
  const parsed = parseCreature(body, source, true);
  return parsed && parsed.nativeFallback === source.nativeFallback ? parsed : null;
}

function parseCreature(body, source, countsOnly) {
  const ghost = ghostReferenceBodies.has(body);
  const gargoyle = gargoyleBodies.has(body);
  const humanoidCreature = originalHumanoidCreatureBody(body);
  const playable = ghost || gargoyle || tribalPaintBodies.has(body) || body === BODY_ELF_MALE || body === BODY_ELF_FEMALE;
  const frontOnlyBank = originalFrontOnlyAnimalBank(body);
  const expectedType = playable || humanoidCreature ? source?.type === 'HUMAN' : frontOnlyBank ? source?.type === 'ANIMAL'
    : body === 5 ? source?.type === 'MONSTER' : creatureTypes.has(source?.type);
  if (!integer(body, 1, 65535) || !expectedType || typeof source.name !== 'string'
    || !source.name.trim() || !isOriginalsRecordMap(source.actions)) return null;
  if (playable || humanoidCreature) {
    if ([source.flags, source.actionAliases, source.emptyLeadingFrameAction, source.variantOf].some(value => value !== undefined)) return null;
    const actions = parseActions(source.actions, 34, undefined, false, undefined, countsOnly);
    if (!actions || Object.values(actions).some(({ dirs }) => Object.values(dirs).some(clip => clip.length !== dirs[0].length))) return null;
    if (ghost && (Object.keys(actions).length !== ORIGINAL_GHOST_GROUPS.length
      || ORIGINAL_GHOST_GROUPS.some(group => actions[group]?.dirs[0].length !== ORIGINAL_GHOST_FRAME_COUNT))) return null;
    if ((humanoidCreature || tribalPaintBodies.has(body)) && Object.keys(actions).length !== 35) return null;
    if (gargoyle && Object.values(actions).some(({ dirs }) => dirs[0].length !== 10)) return null;
    return { type: source.type, name: source.name, actions, ...(humanoidCreature ? {} : { nativeFallback: true }) };
  }
  if (source.flags !== undefined && source.flags !== USE_UOP_ANIMATION
    && source.flags !== UOP_FLYING_CREATURE) return null;
  if (source.flags === UOP_FLYING_CREATURE
    && (!['MONSTER', 'ANIMAL'].includes(source.type) || !Object.hasOwn(source.actions, 19))) return null;
  const emptyLeadingFrameAction = source.emptyLeadingFrameAction;
  // The verified native gaps retain their timing and the preceding visible frame.
  const leadingFrameGap = emptyLeadingFrameAction === undefined ? undefined : nativeLeadingFrameGaps.get(body);
  if (emptyLeadingFrameAction !== undefined && (!leadingFrameGap || source.type !== (leadingFrameGap.type ?? 'MONSTER')
    || source.flags !== leadingFrameGap.flags || emptyLeadingFrameAction !== leadingFrameGap.action
    || !Object.hasOwn(source.actions, leadingFrameGap.action))) return null;
  const singleDirection = frontOnlyBank ? { action: 4, frames: 1 }
    : body === 5 ? { action: 11, frames: 5 } : undefined;
  const actions = parseActions(source.actions, 79, leadingFrameGap, false, singleDirection, countsOnly);
  if (!actions) return null;
  const creature = { type: source.type, name: source.name, actions };
  if (source.variantOf !== undefined) {
    const binding = source.variantOf;
    if (!isOriginalsRecordMap(binding) || binding.body === body
      || !originalCreatureDefinitionKey(binding.body, binding.definitionId)) return null;
    creature.variantOf = { body: binding.body, definitionId: binding.definitionId };
  }
  if (source.flags !== undefined) creature.flags = source.flags;
  if (source.authoredHue !== undefined) {
    if (!integer(source.authoredHue, 1, 65535)) return null;
    creature.authoredHue = source.authoredHue;
  }
  if (source.actionAliases !== undefined) {
    if (!isOriginalsRecordMap(source.actionAliases)) return null;
    creature.actionAliases = {};
    for (const [logical, physical] of Object.entries(source.actionAliases)) {
      if (!integer(Number(logical), 0, 79) || String(Number(logical)) !== logical
        || !integer(physical, 0, 79) || Object.hasOwn(actions, logical) || !Object.hasOwn(actions, physical)) return null;
      creature.actionAliases[logical] = physical;
    }
  }
  return creature;
}

export function parseOriginalEquipmentAnimation(body, source) {
  const gargish = gargishEquipmentBinding(body);
  const items = gargish?.[1] ?? separateHeadwear[body];
  if (!integer(body,1,65535) || !items || source?.type !== 'EQUIPMENT' || typeof source.name !== 'string' || !source.name.trim()
    || !Array.isArray(source.items) || source.items.length !== items.length
    || !source.items.every((item,index) => item === items[index])
    || [source.flags,source.actionAliases,source.emptyLeadingFrameAction].some(value => value !== undefined)) return null;
  const actions = parseActions(source.actions,34,undefined,Boolean(gargish));
  if (!actions || (!gargish && Object.keys(actions).length !== 35)) return null;
  if (gargish) return { type:source.type, name:source.name, actions, gargish:true, items };
  return { type:source.type, name:source.name, actions };
}
