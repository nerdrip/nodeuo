// `[vet` — Veterinary skill. Heals pets / friendly creatures using
// bandages. ServUO Skills/Veterinary.cs: each successful application
// heals 5..15 + Vet/15 HP, fizzles if the target is human (only
// Healing skill applies to players). Burns 1 bandage on success;
// keeps it on resist (fizzle).

import { effectiveSkill as readSkill } from '../_rules.js';
import { findBackpack, findInPack } from '../_inventory.js';
import { destroyItemBySerial } from '../_items.js';
import { nearbyMobiles, sendToClientsNear } from '../_spatial.js';
import { itemBySerial, mobileBySerial } from '../_entities.js';

const SKILL_VETERINARY = 40;
const SKILL_ANIMAL_LORE =  3;
const COOLDOWN_MS = 10_000;
const HEALER_FEE = 100;
const cooldown = new WeakMap();

function nearHealer(api, owner, pet = null) {
  const inReach = (npc, actor) => npc.map === actor.map
    && (npc.nodeUOWorldLayer ?? 'base') === (actor.nodeUOWorldLayer ?? 'base')
    && Math.max(Math.abs(npc.x - actor.x), Math.abs(npc.y - actor.y)) <= 2
    && Math.abs((npc.z ?? 0) - (actor.z ?? 0)) <= 12 && api.ai?.canSee?.(npc, actor) !== false;
  for (const npc of nearbyMobiles(api, owner, owner, 2)) {
    if (npc.isPlayer || npc.client || npc.controlMaster || npc.summoned || npc.ghost || npc.dead || !(npc.hp > 0)) continue;
    if (![npc.npcRole, npc.npcKind, npc.kind, npc.aiBehavior].includes('healer')) continue;
    if (inReach(npc, owner) && (!pet || inReach(npc, pet))) return true;
  }
  return false;
}

function healerPayment(api, owner) {
  const pack = findBackpack(api, owner);
  if (!pack || !api.items?.consumeUpTo || !api.items.containerChildrenRecursive) return null;
  const gold = item => item.itemId === 0x0eed && item.amount > 0;
  let total = 0;
  const piles = [];
  // Use exactly the traversal used by consumeUpTo, including nested bags.
  for (const item of api.items.containerChildrenRecursive(api.world, pack.serial)) {
    if (!gold(item)) continue;
    piles.push(item);
    total += item.amount;
    if (total >= HEALER_FEE) break;
  }
  if (total < HEALER_FEE) return null;
  return () => {
    if (api.items.consumeUpTo(api.world, pack.serial, gold, HEALER_FEE) !== HEALER_FEE) return false;
    for (const pile of piles) {
      if (itemBySerial(api, pile.serial)) {
        owner.client?.send?.(api.protocol.containerContentUpdate(pile, pile.parent));
      } else owner.client?.send?.(api.protocol.removeEntity(pile.serial));
    }
    return true;
  };
}

export default function register(api) {
  if (!api.targeting || !api.skillGain || !api.world) return () => {};

  const bandageInPack = mob => findInPack(api, mob, it => it.itemId === 0x0E21 && it.amount > 0);
  const ready = mob => Date.now() >= (cooldown.get(mob) ?? -Infinity) + COOLDOWN_MS;
  function spend(mob, stack) {
    if (!stack || stack.amount <= 0) return false;
    if (stack.amount === 1) {
      if (!destroyItemBySerial(api, stack)) return false;
      if (api.protocol?.removeEntity) mob.client?.send?.(api.protocol.removeEntity(stack.serial));
    } else {
      stack.amount--;
      api.world.markEntityProperties?.(stack, 'item');
      if (api.protocol?.containerContentUpdate) {
        mob.client?.send?.(api.protocol.containerContentUpdate(stack, stack.parent));
      }
    }
    return true;
  }

  api.commands.register({
    name: 'petres',
    help: '[petres — revive a bonded pet with a bandage, 80 Veterinary and 80 Animal Lore. [petres healer costs 100 gp.',
    access: 'Player',
    run({ sender: owner, state }, args = []) {
      const say = text => state.sendSystemMessage(text);
      const hired = args[0]?.toLowerCase() === 'healer';
      if (args.length && !hired) return say('Use [petres or [petres healer.');
      function payment(pet = null) {
        if (state._closed || state.mobile !== owner || mobileBySerial(api, owner.serial) !== owner) return false;
        if (owner.ghost || owner.dead || !(owner.hp > 0)) { say('You must be alive to tend your pet.'); return false; }
        if (!ready(owner)) { say('You must wait before bandaging again.'); return false; }
        if (hired) {
          if (!nearHealer(api, owner, pet)) { say('Stand with your pet within two tiles of a healer.'); return false; }
          const pay = healerPayment(api, owner);
          if (!pay) say(`You need ${HEALER_FEE} gold in your backpack.`);
          return pay;
        }
        if (readSkill(owner, SKILL_VETERINARY) < 80 || readSkill(owner, SKILL_ANIMAL_LORE) < 80) {
          say(`You need 80 Veterinary and 80 Animal Lore. Use [petres healer near a healer for ${HEALER_FEE} gp.`);
          return false;
        }
        const bandage = bandageInPack(owner);
        if (!bandage) { say('You have no clean bandages.'); return false; }
        return () => spend(owner, bandage);
      }
      if (!payment()) return;
      say(`Target your bonded pet spirit within two tiles. Cost: ${hired ? HEALER_FEE + ' gp' : 'one clean bandage'}.`);
      api.targeting.request(state, picked => {
        if (!picked?.serial) return;
        const pet = mobileBySerial(api, picked.serial >>> 0);
        const pay = payment(pet);
        if (!pay) return;
        const ok = api.corpse?.resurrectPet?.(api.world, pet, owner, pay);
        if (!ok) return say('Choose your fallen bonded pet within two tiles and in sight.');
        cooldown.set(owner, Date.now());
        say(`${pet.name ?? 'Your pet'} returns to life.${hired ? ' The healer takes ' + HEALER_FEE + ' gp.' : ''}`);
        api.combat?.playSoundNear?.(api.world, pet, 0x214);
        if (hired) return;
        api.skillGain.tryGain?.(owner, SKILL_VETERINARY, 80);
        api.skillGain.tryGain?.(owner, SKILL_ANIMAL_LORE, 80);
      }, { kind: 0 });
    },
  });

  api.commands.register({
    name: 'vet',
    help: '[vet — bandage-heal a pet or animal.',
    access: 'Player',
    run(ctx) {
      const mob = ctx.sender;
      if (mob.ghost || mob.dead || mob.hp <= 0) return ctx.state.sendSystemMessage('You cannot heal while dead.');
      if (!ready(mob)) {
        ctx.state.sendSystemMessage('You must wait before bandaging again.');
        return;
      }
      // Simple pack-search for a bandage (UO art id 0x0E21).
      if (!bandageInPack(mob)) {
        ctx.state.sendSystemMessage('You have no bandages.');
        return;
      }
      ctx.state.sendSystemMessage('Heal which animal?');
      api.targeting.request(ctx.state, (picked) => {
        if (!picked?.serial) return;
        const target = mobileBySerial(api, picked.serial >>> 0);
        if (!target) return;
        if (ctx.state._closed || (ctx.state.mobile && ctx.state.mobile !== mob)
            || mob.ghost || mob.dead || mob.hp <= 0 || !ready(mob)) return;
        if (target.map !== mob.map || (target.nodeUOWorldLayer ?? 'base') !== (mob.nodeUOWorldLayer ?? 'base')
            || Math.max(Math.abs(mob.x - target.x), Math.abs(mob.y - target.y)) > 2
            || api.ai?.canSee?.(mob, target) === false) return ctx.state.sendSystemMessage('That creature is too far away.');
        if (target.ghost || target.hp <= 0) return ctx.state.sendSystemMessage('Use [petres to revive a bonded pet.');
        // Restrict to non-human bodies — humans heal via [bandage / Healing.
        const isHuman = target.client || target.isPlayer || target.body === 0x0190 || target.body === 0x0191;
        if (isHuman) {
          ctx.state.sendSystemMessage('Use the Healing skill on humans.');
          return;
        }
        if ((target.hp ?? 0) >= (target.hpMax ?? 0)) {
          ctx.state.sendSystemMessage('That creature is already at full health.');
          return;
        }
        const bandage = bandageInPack(mob);
        if (!bandage) return ctx.state.sendSystemMessage('You have no bandages.');
        cooldown.set(mob, Date.now());
        // Skill check: Veterinary primary, Animal Lore as a 50% bonus.
        const vet  = readSkill(mob, SKILL_VETERINARY);
        const lore = readSkill(mob, SKILL_ANIMAL_LORE);
        const score = vet + lore * 0.5;
        const success = Math.random() * 100 < score;
        if (!success) {
          ctx.state.sendSystemMessage('You failed to heal the animal.');
          api.skillGain.tryGain?.(mob, SKILL_VETERINARY, 0.6);
          return;
        }
        const heal = 5 + Math.floor(Math.random() * 11) + Math.floor(vet / 15);
        if (!spend(mob, bandage)) return;
        target.hp = Math.min(target.hpMax ?? target.hp, (target.hp | 0) + heal);
        ctx.state.sendSystemMessage(`You heal the ${target.name ?? 'creature'} for ${heal} hit points.`);
        api.skillGain.tryGain?.(mob, SKILL_VETERINARY, 1.0);
        // Broadcast updated HP.
        if (api.protocol?.healthUpdate) {
          const pkt = api.protocol.healthUpdate({
            serial: target.serial, current: target.hp, max: target.hpMax ?? target.hp,
          });
          sendToClientsNear(api, target, pkt);
        }
      });
    },
  });

  return () => { api.commands.unregister('vet'); api.commands.unregister('petres'); };
}
