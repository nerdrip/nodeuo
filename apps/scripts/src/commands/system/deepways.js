import { compass, enter, neighbour, pos } from './_night-game.js';

// Shuffle the rooms once. Restoring a character must not reroll the floor.
const kinds = ['key','shrine','cache','grate','trap','trap','mirror','door','well','idol','idol','torch','torch','tomb'];
const symbols = { gate: 'G', exit: 'X', key: 'K', shrine: 'S', cache: 'C', grate: '#', trap: '!', mirror: 'M',
  door: 'D', well: 'W', idol: 'I', torch: 'T', tomb: 'B', floor: '.' };
function start(mode, seed) {
  let n = 1 + seed % 2147483646;
  const tiles = [...kinds];
  for (let i = tiles.length - 1; i; i--) {
    n = n * 16807 % 2147483647;
    const j = n % (i + 1);
    [tiles[i], tiles[j]] = [tiles[j], tiles[i]];
  }
  tiles.unshift('gate'); tiles.push('exit');
  const r = { mode, seed, tiles, at: 0, oil: [22,18,16][mode], hp: mode === 2 ? 3 : 4, turns: 0, seen: [0,15],
    walk: [0], relics: 0, arrows: 2, dust: 2, gold: 0, picks: 1, note: 'Find the key. D4 is your way out.' };
  reveal(r);
  return r;
}
const range = (i,j) => Math.abs(i%4-j%4) + Math.abs((i>>2)-(j>>2));
function reveal(r, distance = 1) {
  for (let i = 0; i < 16; i++) if (range(i,r.at) <= distance && !r.seen.includes(i)) r.seen.push(i);
}
const enough = r => r.key && (r.mode !== 1 || r.relics >= 2);
const destination = r => r.at === 15 && enough(r);
const ghost = r => (r.turns + r.seed) % (r.mode === 2 ? 3 : 5);
function choices(r) {
  const actions = [];
  if (destination(r)) actions.push(['Open the sun gate', 'exit']);
  if (r.at === 0 && r.gold && !r.banked) actions.push(['Seal gold in vault', 'bank']);
  if (r.tiles[r.at] === 'shrine') {
    actions.push(['Pray / heal two', 'heal'], ['Bind a spirit ward', 'ward']);
  }
  if (r.tiles[r.at] === 'mirror') actions.push(['Mirror to ' + pos(15-r.at,4), 'mirror']);
  if (r.tiles[r.at] === 'tomb') {
    actions.push(['Read the tomb', 'read'], ['Take cursed crown', 'crown']);
  }
  for (let d=0; d<4; d++) {
    const i = neighbour(r.at,d,4);
    if (i < 0) continue;
    const t = r.tiles[i];
    if (t === 'grate' && !r.picks || t === 'door' && !r.key && !r.picks) continue;
    const force = t === 'grate' || t === 'door' && !r.key;
    actions.push([compass[d] + ' ' + pos(i,4) + ' / ' + (force ? 'pick lock' : t), i]);
  }
  for (let d=0; d<4 && r.arrows; d++) {
    const i = neighbour(r.at,d,4);
    if (i >= 0 && r.tiles[i] === 'trap') actions.push(['Disarm ' + pos(i,4), 'arrow' + i]);
  }
  if (r.dust && r.seen.length < 16) actions.push(['Throw glow dust', 'dust']);
  if (!r.flare && !r.key) actions.push(['Locate the key / 2 oil', 'flare']);
  if (r.walk.length > 1 && !r.thread) actions.push(['Thread back to A1', 'thread']);
  if (r.gold >= 10 && !r.bribe) actions.push(['Bribe ghost / 10 gold', 'bribe']);
  if (r.hp > 1 && !r.blood) actions.push(['Blood lamp / +5 oil', 'blood']);
  return actions;
}
function step(r,i,throughMirror) {
  r.at = i;
  if (!r.walk.includes(i)) r.walk.push(i);
  reveal(r);
  const t = r.tiles[i];
  const clean = () => { r.tiles[i] = 'floor'; };
  switch (t) {
    case 'key': r.key = true; clean(); return 'The sun key fits the door and the final gate.';
    case 'idol': r.relics++; r.gold += 12; clean(); return 'A silver idol. Twelve gold under its feet.';
    case 'cache': r.picks++; r.arrows++; r.gold += 10; clean(); return 'A lockpick, an arrow and ten gold.';
    case 'torch': r.oil += 4; clean(); return 'A wall torch refills four oil.';
    case 'trap': r.hp -= 2; clean(); return 'A falling spear costs two health.';
    case 'door': case 'grate':
      if (!throughMirror && (t === 'grate' || !r.key)) r.picks--;
      clean(); return 'The shortcut opens permanently.';
    case 'well':
      r.hp = 4; r.curse = false; clean(); return 'The well restores health and lifts curses.';
    case 'shrine': return 'Choose a blessing or save it for later.';
    case 'exit': return enough(r) ? 'Open the gate or search for more treasure.' : r.key ? 'Both idols are needed.' : 'The gate needs the sun key.';
    case 'tomb': return 'Read the inscription or gamble on the crown.';
    case 'mirror': return 'The mirror points across the maze.';
    case 'gate': return 'Back at the vault. Bank gold for a bonus.';
    default: return 'Only your footprints remain.';
  }
}
function move(r, code) {
  if (code === 'exit') return [true, r.crown ? 'Heir of ash' : r.relics === 2 ? 'The twin idols' : 'Daylight'];
  if (typeof code === 'number' || code === 'thread' || code === 'mirror') {
    const target = code === 'thread' ? 0 : code === 'mirror' ? 15-r.at : code;
    if (code === 'thread') r.thread = true;
    if (code === 'mirror') r.tiles[r.at] = 'floor';
    r.turns++;
    r.oil -= r.curse ? 2 : 1;
    if (r.oil < 0) return [false, 'Last ember'];
    r.note = step(r,target,code === 'mirror');
    if (!ghost(r) && !r.bribe) {
      if (r.ward) { r.ward = false; r.note = 'The shrine ward stops the hunter.'; }
      else { r.hp--; r.note = 'The hunter strikes. You lose one health.'; }
    }
  } else if (code.startsWith('arrow')) {
    r.arrows--; r.tiles[Number(code.slice(5))] = 'floor'; r.gold += 4;
    r.note = 'Trap disarmed. Salvaged four gold.';
  } else {
    switch (code) {
      case 'bank':
        r.banked = r.gold; r.gold = 0; r.note = 'Banked gold counts twice on a successful escape.'; break;
      case 'dust':
        r.dust--; reveal(r, 3); r.note = 'The powder lights rooms within three steps.'; break;
      case 'flare': {
        r.flare = true; r.oil -= 2;
        const key = r.tiles.indexOf('key');
        if (!r.seen.includes(key)) r.seen.push(key);
        r.note = 'A sunbeam points to ' + pos(key,4) + '.'; break;
      }
      case 'bribe': r.bribe = true; r.gold -= 10; r.note = 'The hunter accepts your toll.'; break;
      case 'blood': r.blood = true; r.hp--; r.oil += 5; r.note = 'The lantern drinks one health.'; break;
      case 'heal': case 'ward':
        if (code === 'heal') r.hp = Math.min(4, r.hp + 2);
        else r.ward = true;
        r.tiles[r.at] = 'floor'; r.note = 'The blessing takes hold.'; break;
      case 'crown': case 'read':
        if (code === 'read') { reveal(r, 6); r.note = 'The inscription reveals the entire map.'; }
        else { r.crown = r.curse = true; r.note = 'The crown doubles oil use. Find the well.'; }
        r.tiles[r.at] = 'floor'; break;
    }
  }
  if (r.hp < 1) return [false, 'Taken by the dark'];
  if (r.oil <= 0 && !destination(r)) return [false, 'Last ember'];
  if (r.oil <= 0) r.oil = 0;
}
export const deepways = {
  key: 'deepways', title: 'The hunter under glass', premise: 'Find the sun key and escape at D4. Watch the hunter.',
  modes: [
    ['Lantern bearer', 'Find one key. You have 22 oil and four health.'],
    ['Idol thief', 'Escape with both idols and the key. Start with 18 oil.'],
    ['Hunted', 'A faster ghost. Survive with 16 oil and three health.'],
  ],
  manual: [
    ['@ You    ? Unknown    . Empty    G Vault    X Exit',
      'K Sun key   I Idol   D Door   # Grate   ! Spear trap',
      'C Supplies   T Torch   W Well   S Shrine',
      'B Tomb   M Mirror to the opposite square',
      'Rows run north to south. Columns A to D go east.',
      'Stepping costs one oil. Exit at zero oil is possible.'],
    ['The ghost hits every fifth step, every third in Hunted.',
      'A ward blocks one hit. A bribe ends the chase.',
      'A spear costs two health. Disarm it with an arrow.',
      'Doors take key or pick. Grates always cost a pick.',
      'The thread takes one step to return to the vault.',
      'Free actions never advance the hunter.'],
    ['Gold is local to this run. Bank it at A1 to double it.',
      'Each idol adds 60. The crown adds 120 and a curse.',
      'Blood fuels the lamp. The well cleanses and heals.',
      'Survey each room for 5. Harder modes add 75 each.',
      'Keep oil and health for a bonus. Failure scores zero.',
      'Your winning route unlocks titles in the journal.'],
  ],
  medals: [
    ['Keeper of the Wick', () => true, 'Escape alive'],
    ['Crowned Below', r => r.crown && !r.curse, 'Cleanse the crown'],
    ['Glass Cartographer', r => r.walk.length === 16, 'Walk through all rooms'],
    ['Outran the Dark', r => r.mode === 2 && !r.bribe, 'Escape hunted without paying'],
  ],
  start, move,
  describe(r) {
    const board = r.tiles.map((t,i) => i === r.at ? '@' : r.seen.includes(i) ? symbols[t] : '?');
    const rows = ['A','B','C','D'].map((_,i) => (i+1) + '    ' + board.slice(4*i,4*i+4).join('     '));
    const next = (r.mode === 2 ? 3 : 5) - ghost(r);
    return { heading: pos(r.at,4) + '   /   ' + r.tiles[r.at] + '   /   ' + (r.key ? 'Key held' : 'Seek K'),
      caption: 'Oil ' + r.oil + '   /   HP ' + r.hp + '   /   Idols ' + r.relics + '   /   Gold ' + r.gold + '   /   Steps ' + r.turns,
      lines: [
        '      A     B     C     D          ' + (r.bribe ? 'Hunter gone' : 'Hunter in ' + next + ' steps'),
        rows[0] + '         ' + (r.ward ? 'Ward ready' : 'No ward') + '    /    Picks ' + r.picks,
        rows[1] + '         Arrows ' + r.arrows + '    /    Glow dust ' + r.dust,
        rows[2] + '         Banked ' + (r.banked ?? 0) + '    /    Rooms ' + r.walk.length,
        rows[3] + '         ' + (r.curse ? 'Cursed / double oil' : r.crown ? 'Crown purified' : 'Reach X at D4'),
        r.note,
      ], choices: r.oil > 0 ? choices(r) : [['Open the sun gate','exit']] };
  },
  score: r => 100 + 75*r.mode + 60*r.relics + (r.crown ? 120 : 0) + r.walk.length*5 +
    r.gold + 2*(r.banked ?? 0) + 10*r.hp + 3*r.oil,
};
export default api => enter(api, deepways);
