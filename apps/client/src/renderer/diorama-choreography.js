import { canRenderWearables } from '../shared/bodies.js';
import { gestureKind } from './diorama-figures.js';
import { GUARD_MS } from './diorama-contact.js';
import { schoolFor, schoolTint } from './diorama-schools.js';

// A cast animation is a wind-up. The server may not send a target cursor
// for several seconds. Only an effect packet can spawn the actual spell.
const inks = {
  fire: 0xff8430,
  frost: 0x7bcfff,
  restore: 0x67e9b5,
  poison: 0x9fd444,
  arcane: 0xc499ff,
};
export function spellStyle(id) {
  if ([5, 18, 28, 43, 51, 55].includes(id)) return 'fire';
  if ([4, 11, 25, 29, 59].includes(id)) return 'restore';
  if ([20, 39].includes(id)) return 'poison';
  if ([30, 42, 49].includes(id)) return 'frost';
  return 'arcane';
}

export function choreography(world) {
  const actors = new Map();
  let intent,
    revision = 0;
  function set(serial, kind, now, options = {}) {
    if (!serial || !kind) return;
    const previous = actors.get(serial);
    const me = serial === world.player?.serial;
    const m = me ? world.player : world.mobiles?.get(serial);
    if (!m || m.dead || (m.hidden && !me) || (m.map ?? world.mapId) !== world.mapId) return;
    if (previous?.owner === m && previous.end > now) {
      // A combatant can be hit and attack in the same server tick.
      if (kind === 'hit' && previous.kind !== 'hit') return;
      if (kind === previous.kind && now - previous.start < 100 && !options.release) return;
    }
    const ink = kind === 'cast' && me && intent?.until >= now ? intent : null;
    const duration =
      kind === 'cast'
        ? options.release
          ? 470
          : ink
            ? 3000
            : 810
        : kind === 'attack'
          ? 630
          : kind === 'archery'
            ? 720
            : kind === 'block' || kind === 'dodge'
              ? GUARD_MS
              : 345;
    if (actors.size >= 96 && !actors.has(serial)) {
      for (const id of actors.keys())
        if (id !== world.player?.serial) {
          actors.delete(id);
          break;
        }
    }
    actors.set(serial, {
      kind,
      owner: m,
      start: now,
      end: now + duration,
      map: world.mapId,
      tint: schoolTint[options.school] ?? options.tint ?? ink?.tint ?? inks[options.style],
      school: options.school ?? ink?.school,
      hold: !!ink && !options.release,
      release: !!options.release,
    });
    revision++;
  }
  function pose(serial, now) {
    const p = actors.get(serial);
    if (!p) return null;
    const me = serial === world.player?.serial;
    const owner = me ? world.player : world.mobiles?.get(serial);
    if (
      owner !== p.owner ||
      owner.dead ||
      (!me && owner.hidden) ||
      now >= p.end ||
      p.map !== world.mapId ||
      (owner.map ?? p.map) !== p.map
    ) {
      actors.delete(serial);
      return null;
    }
    const elapsed = Math.max(0, now - p.start);
    let t = elapsed / (p.end - p.start);
    if (p.hold) {
      const wind = Math.min(1, elapsed / 455);
      t = 0.335 * wind * (2 - wind) + 0.011 * Math.sin(elapsed / 120);
      if (!p.awaitReply) {
        const k = Math.min(1, (p.end - now) / 135);
        t *= k * k * (3 - 2 * k);
      }
    }
    if (p.release) t = 0.37 + 0.63 * t;
    return { kind: p.kind, t, tint: p.tint, hold: p.hold, release: p.release, school: p.school };
  }
  function prepare(id) {
    if (!Number.isInteger(id) || id < 1) return;
    const style = spellStyle(id);
    const school = schoolFor(id);
    const tint = schoolTint[school] ?? (id === 18 ? 0xed973e : inks[style]);
    intent = { id, style, tint, school, until: performance.now() + 4200 };
  }
  function cursor() {
    const now = performance.now(),
      me = world.player?.serial;
    if (!intent || intent.cleared || now > intent.until) return;
    if (!actors.get(me)?.hold) set(me, 'cast', now);
    const p = actors.get(me);
    if (p?.hold) intent.until = p.end = now + 15000;
  }
  function cancel(pick) {
    const now = performance.now(),
      p = actors.get(world.player?.serial);
    if (p?.hold) {
      p.end = Math.min(p.end, now + 135);
      p.awaitReply = pick !== null;
    }
    // A real cancellation is explicit null. Legacy callers can omit the
    // pick and still match a subsequent missile from the local character.
    if (pick === null) intent = null;
    if (intent) {
      intent.cleared = true;
      intent.pick = pick;
      intent.until = Math.min(intent.until, now + 550);
    }
  }
  function interrupt() {
    intent = null;
    const me = world.player?.serial;
    if (actors.get(me)?.hold) {
      actors.delete(me);
      revision++;
    }
  }
  function release(e, style, tint) {
    const now = performance.now(),
      me = world.player?.serial;
    if (!me) return;
    const explicit = schoolFor(e.spellId);
    // For a missile the source is unambiguous. Never consume a local
    // held cursor just because another caster used the same target.
    if (e.type === 0 && e.sourceSerial !== me) {
      if (explicit && e.sourceSerial) {
        const owner = world.mobiles?.get(e.sourceSerial);
        if (owner && canRenderWearables(owner.body)) {
          set(e.sourceSerial, 'cast', now, { release: true, school: explicit, style, tint });
        }
      }
      return explicit;
    }
    // For classic stationary effects the "source" can be the affected
    // mobile or tile. Restrict correlation to a short, matching reply.
    const pick = intent?.pick;
    const aimed =
      e.type !== 0 &&
      pick &&
      (pick.serial
        ? (e.targetSerial || e.sourceSerial) === pick.serial
        : e.sx === pick.x && e.sy === pick.y && Math.abs(e.sz - pick.z) < 8);
    const prepared =
      intent?.until > now &&
      (aimed || e.sourceSerial === me || (!e.sourceSerial && e.targetSerial === me && e.type !== 0));
    const bolt = e.type === 0 && e.sourceSerial === me;
    if (!prepared && !bolt) return;
    const p = actors.get(me);
    if (p?.release && p.end > now && !prepared) return;
    const school = explicit ?? (prepared ? intent.school : undefined);
    set(me, 'cast', now, { release: true, style, school, tint });
    intent = null;
    return school;
  }
  function animation({ serial, action, staticFrame }) {
    if (staticFrame != null || !world.player) return;
    const m = serial === world.player.serial ? world.player : world.mobiles?.get(serial);
    if (!m) return;
    const human = !m.body || canRenderWearables(m.body);
    const kind =
      typeof action === 'string' || human
        ? gestureKind(action)
        : [4, 5, 6].includes(action)
          ? 'attack'
          : action === 12
            ? 'cast'
            : null;
    if (kind) set(serial, kind, performance.now());
    return kind;
  }
  return {
    prepare,
    cursor,
    cancel,
    interrupt,
    release,
    animation,
    pose,
    set,
    get revision() {
      return revision;
    },
    get active() {
      return actors.has(world.player?.serial);
    },
    clear() {
      actors.clear();
      intent = null;
      revision++;
    },
  };
}
