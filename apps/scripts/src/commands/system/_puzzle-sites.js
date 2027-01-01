// The world stores only an identity and its visible prop. Answers live in the
// server catalogue and each player's board belongs to that character alone.
import { siteKey } from '../../_puzzle-engine.js';
import { allItems, nearbyItems } from '../../_spatial.js';
import { createItem, destroyItemBySerial } from '../../_items.js';
import { itemBySerial } from '../../_entities.js';
import { refreshBulkVisibility } from '../_bulk-broadcast.js';

export const seedId = 'puzzle-trails';
export const scriptName = 'puzzle-trail';
const props = {
  lights: { itemId: 0x0a15, hue: 53 },
  slide: { itemId: 0x104b, hue: 2419 },
  order: { itemId: 0x0e2d, hue: 1152 },
};
const managed = item => item?._worldContentSeed === seedId && item.script === scriptName &&
  !item.parent && item.movable === false && typeof item.data?.trail === 'string' &&
  Number.isInteger(item.data.stop);

function matches(item, trail, stop) {
  const stage = trail.stages[stop];
  return stage && managed(item) && item.data.trail === trail.id && item.data.stop === stop &&
    item.itemId === props[stage.kind].itemId && item.hue === props[stage.kind].hue &&
    item.name === stage.name && siteKey(stage) === siteKey(item);
}

function fixture(trail, stop) {
  const { x, y, z, map, name, kind } = trail.stages[stop];
  return { ...props[kind], x, y, z, map, name, script: scriptName, movable: false,
    _worldContentSeed: seedId, data: { trail: trail.id, stop } };
}

export function puzzleSites(api, library) {
  const recovering = !!library.snapshot().notice;
  function trails() {
    const rows = library.trails();
    if (!rows.length) throw Error('Missing puzzle trail catalogue.');
    return rows;
  }
  function preview() {
    const counts = Array(6).fill(0);
    for (const trail of trails()) for (const stage of trail.stages) counts[stage.map]++;
    return { counts };
  }
  function find(trail, stop) {
    for (const item of nearbyItems(api, trail.stages[stop], 0)) {
      if (matches(item, trail, stop)) return item;
    }
  }
  function placed() {
    return Object.fromEntries(trails().map(t => [t.id, t.stages.filter((_, i) => find(t,i)).length]));
  }
  function usable(actor, item, trail, stop) {
    return !!item && matches(item, trail, stop) && itemBySerial(api, item.serial) === item &&
      actor.map === item.map && Math.max(Math.abs(actor.x-item.x), Math.abs(actor.y-item.y)) <= 2 &&
      Math.abs(actor.z-item.z) <= 8 && (actor.nodeUOWorldLayer || 'base') === (item.nodeUOWorldLayer || 'base') &&
      api.ai?.canSee?.(actor, item) !== false;
  }

  // Reconcile on CreateWorld and explicit publication only. Re-registering
  // scripts (including after a wipe) must neither repopulate nor delete props.
  function reconcile({ facets } = {}, remove = false) {
    const selected = row => !facets || facets.includes(row.map);
    const need = new Map(), obsolete = [], created = [];
    // Missing local definitions after disk damage are not a request to
    // unpublish them. Leave those props alone until an operator recovers
    // the file. An explicit world teardown can still remove all our props.
    const incomplete = !remove && recovering;
    const installed = incomplete && new Set(trails().map(t => t.id));
    if (!remove) for (const trail of trails()) {
      trail.stages.forEach((stage, stop) => {
        if (selected(stage)) need.set(siteKey(stage), { trail, stop });
      });
    }
    for (const item of allItems(api, managed)) {
      if (!selected(item) || !managed(item)) continue;
      if (incomplete && !installed.has(item.data.trail)) continue;
      const key = siteKey(item);
      const entry = need.get(key);
      if (entry && matches(item, entry.trail, entry.stop)) need.delete(key);
      else obsolete.push(item);
    }
    // Stage replacements first. A failed factory must not destroy the live
    // quest when an administrator moves an existing stop to another tile.
    try {
      for (const { trail, stop } of need.values()) {
        const item = createItem(api, fixture(trail, stop));
        if (item) created.push(item);
        if (!matches(item, trail, stop)) throw Error('Cannot create puzzle stop ' + trail.id + '/' + stop);
      }
    } catch (error) {
      for (const item of created) destroyItemBySerial(api, item);
      throw error;
    }
    let removed = 0;
    for (const item of obsolete) {
      if (destroyItemBySerial(api, item) && !itemBySerial(api, item)) removed++;
    }
    return { added: created.length, removed, failed: obsolete.length - removed + Number(incomplete) };
  }
  function refresh() {
    const result = reconcile();
    if (result.added || result.removed) refreshBulkVisibility(api);
    return result;
  }
  return { find, usable, placed, refresh, preview, apply: reconcile, remove: opts => reconcile(opts, true) };
}
