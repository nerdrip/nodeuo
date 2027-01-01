// A regular account in the production shard. Incoming actions go through
// the same game packet handlers as the client. No socket latency is modeled.
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { randomBytes } from 'node:crypto';
import { NetState, Stage } from '../../apps/server/src/net/net-state.js';
import { gumps, combat } from '../../apps/server/src/net/handlers.js';
import { regenTickBudgeted } from '../../apps/server/src/regen.js';
import { getItemScript } from '../../apps/server/src/world/item-scripts.js';
import { tickAllMobileScripts } from '../../apps/server/src/world/mobile-scripts.js';
import { buildCreateCharacter, buildMovementReq, buildUnicodeSpeech, buildUseReq, buildGumpResponse } from '../../apps/client/src/net/outgoing.js';
import { createTravel } from './journey-travel.mjs';

export function buttons(panel) {
  const commands = Array.from((panel?.layout ?? '').matchAll(/\{\s*([^}]+)\}/g),m=>m[1].trim().split(/\s+/));
  const labels=commands.filter(([t])=>t==='text'||t==='croppedtext');
  return commands.filter(c=>c[0]==='button' && +c[5]===1).map(c=>{
    const candidates=labels.filter(l=>+l[1]>=+c[1] && Math.abs(+l[2]-c[2])<=7);
    candidates.sort((a,b)=>a[1]-b[1]);
    const line=candidates[0];
    return {id:+c[7],label:line ? panel.texts[+line.at(-1)] : '',x:+c[1],y:+c[2]};
  });
}

function gameClock(ctx,player) {
  // Advance the actual game rules on a single thread, at shard cadences.
  // Don't run unrelated maintenance tasks, autosave, network flushes, etc.
  const real=Date.now;
  let now=real(), due=now+100, ticks=0;
  ctx.scheduler.stop();
  Date.now=()=>now;
  function advance(ms) {
    assert(Number.isFinite(ms) && ms>=0 && ms<=3600000);
    const end=now+ms;
    while (due<=end) {
      now=due;
      due+=100;
      ticks++;
      // The scheduler's outer band ends at 48 tiles. Include an
      // additional sector and retain any combatants on the ready queue.
      if (ticks%5===0) {
        const {map,x,y}=player;
        ctx.ai._tickAll(ctx.world.sectors.mobileSerialsNear(map,x,y,64));
      }
      combat.tick(ctx.world,(w,v,k)=>ctx.corpse.killMobile(w,v,k));
      if (ticks%100===0) ctx.spawner.tick();
      if (ticks%10===0) {
        regenTickBudgeted(ctx.world,1000,1024);
        // The adventure has one observer. Pulse ground props around
        // that observer, including the actual enclosure doors in Eodon.
        const {map,x,y}=player;
        // A released cub still belongs to the distant door. Its timer
        // must continue to run even after leaving the enclosure.
        const nearby=ctx.world.sectors.itemSerialsNear(map,x,y,48);
        for (const serial of map===5 ? ctx.world._tickingItems : nearby) {
          const item=ctx.world.items.get(serial);
          if (!item?.script) continue;
          const script=getItemScript(item.script);
          if (script?.hasTick) script.onTick?.(ctx.world,item,1);
        }
        tickAllMobileScripts(ctx.world,1);
      }
    }
    now=end;
  }
  return {advance,restore(){Date.now=real;}};
}

export async function makePlayer(ctx) {
  const {world}=ctx;
  const account=ctx.accounts.createAccount('journey',randomBytes(18).toString('hex'),'Player');
  const wire=Object.assign(new EventEmitter(),{readyState:1,bufferedAmount:0,send(){},close(){}});
  const state=new NetState(wire,{...ctx,id:1,remoteAddress:'127.0.0.1'});
  const messages=[];
  let panel,seq=0;
  const steps={walk:0,rejected:0,uses:0,buttons:0,attacks:0,commands:0};
  // This is the boundary after authentication. Character creation itself
  // must still pass account slot checks, placement, outfit and login hooks.
  Object.assign(state,{stage:Stage.CharList,account,accountName:account.username,
    send(){},sendSystemMessage(text){messages.push(String(text));}});
  const display=gumps.send;
  gumps.send=function(peer,spec,reply) {
    const id=display.call(this,peer,spec,reply);
    if (peer===state && id) panel={...spec,gumpId:id,serial:spec.serial??peer.mobile.serial};
    return id;
  };
  const submit=packet=>{
    assert.equal(state.account.accessLevel,'Player');
    assert(!state._closed);
    const handler=ctx.handlers[packet[0]];
    assert.equal(typeof handler,'function','Missing packet handler '+packet[0]);
    return handler(state,packet);
  };
  await submit(buildCreateCharacter({name:'Merida',city:1,profession:1}));
  assert.equal(state.stage,Stage.InWorld,'Character creation failed: '+messages.join(' '));
  const {mobile}=state;
  const clock=gameClock(ctx,mobile);
  function position() {
    const {x,y,z,map}=mobile;
    return {x,y,z,map};
  }
  function inventory() {
    const children=parent=>Array.from(world._childrenByParent.get(parent)??[],s=>world.items.get(s)).filter(Boolean);
    const pack=children(mobile.serial).find(i=>i.layer===21);
    assert(pack,'Missing backpack');
    const items=children(pack.serial);
    for(const i of items) items.push(...children(i.serial));
    return items;
  }
  function wait(ms) {
    clock.advance(ms);
    assert(!mobile.ghost && !mobile.dead && mobile.hp>0,'Player died at '+JSON.stringify(position()));
  }
  function send(packet) {
    if (packet[0]===0x05) steps.attacks++;
    return submit(packet);
  }
  function step(dir) {
    const from=position();
    const facing=mobile.stam>15 ? dir|0x80 : dir;
    const move=()=>submit(buildMovementReq(facing,seq=(seq+1)&255 || 1));
    if ((mobile.direction&7)!==(dir&7)) move();
    wait(Math.max(0,(state._nextStepAt??0)-Date.now()));
    move();
    const moved=from.x!==mobile.x || from.y!==mobile.y || from.map!==mobile.map;
    if (moved) steps.walk++;
    else steps.rejected++;
    return moved;
  }
  function command(line) {
    const key=line.split(' ')[0];
    assert.equal(ctx.commands.commands.get(key)?.access,'Player',line);
    steps.commands++;
    wait(250);
    panel=null;
    return send(buildUnicodeSpeech('['+line));
  }
  function use(serial) {
    steps.uses++;
    wait(600);
    panel=null;
    return send(buildUseReq(serial));
  }
  function press(label) {
    const buttonsNow=buttons(panel);
    const match=b=>typeof label==='number'?b.id===label:label instanceof RegExp?label.test(b.label):b.label?.includes(label);
    const selected=buttonsNow.find(match);
    assert(selected,'Missing button '+label+' in '+JSON.stringify(buttonsNow));
    const {serial,gumpId}=panel;
    panel=null;
    steps.buttons++;
    wait(150);
    return send(buildGumpResponse({serverSerial:serial,gumpSerial:gumpId,buttonId:selected.id}));
  }
  const bot={mobile,world,state,position,inventory,messages,steps,wait,step,command,use,press,send,
    get panel(){return panel;},get location(){return position();},text:()=>panel?.texts.join('\n')??'',
    mobileBySerial:serial=>world.mobiles.get(serial),
    buttons:()=>buttons(panel),
    async hunt(site){const {hunt}=await import('./journey-combat.mjs');return hunt(bot,site);},
    dispose(){clock.restore();gumps.send=display;},
  };
  bot.travel=createTravel(bot);
  bot.walk=bot.travel.walk;
  return bot;
}
