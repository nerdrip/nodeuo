// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NodeUOJsonKind } from '@uo/nodeuo-protocol';
import { equipUpdate, mobileIncoming, mobileMoving, removeEntity } from '@uo/protocol';
import { classicPacketForClient } from '../../server/src/net/classic-packet-compatibility.js';
import { registerHandlers } from '../src/net/handlers.js';
import { frameServerStream } from '../src/net/incoming-table.js';
import { handleNodeUOJsonMessage, resetNodeUOModernState } from '../src/net/nodeuo-modern.js';
import { world } from '../src/world/world.js';

const handlers = new Map();
const net = { on: (op, fn) => handlers.set(op, fn), send: vi.fn(), sendNodeUOMessage: vi.fn() };
registerHandlers(net);
const web = { clientVersion: { major: 7, minor: 0, revision: 95, patch: 0 } };
const receive = pkt => handlers.get(pkt[0])(classicPacketForClient(web, pkt));
const appearance = { body: 400, x: 91, y: 29, z: 0 };
const robe = { serial: 0x40000001, itemId: 0x1f03, layer: 22, hue: 53 };
const actor = { serial: 2, ...appearance, equipment: [robe] };
const components = [
  { serial: actor.serial, type: 'mobile', components: { appearance: { bodyId: actor.body } } },
  { serial: robe.serial, type: 'item', components: {
    appearance: { artId: robe.itemId, hue: robe.hue }, containment: { parent: actor.serial, layer: robe.layer },
  } },
];
function snapshot(baseline, entities) {
  const finalSequence = Math.max(1, Math.ceil(entities.length / 250));
  for (let seq = 1; seq <= finalSequence; seq++) {
    handleNodeUOJsonMessage(net, { feature: 'world.components', kind: NodeUOJsonKind.Snapshot, seq,
      payload: { baseline, entities: entities.slice((seq - 1) * 250, seq * 250), finalSequence } });
  }
}

beforeEach(() => {
  world.reset();
  resetNodeUOModernState();
});

describe('NPC appearance across classic and component updates', () => {
  it('retains 0x78 outfits when a crowded component window shrinks and only 0x77 follows', () => {
    const gear = [[22, 0x1f03], [3, 0x170b], [20, 0x1515], [11, 0x203b], [4, 0x152e]];
    const crowd = Array.from({ length: 100 }, (_, i) => ({
      ...appearance, serial: i + 2, x: 91 + i % 10, y: 29 + Math.floor(i / 10),
      equipment: gear.map(([layer, itemId], j) => ({ serial: robe.serial + i * gear.length + j, itemId, layer, hue: i + j })),
    }));
    const wire = Buffer.concat(crowd.map(npc => classicPacketForClient(web, mobileIncoming(npc))));
    const stream = frameServerStream(wire);
    expect(stream.consumed).toBe(wire.length);
    for (const packet of stream.packets) handlers.get(packet[0])(packet);
    for (const npc of crowd) expect([...world.mobiles.get(npc.serial).equipment.values()]).toMatchObject(npc.equipment);
    const rows = crowd.flatMap(npc => [
      { serial: npc.serial, type: 'mobile', components: { appearance: { bodyId: npc.body } } },
      ...npc.equipment.map(item => ({ serial: item.serial, type: 'item', components: {
        appearance: { artId: item.itemId, hue: item.hue }, containment: { parent: npc.serial, layer: item.layer },
      } })),
    ]);
    snapshot(1, rows);
    // Drop from 1024 to 512 entities. The server admits whole outfits.
    snapshot(2, rows.slice(0, 510));
    for (const npc of crowd) {
      receive(mobileMoving({ ...npc, x: npc.x + 1 }));
      const equipment = world.mobiles.get(npc.serial).equipment;
      expect([...equipment.values()]).toMatchObject(npc.equipment);
    }
    expect(world.validateGraph().ok).toBe(true);
    receive(removeEntity(robe.serial));
    expect(world.mobiles.get(actor.serial).equipment.has(22)).toBe(false);
    receive(removeEntity(actor.serial));
    expect(world.mobiles.has(actor.serial)).toBe(false);
  });

  it('can recover the outfit from a complete component snapshot following a movement-only sighting', () => {
    receive(mobileMoving(actor));
    snapshot(1, components);
    const mob = world.mobiles.get(actor.serial);
    expect(mob.equipment.get(22)).toMatchObject(robe);
    const update = changes => snapshot(changes.baseline, [components[0],
      { serial: robe.serial, type: 'item', components: changes.components }]);
    update({ baseline: 2, components: { appearance: { hue: 71 }, containment: { parent: actor.serial } } });
    expect(mob.equipment.get(22)).toMatchObject({ ...robe, hue: 71 });
    update({ baseline: 3, components: { containment: { parent: 0, layer: 0 } } });
    expect(mob.equipment.size).toBe(0);
    expect(world.validateGraph().ok).toBe(true);
  });

  it('honours explicit component removals even for actors first seen on 0x78', () => {
    receive(mobileIncoming(actor));
    snapshot(1, components);
    snapshot(2, []);
    handleNodeUOJsonMessage(net, { feature: 'world.components', kind: NodeUOJsonKind.Delta, seq: 2,
      payload: { baseline: 2, entities: components.map(({ serial }) => ({ serial, removed: true })) } });
    expect(world.mobiles.has(actor.serial)).toBe(false);
    expect(world.items.has(robe.serial)).toBe(false);
  });

  it('still removes actors present only on the component stream', () => {
    snapshot(1, components);
    snapshot(2, []);
    expect(world.mobiles.has(actor.serial)).toBe(false);
    expect(world.items.has(robe.serial)).toBe(false);
  });

  it('retains an equipment update received before the first movement packet', () => {
    receive(equipUpdate({ ...robe, parent: actor.serial }));
    receive(mobileMoving(actor));
    expect(world.mobiles.get(actor.serial).equipment.get(22)).toMatchObject(robe);
    expect(world.validateGraph().ok).toBe(true);
  });
});
