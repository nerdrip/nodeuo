import { mobileBySerial } from '../../_entities.js';
import { awardTitle, enabled, venturePage } from '../system/_venture-page.js';

export const pick = list => list[Math.floor(Math.random() * list.length)];
export const shuffle = values => {
  const shuffled = [...values];
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }
  return shuffled;
};
const seat = actor => ({ actor, name: String(actor.name || 'Guest').slice(0, 14) });
const idle = 30 * 60_000;

// Each game has a private rehearsal per connection and an independent table
// per party incarnation. No invitations, chat broadcasts, background tasks or
// new protocol messages. Only actual volunteers appear in a game or its score.
export function circle(api, { key, title, intro, modes, start, draw, rules, records }) {
  const tables = new WeakMap(), latest = new WeakMap();
  let disposed = false;
  function context(state, practice) {
    const actor = state?.mobile;
    if (disposed || !actor?.isPlayer || actor.client !== state || state._closed ||
      mobileBySerial(api, actor.serial) !== actor || !enabled(state, key)) return null;
    const party = practice ? null : api.party?.partyOf?.(actor.serial);
    const solo = !party || party.members.length < 2;
    const room = solo ? state : party;
    const roster = solo ? [actor.serial] : party.members;
    if (!roster.includes(actor.serial)) return null;
    const captain = solo ? actor.serial : party.leader;
    let table = tables.get(room);
    if (!table || table.captain !== captain || Date.now() - table.seen >= idle ||
      (!solo && roster !== table.roster) || table.ids.length !== roster.length ||
      table.ids.some((id, i) => roster[i] !== id) ||
      table.players.some(p => mobileBySerial(api, p.actor.serial) !== p.actor)) {
      table = { captain, roster, ids: [...roster], players: [], version: 0 };
      tables.set(room, table);
    }
    table.seen = Date.now();
    const me = table.players.find(p => p.actor === actor);
    return { table, solo, leader: captain === actor.serial, actor, me };
  }
  function show(state, practice = false, screen = 'main') {
    const session = context(state, practice);
    if (!session) return state?.sendSystemMessage?.('This table is unavailable.');
    const { actor, solo, table: t, me, leader } = session;
    const { game: g, version } = t;
    const token = {};
    latest.set(state, token);
    const reopen = view => show(state, practice, view);
    const valid = () => {
      const current = context(state, practice);
      if (latest.get(state) !== token || !current) return false;
      if (current.table !== t || t.version !== version) {
        state.sendSystemMessage('The table changed. Check the latest board.');
        reopen();
        return false;
      }
      return true;
    };
    const mode = solo ? 'Solo' : 'Party';
    const book = actor._annals?.[key] ?? {};
    // "step" is used only for phase changes and shared actions. Simultaneous
    // private decisions never invalidate a different player's pending answer.
    function step() { t.version++; }
    function finish(verdict, result) {
      if (g.verdict) return;
      g.verdict = verdict;
      step();
      for (const p of t.players) {
        const { win, score, title: honour, extra } = result(p);
        const m = p.actor;
        const log = (m._annals ??= {})[key] ??= {};
        log.wins = (log.wins ?? 0) + Number(win);
        log.rounds = (log.rounds ?? 0) + 1;
        log.best = Math.max(log.best ?? 0, score);
        log.last = score;
        log.streak = win ? (log.streak ?? 0) + 1 : 0;
        log.longest = Math.max(log.streak, log.longest ?? 0);
        if (extra) extra(log);
        api.world.markEntityProperties?.(m, 'mobile');
        if (honour && m.client?.mobile === m && !m.client._closed) awardTitle(api, m.client, honour);
      }
    }
    function page(section, heading, caption) {
      const p = venturePage(api, state, key, key.toUpperCase() + '   /   ' + section, heading, caption);
      const guarded = fn => () => {
        if (!valid()) return;
        const next = fn();
        reopen(typeof next === 'string' ? next : 'main');
      };
      return {
        line: p.line,
        act: (i, label, fn) => p.action(i, label, guarded(fn)),
        done() {
          p.nav(0, 'Table', guarded(() => 'main'));
          p.nav(1, 'Refresh', guarded(() => screen));
          p.nav(2, 'Rules', guarded(() => 'rules'));
          if (t.mode != null && me) p.nav(3, 'Leave', guarded(() => 'leave'));
          else p.nav(3, 'Records', guarded(() => 'records'));
          p.send();
        },
      };
    }
    function end() {
      t.mode = null;
      t.players = [];
      t.game = null;
      step();
    }
    function launch() {
      t.game = start(t.players, t.mode);
      step();
    }
    if (screen === 'records' || screen === 'album') {
      const p = page('ARCHIVE', title, 'Wins ' + (book.wins ?? 0) + ' / ' + (book.rounds ?? 0) +
        '   ·   Best ' + (book.best ?? 0) + '   ·   Best streak ' + (book.longest ?? 0));
      records(p, book, screen);
      return p.done();
    }
    if (screen === 'rules' || screen === 'tips') {
      const second = screen === 'tips';
      const p = page('GUIDE', title, second ? 'Field notes' : 'How to play');
      rules[Number(second)].forEach((line, i) => p.line(i, line));
      p.act(0, second ? 'First page' : 'More rules', () => second ? 'rules' : 'tips');
      p.act(1, 'My records', () => 'records');
      return p.done();
    }
    if (screen === 'leave' && me) {
      const p = page('EXIT', title, 'Leave this game?');
      p.line(0, leader || g ? 'This closes the current table for everyone.' : 'Withdraw your seat before the start.');
      p.line(1, 'The party stays together. Completed scores are kept.');
      p.act(0, 'Stay here', () => 'main');
      p.act(1, 'Confirm exit', () => {
        if (leader || g) end();
        else t.players = t.players.filter(p => p !== me);
      });
      return p.done();
    }
    if (t.mode == null) {
      const p = page('LOBBY', title, mode + '    /    Wins ' + (book.wins ?? 0) + '    /    Best ' + (book.best ?? 0));
      intro.forEach((s, i) => p.line(i, s));
      p.line(4, solo ? 'Choose a game to begin. Use [party for a shared table.'
        : leader ? 'Choose a game. Friends opt in with [' + key + '.' : 'Your captain can open a party table.', 70);
      p.line(5, 'The table expires on roster change or after 30 idle minutes.', 70);
      if (leader) modes.forEach((label, i) => p.act(i, label, () => {
        t.mode = i;
        t.players = [seat(actor)];
        step();
        if (solo) launch();
      }));
      if (!solo) p.line(3, 'For private practice type [' + key + ' solo.');
      return p.done();
    }
    if (!g || !me) {
      const p = page('PARTY', title, modes[t.mode] + '    /    ' + t.players.length + ' of 6 seats');
      if (g) {
        p.line(0, 'This table is closed to new players.');
        p.line(1, 'For private practice type [' + key + ' solo.');
      } else {
        t.players.forEach((player, i) => p.line(i, (i + 1) + '. ' + player.name + (i ? '' : '   /   Host')));
        if (!me && t.players.length < 6) p.act(0, 'Take a seat', () => {
          if (t.players.length < 6 && !t.players.some(row => row.actor === actor)) t.players.push(seat(actor));
        });
        if (leader && t.players.length >= 2) p.act(0, 'Begin together', () => {
          if (t.players.length < 2 || t.players.some(row => !row.actor.client || row.actor.client._closed)) {
            return state.sendSystemMessage('Wait for at least two connected volunteers.');
          }
          launch();
        });
      }
      return p.done();
    }
    const result = p => {
      if (leader) p.act(6, 'Close table', end);
      p.act(7, 'My records', () => 'records');
      p.done();
    };
    return draw({ page, g, screen, me, players: t.players, leader, solo, step, finish, result });
  }
  api.commands.register({
    name: key, access: 'Player', help: '[' + key + ' [solo] — ' + title + '. ' + intro[0],
    run: ({ state }, args = []) => show(state, String(args[0]).toLowerCase() === 'solo'),
  });
  return () => { disposed = true; api.commands.unregister(key); };
}
