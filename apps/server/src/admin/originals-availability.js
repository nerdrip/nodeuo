import { closeSync, openSync, readFileSync, readSync, realpathSync, statSync } from 'node:fs';
import { isAbsolute, join, relative } from 'node:path';
import { ORIGINALS_FILE, ORIGINALS_ROOT, ORIGINALS_PAPERDOLL_FIT_FORMAT, ORIGINALS_PAPERDOLL_FIT_PATH,
  originalsRevision } from '../../../client/src/assets/original-art-index.js';
import { paperdollBodyGump } from '../../../client/src/shared/bodies.js';

// Item Studio's catalogue uses the shared bindings from the human male set.
// Check the character and one fitted item on both surfaces. A stranded index,
// a Classic-only extraction, or a pack of inventory icons cannot supply them.
const wearer = 400;
const worldPath = /^\/custom\/nodeuo-originals\/characters\/world-400-[a-f0-9]{64}\.json$/;
const signature = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');
let cached;

function stamp(file) {
  const stat = statSync(file);
  if (!stat.isFile() || !stat.size || stat.size > 96 * 1024 * 1024) throw new Error('Invalid pack file');
  return stat.mtimeMs + ':' + stat.size + ':' + stat.ino;
}

function scan(root) {
  const files = new Map();
  function checked(name) {
    const path = join(root, name);
    const rel = relative(root, realpathSync(path));
    if (rel.startsWith('..') || isAbsolute(rel)) throw new Error('Unexpected pack path');
    files.set(path, stamp(path));
    return path;
  }
  const json = name => JSON.parse(readFileSync(checked(name), 'utf8'));
  function png(row, scale = 1) {
    if (!ORIGINALS_FILE.test(row?.file)) return false;
    const header = Buffer.alloc(24);
    const fd = openSync(checked(row.file), 'r');
    try {
      return readSync(fd, header) === 24 && header.subarray(0, 16).equals(signature)
        && header.readUInt32BE(16) === row.w * scale && header.readUInt32BE(20) === row.h * scale;
    } finally { closeSync(fd); }
  }
  const index = json(ORIGINALS_ROOT + 'index.json');
  const set = index.characterSets?.[wearer];
  if (!originalsRevision(index) || !worldPath.test(set?.world)
      || Number(ORIGINALS_PAPERDOLL_FIT_PATH.exec(set.paperdoll)?.[1]) !== wearer) return null;
  const world = json(set.world), fit = json(set.paperdoll);
  if (world.format !== 'nodeuo.character-world' || world.wearer !== wearer
      || fit.format !== ORIGINALS_PAPERDOLL_FIT_FORMAT || fit.wearer !== wearer) return null;
  const look = world.looks[0];
  const rows = Object.entries(look.slots).flatMap(([slot,rules]) => rules.flatMap(rule =>
    rule.items.map(artId => ({ layer:+slot, artId, part:rule.part }))));
  const sample = rows[0];
  if (!sample) return null;
  const binding = fit.layerOverrides?.[sample.layer]?.[sample.artId] ?? fit.itemOverrides?.[sample.artId];
  const plate = id => png(fit.paperdolls[id], fit.paperdolls[id]?.scale);
  if (!png(world.atlases[world.parts[look.body].atlas]) || !png(world.atlases[world.parts[sample.part].atlas])
      || !plate(paperdollBodyGump(wearer)) || !plate(binding.gumpId)) return null;
  return { root, files, rows };
}

// Index + world manifest exceed 45 MB. Keep just the item list and recheck
// the files on refresh, including when a pack is removed without restarting.
export function originalLooks(publicDir) {
  try {
    const root = realpathSync(publicDir);
    if (cached?.root !== root || [...cached.files].some(([file, value]) => stamp(file) !== value)) {
      cached = scan(root);
    }
    return cached?.rows ?? [];
  } catch {
    cached = null;
    return [];
  }
}

export function hasOriginals(publicDir) {
  return originalLooks(publicDir).length > 0;
}
