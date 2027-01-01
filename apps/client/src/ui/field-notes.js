import { bus } from '../core/event-bus.js';
import { profile } from '../managers/profile-manager.js';
import {
  Compass, FieldTimer, Journey, RouteTrial, duration, limits, observedTile, readNotebook, supplies,
} from '../managers/field-notes.js';
import { skillNameFromClientIndex } from '../shared/skill-ids.js';
import { world } from '../world/world.js';
import { FACETS } from './gumps/hud-frame.js';
import './styles/field-notes.css';

const facet = id => FACETS[id] ?? 'Facet ' + id;
const place = p => facet(p.map) + ' · ' + p.x + ', ' + p.y;
const pages = ['Journey', 'Compass', 'Tasks', 'Timers', 'Log'];
const plans = {
  Expedition: ['Choose a rally point', 'Pack bandages and food', 'Mark the exit', 'Check the route home'],
  Workshop: ['Inspect tools', 'Count raw materials', 'Test one sample', 'Record the yield'],
  Fleet: ['Load cargo', 'Agree on a distress call', 'Plot landfall', 'Secure the vessel'],
};
const signed = n => (n > 0 ? '+' : '') + n;
const precise = ms => duration(ms) + '.' + Math.floor(ms / 100) % 10;
function write(el, value) {
  if (el.textContent !== String(value)) el.textContent = String(value);
}
function add(parent, tag, text = '', cls = '') {
  const node = document.createElement(tag);
  node.className = cls;
  node.textContent = text;
  parent.append(node);
  return node;
}
const row = (parent, cls = '') => add(parent, 'div', '', 'fn-row ' + cls);
const line = (parent, label, value = '') => {
  const group = add(parent, 'div', '', 'fn-cell');
  add(group, 'small', label);
  return add(group, 'strong', value);
};
function button(parent, text, click, cls = '') {
  const b = add(parent, 'button', text, cls);
  b.type = 'button';
  b.onclick = click;
  return b;
}
function confirm(parent, text, click) {
  const b = button(parent, text, () => {
    if (b.textContent === 'Confirm') click();
    else write(b, 'Confirm');
  });
}
function form(parent, submit) {
  const f = add(parent, 'form', '', 'fn-row');
  f.onsubmit = e => { e.preventDefault(); submit(); };
  return f;
}
function input(parent, label, length) {
  const field = add(parent, 'input');
  field.setAttribute('aria-label', label);
  field.placeholder = label;
  field.maxLength = length;
  field.required = true;
  field.autocomplete = 'off';
  return field;
}
function number(parent, label, min, max, value) {
  const field = input(parent, label, 6);
  field.type = 'number';
  field.min = min;
  field.max = max;
  field.value = value;
  return field;
}
function submit(parent, text) {
  add(parent, 'button', text, 'fn-primary').type = 'submit';
}
function chart(parent, points, caption) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 354 44');
  svg.setAttribute('preserveAspectRatio', 'none');
  svg.setAttribute('role', 'img');
  parent.append(svg);
  const path = document.createElementNS(svg.namespaceURI, 'path');
  svg.append(path);
  return () => {
    const samples = points();
    const last = samples.at(-1)?.second;
    let d = '', prev;
    for (const { second, hp } of samples) {
      if (hp == null) continue;
      d += (second === prev + 1 ? 'L' : 'M') + (354 - (last - second) * 6) + ' ' + (42 - hp * .4);
      prev = second;
    }
    path.setAttribute('d', d);
    svg.setAttribute('aria-label', caption());
  };
}

export class FieldNotes {
  constructor(field) {
    this.field = field;
    this.serial = world.player.serial;
    this.scope = profile.storageScope;
    this.key = this.scope.startsWith('uo.profile:') && this.serial
      ? 'uo.fieldnotes.v1:' + JSON.stringify([this.scope, this.serial]) : null;
    let raw;
    try {
      if (this.key) raw = localStorage.getItem(this.key);
    } catch { this.key = null; }
    this.book = readNotebook(raw);
    this.page = 'Journey';
    this.stock = [];
    this.timers = [];
    this.reset();
    this.off = [
      bus.on('skills:list', ({ skills }) => { for (const skill of skills) this.trip.skill(skill); }),
      bus.on('skills:update', ({ skill }) => this.trip.skill(skill)),
      bus.on('combat:damage', info => this.trip.damage(info, this.serial)),
    ];
  }
  tile() { return observedTile(world.player, world.mapId, this.field.scene._pendingMoves); }
  reset() {
    this.trip = new Journey(this.tile(), performance.now(), world.player);
    this.guide = null;
  }
  destroy() {
    for (const off of this.off) off();
    this.pinned = false;
    this.close();
    this.hud?.remove();
  }
  save() {
    try {
      if (this.key) localStorage.setItem(this.key, JSON.stringify(this.book));
    } catch { this.key = null; }
    if (!this.key && this.status) write(this.status, 'Storage unavailable · changes only last this session.');
  }
  track({ name, itemId, hue, amount }) {
    const stock = this.book.stock;
    this.draw('Tasks');
    let item = stock.find(t => t.itemId === itemId && t.hue === hue);
    if (!item) {
      if (stock.length === limits.stock) return write(this.status, 'Remove one supply first. Maximum eight.');
      item = { name: name.slice(0, 60), itemId, hue, min: Math.min(60000, amount || 1) };
      stock.push(item);
      this.save();
      this.draw();
    }
    this.body.querySelectorAll('.fn-stock input')[stock.indexOf(item)].focus();
    write(this.status, 'Choose the minimum to carry, then press Set.');
  }
  open() {
    const p = this.panel = add(document.body, 'aside', '', 'uo-field-notes');
    p.dataset.uoOverlay = '';
    p.setAttribute('role', 'dialog');
    p.setAttribute('aria-label', 'Field notes');
    p.onkeydown = e => {
      if (e.key === 'Escape' || (e.altKey && e.shiftKey && e.code === 'KeyN')) {
        e.preventDefault();
        if (!e.repeat) this.close();
      } else if (e.altKey && e.shiftKey && e.code === 'Digit2') {
        e.preventDefault();
        if (!e.repeat) this.field.show();
      }
      e.stopPropagation();
    };
    const header = add(p, 'header');
    const title = add(header, 'div');
    add(title, 'small', 'Alt + Shift + N');
    add(title, 'h2', 'Field notes');
    button(header, 'Pin HUD', () => { this.pinned = true; this.close(); }, 'fn-primary');
    button(header, 'Close', () => { this.pinned = false; this.close(); });
    const nav = add(p, 'nav');
    nav.setAttribute('aria-label', 'Notebook pages');
    this.tabs = pages.map(name => button(nav, name, () => this.draw(name)));
    this.notice = add(p, 'div', '', 'fn-notice');
    this.notice.setAttribute('role', 'status');
    this.body = add(p, 'section');
    this.status = add(p, 'output');
    this.status.setAttribute('aria-live', 'polite');
    this.draw();
    this.tabs[pages.indexOf(this.page)].focus();
  }
  close() {
    this.panel?.remove();
    this.panel = this.body = this.tabs = this.status = this.render = this.notice = null;
    if (this.pinned && !this.hud) {
      this.hud = button(document.body, '', () => this.field.showNotes(), 'uo-notes-hud');
      this.hud.dataset.uoOverlay = '';
      this.hud.onkeydown = e => {
        if (e.key === 'Enter' || e.key === ' ') e.stopPropagation();
      };
    }
    if (this.hud) this.hud.hidden = !this.pinned;
    this.next = 0;
  }
  draw(page = this.page) {
    const scroll = page === this.page ? this.body.scrollTop : 0;
    this.page = page;
    this.tabs.forEach((t, i) => t.setAttribute('aria-pressed', String(pages[i] === page)));
    this.body.replaceChildren();
    write(this.status, this.key ? '' : 'Session only · local storage unavailable.');
    this.render = this['show' + page]();
    this.nextSupplyCheck = 0;
    this.next = 0;
    this.update(performance.now());
    this.body.scrollTop = scroll;
  }
  update(now, hidden, targeting) {
    if (hidden && this.panel) this.close();
    if (this.hud) {
      const hide = !!(hidden || targeting || this.panel || !this.pinned || this.field.kit.panel);
      if (this.hud.hidden !== hide) this.hud.hidden = hide;
    }
    if (!world.player || now < this.next) return;
    this.next = now + 100;
    const here = this.tile();
    this.trip.sample(here, now, world.player);
    const arrow = this.guide?.update(here, this.book.radius, now, this.trip);
    const race = this.guide instanceof RouteTrial ? this.guide : null;
    if (race?.record(this.book.records)) this.save();
    if (!this.panel && this.hud?.hidden !== false) return;
    if (now >= this.nextSupplyCheck) {
      this.nextSupplyCheck = now + 1500;
      this.stock = supplies(world, this.book.stock);
    }
    const shortage = this.stock.find(s => s.count < s.min);
    const low = this.book.threshold > 0 && this.trip.percent != null && this.trip.percent <= this.book.threshold;
    const due = this.timers.filter(t => !t.left(now));
    const host = this.panel ?? this.hud;
    host.classList.toggle('fn-large', this.book.large || profile.get('ui.highContrast') === true);
    host.classList.toggle('fn-left', this.book.left);
    host.classList.toggle('fn-alert', low || due.length > 0 || !!shortage);
    const cue = race?.invalid ? 'Trial ended' : this.guide ? !this.guide.target ? 'Arrived' : !arrow ? 'Go to ' + facet(this.guide.target.map)
      : arrow.direction + ' · ' + arrow.tiles + ' tiles' : null;
    if (this.panel) {
      write(this.notice, [
        low && 'Low health',
        shortage && 'Check supplies',
        due.length && due.length + (due.length === 1 ? ' timer ready' : ' timers ready'),
      ].filter(Boolean).join(' · '));
      this.render?.(now, here, arrow, cue);
    }
    else {
      const t = this.book.tasks.find(t => t.done < t.goal);
      const first = this.timers.filter(t => t.paused == null).sort((a, b) => a.deadline - b.deadline)[0];
      write(this.hud, [
        low ? 'Low HP ' + Math.floor(this.trip.percent) + '%' : null,
        cue ?? (here.x + ', ' + here.y),
        race && !race.invalid ? (race.index ? (race.newBest ? 'New best · ' : 'Trial · ') + precise(race.elapsed(now)) : 'Reach point 1') : null,
        shortage ? 'Check ' + shortage.name + ' · ' + shortage.count + '/' + shortage.min : null,
        due.length ? due[0].name + ' ready' + (due.length > 1 ? ' +' + (due.length - 1) : '') :
          first ? first.name + ' ' + duration(first.left(now) + 999) : null,
        t ? t.text + ' ' + t.done + '/' + t.goal : null,
      ].filter(Boolean).join('\n'));
    }
  }
  showJourney() {
    const root = this.body, trip = this.trip;
    const stats = row(root, 'fn-band');
    const where = line(stats, 'Location');
    const clock = line(stats, 'Elapsed');
    const tiles = line(stats, 'Tiles ≈');
    const health = row(root, 'fn-split');
    add(health, 'h3', 'Health · last minute');
    const measure = add(health, 'strong');
    const renderChart = chart(root, () => trip.health, () => 'Health, ' + measure.textContent);
    const sheet = add(root, 'div', '', 'fn-grid');
    const hit = line(sheet, 'Hits taken · sum / peak');
    const dealt = line(sheet, 'Confirmed outgoing');
    const gold = line(sheet, 'Gold · up / down');
    const load = line(sheet, 'Free carry weight');
    const deaths = line(sheet, 'Deaths');
    const gaps = line(sheet, 'Travel breaks');
    add(root, 'h3', 'Training');
    const skills = add(root, 'p');
    const controls = row(root);
    button(controls, 'Log this leg', () => {
      const at = duration(performance.now() - trip.started);
      this.note(at + ' · ' + trip.tiles + ' tiles · ' + hit.textContent + ' hits (sum / peak) · ' +
        gold.textContent + ' gold · ' + trip.deaths + ' deaths');
    });
    confirm(controls, 'New journey', () => { this.reset(); this.draw(); });
    confirm(controls, 'End session', () => {
      this.destroy();
      this.field.notes = null;
    });
    add(root, 'p', 'Sampling starts on first open and continues until logout. Travel is approximate. Open Status to refresh gold and weight. Missing values show a dash.');
    const settings = row(root);
    const choice = (label, key, values) => {
      const select = add(settings, 'select');
      select.setAttribute('aria-label', label);
      for (const [value, text] of values) add(select, 'option', text).value = String(value);
      select.value = String(this.book[key]);
      select.onchange = () => {
        this.book[key] = Number(select.value);
        this.save();
      };
    };
    choice('Low health warning', 'threshold', [[0, 'No HP alert'], [25, 'Alert ≤ 25%'], [50, 'Alert ≤ 50%']]);
    for (const [key, title] of [['large', 'Large type'], ['left', 'Dock left']]) {
      const b = button(settings, title, () => {
        this.book[key] = !this.book[key];
        b.setAttribute('aria-pressed', String(this.book[key]));
        this.save();
      });
      b.setAttribute('aria-pressed', String(this.book[key]));
    }
    let last = -1;
    return (now, here) => {
      const p = world.player;
      write(where, place(here));
      write(clock, duration(now - trip.started));
      write(tiles, trip.tiles);
      write(measure, trip.percent == null ? '—' :
        Math.floor(trip.percent) + '% · low ' + Math.floor(trip.low) + '%');
      write(hit, trip.received ? trip.received + ' / ' + trip.largestHit : '—');
      write(dealt, trip.dealt ?? '—');
      write(gold, trip.gold == null ? '—' : '+' + trip.gained + ' / −' + trip.spent);
      const max = p.weightMax ?? p.maxWeight;
      write(load, max > 0 && p.weight != null ? max - p.weight : '—');
      write(deaths, trip.deaths);
      write(gaps, trip.gaps);
      if (last === trip.second) return;
      last = trip.second;
      renderChart();
      const names = [];
      for (const [id, { base, first }] of trip.skills) if (base !== first)
        names.push(skillNameFromClientIndex(id) + ' ' + signed((base - first) / 10));
      write(skills, names.join(' · ') || (trip.skills.size ? 'No base skill changes observed.' :
        'Open Skills once to establish a baseline.'));
    };
  }
  navigate(label, points, timed = false) {
    const guide = timed ? new RouteTrial(points, this.book.radius, this.book.records) : new Compass(label, points);
    if (guide.invalid) return write(this.status, guide.invalid);
    if (!guide.steps.length) return write(this.status, 'No valid route. Save a path on the World Map first.');
    this.guide = guide;
    this.draw('Compass');
  }
  atlas(point) {
    if (point.map >= FACETS.length) return write(this.status, 'This facet has no local atlas.');
    this.close();
    this.field.scene._voyage?.locate({ x: point.x, y: point.y, map: point.map });
  }
  showCompass() {
    const root = this.body, guide = this.guide, trip = this.trip;
    const race = guide instanceof RouteTrial ? guide : null;
    const box = row(root, 'fn-dial');
    const rose = add(box, 'div', '', 'fn-rose');
    rose.setAttribute('aria-hidden', 'true');
    for (const l of 'NESW') add(rose, 'b', l);
    const pointer = add(rose, 'span');
    const detail = add(box, 'div', '', 'fn-cell');
    add(detail, 'small', guide?.label ?? 'Compass · north up');
    const heading = add(detail, 'strong');
    const coords = add(detail, 'div');
    const step = add(detail, 'small');
    let skip, atlas;
    if (guide) {
      const nav = row(root);
      if (race) button(nav, 'Retry', () => this.navigate('', race.steps, true));
      else skip = button(nav, 'Skip point', () => {
        if (guide.target && guide.index < guide.steps.length - 1) guide.index++;
      });
      atlas = button(nav, 'Show on map', () => this.atlas(guide.target ?? guide.steps.at(-1)));
      button(nav, 'Stop', () => { this.guide = null; this.draw(); });
    }
    let showRace;
    if (race) {
      const card = add(root, 'div', '', 'fn-race');
      const timing = row(card, 'fn-band');
      const time = line(timing, 'Trial');
      line(timing, 'Previous best', race.best ? precise(race.best.at(-1)) : '—');
      const last = line(timing, 'Last split');
      const feedback = add(card, 'p');
      const history = add(card, 'details');
      add(history, 'summary', 'Split times');
      const entries = add(history, 'div');
      let drawn = 0;
      showRace = now => {
        write(time, race.invalid ? 'Stopped' : precise(race.elapsed(now)));
        write(last, race.index > 1 ? precise(race.splits.at(-1)) : '—');
        write(feedback, race.invalid || (!race.index ? 'Reach point 1 to start the clock.' :
          race.target ? 'Visit each point in order. A death or travel break ends the trial.' :
            race.newBest ? 'New personal best!' : 'Finished. Retry to race your best time.'));
        while (drawn < race.index) {
          const i = drawn++;
          const value = race.splits[i];
          const delta = race.best ? ' · ' + signed(Number(((value - race.best[i]) / 1000).toFixed(2))) + ' s' : '';
          add(entries, 'div', (i + 1) + ' · ' + precise(value) + delta);
        }
      };
    }
    add(root, 'h3', 'On the trail');
    const quick = row(root);
    button(quick, 'Camp', () => this.navigate('Camp', [trip.camp]));
    button(quick, 'Set camp here', () => {
      trip.camp = this.tile();
      if (guide?.label === 'Camp') this.navigate('Camp', [trip.camp]);
      write(this.status, 'Camp set · ' + place(trip.camp));
    });
    const back = button(quick, 'Retrace', () => this.navigate('Return trail', trip.backtrack()));
    const fall = button(quick, 'Last fall', () => this.navigate('Last fall', [trip.fall]));
    const arrival = row(root);
    add(arrival, 'small', 'Arrival radius');
    for (const n of [0, 2, 5]) {
      const b = button(arrival, n ? n + ' tiles' : 'Exact', () => {
        this.book.radius = n;
        this.save();
        this.draw();
      });
      b.disabled = !!race;
      b.setAttribute('aria-pressed', String(n === this.book.radius));
    }
    add(root, 'h3', 'World Map');
    const atlasRow = row(root);
    button(atlasRow, 'Open atlas', () => this.atlas(this.tile()));
    for (const name of ['Follow route', 'Reverse', 'Time trial']) button(atlasRow, name, () => {
      const map = this.tile().map;
      const path = profile.get('worldmap.routes.' + map);
      const points = Array.isArray(path) ? path.slice(0, limits.route).map(p => ({ x: p?.x, y: p?.y, map })) : [];
      const reverse = name === 'Reverse';
      this.navigate(reverse ? 'Reverse route' : 'Atlas route', reverse ? points.reverse() : points, name === 'Time trial');
    });
    const pins = profile.get('worldmap.markers');
    if (Array.isArray(pins) && pins.length) {
      const lookup = row(root);
      const select = add(lookup, 'select');
      select.setAttribute('aria-label', 'Local marker');
      const list = pins.filter(p => p && Number.isInteger(p.facet)).slice(0, 512);
      for (const p of list) add(select, 'option', facet(p.facet) + ' · ' + p.label);
      button(lookup, 'Guide to pin', () => {
        const p = list[select.selectedIndex];
        if (p) this.navigate(p.label, [{ x: p.x, y: p.y, map: p.facet }]);
      }).disabled = !list.length;
    }
    const seek = form(root, () => {
      this.navigate('Coordinates', [{ x: Number(x.value), y: Number(y.value), map: this.tile().map }]);
    });
    add(seek, 'small', 'This facet');
    const x = number(seek, 'X', 0, 65535, '');
    const y = number(seek, 'Y', 0, 65535, '');
    submit(seek, 'Guide');
    add(root, 'p', 'Compass bearings use map north. You steer. Retrace follows recent samples on this leg. Obstacles and elevation are not checked.');
    return (now, here, arrow, cue) => {
      showRace?.(now);
      pointer.hidden = !arrow;
      if (arrow) pointer.style.transform = 'rotate(' + arrow.degrees + 'deg)';
      write(heading, cue ?? place(here));
      write(coords, guide?.target ? place(guide.target) : guide ? place(here) : 'Choose a destination');
      write(step, guide ? 'Point ' + Math.min(guide.index + 1, guide.steps.length) + ' / ' + guide.steps.length : 'Camp · ' + place(trip.camp));
      if (skip) skip.disabled = !guide.target || guide.index === guide.steps.length - 1;
      if (atlas) atlas.disabled = (guide.target ?? guide.steps.at(-1)).map >= FACETS.length;
      back.disabled = trip.trail.length < 2;
      fall.disabled = !trip.fall;
    };
  }
  showTasks() {
    const root = this.body, tasks = this.book.tasks;
    const watchers = [];
    add(root, 'h3', 'Supplies');
    add(root, 'p', 'Field → Pack → Track stock sets a minimum for an item graphic and hue. Only loaded stacks in your own bags count.');
    for (const item of this.book.stock) {
      const entry = form(root, () => {
        item.min = Number(min.value);
        this.save();
        this.nextSupplyCheck = 0;
        if (this.key) write(this.status, 'Minimum saved.');
      });
      entry.classList.add('fn-stock');
      const title = add(entry, 'div');
      add(title, 'span', item.name);
      add(title, 'small', 'Art ' + item.itemId + ' · Hue ' + item.hue);
      const count = add(entry, 'strong');
      const min = number(entry, 'Min · ' + item.name, 1, 60000, item.min);
      submit(entry, 'Set');
      button(entry, '×', () => {
        this.book.stock.splice(this.book.stock.indexOf(item), 1);
        this.save();
        this.draw();
      }).setAttribute('aria-label', 'Stop tracking · ' + item.name);
      watchers.push(s => {
        if (!s) return;
        write(count, s.count + ' / ' + s.min);
        count.classList.toggle('fn-short', s.count < s.min);
      });
    }
    const title = row(root, 'fn-split');
    add(title, 'h3', 'Packing list');
    const count = add(title, 'strong');
    const progress = add(root, 'progress');
    progress.setAttribute('aria-label', 'Tasks complete');
    const update = () => {
      const done = tasks.filter(t => t.done === t.goal).length;
      write(count, done + ' / ' + tasks.length + ' done');
      progress.max = tasks.length || 1;
      progress.value = done;
    };
    update();
    const plan = form(root, () => {
      const text = label.value.trim();
      if (text) append([{ text, goal: Number(goal.value), done: 0 }]);
    });
    const label = input(plan, 'New task', 60);
    const goal = number(plan, 'Goal', 1, 999, 1);
    submit(plan, 'Add');
    const append = entries => {
      if (tasks.length + entries.length > limits.tasks) return write(this.status, 'The list holds 24 tasks.');
      tasks.push(...entries);
      this.save();
      this.draw();
    };
    const kits = row(root);
    for (const [name, list] of Object.entries(plans)) button(kits, '+ ' + name, () => {
      const fresh = list.filter(s => !tasks.some(t => t.text === s));
      if (!fresh.length) return write(this.status, 'Every item is already on the list.');
      append(fresh.map(text => ({ text, goal: 1, done: 0 })));
    });
    add(root, 'p', 'Manual counters. Pin the HUD to see your first unfinished task.');
    for (const t of tasks) {
      const item = row(root, 'fn-entry');
      const name = add(item, 'span', t.text);
      const change = value => {
        t.done = value;
        redraw();
        this.save();
      };
      const minus = button(item, '−', () => change(t.done - 1));
      minus.setAttribute('aria-label', 'Subtract one · ' + t.text);
      const total = button(item, '', () => change(t.done === t.goal ? 0 : t.goal));
      total.setAttribute('aria-label', 'Complete or reset · ' + t.text);
      const plus = button(item, '+', () => change(t.done + 1));
      plus.setAttribute('aria-label', 'Add one · ' + t.text);
      const redraw = () => {
        minus.disabled = !t.done;
        plus.disabled = t.done === t.goal;
        name.classList.toggle('fn-done', plus.disabled);
        write(total, t.done + '/' + t.goal);
        update();
      };
      redraw();
      button(item, 'First', () => {
        tasks.unshift(...tasks.splice(tasks.indexOf(t), 1));
        this.save();
        this.draw();
      }).disabled = tasks[0] === t;
      button(item, '×', () => {
        tasks.splice(tasks.indexOf(t), 1);
        this.save();
        this.draw();
      }).setAttribute('aria-label', 'Remove · ' + t.text);
    }
    if (tasks.length) {
      const actions = row(root);
      confirm(actions, 'Reset counts', () => {
        for (const task of tasks) task.done = 0;
        this.save();
        this.draw();
      });
      confirm(actions, 'Clear finished', () => {
        this.book.tasks = tasks.filter(t => t.done < t.goal);
        this.save();
        this.draw();
      });
    }
    return () => watchers.forEach((refresh, i) => refresh(this.stock[i]));
  }
  showTimers() {
    const root = this.body;
    add(root, 'h3', 'Camp clocks');
    add(root, 'p', 'Timers run until logout. Pin the HUD for a visual reminder while playing.');
    const start = (title, seconds) => {
      if (this.timers.length >= limits.timers) return write(this.status, 'Six clocks are already in use.');
      this.timers.push(new FieldTimer(title, seconds, performance.now()));
      this.draw();
    };
    const entry = form(root, () => {
      if (name.value.trim()) start(name.value.trim(), Number(seconds.value));
    });
    const name = input(entry, 'Timer name', 36);
    add(entry, 'small', 'Seconds');
    const seconds = number(entry, 'Seconds', 1, 86400, 60);
    submit(entry, 'Start');
    const options = row(root);
    for (const [text, sec] of [['Rally', 30], ['Watch', 300], ['Break', 1200]]) {
      button(options, text + ' · ' + duration(sec * 1000), () => start(text, sec));
    }
    const ticks = this.timers.map(timer => {
      const item = add(root, 'div', '', 'fn-entry');
      const line = row(item, 'fn-split');
      add(line, 'span', timer.name);
      const clock = add(line, 'strong');
      clock.setAttribute('role', 'timer');
      const track = add(item, 'progress');
      track.setAttribute('aria-label', timer.name + ' remaining');
      const actions = row(item);
      const hold = button(actions, 'Pause', () => timer.toggle(performance.now()));
      button(actions, 'Restart', () => timer.restart(performance.now()));
      const snooze = button(actions, '+1 min', () => timer.restart(performance.now(), 60000));
      button(actions, 'Remove', () => {
        this.timers.splice(this.timers.indexOf(timer), 1);
        this.draw();
      });
      return now => {
        const left = timer.left(now);
        write(clock, left ? duration(left + 999) : 'Ready');
        write(hold, timer.paused != null ? 'Resume' : 'Pause');
        hold.disabled = !left;
        snooze.disabled = !!left;
        track.max = timer.period;
        track.value = left;
      };
    });
    return now => { for (const tick of ticks) tick(now); };
  }
  note(text) {
    if (!text) return;
    if (this.book.notes.length >= limits.notes) return write(this.status, 'Your log holds 60 notes. Remove an entry first.');
    this.book.notes.unshift({ text, ...this.tile(), at: Date.now() });
    this.save();
    this.query = '';
    this.draw('Log');
  }
  showLog() {
    const root = this.body, notes = this.book.notes;
    add(root, 'h3', 'Private log · ' + notes.length + ' / ' + limits.notes);
    add(root, 'p', 'Notes and tasks stay in this browser for this character. Anyone with access to this browser profile can see them.');
    const entry = form(root, () => this.note(text.value.trim()));
    const text = input(entry, 'What happened here?', 180);
    submit(entry, 'Note here');
    if (!notes.length) return;
    const tools = row(root);
    const query = input(tools, 'Search text, place or date', 80);
    query.value = this.query ?? '';
    const stamp = n => new Date(n.at).toLocaleString() + ' · ' + place(n);
    button(tools, 'Save .txt', () => {
      const content = notes.map(n => stamp(n) + '\n' + n.text).join('\n\n');
      const url = URL.createObjectURL(new Blob([content], { type: 'text/plain;charset=utf-8' }));
      const link = document.createElement('a');
      link.href = url;
      link.download = 'field-notes.txt';
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1500);
    });
    const list = add(root, 'div');
    query.oninput = () => {
      this.query = query.value;
      list.replaceChildren();
      for (const n of notes) {
        if (!(stamp(n) + ' ' + n.text).toLowerCase().includes(this.query.trim().toLowerCase())) continue;
        const item = add(list, 'article', '', 'fn-entry');
        add(item, 'small', stamp(n));
        add(item, 'div', n.text);
        const actions = row(item);
        button(actions, 'Guide', () => this.navigate('Log entry', [n]));
        button(actions, 'Show on map', () => this.atlas(n)).disabled = n.map >= FACETS.length;
        confirm(actions, 'Remove', () => {
          notes.splice(notes.indexOf(n), 1);
          this.save();
          this.draw();
        });
      }
      if (!list.childElementCount) add(list, 'p', 'No matching notes.');
    };
    query.oninput();
  }
}
