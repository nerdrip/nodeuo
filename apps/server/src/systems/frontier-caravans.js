// Player freight shares the Vesper–Minoc post road and the live market
// balances. At most one outbound convoy per end. Only a paid manifest can
// remove stock and its terminal transition immediately retires the order.
import { adjustMarket, relieveMinoc, reportMarket } from './living-markets.js';
import { northRoad } from './living-courier.js';
import { remember, honour } from './living-legends.js';
import {
  action,
  alive,
  approach,
  cancel,
  changed,
  citizen,
  clean,
  distance,
  freeNpc,
  inform,
  ledger,
  link,
  mark,
  online,
  pay,
  point,
  receive,
  release,
  screen,
  stand,
  traveller,
  where,
} from './frontier-common.js';

const practice = Array.from({ length: 43 }, (_, i) =>
  point(5782 - Math.max(0, i - 20), 1132 + Math.min(i, 20)),
);
const goods = ['iron', 'timber', 'mandrake', 'cloth', 'wheat'];
const road = (lab) => (lab ? practice : northRoad);
const ends = (lab) => (lab ? ['Green Acres', 'Moonwell depot'] : ['Vesper', 'Minoc']);
const orders = (w) => w._livingWorld?.frontier?.convoys ?? [];
const price = (units) => 14 + units * 2;
const supply = (w, town, i) => w._livingWorld?.markets?.[town + ':' + i]?.stock ?? 65;
const location = (route, c, offset = 0) => {
  const index = Math.min(route.length - 1, c.step + offset);
  return route[c.reverse ? route.length - 1 - index : index];
};
const driver = (w, c) => {
  const m = w.mobiles.get(c.driver);
  return freeNpc(m) && m.kind === 'frontier-coach' && alive(m) ? m : null;
};
function depot(actor, route) {
  if (
    distance(actor, route[0]) <= 6 &&
    Math.abs(actor.z - (stand(route[0].x, route[0].y, actor.z)?.z ?? Infinity)) <= 6
  )
    return 0;
  const back = route.at(-1);
  return distance(actor, back) <= 6 &&
    Math.abs(actor.z - (stand(back.x, back.y, actor.z)?.z ?? Infinity)) <= 6
    ? 1
    : -1;
}
function rush(c, route) {
  return Math.floor((100 * c.step) / (route.length - 1)) + '%   /   ' + c.late + ' s late';
}
function chooseCargo({ world: w, lab }, actor, req) {
  const route = road(lab);
  const origin = depot(actor, route);
  if (origin < 0) return null;
  const towns = ends(lab),
    from = towns[origin],
    to = towns[1 - origin];
  if (!Number.isInteger(req.good))
    return screen(
      'Load the wagon',
      from + '   /   ' + to,
      [
        'Choose a cargo. The number is the stock at departure.',
        'The order reserves real supplies until it arrives.',
        'Keep pace with the driver for an escort wage.',
      ],
      [
        ...goods.map((name, i) =>
          link(name + '   /   ' + supply(w, from, i), 'caravan', { page: 'cargo', good: i }),
        ),
        cancel('caravan'),
      ],
    );
  const i = req.good;
  return screen(
    'Seal the manifest',
    from + '   /   ' + to,
    [
      'Cargo   ·   ' + goods[i] + '    /    stores ' + supply(w, from, i) + '  →  ' + supply(w, to, i),
      'Freight costs 14 gp plus 2 gp per unit.',
      'Sale pays 2 gp per unit plus 8 gp, before delays.',
      'Short supply and a maintained road earn bonuses.',
      'The escort can earn a further 12 gp.',
      'Wages and proceeds go to Collect in this book.',
    ],
    [10, 20]
      .map((units) =>
        action('Send ' + units + '   /   ' + price(units) + ' gp', 'dispatch', { origin, units, good: i }),
      )
      .concat(cancel('caravan')),
  );
}
export function caravanView(env, actor, req, now) {
  const { world: w, lab } = env;
  const route = road(lab),
    [a, b] = ends(lab);
  const f = w._livingWorld?.frontier;
  const rows = orders(w);
  const place = depot(actor, route);
  const funds = actor._annals?.frontier?.funds ?? 0;
  if (req.page === 'cargo') {
    const cargo = chooseCargo(env, actor, req);
    if (cargo) return cargo;
  }
  const lines = [
    a + '   ' + where(route[0]) + '   /   ' + b + '   ' + where(route.at(-1)),
    'Road   ' + (f?.roadUntil > now ? 'maintained' : 'unpaved') + '    ·    Collectable   ' + funds + ' gp',
  ];
  const actions = [];
  if (place >= 0) {
    actions.push(link('Choose freight', 'caravan', { page: 'cargo' }));
    if (!(f?.roadUntil > now)) actions.push(action('Pave road   /   25 gp', 'invest', { origin: place }));
  } else lines.push('Visit either depot in Trammel to send a wagon.');
  if (funds) actions.push(action('Collect ' + funds + ' gp', 'collect'));
  if (!rows.length) lines.push('No wagons in transit. Guides can sign on at the cart.');
  for (const c of rows) {
    const m = driver(w, c) ?? location(route, c);
    lines.push('#' + c.id + '  ' + c.units + ' ' + goods[c.good] + ' to ' + c.to + '    ·    ' + where(m));
    lines.push(
      rush(c, route) +
        '   /   ' +
        (c.guide ? 'Guide ' + c.guideName + '   ' + c.covered + ' steps' : 'Hiring'),
    );
    if (!c.guide) actions.push(action('Guide #' + c.id + '   /   12 gp', 'guide', { id: c.id }));
    if (c.guide === actor.serial) actions.push(action('Leave #' + c.id, 'leave', { id: c.id }));
  }
  actions.push(link('Refresh', 'caravan'), link('Road log', 'caravan', { page: 'log' }));
  if (req.page === 'log')
    return screen(
      'Freight ledger',
      a + '   /   ' + b,
      f?.roadLog?.length ? f.roadLog : ['First delivery pending.'],
      [cancel('caravan')],
    );
  return screen('Northern caravans', place < 0 ? 'On the road' : 'At ' + ends(lab)[place], lines, actions);
}
export function caravanAct(env, actor, req, now) {
  const { world: w, lab } = env,
    f = ledger(w),
    route = road(lab);
  const rows = (f.convoys ??= []);
  const crew = citizen(actor);
  if (req.op === 'collect') {
    const amount = Math.min(crew.funds ?? 0, 60_000);
    if (!amount || !receive(w, actor, amount)) return 'Check your pay and backpack space.';
    crew.funds -= amount;
    mark(w, actor);
    return 'Collected ' + amount + ' gp.';
  }
  if (req.op === 'guide' || req.op === 'leave') {
    const c = rows.find((v) => v.id === req.id);
    if (!c) return 'That wagon has finished.';
    if (req.op === 'leave' && c.guide === actor.serial) {
      c.guide = null;
      c.covered = 0;
      changed(w);
      return 'You left the convoy.';
    }
    if (
      req.op !== 'guide' ||
      c.guide ||
      rows.some((v) => v.guide === actor.serial) ||
      distance(actor, driver(w, c)) > 6
    )
      return 'Stand by an unhired driver.';
    c.guide = actor.serial;
    c.guideName = clean(actor.name, 16);
    c.away = 0;
    changed(w);
    return 'Stay within 7 tiles for at least 60% of the road.';
  }
  const origin = depot(actor, route);
  if (origin < 0 || origin !== req.origin) return 'Return to the same depot.';
  if (req.op === 'invest') {
    if (f.roadUntil > now) return 'This road was already improved.';
    if (!pay(w, actor, 25)) return 'You need 25 gp.';
    f.roadUntil = now + 3_600_000;
    reportMarket(w, ends(lab)[origin], clean(actor.name) + ' funded road upkeep for an hour.', now);
    return 'Improved roads reduce delays and raise proceeds.';
  }
  if (req.op !== 'dispatch' || !goods[req.good] || ![10, 20].includes(req.units)) return 'Unknown manifest.';
  if (rows.some((c) => c.owner === actor.serial || c.reverse === origin) || crew.nextFreight > now)
    return 'Wait for the next departure.';
  const { good, units } = req,
    from = ends(lab)[origin],
    to = ends(lab)[1 - origin];
  if (supply(w, from, good) < units || supply(w, to, good) > 100 - units)
    return 'There is not enough stock or space at the destination.';
  const p = origin ? route.at(-1) : route[0];
  const start = stand(p.x, p.y, actor.z);
  if (!start) return 'The road is closed.';
  const lead = traveller(w, start, 'Merrin the carter', 'coach', 401, [
    [3, 0x170b, 0x21c],
    [6, 0x1714, 0x489],
    [22, 0x1f03, 0x59d],
    [20, 0x1515, 0x489],
  ]);
  let pack,
    paid = false;
  try {
    pack = traveller(w, start, 'Freight to ' + to, 'mule', 0x123);
    if (!pay(w, actor, price(units))) return 'You need ' + price(units) + ' gp.';
    paid = true;
  } finally {
    if (!paid) {
      release(w, lead, 'coach');
      release(w, pack, 'mule');
    }
  }
  const c = {
    id: f.next++,
    from,
    to,
    reverse: origin,
    good,
    units,
    owner: actor.serial,
    step: 0,
    driver: lead.serial,
    mule: pack.serial,
    at: now,
    late: 0,
    stuck: 0,
    covered: 0,
    guide: null,
  };
  rows.push(c);
  crew.nextFreight = now + (lab ? 20_000 : 300_000);
  mark(w, actor);
  adjustMarket(w, from, good, -units, now);
  reportMarket(
    w,
    from,
    'Wagon #' + c.id + ' is carrying ' + units + ' ' + goods[good] + ' to ' + to + '.',
    now,
  );
  return 'Wagon #' + c.id + ' is hiring. Sign on before departure.';
}
function bookWages(w, id, amount, text, now) {
  const player = w.mobiles.get(id);
  if (!player?.isPlayer) return;
  const record = citizen(player);
  record.funds = (record.funds ?? 0) + amount;
  remember(w, player, text, now);
  inform(player, text + ' Use [caravan to collect.');
}
function finish(env, c, now, failed) {
  const { world: w, lab } = env,
    f = ledger(w);
  f.convoys.splice(f.convoys.indexOf(c), 1);
  const stock = supply(w, c.to, c.good);
  const sold = failed ? 0 : Math.min(c.units, 100 - stock);
  const payment = failed
    ? price(c.units)
    : 2 * sold +
      Math.max(
        0,
        8 + Math.min(10, Math.max(0, 50 - stock)) + (f.roadUntil > now ? 4 : 0) - Math.floor(c.late / 4),
      );
  const note =
    '#' +
    c.id +
    '   ' +
    (failed ? 'Recalled to ' + c.from : sold + ' ' + goods[c.good] + ' at ' + c.to) +
    '   /   ' +
    payment +
    ' gp';
  if (sold > 0) {
    adjustMarket(w, c.to, c.good, sold, now);
    relieveMinoc(w, c.to, c.good, sold, now, w.mobiles.get(c.owner), env.dayNight);
  }
  if (sold < c.units) adjustMarket(w, c.from, c.good, c.units - sold, now);
  bookWages(w, c.owner, payment, note, now);
  if (!failed && c.guide && c.covered >= (road(lab).length - 1) * 0.6) {
    bookWages(w, c.guide, 12, 'Escorted wagon #' + c.id + ' for 12 gp.', now);
    const guide = w.mobiles.get(c.guide);
    if (guide?.isPlayer) honour(w, guide, 'Keeper of the road', now);
  }
  (f.roadLog ??= []).unshift(note);
  f.roadLog.length = Math.min(6, f.roadLog.length);
  reportMarket(w, c.to, note, now);
  release(w, w.mobiles.get(c.driver), 'coach');
  release(w, w.mobiles.get(c.mule), 'mule');
}
export function travelCaravans(env, now) {
  const { world: w, dayNight, lab } = env;
  if (!orders(w).length) return;
  const route = road(lab);
  for (const c of [...orders(w)]) {
    // The scheduler already runs once per second. Allow for a slightly early
    // callback so a 999 ms step doesn't halve a convoy's cruising speed.
    if (now - c.at < 900 || (!c.step && !c.stuck && now - c.at < 5000)) continue;
    const lead = driver(w, c),
      mule = w.mobiles.get(c.mule);
    if (!lead || !freeNpc(mule) || !alive(mule) || mule.kind !== 'frontier-mule' || c.stuck >= 45) {
      finish(env, c, now, true);
      continue;
    }
    c.at = now;
    const guide = w.mobiles.get(c.guide);
    const guiding =
      online(w, guide) && alive(guide) && distance(guide, lead) <= 7 && Math.abs(guide.z - lead.z) <= 8;
    if (c.guide) {
      c.away = guiding ? 0 : c.away + 1;
      if (c.away > 15) {
        c.guide = null;
        c.covered = 0;
        inform(guide, 'The caravan continued without you.');
      }
    }
    const storm = [1, 3].includes(dayNight?.weatherKind);
    const maintained = ledger(w).roadUntil > now;
    const interval = (storm ? 3 : 8) * (maintained ? 3 : 1);
    if (!guiding && (c.late + c.step + 1) % interval === 0) {
      c.late++;
      changed(w);
      continue;
    }
    const prev = point(lead.x, lead.y, lead.z);
    const target = location(route, c, c.detour ?? 1);
    if (distance(mule, lead) > 3) {
      if (!approach(w, mule, lead)) c.stuck++;
      c.late++;
    } else if (approach(w, lead, target)) {
      approach(w, mule, prev);
      c.stuck = 0;
      if (distance(lead, target) === 0) {
        const n = Math.min(route.length - 1 - c.step, c.detour ?? 1);
        c.step += n;
        if (guiding) c.covered += n;
        delete c.detour;
      }
    } else {
      c.late++;
      c.stuck++;
      c.detour = Math.min(6, (c.detour ?? 1) + 1);
    }
    if (c.step >= route.length - 1) finish(env, c, now, false);
    changed(w);
  }
}
