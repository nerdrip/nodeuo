import net from 'node:net';
import { once } from 'node:events';
import { expect, it } from 'vitest';
import { UOHuffmanStreamDecoder } from '@uo/protocol';
import { AuthKeyRegistry } from '../src/net/auth.js';
import { CommandRegistry } from '../src/net/commands.js';
import { buildHandlers, gumps } from '../src/net/handlers.js';
import { startTcpListener } from '../src/net/tcp-listener.js';
import { World } from '../src/world/world.js';
import { createWildsong } from '../src/systems/wildsong.js';
import { frameServerStream } from '../../client/src/net/incoming-table.js';
import { decodeOpenGump, decodeCompressedGump } from '../../client/src/net/incoming.js';
import {
  buildLoginSeed, buildAccountLogin, buildPlayServer, buildLoginSeedOld, buildGameLogin,
  buildPlayCharacter, buildUnicodeSpeech, buildGumpResponse,
} from '../../client/src/net/outgoing.js';
import registerAtlas from '../../scripts/src/commands/system/ventures.js';
import registerOrrery from '../../scripts/src/commands/system/orrery.js';
import registerWildsong from '../../scripts/src/commands/system/wildsong.js';

const host = '127.0.0.1';

async function connect(port, sockets, compressed = false) {
  const socket = net.connect({ host, port });
  sockets.push(socket);
  await once(socket, 'connect');
  socket.setTimeout(3000, () => socket.destroy(new Error('Classic game connection timed out')));
  const decoder = compressed && new UOHuffmanStreamDecoder();
  const stream = socket[Symbol.asyncIterator]();
  const packets = [];
  let buffer = Buffer.alloc(0);
  async function receive(...codes) {
    for (;;) {
      while (packets.length) {
        const packet = packets.shift();
        if (codes.includes(packet[0])) return packet;
      }
      const { done, value } = await stream.next();
      if (done) throw Error('TCP closed before expected opcode ' + codes);
      buffer = Buffer.concat([buffer, decoder ? decoder.push(value) : value]);
      const frame = frameServerStream(buffer);
      expect(frame.warnings).toEqual([]);
      packets.push(...frame.packets);
      buffer = buffer.subarray(frame.consumed);
    }
  }
  async function page(expected) {
    const packet = await receive(0xb0, 0xdd);
    const info = packet[0] === 0xb0 ? decodeOpenGump(packet) : await decodeCompressedGump(packet);
    expect(info.gumpSerial).toBe(expected);
    return info;
  }
  function click(info, label) {
    // Derive the action from the actual layout and UTF-16 label on the wire.
    const buttons = info.layout.matchAll(/\{ button \d+ \d+ 4005 4007 1 0 (\d+) \} \{ croppedtext \d+ \d+ \d+ \d+ \d+ (\d+) \}/g);
    const found = [...buttons].find(([, , i]) => info.textLines[+i] === label);
    expect(found, label).toBeDefined();
    socket.write(buildGumpResponse({ ...info, buttonId: +found[1] }));
  }
  return { socket, receive, page, click };
}

it('opens Venture Atlas and starts a real Wildsong trail over raw classic UO TCP', async () => {
  const world = new World();
  const actor = world.createMobile({ name: 'Wren', x: 1495, y: 1629, z: 0, map: 1, body: 400 });
  Object.assign(actor, { isPlayer: true, accountName: 'wren' });
  const account = { username: 'wren', accessLevel: 'Player', mobileSerial: actor.serial };
  const config = { shardName: 'Test', advertisedAddress: host, huffmanOutgoing: true, characterSlots: 1 };
  const ctx = {
    world, config, handlers: buildHandlers(), authKeys: new AuthKeyRegistry(), commands: new CommandRegistry(),
    accounts: { accounts: new Map([['wren', account]]), authenticate: () => ({ ok: true, account }), saveSync() {} },
    systems: { wildsong: createWildsong({ world }) }, gumps,
  };
  const cleanup = [registerAtlas(ctx), registerWildsong(ctx), registerOrrery(ctx)];
  const sockets = [];
  const server = startTcpListener({ host, port: 0, sharedCtx: ctx, log() {} });
  try {
    await once(server, 'listening');
    config.tcpPort = server.address().port;
    const login = await connect(config.tcpPort, sockets);
    login.socket.write(Buffer.concat([buildLoginSeed(), buildAccountLogin('wren', 'local fixture')]));
    await login.receive(0xa8);
    login.socket.write(buildPlayServer());
    const relay = await login.receive(0x8c);
    expect(relay.readUInt16BE(5)).toBe(config.tcpPort);
    const key = relay.readUInt32BE(7);
    login.socket.destroy();
    const game = await connect(config.tcpPort, sockets, true);
    game.socket.write(Buffer.concat([buildLoginSeedOld(key), buildGameLogin(key, 'wren', '')]));
    await game.receive(0xa9);
    game.socket.write(buildPlayCharacter(actor.name));
    await game.receive(0x55);
    expect(actor.client.nodeUOJsonTransport).toBeFalsy();
    game.socket.write(buildUnicodeSpeech('[ventures'));
    const atlas = await game.page(0x56454e54);
    game.click(atlas, 'Wildsong');
    const trail = await game.page(0x57494c44);
    expect(actor._annals?.wildsong).toBeUndefined();
    game.click(trail, 'Quiet trail');
    const notes = await game.page(0x57494c44);
    expect(notes.textLines.join(' ')).toContain('1 of 3 stations');
    expect(actor._annals.wildsong.run).toMatchObject({ town: 'Britain', quiet: true,
      points: [{ x: actor.x, y: actor.y, z: actor.z, map: actor.map }] });
    // Play a complete flight over the same connection. No direct server calls.
    game.socket.write(buildUnicodeSpeech('[ventures harbour'));
    const harbour = await game.page(0x56454e54);
    game.click(harbour, 'Orrery');
    const dial = 0x56a50107;
    game.click(await game.page(dial), 'Free captain');
    for (const direction of ['North','South','South','North','Dock and finish']) {
      const current = await game.page(dial);
      const label = current.textLines.find(t => t === direction || t.startsWith(direction + ' '));
      expect(label).toBeDefined();
      game.click(current, label);
    }
    const result = await game.page(dial);
    expect(result.textLines).toContain('Two stars alight');
    expect(actor._annals.orrery.wins).toBe(1);
    expect(actor._annals.honours).toContain('Pilot of Two Suns');
    expect(actor.client.nodeUOFeatures.size).toBe(0);
  } finally {
    for (const socket of sockets) socket.destroy();
    await new Promise(resolve => server.close(resolve));
    for (const stop of cleanup) stop();
  }
}, 10_000);
