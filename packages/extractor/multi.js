// Extract MultiCollection.uop (or multi.mul/idx) → multi.json.
//
// Each multi (house / boat) is an array of relative tiles:
//   { id, x, y, z, visible }
// Mirrors ClassicUO.Assets/MultiLoader.cs (both UOP and MUL paths).

import { existsSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { openUopIndexed, readEntryContent } from './uop.js';

const MULTI_COUNT = 0x4000;
const UOP_BLOCK_SIZE = 14; // Packed MultiBlockNew, before the optional uint32 array.

// MUL uses a different layout. ClassicUO reads a 12-byte MultiBlock, plus
// four bytes from 7.0.9.0 onwards. A size such as 48 fits both, so infer
// the stride once from the entire index instead of guessing for each plan.
function mulBlockSize(index, fileLength) {
  for (let p = 0; p + 12 <= index.length; p += 12) {
    const pos = index.readUInt32LE(p);
    const size = index.readInt32LE(p + 4);
    if (pos === 0xFFFFFFFF || size <= 0 || pos + size > fileLength) continue;
    if (size % 16 === 0 && size % 12 !== 0) return 16;
    if (size % 12 === 0 && size % 16 !== 0) return 12;
  }
  return 16;
}

export async function extractMulti(srcDir, outDir) {
  /** @type {Record<number, {id:number,x:number,y:number,z:number,visible:boolean}[]>} */
  const multis = {};

  const uopPath = join(srcDir, 'MultiCollection.uop');
  if (existsSync(uopPath)) {
    const { fd, byIndex } = await openUopIndexed(
      uopPath, 'build/multicollection/%06d.bin', MULTI_COUNT,
    );
    try {
      for (let id = 0; id < MULTI_COUNT; id++) {
        const e = byIndex[id];
        if (!e || e.decompressedSize <= 8) continue;
        let buf;
        try { buf = await readEntryContent(fd, e); }
        catch { continue; } // skip corrupt entries (flag drift between client builds)
        // u32 unknown + i32 count + count × MultiBlockNew
        if (buf.length < 8) continue;
        const count = buf.readInt32LE(4);
        const tiles = [];
        let p = 8;
        for (let i = 0; i < count; i++) {
          if (p + UOP_BLOCK_SIZE > buf.length) break;
          const tileId = buf.readUInt16LE(p);     p += 2;
          const x      = buf.readInt16LE(p);      p += 2;
          const y      = buf.readInt16LE(p);      p += 2;
          const z      = buf.readInt16LE(p);      p += 2;
          const flags  = buf.readUInt16LE(p);     p += 2;
          const unk    = buf.readUInt32LE(p);     p += 4;
          if (p + unk * 4 > buf.length) break;
          p += unk * 4;
          tiles.push({ id: tileId, x, y, z, visible: flags === 0 || flags === 0x100 });
        }
        // A truncated plan can leave a hole in a hull or a wall.
        if (tiles.length > 0 && tiles.length === count) multis[id] = tiles;
      }
    } finally {
      await fd.close();
    }
  } else {
    // .mul fallback (older clients)
    const mulPath = join(srcDir, 'multi.mul');
    const idxPath = join(srcDir, 'multi.idx');
    const [buf, idxBuf] = await Promise.all([readFile(mulPath), readFile(idxPath)]);
    const blockSize = mulBlockSize(idxBuf, buf.length);
    const entryCount = Math.floor(idxBuf.length / 12);
    for (let id = 0; id < entryCount; id++) {
      const pos  = idxBuf.readUInt32LE(id * 12);
      const size = idxBuf.readInt32LE(id * 12 + 4);
      if (pos === 0xFFFFFFFF || size <= 0 || size % blockSize !== 0 || pos + size > buf.length) continue;
      const tiles = [];
      for (let p = pos; p < pos + size; p += blockSize) {
        const tileId = buf.readUInt16LE(p);
        const x      = buf.readInt16LE(p + 2);
        const y      = buf.readInt16LE(p + 4);
        const z      = buf.readInt16LE(p + 6);
        const flags  = buf.readUInt32LE(p + 8);
        tiles.push({ id: tileId, x, y, z, visible: flags !== 0 });
      }
      multis[id] = tiles;
    }
  }

  writeFileSync(join(outDir, 'multi.json'), JSON.stringify({
    count: Object.keys(multis).length, multis,
  }));
  return { count: Object.keys(multis).length };
}
