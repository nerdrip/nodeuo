// NPC AI scheduler.
//
// ServUO drives AI via `Server/Mobiles/BaseAI.cs` ticking per-mobile under a
// heartbeat timer. We run a single interval at 500 ms and walk all *owned*
// mobiles (i.e. those without a `client`) through their registered behavior.
//
// A behavior is a plain object `{ name, tick(ctx, mob) }`. Scripts register
// behaviors and call `attach(mob, behaviorName, state?)`; `detach(mob)` removes
// them. Behaviors can mutate `mob.x/y/direction` and broadcast through
// `ctx.broadcastMove(mob)` / `ctx.broadcastSpeech(mob, text)`.

import { inWorldLayer, nearbyClients, visitMovementViewers } from './visibility.js';
import { initialState, canTarget, canSee, bardOverride, reportFocus } from './ai-perception.js';
import { resolveStep } from './movement.js';
import { PathfindingGovernor, findPath } from './pathfind.js';
import { playerBand, playerCells, PlayerLists } from './ai-proximity.js';
import { AIReady } from './ai-ready.js';
import { dispatchTileWalkEvents } from './item-scripts.js';
import { runtimeGovernor } from '../systems/runtime-governor.js';
import { simulationReplay } from '../systems/simulation-replay.js';

/**
 * @typedef {Object} AIContext
 * @property {import('./world.js').World} world
 * @property {number} now        ms from performance.now() at tick start
 * @property {(mob: import('./world.js').Mobile) => void} broadcastMove
 * @property {(mob: import('./world.js').Mobile, text: string, hue?: number) => void} broadcastSpeech
 */

/**
 * @typedef {Object} Behavior
 * @property {string} name
 * @property {(ctx: AIContext, mob: import('./world.js').Mobile, state: any) => void} tick
 * @property {() => any} [initState]
 */

const DIRECTION_DELTAS = [
  [ 0, -1], [ 1, -1], [ 1, 0], [ 1, 1],
  [ 0,  1], [-1,  1], [-1, 0], [-1, -1],
];

// Audit bridge for ServUO `BaseAI.AITimer`: this scheduler is the single
// Node timer that drives all AI bindings.
export const ServUOBaseAIClasses = Object.freeze(['BaseAI', 'AITimer']);

function needsAttention(binding, mob, now) {
  return mob._aiForceActive || binding.behavior === 'pet' || binding.behavior === 'summoned'
    || (mob.combatant | 0) !== 0 || (binding.state?.targetSerial | 0) !== 0
    || (mob._fleeingUntil ?? 0) > now;
}

// Run a short contiguous scan outside the dispatch loop. Scripts retain
// live state objects and can assign combat targets without calling wake().
// Always resolve the current actor, even across a same-serial world reload.
function sleepingRun(slots, first, count, mobiles, now, pulse) {
  const end = Math.min(slots.length, first + count);
  let i = first;
  for (; i < end; i++) {
    const entry = slots[i];
    if (!entry || entry.pulse === pulse) break;
    const binding = entry.binding;
    if (binding.lod !== 'hibernating' || !(binding.nextEligibleAt > now)) break;
    const mob = mobiles.get(entry.serial);
    if (!mob || mob.mounted || !(mob._aiActiveUntil > now) || mob._provokedUntil > now
      || mob._peacefulUntil > now || needsAttention(binding, mob, now)) break;
  }
  return i - first;
}

export class AIScheduler {
  /**
   * @param {import('./world.js').World} world
   * @param {Object} deps
   * @param {(mob: import('./world.js').Mobile) => Uint8Array} deps.mobileMovingPacket   build 0x77 for mob
   * @param {(mob: object) => (viewer: object) => { moving: Uint8Array, incoming: () => Uint8Array }} [deps.movementPackets]
   * @param {(serial: number) => Uint8Array} [deps.removeEntityPacket]
   * @param {(sender: import('./world.js').Mobile, text: string, hue: number) => Uint8Array} deps.unicodeSpeechPacket
   */
  constructor(world, deps) {
    this.world = world;
    this.deps = deps;
    /** @type {Map<string, Behavior>} */
    this.behaviors = new Map();
    /** @type {Map<number, {behavior: string, state: any}>} */
    this.bindings = new Map();
    // Stable, tombstoned iteration order. Building `[...bindings]` every
    // 500 ms allocated an array proportional to the entire persisted NPC
    // population even when almost every creature was asleep.
    this._bindingOrder = [];
    this._bindingSlots = new Map();
    this._bindingHoles = 0;
    this._ready = new AIReady();
    this._deferredSweeps = 0;
    /** @type {Map<number, {x:number,y:number,z:number,map:number}>} */
    this._lastBroadcastPositions = new Map();
    /** Lightweight per-mobile diagnostics; bounded to one snapshot per binding. */
    this.diagnostics = new Map();
    /** Aggregated behavior timings and circuit-breaker state. */
    this.behaviorDiagnostics = new Map();
    this._groupBlackboards = new Map();
    // Candidate lists are shared by NPCs in the same coarse cell for one AI
    // pulse. Packs no longer repeat the same sector traversal merely to pick
    // their nearest online target; per-NPC hostility filters still run.
    this._perceptionCache = new Map();
    this._playerLists = new PlayerLists();
    this._proximity = null;
    /** @type {NodeJS.Timeout | null} */
    this._timer = null;
    this.tickIntervalMs = 500;
    this.tickBudgetMs = Math.max(2, Number(deps?.tickBudgetMs) || 12);
    this.maxTicksPerPulse = Math.max(1, Number(deps?.maxTicksPerPulse) || 500);
    this.scheduler = deps?.scheduler ?? null;
    this.pathfinding = new PathfindingGovernor(world, deps?.pathfinding);
    this._tickCursor = 0;
    this._pulseTimes = new Float64Array(256);
    this._worstOverrun = null;
    this.schedulerDiagnostics = {
      pulses: 0, budgetYields: 0, maxPulseMs: 0, lastPulseMs: 0,
      checked: 0, ticked: 0, hibernating: 0, circuitSkips: 0,
      wakeups: 0, orderCompactions: 0, sleepSkips: 0,
      priorityVisits: 0, deferredSweeps: 0,
      perceptionHits: 0, perceptionMisses: 0, acquisitions: 0, noticeErrors: 0, peacefulSkips: 0,
    };
    // Production shards can hold 10k+ persisted NPC bindings. There is no
    // useful simulation work while nobody is online, and walking every
    // binding would otherwise compete with startup/script loading. Tests keep
    // the historical tick-without-players behaviour unless explicitly opted
    // into this production policy.
    this.pauseWhenNoPlayers = deps?.pauseWhenNoPlayers === true;
  }

  registerBehavior(b, source = null) {
    if (!b || typeof b.name !== 'string' || typeof b.tick !== 'function') {
      throw new Error('behavior must have name + tick()');
    }
    this.behaviors.set(b.name, b);
    this.behaviorSources ??= new Map();
    if(source)this.behaviorSources.set(b.name,source);
    else this.behaviorSources.delete(b.name);
    if (!this.behaviorDiagnostics.has(b.name)) {
      this.behaviorDiagnostics.set(b.name, {
        name: b.name, calls: 0, errors: 0, consecutiveErrors: 0,
        totalMs: 0, maxMs: 0, disabledUntil: 0,
      });
    }
  }

  unregisterBehavior(name, { detach = true } = {}) {
    this.behaviors.delete(name);
    this.behaviorSources?.delete(name);
    // Normal removals detach bindings. Script Studio hot reloads can preserve
    // them for the few milliseconds between dispose and replacement; the
    // pulse loop already skips bindings whose behavior is temporarily absent.
    if (detach) {
      for (const [serial, binding] of this.bindings) {
        if (binding.behavior === name) {
          this._removeBinding(serial);
        }
      }
    }
    this.behaviorDiagnostics.delete(name);
  }

  attach(mob, behaviorName, state) {
    if (!this.behaviors.has(behaviorName)) {
      throw new Error(`unknown behavior: ${behaviorName}`);
    }
    const b = this.behaviors.get(behaviorName);
    const serial = mob.serial >>> 0;
    const binding = {
      behavior: behaviorName,
      state: initialState(b, state),
      nextEligibleAt: 0,
      sleepDepth: 0,
      lod: 'active',
    };
    const slot = this._bindingSlots.get(serial) ?? this._bindingOrder.length;
    const previous = this._bindingOrder[slot];
    this._bindingSlots.set(serial, slot);
    const entry = previous ?? { serial, binding, pulse: -1, queue: null, prev: null, next: null };
    entry.binding = binding;
    this._bindingOrder[slot] = entry;
    // Keep an existing binding's place on hot reload. The first regular
    // visit will classify the replacement using its new script state.
    if (!previous && needsAttention(binding, mob, Date.now())) this._ready.schedule(entry, true);
    this.bindings.set(serial, binding);
  }

  detach(mob) {
    this._removeBinding(mob?.serial);
  }

  _removeBinding(serialLike) {
    const serial = Number(serialLike) >>> 0;
    if (!this.bindings.delete(serial)) return false;
    const slot = this._bindingSlots.get(serial);
    if (slot !== undefined) {
      this._ready.remove(this._bindingOrder[slot]);
      this._bindingOrder[slot] = 0;
      this._bindingSlots.delete(serial);
      this._bindingHoles++;
    }
    this._lastBroadcastPositions.delete(serial);
    this.diagnostics.delete(serial);
    return true;
  }

  _compactBindingOrder() {
    if (this._bindingHoles < 64 || this._bindingHoles * 4 < this._bindingOrder.length) return;
    let write = 0;
    for (let read = 0; read < this._bindingOrder.length; read++) {
      const entry = this._bindingOrder[read];
      if (!entry) continue;
      this._bindingOrder[write] = entry;
      this._bindingSlots.set(entry.serial, write++);
    }
    this._bindingOrder.length = write;
    this._bindingHoles = 0;
    this._tickCursor = write ? this._tickCursor % write : 0;
    this.schedulerDiagnostics.orderCompactions++;
  }

  /** Wake one AI immediately, optionally directing it at the source that
   * caused the event (damage, pet command, player entering its sector). */
  wake(mobOrSerial, source = null, lingerMs = 5_000) {
    const serial = typeof mobOrSerial === 'number' ? mobOrSerial >>> 0 : mobOrSerial?.serial >>> 0;
    const binding = this.bindings.get(serial);
    const mob = this.world.mobiles.get(serial);
    if (!binding || !mob) return false;
    binding.nextEligibleAt = 0;
    binding.sleepDepth = 0;
    binding.lod = 'active';
    this._ready.schedule(this._bindingOrder[this._bindingSlots.get(serial)], true);
    mob._aiActiveUntil = Math.max(mob._aiActiveUntil ?? 0, Date.now() + Math.max(500, lingerMs | 0));
    const sourceSerial = typeof source === 'number' ? source >>> 0 : source?.serial >>> 0;
    if (sourceSerial && canTarget(mob,this.world.mobiles.get(sourceSerial)) && binding.state && typeof binding.state === 'object') {
      const current = this.world.mobiles.get(binding.state.targetSerial >>> 0);
      if (!canTarget(mob,current)) binding.state.targetSerial = sourceSerial;
      this.publishGroupTarget(mob, source, lingerMs);
    }
    this.schedulerDiagnostics.wakeups++;
    return true;
  }

  canTarget(mob, other) { return canTarget(mob, other); }

  canSee(mob, other) { return canSee(mob, other); }

  _groupKey(mob) {
    const group = mob?.aiGroup || mob?.packId || mob?.team || mob?.kind;
    return group == null ? '' : `${mob.map | 0}:${(mob.x | 0) >> 5}:${(mob.y | 0) >> 5}:${group}`;
  }

  publishGroupTarget(mob, target, ttlMs = 5_000) {
    const keyValue = this._groupKey(mob);
    const serial = typeof target === 'number' ? target >>> 0 : target?.serial >>> 0;
    if (!keyValue || !serial) return false;
    simulationReplay.decision('ai', mob?.serial, 'group-target', { targetSerial: serial, ttlMs });
    this._groupBlackboards.set(keyValue, {
      targetSerial: serial, sourceSerial: mob.serial >>> 0,
      expiresAt: Date.now() + Math.max(500, Math.min(30_000, ttlMs | 0)),
    });
    while (this._groupBlackboards.size > 4096) this._groupBlackboards.delete(this._groupBlackboards.keys().next().value);
    return true;
  }

  groupTarget(mob, now = Date.now()) {
    const keyValue = this._groupKey(mob);
    const row = keyValue && this._groupBlackboards.get(keyValue);
    if (!row) return null;
    const target = this.world.mobiles.get(row.targetSerial);
    if (row.expiresAt < now || !target || target.ghost || (target.hp ?? 0) <= 0 || target.map !== mob.map) {
      this._groupBlackboards.delete(keyValue); return null;
    }
    // An ally reports a sighting, not permission to track an invisible or
    // distant player, or one in a different instance of this map.
    if (!canTarget(mob, target, now) || Math.max(Math.abs(mob.x-target.x), Math.abs(mob.y-target.y)) > 18
      || !canSee(mob,target)) return null;
    return target;
  }

  nearestOnline(mob, range = 18, predicate = null, hostileToFaction = null) {
    if (!mob) return null;
    const radius = Math.max(1, Math.min(64, Number(range) | 0));
    const cellSize = Math.max(8, radius);
    const map = mob.map | 0;
    const cellX = Math.floor((mob.x | 0) / cellSize);
    const cellY = Math.floor((mob.y | 0) / cellSize);
    // Fit normal queries into a 30-bit integer (4/10/10/6). Avoid
    // allocating a string on every hit without wrapping custom facets.
    const cacheKey = (map >>> 0) < 16 && (cellX >>> 0) < 1024 && (cellY >>> 0) < 1024
      ? (map << 26) | (cellX << 16) | (cellY << 6) | (radius - 1)
      : `${map}:${cellX}:${cellY}:${radius}`;
    let candidates = this._perceptionCache.get(cacheKey);
    if (!candidates) {
      candidates = this._playerLists.free.pop() ?? [];
      let n = 0;
      const sectors = this.world.sectors;
      if (sectors?.mobileSerialsNear) {
        const centerX = cellX * cellSize + (cellSize >> 1);
        const centerY = cellY * cellSize + (cellSize >> 1);
        const queryRadius = radius + cellSize;
        // This is a synchronous snapshot. Iterating live sector generators
        // would allocate a result for each sector and each player.
        const serials = this.world._onlineMobilesAuthoritative && sectors.onlineMobileSerialsNear
          ? this._playerLists.nearby(sectors, cacheKey, mob.map, centerX, centerY, queryRadius)
          : sectors.mobileSerialsNear(mob.map, centerX, centerY, queryRadius);
        for (const serial of serials) {
          const candidate = this.world.mobiles.get(serial);
          if (candidate?.client && candidate.map === mob.map && !candidate.ghost && (candidate.hp ?? 0) > 0) {
            candidates[n++] = candidate;
          }
        }
      } else {
        for (const candidate of this.world.mobiles.values()) {
          if (candidate?.client && candidate.map === mob.map && !candidate.ghost && (candidate.hp ?? 0) > 0) {
            candidates[n++] = candidate;
          }
        }
      }
      candidates.length = n;
      this._perceptionCache.set(cacheKey, candidates);
      this.schedulerDiagnostics.perceptionMisses++;
    } else this.schedulerDiagnostics.perceptionHits++;
    let best = null;
    let bestDistance = radius + 1;
    const now = Date.now();
    for (let i = 0; i < candidates.length; i++) {
      const candidate = candidates[i];
      if (hostileToFaction && (!candidate.faction || candidate.faction === hostileToFaction)) continue;
      const distance = Math.max(Math.abs(candidate.x - mob.x), Math.abs(candidate.y - mob.y));
      if (distance >= bestDistance || !candidate.client || this.world.mobiles.get(candidate.serial) !== candidate
        || !canTarget(mob, candidate, now)
        || (predicate && !predicate(candidate))) continue;
      best = candidate;
      bestDistance = distance;
      if (!distance) break;
    }
    return best ? { target: best, dist: bestDistance } : null;
  }

  /** Spatial wake-up used when an online player moves/teleports. */
  wakeNear(center, range = 48) {
    if (!center || !this.world.sectors?.mobileSerialsNear) return 0;
    // A script can teleport a player while other creatures are still due.
    this._proximity = null;
    this._perceptionCache.clear();
    let count = 0;
    for (const serial of this.world.sectors.mobileSerialsNear(center.map, center.x, center.y, range)) {
      if (serial === (center.serial >>> 0)) continue;
      if (!inWorldLayer(center, this.world.mobiles.get(serial))) continue;
      if (this.wake(serial, null, 1_500)) count++;
    }
    return count;
  }

  _recordPulse(ms, slowestBehavior = null, slowestMs = 0) {
    const stats = this.schedulerDiagnostics;
    this._pulseTimes[stats.pulses++ % this._pulseTimes.length] = ms;
    stats.lastPulseMs = Math.round(ms * 1000) / 1000;
    stats.maxPulseMs = Math.max(stats.maxPulseMs, stats.lastPulseMs);
    if (ms > this.tickBudgetMs && (!this._worstOverrun || stats.lastPulseMs > this._worstOverrun.durationMs)) {
      this._worstOverrun = {
        pulse: stats.pulses, durationMs: stats.lastPulseMs,
        slowestBehavior, slowestMs: Math.round(slowestMs * 1000) / 1000,
      };
    }
    runtimeGovernor.watchdog.record('ai', ms);
  }

  runtimeSnapshot() {
    // Sorting is confined to diagnostics reads. A pulse only writes one sample.
    const timings = this._pulseTimes.slice(0, this.schedulerDiagnostics.pulses).sort();
    const quantile = (p) => Math.round((timings[Math.ceil(p * timings.length) - 1] ?? 0) * 1000) / 1000;
    return {
      ...this.schedulerDiagnostics,
      pulseSamples: timings.length, pulseP95Ms: quantile(.95), pulseP99Ms: quantile(.99),
      worstOverrun: this._worstOverrun && { ...this._worstOverrun },
      bindings: this.bindings.size,
      orderSlots: this._bindingOrder.length,
      orderHoles: this._bindingHoles,
      urgentPending: this._ready.urgent.size, nearbyPending: this._ready.near.size,
      behaviors: Object.fromEntries([...this.behaviorDiagnostics].map(([name, row]) => [name, {
        ...row,
        averageMs: row.calls ? Number((row.totalMs / row.calls).toFixed(3)) : 0,
      }])),
      pathfinding: this.pathfinding.snapshot(),
      groupBlackboards: this._groupBlackboards.size,
    };
  }

  inspect(serial) {
    const id = serial >>> 0;
    const binding = this.bindings.get(id);
    const mob = this.world.mobiles.get(id);
    if (!binding || !mob) return null;
    const targetSerial = (binding.state?.targetSerial ?? mob.combatant ?? 0) >>> 0;
    const target = targetSerial ? this.world.mobiles.get(targetSerial) : null;
    const diag = this.diagnostics.get(id) ?? {};
    let state;
    try { state = JSON.parse(JSON.stringify(binding.state ?? {})); }
    catch { state = { error: 'state is not JSON-serializable' }; }
    return {
      serial: id,
      name: mob.name ?? '',
      behavior: binding.behavior,
      status: diag.status ?? 'waiting',
      lastTickAt: diag.lastTickAt ?? 0,
      lastTickMs: diag.lastTickMs ?? 0,
      tickCount: diag.tickCount ?? 0,
      skippedCount: diag.skippedCount ?? 0,
      lastError: diag.lastError ?? null,
      position: { x: mob.x | 0, y: mob.y | 0, z: mob.z | 0, map: mob.map | 0 },
      home: { x: mob.homeX ?? mob.x, y: mob.homeY ?? mob.y, z: mob.homeZ ?? mob.z, range: mob.homeRange ?? 0 },
      target: target ? {
        serial: targetSerial, name: target.name ?? '', x: target.x | 0, y: target.y | 0,
        z: target.z | 0, map: target.map | 0, distance: Math.max(Math.abs(target.x - mob.x), Math.abs(target.y - mob.y)),
      } : (targetSerial ? { serial: targetSerial, missing: true } : null),
      state,
    };
  }

  previewPath(serial, targetSerial = 0, opts = {}) {
    const id = serial >>> 0;
    const mob = this.world.mobiles.get(id);
    const binding = this.bindings.get(id);
    if (!mob || !binding) return null;
    const targetId = (targetSerial || binding.state?.targetSerial || mob.combatant || 0) >>> 0;
    const target = this.world.mobiles.get(targetId);
    if (!target || target.map !== mob.map) return { targetSerial: targetId, reachable: false, reason: 'target missing or on another facet', points: [] };
    return this.previewRoute(mob, target, opts);
  }

  previewRoute(mob, target, opts = {}) {
    const targetId = (target.serial || 0) >>> 0;
    // Staff previews cannot consume live movement tokens or fill the
    // shared route cache. Cap each independent search at 512 nodes.
    const directions = opts.diagnostic
      ? findPath({ facet: mob.map, sx: mob.x, sy: mob.y, sz: mob.z, gx: target.x, gy: target.y,
        maxNodes: Math.max(1, Math.min(512, opts.maxNodes ?? 512)) })
      : this.findPath(mob, target.x, target.y, { maxNodes: 2048, ...opts });
    if (!directions) return { targetSerial: targetId, reachable: false, reason: 'no path within node budget', points: [] };
    let x = mob.x | 0, y = mob.y | 0;
    const points = [{ x, y, z: mob.z | 0 }];
    for (const direction of directions.slice(0, 128)) {
      const [dx, dy] = DIRECTION_DELTAS[direction & 7]; x += dx; y += dy;
      points.push({ x, y, direction: direction & 7 });
    }
    return { targetSerial: targetId, reachable: true, steps: directions.length, truncated: directions.length > 128, points };
  }

  /**
   * Walk the mobile one tile in `direction` (0..7) subject to the same
   * walkability rules the human player goes through (`resolveStep`).
   * Exposed here so scripted behaviors can share it via `api.ai.stepMobile`
   * without importing server internals.
   *
   * PHASE BQ: pets and wanderers trigger pressure plates / traps just
   * like players. The instance method has access to `this.world`, which
   * the standalone `stepMobile` export does not (kept world-agnostic so
   * isolated unit tests don't need a world wired up).
   */
  stepMobile(mob, direction) {
    return stepMobile(mob, direction, this.world);
  }

  /**
   * Plan a route from `mob` to `(gx, gy)` on the same facet using A*.
   * Returns an array of direction codes (0..7) or `null` if unreachable
   * within the node budget. Scripts use this when a naive chase step
   * fails (wall in the way) — see `npcs/aggressive.js`.
   */
  findPath(mob, gx, gy, opts = {}) {
    return this.pathfinding.find({
      facet: mob.map, sx: mob.x, sy: mob.y, sz: mob.z,
      gx, gy, ...opts,
    });
  }

  start() {
    if (this._timer) return;
    this._timer = this.scheduler?.every
      ? this.scheduler.every('ai', this.tickIntervalMs, () => this._tickAll())
      : setInterval(() => this._tickAll(), this.tickIntervalMs);
    // Node-only: don't hold the event loop open for AI.
    if (typeof this._timer.unref === 'function') this._timer.unref();
  }

  stop() {
    if (this._timer) {
      if (typeof this._timer.cancel === 'function') this._timer.cancel();
      else clearInterval(this._timer);
      this._timer = null;
    }
  }

  _tickAll(sweepSerials) {
    const pulseStarted = performance.now();
    const now = Date.now();
    simulationReplay.beginTick('ai', now);
    this.pathfinding.beginPulse();
    this._proximity = null;
    this._playerLists.release(this._perceptionCache);
    this._perceptionCache.clear();
    const ctx = {
      world: this.world,
      now,
      broadcastMove: (m) => this._broadcastMove(m),
      broadcastSpeech: (m, text, hue = 0x03B2) => this._broadcastSpeech(m, text, hue),
    };
    // ServUO BaseCreature.IsActive — every binding pays for AI cost
    // only when a player is within ~24 tiles. The hibernate gate
    // refreshes once per second (`_aiActiveUntil`) so a chasing mob
    // stays awake for an extra second after its target steps out of
    // range — matches the "linger after combat" feel without scanning
    // for players every tick. Engaged combat / fleeing mobs override
    // (their state flag `_aiForceActive` lifts the gate).
    //
    // Empty-shard short-circuit: if zero players are online anywhere,
    // skip the gate entirely — there's nothing for the AI to do but
    // also nothing testing it, and unit tests (which don't simulate
    // players) need the legacy run-every-tick behaviour.
    const sectors = this.world.sectors;
    const anyOnline = sectors?.mobileSerialsNear
      ? (this.world.hasOnlineMobiles?.()
        ?? [...this.world.mobiles.values()].some((m) => !!m.client))
      : false;
    if (this.pauseWhenNoPlayers && !anyOnline) {
      this._recordPulse(performance.now() - pulseStarted);
      return;
    }
    const hibernateEnabled = anyOnline && !!sectors?.mobileSerialsNear;
    const total = this.bindings.size;
    // Headless journeys can scope the fallback sweep to the simulated
    // sectors. The priority queue still services every awake combatant.
    const slots = sweepSerials
      ? Array.from(sweepSerials, serial => this._bindingOrder[this._bindingSlots.get(serial)]).filter(Boolean)
      : this._bindingOrder;
    const slotCount = slots.length;
    const adaptiveBudget = runtimeGovernor.budgets.ai;
    const mobileBudget = Math.max(1, Math.min(this.maxTicksPerPulse, adaptiveBudget.current | 0));
    const start = slotCount > 0 ? this._tickCursor % slotCount : 0;
    let scanned = 0;
    let visited = 0;
    let priorityVisits = 0;
    let ticked = 0;
    let sleeping = 0;
    let slowestBehavior = null;
    let slowestMs = 0;
    const indexedPlayers = this.world._onlineMobilesAuthoritative && typeof this.world.onlineMobiles === 'function';
    const pulse = this.schedulerDiagnostics.pulses;
    const ready = this._ready;
    ready.begin();
    let queued = ready.urgent.size + ready.near.size > 0;
    // Even with a one-tick budget, service a slice of the ordinary sweep
    // after three interrupted passes. Retain the cursor across pulses.
    let reserve = this._deferredSweeps >= 3;
    if (reserve) this._deferredSweeps = 0;
    while (ticked < mobileBudget) {
      if (reserve && (ticked || scanned >= slotCount ||
        (scanned && !(scanned & 31) && performance.now() - pulseStarted >= this.tickBudgetMs / 4))) {
        reserve = false;
      }
      const priority = queued && !reserve && ready.next(pulse);
      if (!priority && !reserve) queued = false;
      if (!priority && scanned >= slotCount) break;
      const index = start + scanned < slotCount ? start + scanned : start + scanned - slotCount;
      const entry = priority || slots[index];
      if (!entry || entry.pulse === pulse) {
        if (!priority) scanned++;
        continue;
      }
      if (visited && performance.now() - pulseStarted >= this.tickBudgetMs) {
        this.schedulerDiagnostics.budgetYields++;
        break;
      }
      const { serial, binding } = entry;
      if (!priority && hibernateEnabled && binding.lod === 'hibernating' && binding.nextEligibleAt > now) {
        // Poll the budget every 32 slots, also at the reserved slice boundary.
        const n = sleepingRun(slots, index, Math.min(32 - (scanned & 31), slotCount - scanned), this.world.mobiles, now, pulse);
        if (n) {
          visited += n;
          scanned += n;
          sleeping += n;
          continue;
        }
      }
      const mob = this.world.mobiles.get(serial);
      if (priority) {
        ready.served(entry);
        priorityVisits++;
      }
      else scanned++;
      visited++;
      entry.pulse = pulse;
      ready.remove(entry);
      if (!mob) {
        this._removeBinding(serial);
        continue;
      }
      // Mounted pets stay persisted/indexed but are not independent world
      // actors while their rider owns the Layer.Mount representation. Letting
      // pet/wander AI tick here broadcasts a fresh 0x77 after `[mount` sent
      // removeEntity, resurrecting a duplicate horse on every client.
      if (mob.mounted) {
        const diag = this.diagnostics.get(serial) ?? { tickCount: 0, skippedCount: 0 };
        diag.status = 'mounted';
        diag.skippedCount++;
        this.diagnostics.set(serial, diag);
        continue;
      }
      const b = this.behaviors.get(binding.behavior);
      if (!b) continue;
      // Hibernate gate. Pet behaviors, summons, and any mob with an
      // active aggro target stay awake. Otherwise: refresh aliveness
      // every 1 s; if no player is within 24 tiles, skip the tick.
      // Bard-skill overrides — peacemaking suppresses aggression for
      // the calm window; provocation swaps the combatant onto another
      // mob. Stamped by `bard-skills.js` but had no consumer pre-#6.
      if ((mob._peacefulUntil > now || mob._provokedTarget || binding.provoked) &&
          bardOverride(this.world, mob, binding, now)) {
        const diag = this.diagnostics.get(serial) ?? { tickCount: 0, skippedCount: 0 };
        diag.status = 'peaceful';
        diag.skippedCount++;
        binding.focus = 0;
        this.diagnostics.set(serial, diag);
        this.schedulerDiagnostics.peacefulSkips++;
        continue;
      }
      let cadenceMs = this.tickIntervalMs;
      if (hibernateEnabled) {
        // ServUO `BaseAI.Action == Combat` keeps `IsActive` true while
        // an aggro target is set, regardless of player perception. The
        // aggressive / mage / caster behaviours store the target on
        // `binding.state.targetSerial` — NOT on `mob.combatant` (which
        // is only stamped by bard skills + player handlers). Adding the
        // state-target test prevents a chasing mob from hibernating
        // mid-pursuit when its target steps past the 24-tile gate.
        const forceActive = needsAttention(binding, mob, now);
        if (!forceActive && (mob._aiActiveUntil ?? 0) <= now) {
          let nearest = Infinity;
          if (indexedPlayers) {
            this._proximity ??= playerCells(this.world, this._playerLists);
            nearest = playerBand(this._proximity, mob);
          } else if (this.world._onlineMobilesAuthoritative && sectors.nearestOnlineDistance) {
            nearest = sectors.nearestOnlineDistance(this.world, mob.map, mob.x, mob.y, 48);
          } else {
            for (const serial of sectors.mobileSerialsNear(mob.map, mob.x, mob.y, 48)) {
              const player = this.world.mobiles.get(serial);
              if (!player?.client || player.map !== mob.map || !inWorldLayer(player, mob)) continue;
              nearest = Math.min(nearest, Math.max(Math.abs(player.x - mob.x), Math.abs(player.y - mob.y)));
            }
          }
          if (Number.isFinite(nearest)) {
            binding.sleepDepth = 0;
            binding.lod = nearest <= 24 ? 'active' : 'background';
            mob._aiActiveUntil = now + 1000;
          } else {
            binding.lod = 'hibernating';
            // Only indexed shards guarantee wake-ups on login and movement.
            // Back off 4/8/16/32 seconds there. Stagger the longer probes
            // so that whole regions do not rescan on the same pulse.
            const depth = indexedPlayers ? (binding.sleepDepth ?? 0) : 0;
            binding.sleepDepth = Math.min(3, depth + 1);
            mob._aiActiveUntil = now + (4000 << depth) + (depth ? (serial & 7) * 125 : 0);
            binding.nextEligibleAt = mob._aiActiveUntil;
            const diag = this.diagnostics.get(serial);
            if (diag) {
              diag.status = 'hibernating';
              diag.skippedCount++;
            } else {
              this.diagnostics.set(serial, { tickCount: 0, skippedCount: 1, status: 'hibernating' });
            }
            this.schedulerDiagnostics.hibernating++;
            continue;
          }
        } else if (forceActive) {
          // A target acquired in a sleeping sector bypasses the cached check.
          binding.sleepDepth = 0;
          if (binding.lod !== 'active') binding.nextEligibleAt = now;
          binding.lod = 'active';
          mob._aiActiveUntil = now + 1000;
        }
        cadenceMs = binding.lod === 'background' ? 2000 : this.tickIntervalMs;
        if (now < (binding.nextEligibleAt ?? 0)) {
          if (binding.lod === 'active') ready.schedule(entry, forceActive);
          continue;
        }
      }
      const behaviorStats = this.behaviorDiagnostics.get(binding.behavior);
      if (behaviorStats?.disabledUntil > now) {
        const diag = this.diagnostics.get(serial) ?? { tickCount: 0, skippedCount: 0 };
        diag.status = 'circuit-open';
        diag.skippedCount++;
        this.diagnostics.set(serial, diag);
        this.schedulerDiagnostics.circuitSkips++;
        continue;
      }
      const started = performance.now();
      ticked++;
      let elapsed;
      try {
        b.tick(ctx, mob, binding.state);
        if (binding.state?.targetSerial || binding.focus) reportFocus(this, mob, binding, now);
        elapsed = performance.now() - started;
        const diag = this.diagnostics.get(serial) ?? { tickCount: 0, skippedCount: 0 };
        diag.status = binding.lod === 'background' ? 'background' : 'active';
        diag.lastTickAt = now;
        diag.lastTickMs = Math.round(elapsed * 1000) / 1000;
        diag.totalTickMs = (diag.totalTickMs ?? 0) + elapsed;
        diag.tickCount++;
        if (this.tracing) {
          const target=binding.state?.targetSerial??mob.combatant??0;
          const last=diag.history?.at(-1);
          if(!last||last.x!==mob.x||last.y!==mob.y||last.hp!==mob.hp||last.target!==target||last.behavior!==binding.behavior){
            (diag.history??=[]).push({at:now,behavior:binding.behavior,x:mob.x,y:mob.y,hp:mob.hp,target});
            if(diag.history.length>8)diag.history.shift();
          }
        }
        diag.lastError = null;
        if (this.bindings.get(serial) === binding) this.diagnostics.set(serial, diag);
        if (behaviorStats) {
          behaviorStats.calls++;
          behaviorStats.totalMs += elapsed;
          behaviorStats.maxMs = Math.max(behaviorStats.maxMs, elapsed);
          behaviorStats.consecutiveErrors = 0;
          behaviorStats.disabledUntil = 0;
        }
      } catch (e) {
        elapsed = performance.now() - started;
        const diag = this.diagnostics.get(serial) ?? { tickCount: 0, skippedCount: 0 };
        diag.status = 'error';
        diag.lastTickAt = now;
        diag.lastTickMs = Math.round(elapsed * 1000) / 1000;
        diag.totalTickMs = (diag.totalTickMs ?? 0) + elapsed;
        diag.tickCount++;
        diag.lastError = String(e?.stack ?? e?.message ?? e).slice(0, 2000);
        if (this.bindings.get(serial) === binding) this.diagnostics.set(serial, diag);
        if (behaviorStats) {
          behaviorStats.calls++;
          behaviorStats.errors++;
          behaviorStats.consecutiveErrors++;
          behaviorStats.totalMs += elapsed;
          behaviorStats.maxMs = Math.max(behaviorStats.maxMs, elapsed);
          if (behaviorStats.consecutiveErrors >= 3) {
            behaviorStats.disabledUntil = now + Math.min(60_000, 5_000 * (behaviorStats.consecutiveErrors - 2));
          }
        }
        console.error(`[ai] ${binding.behavior} tick threw:`, e);
      }
      if (elapsed > slowestMs) {
        slowestMs = elapsed;
        slowestBehavior = binding.behavior;
      }
      binding.nextEligibleAt = hibernateEnabled ? now + cadenceMs : 0;
      // Scripts may detach or replace their own binding during tick().
      if (hibernateEnabled && binding.lod === 'active' && this.bindings.get(serial) === binding) {
        ready.schedule(entry, needsAttention(binding, mob, now));
      }
    }
    if (slotCount > 0) this._tickCursor = (start + scanned) % slotCount;
    if (scanned < slotCount) {
      this._deferredSweeps++;
      this.schedulerDiagnostics.deferredSweeps++;
    } else this._deferredSweeps = 0;
    this._playerLists.release(this._proximity);
    this._proximity = null;
    this._compactBindingOrder();
    const pulseMs = performance.now() - pulseStarted;
    adaptiveBudget.observe(pulseMs);
    if (scanned < slotCount || ticked >= mobileBudget) adaptiveBudget.noteSkipped(Math.max(0, total - ticked));
    this.schedulerDiagnostics.checked += visited;
    this.schedulerDiagnostics.priorityVisits += priorityVisits;
    this.schedulerDiagnostics.sleepSkips += sleeping;
    this.schedulerDiagnostics.ticked += ticked;
    this._recordPulse(pulseMs, slowestBehavior, slowestMs);
  }

  _broadcastMove(mob) {
    // Audit 2026-05-19 #9 — when this mob just stepped INTO a viewer's
    // 18-tile window, the viewer's `_visibleMobiles` set won't contain
    // its serial yet (`streamVisibilityDelta` only runs on player
    // movement). Without seeding, 0x77 mobileMoving lands first; the
    // client manufactures a stub mob with no equipment, no HP bar, and
    // no name overhead. Check the viewer's seen-set per broadcast and
    // emit `mobileIncoming` + `healthUpdate` first when missing.
    const mobSerial = mob.serial >>> 0;
    const seedIncoming = this.deps.mobileIncomingPacketFor;
    const seedHealth   = this.deps.healthUpdatePacket;
    let removePacket, sharedMove, health, packetsFor;
    const previous = mob._lastAiMoveFrom ?? this._lastBroadcastPositions.get(mobSerial);
    mob._lastAiMoveFrom = null;
    this._lastBroadcastPositions.set(mobSerial, {
      nodeUOWorldLayer: mob.nodeUOWorldLayer,
      x: mob.x | 0,
      y: mob.y | 0,
      z: mob.z | 0,
      map: mob.map ?? 1,
    });
    visitMovementViewers(this.world, mob, previous, (other) => {
      const state = other.client;
      // Allocate variants only after the first viewer passes the visibility gates.
      if (!packetsFor && this.deps.movementPackets) packetsFor = this.deps.movementPackets(mob);
      const variant = packetsFor?.(other);
      if ((variant || seedIncoming) && state._visibleMobiles && !state._visibleMobiles.has(mobSerial)) {
        try { state.send(variant ? variant.incoming() : seedIncoming(mob, other)); } catch { /* disconnected viewer */ }
        if (seedHealth) {
          try { state.send(health ??= seedHealth(mob)); } catch { /* disconnected viewer */ }
        }
        state._visibleMobiles.add(mobSerial);
      }
      const packet = variant?.moving ?? (this.deps.mobileMovingPacketFor
        ? this.deps.mobileMovingPacketFor(mob, other)
        : (sharedMove ??= this.deps.mobileMovingPacket(mob)));
      if (typeof state.sendEntityDelta === 'function') state.sendEntityDelta(mobSerial, 1, packet);
      else state.send(packet);
    }, (other) => {
      const state = other.client;
      removePacket ??= this.deps.removeEntityPacket?.(mobSerial);
      if (removePacket) {
        try { state.send(removePacket); } catch { /* disconnected viewer */ }
      }
      // The next entry must seed equipment and health again.
      state._visibleMobiles?.delete(mobSerial);
    });
  }

  _broadcastSpeech(mob, text, hue) {
    const pkt = this.deps.unicodeSpeechPacket(mob, text, hue);
    for (const other of nearbyClients(this.world, mob)) {
      other.client.send(pkt);
    }
  }
}

/**
 * Attempt to walk the mobile one tile in `direction` (0..7). If the
 * direction doesn't match the mobile's facing we just turn. Otherwise we
 * ask the land/statics provider via `resolveStep` and only commit the move
 * when the step is walkable. Returns true on any change (turn or step).
 *
 * PHASE BQ: when a `world` is supplied, fire onWalkOff/onWalkOn lifecycle
 * hooks for items at the source / destination tile. The world is optional
 * so unit tests that exercise pure walkability still construct a free
 * mob without a world reference. AIScheduler.stepMobile / wanderBehavior
 * now both pass `this.world` so traps + pressure plates work for AI too.
 */
export function stepMobile(mob, direction, world = null) {
  // Paralyzed mobiles can't walk or turn. The effect is removed explicitly
  // by cure / expiry / damage; status-effects.tickAll will strip it once
  // expiresAt is past. Returning false here matches how a blocked tile is
  // reported, which keeps callers (AI behavior + player movement) from
  // broadcasting a fake position change.
  if (mob.effects?.some((e) => e.name === 'paralyze')
      || Math.max(Number(mob._paralyzedUntil) || 0, Number(mob.paralyzedUntil) || 0) > Date.now()) {
    return false;
  }
  const [dx, dy] = DIRECTION_DELTAS[direction & 7];
  const facing = direction & 7;
  const previous = { x: mob.x | 0, y: mob.y | 0, z: mob.z | 0, map: mob.map ?? 1, nodeUOWorldLayer: mob.nodeUOWorldLayer };
  mob._lastAiMoveFrom = previous;
  if ((mob.direction & 7) !== facing) {
    mob.direction = facing;
    return true;
  }
  const nx = (mob.x + dx) & 0xFFFF;
  const ny = (mob.y + dy) & 0xFFFF;
  const nz = resolveStep(mob.map, mob.x, mob.y, mob.z, nx, ny);
  if (nz === null) return false;
  const fromTile = world ? previous : null;
  mob.x = nx; mob.y = ny; mob.z = nz;
  mob.direction = facing;
  world?.sectors?.moveMobile(mob);
  if (world && fromTile) {
    dispatchTileWalkEvents(world, mob, fromTile,
      { x: nx, y: ny, z: nz, map: mob.map });
  }
  return true;
}

/** Built-in "wander" behavior: idle, then pick a random direction every N ticks. */
export const wanderBehavior = {
  name: 'wander',
  initState() {
    return {
      nextStepAt: Date.now() + 2000 + Math.random() * 3000,
      home: null,
      pendingDirection: null,
    };
  },
  tick(ctx, mob, state) {
    if (state.home === null) state.home = { x: mob.x, y: mob.y };
    if (ctx.now < state.nextStepAt) return;
    let dir = Number.isInteger(state.pendingDirection)
      ? state.pendingDirection & 7
      : Math.floor(Math.random() * 8);
    // Leash: if we'd drift more than 8 tiles from home, walk back.
    const [dx, dy] = DIRECTION_DELTAS[dir];
    const nx = mob.x + dx, ny = mob.y + dy;
    if (state.home && (Math.abs(nx - state.home.x) > 8 || Math.abs(ny - state.home.y) > 8)) {
      const back = Math.atan2(state.home.y - mob.y, state.home.x - mob.x);
      dir = Math.round(((back + Math.PI * 2.5) / (Math.PI / 4))) & 7;
    }
    const x0 = mob.x | 0, y0 = mob.y | 0;
    const changed = stepMobile(mob, dir, ctx.world);
    if (!changed) {
      state.pendingDirection = null;
      state.nextStepAt = ctx.now + 600;
      return;
    }
    const moved = mob.x !== x0 || mob.y !== y0;
    state.pendingDirection = moved ? null : dir;
    // A facing-only result gets a quick follow-through on the next AI tick
    // instead of another 1.5-4 s idle roll in an unrelated direction.
    state.nextStepAt = moved
      ? ctx.now + 1500 + Math.random() * 2500
      : ctx.now + 400;
    ctx.broadcastMove(mob);
  },
};
