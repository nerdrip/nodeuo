import { Graphics } from 'pixi.js';
import { bus } from '../core/event-bus.js';
import { assets } from '../assets/asset-manager.js';
import { staticEntry } from '../shared/tiledata.js';
import { profile } from '../managers/profile-manager.js';
import { flashAllowed } from './atmosphere-settings.js';

const palette = {
  steel: [0xffefd0, 0xffbb60],
  wood: [0xe9bc79, 0xb87a45],
  hide: [0xddb287, 0x936245],
  cloth: [0xcdc0a9, 0x857766],
  flesh: [0xdb8962, 0x933c31],
  cold: [0xe8ffff, 0x88cff8],
  energy: [0xdfd1ff, 0xa46df8],
  poison: [0xdaf495, 0x87bf50],
  fire: [0xffdd85, 0xf36022],
};
export function impactMaterial(name = '') {
  if (/wood|staff|buckler of oak|log|board/i.test(name)) return 'wood';
  if (/shield|plate|chain|ringmail|metal|iron|bronze|steel|helm/i.test(name)) return 'steel';
  if (/leather|studded|hide|bone/i.test(name)) return 'hide';
  if (/cloth|robe|shirt|tunic|dress/i.test(name)) return 'cloth';
  return null;
}
export function impactLabel(info, enhanced) {
  const value = '-' + info.amount;
  if (!enhanced) return value;
  const tags = [];
  if (info.critical) tags.push('Crit');
  if (info.resisted) tags.push('Resist');
  if (info.bleed) tags.push('Bleed');
  if (info.damageType === 'poison') tags.push('Poison');
  return tags.length ? tags.join(' · ') + ' ' + value : value;
}
function material(m, parry, type) {
  if (Object.hasOwn(palette, type)) return type;
  for (const layer of parry ? [2] : [13, 19, 17, 5]) {
    const id = m.equipment?.get(layer)?.itemId;
    if (!id) continue;
    const kind = impactMaterial(staticEntry(assets.tiledata, id)?.name);
    if (kind) return kind;
  }
  return parry ? 'steel' : 'flesh';
}

// Event-local sparks, not hit detection. Only an authoritative defensive
// animation can produce the parry arc. Nothing survives a teleport or logout.
export class CombatImpacts {
  constructor(parent, mobiles, w, events = bus) {
    this.parent = parent;
    this.mobiles = mobiles;
    this.world = w;
    this.pool = [];
    this.rows = [];
    this.limit = 0;
    this.off = [
      events.on('damage:apply', (e) => {
        if (e?.amount > 0) this.add(e, false);
      }),
      events.on('anim:custom', (e) => {
        if (e?.action === 'block' || e?.action === 'parry') this.add(e, true);
      }),
      events.on('player:teleported', () => this.clear()),
      events.on('facet:changed', () => this.clear()),
    ];
  }
  add(e, parry) {
    if (!this.limit) return;
    const m = this.world.mobiles.get(e.serial);
    if (!m || m.hidden || m.visible === false || m.flags & 0x80) return;
    const outer = material(m, parry, e.damageType);
    if (this.rows.length >= this.limit) this.rows.shift();
    this.rows.push({ m, parry, strong: e.critical === true, outer, start: performance.now() });
  }
  tick(now, tier, enabled) {
    this.limit =
      enabled && tier.id !== 'classic' && flashAllowed() && profile.get('graphics.effectsQuality') !== 'low'
        ? tier.id === 'cinematic'
          ? 10
          : 4
        : 0;
    if (!this.limit) {
      if (this.rows.length) this.clear();
      return;
    }
    if (this.rows.length > this.limit) this.rows.splice(0, this.rows.length - this.limit);
    let used = 0;
    for (const ev of this.rows) {
      const { m, parry, strong, outer, start } = ev;
      const t = Math.max(0, now - start) / (parry ? 350 : 270);
      const sprite = this.mobiles.sprites.get(m.serial)?.container;
      if (
        t >= 1 ||
        !sprite?.visible ||
        sprite.destroyed ||
        sprite.parent !== this.parent ||
        !sprite.alpha ||
        this.world.mobiles.get(m.serial) !== m ||
        m.hidden ||
        m.flags & 0x80 ||
        m.visible === false ||
        m.ghost
      )
        continue;
      const g = (this.pool[used] ??= this.parent.addChild(new Graphics()));
      this.rows[used++] = ev;
      g.eventMode = 'none';
      g.visible = true;
      g.zIndex = sprite.zIndex + 0.12;
      g.position.set(sprite.x + (parry ? 6 : 0), sprite.y - (m.body < 200 ? 18 : 32));
      g.clear();
      const colors = palette[outer],
        glint = outer === 'steel' || strong,
        power = strong ? 1.32 : 1;
      const n = parry || glint ? 8 : 4;
      if (parry)
        g.arc(-5, 0, 13 + t * 6, -1.23, 1.05).stroke({ color: 0xbfeafc, alpha: (1 - t) * 0.87, width: 2 });
      for (let j = 0; j < n; j++) {
        const a = j * 2.39996 + (m.serial % 7),
          dx = Math.cos(a),
          dy = Math.sin(a);
        const speed = (glint ? 25 : 15) * power * (0.65 + (j % 3) * 0.19);
        const d = 2 + speed * t,
          len = (glint ? 6 : 3) * (1 - t);
        const x = dx * d,
          y = dy * d * 0.7 + t * t * 15 - 8 * t;
        g.moveTo(x, y)
          .lineTo(x - dx * len, y - dy * len)
          .stroke({ color: colors[j % 2], alpha: 0.9 * (1 - t), width: j % 2 ? 1.3 : 2 });
      }
    }
    this.rows.length = used;
    for (let i = used; i < this.pool.length; i++) this.pool[i].visible = false;
  }
  clear() {
    this.rows.length = 0;
    for (const g of this.pool) g.visible = false;
  }
  destroy() {
    for (const off of this.off) off();
    this.clear();
    for (const g of this.pool) g.destroy();
    this.pool.length = 0;
  }
}
