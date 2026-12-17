// OrcScoutAI — pack hunter. Holds a screen-line formation with allied
// orcs of the same kind, and prefers to engage when at least one ally
// is also in range of the target. Falls back to wander when alone.
//
// Mirrors ServUO `OrcScoutAI.cs` formation logic at MVP scope.

import { nearbyMobiles } from '../../_spatial.js';
import { approach, face, focus, inReach, retreat } from './_pursuit.js';
import { formation } from './_warband.js';

function packAllies(api, world, mob, packKind, range) {
  const out = [];
  const candidates = nearbyMobiles(api, mob, mob, range);
  for (const m of candidates) {
    if (
      m === mob ||
      m.ghost ||
      m.hp <= 0 ||
      m.controlled || m.controlMaster || m.summonedBy || m.ownerSerial ||
      (m.team || 0) !== (mob.team || 0) ||
      m.client ||
      (mob.nodeUOWorldLayer ?? 'base') !== (m.nodeUOWorldLayer ?? 'base')
    )
      continue;
    if (m.kind !== packKind) continue;
    if (m.map !== mob.map) continue;
    const d = Math.max(Math.abs(m.x - mob.x), Math.abs(m.y - mob.y));
    if (d <= range) out.push(m);
  }
  return out;
}

/** @param {import('@uo/server/src/scripts.js').ScriptAPI} api */
export default function register(api) {
  if (!api.ai || !api.combat) return () => {};
  const FALLBACK = {
    name: 'an orc scout',
    body: 0x0011,
    hue: 0x453,
    hp: 60,
    aggroRange: 10,
    attackInterval: 1600,
    pack: { minMembers: 2, range: 6 },
  };
  const cfgFor = (kind) => api.monsters?.get?.(kind) ?? FALLBACK;

  api.ai.registerBehavior({
    name: 'orc-scout',
    initState() {
      return { kind: null, targetSerial: 0, nextStepAt: 0, nextSwingAt: 0, retreatUntil: 0 };
    },
    tick(ctx, mob, state) {
      const cfg = cfgFor(state.kind);
      const now = ctx.now;
      const target = focus(api, ctx, mob, state, cfg, 10, true);
      const pack = formation(api, ctx, mob, state, target, 'close');
      if (pack?.moved) return;
      if (!target) {
        state.isolated = false;
        return;
      }
      const allies = pack?.size ?? 1 + packAllies(api, ctx.world, mob, state.kind ?? mob.kind, cfg.pack?.range ?? 6).length;
      if (allies >= (cfg.pack?.minMembers ?? 2)) {
        state.retreatUntil = 0;
        state.isolated = false;
      } else if (!state.isolated) {
        state.isolated = true;
        state.retreatUntil = now + 2500;
      }
      // A scout can disengage once while waiting for help, but should
      // defend itself if cornered or left to fight alone.
      if (now < state.retreatUntil && retreat(api, ctx, mob, state, target)) return;
      if (!inReach(mob, target)) {
        approach(api, ctx, mob, state, target, 300);
        return;
      }
      if (now >= (state.nextSwingAt ?? 0)) {
        face(ctx, mob, target);
        state.nextSwingAt = now + (cfg.attackInterval ?? 1600);
        api.combat.animate(ctx.world, mob, 0x09);
        const dmg = 6 + Math.floor(Math.random() * 6);
        api.combat.damage(ctx.world, target, dmg, mob);
      }
    },
  });

  return () => api.ai.unregisterBehavior('orc-scout');
}
