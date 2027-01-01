// A field expedition with no background timer or map sweep. Individual
// progress lives in the character's annals, common works in the town ledger.
import { huedEffect, playSound } from '@uo/protocol';
import { effectiveSkill } from '../combat-formulas.js';
import { nearbyClients } from '../world/visibility.js';
import { canCarry } from '../world/weight.js';
import { resolveBackpack, notifyInventory } from './economy/market-delivery.js';
import { beside, changed, clean, consume, mark, point } from './frontier-common.js';
import { honour, remember } from './living-legends.js';
import { adjustMarket, marketBook, reportMarket, resourceStack } from './living-markets.js';
import {
  clue, condition, groundCheck, HERD, key, marketOffer, MINUTE, pass, sites,
  spacing, species, stations, triangle,
} from './wildsong-field.js';
import { tabs, wildsongPage } from './wildsong-pages.js';
import { createAdventureWindow } from './adventure-window.js';

const writablePost = (world, town) => ((marketBook(world).wildsong ??= {})[town] ??= {});
const here = m => point(m.x, m.y, m.z);
const location = (env, name) => env.sites.find(site => site.town === name);

function echo(world, actor, run, finish = false) {
  const { x, y, z } = actor;
  const flash = huedEffect({
    kind: 2, itemId: finish ? 0x375a : 0x373a, fromX: x, fromY: y, fromZ: z + 6,
    speed: 5, duration: 12, hue: finish ? HERD[run.id][1] : 0x48d, renderMode: 2,
  });
  const call = playSound({ soundId: finish ? 0x1f3 : 0x1e6, x, y, z, volume: 0xff });
  // Only release effects reach bystanders. The signs remain on the player's page.
  for (const viewer of finish ? nearbyClients(world, actor, null, 12) : [actor]) {
    try {
      viewer.client.send(flash);
      viewer.client.send(call);
    } catch { /* The reading is already recorded. */ }
  }
}

function linesOf(text) {
  const rows = [''];
  for (const word of text.split(' ')) {
    if (rows.at(-1).length + word.length + 1 > 20) rows.push(word);
    else rows[rows.length - 1] = (rows.at(-1) + ' ' + word).trim();
  }
  return rows;
}

function bind(env, actor, entry, req, now) {
  const { world } = env;
  if (!entry || entry.bound) return 'This survey is already bound.';
  const pack = resolveBackpack(world, actor);
  if (!pack || !canCarry(world, actor, 1) || world._childrenByParent.get(pack.serial)?.size >= 125)
    return 'Make room in your backpack.';
  if (!resourceStack(world, actor, 1, req.stack)) return 'Put five plain logs in one stack in your pack.';
  const [name, hue, story] = HERD[req.id];
  const title = 'Wildsong - ' + name;
  const pages = [[name, ...linesOf(key(req.id)), '', entry.town, entry.ending, 'Seen ' + entry.count + ' times'],
    linesOf(story), ['Forms recorded', ...Object.keys(entry.forms), entry.quiet ? 'Quiet trail seal' : '']];
  const book = world.createItem({
    name: title, itemId: 0x0ff1, hue, title, pages, author: clean(actor.name, 20) || 'A traveller',
    script: 'readable-book', writable: false, readOnly: true, weight: 1, stackable: false, movable: true,
    x: 48, y: 58, z: 0, parent: pack.serial, map: actor.map,
  });
  if (!book) return 'Could not bind the book. Your logs are intact.';
  if (!consume(world, actor, 1, req.stack)) {
    world.destroyItem(book.serial);
    return 'The logs have moved.';
  }
  entry.bound = true;
  remember(world, actor, 'Bound ' + title + '.', now);
  notifyInventory(actor, book);
  return 'Your signed book is ready to read or trade.';
}

function finish(env, actor, record, req, now) {
  const { world } = env;
  const run = record.run;
  if (!run.solved || !beside(actor, run.points[0], 4)) return 'Return within four steps of station I.';
  const { town, id, weather, quiet } = run;
  const name = HERD[id][0];
  const train = req.op === 'train';
  if (train) {
    const offer = marketOffer(world, town);
    if (offer.i !== req.goods || offer.stock > 88) return 'The workshops have changed their order.';
    if (!consume(world, actor, 4, req.stack)) return 'You need five plain wheat together in your pack.';
    adjustMarket(world, town, offer.i, 12, now);
    reportMarket(world, town, 'A ' + name + ' led the pack train in with 12 ' + offer.name + '.', now);
  } else {
    const post = writablePost(world, town);
    const wasOpen = post.shelter > now;
    post.shelter = Math.max(post.shelter ?? 0, now + (weather === 'Storm' ? 25 : 15) * MINUTE);
    if (!wasOpen) reportMarket(world, town, 'A ' + name + ' found shelter. Local trails are easier to read.', now);
    changed(world);
  }
  record.visited[town] = pass(now);
  const entry = record.entries[id] ??= { forms: {}, count: 0 };
  entry.count++;
  entry.forms[weather] = true;
  entry.quiet ||= quiet;
  entry.at = now;
  entry.town = town;
  entry.ending = train ? 'Pack train' : 'Shelter';
  entry.bound = false;
  delete record.run;
  remember(world, actor, town + ' / ' + name + ' / ' + weather + ' / ' + entry.ending, now);
  const entries = Object.values(record.entries);
  if (entries.length >= 4) honour(world, actor, 'Echo Reader', now);
  if (entries.length === HERD.length) honour(world, actor, 'Keeper of the Chorus', now);
  if (entries.filter(row => row.quiet).length === HERD.length) honour(world, actor, 'Silent Cartographer', now);
  if (entries.length === HERD.length && entries.every(row => Object.keys(row.forms).length === 3))
    honour(world, actor, 'All Weathers', now);
  echo(world, actor, run, true);
  return name + ' recorded. Open Folio to read the tale or bind a book.';
}

function act(env, actor, req, now) {
  const { world } = env;
  const record = actor._annals?.wildsong;
  const run = record?.run;
  if (req.op === 'discard') {
    if (run) {
      delete record.run;
      mark(world, actor);
    }
    return 'The trail has been cleared.';
  }
  if (req.op === 'bind') return bind(env, actor, record?.entries[req.id], req, now);
  const site = location(env, req.town ?? run?.town);
  if (!site) return 'Choose a new trail.';
  const issue = groundCheck(env, actor, site);
  if (issue) return issue;
  const { town } = site;
  const station = stations(world, town);
  if (req.op === 'fit') {
    if (station?.vane > now) return 'The wind vane is already turning.';
    if (!consume(world, actor, 0, req.stack)) return 'You need five plain iron ingots in a single stack.';
    const duration = effectiveSkill(actor, 38) >= 50 ? 30 : 15;
    writablePost(world, town).vane = now + duration * MINUTE;
    changed(world);
    return 'The listening post will read the last sign for ' + duration + ' minutes.';
  }
  if (req.op === 'start') {
    if (run || record?.visited[town] === pass(now)) return 'Check your current trail or try another port.';
    const journal = (actor._annals ??= {}).wildsong ??= { entries: {}, visited: {} };
    journal.run = {
      id: species(env.sites.indexOf(site), now), offset: pass(now) % 3, town,
      points: [here(actor)], quiet: !!req.quiet, weather: condition(env, actor, now),
    };
    mark(world, actor);
    echo(world, actor, journal.run);
    return 'Station I recorded. Walk to your next listening point.';
  }
  if (!run) return 'Start a new trail.';
  if (req.op === 'release' || req.op === 'train') return finish(env, actor, record, req, now);
  if (run.solved) return 'Return to your starting point.';
  if (req.op === 'answer' && run.points.length === 3) {
    if (req.id === run.id) {
      run.solved = true;
      mark(world, actor);
      return 'The animal answers. Lead it back to station I.';
    }
    if (run.quiet) delete record.run;
    else run.failed = run.points.pop() ?? here(actor);
    mark(world, actor);
    return run.quiet ? 'The quiet trail has faded. Start again.' : 'The scent is gone. Take a new third reading.';
  }
  if (run.points.length >= 3) return 'Choose the animal first.';
  if (req.op === 'vane') {
    if (!(station?.vane > now) || run.quiet || run.points.length !== 2 || run.failed)
      return 'The wind vane cannot help now.';
    // A town reading is a sign, never a fictional player location.
    run.points.push(null);
  } else if (req.op === 'listen') {
    const error = triangle(run, actor, spacing(actor, run, station, now));
    if (error) return error;
    run.points.push(here(actor));
  } else return 'Refresh the field guide.';
  mark(world, actor);
  echo(world, actor, run);
  return clue(run, run.points.length - 1, false);
}

export function createWildsong(options) {
  const env = { ...options, sites: sites(options.lab) };
  return createAdventureWindow(env, {
    feature: 'adventure.wildsong', tabs, view: wildsongPage, act,
    after: req => ({ section: req.op === 'fit' ? 'post' : req.op === 'bind' ? 'folio' : 'trail', id: req.id }),
  });
}
