// PaperDollInteractable — clickable paperdoll equipment layer.
// Encapsulates the per-layer click/drag/drop/use hooks that CUO keeps
// in PaperDollInteractable.cs while PaperdollGump owns the surrounding
// frame and buttons.

import { GumpPic } from './gump-pic.js';
import { assets } from '../../assets/asset-manager.js';
import { paperdollItemId } from '../../assets/equipment-presentation.js';
import { staticFlags } from '../../shared/tiledata.js';
import { FLAG_PARTIAL_HUE } from '../../shared/tiledata-flags.js';

export class PaperDollInteractable extends GumpPic {
  constructor({
    gumpId,
    hue = 0,
    renderer = null,
    layer = 0,
    equipment = null,
    isBackpackSlot = false,
    loadTexture,
    onTarget = null,
    onDropHeld = null,
    onLift = null,
    onUse = null,
    onPreviewEnter = null,
    onPreviewLeave = null,
  } = {}) {
    // Equipment gumps are sparse full-body overlays. A generic 32x32
    // loading/missing placeholder at the paperdoll body offset looked like a
    // miniature shirt in its top-left corner, especially after rapid re-open.
    // Wait invisibly for the authoritative art instead.
    const model = paperdollItemId(equipment, assets.graphicsVersion);
    const partialHue = !isBackpackSlot && Boolean(staticFlags(assets.tiledata, model) & FLAG_PARTIAL_HUE);
    super(gumpId, { hue, partialHue, loadTexture, showShimmer: false, showFallback: false,
      highResolutionHue: true, hueRenderer: renderer });
    this.layer = layer | 0;
    this.equipment = equipment;
    this.isBackpackSlot = !!isBackpackSlot;
    this.acceptMouseInput = true;
    this.enablePixelCheck();
    this._hooks = {
      onTarget,
      onDropHeld,
      onLift,
      onUse,
      onPreviewEnter,
      onPreviewLeave,
    };
  }

  onClick() {
    if (this._hooks.onTarget?.(this) === true) return;
    this._hooks.onDropHeld?.(this);
  }

  onDragStart() {
    if (this.isBackpackSlot) return;
    this._hooks.onLift?.(this);
  }

  onDoubleClick() {
    this._hooks.onUse?.(this);
  }

  onDrop() {
    this._hooks.onDropHeld?.(this);
  }

  onMouseEnter() {
    this._hooks.onPreviewEnter?.(this);
  }

  onMouseLeave() {
    this._hooks.onPreviewLeave?.(this);
  }
}
