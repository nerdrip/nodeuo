import {
  animationAction, animationBank, CLASSIC_MOVEMENT_GROUPS, CLASSIC_COMBAT_BANK,
} from '../protocol/src/animation.js';
import sharp from './safe-sharp.js';

const LIMIT = 1024;
const ACTIONS = [4, 25];

async function* peopleBodies(index, readShard) {
  const people = id => animationBank(Number(id), index.mobTypes?.[id]) === 'people';
  for (const shard of Object.values(index.shards)) {
    if (shard.bodyIds && !shard.bodyIds.some(people)) continue;
    const { bodies } = await readShard(shard);
    for (const [id, body] of Object.entries(bodies)) {
      if (people(id)) yield [Number(id), body];
    }
  }
}

function nativeFrame(index, frame) {
  if (!frame || frame.customFile) return false;
  const { page, u, v, w, h } = frame;
  return [page, u, v, w, h].every(Number.isSafeInteger) && page >= 0 && !!index.pages[page]?.file
    && u >= 0 && v >= 0 && w >= 1 && h >= 1 && w + 2 <= LIMIT && h + 2 <= LIMIT
    && u + w <= (index.atlasW ?? Infinity) && v + h <= (index.atlasH ?? Infinity);
}

function unique(seen, { page, u, v, w, h }) {
  const key = [page, u, v, w, h].join('/');
  if (seen.has(key)) return false;
  seen.add(key);
  return true;
}

// Keep the starter outfit separate from the rest of the wardrobe. A
// mounted rider should not have to load the standing version as well.
function idlePlan(index) {
  const groups = Array.from({ length: 6 }, () => []);
  const seen = new Set();
  function add(id, body) {
    const population = id >= 400 && id < 512 ? 0 : id >= 512 && id < 1024 ? 1 : 2;
    for (const [i, action] of ACTIONS.entries()) {
      // Aliases use the resolved action's source coordinates. Keep
      // animated banks on the normal path for their entire cycle.
      if (animationAction(body, action) !== action) continue;
      const clips = Object.values(body.actions?.[action]?.dirs ?? {});
      if (clips.some(clip => clip?.length > 1)) continue;
      for (const clip of clips) {
        const frame = clip?.[0];
        if (nativeFrame(index, frame) && unique(seen, frame)) groups[i * 3 + population].push(frame);
      }
    }
  }
  function finish() {
    const pages = [], sources = {};
    for (const [i, frames] of groups.entries()) {
      const compact = i % 3 === 0 && frames.every(frame => frame.w + 2 <= 512);
      register(index, pages, sources, layout(frames, compact ? 512 : LIMIT));
    }
    return { pages, sources };
  }
  return { add, finish };
}

// First-fit shelves, tallest first. Every sprite owns one transparent
// pixel on all four sides. Trim unused space at the page edges.
function layout(frames, width) {
  frames.sort((a, b) => b.h - a.h || b.w - a.w || a.page - b.page || a.v - b.v || a.u - b.u);
  let page;
  const rows = [], sheets = [];
  for (const { page: source, u, v, w, h } of frames) {
    let row = rows.find(r => r.x + w + 2 <= width);
    if (!row) {
      if (!page || page.h + h + 2 > LIMIT) {
        page = { w: 0, h: 0, slots: [] };
        sheets.push(page);
        rows.length = 0;
      }
      row = { x: 0, y: page.h };
      rows.push(row);
      page.h += h + 2;
    }
    page.slots.push([source, u, v, w, h, row.x + 1, row.y + 1]);
    row.x += w + 2;
    page.w = Math.max(page.w, row.x);
  }
  return sheets;
}

function register(index, pages, sources, sheets, bank) {
  for (const { w, h, slots } of sheets) {
    const id = pages.length;
    pages.push({ w, h, remaining: slots.length, bank });
    for (const [source, u, v, width, height, x, y] of slots) {
      const entry = sources[source] ??= { file: index.pages[source].file, frames: [] };
      entry.frames.push([u, v, width, height, id, x, y]);
    }
  }
}

async function copySource(png, uses) {
  // The bounding box covers every bank using this native page.
  let left = Infinity, top = Infinity, right = 0, bottom = 0;
  for (const { frames } of uses) for (const [u, v, w, h] of frames) {
    left = Math.min(left, u);
    top = Math.min(top, v);
    right = Math.max(right, u + w);
    bottom = Math.max(bottom, v + h);
  }
  const width = right - left;
  const pixels = await sharp(png).extract({ left, top, width, height: bottom - top })
    .ensureAlpha().raw().toBuffer();
  const ready = [];
  for (const { frames, pages } of uses) for (const [u, v, w, h, page, x, y] of frames) {
    const target = pages[page];
    target.raw ??= Buffer.alloc(target.w * target.h * 4);
    for (let dy = 0; dy < h; dy++) {
      const start = ((v - top + dy) * width + u - left) * 4;
      pixels.copy(target.raw, ((y + dy) * target.w + x) * 4, start, start + w * 4);
    }
    if (--target.remaining === 0) ready.push(target);
  }
  return ready;
}

// Keep native page order so cycles straddling a boundary finish quickly.
// Each planner retains its own sheet numbers and frame order.
async function render(index, { readPage, writePage }, plans) {
  const inputs = new Map();
  for (const [id, row] of Object.entries(index.pages)) {
    for (const { pages, sources } of plans) {
      if (!sources[id]) continue;
      let input = inputs.get(row.file);
      if (!input) inputs.set(row.file, input = { row, uses: [] });
      if (row.sha256 !== input.row.sha256 || row.bytes !== input.row.bytes)
        throw new Error('Conflicting atlas page metadata ' + row.file);
      input.uses.push({ frames: sources[id].frames, pages });
    }
  }
  for (const { row, uses } of inputs.values()) {
    const ready = await copySource(await readPage(row), uses);
    for (const page of ready) {
      const raw = { width: page.w, height: page.h, channels: 4 };
      const png = await sharp(page.raw, { raw }).png().toBuffer();
      delete page.raw;
      delete page.remaining;
      if (writePage) Object.assign(page, await writePage(png));
      else page.png = png;
    }
  }
}

function addCycles(index, pages, sources, clips, width, bank) {
  const frames = clips.flat();
  let sheets = layout(frames, width);
  if (width < LIMIT && (sheets.length > 1 || sheets[0].w > width)) sheets = layout(frames, LIMIT);
  if (sheets.length === 1) return register(index, pages, sources, sheets, bank);
  // Unusually large custom atlases may need a split. Never break a
  // direction across sheets. An oversized cycle stays on the native path.
  if (clips.length > 1) {
    const half = Math.floor(clips.length / 2);
    addCycles(index, pages, sources, clips.slice(0, half), width, bank);
    addCycles(index, pages, sources, clips.slice(half), width, bank);
  }
}

// Keep all facings of an action together so a turn reuses the same PNG.
// Nearby garments share the download up to a soft pixel budget. Bound
// the source range too, to avoid keeping many unfinished sheets in RAM.
function cyclePlan(index, actions, budget, width, banks = {}) {
  const pages = [], sources = {};
  const batches = new Map(), seenByBank = new Map();
  const flush = batch => addCycles(index, pages, sources, batch.clips, width, batch.bank);
  function add(id, body) {
    for (const action of actions) {
      if (animationAction(body, action) !== action) continue;
      const bank = banks[action];
      if (!seenByBank.has(bank)) seenByBank.set(bank, new Set());
      const seen = seenByBank.get(bank);
      const clips = [];
      let pixels = 0;
      for (const clip of Object.values(body.actions?.[action]?.dirs ?? {})) {
        if (!Array.isArray(clip) || clip.includes(undefined) || !clip.every(f => nativeFrame(index, f))) continue;
        const frames = clip.filter(f => unique(seen, f));
        if (!frames.length) continue;
        clips.push(frames);
        for (const f of frames) pixels += (f.w + 2) * (f.h + 2);
      }
      if (!clips.length) continue;
      const source = clips[0][0].page;
      let batch = batches.get(action);
      if (!batch || source !== batch.source || id - batch.first >= 16 || pixels + batch.pixels > budget) {
        if (batch) flush(batch);
        batch = { bank, clips: [], first: id, source, pixels: 0 };
        batches.set(action, batch);
      }
      batch.clips.push(...clips);
      batch.pixels += pixels;
    }
  }
  function finish() {
    for (const batch of batches.values()) flush(batch);
    return { pages, sources };
  }
  return { add, finish };
}

const planners = {
  idle: idlePlan,
  movement: index => cyclePlan(index, CLASSIC_MOVEMENT_GROUPS, 192 * 1024, LIMIT),
  // A short hit or swing should fetch fewer unrelated outfit layers.
  combat: index => cyclePlan(index, Object.keys(CLASSIC_COMBAT_BANK).map(Number), 128 * 1024, 512, CLASSIC_COMBAT_BANK),
};

// Drop the deduplication sets, clips and body definitions before allocating
// any pixels. All three plans consume the same verified body shard.
async function planSheets(index, readShard, names) {
  const collectors = names.map(name => planners[name](index));
  for await (const [id, body] of peopleBodies(index, readShard)) {
    for (const collector of collectors) collector.add(id, body);
  }
  return Object.fromEntries(names.map((name, i) => [name, collectors[i].finish()]));
}

export async function packClassicPoseSet(index, inputs, names = Object.keys(planners)) {
  const plans = await planSheets(index, inputs.readShard, names);
  await render(index, inputs, Object.values(plans));
  return plans;
}

export const packClassicPoses = async (index, inputs) => (await packClassicPoseSet(index, inputs, ['idle'])).idle;
export const packClassicMovement = async (index, inputs) => (await packClassicPoseSet(index, inputs, ['movement'])).movement;
export const packClassicCombat = async (index, inputs) => (await packClassicPoseSet(index, inputs, ['combat'])).combat;
