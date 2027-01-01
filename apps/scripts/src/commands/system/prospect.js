import { findInPack } from '../../_inventory.js';
import { effectiveSkill } from '../../_rules.js';
import { bearing, district, keep, minute, near, point, position, registerTrail, sites } from './_district-trails.js';

const treasures = [4, 12, 20];
const fossils = [
  ['Glass Nautilus', 'A transparent shell, still full of starlight.'],
  ['Ink Trilobite', 'It folded itself into a question mark.'],
  ['Bell Coral', 'Its tiny towers ring whenever the tide turns.'],
  ['Cloud Fern', 'On a clear day its imprint turns blue.'],
  ['Salt Beetle', 'A cargo of salt lies under its wings.'],
  ['Lantern Lily', 'A glowing root points to the next spring.'],
  ['Compass Eel', 'Every spine aligns with magnetic north.'],
  ['Copper Gull', 'The last feather is heavier than an anchor.'],
];
const shifts = now => Math.floor(now / (30 * minute));
const square = i => String.fromCharCode(65 + i % 5) + (1 + Math.floor(i / 5));
const directions = (at) => [
  [at >= 5, at - 5, 'North'], [at % 5 < 4, at + 1, 'East'],
  [at < 20, at + 5, 'South'], [at % 5 !== 0, at - 1, 'West'],
].filter(d => d[0]);
const warning = (run, i) => directions(i).filter(([, j]) => run.gas.includes(j)).length;

// Preserve a complete survey route even in the one-hit challenge. Enumerate
// monotone lanes via the three pockets and scatter vents only off those lanes.
export function mineLayout(seed) {
  const safe = new Set([0]);
  let step = seed % 233;
  function lane(from, to) {
    let i = from;
    while (i !== to) {
      step = (step * 73 + 19) % 233;
      const dx = to % 5 - i % 5;
      const dy = Math.floor(to / 5) - Math.floor(i / 5);
      i += !dy || (dx && step % 2) ? Math.sign(dx) : Math.sign(dy) * 5;
      safe.add(i);
    }
  }
  lane(0, 4); lane(4, 12); lane(12, 20); lane(20, 24);
  return Array.from({ length: 25 }, (_, i) => i).filter(i => !safe.has(i))
    .sort((a, b) => ((a + 9) * (step + 1) % 233) - ((b + 9) * (step + 1) % 233)).slice(0, 5);
}

const glyph = (run, i) => {
  if (run.at === i) return '@';
  if (run.gas.includes(i) && (run.seen.includes(i) || run.tested.includes(i))) return 'X';
  if (run.seen.includes(i)) return String(warning(run, i));
  if (treasures.includes(i)) return '*';
  if (i === 24) return '>';
  return run.tested.includes(i) ? '+' : '?';
};
const count = run => treasures.filter(i => run.seen.includes(i)).length;
const hasTool = (api, actor) => !!findInPack(api, actor, item =>
  item.pickaxeBonus || item.script === 'pickaxe' || item.tagId === 'pickaxe');
const hasOre = (api, actor) => !!findInPack(api, actor, item =>
  item.itemId === 0x19b7 && item.amount >= 1 && !item.questItem && !item.questId && !item.isQuestItem && !item.script);

function survey({ api, book, actor, now, screen, opt, page, open, doWork, save, honour }) {
  const s = district(actor);
  const run = book.run;
  const back = () => open();
  if (screen === 'rules') {
    const p = page('FIELD MANUAL', 'The whispering fault', 'Survey model   /   no items or gold spent');
    p.line(0, 'Stay within four steps of your surface marker.', 53);
    p.line(1, '@ You    * Fossil    > Lift at E5    X Gas    + Safe');
    p.line(2, 'Digits count gas vents directly N, S, E or W.');
    p.line(3, 'Walk over two stars, then take the lift at E5.');
    p.line(4, 'Each move uses one lamp. Gas breaks a brace.');
    p.line(5, 'With no brace a gas strike closes the survey.');
    p.action(0, 'Tools and scoring', () => open('tools'));
    return p.done(back);
  }
  if (screen === 'tools') {
    const p = page('FIELD MANUAL', 'The assay bench', 'Last move may reach E5 exactly.');
    p.line(0, 'In a standard survey Mining 50 adds a probe.', 53);
    p.line(1, 'Carry a pickaxe at the start for another brace.');
    p.line(2, 'Compare ore from [mine for a free extra reading.');
    p.line(3, 'A full survey earns stone dust for trade convoys.');
    p.line(4, '50 per pocket, 5 per lamp, 40 for clean air.');
    p.line(5, 'Blackout adds 100 and needs all three pockets.');
    return p.done(() => open('rules'));
  }
  if (screen === 'museum') {
    const p = page('COLLECTION', 'A sea inside a hill', 'Recovered fossils   /   ' + Object.keys(book.fossils ?? {}).length + ' of 8');
    p.line(0, 'New seams appear every half hour, on the hour and half.', 53);
    p.line(1, 'The same shift gives a different fossil in each district.');
    p.line(2, 'Open an identified specimen to inspect its field notes.');
    fossils.forEach(([name], i) => {
      if (book.fossils?.[i]) p.action(i, name, () => open('specimen', { i }));
      else p.text(28 + i % 2 * 278, 302 + Math.floor(i / 2) * 35, 'Unknown    ' + (i + 1), 70, 258);
    });
    return p.done(back);
  }
  if (screen === 'specimen') {
    const record = book.fossils[opt.i];
    const p = page('SPECIMEN', fossils[opt.i][0], 'Recovered ' + record.found + ' times    /    Best ' + record.best);
    p.line(0, fossils[opt.i][1], 53);
    p.line(1, 'First found in ' + record.town + ' on ' + new Date(record.first).toISOString().slice(0, 10));
    p.line(2, record.full ? 'Complete specimen preserved.' : 'Find all three pockets for a complete cast.');
    p.line(3, record.hard ? 'Blackout seal earned.' : 'Recover again in Blackout for a seal.');
    return p.done(() => open('museum'));
  }
  if (screen === 'veins') {
    const p = page('SHIFT BOARD', 'Rumours from the shafts', 'Shift ends in ' + (30 - Math.floor(now / minute) % 30) + ' min');
    p.line(0, 'Your collection shows the places to look for missing casts.', 53);
    sites.forEach((site, i) => {
      const row = book.fossils?.[(shifts(now) + i) % fossils.length];
      p.text(28, 189 + i * 30, site.town + '    /    ' + position(site) + '    /    ' +
        (!row ? 'New fossil' : row.full ? 'Complete' : 'Missing a cast'), row?.full ? 70 : 1153);
    });
    return p.done(back);
  }
  if (!run) {
    const p = page('SURFACE', 'The whispering fault', (s?.town ?? 'Outside the survey area') + '    /    Best score ' +
      (book.best ?? 0) + '    /    Stone dust ' + (book.dust ?? 0));
    const trained = effectiveSkill(actor, 46) >= 50;
    const tool = hasTool(api, actor);
    p.line(0, 'Explore a five by five model of the local bedrock.', 53);
    p.line(1, 'Recover two of three pockets and reach the lift.');
    p.line(2, 'Standard   /   26 lamps, ' + (2 + Number(trained)) + ' probes, ' + (1 + Number(tool)) + ' braces.');
    p.line(3, 'Blackout   /   18 lamps, all pockets, no tools.');
    p.line(4, 'One recovery per district and half-hour shift.');
    const start = hard => doWork(at => {
      if (!s || district(actor) !== s) return 'Choose a local survey near a plaza.';
      const stamp = shifts(at);
      if (book.shifts?.[s.town] === stamp) return 'This seam is resting until the next shift.';
      const seed = stamp + sites.indexOf(s);
      book.run = { town: s.town, base: point(actor), hard, fossil: seed % fossils.length, gas: mineLayout(seed),
        seen: [0], tested: [], at: 0, lamps: hard ? 18 : 26, hits: 0, probes: hard ? 0 : 2 + Number(effectiveSkill(actor, 46) >= 50),
        braces: hard ? 0 : 1 + Number(hasTool(api, actor)) };
      save();
    });
    if (s && book.shifts?.[s.town] !== shifts(now)) {
      p.action(0, 'Open survey', start(false));
      p.action(1, 'Blackout survey', start(true));
    } else p.line(5, s ? 'Seam resting. Try another district.' : 'Visit a plaza. See Districts for coordinates.', 70);
    p.action(2, 'Collection', () => open('museum'));
    p.action(3, 'Shift board', () => open('veins'));
    return p.done();
  }
  const work = (fn, next) => doWork(at => {
    if (!near(actor, run.base, 4)) return 'Return to your surface marker at ' + position(run.base) + '.';
    return fn(at);
  }, next);
  if (screen === 'retire') {
    const p = page('WITHDRAW', 'Leave the shaft?', 'A fresh survey is still possible this shift.');
    p.line(0, 'Leaving loses the current finds. Previous casts are safe.');
    p.action(0, 'Leave without finds', doWork(() => { delete book.run; save(); }));
    return p.done(back);
  }
  if (!near(actor, run.base, 4)) {
    const p = page('MARKER', 'Return to ' + run.town, 'Your survey waits at the chalk mark.');
    p.line(0, bearing(actor, run.base), 53);
    p.line(1, 'Stay within four steps and eight levels of the marker.');
    p.action(0, 'Leave survey', () => open('retire'));
    return p.done();
  }
  if (screen === 'probe') {
    const p = page('SOUNDING', 'Test a neighbouring tile', run.probes + ' probes left');
    p.line(0, 'Soundings reveal gas without spending a lamp.', 53);
    p.line(1, 'Known vents and pockets do not need a probe.');
    let n = 0;
    for (const [,i,dir] of directions(run.at)) if (run.probes && glyph(run, i) === '?') {
      p.action(n++, dir + '   ' + square(i), work(() => {
        run.probes--;
        run.tested.push(i);
        save();
        return square(i) + (run.gas.includes(i) ? ' is a gas vent.' : ' is safe.');
      }));
    }
    if (!n) p.line(2, 'No unknown adjacent tiles.');
    return p.done(back);
  }
  const p = page('SHAFT', (run.hard ? 'Blackout' : 'Survey') + '   /   ' + run.town,
    'Lamps ' + run.lamps + '    Braces ' + run.braces + '    Probes ' + run.probes + '    Pockets ' + count(run) + ' / 3');
  p.text(28, 141, '     A       B       C       D       E', 53, 225);
  for (let y = 0; y < 5; y++) {
    p.text(28, 165 + 24 * y, String(y + 1), 53, 20);
    for (let x = 0; x < 5; x++) {
      const v = glyph(run, y * 5 + x);
      p.text(52 + 39 * x, 165 + 24 * y, v, v === 'X' ? 33 : v === '@' ? 70 : v === '*' ? 53 : 1153, 32);
    }
  }
  p.text(265, 150, 'Standing at ' + square(run.at) + '    /    Lift E5', 53);
  p.text(265, 176, 'Gas next to you   ' + warning(run, run.at));
  p.text(265, 202, 'Numbers count N, E, S, W vents.');
  p.text(265, 228, '@ You   * Find   X Gas   + Safe');
  p.text(265, 254, 'Lift needs ' + (run.hard ? 'all three finds.' : 'at least two finds.'), 70);
  const ready = () => run.at === 24 && count(run) >= (run.hard ? 3 : 2);
  if (run.lamps > 0) directions(run.at).forEach(([,i,name], n) => {
    p.action(n, name + '   /   ' + square(i), work(() => {
      run.at = i;
      run.lamps--;
      if (!run.seen.includes(i)) run.seen.push(i);
      if (run.gas.includes(i)) { run.hits++; run.braces--; }
      const lost = run.braces < 0 || (!run.lamps && !ready());
      if (lost) {
        keep(book, run.town + '   /   ' + (run.braces < 0 ? 'Gas breach' : 'Lamp expired') + ' at ' + square(i));
        delete book.run;
      }
      save();
      return lost ? 'Survey ended. You can try again.' : run.gas.includes(i) ? 'Gas! A brace snapped.' : '';
    }));
  });
  if (run.probes) p.action(4, 'Probe a tile', () => open('probe'));
  if (!run.hard && !run.assayed && hasOre(api, actor)) p.action(5, 'Compare carried ore', work(() => {
    if (!hasOre(api, actor)) return 'Carry ore to compare it.';
    run.assayed = true;
    run.probes++;
    save();
    return 'Ore matched. One additional probe.';
  }));
  p.action(6, 'Leave survey', () => open('retire'));
  if (ready()) p.action(7, 'Take lift', work(at => {
    const score = 50 * count(run) + 5 * run.lamps + (run.hard ? 100 : 0) + (run.hits ? 0 : 40);
    const full = count(run) === 3;
    (book.shifts ??= {})[run.town] = shifts(at);
    const row = (book.fossils ??= {})[run.fossil] ??= { town: run.town, first: at, found: 0, best: 0 };
    row.found++;
    row.best = Math.max(row.best, score);
    row.full ||= full;
    row.hard ||= run.hard;
    book.completed++;
    book.best = Math.max(score, book.best ?? 0);
    if (full) book.dust = Math.min(9, (book.dust ?? 0) + 1);
    keep(book, run.town + '   /   ' + fossils[run.fossil][0] + '   /   ' + score);
    delete book.run;
    save();
    if (full) honour('Fault Reader');
    if (!run.hits && run.hard) honour('Miner of Midnight');
    if (Object.values(book.fossils).filter(f => f.full).length === fossils.length) honour('Keeper of the Stone Sea');
    return fossils[run.fossil][0] + ' recovered. Survey score ' + score + '.';
  }));
  p.done();
}

export default function register(api) {
  return registerTrail(api, 'prospect', 'Survey a fault and unearth the fossils of a lost sea.', survey);
}
