import { defineScript } from '../../_script.js';
import {
  bearing, bids, contracts, createCrewDesk, duration, goal, kit, location, lots, marks, nameOf,
  polls, roles, seconds, splitPurse, suggestedRole,
} from './crew-table.js';

const pages = {
  home: 'The Lantern Crew', muster: 'Muster', roles: 'Choose a role', kit: 'Pack inspection',
  vote: 'Council', signals: 'Signals', call: 'Signal detail', course: 'Lantern course',
  run: 'Time trials & relay', contract: 'Field contracts', dive: 'Pearl divers', log: 'Ship’s log',
  stars: 'Constellation', loot: 'Loot council', purse: 'Divide the purse',
};
const entries = [
  ['muster', 'Roster and ready check'], ['roles', 'Declare a role'],
  ['kit', 'Check my supplies'], ['vote', 'Call a vote'],
  ['signals', 'Rally and rescue'], ['contract', 'Take a contract'],
  ['course', 'Lay a course'], ['run', 'Time trials and relay'],
  ['loot', 'Roll for treasure'], ['purse', 'Split our purse'],
  ['dive', 'Play Pearl divers'], ['log', 'Review the voyage'],
];

function muster({ view, line, action, jump }) {
  const { leader, members, t, check, time } = view;
  const active = check && check.until > time && !check.sent;
  const ready = members.filter(m => check?.replies.get(m.serial) === 'Ready').length;
  line(65, active ? ready + ' of ' + members.length + ' ready   /   ' + seconds(check.until - time)
    : check?.sent ? 'Departure called.' : check ? 'Ready check expired.' : 'The captain can start a 90-second check.');
  members.forEach((m, i) => {
    const y = 95 + i * 22;
    line(y, (i + 1) + '. ' + nameOf(m), m.serial === t.captain ? 53 : 1153, 24, 211);
    line(y, t.roles.get(m.serial) ?? 'Open', 70, 241, 150);
    line(y, active ? check.replies.get(m.serial) ?? 'Waiting' : '', 1153, 401, 140);
  });
  if (active) {
    ['Ready', 'Hold', 'Need aid'].forEach((value, i) =>
      action(24 + i * 174, 324, value, 'ready', value, 172));
    if (leader && members.length === ready) action(24, 358, 'Signal departure', 'go');
  } else if (leader && !(check?.until > time)) action(24, 324, 'Start ready check', 'check');
  else if (leader) line(324, 'Next check in ' + seconds(check.until - time));
  jump(295, 358, 'Change role', 'roles');
}

function rolePage({ view, action, line, jump }) {
  const role = suggestedRole(view.actor);
  line(65, 'Private suggestion from your strongest training: ' + role, 70);
  line(98, 'Only your chosen role is visible. Roles give no bonuses.');
  const used = [...view.t.roles.values()];
  roles.forEach(([label], i) => {
    const count = used.filter(other => other === label).length;
    action(24 + i % 2 * 270, 140 + Math.floor(i / 2) * 40,
      label + (count ? ' (' + count + ')' : ' / vacant'), 'role', label);
  });
  line(310, 'Your role: ' + (view.t.roles.get(view.actor.serial) ?? 'Open'), 70);
  action(24, 355, 'Leave role open', 'role', 'Open');
  jump(295, 355, 'See roster', 'muster');
}

function council({ view, line, action }) {
  const { vote, leader, time, actor } = view;
  const open = vote && !vote.result;
  if (open) {
    line(67, vote.question + '   /   ' + seconds(vote.until - time), 53);
    line(99, 'You may change your own ballot before the bell.');
    vote.options.forEach((label, i) => action(24, 140 + i * 38, label, 'pick', label));
    line(311, 'Your pick: ' + (vote.picks.get(actor.serial) ?? 'Undecided'), 70);
    line(351, 'Refresh when time is up to see the result.');
  } else {
    line(67, vote ? vote.question + '   /   ' + vote.result : 'No vote yet.', 53);
    if (vote) line(97, vote.options.map(option => option + ' ' +
      [...vote.picks.values()].filter(pick => pick === option).length).join('   /   '), 70);
    line(142, leader ? 'Choose a question for a one-minute vote.' : 'The captain can propose the next question.');
    if (leader) polls.forEach((question, i) => action(24, 182 + i * 40, question[0], 'poll', question, 500));
    line(354, 'Only totals are public. Decisions are advisory.');
  }
}

function loot({ view, line, action, jump }) {
  const { leader, lot, actor, time, members } = view;
  line(61, 'Advisory only. Agree on the item in party chat and trade by hand.');
  if (!lot || lot.result) {
    line(98, lot ? lot.label + '   /   ' + lot.result : 'No roll yet.', 53);
    if (lot) lot.rolls.forEach(({ id, ticket, bid }, i) => line(129 + 23 * Math.floor(i / 2),
      lot.names.get(id).slice(0, 13) + ' / ' + bid + ' ' + ticket, 70, 24 + i % 2 * 270, 247));
    if (leader) {
      line(252, 'Start a new roll for one item.');
      lots.forEach((value, i) => action(24 + i % 2 * 270, 283 + 32 * Math.floor(i / 2), value, 'lot', value));
    } else line(252, 'The captain can open a new roll.');
  } else {
    line(98, lot.label + '   /   ' + seconds(lot.until - time) + ' left', 53);
    line(133, 'Need beats Greed. The highest unique ticket in the tier wins.');
    line(161, 'One sealed choice. Missing votes count as Pass.');
    line(201, lot.picks.size + ' of ' + members.length + ' locked in.', 70);
    if (lot.picks.has(actor.serial)) line(250, 'Your choice: ' + lot.picks.get(actor.serial));
    else bids.forEach((pick, i) => action(24 + 174 * i, 250, pick, 'bid', pick, 172));
    line(295, 'Refresh when all have voted or after one minute.');
  }
  jump(24, 357, 'Split our purse', 'purse');
}

function purse({ view, line, button, field, selected, show }) {
  const size = view.members.length;
  line(64, 'Private estimate for ' + size + ' players. No gold changes hands.', 70);
  line(110, 'Total gold');
  line(159, 'Shared costs');
  field(230, 107, 1, selected?.amount ?? '');
  field(230, 156, 2, selected?.cost ?? '0');
  button(24, 213, 'Calculate', entries => {
    const amount = entries.find(e => e.entryId === 1)?.text?.trim() ?? '';
    const cost = entries.find(e => e.entryId === 2)?.text?.trim() || '0';
    const quote = splitPurse(amount, cost, size);
    show('purse', quote ? { amount, cost, quote } : { invalid: true });
  });
  if (selected?.invalid) line(279, 'Use up to nine digits. Costs cannot exceed total gold.', 53);
  const result = selected?.quote;
  if (result) {
    line(275, 'After costs   /   ' + result.net + ' gp');
    line(307, 'Each share   /   ' + result.each + ' gp', 53);
    line(339, 'Left over   /   ' + result.left + ' gp');
  }
}

function signals({ view, line, button, action, show }) {
  const { actor, pin, members, t } = view;
  line(64, 'Share your current spot for three minutes. A new pin replaces yours.');
  marks.forEach((label, i) => action(24 + 133 * i, 96, label, 'pin', label, 130));
  if (!t.pins.size) line(156, 'No signals. You can ask for help even as a ghost.', 70);
  members.map(m => t.pins.get(m.serial)).filter(Boolean).forEach((p, i) => {
    const owner = members.find(m => m.serial === p.id);
    const label = (p.helper ? '* ' : '') + p.label + ' / ' + nameOf(owner).slice(0, 13);
    button(24 + 270 * (i % 2), 145 + 36 * Math.floor(i / 2), label, () => show('call', p));
  });
  if (t.pins.size) line(329, '* A volunteer is on the way. Select a signal for directions.', 70);
  if (pin) action(24, 361, 'Remove my signal', 'recall');
  if (pin) line(361, bearing(actor, pin), 70, 295);
}

function signalDetail({ view, line, action, jump, selected: p }) {
  const { actor, t, members, time } = view;
  if (!p || t.pins.get(p.id) !== p) line(90, 'This signal changed. Check the board again.');
  else {
    const owner = members.find(m => m.serial === p.id);
    const helper = members.find(m => m.serial === p.helper);
    line(75, p.label + ' / ' + nameOf(owner) + ' / ' + seconds(p.until - time), 53);
    line(118, location(p));
    line(152, bearing(actor, p), 70);
    line(193, helper ? 'Volunteer: ' + nameOf(helper) : 'No volunteer yet.');
    line(229, 'Check in within two tiles of the pin. This does not heal.');
    if (actor === owner) action(24, 285, 'Withdraw signal', 'recall', null, 250, 'signals');
    else if (!helper || helper === actor) {
      action(24, 285, helper ? 'Check in' : 'Volunteer', 'help', p, 250, 'signals');
      if (helper) action(295, 285, 'Hand off', 'release', p, 250, 'signals');
    }
  }
  jump(24, 353, 'All signals', 'signals');
}

function route({ view, line, action, jump }) {
  const { leader, actor, route, t } = view;
  line(63, 'Publish 2 to 6 spots at least 8 tiles apart on one facet and layer.');
  if (!route.length) line(115, leader ? 'Visit your first spot, then light a lantern.' : 'Waiting for the captain.', 70);
  route.forEach((p, i) => {
    const y = 103 + i * 29;
    line(y, (i + 1) + '. ' + location(p), 1153, 24, 310);
    line(y, bearing(actor, p), 70, 335);
  });
  if (leader && !t.relay && !t.runs.size && !t.stars) {
    if (route.length < 6) action(24, 293, 'Light lantern here', 'course', 'add');
    if (route.length) action(295, 293, 'Undo last gate', 'course', 'back');
    if (route.length > 1) action(24, 326, 'Reverse course', 'course', 'reverse');
    line(360, 'Edits reset times.', 70, 24, 244);
  } else if (leader) action(24, 357, 'Stop event', 'course', 'stop');
  jump(295, 326, 'Constellation', 'stars');
  jump(295, 357, 'Go racing', 'run');
}

function stars({ view, line, action, jump }) {
  const { leader, t, stars, route, actor, time, members } = view;
  line(62, 'Station one player at each lantern. Light all within 15 seconds.');
  if (!stars) {
    line(105, 'Hold your post until everyone lights up. Two-minute limit.');
    line(141, 'Lanterns: ' + route.length + '   /   Runners: ' + members.length, 70);
    if (route.length < 2 || members.length < route.length) line(203, 'Use at least two gates, one per runner at most.');
    else if (leader && !t.runs.size && !t.relay) action(24, 203, 'Begin constellation', 'course', 'stars');
    else line(203, 'The captain can begin when the course is free.');
    if (t.lines[0]) line(292, t.lines[0], 53);
  } else {
    line(94, 'Shared posts   /   ' + seconds(stars.until - time) + ' left', 53);
    route.forEach((p, index) => {
      const owner = members.find(m => stars.holders.get(m.serial)?.index === index);
      const y = 124 + index * 26;
      line(y, (index + 1) + '. ' + location(p), 1153, 24, 292);
      line(y, owner ? nameOf(owner).slice(0, 12) + ' / ' + seconds(stars.holders.get(owner.serial).until - time)
        : bearing(actor, p), 70, 320);
    });
    line(290, 'Taking a post shows your name at the lantern. Stay nearby.');
    action(24, 326, 'Light or renew', 'course', 'hold');
    if (stars.holders.has(actor.serial)) action(295, 326, 'Leave my post', 'course', 'release');
  }
  jump(24, 362, 'See course', 'course');
}

function race({ view, line, action, jump }) {
  const { actor, t, route, run, members, leader, relay, time } = view;
  const next = route[run?.index ?? 0];
  if (t.stars) {
    line(82, 'The crew is lighting a constellation.');
    jump(24, 125, 'Join the ritual', 'stars');
  } else if (route.length < 2) {
    line(82, 'Light at least two lanterns on the course first.');
  } else {
    line(62, (run ? 'Gate ' + (run.index + 1) : 'Start') + '   /   ' + location(next), 53);
    line(92, bearing(actor, next) + (run ? '   /   ' + seconds(run.until - time) + ' left' : '   /   Ten-minute limit'), 70);
    if (run) {
      const runner = relay ? members[run.index % members.length] : actor;
      line(133, relay ? 'Relay runner: ' + nameOf(runner) : 'Trial: ' + duration(time - run.start));
      line(163, 'Stand within 2 tiles and 5 height units. Shortcut: [crew tag');
      if (runner === actor) action(24, 196, 'Light next gate', 'course', 'tag');
      if (!relay) action(295, 196, 'Retire', 'course', 'retire');
    } else {
      action(24, 138, 'Start my trial', 'course', 'trial');
      if (leader && members.length >= 2 && !t.runs.size) action(295, 138, 'Start relay', 'course', 'relay');
      line(177, 'In a relay, player 2 takes gate 2. Follow roster order.');
      line(204, 'Shortcuts and magic are fair. No prizes or gold.');
    }
    const ranked = [...t.bests].sort((a, b) => a[1] - b[1]);
    line(246, 'Best times   /   ' + t.runs.size + ' individual runs active', 53);
    ranked.slice(0, 3).forEach(([id, ms], i) =>
      line(272 + i * 25, (i + 1) + '. ' + nameOf(members.find(m => m.serial === id)) + '  /  ' + duration(ms)));
    if (t.bests.has(actor.serial)) line(357, 'My best: ' + duration(t.bests.get(actor.serial)), 70, 24, 220);
  }
  jump(295, 357, 'See course', 'course');
}

function field({ view, line, action }) {
  const { contract: c, time, leader, actor } = view;
  if (!c || c.result) {
    line(63, c ? c.label + '   /   ' + c.result : 'Ten-minute challenges for the crew.', 53);
    line(99, leader ? 'Choose a contract. Each participant must sign.' : 'The captain can post a contract.');
    contracts.forEach((def, i) => {
      if (leader) action(24, 144 + i * 70, def[0], 'offer', def);
      else line(144 + i * 70, def[0], 53);
      line(172 + i * 70, def[1], 70, 57);
    });
    line(356, 'For glory only. No entry cost or material rewards.');
  } else {
    line(66, c.label + '   /   ' + seconds(c.until - time) + ' left', 53);
    if (c.craft) line(111, 'Different recipes   /   ' + c.recipes.size + ' of ' + c.craft);
    if (c.hunt) line(144, 'Wild foes   /   ' + c.foes.size + ' of ' + c.hunt + '   /   pet kills count');
    line(186, 'Signed: ' + c.signed.size + '. Only signers contribute to the totals.', 70);
    line(218, 'Use ordinary crafting and combat. Progress stays if you opt out.');
    action(24, 281, c.signed.has(actor.serial) ? 'Opt out' : 'Sign contract', 'enrol');
    if (leader) action(295, 281, 'Cancel contract', 'cancel');
    line(351, 'Refresh to check progress.');
  }
}

function pearls({ view, line, action }) {
  const { game: g, members, actor, leader, time } = view;
  line(64, 'Bank ' + goal + ' pearls before the third eel. No real stakes.', 53);
  line(97, 'Roll 3-6 for pearls. On 1-2 an eel takes your loose bag.');
  line(124, 'Surface to bank. Banking or an eel passes the dive.');
  if (!g || g.result) {
    line(194, g?.result ?? 'Welcome to the shallows.', 70);
    if (leader) action(24, 266, g ? 'Play again' : 'Start diving', 'game', 'deal');
    else line(265, 'Ask the captain to start a round.');
  } else {
    const diver = members[g.seat];
    line(173, 'Diver: ' + nameOf(diver), 53);
    line(203, 'Bank ' + g.safe + '   /   Bag ' + g.bag + '   /   Eels ' + g.eels + ' of 3');
    line(233, g.last, 70);
    if (diver === actor) {
      action(24, 273, 'Dive', 'game', 'dive');
      if (g.bag) action(295, 273, 'Surface', 'game', 'surface');
    } else if (time - g.turn >= 30_000) action(24, 273, 'Pass idle turn', 'game', 'skip');
    else line(273, 'Idle pass available in ' + seconds(g.turn + 30_000 - time) + '. Refresh to check.');
    if (g.bell) {
      line(318, 'Once per game a teammate can rescue half the bag.');
      if (g.bag && (diver !== actor || members.length === 1)) action(24, 354, 'Ring the bell', 'game', 'bell');
    }
  }
}

function home({ view, jump, line, action }) {
  const { members, leader, check, time, t } = view;
  line(62, (members.length === 1 ? 'Solo   /   Invite with [party' : members.length + ' aboard')
    + '   /   Captain: ' + nameOf(members.find(m => m.serial === t.captain)), 70);
  entries.forEach(([key, title], i) => jump(24 + i % 2 * 270, 98 + Math.floor(i / 2) * 34, title, key));
  const alerts = [
    check?.until > time && !check.sent && 'Ready check',
    t.vote && !t.vote.result && 'Voting',
    t.pins.size > 0 && t.pins.size + ' signals',
    t.contract && !t.contract.result && 'Contract',
    t.relay && 'Relay', t.stars && 'Stars', t.lot && !t.lot.result && 'Loot',
  ].filter(Boolean);
  line(308, alerts.join(' / ') || 'Roster changes and 30 idle minutes clear the table.', 70);
  action(24, 352, view.muted ? 'Unmute notices' : 'Mute notices', 'mute');
  line(352, leader ? 'You are captain.' : 'Party member', 53, 295);
}

const draw = {
  home, muster, roles: rolePage, vote: council, signals, call: signalDetail, loot, purse, stars,
  course: route, run: race, contract: field, dive: pearls,
  kit({ api, view, line }) {
    line(65, 'Private check of your backpack and its contents.', 70);
    line(99, 'Supply', 53);
    line(99, 'Owned / suggested', 53, 302);
    kit(api, view.actor).forEach(([name, count, target], i) => {
      line(138 + i * 33, name);
      line(138 + i * 33, count + ' / ' + target + (count >= target ? '   OK' : '   Low'), count >= target ? 70 : 53, 302);
    });
    line(350, 'Suggested stocks only. No items are moved.');
  },
  log({ view, line }) {
    if (!view.t.lines.length) line(94, 'Ready checks, results and rescues will appear here.');
    view.t.lines.forEach((entry, i) => line(68 + i * 29, entry, i === 0 ? 53 : 1153));
    line(360, 'Last ten entries. This log stays with the current roster.', 70);
  },
};

function open(api, desk, state, page = 'home', selected) {
  const view = desk.seat(state);
  if (!view) return state?.sendSystemMessage?.('Crew is unavailable for this party or shard.');
  const layout = ['{ page 0 }', '{ resizepic 0 0 5054 570 456 }', '{ checkertrans 12 12 546 432 }'];
  const texts = [];
  const actions = new Map();
  function line(y, value, hue = 1153, x = 24, width = 548 - x) {
    layout.push('{ croppedtext ' + x + ' ' + y + ' ' + width + ' 22 ' + hue + ' ' + texts.length + ' }');
    texts.push(String(value));
  }
  function field(x, y, id, value) {
    layout.push('{ resizepic ' + x + ' ' + y + ' 3000 261 30 }');
    layout.push('{ textentrylimited ' + (x + 5) + ' ' + (y + 3) + ' 250 22 1153 ' + id + ' ' + texts.length + ' 9 }');
    texts.push(value);
  }
  function button(x, y, label, callback, width = 250) {
    // The serial and gump ID remain stable for classic clients. A delayed
    // 0xB1 must not select the same button position on a replacement page.
    const id = state._crewButtonId = ((state._crewButtonId ?? 0) % 0x7ffffffe) + 1;
    layout.push('{ button ' + x + ' ' + y + ' 4005 4007 1 0 ' + id + ' }');
    actions.set(id, callback);
    line(y, label, 1153, x + 33, width - 33);
  }
  const show = (key, detail) => open(api, desk, state, key, detail);
  const jump = (x, y, label, key) => button(x, y, label, () => show(key));
  const action = (x, y, label, op, value, width, target = page) => button(x, y, label, () => {
    state.sendSystemMessage(desk.act(view, state, op, value));
    show(target);
  }, width);
  line(23, (page === 'home' ? '' : 'Crew   /   ') + pages[page], 53);
  draw[page]({ api, view, line, button, field, jump, action, show, selected });
  if (page !== 'home') jump(24, 405, 'Crew desk', 'home');
  button(295, 405, 'Refresh', () => show(page, selected), 188);
  layout.push('{ button 506 405 4017 4019 1 0 0 }');
  let active = true;
  api.gumps.send(state, {
    definitionId: 'server:commands-guild-crew:open',
    gumpId: 0x43524557, layout: layout.join(' '), texts,
  }, ({ buttonId, textEntries }) => {
    if (!active) return;
    active = false;
    const current = desk.seat(state);
    if (!current || current.actor !== view.actor) return;
    if (current.t !== view.t) return state.sendSystemMessage('Roster changed or table expired. Reopen [crew.');
    actions.get(buttonId)?.(textEntries ?? []);
  });
}

export default function register(api) {
  const desk = createCrewDesk(api);
  return defineScript({
    commands: [{
      name: 'crew', access: 'Player',
      help: '[crew — party desk, signals, lantern races, field contracts and Pearl divers.',
      run({ state }, args = []) {
        const key = String(args[0] ?? 'home').toLowerCase();
        if (key === 'tag') {
          const view = desk.seat(state);
          if (view) return state.sendSystemMessage(desk.act(view, state, 'course', 'tag'));
        }
        open(api, desk, state, Object.hasOwn(pages, key) && key !== 'call' ? key : 'home');
      },
    }],
    events: { 'craft:completed': desk.craft, 'mobile:killed': desk.killed },
    dispose: () => desk.close,
  })(api);
}
