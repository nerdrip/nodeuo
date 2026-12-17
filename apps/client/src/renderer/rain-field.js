import { TILE_W, Z_STEP, worldToScreenX, worldToScreenY } from './iso.js';

const key = (x, y) => (y << 16) | (x & 65535);
const dry = /lava|acid|void|nodraw|fire|water|ice|snow/i;
export function retention(meta) {
  const name = meta?.name || '';
  if (dry.test(name)) return 0;
  if (/sand|dune|desert/i.test(name)) return 0.22;
  if (/grass|forest|moss|leaves|hay/i.test(name)) return 0.44;
  if (/plank|wood|board/i.test(name)) return 0.64;
  if (/clay|mud|soil|dirt/i.test(name)) return 0.88;
  return 1;
}

// Sampling only the renderer's resident roof descriptors avoids a second
// static or multi lookup per particle. Never request map data here.
export class RainField {
  constructor(tiles) {
    this.tiles = tiles;
    this.roofs = new Map();
    this.edges = [];
    this.wet = new Map();
    this.nextScan = 0;
  }
  update(p, map, now, enabled, amount, indoor) {
    this.active = !!p && enabled;
    if (!this.active || map !== this.map) {
      this.map = map;
      this.wet.clear();
      this.roofs.clear();
      this.edges.length = 0;
      this.nextScan = 0;
    }
    if (!this.active) return;
    const z = (this.z = p.z || 0);
    if (
      now < this.nextScan &&
      this.floor === z &&
      this.inside === indoor &&
      Math.abs(p.x - this.x) < 2 &&
      Math.abs(p.y - this.y) < 2 &&
      this.raining === !!amount
    )
      return;
    this.floor = z;
    this.x = p.x;
    this.y = p.y;
    this.inside = indoor;
    this.raining = !!amount;
    this.nextScan = now + 350;
    this.roofs.clear();
    this.edges.length = 0;
    for (const entry of this.tiles?._roofScopeScratch ?? []) {
      if (
        !(entry.isRoof || entry.isCeilingSurface) ||
        entry.z < z + 5 ||
        entry.z > z + 95 ||
        Math.abs(entry.x - p.x) > 48 ||
        Math.abs(entry.y - p.y) > 48
      )
        continue;
      const k = key(entry.x, entry.y);
      if (!this.roofs.has(k) || this.roofs.get(k) > entry.z) this.roofs.set(k, entry.z);
    }
    if (amount) {
      for (const [k, h] of this.roofs) {
        if (this.edges.length >= 42) break;
        const x = k & 65535,
          y = k >>> 16;
        if ((x + y) % 3 !== 0 || Math.abs(x - p.x) > 18 || Math.abs(y - p.y) > 18) continue;
        const dx = !this.roofs.has(k + 1) ? 1 : 0;
        if (dx || !this.roofs.has(k + 65536)) this.edges.push({ x: x + dx, y: y + 1 - dx, h });
      }
    }
    for (const [k, r] of this.wet) if (now - r.at > 80000) this.wet.delete(k);
    // Key by block, not tile. The same 25 writes cover the entire 15-tile
    // reflection radius so distant puddles also dry after the last drop.
    if (amount) {
      const cx = p.x >> 3, cy = p.y >> 3;
      for (let y = Math.max(0, cy - 2); y <= cy + 2; y++)
        for (let x = Math.max(0, cx - 2); x <= cx + 2; x++) {
          const k = key(x, y);
          const old = this.wet.get(k);
          if (old) this.wet.delete(k);
          else if (this.wet.size >= 128) this.wet.delete(this.wet.keys().next().value);
          this.wet.set(k, {
            at: now,
            level: Math.max(amount, old ? old.level * Math.exp((old.at - now) / 19000) : 0),
          });
        }
    }
  }
  covered(x, y, z = this.z) {
    return this.active && this.roofs.get(key(x, y)) > z + 4;
  }
  hidden(sx, sy, cam) {
    if (!this.roofs.size) return false;
    const u = (cam.cx + (sx - cam.viewX - cam.viewW * 0.5) / cam.zoom) / TILE_W;
    const v = (cam.cy + (sy - cam.viewY - cam.viewH * 0.5) / cam.zoom + this.z * Z_STEP) / TILE_W;
    return this.covered(Math.round(v + u), Math.round(v - u));
  }
  damp(x, y, z, surface, now) {
    if (this.covered(x, y, z)) return 0;
    const w = this.wet.get(key(x >> 3, y >> 3));
    if (!w) return 0;
    const hold = retention(surface);
    if (!hold) return 0;
    return hold * w.level * Math.max(0, 1 - (now - w.at) / (hold * 80000));
  }
  drips(g, camera, now, alpha) {
    const c = camera,
      s = c.zoom;
    for (const e of this.edges) {
      const f = (now * 0.0018 + ((e.x * 731 + e.y * 87) % 59) / 59) % 1;
      const x = c.viewX + c.viewW / 2 + (worldToScreenX(e.x, e.y) - c.cx) * s;
      const y = c.viewY + c.viewH / 2 + (worldToScreenY(e.x, e.y, this.z) - c.cy) * s;
      if (
        x < c.viewX + 9 * s ||
        x > c.viewX + c.viewW - 9 * s ||
        y < c.viewY + 8 * s ||
        y > c.viewY + c.viewH - 5 * s
      )
        continue;
      const height = Math.min(60, (e.h - this.z) * Z_STEP * 0.85);
      if (f < 0.7) {
        const top = y - s * height * (1 - (f / 0.7) ** 2);
        if (top > c.viewY + 6 * s)
          g.moveTo(x, top)
            .lineTo(x, top - 5 * s)
            .stroke({ color: 0xb8dcf5, width: s, alpha: alpha * 0.5 });
      } else {
        const r = (f - 0.7) * 22 * s;
        g.ellipse(x, y, r, r * 0.44).stroke({ color: 0xc2e6ef, width: s, alpha: alpha * (1 - f) * 1.6 });
      }
    }
  }
}
