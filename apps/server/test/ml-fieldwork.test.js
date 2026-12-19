import { existsSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as protocol from '@uo/protocol';
import { World } from '../src/world/world.js';
import { MonsterRegistry } from '../src/world/monsters.js';
import { AIScheduler } from '../src/world/ai.js';
import { Spawner } from '../src/spawner.js';
import { createScriptGameApi } from '../src/script-game-api.js';
import { CommandRegistry } from '../src/net/commands.js';
import { landProvider } from '../src/world/land-provider.js';
import { resolveStep } from '../src/world/movement.js';
import { snapshotWorld, restoreWorld } from '../src/world/persistence.js';
import { registerItemScript, unregisterItemScript, dispatchItemEvent } from '../src/world/item-scripts.js';
import { getTemplate, registerTemplate, unregisterTemplate } from '../src/world/templates.js';
import { resolveItemType } from '../src/world/item-types.js';
import { rollMagicProperties } from '../src/world/loot.js';
import * as corpse from '../src/corpse.js';
import * as mlQuests from '../src/systems/quests/mlquests.js';
import * as quests from '../src/systems/quests/quests.js';
import * as questConversation from '../src/systems/quests/quest-conversation.js';
import * as peerlessBosses from '../src/systems/bosses/peerless-bosses.js';
import monsters from '../../scripts/src/data/config/monsters.json';
import items from '../../scripts/src/data/config/items.json';
import spawns from '../../scripts/src/data/world/xmlspawners.json';
import aggressive from '../../scripts/src/npcs/ai/aggressive.js';
import mage from '../../scripts/src/npcs/ai/mage-ai.js';
import authored from '../../scripts/src/quests/_bulk-quests.js';
import content from '../../scripts/src/quests/_quest-content.js';
import dialogues from '../../scripts/src/quests/_dialogues.js';
import { FIELD_NPCS, FIELD_ROUTES, FIELD_SPAWNS } from '../../scripts/src/quests/_fieldwork.js';
import journal from '../../scripts/src/commands/quest/questbook.js';
import arrow from '../../scripts/src/commands/quest/quest.js';
import exodus from '../../scripts/src/systems/exodus-encounter.js';

const cleanup = [];
afterEach(() => {
  while (cleanup.length) cleanup.pop()();
  mlQuests.clearAll();
  vi.restoreAllMocks();
});
function setup() {
  const world = new World();
  world._createWorldDone = true;
  const windows = [], messages = [];
  const api = {
    world, game: createScriptGameApi({ world, protocol }), corpse, protocol, ctx: {},
    itemScripts: { register: registerItemScript, unregister: unregisterItemScript },
    ai: new AIScheduler(world, {}), combat: {}, log: vi.fn(),
    commands: new CommandRegistry(), monsters: new MonsterRegistry(), systems: { peerlessBosses },
    templates: { registerTemplate, unregisterTemplate, get: getTemplate },
    loot: { rollMagicProperties, register() {}, unregister() {} }, itemTypes: { resolve: resolveItemType },
    mlQuests, quests, questConversation, quest: { show: vi.fn() },
    gumps: { send: (_state, spec, reply) => windows.push({ spec, reply }) },
  };
  for (const tpl of items) registerTemplate(tpl);
  for (const tpl of monsters) api.monsters.register(tpl);
  api.spawner = new Spawner(world, (...args) => api.ctx.spawnFactory(...args));
  cleanup.push(() => api.spawner.dispose(), aggressive(api), mage(api), authored(api),
    content(api), dialogues(api), journal(api), arrow(api), exodus(api));
  const player = world.createMobile({ body: 400, name: 'Tracker', hp: 100, x: 1416, y: 1555, z: 30, map: 1 });
  player.isPlayer = true;
  const state = player.client = { mobile: player, send() {}, account: { accessLevel: 'Player' },
    supportsNodeUO: () => true, sendSystemMessage: text => messages.push(text) };
  world.markMobileOnline(player);
  api.game.item.create({ itemId: 0xe75, layer: 21, parent: player.serial });
  const pack = () => [...api.game.inventory.packItems(player)];
  const command = line => api.commands.dispatch(line, { state, sender: player, world });
  function talk(kind, input) {
    const npc = api.game.findMobile(m => m.kind === kind);
    expect(npc, kind).toBeTruthy();
    expect(questConversation.beginConversation({ playerState: state, npc, kind: npc.kind })).toBeTruthy();
    return questConversation.advanceConversation({ playerState: state, npc, input });
  }
  function kill(kind, props = {}) {
    const mob = api.ctx.spawnFactory(world, kind, { map: player.map, x: player.x + 1, y: player.y, z: player.z });
    expect(mob?.kind, kind).toBe(kind);
    Object.assign(mob, props);
    corpse.killMobile(world, mob, player);
  }
  return { api, world, player, state, pack, command, talk, kill, windows, messages };
}

describe('Mondain field quests', () => {
  it('places each giver once and resolves the guide on the right facet', () => {
    const { api, world, command, windows } = setup();
    expect(api.questContent.placeCanonicalNpcs().added).toBe(0);
    for (const [id, giver] of Object.entries(api.questNamed)) {
      const { kind = id, mapHint } = giver;
      if (!mapHint) continue;
      const match = [...world.mobiles.values()].filter(m => m.kind === kind);
      expect(match, kind).toHaveLength(1);
      expect(match[0]).toMatchObject(mapHint);
      const { map, x, y, z } = mapHint;
      if (existsSync(new URL('../../client/public/assets/map' + map + '.bin', import.meta.url))) {
        expect(resolveStep(map, x, y, z, x, y), kind).toBe(z);
        expect([[1,0],[0,1],[-1,0],[0,-1]].some(([dx,dy]) => {
          const nz = resolveStep(map,x,y,z,x+dx,y+dy);
          return nz != null && resolveStep(map,x+dx,y+dy,nz,x,y) === z;
        }), kind).toBe(true);
      }
    }
    command('mlquest guide');
    expect(windows[0].spec.texts).toContain('Page 1/3');
    command('mlquest guide exodus-encounter');
    expect(api.quest.show).not.toHaveBeenCalled();
    command('mlquest guide bard-mastery-despair');
    expect(api.quest.show).toHaveBeenCalledWith(expect.anything(), 1417, 1555);
    const reloaded = new World();
    restoreWorld(reloaded, JSON.parse(JSON.stringify(snapshotWorld(world))));
    for (const { kind } of Object.values(FIELD_NPCS)) {
      expect([...reloaded.mobiles.values()].filter(m => m.kind === kind), kind).toHaveLength(1);
    }
  });

  it('moves only generated quest givers from obsolete locations and keeps their serials', () => {
    const { api, world } = setup();
    const routes = {
      'lady-yelena': ['twisted-weald-pixies', 2],
      'lord-oaks-npc': ['heart-wood-treefellows', 1],
      'wraith-elder': ['bedlam-wraiths', 3],
      'solen-emissary-red': ['red-solen-hive', 1],
      'solen-emissary-black': ['black-solen-hive', 0],
    };
    const before = new Map();
    for (const [kind, [groupId, map]] of Object.entries(routes)) {
      const cfg = api.questNamed[kind];
      expect(cfg.mapHint.map).toBe(map);
      expect(api.spawner.groups.get(groupId)).toMatchObject({ map, walkable: true });
      const actor = api.game.findMobile(m => m.kind === kind);
      before.set(kind, actor.serial);
      api.game.mobile.move(actor, { ...cfg.legacyHint, z: 0 });
    }
    const custom = world.createMobile({ name: 'the Wraith Elder', map: 3, x: 100, y: 1667, z: 0 });
    expect(api.questContent.placeCanonicalNpcs().added).toBe(0);
    for (const [kind, serial] of before) {
      expect(world.mobiles.get(serial)).toMatchObject(api.questNamed[kind].mapHint);
    }
    expect(custom).toMatchObject({ map: 3, x: 100, y: 1667 });
    expect(api.questContent.placeCanonicalNpcs().added).toBe(0);
  });

  it('has a live spawn source for every hunt including the newly seeded groups', () => {
    const { api, player } = setup();
    const xml = new Set(spawns.filter(s => s.isRunning && s.maxCount > 0)
      .flatMap(s => s.kinds.map(k => k.name.toLowerCase())));
    for (const { kind, x, y, z, map } of FIELD_SPAWNS) {
      if (!existsSync(new URL('../../client/public/assets/map' + map + '.bin', import.meta.url))) {
        vi.spyOn(landProvider, 'landAt').mockReturnValue({ tileId: 3, z });
        vi.spyOn(landProvider, 'staticsAt').mockReturnValue([]);
      }
      Object.assign(player, { map, x, y, z });
      api.world.sectors.moveMobile(player);
      const group = api.spawner.groups.get('ml-field:' + kind);
      const then = Date.now() + 60_000;
      api.spawner.activateNear(player, 64, then);
      for (let n = 0; n < 6 && !group.spawnedSerials.size; n++) api.spawner.tick(Math.max(then, group.nextSpawnAt));
      const mob = api.game.mobileBySerial([...group.spawnedSerials][0]);
      expect(mob?.kind, kind).toBe(kind);
      expect(api.ai.bindings.has(mob.serial)).toBe(true);
      expect(resolveStep(map, mob.x, mob.y, mob.z, mob.x, mob.y)).toBe(mob.z);
      xml.add(kind.replaceAll('-', ''));
    }
    for (const route of Object.values(FIELD_ROUTES)) {
      for (const drop of route.finds ?? []) {
        expect(drop.kinds.some(kind => xml.has(kind.replaceAll('-', ''))), drop.item).toBe(true);
        expect(getTemplate(drop.item)?.itemId, drop.item).toBe(drop.art);
      }
    }
  });

  const runs = [
    ['uzeraan-turmoil', { 'orc-bomber': 5 }],
    ['dark-tides', { 'lich-lord': 1 }],
    ['eminos-undertaking', { outcast: 10 }],
    ['bard-mastery-despair', { wraith: 1 }],
    ['bard-mastery-inspire', { harpy: 1 }],
    ['bard-mastery-invigorate', { gazer: 1 }],
    ['bard-mastery-perseverance', { gargoyle: 1 }],
    ['bard-mastery-resilience', { reaper: 1 }],
    ['bard-mastery-tribulation', { imp: 1 }],
    ['eodon-tribesfolk', { 'myrmidex-warrior': 5, 'myrmidex-larva': 5, 'myrmidex-drone': 15 }],
    ['britain-library-collector', { lich: 5 }],
    ['heartwood-mad-scientist', {}],
    ['heartwood-tree-friend', { reaper: 3 }],
    ['witch-apprentice', { imp: 1 }],
    ['the-summoning', { wraith: 3, reaper: 5, 'summoned-daemon': 1 }],
    ['the-ritual', { gargoyle: 4 }],
    ['exodus-encounter', { 'exodus-minion': 8 }],
  ];
  it.each(runs)('offers, supplies and settles %s only once', (id, targets) => {
    const { api, world, player, command, pack, talk, kill, messages } = setup();
    const def = mlQuests.getQuest(id);
    const report = def.objectives.find(o => o.type === 'talk')?.keyword;
    const accept = def.giverKind === 'BardMaster' ? report : def.giverKind === 'Librarian' ? 'donate' : 'accept';
    expect(talk(def.giverKind, accept).terminal).toBe(true);
    const q = player.mlQuests.find(q => q.id === id);
    expect(q).toBeTruthy();
    if (report) talk(def.giverKind, report);
    if (id === 'heartwood-mad-scientist') {
      const tpl = getTemplate('reagent-mandrake');
      api.game.mobile.giveItem(player, { contentDef: tpl, amount: 5 });
    }
    for (const [kind, count] of Object.entries(targets)) {
      for (let n = 0; n < count; n++) kill(kind);
    }
    if (id === 'exodus-encounter') {
      const altar = api.game.findItem(i => i.script === 'exodus-summoning-altar');
      Object.assign(player, { x: altar.x + 1, y: altar.y, z: altar.z, map: altar.map });
      const use = () => dispatchItemEvent(world, altar, 'onUse', player);
      use();
      use();
      const bosses = [...world.mobiles.values()].filter(m => m.kind === 'exodus');
      expect(bosses).toHaveLength(1);
      corpse.killMobile(world, bosses[0], player);
    }
    if (report) {
      expect(q.progress['talk:' + report]).toBeFalsy();
      expect(talk(def.giverKind, report).terminal).toBe(true);
    }
    command('quest list-gump');
    expect(messages, JSON.stringify(q)).toContain('MLQ claim ' + id);
    command('mlquest turn ' + id);
    expect(q.turnedIn, messages.at(-1)).toBe(true);
    const delivered = pack().map(i => [i.serial, i.amount]);
    command('mlquest turn ' + id);
    expect(pack().map(i => [i.serial, i.amount])).toEqual(delivered);
    for (const goal of def.objectives.filter(o => o.type === 'collect')) {
      expect(pack().find(i => i.definitionId === goal.definitionId)).toBeUndefined();
    }
    for (const reward of def.rewards) {
      if (reward.type === 'item') {
        const item = pack().find(i => i.definitionId === reward.itemType);
        expect(item, reward.itemType).toBeTruthy();
        if (item.clothing) expect(item.equipLayer).toBeGreaterThan(0);
        if (item.blessed) expect(pack().filter(i => i.parent === item.serial)).toHaveLength(2);
      }
      if (reward.type === 'mastery') expect(player.masteryUnlocked.has('bard:' + report)).toBe(true);
      if (reward.type === 'gold') expect(pack().filter(i => i.itemId === 0xeed).reduce((sum, i) => sum+i.amount, 0)).toBe(reward.amount);
    }
    talk(def.giverKind, accept);
    expect(player.mlQuests.find(q => q.id === id).turnedIn === true).toBe(def.unique);
  });

  it('rejects pet kills, checks real stock again and replaces lost drops without overpaying', () => {
    const { api, player, talk, command, kill, pack } = setup();
    kill('imp');
    expect(pack()).toHaveLength(0);
    talk('WitchSherry', 'accept');
    kill('imp', { summoned: true });
    kill('imp', { controlMaster: player.serial });
    expect(pack()).toHaveLength(0);
    kill('imp');
    kill('imp');
    expect(pack()).toHaveLength(1);
    talk('WitchSherry', 'apprentice');
    api.game.item.destroy(pack()[0]);
    command('mlquest turn witch-apprentice');
    expect(player.mlQuests[0].completed).toBe(false);
    kill('imp');
    command('mlquest turn witch-apprentice');
    expect(player.mlQuests[0].turnedIn).toBe(true);
  });
});
