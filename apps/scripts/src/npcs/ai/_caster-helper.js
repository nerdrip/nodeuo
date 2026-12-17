// Spell schools use the same pursuit, facing, recovery and casting rules.
// A school can provide its own book, preferred distance and self-care hook.
import { sendToClientsNear } from '../../_spatial.js';
import { formation } from './_warband.js';
import { approach, closeAttack, distance, face, focus, isHumanoid, retreat } from './_pursuit.js';

// A healthy foe merits a cheap opener. As its health drops, spend more
// mana. No sorting or copying the spellbook on every pulse.
function pickSpell(spells, mana, target) {
  const fraction = target.hp / Math.max(1, target.hpMax ?? target.hp);
  const fractionOfPower = fraction > 0.8 ? 0 : fraction > 0.5 ? 0.45 : fraction > 0.2 ? 0.75 : 1;
  let min = Infinity,
    max = -Infinity;
  for (const spell of spells) {
    if ((spell.mana ?? 0) > mana) continue;
    const power = spell.damage?.[1] ?? 12;
    if (power <= 0) continue;
    min = Math.min(min, power);
    max = Math.max(max, power);
  }
  if (!Number.isFinite(min)) return null;
  const desired = min + (max - min) * fractionOfPower;
  let best = null,
    score = Infinity;
  for (const spell of spells) {
    if ((spell.mana ?? 0) > mana) continue;
    const power = spell.damage?.[1] ?? 12;
    const deviation = Math.abs(desired - power);
    if (power > 0 && (deviation < score || (deviation === score && spell.mana < best.mana))) {
      score = deviation;
      best = spell;
    }
  }
  return best;
}

function cast(api, ctx, mob, target, spell) {
  mob.mana = Math.max(0, (mob.mana ?? 0) - (spell.mana ?? 0));
  face(ctx, mob, target);
  api.combat.animate(ctx.world, mob, spell.castAnim ?? (isHumanoid(mob) ? 0x10 : 12));
  if (spell.graphicId !== 0 || spell.name === 'Lightning') {
    const lightning = spell.graphicId === 0;
    const fx = api.protocol.huedEffect({
      kind: lightning ? (api.protocol.EffectKind?.Lightning ?? 1) : (api.protocol.EffectKind?.Moving ?? 0),
      from: lightning ? target.serial : mob.serial,
      to: target.serial,
      itemId: spell.graphicId ?? 0x36e4,
      fromX: mob.x,
      fromY: mob.y,
      fromZ: mob.z,
      toX: target.x,
      toY: target.y,
      toZ: target.z,
      speed: spell.fxSpeed ?? 7,
      duration: 0,
      fixedDirection: 1,
      explodes: spell.explodes ?? 0,
      hue: spell.hue ?? 0,
      renderMode: spell.blend ?? 0,
    });
    sendToClientsNear(api, mob, fx);
  }
  if (spell.soundId != null) {
    const snd = api.protocol.playSound({ soundId: spell.soundId, x: target.x, y: target.y, z: target.z });
    sendToClientsNear(api, target, snd);
  }
  const [lo, hi] = spell.damage ?? [6, 12];
  const dmg = lo + Math.floor(Math.random() * Math.max(1, hi - lo + 1));
  const dealt = api.combat.damage(ctx.world, target, dmg, mob);
  const effect = spell.effect;
  if (!effect || dealt === 0 || target.ghost || target.hp <= 0) return;
  if (effect.name === 'poison' && api.poison?.applyPoison) {
    api.poison.applyPoison(target, effect.data?.level ?? 0, mob);
  } else {
    api.statusEffects?.apply?.(target, {
      name: effect.name,
      durationMs: effect.durationMs ?? 8000,
      data: { ...effect.data },
    });
  }
}

export function registerCasterBehavior(api, opts) {
  const { name, spellsField, fallbackSpells, castIntervalMs = 3000, idealRange = 5, preCast } = opts;
  const path = spellsField.split('.');
  function book(cfg) {
    let current = cfg;
    for (const key of path) current = current?.[key];
    if (Array.isArray(current)) return current;
    // Some original templates declare spells directly and numeric Magery.
    return Array.isArray(cfg.spells) ? cfg.spells : fallbackSpells;
  }

  api.ai.registerBehavior({
    name,
    initState() {
      return { kind: null, targetSerial: 0, nextCastAt: 0, nextStepAt: 0, home: null };
    },
    tick(ctx, mob, state) {
      const cfg = api.monsters?.get(state.kind ?? mob.kind) ?? {};
      const now = ctx.now;
      const target = focus(api, ctx, mob, state, cfg, 10);
      const squad = formation(api, ctx, mob, state, target, 'cast');
      if (!target || squad?.moved) return;
      if (now < (state.focusAt ?? -Infinity) + 500) {
        face(ctx, mob, target);
        return;
      }
      const ready = now >= (state.nextCastAt ?? 0);
      if (ready && preCast?.(mob, target, ctx, state, squad?.patient)) {
        state.nextCastAt = now + (opts.recoveryMs ?? castIntervalMs);
        return;
      }
      const spell = pickSpell(book(cfg), mob.mana ?? 0, target);
      if (!spell) {
        closeAttack(api, ctx, mob, state, cfg, target, 'nextCastAt');
        return;
      }
      const range = cfg.spellRange ?? (idealRange === 1 ? 1 : name === 'mage' ? 8 : 9);
      const dist = distance(mob, target);
      // A stream or a fence can block walking without blocking the spell.
      if (dist > Math.min(range, idealRange + 1) && approach(api, ctx, mob, state, target)) return;
      if (dist < idealRange - 1 && retreat(api, ctx, mob, state, target)) return;
      if (ready && dist <= range) {
        cast(api, ctx, mob, target, spell);
        state.nextCastAt = now + (cfg.castInterval ?? castIntervalMs);
      }
    },
  });
  return () => api.ai.unregisterBehavior(name);
}
