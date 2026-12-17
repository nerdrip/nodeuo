import {birds,embers} from './tide-atmosphere.js';
import { Graphics } from 'pixi.js';
import { world } from '../world/world.js';
import { assets } from '../assets/asset-manager.js';
import { landEntry } from '../shared/tiledata.js';
import { profile } from '../managers/profile-manager.js';
import { spriteLeaseValid } from './sprite-pool.js';
import { depthKey, LAYER_STATIC, worldToScreenX, worldToScreenY } from './iso.js';

const key = (x, y) => (y << 16) | (x & 0xffff);

export function biomeWeather(sample, weather, level, sun) {
  const damp = weather === 0 || weather === 1 || weather === 3;
  if (sample.kind === 'sand' && !damp && weather !== 2) return 'dust';
  if ((sample.basin || sample.kind === 'marsh') && (damp || level >= 7)) return 'mist';
  if (sample.canopy && sun && level < 8 && !damp && weather !== 2) return 'rays';
  return '';
}

export function inBasin(x, y, z, land) {
  // Opposite high banks, rather than a single cliff or deep cave.
  for (const [u, v] of [
    [4, 0],
    [0, 4],
  ]) {
    const a = land(x + u, y + v),
      b = land(x - u, y - v);
    if (a && b && a.z >= z + 3 && b.z >= z + 3) return true;
  }
  return false;
}

export function bend(t) {
  return Math.sin(Math.min(1, t * 3.2) * Math.PI * 0.5) * Math.max(0, 1 - t) ** 2 * 2;
}

export class Habitat {
  constructor(tiles, mobiles) {
    this.tiles = tiles;
    this.mobiles = mobiles;
    this.pool = [];
    this.feet = new Map();
    this.leaves = new Map();
    this.steps = [];
    this.hearths=[];
    this.flues=[];
    this.sites = [];
    this.swings = new Map();
  }
  clear() {
    this.feet.clear();
    this.flight=null;this.hearths.length=this.flues.length=0;
    this.leaves.clear();
    this.restore();
    this.steps.length = this.sites.length = 0;
    this.sample = null;
    for (const g of this.pool) g.visible = false;
  }
  hideForCapture(hide) {
    for (const g of this.pool) hide(g);
  }
  restore() {
    for (const [sp, state] of this.swings) {
      if (spriteLeaseValid(sp, state.lease)) sp.rotation = state.base;
    }
    this.swings.clear();
  }
  destroy() {
    this.clear();
    for (const g of this.pool) g.destroy();
    this.pool.length = 0;
  }
  stamp({ x, y, z }, under = false) {
    const i = this.used++;
    const g = this.pool[i] ?? (this.pool[i] = this.tiles.parent.addChild(new Graphics()));
    g.eventMode = 'none';
    g.zIndex = depthKey(x, y, z, LAYER_STATIC) + (under ? -0.2 : 0.6);
    g.position.set(worldToScreenX(x, y), worldToScreenY(x, y, z));
    g.visible = true;
    return g.clear();
  }
  scan(p, samples, pass, now) {
    this.sample = pass.nextScan;
    this.nextSites = now + 800;
    this.hearths.length=this.flues.length=0;
    this.sites.length = 0;
    this.leaves.clear();
    const r = pass.tier.radius;
    for (let cy = (p.y - r) >> 3; cy <= (p.y + r) >> 3; cy++)
      for (let cx = (p.x - r) >> 3; cx <= (p.x + r) >> 3; cx++) {
        const chunk = this.tiles.visuals.get(key(cx, cy));
        if (!chunk?._active) continue;
        if(profile.get('video.enhanced2D') && profile.get('video.fieldWeather')==='full'){
          for(const sp of chunk._sprites??[]){
            if(sp._uoKind!=='static')continue;
            const id=sp._uoStaticArt;
            const flue = id===0x8d1 || id===0x8d2 || (id>=0x8d5&&id<=0x8d9) || id===0x8dc || id===0x8dd;
            if(!flue && (!(id===0xde3||id===0xde4||id>=0x961&&id<=0x96c)||Math.abs(sp._worldZ-p.z)>6))continue;
            const x=sp._worldX,y=sp._worldY,z=sp._worldZ;
            if(Math.max(Math.abs(x-p.x),Math.abs(y-p.y))>r)continue;
            const slot={x,y,z,sp,lease:sp._uoPoolGeneration};
            if(!flue){
              if(this.hearths.length<5)this.hearths.push(slot);
              continue;
            }
            const other=this.flues.findIndex(f=>Math.abs(f.x-x)<=1 && Math.abs(f.y-y)<=1);
            if(other<0 && this.flues.length<4)this.flues.push(slot);
            if(other>=0 && this.flues[other].z<z)this.flues[other]=slot;
          }
        }
        for (const leaf of chunk._foliage ?? []) {
          const sp = leaf.sprite;
          if (
            !sp?.visible ||
            Math.abs(leaf.z - p.z) > 7 ||
            Math.abs(leaf.x - p.x) > r ||
            Math.abs(leaf.y - p.y) > r
          )
            continue;
          this.leaves.set(key(leaf.x, leaf.y), { ...leaf, lease: sp._uoPoolGeneration });
        }
      }
    const land = (x, y) => assets.landAt(x, y);
    for (const sample of samples) {
      if (sample.kind === 'water' || Math.abs(sample.z - p.z) > 10) continue;
      const { x, y, z } = sample;
      this.sites.push({ ...sample, basin: inBasin(x, y, z, land) });
    }
    for (const leaf of this.leaves.values()) {
      if (leaf.sprite.height < 42) continue;
      const { x, y, z } = leaf;
      this.sites.push({
        x,
        y,
        z,
        phase: ((x * 13 + y * 71) & 255) / 256,
        canopy: leaf,
        d: (x - p.x) ** 2 + (y - p.y) ** 2,
      });
    }
    this.sites.sort((a, b) => a.d - b.d);
  }
  passBy(mob, cap, now) {
    const { serial, x, y, z } = mob;
    let foot = this.feet.get(serial);
    if (!foot) {
      foot = { x, y, z };
      this.feet.set(serial, foot);
    }
    foot.at = now;
    const dx = x - foot.x,
      dy = y - foot.y;
    if (!dx && !dy) return;
    const oz = foot.z;
    foot.x = x;
    foot.y = y;
    foot.z = z;
    if (Math.max(Math.abs(dx), Math.abs(dy)) !== 1 || Math.abs(z - oz) > 6) return;
    const land = assets.landAt(x, y);
    const grass =
      land &&
      Math.abs(land.z - z) <= 3 &&
      ((land.id >= 3 && land.id <= 6) ||
        /grass|forest|leaves|meadow/i.test(landEntry(assets.tiledata, land.id)?.name));
    let leaf;
    for (let i = -1; i <= 1 && !leaf; i++)
      for (let j = -1; j <= 1 && !leaf; j++) {
        const t = this.leaves.get(key(x + i, y + j));
        if (t && Math.abs(t.z - z) <= 4 && t.sprite.visible && spriteLeaseValid(t.sprite, t.lease)) leaf = t;
      }
    if (!leaf && !grass) return;
    if(leaf?.sprite.height>55&&mob===world.player&&!world.playerIndoors&&!(now<this.nextFlight)&&((x^y)&3)===0){
      this.flight={x,y,z,sign:dx-dy>0?1:-1,until:now+1800};this.nextFlight=now+7500;
    }
    if (this.steps.length >= cap) this.steps.shift();
    this.steps.push({ x, y, z, serial, born: now, leaf, grass, sign: Math.sign(dx - dy) || 1 });
  }
  tick(p, tier, samples, pass, now, weather) {
    this.used = 0;
    this.restore();
    if (this.sample !== pass.nextScan || now >= this.nextSites) this.scan(p, samples, pass, now);
    const cinematic = tier.id === 'cinematic',
      cap = cinematic ? 18 : 8;
    let seen = 0;
    const track = (m) => {
      if (
        !m ||
        m.isDead ||
        m.isFlying ||
        m.hidden ||
        Math.abs(m.x - p.x) > tier.radius ||
        Math.abs(m.y - p.y) > tier.radius
      )
        return;
      seen++;
      this.passBy(m, cap, now);
    };
    if (!profile.get('ui.hideVegetation')) {
      track(p);
      for (const [id, m] of this.mobiles.sprites) {
        if (seen >= cap * 2) break;
        if (id !== p.serial && m.container.visible) track(world.mobiles.get(id));
      }
    }
    for (const [id, foot] of this.feet) if (foot.at !== now) this.feet.delete(id);
    while (this.steps.length && (now - this.steps[0].born > 1100 || this.steps.length > cap))
      this.steps.shift();
    for (const s of this.steps) {
      if (!this.feet.has(s.serial)) continue;
      const t = (now - s.born) / 1100,
        strength = bend(t) * s.sign,
        fade = Math.sin(Math.PI * t);
      if (s.grass) {
        const g = this.stamp(s);
        for (let i = -3; i <= 3; i++) {
          const y = Math.sin(i * 17 + s.x) * 3,
            x = i * 3;
          g.poly(
            [x - 1.6, y, x, y, x + i * 0.9 + 9 * strength, y - 7 - Math.cos(s.y + i * 6) * 3],
            true,
          ).fill({ color: i % 2 ? 0xaac66a : 0x51752c, alpha: 0.86 * fade });
        }
      }
      const leaf = s.leaf;
      if (!leaf || !leaf.sprite.visible || !spriteLeaseValid(leaf.sprite, leaf.lease)) continue;
      const sp = leaf.sprite;
      if (!this.swings.has(sp)) this.swings.set(sp, { lease: leaf.lease, base: sp.rotation });
      sp.rotation = this.swings.get(sp).base + Math.cos(11 * t) * strength * 0.03;
      const g = this.stamp(leaf);
      for (let i = 0; i < 3; i++) {
        const x = s.sign * t * 20 + 11 * Math.sin(i * 3 + t * 8);
        const y = -Math.min(49, sp.height * 0.54) * (1 - t * t) + 5 * Math.cos(t * 7 + i);
        g.ellipse(x, y, 2.1, 1.05).fill({ color: i === 1 ? 0xd7b450 : 0xa8c54c, alpha: fade * 0.95 });
      }
    }
    if(profile.get('video.enhanced2D')&&profile.get('video.fieldWeather')==='full'){
      birds(this,p,now);
      if(profile.get('graphics.noFlicker')!==true)embers(this,now);
      if(!world.playerIndoors && profile.get('graphics.weatherFx')!==false){
        const storm=weather===0||weather===1;
        const drift=(storm?28:12)*tier.wind;
        for(const f of this.flues){
          if(!f.sp.visible || !f.sp.parent || f.sp.alpha<.85 || !spriteLeaseValid(f.sp,f.lease))continue;
          const g=this.stamp(f);
          g.zIndex=f.sp.zIndex+.5;
          const h=Math.max(42,f.sp.height-24);
          for(let j=0;j<7;j++){
            const t=(now*.00037+j/7+f.x*.121)%1;
            const x=t*t*drift+Math.sin(now*.0016+5*t+f.y)*t*6;
            const y=-h-t*(storm?34:54);
            const size=2+t*9;
            g.ellipse(x,y,size,size*.8).fill({color:0xc0b8ae,alpha:(1-t)*.18});
          }
        }
      }
    }
    const density = profile.get('graphics.weatherDensity') ?? 1;
    const limit =
      profile.get('graphics.weatherFx') === false
        ? 0
        : Math.round((cinematic ? 13 : 6) * Math.min(1, density));
    let patches = 0;
    for (const site of this.sites) {
      if (patches >= limit) break;
      const kind = biomeWeather(site, weather, world.lightLevel, world.sun);
      if (
        !kind ||
        (site.canopy &&
          (!site.canopy.sprite.visible || !spriteLeaseValid(site.canopy.sprite, site.canopy.lease)))
      )
        continue;
      patches++;
      const g = this.stamp(site, true),
        t = now * 0.00062 + site.phase * 23;
      if (kind === 'rays') {
        const skew = (world.sun.skew || 0.3) * 74;
        for (let i = 0; i < 3; i++) {
          const x = 22 + 9 * i + 6 * Math.sin(t + i),
            w = i === 2 ? 11 : 5;
          g.poly([x + skew, -108, x + skew + w * 0.32, -108, x + w, -7, x, -7], true).fill({
            color: 0xffe6a1,
            alpha: 0.045 + 0.025 * Math.cos(t + i),
          });
          g.circle(x + skew * 0.42, -49 + 15 * Math.cos(i * 13 + t), 1).fill({
            color: 0xfff0b3,
            alpha: 0.45,
          });
        }
      } else if (kind === 'dust') {
        const gust = (t * 0.36) % 1,
          x = gust * 86 - 43,
          a = Math.sin(Math.PI * gust);
        g.ellipse(x, -8, 32, 8).fill({ color: 0xffdc90, alpha: 0.075 * a });
        for (let i = 0; i < 7; i++) {
          const u = x + 18 * Math.sin(i * 3 + t),
            v = -12 + 9 * Math.cos(i * 4 + t);
          g.moveTo(u, v)
            .lineTo(u + 3, v - 0.5)
            .stroke({ color: 0xffda8b, alpha: 0.64 * a, width: 1 });
        }
      } else {
        for (let i = 0; i < 4; i++)
          g.ellipse(32 * Math.sin(t * 0.61 + i * 0.51), -7 + 3 * Math.cos(t + i), 48 + 6 * i, 8 + 2 * i).fill(
            { color: 0xc2dedf, alpha: 0.032 },
          );
      }
    }
    for (let i = this.used; i < this.pool.length; i++) this.pool[i].visible = false;
  }
}
