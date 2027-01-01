import { effectiveSkill } from '../../_rules.js';
import { bearing, district, distance, keep, minute, near, point, position, registerTrail, sites } from './_district-trails.js';

const crops = [
  { name: 'Moon pear', seconds: 15, yield: 2, trait: 'The earliest flowers.' },
  { name: 'Ember apple', seconds: 30, yield: 3, trait: 'A balanced crop for the press.' },
  { name: 'Lantern fig', seconds: 45, yield: 4, trait: 'Slowest blossom, heaviest crop.' },
];
const names = [
  ['Moon pear', 'Cider pearl', 'Silver lantern'],
  ['Honey ember', 'Ember apple', 'Candle core'],
  ['Pearlight fig', 'Ruby wick', 'Lantern fig'],
];
const pests = [
  ['Green curls hide tiny pale insects.', 'Release ladybirds'],
  ['A silver trail runs along the trunk.', 'Set a snail ring'],
  ['Hoof prints appear under the fruit.', 'Hang wind chimes'],
];
const day = at => Math.floor(at / (1440 * minute));
const wind = at => Math.floor(at / (60 * minute));
const season = (s, at) => (wind(at) + sites.indexOf(s)) % 3;
const weather = ['Clear', 'Drought', 'Rain'];
const ready = (at, time) => Math.max(0, Math.ceil((time - at) / 1000));
const basket = book => book.fruit ?? 0;
const goods = book => book.preserves ?? 0;
const read = (world, town, at) => {
  const post = world._livingWorld?.orchards?.[town];
  return post?.day === day(at) ? post : { day: day(at), flowers: [], visits: 0 };
};
function publish(api, actor, run, at) {
  const world = api.world;
  const registry = world._livingWorld ??= { version: 1, markets: {}, shipments: [], news: [] };
  const board = read(world, run.town, at);
  if (!board.flowers.includes(run.kind)) {
    board.flowers.push(run.kind);
    if (board.flowers.length === crops.length)
      api.systems?.livingWorld?.publicEvent?.(actor, 'All three orchard blossoms are open. Bees will increase the harvest.', at);
  }
  board.visits++;
  (registry.orchards ??= {})[run.town] = board;
  world.mutationJournal?.markMetaDirty?.();
}

function orchard({ api, actor, book, now, screen, page, open, doWork, save, honour }) {
  const s = district(actor);
  const run = book.run;
  const back = () => open();
  if (screen === 'rules') {
    const p = page('ALMANAC', 'Branches of light', 'Your own tree   /   shared pollen in each town');
    p.line(0, 'Choose a public spot within 80 steps of a plaza.', 53);
    p.line(1, 'Fetch dew 6 to 24 steps away and return to water.');
    p.line(2, 'The tree blooms in 15 to 45 seconds. Refresh to see it.');
    p.line(3, 'Pollinate locally or with a cutting. Treat the pest.');
    p.line(4, 'Pick within two minutes of pollination for extra fruit.');
    p.line(5, 'The tree survives missed harvests. Water again to regrow.');
    p.action(0, 'Pollen and weather', () => open('weather'));
    p.action(1, 'Fruit press', () => open('press'));
    return p.done(back);
  }
  if (screen === 'weather') {
    const p = page('ALMANAC', 'Orchard winds', 'Hourly growing conditions are set when you plant.');
    p.line(0, 'Rain fills the dew flask. Drought needs two trips.', 53);
    p.line(1, 'A miner can spend one stone dust as mulch in a drought.');
    p.line(2, 'Pollination shares pollen in this town until midnight UTC.');
    p.line(3, 'All three flowers together invite bees for extra fruit.');
    p.line(4, 'Bring a cutting from another tree instead of waiting.');
    p.line(5, 'The parent order changes the name in your album.');
    return p.done(() => open('rules'));
  }
  if (screen === 'album') {
    const p = page('ALBUM', 'Nine heirloom fruits', Object.keys(book.album ?? {}).length + ' of 9 crosses    /    Peak yield ' + (book.best ?? 0));
    names.forEach((cols, i) => {
      p.line(i * 2, crops[i].name + '    /    Pear, apple and fig pollen', 53);
      p.line(i * 2 + 1, cols.map((name, j) => book.album?.[name] ? name + ' x' + book.album[name] : 'Missing ' + (j + 1)).join('  ·  '));
    });
    p.text(28, 320, 'Cutting   /   ' + (crops[book.cutting]?.name ?? 'None'));
    p.text(28, 352, 'Districts harvested    ' + Object.keys(book.harvests ?? {}).length);
    return p.done(back);
  }
  if (screen === 'bees') {
    const p = page('HIVES', 'The public pollen exchange', 'P   Pear     A   Apple     F   Fig    /    UTC day');
    p.line(0, 'Three local flowers attract bees for every grower.', 53);
    sites.forEach((site, i) => {
      const row = read(api.world, site.town, now);
      const bits = ['P', 'A', 'F'].map((c, j) => row.flowers.includes(j) ? c : '-').join(' ');
      p.text(28, 186 + i * 30, site.town + '   /   ' + weather[season(site, now)] + '   /   ' + bits +
        '   /   ' + row.visits + ' pollinations', row.flowers.length === 3 ? 70 : 1153);
    });
    return p.done(back);
  }
  if (screen === 'press') {
    const p = page('PRESS', 'A travelling pantry', 'Fruit ' + basket(book) + '/30    /    Preserves ' + goods(book) + '/6');
    p.line(0, 'A snack restores up to 5 stamina. No effect at full.', 53);
    p.line(1, 'Boil three fruits for one jar usable in [convoy.');
    p.line(2, 'Cooking 50 reduces the recipe to two fruits.');
    p.line(3, 'Fruit and preserves travel with your field journal.');
    const cost = () => effectiveSkill(actor, 14) >= 50 ? 2 : 3;
    const price = cost();
    if (basket(book)) p.action(0, 'Eat one fruit', doWork(() => {
      if (!(actor.stam < actor.stamMax) || basket(book) < 1) return 'No stamina missing.';
      actor.stam = Math.min(actor.stamMax, actor.stam + 5);
      api.world.markMobileVitals?.(actor);
      book.fruit--;
      save();
      return 'A little stamina returns.';
    }, 'press'));
    if (basket(book) >= price && goods(book) < 6) p.action(1, 'Boil ' + price + ' for one jar', doWork(() => {
      if (price !== cost() || basket(book) < price || goods(book) >= 6) return 'Review the recipe again.';
      book.fruit -= price;
      book.preserves = goods(book) + 1;
      save();
    }, 'press'));
    return p.done(back);
  }
  if (!run) {
    if (screen === 'plant' && s) {
      const climate = season(s, now);
      const p = page('NURSERY', 'Choose the rootstock', s.town + '    /    ' + weather[climate] + '    /    ' + position(actor));
      const origin = point(actor);
      crops.forEach((crop, i) => {
        p.line(i * 2, crop.name + '   /   ' + crop.seconds + ' s   /   ' + crop.yield + ' fruit', 53);
        p.line(i * 2 + 1, crop.trait);
        p.action(i, 'Plant ' + crop.name, doWork(at => {
          if (district(actor) !== s || !near(actor, origin, 0) || season(s, at) !== climate)
            return 'Review this spot and weather again.';
          book.run = { town: s.town, base: point(actor), kind: i, condition: climate, flask: climate === 2,
            needed: climate === 1 ? 2 : 1, round: 1 };
          save();
          return 'Your tree stands at ' + position(actor) + '.';
        }));
      });
      return p.done(back);
    }
    const p = page('NURSERY', 'The lantern orchard', (s?.town ?? 'Outside the growing area') + '    /    Fruit ' +
      basket(book) + '/30    /    Jars ' + goods(book) + '/6');
    p.line(0, 'Choose a tree to grow on this spot in your field journal.', 53);
    p.line(1, 'Share pollen with neighbours. Breed nine kinds of fruit.');
    p.line(2, 'Fruit travels with you and can fuel a convoy.');
    p.line(3, 'Your last cutting   /   ' + (crops[book.cutting]?.name ?? 'None'));
    if (s) {
      p.line(4, 'Conditions now   /   ' + weather[season(s, now)], 70);
      p.action(0, 'Plant a tree', () => open('plant'));
    } else p.line(4, 'See Districts for plazas where trees can grow.', 70);
    p.action(1, 'Fruit press', () => open('press'));
    p.action(2, 'Pollen exchange', () => open('bees'));
    p.action(3, 'Fruit album', () => open('album'));
    return p.done();
  }
  const work = fn => doWork(at => {
    if (!near(actor, run.base, 2)) return 'Return within two steps of your tree.';
    return fn(at);
  });
  if (screen === 'retire') {
    const p = page('REPLANT', 'Take a cutting?', 'Growing another tree replaces this one.');
    p.line(0, 'The cutting carries ' + crops[run.kind].name + ' pollen to another tree.', 53);
    p.line(1, 'It replaces your previous cutting. Unpicked fruit is lost.');
    p.action(0, 'Cut and uproot', work(() => {
      book.cutting = run.kind;
      delete book.run;
      save();
      return 'Keep your cutting for another tree.';
    }));
    p.action(1, 'Abandon from afar', doWork(() => {
      delete book.run;
      save();
      return 'Tree abandoned without taking a cutting.';
    }));
    return p.done(back);
  }
  const post = read(api.world, run.town, now);
  const crop = crops[run.kind];
  const p = page('TREE', crop.name + '   /   ' + run.town, weather[run.condition] + '    /    Crop ' + run.round +
    '    /    Fruit ' + basket(book) + '/30');
  p.line(0, 'Tree   /   ' + bearing(actor, run.base), 53);
  p.action(4, 'Fruit press', () => open('press'));
  p.action(5, 'Fruit album', () => open('album'));
  p.action(6, 'Pollen exchange', () => open('bees'));
  p.action(7, 'Replace tree', () => open('retire'));
  if (!near(actor, run.base, 2)) p.line(5, 'Come within two steps to tend the tree.', 70);
  if (run.needed) {
    p.line(1, 'Water needed   ' + run.needed + '    /    Flask ' + (run.flask ? 'full' : 'empty'));
    p.line(2, 'Collect dew 6 to 24 steps away. Return to water.');
    if (!run.flask) p.action(0, 'Collect dew', doWork(() => {
      const n = distance(actor, run.base);
      if (n < 6 || n > 24) return 'Walk 6 to 24 steps from the tree on Trammel.';
      run.flask = true;
      save();
    }));
    else p.action(0, 'Water tree', work(at => {
      run.flask = false;
      if (!--run.needed) run.bloom = at + crop.seconds * 1000;
      save();
    }));
    if (run.needed > 1 && (actor._annals?.prospect?.dust ?? 0) > 0) p.action(1, 'Mulch / 1 stone dust', work(() => {
      if (!(actor._annals?.prospect?.dust > 0)) return 'No stone dust left.';
      actor._annals.prospect.dust--;
      run.needed--;
      save();
      return 'Mulch saved one watering.';
    }));
  } else if (now < run.bloom) {
    p.line(1, 'Flowers open in ' + ready(now, run.bloom) + ' seconds. Refresh to check.');
    p.line(2, 'Pruning shortens the wait at the cost of one fruit.');
    if (!run.pruned) p.action(0, 'Prune for early bloom', work(at => {
      if (at >= run.bloom) return 'The flowers have opened.';
      run.bloom = at;
      run.pruned = true;
      save();
    }));
  } else if (run.pollen == null) {
    p.line(1, 'Pollinate with your own flowers or local pollen.');
    p.line(2, 'Each pollination shares this tree’s own pollen.');
    const pollinate = (i, cutting) => work(at => {
      if (cutting) {
        if (book.cutting !== i) return 'That cutting is gone.';
        delete book.cutting;
      } else if (i !== run.kind && !read(api.world, run.town, at).flowers.includes(i)) return 'Pollen expired overnight.';
      run.pollen = i;
      run.pest = (i + run.kind + day(at) + run.round) % 3;
      run.pickedBy = at + 2 * minute;
      publish(api, actor, run, at);
      save();
    });
    crops.forEach((c, i) => {
      if (i === run.kind || post.flowers.includes(i)) p.action(i, 'Pollen / ' + c.name, pollinate(i, false));
    });
    if (book.cutting != null && book.cutting !== run.kind && !post.flowers.includes(book.cutting))
      p.action(3, 'Cutting / ' + crops[book.cutting].name, pollinate(book.cutting, true));
  } else if (run.pest != null) {
    p.line(1, pests[run.pest][0]);
    p.line(2, 'Choose a remedy. One poor choice costs one fruit.');
    pests.forEach(([, name], i) => p.action(i, name, work(() => {
      run.scar = run.pest !== i;
      delete run.pest;
      save();
      return run.scar ? 'Some fruit was lost.' : 'The crop is safe.';
    })));
  } else {
    const fruit = names[run.kind][run.pollen];
    const yieldAt = at => Math.max(1, crop.yield - Number(!!run.pruned) - Number(!!run.scar) +
      Number(at <= run.pickedBy) + Number(read(api.world, run.town, at).flowers.length === 3));
    const amount = yieldAt(now);
    p.line(1, fruit + '   /   ' + amount + ' ready');
    p.line(2, 'Freshness bonus   /   ' + ready(now, run.pickedBy) + ' s left');
    p.line(3, post.flowers.length === 3 ? 'Public hive bonus +1' : 'No hive bonus yet.');
    p.line(4, 'The tree regrows after harvest. Leave room for all fruit.');
    p.action(0, 'Pick ' + amount + ' fruit', work(at => {
      if (amount !== yieldAt(at)) return 'The yield changed. Check the tree again.';
      if (basket(book) + amount > 30) return 'Make room in your basket first.';
      book.completed++;
      book.fruit = basket(book) + amount;
      book.best = Math.max(book.best ?? 0, amount);
      const album = book.album ??= {};
      album[fruit] = (album[fruit] ?? 0) + 1;
      (book.harvests ??= {})[run.town] = true;
      keep(book, run.town + '    /    ' + fruit + '    /    ' + amount + ' fruit');
      const condition = season(sites.find(site => site.town === run.town), at);
      book.run = { town: run.town, base: run.base, kind: run.kind, round: run.round + 1,
        condition, flask: condition === 2, needed: condition === 1 ? 2 : 1 };
      save();
      if (Object.keys(album).length === 9) honour('Keeper of Nine Fruits');
      if (amount >= 6) honour('Friend of the Bees');
      if (sites.slice(0, 7).every(site => book.harvests[site.town])) honour('Orchard Pilgrim');
      return fruit + ' added to your basket.';
    }));
  }
  p.done();
}

export default function register(api) {
  return registerTrail(api, 'orchard', 'Grow trees, share pollen and brew convoy provisions.', orchard);
}
