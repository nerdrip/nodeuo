import { assets } from '../assets/asset-manager.js';

// A volley often has one animation clock but many distinct sprites. Keep
// exact times so an older missile cannot advance a newly fired one.
export class EffectFrames {
  clocks = new Map();
  textures = new Map();
  loads = new Map();

  constructor(apply) {
    this.apply = apply;
  }

  update(eff) {
    const base = eff.info.graphic;
    let clock = this.clocks.get(base);
    if (!clock || clock.time !== eff.elapsed) {
      const graphic = assets.currentAnimatedGraphic(base, eff.elapsed);
      if (!clock) this.clocks.set(base, clock = {});
      clock.time = eff.elapsed;
      clock.graphic = graphic;
    }
    const graphic = clock.graphic;
    if (eff._load?.graphic === graphic) return;
    this.detach(eff);
    if (eff._renderedGraphic === graphic) return;
    let load = this.loads.get(graphic);
    if (!load) {
      let texture = this.textures.get(graphic);
      if (!texture || texture.destroyed) {
        texture = assets.staticTextureSync(graphic);
        if (texture) this.textures.set(graphic, texture);
      }
      if (texture) {
        this.apply(eff, graphic, texture);
        return;
      }
      // One completion per cold frame, including the first frame. A
      // recycled effect always detaches before changing its owner.
      load = { graphic, waiting: new Set() };
      this.loads.set(graphic, load);
      assets.staticTexture(graphic).then(
        tex => this.complete(load, tex),
        () => this.complete(load, null),
      );
    }
    load.waiting.add(eff);
    eff._load = load;
  }

  complete(load, texture) {
    if (this.loads.get(load.graphic) !== load) return;
    this.loads.delete(load.graphic);
    for (const eff of load.waiting) {
      eff._load = null;
      this.apply(eff, load.graphic, texture);
    }
    load.waiting.clear();
  }

  detach(eff) {
    if (eff._load) {
      eff._load.waiting.delete(eff);
      eff._load = null;
    }
  }

  endFrame() {
    this.clocks.clear();
    this.textures.clear();
  }

  destroy() {
    this.endFrame();
    this.loads.clear();
  }
}
