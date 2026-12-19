import { BufferImageSource, Texture } from 'pixi.js';
import { ORIGINALS_FILE } from '../assets/original-art-index.js';
import { landEntry, staticEntry } from '../shared/tiledata.js';
import { FLAG_WET } from '../shared/tiledata-flags.js';
import { acquireSprite } from './sprite-pool.js';
import { depthKey, LAYER_LAND, TILE_HALF_W, worldToScreenX, worldToScreenY } from './iso.js';

const TREE_RADIUS = 28;
const TREE_OFFSET = 2;

// One soft, premultiplied stamp shared across all chunks. No atlas entries,
// per-tree image reads, blur filters or additional render targets.
let stamp;
function rootTexture() {
  if (stamp) return stamp;
  const width = 64, height = 32;
  const pixels = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const u = (x + .5 - width / 2) / (width / 2);
      const v = (y + .5 - height / 2) / (height / 2);
      // The next iso row draws over this one. Feather before the diamond
      // boundary so even the widest oak has no straight cut across its base.
      const edge = TILE_HALF_W - 1 - Math.abs(u * TREE_RADIUS) - Math.abs(v * TREE_RADIUS / 2 + TREE_OFFSET);
      const fade = Math.max(0, Math.min(1, edge / 5));
      const a = Math.round(255 * Math.max(0, 1 - u * u - v * v) ** 2 * fade);
      const i = (y * width + x) * 4;
      pixels.fill(a, i, i + 4);
    }
  }
  stamp = new Texture({ source: new BufferImageSource({
    resource: pixels, width, height, format: 'rgba8unorm', alphaMode: 'premultiplied-alpha',
  }) });
  return stamp;
}

// Only grounded, single-tile plants. A tree can have several foliage
// layers above the same trunk. Neither leaves nor seasonal stumps cast.
export function mountRootShadows(chunk, terrain, data, mounted) {
  let roots;
  for (const t of chunk._tallStatics) {
    if (t.height < 5 || t.isWall || t.isRoof || t.isSurface || t.id !== t.sprite._uoStaticArt) continue;
    const name = staticEntry(data, t.id)?.name ?? '';
    const tree = /\b(?:tree|trunk|palm|cypress|pine)$/i.test(name);
    if (!tree && !/\b(?:sapling|bush|shrub|brambles|fern|cactus)$/i.test(name)) continue;
    const tex = t.sprite.texture;
    if (!ORIGINALS_FILE.test(tex?._uoGfxV2File) || tex.height < 48 || tex.height > 240) continue;
    const { x, y, z } = t;
    const tile = terrain.landAt(x, y);
    const ground = tile && landEntry(data, tile.id);
    if (!ground || ground.flags & FLAG_WET || tile.z !== z ||
        !/grass|forest|leaves|meadow|dirt|sand|snow|soil/i.test(ground.name)) continue;
    // Reuse the chunk's existing 9x9 ground sample, including boundary corners.
    if (terrain.landAt(x + 1, y)?.z !== z || terrain.landAt(x, y + 1)?.z !== z ||
        terrain.landAt(x + 1, y + 1)?.z !== z) continue;
    const key = (y & 7) * 8 + (x & 7);
    if (chunk.floorTiles.has(key)) continue;
    roots ??= new Map();
    if (roots.get(key)?.entry.height >= t.height) continue;
    roots.set(key, { entry: t, tree, pale: /sand|snow/i.test(ground.name) });
  }
  if (!roots) return;
  const contacts = [];
  for (const { entry, tree, pale } of roots.values()) {
    const { sprite, x, y, z } = entry;
    const shade = acquireSprite(rootTexture());
    shade._uoKind = 'root-shadow';
    shade._uoStaticArt = shade._uoTargetArt = null;
    shade.eventMode = 'none';
    shade.anchor.set(.5);
    const radius = tree ? Math.min(TREE_RADIUS, 14 + sprite.texture.width * .09) : Math.min(21, 7 + sprite.texture.width * .18);
    shade.scale.set(radius / 32);
    shade.position.set(worldToScreenX(x, y), worldToScreenY(x, y, z) + (tree ? TREE_OFFSET : 5));
    shade.zIndex = depthKey(x, y, z, LAYER_LAND + 1);
    shade.tint = pale ? 0x302a34 : 0x0b1210;
    shade.visible = false;
    contacts.push({ shade, sprite, opacity: (tree ? .44 : .31) * (pale ? .74 : 1) });
    mounted.push(shade);
  }
  return contacts;
}

// Contact under the roots only. Directional shadows remain in SurfacePass.
export function rootShadowLight(profile, world) {
  if (profile.get('experimental.enableShadows') === false || profile.get('experimental.shadowsStatics') === false) return 0;
  const night = Math.min(1, (world.lightLevel ?? 0) / 24);
  return (1 - night * .45) * (1 - Math.min(.25, world.sun?.opacity ?? 0));
}

export function syncRootShadows(contacts, intensity) {
  for (const { shade, sprite, opacity } of contacts) {
    const alpha = sprite.visible && sprite.renderable ? sprite.alpha * opacity * intensity : 0;
    shade.visible = alpha > .005;
    if (shade.visible) shade.alpha = alpha;
  }
}
