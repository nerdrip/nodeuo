import { expect, it } from 'vitest';
import { NodeUOJsonKind, NodeUOWorldField as Field, stableJsonFingerprint } from '@uo/nodeuo-protocol';
import {
  handleNodeUOJsonMessage, sendNodeUOProgressiveSnapshot, sendNodeUOWorldSnapshot, trySendNodeUOEntityDelta,
} from '../src/net/handlers/nodeuo-modern.js';

function fixture() {
  const actor = { serial: 3, x: 100, y: 120, z: 0, map: 1, body: 400, hp: 81, hpMax: 90 };
  const gear = { serial: 0x40000001, itemId: 5068, parent: 3, layer: 13, hue: 2, paperdollGumpId: 51230 };
  const world = {
    mobiles: new Map([[actor.serial, actor]]), items: new Map([[gear.serial, gear]]),
    _childrenByParent: new Map([[actor.serial, new Set([gear.serial])]]),
    interest: { revision: () => 7 },
  };
  function viewer(serial, x) {
    const sent = [];
    const state = {
      ctx: { world }, mobile: { serial, x, y: 120, map: 1 }, _visibleMobiles: new Set([actor.serial]),
      _visibleItems: new Set(), nodeUOJsonTransport: true, nodeUOProtocol: { major: 2 },
      nodeUOFeatures: new Map(), supportsNodeUO: () => true,
      sendNodeUOMessage(message) { sent.push(message); return true; },
    };
    const capture = fn => {
      sent.length = 0;
      expect(fn()).toBeTruthy();
      const rows = sent.flatMap(message => message.payload.entities);
      for (const { stateHash, ...entity } of rows) expect(stateHash).toBe('fnv1a64:' + stableJsonFingerprint(entity));
      return rows;
    };
    return {
      sent, state, snapshot: (send = sendNodeUOWorldSnapshot) => capture(() => send(state)),
      delta: (entity, mask) => capture(() => trySendNodeUOEntityDelta(state, entity.serial, mask))[0],
    };
  }
  return { world, actor, gear, near: viewer(1, 101), far: viewer(2, 114) };
}

it('shares only immutable row values across snapshot types, with independent sequence and ack state', () => {
  const { near, far, actor, world } = fixture();
  const [mobile, equipment] = near.snapshot();
  const progressive = far.snapshot(sendNodeUOProgressiveSnapshot);
  expect(progressive[0]).toBe(mobile);
  expect(progressive[1]).toBe(equipment);
  for (const row of progressive) {
    expect([row, row.components, ...Object.values(row.components)].every(Object.isFrozen)).toBe(true);
  }
  expect(fixture().near.snapshot()[0]).not.toBe(mobile);
  for (const { state, sent } of [near, far]) {
    expect(state._nodeUOWorld.ready).toBe(false);
    const { feature, seq, payload } = sent.at(-1);
    expect(handleNodeUOJsonMessage(state, { feature, kind: NodeUOJsonKind.Ack, ack: seq, payload })).toBe(true);
    expect(state._nodeUOWorld.ready).toBe(true);
  }
  const first = near.delta(actor, Field.Position);
  expect(far.delta(actor, Field.Position)).toBe(first);
  actor.direction = 5;
  actor.x++;
  const moved = far.delta(actor, Field.Position);
  expect(moved.components.position).toMatchObject({ direction: 5, x: 101 });
  expect(first.components.position.x).toBe(100);
  world.interest.revision = () => 8;
  const updated = near.delta(actor, Field.Position);
  expect(updated.revision).toBe(8);
  expect(updated.stateHash).not.toBe(moved.stateHash);
  expect(near.sent[0].seq).toBe(near.state._nodeUOWorld.finalSequence + 2);
  expect(far.sent[0].seq).toBe(far.state._nodeUOWorld.finalSequence + 2);
});

it('detects script writes to vitals, appearance, containment and status without a new revision', () => {
  const { actor, gear, near, far } = fixture();
  const original = near.snapshot();
  Object.assign(actor, { hp: 69, poisoned: true, body: 401 });
  Object.assign(gear, { hue: 33, paperdollGumpId: undefined, layer: 5 });
  const [mobile, worn] = far.snapshot();
  expect(mobile.components).toMatchObject({ vitals: { hp: 69 }, status: { poisoned: true }, appearance: { bodyId: 401 } });
  expect(worn.components.containment.layer).toBe(5);
  expect(worn.components.appearance.hue).toBe(33);
  expect(worn.components.appearance).not.toHaveProperty('paperdollGumpId');
  expect(original[1].components.appearance.paperdollGumpId).toBe(51230);
  far.state._nodeUOWorld.ready = true;
  const initial = far.delta(gear, Field.Parent);
  gear.parent = far.state.mobile.serial;
  expect(far.delta(gear, Field.Parent).components.containment.parent).toBe(2);
  expect(initial.components.containment.parent).toBe(3);
});

it('isolates ward projections, visibility, level of detail and subscription filters', () => {
  const { gear, near, far } = fixture();
  const wards = {
    project: (item, viewer) => ({ ...item, hue: viewer.serial }),
    streamed: () => null,
  };
  near.state.ctx.wards = far.state.ctx.wards = wards;
  const [full, own] = near.snapshot();
  far.state._nodeUOAdaptiveSubscription = { levelOfDetail: 'minimal' };
  const [reduced, other] = far.snapshot();
  expect(full.components.vitals.hp).toBe(81);
  expect(reduced.components).not.toHaveProperty('vitals');
  expect(own.components.appearance.hue).toBe(1);
  expect(other.components.appearance.hue).toBe(2);
  far.state._nodeUOAdaptiveSubscription = { components: ['appearance'], fields: ['appearance.hue'] };
  expect(far.snapshot()[1].components).toEqual({ appearance: { hue: 2 } });
  far.state._visibleItems.add(gear.serial);
  expect(far.snapshot()).toHaveLength(1);
  expect(near.snapshot()[1]).toEqual(own);
});

it('evicts old rows in a long-lived world and validates fresh values even at the same revision', () => {
  const { near, world, actor } = fixture();
  const [first] = near.snapshot();
  for (let serial = 4; serial < 2052; serial++) {
    world.mobiles.set(serial, { ...actor, serial });
    near.state._visibleMobiles.add(serial);
  }
  sendNodeUOWorldSnapshot(near.state);
  near.state._visibleMobiles = new Set([actor.serial]);
  const [again] = near.snapshot();
  expect(again).not.toBe(first);
  expect(again).toEqual(first);
  actor.hp = Infinity;
  expect(() => near.snapshot()).toThrow(/finite/);
});
