// The extracted UO target hand owns the hotspot for every 0x6C/0x99
// prompt. This overlay only supplies instructions and building previews.
import { bus } from '../core/event-bus.js';
import { CursorType, targetManager } from './target-manager.js';
import { systemCursor } from './system-cursor.js';
import { assets } from '../assets/asset-manager.js';
import { cursorArt, cursorPngPage } from './cursor-art.js';

const DOM_ID = 'uo-target-cursor';

const FLAG_NEUTRAL = 0;
const FLAG_HARMFUL = 1;
const FLAG_BENEFICIAL = 2;

const FLAG_COLOR = {
  [FLAG_NEUTRAL]:    '#fff0c0',
  [FLAG_HARMFUL]:    '#ff5555',
  [FLAG_BENEFICIAL]: '#80ff80',
};
const FLAG_LABEL = {
  [FLAG_NEUTRAL]:    'Target',
  [FLAG_HARMFUL]:    'Hostile target',
  [FLAG_BENEFICIAL]: 'Friendly target',
};
const TYPE_HINT = {
  [CursorType.Object]:   'click an object',
  [CursorType.Position]: 'click a tile',
  [CursorType.Multi]:    'click a ground tile to place',
};

class TargetCursor {
  constructor() {
    this._installed = false;
    /** @type {HTMLDivElement | null} */
    this._el = null;
    /** @type {HTMLDivElement | null} */
    this._caption = null;
    /** Bound mouse-move handler for removeEventListener on uninstall. */
    this._onMove = null;
    /** Bound contextmenu handler — RMB cancels the prompt. */
    this._onCtx = null;
  }

  install() {
    if (this._installed) return;
    this._installed = true;

    this._el = document.createElement('div');
    this._el.id = DOM_ID;
    this._el.style.cssText = `
      position:fixed; z-index:99998; pointer-events:none;
      transform:translate(-50%, -50%); display:none;
      width:36px; height:36px; outline:none;
    `;
    this._caption = document.createElement('div');
    this._caption.style.cssText = `
      position:absolute; top:42px; left:50%; transform:translateX(-50%);
      white-space:nowrap; font:600 12px/1.3 "Segoe UI Variable Text","Segoe UI",Inter,system-ui,sans-serif; letter-spacing:0.2px;
      padding:3px 8px; border-radius:3px; outline:none;
      background:rgba(12,16,24,0.88); border:1px solid #6e5520;
      text-shadow:0 1px 2px #000;
    `;
    this._el.appendChild(this._caption);

    document.body.appendChild(this._el);

    this._unsubs = [
      bus.on('target:active', (info) => this._show(info)),
      bus.on('target:cleared', () => { this._hide(); this._clearPreview(); }),
      bus.on('target:preview', ({ itemId, hue }) => this._setPreview(itemId, hue)),
    ];

    // Follow the mouse — `pointerEvents:none` keeps clicks falling
    // through to the underlying gump / world.
    this._onMove = (e) => {
      this._lastX = e.clientX;
      this._lastY = e.clientY;
      if (!this._el || this._el.style.display === 'none') return;
      this._el.style.left = e.clientX + 'px';
      this._el.style.top  = e.clientY + 'px';
    };
    window.addEventListener('mousemove', this._onMove);

    // Right-click cancels — CUO's classic RMB binding for target prompts.
    // Only intercept when we're actually in target mode; otherwise the
    // browser's context menu (or any local handler) wins. We capture in
    // the bubble phase so the page's own RMB handlers run AFTER us only
    // when we don't consume the event.
    this._onCtx = (e) => {
      if (!targetManager.active) return;
      e.preventDefault();
      e.stopPropagation();
      targetManager.cancel();
    };
    window.addEventListener('contextmenu', this._onCtx, { capture: true });
  }

  /** Tear down — useful for tests or hot-reload. */
  uninstall() {
    if (!this._installed) return;
    this._installed = false;
    if (this._onMove) window.removeEventListener('mousemove', this._onMove);
    if (this._onCtx)  window.removeEventListener('contextmenu', this._onCtx, { capture: true });
    this._onMove = null;
    this._onCtx = null;
    if (this._el) { this._el.remove(); this._el = null; }
    this._caption = null;
    this._clearPreview();
    this._hide();
    for (const unsubscribe of this._unsubs) unsubscribe();
  }

  /** Audit #40 deferred (client P3 #15) — tint the cursor sprite red
   *  when the origin tile under it would reject a multi placement.
   *  multi-ghost publishes `multi:placement-valid` per frame; we
   *  re-style the caption color so the user sees red at a glance. */
  setPlacementValid(valid) {
    if (!this._el || !this._caption) return;
    if (targetManager.cursorType !== CursorType.Multi) return;
    this._caption.style.color = valid ? '#80ff80' : '#ff5555';
  }

  _show({ cursorType = CursorType.Object, flag = FLAG_NEUTRAL } = {}) {
    if (!this._el) return;
    const color = FLAG_COLOR[flag] ?? FLAG_COLOR[FLAG_NEUTRAL];
    const label = FLAG_LABEL[flag] ?? 'Target';
    const hint  = TYPE_HINT[cursorType] ?? '';
    this._caption.style.color = color;
    this._caption.textContent = hint
      ? `${label} — ${hint} (Esc / RMB to cancel)`
      : `${label} (Esc / RMB to cancel)`;
    this._el.style.display = '';
    if (Number.isFinite(this._lastX) && Number.isFinite(this._lastY)) {
      this._el.style.left = `${this._lastX}px`;
      this._el.style.top = `${this._lastY}px`;
    }
    systemCursor.setOverride(flag === FLAG_HARMFUL ? 'target-harmful'
      : flag === FLAG_BENEFICIAL ? 'target-beneficial' : 'target-neutral');
  }

  _hide() {
    if (this._el) this._el.style.display = 'none';
    systemCursor.setOverride(null);
  }

  /** Set / clear the build-preview sprite. */
  async _setPreview(itemId, hue) {
    this._clearPreview();
    const token = this._previewToken;
    if (!itemId) return;
    try {
      const art = cursorArt(await assets.staticTexture?.(itemId));
      if (!art || token !== this._previewToken) return;
      const { drawable, frame, density, page } = art;
      const img = drawable ?? await cursorPngPage(page);
      if (token !== this._previewToken) return;
      // Render the texture into a small canvas so the DOM cursor can
      // display it as <img>. Pixi RenderTexture extract is heavier
      // than we need for a one-shot still; use the underlying
      // HTMLImageElement / canvas the atlas page provides.
      const canvas = document.createElement('canvas');
      const w = Math.min(64, frame.width);
      const h = Math.min(96, frame.height);
      canvas.width = w; canvas.height = h;
      const ctx = canvas.getContext('2d');
      ctx.imageSmoothingEnabled = density > 1;
      if (img && img.width > 0) {
        ctx.drawImage(img,
          frame.x * density, frame.y * density, frame.width * density, frame.height * density,
          0, 0, w, h,
        );
      } else {
        // Atlas not loaded yet — fall back to a labeled outline so the
        // user still sees SOMETHING.
        ctx.strokeStyle = '#ffd070';
        ctx.strokeRect(2, 2, w - 4, h - 4);
        ctx.fillStyle = '#ffd070'; ctx.font = '10px Consolas';
        ctx.fillText(`0x${itemId.toString(16)}`, 4, 14);
      }
      this._previewEl = document.createElement('div');
      this._previewEl.id = 'uo-build-preview';
      this._previewEl.style.cssText = `
        position:fixed; pointer-events:none; z-index:99997;
        transform:translate(-50%, -90%); opacity:0.65;
        filter:drop-shadow(0 0 6px rgba(0,0,0,0.7));
      `;
      this._previewEl.appendChild(canvas);
      document.body.appendChild(this._previewEl);
      this._previewMove = (e) => {
        if (!this._previewEl) return;
        this._previewEl.style.left = e.clientX + 'px';
        this._previewEl.style.top  = e.clientY + 'px';
      };
      window.addEventListener('mousemove', this._previewMove);
      void hue;     // hue tinting deferred — atlas pre-tints at extract time
    } catch { /* asset module not ready / atlas miss; ignore */ }
  }

  _clearPreview() {
    this._previewToken = (this._previewToken || 0) + 1;
    if (this._previewMove) {
      window.removeEventListener('mousemove', this._previewMove);
      this._previewMove = null;
    }
    if (this._previewEl) {
      this._previewEl.remove();
      this._previewEl = null;
    }
  }

}

export const targetCursor = new TargetCursor();
