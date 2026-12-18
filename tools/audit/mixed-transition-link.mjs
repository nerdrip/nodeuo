// The disposable lab supplies a real scene. A second loopback link owns
// two established sessions so the observer's queue cannot affect the mover.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { EventEmitter, once } from 'node:events';
import { WebSocketServer } from '../../apps/server/node_modules/ws/wrapper.mjs';
import { NetState, Stage } from '../../apps/server/src/net/net-state.js';
import { buildHandlers } from '../../apps/server/src/net/handlers.js';
import { World } from '../../apps/server/src/world/world.js';
import { resolveStep } from '../../apps/server/src/world/movement.js';
import { NODEUO_JSON_SUBPROTOCOL } from '../../packages/nodeuo-protocol/src/index.js';
import { mobileIncoming, mobileMoving } from '../../packages/protocol/src/index.js';

const move = buildHandlers()[0x02];
const equipment = [
  { layer: 22, itemId: 0x1f03, serial: 0x70100201, hue: 53 },
  { layer: 6, itemId: 0x1718, serial: 0x70100202, hue: 0 },
];

export async function transitionLink(enhanced, stages) {
  const world = new World();
  world.serial.nextMobile = 0x30100000;
  const spawn = (x, y) => world.createMobile({
    x, y, z: 0, map: 1, body: 400, direction: 2, stam: 100, stamMax: 100, str: 50, dex: 50,
  });
  const viewer = spawn(5678, 1206);
  const target = spawn(viewer.x + 8, viewer.y);
  assert.equal(resolveStep(1, target.x, target.y, 0, target.x + 1, target.y), 0);
  const actors = [target, ...Array.from({ length: 63 }, (_, i) =>
    spawn(viewer.x - 4 + i % 9, viewer.y - 7 + Math.floor(i / 9)))];
  const path = '/' + randomUUID();
  const server = new WebSocketServer({ host: '127.0.0.1', port: 0, path, maxPayload: 128 });
  await once(server, 'listening');
  let active, pressure = 0, release, expected = 0, index = -1;
  const wire = Object.assign(new EventEmitter(), {
    readyState: 1,
    send(data) { active.send(data); },
    close() { active.close(); },
  });
  Object.defineProperty(wire, 'bufferedAmount', { get: () => pressure + (active?.bufferedAmount ?? 0) });
  const state = viewer.client = new NetState(wire, {
    id: 1, world, config: {},
    nodeUOTransportVersion: enhanced ? NODEUO_JSON_SUBPROTOCOL : '',
  });
  Object.assign(state, {
    stage: Stage.InWorld, mobile: viewer, updateRange: 18, _visibleMobiles: new Set(), _visibleItems: new Set(),
    clientVersion: { major: 7, minor: 0, revision: 99, patch: 0 },
  });
  if (enhanced) {
    state.nodeUOProtocol = { major: 2 };
    state.nodeUOFeatures.set('world.delta', 1);
    state.nodeUOFeatures.set('world.components', 1);
    state._nodeUOWorld = { ready: true, baseline: 1, sequence: 1, sent: 0 };
    state._nodeUOWorldKnown = new Set();
  }
  target.isPlayer = true;
  target.client = {
    stage: Stage.InWorld, mobile: target, ctx: { world, config: {} },
    account: { accessLevel: 'Player' },
    send(packet) {
      // Only ACK/reject belongs to the controlled mover. All other
      // traffic on this link comes from the independent spectator.
      if (packet[0] === 0x22 || packet[0] === 0x21) active.send(packet);
    },
  };
  function resize(size) {
    const seen = state._visibleMobiles;
    while (seen.size > size) {
      const { serial } = actors[seen.size - 1];
      seen.delete(serial);
      state.sendRemove(serial);
    }
    while (seen.size < size) {
      const actor = actors[seen.size];
      seen.add(actor.serial);
      state._nodeUOWorldKnown?.add(actor.serial);
      state.send(mobileIncoming({ ...actor, equipment: actor === target ? equipment : [] }));
    }
    active.send('ready');
  }
  let blocked = 0;
  server.on('connection', socket => {
    if (active) return socket.close();
    active = socket;
    socket.on('message', (data, binary) => {
      try {
        if (!binary) {
          assert.equal(String(data), 'next');
          assert.equal(expected, (index + 1) * 4);
          resize(stages[++index]?.count ?? 0);
          return;
        }
        assert.equal(data.length, 7);
        assert.equal(data[0], 2);
        assert.equal(data[2], ++expected);
        const stage = stages[index];
        const outward = expected % 4 === 1;
        const congested = stage.block && outward;
        pressure = congested ? state.backpressureLimits.soft + 1 :
          stage.busy ? Math.ceil(state.backpressureLimits.soft * 0.85) : 0;
        // Put a second mover just ahead of our probe so priority changes
        // have to contend with an already scheduled flush.
        const other = actors[1];
        other.direction = (other.direction + 1) & 7;
        world.sectors.moveMobile(other);
        state.sendEntityDelta(other.serial, 1, mobileMoving(other));
        if (stage.combat && expected % 4 === 2) {
          // A distant turn is already pending when combat promotes the
          // actor. The next direction must win, including after a flush.
          viewer.combatant = 0;
          target.direction = 4;
          world.sectors.moveMobile(target);
          state.sendEntityDelta(target.serial, 1, mobileMoving(target));
          assert.ok(state._classicMoves || state._nodeUOReplicationPending?.active);
        }
        viewer.combatant = stage.combat ? target.serial : 0;
        move(target.client, data);
        // Independent, non-batched marker at the normal movement deadline.
        // On this ordered link it gets the very same jitter as the probe.
        const seq = expected;
        setTimeout(() => {
          if (socket.readyState === 1) socket.send('deadline ' + seq);
        }, enhanced ? 34 : 25);
        if (congested) {
          assert.ok(state._deferredCosmetic.size || state._nodeUOReplicationPending?.active);
          blocked++;
          release = setTimeout(() => { pressure = 0; }, 100);
        }
      } catch (error) {
        console.error(error);
        socket.close(1011);
      }
    });
  });
  return {
    options: {
      url: 'ws://127.0.0.1:' + server.address().port + path, stages, enhanced, equipment,
      serials: actors.map(m => m.serial), origin: viewer.x, y: viewer.y,
    },
    verify() {
      assert.equal(expected, stages.length * 4);
      assert.equal(blocked, stages.filter(s => s.block).length);
      assert.equal(state._visibleMobiles.size, 0);
      assert.ok(!state._classicMoves && !state._nodeUOReplicationPending?.active && !state._deferredCosmetic.size);
      assert.equal(target.x, viewer.x + 8);
    },
    async close() {
      clearTimeout(release);
      wire.readyState = 3;
      active?.terminate();
      await new Promise(resolve => server.close(resolve));
    },
  };
}
