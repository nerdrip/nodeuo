// One public table per town. Absolute deadlines are checked on use, so a
// deserted kitchen has no timer and a restart cannot reheat an expired dish.
import { playSound, staminaUpdate } from '@uo/protocol';
import { nearbyMobiles } from '../world/visibility.js';
import { effectiveSkill } from '../combat-formulas.js';
import { regionalMarket } from './housing/magincia-plants.js';
import {
  action, alive, beside, changed, clean, consume, distance, link, mark, pay, screen, where,
} from './frontier-common.js';
import { adjustMarket, marketBook, marketTrade, reportMarket, resourceStack, townOf } from './living-markets.js';
import { honour, remember } from './living-legends.js';
import { createAdventureWindow } from './adventure-window.js';
import { sites } from './wildsong-field.js';

const MINUTE = 60_000;
const PRICE = 15;
const ROOM = 12;
const dishes = [
  { name: 'Quay flatbread', portions: 3, stamina: 15, steps: [['Knead', 3], ['Press', 3], ['Turn', 4]] },
  { name: 'Miller soup', portions: 5, stamina: 8, steps: [['Toast', 4], ['Simmer', 8], ['Stir', 4]] },
  { name: 'Ember cakes', portions: 4, stamina: 12, steps: [['Beat', 4], ['Fold', 6], ['Glaze', 3]] },
];
const tabs = [
  link('Kitchen', 'pot'), link('Ports', 'ports'), link('Delivery', 'worker'), link('Diary', 'diary'),
];
const check = link('Check kitchen', 'pot');
const left = (end, now) => Math.max(0, Math.ceil((end - now) / 1000));
const stock = (world, town) => world._livingWorld?.markets?.[town + ':4']?.stock ?? 65;
const parcel = (actor, now) => {
  const box = actor._annals?.hearth?.parcel;
  return box?.until > now ? box : null;
};
function potAt(world, town, now) {
  const p = world._livingWorld?.hearth?.[town];
  return p?.until > now && (!p.ready || p.servings > 0) ? p : null;
}
function diary(actor) {
  return ((actor._annals ??= {}).hearth ??= { best: {}, deliveries: 0, tasted: [] });
}
function publicGround(env, actor) {
  return actor.map === 1 && (actor.nodeUOWorldLayer || 'base') === 'base' &&
    !actor._boardedBoat && !actor._arenaMatchId && !actor.hidden && !(actor.flags & 0xc0) &&
    !actor.client.combatant && !actor.combatant && !actor._combatant && !actor.warMode &&
    !env.world.turnCombat?.active?.(actor) && !env.houses?.houseAt?.(actor.x, actor.y, actor.map);
}
function openKitchen(env, actor, site) {
  return publicGround(env, actor) && distance(actor, site) <= ROOM;
}
function eligible(actor, m, town) {
  return m && !m.isPlayer && !m.client && !m.playerVendor && !m.controlMaster &&
    !m.hidden && !(m.flags & 0x80) && m.visible !== false && alive(m) &&
    marketTrade(m.vendorKind) != null && townOf(m) === town && m._artisan?.hunger > 0 && beside(actor, m, 3);
}
function stepInfo(p, actor) {
  const [name, delay] = dishes[p.id].steps[p.step];
  const from = p.at + delay * 1000;
  const to = from + (7 + Math.floor(effectiveSkill(actor, 14) / 10)) * 1000;
  return { name, from, to };
}
function listing(env, now) {
  const lines = env.sites.map(s => {
    const p = potAt(env.world, s.town, now);
    const status = !p ? 'Available' : p.ready ? p.servings + ' servings' : 'Cooking';
    return s.town + '   /   ' + where(s) + '   /   ' + status;
  });
  return screen('The Seven Kitchens    /    Ports', 'Public squares on Trammel    /    Stay within 12 steps',
    lines, [link('Update ports', 'ports'), check]);
}
function delivery(env, actor, now) {
  const box = parcel(actor, now);
  const actions = [link('Check nearby', 'worker')];
  if (!box) return screen('Lunch round', 'Pick up one hot portion at an open table.', [
    'Choose Pack for a worker instead of eating it yourself.',
    'Find a hungry tradesperson in the same town.',
    'Walk within 3 steps and check again. You have 5 min.',
    'Delivery eases both hunger and fatigue.',
  ], [check]);
  if (publicGround(env, actor) && townOf(actor) === box.town) {
    for (const npc of nearbyMobiles(env.world, actor, actor, 3)) {
      if (!eligible(actor, npc, box.town)) continue;
      actions.push(action('Serve ' + clean(npc.name || npc.vendorKind, 18), 'deliver', {
        serial: npc.serial, town: box.town, batch: box.batch,
      }));
      if (actions.length === 8) break;
    }
  }
  return screen('Lunch round    /    ' + box.town,
    dishes[box.id].name + '    /    ' + left(box.until, now) + ' s before it cools', [
      'Visit a hungry artisan within three steps in this town.',
      'Stay in sight and out of combat.',
      actions.length > 1 ? 'Who gets the last slice?' : 'Nobody here needs a meal.',
    ], actions);
}
function records(actor) {
  const log = actor._annals?.hearth;
  return screen('The Seven Kitchens    /    Cook diary', 'Personal bests for batches you finished', [
    ...dishes.map((d, id) => d.name + '    /    ' +
      (log?.best[id] == null ? 'Untried' : log.best[id] + ' stars out of 3')),
    'Recipes tasted    /    ' + (log?.tasted.length ?? 0) + ' of 3',
    'Meals delivered    /    ' + (log?.deliveries ?? 0),
    'Finish three perfect recipes for the golden ladle.',
    'Other titles await a taster and a delivery cook.',
  ], [check, link('How to cook', 'help')]);
}

function view(env, actor, req, now) {
  if (req.section === 'ports') return listing(env, now);
  if (req.section === 'worker') return delivery(env, actor, now);
  if (req.section === 'diary') return records(actor);
  if (req.section === 'help') return screen('The Seven Kitchens    /    First service', 'All tables are public.', [
    'Start a batch with 5 plain wheat or buy local supplies.',
    'Anyone nearby can take the next step within five min.',
    'Wait as directed, then press the cooking action.',
    'On time earns a star. Cooking widens the window.',
    'Each star adds 2 stamina. Late is still edible.',
    'A second cook adds a serving. A harvest adds another.',
    'Smoke with 5 logs to serve longer. Eat or deliver.',
    'Choose Check kitchen to see the current time left.',
  ], [check]);
  const { world } = env;
  const site = env.sites.reduce((best, s) => distance(actor, s) < distance(actor, best) ? s : best);
  const { town } = site;
  if (!openKitchen(env, actor, site)) return screen('The Seven Kitchens',
    town + '   /   ' + where(site) + '   /   Trammel', [
      'Gather within 12 steps of a public square.',
      'Stand ashore, visible and out of combat.',
      'Use Ports to find an active meal or a free kitchen.',
    ], [check, link('How to cook', 'help')]);
  const p = potAt(world, town, now);
  if (!p && req.section === 'choose') {
    const d = dishes[req.id];
    const wheat = resourceStack(world, actor, 4);
    const supply = stock(world, town);
    const actions = [];
    if (wheat) actions.push(action('Use 5 wheat', 'start', { town, id: req.id, stack: wheat.serial }));
    if (supply >= 45) actions.push(action('Buy for ' + PRICE + ' gp', 'start', { town, id: req.id, gold: true }));
    return screen('The Seven Kitchens    /    ' + d.name, town + '   /   Pay once to start this public batch.', [
      d.steps.map(([op, s]) => op + ' (' + s + ' s)').join('    /    '),
      'Base portions   ' + d.portions + '    /    Base stamina   ' + d.stamina,
      'Start with 5 plain wheat in one stack in your pack.',
      'Or buy 5 wheat from town stock for ' + PRICE + ' gold.',
      'Local wheat   ' + supply + ' / 100. Last 40 kept for townsfolk.',
      'Finish within 5 minutes or the pot goes cold.',
    ], [...actions, check]);
  }
  if (!p) return screen('The Seven Kitchens    /    ' + town, 'Your neighbours can help at any stage.', [
    'One shared hearth. Pick a recipe and gather the cooks.',
    ...dishes.map(d => d.name + '   /   ' + d.portions + ' servings of ' + d.stamina + ' stamina'),
    'Use 5 wheat from your pack or spend ' + PRICE + ' gp.',
    'Cook and serve on the square. Take a parcel across town.',
    regionalMarket(world, actor, now) ? 'Market harvest active. Finish now for a bonus serving.' : '',
  ], [...dishes.map((d, id) => link(d.name, 'choose', { id })), link('How to cook', 'help')]);
  const dish = dishes[p.id];
  const title = town + '    /    ' + dish.name;
  const token = { town, batch: p.batch, step: p.step };
  const time = left(p.until, now) + ' s left';
  if (!p.ready) {
    const stage = stepInfo(p, actor);
    const logs = resourceStack(world, actor, 1);
    const cue = now < stage.from ? 'Wait ' + left(stage.from, now) + ' s.'
      : now <= stage.to ? 'Now! ' + left(stage.to, now) + ' s for a star.' : 'Late. Continue without a star.';
    return screen(title, 'Stage ' + (p.step + 1) + ' of 3    /    ' + p.stars + ' stars    /    ' + time, [
      stage.name + '   /   ' + cue,
      'Check kitchen refreshes the clock.',
      'Star window   /   ' + (stage.to - stage.from) / 1000 + ' s after waiting.',
      'Cooks   /   ' + p.cooks.length + '    /    Two cooks add one serving.',
      p.smoked ? 'Oak smoke keeps this batch warm for ten minutes.'
        : 'Smoke with 5 logs to extend serving from 3 to 10 min.',
    ], [action(stage.name, 'cook', token), check,
      ...(logs && !p.smoked ? [action('Smoke   /   5 logs', 'smoke', { ...token, stack: logs.serial })] : []),
      link('How to cook', 'help')]);
  }
  const served = p.guests.includes(actor.serial);
  const actions = [check];
  if (!served) {
    if (!(actor._annals?.hearth?.rest > now)) actions.unshift(action('Eat here', 'eat', token));
    if (!parcel(actor, now)) actions.push(action('Pack for a worker', 'pack', token));
  }
  return screen(title, p.stars + ' stars    /    ' + p.servings + ' servings left    /    ' + time, [
    'One serving per person. Eating restores up to ' + p.energy + ' stamina.',
    'At full stamina you can still taste it for the diary.',
    'Or carry a hot portion to a local artisan within 5 min.',
    'Kitchen team   /   ' + p.cooks.length + '    /    ' + (p.smoked ? 'Oak smoked' : 'Fresh'),
    served ? 'You already took your share.'
      : actor._annals?.hearth?.rest > now ? 'Wait a minute between meals.' : 'Come to the table!',
  ], actions);
}

function deliver(env, actor, req, now) {
  const box = parcel(actor, now);
  const worker = env.world.mobiles.get(req.serial);
  if (!box || req.batch !== box.batch || req.town !== box.town || !publicGround(env, actor) ||
    townOf(actor) !== box.town || !eligible(actor, worker, box.town)) return 'Check the parcel, worker and distance.';
  const log = diary(actor);
  delete log.parcel;
  const life = worker._artisan;
  life.hunger = Math.max(0, life.hunger - 25 - 5 * box.stars);
  life.fatigue = Math.max(0, (life.fatigue ?? 0) - 10);
  const memories = life.memories ??= [];
  memories.unshift({ at: now, text: 'Someone brought me ' + dishes[box.id].name + ' from the square.' });
  memories.length = Math.min(6, memories.length);
  mark(env.world, worker);
  log.deliveries++;
  if (log.deliveries === 5) honour(env.world, actor, 'Friend of the Workshops', now);
  mark(env.world, actor);
  return 'The artisan takes a welcome break for lunch.';
}

function finish(env, actor, town, p, now) {
  const { world } = env;
  const d = dishes[p.id];
  p.ready = true;
  p.servings = d.portions + Number(p.cooks.length > 1) + Number(!!regionalMarket(world, actor, now));
  p.energy = d.stamina + 2 * p.stars;
  p.until = now + (p.smoked ? 10 : 3) * MINUTE;
  const log = diary(actor);
  log.best[p.id] = Math.max(log.best[p.id] ?? 0, p.stars);
  if (dishes.every((_, id) => log.best[id] === 3)) honour(world, actor, 'Golden Ladle', now);
  remember(world, actor, 'Finished ' + d.name + ' in ' + town + ' with ' + p.stars + ' stars.', now);
  reportMarket(world, town, d.name + ' is ready on the square. Join the table with [hearth.', now);
}

function act(env, actor, req, now) {
  const { world } = env;
  if (req.op === 'deliver') return deliver(env, actor, req, now);
  const site = env.sites.find(s => s.town === req.town);
  if (!site || !openKitchen(env, actor, site)) return 'Gather on the square, visible and out of combat.';
  const { town } = site;
  const p = potAt(world, town, now);
  if (req.op === 'start') {
    if (p) return 'Another cook has already started a batch.';
    if (req.gold) {
      if (stock(world, town) < 45 || !pay(world, actor, PRICE)) return 'Check the local wheat reserve and your gold.';
      adjustMarket(world, town, 4, -5, now);
    } else if (!consume(world, actor, 4, req.stack)) return 'Keep five plain wheat together in your pack.';
    const ledger = marketBook(world);
    const batch = ledger.hearthSequence = (ledger.hearthSequence ?? 0) + 1;
    (ledger.hearth ??= {})[town] = {
      batch, id: req.id, at: now, until: now + 5 * MINUTE, step: 0, stars: 0,
      cooks: [actor.serial], guests: [],
    };
    changed(world);
    return 'The fire is lit.';
  }
  if (!p || req.batch !== p.batch || req.step !== p.step) return 'The table has changed. Check the latest stage.';
  if (!p.ready && req.op === 'smoke') {
    if (p.smoked || !consume(world, actor, 1, req.stack)) return 'Check the smoke and your supply of logs.';
    p.smoked = true;
    changed(world);
    return 'Oak smoke curls over the hearth.';
  }
  if (!p.ready && req.op === 'cook') {
    const stage = stepInfo(p, actor);
    if (now < stage.from) return 'Too soon. Let the fire do its work.';
    if (now <= stage.to) p.stars++;
    p.step++;
    p.at = now;
    if (!p.cooks.includes(actor.serial)) p.cooks.push(actor.serial);
    if (p.step === dishes[p.id].steps.length) finish(env, actor, town, p, now);
    changed(world);
    try { actor.client.send(playSound({ soundId: 0x225, x: actor.x, y: actor.y, z: actor.z })); }
    catch { /* The stage is already committed. */ }
    return p.ready ? 'The table is open!' : 'Stage complete.';
  }
  if (!p.ready || p.guests.includes(actor.serial)) return 'No portion is available to you.';
  if (req.op === 'eat') {
    if (actor._annals?.hearth?.rest > now) return 'Wait a minute between meals.';
    const log = diary(actor);
    log.rest = now + MINUTE;
    if (!log.tasted.includes(p.id)) log.tasted.push(p.id);
    if (log.tasted.length === dishes.length) honour(world, actor, 'Seven Ports Taster', now);
    actor.stam = Math.min(actor.stamMax, actor.stam + p.energy);
    world.markMobileVitals(actor);
    try { actor.client.send(staminaUpdate({ serial: actor.serial, current: actor.stam, max: actor.stamMax })); }
    catch { /* Vitals resynchronise at login. */ }
  } else if (req.op === 'pack') {
    if (parcel(actor, now)) return 'Deliver your current parcel first.';
    diary(actor).parcel = { town, id: p.id, stars: p.stars, batch: p.batch, until: now + 5 * MINUTE };
  } else return 'Refresh the table.';
  p.guests.push(actor.serial);
  p.servings--;
  changed(world);
  mark(world, actor);
  return req.op === 'eat' ? 'You share a meal with the town.' : 'Deliver the warm parcel in five minutes.';
}

export function createHearth(options) {
  return createAdventureWindow({ ...options, sites: sites(options.lab) }, {
    feature: 'adventure.hearth', tabs, view, act,
    after: req => ({ section: ['pack', 'deliver'].includes(req.op) ? 'worker' : 'pot' }),
  });
}
