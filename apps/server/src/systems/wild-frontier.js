// Only these ordinary Trammel groups participate. No extra spawn timer, map
// sweep, changes to XML entries, champion encounters or quest guarantees.
import { createItem } from '../world/items.js';
import { marketBook } from './living-markets.js';

const MINUTE = 60_000;
const CAMPS = new Map([
  ['wrong-orcs', ['Wrong', 'ratman-archer']],
  ['despise-elementals', ['Despise', 'orc']],
  ['deceit-undead', ['Deceit', 'evil-mage']],
  ['covetous-mix', ['Covetous', 'bone-knight']],
  ['destard-drakes', ['Destard', 'ogre']],
  ['hythloth-daemons', ['Hythloth', 'gargoyle']],
  ['shame-elementals', ['Shame', 'gazer']],
  ['ice-frost', ['Ice', 'frost-troll']],
  ['fire-burning', ['Fire', 'hell-hound']],
]);
const PREDATORS = new Set(['wolf', 'cougar', 'black-bear', 'grizzly-bear']);
const PREY = new Set(['rabbit', 'great-hart', 'sheep', 'chicken']);
const isYew = id => id === 'yew-forest' || id === 'yew-fauna';
const ordinary = m => m && m.map === 1 && (!m.nodeUOWorldLayer || m.nodeUOWorldLayer === 'base')
  && !m.isPlayer && !m.client && !m.controlMaster && !m.summonedBy && !m.ownerSerial && !m.vendorKind;
const ledger = w => w._livingWorld?.wilds;
const change = w => w.mutationJournal?.markMetaDirty?.();
const edit = w => (marketBook(w).wilds ??= { camps: {} });

// Keep short, capped samples instead of replaying months of missed births.
// Predators and prey that players tame leave the spawner without a kill.
function pressure(row, now) {
  let score = 0;
  for (const sample of row?.hunts ?? []) {
    if (sample.at + 15 * MINUTE > now) score += sample.score;
  }
  return score;
}

function witnesses(w, row, now) {
  return (row?.losses ?? []).filter(loss => {
    if (loss.at + 4 * MINUTE <= now) return false;
    const body = w.items.get(loss.body);
    return body?.itemId === 0x2006 && body.sourceWasPlayer === false && body.map === 1
      && !body.parent && !body.carvedAt && body.spawnedAt === loss.at && body.sourceKind === loss.kind;
  });
}

function command(w, id, row) {
  return (row?.victors ?? []).filter(v => {
    const m = w.mobiles.get(v.serial);
    return ordinary(m) && m.spawnerId === id && m.hp > 0 && !m.dead;
  });
}

function victory(w, mob, player) {
  const id = mob.spawnerId;
  const row = edit(w).camps[id] ??= {};
  const victors = command(w, id, row);
  const last = victors.find(v => v.serial === mob.serial);
  if (last) {
    if (last.captain || player.serial === last.opponent) return;
    // Two distinct opponents. This is a title, never a copy of the
    // victim's equipment. The first opponent is no longer needed.
    delete last.opponent;
    last.captain = true;
    mob.title = 'Captain of ' + CAMPS.get(id)[0];
    w.markEntityProperties?.(mob, 'mobile');
  } else {
    if (victors.length >= 24) return;
    victors.push({ serial: mob.serial, opponent: player.serial });
  }
  row.victors = victors;
  change(w);
}

export function wildDeath(w, { victim, killer, corpse }) {
  if (!victim) return;
  if (victim.isPlayer) {
    if (ordinary(killer) && CAMPS.has(killer.spawnerId) && killer.hp > 0
      && victim.map === killer.map && !(victim.nodeUOWorldLayer && victim.nodeUOWorldLayer !== 'base')) {
      victory(w, killer, victim);
    }
    return;
  }
  const id = victim.spawnerId;
  if (!id || !ordinary(victim) || !corpse || corpse.sourceWasPlayer !== false
    || corpse.itemId !== 0x2006 || !Number.isFinite(corpse.spawnedAt)
    || w.items.get(corpse.serial) !== corpse) return;
  const now = corpse.spawnedAt;
  if (isYew(id)) {
    const score = PREDATORS.has(victim.kind) ? 1 : PREY.has(victim.kind) ? -1 : 0;
    if (!score) return;
    const hunts = edit(w).hunts ??= [];
    if (hunts.some(h => h.body === corpse.serial)) return;
    hunts.unshift({ at: now, score, body: corpse.serial });
    if (hunts.length > 12) hunts.pop();
    change(w);
    return;
  }
  if (!CAMPS.has(id)) return;
  const row = edit(w).camps[id] ??= {};
  const losses = row.losses ??= [];
  if (losses.some(loss => loss.body === corpse.serial)) return;
  losses.unshift({ at: now, body: corpse.serial, kind: corpse.sourceKind });
  if (losses.length > 8) losses.pop();
  const captain = row.victors?.find(v => v.serial === victim.serial && v.captain);
  row.victors = command(w, id, row).filter(v => v.serial !== victim.serial);
  if (captain && (killer?.isPlayer || w.mobiles.get(killer?.controlMaster)?.isPlayer)) {
    createItem(w, { itemId: 0x1224, hue: 0x8a5, movable: true, x: 70, y: 65, z: 0,
      map: corpse.map, parent: corpse.serial, name: 'Fallen captain of ' + CAMPS.get(id)[0] });
  }
  if (!(row.rebuildAt > now) && losses[2]?.at + 8 * MINUTE > now) {
    // Surviving defenders rally. A broken camp gets at most two intruders;
    // both consume normal slots, then the native roster takes over.
    const group = w._spawner?.groups?.get(id);
    const left = (group?.spawnedSerials?.size ?? 1) - (group?.spawnedSerials?.has(victim.serial) ? 1 : 0);
    row.intruders = left > 1 ? 0 : 2;
    row.rebuildAt = now + 10 * MINUTE;
  }
  change(w);
}

// Constrain the new spawn to its original rectangle. Retain the normal
// walkability checks and allow the spawner to fall back on a blocked patch.
function patch(rect, x, y, radius) {
  const area = { x1: Math.max(rect.x1, x - radius), y1: Math.max(rect.y1, y - radius),
    x2: Math.min(rect.x2, x + radius), y2: Math.min(rect.y2, y + radius) };
  return area.x1 <= area.x2 && area.y1 <= area.y2 ? area : null;
}

export function frontierSpawn(w, group, entry, now) {
  const state = ledger(w);
  if (!state || group.map !== 1 || group.fixedCount || !entry || entry.spawnAs || entry.raw
      || entry.displayName || group.onSpawn) return null;
  const id = group.id;
  if (id === 'yew-forest') {
    const score = pressure(state, now);
    if (Math.abs(score) < 2) return null;
    let deer = 0, wolves = 0;
    for (const serial of group.spawnedSerials) {
      const m = w.mobiles.get(serial);
      if (m?.kind === 'great-hart') deer++;
      if (m?.kind === 'wolf') wolves++;
    }
    if (score > 0 && deer < Math.ceil(group.maxCount / 2)) return { kind: 'great-hart' };
    if (score < 0 && wolves < 2) {
      // Southern woodline, outside the settlement and its tame fauna.
      return { kind: 'wolf', rect: patch(group.rect, 635, 975, 24) };
    }
    return null;
  }
  const row = state.camps[id];
  if (!row || !CAMPS.has(id)) return null;
  if (!(row.wakeUntil > now)) {
    const bodies = witnesses(w, row, now);
    if (bodies.length >= 2) {
      const fresh = w.items.get(bodies[0].body);
      const rect = patch(group.rect, fresh.x, fresh.y, 5);
      if (rect) return { kind: 'lich', rect, commit() { row.wakeUntil = now + 12 * MINUTE; change(w); } };
    }
  }
  if (row.rebuildAt > now && row.intruders > 0) {
    return { kind: CAMPS.get(id)[1], commit() { row.intruders--; change(w); } };
  }
  if (row.rebuildAt > now && group.spawnedSerials.size) {
    // Rebuild around a survivor, never around a tamed or escaped creature.
    for (const serial of group.spawnedSerials) {
      const m = w.mobiles.get(serial);
      if (!ordinary(m) || m.spawnerId !== id) continue;
      const rect = patch(group.rect, m.x, m.y, 3);
      if (rect) return { kind: entry.kind, rect };
    }
  }
  return null;
}

export function wildReport(w, now) {
  const state = ledger(w);
  const score = pressure(state, now);
  const reserves = [{ name: 'Yew', pressure: score, phase: score >= 2 ? 'grazing' : score <= -2 ? 'prowling' : 'balanced' }];
  const camps = [];
  for (const [id, [name, rival]] of CAMPS) {
    const row = state?.camps?.[id];
    const rebuilding = row?.rebuildAt > now;
    const intruders = rebuilding ? row.intruders : 0;
    const captains = command(w, id, row).filter(v => v.captain).length;
    camps.push({ name, rival, intruders, captains, phase: intruders ? 'contested' : rebuilding ? 'rebuilding' : 'settled',
      fallen: witnesses(w, row, now).length, wake: row?.wakeUntil > now });
  }
  return { reserves, camps };
}
