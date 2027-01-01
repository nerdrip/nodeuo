// Leave starter gear and spending money in the backpack. The bank counts every
// nested item towards its 125 slots, so favour dense loads over trinkets.
import assert from 'node:assert/strict';
import { buildLiftReq, buildDropReq } from '../../apps/client/src/net/outgoing.js';
import { childrenOf, containerChildrenRecursive } from '../../apps/server/src/world/items.js';
import { encumbrance, pileWeight } from '../../apps/server/src/world/weight.js';
import { posts } from '../../apps/scripts/src/quests/_restored-catalog.js';

const isBanker = m => [m.kind,m.role,m.npcRole,m.vendorKind,m.behavior,m.aiBehavior]
  .some(v => String(v ?? '').toLowerCase() === 'banker');
const distance = (a,b) => a.map===b.map ? Math.max(Math.abs(a.x-b.x),Math.abs(a.y-b.y)) : Infinity;
const sum = (items,fn) => items.reduce((n,i)=>n+fn(i),0);
const freeSlots=new WeakMap();
const capacity=125;
const coins=0x0eed;
// These awards are also hand-ins in later chapters of the journey.
const supplies=new Set([
  'potion-greater-heal',
  'StasisChamberStator','BottledMyrmidexPheromone','BottleOfConcentratedInsecticide',
  'MyrmidexPopulationReport','MosaicOfHeluzz','TotemOfFabozz','FiresOfKukuzz',
  'SkullOfMotazz','SkullOfAphazz','DreamSerpentScale','SoulbinderTear',
]);

export async function bank(bot,items) {
  const {world,mobile,state}=bot;
  const layer=n=>[...childrenOf(world,mobile.serial)].find(i=>i.layer===n);
  const pack=layer(21);
  assert(pack,'Missing player backpack');
  const requested=new Set(items.map(i=>i.serial ?? i));
  const funds=()=>sum([...childrenOf(world,pack.serial)].filter(i=>i.itemId===coins),i=>i.amount || 1);
  const load=()=>encumbrance(world,mobile);
  const before=load();
  const serials=[];
  const receipt={deposited:0,banker:null,serials,stones:0,retained:requested.size,gold:0};
  const crowded=requested.size>=50;
  const burdened=before.weight>=before.capacity*0.75;
  if (requested.size<=20 && !burdened) return receipt;
  let spending=funds();
  const loads=[];
  for (const item of childrenOf(world,pack.serial)) {
    if (!requested.has(item.serial)) continue;
    if (item.itemId===coins) {
      // Gold normally weighs nothing. Only bank surplus whole piles under
      // slot/weight pressure. Keep a purse for equipment and future expenses.
      if ((!crowded && !burdened) || spending-item.amount<1000) continue;
      spending-=item.amount;
    }
    const contents=[item,...containerChildrenRecursive(world,item.serial)];
    // Never move unrequested personal effects inside a newly acquired bag.
    if (!contents.every(i=>requested.has(i.serial) && !supplies.has(i.definitionId))) continue;
    const weight=sum(contents,pileWeight);
    loads.push({item,slots:contents.length,weight});
  }
  loads.sort((a,b)=>b.weight/b.slots-a.weight/a.slots);
  // Use only the capacity observed on prior visits to plan this trip.
  let space=freeSlots.get(bot) ?? capacity, retained=requested.size, weight=before.weight;
  const selected=[];
  for (const entry of loads) {
    if (entry.slots>space) continue;
    if (entry.weight<2*entry.slots && !(crowded && retained>35) &&
        !(burdened && weight>before.capacity*0.6 && entry.weight>0)) continue;
    selected.push(entry);
    retained-=entry.slots;
    weight-=entry.weight;
    space-=entry.slots;
  }
  if (!selected.length) {
    // When the bank cannot accommodate the next bag, leave spare loot
    // behind in the temporary world. Never discard story hand-ins, money,
    // starter items, bound rewards or quest property.
    if (space<10 && (burdened || requested.size>=78)) {
      receipt.dropped=[];
      for (const {item,slots,weight} of loads) {
        if (item.itemId===coins || item.blessed || item.accountBound || item.questItem ||
            !item.gumpId || item.movable===false) continue;
        const contents=[...containerChildrenRecursive(world,item.serial)];
        if (contents.some(i=>i.itemId===coins || i.blessed || i.accountBound || i.questItem)) continue;
        await bot.wait(400);
        await bot.send(buildLiftReq(item.serial,item.amount??1));
        assert.equal(state.heldItem?.serial,item.serial,'Cannot lift surplus '+item.name);
        await bot.wait(150);
        const {x,y,z}=bot.position();
        await bot.send(buildDropReq(item.serial,x,y,z,0,0xffffffff));
        assert(!state.heldItem && !item.parent && item.x===x && item.y===y,'Cannot set down '+item.name);
        receipt.dropped.push({id:item.definitionId,serial:item.serial,slots,weight});
        receipt.retained-=slots;
        if (receipt.retained<60 && load().weight<before.capacity*0.60) break;
      }
    }
    return receipt;
  }
  await bot.travel(posts.get('britain'),1);
  // Hawkins is stationed just south of the dispatch post. Locate an actual
  // banker within visual range in case placement repair moved the NPC.
  const nearby=world.sectors.mobileSerialsNear(mobile.map,mobile.x,mobile.y,18);
  const npc=Array.from(nearby,s=>bot.mobileBySerial(s)).filter(m=>m && distance(m,mobile)<=18 && isBanker(m))
    .sort((a,b)=>distance(a,mobile)-distance(b,mobile))[0];
  assert(npc,'No banker near Britain dispatch');
  if (distance(npc,mobile)>8) await bot.walk({map:npc.map,x:npc.x,y:npc.y},5);
  const first=bot.messages.length;
  await bot.command('bank');
  const box=layer(29);
  const replies=bot.messages.slice(first);
  assert(box && state.openContainers.has(box.serial) && replies.some(m=>m.startsWith('@@OPEN_BANKER_GUMP@@')),
    'Bank did not open: '+replies.join(' '));
  receipt.banker=npc.name;
  const used=()=>[...containerChildrenRecursive(world,box.serial)].length;
  receipt.slotsBefore=used();
  receipt.carriedBefore=load().weight;
  const pocket=funds();
  for (const {item,slots,weight} of selected) {
    const slot=used();
    if (slot+slots>capacity) continue;
    const amount=item.amount || 1;
    const count=()=>sum([...childrenOf(world,box.serial)].filter(i=>i.itemId===item.itemId),i=>i.amount || 1);
    const before=count();
    await bot.wait(400);
    await bot.send(buildLiftReq(item.serial,amount));
    assert.equal(state.heldItem?.serial,item.serial,'Lift rejected: '+item.name+' '+bot.messages.at(-1));
    await bot.wait(150);
    await bot.send(buildDropReq(item.serial,30+10*(slot%12),30+10*Math.floor(slot/12),0,slot,box.serial));
    assert(!state.heldItem && count()===before+amount,
      'Bank rejected '+item.name+' '+bot.messages.at(-1));
    serials.push(item.serial);
    receipt.stones+=weight;
    if (item.itemId===coins) receipt.gold+=amount;
    receipt.deposited+=slots;
    receipt.retained-=slots;
  }
  receipt.slotsAfter=used();
  receipt.carriedAfter=load().weight;
  receipt.stones=Number(receipt.stones.toFixed(2));
  assert.equal(pocket-funds(),receipt.gold,'Backpack gold mismatch');
  freeSlots.set(bot,capacity-receipt.slotsAfter);
  return receipt;
}
