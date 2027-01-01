// The standard public moongates stay on their own facet. The expedition
// compass connects only these physical landings, with a way back to Britain.
import { nearbyItems } from '../_spatial.js';
import { openStandardList } from '../commands/_standard-list-gump.js';
import { checkRecallCast, travelAllowed } from '../spells/rune-helpers.js';
import { registerQuestSites } from './_quest-sites.js';

const seed = 'expedition-passages';
const script = 'expedition-compass';
const padSerials = new WeakMap();
const posts = new Map([
  ['britain', { map:1, x:1493, y:1628, z:10, label:'Britain  /  Chronicles notice board' }],
  ['eodon',   { map:5, x:717, y:1861, z:40, label:'Valley of Eodon  /  Ter Mur  /  Kurak trail' }],
  ['luna',    { map:3, x:1013, y:527, z:-69, label:'Luna  /  Malas moongate' }],
  ['fire',    { map:1, x:4194, y:3262, z:5, label:'Fire Island  /  Underworld entrance' }],
]);

function landing(api, key) {
  const pos = posts.get(key);
  // A partial Create World can omit either side of the Underworld
  // passage. Keep the return to Britain even when that route is closed.
  if (key === 'fire') {
    // The production visibility query excludes invisible telgen triggers.
    // Resolve each pad once against the full index, then check its live
    // serial on every use. A replacement after a wipe gets a fresh lookup.
    const pad = (map,x,y,toMap,toX,toY) => {
      const matches = it => it?.script === 'teleporter' && !it.parent && it.map === map &&
        it.x === x && it.y === y && it.z === 5 && it.teleportTo?.map === toMap &&
        it.teleportTo.x === toX && it.teleportTo.y === toY && it.teleportTo.z === 5;
      if (!padSerials.has(api)) padSerials.set(api,new Map());
      const serials = padSerials.get(api);
      if (serials.has(map) && matches(api.game.itemBySerial(serials.get(map)))) return true;
      const item = api.game.findItem(matches);
      if (item) serials.set(map,item.serial);
      return !!item;
    };
    if (!pad(1,4194,3260,5,1127,1215) || !pad(5,1127,1215,1,4194,3261)) return;
  }
  for (const item of nearbyItems(api,pos,0)) {
    if (item.script === script && item.definitionId === script+'-'+key && item._worldContentSeed === seed
      && !item.parent && item.movable === false && (item.nodeUOWorldLayer || 'base') === 'base'
      && item.map === pos.map && item.x === pos.x && item.y === pos.y && item.z === pos.z) return item;
  }
}

export default function register(api) {
  if (!api.itemScripts?.register) return () => {};
  const sessions = new WeakMap();
  return registerQuestSites(api, {
    seed, script, rows:posts,
    appearance:() => ({name:'Expedition compass',itemId:0x0e2d,hue:0x0489}),
    onUse({ row:origin, user, state, valid }) {
      const say = s => state.sendSystemMessage?.(s);
      const routes = origin === posts.get('britain') ? ['eodon','luna','fire'] : ['britain'];
      const rows = routes.map(key => ({ key, label:posts.get(key).label, item:landing(api,key) })).filter(row => row.item);
      if (!rows.length) return say('No expedition landings are open.');
      const token = {};
      sessions.set(user,token);
      openStandardList(api,state,{ title:'Expedition compass  /  Choose a landing', rows, gumpId:0x45585044,
        onSelect({ key, item }) {
          if (sessions.get(user) !== token) return;
          sessions.delete(user);
          if (!valid()) return;
          if (user.mlQuests?.some(q => q.story?.guestSerial && !q.completed)) {
            return say('Finish your escort before travelling.');
          }
          const reason = checkRecallCast(api,user,state);
          if (reason) return say(reason);
          const { map,x,y,z } = posts.get(key);
          if (landing(api,key) !== item || !travelAllowed(api,map,x,y)
            || api.game?.movement?.findStandingZ?.(map,x,y,z) !== z
            || api.game.movement.resolveStep(map,x,y,z,x,y) !== z
            || !api.game.mobile.teleport(user,{ map,x,y,z },{ state,refresh:true })) {
            return say('The landing is blocked. Passage cancelled.');
          }
          if (key === 'fire') {
            api.systems.expeditionTruce?.visitDugan?.(user);
            say('Walk two steps north to enter the Underworld. Return by the same passage.');
            say('You have 15 minutes of safe passage on the trail to Dugan. Avoid attacking wildlife.');
          }
          else if (key === 'eodon') {
            api.systems.expeditionTruce?.visitKurak?.(user);
            say('Travel west to Kurak. Use [chronicles pride-of-the-ambush to find a free cage.');
            say('Kurak grants 15 minutes of safe passage on the rescue trail. Do not attack the wildlife.');
          }
          else say('You arrive at ' + posts.get(key).label + '.');
        },
      });
    },
  });
}
