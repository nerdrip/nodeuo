// Ordinary magery uses the same book and pursuit code as the other schools.
import { registerCasterBehavior } from './_caster-helper.js';
import { face, isHumanoid, retreat } from './_pursuit.js';
import { sendToClientsNear } from '../../_spatial.js';

const spells = [
  { name: 'Magic Arrow', mana: 6, damage: [3, 7], soundId: 0x1e5, graphicId: 0x36e4, fxSpeed: 7 },
  { name: 'Fireball', mana: 9, damage: [6, 12], soundId: 0x15e, graphicId: 0x36d4, fxSpeed: 5 },
];

export default function register(api) {
  if (!api.ai || !api.combat || !api.protocol || !api.monsters) return () => {};
  return registerCasterBehavior(api, {
    name: 'mage',
    recoveryMs: 1500,
    spellsField: 'magery.spells',
    fallbackSpells: spells,
    preCast(mob, target, ctx, state, patient) {
      if (!mob.hpMax || !(mob.mana >= 11)) return false;
      if (mob.hp < 0.2 * mob.hpMax && !mob.poisoned && !(mob._mortalStrikeUntil > ctx.now)) {
        mob._fleeingUntil = ctx.now + 3000;
        retreat(api, ctx, mob, state, target);
        patient = mob;
      } else if (patient) {
        state.tactic = 'heal ally';
        face(ctx, mob, patient);
      } else return false;
      mob.mana -= 11;
      patient.hp = Math.min(patient.hpMax, patient.hp + 25 + Math.floor(Math.random() * 11));
      ctx.world.markMobileVitals?.(patient);
      if (patient !== mob) ctx.world.markMobileVitals?.(mob);
      api.combat.animate(ctx.world, mob, isHumanoid(mob) ? 0x10 : 12);
      api.combat.playSoundNear?.(ctx.world, patient, 0x202);
      if (api.protocol.healthUpdate) {
        sendToClientsNear(
          api,
          patient,
          api.protocol.healthUpdate({ serial: patient.serial, current: patient.hp, max: patient.hpMax }),
        );
      }
      return true;
    },
  });
}
