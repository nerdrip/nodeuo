// A party's table exists for one roster, not one leader serial. No positions
// are sampled in the background. Every pin is a deliberate, one-time snapshot.
import { mobileBySerial } from '../../_entities.js';
import { normalizeSkillValue } from '../../_rules.js';

export const roles = [
  ['Vanguard', 6, 28, 41, 42, 43, 44], ['Medic', 18, 40, 52],
  ['Scout', 13, 15, 39, 48], ['Marksman', 32, 58],
  ['Bard', 10, 16, 23, 30], ['Mystic', 26, 50, 55, 56],
  ['Handler', 3, 36], ['Quartermaster', 8, 12, 14, 35, 38],
];
export const polls = [
  ['Next stop?', 'Hunt', 'Workshop', 'Lantern run', 'Tavern'],
  ['How do we cross?', 'Stay together', 'Scout ahead', 'Take a detour'],
  ['Restock now?', 'Head back', 'Trade here', 'Push on'],
  ['First priority?', 'Guard the rear', 'Break the line', 'Cover the healer'],
];
export const contracts = [
  ['Night shift', 'Craft three different recipes.', 3, 0],
  ['Teeth at the gate', 'Defeat five wild foes.', 0, 5],
  ['Forge and fang', 'Craft two recipes and defeat three wild foes.', 2, 3],
];
export const marks = ['Help', 'Rally', 'Danger', 'Supplies'];
export const lots = ['Weapon', 'Armour', 'Treasure map', 'Rare find'];
export const bids = ['Need', 'Greed', 'Pass'];
const minute = 60_000;
const layer = m => m.nodeUOWorldLayer || 'base';
const living = m => !m.dead && !m.ghost && m.hp > 0;
const dist = (a, b) => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));
const near = (a, b) => a.map === b.map && layer(a) === b.layer && dist(a, b) <= 2 && Math.abs(a.z - b.z) <= 5;
const pin = m => ({ map: m.map, layer: layer(m), x: m.x, y: m.y, z: m.z });
const enabled = state => state.ctx?.nodeUOSettings?.value?.features?.['adventure.crew'] !== false;
const idle = 30 * minute;
const stale = 'The table changed. Check the latest entry and try again.';
const ended = 'Time ran out.';
export const nameOf = m => String(m.name || 'Traveller').slice(0, 22);
export const seconds = ms => Math.max(0, Math.ceil(ms / 1000)) + 's';
export const duration = ms => (ms / 1000).toFixed(1) + 's';
export const location = p =>
  (['Felucca', 'Trammel', 'Ilshenar', 'Malas', 'Tokuno', 'Ter Mur'][p.map] ?? 'Map ' + p.map)
  + '  ' + p.x + ', ' + p.y + '  z' + p.z;

export function bearing(m, p) {
  if (m.map !== p.map) return 'Different facet';
  if (layer(m) !== p.layer) return 'Different layer';
  if (near(m, p)) return 'In reach';
  const angle = Math.atan2(p.y - m.y, p.x - m.x);
  const dir = ['E', 'SE', 'S', 'SW', 'W', 'NW', 'N', 'NE'][(Math.round(angle * 4 / Math.PI) + 8) % 8];
  return dist(m, p) + (dist(m, p) ? ' tiles ' + dir : ' tiles') + (Math.abs(m.z - p.z) > 5
    ? p.z > m.z ? ' / above' : ' / below' : '');
}

export function suggestedRole(m) {
  const scores = roles.map(([, ...skills]) => Math.max(...skills.map(id => normalizeSkillValue(m.skills?.[id]))));
  const best = Math.max(...scores);
  return best > 0 ? roles[scores.indexOf(best)][0] : 'Open';
}

export function kit(api, m) {
  const counts = new Map();
  for (const item of api.game?.inventory?.packItems?.(m) ?? []) {
    counts.set(item.itemId, (counts.get(item.itemId) ?? 0) + (item.amount ?? 1));
  }
  const count = id => counts.get(id) ?? 0;
  const reagents = [0xf7a, 0xf7b, 0xf84, 0xf85, 0xf86, 0xf88, 0xf8c, 0xf8d].map(count);
  return [
    ['Plain bandages', count(0xe21), 10],
    ['Arrows', count(0xf3f), 20],
    ['Crossbow bolts', count(0x1bfb), 20],
    ['Full magery reagent sets', Math.min(...reagents), 5],
    ['Lockpicks', count(0x14fc), 5],
    ['Blank scrolls', count(0xef3), 5],
  ];
}

function log(t, line) {
  t.lines.unshift(line);
  if (t.lines.length > 10) t.lines.pop();
}

function verdict(vote) {
  const tally = vote.options.map(option => [...vote.picks.values()].filter(value => value === option).length);
  const high = Math.max(...tally);
  const top = vote.options.filter((_, i) => tally[i] === high);
  return !high ? 'No votes' : top.length === 1 ? top[0] + ' (' + high + ')' : 'Tie (' + high + ' each)';
}

// Neither the dice nor a split quote touch an item, its ownership or gold.
export function splitPurse(amount, cost, size) {
  const valid = s => /^\d{1,9}$/.test(s);
  if (!valid(amount) || !valid(cost) || Number(cost) > Number(amount)) return null;
  const net = Number(amount) - Number(cost);
  return { net, each: Math.floor(net / size), left: net % size };
}

function settle(t, random) {
  const lot = t.lot;
  const winners = [...lot.picks].filter(([, bid]) => bid !== 'Pass');
  // Draw distinct ticket numbers so ties never privilege roster order.
  const tickets = Array.from({ length: 100 }, (_, i) => i + 1);
  const rolls = winners.map(([id, bid]) => {
    const [ticket] = tickets.splice(Math.floor(random() * tickets.length), 1);
    return { id, bid, ticket };
  });
  lot.rolls = rolls.sort((a, b) => bids.indexOf(a.bid) - bids.indexOf(b.bid) || b.ticket - a.ticket);
  const winner = lot.rolls[0];
  lot.result = winner ? lot.names.get(winner.id) + ' / ' + winner.bid + ' ' + winner.ticket : 'No takers';
  log(t, lot.label + ' / ' + lot.result);
}

function expire(t, time, random) {
  if (t.vote && !t.vote.result && time >= t.vote.until) {
    t.vote.result = verdict(t.vote);
    log(t, t.vote.question + ' ' + t.vote.result);
  }
  for (const [id, point] of t.pins) if (point.until <= time) t.pins.delete(id);
  if (t.lot && !t.lot.result && time >= t.lot.until) settle(t, random);
  if (t.contract && !t.contract.result && time >= t.contract.until) {
    t.contract.result = ended;
    log(t, t.contract.label + ' ran out of time.');
  }
  if (t.relay && time >= t.relay.until) {
    log(t, t.relay.mode + ' expired at gate ' + (t.relay.index + 1) + '.');
    t.relay = null;
  }
  if (t.stars && time >= t.stars.until) {
    log(t, 'The constellation faded.');
    t.stars = null;
  }
  for (const [id, run] of t.runs) if (run.until <= time) t.runs.delete(id);
}

const opening = ({ t, time }) => ({ index: 1, start: time, until: time + 10 * minute, route: t.route });

function course({ actor, leader, t, time, members }, op) {
  const { serial } = actor;
  if (op === 'stop' && leader) {
    t.runs.clear();
    t.relay = null;
    t.stars = null;
    return 'Course cleared for a fresh start.';
  }
  if (!living(actor) || actor._arenaMatchId) return 'Practice on foot or mounted, alive and outside the arena.';
  if (['add', 'back', 'reverse'].includes(op)) {
    if (!leader) return 'Only the captain can lay out gates.';
    if (t.runs.size || t.relay || t.stars) return 'Stop the event before editing the route.';
    const last = t.route.at(-1);
    if (op === 'add') {
      if (t.route.length >= 6) return 'Six lanterns are already lit.';
      if (last && (last.map !== actor.map || last.layer !== layer(actor))) return 'Keep one facet and layer.';
      if (last && dist(last, actor) < 8) return 'Walk at least eight tiles from the previous gate.';
      t.route = [...t.route, pin(actor)];
    } else if (op === 'back') t.route = t.route.slice(0, -1);
    else t.route = [...t.route].reverse();
    t.bests.clear();
    return 'Route updated. Times reset.';
  }
  if (op === 'retire') {
    t.runs.delete(serial);
    return 'Time trial stopped.';
  }
  if (t.route.length < 2) return 'Place two to six lanterns first.';
  if (op === 'stars') {
    if (!leader || t.route.length > members.length) return 'The captain needs one runner for every lantern.';
    if (t.stars || t.relay || t.runs.size) return 'The course is busy.';
    t.stars = { until: time + 2 * minute, holders: new Map() };
    return 'Light all lanterns within 15 seconds of one another.';
  }
  if (t.stars) {
    const { holders } = t.stars;
    if (op === 'release') {
      holders.delete(serial);
      return 'You left your post.';
    }
    if (op !== 'hold') return 'A constellation is in progress.';
    const taken = new Set([...holders].filter(([id]) => id !== serial).map(([, p]) => p.index));
    const index = t.route.findIndex((p, i) => !taken.has(i) && near(actor, p));
    if (index < 0) return 'Stand by a free lantern.';
    holders.set(serial, { index, until: time + 15_000 });
    if (holders.size < t.route.length) return 'Lantern ' + (index + 1) + ' lit for 15 seconds. Stay close.';
    const finish = 'Constellation complete! ' + holders.size + ' lanterns lit together.';
    t.stars = null;
    log(t, finish);
    return finish;
  }
  if (op === 'trial' || op === 'relay') {
    if (t.relay || t.runs.has(serial)) return 'A run is already in progress.';
    if (!near(actor, t.route[0])) return 'Return to gate 1 first.';
    if (op === 'relay') {
      if (!leader || members.length < 2 || t.runs.size) return 'The captain needs a free course and a partner.';
      t.relay = { ...opening({ t, time }), mode: 'Relay' };
      return 'Pass the lantern in roster order. The second runner has it.';
    }
    t.runs.set(serial, opening({ t, time }));
    return 'Your clock is running.';
  }
  const run = t.relay ?? t.runs.get(serial);
  if (op !== 'tag' || !run || run.route !== t.route) return 'There is no active run for you.';
  if (t.relay && members[run.index % members.length] !== actor) return 'Wait for your turn in the relay.';
  if (!near(actor, t.route[run.index])) return 'Stand within two tiles and five height units of the lantern.';
  if (run.index + 1 < t.route.length) {
    const next = { ...run, index: run.index + 1 };
    if (t.relay) t.relay = next;
    else t.runs.set(serial, next);
    return 'Gate ' + (run.index + 1) + ' lit.';
  }
  const elapsed = time - run.start;
  const prefix = t.relay ? 'Relay' : nameOf(actor);
  if (t.relay) t.relay = null;
  else {
    t.runs.delete(serial);
    t.bests.set(serial, Math.min(t.bests.get(serial) ?? Infinity, elapsed));
  }
  const finish = prefix + ' finished in ' + duration(elapsed) + '.';
  log(t, finish);
  return finish;
}

// Pearl divers is played with imaginary stakes. Every surface or eel
// rotates the diver. A teammate can spend the shared bell once per game.
export const goal = 30;
function dive({ t, time, leader, members, actor }, op, die) {
  const old = t.dive;
  if (op === 'deal') {
    if (!leader || (old && !old.result)) return stale;
    t.dive = { safe: 0, bag: 0, eels: 0, seat: 0, bell: true, turn: time, last: 'Clear water.' };
    return 'Reach ' + goal + ' pearls before the third eel.';
  }
  if (!old || old.result) return stale;
  const mine = members[old.seat] === actor;
  const next = { ...old, turn: time };
  if (op === 'bell') {
    if (!old.bell || !old.bag || (members.length > 1 && mine)) return 'Another player must ring the bell.';
    next.bell = false;
    const saved = Math.ceil(old.bag / 2);
    next.safe += saved;
    next.bag -= saved;
    next.last = 'The bell saved ' + saved + '. Keep diving.';
  } else if (op === 'skip') {
    if (mine || time - old.turn < 30_000) return 'Wait 30 seconds for the diver.';
    next.seat = (next.seat + 1) % members.length;
    next.last = 'The diver handed off the bag.';
  } else {
    if (!mine) return 'It is another diver’s turn.';
    if (op === 'surface') {
      if (!old.bag) return 'Dive before returning.';
      next.safe += old.bag;
      next.bag = 0;
      next.last = 'Banked ' + old.bag + ' pearls.';
    } else if (op === 'dive') {
      const roll = die();
      if (roll <= 2) {
        next.eels++;
        next.bag = 0;
        next.last = 'Eel! Lost ' + old.bag + ' loose pearls.';
      } else {
        next.bag += roll;
        next.last = 'Found ' + roll + ' pearls. Risk another dive?';
      }
    } else return stale;
    if (!next.bag) next.seat = (next.seat + 1) % members.length;
  }
  if (next.safe >= goal || next.eels === 3) {
    next.result = (next.safe >= goal ? 'Treasure raised' : 'Shipwreck') + ' / ' + next.safe + ' banked.';
    log(t, next.result);
  }
  t.dive = next;
  return next.result ?? next.last;
}

function connected(m, state = m?.client) {
  return Boolean(m && state && state.mobile === m && m.client === state && !state._closed
    && (!state.stage || state.stage === 'inWorld') && enabled(state));
}

function createTable(roster, captain, time) {
  return {
    roster, ids: [...roster], captain, seen: time, roles: new Map(), pins: new Map(),
    route: [], runs: new Map(), bests: new Map(), lines: [],
  };
}

export function createCrewDesk(api, { now = Date.now, die = () => Math.floor(Math.random() * 6) + 1,
  random = Math.random } = {}) {
  const tables = new WeakMap();
  const quiet = new WeakSet();
  const signalAt = new WeakMap();
  let closed = false;
  const partyOf = m => api.party?.partyOf(m.serial) ?? m._party;

  function seat(state, create = true) {
    const actor = state?.mobile;
    if (closed || !connected(actor, state)) return null;
    const party = partyOf(actor);
    const key = party ?? state;
    let t = tables.get(key);
    if (!create && !t) return null;
    const time = now();
    const roster = party?.members ?? [actor.serial];
    const captain = party?.leader ?? actor.serial;
    if (roster.length > 10 || !roster.includes(actor.serial) || !roster.includes(captain)) return null;
    // PartyRegistry replaces the members array on any leave, including a
    // leave followed by a rejoin in the same position between two clicks.
    if (!t || (party && t.roster !== roster) || t.captain !== captain || t.ids.length !== roster.length
      || t.ids.some((id, i) => roster[i] !== id) || time - t.seen >= idle) {
      if (!create) return null;
      t = createTable(roster, captain, time);
      tables.set(key, t);
    }
    const members = roster.map(id => mobileBySerial(api, id));
    if (members.some(m => !m || (party && partyOf(m) !== party)) || !members.includes(actor)) return null;
    if (create) t.seen = time;
    expire(t, time, random);
    // Only check characters who explicitly took a post. The last click
    // must find a living runner at every gate in the same instant.
    if (t.stars) for (const [id, hold] of t.stars.holders) {
      const m = members.find(member => member.serial === id);
      if (time >= hold.until || !connected(m) || !living(m) || m._arenaMatchId || !near(m, t.route[hold.index])) {
        t.stars.holders.delete(id);
      }
    }
    // Different players may answer the same check, but an old gump cannot
    // vote in the next poll, skip a gate or spend the bell twice.
    return {
      actor, members, leader: captain === actor.serial, t, time, muted: quiet.has(state),
      check: t.check, vote: t.vote, contract: t.contract, game: t.dive,
      route: t.route, run: t.relay ?? t.runs.get(actor.serial), relay: t.relay,
      pin: t.pins.get(actor.serial), stars: t.stars, lot: t.lot,
    };
  }

  function announce({ actor, time, members }, line) {
    if (time < (signalAt.get(actor.client) ?? 0)) return false;
    signalAt.set(actor.client, time + 10_000);
    for (const m of members) {
      if (actor !== m && connected(m) && !quiet.has(m.client)) {
        m.client.sendSystemMessage('Crew / ' + nameOf(actor) + ' / ' + line);
      }
    }
    return true;
  }

  function act(old, state, op, value) {
    const next = seat(state);
    if (!next || next.actor !== old.actor || next.t !== old.t) return stale;
    const { actor, leader, members, time, t, check, vote, contract } = next;
    const id = actor.serial;
    if (op === 'mute') {
      if (next.muted) quiet.delete(state);
      else quiet.add(state);
      return next.muted ? 'Crew notices on.' : 'Crew notices muted until re-enabled or logout.';
    }
    if (op === 'role' && (roles.some(([role]) => role === value) || value === 'Open')) {
      t.roles.set(id, value);
      return 'Your declared role is ' + value + '.';
    }
    if (op === 'check' && leader && old.check === check && !(check?.until > time)) {
      t.check = { until: time + 90_000, replies: new Map() };
      announce(next, 'Ready check! Open [crew muster.');
      return 'Ready check started.';
    }
    if (op === 'ready' && check && check === old.check && check.until > time && !check.sent
      && ['Ready', 'Hold', 'Need aid'].includes(value)) {
      check.replies.set(id, value);
      return 'Marked ' + value + '.';
    }
    if (op === 'go' && leader && check && check === old.check && check.until > time && !check.sent) {
      if (members.some(m => !connected(m) || check.replies.get(m.serial) !== 'Ready')) return 'Wait for everyone.';
      // One departure per successful muster. A fast unanimous crew should
      // not have to wait out the ordinary notice cooldown.
      signalAt.delete(state);
      announce(next, 'All ready. Move out!');
      check.sent = true;
      log(t, 'All ' + members.length + ' ready. Departure called.');
      return 'Move out!';
    }
    if (op === 'poll' && leader && old.vote === vote && (!vote || vote.result) && polls.includes(value)) {
      const [question, ...options] = value;
      t.vote = { question, options, until: time + minute, picks: new Map() };
      announce(next, question + ' Vote in [crew vote.');
      return 'Poll opened for one minute.';
    }
    if (op === 'pick' && vote && vote === old.vote && !vote.result && vote.options.includes(value)) {
      vote.picks.set(id, value);
      return 'Your ballot is in.';
    }
    if (op === 'lot' && leader && old.lot === t.lot && (!t.lot || t.lot.result) && lots.includes(value)) {
      t.lot = { label: value, until: time + minute, picks: new Map(),
        names: new Map(members.map(m => [m.serial, nameOf(m)])) };
      announce(next, 'Roll for ' + value + ' in [crew loot.');
      return 'Claim window open. The winner must still trade normally.';
    }
    if (op === 'bid' && t.lot && old.lot === t.lot && !t.lot.result && !t.lot.picks.has(id)
      && bids.includes(value)) {
      t.lot.picks.set(id, value);
      if (t.lot.picks.size === members.length) settle(t, random);
      return 'Choice locked: ' + value + '.';
    }
    if (op === 'pin' && marks.includes(value) && next.pin === old.pin) {
      if (!announce(next, value + ' signal. See [crew signals.')) return 'Wait ten seconds between signals.';
      t.pins.set(id, { ...pin(actor), id, label: value, until: time + 3 * minute });
      return 'Signal shared for three minutes.';
    }
    if (op === 'recall' && old.pin && old.pin === next.pin) {
      t.pins.delete(id);
      return 'Signal withdrawn.';
    }
    if (op === 'help' && value && value.id !== id && t.pins.get(value.id) === value) {
      if (!living(actor)) return 'Only a living volunteer can answer.';
      if (value.helper && value.helper !== id) return 'Another runner already answered.';
      if (!value.helper) {
        t.pins.set(value.id, { ...value, helper: id });
        return 'You volunteered. Reach the pin, then check in.';
      }
      if (!near(actor, value)) return 'Reach the signal first.';
      const line = nameOf(actor) + ' reached the ' + value.label.toLowerCase() + ' signal.';
      t.pins.delete(value.id);
      log(t, line);
      return line;
    }
    if (op === 'release' && value?.helper === id && t.pins.get(value.id) === value) {
      t.pins.set(value.id, { ...value, helper: null });
      return 'Another runner can take the call.';
    }
    if (op === 'course' && next.route === old.route && next.run === old.run && next.stars === old.stars) {
      const result = course(next, value);
      if (value === 'stars' && t.stars && !old.stars) announce(next, 'Light a lantern in [crew stars.');
      return result;
    }
    if (op === 'game' && old.game === next.game) return dive(next, value, die);
    if (op === 'offer' && leader && old.contract === contract && (!contract || contract.result)
      && contracts.includes(value)) {
      const [label, , craft, hunt] = value;
      t.contract = { label, craft, hunt, start: time, until: time + 10 * minute,
        signed: new Set(), recipes: new Set(), foes: new Set() };
      announce(next, label + ' is open. Sign up in [crew contract.');
      return 'Ten minutes on the clock. Sign to count your own work.';
    }
    if (contract && old.contract === contract && !contract.result) {
      if (op === 'enrol') {
        if (contract.signed.has(id)) contract.signed.delete(id);
        else contract.signed.add(id);
        return contract.signed.has(id) ? 'Your work counts.' : 'You withdrew. Prior totals stay on the board.';
      }
      if (op === 'cancel' && leader) {
        contract.result = 'Withdrawn.';
        return 'Contract withdrawn.';
      }
    }
    return stale;
  }

  function contribute(actor, kind, key) {
    if (!actor?.client || !key || actor._arenaMatchId) return;
    const view = seat(actor.client, false);
    if (!view || view.actor !== actor) return;
    const { contract: c, t, time } = view;
    if (!c?.signed.has(actor.serial) || c.result) return;
    const set = kind === 'craft' ? c.recipes : c.foes;
    if (set.size >= c[kind] || set.has(key)) return;
    set.add(key);
    if (c.recipes.size === c.craft && c.foes.size === c.hunt) {
      c.result = 'Completed in ' + duration(time - c.start) + '.';
      log(t, c.label + ' / ' + c.result);
    }
  }
  return {
    seat, act, close() { closed = true; },
    craft({ player, recipe, result }) {
      if (result?.ok) contribute(player, 'craft', recipe?.id);
    },
    killed({ killer, victim }) {
      if (!victim || victim.isPlayer || victim.client || victim.accountName || victim.vendorKind
        || victim.controlled || victim.controlMaster || victim.summoned || victim.summonedBy
        || victim.isSummoned || victim._summonExpiresAt || victim._arenaMatchId
        || ![3, 5, 6].includes(victim.notoriety)) return;
      const owner = killer?.controlMaster || killer?.summonedBy;
      contribute(owner ? mobileBySerial(api, owner) : killer, 'hunt', victim.serial);
    },
  };
}
