// node tools/audit/combat-websocket.mjs
// One loopback observer. Count server-to-client TCP payload including WebSocket
// framing after negotiation. TCP/IP headers, TLS and connection setup are excluded.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import WebSocket from '../../apps/server/node_modules/ws/wrapper.mjs';
import { World } from '../../apps/server/src/world/world.js';
import { combat } from '../../apps/server/src/net/handlers.js';
import { Stage } from '../../apps/server/src/net/net-state.js';
import { handleNodeUOSessionText, offerNodeUOSession } from '../../apps/server/src/net/handlers/nodeuo-session.js';
import { createGameWebSocketServer } from '../../apps/server/src/net/websocket-server.js';
import { damagePacket, healthUpdate, huffmanDecompress, playerAnimation } from '../../packages/protocol/src/index.js';
import {
  NODEUO_JSON_SUBPROTOCOL, NodeUOJsonKind, parseNodeUOFrame, serializeNodeUOMessage,
} from '../../packages/nodeuo-protocol/src/index.js';

const host = '127.0.0.1', hits = 32;
const context = { config: { host, huffmanOutgoing: true }, handlers: {}, connections: new Set(),
  handleNodeUOText: handleNodeUOSessionText };
const server = createGameWebSocketServer(context);
const http = createServer();
http.on('upgrade', (req, socket, head) => {
  server.handleUpgrade(req, socket, head, ws => server.emit('connection', ws, req));
});

function volley(world, actors, targets, modern, animationEvery) {
  const expected = [];
  for (let i = 0; i < hits; i++) {
    const source = actors[i], target = targets[i];
    const amount = 2 + i % 17, hp = target.hp - amount, hpMax = target.hpMax;
    assert.equal(combat.damage(world, target, amount, source), amount);
    assert.equal(target.hp, hp);
    const serial = target.serial;
    expected.push(modern ? [i + 1, source.serial, serial, amount, hp, hpMax] : Buffer.concat([
      damagePacket({ serial, amount }), healthUpdate({ serial, current: hp, max: hpMax }),
    ]));
    if (animationEvery && (i + 1) % animationEvery === 0) {
      combat.animate(world, source, 9, { frameCount: 7 });
      expected.push(Buffer.from(playerAnimation({ serial: source.serial, action: 9, frameCount: 7 })));
    }
  }
  return expected;
}

async function measure(mode, animationEvery) {
  const modern = mode !== 'huffman', batch = mode === 'batch';
  const world = context.world = new World();
  const create = i => world.createMobile({ body: 400, x: 100 + i % 7, y: 100 + Math.floor(i / 7),
    z: 0, map: 1, hp: 100 + i, hpMax: 150 + i });
  const actors = Array.from({ length: hits }, (_, i) => create(i));
  const targets = Array.from({ length: hits }, (_, i) => create(hits + i));
  const viewer = create(2 * hits);
  const client = new WebSocket(`ws://${host}:${http.address().port}/game`, modern ? [NODEUO_JSON_SUBPROTOCOL] : []);
  const signal = globalThis.AbortSignal.timeout(10000);
  const next = event => once(client, event, { signal });
  // An empty pong follows queued data, including asynchronous permessage-deflate.
  const drain = async () => { const pong = next('pong'); client.ping(); await pong; };
  try {
    await next('open');
    assert.equal(client.extensions, 'permessage-deflate');
    const state = [...context.connections].find(s => s.ws._socket.remotePort === client._socket.localPort);
    assert.ok(state);
    state.stage = Stage.InWorld;
    state.mobile = viewer;
    viewer.client = state;
    world.enableSpatialIndexes();
    world.enableOnlineMobileIndex();
    if (modern) {
      const hello = next('message');
      assert.ok(offerNodeUOSession(state));
      const [offer] = parseNodeUOFrame((await hello)[0].toString());
      assert.equal(offer.kind, NodeUOJsonKind.Hello);
      const features = batch ? ['combat.timeline', 'protocol.batch'] : ['combat.timeline'];
      client.send(serializeNodeUOMessage({ feature: 'protocol.session', kind: NodeUOJsonKind.Accept,
        payload: { protocol: 2, phase: 'world', offerId: offer.payload.offerId, features } }));
    }
    await drain();
    assert.equal(state.supportsNodeUO('combat.timeline'), modern);
    assert.equal(state.supportsNodeUO('protocol.batch'), batch);
    const rx = client._socket, tx = state.ws._socket;
    const idle = rx.bytesRead;
    await drain();
    const pongBytes = rx.bytesRead - idle;
    const start = rx.bytesRead, written = tx.bytesWritten, frames = [];
    client.on('message', (data, binary) => frames.push({ data, binary }));
    const expected = volley(world, actors, targets, modern, animationEvery);
    await drain();
    const wireBytes = rx.bytesRead - start - pongBytes;
    assert.equal(wireBytes, tx.bytesWritten - written - pongBytes);
    const decoded = frames.flatMap(({ data, binary }) => {
      if (binary) return [Buffer.from(huffmanDecompress(data))];
      return parseNodeUOFrame(data.toString()).map(({ seq, feature, payload: p }) => {
        assert.equal(feature, 'combat.timeline');
        assert.equal(p.event, 'damage');
        return [seq, p.source, p.target, p.amount, p.hp, p.hpMax];
      });
    });
    assert.deepEqual(decoded, expected);
    const animations = animationEvery ? hits / animationEvery : 0;
    assert.equal(frames.length, animations + (batch ? animations || 1 : hits));
    assert.equal(state.nodeUOJsonStats.dropped, 0);
    const closed = next('close');
    client.close(1000);
    assert.equal((await closed)[0], 1000);
    return { mode, animationEvery, hits, frames: frames.length, wireBytes };
  } finally {
    if (client.readyState !== WebSocket.CLOSED) client.terminate();
  }
}

try {
  http.listen(0, host);
  await once(http, 'listening');
  const results = [];
  for (const interval of [0, 8, 1]) {
    for (const mode of ['huffman', 'nodeuo', 'batch']) results.push(await measure(mode, interval));
  }
  console.table(results);
} finally {
  for (const ws of server.clients) ws.terminate();
  server.close();
  http.close();
}
