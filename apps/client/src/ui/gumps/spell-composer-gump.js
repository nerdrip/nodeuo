import { Graphics } from 'pixi.js';
import { ArcaneBook } from '../arcane-book.js';
import { openArcaneAnalysis } from '../arcane-analysis.js';
import { WindowGump } from './window-gump.js';
import { Label } from '../controls/label.js';
import { Button, ButtonAction } from '../controls/button.js';
import { TextInput } from '../controls/text-input.js';
import { Combobox } from '../controls/combobox.js';
import { ScrollArea } from '../controls/scroll-area.js';
import { ArcaneRehearsal } from '../controls/arcane-rehearsal.js';
import { net } from '../../net/net-client.js';
import { buildUnicodeSpeech } from '../../net/outgoing.js';
import { bus } from '../../core/event-bus.js';
import { uiManagerInstance } from '../ui-manager-singleton.js';
import { NodeUOJsonKind, NodeUOSpellComposerMessage } from '@uo/nodeuo-protocol';

const BUTTON = {
  normalGumpId: 0x0FA8, pressedGumpId: 0x0FAA,
  action: ButtonAction.Activate, flat: true,
};
const NODE_W = 122;
const NODE_H = 42;
const NODE_COLORS = {
  start: 0xe6c85c, damage: 0xef735f, heal: 0x62cf85, modifier: 0xc48aff,
  mana: 0x5c8cff, stamina: 0xe9c45d, shield: 0x80aaff, poison: 0x5faf63,
  cleanse: 0xc8fff0, 'time-gate': 0xc890ff, 'chance-gate': 0xff9ed8,
  'health-gate': 0xfa9b88, 'mana-gate': 0x82c9ff, 'relation-gate': 0x8ee3bf,
  transform: 0xffb85c,
  visual: 0x6db7ff, sound: 0x75d3d0, delay: 0xc1a58d,
};

function initialGraph() {
  return {
    version: 1,
    nodes: [
      { id: 'start', type: 'start', x: 20, y: 125, config: {} },
      { id: 'visual-1', type: 'visual', x: 190, y: 70,
        config: { scope: 'target', graphic: 0x36BD, hue: 0 } },
      { id: 'damage-1', type: 'damage', x: 370, y: 125,
        config: { scope: 'target', amount: 20, element: 'physical' } },
    ],
    edges: [{ from: 'start', to: 'visual-1' }, { from: 'visual-1', to: 'damage-1' }],
  };
}

function cloneGraph(graph) {
  return {
    version: 1,
    nodes: (graph?.nodes ?? []).map((node) => ({ ...node, config: { ...(node.config ?? {}) } })),
    edges: (graph?.edges ?? []).map((edge) => ({ ...edge })),
  };
}

function nodeSummary(node) {
  const cfg = node.config ?? {};
  if (node.type === 'damage') return `${cfg.amount ?? 0} ${cfg.element ?? 'physical'}`;
  if (node.type === 'heal') return `+${cfg.amount ?? 0} hp`;
  if (node.type === 'mana') return `+${cfg.amount ?? 0} mana`;
  if (node.type === 'stamina') return `+${cfg.amount ?? 0} stamina`;
  if (node.type === 'shield') return `armor +${cfg.amount ?? 0}`;
  if (node.type === 'poison') return `venom ${cfg.amount ?? 1}`;
  if (node.type === 'cleanse') return 'remove poison';
  if (node.type === 'time-gate') return cfg.phase ?? 'night';
  if (node.type === 'chance-gate') return `${cfg.chance ?? 50}%`;
  if (node.type === 'health-gate' || node.type === 'mana-gate') {
    const sign = { below: '<', 'at-least': '≥', above: '>', 'at-most': '≤' }[cfg.comparison];
    return `${cfg.scope} ${sign} ${cfg.threshold}%`;
  }
  if (node.type === 'relation-gate') return (cfg.invert ? 'not ' : '') + (cfg.relation === 'guild' ? 'guildmate' : cfg.relation);
  if (node.type === 'transform') return `item 0x${(cfg.artId ?? 0).toString(16)} hue ${cfg.hue ?? 0}`;
  if (node.type === 'modifier') return `${cfg.attribute ?? 'str'} ${cfg.amount >= 0 ? '+' : ''}${cfg.amount ?? 0}`;
  if (node.type === 'visual') return `gfx 0x${(cfg.graphic ?? 0).toString(16)}`;
  if (node.type === 'sound') return `sound 0x${(cfg.sound ?? 0).toString(16)}`;
  if (node.type === 'delay') return `${cfg.ms ?? 0} ms`;
  return 'entry';
}

function progressionSummary(profile) {
  if (!profile) return 'Spellcraft progression unavailable.';
  if (profile.admin) return 'Administrator: every block and limit is unlocked.';
  const next = profile.next
    ? `next R${profile.next.level}: ${profile.next.xp} research + ${profile.next.inscription} Inscription`
    : 'maximum rank';
  return `R${profile.level} ${profile.rank} · ${profile.xp} research · Inscription ${profile.inscription} · ${next}`;
}

function scribingSummary(draft) {
  const materials = Array.isArray(draft?.scribingRequirements) ? draft.scribingRequirements : [];
  return materials.length
    ? ` Scribe cost: ${materials.map((entry) => `${entry.amount}× ${entry.name}`).join(', ')}.`
    : '';
}

export class SpellComposerGump extends WindowGump {
  constructor({ requestId = 0, payload = {} } = {}) {
    super({ title: 'Arcane Schema — spell graph', width: 820, height: 680, x: 70, y: 24 });
    this._toggleKey = 'spell-composer';
    this.requestId = requestId >>> 0;
    this.catalog = payload.catalog ?? {};
    this._twoOutputs=new Set(this.catalog.nodeTypes?.filter(t=>t.outputs?.includes('no')).map(t=>t.id));
    this.drafts = Array.isArray(payload.drafts) ? payload.drafts : [];
    this.progression = payload.progression ?? null;
    this.permissions = payload.permissions ?? { edit: true, publish: true, scribe: false };
    this.sourceSerial = payload.sourceSerial >>> 0;
    this._graph = initialGraph();
    this._draftId = null;
    this._spellId = null;
    this._selectedId = 'start';
    this._connectFrom = null;
    this._nodeControls = [];
    this._edgeGraphic = null;
    this._nextNode = 2;
    this._submission = 0;

    // The title and empty body remain drag handles. Draw the codex on
    // their existing hit regions, independent of atlas loading order.
    this._bg.node.alpha = 0;
    const binding = new Graphics();
    binding.eventMode = 'none';
    binding.roundRect(0,0,820,680,10).fill(0x0b141f).stroke({color:0xb69256,width:2})
      .roundRect(5,5,810,670,8).stroke({color:0x414349,width:1})
      .moveTo(220,16).lineTo(801,16).stroke({color:0x86724f,width:1,alpha:.6});
    this.node.addChildAt(binding,0);
    this._title.setPosition(18,6);
    this._title.setTypography(14,600);
    this._section(12, 28, 796, 42);
    this._status = new Label('', {fontSize:12, maxWidth:770, hue:0xefd291, stroke:true});
    this.add(this._status);
    this._message(
      payload.truncated
        ? `Showing newest schemas only. ${progressionSummary(this.progression)}`
        : progressionSummary(this.progression),
    );

    this._draftPicker = this._combo(
      ['New spell', ...this.drafts.map((draft) => draft.name)], 'New spell', 18, 82, 170,
      (name) => {
        if (name === 'New spell') this._clear();
        else this._loadDraft(this.drafts.find((draft) => draft.name === name));
      },
    );
    this._name = this._input('Name', 'Arc Flash', 198, 74, 180, 40);
    this._school = this._combo(this.catalog.schools ?? ['custom'], 'custom', 388, 90, 100);
    this._target = this._combo(this.catalog.availableTargets ?? this.catalog.targets ?? ['mobile'], 'mobile', 498, 90, 100);
    this._mana = this._input('Mana', '20', 608, 74, 48, 5);
    this._range = this._input(
      'Range', String(Math.min(10, this.catalog.limits?.range?.[1] ?? 10)), 666, 74, 48, 4,
    );
    this._castTime = this._input('Cast ms', '750', 724, 74, 76, 5);

    this._section(12, 124, 562, 482);
    this._label('Spell graph', 22, 132, 0xffdf88);
    this._label('Drag to blue · gates have YES above and NO below.', 122, 133, 0xb9cbd4);
    if (this.catalog.analysis && this.permissions.edit) {
      this._button('Trace & cost', 464, 128, 99, 24, () => {
        this._analysisDraft = this._draft();
        this._message('Checking the graph and its material costs…');
        this._send(NodeUOSpellComposerMessage.Save, { ...this._analysisDraft, codexAction:'analyse' });
      });
    }
    this._canvas = new ScrollArea({ width: 542, height: 438, contentHeight: 420, autoHideScrollbar: true });
    const grid = new Graphics();
    grid.eventMode = 'none';
    grid.roundRect(22,158,542,438,5).fill(0x0a141f).stroke({width:1,color:0x344956});
    for (let x=34;x<560;x+=18) for(let y=170;y<595;y+=18) grid.circle(x,y,.8);
    grid.fill({color:0x6da799,alpha:.28});
    this.node.addChild(grid);
    this.addContent(this._canvas, 22, 158);

    this._section(584, 124, 224, 482);
    this._label('Block palette', 596, 132, 0xffdf88);
    const nodeKinds = (this.catalog.nodeTypes ?? []).filter((entry) => entry.id !== 'start');
    this._palette = new ScrollArea({ width: 204, height: 82, autoHideScrollbar: true,
      contentHeight: Math.max(82, Math.ceil(nodeKinds.length / 2) * 27) });
    this.addContent(this._palette, 594, 154);
    nodeKinds.forEach((entry, index) => {
      const label = entry.unlocked ? `+ ${entry.label ?? entry.id}` : `🔒 ${entry.id} R${entry.requiredRank}`;
      const add = new Button({ ...BUTTON, label, width: 91, height: 24 });
      add.setPosition((index % 2) * 95, Math.floor(index / 2) * 27);
      add.onClick = () => this._addNode(entry.id);
      add.enabled = !!this.permissions.edit && entry.unlocked !== false;
      this._palette.add(add);
    });

    this._selectedTitle = this._label('Selected: Start', 596, 246, 0xffdf88);
    this._scope = this._combo(
      this.catalog.availableScopes ?? this.catalog.scopes ?? ['target', 'caster'],
      'target', 596, 280, 196,
    );
    this._variant = this._combo(
      [...(this.catalog.availableElements ?? this.catalog.elements ?? ['physical']),
        ...(this.catalog.modifierAttributes ?? ['str'])],
      'physical', 596, 310, 196,
    );
    this._amount = this._input('Amount', '20', 596, 332, 86, 5);
    this._asset = this._input('Graphic / sound', '0x36BD', 694, 332, 98, 8);
    this._duration = this._input('Duration / delay ms', '10000', 596, 378, 116, 9);
    this._hue = this._input('Hue', '0', 724, 378, 68, 8);
    this._designButton = this._button('Design effect', 596, 391, 116, 25, () => this._rehearse());
    this._designButton.enabled = !!this.permissions.edit;

    const apply = this._button('Apply block', 596, 430, 94, 23, () => this._applyInspector());
    const connect = this._button('Connect', 698, 430, 94, 23, () => this._beginConnect());
    const remove = this._button('Delete', 596, 460, 94, 23, () => this._deleteSelected());
    for (const button of [apply, connect, remove]) button.enabled = !!this.permissions.edit;
    this._button('←', 698, 460, 22, 23, () => this._moveSelected(-20, 0)).enabled = !!this.permissions.edit;
    this._button('→', 722, 460, 22, 23, () => this._moveSelected(20, 0)).enabled = !!this.permissions.edit;
    this._button('↑', 746, 460, 22, 23, () => this._moveSelected(0, -20)).enabled = !!this.permissions.edit;
    this._button('↓', 770, 460, 22, 23, () => this._moveSelected(0, 20)).enabled = !!this.permissions.edit;

    this._shape = this._combo(
      this.catalog.availableAreaShapes ?? this.catalog.areaShapes ?? ['single'],
      'single', 596, 510, 94,
    );
    this._radius = this._input('Radius', '3', 700, 494, 42, 4);
    this._angle = this._input('Cone °', '90', 750, 494, 42, 3);
    this._cooldown = this._input('Cooldown ms', '1500', 596, 542, 112, 9);
    this._areaPreview = new Graphics(); this.node.addChild(this._areaPreview);
    this._shape.onChange = () => this._drawAreaPreview();
    this._radius.onChange = () => this._drawAreaPreview();
    this._angle.onChange = () => this._drawAreaPreview();

    const fresh = this._button('New', 18, 632, 82, 25, () => this._clear());
    const save = this._button('Save draft', 112, 632, 116, 25, () => this._save());
    const publish = this._button('Validate & publish', 240, 632, 154, 25, () => this._publish());
    const scribe = this._button('Scribe scroll', 406, 632, 124, 25, () => this._scribe());
    this._button('Close', 708, 632, 94, 25, () => this.close());
    fresh.enabled = save.enabled = !!this.permissions.edit;
    publish.enabled = !!this.permissions.publish;
    scribe.enabled = !!this.permissions.scribe;

    if ((payload.codex || payload.wardBook?.version === 1) && typeof document !== 'undefined') {
      const houses=payload.wardBook??{houses:[],decorations:[],friends:[],rules:[],hour:12};
      this._book = new ArcaneBook(houses, {
        library: { codex:payload.codex, progression:this.progression, drafts:this.drafts,
          sourceSerial:this.sourceSerial, catalog:this.catalog, permissions:this.permissions, truncated:payload.truncated },
        send: (operation, data) => net.sendNodeUOMessage({
          kind: NodeUOJsonKind.Event, feature: 'spell.composer',
          payload: { operation, requestId: this.requestId, data },
          idempotencyKey: `book:${this.requestId}:${++this._submission}`,
        }),
        graph: draft => {
          if (draft!==undefined) {
            this._draftPicker.setValue(draft?.id?draft.name:'New spell',{silent:true});
            if (draft) this._loadDraft(draft);
            else this._clear();
          }
          this.node.visible = true; this._fitGraph();
        },
        close: () => this.close(),
        sell: this.catalog.analysis ? price => {
          net.send(buildUnicodeSpeech('[auction sell ' + price)); this.close();
        } : null,
      });
      this._button('Arcane Codex', 542, 632, 154, 25, () => this._showBook()).setLayoutId('house-magic');
    }
    this._unsub = bus.on('nodeuo:spell-composer', (message) => {
      if (message?.kind !== NodeUOSpellComposerMessage.Result
          || (message.requestId >>> 0) !== this.requestId) return;
      if (message.payload?.operation === 'codex-analysis') {
        this._showAnalysis(message.payload);
        return;
      }
      if (message.payload?.operation === 'codex-save') {
        this._book?.result(message.payload);
        this._draftPicker.setValues(['New spell', ...this.drafts.map(draft => draft.name)]);
        return;
      }
      if (message.payload?.operation?.startsWith('ward-') || message.payload?.operation==='codex-cast'
          || (this._book?.pending==='scribe' && (message.payload.scribed || !message.payload.ok))) {
        this._book?.result(message.payload);
        return;
      }
      if (!message.payload?.ok) {
        this._message(`Rejected: ${(message.payload?.errors ?? ['invalid schema']).join(' ')}`);
        return;
      }
      if (message.payload.scribed) {
        this._message(`Scribed ${message.payload.draft?.name ?? 'spell'} onto a new scroll.`);
        return;
      }
      if (message.payload.progression) this.progression = message.payload.progression;
      const saved = message.payload.draft;
      if (!saved) return;
      const index = this.drafts.findIndex((draft) => draft.id === saved.id);
      if (index >= 0) this.drafts[index] = saved; else this.drafts.push(saved);
      if (this._book) {
        this._book.schoolFilter = '';
        this._book.selected=saved.spellId;
        this._book.library.progression=this.progression;
        this._book.notice=message.payload.published?'Published. Scribe a scroll to learn or sell it.':'Draft saved.';
        this._book.error=false;
      }
      this._draftId = saved.id;
      this._spellId = saved.spellId;
      this._draftPicker.setValues(['New spell', ...this.drafts.map((draft) => draft.name)]);
      this._draftPicker.setValue(saved.name, { silent: true });
      this._message(message.payload.published
        ? `Published ${saved.name} as spell #${saved.spellId}. +${message.payload.xpGained ?? 0} research. ${progressionSummary(this.progression)}${scribingSummary(saved)}`
        : `Saved ${saved.name}. Publish it before scribing.`);
    });

    this._rebuildGraph();
    this._selectNode('start');
    this._drawAreaPreview();
    if (this._book) this._showBook();
  }

  _showBook() {
    this._endRehearsal();
    this.node.visible=false;
    bus.emit('spell-composer:range-preview',null);
    this._previewSignature=null;
    this._book.open();
  }

  _fitGraph() {
    const scale = this._uiManager?.scale || 1;
    const w = globalThis.innerWidth / scale, h = globalThis.innerHeight / scale;
    if (!w || !h) return;
    this.contentScale = Math.min(1, (w - 12) / this.width, (h - 12) / this.height);
    this.node.scale.set(this.contentScale);
    this.setPosition(Math.max(0, Math.min(this.x, w - this.width * this.contentScale - 6)),
      Math.max(0, Math.min(this.y, h - this.height * this.contentScale - 6)));
  }

  get type() { return 'spell-composer'; }

  _section(x, y, width, height) {
    const graphic = new Graphics();
    graphic.roundRect(x, y, width, height, 5)
      .fill({ color: 0x0d1520, alpha: 0.82 })
      .stroke({ width: 1, color: 0x8a6a2c, alpha: 0.7 });
    this.node.addChild(graphic);
  }

  _message(text) {
    // At large UI font sizes a single reply can cover the entire toolbar.
    // Keep the most actionable part on screen. Full costs are in the book.
    const label=this._status;
    label.setText(text);
    if (label.height>37 || label.width>775) {
      let lo=0, hi=text.length;
      while (hi-lo>1) {
        const mid=Math.floor((lo+hi)/2);
        label.setText(text.slice(0,mid)+'…');
        if (label.height>37 || label.width>775) hi=mid; else lo=mid;
      }
      label.setText(text.slice(0,lo).trimEnd()+'…');
    }
    label.setPosition(22,Math.round(49-label.height/2));
  }

  _label(text, x, y, hue = 0xc0b090) {
    const label = new Label(text, { fontSize: 12, hue, stroke: true });
    label.setPosition(x, y); this.add(label); return label;
  }

  _input(label, value, x, y, width, maxLength) {
    const caption = this._label(label, x, y);
    const input = new TextInput({ width, height: 22, text: value, maxLength });
    input.caption = caption;
    input.setPosition(x, y + 16); this.add(input); return input;
  }

  _combo(values, value, x, y, width, onChange = null) {
    const safeValues = values.length ? values : [value];
    const combo = new Combobox({ values: safeValues, value, width, height: 22, onChange });
    combo.setPosition(x, y); this.add(combo); return combo;
  }

  _button(label, x, y, width, height, onClick) {
    const color = ({ 'House magic':0x23413f, 'Validate & publish':0x37534c, 'Apply block':0x304b49 })[label];
    const button = new Button({ ...BUTTON, label, width, height, backgroundColor:color });
    button.setPosition(x, y); button.onClick = onClick; this.add(button); return button;
  }

  _number(input) { return Number.parseInt(input?.value, 0) || 0; }

  _node(id) { return this._graph.nodes.find((node) => node.id === id); }

  _addNode(type) {
    if (!this.permissions.edit || this._graph.nodes.length >= (this.catalog.limits?.nodes ?? 32)) return;
    const entry = (this.catalog.nodeTypes ?? []).find((candidate) => candidate.id === type);
    if (entry?.unlocked === false) {
      this._message(`${entry.label ?? type} is locked. Find its schema fragment and meet rank R${entry.requiredRank}.`);
      return;
    }
    const id = `${type}-${this._nextNode++}`;
    const config = type === 'health-gate' || type === 'mana-gate' ? { scope: 'target', comparison: 'below', threshold: 50 }
      : type === 'relation-gate' ? { relation: 'guild', invert: false }
      : type === 'damage' ? { scope: 'target', amount: 10, element: 'physical' }
      : type === 'heal' ? { scope: 'target', amount: 10 }
        : type === 'mana' || type === 'stamina' ? { scope: 'target', amount: 10 }
        : type === 'modifier' ? { scope: 'target', attribute: 'str', amount: 5, durationMs: 10000 }
          : type === 'shield' ? { scope: 'target', amount: 10, durationMs: 10000 }
            : type === 'poison' ? { scope: 'target', amount: 1, durationMs: 10000 }
              : type === 'cleanse' ? { scope: 'target' }
                : type === 'time-gate' ? { phase: 'night' }
                  : type === 'chance-gate' ? { chance: 50 }
                    : type === 'transform' ? { artId: 0x0EED, hue: 0 }
          : type === 'visual' ? { scope: 'target', graphic: 0x36BD, hue: 0 }
            : type === 'sound' ? { scope: 'target', sound: 0x0207 }
              : { ms: 500 };
    const index = this._graph.nodes.length;
    const node = { id, type, x: 20 + (index % 3) * 170, y: 40 + Math.floor(index / 3) * 85, config };
    this._graph.nodes.push(node);
    this._selectedId = id;
    this._rebuildGraph(); this._selectNode(id);
    if (type === 'health-gate' || type === 'mana-gate') {
      this._message('Pair “below” with “at least” at the same threshold for two branches.');
    } else if (type === 'relation-gate') {
      this._message('Self, guildmate and other are separate groups. Pair “target is” with “target is not” for two branches.');
    }
  }

  _selectNode(id) {
    this._endRehearsal();
    const node = this._node(id);
    if (!node) return;
    this._selectedId = id;
    const cfg = node.config ?? {};
    const percentage = node.type === 'health-gate' || node.type === 'mana-gate';
    const relation = node.type === 'relation-gate';
    this._selectedTitle.setText(percentage ? (node.type === 'health-gate' ? 'Health test' : 'Mana test')
      : relation ? 'Target relation' : 'Selected · ' + node.type);
    // Keep a field and its caption together. Hidden controls also leave the
    // tab order and mouse hit test when switching between block types.
    const field = (control, show, title) => {
      control.visible = show;
      control._applyPageVisibility();
      if (control.caption) {
        control.caption.visible = show;
        control.caption._applyPageVisibility();
        if (title) control.caption.setText(title);
      }
    };
    const type = node.type;
    field(this._scope, !['start', 'delay', 'time-gate', 'chance-gate', 'transform'].includes(type));
    field(this._variant, percentage || relation || ['damage', 'modifier', 'time-gate'].includes(type));
    field(this._amount, percentage || ['damage', 'heal', 'mana', 'stamina', 'modifier', 'shield', 'poison', 'chance-gate'].includes(type),
      percentage ? 'Threshold %' : type === 'chance-gate' ? 'Chance %' : type === 'poison' ? 'Level 1–5' : 'Amount');
    field(this._asset, ['visual', 'sound', 'transform'].includes(type),
      type === 'sound' ? 'Sound ID' : type === 'transform' ? 'Art ID' : 'Effect ID');
    field(this._duration, ['delay', 'modifier', 'shield', 'poison'].includes(type),
      type === 'delay' ? 'Delay (ms)' : 'Duration (ms)');
    field(this._hue, type === 'visual' || type === 'transform');
    field(this._designButton, type === 'visual' && !!this.catalog.visualDesign);
    const scopes = this.catalog.availableScopes ?? this.catalog.scopes ?? ['target', 'caster'];
    this._scope.setValues(relation ? ['target is', 'target is not'] : percentage ? ['target', 'caster'] : scopes);
    this._scope.setValue(relation ? (cfg.invert ? 'target is not' : 'target is') : cfg.scope ?? 'target', { silent: true });
    let variant = cfg.element ?? cfg.attribute ?? cfg.phase ?? 'physical';
    if (percentage) {
      this._variant.setValues(['below', 'at least', 'above', 'at most']);
      variant = cfg.comparison.replace('-', ' ');
    } else if (relation) {
      this._variant.setValues(['self', 'guildmate', 'other']);
      variant = cfg.relation === 'guild' ? 'guildmate' : cfg.relation;
    } else if (node.type === 'damage') {
      this._variant.setValues(this.catalog.availableElements ?? this.catalog.elements ?? ['physical']);
    } else if (node.type === 'modifier') {
      this._variant.setValues(this.catalog.modifierAttributes ?? ['str', 'dex', 'int']);
    } else if (node.type === 'time-gate') {
      this._variant.setValues(['day', 'night', 'dawn', 'dusk']);
    } else {
      this._variant.setValues(['physical']);
    }
    this._variant.setValue(variant, { silent: true });
    this._amount.setValue(String(cfg.threshold ?? cfg.chance ?? cfg.amount ?? 0));
    this._asset.setValue(`0x${(cfg.graphic ?? cfg.sound ?? cfg.artId ?? 0).toString(16)}`);
    this._duration.setValue(String(cfg.durationMs ?? cfg.ms ?? 0));
    this._hue.setValue(`0x${(cfg.hue ?? 0).toString(16)}`);
    this._rebuildGraph();
  }

  _rehearse() {
    const node=this._node(this._selectedId);
    if (!this.catalog.visualDesign || !this.permissions.edit || node?.type!=='visual' || this._rehearsal) return;
    const initial={...node.config,graphic:this._number(this._asset),hue:this._number(this._hue),scope:this._scope._value};
    this._canvas.visible=false;
    this._canvas._applyPageVisibility();
    this._rehearsal=new ArcaneRehearsal(this.catalog.visualDesign,initial,config=>{
      this._endRehearsal();
      if (!config) return;
      if (config.scope==='area'&&config.form!=='aura') {
        this._message('Choose target or caster instead of area for a pattern.');
        return;
      }
      node.config=config;
      this._selectNode(node.id);
      this._message('Visual block updated. Save or publish the graph to keep your changes.');
    });
    this._rehearsal.setPosition(22,158);
    this.add(this._rehearsal);
  }

  _endRehearsal() {
    if (!this._rehearsal) return;
    this._rehearsal.dispose();
    this._rehearsal=null;
    this._canvas.visible=true;
    this._canvas._applyPageVisibility();
  }

  _applyInspector() {
    this._endRehearsal();
    if (!this.permissions.edit) return;
    const node = this._node(this._selectedId);
    if (!node || node.type === 'start') return;
    const scope = this._scope._value;
    if (node.type === 'damage') node.config = { scope, amount: this._number(this._amount), element: this._variant._value };
    if (node.type === 'heal') node.config = { scope, amount: this._number(this._amount) };
    if (node.type === 'mana' || node.type === 'stamina') {
      node.config = { scope, amount: this._number(this._amount) };
    }
    if (node.type === 'modifier') node.config = {
      scope, attribute: this._variant._value, amount: this._number(this._amount),
      durationMs: this._number(this._duration),
    };
    if (node.type === 'visual') node.config = {
      ...node.config, scope, graphic: this._number(this._asset), hue: this._number(this._hue),
    };
    if (node.type === 'sound') node.config = { scope, sound: this._number(this._asset) };
    if (node.type === 'delay') node.config = { ms: this._number(this._duration) };
    if (node.type === 'shield' || node.type === 'poison') node.config = {
      scope, amount: this._number(this._amount), durationMs: this._number(this._duration),
    };
    if (node.type === 'cleanse') node.config = { scope };
    if (node.type === 'time-gate') node.config = { phase: this._variant._value };
    if (node.type === 'chance-gate') node.config = { chance: this._number(this._amount) };
    if (node.type === 'health-gate' || node.type === 'mana-gate') {
      const value = this._amount.value.trim();
      if (!/^\d{1,3}$/.test(value) || Number(value) > 100) {
        this._message('Enter a whole percentage from 0 to 100 in Threshold.');
        return;
      }
      node.config = { scope, comparison: this._variant._value.replace(' ', '-'), threshold: Number(value) };
    }
    if (node.type === 'relation-gate') {
      const relation = this._variant._value;
      node.config = { relation: relation === 'guildmate' ? 'guild' : relation, invert: scope === 'target is not' };
    }
    if (node.type === 'transform') node.config = {
      artId: this._number(this._asset), hue: this._number(this._hue),
    };
    this._message(`Updated ${node.id}.`);
    this._rebuildGraph();
  }

  _beginConnect(port = 'flow') {
    this._connectPort = port;
    if (!this.permissions.edit || !this._selectedId) return;
    this._connectFrom = this._selectedId;
    this._message(`Wiring ${this._selectedId} · ${port==='no'?'NO':'YES'} · select a left input.`);
  }

  _toggleConnection(from, to) {
    if (!this.permissions.edit || !from || !to || from === to) return false;
    const fromPort = this._connectPort ?? 'flow';
    const current = this._graph.edges.find(edge=>edge.from===from && edge.to===to);
    const duplicate = current && (current.fromPort ?? 'flow')===fromPort;
    if (current && !duplicate) {
      current.fromPort=fromPort;
      this._connectFrom=null;
      this._rebuildGraph();
      return true;
    }
    if (duplicate) {
      this._graph.edges = this._graph.edges.filter((edge) => edge.from !== from || edge.to !== to);
      this._message(`Disconnected ${from} → ${to}.`);
    } else if (this._graph.edges.length < (this.catalog.limits?.edges ?? 64)) {
      this._graph.edges.push({ from, fromPort, to, toPort: 'flow' });
      this._message(`Connected ${from}.${fromPort} → ${to}.flow.`);
    } else {
      this._message('This schema has reached its connection limit.');
      return false;
    }
    this._connectFrom = null;
    this._rebuildGraph();
    return true;
  }

  _contentPoint(screenX, screenY) {
    const ui = uiManagerInstance.get();
    const point = ui?.screenToLogical?.(screenX, screenY) ?? { x: screenX, y: screenY };
    return {
      x: (point.x - this.x) / (this.contentScale || 1) - this._canvas.x,
      y: (point.y - this.y) / (this.contentScale || 1) - this._canvas.y + this._canvas.scrollY,
    };
  }

  _startNodeDrag(node, button, btn, localX, localY) {
    if (!this.permissions.edit || btn !== 0) return;
    this._nodeDragCleanup?.();
    const ui = uiManagerInstance.get();
    const press = ui?._pressed;
    const start = this._contentPoint(press?.sx ?? 0, press?.sy ?? 0);
    const x0 = node.x, y0 = node.y;
    const wire = localX >= NODE_W - 18;
    if (wire) {
      this._connectFrom = node.id;
      this._connectPort = this._twoOutputs.has(node.type) && (localY ?? start.y-y0)>NODE_H/2 ? 'no' : 'flow';
      this._message(`Drag ${node.id}.${this._connectPort} to a left input port.`);
    }
    const onMove = (event) => {
      const point = this._contentPoint(event.clientX, event.clientY);
      if (wire) {
        this._drawEdges(point);
        return;
      }
      node.x = Math.max(0, Math.min(this._canvas.contentWidth - NODE_W, Math.round(x0 + point.x - start.x)));
      node.y = Math.max(0, Math.min(4000, Math.round(y0 + point.y - start.y)));
      button.setPosition(node.x, node.y);
      this._drawEdges();
    };
    const cleanup = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      this._nodeDragCleanup = null;
    };
    const onUp = (event) => {
      cleanup();
      if (wire) {
        const hit = ui?.pickAtScreen?.(event.clientX, event.clientY);
        const targetId = hit?.control?._schemaNodeId;
        if (targetId && targetId !== node.id && (hit.lx ?? NODE_W) <= 22) {
          this._toggleConnection(node.id, targetId);
          return;
        }
        this._connectFrom = null;
        this._message('Wire cancelled: release over a left input port.');
      }
      this._rebuildGraph();
    };
    this._nodeDragCleanup = cleanup;
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp, { once: true });
  }

  _deleteSelected() {
    if (!this.permissions.edit || this._selectedId === 'start') return;
    const id = this._selectedId;
    this._graph.nodes = this._graph.nodes.filter((node) => node.id !== id);
    this._graph.edges = this._graph.edges.filter((edge) => edge.from !== id && edge.to !== id);
    this._selectedId = 'start';
    this._rebuildGraph(); this._selectNode('start');
  }

  _moveSelected(dx, dy) {
    if (!this.permissions.edit) return;
    const node = this._node(this._selectedId);
    if (!node) return;
    node.x = Math.max(0, Math.min(390, node.x + dx));
    node.y = Math.max(0, Math.min(900, node.y + dy));
    this._rebuildGraph();
  }

  _drawEdges(pointer = null) {
    if (this._edgeGraphic) {
      try { this._canvas.content.removeChild(this._edgeGraphic); } catch { /* detached */ }
      this._edgeGraphic.destroy();
    }
    const edges = new Graphics();
    const byId = new Map(this._graph.nodes.map((node) => [node.id, node]));
    const portY = (node,port)=>node.y+(this._twoOutputs.has(node.type) ? (port==='no'?32:12) : NODE_H/2);
    const drawWire = (x1, y1, x2, y2, temporary = false, negative = false) => {
      const color=negative ? 0xf98b80 : 0xd3b76d;
      const mid = x1 + (x2 - x1) / 2;
      edges.moveTo(x1, y1).bezierCurveTo(mid, y1, mid, y2, x2, y2)
        .stroke({ width: temporary ? 1 : 2, color: temporary ? 0x80cfff : color, alpha: 0.9 });
      if (!temporary) edges.moveTo(x2, y2).lineTo(x2 - 7, y2 - 4)
        .lineTo(x2 - 7, y2 + 4).closePath().fill({ color, alpha: 0.9 });
    };
    for (const edge of this._graph.edges) {
      const from = byId.get(edge.from), to = byId.get(edge.to);
      if (from && to) drawWire(from.x + NODE_W, portY(from,edge.fromPort), to.x, to.y + NODE_H / 2,false,edge.fromPort==='no');
    }
    const from = pointer && byId.get(this._connectFrom);
    if (from) drawWire(from.x + NODE_W, portY(from,this._connectPort), pointer.x, pointer.y, true);
    this._edgeGraphic = edges;
    this._canvas.addContent(edges);
  }

  _rebuildGraph() {
    for (const control of this._nodeControls.splice(0)) {
      this._canvas.remove(control); control.dispose?.();
    }
    this._drawEdges();
    for (const node of this._graph.nodes) {
      const selected = node.id === this._selectedId ? '◆ ' : '';
      const button = new Button({
        ...BUTTON, width: NODE_W, height: NODE_H, backgroundColor:selected ? 0x21413f : 0x192c3a,
        label: `${selected}${node.type}\n${nodeSummary(node)}`,
      });
      button._schemaNodeId = node.id;
      button.setPosition(node.x, node.y);
      button.onClick = (_btn, lx, ly) => {
        if (lx >= NODE_W - 18) {
          this._selectedId = node.id;
          this._beginConnect(this._twoOutputs.has(node.type) && ly>NODE_H/2 ? 'no' : 'flow');
        } else if (lx <= 22 && this._connectFrom) {
          this._toggleConnection(this._connectFrom, node.id);
        } else this._selectNode(node.id);
      };
      button.onDragStart = (btn, lx, ly) => this._startNodeDrag(node, button, btn, lx, ly);
      const tint = new Graphics();
      tint.roundRect(2, 2, NODE_W - 4, 4, 2).fill({ color: NODE_COLORS[node.type] ?? 0xffffff, alpha: 0.95 });
      tint.circle(4, NODE_H / 2, 4).fill({ color: 0x80cfff }).stroke({ width: 1, color: 0xffffff });
      if (this._twoOutputs.has(node.type)) {
        tint.circle(NODE_W-5,12,5).fill({color:0xe9c460});
        tint.moveTo(NODE_W-8,12).lineTo(NODE_W-6,14).lineTo(NODE_W-2,10).stroke({color:0x11232a,width:1.6});
        tint.circle(NODE_W-5,32,5).fill({color:0xf98b80});
        tint.moveTo(NODE_W-8,32).lineTo(NODE_W-2,32).stroke({color:0x11232a,width:1.6});
      } else tint.circle(NODE_W - 4, NODE_H / 2, 4).fill({ color: 0xffd66d }).stroke({ width: 1, color: 0xffffff });
      button.node.addChild(tint);
      this._canvas.add(button); this._nodeControls.push(button);
    }
    const height = Math.max(438, ...this._graph.nodes.map((node) => node.y + NODE_H + 20));
    this._canvas.setContentHeight(height);
  }

  _previewArea() {
    return {
      shape:this._shape._value,
      radius:this._number(this._radius), angle:this._number(this._angle),
    };
  }

  _draft() {
    return {
      id: this._draftId,
      spellId: this._spellId,
      name: this._name.value,
      school: this._school._value,
      ...(this._schoolName ? { schoolName:this._schoolName } : {}),
      target: this._target._value,
      mana: this._number(this._mana), range: this._number(this._range),
      castTimeMs: this._number(this._castTime), cooldownMs: this._number(this._cooldown),
      area:this._previewArea(),
      graph: cloneGraph(this._graph),
    };
  }

  _showAnalysis(cost) {
    const draft = this._analysisDraft;
    this._analysisDraft = null;
    if (!draft || !this.node.visible || this._analysis?.open) return;
    if (JSON.stringify(this._draft()) !== JSON.stringify(draft))
      return this._message('The graph changed. Check its cost again.');
    if (!cost.ok) return this._message((cost.errors ?? ['Invalid graph.']).join(' '));
    if (![cost.requiredMana,cost.requiredRecovery,cost.impact,cost.requiredRank,cost.minScribeSkill].every(Number.isFinite)
        || !Array.isArray(cost.materials) || !Array.isArray(cost.errors)) return this._message('Unavailable analysis.');
    this._message('Analysis complete. Publication still requires server approval.');
    this._analysis = openArcaneAnalysis(draft,cost,nodeSummary,(school,match) => {
      this._schoolName = school;
      if (match) {
        this._mana.setValue(String(Math.max(draft.mana,cost.requiredMana)));
        this._cooldown.setValue(String(Math.max(draft.cooldownMs,cost.requiredRecovery-draft.castTimeMs)));
      }
      this._message('Graph updated. Save or publish to keep your changes.');
    });
  }

  _send(kind, payload = this._draft()) {
    if (this._rehearsal) { this._message('Choose Use this effect or Cancel before sending the graph.'); return; }
    try {
      net.sendNodeUOMessage({
        kind: NodeUOJsonKind.Event, feature: 'spell.composer',
        payload: { operation: kind === NodeUOSpellComposerMessage.Publish ? 'publish'
          : kind === NodeUOSpellComposerMessage.Scribe ? 'scribe' : 'save',
          eventKind: kind, requestId: this.requestId, data: payload },
        idempotencyKey: `spell:${this.requestId}:${kind}:${++this._submission}`,
      });
    }
    catch (error) { this._message(`Send failed: ${error?.message ?? error}`); }
  }

  _save() {
    if (!this.permissions.edit) return;
    this._message('Validating graph on the server…');
    this._send(NodeUOSpellComposerMessage.Save);
  }

  _publish() {
    if (!this.permissions.publish) return;
    this._message('Running graph, cost and cooldown checks…');
    this._send(NodeUOSpellComposerMessage.Publish);
  }

  _scribe() {
    if (!this.permissions.scribe || !this._draftId) {
      this._message('Select a published spell before scribing.');
      return;
    }
    this._message('Scribing onto a blank scroll…');
    this._send(NodeUOSpellComposerMessage.Scribe, { id: this._draftId, sourceSerial: this.sourceSerial });
  }

  _loadDraft(draft) {
    if (!draft) return;
    this._schoolName = draft.schoolName ?? '';
    this._draftId = draft.id ?? null; this._spellId = draft.spellId ?? null;
    this._name.setValue(draft.name ?? ''); this._school.setValue(draft.school ?? 'custom');
    this._target.setValue(draft.target ?? 'mobile'); this._mana.setValue(String(draft.mana ?? 0));
    this._range.setValue(String(draft.range ?? 0)); this._castTime.setValue(String(draft.castTimeMs ?? 0));
    this._cooldown.setValue(String(draft.cooldownMs ?? 0)); this._shape.setValue(draft.area?.shape ?? 'single');
    this._radius.setValue(String(draft.area?.radius ?? 0)); this._angle.setValue(String(draft.area?.angle ?? 0));
    this._graph = cloneGraph(draft.graph ?? initialGraph());
    this._nextNode = this._graph.nodes.length + 1;
    this._selectedId = this._graph.nodes[0]?.id ?? 'start';
    this._connectFrom = null;
    this._rebuildGraph(); this._selectNode(this._selectedId); this._drawAreaPreview();
    this._message(draft.published
      ? `Published spell #${draft.spellId}.${scribingSummary(draft)}`
      : 'Draft loaded.');
  }

  _clear() {
    if (!this.permissions.edit) return;
    this._draftPicker.setValue('New spell',{silent:true});
    this._loadDraft({name:'',school:'custom',target:'mobile',mana:20,range:8,castTimeMs:750,cooldownMs:2500});
    this._message('New schema. Add and connect blocks, then validate it.');
  }

  _drawAreaPreview() {
    const g = this._areaPreview;
    if (!g) return;
    const shape = this._shape?._value ?? 'single';
    const radius = Math.max(1, Math.min(12, this._number(this._radius)));
    const size = 5 + radius * 1.4, x = 754, y = 574;
    g.clear().circle(x, y, 3).fill({ color: 0xffe080 });
    if (shape === 'circle') g.circle(x, y, size).fill({ color: 0x4ca6ff, alpha: 0.2 }).stroke({ width: 1, color: 0x8fc8ff });
    else if (shape === 'cone') {
      const angle = Math.max(15, Math.min(180, this._number(this._angle))) * Math.PI / 180;
      g.moveTo(x, y).arc(x, y, size, -angle / 2, angle / 2).closePath()
        .fill({ color: 0xff7b42, alpha: 0.24 }).stroke({ width: 1, color: 0xffb080 });
    } else if (shape === 'line') g.roundRect(x, y - 3, size + 8, 6, 2)
      .fill({ color: 0x9d76ff, alpha: 0.28 }).stroke({ width: 1, color: 0xc8b0ff });
  }

  tick() {
    if (this._book?.root.open) return;
    this._rehearsal?.tick();
    // The preview depends on five fields. Avoid copying and serialising a
    // potentially 64-node graph on every frame.
    const area=this._previewArea(), target=this._target._value, range=this._number(this._range);
    const signature = `${range}/${target}/${area.shape}/${area.radius}/${area.angle}`;
    if (signature === this._previewSignature) return;
    this._previewSignature = signature;
    bus.emit('spell-composer:range-preview', { range,target,area });
  }

  dispose() {
    this._analysis?.close();
    this._book?.dispose();
    bus.emit('spell-composer:range-preview', null);
    this._nodeDragCleanup?.();
    this._unsub?.();
    super.dispose?.();
  }
}
