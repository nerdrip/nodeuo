import { describe, expect, it, vi } from 'vitest';
import { World } from '../src/world/world.js';
import { setItemParent } from '../src/world/items.js';
import { restoreWorld, snapshotWorld } from '../src/world/persistence.js';
import { openPlayerMap, handlePlayerMapPin } from '../src/systems/player-charts.js';
import { handleNodeUOFeatureRequest } from '../src/net/handlers/nodeuo-features.js';
import { buildMapMessage } from '../../client/src/net/outgoing.js';
import register from '../../scripts/src/commands/system/living-world.js';

const route = [{ x: 122, y: 198 }, { x: 250, y: 280 }];
const chart = { x: 200, y: 240, map: 1, label: 'Minoc road', route, strokes: [route],
  pins: [{ ...route[0], label: 'Tin', kind: 'ore' }] };
function fixture() {
  const world = new World();
  const make = name => {
    const mobile = world.createMobile({ name, x: 100, y: 200, z: 0, map: 1 });
    const pack = world.createItem({ itemId: 0x0e75, parent: mobile.serial, layer: 21, gumpId: 0x3c });
    const state = { mobile, pack, ctx: { world }, send: vi.fn(), sendSystemMessage: vi.fn() };
    return state;
  };
  const alice = make('Alice'), bob = make('Bob');
  const paper = world.createItem({ itemId: 0x14eb, parent: alice.pack.serial });
  paper.definitionId = 'cartographer-paper';
  return { world, alice, bob, paper };
}
const op = (state, operation, annotation, scope = 'personal') => handleNodeUOFeatureRequest(state, {
  feature: 'world.annotations', payload: { operation, annotation, scope },
});

describe('player maps', () => {
  it('rejects new ink from a ghost even when the map remained in the pack', () => {
    const { alice, paper } = fixture();
    alice.mobile.ghost = true;
    expect(op(alice, 'inscribe', chart).ok).toBe(false);
    handlePlayerMapPin(alice, buildMapMessage(paper.serial, 6, 0, 0, 0));
    expect(alice._editingMap).toBe(0);
    expect(paper._atlas).toBeUndefined();
  });
  it('only writes a carried empty map, round-trips the drawing and displays classic pins', () => {
    const { world, alice, bob, paper } = fixture();
    expect(op(bob, 'inscribe', { ...chart, serial: paper.serial }).ok).toBe(false);
    expect(op(alice, 'inscribe', chart)).toMatchObject({ ok: true, serial: paper.serial, bound: false });
    expect(op(alice, 'inscribe', chart).ok).toBe(false);
    expect(openPlayerMap(bob, paper.serial)).toBe(true);
    expect(bob.send).not.toHaveBeenCalled();
    const restored = new World();
    restoreWorld(restored, JSON.parse(JSON.stringify(snapshotWorld(world))));
    alice.ctx.world = restored;
    alice.mobile = restored.mobiles.get(alice.mobile.serial);
    const copy = restored.items.get(paper.serial);
    expect(copy._atlas).toMatchObject(chart);
    const enhanced = vi.fn(() => true);
    expect(openPlayerMap(alice, paper.serial, enhanced)).toBe(true);
    expect(enhanced).toHaveBeenCalledWith(copy._atlas);
    expect(alice.send).not.toHaveBeenCalled();
    expect(openPlayerMap(alice, paper.serial)).toBe(true);
    const packets = alice.send.mock.calls.map(args => args[0]);
    expect(packets[0].length).toBe(19);
    expect(packets[0][0]).toBe(0x90);
    for (const packet of packets.slice(1)) {
      expect(packet[0]).toBe(0x56);
      expect(packet.length).toBe(11);
      expect(packet.readUInt32BE(1)).toBe(paper.serial);
    }
    expect(packets.filter(p => p[5] === 1).length).toBe(5);
    expect(alice.sendSystemMessage).toHaveBeenCalledWith('Tin at 122,198');
    handlePlayerMapPin(alice, buildMapMessage(paper.serial, 6, 0, 0, 0));
    expect(alice._editingMap).toBe(0);
    bob.ctx.world = restored;
    bob.mobile = restored.mobiles.get(bob.mobile.serial);
    setItemParent(restored, copy, bob.pack.serial);
    enhanced.mockClear();
    openPlayerMap(alice, paper.serial, enhanced);
    expect(enhanced).not.toHaveBeenCalled();
    openPlayerMap(bob, paper.serial, enhanced);
    expect(enhanced).toHaveBeenCalledWith(copy._atlas);
  });

  it('validates pins, paths, drawing limits and item ownership', () => {
    const { alice, paper } = fixture();
    for (const invalid of [{ x: -1 }, { y: 4096 }, { map: 7 }, { label: '   ' }, { strokes: [[null, {}]] },
      { route: Array(51).fill(route[0]) }, { route: [{ ...route[0], y: 2.5 }, route[1]] }, { pins: [{}] }]) {
      expect(op(alice, 'inscribe', { ...chart, ...invalid }).ok).toBe(false);
    }
    expect(paper._atlas).toBeUndefined();
    paper.definitionId = 'quest-item';
    expect(op(alice, 'inscribe', chart).ok).toBe(false);
    expect(openPlayerMap(alice, paper.serial)).toBe(false);
  });

  it('honors editable state and rechecks possession on every 0x56 command', () => {
    const { world, alice, bob, paper } = fixture();
    const action = (cmd, n, x = 0, y = 0) => handlePlayerMapPin(alice, buildMapMessage(paper.serial, cmd, n, x, y));
    action(1, 0, 25, 30);
    expect(paper._mapPins).toBeUndefined();
    action(6, 0);
    action(1, 0, 25, 30);
    action(2, 0, 1, 2);
    action(3, 0, 99, 98);
    action(1, 0, 320, 4);
    expect(paper._mapPins).toMatchObject([{ x: 99, y: 98 }, { x: 25, y: 30 }]);
    action(4, 1);
    expect(paper._mapPins).toHaveLength(1);
    expect(op(alice, 'inscribe', chart).ok).toBe(false);
    const restored = new World();
    restoreWorld(restored, JSON.parse(JSON.stringify(snapshotWorld(world))));
    expect(restored.items.get(paper.serial)._mapPins).toMatchObject([{ x: 99, y: 98 }]);
    paper.parent = bob.pack.serial;
    action(5, 0);
    expect(paper._mapPins).toHaveLength(1);
    expect(alice._editingMap).toBe(0);
  });

  it('scopes durable guild paths by world and refuses edits by other members', () => {
    const { world, alice, bob } = fixture();
    alice.mobile.guildId = 'craft';
    const ink = { ...route[0], map: 1, kind: 'ink', points: route, label: 'Mine' };
    expect(op(alice, 'upsert', { ...ink, points: [{ x: 9, y: -2 }, route[0]] }, 'guild').ok).toBe(false);
    const saved = op(alice, 'upsert', ink, 'guild');
    expect(saved.ok).toBe(true);
    expect(op(bob, 'list', {}, 'guild').ok).toBe(false);
    bob.mobile.guildId = 'craft';
    expect(op(bob, 'list', {}, 'guild').annotations).toMatchObject([ink]);
    expect(op(bob, 'remove', { id: saved.id }, 'guild').ok).toBe(false);
    const other = fixture().alice;
    other.mobile.guildId = 'craft';
    expect(op(other, 'list', {}, 'guild').annotations).toEqual([]);
    const restored = new World();
    restoreWorld(restored, JSON.parse(JSON.stringify(snapshotWorld(world))));
    alice.ctx.world = restored;
    expect(op(alice, 'list', {}, 'guild').annotations).toMatchObject([ink]);
    expect(op(alice, 'remove', { id: saved.id }, 'guild').ok).toBe(true);
  });

  it('does not open a different keepsake if a selected item is missing', () => {
    const { alice } = fixture();
    const commands = new Map();
    const api = { commands: { register: c => commands.set(c.name, c) },
      systems: { livingWorld: { inventory: () => [{ serial: 33 }] } } };
    register(api);
    commands.get('legends').run({ state: alice }, ['34']);
    expect(alice.sendSystemMessage).toHaveBeenCalledWith(expect.stringContaining('keepsake'));
  });
});
