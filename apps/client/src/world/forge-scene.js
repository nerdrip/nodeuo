// The scene clock is the regional snapshot clock. Joining mid-shift or
// receiving a heartbeat must never start the lighting sequence over.
export const hammerBeat = Object.freeze({ first: 1800, spacing: 3600, count: 5, decay: 650 });

export function readForges(w, packet) {
  const f = packet.forges;
  if (w.mapId !== 1 || !f || !['banked', 'working', 'relit'].includes(f.phase) ||
      !Array.isArray(f.hearths) || !f.hearths.length || f.hearths.length > 4 ||
      !Number.isSafeInteger(f.litAt) || (f.phase === 'relit'
        ? f.litAt > packet.at || packet.at - f.litAt >= 20000 : f.litAt !== 0)) return null;
  const sources = [];
  for (const h of f.hearths) {
    if (!h || ![h.serial, h.order, h.x, h.y, h.z].every(Number.isInteger) ||
        h.serial < 0x40000000 || h.serial > 0x7fffffff || h.order < 0 || h.order > 4 ||
        h.x < 2468 || h.x > 2561 || h.y < 487 || h.y > 571 || h.z < 0 || h.z > 5 ||
        sources.some(other => other.serial === h.serial || other.order === h.order)) return null;
    const { serial, order, x, y, z } = h;
    sources.push({ serial, order, x, y, z, heat: 0, flare: 0, age: 0 });
  }
  return { sources, litAt: f.litAt, view: { map: 1, phase: f.phase, hearths: [] } };
}

export function sampleForges(w, data, at) {
  if (!data || w.mapId !== 1 || !w.player) return null;
  const { view, sources, litAt } = data;
  const { hearths } = view;
  if (view.phase === 'relit' && at - litAt >= 20000) view.phase = 'working';
  hearths.length = 0;
  for (const h of sources) {
    const it = w.items?.get(h.serial);
    if (!it || it.parent || it.hidden || (it.map ?? w.mapId) !== 1 || it.x !== h.x || it.y !== h.y || it.z !== h.z ||
        it.itemId !== (h.order >= 3 ? 0x197e : 0xfb1) ||
        Math.abs(w.player.z - h.z) > 12 ||
        Math.max(Math.abs(w.player.x - h.x), Math.abs(w.player.y - h.y)) > 24) continue;
    h.age = at - litAt - h.order * 450;
    h.heat = view.phase === 'banked' ? 0 : view.phase === 'working' ? 1 :
      ease(Math.max(0, Math.min(1, h.age / 1500)));
    // Five blows of the hammer. The audio manager follows this same beat.
    const elapsed = h.age - hammerBeat.first;
    h.flare = view.phase === 'relit' && elapsed >= 0 && elapsed < hammerBeat.count * hammerBeat.spacing
      ? Math.max(0, 1 - (elapsed % hammerBeat.spacing) / hammerBeat.decay) : 0;
    hearths.push(h);
  }
  return hearths.length ? view : null;
}

const ease = t => t * t * (3 - 2 * t);
