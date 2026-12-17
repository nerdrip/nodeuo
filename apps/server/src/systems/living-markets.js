// Town stocks belong to the shard. No prices or inventories are ever
// accepted from a gump. A tiny district model runs even in sleeping sectors.
import { district } from './housing/magincia-plants.js';
import { lineOfSight } from '../world/los.js';
import { inRange, inWorldLayer, nearbyMobiles } from '../world/visibility.js';
import { childrenOf, destroyItem } from '../world/items.js';
import { resolveBackpack, notifyInventory } from './economy/market-delivery.js';
import { createCitizens } from './living-citizens.js';
import { regionalStorm } from './regional-weather.js';
import { residentResponse,districtState } from './realm-district.js';
import { residentPlan } from './living-routines.js';
import { travelRoad, roadReport } from './living-courier.js';

const WINDOW = 90_000;
const CAPACITY = 100;
const BASE = 65;
const TAX_THRESHOLD = 40;
const SHORT = 24;
const PORTS = ['Britain', 'Minoc', 'Vesper', 'Magincia', 'Trinsic', 'Yew', 'Moonglow'];
const GOODS = [
  { name: 'iron ingots', art: 0x1bf2, kinds: 'blacksmith armorer tinker jeweler mason arms_dealer gargish_armorer' },
  { name: 'logs', art: 0x1bdd, kinds: 'carpenter shipwright bowyer cartographer' },
  { name: 'mandrake roots', art: 0x0f86, kinds: 'mage alchemist scribe herbalist potion_seller scholar' },
  { name: 'bolts of cloth', art: 0x1766, kinds: 'tailor weaver cobbler furtrader' },
  { name: 'wheat', art: 0x1ebd, kinds: 'baker provisioner butcher innkeeper barkeeper tavernkeeper fisherman' },
];
const TRADES = new Map(GOODS.flatMap((good, i) => good.kinds.split(' ').map(k => [k, i])));
export const marketTrade = kind => TRADES.get(kind);
// Old stacks can have no definition. New stacks must identify the material,
// since unrelated quest and scripted objects can share the same graphic.
const RAW_MATERIALS = [
  ['ingot-iron', 'iron-ingot', 'IronIngot'], ['logs', 'log', 'log-oak', 'Log'],
  ['mandrake-root', 'reagent-mandrake', 'MandrakeRoot'], ['cloth-bolt', 'bolt-of-cloth', 'BoltOfCloth'],
  ['wheat', 'wheat-sheaf', 'WheatSheaf'],
];
const HOURS = [
  [0, 'At home', 'Resting before the morning bell.', 1, -3],
  [6, 'Breakfast', 'Meeting the household at the bakehouse.', -3, 1],
  [7, 'Market', 'Collecting materials for the workshop.', 4, 2],
  [8, 'At the counter', 'Serving customers and taking orders.', 0, 0],
  [12, 'Workshop', 'Filling the morning orders.', 1, 1],
  [16, 'Afternoon delivery', 'Delivering finished goods to the quartermaster.', 4, -2],
  [17, 'At the counter', 'Closing the last orders of the day.', 0, 0],
  [19, 'Supper', 'Gathering news from the tavern.', -4, -2],
  [22, 'At home', 'Resting before the morning bell.', 1, -3],
];
const DELIVERY_SIZE = 5;
const IRON_ROUTE = ['Minoc', 'Britain', 'Green Acres'];
const RELIEF_TARGET = 20;
const busy = new WeakSet();
const distance = (a, b) => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));
const living = m => m && !m.dead && !m.ghost && m.hp > 0;
const memory = (npc, actor) => npc?._customerHistory?.get?.(actor?.serial);
const eligible = m => living(m) && !m.client && !m.isPlayer && !m.hidden && !(m.flags & 0x80)
  && !m.playerVendor && !m.controlMaster && TRADES.has(m.vendorKind);

export function townOf(p) {
  if ((p.map === 0 || p.map === 1) && p.x >= 5632 && p.x < 5888 && p.y >= 1024 && p.y < 1280) {
    return p.map ? 'Green Acres' : 'Green Acres West';
  }
  return district(p);
}

function newMarket(now) {
  return { stock: BASE, updated: now, revision: 0, quietUntil: 0 };
}
function marketKey(town, index) {
  return town + ':' + index;
}
function supply(world, town, index) {
  return world._livingWorld?.markets?.[marketKey(town, index)]?.stock ?? BASE;
}
export function quote(stock) {
  return {
    // No sellback premium. Price pressure applies only on new purchases.
    pricePct: stock < TAX_THRESHOLD ? Math.ceil((TAX_THRESHOLD - stock) * 0.75) : 0,
    restockPct: !stock ? 0 : stock < TAX_THRESHOLD ? Math.max(25, stock * 2) : stock > 80 ? 125 : 100,
  };
}
// A blockade limits incoming supplies without deleting goods players have
// already delivered. Time and relief both work while the sector is asleep.
function shortage(world, now) {
  const crisis = world._livingWorld?.ironCrisis;
  return crisis?.until > now ? crisis : null;
}
export function minocStatus(world, now) {
  const crisis = shortage(world, now);
  return { active: !!crisis, until: crisis?.until ?? 0, surchargePct: crisis?.remaining ?? 0,
    remaining: crisis?.remaining ?? 0, target: RELIEF_TARGET, towns: [...IRON_ROUTE] };
}
function setMinocShortage(world, active, now, supplied = false) {
  if (active && !shortage(world, now)) {
    book(world).ironCrisis = { until: now + 30 * 60_000, remaining: RELIEF_TARGET };
    delete world._livingWorld.ironRelitAt;
    for (const town of IRON_ROUTE) {
      write(world, town, 'The Minoc iron road is blocked. Bring iron to a smith with [townlife or escort freight to Minoc.', now);
    }
  } else if (!active && world._livingWorld?.ironCrisis) {
    if (supplied && shortage(world, now)) world._livingWorld.ironRelitAt = now;
    delete world._livingWorld.ironCrisis;
    for (const town of IRON_ROUTE) write(world, town, 'The iron road has reopened. The smiths have lifted the emergency levy.', now);
  }
  return minocStatus(world, now);
}
export function relieveMinoc(world, town, index, units, now, actor, dayNight) {
  if (index !== 0 || !IRON_ROUTE.includes(town) || !Number.isSafeInteger(units) || units < 1) return;
  const crisis = shortage(world, now);
  if (!crisis) return;
  crisis.remaining = Math.max(0, crisis.remaining - units);
  const name = actor?.isPlayer && String(actor.name ?? '').replace(/[<>{}\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/gu, '').trim().slice(0, 24);
  if (name) {
    const names = crisis.suppliers ??= [];
    if (names.length < 4 && !names.includes(name)) names.push(name);
  }
  if (crisis.remaining) {
    write(world, town, 'Iron relief received. Another ' + crisis.remaining + ' ingots will reopen the road.', now);
    return;
  }
  setMinocShortage(world, false, now, true);
  const hour = dayNight?.hourOfDay?.(now);
  if (Number.isFinite(hour) && dayNight.cyclePeriodMs > 0) {
    const queue = world._livingWorld.ironEditions ??= [];
    queue.push({
      due: now + ((hour < 6 ? 6 : 30) - hour) / 24 * dayNight.cyclePeriodMs,
      text: 'Morning edition / The fires of Minoc burn again.' +
        (crisis.suppliers?.length ? ' Iron supplied by ' + crisis.suppliers.join(', ') + '.' : ''),
    });
    if (queue.length > 12) queue.shift();
  }
}
function stockView(world, town, index, stock = supply(world, town, index), now = Date.now()) {
  const conditions = quote(stock);
  if (index === 0 && IRON_ROUTE.includes(town)) {
    const pressure = shortage(world, now)?.remaining ?? 0;
    conditions.pricePct = Math.min(30, conditions.pricePct + pressure);
    conditions.restockPct *= 1 - pressure / (2 * RELIEF_TARGET);
  }
  if (world._festivals?.works?.[town]?.beacon?.complete) conditions.restockPct *= 1.25;
  return { town, resource: GOODS[index].name, stock, capacity: CAPACITY, ...conditions };
}
function book(world) {
  return world._livingWorld ??= { version: 1, markets: {}, shipments: [], news: [] };
}
function write(world, town, text, now, relay = false) {
  const ledger = book(world);
  const rows = ledger.news;
  const row = { town, text, at: now, ...(relay ? { relay } : {}) };
  rows.unshift(row);
  if (rows.length > 40) rows.pop();
  const archive = (ledger.chronicles ??= {})[town] ??= [];
  archive.unshift({ text, at: now });
  if (archive.length > 32) archive.pop();
  world.mutationJournal?.markMetaDirty?.();
}

function change(world, town, index, units, now) {
  const registry = book(world);
  const row = registry.markets[marketKey(town, index)] ??= newMarket(now);
  const old = row.stock;
  row.stock = Math.max(0, Math.min(CAPACITY, old + units));
  if (old === row.stock) return row;
  // Time spent at equilibrium must not heal the next shortage instantly.
  if (old === BASE) row.updated = now;
  row.revision++;
  if (row.quietUntil <= now && (old > SHORT) !== (row.stock > SHORT)) {
    const news = row.stock <= SHORT
      ? 'Urgent call for ' + GOODS[index].name + '. Visit the workshops.'
      : 'New supplies of ' + GOODS[index].name + ' have eased the shortage.';
    write(world, town, news, now);
    row.quietUntil = now + WINDOW;
  }
  world.mutationJournal?.markMetaDirty?.();
  return row;
}

function idleStock(world, town, index, now) {
  const row = world._livingWorld?.markets?.[marketKey(town, index)];
  if (!row) return;
  // Elapsed windows instead of a catch-up loop on a restarted shard.
  // Even the largest imbalance resolves within this many windows. Collapse
  // a long restart into one mutation and discard elapsed time at equilibrium.
  const elapsed = Math.floor((now - row.updated) / WINDOW);
  const windows = Math.min(elapsed, Math.ceil(CAPACITY / 3));
  if (windows <= 0 || row.stock === BASE) return;
  row.updated += elapsed * WINDOW;
  const direction = Math.sign(BASE - row.stock);
  const perWindow = direction > 0 && world._farming?.markets?.[town]?.until > now ? 6 : 3;
  change(world, town, index, direction * Math.min(Math.abs(BASE - row.stock), perWindow * windows), now);
}

// The same cargo is reserved exactly once at departure. A town can receive
// one consignment per material at a time. No routes lead out of GM Land.
function dispatch(world, town, index, now) {
  const registry = world._livingWorld;
  if (!PORTS.includes(town) || supply(world, town, index) > SHORT
    || registry.shipments.some(s => s.to === town && s.index === index)) return;
  const from = PORTS.find(other => other !== town && supply(world, other, index) >= BASE);
  if (!from) return;
  change(world, from, index, -12, now);
  registry.shipments.push({ from, to: town, index, amount: 12, arrival: now + WINDOW });
  write(world, from, 'A caravan of ' + GOODS[index].name + ' has left for ' + town + '.', now);
}

function reasons(world, npc, row, hour, now, dayNight) {
  // Merchants do not all file out of the market on the same second.
  const advance = npc.serial % 4 * 8;
  const slot = HOURS.findLastIndex(([start]) => hour + advance / 60 >= start);
  let [, activity, reason, dx, dy] = HOURS[slot];
  if ((npc._artisan?.shelterUntil ?? 0) > now) {
    [activity, reason, dx, dy] = ['Taking shelter', 'An attack interrupted work.', 1, -3];
  } else if (hour >= 6 && hour < 22) {
    if (([1, 3].includes(dayNight?.weatherKind) && dayNight.weatherIntensity > 20) || regionalStorm(world, npc, now)) {
      [activity, reason, dx, dy] = ['Taking shelter', 'A storm has stopped deliveries.', 0, 0];
    } else if (row.town === 'Minoc' && npc.vendorKind === 'blacksmith' && shortage(world, now)) {
      [activity, reason, dx, dy] = ['Waiting for iron', 'The fires are banked. Bring iron to reopen the road.', 0, 0];
    } else if (row.town === 'Minoc' && npc.vendorKind === 'blacksmith' && now - world._livingWorld?.ironRelitAt < 90_000) {
      [activity, reason, dx, dy] = ['Relighting the forge', 'The last shipment has arrived.', 0, 0];
    } else if (world._livingWorld?.lastDelivery?.until>now && world._livingWorld.lastDelivery.town===row.town && world._livingWorld.lastDelivery.resource===row.resource) {
      [activity, reason, dx, dy] = ['Unpacking freight', 'Tomas has just delivered '+row.resource+'.', 1, 0];
    } else if (row.stock <= SHORT) {
      [activity, reason, dx, dy] = ['Collecting supplies', 'A shortage of ' + row.resource + ' interrupted work.', 3, 3];
    }
  }
  const anchor = npc._artisan?.home;
  const home = anchor?.map === npc.map && distance(anchor, npc) < 16 ? anchor : npc;
  const next = HOURS[slot + 1] ?? HOURS[1];
  return {
    activity, reason, destination: { x: home.x + dx, y: home.y + dy, z: home.z, map: home.map },
    next: String(next[0] - (advance ? 1 : 0)).padStart(2, '0') + ':' +
      String((60 - advance) % 60).padStart(2, '0') + ' ' + next[1],
  };
}

function customer(world, npc, actor, field, now) {
  const records = npc._customerHistory ??= new Map();
  const entry = records.get(actor.serial) ?? {};
  records.delete(actor.serial);
  entry[field] = Math.min(1_000_000, (entry[field] ?? 0) + 1);
  entry.lastSeen = now;
  if (field === 'supplies') entry.lastSupply = now;
  if (field === 'assaults') entry.lastAssault = now;
  if (field === 'crimes') entry.lastCrime = now;
  records.set(actor.serial, entry);
  while (records.size > 256) records.delete(records.keys().next().value);
  world.markEntityProperties?.(npc, 'mobile');
}
function relationship(npc, actor, now) {
  const entry = memory(npc, actor);
  if (entry?.lastAssault > now - 60 * 60_000 && entry.lastAssault >= (entry.lastSupply ?? 0)) return 'Wary';
  if (entry?.lastCrime > now - 60 * 60_000 && entry.lastCrime >= (entry.lastSupply ?? 0)) return 'Witness';
  if (entry?.supplies >= 3) return 'Patron';
  if (entry?.supplies) return 'Supplier';
  if (entry?.buys >= 2) return 'Regular';
  return 'Newcomer';
}
function discount(relation) {
  return relation === 'Patron' ? 10 : relation === 'Supplier' ? 5 : 0;
}

function localLevy(world,npc,tariff,relation,now) {
  const phase=districtState(world,npc,now)?.phase;
  return phase==='festival'?0:Math.max(0,tariff+(phase==='occupied'?8:0)-discount(relation));
}

export function resourceStack(world, actor, index, serial) {
  const pack = resolveBackpack(world, actor);
  if (!pack) return null;
  for (const item of childrenOf(world, pack.serial)) {
    const canonicalBolt = index === 3 && item.itemId === 0x0f95 &&
      (item.definitionId === 'BoltOfCloth' || item.definitionId === 'bolt-of-cloth');
    if (item.parent !== pack.serial || (serial != null && item.serial !== serial)
      || (item.itemId !== GOODS[index].art && !canonicalBolt) || item.hue || item.amount < DELIVERY_SIZE
      || (item.definitionId && !RAW_MATERIALS[index].includes(item.definitionId))
      || item.script || item.questItem || item.isQuestItem || item.questId
      || item.layer || item.lockedDown || item.gumpId || item.movable === false || item.blessed
      || item.insured || item.accountBound || item.newbied || item._artifact || item._legend
      || world._childrenByParent?.get(item.serial)?.size) continue;
    return item;
  }
  return null;
}
function canServe(world, actor, npc) {
  return living(actor) && actor?.client?.mobile === actor && !actor.client._closed
    && world.mobiles.get(actor.serial) === actor && eligible(npc)
    && inRange(actor, npc, 3) && inWorldLayer(actor, npc)
    && Math.abs(actor.z - npc.z) <= 8 && lineOfSight(actor.map, actor, npc);
}

export function createMarkets({ world, dayNight }) {
  const hourAt = now => dayNight?.hourOfDay?.(now) ?? 12;
  const citizens = createCitizens({ world, eligible, townOf, book, write, goods: GOODS, trades: TRADES,
    supply, change, resourceStack, canServe, customer, hourAt });
  const freight = {
    load({ from, to }, now) {
      if (citizens.event(to, now)?.key === 'war' || citizens.event(from, now)?.key === 'war') return null;
      // Local specialities take priority unless another material is scarce.
      let index = from === 'Minoc' ? 0 : 1;
      for (let i = 0; i < GOODS.length; i++) {
        if (supply(world, to, i) < supply(world, to, index) && supply(world, from, i) >= BASE) index = i;
      }
      if (supply(world, from, index) < BASE || supply(world, to, index) > BASE) return null;
      change(world, from, index, -5, now);
      return { index, amount: 5, label: '5 ' + GOODS[index].name };
    },
    unload(route, now) {
      const { cargo, from, to } = route;
      delete route.cargo;
      if (!cargo) return 'Tomas arrived from ' + from + ' with trade papers.';
      const count = Math.min(cargo.amount, CAPACITY - supply(world, to, cargo.index));
      change(world, to, cargo.index, count, now);
      if(count)book(world).lastDelivery={town:to,resource:GOODS[cargo.index].name,until:now+90_000};
      if (count < cargo.amount) change(world, from, cargo.index, cargo.amount - count, now);
      return 'Tomas from ' + from + ' delivered ' + count + ' ' + GOODS[cargo.index].name + '.';
    },
  };

  function inspect(serial, now = Date.now(), simulatedHour, simulatedStock, brief = false) {
    const npc = world.mobiles.get(Number(serial));
    if (!eligible(npc)) return null;
    const town = townOf(npc);
    if (!town) return null;
    const hour = Number.isFinite(simulatedHour) && simulatedHour >= 0 && simulatedHour < 24
      ? simulatedHour : hourAt(now);
    const row = stockView(world, town, TRADES.get(npc.vendorKind), simulatedStock, now);
    const plan = citizens.adapt(reasons(world, npc, row, hour, now, dayNight), npc, town, now, hour, row);
    return { serial: npc.serial, name: npc.name, kind: npc.vendorKind, hour, ...row,
      ...residentResponse(world,npc,residentPlan(world, npc, plan, hour, now),now), ...(brief ? {} : { resident: citizens.portrait(npc, town, now) }) };
  }

  function tick(now = Date.now()) {
    const registry = world._livingWorld;
    if (!registry) return;
    if (registry.ironCrisis && !shortage(world, now)) setMinocShortage(world, false, now);
    for (let i = (registry.ironEditions?.length ?? 0) - 1; i >= 0; i--) {
      const edition = registry.ironEditions[i];
      if (edition.due > now) continue;
      registry.ironEditions.splice(i, 1);
      write(world, 'Minoc', edition.text, now);
    }
    citizens.tick(now);
    // At most one story per port per pulse, forwarded once. No relays
    // between the rehearsal area and the Seven Ports.
    const heard = new Set();
    for (const row of registry.news.slice()) {
      if (row.relay || row.passed || heard.has(row.town) || now - row.at < 180_000
          || now - row.at > 900_000 || !PORTS.includes(row.town)) continue;
      row.passed = true;
      heard.add(row.town);
      write(world, PORTS[(PORTS.indexOf(row.town) + 1) % PORTS.length],
        'From ' + row.town + ' — ' + row.text, now, true);
    }
    const due = registry.shipments.filter(s => s.arrival <= now);
    if (due.length) {
      registry.shipments = registry.shipments.filter(s => s.arrival > now);
      world.mutationJournal?.markMetaDirty?.();
    }
    for (const shipment of due) {
      const { from, to, index, amount } = shipment;
      const delivered = Math.min(CAPACITY - supply(world, to, index), amount);
      change(world, to, index, delivered, now);
      if (delivered < amount) change(world, from, index, amount - delivered, now);
      write(world, to, 'Caravan from ' + from + ' delivered ' + delivered + ' ' + GOODS[index].name + '.', now);
    }
    for (const town of [...PORTS, 'Green Acres', 'Green Acres West']) {
      for (let i = 0; i < GOODS.length; i++) {
        idleStock(world, town, i, now);
        if (citizens.event(town, now)?.key !== 'war') dispatch(world, town, i, now);
      }
    }
  }

  function marketEvent(npc, actor, amount, given, now = Date.now(), gold = 0) {
    if (!eligible(npc) || !(amount > 0)) return;
    const town = townOf(npc);
    if (!town) return;
    const i = TRADES.get(npc.vendorKind);
    const minocSale = !given && town === 'Minoc' && i === 0 && supply(world, town, i) > SHORT;
    const row = change(world, town, i, given ? amount : -Math.min(15, amount), now);
    if (row.stock !== BASE && row.updated < now - WINDOW) row.updated = now;
    if (given) customer(world, npc, actor, 'supplies', now);
    if (actor?.isPlayer) citizens.exchange(npc, actor, amount, gold, given, now);
    else world.markEntityProperties?.(npc, 'mobile');
    if (!given && i === 4 && row.stock <= SHORT) citizens.begin(town, 'fever', now);
    // Only a real sale crossing the critical threshold opens this order.
    // Administrative stock edits, idle catch-up and repeated tiny purchases
    // cannot keep extending a blockade. The lab runs its own siege script.
    if (minocSale && row.stock <= SHORT
      && actor?.isPlayer && process.env.UO_LAB_CHILD !== '1' && process.env.UO_MINOC_SUPPLY !== '0'
      && !(row.nextOrderAt > now) && !shortage(world, now)) {
      row.nextOrderAt = now + 90 * 60_000;
      setMinocShortage(world, true, now);
    }
  }

  function injured(event) {
    const { victim, attacker, amount } = event;
    citizens.incident(event);
    if (!(amount > 0) || !eligible(victim) || !attacker || victim === attacker || !townOf(victim)) return;
    const now = Date.now();
    const state = victim._artisan ??= {};
    if (state.shelterUntil > now) return;
    state.shelterUntil = now + 60_000;
    if (attacker.isPlayer) customer(world, victim, attacker, 'assaults', now);
    change(world, townOf(victim), TRADES.get(victim.vendorKind), -12, now);
    write(world, townOf(victim), 'An attack disrupted the ' + GOODS[TRADES.get(victim.vendorKind)].name + ' trade.', now);
    world.mutationJournal?.markMetaDirty?.();
  }

  return {
    inspect, tick, injured,
    setMinocShortage(active, now = Date.now()) { return setMinocShortage(world, active === true, now); },
    recoverMinocShipment(now = Date.now()) { return setMinocShortage(world, false, now, true); },
    minocStatus(now = Date.now()) { return minocStatus(world, now); },
    witness(actor, now) {
      const town = townOf(actor);
      if (!town || !actor.isPlayer || actor.hidden || (actor.flags & 0x80) || world.mobiles.get(actor.serial) !== actor) return;
      let left = 12;
      for (const npc of nearbyMobiles(world, actor, actor, 8)) {
        if (!eligible(npc) || Math.abs(actor.z - npc.z) > 8 || townOf(npc) !== town ||
          memory(npc, actor)?.lastCrime > now - 10_000 || !lineOfSight(actor.map, npc, actor)) continue;
        customer(world, npc, actor, 'crimes', now);
        if (!--left) break;
      }
    },
    travel(now = Date.now()) {
      citizens.play(now);
      if (process.env.UO_LAB_CHILD === '1') return;
      if (world._onlineMobilesAuthoritative && !world._onlineMobiles.size &&
        !world._livingWorld?.road?.serial && !world._livingWorld?.freight?.serial) return;
      travelRoad(world, book(world), write, now);
      travelRoad(world, book(world), write, now, freight);
    },
    relief(actor, request, now = Date.now()) {
      if (busy.has(world)) return 'The delivery is already being checked.';
      busy.add(world);
      try {
        const commit = () => citizens.help(actor, request, now);
        return world.mutationJournal?.withWorldMeta ? world.mutationJournal.withWorldMeta(commit) : commit();
      } finally { busy.delete(world); }
    },
    provision(npc, amount, now = Date.now()) { return citizens.provision(npc, amount, now); },
    publicEvent(actor, text, now = Date.now()) {
      const town = townOf(actor);
      if (town) write(world, town, text, now);
    },
    // No calls to book(), routine() or marketEvent(): opening the admin
    // preview must not establish a home, reserve a shipment or change prices.
    forecast(serial, stock, simulatedHour) {
      const bounded = Number.isFinite(stock)
        ? Math.max(0, Math.min(CAPACITY, Math.trunc(stock))) : undefined;
      return inspect(serial, Date.now(), simulatedHour, bounded);
    },
    overview(now = Date.now()) {
      const extras = ['Green Acres', 'Green Acres West'].filter(t =>
        GOODS.some((_, i) => world._livingWorld?.markets?.[marketKey(t, i)]));
      return {
        hour: hourAt(now),
        markets: [...PORTS, ...extras].flatMap(town => GOODS.map((_, i) => stockView(world, town, i, undefined, now))),
        news: structuredClone(world._livingWorld?.news ?? []),
        shipments: structuredClone(world._livingWorld?.shipments ?? []),
        road: roadReport(world), freight: roadReport(world, true),
      };
    },
    // Work only on awake AI ticks. Keep the original counter across both
    // script reloads and restarts, unless the NPC has been relocated by a GM.
    routine(npc, now = Date.now()) {
      if (!eligible(npc) || !townOf(npc)) return null;
      const state = npc._artisan ??= {};
      if (!state.home || state.home.map !== npc.map || distance(npc, state.home) >= 16) {
        state.home = { x: npc.x, y: npc.y, z: npc.z, map: npc.map };
        world.markEntityProperties?.(npc, 'mobile');
      }
      citizens.maintain(npc, now);
      return inspect(npc.serial, now);
    },
    greeting(npc, actor, now = Date.now()) {
      if (!eligible(npc) || !townOf(npc)) return null;
      switch (relationship(npc, actor, now)) {
        case 'Wary': return 'I remember the attack. Please keep the peace.';
        case 'Witness': return 'I saw what happened. Help the workshop to earn my trust again.';
        case 'Patron': return 'My workshop thrives thanks to you. I waive ten points of the shortage levy.';
        case 'Supplier': return 'I remember your delivery. You save five points on the shortage levy.';
        default: return null;
      }
    },
    headline(town, now = Date.now()) {
      return world._livingWorld?.news?.find(r => r.town === town && r.at > now - WINDOW * 5)?.text;
    },
    purchase(npc, actor, amount, now, gold) { marketEvent(npc, actor, amount, false, now, gold); },
    restock(npc, now = Date.now()) {
      const town = townOf(npc);
      if (!town || !eligible(npc)) return 1;
      const phase=districtState(world,npc)?.phase;
      return stockView(world, town, TRADES.get(npc.vendorKind), undefined, now).restockPct / 100 *
        (phase==='occupied'?.65:phase==='festival'?1.25:1);
    },
    quote(npc, actor, rows, now = Date.now()) {
      const town = townOf(npc);
      if (!town || !eligible(npc)) return rows;
      const tariff = stockView(world, town, TRADES.get(npc.vendorKind), undefined, now).pricePct;
      const pct = localLevy(world,npc,tariff,relationship(npc,actor,now),now);
      return !pct ? rows : rows.map(r => ({ ...r, price: r.price + Math.ceil(r.price * pct / 100) }));
    },
    town(actor, selected, now = Date.now()) {
      const town = townOf(actor);
      const merchants = [];
      for (const npc of nearbyMobiles(world, actor, actor, 10)) {
        if (!eligible(npc) || Math.abs(actor.z - npc.z) > 8 || townOf(npc) !== town || !town) continue;
        merchants.push({ serial: npc.serial, name: npc.name, distance: distance(actor, npc) });
      }
      merchants.sort((a, b) => a.distance - b.distance || a.serial - b.serial);
      const npc = world.mobiles.get((merchants.find(m => m.serial === selected) ?? merchants[0])?.serial);
      const profile = npc ? inspect(npc.serial, now) : null;
      if (profile) {
        const index = TRADES.get(npc.vendorKind);
        profile.relation = relationship(npc, actor, now);
        profile.levy = localLevy(world,npc,profile.pricePct,profile.relation,now);
        profile.revision = world._livingWorld?.markets?.[marketKey(town, index)]?.revision ?? 0;
        profile.quantity = DELIVERY_SIZE;
        profile.near = canServe(world, actor, npc);
        profile.stack = resourceStack(world, actor, index)?.serial ?? null;
      }
      return { town, hour: hourAt(now), profile, merchants, road: roadReport(world), freight: roadReport(world, true),
        order: citizens.order(actor, npc, now),
        chronicle: structuredClone(world._livingWorld?.chronicles?.[town] ?? []),
        markets: town ? GOODS.map((_, i) => stockView(world, town, i, undefined, now)) : [],
        news: structuredClone((world._livingWorld?.news ?? []).filter(r => !town || r.town === town).slice(0, 4)) };
    },
    deliver(actor, request, now = Date.now()) {
      const npc = world.mobiles.get(request?.serial);
      if (busy.has(world) || !canServe(world, actor, npc)) return 'Approach the merchant in person.';
      const town = townOf(npc);
      const index = TRADES.get(npc.vendorKind);
      const row = world._livingWorld?.markets?.[marketKey(town, index)];
      if (!town || town !== request.town || town !== townOf(actor)
        || GOODS[index].name !== request.resource || request.revision !== (row?.revision ?? 0)
        || supply(world, town, index) > CAPACITY - DELIVERY_SIZE) return 'The order changed. Check the market.';
      const item = resourceStack(world, actor, index, request.stack);
      if (!item || item.serial !== request.stack) return 'That exact stack is no longer available.';
      busy.add(world);
      try {
        const commit = () => {
          item.amount -= DELIVERY_SIZE;
          if (!item.amount) destroyItem(world, item.serial);
          else world.markEntityProperties?.(item, 'item');
          marketEvent(npc, actor, DELIVERY_SIZE, true, now);
          relieveMinoc(world, town, index, DELIVERY_SIZE, now, actor, dayNight);
          notifyInventory(actor, item, !item.amount);
          return 'Delivered ' + DELIVERY_SIZE + ' ' + GOODS[index].name + '. ' + npc.name + ' will remember.';
        };
        return world.mutationJournal?.withWorldMeta ? world.mutationJournal.withWorldMeta(commit) : commit();
      } finally { busy.delete(world); }
    },
  };
}
export { book as marketBook, change as adjustMarket, write as reportMarket };
