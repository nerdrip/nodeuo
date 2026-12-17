// ArcherAI — kite at range, fire ranged attacks. Port of ServUO
// `Mobiles/AI/ArcherAI.cs`: when the target is in melee range, step
// back; when within firing range, swing the bow; otherwise close.
//
// Config (per-mob via monsters.json `archery`):
//   { range: [4, 8],            // ideal min/max distance from target
//     swingMs: 1800,             // arrow cooldown
//     damage: [6, 12],           // arrow damage range
//     graphicId: 0x1B FE,        // arrow projectile graphic (fletcher arrow)
//     soundId: 0x223 }           // bow release sfx
//
// State: { home, targetSerial, nextSwingAt, nextStepAt, kind }.

import { sendToClientsNear } from '../../_spatial.js';
import { formation } from './_warband.js';
import { approach, closeAttack, distance, face, focus, isHumanoid, retreat } from './_pursuit.js';

/** @param {import('@uo/server/src/scripts.js').ScriptAPI} api */
export default function register(api) {
  if (!api.ai || !api.combat || !api.protocol || !api.monsters) {
    api.log?.('npc/archer-ai: missing api deps; skipping');
    return () => {};
  }
  const FALLBACK = {
    name: 'an archer',
    body: 0x0190,
    hue: 0,
    hp: 75,
    aggroRange: 12,
    attackInterval: 1500,
    archery: {
      range: [4, 9],
      swingMs: 1800,
      damage: [6, 14],
      graphicId: 0x1bfe,
      soundId: 0x223,
    },
  };
  const cfgFor = (kind) => api.monsters.get(kind) ?? FALLBACK;

  api.ai.registerBehavior({
    name: 'archer',
    initState() {
      return { kind: null, targetSerial: 0, nextSwingAt: 0, nextStepAt: 0, home: null };
    },
    tick(ctx, mob, state) {
      const cfg = cfgFor(state.kind ?? mob.kind);
      const now = ctx.now;
      const archery = cfg.archery ?? FALLBACK.archery;
      const [minR, maxR] = archery.range ?? [4, 9];
      const target = focus(api, ctx, mob, state, cfg, 12);
      if (formation(api, ctx, mob, state, target, 'shoot')?.moved || !target) return;
      if (now < (state.focusAt ?? -Infinity) + 500) {
        face(ctx, mob, target);
        return;
      }
      const dist = distance(mob, target);
      if (dist > maxR) {
        approach(api, ctx, mob, state, target);
        return;
      }
      if (dist < minR) {
        if (retreat(api, ctx, mob, state, target)) return;
        // A cornered archer cannot backpedal through a wall. Defend at
        // contact, otherwise take the short shot instead of freezing.
        if (dist <= 1) {
          closeAttack(api, ctx, mob, state, cfg, target, 'nextSwingAt');
          return;
        }
      }
      if (now >= (state.nextSwingAt ?? 0)) {
        state.nextSwingAt = now + (cfg.archery?.swingMs ?? cfg.attackInterval ?? archery.swingMs ?? 1800);
        face(ctx, mob, target);
        api.combat.animate?.(ctx.world, mob, isHumanoid(mob) ? 18 : 4);
        const fxPkt = api.protocol.graphicalEffect?.({
          kind: api.protocol.EffectKind?.Moving ?? 0,
          from: mob.serial,
          to: target.serial,
          itemId: archery.graphicId ?? 0x1bfe,
          fromX: mob.x,
          fromY: mob.y,
          fromZ: mob.z,
          toX: target.x,
          toY: target.y,
          toZ: target.z,
          fixedDirection: false,
          explodes: false,
          hue: 0,
          blendMode: 0,
          speed: 5,
          duration: 0,
        });
        if (fxPkt) {
          sendToClientsNear(api, mob, fxPkt);
        }
        if (archery.soundId) api.combat.playSoundNear?.(ctx.world, mob, archery.soundId);
        const [lo, hi] = cfg.archery?.damage ?? [cfg.dmgMin ?? 6, cfg.dmgMax ?? 14];
        const dmg = lo + Math.floor(Math.random() * (hi - lo + 1));
        // Use the same skill/attribute/weapon hit formula as player combat.
        // This keeps custom archer templates and debuffs meaningful instead
        // of giving every ranged NPC an unconditional flat 75% roll.
        const hit = api.combat.rollHit
          ? api.combat.rollHit(ctx.world, mob, target)
          : Math.random() < (api.combat.hitChance?.(mob, target) ?? 0.75);
        if (hit && api.combat.damage) {
          api.combat.damage(ctx.world, target, dmg, { attacker: mob, damageType: 'physical', ranged: true });
        }
      }
    },
  });

  return () => api.ai.unregisterBehavior('archer');
}
