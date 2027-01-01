// MLQuests Gump — Mondain's Legacy quest board UI. Mirrors ServUO
// `Mobiles/AI/MondainQuester.cs` + `MondainQuestGump`. Lists active
// quest chains for the player, their objective progress, and offers
// abandon / complete-turnin actions.
//
// Server feed: `[quest list-gump` emits MLQ-prefixed system messages:
//   "MLQ active <chainId> <stageIdx> <stageTitle>"
//   "MLQ obj <chainId> <objIdx> <progress>/<count> <label>"
//   "MLQ claim <chainId>" (completed ML quests without a choice)
//   "MLQ available <chainId> <title>"
//   "MLQ end"
// Only server messages can add actions to the board.

import { Graphics } from 'pixi.js';
import { WindowGump } from './window-gump.js';
import { CroppedText } from '../controls/cropped-text.js';
import { Button, ButtonAction } from '../controls/button.js';
import { ScrollArea } from '../controls/scroll-area.js';
import { Control } from '../control.js';
import { world } from '../../world/world.js';
import { net } from '../../net/net-client.js';
import { bus } from '../../core/event-bus.js';

const ROW_H = 48;

class QuestRow extends Control {
  constructor({ chainId, stageTitle, progressLine, active, onAbandon, onClaim }) {
    super();
    this.width = 480; this.height = ROW_H;
    const bg = new Graphics();
    bg.rect(0, 0, this.width, this.height).fill({ color: active ? 0x2a2014 : 0x1a1612 });
    this.node.addChild(bg);
    const lbl = new CroppedText(
      `${active ? '◆' : '○'} ${stageTitle}`,
      { width: active && onAbandon ? this.width - 104 : this.width - 16,
        height: 22, fontSize: 14, hue: active ? 0xfff0c0 : 0xa8a890 },
    );
    lbl.setPosition(8, 3); this.add(lbl);
    const details = new CroppedText(progressLine || chainId, {
      width: this.width - 16, height: 20, fontSize: 12, hue: 0xd5cfb4,
    });
    details.setPosition(8, 25); this.add(details);
    if (active && (onAbandon || onClaim)) {
      const btn = new Button({
        normalGumpId: 0x0FA8, pressedGumpId: 0x0FAA,
        width: 80, height: 24, label: onClaim ? 'Claim' : 'Abandon', action: ButtonAction.Activate,
      });
      btn.setPosition(this.width - 88, 1); this.add(btn);
      btn.onClick = () => (onClaim ?? onAbandon)(chainId);
    }
  }
}

export class MLQuestsGump extends WindowGump {
  constructor() {
    super({ title: 'Mondain\'s Legacy Quest Board', width: 520, height: 420, x: 180, y: 100 });
    this._rows = [];
    this._byChain = new Map();
    this._scroll = new ScrollArea({ width: 492, height: 320 });
    this.addContent(this._scroll, 14, 50);

    const refresh = new Button({
      normalGumpId: 0x0FA8, pressedGumpId: 0x0FAA,
      width: 90, height: 22, label: 'Refresh', action: ButtonAction.Activate,
    });
    refresh.setPosition(14, 380); this.add(refresh);
    refresh.onClick = () => this._refresh();

    const guide = new Button({
      normalGumpId: 0x0FA8, pressedGumpId: 0x0FAA,
      width: 110, height: 22, label: 'Field guide', action: ButtonAction.Activate,
    });
    guide.setPosition(118, 380); this.add(guide);
    guide.onClick = () => this._issue('[mlquest guide');

    const offers = name => net.nodeUONegotiated && world.commandCatalogue?.commands?.some(c=>c.name === name);
    if (offers('chronicles')) {
      const board = new Button({
        normalGumpId: 0x0FA8, pressedGumpId: 0x0FAA,
        width: 104, height: 22, label: 'Chronicles', action: ButtonAction.Activate,
      });
      board.setPosition(230,380); this.add(board);
      board.onClick = () => { this._issue('[chronicles'); this.close(); };
    }
    if (offers('puzzles')) {
      const puzzles = new Button({
        normalGumpId: 0x0FA8, pressedGumpId: 0x0FAA,
        width: 84, height: 22, label: 'Puzzles', action: ButtonAction.Activate,
      });
      puzzles.setPosition(338, 380); this.add(puzzles);
      puzzles.onClick = () => { this._issue('[puzzles'); this.close(); };
    }

    const close = new Button({
      normalGumpId: 0x0FA8, pressedGumpId: 0x0FAA,
      width: 74, height: 22, label: 'Close', action: ButtonAction.Activate,
    });
    close.setPosition(430, 380); this.add(close);
    close.onClick = () => this.close();

    this._journalUnsub = bus.on('message:journal:system', (m) => this._consume(m.text));
    this._refresh();
  }

  get type() { return 'mlquests'; }
  dispose() { this._journalUnsub?.(); super.dispose(); }

  _consume(text) {
    if (!text || !text.startsWith('MLQ ')) return;
    const m = text.match(/^MLQ (\S+)(?: (.*))?$/);
    if (!m) return;
    const cmd = m[1];
    const rest = m[2] ?? '';
    if (cmd === 'end') { this._rebuild(); return; }
    if (!/^[\w-]+(?: |$)/.test(rest)) return;
    if (cmd === 'claim') {
      const entry = this._byChain.get(rest);
      if (entry?.active) entry.canClaim = true;
      return;
    }
    if (cmd === 'active') {
      const [chainId, stageIdx, ...title] = rest.split(' ');
      this._byChain.set(chainId, {
        chainId, stageIdx, stageTitle: title.join(' '), active: true, objs: [],
      });
      return;
    }
    if (cmd === 'available') {
      const [chainId, ...title] = rest.split(' ');
      if (!this._byChain.has(chainId)) {
        this._byChain.set(chainId, {
          chainId, stageIdx: 0, stageTitle: title.join(' '), active: false, objs: [],
        });
      }
      return;
    }
    if (cmd === 'obj') {
      const [chainId, idx, progress, ...rest2] = rest.split(' ');
      const label = rest2.join(' ');
      const entry = this._byChain.get(chainId);
      if (entry && /^\d{1,2}$/.test(idx)) entry.objs[Number(idx)] = { progress, label };
    }
  }

  _rebuild() {
    for (const r of this._rows) r.dispose();
    this._rows = [];
    let y = 0;
    for (const entry of this._byChain.values()) {
      const progressLine = entry.objs
        .map((o) => `${o.progress} ${o.label}`).join(' · ').slice(0, 80);
      const row = new QuestRow({
        chainId: entry.chainId,
        stageTitle: entry.stageTitle,
        progressLine,
        active: entry.active,
        onAbandon: entry.active ? (id) => { this._issue(`[quest abandon ${id}`); this._refresh(); } : null,
        onClaim: entry.canClaim ? (id) => { this._issue(`[mlquest turn ${id}`); this._refresh(); } : null,
      });
      row.setPosition(0, y);
      this._scroll.add?.(row);
      this._rows.push(row);
      y += ROW_H + 2;
    }
    this._scroll.setContentHeight?.(y);
  }

  _refresh() {
    this._byChain.clear();
    for (const r of this._rows) r.dispose();
    this._rows = [];
    this._issue('[quest list-gump');
  }

  _issue(line) { try { net.sendCommand(line); } catch { /* */ } }
}
