import { GraphicsContext } from 'pixi.js';

// Share the three strokes and their tessellation. Each bolt keeps its own
// position, depth, width variation, flicker phase and lifetime.
const SHAPES = 12;
function path(segments) {
  const x = (Math.random() - .5) * 42;
  const pts = [x, -260];
  for (let i = 1; i < segments; i++) {
    const t = 1 - i / segments;
    pts.push(x * t + (Math.random() - .5) * 24, -260 * t);
  }
  pts.push(0, 0);
  // Pixi consumes the path at stroke(). Reuse the same vertices for
  // the glow, the pale inner bolt and the white core.
  return new GraphicsContext()
    .poly(pts, false).stroke({ width: 6, color: 0x609cff, alpha: .48 })
    .poly(pts, false).stroke({ width: 3, color: 0xc0e0ff })
    .poly(pts, false).stroke({ width: 1, color: 0xffffff });
}

export class LightningBolts {
  low = [];
  high = [];

  update(eff, low, flashes) {
    const g = eff._lightning;
    g.alpha = !flashes || Math.sin(eff.elapsed / 30) > 0 ? 1 : .4;
    if (eff._privateContext && (!flashes || eff.elapsed - eff._lastLightningAt < 45)) return;
    eff._privateContext ??= g.context;
    eff._lastLightningAt = eff.elapsed;
    const bank = low ? this.low : this.high;
    const i = Math.floor(Math.random() * SHAPES);
    g.context = bank[i] ??= path(low ? 5 : 8);
    g.scale.x = (.85 + Math.random() * .3) * (Math.random() < .5 ? 1 : -1);
  }

  // Graphics pool clears its own context on release. Never clear a
  // shared path while another bolt might still be displaying it.
  detach(eff) {
    if (eff._privateContext) {
      eff._lightning.context = eff._privateContext;
      eff._privateContext = null;
    }
  }

  destroy() {
    for (const bank of [this.low, this.high]) {
      for (const context of bank) context?.destroy();
      bank.length = 0;
    }
  }
}
