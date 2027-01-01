import { findStandingZ, resolveStandingZ, resolveStep } from './world/movement.js';
import { landProvider } from './world/land-provider.js';
import { applySpawnDirectives } from './systems/xml-spawner.js';
import { runtimeGovernor } from './systems/runtime-governor.js';
import { frontierSpawn } from './systems/wild-frontier.js';

// Spawn regions span many 8-tile movement sectors. Using separate 64-tile
// cells bounds the index cost and reduces a normal wake-up to 3 × 3 cells.
// groupsNear performs the exact rectangle test after this broad phase.
const SPAWN_CELL_BITS = 6;

const spawnCap = (group, density) => Math.max(0,
  Math.round((group.maxCount | 0) * (group.fixedCount ? 1 : density)));

// Spawning inside a closed room, on a cliff or on a blocked wet tile can make
// a quest impossible. Require an actual return step from an adjacent tile.
const NEIGHBORS = [[0, 1], [1, 0], [0, -1], [-1, 0]];
function accessibleZ(world, map, x, y, floor, ignoreSerial = 0) {
  if (!landProvider.landAt(map, x, y)) return null;
  const z = findStandingZ(map, x, y, floor ?? 0);
  if (z == null || (floor != null && Math.abs(z - floor) > 8)) return null;
  if (resolveStep(map, x, y, z, x, y) !== z) return null;
  for (const serial of world.sectors?.mobileSerialsNear(map, x, y, 0) ?? []) {
    if (serial === ignoreSerial) continue;
    const mob = world.mobiles.get(serial);
    if (mob?.x === x && mob.y === y && mob.map === map && Math.abs(mob.z - z) < 16) return null;
  }
  for (const [dx, dy] of NEIGHBORS) {
    const nx = x + dx, ny = y + dy;
    const nz = resolveStep(map, x, y, z, nx, ny);
    if (nz != null && resolveStep(map, nx, ny, nz, x, y) === z) return z;
  }
  return null;
}

// ServUO keeps runtime spawn ownership and its save/restart adapter in two
// classes. NodeUO deliberately owns both capabilities in this single service:
// world persistence stores `spawnerId`, then the constructor adopts restored
// mobiles before any group can produce replacements.
export const SERVUO_SPAWNER_CLASSES = Object.freeze(['Spawner', 'SpawnerPersistence']);
// Spawner — periodically respawn hostile mobs inside rectangular areas.
//
// Each spawn-group declares: a rect {x1,y1,x2,y2,map}, a max count, a
// respawn-delay (min/max), and a list of kinds. Kinds are resolved by
// calling a script-provided `factory(world, kind, pos) -> mob` so we stay
// decoupled from any particular monster catalog.
//
// Ticks are driven from main.js at a low rate (e.g. once per 10s). A group
// respawns one mob per due tick until it reaches its cap, then sleeps. A
// reverse mobile→group index wakes its deadline immediately on death/taming;
// the global mobile map is never scanned to discover freed slots.
//
// Extensions over the PHASE-1 baseline (mirror ServUO `Spawner.cs`):
//   - `proximityRange`  — gate spawning on a player being within N tiles
//   - `homeRange`       — stamp spawn-home on each mob so wander AI has
//                          an anchor and won't drift across continents
//   - weighted kinds    — pass `kinds` as `[ ['rat', 4], ['lich', 1] ]`
//                          to bias the rolls
//   - `team`            — stamps a team id on every mob for shared
//                          aggression (ServUO `Mobile.Team`)
//   - `onSpawn`         — optional callback `(world, mob, group) => void`
//                          for content scripts to bless / configure /
//                          loot-stamp the freshly-spawned mob

/** @typedef {Object} SpawnGroup
 *  @property {string} id
 *  @property {number} map
 *  @property {{x1:number,y1:number,x2:number,y2:number}} rect
 *  @property {number} maxCount
 *  @property {boolean} [fixedCount]     ignore global density for named encounters
 *  @property {boolean} [walkable]       entry.z is a floor hint, require a two-way step
 *  @property {number} [recoveryMs]      cooldown after an occupant is released
 *  @property {[number, number]} respawnMs           min..max ms between respawns
 *  @property {(string | [string, number])[]} kinds   uniform OR weighted
 *  @property {boolean} [foreground] prioritise due refills with a player at the site
 *  @property {number} [proximityRange]              0 = always; >0 = require player within N tiles
 *  @property {number} [homeRange]                    distance the mob may wander from its spawn point
 *  @property {number} [team]                         team id stamped on every mob (default 0)
 *  @property {boolean} [enabled]                     false pauses the group without deleting it
 *  @property {'stationary'|'home'|'free'} [roaming] AI roaming policy
 *  @property {{days?:number[],startHour?:number,endHour?:number}} [schedule] UTC schedule
 *  @property {{minPlayers?:number,maxPlayers?:number,region?:string}} [regionConditions]
 *  @property {(world:any, mob:any, group:SpawnGroup) => void} [onSpawn]
 *  @property {Set<number>} [spawnedSerials]          filled at runtime
 *  @property {number} [nextSpawnAt]                  ms timestamp
 */

export class Spawner {
  /**
   * @param {import('./world/world.js').World} world
   * @param {(world: import('./world/world.js').World, kind: string, pos: {x:number,y:number,z:number,map:number}) => (import('./world/world.js').Mobile|null)} factory
   */
  constructor(world, factory) {
    this.world = world;
    this.factory = factory;
    /** @type {Map<string, SpawnGroup>} */
    this.groups = new Map();
    this._groupsBySector = new Map();
    this._sectorsByGroup = new Map();
    this._globalGroups = new Set();
    // Script hot-reload removes then immediately re-adds definitions. Keep
    // their live serial sets across that narrow lifecycle so a reload cannot
    // orphan the old pack and spawn a duplicate one beside it.
    this._detachedRuntime = new Map();
    // Deadline heap: with several thousand definitions the old round-robin
    // walked and allocated an array for every group every ten seconds.  A
    // min-heap lets a tick touch only groups whose deadline has elapsed.
    // Versions make rescheduling O(log n) without searching/removing an old
    // heap row; stale rows are discarded lazily and periodically compacted.
    this._dueHeap = [];
    this._dueVersions = new Map();
    this._dueSequence = 0;
    this._mobileToGroup = new Map();
    // Rebuild runtime ownership from the canonical world snapshot. The old
    // standalone spawner-persistence module was never imported, so a restart
    // forgot every live serial and immediately spawned duplicates. One O(N)
    // boot scan is cheaper and cannot drift from world persistence.
    this._restoredByGroup = new Map();
    for (const mobile of world.mobiles?.values?.() ?? []) {
      const groupId = String(mobile.spawnerId ?? '').trim();
      if (!groupId) continue;
      // Older saves retained the wilderness id after taming. Never adopt a
      // player or follower, even for the short window before the first tick.
      if (mobile.controlMaster || mobile.isPlayer) {
        delete mobile.spawnerId;
        continue;
      }
      const serials = this._restoredByGroup.get(groupId) ?? new Set();
      serials.add(mobile.serial >>> 0);
      this._restoredByGroup.set(groupId, serials);
    }
    this._foreground = new Set();
    this._densityFactor = 1;
    this.maxGroupsPerTick = 256;
    this.diagnostics = {
      ticks: 0, groupsChecked: 0, groupsSpawned: 0, staleDeadlines: 0,
      heapCompactions: 0, releasedMobiles: 0, proximityWakeups: 0,
    };
    this._removeDestroyHook = world.onMobileDestroyed?.((serial) => this.releaseMobile(serial));
    world._spawner = this;
  }

  _heapBefore(a, b) { return a.due < b.due || (a.due === b.due && a.sequence < b.sequence); }
  _heapPush(row) {
    const heap = this._dueHeap;
    let index = heap.push(row) - 1;
    while (index > 0) {
      const parent = (index - 1) >> 1;
      if (!this._heapBefore(row, heap[parent])) break;
      heap[index] = heap[parent]; index = parent;
    }
    heap[index] = row;
  }
  _heapPop() {
    const heap = this._dueHeap;
    if (!heap.length) return null;
    const root = heap[0];
    const last = heap.pop();
    if (heap.length) {
      let index = 0;
      while (true) {
        const left = index * 2 + 1;
        if (left >= heap.length) break;
        const right = left + 1;
        const child = right < heap.length && this._heapBefore(heap[right], heap[left]) ? right : left;
        if (!this._heapBefore(heap[child], last)) break;
        heap[index] = heap[child]; index = child;
      }
      heap[index] = last;
    }
    return root;
  }
  _enqueue(id, due) {
    const normalized = Number.isFinite(Number(due)) ? Number(due) : Date.now();
    const version = (this._dueVersions.get(id) ?? 0) + 1;
    this._dueVersions.set(id, version);
    this._heapPush({ id, due: normalized, version, sequence: ++this._dueSequence });
  }
  _installDeadline(group, value) {
    let due = Number.isFinite(Number(value)) ? Number(value) : 0;
    Object.defineProperty(group, 'nextSpawnAt', {
      configurable: true,
      enumerable: true,
      get: () => due,
      set: (next) => {
        due = Number.isFinite(Number(next)) ? Number(next) : Date.now();
        if (this.groups.get(group.id) === group) this._enqueue(group.id, due);
      },
    });
    group.nextSpawnAt = due;
  }
  _validDeadline(row) {
    const group = this.groups.get(row?.id);
    return group && this._dueVersions.get(row.id) === row.version
      && group.nextSpawnAt === row.due ? group : null;
  }
  _compactDeadlines() {
    const limit = this.groups.size * 4 + 128;
    if (this._dueHeap.length <= limit) return;
    this._dueHeap.length = 0;
    for (const group of this.groups.values()) {
      const version = this._dueVersions.get(group.id);
      this._heapPush({ id: group.id, due: group.nextSpawnAt, version, sequence: ++this._dueSequence });
    }
    this.diagnostics.heapCompactions++;
  }

  _sectorKey(map, sx, sy) { return `${map | 0}:${sx | 0}:${sy | 0}`; }

  /** Spawn one ungrouped mobile for encounters/camps/admin scripts. */
  spawn(kind, pos) {
    if (!kind || !pos) return null;
    let mob = null;
    try { mob = this.factory(this.world, String(kind), {
      x: pos.x | 0, y: pos.y | 0, z: pos.z | 0, map: pos.map ?? 1,
    }); }
    catch (error) { console.error('[spawner] direct spawn factory threw:', error); }
    if (mob) mob.kind ??= String(kind);
    return mob;
  }

  list() { return [...this.groups.values()]; }

  setDensity(factor) {
    this._densityFactor = Math.max(0.1, Math.min(10, Number(factor) || 1));
    const now = Date.now();
    for (const group of this.groups.values()) {
      if (group.fixedCount) continue;
      const cap = spawnCap(group, this._densityFactor);
      if (group.spawnedSerials.size < cap) group.nextSpawnAt = Math.min(group.nextSpawnAt, now);
    }
    return this._densityFactor;
  }
  _unindexGroup(id) {
    for (const key of this._sectorsByGroup.get(id) ?? []) {
      const set = this._groupsBySector.get(key); set?.delete(id);
      if (set?.size === 0) this._groupsBySector.delete(key);
    }
    this._sectorsByGroup.delete(id); this._globalGroups.delete(id);
  }
  _indexGroup(g) {
    this._unindexGroup(g.id);
    const sx0 = g.rect.x1 >> SPAWN_CELL_BITS, sy0 = g.rect.y1 >> SPAWN_CELL_BITS;
    const sx1 = g.rect.x2 >> SPAWN_CELL_BITS, sy1 = g.rect.y2 >> SPAWN_CELL_BITS;
    const count = (sx1 - sx0 + 1) * (sy1 - sy0 + 1);
    if (count > 4096) { this._globalGroups.add(g.id); return; }
    const keys = [];
    for (let sx = sx0; sx <= sx1; sx++) for (let sy = sy0; sy <= sy1; sy++) {
      const key = this._sectorKey(g.map, sx, sy); const set = this._groupsBySector.get(key) ?? new Set();
      set.add(g.id); this._groupsBySector.set(key, set); keys.push(key);
    }
    this._sectorsByGroup.set(g.id, keys);
  }

  /** @param {SpawnGroup} g */
  add(g) {
    const previous = this.groups.get(g.id);
    const detached = this._detachedRuntime.get(g.id);
    if (previous) {
      for (const serial of previous.spawnedSerials ?? []) {
        if (this._mobileToGroup.get(serial >>> 0) === g.id) this._mobileToGroup.delete(serial >>> 0);
      }
    }
    g.spawnedSerials = g.spawnedSerials ?? previous?.spawnedSerials
      ?? detached?.spawnedSerials ?? this._restoredByGroup.get(g.id) ?? new Set();
    this._restoredByGroup.delete(g.id);
    let nextSpawnAt = g.nextSpawnAt ?? previous?.nextSpawnAt ?? detached?.nextSpawnAt;
    g.recoverUntil = previous?.recoverUntil ?? detached?.recoverUntil ?? 0;
    this._detachedRuntime.delete(g.id);
    // Validate respawn bounds — bug-hunt #9 #1. A swapped `[hi, lo]` would
    // collapse to `lo` and effectively pin respawn to a single value.
    if (Array.isArray(g.respawnMs) && g.respawnMs[1] < g.respawnMs[0]) {
      console.warn(`[spawner] ${g.id}: respawnMs upper < lower; swapping.`);
      g.respawnMs = [g.respawnMs[1], g.respawnMs[0]];
    }
    // Bug-hunt #9 #1: on first add (cold boot or restart) stagger the
    // initial respawn timer so all groups don't fire on the very first
    // tick after boot — that produced a multi-thousand-mob burst when
    // every spawner was "due now". Random delay in [lo, hi] mirrors the
    // normal respawn cadence.
    if (!nextSpawnAt) {
      const lo = g.respawnMs?.[0] ?? 0;
      const hi = g.respawnMs?.[1] ?? lo;
      nextSpawnAt = Date.now() + lo + Math.floor(Math.random() * Math.max(1, hi - lo + 1));
    }
    this.groups.set(g.id, g);
    if (g.foreground && g.proximityRange > 0) this._foreground.add(g.id);
    else this._foreground.delete(g.id);
    this._installDeadline(g, nextSpawnAt);
    for (const serial of g.spawnedSerials) this._mobileToGroup.set(serial >>> 0, g.id);
    this._indexGroup(g);
    this._compactDeadlines();
    return g;
  }

  remove(id, { preserveRuntime = false, despawn = false } = {}) {
    const group = this.groups.get(id) ?? this._detachedRuntime.get(id);
    if (preserveRuntime && group) {
      this._detachedRuntime.set(id, {
        spawnedSerials: group.spawnedSerials,
        nextSpawnAt: group.nextSpawnAt,
        recoveryMs: group.recoveryMs, recoverUntil: group.recoverUntil,
      });
    } else this._detachedRuntime.delete(id);
    this._unindexGroup(id);
    this.groups.delete(id);
    this._foreground.delete(id);
    this._dueVersions.set(id, (this._dueVersions.get(id) ?? 0) + 1);
    if (!preserveRuntime && group) {
      for (const serial of group.spawnedSerials ?? []) {
        this._detachOccupant(id, serial, despawn);
      }
      if (despawn) group.spawnedSerials?.clear?.();
    }
  }

  _detachOccupant(id, serial, despawn) {
    const owner = this._mobileToGroup.get(serial >>> 0);
    if (owner && owner !== id) return false;
    this._mobileToGroup.delete(serial >>> 0);
    const mob = this.world.mobiles.get(serial >>> 0);
    if (!mob || (mob.spawnerId && mob.spawnerId !== id)) return false;
    if (mob.spawnerId === id) delete mob.spawnerId;
    // Ownership may have changed since the last scheduled check.
    if (!despawn || mob.controlMaster || mob.isPlayer || mob.client || !this.world.destroyMobile) return false;
    this.world.destroyMobile(serial);
    return true;
  }

  /** Release a destroyed, tamed or otherwise detached mobile immediately.
   *  This keeps full groups asleep and makes refill event-driven. */
  releaseMobile(mobOrSerial) {
    const serial = (typeof mobOrSerial === 'object' ? mobOrSerial?.serial : mobOrSerial) >>> 0;
    if (!serial) return false;
    const id = this._mobileToGroup.get(serial);
    if (!id) return false;
    this._mobileToGroup.delete(serial);
    const group = this.groups.get(id) ?? this._detachedRuntime.get(id);
    if (!group?.spawnedSerials?.delete(serial)) return false;
    const mob = typeof mobOrSerial === 'object' ? mobOrSerial : this.world.mobiles.get(serial);
    if (mob?.spawnerId === id) delete mob.spawnerId;
    if (group.recoveryMs > 0) {
      group.recoverUntil = Date.now() + group.recoveryMs;
      group.nextSpawnAt = group.recoverUntil;
    } else group.nextSpawnAt = Math.min(group.nextSpawnAt || Date.now(), Date.now());
    this.diagnostics.releasedMobiles++;
    return true;
  }

  *groupsNear(map, x, y, range = 0) {
    const seen = new Set(this._globalGroups);
    const sx0 = (x - range) >> SPAWN_CELL_BITS, sy0 = (y - range) >> SPAWN_CELL_BITS;
    const sx1 = (x + range) >> SPAWN_CELL_BITS, sy1 = (y + range) >> SPAWN_CELL_BITS;
    for (let sx = sx0; sx <= sx1; sx++) for (let sy = sy0; sy <= sy1; sy++) {
      for (const id of this._groupsBySector.get(this._sectorKey(map, sx, sy)) ?? []) seen.add(id);
    }
    for (const id of seen) {
      const group = this.groups.get(id);
      if (!group || group.map !== map) continue;
      const { x1, y1, x2, y2 } = group.rect;
      if (x + range < x1 || x - range > x2 || y + range < y1 || y - range > y2) continue;
      yield group;
    }
  }

  /** Event-driven wake-up when a player enters a new sector. Only groups
   * whose expanded rectangle contains that player are rescheduled; sleeping
   * definitions elsewhere remain untouched. */
  activateNear(center, range = 64, now = Date.now()) {
    if (!center) return 0;
    let activated = 0;
    for (const group of this.groupsNear(center.map, center.x, center.y, range)) {
      if (group.enabled === false || !(group.proximityRange > 0)) continue;
      const proximity = group.proximityRange | 0;
      if (center.x < group.rect.x1 - proximity || center.x > group.rect.x2 + proximity
          || center.y < group.rect.y1 - proximity || center.y > group.rect.y2 + proximity) continue;
      if (group.recoverUntil > now) continue;
      const cap = spawnCap(group, this._densityFactor);
      if (group.spawnedSerials.size >= cap || group.nextSpawnAt <= now) continue;
      group.nextSpawnAt = now;
      activated++;
    }
    this.diagnostics.proximityWakeups += activated;
    return activated;
  }

  validateIndex({ repair = false } = {}) {
    const indexed = new Set(this._globalGroups);
    for (const ids of this._groupsBySector.values()) {
      for (const id of ids) indexed.add(id);
    }
    const missing = [...this.groups.keys()].filter((id) => !indexed.has(id));
    const orphaned = [...indexed].filter((id) => !this.groups.has(id));
    if (repair && (missing.length || orphaned.length)) {
      this._groupsBySector.clear(); this._sectorsByGroup.clear(); this._globalGroups.clear();
      for (const group of this.groups.values()) this._indexGroup(group);
    }
    return { ok: missing.length === 0 && orphaned.length === 0, missing, orphaned, repaired: !!(repair && (missing.length || orphaned.length)) };
  }

  /**
   * Force-despawn every group entry. Used by `[wipeworld` and
   * `[resetspawn`. Bug-hunt 2026-05-12 A5: the previous body only
   * cleared the tracking Set — mobs remained in `world.mobiles` as
   * zombies (spawner forgot them but they kept eating ticks and
   * counting toward `world.mobiles.size`). Caller-side `[wipeworld`
   * compensated by walking `world.mobiles` manually, but any other
   * caller (test fixtures, `/api/world/cmd resetspawn`) would leave
   * orphans behind. Now we destroy each tracked mob via the same
   * path `[del` uses so the world stays consistent.
   */
  clearAll() {
    this.despawnWhere(() => true);
    this._mobileToGroup.clear();
  }

  /** Despawn occupants of matching groups while retaining definitions. */
  despawnWhere(predicate = () => true) {
    let groupsMatched = 0; let mobilesRemoved = 0;
    for (const group of this.groups.values()) {
      if (!predicate(group)) continue;
      groupsMatched++;
      for (const serial of [...(group.spawnedSerials ?? [])]) {
        if (this._detachOccupant(group.id, serial, true)) mobilesRemoved++;
      }
      group.spawnedSerials?.clear?.();
      group.nextSpawnAt = 0;
    }
    return { groupsMatched, mobilesRemoved };
  }

  /**
   * Forget all live spawn instances but retain the group definitions.
   *
   * This is the reset `[wipeworld` needs: the explicit world-population
   * gate keeps the groups dormant, while a later `[createworld` can resume
   * the complete script-owned catalogue without restarting the server.
   * Deleting the definitions here used to permanently lose non-XML groups
   * (fauna, dungeon and default wilderness spawns) for the current process.
   *
   * @param {{now?:number}} options
   * @returns {{groupsReset:number, trackedMobilesForgotten:number}}
   */
  resetRuntime({ now = Date.now() } = {}) {
    let trackedMobilesForgotten = 0;
    this._mobileToGroup.clear();
    this._restoredByGroup.clear();
    this._detachedRuntime.clear();
    for (const group of this.groups.values()) {
      trackedMobilesForgotten += group.spawnedSerials?.size ?? 0;
      group.spawnedSerials ??= new Set();
      group.spawnedSerials.clear();
      const lo = Math.max(0, Number(group.respawnMs?.[0]) || 0);
      const hi = Math.max(lo, Number(group.respawnMs?.[1]) || lo);
      group.nextSpawnAt = now + lo
        + Math.floor(Math.random() * Math.max(1, hi - lo + 1));
    }
    // Older WipeWorld builds cleared `groups` without clearing these maps.
    // Rebuild when necessary so the surviving definitions are authoritative.
    this.validateIndex({ repair: true });
    return { groupsReset: this.groups.size, trackedMobilesForgotten };
  }

  /**
   * Remove every runtime spawn definition and all of its secondary index
   * entries.  Calling `groups.clear()` directly only empties the canonical
   * Map; `_groupsBySector`, `_sectorsByGroup` and `_globalGroups` would keep
   * stale ids and make a later CreateWorld operate on a half-reset registry.
   *
   * @param {{despawn?: boolean}} options
   * @returns {{groupsRemoved:number, trackedMobilesRemoved:number}}
   */
  reset({ despawn = true } = {}) {
    const groupsRemoved = this.groups.size;
    let trackedMobilesRemoved = 0;
    if (despawn) {
      for (const group of this.groups.values()) {
        trackedMobilesRemoved += group.spawnedSerials?.size ?? 0;
      }
      this.clearAll();
    }
    this.groups.clear();
    this._foreground.clear();
    this._groupsBySector.clear();
    this._sectorsByGroup.clear();
    this._globalGroups.clear();
    this._detachedRuntime.clear();
    this._restoredByGroup.clear();
    this._dueHeap.length = 0;
    this._dueVersions.clear();
    this._mobileToGroup.clear();
    return { groupsRemoved, trackedMobilesRemoved };
  }

  _pruneOccupants(g) {
    for (const serial of g.spawnedSerials) {
      const m = this.world.mobiles.get(serial);
      if (!m || m.controlMaster || m.isPlayer || (g.map != null && m.map !== g.map)) {
        if (m?.spawnerId === g.id) delete m.spawnerId;
        g.spawnedSerials.delete(serial);
        this._mobileToGroup.delete(serial >>> 0);
      }
    }
  }

  // ServUO XmlSpawner.SpawnObject.MaxCount limits each type independently.
  // Restored mobiles keep their raw XML entry even when two types share a
  // service (Banker and Minter), or the same type has several directives.
  _availableKinds(g) {
    if (!g.entryLimits || !g.spawnedSerials.size) return g.kinds;
    const remaining = new Map(g.entryLimits);
    for (const serial of g.spawnedSerials) {
      const raw = this.world.mobiles.get(serial)?._xmlSpawnerEntry;
      if (remaining.has(raw)) remaining.set(raw, remaining.get(raw) - 1);
    }
    return g.kinds.filter(entry => remaining.get(entry.raw) > 0);
  }

  _spawnOne(g, now) {
    let entry = this._pickKindEntry(this._availableKinds(g));
    if (!entry) return false;
    const plan = !g.civic && this.world._livingWorld?.wilds && frontierSpawn(this.world, g, entry, now);
    if (plan && plan.kind !== entry.kind) entry = { kind: plan.kind };
    const kind = entry?.kind;
    if (!kind) return false;
    const pos = g.civic
      ? this._pickCivicPosition(g, entry.z)
      : (plan?.rect && this._pickPos(plan.rect, g.map, entry.z, true))
        || this._pickPos(g.rect, g.map, entry.z, g.walkable);
    if (!pos) return false;
    if (entry.displayName) pos.name = entry.displayName;
    if (entry.spawnAs) pos.spawnAs = entry.spawnAs;
    let mob;
    try { mob = this.factory(this.world, kind, pos); }
    catch (e) { console.error('[spawner] factory threw:', e); return false; }
    if (!mob) return false;
    // Stamp anchor + team so wander AI / aggro can use them.
    mob.kind ??= kind;
    mob.spawnerId = g.id;
    mob.homeX = pos.x;
    mob.homeY = pos.y;
    mob.homeZ = pos.z;
    mob.homeRange = g.roaming === 'stationary' ? 0 : g.roaming === 'free' ? 0 : (g.homeRange ?? 10);
    mob.roaming = g.roaming ?? 'home';
    if (typeof g.team === 'number') mob.team = g.team;
    mob._xmlSpawnerEntry = entry.raw ?? entry.kind;
    g.spawnedSerials.add(mob.serial);
    this._mobileToGroup.set(mob.serial >>> 0, g.id);
    plan?.commit?.();
    try { applySpawnDirectives(mob, { world: this.world, group: g, entry }); }
    catch (e) { console.error(`[spawner ${g.id}] xml directives threw:`, e); }
    try { g.onSpawn?.(this.world, mob, g); }
    catch (e) { console.error(`[spawner ${g.id}] onSpawn threw:`, e); }
    this.diagnostics.groupsSpawned++;
    return true;
  }

  // Explicit population must not compete with the normal, adaptive tick
  // budget or consume deadlines from unrelated groups. Spawn through the
  // same ownership, placement and directive path used for timed respawns.
  primeWhere(predicate, { now = Date.now(), onMiss } = {}) {
    let spawned = 0;
    for (const g of this.groups.values()) {
      if (!predicate(g) || g.enabled === false || g.recoverUntil > now
          || !this._scheduleActive(g, now) || !this._regionConditionsMet(g)
          || (g.proximityRange > 0 && !this._playerNear(g))) continue;
      this._pruneOccupants(g);
      const vacancies = spawnCap(g, this._densityFactor) - g.spawnedSerials.size;
      for (let i = 0; i < vacancies; i++) {
        if (!this._spawnOne(g, now)) {
          onMiss?.(g, vacancies - i);
          break;
        }
        spawned++;
      }
    }
    return spawned;
  }

  tick(now = Date.now()) {
    const tickStarted = performance.now();
    // Don't tick spawner until `[createworld` has finished. Bug-hunt #3
    // drobiazgi: without this gate, a respawn fires DURING the bulk
    // initial-spawn pass and produces phantom mobs that are tracked
    // by spawner but missing from the just-finalised state.
    if (this.world._createWorldDone === false) return;
    const adaptiveBudget = runtimeGovernor.budgets.spawners;
    const budget = Math.max(1, Math.min(this.maxGroupsPerTick | 0, adaptiveBudget.current | 0));
    let checked = 0;
    // A few unit/integration consumers still attach `mobile.client` directly
    // instead of calling World.markMobileOnline(). Keep their historical
    // immediate re-check semantics without penalising the real server, whose
    // authoritative online index wakes nearby groups on sector/login events.
    const deferred = [];
    // A mature world can have thousands of idle XML checks ahead of a
    // hunt with a player waiting. Reserve at most a quarter of this tick
    // for occupied, explicitly marked grounds. Use the same versioned
    // deadlines, caps, cooldowns and factory as the ordinary queue.
    const priority = [];
    if (budget >= 4 && this._dueHeap.length > budget && this._dueHeap[0].due <= now) {
      for (const id of this._foreground) {
        const g = this.groups.get(id);
        if (!g || g.enabled === false || g.nextSpawnAt > now || g.recoverUntil > now ||
            !(g.respawnMs[0] > 0) || g.spawnedSerials.size >= spawnCap(g, this._densityFactor) ||
            !this._playerNear(g)) continue;
        priority.push({ id, due: g.nextSpawnAt, version: this._dueVersions.get(id) });
      }
      priority.sort((a, b) => a.due - b.due);
    }
    const reserved = Math.min(priority.length, Math.floor(budget / 4));
    let index = 0;
    while (checked < budget && (index < reserved || this._dueHeap.length)) {
      if (index >= reserved && this._dueHeap[0].due > now) break;
      const deadline = index < reserved ? priority[index++] : this._heapPop();
      const g = this._validDeadline(deadline);
      if (!g) { this.diagnostics.staleDeadlines++; continue; }
      checked++;
      // Conditions are polled only as a safety net. Player sector crossings
      // call `activateNear`, so proximity-gated groups wake immediately while
      // disabled/calendar groups do not churn at the top of the due heap.
      if (g.enabled === false || !this._scheduleActive(g, now) || !this._regionConditionsMet(g)) {
        if (this.world._onlineMobilesAuthoritative) {
          g.nextSpawnAt = now + (g.enabled === false || !this._scheduleActive(g, now) ? 60_000 : 10_000);
        } else {
          deferred.push(deadline);
        }
        continue;
      }
      this._pruneOccupants(g);
      if (g.recoverUntil > now) {
        g.nextSpawnAt = g.recoverUntil;
        continue;
      }
      const effectiveMax = spawnCap(g, this._densityFactor);
      if (g.spawnedSerials.size >= effectiveMax) {
        g.nextSpawnAt = now + 60_000;
        continue;
      }
      // Proximity gate: don't waste mobs / wake CPU when no player is
      // around. ServUO-style; defaults to "always on" when unset.
      if (g.proximityRange && g.proximityRange > 0) {
        if (!this._playerNear(g)) {
          // Re-check soon, but no faster than the lower respawn bound.
          g.nextSpawnAt = now + Math.max(1, g.respawnMs[0]);
          continue;
        }
      }
      const [lo, hi] = g.respawnMs;
      const delay = lo + Math.floor(Math.random() * Math.max(1, hi - lo + 1));
      // A zero-delay definition is eligible on every tick, once per tick.
      // Requeue it after this pass to avoid burning the entire budget when
      // its factory cannot spawn or the target tile is blocked.
      if (delay <= 0) deferred.push(deadline);
      else g.nextSpawnAt = now + delay;
      this._spawnOne(g, now);
    }
    for (const deadline of deferred) {
      const group = this._validDeadline(deadline);
      if (group) group.nextSpawnAt = now;
    }
    this._compactDeadlines();
    const tickMs = performance.now() - tickStarted;
    this.diagnostics.ticks++;
    this.diagnostics.groupsChecked += checked;
    adaptiveBudget.observe(tickMs);
    if (checked >= budget && this._dueHeap[0]?.due <= now) adaptiveBudget.noteSkipped(1);
    runtimeGovernor.watchdog.record('spawner', tickMs);
  }

  runtimeSnapshot() {
    return {
      ...this.diagnostics,
      groups: this.groups.size,
      densityFactor: this._densityFactor,
      trackedMobiles: this._mobileToGroup.size,
      scheduledDeadlines: this._dueHeap.length,
    };
  }

  dispose() {
    this._removeDestroyHook?.();
    this._removeDestroyHook = null;
    if (this.world?._spawner === this) this.world._spawner = null;
  }

  _pickCivicPosition({ rect, map, centreZ }, z) {
    const { x1, y1, x2, y2 } = rect;
    const pick = floor => {
      if (x1 !== x2 || y1 !== y2) {
        const pos = this._pickPos(rect, map, floor, true);
        if (pos) return pos;
      }
      return this.findCivicPosition({ x: (x1 + x2) >> 1, y: (y1 + y2) >> 1, map, z: floor });
    };
    // ServUO CentreZ keeps bank staff on the bank floor even when an
    // upper floor is walkable above a blocked tile. Only an explicit /Z/
    // directive is mandatory: some outdoor areas span a steep slope.
    const pos = pick(z ?? centreZ);
    return !pos && z == null && centreZ != null ? pick(null) : pos;
  }

  // Many ServUO shops have a one-tile anchor but several different NPCs.
  // Prefer the anchor, then the closest vacant floor with a way in and out.
  // Explicit XML floor hints must stay on the requested storey.
  findCivicPosition({ map, x, y, z }, ignoreSerial = 0) {
    const mapped = !!landProvider.landAt(map, x, y);
    for (let radius = 0; radius <= 5; radius++) {
      for (let dx = -radius; dx <= radius; dx++) {
        for (let dy = -radius; dy <= radius; dy++) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) !== radius) continue;
          const nx = x + dx, ny = y + dy;
          if (nx < 0 || ny < 0) continue;
          const nz = mapped ? accessibleZ(this.world, map, nx, ny, z, ignoreSerial) : z ?? 0;
          if (nz == null || this.world.canSpawnMobile?.(nx, ny, nz, map) === false) continue;
          return { x: nx, y: ny, z: nz, map };
        }
      }
    }
    return null;
  }

  _pickPos(rect, map, fixedZ = null, walkable = false) {
    // Audit #40 P3 #18 — ServUO `Spawner.cs:574 GetSpawnPosition` retries
    // up to 10 times when the random tile fails `CanSpawnMobile`. Was:
    // we picked any (x,y), resolved standing Z, and dropped the mob
    // even when an impassable wall / closed door / static blocker sat
    // on that tile → mobs spawned on top of walls / inside crates.
    for (let attempt = 0; attempt < 10; attempt++) {
      const x = rect.x1 + Math.floor(Math.random() * (rect.x2 - rect.x1 + 1));
      const y = rect.y1 + Math.floor(Math.random() * (rect.y2 - rect.y1 + 1));
      let z = fixedZ | 0;
      if (walkable) {
        z = accessibleZ(this.world, map, x, y, fixedZ);
        if (z == null) continue;
      } else if (fixedZ == null) {
        try {
          const standZ = resolveStandingZ(map | 0, x, y, 0);
          if (Number.isFinite(standZ)) z = standZ;
        } catch { /* fall back to z=0 */ }
      }
      if (!this.world.canSpawnMobile || this.world.canSpawnMobile(x, y, z, map)) return { x, y, z, map };
    }
    return null;     // 10 misses — skip this tick
  }

  /**
   * Accept either `['kindA', 'kindB']` (uniform) or `[['kindA', 4], ['kindB', 1]]`
   * (weighted). Returns the chosen kind name.
   */
  _pickKind(kinds) {
    return this._pickKindEntry(kinds)?.kind ?? null;
  }

  _pickKindEntry(kinds) {
    if (!kinds || kinds.length === 0) return null;
    // Weighted form: every entry is [name, weight].
    if (Array.isArray(kinds[0])) {
      let total = 0;
      for (const [, w] of kinds) total += Math.max(0, w | 0);
      if (total <= 0) return this._normaliseKindEntry(kinds[0]);
      let roll = Math.random() * total;
      for (const entry of kinds) {
        const [, w] = entry;
        roll -= Math.max(0, w | 0);
        if (roll <= 0) return this._normaliseKindEntry(entry);
      }
      return this._normaliseKindEntry(kinds[kinds.length - 1]);
    }
    const objWeighted = kinds.every((entry) => entry && typeof entry === 'object' && !Array.isArray(entry));
    if (objWeighted) {
      let total = 0;
      for (const entry of kinds) total += Math.max(0, entry.weight ?? entry.max ?? 1);
      let roll = Math.random() * Math.max(1, total);
      for (const entry of kinds) {
        roll -= Math.max(0, entry.weight ?? entry.max ?? 1);
        if (roll <= 0) return this._normaliseKindEntry(entry);
      }
      return this._normaliseKindEntry(kinds[kinds.length - 1]);
    }
    return this._normaliseKindEntry(kinds[Math.floor(Math.random() * kinds.length)]);
  }

  _normaliseKindEntry(entry) {
    if (!entry) return null;
    if (typeof entry === 'string') return { kind: entry, weight: 1 };
    if (Array.isArray(entry)) {
      const [kind, weight = 1, meta = null] = entry;
      if (meta && typeof meta === 'object') return { kind, weight, ...meta };
      return { kind, weight };
    }
    return { ...entry, kind: entry.kind ?? entry.name };
  }

  /**
   * Match activateNear's expanded rectangle, including its corners. Large
   * dungeons can extend well beyond the proximity radius of their centre.
   *
   * Prefers the sector index when available: walking only the buckets
   * that overlap the range drops the inner loop from ~11.7k mobs to
   * the handful in the proximity neighbourhood. Falls back to a full
   * walk when the sector index is missing (e.g. unit tests that build
   * `world` directly without sectors wired).
   */
  _playerNear(g) {
    const cx = (g.rect.x1 + g.rect.x2) >> 1;
    const cy = (g.rect.y1 + g.rect.y2) >> 1;
    const pad = g.proximityRange | 0;
    const r = Math.max(g.rect.x2 - cx, g.rect.y2 - cy) + pad;
    const rect = {
      x1: g.rect.x1 - pad, x2: g.rect.x2 + pad,
      y1: g.rect.y1 - pad, y2: g.rect.y2 + pad,
    };
    const sectors = this.world.sectors;
    if (this.world._onlineMobilesAuthoritative && sectors?.onlineCountNear) {
      return sectors.onlineCountNear(this.world, g.map, cx, cy, r, rect) > 0;
    }
    const serials = sectors?.mobileSerialsNear
      ? sectors.mobileSerialsNear(g.map, cx, cy, r)
      : this.world.mobiles.keys();
    for (const serial of serials) {
      const m = this.world.mobiles.get(serial);
      if (!m?.client || m.map !== g.map) continue;
      if (m.x < rect.x1 || m.x > rect.x2 || m.y < rect.y1 || m.y > rect.y2) continue;
      return true;
    }
    return false;
  }

  _scheduleActive(g, now) {
    const schedule = g.schedule;
    if (!schedule || typeof schedule !== 'object') return true;
    const date = new Date(now);
    if (Array.isArray(schedule.days) && schedule.days.length && !schedule.days.includes(date.getUTCDay())) return false;
    const hour = date.getUTCHours();
    const start = Math.max(0, Math.min(23, Number(schedule.startHour) || 0));
    const end = Math.max(0, Math.min(24, Number(schedule.endHour) || 24));
    if (start === end) return true;
    return start < end ? hour >= start && hour < end : hour >= start || hour < end;
  }

  _regionConditionsMet(g) {
    const conditions = g.regionConditions;
    if (!conditions || typeof conditions !== 'object') return true;
    let players = 0;
    const cx = (g.rect.x1 + g.rect.x2) >> 1, cy = (g.rect.y1 + g.rect.y2) >> 1;
    const range = Math.max(g.rect.x2 - cx, g.rect.y2 - cy);
    if (this.world._onlineMobilesAuthoritative && this.world.sectors?.onlineCountNear) {
      const players = this.world.sectors.onlineCountNear(this.world, g.map, cx, cy, range, g.rect);
      const min = Math.max(0, Number(conditions.minPlayers) || 0);
      const max = Math.max(min, Number.isFinite(Number(conditions.maxPlayers)) ? Number(conditions.maxPlayers) : Number.POSITIVE_INFINITY);
      return players >= min && players <= max;
    }
    const serials = this.world.sectors?.mobileSerialsNear
      ? this.world.sectors.mobileSerialsNear(g.map, cx, cy, range)
      : this.world.mobiles.keys();
    for (const serial of serials) {
      const mobile = this.world.mobiles.get(serial);
      if (!mobile?.client || mobile.map !== g.map) continue;
      if (mobile.x < g.rect.x1 || mobile.x > g.rect.x2 || mobile.y < g.rect.y1 || mobile.y > g.rect.y2) continue;
      players++;
    }
    const min = Math.max(0, Number(conditions.minPlayers) || 0);
    const max = Math.max(min, Number.isFinite(Number(conditions.maxPlayers)) ? Number(conditions.maxPlayers) : Number.POSITIVE_INFINITY);
    return players >= min && players <= max;
  }
}
