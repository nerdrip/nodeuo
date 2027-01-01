import { readFileSync } from 'node:fs';
import { afterEach, expect, it } from 'vitest';
import { createScriptGameApi } from '../src/script-game-api.js';
import { createScriptQuestsFacade } from '../src/script-facades.js';
import * as quests from '../src/systems/quests/quests.js';
import * as mlQuests from '../src/systems/quests/mlquests.js';
import { World } from '../src/world/world.js';
import { createItem } from '../src/world/items.js';
import { resolveItemType } from '../src/world/item-types.js';
import { MonsterRegistry } from '../src/world/monsters.js';
import { registerMobileTypes } from '../../scripts/src/_mobile-types.js';
import registerClassic from '../../scripts/src/quests.js';
import registerAuthored from '../../scripts/src/quests/_bulk-quests.js';
import registerBulk from '../../scripts/src/quests/bulk-extracted.js';
import registerChains from '../../scripts/src/quests/chain-loader.js';
import registerJournal from '../../scripts/src/commands/quest/questbook.js';
import registerEscorts from '../../scripts/src/quests/escortables.js';
import registerXml from '../../scripts/src/quests/xml-encounters.js';
import { unavailableReason } from '../../scripts/src/quests/_extracted.js';

const read = name => JSON.parse(readFileSync(new URL('../../scripts/src/data/' + name + '.json', import.meta.url), 'utf8'));
const rows = read('world/quests-extracted');
const templates = new Map(read('config/items').map(t => [t.definitionId, { ...t, itemId: t.artId }]));
const disposers = [];
afterEach(() => {
  for (const dispose of disposers.splice(0).reverse()) dispose();
  mlQuests.clearAll();
});

function fixture() {
  const commands = new Map(), hooks = new Set(), messages = [];
  const world = new World();
  const api = {
    world, systems: { quests }, quests: createScriptQuestsFacade(quests), mlQuests, templates,
    itemTypes: { resolve: resolveItemType }, game: createScriptGameApi({ world }), log() {},
    commands: { register: c => commands.set(c.name, c), unregister: name => commands.delete(name) },
    corpse: { addKillHook: hook => { hooks.add(hook); return () => hooks.delete(hook); } },
  };
  disposers.push(registerClassic(api), registerAuthored(api), registerBulk(api), registerJournal(api));
  const state = { sendSystemMessage: message => messages.push(message) };
  const dispatch = (sender, cmd, ...args) => commands.get(cmd).run({ state, sender, args });
  return { api, world, state, hooks, messages, dispatch };
}

it('keeps both registries distinct and refuses missing handlers without discarding old progress', () => {
  const { api, dispatch, messages } = fixture();
  const imported = mlQuests.listQuests().filter(q => q.extracted);
  expect(imported).toHaveLength(154);
  expect(quests.allQuests().filter(q => q.extracted)).toHaveLength(100);
  const inactive = imported.filter(q => q.unavailableReason);
  expect(inactive).toHaveLength(54);
  for (const { id } of inactive) {
    const mob = {};
    expect(quests.acceptQuest(mob, id), id).toBe(false);
    expect(mlQuests.offer(mob, id), id).toEqual({ ok: false, reason: 'content-unavailable' });
    expect(mob).toEqual({});
  }
  const id = 'aemaeth-one';
  const player = { activeQuests: [{ id, progress: { 0: 1 } }], mlQuests: [{ id, completed: true, progress: {} }] };
  const before = structuredClone(player);
  dispatch(player, 'questprogress');
  expect(messages.at(-1)).toContain('progress retained');
  dispatch(player, 'quests-catalog', id);
  expect(messages.at(-1)).toContain('Catalog only: missing handler for DeliverObjective');
  expect(mlQuests.turnIn(player, id)).toEqual([]);
  expect(quests.completeQuest(player, id)).toBeNull();
  expect(player).toEqual(before);
  disposers.push(registerChains(api));
  for (const story of ['friends-of-the-library', 'ghost-of-covetous', 'honest-beggar']) {
    dispatch(player, 'questaccept', story);
    expect(messages.at(-1)).toContain('[chain start ' + story);
  }
  expect(player).toEqual(before);
  disposers.push(registerEscorts(api), registerXml(api));
  for (const quest of ['escort-to-dugan', 'pride-of-the-ambush']) expect(mlQuests.offer({}, quest).ok, quest).toBe(true);
  expect(mlQuests.listQuests().filter(q => q.unavailableReason)).toHaveLength(52);
});

it('checks every generic import through both kill hooks or backpack scans and both real turn-in commands', () => {
  const { world, state, hooks, dispatch, messages } = fixture();
  const registry = new MonsterRegistry(), mobiles = read('config/mobile-types');
  for (const row of read('config/monsters')) registry.register(row);
  registerMobileTypes({ monsters: registry }, mobiles);
  const eligible = rows.filter(row => !unavailableReason(row));
  expect(eligible.filter(row => row.objectives[0].kind === 'ObtainObjective')).toHaveLength(60);
  expect(eligible.filter(row => row.objectives[0].kind === 'SlayObjective')).toHaveLength(40);
  expect(eligible.filter(row => !row.rewards.length)).toHaveLength(38);
  for (const row of eligible) {
    const id = row.class.replace(/Quest$/, '').replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase();
    expect(mlQuests.getQuest(id)?.servuoClass, id).toBe(row.class);
    expect(quests.getQuest(id)?.name, id).toBe(mlQuests.getQuest(id).title);
    for (const ml of [false, true]) {
      const sender = world.createMobile({ name: 'Pilgrim' });
      sender.client = state;
      const pack = createItem(world, { itemId: 0x0E75, parent: sender.serial, layer: 21, gumpId: 0x3C });
      if (ml) expect(mlQuests.offer(sender, id).ok, id).toBe(true);
      else expect(quests.acceptQuest(sender, id), id).toBe(true);
      for (const o of row.objectives) {
        if (o.kind === 'SlayObjective') {
          const key = o.type.replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase();
          const victim = registry.get(key);
          expect(victim?.kind, o.type).toBeTruthy();
          for (let n = 0; n < o.qty; n++) for (const hook of hooks) hook(world, victim, sender);
        } else {
          const tpl = resolveItemType(o.type);
          expect(tpl, o.type).toBeTruthy();
          createItem(world, { parent: pack.serial, itemId: tpl.itemId, definitionId: o.type, amount: o.qty, questItem: true });
        }
      }
      const claim = () => ml ? dispatch(sender, 'mlquest', 'turn', id) : dispatch(sender, 'questturn', id);
      claim();
      const note = id + ' (' + (ml ? 'ML' : 'classic') + '): ' + messages.at(-1);
      expect(ml ? sender.mlQuests[0].turnedIn : !sender.activeQuests.length, note).toBe(true);
      const goods = () => [...world.items.values()].filter(i=>i.parent===pack.serial);
      const paid = goods();
      expect(paid.length, note).toBeGreaterThan(0);
      if (!row.rewards.length) {
        const reward = quests.getQuest(id).reward;
        expect(reward.gold, id).toBeGreaterThan(0);
        expect(paid.reduce((n,i)=>n+(i.itemId===0x0eed?i.amount:0),0), note).toBe(reward.gold);
      }
      const receipt = paid.map(i=>[i.serial,i.amount]);
      claim();
      expect(goods().map(i=>[i.serial,i.amount]), id).toEqual(receipt);
    }
  }
});

it('keeps authored replacements on reload and rejects ambiguous or malformed objectives', () => {
  const { api } = fixture();
  const id = 'marauders';
  const authored = mlQuests.replaceQuest({ id, title: 'Local quest', objectives: [{ type: 'talk', keyword: 'news' }] });
  const dispose = registerBulk(api);
  dispose();
  expect(mlQuests.getQuest(id)).toBe(authored);
  const goal = { kind: 'ObtainObjective', type: 'Map', qty: 1 };
  for (const objectives of [[], [null], [goal, goal], [goal, { ...goal, kind: 'SlayObjective' }], [{ ...goal, qty: 0 }]]) {
    expect(unavailableReason({ objectives })).toBeTruthy();
  }
});
