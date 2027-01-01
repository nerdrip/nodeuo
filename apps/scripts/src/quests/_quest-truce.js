// Wild creatures can overlap a marked workstation or hunting ground.
// Bound the courtesy to a live assignment and the immediate objective.
// The AI's truce policy still checks provocation, pets and retaliation.
import { mobileBySerial } from '../_entities.js';
import { hunts } from './_restored-catalog.js';

const clearings=new Map(hunts.map(h=>[h.id,h]));
const near=(p,site,r)=>p.map===site.map && Math.abs(p.z-site.z)<=(site.type==='kill'?20:12) &&
  Math.max(Math.abs(p.x-site.x),Math.abs(p.y-site.y))<=r;

export function questTruce(api,routes) {
  function atGoal(mob,player) {
    for (const serial of [player.client?.combatant,player.combatant,player._combatTarget]) {
      if (!serial) continue;
      const opponent=mobileBySerial(api,serial);
      if (opponent?.hp>0 && !opponent.kind?.startsWith('expedition-')) return false;
    }
    function working(entry) {
      const sites=routes.get(entry.id);
      if (!sites) return false;
      return sites.some((site,i)=>{
        if (!near(player,site,site.type==='kill'?14:10)) return false;
        const progress=entry.progress?.[i] ?? entry.progress?.['slay:'+site.kind] ??
          entry.importFinds?.[site.target] ?? 0;
        return progress<site.count;
      });
    }
    if (player.activeQuests?.some(working)) return true;
    return player.mlQuests?.some(q=>{
      if (q.completed || q.turnedIn) return false;
      if (working(q)) return true;
      if (!q.story || !api.systems.restoredStories?.has(q.id)) return false;
      const clearing=clearings.get(q.id);
      if (clearing && near(player,clearing,10)) return true;
      const stops=api.systems.restoredStories.locations(q.id);
      return stops.some(place=>near(player,place,6));
    }) ?? false;
  }
  api.systems.questTruce=atGoal;
  return ()=>{if (api.systems.questTruce===atGoal) delete api.systems.questTruce;};
}
