// NodeUO's three-stage encounter. The Ilshenar XML spawners already
// supply the two construct types. The altar is a [createworld landmark.
import { registerWorldContentSeed } from '../_world-content.js';
import { payStage } from '../commands/quest/chain.js';
import { gatherMLProgress } from '../quests/_gather.js';

const CHAIN = 'the-exodus-encounter';
const ALTAR = 'exodus-summoning-altar';
const COMPONENT = 'exodus-component';
const COST = 6;
const SITE = { map: 2, x: 764, y: 643, z: 0 };

function atSite(item) {
  return item.script === ALTAR && !item.parent && item.map === SITE.map
    && item.x === SITE.x && item.y === SITE.y;
}

function payment(api, user) {
  const parts = [];
  let missing = COST;
  for (const item of api.game.inventory.packItems(user)) {
    if (item.definitionId !== COMPONENT || !Number.isSafeInteger(item.amount) || item.amount <= 0) continue;
    const take = Math.min(missing, item.amount);
    parts.push({ item, take });
    missing -= take;
    if (!missing) return parts;
  }
  return null;
}

function summon(api, world, altar, user) {
  const say = text => user?.client?.sendSystemMessage?.(text);
  if (!user?.client || user.ghost || user.hp <= 0 || !altar || !atSite(altar)
    || api.game.itemBySerial(altar.serial) !== altar || user.map !== altar.map
    || Math.max(Math.abs(user.x - altar.x), Math.abs(user.y - altar.y)) > 2
    || Math.abs(user.z - altar.z) > 16) return say('Stand beside the altar to begin the ritual.');

  const chains = api.systems.questChains;
  const progress = chains?.status(user, CHAIN);
  const ml = api.mlQuests ?? api.systems.mlQuests;
  const field = user.mlQuests?.find(q => q.id === 'exodus-encounter' && !q.turnedIn);
  const definition = field && ml?.getQuest(field.id);
  if (definition) gatherMLProgress(api, user, field, definition);
  const keyed = definition && field.progress['slay:exodus-minion'] >= 8
    && field.progress['collect:exodus-key'] && !field.progress['slay:exodus'];
  // A missed kill can be retried after collecting another six parts.
  const chainReady = progress && !progress.completed && [1, 2].includes(progress.stage)
    && !progress.counters['slay:exodus'];
  if (!chainReady && !keyed) return say('Bring the Covenant key after eight minions or claim Gather Mechanical Parts with [chain advance ' + CHAIN + '.');
  // A dual enrolment must never advance a paid chain stage for free.
  const parts = chainReady && payment(api, user);
  if (!parts && !keyed) return say('You need six Exodus Components in your backpack.');
  const bosses = api.systems.peerlessBosses;
  if (!bosses?.getBossDef?.('exodus') || !api.ctx?.spawnFactory || !api.monsters?.get('exodus')) {
    return say('The altar is dormant.');
  }
  const body = api.monsters.get('exodus').bodyId;
  const isExodus = m => m.kind === 'exodus' && m.body === body && m.hp > 0 && !m.ghost;
  if (api.game.findMobile(isExodus)) {
    return say('Exodus is already awake.');
  }

  const pos = { ...SITE, y: SITE.y - 3 };
  pos.z = api.game.movement.findStandingZ(pos.map, pos.x, pos.y, pos.z);
  const originalCounters = parts && { ...progress.counters };
  try {
    const boss = api.ctx.spawnFactory(world, 'exodus', pos);
    if (!boss?.serial || !isExodus(boss) || boss.map !== pos.map || boss.x !== pos.x || boss.y !== pos.y
      || api.game.mobileBySerial(boss.serial) !== boss) throw new Error('Invalid Exodus spawn');
    bosses.registerBossInstance(world, boss);
    if (parts && progress.stage === 1) {
      chains.recordAction(user, 'use', ALTAR);
      // Arm the kill objective before combat starts, using the normal stage payout.
      const result = chains.advance(user, CHAIN, [], reward => payStage(api, user, reward));
      if (!result.ok) throw new Error(result.reason);
    }
  } catch (error) {
    if (parts) progress.counters = originalCounters;
    // The factory can throw after inserting a mobile. No living Exodus
    // existed before this synchronous attempt, so remove only that spawn.
    const failed = api.game.findMobile(isExodus);
    if (failed) {
      api.ai?.detach?.(failed);
      api.game.mobile.destroy(failed);
      if (api.protocol?.removeEntity) api.game.sendToClientsNear(failed, api.protocol.removeEntity(failed.serial));
    }
    api.log?.('Exodus summoning failed: ' + error.message);
    return say('The summoning failed.');
  }

  if (!parts) return say('The Covenant key turns. Clockwork Exodus awakens!');
  for (const { item, take } of parts) {
    if (take === item.amount) {
      api.game.item.destroy(item);
      if (api.protocol?.removeEntity) user.client.send?.(api.protocol.removeEntity(item.serial));
    } else {
      item.amount -= take;
      world.markEntityProperties?.(item, 'item');
      if (api.protocol?.containerContentUpdate) user.client.send?.(api.protocol.containerContentUpdate(item, item.parent));
    }
  }
  say('Six components consumed. Clockwork Exodus awakens!');
}

export default function register(api) {
  const seed = {
    apply({ facets } = {}) {
      if (facets && !facets.includes(SITE.map)) return { added: 0 };
      if (api.game.findItem(atSite)) return { added: 0 };
      const z = api.game.movement.findStandingZ(SITE.map, SITE.x, SITE.y, SITE.z);
      // ServUO ExodusTomeAltar uses the ritual tome, not the portable deed.
      const item = api.game.item.create({ ...SITE, z, itemId: 0x1c11, hue: 1943, definitionId: ALTAR,
        name: 'Exodus Summoning Altar', script: ALTAR, movable: false });
      return item ? { added: 1 } : { failed: 1 };
    },
    remove({ facets } = {}) {
      if (facets && !facets.includes(SITE.map)) return { removed: 0 };
      const altar = api.game.findItem(atSite);
      return { removed: altar && api.game.item.destroy(altar) ? 1 : 0 };
    },
  };
  const unseed = registerWorldContentSeed(api, ALTAR, seed);
  if (api.world?._createWorldDone === true && !api.ctx?.isLaboratory) seed.apply();
  const unhook = api.corpse?.addKillHook?.((world, victim, killer) => {
    if (!killer?.client || !['exodus-minion', 'exodus-overseer'].includes(victim?.kind)
      || victim.controlMaster || victim.summoned || victim.client) return;
    const progress = api.systems.questChains?.status(killer, CHAIN);
    if (!progress || progress.completed || progress.counters['slay:exodus']) return;
    const item = api.game.mobile.giveItem(killer, {
      definitionId: COMPONENT, itemId: 0x1053, name: 'Exodus Component', amount: 1,
    }, { randomGrid: true });
    if (item) killer.client.sendSystemMessage?.('You recovered an Exodus Component.');
  });
  api.itemScripts?.register?.({ name: ALTAR, onUse(world, altar, user) {
    summon(api, world, altar, user);
    return true;
  } });
  return () => {
    unhook?.();
    unseed();
    api.itemScripts?.unregister?.(ALTAR);
  };
}
