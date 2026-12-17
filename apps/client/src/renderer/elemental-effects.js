import { MeshSimple, Texture } from 'pixi.js';
import { profile } from '../managers/profile-manager.js';
import { lightPoints } from './light-points.js';
import { releaseTexture, retainTexture } from './sprite-pool.js';
import { SLICES, triangleStripIndices } from './surface-projection.js';
import { depthKey, LAYER_STATIC } from './iso.js';

// An art ID alone is ambiguous. For example, shards use the same graphic
// for poison, fireballs and hail. Do not relight unknown color variants.
export function elementOf(graphic, hue = 0) {
  hue &= 0xffff;
  if ((graphic === 0x36cb && hue === 0x47) || (graphic === 0x36d4 && hue === 0x80)) return 'ice';
  if (graphic===0x376a && hue===0x4fe) return 'renewal';
  if (graphic===0x375a && hue===0x44) return 'blood';
  if (hue) return null;
  if (graphic === 0x3728) return 'warp';
  if ([0x36d4, 0x36bd, 0x36e4, 0x3709].includes(graphic)) return 'fire';
  return null;
}

export function ripple(pos, uv, sp, cx, cy, t) {
  const x = sp.x - sp.width * sp.anchor.x,
    y = sp.y - sp.height * sp.anchor.y;
  // Only sample the part inside the teleport aperture. No viewport
  // readback, offscreen render target, shader or full-scene filter.
  const top = Math.max(y, cy - 59),
    bottom = Math.min(y + sp.height, cy + 59);
  if (top >= bottom || x > cx + 43 || x + sp.width < cx - 43) return false;
  const power = Math.sin(t * Math.PI);
  for (let i = 0; i <= SLICES; i++) {
    const j = i * 4,
      row = top + ((bottom - top) * i) / SLICES;
    const dy = (row - cy) / 59,
      limit = 43 * Math.sqrt(Math.max(0, 1 - dy * dy));
    const a = Math.max(x, cx - limit),
      b = Math.max(a, Math.min(x + sp.width, cx + limit));
    const shift = Math.sin(dy * 9 - t * 17) * power * limit * 0.19;
    pos[j] = a + shift;
    pos[j + 2] = b + shift;
    pos[j + 1] = pos[j + 3] = row;
    uv[j] = (Math.min(x + sp.width, a) - x) / sp.width;
    uv[j + 2] = (Math.min(x + sp.width, b) - x) / sp.width;
    uv[j + 1] = uv[j + 3] = (row - y) / sp.height;
  }
  return true;
}

function refraction(parent) {
  const mesh = new MeshSimple({
    texture: Texture.EMPTY,
    vertices: new Float32Array(4 * (SLICES + 1)),
    uvs: new Float32Array(4 * (SLICES + 1)),
    indices: triangleStripIndices(SLICES),
  });
  mesh.autoUpdate = false;
  mesh.onRender = null;
  mesh.eventMode = 'none';
  mesh.tint = 0x9fe5ff;
  return parent.addChild(mesh);
}

function bind(mesh, texture) {
  if (mesh.texture === texture) return;
  const old = mesh.texture;
  mesh.texture = texture;
  retainTexture(texture);
  releaseTexture(old);
}

export class ElementalEffects {
  constructor(parent, tiles) {
    this.parent = parent;
    this.tiles = tiles;
    this.pool = [];
  }
  free(eff) {
    if (eff._ember) lightPoints.remove(eff._ember);
    eff._ember = null;
    eff._lightPos = null;
    const mesh = eff._refraction;
    if (mesh) {
      mesh.visible = false;
      bind(mesh, Texture.EMPTY);
      this.pool.push(mesh);
      eff._refraction = null;
    }
  }
  destroy() {
    for (const mesh of this.pool) mesh.destroy();
    this.pool.length = 0;
  }
  tint(eff, g, kind, x, y, z, rich) {
    const t = eff.elapsed / eff.lifetime,
      fade = Math.min(1, t * 8, (1 - t) * 5);
    const sp = eff.sprite;
    g.clear();
    g.alpha = fade;
    if (kind === 'fire' || profile.get('video.enhanced2D') === true) {
      // Supplying x/y rebuilds the light's spatial index. Leave a stationary
      // flame indexed throughout the steady portion of its lifetime.
      const radius = kind === 'fire' ? 1.75 + 2.6 * fade : 0.65 + 2.85 * fade;
      const color = kind === 'ice' ? 0x7bcfff : kind === 'warp' ? 0x5cf1c8
        : kind === 'renewal' ? 0x9fe5b2 : kind === 'blood' ? 0xd2495a : 0xff9f3c;
      const prev = eff._lightPos;
      if (!eff._ember) {
        eff._lightPos = { x, y, z, radius };
        eff._ember = lightPoints.add({ x, y, z, radius, color, screenOffsetY: -9 });
      } else if (prev.x !== x || prev.y !== y || prev.z !== z) {
        Object.assign(prev, { x, y, z, radius });
        lightPoints.update(eff._ember, prev);
      } else if (prev.radius !== radius) {
        prev.radius = radius;
        lightPoints.update(eff._ember, { radius });
      }
    } else if (eff._ember) {
      lightPoints.remove(eff._ember);
      eff._ember = eff._lightPos = null;
    }
    if (kind === 'renewal' || kind === 'blood') {
      if(profile.get('video.enhanced2D')!==true)return;
      const color=kind==='renewal'?0xbdffdf:0xff6171;
      for(let j=0;j<(rich?7:4);j++){
        const a=t*3+j*2.39;
        const f=(t+j*.36)%1;
        const x=Math.cos(a)*(19-9*f);
        const y=-48*f+Math.sin(a)*7;
        g.ellipse(x,y,1,3).fill({color,alpha:Math.sin(f*Math.PI)*.82});
      }
    } else if (kind === 'fire') {
      for (let i = 0; i < (rich ? 9 : 4); i++) {
        const f = (t * 2 + i * 0.71) % 1,
          ox = Math.cos(i * 13 + t * 3) * (7 + 9 * f);
        g.circle(ox, -8 - f * (13 + i * 3), 0.65 + 1.6 * (1 - f)).fill({
          color: i % 2 ? 0xffd697 : 0xff7c32,
          alpha: 1 - f,
        });
      }
    } else if (kind === 'ice') {
      g.zIndex = depthKey(Math.round(x), Math.round(y), Math.round(z), LAYER_STATIC) + 0.65;
      const r = 30 * Math.min(1, t * 3.1);
      g.ellipse(0, 0, r, r * 0.49).fill({ color: 0x5bc9ff, alpha: 0.28 });
      for (let i = 0; i < 6; i++) {
        const a = (i * Math.PI) / 3 + 0.26,
          u = r * Math.cos(a),
          v = r * Math.sin(a);
        g.moveTo(0, 0)
          .lineTo(u, v * 0.49)
          .stroke({ color: 0xd9ffff, width: 1.6, alpha: 0.88 });
        for (const side of [-1, 1]) {
          g.moveTo(0.54 * u, 0.26 * v)
            .lineTo(u * 0.76 - side * v * 0.19, 0.37 * v + side * u * 0.095)
            .stroke({ color: 0xb8edff, width: 1.18, alpha: 0.95 });
        }
        if (rich) g.circle(0.85 * u, 0.41 * v, 1.9).fill({ color: 0xf0ffff, alpha: 0.85 });
      }
    } else {
      for (let j = 0; j < 3; j++) {
        const f = (t + j / 3) % 1;
        g.ellipse(0, -54 * f, 23 + 10 * Math.sin(f * 3), 8 + 3 * f).stroke({
          color: 0x72fbe6,
          width: 1.8,
          alpha: 1 - f,
        });
      }
      if (!rich) return;
      const mesh = eff._refraction ?? (eff._refraction = this.pool.pop() ?? refraction(this.parent));
      const pos = mesh.geometry.getBuffer('aPosition'),
        uv = mesh.geometry.getBuffer('aUV');
      // Lens an adjacent visible prop if present. In open terrain the
      // portal itself is refracted. Never displace a hidden actor or roof.
      let source = sp;
      const chunk = this.tiles?.visuals.get(((y >> 3) << 16) | (x >> 3));
      if (chunk?._active) {
        for (const item of chunk._tallStatics) {
          const s = item.sprite;
          if (
            !s?.visible ||
            !s.anchor ||
            s.destroyed ||
            item.isRoof ||
            s.alpha < 0.95 ||
            s.scale.x < 0 ||
            Math.abs(item.x - x) > 1 ||
            Math.abs(item.y - y) > 1 ||
            Math.abs(item.z - z) > 8 ||
            !s.texture?.width ||
            !s.texture?.height ||
            s.texture.destroyed ||
            !s.parent
          )
            continue;
          if (ripple(pos.data, uv.data, s, sp.x, sp.y - 20, t)) {
            source = s;
            break;
          }
        }
      }
      if (source === sp) ripple(pos.data, uv.data, sp, sp.x, sp.y - 20, t);
      mesh.visible = true;
      mesh.zIndex = source.zIndex + 0.06;
      mesh.alpha = 0.61 * fade;
      bind(mesh, source.texture);
      pos.update();
      uv.update();
    }
  }
}
