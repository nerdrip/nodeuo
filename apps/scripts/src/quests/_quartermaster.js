// The quartermaster takes actual pack gold at the Britain notice board.
// The broadsword uses the ordinary one-handed weapon profile.
import { openStandardList } from '../commands/_standard-list-gump.js';
import { nearbyItems } from '../_spatial.js';
import { findBackpack, packItems } from '../_inventory.js';
import { handInGathered } from './_gather.js';

const board = { map:1, x:1495, y:1628, z:10 };
const sword = {
  definitionId:'expedition-broadsword', itemId:0x0f5e, name:'Expedition broadsword',
  amount:1, stackable:false, weight:5, equipLayer:1, strReq:25,
  category:'sword', kind:'weapon', twoHanded:false,
  weapon:{ range:1, skill:41, minDamage:14, maxDamage:16, speed:33 },
};

const tonic = {
  definitionId:'potion-greater-heal', itemId:0x0f0c, name:'Greater heal potion',
  script:'potion-heal', amount:1, weight:1, stackable:true,
};

function counter(api,player) {
  if (!player || player.ghost || player.hp<=0 || player.map!==board.map ||
    Math.max(Math.abs(player.x-board.x),Math.abs(player.y-board.y))>2 ||
    Math.abs(player.z-board.z)>8 || (player.nodeUOWorldLayer || 'base')!=='base') return;
  for (const item of nearbyItems(api,board,0)) {
    if (item.script==='quest-ledger' && item._worldContentSeed==='quest-ledger' &&
      item.definitionId==='quest-ledger-britain' && !item.movable && !item.parent &&
      item.z===board.z && api.ai?.canSee?.(player,item)!==false) return item;
  }
}

function purchase(api,player,state,{stock,cost}) {
  const say = s => state.sendSystemMessage?.(s);
  const pack = findBackpack(api,player);
  if (!pack || state.heldItem) return say('You need a backpack and a free cursor.');
  const items = [...packItems(api,player)];
  if (items.length >= (pack.capacity ?? 125) || api.corpse?.canCarryLoot?.(api.world,player,stock)===false) {
    return say('Make room in your backpack before buying supplies.');
  }
  const coins = new Map();
  let left = cost;
  for (const item of items) {
    if (item.itemId!==0x0eed || item.blessed || item.accountBound || item.questItem ||
        !Number.isSafeInteger(item.amount) || item.amount<=0) continue;
    const take = Math.min(left,item.amount);
    coins.set(item,take);
    left -= take;
    if (!left) break;
  }
  if (left) return say('Bring '+cost+' gold in your backpack.');
  const order = api.game.mobile.giveItem(player,stock,{randomGrid:true,notify:false});
  if (!order) return say('The order could not be filled. Your gold is untouched.');
  handInGathered(api,player,coins);
  if (api.protocol?.containerContentUpdate) state.send?.(api.protocol.containerContentUpdate(order,pack.serial));
  say(stock===sword ? 'You bought an expedition broadsword. Equip it in your right hand.'
    : 'You bought a greater heal potion. Drink it when wounded.');
}

export function quartermaster(api) {
  if (!api.commands?.register) return () => {};
  const sessions = new WeakMap();
  let active = true;
  api.commands.register({
    name:'huntgear', access:'Player', help:'[huntgear — purchase expedition supplies at the Britain notice board.',
    run({state,sender}) {
      const post = counter(api,sender);
      if (!post) return state.sendSystemMessage('Visit the Britain notice board on Trammel (1495, 1628).');
      const token = {};
      sessions.set(sender,token);
      openStandardList(api,state,{
        title:'Britain  /  Expedition quartermaster', gumpId:0x45514752,
        rows:[
          {label:'Buy expedition broadsword  /  95 gold  /  25 STR',stock:sword,cost:95},
          {label:'Buy greater heal potion  /  80 gold',stock:tonic,cost:80},
          {label:'Leave'},
        ],
        onSelect(row) {
          if (!active || sessions.get(sender)!==token) return;
          sessions.delete(sender);
          if (!row.stock || state.mobile!==sender || sender.client!==state || state._closed || counter(api,sender)!==post) return;
          const journal = api.world.mutationJournal;
          const pay = () => purchase(api,sender,state,row);
          if (journal?.withEntities) journal.withEntities(pay);
          else pay();
        },
      });
    },
  });
  return () => { active=false; api.commands.unregister?.('huntgear'); };
}
