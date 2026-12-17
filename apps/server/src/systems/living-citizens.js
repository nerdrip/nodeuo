// Private memories stay on the NPC. Only aggregate events travel between
// towns. Households and the orchestra wake with the existing vendor AI.
import { playSound, staminaUpdate } from '@uo/protocol';
import { nearbyMobiles, nearbyClients } from '../world/visibility.js';
import { destroyItem } from '../world/items.js';
import { notifyInventory } from './economy/market-delivery.js';
import { remember, honour } from './living-legends.js';

const MINUTE = 60_000;
const EVENTS = {
  mine: { title: 'The mine is under attack', index: 0, target: 15, work: 'Rebuilding the mine' },
  war: { title: 'War on the trade road', index: 1, target: 20, work: 'Fortifying the road' },
  fever: { title: 'An epidemic at the infirmary', index: 2, target: 15, work: 'Serving the infirmary' },
};
const SURNAMES = ['Saltwind', 'Reed', 'Bell', 'Greywake', 'Merrow', 'Ash', 'Ferryman', 'Harrow'];
const MUSIC = [
  [1181, 1186, 1190, 1192, 1190, 1186, 1181, 1176],
  [1028, 1033, 1040, 1038, 1033, 1026, 1028, 1028],
];
const host = npc => ['innkeeper', 'barkeeper', 'tavernkeeper'].includes(npc?.vendorKind);
const mark = (world, mob) => world.markEntityProperties?.(mob, 'mobile');
const capital = npc => 30 + (npc.serial * 17) % 70;
const surname = npc => SURNAMES[npc.serial % SURNAMES.length];
function initialise(npc, now) {
  const life = npc._artisan ??= {};
  life.coins ??= capital(npc);
  life.hunger ??= 10 + npc.serial % 30;
  life.fatigue ??= 8 + npc.serial % 20;
  life.checkpoint ??= now;
  life.household ??= surname(npc);
  return life;
}
function recollect(world, npc, text, now) {
  const life = initialise(npc, now);
  const rows = life.memories ??= [];
  if (rows[0]?.text === text && now - rows[0].at < MINUTE) return;
  rows.unshift({ text, at: now });
  if (rows.length > 6) rows.pop();
  mark(world, npc);
}

export function createCitizens({ world, eligible, townOf, book, write, goods, trades,
  supply, change, resourceStack, canServe, customer, hourAt }) {
  // At most one performance per district. No timer for each musician.
  const concerts = new Map();
  function relative(npc, field = 'kin') {
    const other = world.mobiles.get(npc._artisan?.[field]);
    return eligible(other) && townOf(other) === townOf(npc) && other !== npc ? other : null;
  }
  function link(npc, life, now) {
    if (life.visitAt > now - 5 * MINUTE) return;
    life.visitAt = now;
    let kin = relative(npc), friend = relative(npc, 'friend');
    if (!kin || !friend) {
      for (const other of nearbyMobiles(world, npc, npc, 32)) {
        if (!eligible(other) || townOf(other) !== townOf(npc)) continue;
        if (!kin && !relative(other)) {
          kin = other;
          const family = initialise(other, now);
          life.kin = other.serial;
          family.kin = npc.serial;
          family.household = life.household;
          mark(world, other);
        } else if (kin !== other && !friend) {
          friend = other;
          life.friend = other.serial;
        }
        if (kin && friend) break;
      }
    }
    if (kin && life.coins >= 15 && kin._artisan.coins < 4) {
      life.coins -= 5;
      kin._artisan.coins += 5;
      recollect(world, kin, npc.name + ' paid for a family meal.', now);
      recollect(world, npc, 'Shared five gold with ' + kin.name + '.', now);
    }
    mark(world, npc);
  }
  function event(town, now) {
    const active = world._livingWorld?.events?.[town];
    return active && active.until > now && !active.closed ? active : null;
  }
  function begin(town, key, now, attacker) {
    if (!town) return;
    const ledger = book(world);
    const all = ledger.events ??= {};
    if (all[town]?.again > now) return;
    const type = EVENTS[key];
    all[town] = { key, at: now, until: now + 20 * MINUTE, again: now + 35 * MINUTE, delivered: 0,
      instigator: attacker?.isPlayer ? attacker.serial : attacker?.controlMaster?.serial ?? attacker?.controlMaster ?? null };
    change(world, town, type.index, -35, now);
    write(world, town, type.title + '. Bring ' + type.target + ' ' + goods[type.index].name + ' to a merchant.', now);
  }
  function incident({ victim, attacker, amount, damageTypeName }, now = Date.now()) {
    if (!victim || !attacker || !(amount > 0) || victim === attacker) return;
    // The Minoc ore camps extend outside the ordinary market radius.
    const pit = victim.map === 1 && victim.x >= 2540 && victim.x <= 2640 && victim.y >= 410 && victim.y <= 540;
    // The supervised siege has its own relief order. Do not start a
    // second, differently sized order on its first combat event.
    const raid = pit && world._livingWorld?.minocRaid;
    if (raid?.key && (attacker.labWave === raid.key || victim.labWave === raid.key)) return;
    if (!pit && !victim.isPlayer && !victim.vendorKind && victim.kind !== 'miner' && victim.kind !== 'blacksmith') return;
    const town = pit ? 'Minoc' : townOf(victim);
    if (!town) return;
    const worker = victim.vendorKind || victim.kind;
    if (pit || worker === 'miner' || worker === 'blacksmith') begin(town, 'mine', now, attacker);
    else if (eligible(victim) || victim.isPlayer) {
      if (damageTypeName === 'poison') begin(town, 'fever', now, attacker);
      else if (eligible(victim) || !attacker.isPlayer) begin(town, 'war', now, attacker);
    }
    if (!eligible(victim)) return;
    const kin = relative(victim);
    if (kin) {
      if (attacker.isPlayer) customer(world, kin, attacker, 'assaults', now);
      recollect(world, kin, 'My sibling ' + victim.name + ' was attacked.', now);
      kin._artisan.shelterUntil = now + 45_000;
    }
    recollect(world, victim, 'Work stopped after an attack.', now);
  }
  function exchange(npc, actor, amount, gold, donation, now) {
    const life = initialise(npc, now);
    if (!donation) {
      life.coins = Math.min(1_000_000, life.coins + Math.max(0, Math.trunc(gold || 0)));
      life.sold = Math.min(1_000_000, (life.sold ?? 0) + amount);
      mark(world, npc);
      return;
    }
    const kin = relative(npc);
    if (kin) customer(world, kin, actor, 'supplies', now);
    recollect(world, npc, 'Received supplies for the workshop.', now);
  }
  function provision(npc, amount, now) {
    const town = townOf(npc);
    if (!eligible(npc) || !town || !Number.isInteger(amount) || amount <= 0) return amount;
    const life = initialise(npc, now);
    const index = trades.get(npc.vendorKind);
    const units = Math.min(Math.ceil(amount / 8), supply(world, town, index), Math.floor(life.coins / 2));
    if (units <= 0) return 0;
    change(world, town, index, -units, now);
    life.coins -= units * 2;
    life.used = (life.used ?? 0) + units;
    mark(world, npc);
    return Math.min(amount, units * 8);
  }
  function maintain(npc, now) {
    const life = initialise(npc, now);
    const town = townOf(npc);
    const hour = hourAt(now);
    link(npc, life, now);
    const windows = Math.floor((now - life.checkpoint) / MINUTE);
    if (windows > 0) {
      life.checkpoint += windows * MINUTE;
      const sleeping = hour < 6 || hour >= 22;
      life.hunger = Math.min(100, life.hunger + Math.min(40, windows * 4));
      life.fatigue = Math.max(0, Math.min(100, life.fatigue + (sleeping ? -12 : 3) * Math.min(windows, 30)));
      if (life.fatigue >= 85) {
        life.breakUntil = now + 2 * MINUTE;
        life.fatigue -= 40;
      }
      if (life.hunger >= 52 && life.coins >= 2 && supply(world, town, 4) > 0) {
        change(world, town, 4, -1, now);
        life.coins -= 2;
        life.hunger -= 45;
        recollect(world, npc, 'Bought supper at the inn.', now);
      }
      // A basic wage prevents a penniless shop from becoming permanently
      // incapable of opening again. Catch-up is bounded across restarts.
      if (life.coins < 2) life.coins += 2;
      mark(world, npc);
    }
    if (host(npc) && !concerts.has(town) && !(life.songAt > now - 2 * MINUTE)) {
      if (!nearbyClients(world, npc, null, 8).next().done) {
        life.songAt = now;
        concerts.set(town, { npc, at: now, beat: 0, tune: Math.floor(now / MINUTE) % MUSIC.length });
        mark(world, npc);
      }
    }
  }
  function portrait(npc, town, now) {
    const life = npc._artisan;
    const kin = relative(npc), friend = relative(npc, 'friend');
    return {
      family: life?.household ?? surname(npc), kin: kin?.name, friend: friend?.name,
      coins: life?.coins ?? capital(npc), hunger: life?.hunger ?? 10 + npc.serial % 30,
      fatigue: life?.fatigue ?? 8 + npc.serial % 20, materialsUsed: life?.used ?? 0,
      memories: structuredClone(life?.memories ?? []),
      crisis: event(town, now)?.key, inn: host(npc), performance: concerts.get(town)?.npc === npc,
    };
  }
  function adapt(plan, npc, town, now, hour, row) {
    const active = event(town, now);
    const life = npc._artisan;
    if (hour < 6 || hour >= 22 || plan.activity === 'Taking shelter') return plan;
    if (concerts.get(town)?.npc === npc) return { ...plan, activity: 'Playing at the inn',
      reason: 'Gather for the evening score and a toast.', destination: { ...life.home } };
    if (active) {
      const type = EVENTS[active.key];
      return { ...plan, activity: type.work, reason: 'Relief needed. Bring ' + goods[type.index].name + '.' };
    }
    if (row.stock <= 24) return plan;
    if (life?.hunger >= 52 || life?.breakUntil > now) {
      return { ...plan, activity: life.hunger >= 52 ? 'Looking for food' : 'Resting',
        reason: life.hunger >= 52 ? 'No supper left in the kitchen.' : 'The work shift was exhausting.',
        destination: { ...life.home } };
    }
    return plan;
  }
  function play(now) {
    for (const [town, show] of concerts) {
      const npc = show.npc;
      if (!eligible(npc) || world.mobiles.get(npc.serial) !== npc || now - show.at >= 60_000) {
        concerts.delete(town);
        continue;
      }
      const note = show.beat++;
      if (note >= MUSIC[show.tune].length) continue;
      if (note === 0 || note === 4) {
        const partner = relative(npc, 'friend') ?? relative(npc);
        const news = world._livingWorld?.news?.find(r => r.town === town)?.text;
        const speaker = note === 4 && partner && Math.max(Math.abs(partner.x - npc.x), Math.abs(partner.y - npc.y)) <= 9
          ? partner : npc;
        const line = !note ? 'A tune for the road! Raise a toast with [townlife.' :
          news || (speaker === npc ? 'Safe travels, friends.' : 'One more for the house of ' + npc._artisan.household + '!');
        world._ai?._broadcastSpeech?.(speaker, line, 70);
      }
      const packet = playSound({ soundId: MUSIC[show.tune][note], x: npc.x, y: npc.y, z: npc.z });
      for (const viewer of nearbyClients(world, npc, null, 8)) {
        try { viewer.client.send(packet); } catch { /* listener disconnected */ }
      }
    }
  }
  function order(actor, npc, now) {
    const town = townOf(actor);
    const active = event(town, now);
    if (!active || !npc) return null;
    const type = EVENTS[active.key];
    return { title: type.title, resource: goods[type.index].name, target: type.target,
      delivered: active.delivered, until: active.until, at: active.at, serial: npc.serial, town,
      stack: resourceStack(world, actor, type.index)?.serial };
  }
  function help(actor, req, now) {
    const npc = world.mobiles.get(req?.serial);
    if (!canServe(world, actor, npc)) return 'Meet the merchant in person.';
    const town = townOf(npc);
    if (!town || town !== townOf(actor)) return 'The merchant has moved.';
    if (req.action === 'toast') {
      const show = concerts.get(town);
      if (show?.npc !== npc || now - show.at >= MINUTE || actor._annals?.toastAt >= show.at) return 'Wait for the next performance.';
      (actor._annals ??= {}).toastAt = show.at;
      actor.stam = Math.min(actor.stamMax, actor.stam + 5);
      world.markMobileVitals(actor);
      remember(world, actor, 'Shared the inn toast at ' + town, now);
      actor.client.send(staminaUpdate({ serial: actor.serial, current: actor.stam, max: actor.stamMax }));
      return 'A toast to the musicians! You feel refreshed.';
    }
    const active = event(town, now);
    if (!active || req.town !== town || req.at !== active.at || active.delivered !== req.delivered) return 'That order changed.';
    if (actor.serial === active.instigator) return 'You caused the attack. Another volunteer must help.';
    const type = EVENTS[active.key];
    const stack = resourceStack(world, actor, type.index, req.stack);
    if (!stack || stack.serial !== req.stack) return 'The delivery has moved.';
    active.delivered += 5;
    stack.amount -= 5;
    if (!stack.amount) destroyItem(world, stack.serial);
    else world.markEntityProperties?.(stack, 'item');
    customer(world, npc, actor, 'supplies', now);
    change(world, town, type.index, 5, now);
    exchange(npc, actor, 5, 0, true, now);
    const done = active.delivered >= type.target;
    if (done) {
      active.closed = true;
      write(world, town, type.title + ' — relief completed by ' + actor.name + '.', now);
      honour(world, actor, 'Bearer of Relief', now);
    }
    remember(world, actor, town + ' | Delivered ' + goods[type.index].name + ' for relief.', now);
    world.mutationJournal?.markMetaDirty?.();
    notifyInventory(actor, stack, !stack.amount);
    return done ? 'The district is safe. You earned the title Bearer of Relief.' : 'The district accepts your delivery.';
  }
  function tick(now) {
    const ledger = world._livingWorld;
    for (const [town, crisis] of Object.entries(ledger.events ?? {})) {
      if (crisis.closed || crisis.until > now) continue;
      crisis.closed = true;
      write(world, town, EVENTS[crisis.key].title + ' — the watch stood down without sufficient relief.', now);
    }
  }
  return { maintain, incident, exchange, provision, portrait, adapt, play, order, help, tick, begin, event };
}
