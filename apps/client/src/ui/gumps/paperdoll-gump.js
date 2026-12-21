// PaperdollGump — equipment and classic views share one set of native
// UO layers, fitted originals and server interactions.
//
// Render stack (bottom -> top):
//   1. Frame, then body image (gump 0x000C male / 0x000D female / etc.)
//   2. One paperdoll-equipment gump per equipped layer (gumpId from
//      Equipconv.def -> `eq.gump`, fallback to `itemId + 50000`)
//   3. Title (mob name)
//   4. Action buttons and equipment controls
//
// Drag to lift. A held item always chooses its own layer on release.

import { Graphics } from 'pixi.js';
import { Gump } from '../gump.js';
import { GumpPic } from '../controls/gump-pic.js';
import { PaperDollInteractable } from '../controls/paper-doll-interactable.js';
import { PaperdollGear } from '../controls/paperdoll-gear.js';
import { PaperdollAction } from '../controls/paperdoll-action.js';
import { Label } from '../controls/label.js';
import { fitLabel } from '../fit-label.js';
import { Button, ButtonAction } from '../controls/button.js';
import { drawOriginalsPlaque, ORIGINALS_INK, ORIGINALS_SERIF, OriginalsPaperdollFrame,
  paperdollChromeLayout } from '../originals-chrome.js';
import { bus } from '../../core/event-bus.js';
import { world } from '../../world/world.js';
import { paperdollWearer } from '../../world/costumes.js';
import { dragDrop } from '../../managers/drag-drop.js';
import { targetManager } from '../../managers/target-manager.js';
import { clientGumpDefinitions } from '../../managers/client-gump-definitions.js';
import { tooltips } from '../../managers/tooltip-manager.js';
import { assets } from '../../assets/asset-manager.js';
import { equipmentPaperdollGump } from '../../assets/equipment-art.js';
import { paperdollItemId } from '../../assets/equipment-presentation.js';
import { isCanonicalPaperdollRegistration } from '../../assets/original-art-index.js';
import { canonicalPaperdollFitDescriptor, fittedPaperdollTexture, hasCharacterPaperdoll, originalPaperdollFit,
  originalPaperdollFitKey, originalPaperdollWearer, originalsPaperdollFitDescriptor,
  paperdollStack, standardPaperdollFitDescriptor } from '../../assets/originals-wearable-fit.js';
import { net } from '../../net/net-client.js';
import { buildProfileRequest } from '../../net/outgoing.js';
import { hidesPaperdollMainHand } from './paperdoll-hand-layers.js';
import { FolioButton } from './folio-controls.js';
import { paperdollLayerOrder, LAYER_BACKPACK, LAYER_CLOAK, LAYER_FACE, LAYER_GLOVES,
  LAYER_HAIR, LAYER_HELM, LAYER_LEGS, LAYER_ONE_HANDED, LAYER_PANTS, LAYER_ROBE, LAYER_SHIRT, LAYER_SHOES,
  LAYER_TWO_HANDED } from '../../shared/layers.js';
import { isLayerCovered as layerCovered } from '../../renderer/mobile-layer-order.js';
import { paperdollBodyGump } from '../../shared/bodies.js';
import { staticFlags } from '../../shared/tiledata.js';
import { FLAG_PARTIAL_HUE } from '../../shared/tiledata-flags.js';

// CUO paperdoll is composed in two passes (PaperDollGump.cs:121 +
// PaperDollInteractable.cs:125-168):
//   1. Frame  → 0x07D0 player / 0x07D1 other  (262×324 parchment+border)
//   2. Body   → 0x000C male / 0x000D female   (semi-naked silhouette,
//                                               drawn at offset 8,19)
//   3. Equipment gumps on top of the body
//   4. Buttons (Options / Logout / Journal / Skills / etc.)
// The frame alone is just an empty parchment — without (2) you see the
// brass border with nothing inside.
function pickFrameGump(mob) {
  return (mob?.serial === world.player?.serial) ? 0x07D0 : 0x07D1;
}
const BODY_OFFSET_X = 8;
const BODY_OFFSET_Y = 19;
const BACKPACK_SLOT = { x: 134, y: 225, width: 48, height: 42 };
const PAPERDOLL_VIEW = 'uo.paperdollView';

function prefersClassicView() {
  try { return globalThis.localStorage?.getItem(PAPERDOLL_VIEW) === 'classic'; }
  catch { return false; }
}

export function isLayerCovered(mob, layer, statics = assets.tiledata?.statics,
  character = hasCharacterPaperdoll(assets, mob?.body, mob?.equipment)) {
  if (character) {
    // Frontal leggings end at the ankle. Hoods and helmets specify their
    // own hair masks in the plate manifest, independent of the native robe.
    if (layer === LAYER_SHOES || layer === LAYER_HAIR || layer === LAYER_HELM) return false;
    // Vendors can wear an apron in the robe slot with a visible shirt,
    // vest, sleeves and trousers underneath.
    const robe = mob.equipment.get(LAYER_ROBE)?.itemId;
    if (robe === 0x153b || robe === 0x153d) return layerCovered(mob, layer, statics, ~(1 << LAYER_ROBE));
  }
  return layerCovered(mob, layer, statics);
}

/** Resolve the same equipment gump for the paperdoll, preview and dialog. */
export function resolveEquipGumpId(body, itemOrId) {
  return equipmentPaperdollGump(assets, body, itemOrId);
}

export function paperdollEquipment(mob, preview = null) {
  const desired = [];
  const statics = assets.tiledata?.statics;
  const item = layer => preview?.layer === layer ? preview.equipment : mob.equipment.get(layer);
  // Coverage and ordering follow the visible clothes. The controls below
  // retain the actual equipped object, including its pickup graphic.
  let view = mob;
  if (assets.graphicsVersion === 'originals') for (const [layer, eq] of mob.equipment) {
    const itemId = paperdollItemId(eq);
    if (itemId === eq.itemId) continue;
    if (view === mob) view = { body: mob.body, equipment: new Map(mob.equipment) };
    view.equipment.set(layer, { ...eq, itemId });
  }
  const get = layer => view.equipment.get(layer);
  const bodyGump = paperdollBodyGump(mob.body);
  const altTorso = bodyGump === 0x000D || bodyGump === 0x000F || bodyGump === 0x0299 || bodyGump === 0x029A;
  const order = paperdollLayerOrder(layer => statics?.[paperdollItemId(item(layer), assets.graphicsVersion)]?.animId | 0, altTorso);
  const character = hasCharacterPaperdoll(assets, mob.body, mob.equipment);
  if (character && item(LAYER_LEGS) && item(LAYER_SHOES)) {
    order.splice(order.indexOf(LAYER_SHOES), 1);
    order.splice(order.indexOf(LAYER_LEGS) + 1, 0, LAYER_SHOES);
  }
  const hideOneHand = hidesPaperdollMainHand(get(LAYER_ONE_HANDED), get(LAYER_TWO_HANDED), statics);
  // The backpack is the final pass. Fitted outfits can dock it on the panel.
  for (const layer of [...order, LAYER_BACKPACK]) {
    const eq = item(layer);
    if (!eq) continue;
    const hidden = (layer === LAYER_ONE_HANDED && hideOneHand) || (get(layer) && layerCovered(view, layer, statics));
    if (hidden && (!character || isLayerCovered(view, layer, statics, true))) continue;
    const gumpId = resolveEquipGumpId(mob.body, eq);
    // A compact plate can be addressed solely by slot and item, even if
    // TileData or the native atlas has no paperdoll for it.
    if (!gumpId && (!character || layer === LAYER_BACKPACK || layer === LAYER_FACE
      || !Number.isInteger(eq.itemId) || eq.itemId < 1 || eq.itemId > 0xffff)) continue;
    desired.push({ layer, eq, gumpId, ...((hidden || !gumpId) && { characterOnly: true }) });
  }
  return desired;
}

function showPlate(pic, visible) {
  if ((pic.visible !== false) === visible) return;
  pic.visible = visible;
  pic._applyPageVisibility();
}

export function figureParts(bodyGump, worn) {
  return [bodyGump, ...worn.map(({ gumpId, eq, layer, characterOnly }) => ({ gumpId, itemId: eq.itemId, layer, characterOnly }))];
}

export class PaperdollGump extends Gump {
  constructor(mobileSerial, opts = {}) {
    super();
    this.mobileSerial = mobileSerial >>> 0;
    this._hueRenderer = opts.renderer ?? null;
    this.canMove = true;
    this.canClose = true;
    const player = this.mobileSerial === world.player?.serial;
    const originals = assets.graphicsVersion === 'originals';
    const expanded = player && !(opts.classicView ?? prefersClassicView());
    // Equipment sprites are inserted ahead of the title. Keep all selectors
    // independent of their count and separate the three distinct layouts.
    const prefix = this._layoutPrefix = expanded ? '' : player ? 'classic-' : 'npc-';
    const chrome = this._chrome = expanded || (!player && originals) ? paperdollChromeLayout(player, originals) : null;
    this.setPosition(opts.x ?? 80, opts.y ?? 80);
    this.setSize(chrome?.width ?? 262, chrome?.height ?? 324);
    // Restore the user's last-known paperdoll position (per-mobile if
    // a mob serial was supplied, else global).
    this.restorePosition();
    /** @type {Map<number, GumpPic>} */
    this._slots = new Map();
    this._equipmentSerials = new Set();

    const mob = paperdollWearer(world.mobiles.get(this.mobileSerial));
    this._canonicalPaperdollFile = canonicalPaperdollFitDescriptor(assets, originalPaperdollWearer(assets, mob?.body, mob?.equipment));
    this._loadPaperdollTexture = id => {
      if (!id) return Promise.resolve(null);
      return this._canonicalPaperdollFile ? assets.gumpTexture(id, { classic: true }) : assets.gumpTexture(id);
    };
    // Frame (parchment + brass border + empty centre).
    this._frame = chrome ? new OriginalsPaperdollFrame(chrome)
      : new GumpPic(pickFrameGump(mob), { width: 262, height: 324 });
    this._frame.setLayoutId(prefix + 'window-background');
    this._frame.setPosition(0, 0);
    this._frame.acceptMouseInput = true;
    this._frame.isDragHandle = true;
    this.add(this._frame);
    // Body silhouette inside the frame.
    this._body = new GumpPic(paperdollBodyGump(mob?.body), {
      hue: mob?.hue ?? 0, partialHue: true, highResolutionHue: true, hueRenderer: this._hueRenderer,
      loadTexture: this._loadPaperdollTexture,
    });
    this._body.setLayoutId(prefix + 'portrait');
    this._body.setPosition(chrome?.body?.x ?? BODY_OFFSET_X, chrome?.body?.y ?? BODY_OFFSET_Y);
    this._body.acceptMouseInput = true;
    // Equip-on-drop helper. Used by both the body silhouette and the
    // frame so the user can drop the held item ANYWHERE on the
    // paperdoll — body, parchment border, behind a half-transparent
    // overlay — and still get a clean equip. The user reported that
    // "items can be taken off but not put back": the body silhouette
    // alone caught most clicks, but with pixel-check on the equipment
    // overlays a click that landed on a transparent pixel of, say,
    // pants would fall through to the FRAME (which had no handler) and
    // do nothing. Wiring the same handler on both surfaces makes drop
    // work no matter where on the paperdoll you click.
    const equipFromHeld = this._equipFromHeld = () => {
      if (!dragDrop.isHolding()) return;
      // Audit #38 P3 #9 — CUO `PaperDollGump` only routes equip-on-drop
      // when the paperdoll's serial matches `World.Player`. Other-mob
      // paperdolls (opened via "Open Paperdoll" context menu on a
      // player / NPC) shouldn't auto-equip; server rejects but the
      // local visual feedback (held cursor cleared) was misleading.
      if (this.mobileSerial !== world.player?.serial) {
        bus.emit('chat:system', { text: 'You cannot equip items on someone else.' });
        return;
      }
      const held = dragDrop.held;
      // Layer resolution priority:
      //   1. dragDrop.held.layer  — set by the lift caller when known
      //      (paperdoll re-equip remembers the originating slot).
      //   2. tiledata.statics[itemId].layer — canonical UO mapping
      //      from art id to wear-slot. This is the path for clothes
      //      lifted out of a backpack for the first time.
      //   3. world.items[serial].layer — last-resort (item still
      //      tracked locally even though it left a container).
      let layer = (held.layer | 0)
               || (assets.tiledata?.statics?.[held.itemId]?.layer | 0);
      if (!layer) {
        const wi = world.items.get(held.serial >>> 0);
        layer = (wi?.layer | 0);
      }
      if (layer > 0 && layer !== 21) {
        dragDrop.dropToEquip(this.mobileSerial, layer);
      } else {
        bus.emit('chat:system', { text: `Cannot determine equip slot for itemId 0x${(held.itemId | 0).toString(16)}.` });
      }
    };
    this._body.onClick = equipFromHeld;
    // Audit rev.4 P2 — skin-hue picker via dbl-click. CUO
    // `PaperDollInteractable` opens a hue dialog on body double-click;
    // we provide the same via a small DOM picker. Only the local
    // player's paperdoll responds (CUO behavior).
    this._body.onDoubleClick = () => {
      if (this.mobileSerial !== world.player?.serial) return;
      this._openSkinHuePicker();
    };
    // Drag-from-pack drop: when the user mouse-downs on an item in a
    // container, drags onto the body, and releases — UIManager fires
    // `onDrop` on the body. equipFromHeld is the same handler as
    // click-to-drop, so both gestures work.
    this._body.onDrop  = equipFromHeld;
    // Gump-level fallback — UIManager walks the parent chain looking
    // for `onDrop` when the directly-hit control has none. Equipment
    // slot GumpPics (the per-layer overlays added in `_refresh`) DON'T
    // set `onDrop`, so a drop landing exactly on a worn item (e.g.
    // existing robe sprite) would fall through to the gump → no onDrop
    // → world drop, instead of returning to the backpack on failure.
    // Mounting equipFromHeld at the gump
    // root means any drop inside the paperdoll bounds routes to equip,
    // and a failed equip bounces via the server's 0x27 PickUpRejected.
    this.onDrop = equipFromHeld;
    // Hover-preview hook — ghost overlay shows the user where the
    // currently-held item would land if they release here. See the
    // `_showPreview / _hidePreview` pair below.
    this._body.onMouseEnter = () => this._showPreview();
    this._body.onMouseLeave = () => this._hidePreview();
    this.add(this._body);
    // Frame absorbs equip drops too (see comment above). Note: the
    // frame is also `isDragHandle = true`, so a normal mouse-drag still
    // moves the gump — onClick only fires for short clicks (no drag),
    // which matches the "I want to drop here" intent.
    this._frame.onClick = equipFromHeld;
    this._frame.onDrop  = equipFromHeld;
    this._frame.onMouseEnter = () => this._showPreview();
    this._frame.onMouseLeave = () => this._hidePreview();

    this._nameBounds = chrome?.name ?? (originals
      ? { x: 39, y: 267, w: 184, h: 27 }
      : { x: 31, y: 270, w: player ? 121 : 200, h: 26 });
    this._title = new Label('', chrome
      ? { fontSize: expanded ? 20 : 16, font: ORIGINALS_SERIF, fontWeight: 600, hue: ORIGINALS_INK, stroke: true }
      : { fontSize: 16, fontWeight: 700, hue: ORIGINALS_INK });
    if (!chrome) {
      // An inset on top of the original stone plaque keeps the name legible
      // even when a notoriety colour is close to the texture behind it.
      const { w, h } = this._nameBounds;
      this._namePlate = new Graphics().roundRect(.5, .5, w - 1, h - 1, 4)
        .fill(0x101b20).stroke({ width: 1, color: 0x997946 });
      this._title.node.addChildAt(this._namePlate, 0);
    }
    this._title.setLayoutId(prefix + 'window-title');
    this._title.setPosition(70, 280);
    this._title.acceptMouseInput = true;
    this._title.isDragHandle = true;
    this._title.onDrop = equipFromHeld;
    this._title.onMouseEnter = (event) => {
      if (event && this._title._cachedText !== this._lastTitle) {
        tooltips.showText(event.clientX, event.clientY, this._lastTitle);
      }
    };
    this._title.onMouseLeave = () => tooltips.scheduleHide(80);
    this.add(this._title);

    // Side button strip — CUO PaperDollGump.cs:121-249. Each gump id
    // triple is (normal, pressed, hover).
    // Local action: dispatch the right `macro:gump` event so the same
    // hotkey + button paths share one toggle implementation.
    this._sideButtons = [];
    if (player) {
      const make = (slot, label, normal, pressed, action, selected = false) => {
        const [x, y, symbol] = chrome?.actions[slot] ?? [185, 44 + 27 * slot];
        const props = { normalGumpId: normal, pressedGumpId: pressed, overGumpId: pressed + 1,
          buttonId: 0, action: ButtonAction.Activate };
        const btn = chrome ? new PaperdollAction({ ...props, symbol, label, width: 89, height: 27,
          quiet: slot < 3, selected }) : new Button(props);
        btn.setLayoutId(prefix + 'action-' + (slot === 6 ? 'war-mode' : label.toLowerCase()));
        btn.setPosition(x, y);
        btn.onClick = chrome ? (button = 0) => { if (button === 0 && btn.enabled) action(); } : action;
        this.add(btn);
        this._sideButtons.push(btn);
        return btn;
      };
      make(0, 'Help', 0x07EF, 0x07F0, () => bus.emit('macro:gump', { kind: 'help' }));
      make(1, 'Options', 0x07D6, 0x07D7, () => bus.emit('macro:gump', { kind: 'options' }));
      make(2, 'Logout', 0x07D9, 0x07DA, () => bus.emit('macro:gump', { kind: 'logout' }));
      make(3, 'Journal', 0x07DC, 0x07DD, () => bus.emit('macro:gump', { kind: 'journal' }));
      make(4, 'Skills', 0x07DF, 0x07E0, () => bus.emit('macro:gump', { kind: 'skills' }));
      // Slot 5: Character Profile — CUO `PaperDollGump.cs:349-354`
      // double-click calls `GameActions.RequestProfile(LocalSerial)`
      // → 0xB8 read request. Server replies with 0xB8 carrying title +
      // body text; existing `profile:open` handler spawns ProfileGump.
      // Audit #32 P2 #5: was a chat-overlay emit which silently
      // dropped the canonical flow. Now actually sends the request.
      make(5, 'Profile', 0x07E2, 0x07E3, () => {
        try { net.send(buildProfileRequest(this.mobileSerial >>> 0)); }
        catch { /* socket transient */ }
      });
      make(7, 'Status', 0x07EB, 0x07EC, () => bus.emit('macro:gump', { kind: 'status' }));
      // Slot 6: war/peace toggle (CUO PaperdollGump.cs:199 PeaceWarToggle).
      // Sprite swap reflects the current war-mode state: 0x07E5 idle ←→
      // 0x07E8 active. Uses the same path as the F key macro.
      // Mobile field is `warMode` (set from FLAG_WARMODE), not
      // `inWarMode` — initial port read the wrong field so the button
      // always rendered the peace sprite.
      const inWar = !!world.mobiles?.get?.(this.mobileSerial)?.warMode;
      this._warButton = make(6, inWar ? 'War' : 'Peace', inWar ? 0x07E8 : 0x07E5,
        inWar ? 0x07E9 : 0x07E6, () => bus.emit('macro:warmode'), inWar);

      const virtueBadge = chrome
        ? new PaperdollAction({ label: 'Virtues', width: 108, height: 34, symbol: 'virtue' })
        : new GumpPic(0x0071);
      virtueBadge.setLayoutId(prefix + 'action-virtues');
      virtueBadge.setPosition(chrome ? 133 : 80, chrome ? 316 : 4);
      const openVirtues = () => bus.emit('macro:gump', { kind: 'virtues' });
      if (chrome) {
        virtueBadge.keyboardFocusable = true;
        virtueBadge.activateOnLeftClick = true;
        virtueBadge.onClick = (button = 0) => { if (button === 0) openVirtues(); };
      } else {
        virtueBadge.node.eventMode = 'static';
        virtueBadge.node.on('pointertap', openVirtues);
      }
      this._virtues = this.add(virtueBadge);
      const view = this._viewToggle = this.add(new PaperdollAction({
        label: expanded ? 'Classic' : 'Gear', width: !expanded && originals ? 64 : 70, height: 24,
        captionSize: expanded ? null : 14,
        symbol: expanded ? 'classic' : 'list', quiet: expanded,
        tooltip: expanded ? 'Use the classic paperdoll' : 'Show equipment slots and vitals',
      }));
      view.setLayoutId(prefix + 'action-view');
      // The originals frame has a free top action slot. The classic
      // frame has room in its much taller name plaque instead.
      if (expanded) view.setPosition(14, 15);
      else if (originals) view.setPosition(185, 15);
      else view.setPosition(154, 271);
      view.onClick = (button = 0) => { if (!button) this._switchView(expanded); };
      if (expanded) {
        this._nameBounds = { ...this._nameBounds, w: 134 };
        const fit = this.add(new FolioButton('Fit', 36, () => bus.emit('ui:fitting-room'), { height: 24 }));
        fit.setLayoutId('action-fitting-room').setPosition(219, 15);
        fit._lbl.setLayoutId('label-fitting-room');
        fit.tooltip = 'Try clothes and dyes in the fitting room';
        this._portraitButtons = new Map();
        for (const [mode, label, tip, id, x] of [
          ['classic', '2D', 'Original equipment layers', 'portrait-classic', 261],
          ['illustrated', 'Art', 'Illustrated portrait', 'portrait-art', 296],
          ['3d', '3D', 'Studio lighting', 'portrait-view', 331],
        ]) {
          const btn = this.add(new FolioButton(label, 33, () => this._showPortrait(mode), { height: 24 }));
          btn.setLayoutId('action-' + id).setPosition(x, 15);
          btn._lbl.setLayoutId('label-' + id);
          btn.tooltip = tip;
          this._portraitButtons.set(mode, btn);
        }
        const close = this.add(new PaperdollAction({
          symbol: 'close', width: 26, height: 24, quiet: true, tooltip: 'Close paperdoll',
        }));
        close.setLayoutId('action-close');
        close.setPosition(370, 15);
        close.onClick = (button = 0) => { if (!button) this.close(); };
      }
      // The legacy 0x07D2 scroll pair is intentionally omitted. In this
      // asset set it is a fixed 19×51 strip that some compressed-atlas
      // backends reported with the page height, stretching a decorative
      // scroll over the whole paperdoll (the tall column in the screenshot).
      // Profile and party remain fully reachable from the labelled side
      // buttons/top bar, so removing duplicate decoration loses no action.
    }

    this._equipmentHooks = {
      onLayoutChanged: () => {
        if (this._gear?.area?.visible && this._portraitRequest) this._showPortrait('classic', false);
        this._applyLayoutOverrides();
      },
      onTarget: (ctrl) => {
        if (!targetManager?.active || dragDrop.isHolding()) return false;
        targetManager.pickEntity({ serial: ctrl.equipment.serial >>> 0, graphic: ctrl.equipment.itemId | 0 });
        return true;
      },
      onDropHeld: (ctrl) => {
        if (!dragDrop.isHolding()) return;
        if (ctrl.isBackpackSlot && this.mobileSerial === world.player?.serial) {
          dragDrop.dropToContainer(ctrl.equipment.serial, 0, 0, 0);
        } else {
          // A robe under the cursor says nothing about the held item's
          // layer. Use the same resolver as the frame and the body.
          equipFromHeld();
        }
      },
      onLift: (ctrl) => {
        if (dragDrop.isHolding() || this.mobileSerial !== world.player?.serial) return;
        const e = ctrl.equipment;
        dragDrop.tryLift({ serial: e.serial, itemId: e.itemId, hue: e.hue, amount: 1, layer: ctrl.layer });
      },
      onUse: (ctrl) => bus.emit('item:use', { serial: ctrl.equipment.serial }),
      onPreviewEnter: () => this._showPreview(),
      onPreviewLeave: () => this._hidePreview(),
    };
    if (expanded) this._gear = this.add(new PaperdollGear(this._equipmentHooks, chrome));
    this._unsubs = [
      bus.on('renderer:context-restored', () => {
        for (const pic of [this._body, ...this._slots.values(), this._preview]) {
          pic?.refreshHueTexture();
        }
      }),
      bus.on('mobile:incoming', (m) => { if (m.serial === this.mobileSerial) this._refresh(); }),
      bus.on('paperdoll:wearer', serial => { if (serial === this.mobileSerial) this._refresh(); }),
      bus.on('mobile:update',   (m) => { if (m.serial === this.mobileSerial) this._refresh(); }),
      // Refresh war/peace button sprite when the mode flips. Without
      // this listener the button stayed locked to whichever sprite was
      // active when the paperdoll was first opened.
      bus.on('player:warmode', ({ warMode }) => {
        if (this.mobileSerial !== world.player?.serial || !this._warButton) return;
        this._warButton.normalGumpId  = warMode ? 0x07E8 : 0x07E5;
        this._warButton.pressedGumpId = warMode ? 0x07E9 : 0x07E6;
        this._warButton.overGumpId    = warMode ? 0x07EA : 0x07E7;
        if (chrome) {
          this._warButton.setLabel(warMode ? 'War' : 'Peace');
          this._warButton.selected = warMode;
          return;
        }
        // `_draw()` calls `_maybeSwapTexture(id)` which awaits the new
        // gump tex and assigns it to the existing sprite — the button
        // image flips in-place as soon as the texture is cached. Don't
        // null `_sprite` here; previous code did and `_mountSprite()`
        // happily added a SECOND sprite on top of the orphaned old one,
        // so the button looked frozen until next paperdoll re-open.
        this._warButton._draw?.();
      }),
      bus.on('mobile:equip',    (i) => { if (i.mobile === this.mobileSerial) this._refresh(); }),
      // 0x1D RemoveEntity strips the serial from `mob.equipment` (see
      // world.removeEntity). Trigger a redraw so the paperdoll gump
      // for the lifted clothing piece disappears immediately instead
      // of lingering until the next 0x78 mobileIncoming.
      bus.on('entity:removed',  ({ serial }) => {
        const s = serial >>> 0;
        if (s === this.mobileSerial || this._equipmentSerials.has(s)) this._refresh();
      }),
      // Drop the hover-preview ghost as soon as the held item leaves
      // the cursor — drop confirmed (drag:dropped), equipped via swap
      // (drag:equipped), or server-rejected (drag:rejected). Otherwise
      // the preview would linger after the user committed the drop.
      bus.on('drag:dropped',  () => this._hidePreview()),
      bus.on('drag:equipped', () => this._hidePreview()),
      bus.on('drag:rejected', () => this._hidePreview()),
    ];
    if (this._gear) {
      for (const event of ['mobile:hp', 'mobile:mana', 'mobile:stamina', 'mobile:attrs', 'mobile:status']) {
        this._unsubs.push(bus.on(event, ({ serial }) => {
          if (serial === this.mobileSerial && world.player?.serial === this.mobileSerial) {
            this._gear.updateStats(world.player);
            this._applyLayoutOverrides();
          }
        }));
      }
      const highlight = held => this._gear.highlight(held?.layer || assets.tiledata?.statics?.[held?.itemId]?.layer);
      highlight(dragDrop.held);
      this._unsubs.push(bus.on('drag:lifted', highlight));
      for (const event of ['drag:dropped', 'drag:equipped', 'drag:rejected']) {
        this._unsubs.push(bus.on(event, () => this._gear.highlight(null)));
      }
      this._unsubs.push(bus.on('ui:viewport-resized', (viewport) => this._fitViewport(viewport)));
    }
    this._refresh();
    if (expanded) {
      let mode;
      try { mode = globalThis.localStorage?.getItem('uo.portraitStyle'); }
      catch { /* Character data can load with browser storage disabled. */ }
      this._showPortrait(this._portraitButtons.has(mode) ? mode : 'classic', false);
    }
  }

  get type() { return 'paperdoll'; }

  restorePosition() {
    super.restorePosition();
    this._fitViewport();
  }

  _fitViewport({ width = globalThis.innerWidth, height = globalThis.innerHeight } = {}) {
    if (!this._chrome?.racks || !width || !height) return;
    const w = width / (this._uiManager?.scale || 1);
    const h = height / (this._uiManager?.scale || 1);
    this.contentScale = Math.min(1, w / this.width, h / this.height);
    this.node.scale.set(this.contentScale);
    this.setPosition(Math.max(0, Math.min(this.x, w - this.width * this.contentScale)),
      Math.max(0, Math.min(this.y, h - this.height * this.contentScale)));
    this._invalidateUiPickCache();
  }

  async _showPortrait(mode, save = true) {
    if (!this._portraitButtons?.has(mode)) return;
    if (save) {
      try { globalThis.localStorage?.setItem('uo.portraitStyle', mode); }
      catch { /* Session-only when storage is disabled. */ }
    }
    for (const [key, btn] of this._portraitButtons) btn.setActive(mode === key);
    if (mode === 'classic') {
      this._portraitRequest = null;
      this._portrait?.dispose();
      this._portrait = null;
      return;
    }
    if (this._gear.area?.visible) this._gear.toggle.onClick();
    const request = this._portraitRequest = {};
    try {
      const { PaperdollPortrait } = await import('./paperdoll-portrait.js');
      if (this._portraitRequest !== request) return;
      if (!this._portrait) {
        this._portrait = this.add(new PaperdollPortrait(this._chrome.portrait, this._equipFromHeld, mode === 'illustrated'));
        this._portrait.update(paperdollWearer(world.mobiles.get(this.mobileSerial)));
        this._applyLayoutOverrides();
      } else this._portrait.setStyle(mode === 'illustrated');
    } catch (error) {
      if (this._portraitRequest === request) this._restoreLayers(error);
    }
  }

  _restoreLayers(error) {
    this._showPortrait('classic', false);
    console.warn('[Paperdoll] Portrait unavailable', error);
    bus.emit('chat:system', { text: 'Could not load this portrait. Restored the original view.' });
  }

  _switchView(classicView) {
    const ui = this._uiManager;
    if (!ui || this.mobileSerial !== world.player?.serial || dragDrop.isHolding()) return;
    try { globalThis.localStorage?.setItem(PAPERDOLL_VIEW, classicView ? 'classic' : 'equipment'); }
    catch { /* The active session still supports switching layouts. */ }
    const next = new PaperdollGump(this.mobileSerial, { classicView, renderer: this._hueRenderer });
    next._toggleKey = this._toggleKey;
    next._reopenFactory = this._reopenFactory;
    this._skipCloseHistory = true;
    ui.removeGump(this);
    ui.addGump(next);
    next.setPosition(this.x, this.y);
    next._fitViewport();
  }

  dispose() {
    this._portraitRequest = null;
    if (this._pendingHide) { clearTimeout(this._pendingHide); this._pendingHide = null; }
    this._clearPreview();
    for (const u of this._unsubs) u();
    super.dispose();
  }

  _applyLayoutOverrides() {
    if (this._clientGumpDefinition) clientGumpDefinitions.applyControls(this);
  }

  _refresh() {
    const mob = paperdollWearer(world.mobiles.get(this.mobileSerial));
    if (this._gear && world.player?.serial !== this.mobileSerial) {
      this.close();
      return;
    }
    this._gear?.update(mob);
    try { this._portrait?.update(mob); }
    catch (error) { this._restoreLayers(error); }
    const titleText = mob?.name || `0x${this.mobileSerial.toString(16)}`;
    const { x, y, w, h } = this._nameBounds;
    if (this._lastTitle !== titleText) {
      this._lastTitle = titleText;
      fitLabel(this._title, titleText, w - 10);
    }
    this._title.setPosition(Math.round(x + (w - this._title.width) / 2),
      Math.round(y + (h - this._title.height) / 2));
    this._namePlate?.position.set(x - this._title.x, y - this._title.y);
    // Notoriety hue on the name strip — same table HealthBarGump uses.
    // CUO `PaperDollGump.cs` colours the title with the same noto hue
    // shown on overhead labels, so an enemy NPC's paperdoll reads orange
    // instead of innocent cream.
    const notoHue = this._chrome ? {
      1: ORIGINALS_INK, 2: 0x9bd5aa, 3: 0xc5c5bf, 4: 0xd7aae9,
      5: 0xe9a372, 6: 0xf18f7e, 7: 0xf2da83,
    } : {
      1: 0xfff0c0, 2: 0x00ff80, 3: 0xc0c0c0, 4: 0xc080ff,
      5: 0xff8030, 6: 0xff4040, 7: 0xfff060,
    };
    if (this._title.setHue) {
      this._title.setHue(notoHue[mob?.notoriety] ?? notoHue[1]);
    }
    // `gumpId` is asynchronous atlas state, not a passive field. Assigning it
    // directly changed the model without replacing the mounted texture, so a
    // refresh racing an earlier open could leave the old frame/body behind.
    // GumpPic owns the generation guard and releases the previous pooled
    // sprite safely through setGumpId().
    this._frame.setGumpId?.(pickFrameGump(mob));
    this._canonicalPaperdollFile = canonicalPaperdollFitDescriptor(assets, originalPaperdollWearer(assets, mob?.body, mob?.equipment));
    this._body.setGumpId(paperdollBodyGump(mob?.body));
    this._body.setHue(mob?.hue ?? 0);

    this._equipmentSerials.clear();

    if (!mob?.equipment) {
      for (const sp of this._slots.values()) sp.dispose();
      this._slots.clear();
      this._applyLayoutOverrides();
      this._refreshOriginalPaperdollFit(null, []);
      return;
    }
    for (const eq of mob.equipment.values()) {
      if (eq?.serial != null) this._equipmentSerials.add(eq.serial >>> 0);
    }
    // The equipment view has a dedicated inventory drop zone with real
    // backpack art. Keep the native pack layer on all other paperdolls.
    const desired = paperdollEquipment(mob).filter(({ layer }) => !this._gear || layer !== LAYER_BACKPACK);

    const desiredLayers = new Set(desired.map((d) => d.layer));
    for (const [layer, old] of this._slots) {
      if (desiredLayers.has(layer)) continue;
      old.dispose();
      this._slots.delete(layer);
    }

    for (const { layer, eq, gumpId, characterOnly } of desired) {
      const isBackpackSlot = layer === LAYER_BACKPACK;
      let pic = this._slots.get(layer);
      const same = pic
        && pic.gumpId === gumpId
        && (pic.equipment?.serial >>> 0) === (eq.serial >>> 0)
        && (pic.equipment?.itemId | 0) === (eq.itemId | 0);
      if (!same) {
        pic?.dispose();
        pic = new PaperDollInteractable({
          gumpId, hue: eq.hue, renderer: this._hueRenderer, layer, equipment: eq,
          isBackpackSlot, loadTexture: this._loadPaperdollTexture, ...this._equipmentHooks,
        });
        pic.setLayoutId(this._layoutPrefix + 'worn-layer-' + layer);
        pic.setPosition(this._body.x, this._body.y);
        // A new native texture may arrive before the full frontal fit does.
        pic.visible = !characterOnly && (isBackpackSlot || this._originalPaperdollFit?.registration !== 'front');
        this.add(pic);
        this._slots.set(layer, pic);
      } else {
        pic.equipment = eq;
        pic.setHue(eq.hue ?? 0);
        if (!this._originalPaperdollFit?.characterPaperdoll) showPlate(pic, !characterOnly);
      }
      // Equipment overlays are full-body sprites (typically 260×237)
      // mostly transparent — PaperDollInteractable enables pixel-check
      // so empty alpha does not steal body/frame clicks below.
      // Single click on equipment:
      //   * non-backpack → lift to cursor (or drop held item to swap-equip)
      //   * backpack     → if holding something, throw it INTO the pack;
      //                    otherwise NO-OP. CUO doesn't let the player
      //                    lift their own bag — it's soulbound and the
      //                    server would 0x27-bounce the LiftReq anyway.
      // Double click → use the item (opens bag / drinks potion / wears
      // clothes). Mirrors CUO PaperDollInteractable click logic.
      // Click/drag/drop/use/target/preview hooks are owned by
      // PaperDollInteractable so layer sprites behave consistently.
    }
    if (mob.equipment.has(this._previewPart?.layer)) this._clearPreview();
    this._orderPaperdollControls(mob, desired);
    this._applyLayoutOverrides();
    this._refreshOriginalPaperdollFit(mob, desired);
  }

  _orderPaperdollControls(mob, desired) {
    const fit = this._previewFit ?? this._originalPaperdollFit;
    const order = this._previewOrder ?? desired;
    const rows = [{ layer: 0, pic: this._body }, ...order.map(({ layer, eq }) => ({
      layer, pic: eq === this._previewPart?.equipment ? this._preview : this._slots.get(layer),
    }))];
    const stack = paperdollStack(fit, rows);
    // Let clicks through the transparent body margins to the cloak behind it.
    this._body.enablePixelCheck(stack[0]?.layer === LAYER_CLOAK);
    const orderedControls = stack.map(row => row.pic).filter(Boolean);
    const equippedSet = new Set(this._slots.values());
    if (this._preview) equippedSet.add(this._preview);
    // Covered and replaced plates remain owned by the gump for restoration.
    for (const pic of equippedSet) if (!orderedControls.includes(pic)) orderedControls.push(pic);
    const normal = this.children.filter((c) => !equippedSet.has(c));
    const bodyIndex = Math.max(0, normal.indexOf(this._body));
    normal.splice(bodyIndex, 1, ...orderedControls);
    this.children = normal;
    for (let i = 0; i < this.children.length; i++) {
      const node = this.children[i].node;
      if (node?.parent === this.node && this.node.getChildIndex(node) !== i) {
        this.node.setChildIndex(node, i);
      }
    }
    this._invalidateUiPickCache();
  }

  _refreshOriginalPaperdollFit(mob, desired) {
    const body = mob?.body | 0;
    const wearer = originalPaperdollWearer(assets, body, mob?.equipment);
    const standard = standardPaperdollFitDescriptor(assets, wearer, mob?.equipment);
    const descriptor = body === wearer ? originalsPaperdollFitDescriptor(assets, wearer, mob?.equipment) : standard;
    const bodyGump = this._body.gumpId;
    // A native face marker may have no gump at all. It can still change
    // whether the current exact manifest is allowed to ignore the face.
    const face = descriptor !== standard ? mob?.equipment?.get(LAYER_FACE)?.itemId : undefined;
    const key = descriptor
      ? JSON.stringify([descriptor, standard, body, bodyGump, face,
        desired.map(({ layer, eq, gumpId, characterOnly }) =>
          [layer, eq.serial, eq.itemId, paperdollItemId(eq), gumpId, characterOnly])])
      : null;
    if (key === (this._paperdollFitKey ?? null)) return;
    this._paperdollFitKey = key;
    const request = this._paperdollFitRequest = (this._paperdollFitRequest ?? 0) + 1;
    const currentFit = this._originalPaperdollFit;
    const sameFigure = currentFit?.characterPaperdoll && currentFit.wearer === wearer && descriptor !== standard;
    const stable = currentFit ? isCanonicalPaperdollRegistration(currentFit.registration)
      && (sameFigure || currentFit.file === descriptor || currentFit.file === standard)
      : this._installedPaperdollFitFile === descriptor;
    const reorder = this._slots.has(LAYER_CLOAK) || currentFit?.coveredLayers?.size
      || (this._slots.has(LAYER_PANTS) && this._slots.has(LAYER_SHIRT))
      || this._slots.has(LAYER_GLOVES);
    const reset = () => {
      // Clear all fitted plates in the same JS turn before any fallback image is installed.
      this._body.setTextureOverride(null);
      for (const { layer, characterOnly } of desired) {
        const slot = this._slots.get(layer);
        slot.setTextureOverride(null);
        showPlate(slot, !characterOnly);
      }
      this._placeFittedBackpack(this._slots.get(LAYER_BACKPACK), null);
      this._originalPaperdollFit = null;
      this._installedPaperdollFitFile = null;
      if (reorder) this._orderPaperdollControls(mob, desired);
    };
    this._clearPreview();
    if ((currentFit || this._installedPaperdollFitFile) && !stable) reset();
    if (!key) return;
    const generation = this.captureAsyncGeneration();
    // Figure plates share one authored pose; the backpack keeps its own inventory action.
    const worn = desired.filter(({ layer }) => layer !== LAYER_BACKPACK);
    const backpack = desired.find(({ layer }) => layer === LAYER_BACKPACK);
    const parts = figureParts(bodyGump, worn);
    const valid = () => request === this._paperdollFitRequest && this.asyncGenerationValid(generation)
      && (descriptor === standard || originalsPaperdollFitDescriptor(assets, wearer, mob?.equipment) === descriptor);
    void originalPaperdollFit(assets, wearer, parts, descriptor, valid, mob?.equipment).then(async fitted => {
      if (!valid()) return;
      if (!fitted) {
        // A prior frontal figure may still be visible while the next kit
        // loads. Restore the native controls too if neither manifest fits.
        if (this._originalPaperdollFit || this._installedPaperdollFitFile) reset();
        return;
      }
      let icon, backpackPlate;
      if (backpack) {
        const override = assets._assetOverrides?.gump?.get(backpack.gumpId);
        if (!override || override.gfxV2) {
          const texture = await assets.staticTexture(backpack.eq.itemId).catch(() => null);
          if (texture?.width > 0 && texture.height > 0 && texture.width <= BACKPACK_SLOT.width - 4
            && texture.height <= BACKPACK_SLOT.height - 4) icon = texture;
          else backpackPlate = await fittedPaperdollTexture(assets, fitted.fit, backpack.gumpId, backpack.eq.itemId);
        }
      }
      if (!valid()) return;
      this._clearPreview();
      this._body.setTextureOverride(fitted.textures.get(bodyGump) ?? null);
      for (const { layer, gumpId, eq, characterOnly } of worn) {
        const slot = this._slots.get(layer);
        const hidden = (characterOnly && !fitted.fit?.characterPaperdoll) || fitted.fit?.coveredLayers?.has(layer);
        if (!hidden) slot.setTextureOverride(fitted.textures.get(originalPaperdollFitKey(gumpId, eq.itemId, layer)) ?? null);
        showPlate(slot, !hidden);
      }
      if (backpack) {
        const slot = this._slots.get(LAYER_BACKPACK);
        slot.setTextureOverride(icon ?? backpackPlate ?? null);
        this._placeFittedBackpack(slot, icon);
      }
      this._originalPaperdollFit = fitted.fit;
      this._installedPaperdollFitFile = descriptor;
      if (reorder || fitted.fit?.coveredLayers?.size) this._orderPaperdollControls(mob, desired);
    });
  }

  _placeFittedBackpack(slot, icon) {
    if (!slot) return;
    slot._backpackDock?.destroy();
    slot._backpackDock = null;
    if (!icon) {
      slot.setPosition(BODY_OFFSET_X, BODY_OFFSET_Y);
      return;
    }
    const { x, y, width, height } = this._chrome?.backpack ?? BACKPACK_SLOT;
    const left = Math.round((width - icon.width) / 2);
    const top = Math.round((height - icon.height) / 2);
    slot.setPosition(x + left, y + top);
    slot._backpackDock = this._chrome
      ? drawOriginalsPlaque(new Graphics(), { x: -left, y: -top, w: width, h: height, fill: 0x181a1a })
      : new Graphics().roundRect(-left, -top, width, height, 2)
        .fill({ color: 0x121215, alpha: 0.9 }).stroke({ color: 0xa48955, alpha: 0.75, width: 1 });
    slot.node.addChildAt(slot._backpackDock, 0);
  }

  /** Mount the half-transparent ghost overlay showing where the
   *  currently-held item would land. Called from the body / frame
   *  `onMouseEnter`; cancelled by `_hidePreview`. The same gump-id
   *  resolution chain as `_refresh` is reused via `resolveEquipGumpId`
   *  so the ghost matches the final equipped sprite exactly.
   *
   *  No-op when:
   *    - nothing is on the cursor (`dragDrop.isHolding()` false)
   *    - the held item has no resolvable equipment layer (we'd be
   *      lying about the drop target)
   *    - the held item is a backpack (layer 21) — equipping a backpack
   *      isn't a thing in UO, the slot is soulbound to the body.
   */
  /** Audit rev.4 P2 — skin-hue picker for the local paperdoll. CUO
   *  opens its own hue selector; we use a compact DOM popup with the
   *  canonical UO skin range (0x83EA..0x8430). Persists via `client:set-hue`
   *  which the server may or may not honour — `0x8E ClientWeather` style
   *  client→server messaging is shard-specific. We optimistically apply
   *  locally so the user sees the change immediately. */
  _openSkinHuePicker() {
    const SKIN_RANGE_START = 0x83EA, SKIN_RANGE_END = 0x8430;
    const cur = world.player?.hue | 0;
    const div = document.createElement('div');
    div.style.cssText = `
      position:fixed; left:50%; top:50%; transform:translate(-50%,-50%);
      z-index:9999; background:#1f1a12; border:2px solid #6e5520;
      padding:16px; font:13px Consolas, monospace; color:#e8d0a0;
      box-shadow:0 0 22px rgba(0,0,0,0.7); width:300px;
    `;
    div.innerHTML = `
      <div style="text-align:center; letter-spacing:3px; margin-bottom:10px">SKIN HUE</div>
      <div id="cc-hue-grid" style="display:grid; grid-template-columns:repeat(8,1fr); gap:3px; margin-bottom:10px"></div>
      <div style="display:flex; gap:8px; justify-content:flex-end">
        <button id="cc-hue-cancel" style="padding:4px 12px">Cancel</button>
        <button id="cc-hue-apply" style="padding:4px 12px; background:#5a3a18; color:#fff">Apply</button>
      </div>
    `;
    document.body.appendChild(div);
    const grid = div.querySelector('#cc-hue-grid');
    let pick = cur || SKIN_RANGE_START;
    for (let h = SKIN_RANGE_START; h <= SKIN_RANGE_END; h++) {
      const c = document.createElement('div');
      c.style.cssText = `width:24px; height:24px; cursor:pointer; border:2px solid ${h === pick ? '#ffe080' : '#1a1108'};`;
      // CUO hue 0x83EA..0x8430 is roughly a skin-tone gradient — we don't
      // have the hues palette here in DOM, so we synthesise a rough RGB
      // from the index. (Real shader-tinted body still draws via Pixi.)
      const norm = (h - SKIN_RANGE_START) / (SKIN_RANGE_END - SKIN_RANGE_START);
      const r = Math.round(0x60 + (0xFF - 0x60) * norm);
      const g = Math.round(0x30 + (0xC0 - 0x30) * norm);
      const b = Math.round(0x20 + (0x90 - 0x20) * norm);
      c.style.background = `rgb(${r},${g},${b})`;
      c.onclick = () => {
        pick = h;
        for (const ch of grid.children) ch.style.borderColor = '#1a1108';
        c.style.borderColor = '#ffe080';
      };
      grid.appendChild(c);
    }
    div.querySelector('#cc-hue-cancel').onclick = () => div.remove();
    div.querySelector('#cc-hue-apply').onclick = () => {
      // Optimistic local apply. Server-side acceptance depends on shard
      // policy (ServUO has no canonical "set my skin hue" packet — most
      // shards script a `[skin <hue>` command). Emit a bus event the
      // server bridge can map to a chat command if desired.
      if (world.player) world.player.hue = pick;
      try { bus.emit('client:set-skin-hue', { hue: pick }); } catch {}
      this._body?.setHue?.(pick);
      div.remove();
    };
  }

  async _showPreview() {
    if (this.mobileSerial !== world.player?.serial || this._gear?.area?.visible) return;
    if (this._pendingHide) { clearTimeout(this._pendingHide); this._pendingHide = null; }
    if (!dragDrop.isHolding()) return;
    const held = dragDrop.held;
    let layer = (held.layer | 0)
             || (assets.tiledata?.statics?.[held.itemId]?.layer | 0);
    if (!layer) {
      const wi = world.items.get(held.serial >>> 0);
      layer = (wi?.layer | 0);
    }
    if (!layer || layer === LAYER_BACKPACK) return;
    if (this._previewHeld === held) return;
    const mob = paperdollWearer(world.mobiles.get(this.mobileSerial));
    if (!mob?.equipment) return;
    this._clearPreview();
    const item = world.items.get(held.serial >>> 0);
    const part = { layer, equipment: { ...held, ...item, layer } };
    const fitted = this._originalPaperdollFit;
    const proposed = fitted?.characterPaperdoll
      ? { body: mob.body, equipment: new Map(mob.equipment).set(layer, part.equipment) } : null;
    const order = proposed ? paperdollEquipment(proposed) : paperdollEquipment(mob, part);
    const row = order.find(({ eq }) => eq === part.equipment);
    if (!row || (row.characterOnly && !proposed)) return;
    const { gumpId } = row;
    const request = this._fitPreviewRequest;
    const generation = this.captureAsyncGeneration();
    const valid = () => this.asyncGenerationValid(generation) && fitted === this._originalPaperdollFit
      && request === this._fitPreviewRequest && held === dragDrop.held;
    let preview, textureOverride;
    if (proposed) {
      // Adding the held item can change the entire tailored pose, or hide
      // hair/sleeves. Resolve it as a set, just like an actual equipment swap.
      const parts = figureParts(this._body.gumpId, order.filter(row => row.layer !== LAYER_BACKPACK));
      preview = await originalPaperdollFit(assets, fitted.wearer, parts, undefined, valid, proposed.equipment);
      if (!preview?.fit?.characterPaperdoll || preview.fit.coveredLayers.has(layer)) return;
      textureOverride = preview.textures.get(originalPaperdollFitKey(gumpId, part.equipment.itemId, layer));
    } else {
      textureOverride = fitted ? await fittedPaperdollTexture(assets, fitted, gumpId, paperdollItemId(part.equipment))
        : await this._loadPaperdollTexture(gumpId).catch(() => null);
    }
    if (!textureOverride || textureOverride.destroyed || !valid()) return;
    const pic = new GumpPic(gumpId, {
      hue: held.hue ?? 0, textureOverride, highResolutionHue: true, hueRenderer: this._hueRenderer,
      partialHue: Boolean(staticFlags(assets.tiledata, paperdollItemId(part.equipment, assets.graphicsVersion)) & FLAG_PARTIAL_HUE),
    });
    pic.setLayoutId(this._layoutPrefix + 'preview-layer-' + layer);
    pic.setPosition(this._body.x, this._body.y);
    pic.acceptMouseInput = false;        // pass clicks through to the body
    // Pixi alpha — half-transparent ghost. CUO uses 0.4–0.5 for the
    // same affordance on `PaperDollInteractable._dragGhost`.
    if (pic.node) pic.node.alpha = 0.45;
    this.add(pic);
    this._preview = pic;
    this._previewHeld = held;
    this._previewPart = part;
    this._previewFit = preview?.fit;
    this._previewOrder = order;
    const previous = this._slots.get(layer);
    if (preview) {
      this._previewPlates = [];
      for (const [slotLayer, slot] of [[0, this._body], ...this._slots]) {
        if (slotLayer === LAYER_BACKPACK) continue;
        const key = originalPaperdollFitKey(slot.gumpId, slot.equipment?.itemId, slotLayer);
        const tex = slotLayer === layer ? null : preview.textures.get(key);
        this._previewPlates.push({ slot, texture: slot._textureOverride, visible: slot.visible });
        if (tex) slot.setTextureOverride(tex);
        showPlate(slot, !!tex);
      }
      if (previous) pic.node.alpha = .84;
    } else if (previous?.node) {
      this._coveredForPreview = { previous, alpha: previous.node.alpha };
      previous.node.alpha = 0;
      pic.node.alpha = .84;
    }
    this._orderPaperdollControls(mob, order);
  }

  _clearPreview() {
    const mob = this._preview && paperdollWearer(world.mobiles.get(this.mobileSerial));
    if (this._previewPlates) {
      for (const { slot, texture, visible } of this._previewPlates) {
        if (!slot.node || slot.node.destroyed) continue;
        slot.setTextureOverride(texture);
        showPlate(slot, visible);
      }
      this._previewPlates = null;
    }
    if (this._coveredForPreview) {
      const { previous, alpha } = this._coveredForPreview;
      if (previous.node && !previous.node.destroyed) previous.node.alpha = alpha;
      this._coveredForPreview = null;
    }
    this._fitPreviewRequest = (this._fitPreviewRequest ?? 0) + 1;
    this._preview?.dispose();
    this._preview = null;
    this._previewHeld = null;
    this._previewPart = null;
    this._previewFit = null;
    this._previewOrder = null;
    if (mob?.equipment) this._orderPaperdollControls(mob, paperdollEquipment(mob));
  }

  /** Hide the ghost. Deferred by 30 ms so a body→frame hover transition
   *  (which fires leave on body BEFORE enter on frame) doesn't flicker
   *  the preview off and back on. */
  _hidePreview() {
    if (this._fitPreviewRequest) this._fitPreviewRequest++;
    if (this._pendingHide) clearTimeout(this._pendingHide);
    this._pendingHide = setTimeout(() => {
      this._pendingHide = null;
      this._clearPreview();
    }, 30);
  }
}
