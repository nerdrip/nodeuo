import { contactResponse } from './diorama-contact.js';
import { saddleRise } from './diorama-saddle.js';

// Body slots are shared with unrelated shard creatures (7 may be a crow,
// 18 a bone magus). Check both identifiers before selecting a close study.
const closeBodies = {
  orc: new Set([7, 17, 18, 138, 140, 181, 182, 189]),
  troll: new Set([53, 54, 55, 267]),
  goblin: new Set([334, 723, 724]),
  skeleton: new Set([50, 57, 147, 148, 309]),
  zombie: new Set([3, 153, 155]),
  wolf: new Set([23, 25, 34, 98, 99, 100, 225, 739]),
  horse: new Set([118, 119, 200, 204, 226, 291, 1408, 1410]),
  dragon: new Set([12, 46, 59, 60, 106, 180, 197, 826, 1417, 1419, 1422]),
};

// Small, view-local pools. Spend the costly face and cloth work on actors
// the camera can actually inspect. Adjacent ranks overlap so moving one
// tile does not repeatedly rebuild the same two characters.
export function planActors(people, previous, { limited, quality, focus, hideSelf, easeActors } = {}) {
  const [eye] = people;
  const candidates = [];
  const crowded = people.length > 22;
  limited ||= quality === 'low';
  const high = quality === 'high' || quality === 'ultra' || quality === 'cinematic';
  let portraits = crowded || limited ? 1 : high ? 3 : 2;
  let near = crowded || limited ? 3 : high ? 9 : 6;
  let studies = crowded || limited ? 1 : high ? 3 : 2;
  let supports = limited ? 4 : crowded ? 7 : high ? 16 : 12;
  for (const actor of people) {
    const last = previous.get(actor.serial)?.last;
    const prior = last?.body === actor.body ? (last.detailTier ?? 0) : 0;
    actor.detailTier = 0;
    delete actor.liveBody;
    delete actor.study;
    delete actor.preferNative;
    actor.refine = false;
    actor.focused = !!focus && focus === actor.serial;
    if (actor.ghost || (actor.self && hideSelf)) continue;
    const species =
      !actor.previewSource &&
      !actor.bindSkin &&
      !actor.humanoid &&
      Object.hasOwn(closeBodies, actor.species) &&
      closeBodies[actor.species].has(actor.body)
        ? actor.species
        : null;
    // Keep an orc's outline stable even after leaving the portrait pool.
    if (species === 'orc') actor.liveBody = species;
    if (species === 'skeleton') actor.preferNative = true;
    const d = (actor.x - eye.x) ** 2 + ((actor.y ?? 0) - (eye.y ?? 0)) ** 2 + (actor.z - eye.z) ** 2;
    const selected = actor.focused;
    if (d > (selected ? 100 : prior ? 64 : 49)) continue;
    if (
      easeActors &&
      !selected &&
      !actor.self &&
      !actor.action &&
      !actor.talking &&
      !actor.warMode &&
      d > (prior ? 36 : 25)
    )
      continue;
    const priority =
      (selected ? 144 : actor.self ? 80 : 0) +
      (actor.action ? 4 : 0) +
      (actor.gazeSerial || actor.talking ? 1 : 0) +
      prior * 0.8;
    const kept = species && last?.body === actor.body && last?.study;
    candidates.push({ actor, d, prior, score: d - priority - (kept ? 1 : 0), selected, species, kept });
  }
  candidates.sort((a, b) => a.score - b.score || a.actor.serial - b.actor.serial);
  for (const { actor, d, prior, selected, species, kept } of candidates) {
    if (!supports) break;
    supports--;
    actor.detailTier = 1;
    if (species && studies) {
      // The dragon's snout extends several tiles ahead of its pivot.
      const radius =
        (limited ? 2.1 : high ? 3.6 : 3.2) +
        (species === 'dragon' ? 2.9 : species === 'horse' ? 1.34 : 0) +
        (kept ? 0.65 : 0);
      if (d < radius ** 2 || (selected && d <= 25)) {
        actor.liveBody = species;
        actor.study = limited || crowded ? 1 : 2;
        studies--;
      }
    }
    if (!(actor.humanoid || actor.species === 'humanoid') || !near) continue;
    near--;
    actor.detailTier = 2;
    const portraitRadius = (limited ? 1.65 : high ? 3.6 : 2.8) + (prior === 3 ? 0.74 : 0);
    if (portraits && (d < portraitRadius ** 2 || (selected && d <= 25))) {
      portraits--;
      actor.detailTier = 3;
      actor.refine = !limited && !crowded;
      if (actor.humanoid && !actor.previewSource && !actor.bindSkin) actor.liveBody = 'person';
    }
  }
}

const clamp = (x, bound) => Math.min(bound, Math.max(-bound, x));
const quant = (value, units) => Math.round(value * units) / units;

// Exact, critically damped integration for a constant target over dt.
// No per-frame substeps, even on a suspended tab or an idle actor.
function settle(state, key, target, frequency, dt) {
  const axis = (state[key] ??= { value: target, speed: 0 });
  const t = Math.min(0.25, dt / 1000);
  const delta = axis.value - target;
  const v = axis.speed + frequency * delta;
  const decay = Math.exp(-frequency * t);
  axis.value = target + (delta + v * t) * decay;
  axis.speed = (axis.speed - frequency * v * t) * decay;
  return axis.value;
}

// Coarse mouth shapes only. The timeline stores syllable weights, never
// dialogue strings, and still gives unrecognised languages a voiced pulse.
export function speechBeat(text, now) {
  const beats = [];
  if (typeof text === 'string') {
    for (const ch of text.slice(0, 144)) {
      if (beats.length >= 30) break;
      if (/\s|[,.;:!?]/u.test(ch)) {
        if (beats.length && beats.at(-1) !== 0) beats.push(0);
      } else if (/[oóuyöüôø]/iu.test(ch)) beats.push(2);
      else if (/[aeiąęäë]/iu.test(ch)) beats.push(1);
      else if (/[bmp]/iu.test(ch)) beats.push(3);
    }
  }
  if (beats.length < 2) beats.push(1, 2, 1, 3, 1, 0, 2, 1);
  return { beats, start: now, until: now + Math.max(840, beats.length * 119) };
}
function mouth(actor, voice, now) {
  const speaking = voice && now >= voice.start && now < voice.until;
  if (speaking) actor.talking = true;
  if (!speaking && actor.activity !== 'talking' && actor.action !== 'cast') return;
  const t = speaking
    ? ((now - voice.start) * voice.beats.length) / (voice.until - voice.start)
    : actor.action === 'cast'
      ? ((actor.frame ?? 0) * 4) / Math.max(1, actor.frames ?? 1)
      : now / 181;
  const syllable = speaking ? voice.beats[Math.floor(t)] : Math.floor(t) % 3 === 1 ? 2 : 1;
  const open = Math.sin(Math.PI * (t % 1));
  actor.lips = quant((syllable === 1 ? 1 : syllable === 2 ? 0.68 : 0) * open, 12);
  if (syllable === 2) actor.round = quant(open, 10);
  if (syllable === 3) actor.press = quant(open, 10);
}

// Collect a short, signed impulse on confirmed damage. It is independent
// of the swing animation: a miss never becomes a flinch on the target.
export function impact(actor, state, now) {
  if (!state?.impact) return;
  const u = (now - state.impact.start) / 420;
  if (u < 0 || u >= 1) {
    state.impact = undefined;
    return;
  }
  const strength = Math.sin(Math.sqrt(u) * Math.PI) * (1 - u) * state.impact.amount;
  actor.flinch = quant(strength, 24);
  actor.impactSide = state.impact.side;
  const bearing = state.impact.bearing;
  if (bearing) {
    const yaw = Math.PI - (actor.dir ?? 0) * Math.PI / 4 + (actor.turn ?? 0);
    const c = Math.cos(yaw), s = Math.sin(yaw);
    actor.impactFront = quant(s * bearing.x + c * bearing.z, 32);
    actor.impactPush = quant(s * bearing.z - c * bearing.x, 32);
    if (actor.impactPush) actor.impactSide = -Math.sign(actor.impactPush);
  }
  const response = contactResponse(u, state.impact.amount, state.impact.hardness ?? 0.23);
  if (response) actor.contact = response;
}

function wornMass(actor) {
  const gear = actor.gear;
  if (!gear) return 0;
  let mass = 0;
  if (
    /plate|chain|ringmail|metal|scale/i.test(gear[13]?.name) ||
    gear[13]?.surface === 16 ||
    gear[13]?.surface === 38 ||
    gear[13]?.surface === 39
  )
    mass += 0.57;
  if (/plate|chain|ringmail|metal/i.test(gear[19]?.name) || gear[19]?.surface === 16) mass += 0.18;
  if (/shield|buckler/i.test(gear[2]?.name) || (gear[2]?.id >= 0x1b72 && gear[2].id <= 0x1b7b)) mass += 0.25;
  return mass;
}

// Weight transfer is calculated from presentation velocity, never world
// displacement. Camera rebases and teleports cannot create false braking.
// The slow spring tracks momentum, the faster one controls the shoulders.
export function weightTransfer(actor, state, dt) {
  delete actor.pitchForward;
  delete actor.bank;
  delete actor.brace;
  const moving = !!(actor.stride || actor.lift);
  const speed = moving ? (actor.running ? 1 : 0.54) : 0;
  const turn = clamp(actor.turn ?? 0, 1.3);
  const mass = wornMass(actor);
  const momentum = settle(state, 'momentum', speed, 13 - 2.6 * mass, dt);
  const burst = clamp(speed - momentum, 1);
  const drive = actor.mounted ? 0.075 : 0.046;
  const pitch = settle(state, 'lean', speed * drive + burst * 0.094, 26, dt);
  const bank = settle(state, 'bank', -turn * (0.014 + 0.059 * momentum), 24, dt);
  // The outside leg catches the turn. Keep a little weight over that
  // boot while braking even after the visible torso has straightened.
  const check = settle(state, 'check', turn * momentum, 15 - 2 * mass, dt);
  const loadSide = quant(clamp(check * 0.023, 0.029), 320);
  if (loadSide) actor.loadSide = loadSide;
  else delete actor.loadSide;
  // Armoured actors take a little more of a confirmed hit in the knees.
  // Stop impulses die away on the spring even after stride reaches zero.
  const load =
    Math.max(0, -burst) * (0.073 + 0.016 * mass) + Math.min(1, actor.flinch ?? 0) * (0.018 + 0.047 * mass);
  const sink = settle(state, 'brace', load, 22 - 4 * mass, dt);
  if (Math.abs(pitch) > 0.002) actor.pitchForward = quant(pitch, 240);
  if (Math.abs(bank) > 0.002) actor.bank = quant(bank, 240);
  if (sink > 0.002) actor.brace = quant(sink, 240);
  return !!(actor.bank || (!moving && (actor.pitchForward || actor.brace || actor.loadSide)));
}

export function followSaddle(actor, state, dt) {
  if (!actor.mounted || actor.seating != null) return false;
  const step = actor.stride ?? 0;
  const lift = actor.lift ?? step * 0.377;
  const angle = (actor.running ? 0.38 : 0.22) * lift + step * 0.058;
  actor.saddleRoll = quant(clamp(settle(state, 'roll', angle, 19, dt), 0.061), 240);
  const rise = saddleRise(actor);
  const carry = settle(state, 'seat', rise, 23, dt);
  actor.seatBob = quant(clamp(rise + clamp((carry - rise) * 0.41, 0.016), 0.081), 240);
  return !!(!step && !lift && (actor.seatBob || actor.saddleRoll));
}

export function secondaryMotion(actor, state, now, dt, wind, exposure) {
  mouth(actor, state.speech, now);
  const angle = actor.turn ?? 0;
  const step = actor.stride ?? 0;
  const lift = actor.lift ?? 0;
  const moving = !!(step || lift);
  const speed = moving ? (actor.running ? 1 : 0.62) : 0;
  const force = (actor.flinch ?? 0) * (actor.impactSide ?? 1);
  const turn = clamp(angle, 1.3);
  const time = now * 0.001 + (actor.serial % 157) * 0.141;
  if (
    actor.detailTier >= 2 &&
    (actor.gear?.[20] || actor.gear?.[11] || actor.gear?.[22] || actor.gear?.[23] || actor.mounted)
  ) {
    const yaw = Math.PI - ((actor.dir ?? 0) * Math.PI) / 4 + angle;
    const tile = 4 * ((Math.round(actor.z) + 32) * 64 + Math.round(actor.x) + 32);
    const lid = exposure?.[tile + 2];
    const outside = !(lid && (lid - 128) / 7 > actor.y + 1.23);
    const rain = outside ? Math.max(wind?.storm ?? 0, wind?.rain ?? 0, wind?.snow ?? 0) : 0;
    const east = outside ? (wind?.windX ?? 0.91 * rain) : 0,
      north = outside ? (wind?.windY ?? 0.414 * rain) : 0;
    const lateral = Math.cos(yaw) * east - Math.sin(yaw) * north;
    const front = Math.max(0, -Math.cos(yaw) * north - Math.sin(yaw) * east);
    const catches =
      !moving &&
      !actor.sitting &&
      !actor.mounted &&
      !actor.action &&
      !actor.activity &&
      !actor.warMode &&
      actor.gear?.[20] &&
      (!actor.gear[1] || !actor.gear[2]);
    const gather = quant(
      settle(
        state,
        'gather',
        catches
          ? Math.min(0.94, Math.max(0, (rain - 0.42) * 1.64)) * (0.83 + 0.17 * Math.sin(time * 1.03))
          : 0,
        8,
        dt,
      ),
      32,
    );
    if (catches && rain > 0.42 && gather > 0) actor.gather = gather;
    const cross = 0.016 * Math.sin(time * 1.72) + 0.011 * Math.cos(time * 2.15) + lateral * 0.073;
    const gust = turn * 0.187 + lift * 0.519 + step * 0.294 + force * 0.092 + cross - (actor.bank ?? 0);
    actor.drape = quant(clamp(settle(state, 'hem', gust, 13, dt), 0.255), 160);
    actor.drag = quant(
      clamp(
        settle(
          state,
          'trail',
          speed + Math.abs(turn) * 0.13 + front * 0.22 * (0.85 + 0.15 * Math.sin(time * 2.08)),
          10,
          dt,
        ),
        1,
      ),
      32,
    );
    actor.lockSway = quant(clamp(settle(state, 'lock', gust * 0.49, 19, dt), 0.113), 200);
    if (actor.gear?.[20] || actor.gear?.[22] || actor.gear?.[23]) {
      const pleat = settle(state, 'pleat', actor.drape, 10, dt);
      actor.pleat = quant(clamp(pleat - actor.drape, 0.187), 160);
    }
  }
  const settling = followSaddle(actor, state, dt);
  if (actor.gear?.[1] || actor.gear?.[2]) {
    const load = wornMass(actor);
    // Relative motion of the hands only. Solve wrists and gear from
    // the same target so a shield cannot detach from its supporting arm.
    const drive =
      step * 0.114 + turn * 0.047 - force * 0.062 + (actor.brace ?? 0) * 0.92 + (actor.loadSide ?? 0) * 0.63;
    const held = settle(state, 'held', drive, 16 - load * 5, dt);
    const lag = clamp((held - drive) * 0.81, 0.056);
    if (Math.abs(lag) > 0.002) actor.gripLag = quant(lag, 240);
  }
  const response = clamp(-0.25 * turn + 0.081 * step - 0.112 * force, 0.27);
  const counter = settle(state, 'neck', response, 17, dt);
  if (Math.abs(counter) > 0.008) actor.follow = quant(counter, 90);
  if (actor.detailTier === 3) {
    const flinch = actor.flinch ?? 0;
    actor.eyelid = quant(actor.blink ? 1 : Math.max(actor.eyelid ?? 0, flinch * 0.68), 12);
    const focus = actor.eyeShift ?? (actor.look ?? 0) * 0.09;
    const dip = actor.talking && !actor.lips ? 0.055 : 0;
    actor.eyeShift = quant(clamp(focus - turn * 0.23 + counter * 0.062, 0.36), 50);
    actor.eyeRise = quant(clamp((actor.eyeRise ?? 0) - dip - flinch * 0.136, 0.25), 40);
  }
  return !!(
    settling ||
    (!moving && actor.gripLag) ||
    actor.talking ||
    actor.flinch ||
    Math.abs(counter) > 0.01 ||
    (actor.drag && !moving) ||
    (actor.seatBob && !moving) ||
    (Math.abs(actor.pleat ?? 0) > 0.024 && !moving)
  );
}
