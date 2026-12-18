import { Graphics } from 'pixi.js';
import { Gump } from '../gump.js';
import { BRASS, IVORY, JADE, INK, addHudFrame, fitHud, fitHudLabel, hudViewport, watchHudLayout } from './hud-frame.js';
import { Control } from '../control.js';
import { GumpPic } from '../controls/gump-pic.js';
import { ItemPic } from '../controls/item-pic.js';
import { world } from '../../world/world.js';
import { formatHotkeyCombo } from '../../shared/hotkey-combo.js';
import { Label } from '../controls/label.js';
import { Button } from '../controls/button.js';
import { net } from '../../net/net-client.js';
import { buildTextCommand, buildUseSkill } from '../../net/outgoing.js';
import { NodeUOCooldownMessage } from '@uo/nodeuo-protocol';
import { bus } from '../../core/event-bus.js';
import { tooltips } from '../../managers/tooltip-manager.js';
import { profile } from '../../managers/profile-manager.js';
import { camera } from '../../renderer/camera.js';
import { spellById, spellIconId } from './spell-data.js';
import {
  ACTION_BAR_SLOT_COUNT, ACTION_BAR_PAGE_COUNT, beginSpellShortcutDrag, clearActionBarSlot,
  beginSkillShortcutDrag, beginActionShortcutDrag, dropSpellShortcutOnActionBar, readActionBarActions,
  readActionBarPage, setActionBarPage,
} from './spell-shortcut-drag.js';

const SLOT = 48;
const SLOT_GAP = 4;
const COUNT = ACTION_BAR_SLOT_COUNT;
const WIDTH = 16 + COUNT * (SLOT + SLOT_GAP) - SLOT_GAP;
const HEIGHT = 82;

// Do not use a stale serial after a transfer, shard switch or a stack running
// out. This also keeps an imported bar scoped to the current inventory.
export function carriedActionItem(action, state = world) {
  const item = state.items.get(action.id);
  const player = state.player;
  if (!player || !item || item.itemId !== action.art) return null;
  let parent = item.parent;
  const pack = player.equipment?.get(21)?.serial;
  for (let depth = 0; parent && depth < 32; depth++) {
    if (parent === player.serial || parent === pack) return item;
    parent = state.items.get(parent)?.parent;
  }
  return null;
}

async function playMacro(action) {
  const { macroManager } = await import('../../managers/macro-manager.js');
  const macro = macroManager.macros.find(m => formatHotkeyCombo(m) === action.id);
  if (!macro) return bus.emit('chat:system', { text: 'This macro has been removed or reassigned.' });
  await macroManager.runAsync(macro.actions, { stepDelayMs: macro.stepDelayMs || 0 });
}

class ActionSlot extends Control {
  constructor(index, action) {
    super();
    this.index = index; this.action = action;
    this.spell = action?.type === 'spell' ? spellById(action.id) : null;
    this.actionBarSlotIndex = index;
    this.width = SLOT; this.height = SLOT; this.acceptMouseInput = true;
    this._frame = new Graphics();
    this.node.addChild(this._frame);
    if (this.spell) {
      this._pic = new GumpPic(spellIconId(this.spell) || 0x08C0, { width: 32, height: 32 });
      this._pic.setPosition(8, 2);
      this._pic.acceptMouseInput = false;
      this.add(this._pic);
    } else if (action?.type === 'item') {
      this._pic = this.add(new ItemPic(action.art, { maxWidth: 29, maxHeight: 29 }));
      this._pic.setPosition(10, 4);
      this._pic.acceptMouseInput = false;
    } else if (action?.type === 'skill' || action?.type === 'macro') {
      const initial = action.type === 'macro' ? 'M' : (action.name || 'Skill').trim().slice(0, 1).toUpperCase();
      const monogram = this.add(new Label(initial, { font: 'Georgia', fontSize: 17, hue: 0xbaf1db }));
      fitHudLabel(monogram, 12, 6, 24, 21);
    }
    const caption = this.spell?.name || (action && (action.name || `Skill ${action.id}`));
    if (caption) {
      this._caption = this.add(new Label(caption, { fontSize: 10, hue: IVORY }));
      if (this._caption.width > 48) {
        this._caption.setText(caption.slice(0, 6).trimEnd() + '…');
      }
      fitHudLabel(this._caption, 2, 34, 44, 13);
    }
    const keycap = new Graphics().roundRect(1, 1, 13, 14, 2)
      .fill({ color: INK, alpha: this.action ? .94 : .45 });
    this.node.addChild(keycap);
    this._key = this.add(new Label(String((index + 1) % 10), {
      fontSize: 10, hue: this.action ? 0xf8d697 : 0xb6ab92, fontWeight: 700,
    }));
    fitHudLabel(this._key, 1, 1, 13, 14);
    // Keep the veil ABOVE the spell sprite and redraw only on pixel
    // transitions. An idle ten-slot bar should do no graphics work.
    this._veil = new Graphics();
    this.node.addChild(this._veil);
    this._cooldown = 0;
    this._draw(false);
  }
  _draw(hover) {
    const g = this._frame.clear();
    g.roundRect(0, 0, SLOT, SLOT, 4)
      .fill(hover ? 0x254942 : this.action ? 0x10181c : 0x0b1417)
      .stroke({ width: hover ? 1.5 : 1, color: hover ? JADE : this.action ? BRASS : 0x504936 });
    if (this.action) {
      g.rect(1, 34, SLOT - 2, 13).fill(hover ? 0x1b4039 : 0x152729);
      if (this.action.type === 'skill' || this.action.type === 'macro') {
        g.poly([24, 3, 38, 17, 24, 31, 10, 17]).fill(0x193631)
          .stroke({ width: 1, color: 0x417c68 });
      }
    } else {
      g.moveTo(19, 25).lineTo(29, 25).moveTo(24, 20).lineTo(24, 30)
        .stroke({ width: 1.5, color: hover ? IVORY : 0x516664 });
    }
  }
  setCooldown(ratio) {
    const height = Math.ceil(32 * ratio);
    if (this._cooldown === height) return;
    this._cooldown = height;
    this._veil.clear();
    if (height > 0) this._veil.rect(2, 34 - height, SLOT - 4, height)
      .fill({ color: 0x050c0d, alpha: .68 })
      .rect(2, 34 - height, SLOT - 4, 1).fill(JADE);
  }
  onMouseEnter(e) {
    if (this.spell && !this._cooldown) bus.emit('spell:aim', { id: this.spell.id });
    this._draw(true);
    tooltips.showText(e.global.x, e.global.y, this.spell
      ? `${this.spell.name}\nMana ${this.spell.mana ?? 0}\nKey ${this.index === 9 ? 0 : this.index + 1}` +
        '\nDrag to move/remove · RMB to clear'
      : this.action
        ? `${this.action.name || this.action.type}\nKey ${this.index === 9 ? 0 : this.index + 1}\nDrag to move/remove · RMB to clear`
        : 'Drag a spell, active skill or saved macro here. Alt-drag an item from your bag.');
  }
  onMouseLeave() { if (this.spell) bus.emit('spell:aim', null); this._draw(false); tooltips.hide(); }
  onClick(btn = 0) {
    if (btn === 2) { clearActionBarSlot(this.index); return; }
    if (btn !== 0) return;
    if (!this.action || this._cooldown > 0) return;
    try {
      if (this.action.type === 'item') {
        const item = carriedActionItem(this.action);
        if (item) bus.emit('item:use', { serial: item.serial });
        else bus.emit('chat:system', { text: 'This item is no longer in your inventory.' });
      } else if (this.action.type === 'macro') {
        playMacro(this.action).catch(() => bus.emit('chat:system', { text: 'Could not play the saved macro.' }));
      } else if (this.action.type === 'skill') net.send(buildUseSkill(this.action.id));
      else if (net.send(buildTextCommand(0x56, String(this.action.id))) !== false)
        bus.emit('diorama:spell', { id: Number(this.action.id) });
    } catch { /* connection closed */ }
  }
  onDragStart(btn) {
    if (btn !== 0 || !this.action) return;
    if (this.action.type === 'skill') {
      beginSkillShortcutDrag(this.action, this.index);
    } else if (this.spell) beginSpellShortcutDrag(this.spell, this.index);
    else beginActionShortcutDrag(this.action, this.index);
  }
  onDrop() { return dropSpellShortcutOnActionBar(this.index); }
}

export class ActionBarGump extends Gump {
  constructor() {
    super();
    this.canCloseWithRMB = false;
    this._toggleKey = 'actionbar';
    this._cooldowns = new Map();
    const g = addHudFrame(this, WIDTH, HEIGHT, 'Actions');
    g.moveTo(95, 14).lineTo(WIDTH - 120, 14).stroke({ width: 1, color: BRASS, alpha: .42 });
    this._pageLabel = this.add(new Label('', { fontSize: 11, hue: IVORY }));
    this._previousPage = this.add(new Button({ label: '‹', width: 23, height: 18, flat: true }));
    this._previousPage.setPosition(WIDTH - 114, 5);
    this._previousPage.onClick = () => setActionBarPage((readActionBarPage() + ACTION_BAR_PAGE_COUNT - 1) % ACTION_BAR_PAGE_COUNT);
    this._nextPage = this.add(new Button({ label: '›', width: 23, height: 18, flat: true }));
    this._nextPage.setPosition(WIDTH - 31, 5);
    this._nextPage.onClick = () => setActionBarPage((readActionBarPage() + 1) % ACTION_BAR_PAGE_COUNT);
    this._unsubs = [
      bus.on('actionbar:changed', () => this._rebuild()),
      bus.on('gump:dropped', ({ gump }) => {
        if (gump !== this) return;
        this._manuallyPlaced = true;
        this.persistPosition();
        profile.saveGumpState(this.positionKey, { manuallyPlaced: true });
      }),
      bus.on('profile:gump-reset', ({ gumpKey }) => {
        if (gumpKey === this.positionKey) { this._manuallyPlaced = false; this._layout(); }
      }),
      bus.on('nodeuo:cooldown', (message) => this._cooldownMessage(message)),
      watchHudLayout(this, () => this._layout()),
    ];
    this._layout();
    this._rebuild();
  }
  // UIManager also moves and persists windows during a resize. Only an
  // actual drag should opt the deck out of the automatic footer layout.
  restorePosition() {
    this._manuallyPlaced = !!profile.loadGumpState(this.positionKey)?.manuallyPlaced;
    if (this._manuallyPlaced) super.restorePosition();
  }
  persistPosition() {
    if (this._manuallyPlaced) super.persistPosition();
  }
  _layout() {
    const viewport = hudViewport(this);
    // Remember a manually positioned deck. In the default position, stay
    // centered under the game view even when UI scale or viewport changes.
    if (this._manuallyPlaced) { fitHud(this, viewport); return; }
    const { scale, width, height } = viewport;
    // Keep the entire deck clickable. DOM panels are painted over Pixi.
    // On compact screens the journal and debug card share a 40px row.
    const compact = width * scale <= 980;
    const available = compact ? width - 8 : width - 2 * 314 / scale;
    fitHud(this, viewport, Math.min(1, available / WIDTH));
    const w = WIDTH * this.contentScale, h = HEIGHT * this.contentScale;
    const cx = width / 2;
    const y = camera.viewH ? (camera.viewY + camera.viewH + 6) / scale : height - h - 4;
    this.setPosition(Math.max(0, Math.min(cx - w / 2, width - w - 4)),
      Math.max(0, Math.min(y, height - h - (compact ? 46 / scale : 4))));
  }
  get type() { return 'actionbar'; }
  _entries() {
    return readActionBarActions();
  }
  _rebuild() {
    // A right-click can replace the hovered slot during mouseup. Do not
    // let the next mousemove repaint a destroyed Pixi Graphics instance.
    if (this._slots?.includes(this._uiManager?.hovered)) {
      this._uiManager.hovered.onMouseLeave();
      this._uiManager.hovered = null;
    }
    for (const slot of this._slots ?? []) slot.dispose();
    this._slots = [];
    const entries = this._entries();
    this._pageLabel.setText(`Set ${readActionBarPage() + 1} / ${ACTION_BAR_PAGE_COUNT}`);
    fitHudLabel(this._pageLabel, WIDTH - 90, 5, 58, 18);
    for (let i = 0; i < COUNT; i++) {
      const slot = new ActionSlot(i, entries[i] ?? null);
      slot.setPosition(8 + i * (SLOT + SLOT_GAP), 26); this.add(slot); this._slots.push(slot);
    }
    this.tick(0);
  }
  findAction(query) {
    const q = String(query ?? '').trim().toLowerCase();
    if (!q) return null;
    for (let page = 0; page < ACTION_BAR_PAGE_COUNT; page++) {
      const slots = readActionBarActions(page);
      const index = slots.findIndex((action) => action && `${action.name ?? ''} ${action.type}:${action.id}`.toLowerCase().includes(q));
      if (index < 0) continue;
      setActionBarPage(page);
      return { page, index, action: slots[index] };
    }
    return null;
  }
  _cooldown(payload) {
    if (!payload?.id || !String(payload.id).startsWith('spell:')) return;
    this._cooldowns.set(Number(String(payload.id).slice(6)), {
      start: performance.now(), duration: Math.max(1, payload.durationMs | 0),
    });
  }
  _cooldownMessage({ kind, payload } = {}) {
    if (kind === NodeUOCooldownMessage.Remove) {
      const id = String(payload?.id ?? '');
      if (id.startsWith('spell:')) this._cooldowns.delete(Number(id.slice(6)));
      return;
    }
    if (Array.isArray(payload?.cooldowns)) {
      for (const cooldown of payload.cooldowns) this._cooldown(cooldown);
      return;
    }
    this._cooldown(payload);
  }
  activate(index) { this._slots?.[index]?.onClick?.(); }
  tick(_dt, now = performance.now()) {
    for (const [id, cooldown] of this._cooldowns) {
      if (now - cooldown.start >= cooldown.duration) this._cooldowns.delete(id);
    }
    for (const slot of this._slots ?? []) {
      const cooldown = slot.action?.type === 'spell' ? this._cooldowns.get(slot.spell?.id) : null;
      if (!cooldown) { slot.setCooldown(0); continue; }
      const ratio = Math.max(0, Math.min(1, 1 - (now - cooldown.start) / cooldown.duration));
      slot.setCooldown(ratio);
    }
  }
  dispose() { this._unsubs.forEach((fn) => fn?.()); super.dispose(); }
}
