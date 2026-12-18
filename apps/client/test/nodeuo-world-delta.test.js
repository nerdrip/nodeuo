// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NodeUOEntityType, NodeUOJsonKind, NodeUOWorldField, stableJsonFingerprint } from '@uo/nodeuo-protocol';
import { handleNodeUOJsonMessage, resetNodeUOModernState } from '../src/net/nodeuo-modern.js';
import { world } from '../src/world/world.js';

const itemId = 0x40000001;
const position = { x: 91, y: 29, z: 0, map: 1 };
const hashed = row => ({ ...row, stateHash: 'fnv1a64:' + stableJsonFingerprint(row) });
const removed = serial => hashed({ serial, type: 'entity', removed: true });

function session(feature) {
  const net = {
    supportsNodeUO: name => name === feature || name === 'protocol.state-repair',
    sendNodeUOMessage: vi.fn(),
    sendNodeUORequest: vi.fn().mockResolvedValue({}),
  };
  let seq = 0;
  const send = (kind, entities, finalSequence) => handleNodeUOJsonMessage(net, {
    feature, kind, requiresAck: true, seq: ++seq, payload: { baseline: 13, entities, finalSequence },
  });
  return {
    net,
    snapshot: (entities, finalSequence = 1) => send(NodeUOJsonKind.Snapshot, entities, finalSequence),
    delta: entities => send(NodeUOJsonKind.Delta, entities),
  };
}

beforeEach(() => {
  world.reset();
  resetNodeUOModernState();
});

describe('negotiated world updates', () => {
  it.each(['world.delta', 'world.components'])('applies component snapshots, edits and grouped removals on %s', feature => {
    const { net, snapshot, delta } = session(feature);
    snapshot([hashed({ serial: 2, type: 'mobile', revision: 1, components: {
      position, appearance: { bodyId: 400, hue: 7 }, vitals: { hp: 80, hpMax: 100 },
    } })], 2);
    snapshot([hashed({ serial: itemId, type: 'item', revision: 2, components: {
      position, appearance: { artId: 0x1517, hue: 53 }, containment: { parent: 0, layer: 0 },
    } })], 2);
    expect(world.mobiles.get(2)).toMatchObject({ x: 91, body: 400, hue: 7, hp: 80 });
    expect(world.items.get(itemId)).toMatchObject({ itemId: 0x1517, hue: 53, x: 91 });
    delta([hashed({ serial: 2, type: 'mobile', revision: 3, components: {
      position: { x: 92, direction: 0x82 }, vitals: { hp: 57, stamina: 42 }, status: { poisoned: true },
    } })]);
    expect(world.mobiles.get(2)).toMatchObject({ x: 92, direction: 2, hp: 57, hpMax: 100, stam: 42, poisoned: true });
    net.sendNodeUOMessage.mockClear();
    expect(delta([removed(itemId), removed(2)])).toBe(true);
    expect(world.mobiles.has(2)).toBe(false);
    expect(world.items.has(itemId)).toBe(false);
    expect(world.nodeUOModern.worldEntities.size).toBe(0);
    expect(net.sendNodeUOMessage).toHaveBeenCalledExactlyOnceWith({
      kind: NodeUOJsonKind.Ack, feature, ack: 4, payload: { baseline: 13 },
    });
  });

  it('keeps masked rows and repairs only the corrupted component in a mixed delta', () => {
    const { net, snapshot, delta } = session('world.delta');
    const legacy = { serial: 3, entityType: NodeUOEntityType.Mobile, mask: NodeUOWorldField.Position };
    snapshot([{ ...legacy, ...position }]);
    expect(world.mobiles.get(3)?.x).toBe(91);
    delta([{ ...legacy, x: 92 }, hashed({ serial: 2, type: 'mobile', revision: 5, components: { position } })]);
    expect(world.mobiles.get(3)?.x).toBe(92);
    expect(world.mobiles.get(2)?.x).toBe(91);
    const damaged = { ...removed(3), serial: 2 };
    delta([{ ...legacy, mask: NodeUOWorldField.Removed }, damaged, damaged]);
    expect(world.mobiles.has(3)).toBe(false);
    expect(world.mobiles.has(2)).toBe(true);
    expect(net.sendNodeUORequest).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      capability: 'protocol.state-repair', payload: { serials: [2], components: [] },
    }));
    expect(net.sendNodeUOMessage).toHaveBeenLastCalledWith({
      kind: NodeUOJsonKind.Ack, feature: 'world.delta', ack: 3, payload: { baseline: 13 },
    });
  });

  it.each(['world.delta', 'world.components'])('rejects stale removals and permits serial reuse on %s', feature => {
    const { snapshot, delta } = session(feature);
    const row = (revision, remove = false) => feature === 'world.delta'
      ? { serial: 2, revision, entityType: NodeUOEntityType.Mobile,
        mask: remove ? NodeUOWorldField.Removed : NodeUOWorldField.Position, ...position }
      : hashed({ serial: 2, revision, type: 'mobile', ...(remove ? { removed: true } : { components: { position } }) });
    snapshot([row(8)]);
    const first = world.mobiles.get(2);
    const { worldEntities, entityRevisions } = world.nodeUOModern;
    delta([row(7, true)]);
    expect(world.mobiles.get(2)).toBe(first);
    expect(worldEntities.has(2)).toBe(true);
    expect(entityRevisions.get(2)).toBe(8);
    delta([row(9, true), row(1)]);
    expect(world.mobiles.get(2)).not.toBe(first);
    expect(world.mobiles.get(2)?.x).toBe(91);
    expect(worldEntities.has(2)).toBe(true);
    expect(entityRevisions.get(2)).toBe(1);
    delta([row(0, true)]);
    expect(worldEntities.has(2)).toBe(false);
    expect(entityRevisions.has(2)).toBe(false);
  });

  it.each(['protocol.state-repair', 'world.sector-stream'])('checks and clears removal revisions in %s', feature => {
    const { net, snapshot, delta } = session('world.components');
    const mobile = revision => hashed({ serial: 2, type: 'mobile', revision, components: { position } });
    const repair = entity => handleNodeUOJsonMessage(net, {
      feature, kind: NodeUOJsonKind.Result, payload: { baseline: 13, entities: [entity] },
    });
    snapshot([mobile(8)]);
    repair(hashed({ serial: 2, type: 'mobile', removed: true, revision: 3 }));
    expect(world.mobiles.has(2)).toBe(true);
    expect(world.nodeUOModern.worldEntities.has(2)).toBe(true);
    repair(removed(2));
    expect(world.mobiles.has(2)).toBe(false);
    expect(world.nodeUOModern.worldEntities.has(2)).toBe(false);
    expect(world.nodeUOModern.entityRevisions.has(2)).toBe(false);
    delta([mobile(1)]);
    expect(world.mobiles.get(2)?.x).toBe(91);
  });
});
