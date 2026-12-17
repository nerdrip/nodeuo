// BuyShopGump / SellShopGump — native two-pane vendor UI, using the
// canonical shop parchment and column/footer bounds from CUO ShopGump:
//
//   • 0x0870 — buy left pane (vendor stock)          283 × 307
//   • 0x0871 — buy right pane (basket + total)        283 × 248
//   • 0x0872 — sell left pane                         283 × 307
//   • 0x0873 — sell right pane                        283 × 248
//
// Titles, column headings, arrows, totals and action captions are baked
// into the artwork. Extra filtering/quantity tools sit above the frames.
//
// Mouse interactions:
//   • Left click on a left-pane row     → +1 to basket (shift = +5)
//   • Left click on a right-pane row    → select quantity to edit
//   • Right click on a right-pane row   → remove all
//
// Accept sends standard 0x3B BuyRequest or 0x9F SellRequest packets.
// Inventory, gold and transaction results remain server-authoritative.

import { Graphics } from 'pixi.js';
import { Gump } from '../gump.js';
import { GumpPic } from '../controls/gump-pic.js';
import { Label } from '../controls/label.js';
import { fitLabel } from '../fit-label.js';
import { fitHud, watchHudLayout } from './hud-frame.js';
import { profile } from '../../managers/profile-manager.js';
import { ItemPic } from '../controls/item-pic.js';
import { ScrollArea } from '../controls/scroll-area.js';
import { Button, ButtonAction } from '../controls/button.js';
import { Control } from '../control.js';
import { TextInput } from '../controls/text-input.js';
import { HitBox } from '../controls/hit-box.js';
import { net } from '../../net/net-client.js';
import { buildBuyRequest, buildSellRequest } from '../../net/outgoing.js';
import { bus } from '../../core/event-bus.js';
import { world } from '../../world/world.js';
import { calculateVirtualWindow } from '../../shared/virtual-list.js';
import { tooltips } from '../../managers/tooltip-manager.js';
import { wearable } from '../../managers/field-outfits.js';
import { assets } from '../../assets/asset-manager.js';
import { staticEntry } from '../../shared/tiledata.js';

// CUO ShopGump frame dimensions. Both panes are 283 wide but the right
// (basket) pane is 248 tall vs the left's 307 — the difference accounts
// for the basket's compact size + total row at the bottom.
const LEFT_W  = 283;
const LEFT_H  = 307;
const RIGHT_W = 283;
const RIGHT_H = 248;
const GAP     = 8;
const FRAME_Y = 32;

// The native artwork has separate list and scrollbar extents (CUO
// ShopGump): stock rows occupy 177px, but its track ends at the down
// arrow after 127px. Header tools sit above the artwork, not over its ink.
const LEFT_INNER_X  = 32;
const LEFT_INNER_Y  = FRAME_Y + 64;
const LEFT_INNER_W  = 215;
const LEFT_INNER_H  = 170; // leave the native floral divider clear of partial row text
const LEFT_TRACK_H  = 127;

const RIGHT_INNER_X = 24;
const RIGHT_INNER_Y = FRAME_Y + 64;
const RIGHT_INNER_W = RIGHT_W - 60;
const RIGHT_INNER_H = 91;

const INK = 0x171b26;
const PRICE_INK = 0x17402f;
const VENDOR_FAVORITES_KEY = 'uo.vendor.favorites.v1';
const VENDOR_HISTORY_KEY = 'uo.vendor.price-history.v1';

function readStored(key, fallback) {
  try { return JSON.parse(globalThis.localStorage?.getItem?.(key) ?? 'null') ?? fallback; }
  catch { return fallback; }
}
function writeStored(key, value) {
  try { globalThis.localStorage?.setItem?.(key, JSON.stringify(value)); } catch { /* advisory */ }
}

// Exact quantities and monetary amounts must never lose a digit to an
// ellipsis. Only unusually large values need condensed spacing.
function fitNumber(label, value, width) {
  label.setText(String(value));
  label.node.scale.x = Math.min(1, width / Math.max(1, label.width));
}

// The parchment already contains Accept/Clear artwork. Make that artwork
// interactive instead of painting a second pair of stretched buttons below it.
class ShopAction extends HitBox {
  constructor(width, height, onClick) {
    super({ width, height });
    this.enabled = true;
    this._activate = onClick;
    this.keyboardFocusable = true;
    this._hover = new Graphics().roundRect(0, 0, width, height, 4)
      .fill({ color: 0xd9b25e, alpha: 0.18 });
    this._hover.visible = false;
    this.node.addChild(this._hover);
  }
  onMouseEnter() { this._hover.visible = this.enabled; }
  onMouseLeave() { this._hover.visible = false; }
  onClick(button = 0) { if (button === 0 && this.enabled) this._activate?.(); }
}

class ShopRow extends Control {
  constructor(line, paneWidth, height, basket = false) {
    super();
    this.line = line;
    this.width = paneWidth;
    this.height = height;
    this.acceptMouseInput = true;
    this.contextMenuOnRightClick = true;
    this._isBasket = basket;
    // Keep the original parchment visible beneath a light wash.
    this._sep = new Graphics().roundRect(0, 0, this.width, height - 1, 3)
      .fill({ color: 0xfff0cc, alpha: .58 })
      .rect(0, height - 1, this.width, 1).fill({ color: 0x4a3818, alpha: .65 });
    this.node.addChild(this._sep);
    // Hover tint — same warm parchment glow CUO uses on hover.
    this._hoverTint = new Graphics();
    this._hoverTint
      .roundRect(0, 0, this.width, this.height - 1, 2)
      .fill({ color: 0xffefb4, alpha: .7 });
    this._hoverTint.visible = false;
    this.node.addChild(this._hoverTint);
    this._pic = new ItemPic(line.itemId ?? 0, { hue: line.hue || 0, maxWidth: 30, maxHeight: 30 });
    this._pic.setPosition(basket ? 42 : 1, Math.floor((height - 30) / 2));
    this._pic.acceptMouseInput = false;
    this.add(this._pic);
    // Dark ink and measured ellipsis keep descriptions on the parchment.
    this._desc = new Label('', { fontSize: 14, fontWeight: 700, hue: INK });
    this._desc.setPosition(basket ? 74 : 33, 0);
    this._desc.acceptMouseInput = false;
    this.add(this._desc);
    this._price = new Label('', { fontSize: 13, fontWeight: 600, hue: PRICE_INK });
    this._price.setPosition(this._desc.x, height / 2);
    this._price.acceptMouseInput = false;
    this.add(this._price);
    this._quantity = new Label('', { fontSize: 13, fontWeight: 700, hue: INK });
    this.add(this._quantity);
  }
  update(line, onClick, onRightClick, onMax = null) {
    this.line = line;
    if (line.itemId !== undefined) {
      this._pic.node.visible = true;
      this._pic.setItemId(line.itemId);
      this._pic.setHue(line.hue || 0);
    } else {
      this._pic.node.visible = false;
    }
    if (!this._isBasket) this.setQty(line.amount ?? 1);
    const textEdge = this._isBasket ? this.width - 3 : this._quantity.x - 6;
    fitLabel(this._desc, line.description ?? line.name ?? '?', textEdge - this._desc.x);
    const history = Array.isArray(line.priceHistory) ? line.priceHistory : [];
    const prices = history.map((entry) => entry.price >>> 0);
    const range = prices.length > 1 ? ` · ${Math.min(...prices)}–${Math.max(...prices)}` : '';
    const cost = `${line.price >>> 0} gp`;
    const width = this.width - this._price.x - 3;
    this._price.setText(cost + range);
    if (this._price.width > width) fitNumber(this._price, cost, width);
    else this._price.node.scale.x = 1;
    this._onClick = onClick;
    this._onRightClick = onRightClick;
    this._onMax = onMax;
    this._hoverTint.visible = false;
    this.visible = true;
    this.node.visible = true;
  }
  setQty(qty) {
    fitNumber(this._quantity, qty, 40);
    const width = Math.min(40, this._quantity.width);
    this._quantity.setPosition(this._isBasket ? Math.round((42 - width) / 2) : this.width - width - 4, 1);
  }
  onMouseEnter(e) {
    this._hoverTint.visible = true;
    if (this.line?.serial) {
      tooltips.showImmediate?.(
        this.line.serial,
        e?.global?.x ?? 0,
        e?.global?.y ?? 0,
        this.line.description ?? this.line.name ?? 'item',
      );
    }
  }
  onMouseLeave() { this._hoverTint.visible = false; tooltips.scheduleHide?.(280); }
  onMouseDown(button, _lx, _ly, event) {
    if (button === 2) this._onRightClick?.(event);
    else              this._onClick?.(event);
  }
  onDoubleClick() { this._onMax?.(); }
}

class BaseShopGump extends Gump {
  constructor({ title, vendor, items, isSell }) {
    super();
    this.title = title;
    this.vendor = vendor >>> 0;
    this.items = items;
    this.isSell = isSell;
    const minimum = Math.min(18, Number(profile.get('ui.minTextPx')) || 10);
    this._rowHeight = Math.max(36, 2 * Math.ceil(minimum * 1.28));
    this._basket = new Map();
    this._basketRows = new Map();
    this._basketRowPool = [];
    this._basketSeen = new Set();
    this._stockRows = [];
    this._stockRowPool = [];
    this._unsubs = [];
    this._favoriteIds = new Set(readStored(VENDOR_FAVORITES_KEY, []).map(Number));
    this._priceHistory = readStored(VENDOR_HISTORY_KEY, {});
    this._favoritesOnly = false;
    for (const line of items) {
      const id = line.itemId | 0;
      if (!id || !Number.isFinite(line.price)) continue;
      const history = Array.isArray(this._priceHistory[id]) ? this._priceHistory[id] : [];
      this._priceHistory[id] = [...history, { price: line.price >>> 0, at: Date.now() }].slice(-20);
      line.priceHistory = this._priceHistory[id];
    }
    writeStored(VENDOR_HISTORY_KEY, this._priceHistory);

    this.canMove = true;
    this.canClose = true;
    this.canCloseWithEsc = true;
    this.canCloseWithRMB = true;
    this.setSize(LEFT_W + GAP + RIGHT_W, FRAME_Y + LEFT_H);
    this.setPosition(80, 80);

    this._buildFrames();
    this._buildHeader();
    this._buildPanes();
    this._buildButtons();
    this._unsubs.push(watchHudLayout(this, () => fitHud(this)));
    this._unsubs.push(bus.on('shop:close', ({ serial } = {}) => {
      if (!serial || (serial >>> 0) === this.vendor) this.close();
    }));
    this._unsubs.push(bus.on('message:journal', ({ text } = {}) => this._onTransactionMessage(text)));
  }

  get type() { return this.isSell ? 'sell-shop' : 'buy-shop'; }
  get positionKey() { return this.type; }

  /** Mount the canonical CUO frame sprites. Sell variant uses 0x0872 /
   *  0x0873 instead — the art is the same wooden chrome with subtle
   *  hue / title-strip differences. Both panes are draggable via their
   *  top borders. */
  _buildFrames() {
    const leftBg  = this.isSell ? 0x0872 : 0x0870;
    const rightBg = this.isSell ? 0x0873 : 0x0871;
    this._leftFrame = new GumpPic(leftBg, { width: LEFT_W, height: LEFT_H });
    this._leftFrame.acceptMouseInput = true;
    this._leftFrame.isDragHandle = true;
    this._leftFrame.setPosition(0, FRAME_Y);
    this.add(this._leftFrame);
    this._rightFrame = new GumpPic(rightBg, { width: RIGHT_W, height: RIGHT_H });
    this._rightFrame.acceptMouseInput = true;
    this._rightFrame.isDragHandle = true;
    // Right pane sits at the right of the left pane, vertically aligned
    // to the top so the title strips line up.
    this._rightFrame.setPosition(LEFT_W + GAP, FRAME_Y);
    this.add(this._rightFrame);
  }

  /** Keep auxiliary controls above the native titles and column headings. */
  _buildHeader() {
    this._search = new TextInput({
      width: 151, height: 28, placeholder: 'Filter items…', placeholderHue: 0xcac1ab, fontSize: 14,
    });
    this._search.setPosition(32, 0);
    this._search.onChange = () => this._renderStock();
    this.add(this._search);

    const favorites = new Button({
      normalGumpId: 0, pressedGumpId: 0, width: 60, height: 28, appearance: 'originals',
      label: '★ All', flat: true, action: ButtonAction.Activate,
    });
    favorites.setPosition(187, 0);
    favorites.onClick = () => {
      this._favoritesOnly = !this._favoritesOnly;
      favorites.setLabel(this._favoritesOnly ? '★ Only' : '★ All');
      this._renderStock();
    };
    this.add(favorites);
    this._favoritesButton = favorites;
    if (!this.isSell && this.items.some(it => wearable(staticEntry(assets.tiledata, it.itemId)?.layer))) {
      const sample = new Button({ width: 56, height: 28, appearance: 'originals', flat: true,
        label: 'Try on', action: ButtonAction.Activate });
      sample.setPosition(252, 0);
      sample.onClick = () => {
        this._tryMode = !this._tryMode;
        sample.selected = this._tryMode;
        sample.setLabel(this._tryMode ? 'Done' : 'Try on');
        if (this._tryMode) bus.emit('chat:system', { text: 'Choose a wearable item to preview. Click Done to resume shopping.' });
      };
      this.add(sample);
    }

    const qtyLabel = new Label('Qty', { fontSize: 14, fontWeight: 700, stroke: 'contrast' });
    qtyLabel.setPosition(LEFT_W + GAP + 24, 4);
    this.add(qtyLabel);
    this._qtyInput = new TextInput({ width: 62, height: 28, value: '1', maxLength: 5, fontSize: 14 });
    this._qtyInput.setPosition(LEFT_W + GAP + 60, 0);
    this._qtyInput.onSubmit = () => this._applySelectedQuantity();
    this.add(this._qtyInput);
    this._quantityButton = new Button({
      normalGumpId: 0, pressedGumpId: 0, width: 58, height: 28, appearance: 'originals',
      label: 'Set', flat: true, action: ButtonAction.Activate,
    });
    this._quantityButton.setPosition(LEFT_W + GAP + 126, 0);
    this._quantityButton.onClick = () => this._applySelectedQuantity();
    this.add(this._quantityButton);
    const max = new Button({
      normalGumpId: 0, pressedGumpId: 0, width: 58, height: 28, appearance: 'originals',
      label: 'Max', flat: true, action: ButtonAction.Activate,
    });
    max.setPosition(LEFT_W + GAP + 188, 0);
    max.onClick = () => this._applySelectedQuantity(true);
    this.add(max);
    this._maxButton = max;
  }

  _buildPanes() {
    // ---- LEFT — vendor stock ------------------------------------------
    this._left = new ScrollArea({ width: LEFT_INNER_W, height: LEFT_INNER_H,
      scrollbarHeight: LEFT_TRACK_H, scrollbarBackground: false, autoHideScrollbar: true });
    this._left.setPosition(LEFT_INNER_X, LEFT_INNER_Y);
    this.add(this._left);
    this._left.onScroll = () => this._renderStock();
    this._renderStock();

    // ---- RIGHT — basket ----------------------------------------------
    this._right = new ScrollArea({ width: RIGHT_INNER_W, height: RIGHT_INNER_H,
      scrollbarBackground: false, autoHideScrollbar: true });
    this._right.setPosition(LEFT_W + GAP + RIGHT_INNER_X, RIGHT_INNER_Y);
    this.add(this._right);
    this._refreshBasket();
    for (const [area, origin, down] of [[this._left, 0, 191], [this._right, LEFT_W + GAP, 155]]) {
      for (const [y, direction] of [[46, -1], [down, 1]]) {
        const arrow = new ShopAction(18, 16, () => area.scrollBy(direction * (this._rowHeight + 2)));
        arrow.setPosition(origin + 233, FRAME_Y + y);
        this.add(arrow);
      }
    }
  }

  _lineKey(line) {
    return line.serial != null
      ? `s:${line.serial >>> 0}`
      : `i:${line.itemId ?? 0}:${line.hue ?? 0}:${line.description ?? line.name ?? ''}:${line.price ?? 0}`;
  }

  _renderStock() {
    if (!this._left || this._left.node?.destroyed) return;
    for (const row of this._stockRows) {
      row.node.visible = false;
      this._stockRowPool.push(row);
    }
    this._stockRows.length = 0;
    const query = this._search?.value?.trim().toLocaleLowerCase() ?? '';
    const items = this.items.filter((line) => {
      const name = String(line.description ?? line.name ?? '').toLocaleLowerCase();
      const validSell = !this.isSell || !!line.serial;
      const favorite = this._favoriteIds.has(line.itemId | 0);
      return validSell && (!this._favoritesOnly || favorite) && (!query || name.includes(query));
    }).sort((a, b) => Number(this._favoriteIds.has(b.itemId | 0)) - Number(this._favoriteIds.has(a.itemId | 0)));
    const window = calculateVirtualWindow({
      scrollY: this._left.scrollY,
      viewportSize: LEFT_INNER_H,
      itemSize: this._rowHeight + 2,
      itemCount: items.length,
      overscan: 2,
    });
    this._left.beginBulkUpdate();
    for (let index = window.start; index < window.end; index++) {
      const it = items[index];
      const row = this._stockRowPool.pop() ?? new ShopRow(it, this._left.contentWidth, this._rowHeight);
      row.update(it,
        (e) => {
          if (!this._tryMode) return this._addToBasket(it, e?.shiftKey || e?.shift ? 5 : 1);
          if (wearable(staticEntry(assets.tiledata, it.itemId)?.layer)) bus.emit('ui:fitting-room', { shop: it });
          else bus.emit('chat:system', { text: 'Choose a wearable item to preview.' });
        },
        () => this._toggleFavorite(it),
        () => { if (!this._tryMode) this._setBasketQuantity(it, it.amount ?? 1); });
      row.setPosition(0, index * (this._rowHeight + 2));
      if (!row.parent) this._left.add(row);
      this._stockRows.push(row);
    }
    this._left.endBulkUpdate();
    this._left.setContentHeight(items.length * (this._rowHeight + 2));
  }

  _toggleFavorite(line) {
    const id = line.itemId | 0;
    if (!id) return;
    if (this._favoriteIds.has(id)) this._favoriteIds.delete(id);
    else this._favoriteIds.add(id);
    writeStored(VENDOR_FAVORITES_KEY, [...this._favoriteIds]);
    this._renderStock();
  }

  _setBasketQuantity(line, quantity) {
    if (this._submitting) return;
    const available = Math.max(0, Math.min(0xffff, Number(line.amount ?? 1) | 0));
    const qty = Math.max(0, Math.min(available, quantity | 0));
    const key = this._lineKey(line);
    if (qty <= 0) this._basket.delete(key);
    else this._basket.set(key, { line, qty });
    this._selectedBasketKey = key;
    this._qtyInput?.setValue?.(String(Math.max(1, qty)), { silent: true });
    this._refreshBasket();
  }

  _applySelectedQuantity(max = false) {
    const entry = this._basket.get(this._selectedBasketKey);
    if (!entry) return;
    const qty = max ? (entry.line.amount ?? 1) : Number.parseInt(this._qtyInput.value, 10);
    this._setBasketQuantity(entry.line, Number.isFinite(qty) ? qty : entry.qty);
  }

  _buildButtons() {
    const origin = LEFT_W + GAP;
    this._acceptButton = new ShopAction(84, 36, () => this._submit());
    this._acceptButton.setPosition(origin + 30, FRAME_Y + 198);
    this.add(this._acceptButton);
    this._clearButton = new ShopAction(45, 36, () => {
      if (this._submitting) return;
      this._basket.clear();
      this._selectedBasketKey = null;
      this._refreshBasket();
    });
    this._clearButton.setPosition(origin + 200, FRAME_Y + 198);
    this.add(this._clearButton);

    // Native Total/Gold headings are already printed on the parchment.
    // Put bounded values beneath them, clear of the seals and action line.
    this._totalLabel = new Label('0', { fontSize: 14, fontWeight: 700, hue: INK });
    this._totalLabel.setPosition(origin + (this.isSell ? 148 : 32), FRAME_Y + 180);
    this.add(this._totalLabel);
    if (!this.isSell) {
      this._goldLabel = new Label('—', { fontSize: 14, fontWeight: 700, hue: INK });
      this._goldLabel.setPosition(origin + 118, FRAME_Y + 180);
      this.add(this._goldLabel);
    }
    this._resultLabel = new Label('', { fontSize: 14, fontWeight: 600, hue: 0xd9f4be, stroke: 'contrast', maxWidth: RIGHT_INNER_W, wordWrap: true });
    this._resultLabel.setPosition(origin + 24, FRAME_Y + RIGHT_H + 8);
    this.add(this._resultLabel);
    this._refreshBasket();
  }

  _addToBasket(line, qty) {
    if (this._submitting) return;
    const key = this._lineKey(line);
    const available = Math.max(0, Math.min(0xffff, Number(line.amount ?? 1) | 0));
    if (available <= 0) return;
    const cur = this._basket.get(key);
    const next = Math.max(0, Math.min(available, (cur?.qty ?? 0) + Math.max(1, qty | 0)));
    if (cur) cur.qty = next;
    else     this._basket.set(key, { line, qty: next });
    this._selectedBasketKey = key;
    this._qtyInput?.setValue?.(String(next), { silent: true });
    this._refreshBasket();
  }

  _removeFromBasket(key, all) {
    if (this._submitting) return;
    const cur = this._basket.get(key);
    if (!cur) return;
    if (all || cur.qty <= 1) this._basket.delete(key);
    else                     cur.qty--;
    this._refreshBasket();
  }

  _refreshBasket() {
    const seen = this._basketSeen;
    seen.clear();
    // 0x74 quotes unsigned 32-bit unit prices. A basket of full stacks
    // can exceed Number.MAX_SAFE_INTEGER even with legal UO quantities.
    let total = 0n;
    let y = 0;
    for (const [key, entry] of this._basket) {
      seen.add(key);
      total += BigInt(entry.qty) * BigInt(entry.line.price >>> 0);
      let row = this._basketRows.get(key);
      if (!row) {
        row = this._basketRowPool.pop() ?? new ShopRow(entry.line, this._right.contentWidth, this._rowHeight, true);
        this._basketRows.set(key, row);
        if (!row.parent) this._right.add(row);
      }
      row.update(entry.line,
        () => {
          if (this._submitting) return;
          this._selectedBasketKey = key;
          this._qtyInput?.setValue?.(String(entry.qty), { silent: true });
        },
        () => this._removeFromBasket(key, true),
        () => this._setBasketQuantity(entry.line, entry.line.amount ?? 1));
      row.setQty(entry.qty);
      row.setPosition(0, y);
      y += this._rowHeight + 2;
    }
    for (const [key, row] of this._basketRows) {
      if (seen.has(key)) continue;
      row.visible = false;
      row.node.visible = false;
      this._basketRows.delete(key);
      this._basketRowPool.push(row);
    }
    seen.clear();
    this._right.setContentHeight(y);
    if (this._totalLabel) {
      const gold = world.player?.gold;
      fitNumber(this._totalLabel, total, this.isSell ? 95 : 80);
      this._totalLabel.setHue?.(!this.isSell && Number.isFinite(gold) && total > gold ? 0x841d13 : INK);
      if (this._goldLabel) fitNumber(this._goldLabel, Number.isFinite(gold) ? gold : '—', 118);
    }
  }

  _submit() {
    if (this._submitting) return;
    const picks = [];
    for (const { line, qty } of this._basket.values()) {
      if (line.serial) picks.push({ serial: line.serial, amount: qty });
    }
    if (picks.length === 0) { this._resultLabel?.setText?.('Select at least one item.'); return; }
    try {
      const pkt = this.isSell
        ? buildSellRequest(this.vendor, picks)
        : buildBuyRequest (this.vendor, picks);
      if (net.send(pkt) === false) {
        this._resultLabel?.setText?.('Connection closed. Reconnect before trading.');
        return;
      }
      this._submittedBasket = [...this._basket.values()].map(({ line, qty }) => ({ line, qty }));
      this._setSubmitting(true);
      this._resultLabel?.setText?.('Waiting for the server…');
    } catch (e) { console.error('[shop] submit failed', e); }
  }

  _setSubmitting(value) {
    this._submitting = value;
    for (const control of [this._acceptButton, this._clearButton, this._quantityButton, this._maxButton, this._qtyInput]) {
      control.enabled = !value;
      control.acceptMouseInput = !value;
      control.node.alpha = value ? 0.55 : 1;
    }
  }

  _onTransactionMessage(text) {
    if (!this._submitting || typeof text !== 'string') return;
    const lower = text.toLowerCase();
    const relevant = lower.includes('goods are yours') || lower.includes('out of stock')
      || lower.includes('you need ') || lower.includes('you receive ')
      || lower.includes('granted free');
    if (!relevant) return;
    this._resultLabel?.setText?.(text.replace(/^\[system\]\s*/i, ''));
    const success = lower.includes('goods are yours') || lower.includes('granted free') || lower.includes('you receive ');
    if (success) {
      for (const { line, qty } of this._submittedBasket ?? []) {
        line.amount = Math.max(0, (line.amount ?? 1) - qty);
      }
      this.items = this.items.filter((line) => (line.amount ?? 1) > 0);
      this._basket.clear();
      this._refreshBasket();
      this._renderStock();
    }
    this._submittedBasket = null;
    this._setSubmitting(false);
  }

  dispose() {
    for (const u of this._unsubs ?? []) u?.();
    this._stockRows.length = 0;
    for (const row of this._stockRowPool) row.dispose?.();
    this._stockRowPool.length = 0;
    this._basketRows.clear();
    this._basketRowPool.length = 0;
    super.dispose();
  }
}

export class BuyShopGump extends BaseShopGump {
  constructor(info) { super({ title: 'Buy', isSell: false, ...info }); }
}
export class SellShopGump extends BaseShopGump {
  constructor(info) {
    super({ title: 'Sell', isSell: true, ...info });
    // Subscribe to the global drag-drop bus: when the held item gets
    // dropped over THIS sell-shop window, append it to the basket. The
    // CUO behaviour: drop a stack from your pack on the sell pane →
    // basket entry with the vendor's quoted buy-back price.
    const unsub = bus.on('drag:dropped-on-sell', ({ item, sellGump }) => {
      if (sellGump !== this) return;
      this._addToBasket({
        serial: item.serial, name: item.name ?? 'item',
        amount: item.amount ?? 1, price: item.sellPrice ?? 0,
      }, item.amount ?? 1);
    });
    if (typeof unsub === 'function') this._unsubs.push(unsub);
  }
  /** Test whether `(sx, sy)` falls inside the right (basket) pane. The
   *  drag-drop manager calls this to decide which gump owns the drop. */
  hitsSellPane(sx, sy) {
    const rx = (this.x | 0) + LEFT_W + GAP;
    const ry = (this.y | 0) + FRAME_Y;
    return sx >= rx && sx < rx + RIGHT_W && sy >= ry && sy < ry + RIGHT_H;
  }
}
