// Prevent unsolicited attacks on peaceful travellers, without suppressing a
// fight already in progress. This is consulted only by wild pursuit AI. It
// never modifies damage, player targeting, combat flags or a creature's stats.
import { mobileBySerial } from '../_entities.js';

const pride = 'pride-of-the-ambush';
const passage = 15 * 60_000;
const heat = 120_000;
// The Yew hive and Minoc assay sites also touch old quest-encounter
// groups. Player-owned, custom and expedition spawns are outside the pact.
// These five default wilderness rectangles overlap marked sites. In
// particular, the Skara beach can roll a serpent on the Boura trail.
const sharedGrounds=new Set(['skara-beach','trinsic-swamp','minoc-wild','yew-forest','underworld']);
const wild = mob => typeof mob?.spawnerId==='string' &&
  (mob.spawnerId.startsWith('xml-') || mob.spawnerId.startsWith('quest-encounter:') ||
    sharedGrounds.has(mob.spawnerId));
const owner = mob => mob.controlMaster || mob.summonedBy || mob.ownerSerial;
const recent = (mob,other,now) => mob._aggressors?.get?.(other.serial >>> 0) >= now-heat;

export default function register(api) {
  if (!api.systems) return () => {};
  const visits = new WeakMap(), crossings = new WeakMap(), hostility = new WeakMap();
  function record({attacker, victim, target=victim, amount}) {
    if (!attacker || !(amount>0) || !wild(target)) return;
    const player = attacker.client ? attacker : owner(attacker) && mobileBySerial(api,owner(attacker));
    if (player?.client) hostility.set(player,Date.now()+heat);
  }
  function kurak(player,now) {
    // All eight enclosure slots roll inside three Eodon rectangles. Allow
    // the approach from the east and the return to camp on the same plain.
    if (player.map!==5 || player.x<295 || player.x>560 || player.y<1840 || player.y>1952) return false;
    if (player.client.combatant || player.combatant) return false;
    if (Math.max(Math.abs(player.x-354),Math.abs(player.y-1894))<=10 || visits.get(player)>now) return true;
    const task = player.mlQuests?.find(q=>q.id===pride);
    return !!task && (!task.turnedIn || task.turnedInAt+passage>now);
  }
  function passageToDugan(player,now) {
    // Acid slugs share the passage between the public landing and the
    // register. The escort ends at the camp, but the return walk does not.
    if (player.map!==5 || player.x<1088 || player.x>1139 || player.y<1125 || player.y>1225 ||
        player.client.combatant || player.combatant) return false;
    if (crossings.get(player)>now) return true;
    const task=player.mlQuests?.find(q=>q.id==='escort-to-dugan' && q.story);
    return !!task && (!task.turnedIn || task.turnedInAt+passage>now);
  }
  function truce(mob,player) {
    if (!player?.client || !wild(mob) || mob.client || mob.isPlayer || owner(mob) || mob.controlled ||
        mob.summoned || mob.isGuard || mob.map!==player.map ||
        (mob.nodeUOWorldLayer || 'base')!=='base' || (player.nodeUOWorldLayer || 'base')!=='base') return false;
    const now=Date.now();
    if (mob._provokedUntil>now || player.client.combatant===mob.serial || player.combatant===mob.serial ||
        hostility.get(player)>now || recent(mob,player,now)) return false;
    // A worker who took a hit on the road can still reach shelter.
    // Striking back (or sending a pet) cancels protection above.
    if (api.systems.questTruce?.(mob,player)) return true;
    if (mob.combatant===player.serial || recent(player,mob,now)) return false;
    return kurak(player,now) || passageToDugan(player,now);
  }
  truce.visitDugan=player=>{ if (player?.client) crossings.set(player,Date.now()+passage); };
  truce.visitKurak=player=>{ if (player?.client) visits.set(player,Date.now()+passage); };
  api.systems.expeditionTruce=truce;
  api.events?.on?.('combat:damage',record);
  return ()=>{
    api.events?.off?.('combat:damage',record);
    if (api.systems.expeditionTruce===truce) delete api.systems.expeditionTruce;
  };
}
