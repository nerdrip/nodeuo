// Ter Mur shortcuts for the Tomb of Kings and Underworld. Arrival tiles
// are separate from the next trigger. Only the royal entrance uses the
// Sacred Quest gate. The bridge starts inside the tomb.
import { moveItem, teleportMobile } from '../_movement.js';
import { canCreateItem, createItem, destroyItemBySerial } from '../_items.js';
import { allItems } from '../_spatial.js';
import { registerWorldContentSeed } from '../_world-content.js';
import { itemBySerial } from '../_entities.js';

const at = (x,y,z) => ({map:5,x,y,z});
const pad = (name,point,teleportTo,old,options={}) => ({
  legacy:{map:4,x:old[0],y:old[1],z:old[2],itemId:old[3] ?? 0x1bcb},
  def:{name,...point,teleportTo,itemId:0x1822,hue:0x48f,movable:false,creatures:false,
    script:'teleporter',cooldownMs:2500,_worldContentSeed:'sa-dungeons',...options},
});
const LANDMARKS = [
  pad('Sacred Quest Blocker',at(795,3438,-10),at(41,150,-5),[1010,3415,-42],
    {script:'sa-quest-blocker',questId:'sacred-quest'}),
  pad('Bridge to the Tomb',at(45,150,-5),at(41,166,-5),[1010,3420,-42]),
  pad('Secret Door',at(29,166,-5),at(41,108,-5),[1015,3470,-50,0x0e76],
    {requireItemId:0x1010,hue:0x47e}),
  pad('Pit (level 1)',at(1106,1159,-12),at(1145,998,-42),[1010,3714,0]),
  pad('Pit (level 2)',at(1149,999,-43),at(1173,863,0),[1010,3784,-22]),
  pad('Underworld Exit',at(1169,864,0),at(787,3438,-10),[1020,3824,-44]),
  pad('Leave the Tomb',at(29,150,-5),at(791,3435,-10),[1010,3550,-50]),
];
const matches = (item,def,pos) => !item.parent && item.movable===false &&
  (item.nodeUOWorldLayer || 'base')==='base' &&
  item.script===def.script && item.name===def.name && item.itemId===pos.itemId &&
  item.map===pos.map && item.x===pos.x && item.y===pos.y && item.z===pos.z;

export default function register(api) {
  if (!api.world) return () => {};

  const applyLandmarks = ({facets,restoreOnly=false}={}) => {
    if (facets && !facets.includes(5)) return {added:0};
    let added=0, repaired=0, failed=0;
    const items=[...allItems(api)].filter(it=>it?._worldContentSeed==='sa-dungeons' ||
      (it.map===4 && !it.parent && !it._worldContentSeed && it.movable===false));
    for (const {def,legacy} of LANDMARKS) {
      let item=items.find(it=>it._worldContentSeed==='sa-dungeons' && matches(it,def,def));
      if (!item && restoreOnly) continue;
      if (!item) {
        const old=items.find(it=>matches(it,def,legacy));
        if (old) {
          // A facet repair must never move a prop across maps, even if the
          // old coordinates lie outside Tokuno. Migrate on a full repair.
          if (facets) continue;
          moveItem(api,old,at(def.x,def.y,def.z));
          old.itemId=old.artId=def.itemId;
          old.hue=def.hue;
          old.teleportTo={...def.teleportTo};
          old._worldContentSeed='sa-dungeons';
          item=old;
          repaired++;
        } else {
          if (!canCreateItem(api,api.world)) { failed++; continue; }
          item=createItem(api,api.world,{...def,teleportTo:{...def.teleportTo}});
          if (!item) { failed++; continue; }
          item._worldContentSeed='sa-dungeons';
          added++;
        }
      }
      // Restore runtime-only requirements. An existing customized
      // destination on the correct facet remains in place.
      item.visible=true;
      item.creatures=false;
      item.teleportTo ??= {...def.teleportTo};
      for (const key of ['questId','requireItemId','cooldownMs']) {
        if (def[key] !== undefined) item[key] ??= def[key];
      }
    }
    return {added,repaired,failed};
  };
  const removeLandmarks = ({facets}={}) => {
    let removed=0,failed=0;
    for (const item of [...allItems(api)]) {
      if (item.parent || item.movable!==false || (facets && !facets.includes(item.map))) continue;
      const owned=item._worldContentSeed==='sa-dungeons' ||
        (!item._worldContentSeed && item.map===4 && LANDMARKS.some(({def,legacy})=>matches(item,def,legacy)));
      if (!owned) continue;
      destroyItemBySerial(api,item.serial);
      if (itemBySerial(api,item.serial)) failed++;
      else removed++;
    }
    return {removed,failed};
  };
  const unregisterSeed = registerWorldContentSeed(api, 'sa-dungeons', {
    preview:()=>({counts:[0,0,0,0,0,LANDMARKS.length]}),
    apply: applyLandmarks,
    remove: removeLandmarks,
  });
  // Binding on reload never populates or migrates a saved world.
  applyLandmarks({restoreOnly:true});

  // -------------------------------------------------------------------
  // Exploring the Deep — 4-stage quest. Register in the mlquests engine
  // if available. Mirrors `ExploringTheDeepQuestChain.cs`.
  const mlReg = api.mlQuests?.registerQuest ?? api.systems?.mlQuests?.registerQuest;
  if (mlReg) {
    try {
      mlReg({
        id: 'exploring-the-deep',
        title: 'Exploring the Deep',
        description: 'Aid Mariah in uncovering the secret of the Halls of the Reaver.',
        giverKind: 'Mariah',
        objectives: [
          { type: 'talk',    keyword: 'speak to aelorn' },
          { type: 'collect', itemType: 'reaver-fragment',     count: 3 },
          { type: 'slay',    kind: 'corrupted-reaver',        count: 1 },
          { type: 'deliver', itemType: 'reaver-tome', toKind: 'Mariah' },
        ],
        rewards: [
          { type: 'gold',  amount: 1500 },
          { type: 'item',  itemType: 'mariah-token' },
          { type: 'fame',  amount: 250 },
        ],
        unique: true,
      });
    } catch (e) {
      if (!String(e?.message ?? '').includes('Duplicate')) {
        api.log?.(`sa-dungeons: exploring-the-deep quest failed: ${e.message}`);
      }
    }
  }

  api.itemScripts?.register?.({
    name: 'sa-quest-blocker',
    onWalkOn(world, item, mob) {
      if (!mob?.client || world!==api.world || item.map!==5 || mob.map!==item.map ||
          mob.x!==item.x || mob.y!==item.y || Math.abs(mob.z-item.z)>8) return;
      const ml = api.systems?.mlQuests ?? api.mlQuests;
      const active = ml?.listActive?.(mob) ?? [];
      const chain = api.systems?.questChains?.status?.(mob,item.questId);
      const hasQuest = (chain && !chain.completed) || active.some(q=>q.id===item.questId && !q.completed && !q.turnedIn);
      const isStaff = mob.accessLevel === 'GM' || mob.accessLevel === 'Admin';
      if (!hasQuest && !isStaff) {
        mob.client?.sendSystemMessage?.(
          'A presence forbids you to enter. Speak to the keeper of the Sacred Quest first.',
        );
        return;
      }
      const t = item.teleportTo;
      if (!t) return;
      teleportMobile(api, mob, t);
    },
  });
  api.log?.('sa-dungeons: Tomb of Kings + Underworld + Exploring the Deep wired');

  return () => {
    unregisterSeed();
    api.itemScripts?.unregister?.('sa-quest-blocker');
  };
}
