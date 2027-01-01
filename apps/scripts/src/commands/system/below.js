import { effectiveSkill } from '../../_rules.js';
import { awardTitle, dispatchFromPage, enabled, venturePage } from './_venture-page.js';

// The city is a story played at a table. Air, brass and wounds belong to
// this dive only. The hero's real training opens routes, never free skill XP.
const endings = {
  drift: ['A borrowed breath', 'A red scarf hauls you into the boat. Someone knew your name.',
    'Your lungs remember the way down. The city will wait.', null],
  silence: ['The silent bell', 'You cut the rope. A thousand clocks tick once, then stop.',
    'At low tide, children still hear the streets below.', 'Keeper of Silence'],
  exodus: ['The empty city', 'You lead the last living souls out through the blown glass.',
    'Every boat comes home. None of the bells do.', 'Last Ferryman'],
  dawn: ['A street at sunrise', 'The bell rises. The island takes its first breath in ages.',
    'A baker opens her shutters. You are late for breakfast.', 'Bringer of Morning'],
  tide: ['The city that swims', 'The ray lifts the city on her back. No one owns the tide.',
    'Each spring, a moving island trades stories for salt.', 'Friend of the Deep'],
  keeper: ['The thirteenth hour', 'Below the silent gear you take the old keeper’s hand.',
    'Both of you surface. For once the sea keeps its promise.', 'Keeper of Lost Hours'],
};
const tideNames = ['Glass tide', 'Black current', 'Singing rain'];
const sigils = ['Moon', 'Shell', 'Reed'];
const knots = ['Copper', 'Bone', 'Glass'];
const witnesses = [
  ['The mason says the bell was already still.', 'The baker saw a rope made of bone.', 'The pilot says the baker lies.'],
  ['The mason says the pilot lies.', 'The baker heard the bell.', 'The pilot saw a rope made of glass.'],
  ['The mason saw a rope made of copper.', 'The baker says the mason lies.', 'The pilot heard the bell.'],
];
const dayNumber = () => Math.floor(Date.now() / 86400000);
const lanterns = (world, day) => world._livingWorld?.below?.day === day ? world._livingWorld.below.count : 0;
const skill = (who, ...ids) => ids.some(id => effectiveSkill(who, id) >= 50);
const living = who => who.hp > 0 && !who.dead && !who.ghost;
const pieces = r => Number(!!r.ray) + Number(!!r.gear) + Number(!!r.name);
const colours = ['Tide', 'Forge', 'Echo'];
const hours = ['Calm', 'Undertow', 'Lightning'];

function start(who, kind, day, lights) {
  const hard = kind === 'abyss';
  return {
    room: 'square', kind, day, tide: day % 3, air: (hard ? 6 : 10) + (kind === 'diver' ? 3 : 0) - Number(day % 3 === 1)
      + Number(skill(who, 19, 13)) + Number(lights >= 3),
    brass: (kind === 'smith' ? 3 : 1) + Number(day % 3 === 0),
    rope: !hard, steps: 0, dial: 0, sequence: 0, presses: 0, keeper: 0, notes: [],
    // The puzzle and weather remain stable across midnight and restarts.
    lock: (day + 1) % 3, target: 4 + day % 4, oath: false,
  };
}

function finish(api, state, book, r, result) {
  const who = state.mobile;
  const [name, , , title] = endings[result];
  const points = title ? 100 * pieces(r) + 10 * r.air + 5 * r.brass + (r.kind === 'abyss' ? 120 : 0)
    + (result === 'keeper' ? 90 : 0) + (r.oath ? 60 : 0) : 0;
  book.last = { result, points, steps: r.steps, kind: r.kind, day: r.day };
  book.history = [book.last, ...(book.history ?? [])].slice(0, 6);
  book.best = Math.max(book.best ?? 0, points);
  book.run = null;
  if (!title) return;
  awardTitle(api, state, title);
  if (r.kind === 'abyss' && pieces(r) === 3) awardTitle(api, state, 'Abyss Walker');
  if (r.oath) awardTitle(api, state, 'Unbroken Oath');
  if (!book.found.includes(result)) book.found.push(result);
  if (book.found.length === 5) awardTitle(api, state, 'Witness of Five Tides');
  const day = dayNumber();
  if (book.litDay === day) return;
  book.litDay = day;
  const w = api.world;
  const count = Math.min(99999, lanterns(w, day) + 1);
  const registry = w._livingWorld ??= { version: 1, markets: {}, shipments: [], news: [] };
  registry.below = { day, count };
  w.mutationJournal?.markMetaDirty?.();
  state.sendSystemMessage(name + ' · Your lantern joins the harbour. Lights today: ' + count);
  if (count === 3) api.systems?.livingWorld?.publicEvent?.(who, 'Three lanterns light the Bell Below. New dives gain one breath until midnight UTC.');
}

function menu(api, state, page = 'play') {
  const who = state.mobile;
  if (!who || state._closed) return;
  if (!enabled(state, 'below')) return state.sendSystemMessage('The Bell Below is closed.');
  const book = who._annals?.below ?? { found: [] };
  const day = dayNumber();
  const lights = lanterns(api.world, day);
  const r = book.run;
  const panel = (section, title, caption) =>
    venturePage(api, state, 'below', 'THE BELL BELOW   /   ' + section, title, caption);
  function save(next = 'play') {
    (who._annals ??= {}).below = book;
    api.world.markEntityProperties?.(who, 'mobile');
    menu(api, state, next);
  }
  function change(fn) {
    return () => {
      if (!living(who)) return state.sendSystemMessage('Return alive. Your dive will wait.');
      if ((who._annals?.below && who._annals.below !== book) || book.run !== r) return menu(api, state);
      fn();
    };
  }
  function footer(p) {
    p.nav(0, r ? 'Resume' : 'Pier', () => menu(api, state));
    p.nav(1, 'Logbook', () => menu(api, state, 'log'));
    p.nav(2, 'Rules', () => menu(api, state, 'rules'));
    if (enabled(state, 'ventures')) p.nav(3, 'Ventures', () => dispatchFromPage(api, state, 'ventures'));
    p.send();
  }
  if (page === 'log' || page === 'end') {
    const last = book.last;
    const final = page === 'end' && last && endings[last.result];
    const p = panel(final ? 'RETURN' : 'LOGBOOK', final ? final[0] : 'What the sea remembers',
      'Endings ' + book.found.length + ' / 5     ·     Best ' + (book.best ?? 0) + '     ·     Harbour lights ' + lights);
    if (final) {
      p.line(0, final[1]); p.line(1, final[2]);
      p.line(3, last.kind + '    /    ' + last.steps + ' moves    /    ' + last.points + ' points', 70);
      if (final[3]) p.line(4, 'Title    /    ' + final[3], 53);
      p.action(0, 'Back to the pier', () => menu(api, state));
    } else {
      (book.history ?? []).slice(0, 5).forEach((item, i) => p.line(i,
        endings[item.result][0] + '   /   ' + item.kind + '   /   ' + item.points + ' pts'));
      if (!last) p.line(0, 'No dives yet. Choose a kit on the pier.');
      Object.keys(endings).slice(1).forEach((key, i) => {
        if (book.found.includes(key)) p.action(i, endings[key][0], () => {
          const [name, a, b, title] = endings[key];
          const v = panel('MEMORY', name, title);
          v.line(0, a); v.line(1, b); footer(v);
        });
      });
    }
    return footer(p);
  }
  if (page === 'rules') {
    const p = panel('PILOT BOOK', 'A dive in five minutes', 'No timer. Close the book and resume with [below.');
    p.line(0, 'Find two seals, then decide the fate of a drowned city.');
    p.line(1, 'Air pays for risky choices. Zero triggers a rescue or a loss.');
    p.line(2, 'One rope grants 3 air in an emergency. Brass buys shortcuts.');
    p.line(3, 'Your real skills at 50 open options. No items are consumed.');
    p.line(4, 'A new tide, lock and puzzle order arrive at midnight UTC.');
    p.line(5, 'Three different heroes returning safely give new dives +1 air.');
    p.action(0, 'Scoring and training', () => menu(api, state, 'score'));
    return footer(p);
  }
  if (page === 'score') {
    const p = panel('PILOT BOOK', 'How to beat your best', 'Only escapes with a title score points.');
    p.line(0, '100 per seal, 10 per breath and 5 per brass left over.');
    p.line(1, 'Abyss +120. Keeper +90. Refuse the rescue rope for +60.');
    p.line(2, 'Fishing or Cartography adds air. Animal Lore calms the ray.');
    p.line(3, 'Tinkering or Blacksmithy fits the brake. Healing saves air.');
    p.line(4, 'Spirit Speak or Musicianship can wake the keeper directly.');
    p.line(5, 'Glass gives brass. Black costs 1 air. Rain shields pulse 1.');
    return footer(p);
  }
  if (!r) {
    const p = panel('THE PIER', 'The thirteenth stroke', tideNames[day % 3] + '     ·     ' + lights + ' lights     ·     ' + book.found.length + ' of 5 endings');
    p.line(0, 'At midnight the harbour bell strikes thirteen times.', 53);
    p.line(1, 'On the last stroke, a street of lamps opens under your boat.');
    p.line(2, 'Someone down there is still putting out the milk.');
    p.line(4, 'Find two seals. Choose a kit for this story dive.');
    p.line(5, 'Your health, pack and gold stay safe. Close to pause.', 70);
    ['diver', 'smith', 'seer', 'abyss'].forEach((kind, i) => {
      const kit = start(who, kind, day, lights);
      p.action(i, ['Diver   /   ' + kit.air + ' air', 'Smith   /   ' + kit.brass + ' brass',
        'Seer   /   hears the dead', 'Abyss   /   no rope'][i], change(() => {
        if (day !== dayNumber()) return menu(api, state);
        book.run = start(who, kind, day, lanterns(api.world, day)); save();
      }));
    });
    if (book.last) p.action(4, 'Read last ending', () => menu(api, state, 'end'));
    return footer(p);
  }

  const status = 'Air ' + r.air + '     ·     Brass ' + r.brass + '     ·     Seals ' + pieces(r) + '/3     ·     ' +
    (r.rope ? 'Rope' : r.oath ? 'Oath' : 'No rope') + '     ·     ' + r.kind;
  let p;
  const visit = room => { r.room = room; save(); };
  const option = (i, label, fn, cost = 0, requires = null) => {
    if (requires && !requires()) return;
    p.action(i, label, change(() => {
      if (requires && !requires()) return menu(api, state);
      r.steps++;
      r.air -= cost;
      if (r.air <= 0 && r.rope) {
        r.air += 3; r.rope = false;
        state.sendSystemMessage('Your rope snaps. The boatman sends down three breaths.');
      }
      if (r.air <= 0) return end('drift');
      fn();
    }));
  };
  function end(key) {
    finish(api, state, book, r, key);
    save('end');
  }
  const note = (text, back = 'square') => {
    r.notes = [text, ...r.notes].slice(0, 5); visit(back);
  };
  if (page === 'leave') {
    p = panel('RETREAT', 'Signal the boatman?', status);
    p.line(0, 'Retreat ends only this dive. Your discoveries are safe.');
    p.action(0, 'Keep exploring', () => menu(api, state));
    option(1, 'Retreat for zero points', () => end('drift'));
    return footer(p);
  }
  if (page === 'charts') {
    p = panel('CHARTS', 'A map in salt', tideNames[r.tide] + '    /    ' + status);
    p.line(0, [r.ray ? 'Ray rescued' : 'Reef open', r.gear ? 'Brake set' : 'Forge open', r.name ? 'Name found' : 'Inn open'].join('    /    '), 53);
    r.notes.forEach((s, i) => p.line(i + 1, s));
    return footer(p);
  }
  switch (r.room) {
    case 'square': {
      p = panel('THE CITY', 'Market of drowned clocks', status);
      p.line(0, r.notes[0] ?? 'A bronze child hands you a map. Its ink runs uphill.', 53);
      p.line(1, r.ray ? 'The ray circles above you.' : 'The reef holds a netted ray. Learn its signs.');
      p.line(2, r.gear ? 'The forge has fallen silent.' : 'Set the brake in the forge before the gears burst.');
      p.line(3, r.name ? 'The innkeeper knows your face.' : 'At the inn, three witnesses remember a missing name.');
      p.line(4, pieces(r) >= 2 ? 'The tower door is open. The tide is listening.' : 'The tower door needs two seals.', 70);
      p.line(5, tideNames[r.tide] + '    /    Move ' + r.steps);
      if (!r.ray) option(0, 'Follow the ray', () => visit('reef'));
      if (!r.gear) option(1, 'Enter the forge', () => visit('forge'));
      if (!r.name) option(2, 'Question the witnesses', () => visit('inn'));
      if (pieces(r) >= 2) option(3, 'Climb the tower', () => visit('tower'));
      if (!r.rescued) {
        const cost = skill(who, 18) ? 1 : 2;
        option(4, 'Rescue a smith   /   -' + cost + ' air', () => {
          r.rescued = true; r.brass += 2; note('The smith gives you two brass keys and a warning.');
        }, cost, () => cost === (skill(who, 18) ? 1 : 2));
      }
      if (!r.bought && r.brass) option(5, 'Buy 3 air   /   -1 brass', () => {
        r.bought = true; r.brass--; r.air += 3; note('The last air merchant closes up shop.');
      });
      if (r.rope && !r.steps) option(6, 'Swear off rescue   /   +60', () => {
        r.rope = false; r.oath = true; note('You cut the line. There is no second chance.');
      });
      break;
    }
    case 'reef': {
      p = panel('THE REEF', 'A sky with fins', status);
      const order = [0, 1, 2].map(n => sigils[(r.lock + n) % 3]);
      const free = () => { r.ray = true; note('The freed ray sings. Her shadow covers the square.'); };
      p.line(0, 'A net of moving stars cuts into a giant ray.', 53);
      p.line(1, 'The stones read    ' + order.join('  >  '));
      p.line(2, 'Reverse them. Each costs 1 air. Errors cost 2 and reset.');
      p.line(3, 'Knots undone    ' + r.sequence + ' / 3');
      p.line(4, r.notes[0] ?? 'She waits.');
      sigils.forEach((s, i) => {
        const correct = s === order[2 - r.sequence];
        option(i, s, () => {
          if (!correct) { r.sequence = 0; return note('The net closes again.', 'reef'); }
          if (++r.sequence === 3) return free();
          note('A knot opens.', 'reef');
        }, correct ? 1 : 2);
      });
      option(3, 'Calm the ray   /   -1 air', free, 1, () => skill(who, 3, 36));
      if (r.brass >= 2) option(4, 'Cut the net   /   -2 brass', () => { r.brass -= 2; free(); });
      break;
    }
    case 'forge': {
      p = panel('THE FORGE', 'Teeth of the sea', status);
      p.line(0, 'Pressure    ' + r.dial + ' / ' + r.target + '    ·    ' + r.presses + ' pulls used', 53);
      p.line(1, 'Land exactly on the target within three pulls.');
      p.line(2, 'A miss vents the furnace, resets it and costs 2 air.');
      p.line(3, r.notes[0] ?? 'The smith has left a pair of bronze levers.');
      const set = () => { r.gear = true; note('The great brake holds. A tooth drops into your hand.'); };
      [2, 3, -1].forEach((delta, i) => {
        if (r.dial + delta < 0) return;
        const miss = r.dial + delta !== r.target && (r.presses === 2 || r.dial + delta > r.target);
        option(i, ['Pull   +2', 'Crank   +3', 'Bleed   -1'][i], () => {
          r.dial += delta; r.presses++;
          if (r.dial === r.target) return set();
          if (miss) { r.dial = r.presses = 0; return note('A jet of steam scalds the ceiling.', 'forge'); }
          visit('forge');
        }, miss ? 2 : 0);
      });
      option(3, 'Fit the brake by hand', set, 0, () => skill(who, 8, 38));
      if (r.brass) option(4, 'Jam the gears   /   -1 brass', () => { r.brass--; set(); });
      break;
    }
    case 'inn': {
      p = panel('THE INN', 'The nameless apprentice', status);
      const truth = r.lock;
      p.line(0, 'A single true witness names the rope. Pick its material.', 53);
      // The speaker indicated by the dates is the only one with a rope.
      p.line(1, 'The day book says only the ' + ['baker', 'pilot', 'mason'][truth] + ' was there.');
      witnesses[truth].forEach((s, i) => p.line(i + 2, s));
      p.line(5, 'An answer costs 1 air. A false accusation costs 2.', 70);
      const found = () => { r.name = true; note('The keeper’s name is Mara. The inn sets one more place.'); };
      knots.forEach((s, i) => {
        const correct = i === (truth + 1) % 3;
        option(i, s, () => correct ? found() : note('A witness locks you out. Try again.'), correct ? 1 : 2);
      });
      option(3, 'Ask the dead directly', found, 0, () => r.kind === 'seer' || skill(who, 33, 30));
      break;
    }
    case 'tower': {
      p = panel('THE BELL', 'A choice at high water', status);
      p.line(0, 'The chain is wound around the wrist of a sleeping woman.', 53);
      p.line(1, 'Settle for silence, or choose what to carry home.');
      p.line(2, 'Ray and brake can lift the island. A name saves the crew.');
      p.line(3, 'With a ray and a name, the island can swim.');
      p.line(4, 'All three seals open a passage to the keeper.', 70);
      option(0, 'Cut the rope', () => end('silence'));
      if (r.name) option(1, 'Evacuate the inn', () => end('exodus'));
      if (r.gear && r.ray) option(2, 'Raise the island', () => end('dawn'));
      if (r.ray && r.name) option(3, 'Give the city to the ray', () => end('tide'));
      if (pieces(r) === 3) option(4, 'Enter the last hour', () => visit('keeper'));
      break;
    }
    case 'keeper': {
      p = panel('THE BELL', 'The last hour', status);
      const hazard = (r.keeper + r.tide) % 3;
      p.line(0, 'Pulse ' + (r.keeper + 1) + ' / 3    ·    ' + hours[hazard], 53);
      p.line(1, 'Meet calm with a voice, undertow with a fin, lightning');
      p.line(2, 'with the brake. Break the rhythm and lose 3 air.');
      p.line(3, r.tide === 2 && !r.keeper ? 'Rain makes this answer free. Brass shields one pulse.'
        : 'Each right answer costs 1 air. Brass shields one pulse.');
      p.line(4, r.notes[0], 70);
      const advance = () => {
        if (++r.keeper === 3) return end('keeper');
        note('The chain loosens around Mara’s wrist.', 'keeper');
      };
      ['Ride the ray', 'Set the brake', 'Call Mara'].forEach((label, i) => {
        const match = (i + 1) % 3 === hazard;
        option(i, colours[i] + '   /   ' + label, () => match ? advance() : note('The chain tightens.', 'keeper'),
          match ? Number(r.tide !== 2 || r.keeper !== 0) : 3);
      });
      if (r.brass) option(3, 'Shield   /   -1 brass', () => { r.brass--; advance(); });
      break;
    }
    default: return visit('square');
  }
  if (r.room !== 'square') option(7, 'Return to the square', () => visit('square'));
  p.nav(0, 'Chart', () => menu(api, state, 'charts'));
  p.nav(1, 'Logbook', () => menu(api, state, 'log'));
  p.nav(2, 'Rules', () => menu(api, state, 'rules'));
  p.nav(3, 'Retreat', () => menu(api, state, 'leave'));
  p.send();
}

export default function register(api) {
  api.commands.register({ name: 'below', access: 'Player', help: '[below — dive into the sunken city or resume a saved dive.',
    run: ({ state }) => menu(api, state) });
  return () => api.commands.unregister('below');
}
