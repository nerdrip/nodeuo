import { describe, expect, it } from 'vitest';
import { NodeUOJsonKind, NodeUOWorldField } from '@uo/nodeuo-protocol';
import { World } from '../src/world/world.js';
import {
  handleNodeUOJsonMessage, sendNodeUOProgressiveSnapshot, sendNodeUOWorldSnapshot, trySendNodeUOEntityDelta,
} from '../src/net/handlers/nodeuo-modern.js';

function fixture(count) {
  const world = new World();
  const actors = Array.from({ length: count }, (_, i) => {
    const mobile = world.createMobile({ x: 100 + Math.floor(i / 5), y: 100, z: 0, map: 1, body: 400 });
    const gear = [1, 3, 5, 6, 13].map(layer => world.createItem({
      parent: mobile.serial, layer, artId: 5000 + layer, x: 0, y: 0, z: 0, map: 1,
    }));
    return { mobile, gear };
  });
  world.enableSpatialIndexes();
  const sent = [];
  const state = {
    mobile: actors[0].mobile, ctx: { world }, nodeUOJsonTransport: true, nodeUOProtocol: { major: 2 },
    _visibleMobiles: new Set([...world.mobiles.keys()].reverse()), _visibleItems: new Set(),
    nodeUOFeatures: new Map(), supportsNodeUO: () => true,
    sendNodeUOMessage(message) { sent.push(message); return true; },
  };
  return { state, sent, actors, rows: () => sent.flatMap(message => message.payload.entities) };
}

describe.each([
  ['ordinary', sendNodeUOWorldSnapshot],
  ['progressive', sendNodeUOProgressiveSnapshot],
])('%s snapshot', (name, snapshot) => {
  it('keeps the closest complete outfits, then restores the entire crowd with a larger budget', () => {
    const { state, sent, actors, rows } = fixture(96);
    state._nodeUOAdaptiveSubscription = { maxEntities: 512, levelOfDetail: 'minimal' };
    const result = snapshot(state);
    const entities = rows();
    const expected = new Set(actors.slice(0, 85).flatMap(({ mobile, gear }) =>
      [mobile.serial, ...gear.map(item => item.serial)]));
    expect(entities).toHaveLength(510);
    expect(new Set(entities.map(row => row.serial))).toEqual(expected);
    expect(state._nodeUOWorldKnown).toEqual(expected);
    expect(state._nodeUOWorld.sent).toBe(510);
    if (name === 'progressive') expect(result.entities).toBe(510);
    const phases = new Map();
    for (const { payload: { phase, entities: chunk } } of sent) {
      expect(chunk.length).toBeLessThanOrEqual(250);
      for (const row of chunk) {
        if (row.type === 'mobile') phases.set(row.serial, phase);
        else {
          const item = state.ctx.world.items.get(row.serial);
          expect(row.components.containment).toEqual({ parent: item.parent, layer: item.layer });
          expect(phases.has(item.parent) && phases.get(item.parent) === phase).toBe(true);
        }
      }
    }
    const { feature, seq, payload } = sent.at(-1);
    handleNodeUOJsonMessage(state, { feature, kind: NodeUOJsonKind.Ack, ack: seq, payload: { baseline: payload.baseline } });
    expect(state._nodeUOWorld.ready).toBe(true);
    state._nodeUOAdaptiveSubscription = { maxEntities: 2048, levelOfDetail: 'full' };
    sent.length = 0;
    snapshot(state);
    expect(rows()).toHaveLength(576);
    expect(state._nodeUOWorldKnown.size).toBe(576);
    expect(state._nodeUOWorld.ready).toBe(false);
  });

  it('keeps the player with an explicit one-row subscription, even on a shared tile', () => {
    const { state, rows } = fixture(3);
    state._nodeUOAdaptiveSubscription = { maxEntities: 512 };
    state._nodeUOSubscriptions = new Map([['world.delta', { maxEntities: 1, fields: ['position.x'] }]]);
    snapshot(state);
    expect(rows()).toMatchObject([{ serial: state.mobile.serial, components: { position: { x: 100 } } }]);
    expect(rows()[0].components).toEqual({ position: { x: 100 } });
    expect([...state._nodeUOWorldKnown]).toEqual([state.mobile.serial]);
  });

  it('filters equipment by its current owner, including duplicate item visibility and live deltas', () => {
    const { state, actors: [self, inside, outside], rows } = fixture(3);
    inside.mobile.x = 110;
    Object.assign(outside.mobile, { x: 111, y: 101 });
    const [item] = outside.gear;
    Object.assign(item, { x: 110, y: 100 });
    state._visibleItems = new Set([item.serial, inside.gear[0].serial]);
    state._nodeUOSubscriptions = new Map([['world.components', {
      area: { type: 'circle', map: 1, x: 110, y: 100, radius: 1 },
    }]]);
    snapshot(state);
    expect(rows().map(row => row.serial)).toEqual([self, inside].flatMap(({ mobile, gear }) =>
      [mobile.serial, ...gear.map(piece => piece.serial)]));
    state._nodeUOWorld.ready = true;
    const delta = () => trySendNodeUOEntityDelta(state, item.serial, NodeUOWorldField.Parent);
    expect(delta()).toBe(false);
    item.parent = inside.mobile.serial;
    expect(delta()).toBe(true);
    expect(rows().at(-1).components.containment.parent).toBe(inside.mobile.serial);
    inside.mobile.map = 2;
    expect(delta()).toBe(false);
    inside.mobile.map = 1;
    state._visibleMobiles.delete(inside.mobile.serial);
    expect(delta()).toBe(false);
  });

  it('stops at a rejected chunk and counts only the accepted rows', () => {
    const { state, sent, rows } = fixture(96);
    const send = state.sendNodeUOMessage;
    state.sendNodeUOMessage = message => message.seq !== 2 && send(message);
    expect(snapshot(state)).toBe(false);
    expect(sent).toHaveLength(1);
    expect(state._nodeUOWorld.sent).toBe(rows().length);
    expect(state._nodeUOWorldKnown).toEqual(new Set(rows().map(row => row.serial)));
    expect(state._nodeUOWorld.ready).toBe(false);
  });
});
