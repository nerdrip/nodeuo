import { assets } from '../assets/asset-manager.js';
import { bus } from '../core/event-bus.js';
import { world } from '../world/world.js';
import { livingScene } from '../world/living-scene.js';
import { profile } from '../managers/profile-manager.js';
import { activeIcons } from '../managers/active-icons-manager.js';
import { dragDrop } from '../managers/drag-drop.js';
import {
  OutfitQueue,
  saveOutfit,
  outfitPreview,
  wearable,
  carriedBy,
} from '../managers/field-outfits.js';
import { tooltips, tooltipNumericStats } from '../managers/tooltip-manager.js';
import { useItemQueue } from '../managers/use-item-queue.js';
import { staticEntry } from '../shared/tiledata.js';
import { EQUIPMENT_RACKS } from './controls/paperdoll-symbols.js';
import { effectText, effectTime } from './gumps/buff-gump.js';
import { installFieldStyle } from './field-style.js';
import { catalog } from '../managers/pack-catalog.js';
import { net } from '../net/net-client.js';
import { buildUnicodeSpeech } from '../net/outgoing.js';
import { markOf } from './voyage.js';

const slots = new Map(EQUIPMENT_RACKS.flat());
const tabs = ['View', 'Pack', 'Outfits', 'Effects', 'Windows'];
const el = (parent, tag, text = '', style = '') => {
  const node = document.createElement(tag);
  node.textContent = text;
  node.className = style;
  parent.append(node);
  return node;
};
const row = (parent) => el(parent, 'div', '', 'field-line');
function btn(parent, title, fn, active) {
  const button = el(parent, 'button', title);
  button.type = 'button';
  if (active !== undefined) button.setAttribute('aria-pressed', String(active));
  button.onclick = fn;
  return button;
}
function itemLabel(item) {
  const name =
    item?.name || staticEntry(assets.tiledata, item?.itemId)?.name || `Art 0x${item.itemId.toString(16)}`;
  return String(name).replace(/%([^/%]*)(?:\/([^%]*))?%/g, (_match, _plural, single) => single ?? '');
}
// Draw a thumbnail from a decoded page that the client already owns. The
// swatch shows the base art. The authoritative dye ID stays in the detail
// row. Compressed pages can keep a category glyph without a GPU readback.
function thumbnail(parent, item, group = 'Wear') {
  const icon = el(
    parent,
    'span',
    { Hands: '⚔', Magic: '✧', Supplies: '✚', Goods: '◇', Wear: '♢' }[group] || '◇',
    'field-icon',
  );
  icon.setAttribute('aria-hidden', 'true');
  const tex = assets.staticTextureSync?.(item.itemId);
  const source = tex?.source?.resource;
  if (!tex?.frame || !source?.width || !(source.close || source.getContext || source.tagName)) return;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 42;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const { x, y, width: w, height: h } = tex.frame;
  const ratio = tex.source.resolution || 1;
  const scale = Math.min(40 / w, 40 / h);
  try {
    ctx.drawImage(
      source,
      x * ratio,
      y * ratio,
      w * ratio,
      h * ratio,
      (42 - w * scale) / 2,
      (42 - h * scale) / 2,
      w * scale,
      h * scale,
    );
    icon.replaceChildren(canvas);
  } catch {
    /* A pager can evict an ImageBitmap during a graphics change. */
  }
}
function packSerial() {
  return world.player?.equipment.get(21)?.serial;
}
function activeEffects(now) {
  return activeIcons
    .list()
    .map((buff) => ({
      ...effectText(buff),
      id: buff.icon,
      left: buff.expiresAt ? Math.max(0, Math.ceil((buff.expiresAt - now) / 1000)) : Infinity,
      duration: buff.duration || 0,
    }))
    .sort((a, b) => Number(b.harmful) - Number(a.harmful) || a.left - b.left);
}

export class FieldKit {
  constructor(field) {
    this.field = field;
    this.queue = new OutfitQueue(world, dragDrop, (msg) => {
      this.message(msg);
      if (this.panel && this.tab === 'Outfits') this.showOutfits();
      if (this.panel && this.tab === 'Pack') this.dirty = true;
    });
    this.tab = 'View';
    this.category = 'All';
    this.search = '';
    this.scope = 'all';
    this.order = 'name';
    this.selected = 0;
    this.page = 0;
    this.nextUpdate = 0;
    this.invalidate = () => {
      this.dirty = true;
    };
    this.subs = [
      'container:contents',
      'gump:opened',
      'gump:disposed',
      'container:item-update',
      'mobile:equip',
      'entity:removed',
      'active-icons:changed',
    ].map((topic) => bus.on(topic, this.invalidate));
    this.subs.push(
      bus.on('tooltip:lines', ({ serial }) => {
        if (this.panel && this.tab === 'Pack' && (serial === this.selected || serial === this.other))
          this.compare();
      }),
    );
    this.subs.push(bus.on('drag:rejected', () => this.queue.cancel('The shard rejected the change.')));
  }
  message(text) {
    if (this.output) this.output.textContent = text;
  }
  close() {
    this.queue.cancel();
    this.panel?.remove();
    this.panel = this.output = this.detail = null;
    this.entryName = this.section = this.navigation = this.list = this.filters = this.pages = null;
    this.rows = [];
  }
  destroy() {
    this.close();
    this.strip?.remove();
    for (const off of this.subs) off();
  }
  toggle(tab) {
    if (this.panel && !tab) {
      this.close();
      return;
    }
    if (tab) this.tab = tab;
    if (!this.panel) {
      installFieldStyle();
      const p = (this.panel = el(document.body, 'aside', '', 'uo-field'));
      p.dataset.uoOverlay = '';
      p.setAttribute('role', 'dialog');
      p.setAttribute('aria-label', 'Field kit');
      p.addEventListener('keydown', (e) => {
        if (
          e.key === 'Escape' ||
          (e.altKey && e.shiftKey && e.code === 'Digit2' && !e.ctrlKey && !e.metaKey)
        ) {
          e.preventDefault();
          this.close();
        }
        e.stopPropagation();
      });
      const heading = el(p, 'header');
      const title = el(heading, 'div');
      el(title, 'small', 'Britannia   /   Alt + Shift + 2');
      el(title, 'strong', 'Field kit');
      btn(heading, 'Close', () => this.close());
      this.navigation = el(p, 'nav');
      this.section = el(p, 'section');
      this.output = el(p, 'output');
      this.output.setAttribute('aria-live', 'polite');
    }
    this.draw();
  }
  draw() {
    this.message('');
    this.navigation.replaceChildren();
    for (const name of tabs)
      btn(
        this.navigation,
        name,
        () => {
          if (name === this.tab) return;
          this.queue.cancel();
          this.tab = name;
          this.draw();
        },
        name === this.tab,
      );
    this.section.replaceChildren();
    this.section.scrollTop = 0;
    this.dirty = false;
    if (this.tab === 'Pack') this.showPack();
    else if (this.tab === 'Outfits') this.showOutfits();
    else if (this.tab === 'Effects') this.showEffects(performance.now());
    else if (this.tab === 'Windows') this.showWindows();
    else this.showView();
  }
  option(title, path, choices) {
    el(this.section, 'h3', title);
    const line = row(this.section);
    for (const [text, value] of choices)
      btn(
        line,
        text,
        () => {
          const previousScroll = this.section.scrollTop;
          profile.set(path, value);
          this.field.sync();
          this.nextUpdate = 0;
          this.draw();
          this.section.scrollTop = previousScroll;
        },
        profile.get(path) === value,
      );
  }
  showWindows() {
    const desk = this.field.windows;
    const area = this.section;
    this.option('Panel finish', 'video.fieldTheme', [
      ['Classic', 'classic'],
      ['Nightfall', 'night'],
      ['Amber', 'amber'],
    ]);
    el(
      area,
      'p',
      'Styles resizable backgrounds in local windows and standard shard panels. Original books, bags and custom artwork keep their own shapes.',
    );
    this.option('Window placement', 'video.fieldWindows', [
      ['Manual', 'manual'],
      ['Explore', 'explore'],
      ['Combat', 'combat'],
      ['Workshop', 'workshop'],
    ]);
    el(
      area,
      'p',
      'Explore keeps maps high. Combat brings stats and spells forward. Workshop puts supplies beside your gear. Presets arrange open and new windows around the character.',
    );
    const refresh = (text) => {
      this.draw();
      this.message(text);
    };
    const actions = row(area);
    btn(actions, 'Arrange now', () => refresh('Arranged ' + desk.arrange(true) + ' windows.'));
    btn(actions, 'Undo', () => refresh('Restored ' + desk.undo() + ' windows.')).disabled =
      !desk.previous.size;
    el(area, 'h3', 'Your layouts');
    el(
      area,
      'p',
      'Save positions for up to 32 open windows. Restore moves matching windows and returns to Manual. Pinned, grouped, locked and shard windows stay put.',
    );
    const saveLine = row(area);
    const input = el(saveLine, 'input');
    input.placeholder = 'Layout name';
    input.maxLength = 26;
    input.setAttribute('aria-label', 'Layout name');
    const save = () => refresh(desk.save(input.value));
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.isComposing) save();
    });
    btn(saveLine, 'Save layout', save);
    for (const entry of desk.sets) {
      const line = row(el(area, 'article'));
      el(line, 'strong', entry.name);
      el(line, 'small', entry.points.length + ' saved');
      btn(line, 'Restore', () => {
        const n = desk.restore(entry);
        refresh(n ? 'Restored ' + n + ' windows.' : 'No matching windows are open.');
      });
      const forget = btn(line, 'Forget', () => {
        if (forget.textContent === 'Forget') {
          forget.textContent = 'Confirm';
          return;
        }
        desk.forget(entry);
        refresh('Layout removed.');
      });
    }
  }
  showView() {
    const area = this.section;
    const actions = row(area);
    btn(actions, '3D fitting room', () => {
      this.close();
      bus.emit('ui:fitting-room');
    });
    btn(actions, 'Photo mode', () => this.field.photoMode());
    btn(actions, 'Field notes', () => this.field.showNotes());
    btn(actions, 'Wayfinder', () => this.field.showWayfinder());
    btn(actions, 'Graphics options', () => {
      this.close();
      bus.emit('macro:gump', { kind: 'options' });
    });
    this.option('2D rendering', 'video.enhanced2D', [
      ['Classic', false],
      ['Enhanced', true],
    ]);
    if (this.field.enhanced) {
      el(
        area,
        'p',
        'Select visible pixels, including clothing and mounts. Alt + wheel cycles stacked targets. Nearby gear catches torchlight and rain when environmental effects are active.',
      );
      this.option('Walls and upper floors', 'video.fieldFloors', [
        ['Normal roofs', 'classic'],
        ['Clear sight', 'smart'],
        ['Cutaway', 'cutaway'],
      ]);
      el(
        area,
        'p',
        'Clear sight fades covering trees and walls. Cutaway also fades upper walls of your current building.',
      );
      this.option('Zoom stops', 'video.fieldZoom', [
        ['Smooth', 'smooth'],
        ['Pixel perfect · 1–4×', 'pixel'],
      ]);
      if (this.field.lens.pixel)
        el(
          area,
          'p',
          'Integer zoom keeps full render resolution. Use Smooth to allow downscaling on slower devices.',
        );
      this.option('Overhead text', 'video.fieldText', [
        ['Scale with world', 'world'],
        ['Adaptive', 'adaptive'],
        ['Large', 'large'],
      ]);
      this.option('Ground and sky', 'video.fieldWeather', [
        ['Classic', 'classic'],
        ['Tracks only', 'tracks'],
        ['Tracks + weather', 'full'],
      ]);
      this.option('Spell visuals', 'video.fieldMagic', [
        ['Classic', 'classic'],
        ['Target only', 'target'],
        ['Schools + target', 'full'],
      ]);
      el(
        area,
        'p',
        'Enable environmental details in Graphics for mist, cloud shadows and tracks. Reduced motion and frame pressure limit extra effects.',
      );
    } else
      el(
        area,
        'p',
        'Enable Enhanced for silhouette targeting, label spacing, camera easing, material lighting and floor controls.',
      );
    this.option('Heads-up display', 'video.fieldHud', [
      ['Standard', 'default'],
      ['Travel', 'travel'],
      ['Minimal', 'minimal'],
    ]);
    el(
      area,
      'p',
      'Travel replaces the action bar with vitals and timed effects. Minimal also tucks away the menu, journal and diagnostics. Open Field again with Alt + Shift + 2.',
    );
    const { sites, residents } = livingScene(world);
    if (!sites.length && !residents.length) return;
    el(area, 'h3', 'Life nearby');
    for (const s of sites) {
      const card = el(area, 'article');
      const heading = row(card);
      el(heading, 'strong', s.name);
      el(heading, 'span', s.phase + ' · ' + s.health + '%', 'good');
      el(card, 'small', [s.spell, s.history.at(-1)?.text].filter(Boolean).join(' · '));
    }
    for (const r of residents) {
      const line = row(area);
      el(line, 'strong', r.name);
      el(line, 'small', r.activity + (r.next ? '  →  ' + r.next : ''));
    }
  }
  showPack() {
    const area = this.section;
    const searchRow = row(area);
    const input = el(searchRow, 'input');
    input.type = 'search';
    input.value = this.search;
    input.placeholder = 'Item, set, bag, note or serial';
    input.setAttribute('aria-label', 'Search pack');
    input.oninput = () => {
      this.search = input.value;
      this.page = 0;
      this.listItems();
    };
    btn(searchRow, 'Open bag', () => bus.emit('macro:open-backpack'));
    const tools = row(area);
    const choose = (key, title, values) => {
      const picker = el(tools, 'select');
      picker.setAttribute('aria-label', title);
      for (const [value, label] of Object.entries(values)) el(picker, 'option', label).value = value;
      picker.value = this[key];
      picker.onchange = () => {
        this[key] = picker.value;
        this.page = 0;
        this.listItems();
      };
    };
    choose('scope', 'Search in', { all: 'Pack, worn & open bags', pack: 'Backpack', worn: 'Equipped', open: 'Open bags' });
    choose('order', 'Order by', { name: 'By name', stacks: 'Largest stacks', source: 'By container', slot: 'By slot' });
    tools.title = 'Only this list is sorted. Your bags keep their original positions.';
    this.filters = row(area);
    this.filters.classList.add('field-filters');
    this.list = el(area, 'div', '', 'field-table');
    this.pages = row(area);
    this.detail = el(area, 'div', '', 'field-detail');
    this.listItems();
  }
  listItems() {
    const opened = new Set((this.field.scene?._ui?.gumps ?? []).filter(g => g.type === 'container')
      .map(g => g.containerSerial >>> 0).filter(Boolean));
    const rows = catalog(world, {
      opened, scope: this.scope, order: this.order, label: itemLabel,
      layerOf: item => item.layer || staticEntry(assets.tiledata, item.itemId)?.layer || 0,
      category: this.category, search: this.search, marks: profile.get('ui.itemMarks') || {},
      sets: profile.get('ui.fieldOutfits'),
    });
    this.filters.replaceChildren();
    for (const name of ['All', 'Hands', 'Wear', 'Magic', 'Supplies', 'Goods', 'Sets', '★']) {
      const b = btn(
        this.filters,
        name,
        () => {
          this.category = name;
          this.page = 0;
          this.listItems();
        },
        name === this.category,
      );
      if (name === '★') b.setAttribute('aria-label', 'Favorites');
    }
    this.list.replaceChildren();
    this.pages.replaceChildren();
    this.page = Math.max(0, Math.min(this.page, Math.ceil(rows.length / 24) - 1));
    this.rows = rows.slice(this.page * 24, this.page * 24 + 24);
    if (!this.rows.length)
      el(
        this.list,
        'p',
        'No matches in loaded bags. Open your backpack and any nested bags to load their contents.',
      );
    if (!this.rows.some((r) => r.item.serial === this.selected)) this.selected = this.rows[0]?.item.serial;
    for (const r of this.rows) {
      const b = btn(
        this.list,
        '',
        () => {
          this.selected = r.item.serial;
          for (const other of this.list.children) other.setAttribute('aria-pressed', String(other === b));
          this.compare();
        },
        this.selected === r.item.serial,
      );
      b.className = 'field-item';
      thumbnail(b, r.item, r.group);
      const title = el(b, 'strong');
      el(title, 'span', (r.favorite ? '★  ' : '') + r.name);
      el(title, 'small', [r.source, ...r.outfits].join(' · '), r.outfits.length ? 'good' : '');
      if (r.outfits.length) b.dataset.outfit = 'true';
      el(b, 'small', slots.get(r.layer) || r.group);
      el(b, 'span', '× ' + (r.item.amount || 1));
    }
    el(this.pages, 'strong', rows.length + ' known items');
    if (rows.length > 24) {
      btn(this.pages, 'Previous', () => {
        this.page--;
        this.listItems();
      }).disabled = !this.page;
      btn(this.pages, 'Next', () => {
        this.page++;
        this.listItems();
      }).disabled = (this.page + 1) * 24 >= rows.length;
    }
    this.compare();
  }
  compare() {
    const entry = this.rows.find((r) => r.item.serial === this.selected);
    this.detail.replaceChildren();
    this.detail.hidden = !entry;
    this.other = 0;
    if (!entry) return;
    const { layer, item } = entry;
    const equipped = !entry.worn && wearable(layer) ? world.player.equipment.get(layer) : null;
    const baseline = this.baseline && this.baseline.serial !== item.serial && world.items.get(this.baseline.serial);
    const compare = baseline && markOf(baseline) === this.baseline.key ? baseline : equipped;
    const header = row(this.detail);
    el(header, 'strong', entry.name);
    const key = markOf(item);
    btn(header, entry.favorite ? '★ Saved' : '☆ Save', () => {
      const marks = { ...profile.get('ui.itemMarks') };
      if (entry.favorite && !marks[key]?.note) delete marks[key];
      else marks[key] = { ...marks[key], favorite: !entry.favorite };
      if (Object.keys(marks).length > 512) return this.message('Up to 512 marked items.');
      profile.set('ui.itemMarks', marks);
      this.listItems();
    }, entry.favorite);
    if (entry.carried && wearable(layer)) {
      btn(header, 'Try on', () => bus.emit('ui:fitting-room', { carried: item })).disabled = !!this.queue.active;
      const equip = btn(header, equipped ? 'Swap' : 'Equip', () => {
        if (equipped && equip.textContent === 'Swap') {
          equip.textContent = 'Confirm swap';
          this.message('The equipped piece will go into your backpack first.');
          return;
        }
        this.queue.start({
          name: entry.name,
          owner: world.player.serial,
          slots: [{ serial: item.serial, itemId: item.itemId, layer }],
        });
      });
      equip.disabled = !!this.queue.active;
    }
    if ((entry.carried || entry.worn) && net.nodeUONegotiated && (item.amount ?? 1) === 1) {
      btn(header, 'History', () => {
        net.send(buildUnicodeSpeech('[legends ' + (item.serial >>> 0), { type: 0, hue: 0x03b2 }));
        this.close();
      });
    }
    if (entry.carried) btn(header, 'Use', () => {
      if (carriedBy(world, item.serial, packSerial())) {
        useItemQueue.enqueue(item.serial);
        this.close();
      }
    });
    const describe = (piece) => {
      tooltips.request(piece.serial, piece);
      const lines = tooltips.linesFor(piece.serial);
      const stats = tooltipNumericStats(lines);
      return { stats, lines };
    };
    const source = describe(item);
    const state = row(this.detail);
    el(state, 'small', 'Hue ' + (item.hue || 0) + '  ·  0x' + item.serial.toString(16));
    if (entry.carried) btn(state, 'Track stock', () => {
      if (!carriedBy(world, item.serial, packSerial())) return this.message('Choose an item in your own pack.');
      this.field.showNotes({ name: entry.name, itemId: item.itemId, hue: item.hue ?? 0, amount: item.amount });
    }).disabled = !!this.queue.active;
    btn(state, this.baseline ? 'End comparison' : 'Compare', () => {
      this.baseline = this.baseline ? null : { serial: item.serial, key };
      this.message(this.baseline ? 'Select another item to compare it with ' + entry.name + '.' : '');
      this.compare();
    }, !!this.baseline);
    const inspect = btn(state, tooltips.pinnedSerials().includes(item.serial) ? 'Unpin' : 'Inspect', () => {
      if (tooltips.pinnedSerials().includes(item.serial)) {
        tooltips.unpin(item.serial);
        inspect.textContent = 'Inspect';
      } else if (tooltips.pin(item.serial)) inspect.textContent = 'Unpin';
      else this.message('The shard has not sent any properties yet. Try again in a moment.');
    });
    if (!compare) {
      el(
        this.detail,
        'p',
        entry.worn ? 'Currently equipped.' : wearable(layer) ? 'Nothing worn in this slot.' : 'Inspect to pin the shard’s property list.',
      );
      return;
    }
    this.other = compare.serial;
    const worn = describe(compare);
    el(this.detail, 'p', 'Compared with ' + itemLabel(compare) + (slots.has(layer) ? ' · ' + slots.get(layer) : ''));
    const keys = new Set([...source.stats.keys(), ...worn.stats.keys()]);
    if (!keys.size) el(this.detail, 'small', 'No numeric properties received for comparison.');
    for (const key of keys) {
      const line = row(this.detail);
      const a = source.stats.get(key),
        b = worn.stats.get(key);
      el(line, 'strong', key);
      el(line, 'small', (b ?? '—') + ' → ' + (a ?? '—'));
      const diff = a - b;
      el(
        line,
        'small',
        Number.isFinite(diff) ? (diff > 0 ? '+' : '') + Number(diff.toFixed(2)) : '—',
        diff > 0 ? 'good' : diff < 0 ? 'warn' : '',
      );
    }
  }
  showOutfits() {
    const area = this.section;
    const stored = profile.get('ui.fieldOutfits');
    const sets = (Array.isArray(stored) ? stored : []).filter((s) => s?.owner === world.player?.serial);
    const others = (Array.isArray(stored) ? stored : []).filter((s) => s?.owner !== world.player?.serial);
    const name = this.entryName?.value || '';
    area.replaceChildren();
    el(
      area,
      'p',
      'Save worn pieces on this character. Open their bags before changing. Only saved slots are replaced. Each move waits for the shard.',
    );
    const line = row(area);
    const input = (this.entryName = el(line, 'input'));
    input.placeholder = 'Outfit name';
    input.value = name;
    input.maxLength = 32;
    input.setAttribute('aria-label', 'Outfit name');
    btn(line, 'Save current', () => {
      const set = saveOutfit(world.player, input.value);
      if (!set.name || !set.slots.length) return this.message('Enter a name and equip at least one piece.');
      if (sets.length >= 8) return this.message('Up to eight outfits per character.');
      if (sets.some((s) => s.name === set.name)) return this.message('Use a different outfit name.');
      profile.set('ui.fieldOutfits', [...others, ...sets, set]);
      input.value = '';
      this.showOutfits();
    }).disabled = !!this.queue.active;
    if (this.queue.active) btn(area, 'Stop change', () => this.queue.cancel());
    for (const set of sets) {
      const rows = outfitPreview(world, set);
      const card = el(area, 'article');
      const head = row(card);
      el(head, 'strong', set.name);
      const unavailable = rows.some((r) => r.state === 'Missing');
      btn(head, 'Equip', () => this.queue.start(set)).disabled =
        !!this.queue.active || !rows.length || unavailable || rows.every((r) => r.state === 'Worn');
      const remove = btn(head, 'Forget', () => {
        if (remove.textContent === 'Forget') {
          remove.textContent = 'Confirm';
          return;
        }
        profile.set(
          'ui.fieldOutfits',
          [...others, ...sets.filter((entry) => entry !== set)],
        );
        this.showOutfits();
      });
      remove.disabled = !!this.queue.active;
      for (const { slot, state } of rows) {
        const line = row(card);
        thumbnail(line, slot);
        el(line, 'strong', slots.get(slot.layer));
        el(line, 'small', itemLabel(slot));
        el(line, 'small', state, state === 'Missing' ? 'warn' : state === 'Worn' ? 'good' : '');
      }
    }
  }
  showEffects(now) {
    const effects = activeEffects(now);
    const key = effects
      .map((e) => [e.id, e.left, e.title, e.detail, e.duration, e.harmful].join('/'))
      .join('|');
    if (this.lastEffects === key && this.section.childElementCount) return;
    this.lastEffects = key;
    const y = this.section.scrollTop;
    this.section.replaceChildren();
    if (!effects.length) el(this.section, 'p', 'No effects reported by the shard.');
    for (const effect of effects) {
      const card = el(this.section, 'article');
      const line = row(card);
      el(line, 'strong', effect.title, effect.harmful ? 'warn' : 'good');
      el(line, 'span', effect.left === Infinity ? 'Ongoing' : effectTime(effect.left));
      if (effect.duration > 0 && effect.left !== Infinity) {
        const bar = el(card, 'progress', '', effect.harmful ? 'warn' : 'good');
        bar.max = effect.duration;
        bar.value = effect.left;
        bar.setAttribute('aria-label', effect.title);
      }
      el(
        card,
        'small',
        [effect.harmful ? 'Harmful' : 'Beneficial', effect.detail].filter(Boolean).join(' · '),
      );
    }
    this.section.scrollTop = y;
  }
  update(now, suspended, targeting) {
    this.queue.tick(now, suspended || targeting);
    if (now < this.nextUpdate) return;
    this.nextUpdate = now + 250;
    if (this.panel) {
      if (this.tab === 'Effects') this.showEffects(now);
      if (this.dirty && this.tab === 'Pack') this.listItems();
      if (this.dirty && this.tab === 'Outfits' && document.activeElement !== this.entryName)
        this.showOutfits();
      this.dirty = false;
    }
    const p = world.player;
    if (!p || suspended || this.field.hud === 'default') {
      if (this.strip) this.strip.hidden = true;
      return;
    }
    if (!this.strip) {
      installFieldStyle();
      this.strip = el(document.body, 'div', '', 'uo-field-strip');
      this.strip.dataset.uoOverlay = '';
    }
    const effects = activeEffects(now);
    const key = [
      p.hp,
      p.hpMax,
      p.mana,
      p.manaMax,
      p.stam,
      p.stamMax,
      ...effects.flatMap((e) => [e.id, e.left]),
    ].join('/');
    this.strip.hidden = false;
    this.strip.style.top = this.field.camera.viewY + this.field.camera.viewH + 8 + 'px';
    if (key === this.lastKey) return;
    this.lastKey = key;
    this.strip.replaceChildren();
    btn(this.strip, 'Field', () => this.toggle('View'));
    for (const [title, value, max, style] of [
      ['HP', p.hp, p.hpMax, 'warn'],
      ['MP', p.mana, p.manaMax, ''],
      ['ST', p.stam, p.stamMax, 'good'],
    ]) {
      el(this.strip, 'span', title + ' ' + (value ?? '—') + '/' + (max || '—'), style);
    }
    for (const effect of effects.slice(0, 2))
      el(
        this.strip,
        'span',
        (effect.left === Infinity ? '' : effectTime(effect.left) + ' ') + effect.title,
        effect.harmful ? 'warn' : 'good',
      );
    btn(this.strip, 'Effects ' + effects.length, () => this.toggle('Effects'));
  }
}
