import { awardTitle, dispatchFromPage, enabled, venturePage } from './_venture-page.js';
import { harbour } from './_sky-harbour.js';
import { routes, stamps } from './_venture-routes.js';
import { openDetail } from './activities.js';

const categories = ['world', 'pve', 'narrative', 'economy', 'pvp', 'culture', 'progression'];
const labels = ['World', 'PvE', 'Stories', 'Economy', 'PvP', 'Culture', 'Progression'];
const shelves = [
  ['City life', ['townlife', 'ports', 'wonders', 'mentor', 'rumors', 'carnival', 'society', 'herald']],
  ['Company', ['crew', 'lfg', 'calendar', 'mail', 'guildbook', 'guildchronicle', 'arena', 'questbook']],
  ['Legacy', ['legends', 'museum', 'gazette', 'achievements', 'virtues', 'skills', 'titles', 'guild-info']],
];
const clean = s => String(s ?? '').replace(/[\p{C}<>]/gu, ' ').trim().slice(0, 40);
const short = (s, n = 29) => s.length > n ? s.slice(0, n - 1) + '…' : s;
const day = () => Math.floor(Date.now() / 86400000);
const list = (api, who) => api.systems?.gameSystems?.ventureIndex?.(who) ?? [];
const enhanced = state => !!state.supportsNodeUO?.('game.systems');

function record(api, who, patch) {
  const book = who._annals ??= {};
  Object.assign(book.ventures ??= {}, patch);
  api.world.markEntityProperties?.(who, 'mobile');
}

function panel(api, state, section, title, caption) {
  const p = venturePage(api, state, 'ventures', 'VENTURE ATLAS   /   ' + section, title, caption);
  const open = (view, options) => atlas(api, state, view, options);
  return { ...p, open,
    done(back, more, previous) {
      p.nav(0, 'Atlas', () => open());
      if (back) p.nav(1, 'Back', back);
      if (previous) p.nav(2, 'Previous', previous);
      if (more) p.nav(3, 'Next', more);
      p.send();
    },
  };
}

function entries(p, rows, page, render, turn, back, limit = 8) {
  const index = Math.max(0, Math.min(page || 0, Math.ceil(rows.length / limit) - 1));
  rows.slice(index * limit, (index + 1) * limit).forEach(render);
  p.done(back, (index + 1) * limit < rows.length ? () => turn(index + 1) : null,
    index > 0 ? () => turn(index - 1) : null);
}

const times = [0, 45, 90, 180];
const choices = ['All', 'Unplayed', 'In progress', 'Open groups', 'Favourites', 'Recent'];
const ranks = ['Suggested', 'Shortest', 'Easiest', 'Best skill', 'Hardest', 'A to Z'];

export function selectVentures(input, filters, pins, size, canPlayEnhanced) {
  const { group, scope, rank, category, query, time, compatible } = filters;
  const terms = clean(query).toLowerCase().split(/\s+/);
  const rows = input.filter(row => {
    if (category && category !== row.category) return false;
    if (time && row.minutes > time) return false;
    if (compatible && !canPlayEnhanced && row.mode === 'enhanced') return false;
    if (group && (row.min > size || row.max < size)) return false;
    if (!terms.every(s => [row.name, row.skill, row.category, row.id].join(' ').toLowerCase().includes(s))) return false;
    return [true, !row.completions, row.mine, row.status && !row.mine,
      pins.favourites?.includes(row.id), pins.recent?.includes(row.id)][scope ?? 0];
  });
  const score = row => (row.mine ? 1000 : 0) + (row.status ? 50 : 0) + (row.completions ? 0 : 15)
    + (row.min <= size && size <= row.max ? 20 : 0) + Math.min(row.trained, 120) / 4
    - row.difficulty - (row.mode === 'enhanced' && !canPlayEnhanced ? 100 : 0);
  return rows.sort((a, b) => {
    if (scope === 5) return pins.recent.indexOf(a.id) - pins.recent.indexOf(b.id);
    return [score(b) - score(a), a.minutes - b.minutes, a.difficulty - b.difficulty,
      b.trained - a.trained, b.difficulty - a.difficulty, a.name.localeCompare(b.name)][rank ?? 0]
      || a.id.localeCompare(b.id);
  });
}

function browse(api, state, options, filtersOnly) {
  const who = state.mobile;
  const prefs = who._annals?.ventures ?? {};
  const { page = 0, category, scope = 0, rank = 0, time = 0, group, compatible, query } = options;
  const size = api.party?.partyOf?.(who.serial)?.members?.length || 1;
  const rows = selectVentures(list(api, who), options, prefs, size, enhanced(state));
  const title = labels[categories.indexOf(category)] ?? 'All disciplines';
  const p = panel(api, state, 'EXPLORER', filtersOnly ? 'Plan a session' : title + '   /   ' + rows.length,
    choices[scope] + '    /    ' + ranks[rank] + '    /    ' + (time || 'Any') + ' min' + (group ? '    /    Party of ' + size : ''));
  const detail = id => p.open('detail', { id, from: ['browse', options] });
  const filter = patch => p.open('filter', { ...options, ...patch, page: 0 });
  if (filtersOnly) {
    p.line(0, rows.length + ' matching activities   /   ' + title, 53);
    p.line(1, 'Time uses the server limit. A party filter uses roster size.');
    p.line(2, 'Suggested favours active runs, real training and new goals.');
    p.line(3, 'Search with [ventures and part of a name, skill or category.');
    p.line(4, query ? 'Search   /   ' + query : 'No search terms.', 70);
    p.action(0, 'Show   /   ' + choices[scope], () => filter({ scope: (scope + 1) % choices.length }));
    p.action(1, 'Sort   /   ' + ranks[rank], () => filter({ rank: (rank + 1) % ranks.length }));
    p.action(2, 'Limit   /   ' + (time || 'Any') + ' min', () => filter({ time: times[(times.indexOf(time) + 1) % times.length] }));
    p.action(3, 'Party of ' + size + (group ? '   /   Yes' : '   /   Any'), () => filter({ group: !group }));
    p.action(4, compatible ? 'This client only' : 'All clients', () => filter({ compatible: !compatible }));
    p.action(5, 'Reset filters', () => p.open('filter'));
    p.action(6, 'View results', () => p.open('browse', options));
    if (rows.length) p.action(7, 'Surprise me', () => detail(rows[Math.floor(Math.random() * rows.length)].id));
    return p.done(() => p.open('categories', options));
  }
  p.button(28, 149, 'Change filters', () => filter({}));
  p.button(306, 149, 'Disciplines', () => p.open('categories', options));
  if (!rows.length) {
    p.line(2, 'No matches. Try clearing filters or saving a favourite.');
    p.action(0, 'Start fresh', () => p.open('browse'));
  }
  entries(p, rows, page, (row, i) => {
    const x = 28 + i % 2 * 278, y = 193 + Math.floor(i / 2) * 60;
    p.button(x, y, short(row.name, 26), () => detail(row.id));
    const badge = row.mine ? 'Yours' : row.mode === 'enhanced' ? 'NodeUO' : row.completions ? 'Done' : 'New';
    p.text(x + 34, y + 22, badge + '  /  ' + row.min + '+  /  ' + row.minutes + 'm  /  D' + row.difficulty, 70, 228);
  }, i => p.open('browse', { ...options, page: i }), () => p.open('categories', options));
}

function details(api, state, options) {
  const { id, from } = options;
  const who = state.mobile;
  const rt = api.systems.gameSystems;
  const current = rt.definition(id);
  const run = rt.instanceForPlayer(who, id) ?? rt.joinableForSystem(id);
  if (!current?.enabled && !run?.participants.has(who.serial)) return atlas(api, state);
  const d = run ? rt.definitionForInstance(run) : current;
  const stage = d.stages[run?.stageIndex ?? 0];
  const mine = run?.participants.has(who.serial);
  const prefs = who._annals?.ventures ?? {};
  const pins = prefs.favourites ?? [];
  const saved = pins.includes(id);
  const p = panel(api, state, 'ACTIVITY', short(d.name, 35),
    d.skill + '    /    ' + d.party.min + '–' + d.party.max + ' players    /    ' + d.durationMinutes + ' min    /    D' + d.difficulty);
  const canPlay = enhanced(state) || d.clientMode !== 'enhanced';
  p.line(0, run ? run.status + '     ·     ' + run.participants.size + ' players     ·     ' +
    (run.status === 'paused' ? 'Paused' : Math.max(0, Math.ceil((run.endsAt - Date.now()) / 60000)) + ' min left')
    : 'No open run. Check the rules before joining.', 53);
  p.line(1, short(stage?.name ?? d.name, 60) + '   /   ' + (run?.progress ?? 0) + ' of ' + stage?.goal);
  p.line(2, 'Entry   /   ' + d.entry.gold + ' gold   +   ' + d.entry.tokens + ' tokens');
  p.line(3, 'Base prize   /   ' + d.reward.gold + ' gold   +   ' + d.reward.tokens + ' tokens');
  p.line(4, 'Contribution needed   /   ' + d.antiExploit.minParticipationPercent + '%     ·     Completed ' +
    (who.gameSystems?.completions?.[id] ?? 0) + ' times');
  p.line(5, canPlay ? (mine ? 'You are in this run.' : 'Opening the activity does not spend anything.')
    : 'Requires NodeUO. Other activities remain playable.', canPlay ? 70 : 33);
  if (canPlay) p.action(0, mine ? 'Continue' : 'Open activity', () => {
    record(api, who, { recent: [id, ...(prefs.recent ?? []).filter(k => k !== id)].slice(0, 12) });
    if (enhanced(state)) return dispatchFromPage(api, state, 'activity ' + id);
    return openDetail(api, state, id);
  });
  p.action(1, saved ? 'Remove favourite' : 'Save favourite', () => {
    record(api, who, { favourites: saved ? pins.filter(k => k !== id) : [id, ...pins].slice(0, 24) });
    p.open('detail', options);
  });
  p.action(2, 'Stage guide', () => p.open('guide', { ...options, page: run?.stageIndex ?? 0 }));
  p.action(3, 'Rewards and limits', () => p.open('rules', options));
  p.action(4, 'Find a group', () => dispatchFromPage(api, state, 'lfg'));
  const route = routes.find(r => r.ids.includes(id));
  if (route && enabled(state, 'routes')) p.action(5, 'Related story', () => p.open('story', { route }));
  if (mine && d.clientMode !== 'enhanced' && enhanced(state)) {
    p.action(6, 'Standard controls', () => openDetail(api, state, id));
  }
  p.action(7, 'Refresh', () => p.open('detail', options));
  p.done(() => p.open(...from));
}

function guide(api, state, options, rules) {
  const { id, page = 0 } = options;
  const rt = api.systems.gameSystems;
  const run = rt.instanceForPlayer(state.mobile, id) ?? rt.joinableForSystem(id);
  const d = run ? rt.definitionForInstance(run) : rt.definition(id);
  if (!d) return atlas(api, state);
  const index = Math.min(d.stages.length - 1, page);
  const s = d.stages[index];
  const back = () => p.open('detail', options);
  const turn = page => p.open(rules ? 'rules' : 'guide', { ...options, page });
  const p = panel(api, state, rules ? 'RULES' : 'STAGES', short(d.name, 38), rules ? 'Entry and reward conditions'
    : 'Stage ' + (index + 1) + ' / ' + d.stages.length + '    ·    ' + s.skill + '    ·    ' + s.goal + ' points');
  if (rules) {
    const a = d.antiExploit;
    const b = d.availability;
    p.line(0, (a.accountWide ? 'Account' : 'Character') + '   /   ' + (a.dailyCompletionLimit || 'No') +
      ' daily limit   /   ' + a.completionCooldownMinutes + ' min cooldown', 53);
    p.line(1, 'Hours UTC   ' + b.startHourUtc + ' to ' + b.endHourUtc + '    /    Minimum age   ' + b.minAccountAgeDays + ' days');
    p.line(2, 'Maps   ' + (b.maps.join(', ') || 'Any') + '    /    Regions   ' + (b.regions.join(', ') || 'Any'));
    p.line(3, 'Required   /   ' + (Object.entries(b.requiredCompletions).map(([k, v]) => k + ' x' + v).join(', ') || 'No previous wins'));
    p.line(4, 'Reputation   +' + d.reward.reputation + '    /    Title   ' + (d.reward.title || 'None'));
    p.line(5, 'Possible drops   /   ' + d.reward.items.length, 70);
    return entries(p, d.reward.items, page, (item, i) => p.text(28, 303 + i * 27,
      short(item.name || item.id, 38) + '   x' + item.amount + '    ' + item.chancePermille / 10 + '%'), turn, back, 5);
  }
  p.line(0, short(s.name, 63), 53);
  p.line(1, s.allowManual ? 'Actions    /    ' + s.actions.join(', ') :
    d.clientMode === 'enhanced' ? 'Use the NodeUO workbench.' : 'In the world    /    ' + s.event);
  p.line(2, 'Progress per contribution up to ' + Math.min(s.contributionCap, d.antiExploit.maxEventContribution));
  p.line(3, 'Regions    /    ' + (s.regions.join(', ') || 'Any') + '     Maps    /    ' + (s.maps.join(', ') || 'Any'));
  p.line(4, 'Targets    /    ' + (s.targetKinds.join(', ') || 'Any') + '    ·    ' + (s.uniqueTargets || d.antiExploit.requireUniqueEventTarget ? 'No repeats' : 'Repeats count'));
  p.line(5, 'Sources    /    ' + (s.sourceKinds.join(', ') || 'Any'));
  const branches = Object.entries(s.nextStageByAction ?? {});
  branches.forEach(([action, ref], i) => {
    const step = d.stages.findIndex(x => x.id === ref);
    if (step < 0) return;
    const label = action + '   >   ' + d.stages[step].name;
    if (branches.length > 4) p.action(i, short(label, 29), () => turn(step));
    else p.button(28, 302 + i * 33, label, () => turn(step), 538);
  });
  p.done(back, index + 1 < d.stages.length ? () => turn(index + 1) : null, index ? () => turn(index - 1) : null);
}

function stories(api, state, { route, page = 0, sort = false }) {
  const who = state.mobile;
  const stamp = row => stamps(who, row);
  const ordered = sort ? [...routes].sort((a, b) => stamp(b) % 3 - stamp(a) % 3) : routes;
  if (!route) {
    const p = panel(api, state, 'STORIES', 'A ledger of strange errands', 'Two wins reveal a secret. Three unlock a title.');
    p.line(0, 'Existing wins count. Open any story to choose its next stop.', 53);
    p.button(28, 182, sort ? 'Original order' : 'Closest to a title', () => p.open('stories', { sort: !sort }));
    p.button(306, 182, 'Story of the day', () => p.open('story', { route: routes[day() % routes.length] }));
    p.line(4, 'Page ' + (page + 1) + ' / ' + Math.ceil(routes.length / 8) + '    ·    ' +
      routes.filter(r => stamp(r) === 3).length + ' stories mastered');
    entries(p, ordered, page, (row, i) => p.action(i, stamp(row) + '/3   ' + row.title,
      () => p.open('story', { route: row, page, sort })), i => p.open('stories', { page: i, sort }), () => p.open());
    return;
  }
  const n = stamp(route);
  const p = panel(api, state, 'STORY', route.title, n + ' of 3 stamps     /     Title   ' + route.honour);
  p.line(0, route.hook, 53);
  p.line(2, n >= 2 ? route.reveal : 'Complete two different stops to reveal the ending.');
  p.line(4, n === 3 ? 'All three stamps collected.' : 'Any order. A + marks a finished stop.', 70);
  route.ids.forEach((id, i) => {
    const d = api.systems.gameSystems.definition(id);
    const label = (who.gameSystems?.completions?.[id] > 0 ? '+  ' : '') + short(d?.name ?? id, 42);
    if (d?.enabled) p.button(28, 297 + 33 * i, label, () => p.open('detail', { id, from: ['story', { route, page, sort }] }), 545);
    else p.text(28, 297 + 33 * i, 'Closed   /   ' + label, 33);
  });
  if (n === 3 && !who._annals?.honours?.includes(route.honour)) p.button(28, 398, 'Claim   /   ' + route.honour, () => {
    if (enabled(state, 'routes') && stamp(route) === 3) awardTitle(api, state, route.honour);
    p.open('story', { route, page, sort });
  }, 520);
  p.done(() => p.open('stories', { page, sort }));
}

function atlas(api, state, view = 'home', options = {}) {
  const who = state.mobile;
  if (!who || state._closed) return;
  if (!enabled(state, 'ventures')) return state.sendSystemMessage('The Venture Atlas is closed.');
  if (view === 'harbour') return harbour(api, state, () => atlas(api, state));
  const hasRoutes = enabled(state, 'routes') && !!api.systems?.gameSystems;
  if (view === 'stories' || view === 'story') {
    if (hasRoutes) return stories(api, state, options);
    view = 'home';
  }
  if (view === 'browse' || view === 'filter') return browse(api, state, options, view === 'filter');
  if (view === 'detail') return details(api, state, options);
  if (view === 'guide' || view === 'rules') return guide(api, state, options, view === 'rules');
  const all = list(api, who);
  if (view === 'categories') {
    const p = panel(api, state, 'DISCIPLINES', 'Seven ways to play', 'Stamps count different activities completed by this character.');
    let mastered = 0;
    categories.forEach((key, i) => {
      const rows = all.filter(r => r.category === key);
      const n = rows.filter(r => r.completions).length;
      if (n) mastered++;
      p.button(28 + i % 2 * 278, 156 + Math.floor(i / 2) * 55, labels[i] + '    ' + n + ' / ' + rows.length,
        () => p.open('browse', { ...options, category: key, page: 0 }));
    });
    p.button(306, 321, 'All disciplines', () => p.open('browse', { ...options, category: '', page: 0 }));
    p.text(28, 376, 'Disciplines tried    ' + mastered + ' / 7    ·    One stamp in each earns a title.', 70);
    if (mastered === 7 && !who._annals?.honours?.includes('Walker of Seven Roads')) {
      p.button(28, 406, 'Claim Walker of Seven Roads', () => {
        if (categories.every(c => list(api, who).some(r => r.category === c && r.completions))) awardTitle(api, state, 'Walker of Seven Roads');
        p.open('categories', options);
      }, 450);
    }
    return p.done(() => p.open('filter', options));
  }
  if (view === 'shelf') {
    const [label, ids] = shelves[options.page];
    const p = panel(api, state, 'FIELD SERVICES', label, 'Registered player commands on this shard');
    ids.forEach((name, i) => {
      const cmd = api.commands.commands.get(name);
      if (!cmd || cmd.access !== 'Player' || (name === 'crew' && !enabled(state, name))) return;
      const y = 149 + i * 35;
      p.button(28, y, '[' + name, () => dispatchFromPage(api, state, name), 176);
      p.text(210, y, short((cmd.help || name).split('—').at(-1).trim(), 42), 70, 360);
    });
    p.done(() => p.open(), options.page < 2 ? () => p.open('shelf', { page: options.page + 1 }) : null,
      options.page ? () => p.open('shelf', { page: options.page - 1 }) : null);
    return;
  }
  const p = panel(api, state, 'WAYFINDER', 'Where to next?', all.filter(r => r.mine).length + ' active     /     ' +
    all.filter(r => r.completions).length + ' of ' + all.length + ' stamps     /     ' + (who.gameSystems?.tokens ?? 0) + ' tokens');
  const features = [
    ['below', 'The Bell Below', who._annals?.below?.run ? 'Resume your dive' : 'Dive into a sunken city'],
    ['wildsong', 'Wildsong', 'Track mythical animals'],
    ['crew', 'Lantern Crew', 'Rally allies or race'],
    ['hearth', 'Seven Kitchens', 'Serve a public feast'],
    ['oaths', 'Adventurer oaths', 'Take a challenge'],
    ['heirlooms', 'Heirlooms', 'Tour the galleries'],
  ].filter(([key]) => enabled(state, key) && api.commands.commands.has(key));
  features.forEach(([key, label, description], i) => {
    const x = 28 + i % 2 * 278, y = 142 + Math.floor(i / 2) * 52;
    p.button(x, y, label, () => dispatchFromPage(api, state, key));
    p.text(x + 34, y + 23, description, 70, 229);
  });
  p.action(0, 'Browse disciplines', () => p.open('categories'));
  p.action(1, 'Plan a session', () => p.open('filter'));
  if (hasRoutes) p.action(2, 'Stories   /   ' + routes.length, () => p.open('stories'));
  p.action(3, 'City and guild services', () => p.open('shelf', { page: 0 }));
  p.action(4, 'My active runs', () => p.open('browse', { scope: 2 }));
  p.action(5, 'Favourites', () => p.open('browse', { scope: 4 }));
  p.action(6, 'Open groups', () => p.open('browse', { scope: 3 }));
  p.action(7, 'Recently opened', () => p.open('browse', { scope: 5 }));
  p.button(28, 448, 'Sky Harbour / New journeys', () => p.open('harbour'));
  if (enabled(state, 'puzzles') && api.commands.commands.has('puzzles'))
    p.button(306, 448, 'Puzzle trails', () => dispatchFromPage(api, state, 'puzzles'));
  else p.text(306, 448, 'Search with [ventures + skill', 53, 265);
  p.send();
}

export default function register(api) {
  api.commands.register({ name: 'ventures', access: 'Player', help: '[ventures [search terms] — explore, plan and follow stories.',
    run: ({ state }, args = []) => atlas(api, state, args[0]?.toLowerCase() === 'harbour' ? 'harbour' : args.length ? 'browse' : 'home', { query: clean(args.join(' ')) }) });
  return () => api.commands.unregister('ventures');
}
