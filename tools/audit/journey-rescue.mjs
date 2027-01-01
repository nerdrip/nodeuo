// Follow the notice board to each live enclosure. Learn the randomized
// trapper lock from its visible buttons only. No generator or trap data.
import assert from 'node:assert/strict';

const id='pride-of-the-ambush';
const dist=(a,b)=>a.map!==b.map?Infinity:Math.max(Math.abs(a.x-b.x),Math.abs(a.y-b.y));
const position=({x,y,z,map})=>({x,y,z,map});
const progress=entry=>entry?.progress?.['rescue:tiger-cub']??0;

async function unlock(bot) {
  const visited=new Set(), stack=[];
  // Each room has at most four neighbours. Even a full traversal of
  // a 16-cell tree visits at most 30 edges, including backtracking.
  for (let moves=1;moves<=30;moves++) {
    const room=bot.text().match(/Here: ([A-D][1-4])/u)?.[1];
    assert(room && bot.text().includes('Trapper lock'),'Expected the lock, got '+bot.text());
    visited.add(room);
    const open=bot.buttons().flatMap(({id,label})=>{
      const cell=label?.match(/to ([A-D][1-4])\s+\[open\]/u)?.[1];
      return cell ? [{id,cell}] : [];
    });
    let edge=open.find(e=>e.cell==='D4') ?? open.find(e=>!visited.has(e.cell));
    if (edge) stack.push(room);
    else {
      const parent=stack.pop();
      edge=open.find(e=>e.cell===parent);
    }
    assert(edge,'No open path from '+room);
    await bot.press(edge.id);
    if (edge.cell==='D4') return {moves,rooms:visited.size+1};
  }
  assert.fail('The lock did not lead to D4');
}

export async function rescue(bot) {
  const entry=()=>bot.mobile.mlQuests?.find(q=>q.id===id);
  const receipts=()=>bot.inventory().filter(it=>it.definitionId?.toLowerCase()==='skullofmotazz');
  const context=()=>bot.messages.slice(-3).join(' / ');
  const before=receipts().reduce((n,it)=>n+(it.amount??1),0);
  const cubs=[];
  assert(!entry(),'Expected a new rescue');
  for (let n=0;n<5;n++) {
    await bot.command('chronicles '+id);
    const clue=bot.text();
    const point=pattern=>{
      const m=clue.match(pattern);
      assert(m,'Missing rescue waypoint in '+clue);
      return {map:5,x:+m[1],y:+m[2]};
    };
    const site=point(/Free a tiger cub · Ter Mur (\d+), (\d+)/u);
    const home=point(/Kurak · home of the cubs · Ter Mur (\d+), (\d+)/u);
    await bot.travel(site,1);
    const door=[...bot.world.items.values()].find(i=>!i.parent && i.script==='enclosure-door' &&
      !dist(i,site) && dist(bot.mobile,i)<=2 && Math.abs(bot.mobile.z-i.z)<=16);
    assert(door,'No door at '+JSON.stringify(site)+' '+context());
    if (!n) {
      await bot.use(door.serial);
      await bot.press('Accept: rescue five cubs');
      assert(entry(),'Could not accept the rescue '+context());
    }
    assert.equal(progress(entry()),n);
    await bot.use(door.serial);
    const proof=await unlock(bot);
    assert.equal(door.cage?.owner,bot.mobile.serial,'The lock did not open');
    const serial=door.cage.cub;
    const cub=()=>bot.mobileBySerial(serial);
    const start=position(cub());
    let last=start,waits=0;
    const trail=[];
    async function waitForCub(finish=false) {
      for (let i=0;i<32;i++) {
        if (progress(entry())>n) return;
        const follower=cub();
        assert(follower && follower.hp>0 && !follower.ghost,'Lost cub '+serial+' '+context());
        last=position(follower);
        if (!i) trail.push([bot.position(),last]);
        if (!finish && dist(bot.mobile,follower)<=2) return;
        await bot.wait(500);
        waits++;
      }
      assert.fail('Cub did not follow '+JSON.stringify({last,home,player:bot.position(),serial,site,start,trail:trail.slice(-4)})+' '+context());
    }
    // Rest every time the cub lags behind. The normal AI moves it and
    // the regular enclosure timer credits and removes it on arrival.
    await bot.walk(home,1,()=>waitForCub());
    await waitForCub(true);
    assert.equal(progress(entry()),n+1);
    assert(!cub() && !bot.world.items.has(door.serial),'Enclosure still occupied after credit');
    cubs.push({door:door.serial,cub:serial,site,home,start,last,waits,lock:proof});
  }
  assert(entry().completed && !entry().turnedIn);
  await bot.command('chronicles '+id);
  assert.match(bot.text(),/5\/5 · Free the cubs/);
  await bot.press('Collect reward');
  assert(entry().turnedIn,'Rescue turn-in failed '+context());
  const after=receipts();
  assert.equal(after.reduce((n,it)=>n+(it.amount??1),0),before+1,'Missing Skull of Motazz');
  return {id,cubs,paid:[{type:'item',name:'SkullOfMotazz',amount:1,serial:after.at(-1).serial}]};
}
