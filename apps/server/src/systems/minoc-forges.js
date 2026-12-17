import { queryTarget } from '../net/handlers/query-visibility.js';
import { clientUpdateRange } from '../world/visibility.js';

// The fireboxes in the Trammel decoration catalogue, plus Mara's temporary
// smithy. Never affect a player's forge, even on a decorated town tile.
const stations = [
  [2561, 487, 0, 0xfb1, 0],
  [2561, 501, 0, 0xfb1, 1],
  [2535, 571, 0, 0xfb1, 2],
  [2468, 555, 5, 0x197e, 3],
  [2468, 557, 5, 0x197e, 4],
];

export function forgeScene(state, now) {
  const m = state.mobile;
  if (m.map !== 1 || m.x < 2420 || m.x > 2610 || m.y < 440 || m.y > 620 ||
      !state._visibleItems?.size) return;
  const { world, houses } = state.ctx;
  const ledger = world._livingWorld;
  const range = clientUpdateRange(state);
  const hearths = [];
  for (const [x, y, z, id, order] of stations) {
    if (Math.max(Math.abs(x - m.x), Math.abs(y - m.y)) > range || Math.abs(z - m.z) > 12) continue;
    for (const serial of world.sectors.itemSerialsAt(1, x, y)) {
      if (!state._visibleItems.has(serial)) continue;
      const it = world.items.get(serial);
      if (!it || it.itemId !== id || it.z !== z || it.hidden || it.parent || it.movable ||
          (order ? !it.isDecoration : !it.atelierKey || it.atelierKey !== ledger?.minocRaid?.key) ||
          houses?.houseAt?.(x, y, 1) || queryTarget(state, serial) !== it) continue;
      hearths.push({ x, y, z, serial, order });
      break;
    }
  }
  if (!hearths.length) return;
  const at = ledger?.ironRelitAt;
  const phase = ledger?.ironCrisis?.until > now ? 'banked'
    : at <= now && now - at < 20_000 ? 'relit' : 'working';
  return { phase, litAt: phase === 'relit' ? at : 0, hearths };
}

export function sameForges(a, b) {
  return a === b || !!a && !!b && a.phase === b.phase && a.litAt === b.litAt &&
    a.hearths.length === b.hearths.length &&
    a.hearths.every((h, i) => h.serial === b.hearths[i].serial && h.order === b.hearths[i].order);
}
