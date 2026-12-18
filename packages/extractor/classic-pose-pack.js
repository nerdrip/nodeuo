import { animationAction, animationBank } from '../protocol/src/animation.js';
import sharp from './safe-sharp.js';

const LIMIT = 1024;
const ACTIONS = [4, 25];

// Keep the starter outfit separate from the rest of the wardrobe. A
// mounted rider should not have to load the standing version as well.
async function collect(index, readShard) {
  const groups = Array.from({ length: 6 }, () => []);
  const people = id => animationBank(Number(id), index.mobTypes?.[id]) === 'people';
  const seen = new Set();
  for (const shard of Object.values(index.shards)) {
    if (shard.bodyIds && !shard.bodyIds.some(people)) continue;
    const { bodies } = await readShard(shard);
    for (const [id, body] of Object.entries(bodies)) {
      if (!people(id)) continue;
      const population = id >= 400 && id < 512 ? 0 : id >= 512 && id < 1024 ? 1 : 2;
      for (const [i, action] of ACTIONS.entries()) {
        // Aliases use the resolved action's source coordinates. Keep
        // animated banks on the normal path for their entire cycle.
        if (animationAction(body, action) !== action) continue;
        const clips = Object.values(body.actions?.[action]?.dirs ?? {});
        if (clips.some(clip => clip?.length > 1)) continue;
        for (const clip of clips) {
          const frame = clip?.[0];
          if (!frame || frame.customFile) continue;
          const { page, u, v, w, h } = frame;
          if (![page, u, v, w, h].every(Number.isSafeInteger) || page < 0 || !index.pages[page]?.file
              || u < 0 || v < 0 || w < 1 || h < 1 || w + 2 > LIMIT || h + 2 > LIMIT
              || u + w > index.atlasW || v + h > index.atlasH) continue;
          const key = [page, u, v, w, h].join('/');
          if (seen.has(key)) continue;
          seen.add(key);
          groups[i * 3 + population].push({ page, u, v, w, h });
        }
      }
    }
  }
  return groups;
}

// First-fit shelves, tallest first. Every sprite owns one transparent
// pixel on all four sides. Trim unused space at the page edges.
function layout(frames, width, index, pages, sources) {
  frames.sort((a, b) => b.h - a.h || b.w - a.w || a.page - b.page || a.v - b.v || a.u - b.u);
  let page;
  const rows = [];
  for (const { page: source, u, v, w, h } of frames) {
    let row = rows.find(r => r.x + w + 2 <= width);
    if (!row) {
      if (!page || page.h + h + 2 > LIMIT) {
        page = { w: 0, h: 0 };
        pages.push(page);
        rows.length = 0;
      }
      row = { x: 0, y: page.h };
      rows.push(row);
      page.h += h + 2;
    }
    const entry = sources[source] ??= { file: index.pages[source].file, frames: [] };
    entry.frames.push([u, v, w, h, pages.length - 1, row.x + 1, row.y + 1]);
    row.x += w + 2;
    page.w = Math.max(page.w, row.x);
  }
}

async function copySource(png, frames, pages) {
  // Decode just the bounding region of this page, once for both actions.
  let left = Infinity, top = Infinity, right = 0, bottom = 0;
  for (const [u, v, w, h] of frames) {
    left = Math.min(left, u);
    top = Math.min(top, v);
    right = Math.max(right, u + w);
    bottom = Math.max(bottom, v + h);
  }
  const width = right - left;
  const pixels = await sharp(png).extract({ left, top, width, height: bottom - top })
    .ensureAlpha().raw().toBuffer();
  for (const [u, v, w, h, page, x, y] of frames) {
    const target = pages[page];
    for (let dy = 0; dy < h; dy++) {
      const start = ((v - top + dy) * width + u - left) * 4;
      pixels.copy(target.raw, ((y + dy) * target.w + x) * 4, start, start + w * 4);
    }
  }
}

export async function packClassicPoses(index, { readShard, readPage }) {
  const groups = await collect(index, readShard);
  const pages = [], sources = {};
  for (const [i, frames] of groups.entries()) {
    const compact = i % 3 === 0 && frames.every(frame => frame.w + 2 <= 512);
    layout(frames, compact ? 512 : LIMIT, index, pages, sources);
  }
  for (const page of pages) page.raw = Buffer.alloc(page.w * page.h * 4);
  for (const [id, { frames }] of Object.entries(sources)) {
    await copySource(await readPage(index.pages[id]), frames, pages);
  }
  for (const page of pages) {
    const raw = { width: page.w, height: page.h, channels: 4 };
    page.png = await sharp(page.raw, { raw }).png().toBuffer();
    delete page.raw;
  }
  return { pages, sources };
}
