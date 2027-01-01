import { circle, pick, shuffle } from './_circle.js';

const games = ['Wind archery','Balancing act','Memory parade','Market basket','Thorn balloons'];
const modes = ['Open a fair', 'Three tents', 'Guild challenge'];
const prizes = ['Sun','Cloud','Moon','Wave','Star'];
const prices = ['Pear','Candle','Spice','Silk','Amber','Tea'];
const signs = ['Crown','Shell','Leaf','Bell','Mask'];
const total = player => Object.values(player.cards).reduce((a,b) => a+b,0);
const missing = (g,p) => g.events.filter(i => p.cards[i] == null);
const high = (group,i) => Math.max(...group.map(p => p.cards[i] ?? 0));
const badge = (p,group,i) => p.cards[i] > 0 && p.cards[i] === high(group,i);
const amount = (stock, set, field) => set.reduce((n,i) => n + stock[i][field],0);

// Six stalls give at most 64 different baskets. Price both the actual load
// and the best legal selection against the same immutable market.
export function bestBasket(stock, load = 0, i = 0) {
  if (i === stock.length) return 0;
  const skip = bestBasket(stock,load,i+1);
  const next = load + stock[i].weight;
  return next > 10 ? skip : Math.max(skip,stock[i].price + bestBasket(stock,next,i+1));
}

export function fairground(players, mode) {
  for (const p of players) p.cards = {};
  const pair = () => {
    const n = pick([1,2,3,4,5,6]);
    return [n,7-n];
  };
  const market = prices.map(name => ({ name, weight:pick([1,2,3,4,5]), price:pick([3,5,7,9,12]) }));
  const events = [0,1,2,3,4];
  return { mode, events:mode === 1 ? shuffle(events).slice(0,3) : events,
    range:Array.from({ length:3 }, () => ({ target:pick([3,4,5]), wind:pick([-2,-1,1,2]) })),
    weights:shuffle([...pair(),...pair(),...pair(),7]), market, ideal:bestBasket(market),
    parade:Array.from({ length:7 }, () => pick(signs)), decks:[0,1].map(() => shuffle([5,5,5,5,5,5,5,5,-1,-1])) };
}

function award(g,players,finish) {
  const best = Math.max(...players.map(total));
  const quota = 20 * g.events.length;
  const combined = players.reduce((n,p) => n+total(p),0);
  const team = g.mode === 2;
  const title = team ? 'Team ' + combined + ' / ' + (quota * players.length) :
    players.length === 1 ? 'Challenge ' + best + ' / ' + quota : 'Winning mark   /   ' + best;
  finish(title, p => {
    const score = total(p);
    const win = team ? combined >= quota*players.length : players.length === 1 ? score >= quota : score === best;
    const ribbons = g.events.filter(i => badge(p,players,i));
    const perfect = g.events.filter(i => p.cards[i] === 30);
    p.ribbon = ribbons.length;
    return { win, score,
      title: win && perfect.length >= 3 ? 'Master of Three Rings' : win && team && players.length > 1 ? 'Keeper of the Fair' : null,
      extra(log) {
        log.personal ??= [0,0,0,0,0];
        for (const i of g.events) log.personal[i] = Math.max(log.personal[i],p.cards[i]);
        log.ribbons = (log.ribbons ?? 0) + ribbons.length;
        log.crowns = (log.crowns ?? 0) + perfect.length;
      } };
  });
}
function booth({ page, me, g }) {
  const run = me.active;
  const { event:i } = run;
  const p = page('TENT', games[i], run.retry ? 'Encore   /   The higher score stands' : 'One ticket   /   30 points available');
  const end = points => {
    const old = me.cards[i] ?? 0;
    me.cards[i] = Math.max(old,points);
    me.note = games[i] + '   /   ' + points + (old > points ? '   ·   Kept ' + old : '');
    me.active = null;
  };
  if (i === 0) {
    const { target, wind } = g.range[run.n];
    p.line(0,'Round ' + (run.n+1) + '/3    /    Hit ' + target + '    /    Wind ' + (wind > 0 ? '+' : '') + wind,53);
    p.line(1,'Landing = aim plus wind. Hit the target for 10.');
    p.line(2,'Each step off costs 3. Use your windbreak once.');
    p.line(3,'Points   /   ' + run.score);
    p.line(4,run.note ?? 'Pick an aiming mark from 1 to 7.',70);
    const arrow = aim => {
      const hit = aim == null ? target : aim+wind;
      if (aim == null) run.used = true;
      const pts = Math.max(0,10-3*Math.abs(hit-target));
      run.note = 'Landed on ' + hit + '   /   +' + pts;
      run.score += pts;
      if (++run.n === 3) end(run.score);
    };
    for (let a=1; a<=7; a++) p.act(a-1,'Aim ' + a,() => arrow(a));
    if (!run.used) p.act(7,'Windbreak / hit',() => arrow(null));
  }
  if (i === 1) {
    const difference = run.stack.reduce((a,b)=>a+b,0);
    p.line(0,'Balance seven weights across two pans.',53);
    p.line(1,'Remaining   /   ' + (g.weights.slice(run.stack.length).join('   ') || 'None'));
    p.line(2,'Left   ' + run.stack.filter(n => n > 0).reduce((a,b)=>a+b,0) +
      '   /   Right   ' + -run.stack.filter(n => n < 0).reduce((a,b)=>a+b,0));
    p.line(3,'Perfect balance scores 30. Each unit off costs 3.');
    p.line(4,'Last placement   /   ' + (run.stack.length ? (run.stack.at(-1)>0?'Left':'Right') : 'None'),70);
    if (run.stack.length < 7) {
      const next = g.weights[run.stack.length];
      p.act(0,'Left + ' + next,() => { run.stack.push(next); });
      p.act(1,'Right + ' + next,() => { run.stack.push(-next); });
    } else p.act(0,'Weigh both pans',() => end(Math.max(0,30-3*Math.abs(difference))));
    if (!run.used && run.stack.length) p.act(2,'Undo once',() => { run.used = true; run.stack.pop(); });
  }
  if (i === 2) {
    const chain = g.parade.slice(0,3+run.n*2);
    p.line(0,'March ' + (run.n+1) + ' of 3    /   ' + (run.n === 1 ? 'Reverse order' : 'Forward order'),53);
    p.line(1,'Rebuild the parade. One wrong float ends this march.');
    p.line(2,'Each perfect march earns ten. One peek costs two.');
    p.line(3,'Points   /   ' + run.score,70);
    if (!run.hidden) {
      p.line(4, chain.join('   '));
      p.act(0,'Hide the parade',() => { run.hidden = true; });
    } else {
      p.line(4,'Sent   /   ' + run.stack.join('  '));
      const target = run.n === 1 ? chain.reverse() : chain;
      signs.forEach((s,j) => p.act(j,s,() => {
        const right = target[run.stack.length] === s;
        run.stack.push(s);
        if (!right || run.stack.length === target.length) {
          if (right) run.score += 10;
          run.stack = [];
          run.hidden = false;
          if (++run.n === 3) end(Math.max(0,run.score));
        }
      }));
      if (!run.used) p.act(5,'Peek again / -2',() => { run.used = true; run.hidden = false; run.score -= 2; });
    }
  }
  if (i === 3) {
    const load = amount(g.market,run.stack,'weight'), price = amount(g.market,run.stack,'price');
    p.line(0,'Pack the most valuable basket. Limit 10 weight.',53);
    p.line(1,'Load   ' + load + '/10    /    Value   ' + price + '    /    Best possible   ' + g.ideal);
    p.line(2,'Each stall has one lot. Click a packed lot to return it.');
    p.line(3,'Score scales with the best possible basket.');
    g.market.forEach(({ name,weight,price },j) => {
      const chosen = run.stack.includes(j);
      if (chosen || load+weight <= 10) p.act(j,(chosen ? '- ' : '+ ') + name + ' / ' + weight + ' wt / ' + price + ' pt',() => {
        if (chosen) run.stack = run.stack.filter(n => n !== j);
        else run.stack.push(j);
      });
    });
    p.act(6,'Sell basket',() => end(Math.floor(30*price/g.ideal)));
  }
  if (i === 4) {
    p.line(0,'Inflate balloons for five points each, up to 30.',53);
    p.line(1,'Two thorns in ten. A puncture ends your run at zero.');
    p.line(2,'Tie off at any time. A patch absorbs one thorn.');
    p.line(3,'Draws   ' + run.n + '/10   /   Patch   ' + (run.used ? 'Gone' : 'Ready'));
    p.line(4,'Current pot   /   ' + run.score + '   ·   ' + (run.note ?? 'Clear skies'),70);
    p.act(0,'Inflate',() => {
      if (g.decks[Number(run.retry)][run.n++] > 0) {
        run.note = 'Safe';
        run.score += 5;
        if (run.score === 30) end(30);
      } else if (run.used) end(0);
      else {
        run.used = true;
        run.note = 'Patched a thorn';
      }
    });
    p.act(1,'Tie off now',() => end(run.score));
  }
  p.done();
}

function draw(ctx) {
  const { g, players, me, page, screen, finish, result } = ctx;
  const left = missing(g,me);
  const posted = players.filter(p => p.posted).length;
  const banner = total(me) + '/' + 30*g.events.length + ' points    /    ' + posted + ' of ' + players.length + ' signed';
  if (screen === 'board' || (g.verdict && screen !== 'ribbons')) {
    const p = page('PODIUM',g.verdict || 'Live standings',banner);
    const order = players.slice().sort((a,b) => total(b)-total(a));
    order.forEach((s,j) => p.line(j,(1 + order.findIndex(v => total(v) === total(s))) + '. ' + s.name + '   ·   ' +
      total(s) + ' points   /   ' + (g.verdict ? s.ribbon + ' ribbons' : s.posted ? 'Signed' :
        missing(g,s).length + ' left'), s === me ? 53 : 1153));
    p.act(0,'Tent ribbons',() => 'ribbons');
    if (g.verdict) return result(p);
    p.act(1,'Back to fair',() => 'main');
    return p.done();
  }
  if (screen === 'ribbons') {
    const p = page('RIBBONS',g.verdict ? 'Prize tent' : 'Provisional ribbons',banner);
    g.events.forEach((i,j) => p.line(j,prizes[i] + '   /   ' + games[i] + '   /   Lead ' + high(players,i) +
      '   /   Me ' + (me.cards[i] ?? '-') + (badge(me,players,i) ? ' *' : '')));
    p.line(5,'Each positive top mark wins a ribbon. Ties share it.',70);
    p.act(0,'Full standings',() => 'board');
    return p.done();
  }
  if (me.active) return booth(ctx);
  const p = page('FAIRGROUND',modes[g.mode],banner);
  p.line(0,me.note ?? 'Each tent offers up to 30 points.',53);
  p.line(1,g.mode === 2 ? 'Reach a team average of 20 points per tent.' :
    players.length === 1 ? 'Aim for 20 points per tent on average.' : 'Highest total wins. Ties share the victory.');
  p.line(2,me.posted ? 'Card sealed. Refresh when all players have signed.' :
    me.encore ? 'You used your encore.' : 'One encore lets you try a finished tent again.');
  p.line(3,'Balloon encores draw a fresh deck. Other tests repeat.');
  p.line(4,me.posted ? 'Waiting for other entries.' :
    left.length ? left.length + ' tents to visit.' : 'Ready to sign. Check your points before sealing.',70);
  if (!me.posted) {
    g.events.forEach((i,j) => {
      const retry = me.cards[i] != null;
      if (!retry || !me.encore) p.act(j,(retry?'Retry / ':'')+games[i],() => {
        if (retry) me.encore = true;
        me.active = { event:i, retry, stack:[], n:0, score:0 };
      });
    });
    if (!left.length) p.act(5,'Sign scorecard',() => {
      me.posted = true;
      if (players.every(s => s.posted)) award(g,players,finish);
    });
  }
  p.act(6,'Live standings',() => 'board');
  p.act(7,'Tent ribbons',() => 'ribbons');
  p.done();
}
export default function register(api) {
  return circle(api,{ key:'fair',title:'The Lantern Fair',modes,start:fairground,draw,
    intro:['Host five contests for your party or play a private fair.',
      'Try archery, weights, memory, market and balloons.',
      'Three tents draws a short fair. Guild challenge is co-op.'],
    rules:[
      ['Each player gets the same course. Play in any order.', 'No gold, inventory items or combat stats are at stake.',
        'Open a fair for five contests. Three tents draws three.', 'One retry per fair. Only the better score remains.',
        'Finish all tents, then sign. Everyone must sign.', 'Use Refresh for updated standings and ribbons.'],
      ['Solo victory needs an average of 20 points per tent.', 'With friends the highest total wins, including ties.',
        'Guild challenge checks the whole team average instead.', 'Earn three perfect marks and win for a special title.',
        'To close an unfinished contest, use Leave and confirm.', 'A party member can practice separately with [fair solo.'],
    ],
    records(p,log) {
      games.forEach((s,i) => p.line(i,s + '   /   Best score   ' + (log.personal?.[i] ?? 0)));
      p.line(5, 'Ribbons   ' + (log.ribbons ?? 0) + '    /    Perfect marks   ' + (log.crowns ?? 0),70);
    },
  });
}
