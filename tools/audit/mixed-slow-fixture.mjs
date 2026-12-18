import assert from 'node:assert/strict';
import { basename, dirname, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { setTimeout as sleep } from 'node:timers/promises';
import { EntityDirty } from '../../apps/server/src/world/interest-management.js';
import { trySendNodeUOEntityRemoved } from '../../apps/server/src/net/handlers/nodeuo-modern.js';

// Loaded only in the benchmark subprocess by its private IPC channel.
// Use the real world, replication subscriber, transport budgets and sockets.
// The chosen viewers stay in place. Explicit membership keeps the large
// temporary stack off other clients' classic item streams.
export function slowFixture(peers) {
  const dir = process.env.UO_SAVE_DIR;
  assert.ok(
    process.send &&
      ['127.0.0.1', '::1'].includes(process.env.UO_HOST) &&
      dirname(resolve(dir)) === resolve(tmpdir()) &&
      basename(dir).startsWith('nodeuo-mixed-shard-'),
  );
  let world,
    slow,
    fast,
    items = [],
    budget;
  const rows = () => items.map((it) => [it.serial, it.x, it.y, it.z, it.map]);
  const each = (fn) => {
    for (const peer of [slow, fast]) fn(peer);
  };
  function status() {
    const a = slow._nodeUOReplicationPending,
      b = fast._nodeUOReplicationPending;
    return {
      evictions: a?.evictions ?? 0,
      repaired: a?.repaired ?? 0,
      active: !!a?.active,
      pending: a?.size ?? 0,
      peakMs: a?.peakAgeMs ?? 0,
      healthyEvictions: b?.evictions ?? 0,
      reliable: slow._nodeUOJsonReliableBytes ?? 0,
    };
  }
  return async ({ action, serials }) => {
    if (action === 'prepare') {
      assert.ok(!world);
      [slow, fast] = serials.map((serial) =>
        [...peers].find((p) => p.mobile?.serial === serial && p.nodeUOJsonTransport),
      );
      assert.ok(slow && fast && slow !== fast);
      for (let n = 0; n < 100 && (!slow._nodeUOWorld?.ready || !fast._nodeUOWorld?.ready); n++)
        await sleep(20);
      assert.ok(slow._nodeUOWorld?.ready && fast._nodeUOWorld?.ready, 'viewer baseline unavailable');
      world = slow.ctx.world;
      const { x, y, z, map } = slow.mobile;
      budget = {
        bytesPerSecond: slow.nodeUOBandwidth.bytesPerSecond,
        burstBytes: slow.nodeUOBandwidth.burstBytes,
      };
      for (let i = 0; i < 4480; i++) {
        const it = world.createItem({
          itemId: 0x0eed,
          x: x - 5 + (i % 10),
          y: y - 5 + (Math.floor(i / 10) % 10),
          z,
          map,
          amount: 2,
        });
        items.push(it);
        each((peer) => (peer._visibleItems ??= new Set()).add(it.serial));
        if ((i + 1) % 128 === 0) await sleep(20);
      }
      return { rows: rows() };
    }
    assert.ok(world);
    if (action === 'hold') {
      const bucket = slow.nodeUOBandwidth;
      bucket.configure({ bytesPerSecond: 65536, burstBytes: 65536 });
      bucket.admit(Math.floor(bucket.tokens));
      for (const it of items) {
        it.x++;
        world.sectors.moveItem(it);
      }
      return { rows: rows() };
    }
    if (action === 'change') {
      const [gone, back] = items;
      each((peer) => {
        for (const it of [gone, back]) {
          peer._visibleItems.delete(it.serial);
          trySendNodeUOEntityRemoved(peer, it.serial);
        }
      });
      world.destroyItem(gone.serial);
      items.shift();
      back.y += 3;
      world.sectors.moveItem(back);
      return status();
    }
    if (action === 'return') {
      const [back] = items;
      each((peer) => peer._visibleItems.add(back.serial));
      world.interest.mark(back.serial, EntityDirty.Created, 'item');
      return { rows: rows() };
    }
    if (action === 'resume') {
      const result = status();
      slow.nodeUOBandwidth.configure(budget);
      return result;
    }
    if (action === 'status') return status();
    if (action === 'cleanup') {
      for (const it of items) {
        each((peer) => {
          peer._visibleItems.delete(it.serial);
          peer._nodeUOWorldKnown?.delete(it.serial);
        });
        world.destroyItem(it.serial);
      }
      items = [];
      return status();
    }
    throw Error('Unknown slow-viewer fixture action');
  };
}
