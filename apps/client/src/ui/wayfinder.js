import { bus } from '../core/event-bus.js';
import { profile } from '../managers/profile-manager.js';
import { world } from '../world/world.js';
import { observedTile } from '../managers/field-notes.js';
import { loadBook } from '../managers/wayfinder.js';
import { add, button, row, write } from './wayfinder-controls.js';
import { routes, echo } from './wayfinder-charts.js';
import { cargoPage, workshop, trainingPage } from './wayfinder-ledger.js';
import './styles/wayfinder.css';

const pages = { Routes: routes, Cargo: cargoPage, Workshop: workshop, Training: trainingPage, Echo: echo };
export class Wayfinder {
  constructor(field) {
    this.field = field;
    this.serial = world.player.serial;
    this.scope = profile.storageScope;
    this.key = this.serial && this.scope?.startsWith('uo.profile:')
      ? 'uo.wayfinder.v1:' + JSON.stringify([this.scope, this.serial]) : null;
    let raw;
    try { if (this.key) raw = localStorage.getItem(this.key); } catch { this.key = null; }
    this.book = loadBook(raw);
    this.page = 'Routes';
    this.skills = new Map();
    this.off = [
      bus.on('skills:list', ({ skills }) => {
        if (!skills?.length) return;
        this.skills.clear();
        for (const s of skills) this.skills.set(s.id, s);
        this.snapshot = true;
        this.onSkills?.();
      }),
      bus.on('skills:update', ({ skill }) => {
        this.skills.set(skill.id, skill);
        this.onSkills?.();
      }),
    ];
  }
  tile() { return observedTile(world.player, world.mapId, this.field.scene._pendingMoves); }
  save() {
    try {
      if (this.key && this.scope === profile.storageScope && this.serial === world.player?.serial)
        localStorage.setItem(this.key, JSON.stringify(this.book));
      else this.key = null;
    } catch { this.key = null; }
  }
  say(text = '') {
    if (this.status) write(this.status, this.key ? text || 'Private · saved on this browser only.' :
      'Session only · ' + (text || 'Local storage unavailable.'));
  }
  change(text) { this.save(); this.draw(this.page, text); }
  interrupt() {
    this.hunt?.move(this.hunt.last, false, performance.now(), true);
  }
  destroy() {
    this.close();
    this.hud?.remove();
    this.hud = null;
    this.hunt = null;
    for (const off of this.off) off();
  }
  close() {
    this.panel?.remove();
    this.panel = this.body = this.tabs = this.status = this.render = this.onSkills = null;
  }
  open() {
    const p = this.panel = add(document.body, 'aside', '', 'uo-wayfinder');
    p.dataset.uoOverlay = '';
    p.setAttribute('role','dialog');
    p.setAttribute('aria-label','Wayfinder');
    p.onkeydown = e => {
      if (e.key === 'Escape' || (e.altKey && e.shiftKey && e.code === 'KeyY')) {
        e.preventDefault();
        if (!e.repeat) this.close();
      }
      e.stopPropagation();
    };
    const h = add(p, 'header');
    const cap = add(h, 'div');
    add(cap, 'small', 'Expedition desk    /    Alt + Shift + Y');
    add(cap, 'h2', 'Wayfinder');
    button(h, 'Close', () => this.close());
    const nav = add(p, 'nav');
    nav.setAttribute('aria-label', 'Wayfinder sections');
    this.tabs = Object.keys(pages).map(page => button(nav, page, () => this.draw(page)));
    this.body = add(p, 'section');
    const footer = row(p, 'wf-footer');
    this.status = add(footer, 'output');
    this.status.setAttribute('aria-live', 'polite');
    for (const [label, key] of [['Large type','large'],['High contrast','monochrome']]) {
      const toggle = button(footer, label, () => {
        this.book[key] = !this.book[key];
        toggle.setAttribute('aria-pressed',String(this.book[key]));
        this.appearance(); this.save(); this.say();
      });
      toggle.setAttribute('aria-pressed',String(this.book[key]));
    }
    this.appearance();
    this.draw();
    this.tabs[Object.keys(pages).indexOf(this.page)].focus();
  }
  appearance() {
    this.panel.classList.toggle('wf-large', this.book.large);
    this.panel.classList.toggle('wf-contrast', this.book.monochrome || profile.get('ui.highContrast') === true);
  }
  draw(page = this.page, text) {
    const scroll = page === this.page ? this.body.scrollTop : 0;
    const active = this.panel.contains(document.activeElement);
    const prev = active && (document.activeElement?.getAttribute('aria-label') || document.activeElement?.textContent);
    this.page = page;
    this.tabs.forEach(b => b.setAttribute('aria-pressed', String(page === b.textContent)));
    this.body.replaceChildren();
    this.onSkills = null;
    this.render = pages[page](this, this.body);
    this.say(text);
    this.next = 0;
    this.update(performance.now());
    if (active && !this.panel.contains(document.activeElement)) {
      const button = [...this.body.querySelectorAll('button,input,select')].find(el =>
        !el.disabled && (el.getAttribute('aria-label') || el.textContent) === prev);
      (button ?? this.tabs[Object.keys(pages).indexOf(page)]).focus({preventScroll:true});
    }
    this.body.scrollTop = scroll;
  }
  update(now, hidden, targeting) {
    if (hidden && this.panel) this.close();
    if (this.hud) {
      const hide = !!(hidden || targeting || this.panel || this.field.notes?.panel || this.field.kit.panel);
      if (this.hud.hidden !== hide) this.hud.hidden = hide;
    }
    if (!world.player || now < this.next || (!this.panel && !this.hunt)) return;
    this.next = now + 100;
    const tile = this.tile();
    this.hunt?.move(tile, world.player.isDead, now);
    if (this.hud && !this.hud.hidden) {
      const last = this.hunt.samples.at(-1);
      const info = this.hunt.end || (last ? last.trend + ' · ' + last.tiles + ' tiles' : 'No reading');
      write(this.hud, 'Echo   /   ' + info + '\n' + tile.x + ', ' + tile.y + '   ·   ' +
        (this.hunt.mode.charges - this.hunt.samples.length) + ' left');
    }
    this.render?.(tile, now);
  }
  pin() {
    if (this.hud) {
      this.hud.remove(); this.hud = null;
      this.draw();
    } else {
      this.hud = button(document.body, 'Echo', () => this.field.showWayfinder());
      this.hud.className = 'uo-echo-hud';
      this.hud.dataset.uoOverlay = '';
      this.hud.onkeydown = e => e.stopPropagation();
      this.close();
      this.next = 0;
    }
  }
}
