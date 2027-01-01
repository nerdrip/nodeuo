import { effectiveSkill } from '../combat-formulas.js';
import { resourceStack } from './living-markets.js';
import { action as act, beside, distance, link, screen, where } from './frontier-common.js';
import {
  bearing, clue, companion, condition, groundCheck, HERD, key, marketOffer, MINUTE,
  pass, PASS, RANGE, spacing, species, stations, trait, triangle,
} from './wildsong-field.js';

export const tabs = [
  link('Trail', 'trail'), link('Routes', 'routes'), link('Shelter', 'post'), link('Folio', 'folio'),
];
const minutes = (until, now) => Math.max(0, Math.ceil((until - now) / MINUTE));
const weather = page => Object.keys(page.forms).join(' / ');
const refresh = link('Check position', 'trail');

function routes(env, record, now) {
  const change = minutes((pass(now) + 1) * PASS, now);
  const known = id => record?.entries[id] ? HERD[id][0] : 'Uncharted';
  const lines = env.sites.map(({ town, x, y }, i) => {
    const name = known(species(i, now));
    return town + '   ' + x + ', ' + y + '    /    ' + name +
      (record?.visited[town] === pass(now) ? '  (done)' : '');
  });
  return screen('Wildsong    /    Migration routes',
    'Trammel    /    New tracks in ' + change + ' min    /    One outing per port per pass',
    [...lines, 'Start within ' + RANGE + ' steps of a marker on public ground.'],
    [link('Update routes', 'routes'), link('Field manual', 'help')]);
}

function post(env, actor, site, now) {
  const reason = groundCheck(env, actor, site);
  if (reason)
    return screen('Wildsong    /    Listening post', 'The nearest post is at ' + where(site), [
      reason, 'Fit a wind vane for five plain iron ingots.',
      'After two readings anyone can use it for the third.',
    ], [link('Check again', 'post')]);
  const station = stations(env.world, site.town);
  const vane = minutes(station?.vane ?? 0, now);
  const shelter = minutes(station?.shelter ?? 0, now);
  const iron = resourceStack(env.world, actor, 0);
  const quote = marketOffer(env.world, site.town);
  const duration = effectiveSkill(actor, 38) >= 50 ? 30 : 15;
  return screen('Wildsong    /    ' + site.town, 'Shared by everyone in this port', [
    'Wind vane   /   ' + (vane ? vane + ' min left' : 'Missing'),
    'A vane records the last sign after two field readings.',
    'Cost: 5 plain iron ingots. Lasts ' + duration + ' min (30 at Tinkering 50).',
    'Shelter   /   ' + (shelter ? shelter + ' min left' : 'No shelter'),
    'Set animals free to reduce spacing by three steps.',
    'The workshops need ' + quote.name + ' most. Stock: ' + quote.stock + ' / 100.',
    'After a survey, 5 wheat will guide a pack train here.',
    !iron && !vane ? 'Keep supplies in one stack at the top of your pack.' : '',
  ], [
    ...(!vane && iron ? [act('Fit vane   /   5 iron', 'fit', { town: site.town, stack: iron.serial })] : []),
    link('Refresh post', 'post'),
  ]);
}

function folio(env, actor, record, id) {
  const entries = record?.entries ?? {};
  const page = entries[id];
  if (!page) {
    return screen('Wildsong    /    The field folio',
      Object.keys(entries).length + ' of 8 species   /   ' +
        Object.values(entries).reduce((n, entry) => n + Object.keys(entry.forms).length, 0) + ' of 24 forms', [
        'Choose a tale to read or bind a tradeable book.',
        'Mark each species in daylight, after dark and in a storm.',
        'A quiet trail records a separate seal for each species.',
        'Earn titles at four and eight species.',
        'No ink? Begin a trail and return to the first station.',
      ],
      HERD.map(([name], n) => entries[n]
        ? link(name + '   /   ' + Object.keys(entries[n].forms).length + ' of 3', 'folio', { id: n })
        : link('Uncharted   /   ' + (n + 1), 'routes')));
  }
  const [name, hue, story] = HERD[id];
  const wood = resourceStack(env.world, actor, 1);
  const actions = [link('All species', 'folio')];
  if (wood && !page.bound) actions.push(act('Bind book   /   5 logs', 'bind', { id, stack: wood.serial }));
  const lines = [story];
  if (story.length > 55) {
    const split = story.lastIndexOf(' ', 55);
    lines.splice(0, 1, story.slice(0, split), story.slice(split + 1));
  }
  return { ...screen('Wildsong    /    ' + name, key(id), [
    ...lines, 'Sightings   /   ' + page.count + '    ' + weather(page),
    'Last seen   /   ' + page.town + '   /   ' + page.ending,
    page.quiet ? 'Sealed on a quiet trail.' : 'Quiet seal missing.',
    page.bound ? 'Survey bound. Find this animal again to print anew.' : 'For a signed field book, bring 5 plain logs in one stack.',
  ], actions), hue };
}

function identify(env, actor, run, signs) {
  const sniff = !run.quiet && companion(env.world, actor);
  const candidates = HERD.map(([name], id) => act(name, 'answer', { id }))
    .filter(option => !sniff || trait(option.id, 2) === trait(run.id, 2));
  return screen('Wildsong    /    Name the visitor',
    sniff ? 'Your pet rejected four scents.' : 'Use all three signs to choose a trail.',
    [...signs, 'A wrong guess costs the last trace.'],
    candidates.map(option => ({ ...option, detail: key(option.id) })));
}

function settle(env, actor, run) {
  const home = run.points[0];
  const quote = marketOffer(env.world, run.town);
  const stock = quote.stock;
  const near = beside(actor, home, 4);
  const wheat = resourceStack(env.world, actor, 4);
  const actions = [refresh, link('Discard trail', 'discard')];
  if (near) {
    actions.unshift(act('Release into shelter', 'release'));
    if (wheat && stock <= 88) actions.push(act('Lead train   /   5 wheat', 'train',
      { stack: wheat.serial, goods: quote.i }));
  }
  return screen('Wildsong    /    ' + HERD[run.id][0], run.town + '    /    ' + run.weather + ' form', [
    'Return within 4 steps of station I at ' + where(home) + '.',
    'Your position   /   ' + where(actor),
    'Choose where to guide the animal.',
    'Shelter helps everyone track here for at least 15 min.',
    'A pack train delivers 12 ' + quote.name + ' to local workshops.',
    stock > 88 ? 'The workshops are full.' : 'Keep 5 plain wheat together at the top of your pack.',
    near ? 'Choose one ending. Both give a folio entry.' : 'Return to your starting point to finish.',
  ], actions);
}

function trail(env, actor, record, site, now) {
  const run = record?.run;
  const reason = groundCheck(env, actor, site);
  const whereTo = site.town + '    /    ' + where(site) + '    /    Trammel';
  if (!run) {
    const done = record?.visited[site.town] === pass(now);
    const ready = !reason && !done;
    return screen('Wildsong    /    The missing chorus', whereTo, [
      'The city has lost its echo. Find what carried it away.',
      'Choose three listening stations by walking a triangle.',
      'Read the traces. Name the animal. Lead it home.',
      'Quiet trail   /   14 steps, no help, no mistakes.',
      'Conditions   /   ' + condition(env, actor, now) + '    /    Your position   ' + where(actor),
      reason || (done ? 'Try another port or wait for the next migration.'
        : 'You can record the first station here.'),
    ], [
      ...(ready ? [act('Start here', 'start', { town: site.town }), act('Quiet trail', 'start', { town: site.town, quiet: true })] : []),
      refresh, link('Field manual', 'help'),
    ]);
  }
  if (reason) return screen('Wildsong    /    Return to the trail', whereTo,
    [reason, 'Your readings are safe.'], [refresh, link('Discard trail', 'discard')]);
  if (run.solved) return settle(env, actor, run);
  const lore = !run.quiet && effectiveSkill(actor, 3) >= 50;
  const signs = run.points.map((_, i) => (i + 1) + '.   ' + clue(run, i, lore));
  if (signs.length === 3) return identify(env, actor, run, signs);
  const station = stations(env.world, site.town);
  const gap = spacing(actor, run, station, now);
  const problem = triangle(run, actor, gap);
  const actions = [act('Listen here', 'listen'), refresh];
  if (run.points.length === 2 && !run.quiet && !run.failed && station?.vane > now)
    actions.push(act('Use wind vane', 'vane'));
  actions.push(link('Discard trail', 'discard'), link('Field manual', 'help'));
  return screen('Wildsong    /    ' + (run.quiet ? 'Quiet trail' : 'Field notes'),
    run.town + '    /    ' + run.weather + '    /    ' + run.points.length + ' of 3 stations', [
      'Minimum gap   /   ' + gap + ' steps    /    You   ' + where(actor),
      'Stations   /   ' + run.points.map(where).join('    /    '),
      ...signs, problem || 'This is a good listening point.',
      bearing(run, site, gap),
      run.failed ? 'Spoilt trace   /   ' + where(run.failed) : '',
    ], actions);
}

export function wildsongPage(env, actor, request, now) {
  const record = actor._annals?.wildsong;
  const local = env.sites.reduce((best, site) => distance(actor, site) < distance(actor, best) ? site : best);
  if (request.section === 'routes') return routes(env, record, now);
  if (request.section === 'folio') return folio(env, actor, record, request.id);
  if (request.section === 'post') return post(env, actor, local, now);
  if (request.section === 'help') return screen('Wildsong    /    Field manual',
    'No supplies or skills needed for an ordinary survey.', [
      'Start on public ground within 72 steps of a port marker.',
      'Listen at three corners. Return to the first.',
      'Tracking 50 shortens the gap. Storms add two steps.',
      'Animal Lore 50 translates signs. A pet within 3 steps',
      'can sniff out the wrong diet when you name the animal.',
      'Quiet trail: no help. One mistake ends the run.',
      'One outing survives logout and the changing migration.',
      'Reopen with [wildsong. Check Routes to find a port.',
    ], [link('Return to trail', 'trail')]);
  if (request.section === 'discard') return screen('Wildsong    /    Discard readings?',
    'Only the current trail will be lost.', ['Your folio and shared shelter will remain.'],
    [link('Keep trail', 'trail'), act('Discard trail', 'discard')]);
  const target = env.sites.find(site => site.town === record?.run?.town) ?? local;
  return trail(env, actor, record, target, now);
}
