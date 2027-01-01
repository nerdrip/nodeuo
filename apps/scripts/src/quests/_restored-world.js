import { registerWorldContentSeed } from '../_world-content.js';
import { createItem, destroyItemBySerial } from '../_items.js';
import { createMobile, destroyMobileBySerial } from '../_mobiles.js';
import { itemBySerial, mobileBySerial } from '../_entities.js';
import { allItems, allMobiles, nearbyItems } from '../_spatial.js';
import { approach, distance } from '../npcs/ai/_pursuit.js';
import { checkRecallCast, travelAllowed } from '../spells/rune-helpers.js';
import { hunts, posts, seedId } from './_restored-catalog.js';
import { expeditionGroup, restoreExpedition } from './_expedition.js';

export const scriptName = 'night-post';
const behaviour = 'night-post-escort';
const groupId = hunt => seedId + ':' + hunt.kind;
const selected = (facets, point) => !facets || facets.includes(point.map);
const managed = i => i?._worldContentSeed === seedId && i.script === scriptName &&
  !i.parent && i.movable === false && typeof i.data?.post === 'string';
const owned = n => !n?.client && !n?.isPlayer && !!n?.escortMasterSerial &&
  n?._worldContentSeed === seedId && n.kind === behaviour;
const sameLayer = (a,b) => (a.nodeUOWorldLayer || 'base') === (b.nodeUOWorldLayer || 'base');
const near = (a,b,r) => a && b && a.map === b.map && sameLayer(a,b) &&
  distance(a,b) <= r && Math.abs(a.z - b.z) <= 8;
// Neither the crystal nor the open ledger blocks the end of the escort route.
const art = p => p.hall ? 0x0fbd : 0x0e2d;
const label = p => 'Night Post - ' + p.name;
const matches = (i,p) => p && managed(i) && i.data.post === p.id && i.itemId === art(p) &&
  i.name === label(p) && i.x === p.x && i.y === p.y && i.z === p.z && i.map === p.map;
const ports = ['nujelm', 'serpents-hold', 'magincia', 'cove'];
export const ferries = new Map([['britain', ports], ...ports.map(id => [id, ['britain']])]);

export function storyWorld(api) {
  const { ai, spawner } = api;
  const controllers = new Map();
  const disposers = new Map();
  function find(site) {
    if (site) for (const prop of nearbyItems(api, site, 0)) if (matches(prop, site)) return prop;
    return null;
  }
  function at(who, site, item = find(site)) {
    return !!item && matches(item, site) && itemBySerial(api, item.serial) === item &&
      near(who, item, 2) && ai?.canSee?.(who, item) !== false;
  }
  function ferry(state, origin, destination) {
    const who = state.mobile;
    const say = s => state.sendSystemMessage(s);
    if (!at(who, origin) || !ferries.get(origin.id)?.includes(destination.id) || !find(destination)) {
      return say('This packet boat is not available here.');
    }
    if (who.mlQuests?.some(q => guest(who, q) && !q.completed)) {
      return say('Finish your escort before boarding.');
    }
    const reason = checkRecallCast(api, who, state);
    if (reason) return say(reason);
    const { map, x, y, z } = destination;
    if (!travelAllowed(api, map, x, y) || api.game?.movement?.findStandingZ?.(map,x,y,z) !== z ||
        !api.game.mobile.teleport(who, {map,x,y,z}, {state, refresh:true})) {
      return say('The landing is blocked. Passage cancelled.');
    }
    say('The packet boat docks at ' + destination.name + '.');
  }

  function removeGuest(npc) {
    if (!owned(npc)) return false;
    ai?.detach?.(npc);
    if (api.protocol?.removeEntity) api.game?.sendToClientsNear?.(npc, api.protocol.removeEntity(npc.serial));
    return destroyMobileBySerial(api, npc);
  }
  function guest(who, q) {
    const npc = q?.story?.guestSerial && mobileBySerial(api,q.story.guestSerial);
    return owned(npc) && npc.escortMasterSerial === who.serial && npc.escortDestination === q.id &&
      npc.escortAcceptedAt === q.acceptedAt ? npc : null;
  }
  function dismiss(who, q) {
    if (!q?.story?.guestSerial) return;
    removeGuest(guest(who, q));
    delete q.story.guestSerial;
  }
  function close(who, q, site) {
    const npc = guest(who, q);
    return npc && !npc.ghost && npc.hp > 0 && near(npc, who, 3) && near(npc, site, 3);
  }
  function enlist(who, q, story) {
    const origin = story.route[0];
    if (!ai?.attach || !at(who, origin)) return false;
    const { map, x, y, z } = origin;
    const npc = createMobile(api, { name: story.guest, body: 0x190, hue: 0x83ea,
      hp: 100, hpMax: 100, x, y, z, map, kind: behaviour, definitionId: behaviour });
    if (!npc) return false;
    Object.assign(npc, { kind: behaviour, _worldContentSeed: seedId, aiBehavior: behaviour,
      invulnerable: true, notoriety: 7, escortMasterSerial: who.serial, escortDestination: q.id,
      escortAcceptedAt: q.acceptedAt, escortExpiresAt: Date.now() + 30 * 60_000 });
    const robe = createItem(api, { parent: npc.serial, layer: 22, itemId: 0x1f03, hue: 1158,
      name: 'Night Post cloak', movable: false, blessed: true, map });
    if (!robe) { removeGuest(npc); return false; }
    dismiss(who, q);
    q.story.guestSerial = npc.serial;
    ai.attach(npc, behaviour);
    if (api.protocol?.mobileIncoming) api.game.sendToClientsNear?.(npc, api.protocol.mobileIncoming({
      ...npc, equipment: [{ serial: robe.serial, itemId: robe.itemId, hue: robe.hue, layer: robe.layer }],
    }));
    return true;
  }
  function follow(ctx, npc, state) {
    if (!owned(npc)) return;
    const who = mobileBySerial(api, npc.escortMasterSerial);
    const q = who?.mlQuests?.find(entry => entry.id === npc.escortDestination);
    if (!q || q.completed || q.turnedIn || guest(who, q) !== npc) return removeGuest(npc);
    if (npc.hp <= 0 || npc.ghost || npc.escortExpiresAt <= ctx.now) {
      dismiss(who, q);
      who.client?.sendSystemMessage?.('Meet your guest again at the dispatch post.');
      return;
    }
    // At Dugan's descent, just three walkable steps change Z by nine.
    // Movement validates each step. Only sign-in requires sharing a floor.
    if (who.client && !who.ghost && who.hp > 0 && who.map === npc.map &&
        sameLayer(who,npc) && distance(who,npc) <= 18) approach(api, ctx, npc, state, who, 320);
  }
  ai?.registerBehavior?.({ name: behaviour, tick: follow });
  if (ai?.attach) for (const npc of allMobiles(api, owned)) if (owned(npc)) ai.attach(npc, behaviour);

  function startGroup(hunt) {
    const id = groupId(hunt);
    const existing = spawner?.groups?.get(id);
    if (existing) return existing === controllers.get(id) ? 'existing' : 'failed';
    const { map, x, y, z, kind } = hunt;
    if (!spawner?.add || api.monsters?.get?.(kind)?.definitionId !== kind) return 'failed';
    const group = { id, map, rect: { x1:x-4, x2:x+4, y1:y-4, y2:y+4 }, kinds: [{kind,z}],
      maxCount: 3, fixedCount: true, walkable: true, proximityRange: 32, homeRange: 6,
      respawnMs: [20_000, 30_000] };
    disposers.get(id)?.();
    disposers.set(id, expeditionGroup(api, group));
    spawner.add(group);
    restoreExpedition(api, group);
    controllers.set(id, group);
    return 'added';
  }
  function installed(hunt) {
    const id = groupId(hunt);
    return controllers.has(id) && spawner?.groups?.get(id) === controllers.get(id);
  }
  // The persisted departure post is also the ownership marker for the
  // nearby field encounter. A registration after a wipe cannot create it.
  for (const hunt of hunts) if (find(posts.get(hunt.town))) startGroup(hunt);
  function reconcile({ facets } = {}, remove = false) {
    let added = 0, removed = 0, failed = 0;
    const wanted = new Map([...posts].filter(([,p]) => selected(facets, p) && !remove));
    for (const item of allItems(api, managed)) {
      if (!managed(item) || !selected(facets,item)) continue;
      if (matches(item, wanted.get(item.data.post))) wanted.delete(item.data.post);
      else if (destroyItemBySerial(api,item)) removed++;
      else failed++;
    }
    for (const p of wanted.values()) {
      const {x,y,z,map} = p;
      const item = createItem(api, { x,y,z,map, script: scriptName, itemId: art(p), hue: p.hall ? 2419 : 53,
        name: label(p), movable: false, _worldContentSeed: seedId, data: { post: p.id } });
      if (matches(item,p)) added++;
      else failed++;
    }
    for (const hunt of hunts) {
      if (!selected(facets,hunt)) continue;
      const id = groupId(hunt);
      if (remove) {
        if (installed(hunt)) { spawner.remove(id, {despawn:true}); removed++; }
        disposers.get(id)?.();
        disposers.delete(id);
        controllers.delete(id);
      } else {
        const status = startGroup(hunt);
        if (status === 'added') added++;
        if (status === 'failed') failed++;
      }
    }
    if (remove) for (const npc of allMobiles(api, owned)) {
      if (owned(npc) && selected(facets,npc)) removeGuest(npc);
    }
    return {added, removed, failed};
  }
  const unseed = registerWorldContentSeed(api, seedId, {
    preview() {
      const counts = Array(6).fill(0);
      for (const p of [...posts.values(), ...hunts]) counts[p.map]++;
      return {counts};
    },
    apply: reconcile, remove: opts => reconcile(opts, true),
  });
  function dispose() {
    unseed();
    for (const hunt of hunts) if (installed(hunt)) spawner.remove(groupId(hunt), {preserveRuntime:true});
    for (const release of disposers.values()) release();
    disposers.clear();
    ai?.unregisterBehavior?.(behaviour, {detach:false});
  }
  return { at, find, guest, enlist, close, dismiss, ferry, installed, dispose };
}
