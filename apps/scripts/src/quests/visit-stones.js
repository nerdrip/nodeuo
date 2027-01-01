// Some custom region providers have no matching internal region names.
// Keep one physical destination for each canonical visit on every client.
import { readLocations } from './_quest-places.js';
import { registerQuestSites } from './_quest-sites.js';

export default function register(api) {
  if (!api.itemScripts?.register) return;
  const rows = readLocations('quest-visits');
  const dispose = registerQuestSites(api,{
    seed:'quest-visits', script:'quest-waystone', rows, onWalk:true,
    appearance: row => ({name:'Journey stone · '+row.name,itemId:0x0ed4,hue:0x48f}),
    onUse({row,user,state}) {
      const updated = api.systems.questChains?.recordVisit(user,row.id);
      if (updated?.length) api.world.markEntityProperties?.(user,'mobile');
      state.sendSystemMessage(row.name + (updated?.length ? ' · Visit recorded in [chain status.' : ' · Journey stone.'));
    },
  });
  api.systems.questWaypoints = rows;
  return () => {
    dispose();
    if (api.systems.questWaypoints === rows) delete api.systems.questWaypoints;
  };
}
