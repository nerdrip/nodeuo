// WindowGump — common chrome shared by hardcoded UI windows
// (Paperdoll, Journal, Status, Skills, Spellbook, Container).
// Provides:
//   - parchment-style ResizePic background (or a single-sprite GumpPic
//     for native-art windows like real container chrome)
//   - title bar
//   - drag handle = the title bar area
//
// Closing: RMB anywhere on the gump (handled by UIManager). The
// dedicated close-X button used to live on the title bar but read as
// a "blue diamond" shimmer when the 0x0837 atlas slice was missing —
// right-click closing made that button redundant.
//
// Mirrors ClassicUO's pattern of subclassing `Gump` with a fixed layout.

import { Graphics } from 'pixi.js';
import { assets } from '../../assets/asset-manager.js';
import { Gump } from '../gump.js';
import { ResizePic } from '../controls/resize-pic.js';
import { GumpPic } from '../controls/gump-pic.js';
import { Label } from '../controls/label.js';
import { profile } from '../../managers/profile-manager.js';
import { themeFor } from '../voyage.js';
import { ORIGINALS_BRASS, ORIGINALS_INK, ORIGINALS_SERIF } from '../originals-chrome.js';

const TITLE_H = 22;

export class WindowGump extends Gump {
  /**
   * @param {object} opts
   * @param {string} opts.title
   * @param {number} [opts.width]
   * @param {number} [opts.height]
   * @param {number} [opts.x]
   * @param {number} [opts.y]
   * @param {number} [opts.backgroundId] — gump.mul id used for the chrome
   * @param {boolean} [opts.singleSprite] — when true the background is a
   *        single fixed-size GumpPic (e.g. real container arts like the
   *        backpack 0x003C). When false (default) it's a 9-patch
   *        ResizePic that stretches to the requested width × height
   *        (parchment 0x0A28, paperdoll backplate, etc).
   * @param {boolean} [opts.originalsChrome] — use the Originals heading treatment.
   */
  constructor({ title, width = 200, height = 200, x = 60, y = 60, backgroundId = 0x0A28,
    singleSprite = false, originalsChrome = false } = {}) {
    super();
    this._titleText = title || '';
    this._w = width;
    this._h = height;
    this.setPosition(x, y);
    this.setSize(width, height);

    if (singleSprite) {
      // Real container/paperdoll/etc. art — single sprite, NOT a
      // 9-patch. Pass explicit width/height so GumpPic stretches to
      // the requested chrome size; usually the caller has already
      // taken the natural sprite dimensions from the atlas.
      this._bg = new GumpPic(backgroundId, { width, height });
    } else {
      this._bg = new ResizePic(backgroundId, width, height);
    }
    this._bg.setLayoutId('window-background');
    this._bg.acceptMouseInput = true; // grab drags
    this._bg.isDragHandle = true;
    this.add(this._bg);

    const customTitle = title && !singleSprite && profile.get('ui.theme') && profile.get('ui.theme') !== 'Classic';
    const useOriginalsChrome = customTitle || (originalsChrome && assets.graphicsVersion === 'originals');
    if (useOriginalsChrome) {
      this._originalsHeading = new Graphics();
      this._originalsHeading.eventMode = 'none';
      this._drawOriginalsHeading();
      this.node.addChild(this._originalsHeading);
    }

    this._title = new Label(this._titleText, useOriginalsChrome
      ? { fontSize: 12, font: ORIGINALS_SERIF, fontWeight: 600, hue: ORIGINALS_INK }
      : { fontSize: 12, hue: 0xfff0c0 });
    this._title.setLayoutId('window-title');
    this._title.setPosition(10, 4);
    this._title.acceptMouseInput = true;
    this._title.isDragHandle = true;
    this.add(this._title);
  }

  _drawOriginalsHeading() {
    const [ink, edge] = themeFor(profile.get('ui.theme'));
    this._originalsHeading?.clear()
      .roundRect(6, 3, this._w - 12, TITLE_H - 3, 3)
      .fill({ color: ink, alpha: .92 })
      .moveTo(9, TITLE_H - .5).lineTo(this._w - 9, TITLE_H - .5)
      .stroke({ color: edge || ORIGINALS_BRASS, width: 1 });
  }

  /** Convenience: place a child control inside the window's content
   * area (below the title bar). */
  addContent(ctrl, x = 10, y = TITLE_H + 4) {
    ctrl.setPosition(x, y);
    this.add(ctrl);
    return ctrl;
  }

  setTitle(t) { this._titleText = t; this._title.setText(t); }

  // Ghost notices sit over bright stone art in the Classic set. Keep the
  // native drag surface and the theme's own title above this inset.
  addSpiritInset() {
    const glow = new Graphics();
    glow.eventMode = 'none';
    glow.roundRect(6, 4, this._w - 12, this._h - 10, 7)
      .fill({ color: 0x0b161e, alpha: 0.94 })
      .stroke({ color: 0x718480, width: 1 })
      .moveTo(13, 24).lineTo(this._w - 13, 24)
      .stroke({ color: 0xc3a369, width: 1, alpha: 0.6 });
    this.node.addChildAt(glow, this.node.getChildIndex(this._bg.node) + 1);
  }

  /** Expand local, code-authored windows when a child was placed outside
   * their declared bounds. This is deliberately opt-in at WindowGump level;
   * server gumps may use negative/overflowing art as part of their layout. */
  fitContentBounds(padding = 8) {
    let right = this._w;
    let bottom = this._h;
    for (const child of this.children) {
      if (!child || child === this._bg) continue;
      right = Math.max(right, (child.x || 0) + Math.max(0, child.width || 0) + padding);
      bottom = Math.max(bottom, (child.y || 0) + Math.max(0, child.height || 0) + padding);
    }
    const maxW = Math.max(120, (globalThis.innerWidth || 1920) - 16);
    const maxH = Math.max(80, (globalThis.innerHeight || 1080) - 16);
    const w = Math.min(maxW, Math.ceil(right));
    const h = Math.min(maxH, Math.ceil(bottom));
    if (w === this._w && h === this._h) return false;
    this._w = w; this._h = h;
    this.setSize(w, h);
    this._bg?.setSize?.(w, h);
    this._drawOriginalsHeading();
    return true;
  }

  /** Title bar drag area: only the top strip of the window initiates
   * a drag. ClassicUO's gump headers behave the same so click-on-content
   * doesn't accidentally drag. */
  hitTest(lx, ly) {
    if (!super.hitTest(lx, ly)) return false;
    return true;
  }
}
