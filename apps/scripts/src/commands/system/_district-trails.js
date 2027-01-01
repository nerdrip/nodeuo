// The adventure state belongs to this character. All routes, clocks and
// expenditures are recomputed by the shard when an offered button is used.
import { mobileBySerial } from '../../_entities.js';
import { awardTitle, enabled, venturePage } from './_venture-page.js';

export const sites = [
  ['Vesper', 2895, 676], ['Magincia', 3713, 2113], ['Britain', 1495, 1629],
  ['Yew', 633, 858], ['Trinsic', 1846, 2745], ['Minoc', 2482, 442], ['Moonglow', 4406, 1045],
  ['Green Acres', 5782, 1132],
].map(([town, x, y]) => ({ town, x, y, map: 1 }));
export const minute = 60_000;
export const distance = (a, b) => a.map !== b?.map ? Infinity : Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));
export const district = actor => sites.find(s => distance(actor, s) <= 80);
export const near = (actor, s, radius) => distance(actor, s) <= radius && (s.z == null || Math.abs(actor.z - s.z) <= 8);
export const point = ({ x, y, z, map }) => ({ x, y, z, map });
export const position = s => s.x + ', ' + s.y;
export function bearing(a, b) {
  if (a.map !== b.map) return 'Return to Trammel';
  const x = b.x - a.x, y = b.y - a.y;
  return (y < 0 ? 'N' : y > 0 ? 'S' : '') + (x < 0 ? 'W' : x > 0 ? 'E' : '') +
    '   ' + distance(a, b) + ' steps    /    ' + position(b);
}
export function keep(book, entry) {
  book.history = [entry, ...(book.history ?? [])].slice(0, 5);
}
export const clipped = (name, n = 20) => String(name ?? '').replace(/[\p{C}<>{}]/gu, '').slice(0, n);
const valid = (api, state, actor) => actor?.isPlayer && actor.client === state && state.mobile === actor &&
  !state._closed && mobileBySerial(api, actor.serial) === actor && actor.hp > 0 && !actor.dead && !actor.ghost;

export function registerTrail(api, key, help, render) {
  const sessions = new WeakMap();
  let active = true;
  function show(state, screen = 'desk', opt = {}) {
    const actor = state.mobile;
    if (!active || !enabled(state, key)) return state.sendSystemMessage('This district service is closed.');
    if (!valid(api, state, actor)) return state.sendSystemMessage('Return alive to continue.');
    const book = actor._annals?.[key] ?? { completed: 0 };
    const now = Date.now();
    const token = {};
    sessions.set(state, token);
    const open = (screen, opt) => show(state, screen, opt);
    function page(section, title, caption) {
      const p = venturePage(api, state, key, key.toUpperCase() + '   /   ' + section, title, caption);
      const guard = fn => () => {
        if (!active || sessions.get(state) !== token || !valid(api, state, actor)) return;
        sessions.delete(state);
        if (actor._annals?.[key] && actor._annals[key] !== book) return open();
        return fn();
      };
      return { line: p.line, text: p.text,
        action: (i, label, fn) => p.action(i, label, guard(fn)),
        button: (x, y, label, fn, w) => p.button(x, y, label, guard(fn), w),
        done(back) {
          p.nav(0, back ? 'Back' : 'Refresh', guard(back || (() => open())));
          p.nav(1, 'Districts', guard(() => open('districts')));
          p.nav(2, 'Journal', guard(() => open('journal')));
          p.nav(3, 'Rules', guard(() => open('rules')));
          p.send();
        },
      };
    }
    function doWork(fn, next = 'desk', args) {
      return () => {
        if ((actor.nodeUOWorldLayer || 'base') !== 'base' || actor.hidden || (actor.flags & 0x80) ||
          actor._boardedBoat || actor._arenaMatchId || api.world.turnCombat?.active?.(actor) ||
          (api.houses ?? api.systems?.houses)?.houseAt?.(actor.x, actor.y, actor.map)) {
          state.sendSystemMessage('Stand in the open on public ground, visible and ashore.');
          return open();
        }
        const message = fn(Date.now());
        if (message) state.sendSystemMessage(message);
        open(next, args);
      };
    }
    const save = () => {
      (actor._annals ??= {})[key] = book;
      api.world.markEntityProperties?.(actor, 'mobile');
    };
    if (screen === 'districts') {
      const p = page('DISTRICTS', 'Trammel plazas', 'Fieldwork starts on public ground within 80 steps.');
      p.line(0, 'Return to a running project in its own district.', 53);
      p.line(1, 'Use the coordinates below on your world map.');
      p.line(2, 'Green Acres is the practice ground in GM Land.');
      sites.forEach((s, i) => p.text(28 + i % 2 * 278, 295 + Math.floor(i / 2) * 32,
        s.town + '   /   ' + position(s), district(actor) === s ? 70 : 1153, 260));
      return p.done(() => open());
    }
    if (screen === 'journal') {
      const p = page('ANNALS', 'Five recent entries', (book.completed ?? 0) + ' completed');
      if (!book.history?.length) p.line(0, 'Your first entry will appear here.');
      book.history?.forEach((line, i) => p.line(i, line));
      return p.done(() => open());
    }
    render({ api, state, actor, book, now, screen, opt, page, open, doWork, save,
      honour: title => awardTitle(api, state, title) });
  }
  api.commands.register({ name: key, access: 'Player', help: '[' + key + ' — ' + help, run: ({ state }) => show(state) });
  return () => { active = false; api.commands.unregister(key); };
}
