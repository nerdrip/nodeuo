// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { bus } from '../src/core/event-bus.js';
import { profile } from '../src/managers/profile-manager.js';
import { world } from '../src/world/world.js';
import {
  Compass, FieldTimer, Journey, RouteTrial, bearing, duration, limits, observedTile, readNotebook, supplies,
} from '../src/managers/field-notes.js';
import { FieldNotes } from '../src/ui/field-notes.js';

const start = { x: 10, y: 10, map: 1 };
const me = { ...start, serial: 321, hp: 80, hpMax: 100, gold: 70 };
describe('field notebook observations', () => {
  it('uses the tile before the first outstanding walk, not a local prediction or a pending turn', () => {
    const moves = new Map([[255, { kind: 'turn' }], [0, { prev: { x: 8, y: 7 } }], [1, { prev: { x: 9, y: 8 } }]]);
    expect(observedTile(me, 2, moves)).toEqual({ x: 8, y: 7, map: 1 });
    moves.delete(0);
    expect(observedTile(me, 2, moves)).toEqual({ x: 9, y: 8, map: 1 });
    expect(observedTile({ x: 1, y: 2 }, 0)).toEqual({ x: 1, y: 2, map: 0 });
  });
  it('measures eight map winds and tile distances without guiding across facets', () => {
    const winds = [[0,-3], [3,-3], [3,0], [3,3], [0,3], [-3,3], [-3,0], [-3,-3]];
    expect(winds.map(([x, y]) => bearing(start, { x: 10 + x, y: 10 + y, map: 1 }).direction))
      .toEqual(['N','NE','E','SE','S','SW','W','NW']);
    expect(bearing(start, { ...start, x: 12, y: 7 }).tiles).toBe(3);
    expect(bearing(start, { ...start, map: 0 })).toBe(null);
  });
  it('snaps a route into an independent bounded copy and stops at the last point', () => {
    const route = [null, start, start, { ...start, x: 12 }];
    const compass = new Compass('path', route);
    route[3].x = 20;
    expect(compass.update(start, 0).tiles).toBe(2);
    expect(compass.index).toBe(2);
    expect(compass.update(start, 2)).toBeNull();
    expect(compass.target).toBeUndefined();
    expect(new Compass('path', Array(300).fill(start)).steps).toHaveLength(limits.route);
  });
  it('keeps ghost markers, reconstructs the latest leg and excludes gaps and teleports', () => {
    const j = new Journey(start, 0, me);
    for (let i = 1; i <= 700; i++) j.sample({ ...start, x: 10 + i }, i * 200, me);
    expect(j.trail).toHaveLength(limits.trail);
    expect(j.tiles).toBe(700);
    expect(j.backtrack().length).toBeLessThanOrEqual(limits.route);
    expect(j.backtrack()[0].x).toBe(704);
    j.sample(start, 141000, { ...me, isDead: true });
    j.sample({ ...start, map: 0 }, 142000, { ...me, isDead: true });
    j.interrupted = true;
    j.sample({ ...start, map: 0, x: 11 }, 143000, me);
    expect(j).toMatchObject({ deaths: 1, fall: start, gaps: 3, tiles: 700 });
    expect(j.backtrack()).toEqual([]);
  });
  it('uses real sample times, records low HP and treats absent status as unknown', () => {
    const j = new Journey(start, 0, {});
    expect(j.low).toBeUndefined();
    expect(j.gold).toBeUndefined();
    for (let i = 1; i <= 1200; i++) j.sample(start, i * 100, { ...me, hp: i === 51 ? 22 : 80 });
    expect(j.low).toBe(22);
    expect(j.health).toHaveLength(60);
    j.sample(start, 183000, { ...me, gold: 75 });
    j.sample(start, 183100, { ...me, gold: 35 });
    expect(j.health).toHaveLength(1);
    expect(j).toMatchObject({ gained: 5, spent: 40 });
  });
  it('never counts another target’s legacy damage as the player’s damage', () => {
    const j = new Journey(start, 0, me);
    j.damage({ serial: 12, amount: 40 }, me.serial);
    j.damage({ serial: 12, source: 43, amount: 40 }, me.serial);
    expect(j.dealt).toBeNull();
    j.damage({ serial: 12, source: me.serial, amount: 34 }, me.serial);
    j.damage({ serial: me.serial, amount: 26 }, me.serial);
    j.damage({ serial: me.serial, amount: 11 }, me.serial);
    expect(j).toMatchObject({ dealt: 34, received: 37, largestHit: 26 });
  });
  it('uses the first known base skill and ignores malformed data', () => {
    const j = new Journey(start, 0, me);
    j.skill({ id: 1, value: 100, base: 50 });
    j.skill({ id: 1, value: 90, base: 51 });
    j.skill({ id: -1, base: 55 });
    expect([...j.skills.values()]).toEqual([{ first: 50, base: 51 }]);
  });
  it('pauses timers independently and catches up after sleep without replaying alarms', () => {
    const a = new FieldTimer('rally', 30, 1000), b = new FieldTimer('dinner', 60, 1000);
    a.toggle(2000);
    expect(a.left(80000)).toBe(29000);
    expect(b.left(80000)).toBe(0);
    a.toggle(80000);
    expect(a.left(90000)).toBe(19000);
    a.restart(90000, 60000);
    expect(a.left(90000)).toBe(60000);
    a.restart(90000);
    expect(a.left(90000)).toBe(30000);
    expect(duration(3601000)).toBe('1:00:01');
    expect(duration(-10)).toBe('00:00');
  });
  it('sanitizes stored fields and rejects unknown data', () => {
    const book = readNotebook(JSON.stringify({
      notes: [null, { ...start, text: 'danger', at: 2, other: 1 }, { ...start, at: Infinity, text: 'oops' }],
      tasks: [null, { text: '  rope ', done: 1, goal: 3 }, { text: 'bad', done: -1, goal: 2 }],
      stock: [null, { name: 'ash', itemId: -1 }],
      records: [null, { key: 'trial', splits: [0, 100, 40] }],
      radius: 400, large: 1, left: true,
    }));
    expect(book.notes).toEqual([{ ...start, text: 'danger', at: 2 }]);
    expect(book.tasks).toEqual([{ text: 'rope', done: 1, goal: 3 }]);
    expect(book.stock).toEqual([]);
    expect(book.records).toEqual([]);
    expect(book).toMatchObject({ radius: 2, large: false, left: true });
    expect(readNotebook('broken').tasks).toEqual([]);
  });
});

describe('practice races and pack supplies', () => {
  const second = { ...start, x: 20 };
  const finish = { ...second, y: 20 };
  const points = [start, second, finish];
  const trip = { deaths: 0, gaps: 0, dead: false };
  it('only accepts ordered splits and compares a specific local course', () => {
    const records = [];
    const race = new RouteTrial(points, 2, records);
    race.update(second, 2, 0, trip);
    expect(race.index).toBe(0);
    race.update(start, 2, 50, trip);
    race.update(finish, 2, 500, trip);
    race.update(second, 2, 990, trip);
    expect(race.record(records)).toBe(false);
    race.update(finish, 2, 2700, trip);
    expect(race.elapsed(9999)).toBe(2650);
    expect(race.record(records)).toBe(true);
    expect(race.record(records)).toBe(false);
    expect(new RouteTrial(points, 2, records).best).toEqual([0, 940, 2650]);
    expect(new RouteTrial(points, 0, records).best).toBeUndefined();
    expect(new RouteTrial([...points].reverse(), 2, records).best).toBeUndefined();
    expect(new RouteTrial(points.map(p => ({ ...p, map: 0 })), 2, records).best).toBeUndefined();
    const slower = new RouteTrial(points, 2, records);
    for (const [i, p] of points.entries()) slower.update(p, 2, i * 2000, trip);
    expect(slower.record(records)).toBe(false);
    expect(records[0].splits.at(-1)).toBe(2650);
  });
  it('requires separated checkpoints and cancels on discontinuity or death', () => {
    expect(new RouteTrial([start, start], 0, []).invalid).toBeTruthy();
    expect(new RouteTrial(points, 5, []).invalid).toBeTruthy();
    expect(new RouteTrial([start, { ...second, map: 0 }], 2, []).invalid).toBeTruthy();
    for (const key of ['deaths', 'gaps']) {
      const race = new RouteTrial(points, 2, []);
      race.update(start, 2, 0, trip);
      race.update(second, 2, 20, { ...trip, [key]: 1 });
      expect(race.invalid).toBeTruthy();
      expect(race.record([])).toBe(false);
    }
  });
  it('counts only matching art and hue within the own backpack', () => {
    const shard = {
      player: { equipment: new Map([[21, { serial: 13 }]]) },
      descendantsOf: vi.fn(() => [
        { itemId: 18, amount: 3, hue: 0 }, { itemId: 18, amount: 4 },
        { itemId: 18, amount: 30, hue: 2 }, { itemId: 20, amount: 100 },
      ]),
    };
    const saved = [{ name: 'ash', itemId: 18, hue: 0, min: 5 }];
    expect(supplies(shard, saved)[0].count).toBe(7);
    expect(shard.descendantsOf).toHaveBeenCalledWith(13);
    expect(saved[0].count).toBeUndefined();
    expect(supplies({ player: {} }, saved)[0].count).toBe(0);
  });
});

describe('private field notes UI', () => {
  let notes;
  const previous = world.player;
  const mount = (name = 'Mira') => {
    notes?.destroy();
    profile.bindCharacter('private-example', name);
    world.player = { ...me };
    notes = new FieldNotes({ kit: {}, scene: { _pendingMoves: new Map(), _voyage: { locate: vi.fn() } } });
    notes.open();
    return notes;
  };
  const button = name => [...notes.panel.querySelectorAll('button')].find(e => e.textContent === name);
  afterEach(() => {
    notes?.destroy();
    notes = null;
    world.player = previous;
    profile.bindCharacter(null, null);
    localStorage.clear();
  });
  it('renders notes as text, saves by character, narrows searches and opens map coordinates', () => {
    mount().note('<img src=x>');
    expect(notes.panel.querySelector('img')).toBeNull();
    expect(notes.panel.textContent).toContain('<img src=x>');
    const query = notes.panel.querySelector('[aria-label^="Search"]');
    query.value = 'unseen';
    query.dispatchEvent(new Event('input'));
    expect(notes.panel.querySelector('article')).toBeNull();
    mount('Another');
    expect(notes.book.notes).toHaveLength(0);
    mount();
    button('Log').click();
    button('Show on map').click();
    expect(notes.field.scene._voyage.locate).toHaveBeenCalledWith(start);
  });
  it('deduplicates task templates, saves counts and hides the pin during targeting and screenshots', () => {
    mount();
    button('Tasks').click();
    button('+ Expedition').click();
    button('+ Expedition').click();
    expect(notes.book.tasks.length).toBe(4);
    button('+').click();
    button('Pin HUD').click();
    notes.update(5000);
    expect(notes.hud.textContent).toContain('Pack bandages');
    notes.update(5200, false, true);
    expect(notes.hud.hidden).toBe(true);
    notes.update(5300, true, false);
    expect(notes.hud.hidden).toBe(true);
    mount();
    expect(notes.book.tasks[0].done).toBe(1);
    expect(document.querySelector('.uo-notes-hud')).toBeNull();
  });
  it('leaves the saved atlas untouched and never points across facets', () => {
    mount();
    const route = [{ x: 30, y: 30 }, { x: 12, y: 14 }];
    profile.set('worldmap.routes.1', route);
    button('Compass').click();
    button('Reverse').click();
    expect(notes.guide.target).toEqual({ x: 12, y: 14, map: 1 });
    expect(route[0].x).toBe(30);
    world.player.map = 0;
    notes.update(notes.next + 1);
    expect(notes.panel.textContent).toContain('Go to Trammel');
    expect(notes.panel.querySelector('.fn-rose span').hidden).toBe(true);
  });
  it('shows local shortages on the pinned HUD, deduplicates graphics and ignores new serials', () => {
    mount();
    const stock = { itemId: 120, hue: 13, amount: 2, name: 'rope' };
    notes.track(stock);
    notes.track({ ...stock, name: 'rope again' });
    expect(notes.book.stock).toHaveLength(1);
    button('Pin HUD').click();
    notes.update(5000);
    expect(notes.hud.textContent).toContain('Check rope');
    profile.bindCharacter('private-example', 'Mira');
    notes.destroy();
    world.player = { ...me, serial: 322 };
    notes = new FieldNotes({ kit: {}, scene: {} });
    expect(notes.book.stock).toHaveLength(0);
  });
  it('can finish a trial after hiding the panel with no persistent profile', () => {
    world.player = { ...me };
    notes = new FieldNotes({ kit: {}, scene: {} });
    notes.open();
    notes.navigate('', [start, { ...start, x: 15 }], true);
    notes.close();
    world.player.x = 15;
    notes.update(notes.next + 200);
    expect(notes.book.records).toHaveLength(1);
  });
  it('updates from client events and releases listeners after the scene is gone', () => {
    mount();
    const damage = () => bus.emit('combat:damage', { serial: me.serial, amount: 20 });
    damage();
    bus.emit('skills:list', { skills: [{ id: 1, base: 300 }] });
    bus.emit('skills:update', { skill: { id: 1, base: 305 } });
    notes.update(notes.next + 1500);
    expect(notes.panel.textContent).toContain('Anatomy +0.5');
    expect(notes.trip.received).toBe(20);
    notes.destroy();
    damage();
    expect(notes.trip.received).toBe(20);
  });
});
