import { circle, pick, shuffle } from './_circle.js';

const dock = 12;
const at = k => String.fromCharCode(65 + k % 5) + (1 + Math.floor(k / 5));
const directions = ['North','East','South','West'];
const onBoard = (k,d) => [k >= 5, k % 5 < 4, k < 20, k % 5 > 0][d];
const beside = (k,d) => k + [-5,1,5,-1][d];
const distance = (a,b) => Math.abs(a % 5 - b % 5) + Math.abs(Math.floor(a / 5) - Math.floor(b / 5));
const modes = ['Flood tide','Midnight fog','Broken hull'];
const storm = g => g.moves > 0 && g.moves % 4 === 3;
const turn = () => Date.now() + 45_000;
const spare = (g, tool) => !g.used.has(tool);
const note = (g, text) => { g.log.unshift(text); if (g.log.length > 6) g.log.pop(); };
const reveal = (g, k, radius) => {
  for (let i = 0; i < 25; i++) if (distance(i,k) <= radius) g.seen.add(i);
};

export function voyage(players, mode) {
  const edges = shuffle([0,2,4,10,14,20,22,24]);
  const sites = new Map(edges.slice(0,4).map((i,n) => [i,['Pip','Ada','Nix','Kit'][n]]));
  const reefs = new Set(shuffle([1,3,5,6,8,9,15,16,18,19,21,23]).slice(0,mode === 2 ? 6 : 4));
  const g = {
    k:dock, fuel:38, hull:mode === 2 ? 3 : 6, capacity:2, saved:0, seen:new Set(), mode, sites, reefs,
    cargo:[], current:pick([0,1,2,3]), turns:0, moves:0, crews:players.length, driver:0, deadline:turn(),
    casks:new Set(edges.slice(4,6)), flares:2, used:new Set(), log:['Find four S and return them to C3.'],
  };
  reveal(g,dock,mode === 1 ? 1 : 8);
  return g;
}

function endVoyage(g, win, finish) {
  const reason = g.hull <= 0 ? 'The ferry sank' : 'Adrift without fuel';
  const score = Math.max(0, 40 * g.saved + (win ? 2*g.fuel + 5*g.hull + (g.mode ? 60 : 0) : 0));
  g.score = score;
  finish(win ? 'All four are home' : reason, p => ({
    win, score,
    title: win && p.actions && g.mode === 1 ? 'Lantern in the Mist' :
      win && p.actions && g.mode === 2 ? 'Captain of Splinters' : null,
    extra(log) {
      log.ashore = (log.ashore ?? 0) + g.saved;
      if (win) {
        log.complete = (log.complete ?? 0) | 1 << g.mode;
        log.quickest = Math.min(log.quickest ?? g.turns, g.turns);
        log.bestFuel = Math.max(log.bestFuel ?? 0, g.fuel);
      }
    },
  }));
}

function land(g) {
  const target = g.k;
  reveal(g,g.k,1);
  if (g.reefs.has(target)) {
    g.hull--;
    note(g, 'Reef at ' + at(target) + '   /   Hull -1');
  }
  if (g.casks.delete(target)) {
    g.fuel += 6;
    note(g, 'Recovered a cask   /   Fuel +6');
  }
  if (g.k === dock && g.cargo.length) {
    g.saved += g.cargo.length;
    note(g, 'Safe onshore   /   ' + g.cargo.join(', '));
    g.cargo = [];
  }
}

function move(g, d) {
  g.k = beside(g.k,d);
  g.fuel--;
  g.moves++;
  land(g);
  if (g.moves % 4 !== 0 || !g.hull) return;
  if (g.anchor || g.k === dock) note(g, 'Held fast against the current.');
  else if (onBoard(g.k,g.current)) {
    g.k = beside(g.k,g.current);
    note(g, 'Swept ' + directions[g.current] + ' to ' + at(g.k));
    land(g);
  } else note(g, 'The coast broke the wave.');
  g.anchor = false;
  g.current = (g.current + 1) % 4;
}

function draw({ g, page, screen, players, me, result, finish, step }) {
  const { k } = g, driver = players[g.driver];
  const pilot = driver === me;
  const left = Math.max(0,Math.ceil((g.deadline-Date.now())/1000));
  const caption = 'Fuel ' + g.fuel + '   /   Hull ' + g.hull + '   /   Home ' + g.saved + ' of 4   /   Aboard ' +
    g.cargo.length + ' of ' + g.capacity;
  const panel = section => page(section, 'Ferry ' + at(k) + '    /    ' + driver.name, caption);
  function action(fn) {
    return () => {
      if (!pilot) return;
      fn();
      me.actions = 1 + (me.actions ?? 0);
      g.turns++;
      g.driver = (g.driver + 1) % g.crews;
      g.deadline = turn();
      step();
      if (g.saved === 4 || g.hull <= 0 || g.fuel <= 0) endVoyage(g,g.saved === 4,finish);
    };
  }
  if (screen === 'log') {
    const p = panel('LOG');
    g.log.forEach((s,i) => p.line(i,s,i ? 1153 : 53));
    p.act(0, 'Back to chart', () => 'main');
    return p.done();
  }
  if (g.verdict) {
    const p = page('RETURN', g.verdict, caption);
    p.line(0, modes[g.mode] + '   /   ' + g.turns + ' actions   /   ' + g.moves + ' moves',53);
    p.line(1, 'My actions   ' + (me.actions ?? 0) + '    /    Our score   ' + g.score);
    p.line(2, 'Last report   /   ' + g.log[0]);
    p.act(0, 'Ship log', () => 'log');
    return result(p);
  }
  if (screen === 'gear') {
    const p = panel('LOCKER');
    p.line(0, 'Each order uses a turn. Only rowing spends fuel.',53);
    p.line(1, 'Tools are shared. Anchor stops the next surge.');
    p.line(2, 'Sling adds a seat. Rivets repair two hull points.');
    p.line(3, 'Saw clears a nearby reef. A bell finds the nearest S.');
    p.line(4, 'Flare reveals a radius of 3. Flares left   /   ' + g.flares);
    p.line(5, 'Wind vane turns the current clockwise.');
    if (pilot) {
      const offer = (i,key,label,fn) => {
        if (spare(g,key)) p.act(i,label,action(() => { g.used.add(key); fn(); }));
      };
      if (!g.anchor && g.anchors !== 2) p.act(0,'Set anchor',action(() => {
        g.anchors = (g.anchors ?? 0) + 1;
        g.anchor = true;
        note(g, 'Anchor set for the next surge.');
      }));
      if (g.hull < 6) offer(1,'repair','Hammer rivets',() => {
        g.hull = Math.min(6,g.hull+2);
        note(g, 'Hull patched.');
      });
      offer(2,'sling','Rig rescue sling',() => { g.capacity++; note(g, 'Extra seat ready.'); });
      if (g.sites.size) offer(3,'bell','Ring search bell',() => {
        const closest = [...g.sites.keys()].sort((a,b) => distance(a,k)-distance(b,k))[0];
        g.seen.add(closest);
        note(g, g.sites.get(closest) + ' answered at ' + at(closest));
      });
      if (g.flares && g.seen.size < 25) p.act(4,'Fire flare',action(() => {
        g.flares--;
        reveal(g,k,3);
        note(g, 'Flare fired at ' + at(k));
      }));
      const reef = [...g.reefs].find(i => g.seen.has(i) && distance(i,k) === 1);
      if (reef != null) offer(5,'saw','Cut reef ' + at(reef),() => {
        g.reefs.delete(reef);
        note(g, 'Safe channel opened at ' + at(reef));
      });
      offer(6,'wind','Turn wind vane',() => {
        g.current = (g.current+1)%4;
        note(g, 'Current now runs ' + directions[g.current]);
      });
    }
    p.act(7, 'Back to chart', () => 'main');
    return p.done();
  }
  if (screen === 'orders') {
    const p = panel('WATCH');
    p.line(0, g.cargo.length ? 'Aboard   /   ' + g.cargo.join(', ') : 'No passengers aboard.');
    p.line(1, 'Sighted   /   ' + ([...g.sites].filter(([i]) => g.seen.has(i)).map(([i,s]) => s+' '+at(i)).join(', ') || 'None'));
    p.line(2, 'Each volunteer may point out a priority once per watch.');
    p.line(3, 'Pilot timeout   /   ' + left + ' seconds',70);
    p.line(4, 'Remaining anchors   /   ' + (2-(g.anchors ?? 0)) + '    ·    ' + (g.anchor ? 'Anchored' : 'Free drift'));
    if (!pilot && me.flagged !== g.turns) {
      ['Find survivors','Steer home','Avoid the reefs','Repair the hull'].forEach((label,i) => p.act(i,label,() => {
        me.flagged = g.turns;
        note(g, me.name + '   /   ' + label);
      }));
    }
    if (!pilot && !left) p.act(4, 'Take the helm', () => {
      if (Date.now() < g.deadline) return;
      g.driver = players.indexOf(me);
      g.deadline = turn();
      g.turns++;
      note(g, me.name + ' relieved the pilot.');
      step();
    });
    if (pilot && players.length > 1) p.act(4, 'Pass the helm', action(() => note(g,me.name + ' passed the helm.')));
    p.act(5, 'Ship log', () => 'log');
    p.act(6, 'Chart key', () => 'rules');
    return p.done();
  }
  const p = panel('CHART');
  const icon = i => !g.seen.has(i) ? '?' : i === dock ? 'H' : g.sites.has(i) ? 'S' :
    g.casks.has(i) ? 'F' : g.reefs.has(i) ? 'X' : '-';
  const hints = [pilot ? 'Your turn' : 'Watch   /   ' + left + 's', 'Surge ' + directions[g.current] + ' in ' + (4 - g.moves%4),
    g.anchor ? 'Anchor set' : 'S rescue    H home', 'X reef    F fuel', 'Row to C3 to unload'];
  for (let row=0; row<5; row++) {
    const cells = Array.from({length:5}, (_,col) => {
      const i = row*5+col;
      return at(i) + (k === i ? '['+icon(i)+']' : ':'+icon(i));
    });
    p.line(row, cells.join('    ') + '     /    ' + hints[row], row === 1 && storm(g) ? 53 : 1153);
  }
  p.line(5, g.log[0],70);
  if (pilot) {
    directions.forEach((s,d) => {
      if (onBoard(k,d)) p.act(d,s + ' / ' + at(beside(k,d)),action(() => move(g,d)));
    });
    if (g.sites.has(k) && g.cargo.length < g.capacity) p.act(4,'Rescue ' + g.sites.get(k),action(() => {
      g.cargo.push(g.sites.get(k));
      note(g,g.sites.get(k) + ' is aboard.');
      g.sites.delete(k);
    }));
  }
  p.act(5,'Shared tools',() => 'gear');
  p.act(6,'Crew orders',() => 'orders');
  p.act(7,'Ship log',() => 'log');
  p.done();
}

export default function register(api) {
  return circle(api,{ key:'lifeline', title:'The Last Ferry', modes, start:voyage, draw,
    intro:['Rescue four travellers on a five-by-five flood chart.',
      'Steer to S, rescue the survivor, bring them back to C3.',
      'Midnight hides the chart. Broken hull adds reefs.'],
    rules:[
      ['H means home. Brackets mark the ferry. Row one tile.', 'Each move costs one fuel. F casks give six on contact.',
        'Land on S, then use Rescue. C3 unloads everyone.', 'Each X costs one hull point every time you land on it.',
        'A surge pushes you every fourth move, then turns right.', 'C3, the coast and anchors stop a surge. Watch the log.'],
      ['Other actions cost no fuel. A full ferry must unload.', 'Find spare seats, flares and repairs under Shared tools.',
        'In fog the ferry reveals neighbouring squares as it goes.', 'Pass, signal or take over after 45s under Crew orders.',
        'Each action rotates the helm. Refresh to see changes.', 'Lose the hull or run out of fuel before landing and fail.'],
    ],
    records(p,log) {
      p.line(0, 'People landed across all voyages   /   ' + (log.ashore ?? 0));
      p.line(1, 'Fewest actions on a successful crossing   /   ' + (log.quickest ?? '-'));
      p.line(2, 'Most fuel on arrival   /   ' + (log.bestFuel ?? 0));
      modes.forEach((s,i) => p.line(i+3,s + (log.complete & 1 << i ? '   /   Completed' : '   /   Open')));
    },
  });
}
