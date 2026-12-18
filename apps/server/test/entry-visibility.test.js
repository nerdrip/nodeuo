import { EventEmitter } from 'node:events';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { healthUpdate, huffmanDecompress, mobileIncoming } from '@uo/protocol';
import { classicPacketForClient } from '../src/net/classic-packet-compatibility.js';
import { NODEUO_JSON_SUBPROTOCOL, NodeUOWorldField, parseNodeUOFrame, stableJsonFingerprint } from '@uo/nodeuo-protocol';
import { trySendNodeUOEntityDelta } from '../src/net/handlers/nodeuo-modern.js';
import { PositionBacklog } from '../src/net/position-backlog.js';
import { buildHandlers, refreshSurroundings } from '../src/net/handlers.js';
import { sendEntryWindow } from '../src/net/handlers/entry-visibility.js';
import { NetState, Stage } from '../src/net/net-state.js';
import { World } from '../src/world/world.js';

const peers = [];
afterEach(() => {
  for (const peer of peers.splice(0)) peer._onClose();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

function setup(huffmanOutgoing, modern = false) {
  vi.spyOn(console, 'log').mockImplementation(() => {});
  const world = new World();
  const handlers = buildHandlers();
  const spawn = (x = 100) => world.createMobile({ map: 1, x, y: 100, body: 400, z: 0 });
  function peer(x, major = 7) {
    const mob = spawn(x);
    const frames = [];
    const socket = Object.assign(new EventEmitter(), {
      readyState: 1, bufferedAmount: 0, close: vi.fn(),
      send(data) { frames.push(huffmanOutgoing ? huffmanDecompress(data) : data); },
    });
    const state = new NetState(socket, {
      nodeUOTransportVersion: modern ? NODEUO_JSON_SUBPROTOCOL : '',
      world, handlers, id: mob.serial, config: { huffmanOutgoing, shardName: 'Entry' },
    });
    peers.push(state);
    Object.assign(mob, { accountName: 'player-' + mob.serial, isPlayer: true, client: state });
    Object.assign(state, {
      mobile: mob, stage: Stage.InWorld, _visibleMobiles: new Set(),
      clientVersion: { major, minor: 0, revision: 99, patch: 0 },
    });
    return { state, mob, frames, stream: () => Buffer.concat(frames) };
  }
  const entrant = peer(100);
  const { mob, state } = entrant;
  const pack = world.createItem({ parent: mob.serial, layer: 21, itemId: 0x0e75, gumpId: 0x3c });
  const shirt = world.createItem({ parent: mob.serial, layer: 5, itemId: 0x1517, hue: 53 });
  world.createItem({ parent: pack.serial, itemId: 0x0eed });
  function enter() {
    mob.client = state.mobile = null;
    state.account = { username: mob.accountName, mobileSerial: mob.serial };
    state.stage = Stage.CharList;
    world.enableOnlineMobileIndex();
    world.enableSpatialIndexes();
    const select = Buffer.alloc(73);
    select[0] = 0x5d;
    handlers[0x5d](state, select);
  }
  return { world, peer, entrant, spawn, enter, pack, shirt };
}

describe('initial Classic visibility window', () => {
  it.each([false, true])('preserves login order and per-viewer equipment with Huffman %s', (compressed) => {
    const { world, peer, entrant, spawn, enter, pack, shirt } = setup(compressed);
    const legacy = peer(101, 5), modern = peer(102), narrow = peer(120), wide = peer(120);
    wide.state.updateRange = 24;
    const privateViewer = peer(103);
    privateViewer.mob.nodeUOWorldLayer = 'private';
    spawn().hidden = true;
    spawn().mounted = true;
    spawn().isPlayer = true;
    const visible = Array.from({ length: 40 }, () => spawn());
    const items = Array.from({ length: 65 }, () => world.createItem({ itemId: 0x0eed, map: 1, x: 100, y: 100 }));
    const anchor = Object.assign(items[62], { _multiAnchor: true, multiId: 0x42 });
    entrant.state.ctx.houses = {
      houseByMultiSerial: (id) => id === anchor.serial ? { customizable: true, revision: 9 } : null,
    };
    const onLogin = vi.fn(() => entrant.frames.length);
    world.events.on('player:login', onLogin);
    const batch = vi.spyOn(entrant.state, 'sendBatch');
    enter();
    expect(entrant.state.stage).toBe(Stage.InWorld);
    expect(onLogin).toHaveReturnedWith(entrant.frames.length);
    const ops = entrant.frames.map((p) => p[0]);
    expect(ops[0]).toBe(0x1b);
    expect(ops.indexOf(0x55)).toBeGreaterThan(ops.indexOf(0x78));
    expect(ops.indexOf(0x55)).toBeLessThan(ops.lastIndexOf(0x78));
    expect(batch.mock.calls.map(([rows]) => rows.length)).toEqual([64, 20, 64, 2]);
    const entry = batch.mock.calls.flatMap(([rows]) => rows);
    expect(entry.slice(0, 84).map(p => p[0])).toEqual(Array(42).fill([0x78, 0xa1]).flat());
    expect(entry.slice(-4).map(p => p[0])).toEqual([0xf3, 0xbf, 0xf3, 0xf3]);
    expect(entrant.state._visibleItems).toEqual(new Set(items.map(item => item.serial)));
    expect(entrant.state._visibleMobiles).toEqual(new Set([legacy.mob, modern.mob, ...visible].map(m => m.serial)));
    const self = mobileIncoming({ ...entrant.mob, equipment: [pack, shirt] });
    const hp = healthUpdate({ serial: entrant.mob.serial, current: 50, max: 50 });
    for (const observer of [legacy, modern, wide]) {
      expect(observer.stream()).toEqual(Buffer.concat([classicPacketForClient(observer.state, self), hp]));
      expect(observer.state._visibleMobiles.has(entrant.mob.serial)).toBe(true);
    }
    expect(legacy.stream().length).toBeLessThan(modern.stream().length);
    expect(narrow.frames).toHaveLength(0);
    expect(privateViewer.frames).toHaveLength(0);
  });

  it('keeps individual writes for a pressured peer and the original sendItem fallback', () => {
    const { world, peer, entrant } = setup(false);
    const slow = peer(102);
    const batch = vi.spyOn(slow.state, 'sendBatch');
    slow.state.ws.bufferedAmount = slow.state.backpressureLimits.hard - 1;
    const item = world.createItem({ x: 100, y: 100, map: 1, itemId: 0x0eed });
    entrant.state.sendBatch = undefined;
    const sendItem = vi.spyOn(entrant.state, 'sendItem');
    sendEntryWindow(entrant.state);
    expect(batch).not.toHaveBeenCalled();
    expect(slow.frames.map(row => row[0])).toEqual([0x78, 0xa1]);
    expect(slow.state.ws.close).not.toHaveBeenCalled();
    expect(sendItem).toHaveBeenCalledWith(item);
    expect(entrant.frames.map(row => row[0])).toEqual([0x78, 0xa1, 0xf3]);
    entrant.mob.hidden = true;
    sendEntryWindow(entrant.state);
    expect(slow.frames).toHaveLength(2);
  });
});

const nextTurn = () => new Promise(resolve => setImmediate(resolve));

describe('visibility bursts during travel', () => {
  it.each([false, true])('preserves the complete Classic refresh stream with Huffman %s', async (compressed) => {
    async function run(grouped) {
      const { world, entrant, spawn } = setup(compressed);
      const { state } = entrant;
      const npcs = Array.from({ length: 65 }, () => spawn().serial);
      spawn().hidden = true;
      spawn().nodeUOWorldLayer = 'private';
      const items = Array.from({ length: 91 }, () =>
        world.createItem({ itemId: 0x0eed, map: 1, x: 100, y: 100 }).serial);
      state._visibleMobiles = new Set(Array.from({ length: 70 }, (_, i) => 80000 + i));
      state._visibleItems = new Set(Array.from({ length: 130 }, (_, i) => 0x40002000 + i));
      for (const id of state._visibleItems) state._houseRevisions.set(id, 1);
      for (const id of state._visibleMobiles) state._lastEntityDelta.set(id + ':1', 'old');
      if (!grouped) state.sendBatch = state.sendRemoveBatch = undefined;
      world.enableSpatialIndexes();
      refreshSurroundings(state);
      expect(state._visibleItems.size).toBe(30);
      for (let i = 0; i < 3; i++) await nextTurn();
      expect(state._visibleMobiles).toEqual(new Set(npcs));
      expect(state._visibleItems).toEqual(new Set(items));
      expect(state._houseRevisions.size).toBe(0);
      expect(state._lastEntityDelta.size).toBe(0);
      return entrant;
    }
    const reference = await run(false);
    const grouped = await run(true);
    expect(grouped.stream().equals(reference.stream())).toBe(true);
    expect(grouped.frames.length).toBeLessThan(20);
    expect(reference.frames.length).toBeGreaterThan(400);
  });

  it('cancels the unfinished item stream when a second teleport overtakes the first', async () => {
    const { world, entrant } = setup(false);
    const { state, mob, frames } = entrant;
    for (let i = 0; i < 95; i++) world.createItem({ itemId: 0x0eed, map: 1, x: 100, y: 100 });
    const target = world.createItem({ itemId: 0x0eed, map: 1, x: 400, y: 100 });
    world.enableSpatialIndexes();
    refreshSurroundings(state);
    const partial = [...state._visibleItems];
    expect(partial).toHaveLength(30);
    mob.x = 400;
    world.sectors.moveMobile(mob);
    frames.length = 0;
    refreshSurroundings(state);
    const sent = frames.length;
    await nextTurn();
    expect(frames).toHaveLength(sent);
    expect(state._visibleItems).toEqual(new Set([target.serial]));
    const dropped = frames.find(frame => frame[0] === 0x1d);
    expect(dropped.length).toBe(5 * partial.length);
    expect(partial.map((_, i) => dropped.readUInt32BE(i * 5 + 1))).toEqual(partial);
  });

  it('keeps renewed Classic introductions and newer positions behind queued removals', () => {
    vi.useFakeTimers();
    const { world, entrant: { state, frames }, spawn } = setup(false, true);
    const actor = spawn();
    state._visibleMobiles.add(actor.serial);
    const items = Array.from({ length: 64 }, () =>
      world.createItem({ itemId: 0x0eed, map: 1, x: 100, y: 100 }));
    state.nodeUOProtocol = { major: 2, minor: 0, json: true };
    state.nodeUOFeatures.set('world.delta', 2);
    state._nodeUOWorld = { ready: true, baseline: 42, sequence: 1, sent: 0 };
    state.nodeUOBandwidth.configure({ bytesPerSecond: 65536, criticalReserveBytes: 4096 });
    state.nodeUOBandwidth.tokens = 512;
    state.nodeUOBandwidth.updatedAt = performance.now();
    state.sendRemoveBatch(items.map(item => item.serial));
    expect(state._queuedWorldFrames).toBe(1);
    const packets = items.slice(0, 3).map(item => state.packetForItem(item));
    state.send(packets[0]);
    state.sendBatch(packets.slice(1));
    expect(state._queuedWorldFrames).toBe(3);
    trySendNodeUOEntityDelta(state, actor.serial, NodeUOWorldField.Position);
    expect(frames).toHaveLength(0);
    expect(state._nodeUOWorld.sequence).toBe(2);
    actor.x++;
    state.nodeUOBandwidth.tokens = 65536;
    vi.advanceTimersByTime(75);
    expect(frames).toHaveLength(4);
    expect(parseNodeUOFrame(frames[0])[0].payload.entities).toHaveLength(64);
    expect(Buffer.concat(frames.slice(1, 3))).toEqual(Buffer.concat(packets));
    expect(parseNodeUOFrame(frames[3])[0]).toMatchObject({
      seq: 2, payload: { entities: [{ serial: actor.serial, components: { position: { x: actor.x } } }] },
    });
    expect(state._queuedWorldFrames).toBe(0);
    expect(state._nodeUOJsonReliableBytes).toBe(0);
    expect(state.nodeUOJsonStats.sent).toBe(2);
  });

  it.each(['world.delta', 'world.components'])('orders reliable removals in %s within the subscription limit', (feature) => {
    const { entrant: { state, frames } } = setup(false, true);
    const ids = [70, 71, 72, 73, 74, 75, 76];
    state.nodeUOProtocol = { major: 2, minor: 0, json: true };
    state.nodeUOFeatures.set('world.delta', 2);
    if (feature === 'world.components') state.nodeUOFeatures.set(feature, 1);
    state._nodeUOWorld = { ready: true, baseline: 42, sequence: 11, sent: 0 };
    state._nodeUOSubscriptions = new Map([[feature, { maxEntities: 3, rateHz: 30 }]]);
    state._nodeUOWorldKnown = new Set([...ids, 99]);
    state._nodeUOReplicationPending = new PositionBacklog();
    for (const id of ids) {
      state._nodeUOReplicationPending.set(id, { serial: id });
      state._houseRevisions.set(id, 1);
      state._lastEntityDelta.set(id + ':1', 'old');
    }
    state.sendRemoveBatch(ids);
    const messages = frames.flatMap(frame => parseNodeUOFrame(frame));
    expect(messages.map(m => m.payload.entities.length)).toEqual([3, 3, 1]);
    messages.forEach((m, i) => expect(m).toMatchObject({
      feature, seq: 11 + i, requiresAck: true, delivery: 'reliable', payload: { baseline: 42 },
    }));
    expect(messages.flatMap(m => m.payload.entities)).toEqual(ids.map(serial => {
      const row = { serial, type: 'entity', removed: true };
      return { ...row, stateHash: 'fnv1a64:' + stableJsonFingerprint(row) };
    }));
    expect(state._nodeUOWorld).toMatchObject({ sequence: 14, sent: 7 });
    expect(state._nodeUOPendingAcks.size).toBe(3);
    expect(state._nodeUOWorldKnown).toEqual(new Set([99]));
    expect(state._nodeUOReplicationPending.size).toBe(0);
    expect(state._houseRevisions.size).toBe(0);
    expect(state._lastEntityDelta.size).toBe(0);
  });
});
