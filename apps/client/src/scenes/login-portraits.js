import { assets } from '../assets/asset-manager.js';
import { usesGfxV2 } from '../assets/gfxv2.js';
import { bodyForRace } from '../shared/bodies.js';
import { LAYER_BEARD, LAYER_HAIR, LAYER_PANTS, LAYER_SHIRT } from '../shared/layers.js';
import { rosterPortrait } from './roster-portrait.js';

const races = ['Human', 'Elf', 'Gargoyle'];

// Originals dresses all six bodies from the same starter wardrobe. Keep
// the classic gargoyle preview and its clothing controls in sync as well.
export function showsCreationPants(race) {
  return race !== 2 || usesGfxV2(assets.graphicsVersion);
}

export function creationPortrait(c) {
  return {
    body: bodyForRace(races[c.race], c.sex === 1),
    hue: c.skinHue,
    source: races[c.race],
    equipment: [
      { itemId: c.sex === 1 ? 0x1518 : 0x1517, layer: LAYER_SHIRT, hue: c.shirtHue },
      { itemId: showsCreationPants(c.race) ? 0x1539 : 0, layer: LAYER_PANTS, hue: c.pantsHue },
      { itemId: c.hairId, layer: LAYER_HAIR, hue: c.hairHue },
      { itemId: c.beardId, layer: LAYER_BEARD, hue: c.beardHue },
    ].filter(({ itemId }) => itemId),
  };
}

// A single viewport survives form edits. Reuse its catalogue and preserve
// the player's viewing angle without carrying live canvases across panels.
export class LoginPortrait {
  constructor(target, scene) {
    this.target = target;
    this.scene = scene;
    this.revision = 0;
    this.angle = -0.29;
    this.close = false;
    this.model = !!scene._portrait3D;
    target.innerHTML = `
      <div class="uo-preview-frame">
        <div class="uo-preview-halo"></div><div class="uo-preview-ground"></div>
        <div class="uo-portrait-bar" role="group" aria-label="Portrait style">
          <button type="button" data-portrait="classic" title="Paperdoll artwork">2D</button>
          <button type="button" data-portrait="model" title="Illustrated model">3D</button>
        </div>
      </div>
      <div class="uo-preview-caption"><strong></strong><small></small></div>
      <div class="uo-portrait-nav" hidden>
        <button type="button" data-portrait="left" aria-label="Turn left">‹</button>
        <button type="button" data-portrait="zoom">Face</button>
        <button type="button" data-portrait="right" aria-label="Turn right">›</button>
      </div>
      <span class="uo-portrait-note" role="status"></span>`;
    this.frame = target.querySelector('.uo-preview-frame');
    this.note = target.querySelector('.uo-portrait-note');
    const buttons = target.querySelectorAll('button[data-portrait]');
    this.buttons = Object.fromEntries([...buttons].map((button) => [button.dataset.portrait, button]));
    const b = this.buttons;
    b.classic.onclick = () => this.select(false);
    b.model.onclick = () => this.select(true);
    b.zoom.onclick = () => {
      this.close = !this.close;
      this.turn(0);
      this.style();
    };
    b.left.onclick = () => this.turn(-Math.PI / 6);
    b.right.onclick = () => this.turn(Math.PI / 6);
  }

  select(model) {
    this.scene._portrait3D = this.model = model;
    return this.update(this.appearance);
  }

  turn(delta) {
    this.angle = (this.angle + delta) % (2 * Math.PI);
    this.view?.update(this.angle, this.close);
  }

  style() {
    this.buttons.model.setAttribute('aria-pressed', String(this.model));
    this.buttons.classic.setAttribute('aria-pressed', String(!this.model));
    this.buttons.zoom.textContent = this.close ? 'Full body' : 'Face';
    this.target.classList.toggle('has-model', !!this.view);
    this.target.classList.toggle('has-crop', !!this.view && this.close);
    this.target.querySelector('.uo-portrait-nav').hidden = !this.view;
  }

  mount(canvas) {
    const old = this.frame.querySelector('canvas');
    canvas.className = 'uo-preview-canvas';
    canvas.setAttribute('aria-label', this.view ? 'Illustrated 3D portrait' : 'Live character preview');
    if (this.view) {
      canvas.title = 'Drag to turn';
      let x;
      canvas.onpointerdown = (e) => {
        if (e.button || !e.isPrimary) return;
        canvas.setPointerCapture(e.pointerId);
        x = e.clientX;
      };
      canvas.onpointermove = (e) => {
        if (!canvas.hasPointerCapture(e.pointerId)) return;
        this.turn((e.clientX - x) * 0.018);
        x = e.clientX;
      };
    } else if (!usesGfxV2(assets.graphicsVersion)) canvas.style.imageRendering = 'pixelated';
    if (old) old.replaceWith(canvas);
    else this.frame.append(canvas);
    this.style();
  }

  async update(appearance, name) {
    this.appearance = appearance;
    const revision = ++this.revision;
    const valid = () => this.revision === revision && this.target.isConnected;
    if (name != null) this.target.querySelector('strong').textContent = name || 'Adventurer';
    this.target.querySelector('small').textContent = appearance.source;
    this.note.textContent = '';
    this.frame.setAttribute('aria-busy', 'true');
    this.style();
    try {
      await assets.initCharacterCreation();
      if (!valid()) return;
      if (this.model) {
        try {
          const { illustratedSession } = await import('../ui/illustrated-portrait.js');
          if (!valid()) return;
          this.models ??= illustratedSession();
          this.view = this.models.render('hero', appearance, { angle: this.angle, close: this.close });
          this.mount(this.view.canvas);
          return;
        } catch {
          if (!valid()) return;
          this.note.textContent = '3D unavailable. Showing 2D.';
          this.scene._portrait3D = this.model = false;
        }
      }
      this.disposeModels();
      const { renderPaperdollPortrait } = await import('../ui/npc-paperdoll-portrait.js');
      if (!valid()) return;
      const canvas = await renderPaperdollPortrait(this.scene.gc.app.renderer, appearance, valid);
      if (!valid()) return;
      if (!canvas) throw Error('Missing paperdoll art');
      this.mount(canvas);
    } catch {
      if (!valid()) return;
      this.frame.querySelector('canvas')?.remove();
      this.note.textContent = 'Preview unavailable';
    } finally {
      if (valid()) {
        this.style();
        this.frame.setAttribute('aria-busy', 'false');
      }
    }
  }

  disposeModels() {
    this.models?.dispose();
    this.models = this.view = null;
  }

  dispose() {
    this.revision++;
    this.disposeModels();
  }
}

export function rosterPortraitControls(scene) {
  const panel = scene._panel;
  const open = panel.querySelector('#cs-portrait');
  const dialog = panel.querySelector('#cs-inspect');
  const status = panel.querySelector('#cs-msg');
  const close = () => {
    if (scene._panel !== panel || dialog.open) return;
    scene._portrait?.dispose();
    scene._portrait = null;
    dialog.querySelector('.uo-character-preview').replaceChildren();
  };
  panel.querySelector('#cs-portrait-close').onclick = () => dialog.close();
  dialog.onclose = close;
  open.onclick = () => {
    const slot = scene._chosenSlot;
    if (slot == null) return;
    const data = rosterPortrait(scene, slot);
    if (!data) {
      status.textContent = 'Enter the world once on this device to save a portrait.';
      return;
    }
    const target = dialog.querySelector('.uo-character-preview');
    dialog.showModal();
    scene._portrait = new LoginPortrait(target, scene);
    void scene._portrait.update(data, scene._characters[slot].name.trim());
  };
  return (selected) => {
    status.textContent = '';
    open.disabled = !selected;
  };
}
