import { afterEach, describe, expect, it, vi } from 'vitest';
import { World } from '../src/world/world.js';
import { PartyRegistry } from '../src/party.js';
import { CommandRegistry } from '../src/net/commands.js';
import { buildHandlers, gumps } from '../src/net/handlers.js';
import { createScriptGameApi } from '../src/script-game-api.js';
import { buildGumpResponse } from '../../client/src/net/outgoing.js';
import { snapshotWorld, restoreWorld } from '../src/world/persistence.js';
import masque, { deal, masks } from '../../scripts/src/commands/guild/masque.js';
import lifeline, { voyage } from '../../scripts/src/commands/guild/lifeline.js';
import fair, { fairground, bestBasket } from '../../scripts/src/commands/guild/fair.js';

const games = { masque, lifeline, fair };
const ids = { masque:0x56a50104, lifeline:0x56a50105, fair:0x56a50106 };
const menu = { masque:'First case',lifeline:'Flood tide',fair:'Open a fair' };
const respond = buildHandlers()[0xb1];
afterEach(() => vi.restoreAllMocks());

function setup(key,count=1) {
  const world = new World();
  const party = new PartyRegistry(world);
  const commands = new CommandRegistry();
  const features = {};
  const ctx = { world,partyRegistry:party,nodeUOSettings:{ value:{ features } } };
  const dispose = games[key]({ commands, world, party, game:createScriptGameApi({ world }),
    gumps:{ send(state,spec,cb) {
      expect(spec.definitionId).toBe('server:ventures:' + key);
      expect(spec.gumpId).toBe(ids[key]);
      state.spec = spec;
      return gumps.send(state,spec,cb);
    } } });
  function client(name) {
    const m = world.createMobile({ name, hp:100, x:100, y:120, map:1, gold:60 });
    m.isPlayer = true;
    const state = m.client = { mobile:m, ctx, stage:'inWorld', send:vi.fn(), sendSystemMessage:vi.fn() };
    function open(args='') { commands.dispatch(key+' '+args,{ state,sender:m,world }); }
    function words() { return state.spec.texts.join(' | '); }
    function button(prefix) {
      const pairs = [...state.spec.layout.matchAll(/\{ button \d+ \d+ 4005 4007 1 0 (\d+) \} \{ croppedtext \d+ \d+ \d+ 24 1153 (\d+) \}/g)];
      const target = pairs.find(([, , i]) => state.spec.texts[+i].startsWith(prefix));
      expect(target, 'Missing ' + prefix + ' on ' + words()).toBeDefined();
      return buildGumpResponse({ serverSerial:m.serial,gumpSerial:ids[key],buttonId:+target[1] });
    }
    const play = (...labels) => { for (const label of labels) respond(state,button(label)); };
    return { m,state,open,words,button,play };
  }
  const [a,b,c] = ['Lily','Flax','Mint'].map(client);
  const join = member => {
    party.invite(a.m.serial,member.m.serial);
    party.accept(member.m.serial,a.m.serial);
  };
  if (count > 1) join(b);
  if (count > 2) join(c);
  function together(mode=menu[key]) {
    a.open();
    a.play(mode);
    b.open();
    b.play('Take a seat');
    a.play('Refresh','Begin together');
    b.open();
  }
  vi.spyOn(Math,'random').mockReturnValue(0);
  return { a,b,c,world,party,features,commands,dispose,together,join };
}

describe.each(Object.keys(games))('classic table %s',key => {
  it('sends regular gumps, guards the feature switch and ignores old replies on disposal',() => {
    const { a,dispose,features,commands } = setup(key);
    a.open();
    a.play('Rules','More rules','My records','Table');
    for (const [packet] of a.state.send.mock.calls) {
      expect([0xb0,0xdd]).toContain(packet[0]);
      expect(Buffer.from(packet).readUInt32BE(7)).toBe(ids[key]);
    }
    features['adventure.' + key] = false;
    a.play(menu[key]);
    expect(a.words()).toContain('LOBBY');
    a.open();
    expect(a.state.sendSystemMessage).toHaveBeenLastCalledWith('This table is unavailable.');
    features['adventure.' + key] = true;
    a.open();
    dispose();
    a.play(menu[key]);
    expect(a.words()).toContain('LOBBY');
    expect(commands.commands.has(key)).toBe(false);
  });
  it('resets on a party roster change, never seats nonparticipants and keeps rehearsals isolated',() => {
    const { a,b,c,together,party } = setup(key,3);
    together();
    c.open();
    expect(c.words()).toContain('closed to new players');
    c.open('solo');
    c.play(menu[key]);
    expect(c.words()).not.toContain('closed to new players');
    const old = b.button('Leave');
    party.leave(c.m.serial);
    respond(b.state,old);
    expect(b.words()).toContain('LOBBY');
    a.open();
    expect(a.words()).toContain('LOBBY');
  });
  it('lets a player retract consent and expire a half-hour idle room',() => {
    const { a,b } = setup(key,2);
    const now = vi.spyOn(Date,'now').mockReturnValue(500);
    a.open();
    a.play(menu[key]);
    b.open();
    b.play('Take a seat','Leave','Confirm exit');
    a.play('Refresh');
    expect(a.words()).toContain('1 of 6 seats');
    now.mockReturnValue(1_801_000);
    // Standard clients may discard the entire gump before the table expires.
    a.open();
    expect(a.words()).toContain('LOBBY');
  });
});

describe('The Ninth Mask', () => {
  it('assigns guild witnesses covering every feature and exactly one forger',() => {
    for (let i=0; i<80; i++) {
      const g = deal(Array.from({ length:1+i%6 },() => ({})),i%2);
      expect(g.people.filter(s => s===g.forger)).toHaveLength(1);
      expect(new Set(g.people.filter(s=>s!==g.forger).map(s=>s.trait)).size).toBe(3);
      expect(new Set(g.people.map(s=>s.mask)).size).toBe(g.people.length);
      expect(masks[g.code]).toBeTruthy();
    }
  });
  it('solves a solo theft by auditing a false testimony and collecting the mask',() => {
    const { a } = setup('masque');
    a.open();
    a.play('First case','Stay silent','Tell the truth','Seal testimony','Evidence','Private audit','Pike');
    expect(a.words()).toContain('False');
    expect(a.words()).not.toContain('Private audit');
    a.play('Challenge a claim','Pike','Return to trial','Choose stolen mask','Ivory Wing Moon',
      'Name the forger','Pike','Seal verdict');
    expect(a.words()).toContain('guild recovers');
    expect(a.m._annals.masque).toMatchObject({ wins:1, perfect:1, album:1 });
    a.play('Unmask','Verdict','My records','See my collection');
    expect(a.words()).toContain('Ivory Wing Moon');
  });
  it('resolves a blackout without an audit and preserves the prize on world restore',() => {
    const { a,world } = setup('masque');
    a.open();
    a.play('Blackout','Tell the truth','Seal testimony','Evidence');
    expect(a.words()).not.toContain('Private audit');
    a.play('Table','Choose stolen mask','Ivory Wing Moon','Name the forger','Pike','Seal verdict');
    expect(a.m._annals.honours).toContain('Reader of Ash');
    const copy = new World();
    restoreWorld(copy,JSON.parse(JSON.stringify(snapshotWorld(world))));
    expect(copy.mobiles.get(a.m.serial)._annals.masque).toEqual(a.m._annals.masque);
  });
  it('seals concurrently, hides the accomplice and gives a clean escape to a player forger',() => {
    const { a,b,together } = setup('masque',2);
    together();
    expect(a.words()).toContain('FORGER');
    expect(b.words()).not.toContain('FORGER');
    a.play('Invert my clue');
    b.play('Tell the truth');
    a.play('Seal testimony');
    b.play('Seal testimony');
    a.open();
    a.play('Evidence','Back a witness','Pike','Table','Slip away');
    b.play('Choose stolen mask','Onyx Wing Moon','Name the forger','Otter','Seal verdict');
    expect(b.words()).toContain('forger slips away');
    expect(a.m._annals.honours).toContain('Shadow at the Feast');
    expect(b.m._annals.masque.wins).toBe(0);
    expect(a.m._annals.masque.wins).toBe(1);
    a.open();
    a.play('Close table');
    expect(a.words()).toContain('LOBBY');
  });
});

describe('The Last Ferry',() => {
  it('builds a board with disjoint sites and a clear docking lane for each challenge',() => {
    for (let i=0;i<60;i++) {
      const g = voyage([{}],i%3);
      const all = [...g.sites.keys(),...g.casks,...g.reefs,12,7,11,13,17];
      expect(new Set(all).size).toBe(all.length);
      expect(g.seen.size).toBe(g.mode===1?5:25);
    }
  });
  it.each(['Flood tide','Midnight fog','Broken hull'])('rescues four through %s and anchors against a surge',mode => {
    const { a } = setup('lifeline');
    a.open();
    a.play(mode);
    if (mode === 'Midnight fog') a.play('Shared tools','Fire flare','Shared tools','Ring search bell');
    a.play('North','North','Rescue','South','South','East','East','Rescue','West','West',
      'West','West','Rescue','East','East','Shared tools','Set anchor',
      'East','East','North','North','Rescue','South','South','West','West');
    expect(a.words()).toContain('All four are home');
    expect(a.m._annals.lifeline).toMatchObject({ wins:1,ashore:4,quickest:mode==='Midnight fog'?27:25 });
    expect(a.m.gold).toBe(60);
    a.play('Ship log','Back to chart');
    expect(a.m._annals.lifeline.rounds).toBe(1);
  });
  it('applies reef damage and respects finite tools',() => {
    const { a } = setup('lifeline');
    a.open();
    a.play('Broken hull','East','North');
    expect(a.words()).toContain('Hull 2');
    a.play('Shared tools','Hammer rivets','Shared tools','Rig rescue sling','Shared tools','Cut reef',
      'Shared tools','Turn wind vane','Shared tools');
    expect(a.words()).not.toContain('Hammer rivets');
    expect(a.words()).not.toContain('Rig rescue sling');
    expect(a.words()).not.toContain('Cut reef');
    expect(a.words()).not.toContain('Turn wind vane');
    expect(a.words()).toContain('Aboard 0 of 3');
  });
  it('ends a voyage on reef damage without changing real HP or gold',() => {
    const { a } = setup('lifeline');
    a.open();
    a.play('Broken hull','East','East','North','North','South','West');
    expect(a.words()).toContain('The ferry sank');
    expect(a.m._annals.lifeline).toMatchObject({wins:0,rounds:1});
    expect(a.m.gold).toBe(60);
    expect(a.m.hp).toBe(100);
  });
  it('lets the crew signal and take over after a timeout, ignoring a stale helm button',() => {
    const { a,b,together } = setup('lifeline',2);
    const now = vi.spyOn(Date,'now').mockReturnValue(100);
    together();
    const old = a.button('East');
    b.play('Crew orders','Steer home');
    a.play('Refresh');
    expect(a.words()).toContain('Flax   /   Steer home');
    const outdated = a.button('East');
    now.mockReturnValue(45101);
    b.play('Crew orders','Take the helm');
    respond(a.state,outdated);
    expect(a.words()).toContain('Ferry C3');
    b.play('East');
    respond(a.state,old);
    a.open();
    expect(a.words()).toContain('Ferry D3');
    a.play('Crew orders','Pass the helm');
    b.open();
    expect(b.words()).toContain('Your turn');
  });
});

function clearFair(a,short=false) {
  if (!short) a.play('Wind archery','Aim 5','Aim 5','Windbreak');
  a.play('Balancing act','Left','Left','Undo','Left','Left','Left','Right','Right','Right','Weigh');
  a.play('Memory parade');
  for (const n of [3,5,7]) a.play('Hide', ...Array(n).fill('Crown'));
  a.play('Market basket','+ Pear','- Pear','+ Pear','+ Candle','+ Spice','+ Silk','+ Amber','+ Tea','Sell');
  if (!short) a.play('Thorn balloons',...Array(6).fill('Inflate'));
}
describe('The Lantern Fair', () => {
  it('finds the ideal basket and deals the same fair to everyone',() => {
    expect(bestBasket([{price:12,weight:9},{price:10,weight:5},{price:9,weight:4}])).toBe(19);
    for(let i=0; i<50; i++){
      const g=fairground([{},{}],1);
      expect(new Set(g.events).size).toBe(3);
      expect(g.weights.reduce((a,b)=>a+b,0)).toBe(28);
      expect(g.decks[0].filter(n=>n<0)).toHaveLength(2);
    }
  });
  it('awards five perfect marks, remaining replay-safe after signing',() => {
    const { a } = setup('fair');
    a.open();
    a.play('Open a fair');
    clearFair(a);
    a.play('Retry / Wind archery','Aim 1','Aim 1','Aim 1');
    expect(a.words()).toContain('Kept 30');
    expect(a.words()).not.toContain('Retry / ');
    const old = a.button('Sign scorecard');
    a.play('Sign scorecard');
    respond(a.state,old);
    expect(a.m._annals.fair).toMatchObject({wins:1,rounds:1,crowns:5,ribbons:5,personal:[30,30,30,30,30]});
    expect(a.m._annals.honours).toContain('Master of Three Rings');
    a.open();
    a.play('Tent ribbons');
    expect(a.words()).toContain('Lead 30');
  });
  it('keeps solo and party scores separate and waits for every signature on a shared victory',() => {
    const { a,b,together } = setup('fair',2);
    together('Guild challenge');
    clearFair(a);
    a.play('Sign scorecard','Live standings');
    expect(a.m._annals?.fair).toBeUndefined();
    clearFair(b);
    b.play('Sign scorecard');
    a.open();
    expect(a.words()).toContain('Team 300 / 200');
    expect(a.m._annals.fair.wins).toBe(1);
    expect(b.m._annals.fair.wins).toBe(1);
  });
  it('can peek once, miss a parade and cash out the balloon pot early',() => {
    const { a } = setup('fair');
    a.open();
    a.play('Open a fair','Memory parade','Hide','Peek','Hide','Leaf','Hide','Shell',
      'Hide', ...Array(7).fill('Crown'));
    expect(a.words()).toContain('Memory parade   /   8');
    a.play('Thorn balloons','Inflate','Tie off');
    expect(a.words()).toContain('Thorn balloons   /   5');
  });
  it('supports a short competition with shared first place',() => {
    const { a,b,together } = setup('fair',2);
    together('Three tents');
    clearFair(a,true);
    clearFair(b,true);
    a.play('Sign scorecard');
    b.play('Sign scorecard');
    expect(b.words()).toContain('Winning mark   /   90');
    expect(a.m._annals.fair.ribbons).toBe(3);
    expect(b.m._annals.fair.ribbons).toBe(3);
  });
});
