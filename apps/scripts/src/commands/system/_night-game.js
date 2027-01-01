// The same rules and server-side decisions apply to the binary and illustrated layouts.
// A save contains values only. Callbacks always point at one page and one revision.
import { awardTitle, dispatchFromPage, enabled, venturePage } from './_venture-page.js';

export const day = () => Math.floor(Date.now() / 86400000);
export const compass = ['North','East','South','West'];
export const pos = (i, w) => 'ABCDE'[i % w] + (1 + Math.floor(i / w));
export function neighbour(i, d, w) {
  const x = i % w + [0,1,0,-1][d];
  const y = Math.floor(i / w) + [-1,0,1,0][d];
  return x < 0 || y < 0 || x >= w || y >= w ? -1 : y * w + x;
}
export function enter(api, rules) {
  const { key, title, premise, modes, manual } = rules;
  let active = true;
  const pages = new WeakMap();
  function show(state, view = 'play', index = 0) {
    const actor = state.mobile;
    if (!active || !actor || actor.client !== state || state._closed) return;
    if (!enabled(state, key)) return state.sendSystemMessage('This adventure is closed.');
    const book = actor._annals?.[key];
    const r = book?.run;
    const history = book?.history ?? [];
    const panel = (section, heading, caption) =>
      venturePage(api, state, key, key.toUpperCase() + '   /   ' + section, heading, caption);
    const token = {};
    pages.set(state, token);
    const link = (screen, i) => () => show(state, screen, i);
    const write = update => () => {
      if (!active || pages.get(state) !== token || book !== actor._annals?.[key]) return;
      if (actor.ghost || actor.dead || !(actor.hp > 0)) return state.sendSystemMessage('Return alive to play.');
      const next = { ...book };
      update(next);
      (actor._annals ??= {})[key] = next;
      api.world.markEntityProperties?.(actor, 'mobile');
      show(state, next.run ? 'play' : 'result');
    };
    function settle(next, run, win, ending) {
      const points = win ? rules.score(run) : 0;
      const result = { win, points, ending, mode: run.mode, seed: run.seed, turns: run.turns };
      next.history = [result, ...history].slice(0, 6);
      next.run = null;
      if (!win) return;
      next.wins = (next.wins ?? 0) + 1;
      next.best = Math.max(next.best ?? 0, points);
      next.records = { ...next.records, [run.mode]: Math.max(next.records?.[run.mode] ?? 0, points) };
      for (const [honour, condition] of rules.medals) if (condition(run, next)) awardTitle(api, state, honour);
    }
    function send(p, extras = true) {
      if (extras) {
        p.nav(0, 'Rules', link('rules'));
        p.nav(1, 'Log', link('log'));
        if (r) p.nav(2, 'Retire', link('retire'));
        if (enabled(state, 'ventures')) p.nav(3, 'Harbour', () => dispatchFromPage(api, state, 'ventures harbour'));
      }
      p.send();
    }
    if (view === 'rules') {
      const p = panel('PILOT BOOK', title, 'Page ' + (index + 1) + ' of ' + manual.length + '    /    No real gold or equipment at risk.');
      manual[index].forEach((line,i) => p.line(i, line, i ? 1153 : 53));
      rules.medals.forEach(([label,, hint], i) => p.text(28, 306 + i * 32, label + '    /    ' + hint, 70));
      p.nav(0, 'Back', link('play'));
      if (index) p.nav(2, 'Previous', link(view, index - 1));
      if (index + 1 < manual.length) p.nav(3, 'Next', link(view, index + 1));
      return send(p, false);
    }
    if (view === 'log' || view === 'result') {
      const p = panel('RECORDS', view === 'result' ? history[0].ending : title,
        'Wins ' + (book?.wins ?? 0) + '     /     Best ' + (book?.best ?? 0) + '     /     Last six attempts');
      if (!history.length) p.line(0, 'No entries yet.');
      history.forEach((s,i) => p.line(i, modes[s.mode][0] + '   /   ' + s.turns + ' turns   /   ' + s.points + ' pts   /   ' + s.ending, s.win ? 70 : 33));
      p.action(0, r ? 'Return to play' : 'Choose a challenge', link('play'));
      p.action(1, 'Read the rules', link('rules'));
      if (history.length && !r) p.action(2, 'Replay this chart', write(next => {
        next.run = rules.start(history[0].mode, history[0].seed);
      }));
      p.action(3, 'Earned titles', () => dispatchFromPage(api, state, 'titles'));
      if (enabled(state, 'ventures')) p.nav(3, 'Harbour', () => dispatchFromPage(api, state, 'ventures harbour'));
      return send(p, false);
    }
    if (!r) {
      const p = panel('DEPARTURE', title, premise);
      modes.forEach(([name, text], i) => {
        p.line(i * 2, name + '    /    Personal best ' + (book?.records?.[i] ?? 0), 53);
        p.line(i * 2 + 1, text);
        p.action(i, name, write(next => { next.run = rules.start(i, day()); }));
      });
      return send(p);
    }
    if (view === 'retire') {
      const p = panel('RETURN', 'End this attempt?', 'You can close the window instead and resume later.');
      p.line(0, 'Retiring records a loss. Previous bests are safe.');
      p.action(0, 'Keep playing', link('play'));
      p.action(1, 'Retire for zero', write(next => settle(next, r, false, 'Retired')));
      return send(p, false);
    }
    const { heading, caption, lines, choices } = rules.describe(r);
    const p = panel(modes[r.mode][0].toUpperCase(), heading, caption);
    lines.forEach((line, i) => p.line(i, line, i === 0 ? 53 : i === 5 ? 70 : 1153));
    const page = index && choices.length > 8 ? 1 : 0;
    const shown = choices.length > 8 ? choices.slice(page * 7, page * 7 + 7) : choices;
    shown.forEach(([label, code], i) => p.action(i, label, write(next => {
      const run = next.run = structuredClone(r);
      const result = rules.move(run, code);
      if (result) settle(next, run, ...result);
    })));
    if (choices.length > 8) p.action(7, page ? 'First actions' : 'More actions', link('play', 1 - page));
    send(p);
  }
  api.commands.register({ name: key, access: 'Player', help: '[' + key + ' — ' + premise,
    run: ({state}, args = []) => show(state, ['rules','log'].includes(args[0]) ? args[0] : 'play') });
  return () => { active = false; api.commands.unregister(key); };
}
