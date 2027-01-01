import { afterEach, describe, expect, it, vi } from 'vitest';
import { fileURLToPath } from 'node:url';
import { World } from '../src/world/world.js';
import { restoreWorld, snapshotWorld } from '../src/world/persistence.js';
import { CommandRegistry } from '../src/net/commands.js';
import { buildHandlers, gumps } from '../src/net/handlers.js';
import { GameSystemRuntime, loadGameSystemCatalog } from '../src/systems/game-systems.js';
import { buildGumpResponse } from '../../client/src/net/outgoing.js';
import { createLivingWorld } from '../src/systems/living-world.js';
import registerTown from '../../scripts/src/commands/system/living-world.js';
import below from '../../scripts/src/commands/system/below.js';
import activities from '../../scripts/src/commands/system/activities.js';
import ventures, { selectVentures } from '../../scripts/src/commands/system/ventures.js';
import { routes } from '../../scripts/src/commands/system/_venture-routes.js';

const sourceFile = fileURLToPath(new URL('../../scripts/src/data/config/game-systems.json', import.meta.url));
const shipped = loadGameSystemCatalog(sourceFile).definitions;
const respond = buildHandlers()[0xb1];
afterEach(() => vi.restoreAllMocks());

function setup({ world = new World(), actor, withRuntime = false, skills = {} } = {}) {
  const who = actor ?? world.createMobile({ name: 'Sailor', hp: 100, stam: 100, skills, gold: 100 });
  who.isPlayer = true;
  const features = {};
  const ctx = { nodeUOSettings: { value: { features } }, world };
  const state = who.client = { mobile: who, ctx, stage: 'inWorld', send: vi.fn(), sendSystemMessage: vi.fn() };
  const commands = new CommandRegistry();
  const systems = {};
  const random = vi.fn(() => 0);
  if (withRuntime) {
    const adapters = Object.fromEntries([...shipped.map(d => d.adapter), 'trace', 'itemRegistry'].map(key => [key, {}]));
    systems.gameSystems = new GameSystemRuntime({ sourceFile, world, systems: adapters, random });
  }
  let spec;
  const api = { world, systems, commands, gumps: { send(peer, page, cb) {
    spec = page;
    return gumps.send(peer, page, cb);
  } } };
  const unload = [below, ventures, activities].map(register => register(api));
  const open = name => commands.dispatch(name, { sender: who, world, state });
  const packet = prefix => {
    const pairs = [...spec.layout.matchAll(/\{ button \d+ \d+ 4005 4007 1 0 (\d+) \} \{ (?:croppedtext \d+ \d+ \d+ \d+|text \d+ \d+) \d+ (\d+) \}/g)];
    const pair = pairs.find(([, , i]) => spec.texts[+i].startsWith(prefix));
    expect(pair, prefix + ' missing in ' + spec.texts.join(' | ')).toBeDefined();
    return buildGumpResponse({ serverSerial: who.serial, gumpSerial: spec.gumpId, buttonId: +pair[1] });
  };
  const press = (...labels) => { for (const label of labels) respond(state, packet(label)); };
  const stop = () => { unload.forEach(fn => fn()); systems.gameSystems?.dispose(); };
  return { api, world, state, features, who, rt: systems.gameSystems, random, commands,
    open, press, packet, words: () => spec.texts.join(' | '), title: () => spec.texts[1], stop };
}

function ray(f) {
  f.press('Follow the ray');
  const lock = f.who._annals.below.run.lock;
  const order = [0, 1, 2].map(n => ['Moon', 'Shell', 'Reed'][(lock + n) % 3]);
  f.press(...order.reverse());
}

function forge(f) {
  f.press('Enter the forge');
  const n = f.who._annals.below.run.target;
  const actions = { 4: ['Pull', 'Pull'], 5: ['Pull', 'Crank'], 6: ['Crank', 'Crank'], 7: ['Crank', 'Pull', 'Pull'] };
  f.press(...actions[n]);
}

function inn(f) {
  f.press('Question');
  f.press(['Bone', 'Glass', 'Copper'][f.who._annals.below.run.lock]);
}

describe('The Bell Below · standard wire responses', () => {
  it.each(Array.from({ length: 12 }, (_, i) => i))('can save the keeper without training, tide/lock cycle %i', offset => {
    vi.spyOn(Date, 'now').mockReturnValue((20100 + offset) * 86400000);
    const f = setup();
    f.open('below');
    f.press('Diver', 'Swear off');
    forge(f); ray(f); inn(f);
    f.press('Climb', 'Enter the last');
    for (let n = 0; n < 3; n++) f.press(['Echo', 'Tide', 'Forge'][(n + offset) % 3]);
    expect(f.who._annals.below.last.result).toBe('keeper');
    expect(f.who._annals.honours).toContain('Unbroken Oath');
    expect(f.who.gold).toBe(100);
    expect(f.who.hp).toBe(100);
    for (const [packet] of f.state.send.mock.calls) expect([0xb0, 0xdd]).toContain(packet[0]);
    f.stop();
  });

  it.each([['Cut the rope', 'silence'], ['Raise the island', 'dawn'], ['Evacuate', 'exodus'], ['Give the city', 'tide']])(
    'resolves a distinct outcome for %s and records it only once', (choice, result) => {
      const f = setup();
      f.open('below');
      for (let n = 0; n < 2; n++) {
        f.press('Smith', 'Follow', 'Cut the net');
        if (result === 'dawn' || result === 'silence') forge(f); else inn(f);
        f.press('Climb', choice);
        expect(f.who._annals.below.last.result).toBe(result);
        f.press('Back to the pier');
      }
      expect(f.who._annals.below.found).toEqual([result]);
      expect(f.who._annals.honours).toHaveLength(1);
      expect(f.world._livingWorld.below.count).toBe(1);
      f.stop();
    });
  it('refuses dead, replayed and disabled actions even with a gump already open', () => {
    const f = setup();
    f.open('below');
    const reply = f.packet('Seer');
    respond(f.state, reply);
    respond(f.state, reply);
    const run = f.who._annals.below.run;
    expect(run.steps).toBe(0);
    f.who.ghost = true;
    f.press('Rescue');
    expect(run.rescued).toBeUndefined();
    f.who.ghost = false;
    f.open('below');
    f.features['adventure.below'] = false;
    f.press('Swear off');
    expect(run.oath).toBe(false);
    f.stop();
  });
  it('rechecks training even if a player changes gear while the page is open', () => {
    const f = setup({ skills: { 3: 600 } });
    f.open('below');
    f.press('Seer', 'Follow');
    f.who.skills = {};
    f.press('Calm the ray');
    expect(f.who._annals.below.run.ray).toBeUndefined();
    expect(f.words()).not.toContain('Calm the ray');
    f.stop();
  });
  it('plays through mistakes, consumes a finite rope and ends an exhausted dive', () => {
    const f = setup();
    f.open('below');
    f.press('Seer', 'Follow');
    const wrong = ['Moon', 'Shell', 'Reed'][f.who._annals.below.run.lock];
    for (let i = 0; i < 5; i++) f.press(wrong);
    expect(f.who._annals.below.run.rope).toBe(false);
    for (let i = 0; i < 3 && f.who._annals.below.run; i++) f.press(wrong);
    expect(f.who._annals.below.last).toMatchObject({ result: 'drift', points: 0 });
    expect(f.world._livingWorld?.below).toBeUndefined();
    f.stop();
  });
  it('survives restore and midnight, then rechecks live skills and honours the hard challenge', () => {
    const now = vi.spyOn(Date, 'now').mockReturnValue(20100 * 86400000);
    const f = setup();
    f.open('below');
    f.press('Abyss', 'Enter the forge', 'Pull');
    const w = new World();
    restoreWorld(w, JSON.parse(JSON.stringify(snapshotWorld(f.world))));
    now.mockReturnValue(20101 * 86400000);
    const g = setup({ world: w, actor: w.mobiles.get(f.who.serial) });
    g.open('below');
    expect(g.words()).toContain('Pressure    2 / 4');
    g.who.skills = { 3: 600, 33: 500, 38: 500 };
    g.open('below');
    g.press('Fit the brake', 'Follow', 'Calm the ray', 'Question', 'Ask the dead', 'Climb', 'Cut the rope');
    expect(g.who._annals.honours).toContain('Abyss Walker');
    expect(w._livingWorld.below.day).toBe(20101);
    f.stop(); g.stop();
  });
  it('lights the public beacon on three distinct characters and resets it at midnight', () => {
    const time = vi.spyOn(Date, 'now').mockReturnValue(20100 * 86400000);
    const world = new World();
    for (let i = 0; i < 3; i++) {
      const f = setup({ world });
      f.open('below');
      f.press('Smith', 'Follow', 'Cut the net', 'Enter the forge', 'Jam the gears', 'Climb', 'Raise the island');
      f.stop();
    }
    const f = setup({ world });
    f.open('below'); f.press('Diver');
    expect(f.who._annals.below.run.air).toBe(14);
    time.mockReturnValue(20103 * 86400000);
    f.open('below');
    f.press('Retreat', 'Retreat for zero', 'Back to the pier', 'Diver');
    expect(f.who._annals.below.run.air).toBe(13);
    f.stop();
  });
});

describe('Venture Atlas', () => {
  it('pages and searches through earned titles beyond the first seven without republishing them', () => {
    const f = setup();
    const life = f.api.systems.livingWorld = createLivingWorld({ world: f.world });
    const unregister = registerTown(f.api);
    const honours = routes.map(r => r.honour);
    f.who._annals = { honours };
    f.open('titles');
    const next = f.packet('Next');
    respond(f.state, next);
    respond(f.state, next);
    f.press(honours[8]);
    expect(f.who._annals.epithet).toBe(honours[8]);
    f.open('titles captain');
    f.press('Captain of Ghosts');
    expect(f.who._annals.epithet).toBe('Captain of Ghosts');
    f.press('Show all', 'Remove title');
    expect(f.who._annals.epithet).toBeNull();
    expect(honours.length).toBe(34);
    unregister(); life.dispose(); f.stop();
  });
  it('covers the whole shipped catalog, with two standard stops on every story', () => {
    expect(new Set(routes.flatMap(r => r.ids))).toEqual(new Set(shipped.map(d => d.id)));
    expect(new Set(routes.map(r => r.honour)).size).toBe(routes.length);
    for (const r of routes) {
      expect(new Set(r.ids).size).toBe(3);
      expect(r.ids.filter(id => shipped.find(d => d.id === id).clientMode === 'enhanced').length).toBeLessThan(2);
    }
  });
  it('indexes party size, skill and active runs without creating profile data or leaking a team', () => {
    const f = setup({ withRuntime: true, skills: { Tactics: 750 } });
    const data = f.rt.ventureIndex(f.who);
    expect(data.length).toBe(100);
    expect(f.who.gameSystems).toBeUndefined();
    const rows = selectVentures(data, { group: true, compatible: true, query: 'tactics', time: 90 }, {}, 1, false);
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every(r => r.min === 1 && r.trained === 75 && r.mode !== 'enhanced' && r.minutes <= 90)).toBe(true);
    f.rt.join(f.who, 'city-restoration');
    const mine = selectVentures(f.rt.ventureIndex(f.who), { scope: 2 }, {}, 1, false);
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({ id: 'city-restoration', mine: true });
    expect(JSON.stringify(mine)).not.toContain('accountKey');
    f.stop();
  });
  it('navigates a real search and all stage/rule, recent and favourite views using standard gumps', () => {
    const f = setup({ withRuntime: true });
    f.open('ventures city restoration');
    f.press('City Restoration', 'Stage guide', 'Next', 'Previous', 'Back', 'Rewards', 'Back', 'Save favourite', 'Open activity');
    expect(f.who._annals.ventures).toEqual({ favourites: ['city-restoration'], recent: ['city-restoration'] });
    expect(f.who.gold).toBe(100);
    expect(f.words()).toContain('Join / start');
    f.open('ventures');
    f.press('Favourites');
    expect(f.words()).toContain('City Restoration');
    f.press('Atlas', 'Recently opened');
    expect(f.words()).toContain('City Restoration');
    f.stop();
  });
  it('reveals only earned endings and honours the independent switch before claiming', () => {
    const f = setup({ withRuntime: true });
    const story = routes[0];
    f.who.gameSystems = { completions: Object.fromEntries(story.ids.map(id => [id, 1])) };
    f.open('ventures');
    f.press('Stories', '3/3   Ash');
    expect(f.words()).toContain(story.reveal);
    f.features['adventure.routes'] = false;
    f.press('Claim');
    expect(f.who._annals?.honours).toBeUndefined();
    f.features['adventure.routes'] = true;
    f.open('ventures');
    f.press('Stories', '3/3   Ash', 'Claim');
    expect(f.who._annals.honours).toEqual([story.honour]);
    f.features['adventure.ventures'] = false;
    f.open('ventures');
    expect(f.state.sendSystemMessage).toHaveBeenLastCalledWith('The Venture Atlas is closed.');
    f.stop();
  });
  it('checks enhanced-only activities before offering to open them on Classic', () => {
    const f = setup({ withRuntime: true });
    f.open('ventures music-studio'); f.press('Music Studio');
    expect(f.words()).toContain('Requires NodeUO');
    expect(f.words()).not.toContain('Open activity');
    f.state.supportsNodeUO = name => name === 'game.systems';
    f.press('Refresh');
    expect(f.words()).toContain('Open activity');
    f.stop();
  });
  it('can open an adventure via the normal player command and unregister cleanly', () => {
    const f = setup();
    f.open('ventures'); f.press('The Bell Below');
    expect(f.title()).toContain('thirteenth stroke');
    f.stop();
    expect(f.commands.commands.has('ventures')).toBe(false);
  });
  it('shows a revised entry fee for confirmation instead of charging an old offer', () => {
    const f = setup({ withRuntime: true });
    const base = f.rt.definition('city-restoration');
    f.open('activity city-restoration');
    f.rt.definitions.set(base.id, { ...base, entry: { ...base.entry, gold: 67 } });
    f.press('Join / start');
    expect(f.who.gold).toBe(100);
    expect(f.rt.instanceForPlayer(f.who, base.id)).toBeFalsy();
    expect(f.words()).toContain('Entry: 67 gold');
    f.press('Join / start');
    expect(f.who.gold).toBe(33);
    f.stop();
  });
  it('pages all twelve custom stages without joining or overlapping the price', () => {
    const f = setup({ withRuntime: true });
    const base = f.rt.definition('city-restoration');
    f.rt.definitions.set(base.id, { ...base, stages: Array.from({ length: 12 }, (_, i) =>
      ({ ...base.stages[0], id: 'step-' + i, name: 'Stop number ' + (i + 1) })) });
    f.open('activity city-restoration');
    expect(f.words()).toContain('Stop number 6');
    expect(f.words()).not.toContain('Stop number 7');
    f.press('Later stages');
    expect(f.words()).toContain('Stop number 12');
    expect(f.words()).toContain('Entry:');
    f.press('Earlier stages');
    expect(f.words()).toContain('Stop number 1');
    expect(f.who.gold).toBe(100);
    f.stop();
  });
  it('exposes an accurate private forecast, recomputes, and rejects a disabled forecast action', () => {
    const f = setup({ withRuntime: true });
    f.open('activity city-restoration');
    f.press('Join / start', 'Odds and costs');
    expect(f.words()).toContain('builds momentum');
    const run = f.rt.instanceForPlayer(f.who, 'city-restoration');
    const before = JSON.stringify(f.rt.serialize());
    const forecast = f.rt.forecast(f.who, run.id);
    expect(JSON.stringify(f.rt.serialize())).toBe(before);
    expect(f.random).not.toHaveBeenCalled();
    const action = forecast.actions[1];
    const start = f.who.stam;
    f.press('assist');
    expect(run.progress).toBe(action.progress);
    expect(f.who.stam).toBe(start - action.staminaCost);
    expect(run.momentum).toBe(2);
    expect(f.rt.forecast(f.who, run.id).actions[1].chance).toBeGreaterThan(action.chance);
    run.participants.get(f.who.serial).cooldownUntil = 0;
    f.press('Refresh');
    f.features['adventure.tactics'] = false;
    f.press('review');
    expect(f.random).toHaveBeenCalledTimes(1);
    f.stop();
  });
});
