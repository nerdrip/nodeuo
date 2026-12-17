import { contactSide, contactProfile, incomingBearing, GUARD_MS } from './diorama-contact.js';
import { townActivity } from './diorama-town.js';
import { mountingPose } from './diorama-saddle.js';
import { landingSlope } from './diorama-fall.js';
import { footprint, plantStep } from './diorama-footing.js';
import { poise } from './diorama-poise.js';
import {
  followSaddle,
  impact,
  planActors,
  secondaryMotion,
  speechBeat,
  weightTransfer,
} from './diorama-performance.js';
// Temporal state belongs to this viewport. Only packets for actors present
// in the previous visibility sample can start a reaction or a death pose.
// Do not look up hidden mobiles, move world entities or retain chat text.
const clamp = (x, lo, hi) => Math.max(lo, Math.min(x, hi));
const smooth = (t) => t * t * (3 - 2 * t);
const reaction = (action) =>
  ['parry', 'block', 'flyBlock', 76].includes(action) ? 'block' : action === 'dodge' ? 'dodge' : null;
const heading = (m) => Math.PI - (m.dir * Math.PI) / 4;
const shortest = (a) => Math.atan2(Math.sin(a), Math.cos(a));
function equipmentChanged(before, after) {
  if (before.pack?.id !== after.pack?.id) return true;
  for (let layer = 1; layer <= 25; layer++) {
    if (before.gear?.[layer]?.id !== after.gear?.[layer]?.id) return true;
  }
  return false;
}
const isPerson = (m) => m.humanoid || m.species === 'humanoid';
const eyeLevel = (m) =>
  (m.y ?? 0) + (m.mounted ? 0.64 : m.seat || m.sitting || m.activity === 'sitting' ? -0.358 : 0);
const wild = new Set(['bear', 'wolf', 'deer', 'cat', 'goat', 'rabbit', 'boar', 'reptile', 'dinosaur']);
function habitat(model, m) {
  const half = model.half;
  const tile = model.ground?.[(Math.round(m.x) + half) * (2 * half + 2) + Math.round(m.z) + half];
  if (!tile?.known || Math.abs(m.y - tile.y) > 0.42) return;
  if (/snow|ice/.test(tile.name)) return 'snow';
  if (/sand|desert/.test(tile.name)) return 'sand';
  if (/swamp|marsh/.test(tile.name)) return 'marsh';
}
const seat = /\b(chair|bench|throne|stool)\b/i;
export function actorDirector(world, bus) {
  let states = new Map(),
    seats = new Map(),
    objects,
    map,
    speaker,
    active = false;
  const fallen = new Map();
  const off = [
    bus.on('player:teleported', clear),
    bus.on('player:map', clear),
    bus.on('net:session-reset', clear),
    bus.on('message:overhead', ({ serial, text }) => {
      const state = states.get(serial);
      if (!state || state.last.ghost) return;
      state.speech = speechBeat(text, performance.now());
      speaker = { serial, until: state.speech.until };
    }),
    bus.on('damage:apply', (event) => {
      const { serial, amount } = event;
      const state = states.get(serial);
      if (!state || state.last.ghost || !Number.isFinite(amount) || amount <= 0) return;
      state.impact = {
        start: performance.now(),
        bearing: incomingBearing(world, event),
        side: contactSide(serial, amount),
        hardness: contactProfile(state.last, false).hardness,
        amount: Math.min(1, 0.42 + Math.sqrt(amount) * 0.081),
      };
    }),
    bus.on('anim:custom', ({ serial, action }) => {
      const state = states.get(serial),
        kind = reaction(action);
      if (state && kind) state.cue = { kind, start: performance.now() };
    }),
    bus.on('mobile:death', ({ serial, corpseSerial, running }) => {
      const state = states.get(serial);
      if (!state || state.last.ghost || fallen.has(serial) || fallen.size >= 8) return;
      const actor = {
        ...state.last,
        self: false,
        mounted: false,
        seating: undefined,
        sitting: false,
        footing: undefined,
        support: undefined,
        plantX: undefined,
        plantZ: undefined,
        flinch: undefined,
        contact: undefined,
        talking: undefined,
        lips: undefined,
        drape: undefined,
        drag: undefined,
        activity: undefined,
        rigTime: undefined,
        serial: corpseSerial || 0,
        action: null,
        stride: 0,
        lift: 0,
      };
      fallen.set(serial, {
        actor,
        start: performance.now(),
        duration: running ? 560 : isPerson(actor) ? 810 : 690,
        ox: state.ox,
        oz: state.oz,
        height: state.height,
      });
    }),
  ];
  function clear() {
    states.clear();
    fallen.clear();
    speaker = objects = undefined;
    seats.clear();
    active = false;
  }
  function cue(state, now) {
    if (!state?.cue) return null;
    const t = (now - state.cue.start) / GUARD_MS;
    return t >= 0 && t < 1 ? { kind: state.cue.kind, t } : null;
  }
  function update(people, model, now, still, options) {
    if (model.map !== map || !people.length) clear();
    if (still) {
      states.clear();
      fallen.clear();
      speaker = undefined;
    }
    map = model.map;
    active = false;
    if (!people.length) return;
    planActors(people, states, options);
    if (objects !== model.objects) {
      objects = model.objects;
      seats.clear();
      for (const o of objects ?? []) {
        if (seat.test(o.name) && !/(broken|workbench)/i.test(o.name)) {
          const key = o.x * 1024 + o.z;
          if (!seats.has(key)) seats.set(key, []);
          seats.get(key).push(o.y);
        }
      }
    }
    const visible = new Map(),
      next = new Map();
    if (!still) for (const m of people) visible.set(m.serial, m);
    const me = people[0];
    let wildlife = 0;
    for (const m of people) {
      const moving = !!(m.stride || m.lift),
        person = isPerson(m);
      // Only position deltas use shard coordinates. A camera rebase must
      // never count as a footstep or tear a planted toe off its contact.
      if (Number.isFinite(model.ox) && Number.isFinite(model.oz)) {
        m.trackX = m.x + model.ox;
        m.trackZ = m.z + model.oz;
      }
      if (!moving && person && !m.mounted && !m.ghost && !m.warMode) {
        const heights = seats.get(m.x * 1024 + m.z);
        if (m.seat || m.activity === 'sitting' || heights?.some((h) => Math.abs(h - m.y) < 0.2))
          m.sitting = true;
      }
      if (!m.hue && m.color == null && wild.has(m.species)) {
        // Keep the first known habitat until the animal leaves sight. A
        // change of footing should not recolour fur in the middle of a step.
        m.habitat =
          states.get(m.serial)?.last?.body === m.body ? states.get(m.serial).last.habitat : habitat(model, m);
      }
      const grounded =
        person ||
        m.mounted ||
        /^(horse|unicorn|nightmare|goat|deer|cat|bear|wolf|bull|dog|sheep|boar|llama|ratman|orc|skeleton|troll|goblin|zombie|ogre|ettin|minotaur)$/.test(
          m.species,
        );
      if (still) {
        if (m.detailTier && grounded) m.footing = footprint(model, m);
        continue;
      }
      if (person && !m.activity) m.activity = townActivity(world, model, m, now);
      const prev = states.get(m.serial);
      const old = prev?.last.body === m.body && now >= prev.time && now - prev.time < 750 ? prev : null;
      const state = old ?? { look: 0 };
      const dt = old ? Math.max(0, now - old.time) : 0;
      const nearby = (m.x - me.x) ** 2 + (m.z - me.z) ** 2 <= 49;
      // Reuse existing scene samples. Keep most of the crowd in the static
      // vertex cache and don't wake an idle renderer to animate background fauna.
      if (
        nearby &&
        !moving &&
        (!person || m.mounted) &&
        !m.action &&
        !m.ghost &&
        m.detailTier &&
        people.length <= 22 &&
        wildlife < (options?.limited ? 2 : 5)
      ) {
        m.wildTick = Math.floor(now / 83);
        wildlife++;
      }
      if (old && old.last.dir !== m.dir && nearby) {
        state.turn = shortest(heading(old.last) + (old.last.turn ?? 0) - heading(m));
        state.turnAt = now;
        // A running sidestep must settle before the next tile update. A
        // large creature turning in place carries noticeably more weight.
        const mass = m.mounted || m.species === 'dragon' || m.species === 'troll' ? 37 : 0;
        const arc = Math.min(1, Math.abs(state.turn) / Math.PI);
        state.turnDuration = (moving ? (m.running ? 93 : 125) : 139) + mass + arc * 86;
      }
      if (state.turn && now - state.turnAt < state.turnDuration) {
        m.turn = state.turn * (1 - smooth((now - state.turnAt) / state.turnDuration));
        active = true;
      }
      if (nearby && m.detailTier && state.impact) impact(m, state, now);
      if (nearby && !m.ghost && !m.sitting && (m.detailTier >= 2 || m.study || (m.mounted && m.self))) {
        if (weightTransfer(m, state, dt)) active = true;
      }
      if (person && !m.ghost && nearby) {
        if (mountingPose(state, m, old?.last, now)) active = true;
        if (old && equipmentChanged(old.last, m)) state.dress = now;
        if (now - state.dress < 410) {
          m.equip = Math.round(((now - state.dress) * 16) / 410) / 16;
          active = true;
        }
        if (reaction(m.activity) && m.activity !== old?.last.activity)
          state.cue = { kind: reaction(m.activity), start: now };
        const react = cue(state, now);
        if (react && !m.action) {
          m.action = react.kind;
          m.frame = Math.round(react.t * 16);
          m.frames = 16;
          active = true;
        }
        if (m.detailTier < 2 && m.mounted && followSaddle(m, state, dt)) active = true;
        if (m.detailTier >= 2) {
          const listener = m.gazeSerial ?? (speaker?.until > now ? speaker.serial : null);
          const target = listener && visible.get(listener);
          let angle,
            elevation = 0;
          if (target && target !== m && !moving && !m.action) {
            const dx = target.x - m.x,
              dz = target.z - m.z;
            const distance = dx * dx + dz * dz;
            if (distance > 0 && distance <= 25) {
              angle = clamp(shortest(Math.atan2(dx, dz) - heading(m)), -0.75, 0.75);
              elevation = 0.48 * Math.atan2(eyeLevel(target) - eyeLevel(m), Math.sqrt(distance));
            }
          }
          const cold =
            m.refine &&
            ((!model.underground && world.localWeather?.kind === 2 && world.localWeather.particles > 0) ||
              habitat(model, m) === 'snow');
          if (poise(m, state, now, dt, moving, m.self ? world.player : null, cold, angle, elevation))
            active = true;
          if (secondaryMotion(m, state, now, dt, options?.wind, options?.exposureField)) active = true;
        }
      }
      if (m.detailTier && grounded) m.footing = footprint(model, m);
      if (person && nearby && m.detailTier >= 2 && moving) plantStep(m, state, dt);
      else state.plant = null;
      state.time = now;
      state.last = m;
      state.ox = model.ox;
      state.oz = model.oz;
      state.height = model.height;
      next.set(m.serial, state);
    }
    states = next;
    // On extended scenes a falling actor may replace a previously visible
    // mobile without forcing the rest of the parade into the small buffer.
    const fallCap = people.length > 80 ? 101 : 80;
    for (const [serial, fall] of fallen) {
      const t = (now - fall.start) / fall.duration;
      const current = visible.get(serial);
      if (t >= 1 || (current && !current.ghost && !world.mobiles?.get(serial)?.dead)) {
        fallen.delete(serial);
        continue;
      }
      if (t < 0) continue;
      if (current && !current.self && !current.ghost) people.splice(people.indexOf(current), 1);
      if (people.length >= fallCap) continue;
      const a = fall.actor;
      const x = a.x + fall.ox - model.ox,
        z = a.z + fall.oz - model.oz;
      if (Math.abs(x) > model.half || Math.abs(z) > model.half) continue;
      const y = a.y + (fall.height - model.height) / 7;
      if (!fall.sampled) {
        fall.sampled = true;
        fall.slope = landingSlope(model, x, y, z);
      }
      people.push({ ...a, x, z, y, fallSlope: fall.slope, fall: t });
      active = true;
    }
  }
  return {
    update,
    get active() {
      return active;
    },
    gesture: (now) => cue(states.get(world.player?.serial), now),
    dispose() {
      for (const unsubscribe of off) unsubscribe?.();
      clear();
    },
  };
}
