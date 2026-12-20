// Twisted Weald. The altar exchanges six physical offerings for an arena
// reservation. Party members enter individually through the same UO gump.
import { registerWorldContentSeed } from '../_world-content.js';
import { openStandardList } from '../commands/_standard-list-gump.js';
import { findStandingZ, teleportMobile } from '../_movement.js';
import { isInPack } from '../_inventory.js';

const BOSS = 'dread-horn';
const ARENA = 'twisted-weald';
const KEY = 'twisted-weald-key';
const MINUTE = 60_000;
const LIFETIME = 7 * 24 * 60 * MINUTE;
const COOLDOWN = 15 * MINUTE;
const WEALD = { map:2, x:2170, y:1255, z:-60 };
const ALTAR = { ...WEALD, definitionId:'TwistedWealdAltar', name:'Twisted Weald Altar',
  script:'twisted-weald-altar', itemId:0x207c, movable:false };
const EXIT = { map:2, x:2139, y:1271, z:-57, definitionId:'TwistedWealdExit',
  name:'Return to Ilshenar', script:'twisted-weald-exit', itemId:0x1822, movable:false };
const OUTSIDE = { map:2, x:1448, y:1537, z:-28 };
const BOSS_POINT = { map:2, x:2137, y:1247, z:-60 };
const ENTRY = { map:2, x:2151, y:1261, z:-60 };

const SOURCES = new Map([
  ['BlightedCotton','cotton in the Weald'], ['ThornyBriar','briars in the Weald'],
  ['GnawsFang',"Gnaw's fang"], ['IrksBrain',"Irk's brain"],
  ['LissithsSilk',"Lady Lissith's silk"], ['SabrixsEye',"Lady Sabrix's eye"],
]);
const DROPS = new Map([
  ['gnaw','GnawsFang'], ['irk','IrksBrain'],
  ['lady-lissith','LissithsSilk'], ['lady-sabrix','SabrixsEye'],
]);

function at(item, site) {
  return item?.script === site.script && !item.parent && item.map === site.map
    && item.x === site.x && item.y === site.y;
}

function close(api, mob, item, range = 2) {
  return mob?.client?.mobile === mob && mob?.client && mob.map === item.map
    && (mob.nodeUOWorldLayer || 'base') === (item.nodeUOWorldLayer || 'base')
    && Math.max(Math.abs(mob.x-item.x), Math.abs(mob.y-item.y)) <= range && Math.abs(mob.z-item.z) <= 16
    && api.game.mobileBySerial(mob.serial) === mob && api.game.itemBySerial(item.serial) === item;
}

function standing(api, pos) {
  const z = findStandingZ(api, pos.map, pos.x, pos.y, pos.z);
  return Number.isFinite(z) ? { ...pos, z } : null;
}

function expired(item) {
  return item.spawnedAt != null && item.spawnedAt + LIFETIME <= Date.now();
}

// Registered with the other XML item scripts. Keep the deadline on the
// physical key so trading it, reloading or relogging cannot refresh it.
export function buildWealdKey(api) {
  return {
    name: KEY, hasTick:true,
    onPickUp(world, item) { item.spawnedAt ??= Date.now(); },
    onTick(world, item) {
      item.spawnedAt ??= Date.now();
      if (!expired(item)) return;
      const owner = item.parent && api.game.mobileBySerial(api.game.itemBySerial(item.parent)?.parent);
      if (!api.game.item.destroy(item) || !api.protocol?.removeEntity) return;
      const packet = api.protocol.removeEntity(item.serial);
      if (item.parent) owner?.client?.send?.(packet);
      else api.game.sendToClientsNear(item, packet);
    },
    onUse(world, item, user) {
      if (!user?.client || !(item.parent ? isInPack(api,item,user) : close(api,user,item))) return true;
      if (expired(item)) user.client.sendSystemMessage('This offering has withered.');
      else user.client.sendSystemMessage('Gather the six offerings and visit the Twisted Weald altar in Ilshenar at 2170, 1255.');
      return true;
    },
  };
}

function drop(api, corpse, id, key = false) {
  const type = api.itemTypes?.resolve?.(id);
  if (!type?.itemId) return;
  const item = api.game.item.create({
    definitionId:id, itemId:type.itemId, hue:type.hue ?? 0, name:type.name,
    map:corpse.map, parent:corpse.serial, x:70, y:80,
    ...(key ? { script:KEY, weight:1, blessed:true } : {}),
  });
  if (key && item) item.spawnedAt = Date.now();
}

function offering(api, user) {
  const items = new Map();
  if (api.game.inventory.findBackpack(user)) {
    for (const item of api.game.inventory.packItems(user)) {
      if (item.script !== KEY || !SOURCES.has(item.definitionId) || !item.blessed || expired(item)
        || item.container || item.locked || item.movable === false || (item.amount ?? 1) !== 1) continue;
      items.set(item.definitionId, item);
    }
  }
  return items;
}

function update(api, altar, state) {
  altar.peerless = state;
  api.world.markEntityProperties?.(altar, 'item');
}

function dismiss(api, boss) {
  api.ai?.detach?.(boss);
  if (api.game.mobile.destroy(boss) && api.protocol?.removeEntity) {
    api.game.sendToClientsNear(boss, api.protocol.removeEntity(boss.serial));
  }
}

function activeEncounter(api, altar) {
  const state = altar.peerless;
  if (!state?.bossSerial) return null;
  const boss = api.game.mobileBySerial(state.bossSerial);
  if (boss?.kind === BOSS && boss._peerlessArenaName === ARENA && boss.hp > 0) {
    if (Date.now() < state.expiresAt) return state;
    dismiss(api, boss);
  }
  api.systems.instancedPeerless?.release(BOSS);
  update(api, altar, {});
  return null;
}

function enter(api, user, dest) {
  const moved = teleportMobile(api, user, dest, {refresh:user.client});
  return !!moved && user.map === dest.map && user.x === dest.x && user.y === dest.y;
}

function eligible(api, altar, user) {
  return at(altar, ALTAR) && close(api,user,altar) && !user.ghost && user.hp > 0;
}

function summon(api, altar, user, state) {
  if (state !== user.client || !eligible(api,altar,user)) return;
  const say = message => state.sendSystemMessage(message);
  const encounter = activeEncounter(api,altar);
  const dest = standing(api, ENTRY);
  if (!dest) return say('The path into the lair is blocked.');
  if (encounter) {
    if (encounter.members.includes(user.serial)) enter(api,user,dest);
    else say('Another group is facing Dread Horn.');
    return;
  }
  const { peerless, peerlessBosses, instancedPeerless } = api.systems;
  if (altar.peerless?.readyAt > Date.now() || peerless?.isOnCooldown(ARENA)) {
    return say('The altar is recovering. Try again later.');
  }
  const payment = offering(api,user);
  if (payment.size !== SOURCES.size) return say('You need all six offerings in your backpack.');
  const point = standing(api, BOSS_POINT);
  if (!point || !api.ctx?.spawnFactory || !api.monsters?.get(BOSS)
    || !peerlessBosses?.getBossDef(BOSS) || !api.game.findItemNear(EXIT, i => at(i, EXIT), {range:1})) {
    return say('The altar is dormant. Your offerings are safe.');
  }
  const isHere = m => m.kind === BOSS && m.map === point.map && m.x === point.x && m.y === point.y && m.hp > 0;
  const party = api.party?.partyOf?.(user.serial);
  if (api.game.findMobileNear(point, isHere, {range:1}) || !instancedPeerless?.claim(BOSS,party,user)) {
    return say('Dread Horn is already awake.');
  }
  const members = new Set([user.serial]);
  for (const serial of party?.members ?? []) {
    const member = api.game.mobileBySerial(serial);
    if (member && close(api,member,altar,8) && !member.ghost && member.hp > 0) members.add(member.serial);
  }

  let boss;
  try {
    boss = api.ctx.spawnFactory(api.world,BOSS,point);
    if (!boss || !isHere(boss) || api.game.mobileBySerial(boss.serial) !== boss) throw new Error('invalid spawn');
    boss._peerlessArenaName = ARENA;
    peerlessBosses.registerBossInstance(api.world,boss);
    const current = offering(api,user);
    if (!eligible(api,altar,user) || [...payment].some(([id, it]) => current.get(id) !== it)) {
      throw new Error('offerings changed');
    }
    if (!enter(api,user,dest)) throw new Error('entry failed');
  } catch (error) {
    const failed = api.game.findMobileNear(point,isHere,{range:1});
    if (failed) dismiss(api,failed);
    instancedPeerless.release(BOSS);
    api.log?.('Twisted Weald ritual failed: ' + error.message);
    return say('The ritual failed. Your offerings are safe.');
  }
  update(api, altar, { bossSerial:boss.serial, members:[...members], expiresAt:Date.now()+90*MINUTE });
  for (const item of payment.values()) api.game.item.destroy(item);
  for (const item of payment.values()) {
    if (api.protocol?.removeEntity) state.send(api.protocol.removeEntity(item.serial));
  }
  say('Dread Horn awakens! Return through the portal at 2139, 1271.');
  for (const serial of members) {
    if (serial !== user.serial) api.game.mobileBySerial(serial)?.client?.sendSystemMessage?.('Use the Twisted Weald altar to join the hunt.');
  }
}

function useAltar(api, altar, user) {
  if (!eligible(api,altar,user)) return;
  const state = user.client;
  if (activeEncounter(api,altar)) return summon(api,altar,user,state);
  const items = offering(api,user);
  const rows = [...SOURCES].map(([key,label]) => ({label:(items.has(key) ? 'Ready - ' : 'Missing - ') + label}));
  if (items.size === SOURCES.size) rows.push({label:'Offer all six and enter the lair', confirm:true});
  rows.push({label:'Cancel'});
  let answered = false;
  openStandardList(api,state,{
    title:'Twisted Weald   ' + items.size + '/6 offerings', gumpId:0x5745414c, rows,
    onSelect(row) {
      if (answered) return;
      answered = true;
      if (row.confirm) summon(api,altar,user,state);
    },
  });
}

function leave(api, portal, user) {
  if (!at(portal,EXIT) || !close(api,user,portal)) return;
  const dest = standing(api,OUTSIDE);
  if (dest) enter(api,user,dest);
}

export default function register(api) {
  const { peerless, instancedPeerless } = api.systems;
  const arena = peerless?.registerArena({
    name:ARENA, requiredKeys:[...SOURCES.keys()], bossKind:BOSS,
    spawnAt:BOSS_POINT, teleportTo:ENTRY, cooldownMs:COOLDOWN,
  });
  const locate = site => api.game.findItemNear(site, it => at(it,site), {range:1});
  const unseed = registerWorldContentSeed(api,ARENA,{
    apply({ facets } = {}) {
      const result = {added:0, failed:0};
      for (const site of [ALTAR,EXIT]) {
        if (facets && !facets.includes(site.map)) continue;
        if (locate(site)) continue;
        const pos = standing(api,site);
        if (pos && api.game.item.create(pos)) result.added++;
        else result.failed++;
      }
      return result;
    },
    remove({ facets } = {}) {
      let removed = 0;
      if (facets && !facets.includes(WEALD.map)) return {removed};
      const altar = locate(ALTAR);
      if (altar && activeEncounter(api,altar)) return {removed, failed:1};
      for (const site of [ALTAR,EXIT]) {
        const item = locate(site);
        if (item && api.game.item.destroy(item)) removed++;
      }
      return {removed};
    },
  });
  api.itemScripts?.register?.({
    name:ALTAR.script, hasTick:true,
    onTick(world,altar) {
      if (at(altar,ALTAR) && altar.peerless?.bossSerial) activeEncounter(api,altar);
    },
    onUse(world,altar,user) { useAltar(api,altar,user); return true; },
  });
  api.itemScripts?.register?.({
    name:EXIT.script,
    onUse(world,portal,user) { leave(api,portal,user); return true; },
    onWalkOn(world,portal,user) { leave(api,portal,user); },
  });
  function onDeath({victim,corpse}) {
    if (!corpse || !victim || victim.map !== WEALD.map || victim.client || victim.isPlayer
      || victim.controlMaster || victim.summoned || victim.summonedBy) return;
    const key = DROPS.get(victim.kind);
    if (key) {
      // Only the named creatures in Twisted Weald drop offerings.
      if (victim.x >= 2080 && victim.x <= 2240 && victim.y >= 1080 && victim.y <= 1280) {
        drop(api,corpse,key,true);
      }
      return;
    }
    if (victim.kind !== BOSS || victim._peerlessArenaName !== ARENA) return;
    const altar = locate(ALTAR);
    if (altar?.peerless?.bossSerial !== victim.serial) return;
    update(api,altar,{readyAt:Date.now()+COOLDOWN});
    instancedPeerless?.release(BOSS);
    peerless?.markFinished(ARENA);
    drop(api,corpse,'DreadHornMane');
    if (Math.random() < 0.05) drop(api,corpse,'PristineDreadHorn');
  }
  api.events?.on('mobile:killed',onDeath);
  return () => {
    api.events?.off('mobile:killed',onDeath);
    if (arena) peerless.unregisterArena(ARENA,arena);
    unseed();
    api.itemScripts?.unregister?.(ALTAR.script);
    api.itemScripts?.unregister?.(EXIT.script);
  };
}
