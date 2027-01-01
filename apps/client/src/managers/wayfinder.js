import { wearable } from './field-outfits.js';
import { uint, valid, nameOf } from './wayfinder-navigation.js';

const array = (v, max) => Array.isArray(v) ? v.slice(0, max) : [];
const n = (v, max, fallback = 0, min = 0) => uint(v, max) && v >= min ? v : fallback;
const kind = value => typeof value === 'string' && /^\d{1,5}\/\d{1,5}$/.test(value) && value.split('/').every(k => uint(Number(k)));
const positive = (v, max) => uint(v, max) && v > 0;
const distinct = key => (item, i, rows) => rows.findIndex(r => r[key] === item[key]) === i;
const good = item => kind(item?.key) && nameOf(item.name);
const material = item => ({
  key: item.key, name: nameOf(item.name), qty: n(item.qty, 9999, 1, 1),
  price: n(item.price, 999999), reserve: n(item.reserve, 99999),
});

export function loadBook(raw) {
  let data;
  try { data = JSON.parse(raw); } catch { /* use local defaults */ }
  const route = v => {
    const points = array(v?.points, 64).filter(valid).map(({ x, y, map, name }) => ({ x, y, map, name: nameOf(name) || 'Site' }));
    return { points: points.filter(p => p.map === points[0].map), loop: v?.loop === true, name: nameOf(v?.name),
      pace: n(v?.pace, 20, 4, 1), stop: n(v?.stop, 3600), budget: n(v?.budget, 1440, 30, 1) };
  };
  const course = v => ({
    name: nameOf(v?.name), cap: n(v?.cap, 100000, 7000, 1),
    goals: array(v?.goals, 58).filter(g => uint(g?.id, 57) && uint(g.target, 65535))
      .filter(distinct('id')).map(({ id, target }) => ({ id, target })),
  });
  const recipe = v => ({
    name: nameOf(v?.name), yield: n(v?.yield, 9999, 1, 1), batches: n(v?.batches, 999, 1, 1),
    fee: n(v?.fee, 99), overhead: n(v?.overhead, 999999), price: n(v?.price, 999999),
    parts: array(v?.parts, 12).filter(good).filter(distinct('key')).map(material),
  });
  const saved = (values, read) => array(values, 8).map(read).filter(v => v.name).filter(distinct('name'));
  return {
    route: route(data?.route), charts: saved(data?.charts, route),
    course: course(data?.course), builds: saved(data?.builds, course),
    recipe: recipe(data?.recipe), orders: saved(data?.orders, recipe),
    prices: array(data?.prices, 256).filter(r => kind(r?.key) && positive(r.price, 999999))
      .filter(distinct('key')).map(({ key, price }) => ({ key, price })),
    stamps: array(data?.stamps, 5).filter(s => nameOf(s?.name) && positive(s.at, 8640000000000000))
      .map(s => ({ name: nameOf(s.name), at: s.at, rows: array(s.rows, 512).filter(good)
        .filter(distinct('key')).map(r => ({
          key: r.key, name: nameOf(r.name), count: n(r.count, 4294967295), stacks: n(r.stacks, 65535),
          worn: n(r.worn, 65535), bags: n(r.bags, 65535),
        })) })),
    records: array(data?.records, 3).filter(r => uint(r?.level, 2) && positive(r.score, 1000))
      .filter(distinct('level')).map(r => ({ level: r.level, score: r.score, ms: n(r.ms, Number.MAX_SAFE_INTEGER),
        walked: n(r.walked, Number.MAX_SAFE_INTEGER), pings: n(r.pings, 8) })),
    large: data?.large === true, monochrome: data?.monochrome === true,
  };
}

export function cargo(world, label) {
  const pack = world.player?.equipment?.get(21)?.serial;
  if (!pack) return null;
  const grouped = new Map(), seen = new Set();
  function add(item, worn) {
    if (!item?.serial || seen.has(item.serial) || !uint(item.itemId) || !uint(item.hue ?? 0)) return;
    seen.add(item.serial);
    const key = item.itemId + '/' + (item.hue ?? 0);
    if (!grouped.has(key)) grouped.set(key, {
      key, name: nameOf(label(item)) || 'Art ' + item.itemId,
      count: 0, worn: 0, stacks: 0, bags: new Set(),
    });
    const row = grouped.get(key);
    const amount = positive(item.amount, 65535) ? item.amount : 1;
    row.count += amount;
    if (worn) row.worn += amount;
    else {
      row.stacks++;
      row.bags.add(item.parent);
    }
  }
  for (const item of world.descendantsOf(pack)) add(item, false);
  for (const [layer, item] of world.player.equipment) if (wearable(layer)) add(item, true);
  return [...grouped.values()].map(({ bags, ...item }) => ({ ...item, bags: bags.size }));
}

// Price comparisons use the same local quotes on both sides. A missing
// quote is unknown, not zero. No query for closed containers or vendors.
export function compareCargo(now, baseline, prices) {
  const quotes = new Map(prices.map(q => [q.key, q.price]));
  const older = new Map(baseline?.rows.map(r => [r.key, r]) ?? []);
  const rows = new Map(now.map(r => [r.key, r]));
  for (const [key, r] of older) if (!rows.has(key)) rows.set(key, { key, name: r.name, count: 0, stacks: 0, bags: 0, worn: 0 });
  let value = 0, missing = 0, delta = 0;
  const changes = [...rows.values()].map(row => {
    const prev = older.get(row.key);
    const diff = baseline ? row.count - (prev?.count ?? 0) : null;
    const equipped = baseline ? row.worn - (prev?.worn ?? 0) : null;
    const price = quotes.get(row.key);
    if (!price) missing++;
    else {
      value += row.count * price;
      delta += (diff ?? 0) * price;
    }
    return { ...row, diff, equipped, price, value: price ? row.count * price : null };
  });
  return { changes, value, missing, delta: baseline ? delta : null };
}

export function project(order, pack) {
  const stocks = new Map(pack.map(row => [row.key, row.count - row.worn]));
  let possible = null, purchase = 0, used = 0;
  const parts = order.parts.map(row => {
    const stock = stocks.get(row.key) ?? 0;
    const free = Math.max(0, stock - row.reserve);
    const need = order.batches * row.qty;
    const buy = Math.max(0, need - free);
    const batches = Math.floor(free / row.qty);
    possible = possible == null ? batches : Math.min(possible, batches);
    purchase += buy * row.price;
    used += need * row.price;
    return { ...row, stock, need, free, buy, batches, left: stock + buy - need };
  });
  const units = order.batches * order.yield;
  const cost = used + order.overhead * order.batches;
  const income = Math.floor(units * order.price * (100 - order.fee) / 100);
  const breakEven = Math.ceil((cost / order.batches) * 100 / ((100 - order.fee) * order.yield));
  return { parts, possible, purchase, cost, units, income, breakEven, profit: income - cost };
}

// All internal skill values are tenths, including player-entered goals.
// A goal replaces just that base value. Untargeted skills still use budget.
export function training(plan, skills, snapshot) {
  const goals = new Map(plan.goals.map(g => [g.id, g.target]));
  const lines = plan.goals.map(({ id, target }) => {
    const s = skills.get(id);
    if (!s) return { id, target, status: 'No reading' };
    const gap = target - s.base;
    const step = Math.min(target, (Math.floor(s.base / 100) + 1) * 100);
    const status = gap === 0 ? 'Met' : gap < 0 ? s.lock === 1 ? 'Releasing' : 'Set to fall'
      : target > s.cap ? 'Above cap' : s.lock ? 'Set to rise' : 'Training';
    return { id, target, gap, step, status, base: s.base, value: s.value, cap: s.cap };
  });
  let proposed = 0;
  for (const { id, base } of skills.values()) proposed += goals.get(id) ?? base;
  for (const { id, target } of plan.goals) if (!skills.has(id)) proposed += target;
  const planned = plan.goals.reduce((sum, g) => sum + g.target, 0);
  const gain = lines.reduce((s, l) => s + Math.max(0, l.gap ?? 0), 0);
  const release = lines.reduce((s, l) => s + Math.max(0, -(l.gap ?? 0)), 0);
  const funded = lines.filter(l => l.gap > 0).sort((a,b) => a.gap - b.gap);
  const known = lines.every(l => l.gap != null);
  const free = snapshot ? plan.cap - proposed : null;
  return { lines, planned, gain, release, next: funded.find(l => l.status === 'Training'),
    free, percent: known && planned ? Math.floor(100 * (planned - gain) / planned) : null };
}

export const styles = {
  'Trail ranger': [31, 27, 38, 17, 1, 26, 21],
  'Storm caller': [25, 16, 46, 26, 42, 12, 50],
  'Harbour smith': [7, 37, 45, 4, 23, 11, 34],
  'Beast medic': [35, 2, 39, 25, 46, 26, 9],
  'Marsh scout': [21, 47, 14, 24, 48, 12, 38],
};
export const preset = name => ({ name, cap: 7000, goals: styles[name].map(id => ({ id, target: 1000 })) });
