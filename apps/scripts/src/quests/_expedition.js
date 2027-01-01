// A field echo is a solo quarry. It has the silhouette of the beast but
// none of its boss powers, loot, fame, taming value or catalogue aliases.
// Only explicitly opted-in objectives recognise its separate kind.
import { mobileBySerial } from '../_entities.js';

export const expeditionKind = kind => 'expedition-' + kind;

export function expeditionGroup(api, group) {
  const registry = api.monsters;
  const entry = group.kinds[0];
  const base = registry?.get?.(entry.kind);
  // A read-only catalogue may still support the ordinary hunting ground.
  if (!base || !registry.register) return () => {};
  const definitionId = expeditionKind(entry.kind);
  const title = (base.name ?? entry.kind).replace(/^(?:an?|the) /i,'');
  const hp = Math.max(6, Math.floor(base.hpMax ?? base.hp ?? 30));
  const solitary = group.maxCount === 1;
  const rank = solitary ? 3 : hp >= 300 ? 2 : hp >= 100 ? 1 : 0;
  // At 1% HP/s natural regeneration, full raid bosses can heal hundreds
  // of points between ordinary weapon swings. These independent creatures
  // have a bounded health pool and retaliate only when actually attacked.
  const health = Math.min(hp, [23,36,52,98][rank]);
  registry.register({
    definitionId, name:'Echo of ' + title, bodyId:base.bodyId, hue:base.hue ?? 0,
    hp:health, hpMax:health, str:30 + rank*10, dex:45, int:20, notoriety:5,
    dmgMin:2 + rank, dmgMax:4 + rank*2, ai:'aggressive', aggroRange:0,
    attackInterval:3200, gold:[0,0], loot:[], tameable:false,
  });
  const installed = registry.get(definitionId);
  group.foreground = true;
  group.kinds = [{ ...entry, kind:definitionId, displayName:installed.name, spawnAs:'monster' }];
  group.onSpawn = (world, mob) => {
    mob.gold = 0;
    mob.lootTable = [];
    mob.paragon = false;
    mob.tameable = false;
  };
  return () => {
    if (registry.get(definitionId) === installed) registry.unregister?.(definitionId);
  };
}

// The AI loader runs before these optional templates on a cold restart.
// The spawner has just adopted its living serials. Bind only those echoes,
// never a tamed creature, an existing AI binding or a player's character.
export function restoreExpedition(api,group) {
  const { ai } = api;
  const kind = group.kinds[0].kind;
  if (!kind.startsWith('expedition-') || !ai?.behaviors?.has('aggressive')) return;
  for (const serial of group.spawnedSerials ?? []) {
    const mob = mobileBySerial(api,serial);
    if (mob?.kind===kind && mob.spawnerId===group.id && mob.hp>0 && !mob.ghost &&
      !mob.controlMaster && !mob.client && !mob.isPlayer && !ai.bindings.has(serial)) {
      ai.attach(mob,'aggressive',{ kind });
    }
  }
}
