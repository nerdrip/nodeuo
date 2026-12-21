// ContainerGump — pixel-true free placement, mirroring CUO's classic
// container behaviour. Items live at exactly the (gridX, gridY) pixel
// the user dropped them at, inside the bag's interior. No fixed slot
// grid; drops do NOT snap. Server still owns the canonical coords and
// merges stackables on its side via `findMergeableStack`.
//
// Items arriving with no stored coords (loot, [give, vendor purchase
// pre-(0,0) sentinel) are auto-placed via a small left-to-right
// cascade so they don't pile up on the corner.
//
// Wire layout unchanged: (gridX, gridY) carry pixel offsets relative
// to the content area. Server stores them, we round-trip them.

import { Graphics } from 'pixi.js';
import { WindowGump } from './window-gump.js';
import { resolveContainerInterior } from './container-interior.js';
import { assignContainerSlots, preferredSlot } from './container-grid.js';
import { beginActionShortcutDrag } from './spell-shortcut-drag.js';
import { ContainerList } from './container-list.js';
import { FolioButton } from './folio-controls.js';
import { Label } from '../controls/label.js';
import { ItemPic } from '../controls/item-pic.js';
import { Button, ButtonAction } from '../controls/button.js';
import { bus } from '../../core/event-bus.js';
import { world } from '../../world/world.js';
import { dragDrop } from '../../managers/drag-drop.js';
import { assets } from '../../assets/asset-manager.js';
import { net } from '../../net/net-client.js';
import { buildSecureTrade, buildPopupMenuRequest } from '../../net/outgoing.js';
import { profile } from '../../managers/profile-manager.js';
import { targetManager } from '../../managers/target-manager.js';
import { Control } from '../control.js';
import { SplitMenuGump } from './split-menu-gump.js';
import { uiManagerInstance } from '../ui-manager-singleton.js';
import { containerManager } from '../../managers/container-manager.js';
import { LAYER_BACKPACK } from '../../shared/layers.js';
import { displayItemIdForAmount } from '../../shared/stack-graphics.js';
import { tooltips } from '../../managers/tooltip-manager.js';

// Slot grid sizing. Cell is 1 px larger than the item box to leave a
// visible gutter between adjacent slots. CONTENT_W/H derived so the
// chrome auto-fits the grid.
const SLOT_W   = 32;
const SLOT_H   = 32;
const ITEM_BOX = 30;
const DEFAULT_GRID_COLS = 7;
const DEFAULT_GRID_ROWS = 6;
const CONTENT_W = DEFAULT_GRID_COLS * SLOT_W;
const CONTENT_H = DEFAULT_GRID_ROWS * SLOT_H;
const PAD       = 8;
const HEADER_H  = 28;

// The classic 0x24 packet carries only serial + gump id, not a caption. Use
// the canonical role for container arts whose purpose is unambiguous when
// the container item itself is intentionally hidden from the world mirror.
const CONTAINER_TITLE_BY_GUMP = new Map([
  [0x003C, 'Backpack'],
  [0x003D, 'Bag'],
  [0x003E, 'Pouch'],
  [0x0040, 'Wooden Box'],
  [0x0041, 'Wooden Crate'],
  [0x0043, 'Metal Chest'],
  [0x0048, 'Wooden Chest'],
  [0x004A, 'Bank Box'],
  [0x0009, 'Corpse'],
]);

/** Fit the optional Tibia-style grid into the native container artwork.
 *  The background is never stretched to a global 7x6 rectangle: backpacks,
 *  pouches, chests and custom containers retain their native proportions.
 *  Whole cells are centred horizontally, with room for title and weight. */
export function resolveContainerGridLayout(naturalW, naturalH) {
  const w = Math.max(SLOT_W + PAD * 2, naturalW | 0);
  const h = Math.max(SLOT_H + HEADER_H + 18, naturalH | 0);
  const cols = Math.max(1, Math.min(12, Math.floor((w - PAD * 2) / SLOT_W)));
  const rows = Math.max(1, Math.min(10, Math.floor((h - HEADER_H - 16) / SLOT_H)));
  const contentW = cols * SLOT_W;
  const contentH = rows * SLOT_H;
  return {
    cols,
    rows,
    x: Math.max(0, Math.floor((w - contentW) / 2)),
    y: Math.max(HEADER_H, h - 16 - contentH),
    w: contentW,
    h: contentH,
  };
}

/** A positioned item icon and amount label with drag/drop handled by the host gump. */
class ItemEntry extends Control {
  constructor(item, boxSize, useNaturalArtwork = false, badge = false) {
    super();
    this.width = this.height = this._boxSize = boxSize;
    this.acceptMouseInput = true;
    this.item = item;
    this._useNaturalArtwork = useNaturalArtwork;
    this._badge = badge;
    /** @type {ItemPic | null} */
    this.tile = null;
    /** @type {Label | null} */
    this.amount = null;
    /** Slot column / row this entry occupies. Set by the host gump. */
    this.col = 0;
    this.row = 0;
    this._render();
  }

  _render() {
    if (this.tile) { this.tile.dispose(); this.tile = null; }
    if (this.amount) { this.amount.dispose(); this.amount = null; }
    const it = this.item;
    if (!it) return;
    const fit = this._useNaturalArtwork ? 0 : this._boxSize;
    const tile = new ItemPic(it.itemId, {
      hue: it.hue,
      amount: it.amount,
      maxWidth: fit,
      maxHeight: fit,
    });
    tile.setPosition(0, 0);
    tile.acceptMouseInput = false;
    this.add(tile);
    this.tile = tile;
    this._syncAmount();
  }

  _syncAmount() {
    const n = this.item?.amount ?? 1;
    if (n > 1) {
      const text = `×${n}`;
      if (this.amount) {
        this.amount.setText(text);
      } else {
        const lbl = new Label(text, { fontSize: 9, hue: 0xffe0a0, stroke: true });
        lbl.setPosition(0, Math.max(0, this._boxSize - 12));
        lbl.acceptMouseInput = false;
        this.add(lbl);
        this.amount = lbl;
      }
      if (this._badge) {
        const label = this.amount;
        const bg = label._backing ??= label.node.addChildAt(new Graphics(), 0);
        const scale = Math.min(1, (this._boxSize - 2) / Math.max(1, label.width));
        label.node.scale.set(scale);
        label.setPosition(Math.round(this._boxSize - 1 - label.width * scale),
          Math.round(this._boxSize - label.height * scale));
        bg.clear().roundRect(-2, 0, label.width + 4, label.height, 3)
          .fill({ color: 0x170f0b, alpha: .9 }).stroke({ color: 0xb68e55, width: .75 });
      }
    } else if (this.amount) {
      this.amount.dispose();
      this.amount = null;
    }
  }

  setItem(item) {
    const prev = this.item;
    const prevDisplay = displayItemIdForAmount(prev?.itemId ?? 0, prev?.amount ?? 1);
    const nextDisplay = displayItemIdForAmount(item?.itemId ?? 0, item?.amount ?? 1);
    const sameArt = !!this.tile && !!prev && !!item
      && prevDisplay === nextDisplay
      && (prev.hue | 0) === (item.hue | 0);
    this.item = item;
    if (sameArt) {
      this._syncAmount();
      return;
    }
    this._render();
  }

  onMouseEnter(e) {
    const it = this.item;
    if (!it?.serial) return;
    // Container packets do not carry a display name. Ask for the full OPL,
    // but give immediate useful feedback from the local item/tiledata name
    // instead of showing nothing until the network round-trip completes.
    const tileName = (assets.tiledata?.statics?.[it.itemId | 0]?.name ?? '').trim();
    const name = (it.name ?? '').trim() || tileName || `item 0x${(it.itemId | 0).toString(16)}`;
    tooltips.showImmediate?.(
      it.serial >>> 0,
      e?.global?.x ?? e?.clientX ?? 0,
      e?.global?.y ?? e?.clientY ?? 0,
      name,
    );
  }

  onMouseLeave() { tooltips.scheduleHide?.(280); }
}

export class ContainerGump extends WindowGump {
  constructor(containerSerial, gumpId = 0x003C, x = 100, y = 100) {
    const containerItem = world.items.get(containerSerial >>> 0);
    const explicitName = String(containerItem?.name ?? '').trim();
    const tileName = containerItem
      ? String(assets.tiledata?.statics?.[containerItem.itemId]?.name ?? '').trim()
      : '';
    const containerName = explicitName || CONTAINER_TITLE_BY_GUMP.get(gumpId) || tileName || 'Container';
    // Prefer the real container art (backpack 0x003C, pouch 0x003D, etc).
    // Size the chrome to the larger of (slot grid + chrome padding) or
    // (natural sprite size) so the bag art shows fully and the slot
    // grid still fits inside. Falls back to the parchment 9-patch when
    // the atlas hasn't loaded the requested gump id yet.
    const natural = assets.gumpSize?.(gumpId);
    const gridW = PAD * 2 + CONTENT_W;
    const gridH = HEADER_H + PAD * 2 + CONTENT_H;
    const gridMode = profile.get?.('containers.layoutMode') === 'grid';
    const useNative = !!natural;
    const useContainerArt = !!natural;
    // When we have native art, render at the sprite's NATURAL size —
    // never stretched. Stretching invalidates the per-gump interior
    // bounds (which are in native pixel space), so a 174-px backpack
    // blown up to 240 wide would put items off the visible bag area.
    // Fallback path (no native art) keeps the parchment 9-patch + grid.
    const w = useNative ? natural.w : gridW;
    const h = useNative ? natural.h : gridH;
    const gridLayout = resolveContainerGridLayout(w, h);
    super({
      // Native UO container art already contains the visual chrome.
      // Drawing a generic text title over the backpack reads like a
      // duplicate label and, worse, lands on top of the bag art.
      title: useNative && !gridMode ? '' : containerName.charAt(0).toUpperCase() + containerName.slice(1),
      width:  w,
      height: h,
      x, y,
      // Grid mode keeps its regular slot geometry, but the real bag/chest
      // art remains the backdrop instead of a generic gray "Container".
      backgroundId: useContainerArt ? gumpId : 0x0A28,
      singleSprite: useContainerArt,
    });
    this.containerSerial = containerSerial >>> 0;
    this._gumpId = gumpId;
    this._gridMode = gridMode;
    this._gridCols = gridLayout.cols;
    this._gridRows = gridLayout.rows;
    const painted = assets.graphicsVersion === 'originals' && assets._assetOverrides?.gump?.get(gumpId)?.gfxV2;
    // The board's 0x3C positions are absolute sprite origins on its gump.
    // Its tall pieces and near-edge counters use their full archive sizes.
    this._boardCoordinates = !gridMode && useNative && gumpId === 0x091a && containerItem?.itemId === 0x0fa6;
    /** Interior rect inside which items live. Resolved against the
     *  per-gump table; falls back to a centred rect with ~16 px
     *  chrome inset for unknown ids (custom-shard containers etc).
     *  When we couldn't load the native art, use the slot grid. */
    this._interior = gridMode
      ? gridLayout
      : this._boardCoordinates ? { x: 0, y: 0, w, h }
      : (useNative
        ? (resolveContainerInterior(gumpId, w, h, painted) ??
           { x: PAD, y: HEADER_H + PAD, w: w - PAD * 2, h: h - HEADER_H - PAD * 2 })
        : { x: PAD, y: HEADER_H + PAD, w: CONTENT_W, h: CONTENT_H });
    this._itemBox = painted && !gridMode
      ? Math.max(1, Math.min(ITEM_BOX, this._interior.w, this._interior.h))
      : ITEM_BOX;
    this._positionMargin = this._boardCoordinates ? 1 : this._itemBox;
    /** @type {Map<number, ItemEntry>} item serial → entry control */
    this._byItem = new Map();
    this._contentsSeen = new Set();
    /** Auto-place cascade cursor — incremented on each "no stored
     *  coords" item arrival. Reset on full container refresh. */
    this._autoX = null;
    this._autoY = null;
    // Grid layout is coordinate-backed, never list-order-backed.  Each item
    // keeps an absolute slot derived from its server gridX/gridY so removing
    // gold or equipping a robe cannot compact every item after it.  This is
    // the Tibia-style behaviour requested by the profile option: where the
    // user drops an item is where it remains.
    this._gridSlotBySerial = new Map();
    this._gridScrollRow = 0;
    if (this._gridMode) {
      // A clean Tibia-style slot matrix. It is presentation-only: the UO
      // packet format and server-side gridX/gridY remain unchanged, keeping
      // compatibility with every emulator.
      this._gridDecor = new Graphics();
      this._drawGridDecor();
      this.node.addChildAt(this._gridDecor, Math.min(1, this.node.children.length));
      const titleW = this._title?.width || containerName.length * 7;
      this._title?.setPosition(Math.max(4, Math.floor((w - titleW) / 2)), 4);
    }
    this.contentScale = Math.max(.5, Math.min(2, Number(profile.get('ui.containerScale')) || 1));
    this.node.scale.set(this.contentScale);
    this.restorePosition();

    // Weight footer — sums tiledata weight × amount of every child
    // item every refresh. CUO `ContainerGump.cs DrawingState` paints
    // the same readout under the backpack art so the user can see
    // available capacity at a glance. Center it along the bottom edge
    // of the chrome and re-render on every contents / update event.
    if (!this._boardCoordinates) {
      this._weightLbl = new Label('weight: -', { fontSize: 11, hue: 0xfff0c0, stroke: true });
      this._weightLbl.acceptMouseInput = false;
      // The standard painted player's pack has room for a footer between
      // its two buckles. The same gump ID can also represent a bank box.
      if (painted && gumpId === 0x003c && w === 230 && h === 204 &&
          world.player?.equipment?.get(LAYER_BACKPACK)?.serial === this.containerSerial) {
        this._weightBacking = new Graphics({ eventMode: 'none' });
        this._weightLbl.node.addChildAt(this._weightBacking, 0);
        this._title.setText('');
        this._layoutButton = new Button({ width: 68, height: 22, appearance: 'originals',
          label: gridMode ? 'Bag view' : 'Grid view' });
        this._layoutButton.setPosition((w - 68) / 2, 5);
        this._layoutButton.onClick = () => this._toggleLayout(w, h, gridLayout);
        this.add(this._layoutButton);
      }
      this.add(this._weightLbl);
      this._listButton = this.add(new FolioButton('List', 44, () => this._toggleList(containerName), {
        height: 20, size: 12,
      }));
      this._listButton.setPosition(Math.max(0, w - 51), 5);
      this._refreshWeight();
    }

    this._unsubs = [
      bus.on('container:contents',    (info) => this._onContents(info)),
      bus.on('container:item-update', (info) => this._onUpdate(info)),
      bus.on('entity:removed', ({ serial }) => this._removeItem(serial)),
      bus.on('trade:event', (ev) => this._onTradeEvent(ev)),
    ];
    this._tradeMode = false;
    this._ourAccept = false;
    this._theirAccept = false;
  }

  get type() { return 'container'; }
  *listedItems() {
    for (const entry of this._byItem.values()) yield entry.item;
  }
  get positionKey() { return `container:${this.containerSerial}`; }

  _toggleList(name) {
    if (this._tradeMode || this._boardCoordinates) return;
    if (this._listPanel) {
      const ui = this._uiManager;
      if (ui?._gumpOf(ui.focused) === this) ui._setFocused(null, false);
      this._listPanel.dispose();
      this._listPanel = null;
      this.contentScale = this._nativeScale;
      this.node.scale.set(this.contentScale);
      this._listButton.node.visible = true;
      if (this._layoutButton) this._layoutButton.node.visible = true;
      this.setSize(this._w, this._h);
      this._positionWeightLabel();
    } else {
      const list = this._listPanel = this.add(new ContainerList(this, name, () => this._toggleList(name)));
      this.setSize(list.width, list.height);
      list.refresh();
      if (this._uiManager?.focused === this._listButton) this._uiManager._setFocused(null, false);
      const scale = this._uiManager?.scale || 1;
      this._listButton.node.visible = false;
      if (this._layoutButton) this._layoutButton.node.visible = false;
      this._nativeScale = this.contentScale;
      this.contentScale = Math.min(this.contentScale, innerWidth / scale / this.width, innerHeight / scale / this.height);
      this.node.scale.set(this.contentScale);
      this.setPosition(Math.max(0, Math.min(this.x, innerWidth / scale - this.width * this.contentScale)),
        Math.max(0, Math.min(this.y, innerHeight / scale - this.height * this.contentScale)));
    }
  }

  _toggleLayout(width, height, gridLayout) {
    this._gridMode = !this._gridMode;
    this._gridScrollRow = 0;
    this._interior = this._gridMode ? gridLayout : resolveContainerInterior(this._gumpId, width, height, true);
    if (!this._gridDecor) {
      this._gridDecor = new Graphics();
      this.node.addChildAt(this._gridDecor, 1);
    }
    this._gridDecor.visible = this._gridMode;
    this._layoutButton.setLabel(this._gridMode ? 'Bag view' : 'Grid view');
    const items = [];
    for (const entry of this._byItem.values()) {
      entry.visible = true;
      entry._applyPageVisibility();
      items.push(entry.item);
    }
    this._onContents({ containerSerial: this.containerSerial, items });
  }

  dispose() {
    // Audit #46 P1 — remember per-graphic gump position so re-opening
    // the same container type lands where the user last placed it.
    // Without this `_posMemo` Map stayed permanently empty (rev.5
    // wired the API but no caller invoked `rememberPosition`).
    try {
      if (Number.isFinite(this._gumpId)) {
        containerManager.rememberPosition(this._gumpId, this.x, this.y);
      }
    } catch { /* ignore */ }
    for (const u of this._unsubs) u();
    super.dispose();
  }

  /** Auto-place cascade for items that arrive with no stored coords
   *  (loot, [give, vendor purchase). CUO uses a small left-to-right
   *  walk inside the bag interior; we approximate with a SLOT_W step
   *  per call so a stack of fresh loot doesn't pile up on one pixel.
   *  Walks within the per-gump interior rect (CONTAINER_INTERIOR). */
  _autoPlaceCursor() {
    const inset = 4;
    const maxX = Math.max(inset, this._interior.w - this._itemBox - inset);
    const maxY = Math.max(inset, this._interior.h - this._itemBox - inset);
    if (this._autoX == null) { this._autoX = inset; this._autoY = inset; }
    const r = { x: this._autoX, y: this._autoY };
    this._autoX += SLOT_W;
    if (this._autoX > maxX) {
      this._autoX = inset;
      this._autoY += SLOT_H;
      if (this._autoY > maxY) this._autoY = inset;
    }
    return r;
  }

  /** Convert gump-local pixel coords (where the user clicked inside
   *  the gump) to interior-local gridX/gridY values for the server.
   *  Clamped to the visible interior so a click on the flap or
   *  handles still snaps inside the bag. */
  _gridForPixel(lx, ly) {
    const ix = (lx | 0) - this._interior.x;
    const iy = (ly | 0) - this._interior.y;
    if (this._gridMode) {
      const col = Math.max(0, Math.min(this._gridCols - 1, Math.floor(ix / SLOT_W)));
      const visibleRow = Math.max(0, Math.min(this._gridRows - 1, Math.floor(iy / SLOT_H)));
      const row = visibleRow + (this._gridScrollRow | 0);
      return { gx: col * SLOT_W, gy: row * SLOT_H };
    }
    const gx = Math.max(0, Math.min(Math.max(0, this._interior.w - this._positionMargin), ix));
    const gy = Math.max(0, Math.min(Math.max(0, this._interior.h - this._positionMargin), iy));
    return { gx, gy };
  }

  _placeEntryAtPixel(entry, gx, gy) {
    entry.gridX = gx;
    entry.gridY = gy;
    entry.setPosition(this._interior.x + gx, this._interior.y + gy);
  }

  _positionEntryAtPixel(entry, gx, gy) {
    entry.setPosition(this._interior.x + gx, this._interior.y + gy);
  }

  _assignGridSlot(it) {
    const serial = it.serial >>> 0;
    const occupied = new Set();
    for (const [otherSerial, slot] of this._gridSlotBySerial) {
      if ((otherSerial >>> 0) !== serial) occupied.add(slot | 0);
    }
    let slot = preferredSlot(it, this._gridCols, SLOT_W, SLOT_H);
    while (occupied.has(slot)) slot++;
    this._gridSlotBySerial.set(serial, slot);
    return slot;
  }

  _gridTotalRows() {
    let maxSlot = -1;
    for (const slot of this._gridSlotBySerial.values()) maxSlot = Math.max(maxSlot, slot | 0);
    return Math.max(this._gridRows, Math.floor(maxSlot / this._gridCols) + 1);
  }

  _wireEntry(entry) {
    // Item RMB is an intentional context-menu gesture, not the generic
    // "close this gump" gesture. UIManager checks this marker before closing
    // the parent window.
    entry.contextMenuOnRightClick = true;
    entry.onDragStart = (btn) => {
      if (btn !== 0 || !entry.item || dragDrop.isHolding()) return;
      const layer = assets.tiledata?.statics?.[entry.item.itemId]?.layer | 0;
      // Shift-drag on a stackable (amount > 1) pops the CUO
      // `StackedSelectionGump` so the user can lift a partial
      // amount. The split menu calls dragDrop.tryLift({ amount })
      // on accept; cancel keeps the whole stack untouched.
      const ui = uiManagerInstance.get();
      const pressed = ui?._pressed;
      // Copy a reference to the quickbar without sending a physical lift.
      if (pressed?.alt) {
        const it = entry.item;
        beginActionShortcutDrag({ type: 'item', id: it.serial, art: it.itemId,
          name: it.name || assets.tiledata?.statics?.[it.itemId]?.name || 'Item' });
        return;
      }
      const isStackable = (entry.item.amount | 0) > 1;
      if (isStackable && pressed?.shift) {
        const it = entry.item;
        const gump = new SplitMenuGump({
          itemId: it.itemId,
          maxAmount: it.amount | 0,
          onPick: (amount) => {
            const n = Math.max(1, Math.min(it.amount | 0, amount | 0));
            dragDrop.tryLift({
              serial: it.serial, itemId: it.itemId,
              hue: it.hue, amount: n, layer,
            });
          },
        });
        ui.addGump(gump);
        return;
      }
      dragDrop.tryLift({
        serial: entry.item.serial, itemId: entry.item.itemId,
        hue: entry.item.hue, amount: entry.item.amount, layer,
      });
    };
    // Click-on-item while holding = drop ONTO this item's pixel coord.
    // Server will auto-merge if the held item is a stackable of the
    // same id+hue.
    entry.onClick = (btn) => {
      if (btn === 2 && entry.item?.serial) {
        net.send(buildPopupMenuRequest(entry.item.serial >>> 0));
        return;
      }
      if (btn !== 0) return;
      // While a target cursor is active, route a single click on this
      // item to `pickEntity` so commands like `[itemgump` can target
      // items inside containers. Was: only the drop / drag path ran,
      // so clicking on a sword in a pack while in target mode did
      // nothing. CUO's `ItemGumpDraggable.OnMouseClick` does the same
      // short-circuit when `TargetManager.IsTargeting` is true.
      if (targetManager?.active && entry.item?.serial && !dragDrop.canDrop()) {
        targetManager.pickEntity({
          serial: entry.item.serial >>> 0,
          graphic: entry.item.itemId | 0,
        });
        return;
      }
      if (!dragDrop.canDrop()) return;
      this._dropAtPixel(entry.gridX, entry.gridY);
    };
    entry.onDrop = (btn) => {
      if (btn !== 0 || !dragDrop.isHolding()) return;
      this._dropAtPixel(entry.gridX, entry.gridY);
    };
    entry.onDoubleClick = (btn) => {
      if (btn !== 0 || !entry.item) return;
      // Audit #39 client P2 #9 — CUO option `DoubleClickToLootInsideContainers`
      // re-routes a double-click on a nested item to "move to my
      // backpack" instead of opening it. Useful when looting a corpse
      // or stacked chest. Was: flag exposed in options but no handler
      // checked it.
      const wantLoot = !!profile.get?.('ui.doubleClickToLootInsideContainers');
      const pack = world.player?.equipment?.get?.(21);
      if (wantLoot && pack && pack.serial !== this.containerSerial && !dragDrop.isHolding()) {
        if (dragDrop.tryLift({
          serial: entry.item.serial,
          itemId: entry.item.itemId,
          hue: entry.item.hue ?? 0,
          amount: entry.item.amount ?? 1,
        })) {
          dragDrop.dropToContainer(pack.serial >>> 0, 0, 0, 0);
          return;
        }
      }
      bus.emit('item:use', { serial: entry.item.serial });
    };
  }

  _dropAtPixel(gx, gy) {
    dragDrop.dropToContainer(this.containerSerial, gx | 0, gy | 0, 0);
  }

  _addOrUpdate(it, posPref = null) {
    let entry = this._byItem.get(it.serial >>> 0);
    if (entry) {
      entry.setItem(it);
    } else {
      entry = new ItemEntry(it, this._itemBox, this._boardCoordinates, !!this._layoutButton);
      this._wireEntry(entry);
      this.add(entry);
      this._byItem.set(it.serial >>> 0, entry);
    }
    if (this._gridMode) return;
    let { gx, gy } = posPref ?? { gx: it.gridX | 0, gy: it.gridY | 0 };
    // Items with no stored coords (gridX = gridY = 0) get the
    // auto-place cascade so loot doesn't pile up at the corner.
    if (!this._boardCoordinates && !gx && !gy) {
      const r = this._autoPlaceCursor();
      gx = r.x; gy = r.y;
    }
    // Clamp to interior so a corrupted/legacy gridX outside the bag
    // bounds still renders inside the visible area.
    const maxX = Math.max(0, this._interior.w - this._positionMargin);
    const maxY = Math.max(0, this._interior.h - this._positionMargin);
    gx = Math.max(0, Math.min(maxX, gx));
    gy = Math.max(0, Math.min(maxY, gy));
    this._placeEntryAtPixel(entry, gx, gy);
  }

  _onContents({ containerSerial, items }) {
    if (containerSerial !== this.containerSerial) return;
    const seen = this._contentsSeen;
    seen.clear();
    this._autoX = null; this._autoY = null;     // reset auto-place cascade
    if (this._gridMode) {
      this._gridSlotBySerial = assignContainerSlots(items, this._gridCols, SLOT_W, SLOT_H);
    }
    for (const it of items) {
      const serial = it.serial >>> 0;
      seen.add(serial);
      this._addOrUpdate(it);
      const entry = this._byItem.get(serial);
      if (!this._gridMode && entry?.parent === this && this.children[this.children.length - 1] !== entry) {
        this.remove(entry);
        this.add(entry);
      }
    }
    for (const [serial, entry] of this._byItem) {
      if (seen.has(serial)) continue;
      entry.dispose();
      this._byItem.delete(serial);
    }
    seen.clear();
    if (this._gridMode) this._reflowGrid();
    this._refreshWeight();
  }

  _onUpdate(it) {
    // Some shards send only 0x25 when moving between two open bags.
    if ((it.parent >>> 0) !== this.containerSerial) {
      this._removeItem(it.serial);
      return;
    }
    if (this._gridMode) this._assignGridSlot(it);
    this._addOrUpdate(it);
    if (this._gridMode) this._reflowGrid();
    this._refreshWeight();
  }

  _removeItem(serial) {
    const entry = this._byItem.get(serial >>> 0);
    if (!entry) return;
    entry.dispose();
    this._byItem.delete(serial >>> 0);
    if (this._gridMode) {
      this._gridSlotBySerial.delete(serial >>> 0);
      this._reflowGrid();
    }
    this._refreshWeight();
  }

  _reflowGrid() {
    if (!this._gridMode) return;
    const totalRows = this._gridTotalRows();
    const maxScroll = Math.max(0, totalRows - this._gridRows);
    this._gridScrollRow = Math.max(0, Math.min(maxScroll, this._gridScrollRow | 0));
    const firstVisible = this._gridScrollRow * this._gridCols;
    const lastVisible = firstVisible + this._gridCols * this._gridRows;
    for (const [serial, absolute] of this._gridSlotBySerial) {
      const entry = this._byItem.get(serial >>> 0);
      if (!entry) continue;
      const visible = absolute >= firstVisible && absolute < lastVisible;
      entry.visible = visible;
      entry._applyPageVisibility();
      if (!visible) continue;
      const local = absolute - firstVisible;
      const col = local % this._gridCols;
      const row = Math.floor(local / this._gridCols);
      const absoluteRow = Math.floor(absolute / this._gridCols);
      entry.gridX = col * SLOT_W;
      entry.gridY = absoluteRow * SLOT_H;
      this._positionEntryAtPixel(entry, col * SLOT_W, row * SLOT_H);
    }
    this._drawGridDecor();
  }

  _drawGridDecor() {
    if (!this._gridDecor) return;
    const g = this._gridDecor;
    g.clear();
    for (let row = 0; row < this._gridRows; row++) {
      for (let col = 0; col < this._gridCols; col++) {
        g.roundRect(
          this._interior.x + col * SLOT_W,
          this._interior.y + row * SLOT_H,
          ITEM_BOX, ITEM_BOX, 3,
        ).fill({ color: 0x0b1017, alpha: 0.58 })
          .stroke({ width: 1, color: 0x5b4b31, alpha: 0.76 });
      }
    }
    const totalRows = this._gridTotalRows();
    if (totalRows <= this._gridRows) return;
    const trackX = this._interior.x + this._interior.w - 5;
    const trackY = this._interior.y + 2;
    const trackH = this._interior.h - 4;
    const thumbH = Math.max(18, Math.round(trackH * this._gridRows / totalRows));
    const maxScroll = totalRows - this._gridRows;
    const thumbY = trackY + Math.round((trackH - thumbH) * (this._gridScrollRow / maxScroll));
    g.roundRect(trackX, trackY, 4, trackH, 2).fill({ color: 0x05070a, alpha: 0.8 });
    g.roundRect(trackX, thumbY, 4, thumbH, 2).fill({ color: 0xc59b47, alpha: 0.95 });
  }

  onWheel(deltaY) {
    if (!this._gridMode) return;
    const direction = deltaY > 0 ? 1 : -1;
    const totalRows = this._gridTotalRows();
    const next = Math.max(0, Math.min(totalRows - this._gridRows, this._gridScrollRow + direction));
    if (next === this._gridScrollRow) return;
    tooltips.hide();
    this._gridScrollRow = next;
    this._reflowGrid();
  }

  /** Sum tiledata.weight × amount of every item parented to this
   *  container. CUO renders the same total. We don't have a per-bag
   *  capacity cap on the wire so just show the running weight. */
  _refreshWeight() {
    if (!this._weightLbl) return;
    let total = 0;
    for (const e of this._byItem.values()) {
      const it = e.item;
      if (!it) continue;
      const w = assets.tiledata?.statics?.[it.itemId | 0]?.weight | 0;
      total += w * (it.amount || 1);
    }
    this._weightLbl.setText(`weight: ${total}`);
    this._totalWeight = total;
    if (this._listPanel) {
      // Content packets can append new icons while the list is visible.
      // Keep the list in front without changing the saved bag coordinates.
      const list = this._listPanel;
      if (this.children.at(-1) !== list) {
        this.remove(list);
        this.add(list);
      }
      if (!list.pending) {
        list.pending = true;
        queueMicrotask(() => {
          list.pending = false;
          if (this._listPanel === list && !list.node.destroyed) list.refresh();
        });
      }
      return;
    }
    this._positionWeightLabel();
  }

  _positionWeightLabel() {
    if (!this._weightLbl) return;
    const label = this._weightLbl;
    const w = label.width || String(label._cachedText ?? '').length * 6;
    const x = Math.max(4, ((this.width - w) / 2) | 0);
    const y = Math.max(0, this.height - 14);
    if (!this._weightBacking) {
      label.setPosition(x, y);
      return;
    }

    const labelY = Math.min(y, this.height - label.height - 3);
    label.setPosition(x, labelY);
    const backing = this._weightBacking.clear();
    const width = w + 12;
    // Keep an accessibility-enlarged label legible without covering the
    // buckles or an item in the bottom row of the optional grid.
    const top = this._gridMode ? -1 : -2;
    const contentBottom = this._gridMode
      ? this._interior.y + (this._gridRows - 1) * SLOT_H + ITEM_BOX
      : this._interior.y + this._interior.h;
    if (width > 68 || labelY + top < contentBottom + 1) return;
    const height = label.height + 2 - top;
    backing.roundRect(-6, top + 1, width, height, 3).fill({ color: 0x150e0a, alpha: 0.75 });
    backing.roundRect(-6, top, width, height, 3).fill({ color: 0x35241c })
      .stroke({ width: 1, color: 0x9b7850 });
    backing.moveTo(-2, top + 1).lineTo(w + 2, top + 1)
      .stroke({ width: 1, color: 0xceab75, alpha: 0.45 });
  }

  /** Background drop — held item lands at the EXACT pixel under the
   *  cursor inside the bag interior (CUO-style free placement). Server
   *  merges if the held item is stackable + same itemId/hue as
   *  something already in the container; otherwise it stores the pixel
   *  coords verbatim so the next open re-renders at the same spot. */
  onClick(btn, lx, ly) {
    if (btn !== 0 || !dragDrop.isHolding()) return;
    const { gx, gy } = this._gridForPixel(lx, ly);
    this._dropAtPixel(gx, gy);
  }

  /** Drag-and-drop drop landing on the gump body (between/around item
   *  entries). Without this hook, UIManager walks up the parent chain
   *  looking for `onDrop`, finds none, then emits `drag:dropped-on-world`
   *  → the item goes to the player's feet. This makes items look
   *  as if they disappeared when rearranged inside a backpack.
   *  The server has actually dropped them on the ground. Pixel-true
   *  drop matches CUO behaviour. */
  onDrop(btn, lx, ly) {
    if (btn !== 0 || !dragDrop.isHolding()) return;
    const { gx, gy } = this._gridForPixel(lx, ly);
    this._dropAtPixel(gx, gy);
  }

  // ---- Trade mode (0x6F) -------------------------------------------------

  _onTradeEvent(ev) {
    if (!ev) return;
    if (ev.action === 0x00 && ev.containerSerial === this.containerSerial) {
      if (this._listPanel) this._toggleList();
      if (this._listButton) this._listButton.node.visible = false;
      this._tradeMode = true;
      this._partnerName = ev.partnerName ?? '';
      this._renderTradeButtons();
      this.setTitle(`Trade with ${this._partnerName || 'partner'}`);
    } else if (ev.action === 0x02 && ev.containerSerial === this.containerSerial) {
      this._ourAccept   = !!ev.ourAccept;
      this._theirAccept = !!ev.otherAccept;
      this._refreshTradeAcceptVisuals();
    } else if (ev.action === 0x01 && ev.containerSerial === this.containerSerial) {
      this.close();
    }
  }

  _renderTradeButtons() {
    if (this._acceptBtn) return;
    this._acceptBtn = new Button({
      normalGumpId: 0x0481, pressedGumpId: 0x0482,
      width: 80, height: 22,
      label: 'Accept', action: ButtonAction.Activate,
    });
    this._cancelBtn = new Button({
      normalGumpId: 0x047E, pressedGumpId: 0x0480, overGumpId: 0x047F,
      width: 80, height: 22,
      label: 'Cancel', action: ButtonAction.Activate,
    });
    this._acceptLabel = new Label('You: ✗  Them: ✗', { fontSize: 11, hue: 0xfff0c0 });
    const yBase = HEADER_H + PAD * 2 + CONTENT_H + 4;
    this._acceptBtn.setPosition(PAD, yBase);
    this._cancelBtn.setPosition(PAD + 90, yBase);
    this._acceptLabel.setPosition(PAD, yBase + 26);
    this.add(this._acceptLabel);
    this.add(this._acceptBtn);
    this.add(this._cancelBtn);
    this._acceptBtn.onClick = () => {
      this._ourAccept = !this._ourAccept;
      net.send(buildSecureTrade({
        action: 0x02, serial: this.containerSerial,
        accept: this._ourAccept,
      }));
      this._refreshTradeAcceptVisuals();
    };
    this._cancelBtn.onClick = () => {
      net.send(buildSecureTrade({
        action: 0x01, serial: this.containerSerial,
        accept: false,
      }));
      this.close();
    };
    this.setSize(PAD * 2 + CONTENT_W, yBase + 50);
  }

  _refreshTradeAcceptVisuals() {
    if (!this._acceptLabel) return;
    const y = this._ourAccept   ? '✓' : '✗';
    const t = this._theirAccept ? '✓' : '✗';
    this._acceptLabel.setText(`You: ${y}  Them: ${t}`);
  }
}
