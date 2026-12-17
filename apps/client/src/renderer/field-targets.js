// Alpha silhouettes follow the current animation frame, rider offset, gear,
// trim and mirroring. Each texture (not each actor) owns one packed bit mask.
// Read just the atlas subrect. Compressed pages have no CPU pixels, so draw
// one isolated sprite to a temporary render texture on first actual hit.
import { Sprite } from 'pixi.js';
import { staticEntry } from '../shared/tiledata.js';

export function alphaMask(rgba, width, height) {
  const bits = new Uint8Array(Math.ceil((width * height) / 8));
  for (let i = 0; i < width * height; i++) {
    if (rgba[i * 4 + 3] >= 16) bits[i >> 3] |= 1 << (i & 7);
  }
  return { bits, width, height };
}

function readMask(tex, renderer, ctx) {
  const f = tex.frame;
  const scale = tex.source.resolution || 1;
  const w = Math.round(f.width * scale),
    h = Math.round(f.height * scale);
  if (!w || !h || w * h > 1024 * 1024 || tex.rotate) return null;
  const src = tex.source.resource;
  if (ctx && src?.width && (src.close || src.tagName || src.getContext)) {
    ctx.canvas.width = w;
    ctx.canvas.height = h;
    ctx.drawImage(src, Math.round(f.x * scale), Math.round(f.y * scale), w, h, 0, 0, w, h);
    return alphaMask(ctx.getImageData(0, 0, w, h).data, w, h);
  }
  if (!renderer?.extract || tex.trim) return null;
  const sprite = new Sprite(tex);
  try {
    const { pixels, width, height } = renderer.extract.pixels({ target: sprite, resolution: 1 });
    return alphaMask(pixels, width, height);
  } finally {
    sprite.destroy();
  }
}

export function pixelHit(sp, x, y, maskFor) {
  if (!sp?.parent || !sp.visible || !sp.renderable || sp.alpha < 0.18 || !sp.texture?.orig || !sp.anchor)
    return false;
  const tex = sp.texture;
  const rect = tex.trim || tex.orig;
  const u = ((x - sp.x) / sp.scale.x + sp.anchor.x * tex.orig.width - (tex.trim?.x || 0)) / rect.width;
  const v = ((y - sp.y) / sp.scale.y + sp.anchor.y * tex.orig.height - (tex.trim?.y || 0)) / rect.height;
  if (!(u >= 0 && u < 1 && v >= 0 && v < 1)) return false;
  const mask = maskFor(tex);
  if (!mask) return true;
  const idx = Math.floor(u * mask.width) + Math.floor(v * mask.height) * mask.width;
  return !!(mask.bits[idx >> 3] & (1 << (idx & 7)));
}

export function selectStack(hits, selected, step) {
  hits.sort((a, b) => b.depth - a.depth || (a.target.dist || 0) - (b.target.dist || 0));
  if (!hits.length) return null;
  const index = Math.max(
    0,
    hits.findIndex((h) => h.key === selected),
  );
  const next = (index + step + hits.length) % hits.length;
  return { ...hits[next], index: next, count: hits.length };
}

export class FieldTargets {
  constructor(scene, world, assets) {
    this.scene = scene;
    this.world = world;
    this.assets = assets;
    // Two weak generations keep frequently picked actors available across
    // a rollover. Never hold an atlas alive just for a pointer hit mask.
    this.masks = new WeakMap();
    this.previous = new WeakMap();
    this.bytes = 0;
    this.maskFor = (tex) => {
      const current = this.masks.get(tex);
      if (current !== undefined) return current;
      let mask = this.previous.get(tex);
      if (mask === undefined) {
        mask = null;
        try {
          this.ctx ??= document.createElement('canvas').getContext('2d', { willReadFrequently: true });
          mask = readMask(tex, this.scene.gc.app.renderer, this.ctx);
        } catch {
          /* A missing/cross-origin image remains selectable by bounds. */
        }
      }
      const bytes = mask?.bits.byteLength || 0;
      if (this.bytes + bytes > 1024 * 1024) {
        this.previous = this.masks;
        this.masks = new WeakMap();
        this.bytes = 0;
      }
      this.bytes += bytes;
      this.masks.set(tex, mask);
      return mask;
    };
  }
  reset() {
    this.cached = null;
    this.lock = null;
    this.hint?.remove();
    this.hint = null;
  }
  tick(now) {
    this.cached = null;
    if (this.lock && now > this.lock.until) this.reset();
  }
  pick(kind, sx, sy, targeting) {
    const hit = this.at(sx, sy, !!targeting);
    return hit?.kind === kind ? hit.target : null;
  }
  cycle(e, targeting) {
    const hit = this.at(e.clientX, e.clientY, !!targeting, Math.sign(e.deltaY));
    if (!hit) return false;
    this.scene._clearDoubleClick?.();
    const hint = (this.hint ??= document.createElement('output'));
    hint.className = 'uo-field-pick';
    hint.style.left = Math.max(4, Math.min(e.clientX + 18, innerWidth - 224)) + 'px';
    hint.style.top = Math.max(4, Math.min(e.clientY + 16, innerHeight - 65)) + 'px';
    hint.textContent = `${hit.index + 1}/${hit.count}  ·  ${hit.name}`;
    if (!hint.isConnected) document.body.append(hint);
    this.lock = { sx: e.clientX, sy: e.clientY, key: hit.key, until: performance.now() + 2400 };
    return true;
  }
  at(sx, sy, targeting, step = 0) {
    const { scene, world, assets } = this;
    if (!world.player || !scene._worldLayer || !scene._isInsideGameViewport(sx, sy)) return null;
    if (this.lock && (Math.abs(sx - this.lock.sx) > 4 || Math.abs(sy - this.lock.sy) > 4)) this.reset();
    const cache = this.cached;
    if (!step && cache?.sx === sx && cache.sy === sy && cache.targeting === targeting) return cache.hit;
    const { x, y } = scene._worldLayer.toLocal({ x: sx, y: sy });
    const hits = [];
    for (const [serial, visual] of scene._mobiles.sprites) {
      const c = visual.container,
        mob = world.mobiles.get(serial);
      if (!mob || !c?.visible || !c.renderable || !c.parent || c.alpha < 0.18) continue;
      const dx = x - c.x,
        dy = y - c.y;
      let hit =
        pixelHit(visual._sprite, dx, dy, this.maskFor) || pixelHit(visual._mountSprite, dx, dy, this.maskFor);
      if (!hit && Math.abs(dx) < 180 && Math.abs(dy) < 260) {
        for (const gear of visual._equipSprites.values())
          if (pixelHit(gear, dx, dy, this.maskFor)) {
            hit = true;
            break;
          }
        if (!visual._sprite && Math.abs(dx) < 16 && dy < 6 && dy > -55) hit = true;
      }
      if (hit)
        hits.push({
          kind: 'mobile',
          key: serial,
          name: mob.name || 'Creature',
          depth: c.zIndex,
          target: { serial, dist: Math.abs(dx) + Math.abs(dy) },
        });
    }
    const label = (id) =>
      staticEntry(assets.tiledata, id)?.name?.replace(/%[^%]*%/g, '') || `Art 0x${id.toString(16)}`;
    for (const [serial, visual] of scene._tiles.items) {
      const sp = visual.sprite;
      if (sp && (!sp.parent || sp.alpha < 0.4)) continue;
      if (!sp && world.items.get(serial)?.multiId != null) continue;
      if (
        !pixelHit(sp, x, y, this.maskFor) &&
        !visual.children?.some((child) => pixelHit(child, x, y, this.maskFor))
      )
        continue;
      const it = world.items.get(serial);
      if (!it || it.parent || it.multiId != null) continue;
      hits.push({
        kind: 'item',
        key: serial,
        name: it.name || label(it.itemId),
        depth: sp?.zIndex || 0,
        target: {
          serial,
          itemId: it.itemId | 0,
          hue: it.hue | 0,
          amount: it.amount | 0,
          movable: !!(it.flags & 32),
          x: it.x | 0,
          y: it.y | 0,
          z: it.z | 0,
          dist: sp ? Math.abs(x - sp.x) + Math.abs(y - sp.y) : 0,
        },
      });
    }
    if (targeting) {
      const tile = scene._worldPicker.pickTile(sx, sy, world.underMountain ? world.player?.z : null);
      if (tile) {
        for (let cy = (tile.y - 4) >> 3; cy <= (tile.y + 12) >> 3; cy++) {
          for (let cx = (tile.x - 4) >> 3; cx <= (tile.x + 12) >> 3; cx++) {
            const chunk = scene._tiles.visuals.get((cy << 16) | (cx & 0xffff));
            if (!chunk) continue;
            for (const sp of chunk._sprites) {
              if (sp._uoKind !== 'static' || sp.alpha < 0.4 || !pixelHit(sp, x, y, this.maskFor)) continue;
              const { _worldX: wx, _worldY: wy, _worldZ: wz } = sp;
              const id = sp._uoTargetArt ?? sp._uoStaticArt;
              hits.push({
                kind: 'static',
                key: `${wx}/${wy}/${wz}/${id}`,
                name: label(id),
                depth: sp.zIndex,
                target: { serial: 0, x: wx, y: wy, z: wz, graphic: id },
              });
            }
          }
        }
      }
    }
    const hit = selectStack(hits, this.lock?.key, step);
    if (this.lock && !step && hit?.key !== this.lock.key) this.reset();
    this.cached = { sx, sy, targeting, hit };
    return hit;
  }
}
