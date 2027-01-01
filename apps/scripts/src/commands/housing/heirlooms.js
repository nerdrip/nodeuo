// Every page is rebuilt from the ordinary ledger APIs. The only persisted
// references are a private player's own pinned item and open commission.
// Public snapshots and cabinet contents expire with the current page.
import { awardTitle, dispatchFromPage, enabled, venturePage } from '../system/_venture-page.js';
import { mobileBySerial } from '../../_entities.js';

const labels = {
  made: 'Crafted', bound: 'First record', reforged: 'Reforged', triumph: 'Victory',
  lost: 'Lost', returned: 'Recovered', keeper: 'New keeper', inheritance: 'Inherited',
};
const commissions = ['reforged', 'triumph', 'returned'];
const shelves = [
  ['All records', () => true],
  ['Makers', r => r.signature || has(r, 'made')],
  ['Battle honours', r => has(r, 'triumph')],
  ['Second chances', r => has(r, 'returned') || has(r, 'reforged')],
  ['Family lines', r => r.generation > 0 || has(r, 'inheritance')],
];
const sorts = ['Latest entry', 'First recorded', 'Most entries', 'A to Z'];
const has = (row, kind) => row.entries.some(e => e.kind === kind);
const short = (s, n = 25) => {
  const clean = String(s ?? '').replace(/[\p{C}<>{}]/gu, '').trim();
  return clean.length > n ? clean.slice(0, n - 3) + '...' : clean;
};
const date = e => Number.isFinite(e?.at) && Math.abs(e.at) <= 8.64e15
  ? new Date(e.at).toISOString().slice(0, 10) : 'Unrecorded';
const same = (row, ref) => ref && row.serial === ref.serial && row.entries[0]?.at === ref.origin;
const reference = row => ({ serial: row.serial, origin: row.entries[0].at });
const stamp = row => JSON.stringify([row.at, row.title, row.author, row.art, row.hue, row.entries]);
const address = (r, source) => source === 'mine' ? r.serial : stamp(r);
const compareBy = [
  (a, b) => (b.entries.at(-1)?.at ?? 0) - (a.entries.at(-1)?.at ?? 0),
  (a, b) => (a.entries[0]?.at ?? Infinity) - (b.entries[0]?.at ?? Infinity),
  (a, b) => b.entries.length - a.entries.length,
  (a, b) => a.title.localeCompare(b.title),
];
const knownKinds = row => row.entries.filter(e => Object.hasOwn(labels, e.kind));
const sequence = row => [...new Set(knownKinds(row).map(e => e.kind))].slice(0, 5);

function progress(row, job) {
  if (!row || !same(row, job)) return false;
  // The ledger retains the origin plus the eleven newest events. Do not
  // count an old mark again when a new one pushes an entry off the end.
  const delta = row.revision - job.revision;
  return delta > 0 && row.entries.slice(1).slice(-delta).some(e => e.kind === job.kind);
}

function openDesk(api, state, session, words) {
  const actor = state.mobile;
  const life = api.systems.livingWorld;
  const info = text => state.sendSystemMessage(text);
  const external = command => dispatchFromPage(api, state, command);
  const notes = () => actor._annals?.heirlooms ?? {};
  const save = patch => {
    Object.assign((actor._annals ??= {}).heirlooms ??= {}, patch);
    api.world.markEntityProperties?.(actor, 'mobile');
  };
  const privateItems = () => life.inventory(actor);
  const pinned = () => privateItems().find(row => same(row, notes().pin));
  const records = source => {
    if (source === 'mine') return privateItems();
    if (source === 'public') return life.archives(actor, 'museum');
    return life.visit(actor, source)?.exhibits ?? [];
  };
  const current = (source, id) => records(source).find(row => address(row, source) === id);
  const all = { source: 'mine' };
  const publicShelf = { source: 'public' };
  function page(section, title, caption) {
    const p = venturePage(api, state, 'heirlooms', 'HEIRLOOMS   /   ' + section, title, caption);
    const token = {};
    session.set(state, token);
    const guard = fn => () => {
      if (session.get(state) !== token) return;
      session.delete(state);
      if (!actor.isPlayer || actor.ghost || actor.dead || !(actor.hp > 0) ||
        mobileBySerial(api, actor.serial) !== actor) return;
      fn();
    };
    return {
      line: p.line,
      choice: (i, label, fn) => p.action(i, short(label, 27), guard(fn)),
      filter: (i, label, fn) => p.button(28 + i * 278, 243, label, guard(fn)),
      done(back, prev, next) {
        p.nav(0, 'Desk', guard(home));
        if (back) p.nav(1, 'Back', guard(back));
        if (prev) p.nav(2, 'Previous', guard(prev));
        if (next) p.nav(3, 'Next', guard(next));
        p.send();
      },
    };
  }
  function home() {
    const log = notes();
    const p = page('THE DESK', 'The second life of things', 'Your case lists belongings. Tours use exhibited copies.');
    p.line(0, 'Trace a maker, prove a deed or follow a museum trail.');
    p.line(1, 'Workshop seals    ' + (log.finished?.length ?? 0) + ' / 3    |    Gallery marks    ' + (log.marks?.length ?? 0) + ' / 8');
    p.line(2, log.job ? 'Active commission    /    ' + labels[log.job.kind] : 'Start a commission on an item with a history.');
    const pin = log.pin && pinned();
    p.line(3, log.pin ? 'Pinned    /    ' + short(pin?.title ?? 'Not carried', 30) +
      (pin?.revision > log.pin.revision ? '    /    New marks' : '') : 'Pin a recorded item to compare it with another.');
    p.line(4, 'Search your case with [heirlooms and part of a name.');
    p.choice(0, 'My case', () => browse(all));
    p.choice(1, 'Public tours', () => browse(publicShelf));
    p.choice(2, 'Commissions', jobs);
    p.choice(3, 'Visit a cabinet', visit);
    p.choice(4, 'Passport', passport);
    p.choice(5, 'Exhibition planner', planner);
    if (log.pin) p.choice(6, 'Remove pin', () => { save({ pin: null }); home(); });
    if (pin) p.choice(7, 'Inspect pin', () => detail(all, pin.serial));
    p.done();
  }
  function browse(opts) {
    const { source, shelf = 0, sort = 0, query = '', art, page: index = 0 } = opts;
    const mine = source === 'mine';
    const rows = records(source).filter(row => shelves[shelf][1](row) &&
      (art == null || row.art === art) && (!query || query.split(/\s+/).every(word =>
        [row.title, row.signature, row.author].join(' ').toLowerCase().includes(word)))).sort(compareBy[sort]);
    const at = Math.max(0, Math.min(index, Math.ceil(rows.length / 6) - 1));
    const turn = page => browse({ ...opts, page });
    const filter = patch => browse({ ...opts, ...patch, page: 0 });
    const p = page(mine ? 'MY CASE' : source === 'public' ? 'PUBLIC TOUR' : 'CABINET',
      shelves[shelf][0] + '    /    ' + rows.length + ' pieces', sorts[sort] + (art != null ? '    /    Same design' : '') +
        (query ? '    /    ' + short(query, 22) : ''));
    p.line(0, mine ? 'Worn pieces and the top of your pack.' : 'Study an entry and identify a mark from memory.');
    p.line(1, 'Use Theme to switch shelves. Sort reorders this shelf.');
    if (!rows.length) {
      p.line(2, 'Nothing here yet. Try another theme or clear the filters.');
      if (mine) p.line(3, 'Carry a single non-stackable keepsake to begin.');
    } else {
      p.line(2, 'Page ' + (at + 1) + ' of ' + Math.ceil(rows.length / 6) + '    /    Number of retained entries in brackets.');
    }
    p.choice(0, 'Theme / ' + shelves[shelf][0], () => filter({ shelf: (shelf + 1) % shelves.length }));
    p.choice(1, 'Sort / ' + sorts[sort], () => filter({ sort: (sort + 1) % sorts.length }));
    if (query || art != null || shelf) p.filter(0, 'Clear filters', () => browse({ source }));
    if (source === 'public' && query) p.filter(1, 'Search my case', () => browse({ source: 'mine', query }));
    if (mine && query) p.filter(1, 'Search public copies', () => browse({ source: 'public', query }));
    rows.slice(6 * at, 6 * at + 6).forEach((row, i) => {
      const id = address(row, source);
      // The list uses a compact two-column layout. Keep all six pieces
      // reachable even when both optional filter buttons are visible.
      const copy = { ...opts, page: at };
      p.choice(i + 2, '[' + row.entries.length + '] ' + row.title, () => detail(copy, id));
    });
    p.done(home, at ? () => turn(at - 1) : null, (at + 1) * 6 < rows.length ? () => turn(at + 1) : null);
  }
  function unavailable() {
    info('This piece is no longer available. Check the collection again.');
    home();
  }
  function detail(opts, id, first = 0) {
    const { source } = opts;
    const row = current(source, id);
    if (!row) return unavailable();
    const mine = source === 'mine';
    const back = () => browse(opts);
    const show = () => detail(opts, id, first);
    const p = page(mine ? 'MY CASE' : 'EXHIBIT', short(row.title, 40),
      (mine ? 'Private' : 'Curator ' + short(row.author, 18)) +
      (row.signature ? '  /  Maker ' + short(row.signature, 16) : '') +
      (row.generation ? '  /  Gen ' + (row.generation + 1) : ''));
    if (!row.entries.length) {
      p.line(0, 'Begin a record to unlock a commission.');
      p.line(1, 'The record follows the item when it changes hands.');
      p.line(2, 'Starting a record does not exhibit it in the museum.');
    }
    row.entries.slice(first, first + 3).forEach((e, i) => {
      p.line(i * 2, (first + i + 1) + '    /    ' + date(e) + '    /    ' + (labels[e.kind] ?? 'Other'), 53);
      p.line(i * 2 + 1, short(e.text, 53));
    });
    if (mine) {
      if (!row.entries.length) p.choice(0, 'Begin item history', () => {
        info(life.record(actor, { action: 'start', serial: id, revision: row.revision }));
        show();
      });
      else {
        p.choice(0, 'Pin for comparison', () => {
          const fresh = current(source, id);
          if (!fresh || fresh.revision !== row.revision) return unavailable();
          save({ pin: { ...reference(fresh), revision: fresh.revision } });
          show();
        });
        if (notes().pin && !same(row, notes().pin)) p.choice(1, 'Compare with pin', () => compare(id, show));
        p.choice(2, 'Commission', () => jobs(id));
      }
      p.choice(3, 'Legacy controls', () => {
        if (!current(source, id)) return unavailable();
        external('legends ' + id);
      });
    } else if (knownKinds(row).length) {
      p.choice(0, 'Test me', () => quiz(opts, id, first));
      p.choice(1, 'Next unseen mark', () => seek(source));
      if (sequence(row).length >= 3) p.choice(2, 'Bind lost pages', () => bindPages(opts, id, []));
    }
    p.choice(4, 'Public design matches', () => {
      const fresh = current(source, id);
      if (!fresh) return unavailable();
      browse({ ...publicShelf, art: fresh.art });
    });
    if (row.entries.length) p.choice(5, 'Full entry', () => read(opts, id, first));
    p.done(back, first > 0 ? () => detail(opts, id, first - 3) : null,
      first + 3 < row.entries.length ? () => detail(opts, id, first + 3) : null);
  }
  function read(opts, id, i) {
    const row = current(opts.source, id);
    const entry = row?.entries[i];
    if (!entry) return unavailable();
    const p = page('THE READING ROOM', short(row.title, 40), date(entry) + '    /    Entry ' + (i + 1) + ' of ' + row.entries.length);
    p.line(0, labels[entry.kind] ?? 'Other', 53);
    const text = short(entry.text, 100);
    for (let j = 0; j < text.length; j += 48) p.line(1 + j / 48, text.slice(j, j + 48));
    p.done(() => detail(opts, id, i - i % 3), i ? () => read(opts, id, i - 1) : null,
      i + 1 < row.entries.length ? () => read(opts, id, i + 1) : null);
  }
  function compare(id, back) {
    const a = pinned(), b = current('mine', id);
    if (!a || !b || a.serial === b.serial) return unavailable();
    const p = page('COMPARISON', short(a.title, 20) + ' / ' + short(b.title, 20), 'Pinned piece on the left. Retained entries only.');
    p.line(0, 'Maker     ' + short(a.signature || 'Unknown', 18) + '    /    ' + short(b.signature || 'Unknown', 18));
    p.line(1, 'First record     ' + date(a.entries[0]) + '    /    ' + date(b.entries[0]));
    p.line(2, 'Generation     ' + (1 + a.generation) + '    /    ' + (1 + b.generation));
    p.line(3, 'Victories     ' + [a,b].map(r => r.entries.filter(e => e.kind === 'triumph').length).join('    /    '));
    p.line(4, a.art === b.art ? 'Same design' : 'Different designs');
    p.line(5, a.hue === b.hue ? 'Matching colours' : 'Distinct colours');
    p.choice(0, 'Open pinned item', () => detail(all, a.serial));
    if (a.signature && a.signature === b.signature && a.art !== b.art) {
      p.choice(1, 'Study matching marks', () => {
        const left = pinned(), right = current('mine', id);
        if (!left?.signature || !right || left.signature !== right.signature || left.art === right.art)
          return unavailable();
        awardTitle(api, state, 'Collector of Signatures');
        home();
      });
    }
    p.done(back);
  }
  function jobs(id) {
    const { job, finished = [] } = notes();
    const row = job ? privateItems().find(item => same(item, job)) : id ? current('mine', id) : null;
    const p = page('COMMISSIONS', job ? labels[job.kind] : 'An object with a future',
      row ? short(row.title, 40) : job ? 'Carry your chosen item to resume.' : 'Choose a recorded item in My case.');
    p.line(0, 'Pledge one piece. Only new marks count.');
    p.line(1, 'Reforged    /    Have the item reforged.');
    p.line(2, 'Victory    /    Wear it against a mighty enemy.');
    p.line(3, 'Recovered    /    Recover it after a fall.');
    p.line(4, 'Claim while you carry it and the mark is still visible.');
    p.line(5, 'Completed   ' + finished.length + ' of 3    /    No items are consumed.', 70);
    if (job) {
      if (progress(row, job)) p.choice(0, 'Claim seal', () => {
        const stillHeld = privateItems().find(r => same(r, job));
        if (notes().job !== job || !progress(stillHeld, job)) return unavailable();
        const seals = [...new Set([...finished, job.kind])];
        save({ job: null, finished: seals });
        if (seals.length === 3) awardTitle(api, state, 'Keeper of Three Marks');
        passport();
      });
      p.choice(1, 'Release pledge', () => { if (notes().job === job) save({ job: null }); home(); });
      p.choice(2, 'Check progress', () => jobs());
    } else if (row?.entries.length) {
      commissions.filter(kind => !finished.includes(kind)).forEach((kind, i) =>
        p.choice(i, 'Pledge / ' + labels[kind], () => {
          const fresh = current('mine', id);
          if (notes().job || !fresh || fresh.revision !== row.revision) return unavailable();
          save({ job: { ...reference(fresh), kind, revision: fresh.revision } });
          jobs();
        }));
    }
    p.choice(4, 'My case', () => browse(all));
    p.done(home);
  }
  function visit() {
    for (const it of api.query.itemsNear(actor, 3)) {
      if (it.script === 'civic-marker' && life.visit(actor, it.serial)?.exhibits?.length)
        return browse({ source: it.serial });
    }
    info('Stand within three steps of an accessible home exhibition.');
    home();
  }
  function planner() {
    const status = life.gallery(actor);
    const p = page('EXHIBITION PLANNER', 'Make a room for history', 'Public copies   ' + status.count + ' of 3');
    p.line(0, status.venue ? 'Cabinet    /    ' + short(status.venue.title, 27) : 'You have no open exhibition.');
    p.line(1, status.eligible ? 'You are inside your house.' : 'Stand inside a house you own, outside edit mode.');
    p.line(2, 'Choose public pieces in Legacy controls first.');
    p.line(3, 'A cabinet uses one free lockdown. House access applies.');
    p.line(4, 'Your original items stay with you.');
    if (status.count && status.eligible && !status.venue) {
      ['Things That Came Home', 'From Hammer to Hero', 'Names in Brass'].forEach((title, i) =>
        p.choice(i, title, () => {
          const confirm = page('EXHIBITION PLANNER', title, 'Open a cabinet here for the exhibited copies?');
          confirm.line(0, 'Uses one lockdown and keeps existing house access.');
          confirm.line(1, 'No additional items or private records are published.');
          confirm.choice(0, 'Open cabinet here', () => {
            info(life.curate(actor, { action: 'open', house: status.house, title }));
            planner();
          });
          confirm.choice(1, 'Cancel', planner);
          confirm.done(planner);
        }));
    }
    p.choice(4, 'My case', () => browse(all));
    p.choice(5, 'Museum controls', () => external('museum'));
    p.done(home);
  }
  function seek(source) {
    const marks = notes().marks ?? [];
    for (const row of records(source)) {
      const i = row.entries.findIndex(e => Object.hasOwn(labels, e.kind) && !marks.includes(e.kind));
      if (i !== -1) return detail({ source }, address(row, source), i - i % 3);
    }
    info('No new marks are available on this tour.');
    passport();
  }
  function quiz(opts, id, first) {
    const { source } = opts;
    const row = current(source, id);
    if (!row || source === 'mine') return unavailable();
    const choices = row.entries.slice(first, first + 3);
    const mark = choices.find(e => Object.hasOwn(labels, e.kind) && !notes().marks?.includes(e.kind)) ?? choices[0];
    if (!mark || !Object.hasOwn(labels, mark.kind)) return unavailable();
    const p = page('THE BLINDFOLD', short(row.title, 36), 'What happened at entry ' + (row.entries.indexOf(mark) + 1) + '?');
    p.line(0, 'Entry date    /    ' + date(mark));
    p.line(1, 'Identify the mark to stamp your personal passport.');
    p.line(2, 'A mistake sends you back to the label. Try again.');
    Object.entries(labels).forEach(([kind, label], i) => p.choice(i, label, () => {
      if (!current(source, id)) return unavailable();
      if (kind !== mark.kind) {
        info('That mark belongs to another page. Study the label again.');
        return detail(opts, id, first);
      }
      const marks = [...new Set([...(notes().marks ?? []), kind])];
      const local = source !== 'public';
      save({ marks, cabinet: local || !!notes().cabinet });
      if (local) awardTitle(api, state, 'Cabinet Reader');
      if (marks.length >= 4) awardTitle(api, state, 'Museum Guide');
      if (marks.length === 8) awardTitle(api, state, 'Historian of the Eight');
      passport();
    }));
    p.done(() => detail(opts, id, first));
  }
  function bindPages(opts, id, picked) {
    const row = current(opts.source, id);
    if (!row || opts.source === 'mine') return unavailable();
    const order = sequence(row);
    if (order.length < 3) return unavailable();
    const p = page('THE LOST PAGES', short(row.title, 40), 'Rebuild the order of the first ' + order.length + ' distinct marks.');
    p.line(0, 'Count only the first occurrence of each retained mark.');
    p.line(1, 'Pick the earliest remaining mark. One mistake unbinds it.');
    p.line(3, 'Bound   /   ' + (picked.map(k => labels[k]).join(' > ') || 'No pages yet'), 70);
    order.filter(k => !picked.includes(k)).sort().forEach((kind, i) => p.choice(i, labels[kind], () => {
      if (!current(opts.source, id)) return unavailable();
      if (order[picked.length] !== kind) {
        info('The pages came loose. Check their order again.');
        return detail(opts, id);
      }
      if (picked.length + 1 < order.length) return bindPages(opts, id, [...picked, kind]);
      awardTitle(api, state, 'Binder of Lost Pages');
      if (order.length === 5) awardTitle(api, state, 'Chronologist');
      passport();
    }));
    p.done(() => detail(opts, id));
  }
  function passport() {
    const { marks = [], finished = [], cabinet } = notes();
    const p = page('PASSPORT', 'A history in eight marks', 'Tour marks    ' + marks.length + ' / 8    |    Commissions    ' + finished.length + ' / 3');
    const pairs = Object.entries(labels);
    for (let i = 0; i < 4; i++) p.line(i, pairs.slice(i * 2, i * 2 + 2)
      .map(([k, label]) => (marks.includes(k) ? '[x] ' : '[ ] ') + label).join('     /     '));
    p.line(4, cabinet ? 'Cabinet Reader seal collected.' : 'Earn an extra seal inside a home exhibition.');
    p.line(5, 'Seals   /   ' + (finished.map(k => labels[k]).join(', ') || 'No commissions yet'));
    p.choice(0, 'Next unseen mark', () => seek('public'));
    p.choice(1, 'Commissions', jobs);
    p.choice(2, 'Visit a cabinet', visit);
    p.done(home);
  }
  if (words) browse({ source: 'mine', query: words });
  else home();
}

export default function register(api) {
  const sessions = new WeakMap();
  api.commands.register({
    name: 'heirlooms', access: 'Player', help: '[heirlooms [words] — Compare keepsakes, take commissions and tour exhibits.',
    run: ({ state }, args = []) => {
      if (!enabled(state, 'heirlooms') || !api.systems?.livingWorld) return state.sendSystemMessage('The desk is closed.');
      const actor = state.mobile;
      if (!actor?.isPlayer || actor.client !== state || state._closed || actor.dead || actor.ghost ||
        !(actor.hp > 0) || mobileBySerial(api, actor.serial) !== actor) return;
      openDesk(api, state, sessions, short(args.join(' '), 40).toLowerCase());
    },
  });
  return () => api.commands.unregister('heirlooms');
}
