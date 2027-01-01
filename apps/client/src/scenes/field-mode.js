import { world } from '../world/world.js';
import { camera } from '../renderer/camera.js';
import { assets } from '../assets/asset-manager.js';
import { targetManager } from '../managers/target-manager.js';
import { dragDrop } from '../managers/drag-drop.js';
import { profile } from '../managers/profile-manager.js';
import { nameOverheadManager } from '../managers/name-overhead-manager.js';
import { worldTextManager } from '../managers/world-text-manager.js';
import { FieldTargets } from '../renderer/field-targets.js';
import { FieldLabels, LensZoom } from '../renderer/field-layout.js';
import { FieldLight } from '../renderer/field-light.js';
import { FieldSpells } from '../renderer/field-spells.js';
import { FieldKit } from '../ui/field-kit.js';
import { FieldWindows } from '../ui/field-windows.js';
import { installFieldStyle } from '../ui/field-style.js';

export class FieldMode {
  constructor(scene) {
    this.scene = scene;
    this.camera = camera;
    this.targets = new FieldTargets(scene, world, assets);
    this.labels = new FieldLabels();
    this.lens = new LensZoom(camera);
    this.lights = new FieldLight();
    this.magic = new FieldSpells(this, world);
    this.kit = new FieldKit(this);
    this.windows = new FieldWindows(this);
    this.hidden = new Set();
    this.photo = false;
    this.reduced = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)');
    this.sync();
    this.bindEvents(scene);
  }
  bindEvents(scene) {
    scene._sub('ui:field-controls', () => this.show());
    scene._sub('ui:field-notes', () => this.showNotes());
    scene._sub('ui:wayfinder', () => this.showWayfinder());
    for (const event of ['profile:bound', 'net:close']) scene._sub(event, () => {
      this.wayfinder?.destroy();
      this.wayfinder = null;
      this.notes?.destroy();
      this.notes = null;
    });
    scene._sub('ui:field-photo', () => this.photoMode());
    scene._sub('profile:changed', ({ path } = {}) => {
      if (path?.startsWith('video.')) this.sync();
    });
    for (const topic of ['profile:reset', 'profile:bound']) scene._sub(topic, () => this.sync());
    for (const topic of ['player:map', 'player:teleported', 'net:close']) {
      scene._sub(topic, () => {
        this.kit.queue.cancel();
        this.targets.reset();
        if (this.notes) this.notes.trip.interrupted = true;
        this.wayfinder?.interrupt();
        scene._terrainAtmosphere?.tracks?.clear();
        scene._terrainAtmosphere?.veil?.clear();
        this.endPhoto();
      });
    }
    for (const topic of ['gump:opened', 'gump:disposed'])
      scene._sub(topic, () => {
        this.chromeDirty = true;
      });
    for (const topic of [
      'gump:open',
      'target:cursor',
      'target:multi',
      'shop:buy',
      'shop:sell',
      'trade:event',
    ]) {
      scene._sub(topic, () => this.endPhoto());
    }
  }
  sync() {
    this.windows.sync();
    this.enhanced = profile.get('video.enhanced2D') === true;
    // Keep the mobile and tile origin on one pixel grid with either asset
    // set, including when the optional field overlays are disabled.
    this.camera.pixelMotion = true;
    this.lens.setPixelMode(this.enhanced && profile.get('video.fieldZoom') === 'pixel');
    this.scene.gc.setPixelRendering?.(this.lens.pixel && !this.suspended);
    this.textMode = profile.get('video.fieldText');
    this.magicMode = profile.get('video.fieldMagic');
    const mode = profile.get('video.fieldHud');
    this.hud = mode === 'minimal' || mode === 'travel' ? mode : 'default';
    if (!this.enhanced) this.targets.reset();
    this.chromeDirty = true;
  }
  get animate() {
    return this.enhanced && !this.reduced?.matches && !profile.get('ui.reducedMotion');
  }
  get smoothZoom() {
    return (this.enhanced || profile.get('video.fieldZoom') === 'smooth')
      && !this.reduced?.matches && !profile.get('ui.reducedMotion');
  }
  zoom(direction) {
    this.lens.step(direction, this.smoothZoom, performance.now());
  }
  cycle(event) {
    if (!this.enhanced || this.photo || (targetManager.cursorType === 2 && targetManager.active))
      return false;
    installFieldStyle();
    return this.targets.cycle(event, targetManager.active);
  }
  pick(kind, x, y) {
    return this.targets.pick(kind, x, y, targetManager.active);
  }
  async fit(options) {
    const scene = this.scene;
    const blocked = () =>
      scene._field !== this ||
      this.photo ||
      scene.viewOverlay ||
      scene.opaqueView?.isConnected ||
      targetManager.active ||
      dragDrop.held ||
      this.kit.queue.active;
    if (blocked()) return;
    try {
      const { openFittingRoom } = await import('../ui/fitting-room.js');
      if (blocked()) return;
      scene.releaseWorldInput();
      this.kit.close();
      this.notes?.close();
      this.wayfinder?.close();
      this.closeFit = openFittingRoom(this.kit.queue, () => {
        this.closeFit = null;
      }, options);
    } catch (error) {
      console.warn('[Wardrobe]', error);
      this.show();
      this.kit.message('Could not open the fitting room. Use Pack instead.');
    }
  }
  show() {
    if (!this.scene.viewOverlay && !this.photo && !this.scene.opaqueView?.isConnected) {
      this.scene._releaseHeldMovement();
      this.notes?.close();
      this.wayfinder?.close();
      this.kit.toggle();
    }
  }
  async showWayfinder() {
    const scene = this.scene;
    const player = world.player;
    const blocked = () => scene._field !== this || !player || world.player !== player || this.photo ||
      scene.viewOverlay || scene.opaqueView?.isConnected || !!this.closeFit;
    if (blocked() || this.loadingWayfinder || this.loadingNotes) return;
    if (this.wayfinder?.panel) return this.wayfinder.close();
    this.loadingWayfinder = true;
    try {
      const { Wayfinder } = await import('../ui/wayfinder.js');
      if (blocked()) return;
      scene.releaseWorldInput();
      this.kit.close();
      this.notes?.close();
      this.wayfinder ??= new Wayfinder(this);
      this.wayfinder.open();
    } catch (error) {
      console.warn('[Wayfinder]', error);
    } finally {
      this.loadingWayfinder = false;
    }
  }
  async showNotes(stock, route) {
    const scene = this.scene;
    const blocked = () => scene._field !== this || !world.player || this.photo ||
      scene.viewOverlay || scene.opaqueView?.isConnected || !!this.closeFit;
    if (blocked() || this.loadingNotes || this.loadingWayfinder) return;
    if (this.notes?.panel) return this.notes.close();
    this.loadingNotes = true;
    try {
      const { FieldNotes } = await import('../ui/field-notes.js');
      if (blocked()) return;
      scene.releaseWorldInput();
      this.kit.close();
      this.wayfinder?.close();
      this.notes ??= new FieldNotes(this);
      this.notes.open();
      if (stock) this.notes.track(stock);
      if (route) this.notes.navigate(route.name, route.points);
    } catch (error) {
      console.warn('[Field notes]', error);
    } finally {
      this.loadingNotes = false;
    }
  }
  key(e) {
    if (this.photo) {
      if (e.key === 'Escape') this.endPhoto();
      else if (e.key === 'Enter') this.save();
      else if (e.key === '+' || e.key === '=') this.zoom(1);
      else if (e.key === '-') this.zoom(-1);
      else return true;
    } else if (e.altKey && e.shiftKey && e.code === 'Digit2' && !e.ctrlKey && !e.metaKey) {
      if (!e.repeat) this.show();
    } else if (e.altKey && e.shiftKey && e.code === 'KeyN' && !e.ctrlKey && !e.metaKey) {
      if (!e.repeat) this.showNotes();
    } else if (e.altKey && e.shiftKey && e.code === 'KeyY' && !e.ctrlKey && !e.metaKey) {
      if (!e.repeat) this.showWayfinder();
    } else if (e.key === 'Escape' && this.wayfinder?.panel) {
      this.wayfinder.close();
    } else if (e.key === 'Escape' && this.notes?.panel) {
      this.notes.close();
    } else if (e.key === 'Escape' && this.kit.panel) this.kit.close();
    else return false;
    e.preventDefault();
    return true;
  }
  chrome(suspended = false) {
    for (const node of this.hidden) if (!node.destroyed) node.visible = true;
    this.hidden.clear();
    const scene = this.scene;
    const hide = (node) => {
      if (node?.visible) {
        this.hidden.add(node);
        node.visible = false;
      }
    };
    document.body.classList.toggle('uo-field-quiet', !suspended && this.hud === 'minimal');
    if (!suspended && this.hud !== 'default') {
      for (const g of scene._ui.gumps) {
        if (
          g._toggleKey === 'buffs' ||
          g._toggleKey === 'actionbar' ||
          (this.hud === 'minimal' && g._toggleKey === 'topbar')
        )
          hide(g.node);
      }
    }
    if (this.photo) {
      for (const node of [
        scene.gc.ui,
        scene._frame,
        scene._resizeHandle,
        scene._zoomInBtn,
        scene._zoomOutBtn,
        scene._healthLines?.container,
      ])
        hide(node);
    }
    scene._ui?._invalidatePickCache?.();
    this.chromeDirty = false;
  }
  photoMode() {
    const scene = this.scene;
    if (this.photo) return this.endPhoto();
    if (scene.viewOverlay || scene.opaqueView?.isConnected || !world.player) return;
    if (targetManager.active || dragDrop.held || this.kit.queue.active) {
      this.kit.message('Finish targeting, dragging or changing gear first.');
      return;
    }
    scene.releaseWorldInput();
    this.kit.close();
    this.notes?.close();
    this.wayfinder?.close();
    this.targets.reset();
    installFieldStyle();
    this.photo = true;
    this.chrome();
    const root = (this.photoPanel = document.createElement('div'));
    root.className = 'uo-field-photo';
    root.dataset.uoOverlay = '';
    root.innerHTML =
      '<nav aria-label="Photo controls"><button type="button">−</button><button type="button">+</button><button type="button">Save PNG · Enter</button><button type="button">Return · Esc</button><output></output></nav>';
    const [out, into, save, back] = root.querySelectorAll('button');
    out.onclick = () => this.zoom(-1);
    into.onclick = () => this.zoom(1);
    save.onclick = () => this.save();
    back.onclick = () => this.endPhoto();
    root.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') e.stopPropagation();
    });
    root.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        this.zoom(-Math.sign(e.deltaY));
      },
      { passive: false },
    );
    document.body.classList.add('uo-field-shooting');
    document.body.append(root);
  }
  save() {
    if (!this.photo || this.saving) return;
    this.saving = true;
    const panel = this.photoPanel;
    const result = panel.querySelector('output');
    const app = this.scene.gc.app;
    // Render immediately before reading the canvas. With WebGL the default
    // drawing buffer is discarded after compositing. Coordinates are CSS px.
    try {
      const scale = app.renderer.resolution || 1;
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(camera.viewW * scale);
      canvas.height = Math.round(camera.viewH * scale);
      app.renderer.render({ container: app.stage });
      canvas
        .getContext('2d')
        .drawImage(
          app.canvas,
          Math.round(camera.viewX * scale),
          Math.round(camera.viewY * scale),
          canvas.width,
          canvas.height,
          0,
          0,
          canvas.width,
          canvas.height,
        );
      canvas.toBlob((blob) => {
        this.saving = false;
        if (!panel.isConnected) return;
        if (!blob) {
          result.textContent = 'Capture unavailable';
          return;
        }
        const anchor = document.createElement('a');
        anchor.download = 'Britannia-' + new Date().toISOString().replaceAll(':', '-') + '.png';
        anchor.href = URL.createObjectURL(blob);
        anchor.click();
        setTimeout(() => URL.revokeObjectURL(anchor.href), 1500);
        result.textContent = 'PNG ready';
      }, 'image/png');
    } catch {
      this.saving = false;
      result.textContent = 'Capture unavailable';
    }
  }
  endPhoto() {
    if (!this.photo) return;
    this.photo = false;
    this.photoPanel?.remove();
    this.photoPanel = null;
    document.body.classList.remove('uo-field-shooting');
    this.chrome();
  }
  before(now) {
    this.labels.restore();
    this.targets.tick(now);
    if (this.lens.target != null) this.lens.tick(now, this.smoothZoom);
    if (this.halos) {
      for (const node of this.halos) if (!node.destroyed) node.renderable = true;
      this.halos.length = 0;
    }
  }
  after(now) {
    const scene = this.scene;
    const suspended = !!(scene.viewOverlay || scene.opaqueView?.isConnected);
    if (suspended !== this.suspended) {
      this.suspended = suspended;
      this.scene.gc.setPixelRendering?.(this.lens.pixel && !suspended);
      this.chromeDirty = true;
      if (suspended) {
        this.kit.close();
        this.endPhoto();
        this.targets.reset();
      }
    }
    if (this.chromeDirty) this.chrome(suspended);
    this.windows.tick(suspended || this.photo);
    this.magic.update(now);
    if (this.enhanced || this.activeLights) {
      this.activeLights = this.enhanced && !suspended;
      this.lights.update(scene, world, assets, now, this.activeLights);
    }
    if (!suspended && (this.enhanced || this.photo)) {
      this.labels.layout(
        scene,
        camera,
        world.player.serial,
        this.targets.lock?.key ?? targetManager.lastTarget?.serial,
        this.photo,
        nameOverheadManager._labels,
        worldTextManager._entries,
        this.textMode,
      );
    }
    if (this.photo) {
      this.halos ??= [];
      for (const v of scene._mobiles.sprites.values()) {
        for (const node of [v._aura, v._combatHalo])
          if (node?.renderable) {
            node.renderable = false;
            this.halos.push(node);
          }
      }
    }
    this.kit.update(now, suspended || this.photo, targetManager.active);
    this.notes?.update(now, suspended || this.photo || !!this.closeFit, targetManager.active || !!this.wayfinder?.panel);
    this.wayfinder?.update(now, suspended || this.photo || !!this.closeFit, targetManager.active);
  }
  destroy() {
    this.closeFit?.();
    this.endPhoto();
    this.before(performance.now());
    this.lens.tick(performance.now(), false);
    this.camera.pixelMotion = false;
    this.scene.gc.setPixelRendering?.(false);
    this.targets.reset();
    this.lights.destroy();
    this.magic.destroy();
    this.kit.destroy();
    this.notes?.destroy();
    this.wayfinder?.destroy();
    this.chrome(true);
  }
}
