import { describe, expect, it, vi } from 'vitest';
import { healthUpdate, mobileIncoming, mobileMoving, removeEntity } from '@uo/protocol';
import { World } from '../src/world/world.js';
import { AIScheduler } from '../src/world/ai.js';
import { npcMovementPackets } from '../src/world/ai-movement-packets.js';
import { createWorldQueryApi } from '../src/world/query-api.js';
import { nearbyClients, inRange, inWorldLayer } from '../src/world/visibility.js';

function setup() {
  const world = new World();
  world.enableOnlineMobileIndex();
  function spawn(x, y, map = 1) {
    return world.createMobile({ x, y, map, z: 0 });
  }
  function player(x, y, range = 18, map = 1) {
    const mob = spawn(x, y, map);
    mob.client = {
      mobile: mob,
      updateRange: range,
      _visibleMobiles: new Set(),
      packets: [],
      send(p) {
        this.packets.push([...p]);
      },
    };
    world.markMobileOnline(mob);
    return mob;
  }
  function move(mob, x, y, map = mob.map) {
    Object.assign(mob, { x, y, map });
    world.sectors.moveMobile(mob);
  }
  const ai = new AIScheduler(world, {
    mobileMovingPacketFor: (_mob, viewer) => [0x77, viewer.serial],
    mobileIncomingPacketFor: (_mob, viewer) => [0x78, viewer.serial],
    healthUpdatePacket: () => [0xa1],
    removeEntityPacket: () => [0x1d],
  });
  return { world, ai, spawn, player, move };
}

describe('movement visibility', () => {
  it('shares NPC packets only for the same step and viewer colour, including pet inheritance', () => {
    const { world, spawn, player, move } = setup();
    const mob = spawn(64, 64);
    const master = spawn(80, 80);
    mob.controlMaster = master.serial;
    master.faction = 'blue';
    Object.assign(mob, { direction: 6, flags: 0x40, hue: 53, notoriety: 3, hp: 17 });
    const helm = world.createItem({ parent: mob.serial, itemId: 0x140a, layer: 6, hue: 15 });
    const sword = world.createItem({ parent: mob.serial, itemId: 0x13b9, layer: 1 });
    world.createItem({ parent: mob.serial, itemId: 0x0eed });
    const childrenOf = vi.fn(createWorldQueryApi(world).childrenOf);
    const packets = vi.fn((actor) => npcMovementPackets(world, { childrenOf }, actor));
    const ai = new AIScheduler(world, {
      movementPackets: packets,
      healthUpdatePacket: (m) => healthUpdate({ serial: m.serial, current: m.hp, max: m.hpMax }),
      removeEntityPacket: removeEntity,
    });
    ai._broadcastMove(mob);
    expect(packets).not.toHaveBeenCalled();

    const viewers = ['blue', 'red', null, 'blue'].map((faction) => {
      const m = player(66, 66);
      m.faction = faction;
      m.client.send = (p) => m.client.packets.push(p);
      m.client.sendEntityDelta = vi.fn((serial, mask, p) => m.client.send(p));
      return m;
    });
    ai._broadcastMove(mob);
    expect(childrenOf).toHaveBeenCalledTimes(1);
    for (const [i, viewer] of viewers.entries()) {
      const fields = { ...mob, notoriety: [2, 5, 3, 2][i] };
      expect(viewer.client.packets).toEqual([
        mobileIncoming({ ...fields, equipment: [helm, sword] }),
        healthUpdate({ serial: mob.serial, current: 17, max: mob.hpMax }),
        mobileMoving(fields),
      ]);
      expect(viewer.client.sendEntityDelta).toHaveBeenCalledWith(mob.serial, 1, mobileMoving(fields));
    }
    const first = viewers[0].client.packets;
    expect(first[0]).toBe(viewers[3].client.packets[0]);
    expect(first[2]).toBe(viewers[3].client.packets[2]);

    master.faction = 'red';
    move(mob, 65, 64);
    ai._broadcastMove(mob);
    expect(first[3]).toEqual(mobileMoving({ ...mob, notoriety: 5 }));
    expect(childrenOf).toHaveBeenCalledTimes(1);
    mob.hidden = true;
    ai._broadcastMove(mob);
    expect(first[4]).toEqual(removeEntity(mob.serial));
    world.destroyItem(helm.serial);
    mob.hidden = false;
    ai._broadcastMove(mob);
    expect(childrenOf).toHaveBeenCalledTimes(2);
    expect(first[5]).toEqual(mobileIncoming({ ...mob, notoriety: 5, equipment: [sword] }));
  });

  it('ignores item and NPC churn but rechecks exact range, layers and live sessions', () => {
    const { world, player, spawn, move } = setup();
    const origin = spawn(64, 64);
    const a = player(81, 64);
    const npc = spawn(70, 80);
    const scan = vi.spyOn(world.sectors, 'candidateSerialsNear');
    const viewers = () => [...nearbyClients(world, origin)].map((v) => v.serial);
    expect(viewers()).toEqual([a.serial]);
    move(a, 83, 64);
    expect(viewers()).toEqual([]);
    move(a, 82, 64);
    a.nodeUOWorldLayer = 'private';
    expect(viewers()).toEqual([]);
    a.nodeUOWorldLayer = 'base';
    for (let i = 0; i < 32; i++) {
      move(npc, 71 + (i % 2), 80);
      const item = world.createItem({ x: 64, y: 64, map: 1, itemId: 0xeed });
      world.destroyItem(item.serial);
      expect(viewers()).toEqual([a.serial]);
    }
    expect(scan).toHaveBeenCalledTimes(1);
    const b = player(60, 64);
    expect(viewers()).toContain(b.serial);
    world.markMobileOffline(a);
    expect(viewers()).toEqual([b.serial]);
    world.markMobileOnline(a);
    move(b, 512, 512);
    expect(viewers()).toEqual([a.serial]);
    const calls = scan.mock.calls.length;
    move(b, 520, 520);
    expect(viewers()).toEqual([a.serial]);
    expect(scan).toHaveBeenCalledTimes(calls);
    move(a, 64, 64, 0);
    expect(viewers()).toEqual([]);
    move(b, 64, 64);
    expect(viewers()).toEqual([b.serial]);
    world.sectors.rebuild(world);
    expect(viewers()).toEqual([b.serial]);
    world.destroyMobile(b.serial);
    expect(viewers()).toEqual([]);
  });

  it('matches exact membership around sector, coarse cell, map and world edges', () => {
    const { world, player, move } = setup();
    const viewers = Array.from({ length: 36 }, (_, i) => player(0, 0, i % 2 ? 18 : 24, i % 2));
    for (const x of [0, 31, 32, 63, 64, 127, 128, 7167]) {
      const center = { map: 1, x, y: x === 7167 ? 4095 : 64 };
      for (let i = 0; i < viewers.length; i++) {
        const v = viewers[i];
        move(
          v,
          Math.max(0, Math.min(7167, x + ((i * 19) % 53) - 26)),
          Math.max(0, Math.min(4095, center.y + 20 - ((i * 7) % 41))),
        );
        for (const range of [18, 24, 25]) {
          const actual = [...nearbyClients(world, center, null, range)].map((m) => m.serial).sort();
          const expected = viewers
            .filter((m) => inRange(center, m, range) && inWorldLayer(center, m))
            .map((m) => m.serial)
            .sort();
          expect(actual).toEqual(expected);
        }
      }
    }
  });

  it('does one membership lookup for a diagonal step and preserves both trailing edges', () => {
    const { world, ai, spawn, player, move } = setup();
    const mob = spawn(63, 63);
    const old = player(39, 39, 24);
    const overlap = player(64, 65);
    const next = player(88, 88, 24);
    const calls = vi.spyOn(world.sectors, 'viewerRevisionForRange');
    ai._broadcastMove(mob);
    expect(old.client._visibleMobiles.has(mob.serial)).toBe(true);
    expect(next.client._visibleMobiles.has(mob.serial)).toBe(false);
    calls.mockClear();
    move(mob, 64, 64);
    ai._broadcastMove(mob);
    expect(calls).toHaveBeenCalledTimes(1);
    expect(old.client.packets.at(-1)).toEqual([0x1d]);
    expect(next.client.packets.map(([id]) => id)).toEqual([0x78, 0xa1, 0x77]);
    expect(overlap.client.packets.map(([id]) => id)).toEqual([0x78, 0xa1, 0x77, 0x77]);
    move(mob, 60, 60);
    ai._broadcastMove(mob);
    expect(next.client.packets.at(-1)).toEqual([0x1d]);
    expect(overlap.client.packets.map(([id]) => id)).toEqual([0x78, 0xa1, 0x77, 0x77, 0x77]);
  });

  it('seeds each viewer on entry, preserves viewer-specific updates and removes on phase change or teleport', () => {
    const { ai, spawn, player, move } = setup();
    const mob = spawn(80, 100);
    const wide = player(104, 100, 24);
    const narrow = player(99, 100);
    const privateViewer = player(80, 100);
    privateViewer.nodeUOWorldLayer = 'private';
    const remote = player(480, 480, 18, 0);
    const take = (viewer) => viewer.client.packets.splice(0);
    const entry = (viewer) => [[0x78, viewer.serial], [0xa1], [0x77, viewer.serial]];
    ai._broadcastMove(mob);
    expect(take(wide)).toEqual(entry(wide));
    expect(take(narrow)).toEqual([]);
    move(mob, 81, 101);
    ai._broadcastMove(mob);
    expect(take(wide)).toEqual([[0x77, wide.serial]]);
    expect(take(narrow)).toEqual(entry(narrow));
    move(mob, 80, 100);
    ai._broadcastMove(mob);
    expect(take(narrow)).toEqual([[0x1d]]);
    expect(take(privateViewer)).toEqual([]);
    expect(take(wide)).toEqual([[0x77, wide.serial]]);
    mob.nodeUOWorldLayer = 'private';
    ai._broadcastMove(mob);
    expect(take(wide)).toEqual([[0x1d]]);
    expect(take(privateViewer)).toEqual(entry(privateViewer));
    move(mob, 480, 480, 0);
    mob.nodeUOWorldLayer = 'base';
    ai._broadcastMove(mob);
    expect(take(privateViewer)).toEqual([[0x1d]]);
    expect(take(remote)).toEqual(entry(remote));
    mob.hidden = true;
    ai._broadcastMove(mob);
    expect(take(remote)).toEqual([[0x1d]]);
    expect(remote.client._visibleMobiles.has(mob.serial)).toBe(false);
  });
});
