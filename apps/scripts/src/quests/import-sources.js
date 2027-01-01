// The imported orders keep accepting normal backpack materials and kills.
// These stations and hunting grounds guarantee an additional public route
// for every shipped objective, including items without a stock recipe.
import { registerWorldContentSeed } from '../_world-content.js';
import { readExtractedQuests } from './_extracted.js';
import { registerQuestSites } from './_quest-sites.js';
import { FIND_SITES, HUNT_SITES } from './_import-atlas.js';
import { fieldwork } from './_import-fieldwork.js';
import { expeditionGroup, restoreExpedition } from './_expedition.js';
import { questTruce } from './_quest-truce.js';
import { quartermaster } from './_quartermaster.js';

const finds = new Map(FIND_SITES.map(row => [row.target, row]));
const hunts = new Map(HUNT_SITES.map(row => [row.kind, row]));
const groupId = kind => 'import-hunt:' + kind;

function huntGroups(api) {
  const { monsters, spawner } = api;
  const disposers = new Map();
  function apply({ facets } = {}) {
    let added = 0, failed = 0;
    for (const { kind, map, x, y, z, pack } of HUNT_SITES) {
      if (facets && !facets.includes(map)) continue;
      const id = groupId(kind);
      if (spawner?.groups.has(id)) continue;
      const template = monsters?.get?.(kind);
      if (!spawner?.add || template?.definitionId !== kind) {
        api.log?.('Cannot create hunting ground for ' + kind);
        failed++;
        continue;
      }
      const group = {
        id, map, maxCount:pack, fixedCount:true, walkable:true,
        rect:{ x1:x-3, y1:y-3, x2:x+3, y2:y+3 },
        kinds:[{ kind, z, displayName:template.name, spawnAs:'monster' }],
        proximityRange:22, homeRange:4, roaming:'home',
        respawnMs:[10_000,16_000], recoveryMs:pack === 1 ? 150_000 : 0,
      };
      disposers.set(id,expeditionGroup(api,group));
      spawner.add(group);
      restoreExpedition(api,group);
      added++;
    }
    return { added, failed };
  }
  function remove({ facets } = {}) {
    let removed = 0;
    for (const { kind, map } of HUNT_SITES) {
      if (facets && !facets.includes(map)) continue;
      if (!spawner?.groups.has(groupId(kind))) continue;
      spawner.remove(groupId(kind), { despawn:true });
      disposers.get(groupId(kind))?.();
      disposers.delete(groupId(kind));
      removed++;
    }
    return { removed };
  }
  const preview = () => {
    const counts = Array(6).fill(0);
    for (const row of HUNT_SITES) counts[row.map]++;
    return { counts };
  };
  const unseed = registerWorldContentSeed(api,'import-hunts',{ apply, remove, preview });
  // Restore controllers only for builds that installed these routes. A
  // populated pre-v8 world must stay unchanged until an explicit repair.
  if (api.world?._createWorldDone && (api.world._createWorldVersion >= 8 ||
      api.game?.findItem?.(it=>it._worldContentSeed==='import-sources' && it.script==='import-source' && it.map===1))) apply();
  return () => {
    unseed();
    for (const kind of hunts.keys()) spawner?.remove?.(groupId(kind), { preserveRuntime:true });
    for (const dispose of disposers.values()) dispose();
  };
}

export default function register(api) {
  const unbindHunts = huntGroups(api);
  const offGear = quartermaster(api);
  const unbindFinds = api.itemScripts?.register && registerQuestSites(api, {
    seed:'import-sources', script:'import-source', rows:finds, onUse:fieldwork(api),
    appearance:site => ({ name:site.name, itemId:site.itemId, hue:0x08a5 }),
  });

  // Preserve the imported objective order, especially on mixed supply runs.
  const routes = new Map();
  for (const quest of readExtractedQuests(api)) {
    if (quest.unavailableReason) continue;
    const points = [];
    for (const o of quest.objectives) {
      const kill = o.type === 'slay';
      const site = kill ? (hunts.get(o.kind) ?? hunts.get(o.variants[0])) : finds.get(o.definitionId);
      if (!site) continue;
      const { gate, map, x, y, z, target } = site;
      const name = gate + ' · ' + (kill ? 'Hunt the echo of ' + site.kind.replaceAll('-', ' ') : 'Inspect ' + site.name);
      points.push({ name, gate, map, x, y, z, target, type:kill ? 'kill' : 'item', count:o.count,
        ...(kill ? {kind:site.kind} : {}) });
    }
    routes.set(quest.id,points);
  }
  const sources = { locations:id => (routes.get(id) ?? []).map(point => ({ ...point })) };
  api.systems.importSources = sources;
  const offTruce = questTruce(api,routes);
  return () => {
    offGear();
    offTruce();
    unbindFinds?.();
    unbindHunts();
    if (api.systems.importSources === sources) delete api.systems.importSources;
  };
}
