// The same decoded UO events feed both cameras. Positions are kept in
// absolute shard coordinates until upload, including during terrain swaps.
import { paintCombat } from './diorama-combat-cues.js';
import { bus } from '../core/event-bus.js';
import { family } from './diorama-species.js';
import { dragonMouth } from './diorama-bestiary.js';
import { spellInk, paintSignature, paintBreath, addBurst } from './diorama-sorcery.js';
import { paintBolt, paintStorm, paintSwing, paintContact, pathPoint } from './diorama-impact.js';
import { GUARD_CONTACT_MS, GUARD_MS, incomingBearing } from './diorama-contact.js';
import { swingStyle } from './diorama-action.js';
import { choreography } from './diorama-choreography.js';
import { mobilePosition } from './diorama-walk.js';
import { archeryItem } from './diorama-wardrobe.js';
import { paintArcana, phaseChange } from './diorama-arcana.js';
import { paintSchool, paintChannel, schoolFor, schoolLight } from './diorama-schools.js';
const TAU = Math.PI * 2;
const colours = {
  fire: [1, 0.34, 0.055],
  frost: [0.24, 0.58, 1],
  restore: [0.48, 1, 0.62],
  poison: [0.53, 0.81, 0.21],
  arcane: [0.67, 0.43, 1],
  hit: [1, 0.47, 0.12],
  swing: [0.74, 0.72, 0.61],
  archery: [1, 0.786, 0.524],
};
function palette(id) {
  if ([0x36bd, 0x36b0, 0x36e4, 0x36d4, 0x36fe, 0x3709, 0x398c].includes(id)) return 'fire';
  if ([0x3728, 0x376a, 0x376a + 1, 0x373a].includes(id)) return 'restore';
  if ([0x374a, 0x374b].includes(id)) return 'poison';
  if ([0x3779, 0x37cc, 0x3818].includes(id)) return 'frost';
  return 'arcane';
}
const between = (a, b, t) => a + (b - a) * t;
const mix = (a, b, t) => [between(a[0], b[0], t), between(a[1], b[1], t), between(a[2], b[2], t)];
export function createDioramaEffects(world, events = bus, stage = null) {
  const queue = [],
    buffer = new Float32Array(2200 * 8);
  const entity = (serial) =>
    serial && (serial === world.player?.serial ? world.player : world.mobiles?.get(serial));
  const visible = (m) => !m || ((!m.hidden || m === world.player) && (m.map ?? world.mapId) === world.mapId);
  const point = (serial, x, y, z) => {
    const m = entity(serial);
    if (!visible(m)) return null;
    if (m) {
      const p = mobilePosition(m);
      return [p.x, p.z / 7 + (m.isMounted || m.equipment?.has?.(25) ? 1.89 : 1.04), p.y];
    }
    if (![x, y, z ?? 0].every(Number.isFinite) || (!x && !y)) return null;
    return [x, (z ?? 0) / 7 + 0.6, y];
  };
  function add(type, source, target, style, ms, options = {}) {
    if (!source || !target || !world.player) return;
    if (
      Math.min(
        ...[source, target].map((v) =>
          Math.max(Math.abs(v[0] - world.player.x), Math.abs(v[2] - world.player.y)),
        ),
      ) > 22
    )
      return;
    const now = performance.now();
    const me = world.player.serial;
    const local = options.local ?? (options.caster === me || options.follow === me);
    if (queue.length >= 22) {
      // Protect outgoing spells and incoming hits, including when a whole
      // volley arrives between draws. Keep FIFO order within each class.
      const drop = queue.findIndex(q => !q.local || now >= q.start + q.ms);
      if (drop < 0 && !local) return;
      queue.splice(Math.max(0, drop), 1);
    }
    const e = {
      type,
      source,
      target,
      style,
      ms,
      ...options,
      local,
      originator: entity(options.caster),
      recipient: entity(options.follow),
      start: now + (options.delay ?? 0),
      map: world.mapId,
    };
    queue.push(e);
    return e;
  }
  const actions = choreography(world);
  const release = (e, style, signature) => {
    const ink = signature?.ink;
    const tint = ink
      ? (Math.round(ink[0] * 255) << 16) | (Math.round(ink[1] * 255) << 8) | Math.round(ink[2] * 255)
      : undefined;
    const local = actions.release(e, style, tint);
    return schoolFor(e.spellId) ?? local;
  };
  let attackTarget, phase;
  let hadArcana = false;
  const hasArcana = () => !!(phase || stage?.cues.size || stage?.surfaces.size);
  const isArcher = (m) => archeryItem(m?.equipment?.get?.(1)) || archeryItem(m?.equipment?.get?.(2));
  function trail(attacker, defender, delay = 0) {
    if (!attacker || !defender) return;
    const a = point(attacker),
      b = point(defender);
    if (!a || !b) return;
    // Swing and actor animation may announce the same release. Consume
    // one visual cue without inventing a hit or sending any action.
    const now = performance.now();
    if (
      queue.some(
        (e) =>
          e.type === 'archery' &&
          e.caster === attacker &&
          e.follow === defender &&
          e.start > now - 165 &&
          e.source[0] === a[0] &&
          e.source[2] === a[2],
      )
    )
      return;
    a[1] += 0.294;
    add('archery', a, b, 'archery', 246 + Math.min(390, Math.hypot(a[0] - b[0], a[2] - b[2]) * 34), {
      follow: defender,
      caster: attacker,
      delay,
    });
  }
  function melee(attacker, defender, action) {
    const now = performance.now();
    const recent = queue.findLast((q) => q.type === 'swing' && q.caster === attacker && q.start > now - 165);
    if (recent && (action != null || recent.follow === defender)) {
      if (action != null) recent.action = action;
      return;
    }
    if (!attacker || !defender) return;
    const a = point(attacker),
      b = point(defender);
    if (!a || !b || Math.hypot(a[0] - b[0], a[2] - b[2]) > 3.1) return;
    add('swing', a, b, 'swing', 438, { caster: attacker, follow: defender, delay: 74, action });
  }
  const clear = () => {
    queue.length = 0;
    actions.clear();
    attackTarget = phase = null;
    hadArcana = false;
  };
  const offs = [
    events.on('world:live-events', (payload) => {
      if (stage?.enabled !== false) phase = phaseChange(payload, world.player, world.mapId, phase);
    }),
    events.on('diorama:spell', ({ id }) => actions.prepare(id)),
    events.on('target:active', actions.cursor),
    events.on('target:cleared', actions.cancel),
    // A disturbed cast can end before the shard even issues a cursor.
    // Other shards and locales still have the ordinary pose timeout.
    events.on('message:journal', (e) => {
      if (e?.serial !== 0xffffffff || e.type !== 1) return;
      if (e.text === 'Your spell was disrupted.' || e.text === 'The spell fizzles.') actions.interrupt();
    }),
    events.on('player:ghost', ({ dead }) => {
      if (dead) clear();
    }),
    events.on('diorama:attack-target', (e) => {
      attackTarget = e.serial;
    }),
    events.on('target:attack-changed', (e) => {
      attackTarget = e?.serial;
    }),
    events.on('fx:graphic', (e) => {
      if (!e || e.type === 4) return;
      // The stage owns the validated footprint and its lifetime in both
      // cameras. Never draw a generic impact at a rejected cue's coordinates.
      if (e.sceneCue || e.stage) return;
      if (!visible(entity(e.sourceSerial)) || !visible(entity(e.targetSerial))) return;
      const a = point(e.sourceSerial, e.sx, e.sy, e.sz),
        b = point(e.targetSerial, e.tx, e.ty, e.tz);
      const id = e.graphic & 65535;
      const local = e.sourceSerial === world.player?.serial || e.targetSerial === world.player?.serial;
      if (e.type === 0) {
        if (!a || !b) return;
        if ([0xf3f, 0x1bfb, 0x1bfe].includes(id) && e.targetSerial && e.sourceSerial) {
          trail(e.sourceSerial, e.targetSerial);
          return;
        }
        const style = e.hue === 0x40 ? 'poison' : e.hue === 0x80 ? 'frost' : palette(id);
        const sig = e.hue || e.renderMode ? spellInk(e, colours[style]) : undefined;
        const school = release(e, style, sig);
        const length = Math.hypot(a[0] - b[0], a[2] - b[2]);
        const mob = world.mobiles?.get(e.sourceSerial);
        if (
          mob &&
          length > 0.6 &&
          ['fire', 'frost', 'poison'].includes(style) &&
          family(mob.body, mob.name, mob.visualKey) === 'dragon'
        ) {
          actions.set(e.sourceSerial, 'attack', performance.now());
          add('breath', a, b, style, 880 + Math.min(450, length * 37), {
            follow: e.targetSerial,
            caster: e.sourceSerial,
          });
          return;
        }
        if (e.sourceSerial === world.player?.serial) a[1] += 0.31;
        add('bolt', a, b, style, Math.min(1290, 656 + length * 55), {
          follow: e.targetSerial,
          caster: e.sourceSerial,
          school,
          signature: sig,
        });
      } else if (e.type === 1 || id === 0x3779) {
        const school = release(e, 'frost');
        add('storm', a ?? b, a ?? b, 'frost', 755, { school, follow: a ? e.sourceSerial : e.targetSerial, local });
      } else {
        const hit = e.type === 3 && e.targetSerial ? (b ?? a) : (a ?? b);
        if (!hit) return;
        const signature = spellInk(e, colours[palette(id)]);
        const school = release(e, palette(id), e.hue ? signature : undefined);
        if (hit && signature && e.type === 2) hit[1] += 0.44;
        add('aura', hit, hit, palette(id), Math.min(2000, Math.max(400, (e.duration || 15) * 50)), {
          follow: e.type === 3 ? e.targetSerial || e.sourceSerial : 0,
          local,
          signature,
          school,
        });
      }
    }),
    events.on('damage:apply', (e) => {
      const at = point(e.serial);
      if (Number.isFinite(e.amount) && e.amount > 0 && at) {
        add('hit', at, at, 'hit', 490, { follow: e.serial, amount: e.amount, bearing: incomingBearing(world, e) });
        actions.set(e.serial, 'hit', performance.now());
      }
    }),
    events.on('combat:swing', (e) => {
      const own = e.attacker === world.player?.serial;
      if (own) attackTarget = e.defender;
      const ranged = isArcher(own ? world.player : world.mobiles?.get(e.attacker));
      if (ranged) trail(e.attacker, e.defender, 340);
      else melee(e.attacker, e.defender);
      actions.set(e.attacker, ranged ? 'archery' : 'attack', performance.now());
    }),
    events.on('anim:custom', (e) => {
      const kind = actions.animation(e);
      if (kind === 'block') {
        const p = point(e.serial);
        add('guard', p, p, 'swing', GUARD_MS - GUARD_CONTACT_MS, { follow: e.serial, delay: GUARD_CONTACT_MS });
      }
      if (kind === 'attack') melee(e.serial, e.serial === world.player?.serial ? attackTarget : 0, e.action);
      if (e.serial !== world.player?.serial) return;
      if (kind === 'archery') trail(e.serial, attackTarget, 365);
    }),
    events.on('player:teleported', clear),
    events.on('player:map', clear),
    events.on('net:session-reset', clear),
  ];
  function frame(origin, now, reduced = false, travellers = [], playerFigure, combat) {
    const tells =
      combat &&
      world.mapId === origin.map &&
      paintCombat({
        ...combat,
        world,
        player: playerFigure,
        actors: travellers,
        now,
        pose: actions.pose,
        still: reduced,
        buffer,
        start: 0,
      });
    let size = tells?.offset ?? 0;
    let limit = buffer.length;
    const sceneReserve = hasArcana() ? 160 * 8 : 0;
    let light = [0, 0, 0, 0];
    let impactBearing;
    const bursts = [];
    let skyFlash = 0;
    const local = (a) => [a[0] - origin.ox, a[1] - origin.height / 7, a[2] - origin.oz];
    function emit(p, c, width, intensity) {
      if (size >= limit || intensity <= 0) return;
      buffer[size++] = p[0];
      buffer[size++] = p[1];
      buffer[size++] = p[2];
      buffer[size++] = c[0];
      buffer[size++] = c[1];
      buffer[size++] = c[2];
      buffer[size++] = width;
      buffer[size++] = intensity;
    }
    for (let k = queue.length - 1; k >= 0; k--) {
      const e = queue[k],
        t = Math.max(0, (now - e.start) / e.ms);
      if (
        t >= 1 ||
        e.map !== origin.map ||
        (e.originator && (e.originator !== entity(e.caster) || !visible(e.originator))) ||
        (e.recipient && (e.recipient !== entity(e.follow) || !visible(e.recipient)))
      ) {
        queue.splice(k, 1);
        continue;
      }
      // Reserve a small share for every older trail. A full-size school
      // glyph must never erase the leading particles of an earlier volley.
      limit = buffer.length - sceneReserve - k * 52 * 8;
      if (size >= limit || now < e.start) continue;
      const target = e.recipient ? point(e.follow) : e.target;
      const source = e.originator && (e.type === 'breath' || e.type === 'swing') ? point(e.caster) : e.source;
      if (!source || !target) continue;
      const a = local(source),
        b = local(target);
      const c = e.signature?.ink ?? schoolLight[e.school] ?? colours[e.style],
        fade = Math.min(1, (1 - t) * 4);
      // The short-range missile light, source and contact can all reach
      // a face at once. Attenuate the overlapping lobes, not the hue.
      const short = e.type === 'bolt' ? Math.min(1, 0.27 + Math.hypot(a[0] - b[0], a[2] - b[2]) * 0.138) : 1;
      const at =
        e.type === 'bolt' ? pathPoint(a, b, Math.min(1, t / 0.705)) : e.type === 'archery' ? mix(a, b, t) : b;
      if (reduced) {
        emit(at, c, 0.4, 0.6 * fade);
        continue;
      }
      if (e.type === 'breath') {
        const caster = travellers.find((m) => m.serial === e.caster && m.species === 'dragon');
        const beam = paintBreath(emit, a, b, t, c, e.style !== 'fire', caster && dragonMouth(caster));
        for (const p of beam) addBurst(bursts, p, c, fade * Math.min(2.4, t * 12));
        continue;
      }
      if (e.type === 'storm') skyFlash = Math.max(skyFlash, Math.max(0, 0.27 - Math.abs(t - 0.25) * 1.6));
      if (e.type === 'bolt' || e.type === 'storm' || e.type === 'aura') {
        addBurst(
          bursts,
          at,
          schoolLight[e.school] ?? c,
          short * fade * (e.school ? 1.79 : (e.signature?.glow ?? 1.32)),
        );
      }
      // Emit a sigil only on a real effect, never on a requested or held
      // spell. Leave the leading particle of moving spells to paintBolt.
      if (e.school && e.type !== 'bolt') {
        paintSchool(emit, b, e.school, t, fade, c);
        // A non-magery school replaces the anonymous swirl. A configured
        // hue or signature still gets its own effect on top.
        if (e.type === 'aura' && !e.signature && e.school !== 'magery') continue;
      }
      if (e.signature && e.type === 'aura') {
        // A school glyph may already fill this effect's share of a volley.
        if (size < limit) paintSignature(emit, b, e.signature, t, fade);
        continue;
      }
      if (e.type === 'archery') {
        for (let i = 0; i < 20; i++) {
          const u = Math.max(0, t - i * 0.005);
          const p = mix(a, b, u);
          p[1] += 0.142 * Math.sin(Math.PI * u);
          emit(p, i > 15 ? colours.swing : c, i === 0 ? 0.077 : 0.042, fade * (1 - i * 0.035));
        }
        continue;
      }
      if (e.type === 'swing') {
        const owner =
          playerFigure?.serial === e.caster ? playerFigure : travellers.find((m) => m.serial === e.caster);
        const style =
          e.action != null
            ? swingStyle(e.action, owner?.gear)
            : (owner?.style ?? swingStyle(null, owner?.gear));
        paintSwing(emit, a, b, t, fade, style, owner);
        continue;
      }
      if (e.type === 'guard' || e.type === 'hit') {
        if (e.type === 'hit' && e.follow === world.player?.serial && impactBearing === undefined)
          impactBearing = e.bearing ?? null;
        const owner =
          playerFigure?.serial === e.follow
            ? playerFigure
            : (travellers.find((m) => m.serial === e.follow) ?? {
                serial: e.follow,
                dir: e.recipient?.direction ?? e.recipient?.dir,
              });
        const glint = paintContact(emit, b, t, fade, owner, e.amount, e.type === 'guard', e.bearing);
        if (glint) addBurst(bursts, glint.centre, glint.tip, glint.power);
        continue;
      }
      if (!light[3] || e.type === 'bolt')
        light = [
          ...at,
          (e.style === 'fire' ? 1 : -1) *
            fade *
            (e.type === 'bolt' ? short * (e.school || e.signature ? 0.68 : 1.55) : 3.1),
        ];
      if (e.type === 'bolt') {
        paintBolt(emit, a, b, at, c, t, fade, e.style === 'fire');
        if (size < limit && (e.school || e.signature))
          paintChannel(emit, a, b, at, e.school, e.signature, t, fade, c);
        if (size < limit && e.signature && t >= 0.705)
          paintSignature(emit, b, e.signature, (t - 0.705) / 0.295, fade);
        if (size < limit && e.school && t < 0.705) {
          paintSchool(emit, a, e.school, t / 0.705, 0.69, c);
          addBurst(bursts, a, schoolLight[e.school] ?? c, short * 0.91 * (1 - t / 0.705));
        }
      } else if (e.type === 'storm') {
        if (size < limit) paintStorm(emit, at, c, t, fade);
      } else if (e.type === 'aura') {
        for (let i = 0; i < 70 && size < limit; i++) {
          const ph = (i * 0.618 + t) % 1;
          const rad = 0.45 + 0.15 * Math.sin(i * 8 + t * 4);
          const angle = i * 2.4 + t * 4;
          const y = -0.92 + 2.35 * ph;
          const p = [at[0] + rad * Math.cos(angle), at[1] + y, at[2] + rad * Math.sin(angle)];
          emit(p, c, 0.096, fade * (1 - ph) * 1.6);
        }
        for (let i = 0; i < 104 && size < limit; i++) {
          const theta = (TAU * i) / 104 + t,
            rad = 0.65 + 0.11 * Math.cos(6 * theta + t * 4);
          emit(
            [at[0] + Math.cos(theta) * rad, at[1] - 0.74, at[2] + Math.sin(theta) * rad],
            c,
            0.157,
            fade * 0.62,
          );
          if (i % 2 === 0 && e.style === 'restore') {
            const s = theta - 2.5 * t;
            emit(
              [at[0] + Math.cos(s) * 0.356, at[1] - 0.813 + 1.972 * (i / 104), at[2] + Math.sin(s) * 0.356],
              c,
              0.067,
              fade * 0.588,
            );
          }
        }
      }
    }
    limit = buffer.length;
    if (phase && (now >= phase.expires || phase.map !== world.mapId || stage?.enabled === false))
      phase = null;
    hadArcana = hasArcana();
    if (hadArcana && size < buffer.length) {
      size = paintArcana(stage, phase, origin, now, reduced, buffer, size, bursts);
    }
    if (!reduced)
      for (const m of travellers) {
        if (!m.enrage || m.fall != null || size >= buffer.length || bursts.length >= 4) continue;
        const { mouth } = dragonMouth(m);
        const ink = m.trait === 'ice' || m.body === 180 ? colours.frost : colours.fire;
        const clock = now * 0.001 + m.serial * 7.37;
        addBurst(bursts, mouth, ink, (0.82 + 0.19 * Math.cos(clock * 4)) * m.enrage);
        for (let i = 0; i < m.enrage * 17; i++) {
          const f = (i * 0.618 + clock * 0.82) % 1,
            a = i * 2.4 + f * 0.42;
          const r = 0.7 + f * 0.82;
          emit(
            [m.x + r * Math.sin(a), m.y + 0.07 + f * f * 1.52, m.z + r * Math.cos(a)],
            ink,
            0.071,
            (1 - f) * 0.88,
          );
        }
      }
    const me = world.player?.serial;
    const pose = actions.pose(me, now);
    const motion = reduced ? null : pose;
    if (motion?.kind === 'hit' && impactBearing) motion.bearing = impactBearing;
    return {
      data: buffer.subarray(0, size),
      light,
      motion,
      bursts,
      skyFlash,
      combatCues: tells?.combatCues ?? 0,
      castCues: tells?.castCues ?? 0,
    };
  }
  return {
    get active() {
      // Draw once after the last projection disappears to clear the framebuffer.
      return actions.active || queue.length > 0 || hadArcana || hasArcana();
    },
    pose: actions.pose,
    get revision() {
      return actions.revision;
    },
    frame,
    dispose() {
      clear();
      for (const off of offs) off();
    },
  };
}
