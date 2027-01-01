import { itemBySerial } from '../../_entities.js';
import { findBackpack } from '../../_inventory.js';
import { effectiveSkill } from '../../_rules.js';
import { bearing, clipped, district, distance, keep, minute, point, position, registerTrail, sites } from './_district-trails.js';

const goods = ['iron ingots', 'logs', 'mandrake roots', 'bolts of cloth', 'wheat'];
const hazards = [
  ['The bridge planks are bending under the load.', 'Split the load'],
  ['The wind is pulling the awning sideways.', 'Fold the awning'],
  ['Deep ruts swallow the narrow wheels.', 'Lay a plank road'],
  ['The ford runs high. The packs are getting wet.', 'Raise the packs'],
  ['A false toll keeper refuses to show a seal.', 'Ask for the charter'],
  ['A swarm of bees circles the lanterns.', 'Douse the lanterns'],
];
const day = at => Math.floor(at / (1440 * minute));
const minutes = (local, express) => local ? express ? 3 : 15 : express ? 12 : 45;
const matching = (api, actor, run) => {
  const box = itemBySerial(api, run.stack);
  const pack = findBackpack(api, actor);
  return !!box && pack?.serial === box.parent && box.itemId === run.art && box.amount >= 5 && !box.hue;
};
const offices = (life, actor, resource) => {
  const city = life.town(actor);
  const seen = new Set();
  const reps = [];
  for (const candidate of city.merchants) {
    const row = life.inspect(candidate.serial);
    if (!row || (resource && row.resource !== resource) || seen.has(row.resource)) continue;
    const profile = life.town(actor, row.serial).profile;
    if (!profile?.near || profile.serial !== row.serial) continue;
    seen.add(row.resource);
    reps.push(profile);
  }
  return reps;
};
const board = (life, actor, resource) => {
  const market = life.overview().markets;
  const local = life.town(actor);
  return sites.map(s => {
    const index = market.find(row => row.town === s.town && row.resource === resource) ??
      local.markets.find(row => row.town === s.town && row.resource === resource);
    return index && { ...index, ...s };
  }).filter(Boolean).sort((a, b) => a.stock - b.stock);
};

function convoy({ api, book, actor, now, screen, opt, page, open, doWork, save, honour }) {
  const life = api.systems.livingWorld;
  const here = district(actor);
  const run = book.run;
  const back = () => open();
  if (screen === 'rules') {
    const p = page('ROAD MANUAL', 'Freight without a purse', 'No automatic spending. Delivery is a donation.');
    p.line(0, 'Carry five ordinary materials together in your main pack.', 53);
    p.line(1, 'Meet a matching merchant within three steps to enrol.');
    p.line(2, 'Check out 12 to 48 steps from departure on Trammel.');
    p.line(3, 'Check in 12 to 48 steps from the destination marker.');
    p.line(4, 'Leave 16 steps between posts and answer a hazard at each.');
    p.line(5, 'Give five units to a matching vendor for the final seal.');
    p.action(0, 'Risks and scoring', () => open('risks'));
    return p.done(back);
  }
  if (screen === 'risks') {
    const p = page('ROAD MANUAL', 'A clean bill of lading', 'Arrive with at least one crate seal intact.');
    p.line(0, 'A wrong remedy breaks two seals. Rush risks one.', 53);
    p.line(1, 'Local 100, distant 200, express adds 80.');
    p.line(2, 'Each seal adds 20. Stock below 40 adds 50.');
    p.line(3, 'Use stone dust for repairs or feed the crew a jar.');
    p.line(4, 'Only check-ins matter. Magic travel is permitted.');
    p.line(5, 'Failure ends the contract. Your stack stays yours.');
    return p.done(() => open('rules'));
  }
  if (screen === 'board') {
    const i = opt.i ?? 0;
    const resource = goods[i];
    const p = page('MARKETS', 'Ports of call', 'Demand for ' + resource + '   /   Lowest stock first');
    p.line(0, 'Stock    /    Purchase levy    /    Restock rate', 53);
    board(life, actor, resource).forEach((row, j) => {
      p.text(28 + (j % 2) * 275, 194 + Math.floor(j / 2) * 38,
        row.town + '   ' + row.stock + '   +' + row.pricePct + '%   ' + Math.round(row.restockPct) + '%', row.stock < 40 ? 53 : 1153, 270);
    });
    p.button(28, 362, 'Next material', () => open('board', { i: (i + 1) % goods.length }));
    p.button(306, 362, 'Check again', () => open('board', { i }));
    p.text(28, 404, 'Delivery requires space for five units. Capacity is 100.', 70);
    return p.done(back);
  }
  if (screen === 'passport') {
    const p = page('GUILD', 'Your freight passport', 'High score ' + (book.best ?? 0) + '   /   Deliveries ' +
      book.completed + '   /   Chain ' + (book.chain ?? 0));
    p.line(0, 'Fastest successful local circuits by material', 53);
    goods.forEach((g, i) => {
      const row = book.cargo?.[g];
      p.line(i + 1, g + '    /    ' + (row?.bestTime ? row.bestTime + ' s' : '-') + '    /    ' + (row?.total ?? 0) + ' deliveries');
    });
    p.text(28, 320, 'Visited   ' + (Object.keys(book.ports ?? {}).join(', ') || 'No ports yet'), 70);
    p.text(28, 355, 'Returning from your last destination grows the chain.');
    p.text(28, 385, 'Three long hauls in a chain earn a title.');
    return p.done(back);
  }
  if (!run) {
    if (screen === 'offer') {
      const rows = offices(life, actor);
      const p = page('DEPOT', opt.local ? 'Local circuit' : 'Overland freight', 'Register one stack of five with a matching trader.');
      p.line(0, 'The same stack must arrive in your main backpack.', 53);
      p.line(1, 'No goods are taken until you choose to donate.');
      p.line(2, 'Try a smith with ingots or a carpenter with logs.');
      if (!here) p.line(3, 'Start near a district plaza on Trammel.', 70);
      else if (!rows.length) p.line(3, 'Approach a merchant in direct sight within three steps.', 70);
      else rows.forEach((r, i) => {
        if (r.stack) p.action(i, 'Sign / ' + r.resource,
          () => open('destination', { origin: here, r, local: opt.local }));
        else p.text(28 + i % 2 * 278, 302 + Math.floor(i / 2) * 35, 'Need 5 ' + r.resource, 70, 260);
      });
      p.action(7, 'Check pack again', () => open('offer', opt));
      return p.done(back);
    }
    if (screen === 'destination') {
      const { r, origin, local } = opt;
      const p = page('ROUTES', 'Select a destination', origin.town + '   /   5 ' + r.resource);
      p.line(0, 'Lowest stock first. Prices may change on the road.', 53);
      p.line(1, 'An actual donation requires a matching vendor.');
      p.line(2, 'Stock below 40 at delivery grants 50 extra points.');
      const destinations = board(life, actor, r.resource)
        .filter(row => local ? row.town === origin.town : row.town !== origin.town && row.town !== 'Green Acres');
      destinations.forEach((row, i) => {
        if (row.stock <= 95) p.action(i, row.town + '   /   ' + row.stock + ' stock', () => open('sign', { ...opt, row }));
        else p.text(28 + i % 2 * 278, 302 + Math.floor(i / 2) * 35, row.town + ' is full', 70, 260);
      });
      return p.done(() => open('offer', opt));
    }
    if (screen === 'sign') {
      const { r, origin, local, row } = opt;
      const p = page('MANIFEST', 'Bound for ' + row.town, 'Five ' + r.resource + ' with ' + clipped(r.name));
      p.line(0, 'This pledge records your stack and starts the clock.', 53);
      p.line(1, 'Standard   /   4 seals   /   ' + minutes(local, false) + ' min');
      p.line(2, 'Express   /   2 seals   /   ' + minutes(local, true) + ' min   /   +80 points');
      p.line(3, 'On failure the cargo stays yours.');
      p.line(4, 'Donations increase actual town stocks.');
      const sign = express => doWork(at => {
        const clerk = offices(life, actor, r.resource).find(x => x.serial === r.serial);
        const box = itemBySerial(api, r.stack);
        if (!box || district(actor) !== origin || !clerk || clerk.stack !== r.stack)
          return 'Meet the original clerk again with that exact stack.';
        const offer = board(life, actor, r.resource).find(d => d.town === row.town);
        if (!offer || offer.stock > 95) return 'That destination is full.';
        const source = point(actor);
        book.run = { source, origin: origin.town, town: row.town, target: local ? source : point(row),
          local, resource: r.resource, stack: box.serial, art: box.itemId, started: at, express,
          seals: express ? 2 : 4, end: at + minutes(local, express) * minute, posts: [] };
        save();
        return 'Cargo registered. Head to the edge of town.';
      });
      p.action(0, 'Start standard', sign(false));
      p.action(1, 'Start express', sign(true));
      return p.done(() => open('destination', opt));
    }
    const p = page('OFFICE', 'The salt road', (here?.town ?? 'Trammel roads') + '    /    ' + book.completed + ' completed');
    p.line(0, 'Carry real goods between merchants. Earn road honours.', 53);
    p.line(1, 'Local circuit   /   Depart and finish in the same town.');
    p.line(2, 'Long haul   /   Set out for a neighbouring market.');
    p.line(3, 'Needed   /   5 ingots, logs, mandrake, cloth bolts or wheat.');
    p.line(4, 'You donate five units only at the final handover.', 70);
    p.action(0, 'Local circuit', () => open('offer', { local: true }));
    p.action(1, 'Long haul', () => open('offer', { local: false }));
    p.action(2, 'Market board', () => open('board'));
    p.action(3, 'Passport', () => open('passport'));
    return p.done();
  }
  const end = reason => {
    keep(book, run.town + '    /    ' + run.resource + '    /    ' + reason);
    delete book.run;
    book.chain = 0;
    delete book.lastPort;
    save();
    return reason + '. Your cargo was not taken.';
  };
  const duty = fn => doWork(at => {
    if (at >= run.end) return end('Expired');
    if (!matching(api, actor, run)) return 'Return the original stack of five to your main backpack.';
    if (!district(actor)) return 'Return to a district plaza on Trammel.';
    return fn(at);
  });
  const challenge = run.encounter;
  const seconds = Math.max(0, Math.ceil((run.end - now) / 1000));
  const title = run.origin + ' to ' + run.town;
  const caption = '5 ' + run.resource + '    /    Seals ' + run.seals + '    /    ' + seconds + ' seconds left';
  if (screen === 'retire') {
    const p = page('RELEASE', 'Cancel this route?', 'An abandoned route breaks your return chain.');
    p.line(0, 'Cargo remains yours. No points or market credit.');
    p.action(0, 'Release manifest', doWork(() => end('Abandoned')));
    return p.done(back);
  }
  const p = page('ROAD', title, caption);
  p.action(6, 'Market board', () => open('board'));
  p.action(7, 'Withdraw', () => open('retire'));
  if (!seconds) {
    p.line(0, 'The route expired. You keep the cargo.', 53);
    p.action(0, 'Close expired route', doWork(() => end('Expired')));
  } else if (!matching(api, actor, run)) {
    p.line(0, 'Original cargo missing. Return five units in that stack.', 53);
    p.line(1, 'The clock continues. You may withdraw instead.');
  } else if (challenge != null) {
    p.line(0, hazards[challenge][0], 53);
    p.line(1, 'A wrong remedy breaks two seals. Rush spends one.');
    p.line(2, 'A jar buys safe passage. Stone dust repairs one seal.');
    p.line(3, 'Jars ' + (actor._annals?.orchard?.preserves ?? 0) + '    /    Dust ' + (actor._annals?.prospect?.dust ?? 0));
    const pass = cost => {
      run.seals -= cost;
      if (run.seals <= 0) return end('Seals broken');
      delete run.encounter;
      save();
      return cost ? 'The load shifted. Seals lost.' : 'Cargo secured.';
    };
    for (let i = 0; i < 3; i++) {
      const id = (challenge + (i + run.offset) % 3) % hazards.length;
      p.action(i, hazards[id][1], duty(() => pass(id === challenge ? 0 : 2)));
    }
    p.action(3, 'Rush / 1 seal', duty(() => pass(1)));
    if (actor._annals?.orchard?.preserves > 0) p.action(4, 'Feed crew / 1 jar', duty(() => {
      if (!(actor._annals?.orchard?.preserves > 0)) return 'No preserves remain.';
      actor._annals.orchard.preserves--;
      return pass(0);
    }));
    if (run.seals < (run.express ? 2 : 4) && !run.patched && actor._annals?.prospect?.dust > 0)
      p.action(5, 'Patch / 1 stone dust', duty(() => {
        if (!(actor._annals?.prospect?.dust > 0)) return 'No stone dust remains.';
        actor._annals.prospect.dust--;
        run.patched = true;
        run.seals++;
        save();
        return 'One seal repaired.';
      }));
  } else if (run.posts.length < 2) {
    const first = !run.posts.length;
    const centre = first ? run.source : run.target;
    const town = first ? run.origin : run.town;
    p.line(0, first ? 'Outbound check   /   ' + town : 'Inbound check   /   ' + town, 53);
    p.line(1, 'Stand 12 to 48 steps from ' + position(centre) + '.');
    p.line(2, 'Towards marker    /    ' + bearing(actor, centre));
    if (!first) p.line(3, 'Leave at least 16 steps from the first post at ' + position(run.posts[0]));
    p.line(4, 'Cartography 50 allows a wider band, 10 to 60 steps.');
    p.action(0, 'Stamp this post', duty(at => {
      const d = distance(actor, centre);
      const trained = effectiveSkill(actor, 13) >= 50;
      if (district(actor)?.town !== town || d < (trained ? 10 : 12) || d > (trained ? 60 : 48))
        return 'Stand in the indicated band inside ' + town + '.';
      if (!first && distance(actor, run.posts[0]) < 16) return 'Move further from the first post.';
      run.encounter = (day(at) + goods.indexOf(run.resource) + (first ? 0 : 3) + sites.indexOf(district(actor))) % hazards.length;
      run.offset = (day(at) + run.posts.length + sites.indexOf(district(actor))) % 3;
      run.posts.push(point(actor));
      save();
    }));
  } else {
    const clerk = offices(life, actor, run.resource)[0];
    p.line(0, 'Hand over in ' + run.town + ' to a matching merchant.', 53);
    p.line(1, 'Plaza   /   ' + position(sites.find(site => site.town === run.town)) + ' on Trammel');
    if (!clerk || clerk.town !== run.town) p.line(2, 'Approach a buyer within three steps in direct sight.');
    else {
      p.line(2, clipped(clerk.name) + '    /   Stock ' + clerk.stock + ' / ' + clerk.capacity);
      if (clerk.stock > 95) p.line(3, 'Warehouse full. Wait or withdraw.');
      else {
        const score = (run.local ? 100 : 200) + (run.express ? 80 : 0) + 20 * run.seals + (clerk.stock < 40 ? 50 : 0);
        p.line(3, 'Donation   /   Five units for ' + score + ' points, no gold.');
        p.line(4, 'Only confirm if you want to give the goods away.', 70);
        p.action(0, 'Donate 5 ' + run.resource, duty(at => {
          if (district(actor)?.town !== run.town) return 'Return to the destination town.';
          const result = life.deliver(actor, { ...clerk, stack: run.stack }, at);
          if (!result.startsWith('Delivered ')) return result;
          book.completed++;
          book.best = Math.max(book.best ?? 0, score);
          const elapsed = Math.ceil((at - run.started) / 1000);
          const row = (book.cargo ??= {})[run.resource] ??= { total: 0 };
          row.total++;
          if (run.local) row.bestTime = Math.min(row.bestTime ?? Infinity, elapsed);
          (book.ports ??= {})[run.town] = true;
          book.chain = run.local ? 0 : book.lastPort === run.origin ? (book.chain ?? 0) + 1 : 1;
          book.lastPort = run.local ? null : run.town;
          keep(book, run.town + '   /   ' + run.resource + '   /   ' + score + ' pts   /   ' + elapsed + ' s');
          delete book.run;
          save();
          if (book.chain >= 3) honour('Road Weaver');
          if (run.express && run.seals === 2) honour('Swift Freight');
          if (Object.keys(book.cargo).length === goods.length) honour('Master of Five Trades');
          if (clerk.stock < 40) honour('First at the Granary');
          return result;
        }));
      }
    }
  }
  p.done();
}

export default function register(api) {
  return registerTrail(api, 'convoy', 'Run freight contracts and donate supplies to local markets.', convoy);
}
