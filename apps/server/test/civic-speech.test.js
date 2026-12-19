import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as protocol from '@uo/protocol';
import { decodeBuyList, decodeContainerContents, decodeOpenContainer } from '../../client/src/net/incoming.js';
import { buildUnicodeSpeech } from '../../client/src/net/outgoing.js';
import registerStable from '../../scripts/src/commands/economy/stable.js';
import registerBanker from '../../scripts/src/npcs/vendors/banker.js';
import registerHealer from '../../scripts/src/npcs/vendors/healer.js';
import registerVendors from '../../scripts/src/npcs/vendors/vendor.js';
import { CommandRegistry } from '../src/net/commands.js';
import { buildHandlers, vendors } from '../src/net/handlers.js';
import { AIScheduler, wanderBehavior } from '../src/world/ai.js';
import { NpcRegistry } from '../src/world/npcs.js';
import { restoreWorld, snapshotWorld } from '../src/world/persistence.js';
import { World } from '../src/world/world.js';

const templates = JSON.parse(readFileSync(new URL('../../scripts/src/data/config/npcs.json', import.meta.url), 'utf8'));
const pos = { x: 100, y: 120, z: 5, map: 1 };
const disposers = [];
afterEach(() => {
  for (const dispose of disposers.splice(0).reverse()) dispose();
});

function setup(previous, shops = { register() {} }) {
  const world = new World();
  if (previous) restoreWorld(world, JSON.parse(JSON.stringify(snapshotWorld(previous))));
  const npcs = new NpcRegistry();
  for (const row of templates) npcs.register(row);
  const commands = new CommandRegistry();
  const speech = vi.fn(() => new Uint8Array([0xae]));
  const ai = new AIScheduler(world, { unicodeSpeechPacket: speech, tickBudgetMs: 1000 });
  ai.registerBehavior(wanderBehavior);
  const ctx = { world, ai, commands, config: {} };
  const api = { ctx, world, npcs, ai, protocol, commands, vendors: shops };
  disposers.push(registerStable(api), registerBanker(api), registerHealer(api), registerVendors(api));
  const mobile = previous ? [...world.mobiles.values()].find(m => m.isPlayer)
    : world.createMobile({ ...pos, name: 'Speaker' });
  mobile.isPlayer = true;
  const state = {
    ctx, mobile, stage: 'inWorld', account: { accessLevel: 'Player' },
    send: vi.fn(), sendSystemMessage: vi.fn(), openContainers: new Set(),
  };
  mobile.client = state;
  const handlers = buildHandlers();
  function say(text) {
    const pkt = typeof text === 'string' ? buildUnicodeSpeech(text) : text;
    handlers[pkt[0]](state, pkt);
    ai._tickAll();
  }
  const spawn = (kind, x = 101) => api.vendors.spawnAt(kind, { ...pos, x });
  const opened = () => state.send.mock.calls.filter(([packet]) => packet[0] === 0x24).length;
  return { world, state, ai, spawn, say, opened, speech, npcs };
}

describe('civic NPC speech from client packet to scheduled service', () => {
  it('lets just one teller open the box per request, including an immediate reopen', () => {
    const { world, spawn, say, opened, state, speech } = setup();
    spawn('banker');
    spawn('banker-female', 102);
    const box = world.createItem({ ...pos, itemId: 0x09ab, parent: state.mobile.serial, layer: 29 });
    const coins = world.createItem({ ...pos, itemId: 0x0eed, parent: box.serial, amount: 125 });
    say('bank');
    expect(opened()).toBe(1);
    expect(state.openContainers.has(box.serial)).toBe(true);
    const packets = state.send.mock.calls.map(([packet]) => packet);
    expect(decodeOpenContainer(packets.find(p => p[0] === 0x24))).toMatchObject({ serial: box.serial, gumpId: 0x004a });
    expect(decodeContainerContents(packets.find(p => p[0] === 0x3c)).items).toEqual([
      expect.objectContaining({ serial: coins.serial, parent: box.serial, amount: 125 }),
    ]);
    say('BANK');
    expect(opened()).toBe(2);
    expect(speech).toHaveBeenCalledTimes(1);
    say('balance');
    expect(state.sendSystemMessage.mock.calls.filter(([msg]) => /bank balance/.test(msg))).toEqual([
      ['Thy bank balance is 125 gold.'],
    ]);
  });

  it('discards malformed encoded speech before it reaches any service', () => {
    const { spawn, say, opened, state } = setup();
    spawn('banker');
    state.send.mockClear();
    const header = [0xad, 0, 20, 0xc0, 3, 0xb2, 0, 3, 69, 78, 85, 0];
    say(Uint8Array.of(...header, 0, 0x70, 2, 98, 97, 110, 107, 0)); // missing packed keywords
    say(Uint8Array.of(...header, 0, 0x10, 2, 0xff, 97, 110, 107, 0)); // invalid UTF-8
    expect(opened()).toBe(0);
    expect(state.send).not.toHaveBeenCalled();
  });

  it('honours the service behind a generated wander template and a stale wanderer save', () => {
    const first = setup();
    first.npcs.register({ definitionId: 'gypsy-banker', role: 'npc', bodyId: 400, behavior: 'wander' });
    const teller = first.spawn('gypsy-banker');
    first.say('bank');
    expect(first.opened()).toBe(1);
    Object.assign(teller, { vendorKind: 'wanderer', aiBehavior: 'wander', _listensToSpeech: false });
    const loaded = setup(first.world);
    loaded.say('bank');
    expect(loaded.opened()).toBe(1);
  });

  it('hears the ClassicUO encoded keyword packet and enforces the 12-tile and criminal gates', () => {
    const { spawn, say, opened, state } = setup();
    spawn('banker', 113);
    say('bank');
    expect(opened()).toBe(0);
    spawn('banker', 112);
    state.mobile.criminalUntil = Date.now() + 10000;
    say('bank');
    expect(opened()).toBe(0);
    expect(state.sendSystemMessage).toHaveBeenCalledWith(expect.stringContaining('criminal'));
    state.mobile.criminalUntil = 0;
    // Count=1, keyword 0x002, then NUL-terminated UTF-8 "bank".
    say(Uint8Array.of(0xad, 0, 20, 0xc0, 3, 0xb2, 0, 3, 69, 78, 85, 0, 0, 0x10, 2, 98, 97, 110, 107, 0));
    expect(opened()).toBe(1);
  });

  it('repairs a stale shop binding as well as a standalone banker across a restart', () => {
    const first = setup();
    const teller = first.spawn('banker');
    Object.assign(teller, { aiBehavior: 'vendor', _listensToSpeech: false, _speechKeywords: [] });
    const standalone = first.world.createMobile({ ...pos, name: 'Aldwin' });
    standalone.aiBehavior = 'banker';
    const override = first.spawn('banker', 103);
    override.aiBehavior = override.xmlAiOverride = 'wander';
    const { ai, say, opened, world } = setup(first.world);
    for (const { serial } of [teller, standalone]) {
      expect(ai.bindings.get(serial)?.behavior).toBe('banker');
      expect(world.mobiles.get(serial)._speechKeywords).toContain('bank');
    }
    expect(ai.bindings.get(override.serial)?.behavior).toBe('wander');
    expect(world.mobiles.get(override.serial)._listensToSpeech).toBe(false);
    say('bank');
    expect(opened()).toBe(1);
  });

  it('delivers an explicit request to a healer even at full health', () => {
    const { spawn, speech, say } = setup();
    spawn('healer');
    say('heal');
    expect(speech.mock.calls.some(([, line]) => /good health/.test(line))).toBe(true);
  });

  it.each(['stablemaster', 'animaltrainer'])('opens the stable panel on speech near %s', (kind) => {
    const { spawn, say, state } = setup();
    spawn(kind);
    say('stable');
    expect(state.sendSystemMessage).toHaveBeenCalledWith('@@OPEN_STABLE_GUMP@@');
  });

  it('lets just the nearest shop respond to a trade request in a market', () => {
    const { spawn, say, state } = setup(null, vendors);
    const far = spawn('provisioner', 102);
    const near = spawn('mage');
    for (const npc of [far, near]) disposers.push(() => vendors.unregister(npc.serial));
    say('vendor buy');
    const replies = state.send.mock.calls.filter(([packet]) => packet[0] === 0x74);
    expect(replies.map(([packet]) => decodeBuyList(packet).vendor)).toEqual([near.serial]);
  });
});
