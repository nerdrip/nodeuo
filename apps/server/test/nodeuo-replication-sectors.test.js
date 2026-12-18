import { describe, expect, it, onTestFinished } from 'vitest';
import { NodeUOFeature } from '@uo/nodeuo-protocol';
import { installNodeUOReplication } from '../src/systems/nodeuo-replication.js';
import { EntityDirty } from '../src/world/interest-management.js';
import { createItem } from '../src/world/items.js';
import { nearbyMobiles } from '../src/world/visibility.js';
import { World } from '../src/world/world.js';

const nextTurn = () => new Promise(resolve => setImmediate(resolve));

function scene() {
  const world = new World();
  const ctx = { world, connections: new Set() };
  function actor(x, y, map = 1, layer = 'base') {
    const mob = world.createMobile({ name: 'Actor', x, y, map, z: 0, body: 400 });
    mob.nodeUOWorldLayer = layer;
    return mob;
  }
  function viewer(mobile, visible = []) {
    const state = {
      ctx, mobile, sent: [],
      _visibleMobiles: new Set(visible.map(m => m.serial)), _visibleItems: new Set(),
      _nodeUOWorld: { ready: true, baseline: 1, sequence: 1, sent: 0 },
      nodeUOJsonTransport: true, nodeUOFeatures: new Map([[NodeUOFeature.WorldDelta, 1]]),
      supportsNodeUO: feature => feature === NodeUOFeature.WorldDelta,
      sendNodeUOMessage(message) { this.sent.push(...message.payload.entities); return true; },
    };
    mobile.client = state;
    ctx.connections.add(state);
    return state;
  }
  function start() {
    world.enableSpatialIndexes();
    const service = installNodeUOReplication(ctx);
    onTestFinished(() => service.close());
    return service;
  }
  async function send(actors) {
    const calls = world.sectors.stats().queries.mobileCalls;
    for (const mob of actors) world.interest.mark(mob.serial, EntityDirty.Vitals, 'mobile');
    await nextTurn();
    return world.sectors.stats().queries.mobileCalls - calls;
  }
  return { ctx, world, actor, viewer, start, send };
}

describe('replication sector candidates', () => {
  it('shares one lookup across a crowded sector while preserving private layers and nearest-first ordering', async () => {
    const { world, actor, viewer, start, send } = scene();
    const actors = Array.from({ length: 64 }, (_, i) =>
      actor(80 + i % 8, 80 + (i >> 3), 1, i % 2 ? 'private' : 'base'));
    const base = viewer(actor(80, 80));
    const privateRoom = viewer(actor(87, 87, 1, 'private'));
    const classic = viewer(actor(84, 84));
    classic.nodeUOJsonTransport = false;
    const service = start();
    for (const state of [base, privateRoom, classic]) {
      for (const mob of nearbyMobiles(world, state.mobile, state.mobile)) state._visibleMobiles.add(mob.serial);
    }

    expect(await send(actors)).toBe(1);
    for (const { mobile, sent } of [base, privateRoom]) {
      const distance = mob => Math.max(Math.abs(mob.x - mobile.x), Math.abs(mob.y - mobile.y));
      const expected = actors.filter(mob => mob.nodeUOWorldLayer === mobile.nodeUOWorldLayer)
        .sort((a, b) => distance(a) - distance(b));
      expect(sent.map(row => row.serial)).toEqual(expected.map(mob => mob.serial));
    }
    expect(classic.sent).toEqual([]);
    expect(service.diagnostics()).toMatchObject({
      candidateChecks: 192, viewerRows: 96, classicSkipped: 32, jsonBatches: 2,
    });
  });

  it('separates facets and adjacent sectors at the lower and upper world edges', async () => {
    const { actor, viewer, start, send } = scene();
    const mobs = [actor(0, 0), actor(7, 7), actor(8, 7), actor(0, 0, 2),
      actor(7159, 4088), actor(7160, 4088), actor(7167, 4095)];
    // Deliberately over-inclusive visibility sets isolate the coarse sector gate.
    const low = viewer(actor(40, 0), mobs);
    const high = viewer(actor(7127, 4095), mobs);
    const other = viewer(actor(0, 0, 2), mobs);
    start();
    expect(await send(mobs)).toBe(5);
    expect(low.sent.map(row => row.serial)).toEqual([mobs[2].serial]);
    expect(high.sent.map(row => row.serial)).toEqual([mobs[4].serial]);
    expect(other.sent.map(row => row.serial)).toEqual([mobs[3].serial]);
  });

  it('keeps self delivery outside the shared set and refreshes membership before removals', async () => {
    const { world, ctx, actor, viewer, start, send } = scene();
    const a = actor(80, 80), b = actor(81, 81), c = actor(82, 82);
    const self = viewer(a, [b, c]);
    const leaving = viewer(actor(87, 87), [a, b, c]);
    const joining = viewer(actor(86, 86), [a, b, c]);
    ctx.connections.delete(joining);
    start();
    world.sectors.markMobileOffline(a);
    expect(await send([a, b, c])).toBe(1);
    expect(self.sent.map(row => row.serial)).toEqual([a.serial]);
    expect(leaving.sent).toHaveLength(3);
    expect(joining.sent).toEqual([]);

    ctx.connections.delete(leaving);
    ctx.connections.add(joining);
    world.removeMobile(b.serial);
    world.removeMobile(c.serial);
    await nextTurn();
    expect(leaving.sent).toHaveLength(3);
    expect(joining.sent).toMatchObject([{ serial: b.serial, removed: true }, { serial: c.serial, removed: true }]);
  });

  it('limits removal chunks to 64 and sends surviving updates last for each viewer', async () => {
    const { world, actor, viewer, start } = scene();
    const removed = Array.from({ length: 129 }, () => actor(80, 80));
    const survivor = actor(81, 80);
    const all = viewer(actor(80, 81), [...removed, survivor]);
    const one = viewer(actor(80, 82), [removed[0], survivor]);
    const deliveries = [];
    all.sendNodeUOMessage = message => { deliveries.push(message); return true; };
    start();
    world.interest.mark(survivor.serial, EntityDirty.Vitals, 'mobile');
    for (const mob of removed) world.removeMobile(mob.serial);
    await nextTurn();
    expect(deliveries.map(m => m.payload.entities.length)).toEqual([64, 64, 1, 1]);
    expect(deliveries.map(m => m.seq)).toEqual([1, 2, 3, 4]);
    const deleted = deliveries.slice(0, 3).flatMap(m => m.payload.entities);
    expect(deleted.every(row => row.removed)).toBe(true);
    expect(deleted.map(row => row.serial)).toEqual(removed.map(m => m.serial));
    expect(deliveries[3].payload.entities[0].serial).toBe(survivor.serial);
    expect(one.sent.map(row => row.serial)).toEqual([removed[0].serial, survivor.serial]);
  });

  it('keeps contained items on the visibility fallback and ground items in their own sector', async () => {
    const { world, actor, viewer, start } = scene();
    const owner = viewer(actor(80, 80)), other = viewer(actor(81, 81));
    const pack = createItem(world, { itemId: 0x0e75, parent: owner.mobile.serial, layer: 21 });
    const child = createItem(world, { itemId: 1, parent: pack.serial });
    const ground = createItem(world, { itemId: 2, x: 80, y: 80, map: 1 });
    owner._visibleItems.add(child.serial);
    other._visibleItems.add(ground.serial);
    const service = start();
    for (const item of [ground, pack, child]) world.interest.mark(item.serial, EntityDirty.Appearance, 'item');
    await nextTurn();
    expect(service.diagnostics().fullFanoutScans).toBe(2);
    expect(owner.sent.map(row => row.serial)).toEqual([child.serial]);
    expect(other.sent.map(row => row.serial)).toEqual([ground.serial]);
  });

  it('keeps exact per-tile queries for a custom online index', async () => {
    const { world, actor, viewer, start, send } = scene();
    const mobs = [actor(80, 80), actor(81, 80)];
    const first = viewer(actor(80, 81), mobs), second = viewer(actor(81, 81), mobs);
    start();
    world.sectors.onlineMobileSerialsNear = (_map, x) => [x === 80 ? first.mobile.serial : second.mobile.serial];
    await send(mobs);
    expect(first.sent.map(row => row.serial)).toEqual([mobs[0].serial]);
    expect(second.sent.map(row => row.serial)).toEqual([mobs[1].serial]);
  });
});
