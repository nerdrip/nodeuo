import { queryTarget, canQueryMobile } from '../net/handlers/query-visibility.js';

// A work sound exists only while a visible resident is actually performing
// the task, not when a static tool happens to be nearby. IDs are local UO
// samples. An emitter never grants visibility of an item or its container.
const jobs = {
  hammer: [42, 0.53, 5600],
  rebuild: [66, 0.47, 6700],
  read: [85, 0.34, 12300],
  cook: [78, 0.38, 13400],
  trade: [53, 0.29, 17900],
};

export function sceneEmitters(state, radius = 18, residents = [], sites = [], limit = 8, forges) {
  const actor = state.mobile;
  const { world, houses, wards } = state.ctx;
  const nearest = [];
  const audible = (p) =>
    p.map === actor.map &&
    Math.abs(actor.z - p.z) <= 16 &&
    Math.max(Math.abs(p.x - actor.x), Math.abs(p.y - actor.y)) <= radius;
  const covered = (p) => {
    const house = houses?.houseAt?.(p.x, p.y, p.map);
    if (!house) return false;
    return (
      house.editing ||
      wards?.concealed?.(house, actor) ||
      houses.houseAt(actor.x, actor.y, actor.map) !== house ||
      houses.roleOf?.(house, actor.serial) === 'banned' ||
      (!house.isPublic && !['owner', 'coowner', 'friend'].includes(houses.roleOf?.(house, actor.serial)))
    );
  };
  function add(p, soundId, gain, loop, intervalMs = 8000) {
    if (!gain) return;
    const distance = Math.max(Math.abs(p.x - actor.x), Math.abs(p.y - actor.y));
    const { serial, x, y, z } = p;
    const row = { serial, soundId, x, y, z, gain, loop, intervalMs };
    let i = nearest.length;
    while (i > 0 && nearest[i - 1].distance > distance) i--;
    if (i >= limit) return;
    nearest.splice(i, 0, { distance, row });
    if (nearest.length > limit) nearest.pop();
  }
  // Only the lead anvil sounds the first shift. A replacement snapshot
  // updates the same voice instead of stacking several adjacent hammers.
  const lead = forges?.phase === 'relit' && forges.hearths[0];
  if (lead && audible({ ...lead, map: 1 })) add(lead, 42, 0.72, false, 3600);
  for (const serial of state._visibleItems ?? []) {
    if (serial === lead?.serial) continue;
    const it = world.items.get(serial);
    const torch = it?._lit && it.script === 'torch';
    const sound = it?.ambientSound ?? it?.soundId ?? (torch ? 1210 : null);
    if (
      !Number.isInteger(sound) ||
      sound < 0 ||
      sound > 65534 ||
      it.parent ||
      it.hidden ||
      it.visible === false ||
      !audible(it) ||
      queryTarget(state, serial) !== it ||
      covered(it)
    )
      continue;
    add(
      it,
      sound,
      Number.isFinite(it.soundGain) ? Math.max(0, Math.min(1, it.soundGain)) : torch ? 0.28 : 1,
      it.soundLoop !== false,
    );
  }
  for (const r of residents) {
    const job = jobs[r.task];
    if (!job) continue;
    const npc = world.mobiles.get(r.serial);
    if (
      npc &&
      state._visibleMobiles?.has(npc.serial) &&
      !(npc.flags & 0x80) &&
      audible(npc) &&
      canQueryMobile(state, npc) &&
      !covered(npc)
    )
      add(npc, job[0], job[1], false, job[2]);
  }
  for (const site of sites) {
    const part = site.parts.find((p) => p.phase === 'burning');
    if (!part) continue;
    const item = world.items.get(part.serial);
    if (
      item &&
      !item.hidden &&
      !item.parent &&
      state._visibleItems?.has(item.serial) &&
      audible(item) &&
      queryTarget(state, item.serial) === item &&
      !covered(item) &&
      item.soundId == null &&
      item.ambientSound == null
    )
      add(item, 477, 0.46, true);
  }
  return nearest.map((n) => n.row);
}
