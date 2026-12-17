// DragCursor — paints the currently-held item under the mouse cursor.
// Mirrors CUO `GameCursor.ItemHold` rendering. When the player lifts
// an item via `dragDrop.tryLift`, this DOM-level overlay starts
// following the mouse and shows the item's static art (so the user
// has a clear "you're carrying X" affordance). When `held` clears
// (drop confirmed or 0x27 reject), the overlay hides.
//
// Implementation note: we render via a fixed-position DOM <div> with
// a <canvas> for the icon. That's simpler than threading a Pixi
// sprite through the various scenes' world / ui containers and it
// renders ON TOP of every gump regardless of which Pixi Application
// owns it.

import { bus } from '../core/event-bus.js';
import { assets } from '../assets/asset-manager.js';
import { displayItemIdForAmount } from '../shared/stack-graphics.js';
import { cursorArt, cursorPngPage } from './cursor-art.js';

const DOM_ID = 'uo-drag-cursor';

class DragCursor {
  constructor() {
    /** @type {HTMLDivElement | null} */
    this._el = null;
    /** @type {HTMLCanvasElement | null} */
    this._canvas = null;
    this._ctx = null;
    this._installed = false;
    /** Last `held` snapshot so we don't re-paint every mousemove. */
    this._currentSerial = 0;
    this._paintToken = 0;
    this._lastX = Math.round(window.innerWidth / 2);
    this._lastY = Math.round(window.innerHeight / 2);
  }

  install() {
    if (this._installed) return;
    this._installed = true;
    this._el = document.createElement('div');
    this._el.id = DOM_ID;
    this._el.style.cssText = `
      position:fixed; z-index:99999; pointer-events:none;
      transform:translate(-50%, -50%); display:none;
      filter: drop-shadow(0 0 4px rgba(255,224,128,0.6));
    `;
    this._canvas = document.createElement('canvas');
    this._canvas.width = 64; this._canvas.height = 64;
    this._ctx = this._canvas.getContext('2d');
    this._el.appendChild(this._canvas);
    document.body.appendChild(this._el);

    bus.on('drag:lifted',    (it) => this._show(it));
    bus.on('drag:dropped',   () => this._hide());
    bus.on('drag:equipped',  () => this._hide());
    bus.on('drag:rejected',  () => this._hide());

    // Follow the mouse — `pointerEvents:none` keeps clicks falling
    // through to the underlying gump / world.
    window.addEventListener('pointermove', (e) => {
      this._lastX = e.clientX; this._lastY = e.clientY;
      if (!this._el || this._el.style.display === 'none') return;
      this._position();
    }, { capture: true, passive: true });
  }

  _position() {
    if (!this._el) return;
    // Slight lower-right offset keeps the pointer hotspot visible while the
    // held art itself remains centred on the intended drop point.
    this._el.style.left = `${this._lastX + 8}px`;
    this._el.style.top  = `${this._lastY + 8}px`;
  }

  /** @param {{serial:number,itemId:number,hue:number,amount:number}} item */
  async _show(item) {
    if (!this._el) return;
    if (this._currentSerial === item.serial) {
      this._el.style.display = '';
      return;
    }
    this._currentSerial = item.serial;
    const token = ++this._paintToken;
    this._el.style.display = '';
    this._position();
    this._ctx?.clearRect?.(0, 0, this._canvas.width, this._canvas.height);
    let art;
    try {
      art = cursorArt(await assets.staticTexture(displayItemIdForAmount(item.itemId, item.amount)));
    } catch { /* Let a subsequent lift retry a missing page. */ }
    if (token !== this._paintToken || this._currentSerial !== item.serial) return;
    if (art?.drawable && this._paint(art.drawable, art.frame, art.density)) return;
    const png = await cursorPngPage(art?.page);
    if (token !== this._paintToken || this._currentSerial !== item.serial) return;
    if (!png || !this._paint(png, art.frame)) this._currentSerial = 0;
  }

  _paint(img, frame, density = 1) {
    if (!this._ctx || !frame) return false;
    const w = frame.width, h = frame.height;
    this._canvas.width = w; this._canvas.height = h;
    this._ctx.clearRect(0, 0, w, h);
    try {
      this._ctx.drawImage(img, frame.x * density, frame.y * density, w * density, h * density, 0, 0, w, h);
      return true;
    } catch { return false; }
  }

  _hide() {
    this._currentSerial = 0;
    this._paintToken++;
    if (this._el) this._el.style.display = 'none';
  }
}

export const dragCursor = new DragCursor();
