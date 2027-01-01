// A field discovery is personal quest evidence. Never mint tradable items,
// consume a shared prop or store a player's answer on the world object.
import { readLocations } from './_quest-places.js';
import { registerQuestSites } from './_quest-sites.js';
import { openStandardList } from '../commands/_standard-list-gump.js';

const locks = new Map([
  ['khaldun-chest', {
    clue:'The owl follows the wolf. The bat comes before both.',
    options:['Owl · Bat · Wolf','Bat · Wolf · Owl','Wolf · Bat · Owl','Bat · Owl · Wolf'],
    answer:1,
  }],
  ['underworld-chest', {
    clue:'Tides rise in order. The first is when shadows are shortest.',
    options:['Dawn · Noon · Dusk · Midnight','Dusk · Midnight · Dawn · Noon',
      'Midnight · Dawn · Noon · Dusk','Noon · Dusk · Midnight · Dawn'],
    answer:3,
  }],
]);

export function discoveryTarget(row) {
  if (locks.has(row.id)) return {kind:'use',target:'puzzle-chest'};
  if (row.id.startsWith('tide-')) return {kind:'use',target:'puzzle-lever'};
  return {kind:'collect',target:row.id};
}

export default function register(api) {
  if (!api.itemScripts?.register) return;
  const rows = readLocations('quest-discoveries');
  for (const row of rows.values()) {
    if (!Number.isInteger(row.itemId) || row.itemId<1 || row.itemId>0xffff
      || typeof row.chain!=='string' || !row.chain) throw Error('Invalid quest discovery '+row.id);
  }
  const locations = (id,obj) => [...rows.values()].filter(row=>{
    if (row.chain!==id) return false;
    const {kind,target}=discoveryTarget(row);
    return kind===obj.kind && target===(obj.resource ?? obj.target);
  });

  function onUse({row,user,state,valid}) {
    const chains=api.systems?.questChains;
    const {kind,target}=discoveryTarget(row);
    const progress=chains?.status(user,row.chain);
    const stage=progress?.stage;
    const objective=chains?.get(row.chain)?.stages?.[stage]?.objectives?.find(o=>
      o.kind===kind && (o.resource ?? o.target)===target);
    const active=()=>objective && !progress.completed && progress.stage===stage
      && chains.status(user,row.chain)===progress && !chains.objectiveProgress(progress,objective).done;
    if (!active()) {
      state.sendSystemMessage(row.name+' · See [chain status '+row.chain+'.');
      return;
    }
    function credit() {
      if (!valid() || !active()) return;
      const lever=target==='puzzle-lever';
      const before=chains.objectiveProgress(progress,objective).current;
      const amount=kind==='collect' ? objective.count ?? 1 : 1;
      // A stable lever ID survives repair and cannot be counted twice.
      chains.recordAction(user,kind,target,amount,lever ? row.id : 0,row.chain);
      const {current,required,done}=chains.objectiveProgress(progress,objective);
      if (current===before) {
        state.sendSystemMessage('This lever is already set. Find another tide.');
        return;
      }
      api.world.markEntityProperties?.(user,'mobile');
      state.sendSystemMessage(row.name+' · '+current+'/'+required+(done?' · Check [chain status '+row.chain+'.':''));
    }
    const puzzle=locks.get(row.id);
    if (!puzzle) return credit();
    let used=false;
    openStandardList(api,state,{
      title:puzzle.clue, gumpId:0x43484453,
      rows:puzzle.options.map((label,index)=>({label,index})),
      onSelect({index}) {
        if (used || !valid() || !active()) return;
        used=true;
        if (index!==puzzle.answer) return state.sendSystemMessage('The tumblers slip. Read the inscription again.');
        credit();
      },
    });
  }

  const dispose=registerQuestSites(api,{
    seed:'quest-discoveries', script:'quest-discovery', rows, onUse,
    appearance: ({name,itemId})=>({name,itemId,hue:0x48f}),
  });
  api.systems.questDiscoveries=locations;
  return ()=>{
    dispose();
    if (api.systems.questDiscoveries===locations) delete api.systems.questDiscoveries;
  };
}
