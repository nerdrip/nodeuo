// Marks belong to the walked surface. A bridge deck and the water below
// share x/y, so neither land ID nor precipitation alone can decide the mark.
import {wearWeather,takePrint} from '../world/garment-weather.js';
import { Graphics } from 'pixi.js';
import { world } from '../world/world.js';
import { assets } from '../assets/asset-manager.js';
import { landEntry, staticEntry } from '../shared/tiledata.js';
import { FLAG_WET, FLAG_SURFACE, FLAG_BRIDGE } from '../shared/tiledata-flags.js';
import { depthKey, LAYER_STATIC, worldToScreenX, worldToScreenY } from './iso.js';

const key = (x, y) => (y << 16) | (x & 65535);
const boots = new Set([0x190, 0x191, 0x25d, 0x25e, 0x29a, 0x29b]);
// Restrict horseshoe marks to equines. Wolves (0xe1), deer and pack
// llamas use different feet even when they share the same walk cycle.
const hooves = new Set([0x74, 0x75, 0x7a, 0x84, 0xc8, 0xcc, 0xe2, 0xe4, 0x123, 0x319]);

export function markKind(surface, weather, puddle = false) {
  const name = surface?.name || '';
  if (!surface || /void|lava|acid|nodraw/i.test(name)) return '';
  if (puddle || surface.flags & FLAG_WET || /water|swamp|bog|marsh/i.test(name)) return 'splash';
  if (weather === 2 || /snow/i.test(name)) return 'snow';
  if (weather === 0 || weather === 1) return 'splash';
  if (/mud|clay/i.test(name)) return 'mud';
  if (/sand|dune|desert/i.test(name)) return 'sand';
  return /dirt|earth|soil|dust|gravel|trail|path/i.test(name) ? 'dust' : '';
}

export function walkedSurface(tiles, x, y, z, data = assets, sampledLand) {
  const chunk = tiles.visuals.get(key(x >> 3, y >> 3));
  if (!chunk?._active) return;
  // Shard-built promenades and GM Land roads are ordinary world items.
  // Resolve their real draw order so they cannot paint over the marks.
  if (tiles.items?.size) {
    for (const it of world.itemsNear(x, y, world.mapId, 0)) {
      const sp = tiles.items.get(it.serial)?.sprite;
      if (!sp?.visible || !sp.parent) continue;
      const meta = staticEntry(data.tiledata, it.itemId);
      if (
        !meta ||
        (!(meta.flags & (FLAG_SURFACE | FLAG_BRIDGE | FLAG_WET)) &&
          !/pav|road|bridg|plank|cobble|floor|flagstone/i.test(meta.name))
      )
        continue;
      const h = (meta.height || 0) * (meta.flags & FLAG_BRIDGE ? 0.5 : 1);
      if (Math.abs(it.z + h - z) <= 2) return { ...meta, depth: sp.zIndex + 0.5 };
    }
  }
  const stack = chunk.floorTiles?.get((y & 7) * 8 + (x & 7));
  let floor,
    gap = 2.1;
  for (const tile of stack ?? []) {
    const d = Math.abs(z - tile.z - (tile.height || 0));
    if (d < gap) {
      floor = tile;
      gap = d;
    }
  }
  if (floor) return staticEntry(data.tiledata, floor.id);
  const land = sampledLand ?? data.landAt?.(x, y);
  if (!land || Math.abs(land.z - z) > 3) return;
  return landEntry(data.tiledata, land.id);
}

function imprint(g, kind, mounted) {
  const ink = kind === 'snow' ? 0x40526c : kind === 'sand' ? 0x75532e : 0x2d1f1b;
  const rim = kind === 'snow' ? 0xf1ffff : 0xffdd9d;
  for (const y of mounted ? [-5, 6] : [0]) {
    const x = y > 0 ? 2 : 0;
    if (mounted) {
      g.arc(x, y, 3.6, -2.35, 2.35).stroke({ color: rim, alpha: 0.64, width: 2 });
      g.arc(x - 1, y, 3.6, -2.35, 2.35).stroke({ color: ink, alpha: 0.83, width: 2 });
    } else {
      g.ellipse(2, 0, 3.2, 2.4).ellipse(-3.2, 0, 1.65, 2).fill({ color: rim, alpha: 0.75 });
      g.ellipse(1.3, 0, 3.1, 2.35).ellipse(-4.2, 0, 1.5, 2).fill({ color: ink, alpha: 0.68 });
    }
  }
}

function kick(g, mark, t) {
  const wet = mark.kind === 'splash',
    strength = mark.mounted ? 1.35 : mark.run ? 1.1 : 0.85;
  const size = strength * (3 + 14 * t);
  if (wet) {
    g.ellipse(0, 0, size, size * 0.54).stroke({ color: 0xc2ecff, alpha: 0.78 * (1 - t), width: 1.2 });
    g.ellipse(0, 0, size * 0.66, size * 0.35).stroke({ color: 0x7bb2cf, alpha: 0.56 * (1 - t), width: 1 });
  } else {
    for (let i = 0; i < 3; i++) {
      const dx = (i - 1) * size * 0.6 - mark.u * t * 9;
      const dy = -t * (6 + i * 4) - mark.v * t * 4;
      g.ellipse(dx, dy, 2 + size * 0.7, 1 + size * 0.45).fill({ color: 0xd9b481, alpha: 0.18 * (1 - t) });
    }
  }
  for (let i = 0; i < (mark.mounted ? 9 : 6); i++) {
    const a = i * 2.4 + mark.sign;
    const dx = Math.cos(a) * size - mark.u * t * 6;
    const dy = Math.sin(a) * size * 0.45 - (8 + 4 * (i % 3)) * strength * 4 * t * (1 - t) - mark.v * t * 5;
    g.ellipse(dx, dy, 0.75 + (i % 2) * 0.38, wet ? 1.55 : 1).fill({
      color: wet ? 0xdcf8ff : 0xe2bf78,
      alpha: 0.92 * (1 - t),
    });
  }
}

export class FieldTracks {
  constructor(tiles, mobiles) {
    this.tiles = tiles;
    this.mobiles = mobiles;
    this.pool = [];
    this.marks = [];
    this.walkers = new Map();
  }
  track(mob, pass, weather, now) {
    if (!mob || mob.hidden || mob.isDead || mob.isFlying || mob._outOfRangeNoColor) return;
    const { serial, x, y, z, body } = mob;
    const mounted = mob.isMounted || hooves.has(body);
    if (!mounted && !boots.has(body)) return;
    const coat=wearWeather(mob,now,weather===0||weather===1?1:0,weather===2?1:0,
      pass.field?.covered(x,y,z)||mob===world.player&&world.playerIndoors);
    let foot = this.walkers.get(serial);
    if (!foot) {
      this.walkers.set(serial, { x, y, z, at: now, sign: 1 });
      return;
    }
    foot.at = now;
    const dx = x - foot.x,
      dy = y - foot.y;
    if (!dx && !dy) return;
    // The logical destination changes at the very start of interpolation.
    // Wait until weight moves off the trailing foot before lifting particles.
    if (mob.offsetEndAt > now && now < mob.offsetStartAt + (mob.offsetEndAt - mob.offsetStartAt) * 0.43)
      return;
    const ox = foot.x,
      oy = foot.y,
      oz = foot.z;
    Object.assign(foot, { x, y, z });
    if (Math.max(Math.abs(dx), Math.abs(dy)) !== 1 || Math.abs(z - oz) > 6) return;
    const surface = walkedSurface(this.tiles, ox, oy, oz);
    const puddle = pass.surfaces.get(key(ox, oy));
    const field=pass.field;
    const outside=!field?.covered(ox,oy,oz);
    const residual=surface&&field?.damp(ox,oy,oz,surface,now)>.14;
    const kind = markKind(surface, outside?weather:0xff, outside&&puddle&&Math.abs(puddle.z-oz)<3);
    const wetBoot=surface&&!outside?takePrint(coat):0;
    const wetStep=wetBoot>0||outside&&residual&&kind!=='splash'&&kind!=='snow';
    foot.sign *= -1;
    if (!kind && !wetStep) return;
    const len = Math.hypot(dx - dy, dx + dy),
      u = (dx - dy) / len,
      v = (dx + dy) / len;
    const cx = worldToScreenX(ox, oy) - v * foot.sign * 3,
      cy = worldToScreenY(ox, oy, oz) + u * foot.sign * 2;
    const depth = surface.depth ?? depthKey(ox, oy, oz, LAYER_STATIC) + 1.4;
    const add = (print, life) => {
      if (this.marks.length === this.limit) this.release(this.marks.shift());
      const g = this.pool.pop() ?? this.tiles.parent.addChild(new Graphics());
      g.clear();
      g.eventMode = 'none';
      g.position.set(cx, cy);
      g.zIndex = depth;
      g.rotation = print ? Math.atan2(v, u) : 0;
      g.alpha = 1;
      g.visible = true;
      if (print) imprint(g, kind, mounted);
      this.marks.push({
        serial,
        g,
        born: now,
        life,
        wetBoot,
        kind,
        u,
        v,
        sign: foot.sign,
        mounted,
        run: mob.moveRunning,
        print,
      });
    };
    if (wetStep || (kind !== 'splash' && kind !== 'dust')) add(true, wetStep?2100:kind === 'snow'?7200:4050);
    if (kind === 'splash' || (!wetStep && (kind === 'dust' || (kind === 'sand' && (mounted || mob.moveRunning)))))
      add(false, kind === 'splash' ? 510 : 760);
  }
  tick(p, pass, weather, now) {
    this.limit = pass.tier.id === 'cinematic' ? 48 : 25;
    while (this.marks.length > this.limit) this.release(this.marks.shift());
    this.track(p, pass, weather, now);
    let remaining = this.limit >> 1;
    for (const [serial, vis] of this.mobiles.sprites) {
      if (serial === p.serial || !vis.container.visible) continue;
      const mob = world.mobiles.get(serial);
      if (!mob || Math.max(Math.abs(mob.x - p.x), Math.abs(mob.y - p.y)) > pass.tier.radius) continue;
      this.track(mob, pass, weather, now);
      if (!--remaining) break;
    }
    for (const [id, foot] of this.walkers) if (foot.at !== now) this.walkers.delete(id);
    let count = 0;
    for (const m of this.marks) {
      const t = (now - m.born) / m.life;
      if (t >= 1 || !this.walkers.has(m.serial)) {
        this.release(m);
        continue;
      }
      this.marks[count++] = m;
      if (m.print) m.g.alpha = (m.wetBoot ? .69*m.wetBoot : .9) * (1 - t * t);
      else kick(m.g.clear(), m, t);
    }
    this.marks.length = count;
  }
  release(m) {
    m.g.visible = false;
    this.pool.push(m.g);
  }
  clear() {
    this.walkers.clear();
    for (const m of this.marks) this.release(m);
    this.marks.length = 0;
  }
  destroy() {
    this.clear();
    for (const g of this.pool) g.destroy();
    this.pool.length = 0;
  }
}
