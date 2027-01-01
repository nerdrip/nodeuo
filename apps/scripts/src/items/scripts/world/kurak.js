import { itemBySerial, mobileBySerial } from '../../../_entities.js';
import { inRange, nearbyItems } from '../../../_spatial.js';
import { available, choose, forgetItem, maze } from './_encounter.js';
import { findStandingZ } from '../../../_movement.js';
import { broadcastItemUpdate } from '../_shared/broadcast.js';

export const PRIDE = {
  id:'pride-of-the-ambush', servuoClass:'PrideOfTheAmbushQuest', title:'The Pride of the Ambush',
  giverKind:'kurak-high-chief', unique:true,
  description:'Free five tiger cubs and protect them on the way home to Kurak (354, 1894).',
  objectives:[{type:'rescue',kind:'tiger-cub',count:5}], rewards:[{type:'item',itemType:'SkullOfMotazz'}],
};
const HOME = {map:5,x:354,y:1894,z:2};
const fence = [
  [-2,-2,2103],[-2,-1,2103],[-2,0,2103],[-1,0,2102],[1,0,2101],[1,-1,2103],
  [1,-2,2103],[0,-3,2102],[-1,-3,2102],[1,-3,2102],
];
const mlOf = api => api.mlQuests ?? api.systems?.mlQuests;
const progressOf = user => user?.mlQuests?.find(q => q.id===PRIDE.id);
const tell = (user,text) => user?.client?.sendSystemMessage?.(text);

export function cageFits(api, point) {
  const {map,x,y,z} = point;
  if ([...nearbyItems(api,point,4)].some(i=>i.script==='enclosure-door')) return false;
  const step = api.game.movement.resolveStep;
  for (const [dx,dy] of [[0,1],[0,-1],...fence]) {
    const h = findStandingZ(api,map,x+dx,y+dy,z);
    if (!Number.isFinite(h) || Math.abs(h-z)>4) return false;
    if (step && step(map,x+dx,y+dy,h,x+dx,y+dy)==null) return false;
  }
  return !step || (step(map,x,y,z,x,y+1)!=null && step(map,x,y,z,x,y-1)!=null);
}

function clearFences(api,door) {
  for (const id of door.cage.pieces) {
    const item = itemBySerial(api,id);
    if (item?.enclosure === door.serial) forgetItem(api,item);
  }
  door.cage.pieces.length=0;
}

// A slot owns its fence and cub. Cleaning up one group must not affect
// another cage or an unrelated pet that reused a serial.
export function removeCage(api,door) {
  if (!door?.cage) return;
  clearFences(api,door);
  const cub = mobileBySerial(api,door.cage.cub);
  if (cub?._xmlData?.enclosure === door.serial && !cub.client && !cub.isPlayer) {
    if (api.protocol?.removeEntity) api.game.sendToClientsNear(cub,api.protocol.removeEntity(cub.serial));
    api.ai?.detach?.(cub);
    api.game.mobile.destroy(cub);
  }
}

export function fillCage(api,door) {
  try {
    for (const [dx,dy,itemId] of fence) {
      const part = api.game.item.create({
        definitionId:'kurak-enclosure-fence', movable:false, itemId, enclosure:door.serial,
        x:door.x+dx,y:door.y+dy,map:door.map,z:door.z,
      });
      if (!part) throw new Error('fence unavailable');
      door.cage.pieces.push(part.serial);
      if (api.protocol) broadcastItemUpdate(api,api.world,part);
    }
    const cub = api.game.mobile.create({kind:'tiger-cub',definitionId:'tiger-cub',name:'a tiger cub',
      body:1309,str:100,dex:100,int:20,hp:55,hpMax:55,map:door.map,x:door.x,y:door.y-1,z:door.z});
    if (!cub) throw new Error('cub unavailable');
    door.cage.cub=cub.serial;
    cub._xmlData={enclosure:door.serial};
    cub.invulnerable=true;
    cub.notoriety=7;
    // The global wander AI can otherwise lead a locked cub out of the
    // pen before a rescuer arrives. This behaviour waits for a real owner.
    ensureFollower(api,cub);
    if (api.protocol?.mobileIncoming) api.game.sendToClientsNear(cub,api.protocol.mobileIncoming(cub));
    return true;
  } catch (error) {
    removeCage(api,door);
    api.log?.('Could not build cub enclosure: '+error.message);
    return false;
  }
}

const FOLLOW = 'kurak-rescue';

function ensureFollower(api,cub) {
  if (api.ai?.behaviors?.has(FOLLOW) && api.ai.bindings.get(cub.serial)?.behavior!==FOLLOW)
    api.ai.attach(cub,FOLLOW);
}

// Movement runs with the AI pulse. The much slower door tick handles
// recovery after a reload and the ten minute timeout even off screen.
export function registerRescue(api) {
  if (!api.ai?.registerBehavior) return () => {};
  api.ai.registerBehavior({
    name:FOLLOW,
    tick(ctx,cub) {
      const door=itemBySerial(api,cub._xmlData?.enclosure);
      const c=door?.cage;
      if (!c?.owner || c.cub!==cub.serial || cub.hp<=0 || cub.ghost) return;
      const user=mobileBySerial(api,c.owner);
      if (!user?.client || user.ghost || user.hp<=0 || !inRange(cub,user,18) ||
        (user.nodeUOWorldLayer || 'base')!==(cub.nodeUOWorldLayer || 'base') || inRange(cub,user,1)) return;
      const path=api.ai.findPath(cub,user.x,user.y,{maxNodes:220});
      if (path?.length && api.ai.stepMobile(cub,path[0])) ctx.broadcastMove(cub);
    },
  });
  return () => api.ai.unregisterBehavior(FOLLOW);
}

export function enclosure(api) {
  return {name:'enclosure-door', hasTick:true,
    onUse(world,door,user) {
      if (!available(api,door,user) || !door.cage || door.cage.owner) return true;
      const q = progressOf(user);
      const ml = mlOf(api);
      if (!q) {
        choose(api,door,user,'Kurak | The Pride of the Ambush',[
          {label:'Accept: rescue five cubs and lead them to 354, 1894',accept:true},{label:'Leave'},
        ],row=>{
          if (!row.accept || door.cage.owner) return;
          if (ml.offer(user,PRIDE.id).ok) tell(user,'Use the enclosure door again to free a cub.');
        });
        return true;
      }
      if (q.completed) {
        tell(user,q.turnedIn?'You have earned the trust of Kurak.':'Claim your reward with [mlquest turn '+PRIDE.id+'.');
        return true;
      }
      const cub = mobileBySerial(api,door.cage.cub);
      const active = () => progressOf(user)===q && !q.completed && !door.cage.owner &&
        cub?.hp>0 && !cub.ghost && mobileBySerial(api,cub.serial)===cub && cub._xmlData?.enclosure===door.serial;
      maze(api,door,user,'Trapper lock',active,()=>{
        Object.assign(door.cage,{owner:user.serial,acceptedAt:q.acceptedAt,until:Date.now()+10*60_000});
        clearFences(api,door);
        door.itemId=0x1b7a;
        door.name='Open enclosure';
        if (api.protocol) broadcastItemUpdate(api,world,door);
        cub.invulnerable=false;
        cub.notoriety=1;
        ensureFollower(api,cub);
        tell(user,'Stay within sight of the cub. Lead it to Kurak at 354, 1894 within ten minutes.');
      },()=>{
        tell(user,'The lock springs a poison trap.');
        api.combat?.damage?.(world,user,20+Math.floor(Math.random()*21),{damageType:{physical:100}});
        if (user.hp>0 && !user.ghost) api.poison?.applyPoison?.(user,3);
      });
      return true;
    },
    onTick(world,door) {
      const c=door.cage;
      if (!c) return;
      const cub=mobileBySerial(api,c.cub);
      const clear=()=>{removeCage(api,door);forgetItem(api,door);};
      if (!cub || cub._xmlData?.enclosure!==door.serial || cub.hp<=0 || cub.ghost) return clear();
      ensureFollower(api,cub);
      if (!c.owner) return;
      const user=mobileBySerial(api,c.owner);
      const q=progressOf(user);
      if (Date.now()>=c.until || (user && (!q || q.acceptedAt!==c.acceptedAt || q.completed))) return clear();
      if (!user?.client || user.ghost || user.hp<=0 || !inRange(cub,user,18) ||
        (user.nodeUOWorldLayer || 'base')!==(cub.nodeUOWorldLayer || 'base')) return;
      if (inRange(cub,HOME,2) && inRange(user,HOME,4) && Math.abs(cub.z-HOME.z)<=12) {
        if (!mlOf(api).trackRescue(user,PRIDE.id,'tiger-cub')) return;
        clear();
        tell(user,q.completed?'All five cubs are safe. Use [mlquest turn '+PRIDE.id+'.'
          :'The cub is safe in Kurak ('+q.progress['rescue:tiger-cub']+'/5).');
        return;
      }
    },
  };
}
