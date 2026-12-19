import { existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

// Fast startup check for the native Classic data. Avoid decoding the PNGs
// or requiring derived pose sheets, KTX2, Originals or every expansion map.
export function checkClassicAssets(out) {
  const missing = [];
  function present(name, bytes) {
    const entry = statSync(join(out, name), { throwIfNoEntry: false });
    return entry?.isFile() && entry.size > 0 && (bytes == null || entry.size === bytes);
  }
  function manifest(name, valid) {
    try {
      const data = JSON.parse(readFileSync(join(out, name), 'utf8'));
      if (valid(data)) return data;
    } catch { /* Missing and partly written manifests both need extraction. */ }
    missing.push(name);
    return null;
  }

  manifest('hues.json', data => data.count > 0);
  if (!present('hues.png')) missing.push('hues.png');
  manifest('tiledata.json', data => data.landCount > 0 && data.staticCount > 0);
  for (const kind of ['land', 'static', 'gump']) {
    const name = kind + '-atlas';
    const atlas = manifest(name + '.json', data => data.pageCount > 0 && Object.keys(data.tiles).length);
    if (!atlas) continue;
    // Land pages can be sparse. Only referenced pages need to exist.
    const pages = new Set(Object.values(atlas.tiles).map(tile => tile?.page));
    for (const page of pages) {
      if (!Number.isInteger(page) || page < 0 || page >= atlas.pageCount) {
        missing.push(name + '.json');
        break;
      }
      const file = name + '-' + String(page).padStart(kind === 'land' ? 2 : 3, '0') + '.png';
      if (!present(file)) missing.push(file);
    }
  }

  const index = 'mobiles-atlas-index.json';
  const mobile = manifest(index, data => data.format === 'nodeuo.mobile-atlas-shards'
    && data.schemaVersion >= 4 && data.animationLayout === 2
    && data.pageCount > 0 && Object.keys(data.pages).length === data.pageCount && Object.keys(data.shards).length);
  if (mobile) {
    for (const row of [...Object.values(mobile.pages), ...Object.values(mobile.shards)]) {
      if (!/^mobiles-atlas-(?:page-\d+-[a-f0-9]{16}\.png|bodies-[a-f0-9]+-[a-f0-9]{16}\.json)$/.test(row?.file)) {
        missing.push(index);
        break;
      }
      if (!present(row.file, row.bytes)) missing.push(row.file);
    }
  }

  let facets = 0;
  for (let id = 0; id <= 5; id++) {
    const map = 'map' + id, statics = 'statics' + id;
    if (!existsSync(join(out, map + '.json')) && !existsSync(join(out, statics + '.json'))) continue;
    facets++;
    const terrain = manifest(map + '.json', data => Number.isSafeInteger(data.totalBlocks) && data.totalBlocks > 0);
    const objects = manifest(statics + '.json', data => Number.isSafeInteger(data.totalBlocks) && data.totalBlocks > 0
      && (!terrain || data.totalBlocks === terrain.totalBlocks));
    const idx = 'staidx' + id + '.bin';
    if (!present(map + '.bin', terrain && terrain.totalBlocks * 196)) missing.push(map + '.bin');
    const validIndex = present(idx, objects && objects.totalBlocks * 8);
    if (!validIndex) missing.push(idx);
    const file = statics + '.bin';
    const data = statSync(join(out, file), { throwIfNoEntry: false });
    if (!data?.isFile() || !data.size) {
      missing.push(file);
    } else if (objects && validIndex) {
      // A partial statics file can be nonempty. Every occupied block must
      // point to whole seven-byte records within the copied data file.
      const entries = readFileSync(join(out, idx));
      for (let i = 0; i < entries.length; i += 8) {
        const bytes = entries.readUInt32LE(i + 4);
        if (bytes && (bytes % 7 || entries.readUInt32LE(i) + bytes > data.size)) {
          missing.push(idx + ' / ' + file);
          break;
        }
      }
    }
  }
  if (!facets) missing.push('at least one map and its statics');
  return missing;
}

if (import.meta.main) {
  const out = process.argv[2] || fileURLToPath(new URL('../../apps/client/public/assets', import.meta.url));
  const missing = checkClassicAssets(out);
  if (existsSync(join(out, '.extract-in-progress'))) missing.unshift('unfinished extraction (.extract-in-progress)');
  if (missing.length) {
    console.error('[assets] Missing or incomplete Classic data in ' + out + '\n  ' + missing.slice(0, 10).join(', ')
      + (missing.length > 10 ? ' and ' + (missing.length - 10) + ' more' : ''));
    process.exitCode = 1;
  }
}
