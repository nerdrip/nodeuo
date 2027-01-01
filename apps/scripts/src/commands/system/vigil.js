import { enter } from './_night-game.js';

const lanes = ['Pier','Gate','Tower'];
const rounds = [8,10,12];
const fangs = ['Scout','Claw','Howler','Armour','Alpha'];
const hp = [2,3,2,4,6];
// Each row is a front. Survivors close one step before attacking at distance zero.
// Simultaneous threats can be met by rotating the free sentry after each round.
function wave(r, n = r.turns) {
  if (n >= rounds[r.mode]) return [];
  const lane = (r.seed + n * 2 + Math.floor(n/3)) % 3;
  const type = n === rounds[r.mode] - 1 ? 4 : n < 2 ? 0 : (r.seed + n) % 4;
  const result = [[lane,type]];
  if (n % 4 === 3 && r.mode) result.push([(lane+1)%3, r.mode === 2 ? 1 : 0]);
  return result;
}
function spawn(r) {
  for (const [lane,type] of wave(r)) r.foes.push({ lane, type, hp: hp[type], dist: 2 });
}
function start(mode, seed) {
  const r = { mode, seed, turns: 0, heart: 10, mana: 3, ammo: 3, kills: 0,
    walls: [2,2,2], traps: [0,0,0], watch: seed % 3, foes: [], charge: 0,
    frost: 0, salvo: 1, repairs: 2, rescues: 0, shield: 0, note: 'Strike a lane. The sentry shoots after you.' };
  spawn(r);
  return r;
}
const nearest = (r,lane) => r.foes.filter(f=>f.lane===lane && f.hp>0).sort((a,b)=>a.dist-b.dist)[0];
function hit(f, amount, pierce = false) {
  if (!f || f.hp <= 0) return;
  f.hp -= Math.max(0,amount - (!pierce && f.type === 3 ? 1 : 0));
}
function move(r, code) {
  const [action, lane] = code;
  const f = nearest(r,lane);
  let skip = false;
  switch (action) {
    case 'strike':
      hit(f, r.last === lane ? 4 : 3);
      r.charge = Math.min(3, r.charge + 1);
      break;
    case 'pin': hit(f, 2, true); f.dist = 3; r.ammo--; break;
    case 'mine': r.mana--; r.traps[lane] = 1; break;
    case 'mend': r.repairs--; r.walls[lane] = Math.min(5,r.walls[lane]+3); break;
    case 'bolt':
      for (const foe of r.foes) if (foe.lane === lane) hit(foe, 5, true);
      r.mana -= 2; break;
    case 'guard': r.watch = lane; r.shield = 2; break;
    case 'ice': skip = true; r.frost = 4; r.mana -= 2; break;
    case 'flare': r.foes.forEach(foe => hit(foe, 2, true)); r.salvo--; break;
    case 'bell': r.foes.forEach(foe => hit(foe, 4, true)); r.charge = 0; break;
    case 'rest': r.mana = Math.min(6,r.mana+2); r.ammo = Math.min(4,r.ammo+2); break;
    case 'heal': r.heart = Math.min(10, r.heart + 3); r.mana -= 3; break;
    case 'rescue': r.rescues++; r.shield = 1; break;
  }
  r.last = action === 'strike' ? lane : -1;
  hit(nearest(r, r.watch), 1, true);
  let loss = 0;
  if (!skip) {
    for (const foe of r.foes) {
      if (foe.hp <= 0) continue;
      foe.dist--;
      if (r.traps[foe.lane] && foe.dist <= 1) {
        hit(foe, 5, true); r.traps[foe.lane] = 0;
      }
    }
    const howl = r.foes.some(foe => foe.hp>0 && foe.type===2);
    for (const foe of r.foes) {
      if (foe.hp <= 0 || foe.dist>0) continue;
      const damage = [1,2,1,2,4][foe.type] + (howl && foe.type !== 2 ? 1 : 0);
      const barrier = foe.lane === r.watch ? r.shield : 0;
      const dealt = Math.max(0, damage-barrier);
      const blocked = Math.min(r.walls[foe.lane], dealt);
      r.walls[foe.lane] -= blocked;
      loss += dealt-blocked;
    }
  }
  r.heart = Math.max(0,r.heart-loss);
  const killed = r.foes.filter(foe=>foe.hp<=0).length;
  r.kills += killed;
  r.foes = r.foes.filter(foe=>foe.hp>0);
  r.mana = Math.min(6, r.mana + killed);
  r.turns++; r.frost = Math.max(0,r.frost-1);
  r.note = killed + ' slain    /    ' + loss + ' heart lost    /    ' + r.rescues + ' rescued';
  r.watch = (r.watch + 1) % 3; r.shield = 0;
  if (r.heart <= 0) return [false, 'The broken gate'];
  if (r.turns >= rounds[r.mode] && !r.foes.length) return [true, r.rescues >= 2 ? 'The last convoy' : 'Morning watch'];
  if (r.turns >= rounds[r.mode]+5) return [false, 'Overrun at dawn'];
  spawn(r);
}
const themes = ['Weapons','Defences','Spells'];
function describe(r) {
  const choices = [], at = r.tab ?? 0;
  const add = (label, action, j) => choices.push([label, [action,j]]);
  for (let j=0;j<3;j++) {
    const f = nearest(r,j);
    if (!at && f) {
      add('Strike ' + lanes[j] + ' / ' + (r.last===j?4:3), 'strike',j);
      if (r.ammo) add('Pin ' + lanes[j], 'pin',j);
    }
    if (at===1) {
      add('Guard ' + lanes[j], 'guard',j);
      if (r.repairs && r.walls[j] < 5) add('Mend ' + lanes[j], 'mend',j);
      if (!r.traps[j] && r.mana) add('Trap ' + lanes[j],'mine',j);
    }
    if (at===2 && f && r.mana>=2) add('Bolt ' + lanes[j], 'bolt',j);
  }
  if (at===2) {
    if (r.mana>=2 && !r.frost) add('Freeze / 2 mana', 'ice');
    if (r.heart < 10 && r.mana>=3) add('Heal / 3 mana', 'heal');
    if (r.salvo) add('Sun flare / once', 'flare');
    if (r.charge>=3) add('Ring the bell', 'bell');
  }
  if (!at && [2,5,7].includes(r.turns)) add('Rescue a family', 'rescue');
  add('Reload and focus','rest');
  themes.forEach((name,i)=>{if (i!==at) add(name,'tab',i);});
  const next = wave(r,r.turns+1).map(([i,type])=>lanes[i]+' '+fangs[type]).join(' + ') || 'No more arrivals';
  const lines = lanes.map((lane,j) => {
    const front = r.foes.filter(f=>f.lane===j).sort((a,b)=>a.dist-b.dist);
    const pack = front.slice(0,2).map(f=>fangs[f.type]+' '+f.hp+'hp '+(f.dist<=1?'!':'~')).join(' + ');
    return lane + '   Wall ' + r.walls[j] + (r.traps[j]?' *':'') + '   /   ' + (pack || 'Clear') + (front.length>2 ? ' +' + (front.length-2) : '');
  });
  return { heading: themes[at] + '   /   ' + (r.turns+1) + ' of ' + (rounds[r.mode]+5) + '   /   Heart ' + r.heart,
    caption: 'Mana ' + r.mana + '    Arrows ' + r.ammo + '    Repairs ' + r.repairs + '    Bell ' + r.charge + '/3',
    lines: ['Sentry at ' + lanes[r.watch] + '   /   Next    ' + next, ...lines,
      at===2 ? 'Bolt 2 mana. Freeze cooldown ' + r.frost + '. Bell hits all.' :
        at===1 ? 'Guard moves sentry. Trap costs 1 mana. Mend adds 3.' : '! attacks this turn    ~ distant    * trap    Pin pushes back',
      r.note], choices };
}
export const vigil = {
  key: 'vigil', title: 'The wolves of dawn', premise: 'Hold three approaches until the last shadow falls.',
  modes: [
    ['First watch', 'Eight waves and five final turns to finish the pack.'],
    ['Long night', 'Ten waves. A second front opens every fourth wave.'],
    ['Blood moon', 'Twelve waves. The second front sends claws.'],
  ],
  manual: [
    ['Choose an action each turn. Changing tabs costs nothing.',
      'Strike for 3. Repeat a strike in the same lane for 4.',
      'Pin hits for 2 and delays the nearest wolf.',
      'The sentry then hits for 1 and rotates to the next lane.',
      'Reload restores 2 arrows and 2 mana, up to 4 and 6.',
      'Defeat the alpha and every survivor before time runs out.'],
    ['A scout deals 1. A claw deals 2. An alpha deals 4.',
      'Howlers add 1 to all other kinds until silenced.',
      'Armour reduces strike damage by 1. Spells pierce it.',
      'Guard moves the sentry and blocks 2 per incoming hit.',
      'A trap deals 5 once. Mend patches up to 5 wall.',
      'Rescue families on turns 3, 6 and 8 for 60 each.'],
    ['Mana returns on kills. Bolt deals 5 to a whole lane.',
      'Freeze stops movement and attacks but not arrivals.',
      'A single flare deals 2 to every living foe.',
      'Three strikes charge a bell for 4 to the whole pack.',
      'Heal restores 3 heart. Losing all heart ends the watch.',
      'The heart, kills, families and intact walls add points.'],
  ],
  medals: [
    ['Wolf Lantern', () => true, 'Keep the gate'],
    ['Three Hearths', r => r.rescues === 3, 'Save all three families'],
    ['Moon Sentinel', r => r.mode === 2, 'Repel the blood moon'],
    ['No Stone Lost', r => r.walls.every(n=>n>=2), 'End with all walls at two or more'],
  ],
  start, describe,
  move(r,code) {
    if (code[0] === 'tab') { r.tab = code[1]; return; }
    r.tab = 0;
    return move(r,code);
  },
  score: r => r.kills*20 + r.rescues*60 + r.heart*10 + r.walls.reduce((sum,n)=>sum+5*n,0) + r.mode*120,
};
export default api => enter(api, vigil);
