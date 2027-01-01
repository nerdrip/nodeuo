// Shared lifecycle for immutable, ground-bound quest props. Serial, position
// and player are rechecked on use and on every delayed gump callback.
import { registerWorldContentSeed } from '../_world-content.js';
import { allItems } from '../_spatial.js';
import { itemBySerial, mobileBySerial } from '../_entities.js';
import { createItem, destroyItemBySerial } from '../_items.js';

const same = (a,b) => a.map===b.map && a.x===b.x && a.y===b.y && a.z===b.z;

export function registerQuestSites(api, { seed, script, rows, appearance, onUse, onWalk = false }) {
  const defs = new Map([...rows].map(([id,row]) => [script+'-'+id,row]));
  const managed = it => it?._worldContentSeed === seed && it.script === script
    && !it.parent && it.movable === false && (it.nodeUOWorldLayer || 'base') === 'base';
  let active = true;
  function use(world,item,user) {
    const row = defs.get(item?.definitionId);
    const state = user?.client;
    function valid() {
      return !!(active && row && world===api.world && managed(item) && same(item,row)
        && defs.get(item.definitionId)===row && state && user.client===state && state.mobile===user
        && !state._closed && !user.ghost && !user.dead && user.hp>0 && itemBySerial(api,item.serial)===item
        && mobileBySerial(api,user.serial)===user && (user.nodeUOWorldLayer || 'base')==='base'
        && user.map===item.map && Math.abs(user.z-item.z)<=16
        && Math.max(Math.abs(user.x-item.x),Math.abs(user.y-item.y))<=2
        && api.ai?.canSee?.(user,item)!==false);
    }
    if (valid()) onUse({row,user,state,valid});
    return true;
  }
  api.itemScripts.register({ name:script, onUse:use, ...(onWalk ? {onWalkOn:use} : {}) });
  const unseed = registerWorldContentSeed(api,seed,{
    preview() {
      const counts=Array(6).fill(0);
      for (const row of rows.values()) counts[row.map]++;
      return {counts};
    },
    apply({facets}={}) {
      const existing = new Map();
      for (const it of allItems(api)) if (managed(it)) existing.set(it.definitionId,it);
      let added=0, failed=0;
      for (const [definitionId, row] of defs) {
        const {map,x,y,z}=row;
        if (facets && !facets.includes(map)) continue;
        const placed = existing.get(definitionId);
        if (placed) {
          if (!same(placed,row)) {
            api.log?.('['+seed+'] Position changed for ' + row.id + '. Review before replacing this marker.');
            failed++;
          }
          continue;
        }
        const item = createItem(api, {map,x,y,z,script,definitionId,...appearance(row),
          movable:false, _worldContentSeed:seed});
        if (item) added++;
        else failed++;
      }
      return {added,failed};
    },
    remove({facets}={}) {
      let removed=0,failed=0;
      for (const it of [...allItems(api)]) {
        if (!managed(it) || (facets && !facets.includes(it.map))) continue;
        if (destroyItemBySerial(api,it) === false) failed++;
        else removed++;
      }
      return {removed,failed};
    },
  });
  return () => {
    active=false;
    unseed();
    api.itemScripts.unregister(script);
  };
}
