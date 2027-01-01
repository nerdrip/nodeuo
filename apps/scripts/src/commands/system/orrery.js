import { compass, enter, neighbour, pos } from './_night-game.js';

const ports = ['The Library', 'Rose Lighthouse', 'Gale Mill', 'The Post', 'Sky Harbour',
  'The Shipyard', 'Cloud Shrine', 'Ice Lighthouse', 'The Observatory'];
const winds = ['N', 'E', 'S', 'W'];
const wind = (r, delay = 0) => (r.seed + r.turns + delay + r.trim) % 4;
const storm = (r, delay = 0) => [0,2,8,6][(Math.floor(r.seed / 4) + r.turns + delay) % 4];
const visited = (r, i) => r.log.includes(i);
const price = (r, d) => 1 + [0,1,2,1][(d + 4 - wind(r)) % 4];
const docks = ['A1', 'B1', 'C1', 'A2', 'B2', 'C2', 'A3', 'B3', 'C3'];
const count = r => Number(visited(r, 1)) + Number(visited(r, 7));
const objective = r => r.mode === 1 ? r.delivered : r.mode === 2 ? r.log.length === 9 : true;
function choices(r) {
  const options = [];
  const sail = (d, glide) => {
    const mid = neighbour(r.at, d, 3);
    if (mid < 0) return;
    const dest = glide ? neighbour(mid, d, 3) : mid;
    const cost = glide ? 2 : price(r,d);
    if (dest < 0 || r.gas < cost) return;
    options.push([(glide ? 'Leap ' : '') + compass[d] + ' ' + docks[dest] + ' / ' + cost +
      (storm(r) === dest ? ' storm' : ''), { dest, cost, glide }]);
  };
  if (r.at === 4 && count(r) === 2 && objective(r)) options.push(['Dock and finish', 'land']);
  if (r.at === 3 && !r.mail && !r.delivered) options.push(['Collect the post', 'mail']);
  if (r.at === 0 && !r.rider && !r.rescued) options.push(['Take the librarian', 'ride']);
  if (r.at === 6 && !r.blessed) options.push(['Bless the hull', 'bless']);
  if (r.at === 5 && r.gas > 0 && !r.repaired && r.hp < 3) options.push(['Patch hull for 1 gas', 'repair']);
  if (r.at === 2 && r.mill) options.push(['Fill tanks / +5 gas', 'fill']);
  if (r.at === 8 && !r.sky) options.push(['Read the telescope', 'sky']);
  for (let d = 0; d < 4; d++) sail(d, false);
  if (r.leap) for (let d = 0; d < 4; d++) sail(d, true);
  if (r.pump) options.push(['Burn ballast / +3 gas', 'pump']);
  if (r.tacks) options.push(['Turn wind clockwise', 'turn']);
  if (r.gas > 0) options.push(['Wait one turn / 1 gas', 'wait']);
  return options;
}
function move(r, code) {
  if (code === 'land') return [true, r.rescued ? 'The last reader' : r.delivered ? 'A letter from dawn' : 'Two stars alight'];
  if (code === 'mail') {
    r.mail = true; r.deadline = r.turns + 5;
    r.note = 'Post due at C3 in five flights. Waiting counts.';
  } else if (code === 'ride') {
    r.rider = true; r.note = 'A librarian awaits safe passage to the harbour.';
  } else if (code === 'repair') {
    r.gas--; r.repaired = true; r.hp = 3; r.note = 'Full repairs. The shipyard has no more spare parts.';
  } else if (code === 'fill') {
    r.gas += 5; r.mill = false; r.note = 'The windmill falls still. Five gas recovered.';
  } else if (code === 'sky') {
    r.sky = true; r.leap++; r.note = 'The telescope reveals a second slipstream.';
  } else if (code === 'bless') {
    r.blessed = r.ward = true; r.note = 'A cloud ward absorbs the next lightning strike.';
  } else if (code === 'pump') {
    r.pump = false; r.gas += 3; r.note = 'Emergency ballast spent.';
  } else if (code === 'turn') {
    r.tacks--; r.trim++; r.note = 'The wind shifts, but the storm holds its course.';
  } else if (code === 'wait') {
    r.turns++; r.gas--; r.note = 'A turn passes at anchor.';
  } else {
    const { dest, cost, glide } = code;
    const hit = storm(r) === dest;
    r.at = dest; r.turns++; r.gas -= cost;
    if (glide) r.leap--;
    r.note = visited(r,dest) ? 'You return to a familiar island.' : 'A new island enters the chart.';
    if (!visited(r,dest)) r.log.push(dest);
    if (hit) {
      if (r.ward) { r.ward = false; r.note = 'The ward shatters in a flash of blue.'; }
      else { r.hp--; r.note = 'Lightning tears a plank from the hull.'; }
    }
    if (r.hp <= 0) return [false, 'Thunder takes the ship'];
    if (dest === 4 && r.rider) {
      r.rider = false; r.rescued = true; r.note = 'The librarian steps ashore with the last book.';
    }
    if (dest === 8 && r.mail) {
      r.mail = false; r.delivered = true; r.onTime = r.turns <= r.deadline;
      r.note = r.onTime ? 'The letter arrives before dawn.' : 'Late, but the message still brings hope.';
    }
  }
  if (!r.gas && !r.pump && !(r.at === 2 && r.mill) && !(r.at === 4 && count(r) === 2 && objective(r))) {
    return [false, 'Adrift'];
  }
}
export const orrery = {
  key: 'orrery', title: 'The wind between islands', premise: 'Light B1 and B3, then dock at B2. Fly by the compass.',
  modes: [
    ['Free captain', '18 gas. Visit both lights and fly home.'],
    ['Dawn courier', 'Deliver a letter from A2 to C3 as well. 15 gas.'],
    ['Star cartographer', 'Visit all nine ports. Only 12 gas and two hull.'],
  ],
  manual: [
    ['Columns A to C run west to east. Rows 1 to 3 run south.',
      'A1 Reader         B1 Light          C1 Mill',
      'A2 Post            B2 Home         C2 Repairs',
      'A3 Ward           B3 Light          C3 Telescope',
      'Tail wind costs 1, crosswind 2, headwind 3.',
      'Go north, south twice, then north for a short circuit.'],
    ['A leap skips one island for 2 gas, without landing.',
      'A storm at the destination costs one hull.',
      'Fly or wait to advance both weather tracks.',
      'Turn the wind twice for free. Ballast grants 3 gas.',
      'C1 supplies 5 gas. A3 wards one storm. C2 repairs.',
      'C3 gives a leap. Each service works once.'],
    ['Board the reader at A1 and ferry her home for 80.',
      'Pick up the mail at A2. Take it to C3 in five turns.',
      'On-time post earns 100, a late letter earns 40.',
      'Each new island earns 30. A harder route adds 90.',
      'Save gas and hull for 5 and 20 per unit.',
      'Use Dock and finish when all objectives are met.'],
  ],
  medals: [
    ['Pilot of Two Suns', () => true, 'Land after lighting both beacons'],
    ['Dawn Postmaster', r => r.onTime, 'Mail within five turns'],
    ['Nine Horizons', r => r.log.length === 9, 'Reach every island'],
    ['Cloud Librarian', r => r.rescued && r.hp === 3, 'Return a reader safely at full hull'],
  ],
  start: (mode, seed) => ({ mode, seed, at: 4, turns: 0, gas: [18,15,12][mode], hp: mode === 2 ? 2 : 3,
    log: [4], mill: true, pump: true, tacks: 2, trim: 0, leap: 1, note: 'Find the beacons north and south of home.' }),
  describe(r) {
    const cargo = r.mail ? 'Post to C3 / ' + Math.max(0,r.deadline - r.turns) + ' turns' : r.delivered ? 'Mail delivered' : 'Post at A2';
    return { heading: pos(r.at, 3) + '   /   ' + ports[r.at],
      caption: 'Gas ' + r.gas + '   /   Hull ' + r.hp + '   /   Turns ' + r.turns + '   /   Lights ' + count(r) + ' of 2',
      lines: [
        'Wind ' + compass[wind(r)] + '   /   Storm ' + docks[storm(r)] + '   /   Next ' + winds[wind(r,1)] + ' and ' + docks[storm(r,1)],
        'B1 ' + (visited(r,1) ? 'lit' : 'dark') + '     B3 ' + (visited(r,7) ? 'lit' : 'dark') + '     Home B2     Islands ' + r.log.length + '/9',
        'Chart   ' + docks.map((s,i) => visited(r,i) ? s : '--').join('   '),
        cargo + '   /   ' + (r.rider ? 'Reader to B2' : r.rescued ? 'Reader safe' : 'Reader at A1'),
        'Leaps ' + r.leap + '    Wind shifts ' + r.tacks + '    Ward ' + (r.ward ? 'ready' : 'none'),
        r.note,
      ], choices: choices(r) };
  },
  move,
  score: r => r.log.length * 30 + r.mode * 90 + r.gas * 5 + r.hp * 20 +
    (r.delivered ? r.onTime ? 100 : 40 : 0) + (r.rescued ? 80 : 0),
};
export default api => enter(api, orrery);
