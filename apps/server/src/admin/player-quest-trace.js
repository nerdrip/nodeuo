import {parseSerial} from './route-helpers.js';
import {getQuest as getMondainQuest} from '../systems/quests/mlquests.js';

const label=obj=>obj.target ?? obj.resource ?? obj.npc ?? obj.region ?? obj.spell
  ?? (obj.kind==='escort'?`${obj.fromRegion}:${obj.toRegion}`:'global');
const short=value=>String(value??'').slice(0,100);
const location=p=>({map:p.map??1,x:p.x,y:p.y,z:p.z});

function authoredQuest(entry,registry,hasPack) {
  const def=registry?.getQuest?.(entry.id);
  if(!def)return {kind:'quest',id:entry.id,reason:'Definition missing from active registry'};
  const goals=def.objectives.map((obj,i)=>{
    const current=Number(entry.progress?.[i])||0,required=obj.count??1;
    return {kind:obj.kind,target:label(obj),current,required,done:current>=required};
  });
  const ready=goals.every(g=>g.done);
  const gathered=goals.some(g=>g.kind==='gather');
  const reason=!hasPack?'Reward delivery requires a backpack':
    gathered?'Gather counts are cached. Refresh the quest book in game before turning in.':
    !ready?'Outstanding objectives':'Objectives credited. Check reward templates and backpack capacity if delivery fails.';
  return {kind:'quest',id:entry.id,name:def.name,goals,ready,reason};
}

function storyQuest(id,progress,engine,items,hasPack,truncated) {
  const def=engine?.get?.(id);
  const row={kind:'chain',id,name:def?.title,stage:progress.stage};
  if(progress.completed)return {...row,reason:'Chain completed'};
  const stage=def?.stages?.[progress.stage];
  if(!stage || !engine?.objectiveProgress)return {...row,reason:'Chain or stage unavailable'};
  const counters=Object.create(null);
  const unavailable=engine.unavailableObjectives?.({stages:[stage]})??[];
  const goals=stage.objectives.map(obj=>{
    const target=label(obj), key=`${obj.kind}:${target}`;
    counters[key]=Number(progress.counters?.[key])||0;
    const tally=engine.objectiveProgress(progress,obj,items);
    return {kind:obj.kind,target,...tally,
      packed:obj.kind==='collect'?engine.collectionCount?.(items,obj.resource):undefined,
      minutes:obj.target==='meditate-2h'?Math.floor((progress.meditatedMs??0)/60000):undefined};
  });
  const ready=goals.every(g=>g.done);
  const reason=unavailable.length?'Missing action sources · '+unavailable.join(', '):
    truncated && goals.some(g=>g.kind==='collect')?'Inventory sample incomplete':
    !ready?'Outstanding objectives':progress.settling?'Settlement in progress':
    !hasPack && (stage.reward?.gold>0 || stage.reward?.items?.length)?'Reward delivery requires a backpack':
    'Objectives credited. Claim with [chain advance '+id;
  return {...row,goals,ready,counters,reason,stageName:stage.title};
}

function mondainQuest(entry) {
  const def=getMondainQuest(entry.id);
  const row={kind:'mondain',id:entry.id,name:def?.title};
  if(entry.turnedIn)return {...row,reason:'Already claimed'};
  if(!def)return {...row,reason:'Definition missing from active registry'};
  const goals=def.objectives.map(o=>{
    if(o.type==='story'){
      const done=!!o.destination && o.destination===entry.progress?.story;
      return {kind:o.type,target:o.destination,current:Number(done),required:1,done};
    }
    const target=o.kind??o.itemType??o.keyword??'?';
    const key=o.type==='escort'?'escort':o.type+':'+target;
    const current=Number(entry.progress?.[key])||0,required=o.count??1;
    return {kind:o.type,target,current,required,done:current>=required};
  });
  const choices=(def.rewardChoices??[]).map(c=>c.key);
  const pending=goals.some(g=>g.kind==='story'&&!g.done);
  return {...row,goals,ready:!!entry.completed&&!pending,reason:pending?'Visit the Night Post · [stories '+entry.id:
    !entry.completed?'Completion flag is pending':
    choices.length?'Select a reward · '+choices.join(', '):'Ready for [mlquest turn '+entry.id};
}

// Only projected fields are returned. Never send account, inventory rows,
// entire player objects or runtime callbacks to the rehearsal UI.
export function playerQuestTrace(ctx,mob) {
  const inventory=ctx?.game?.inventory;
  const hasPack=inventory?.findBackpack?!!inventory.findBackpack(mob):null;
  const items=[];
  let truncated=false;
  const chains=Object.entries(mob._chainQuests??{});
  if(chains.length && hasPack!==false) {
    for(const item of inventory?.packItems?.(mob)??[]) {
      if(items.length>=2048){truncated=true;break;}
      items.push(item);
    }
  }
  const quests=[
    ...(mob.activeQuests??[]).slice(0,256).map(q=>authoredQuest(q,ctx.quests,hasPack!==false)),
    ...chains.slice(0,128).map(([id,q])=>storyQuest(id,q,ctx.systems?.questChains,items,hasPack!==false,
      truncated || !inventory?.packItems)),
    ...(mob.mlQuests??[]).slice(0,256).map(mondainQuest),
  ];
  return {at:Date.now(),location:location(mob),hasPack,quests,
    truncated:truncated || chains.length>128 || (mob.activeQuests?.length??0)>256 || (mob.mlQuests?.length??0)>256};
}

function sourceEvent(name,ev) {
  if(name==='mobile:killed') {
    const {victim,killer}=ev;
    if(!victim || !killer)return;
    const excluded=victim===killer?'Self':victim.isPlayer || victim.client?'Player target':
      victim.controlMaster?'Controlled creature':victim.summoned?'Summoned creature':'';
    return {actor:killer,target:short(victim.kind??victim.definitionId??victim.template),excluded};
  }
  if(name==='craft:completed') {
    return {actor:ev.player??ev.crafter,target:short(ev.recipe?.outputDefinitionId??ev.recipe?.id??ev.recipe?.name),
      excluded:ev.result?.ok && ev.result?.item?'':'No crafted item'};
  }
  return {actor:ev.player,target:'training-dummy',excluded:ev.dummy?'':'Missing training dummy'};
}

export function registerPlayerTrace(routes,ctx) {
  const watches=new Map();
  const events=ctx?.events ?? ctx?.world?.events;
  const lifetime=5*60_000;
  function actor(raw) {
    const mob=ctx?.world?.mobiles?.get?.(parseSerial(raw));
    return mob && (mob.client || mob.isPlayer)?mob:null;
  }
  function stop(account) {
    const watch=watches.get(account);
    if(!watch)return;
    watches.delete(account);
    clearTimeout(watch.timer);
    for(const off of watch.unbind)off();
  }
  const path='/api/quests/player/:serial';
  routes.push({method:'GET',path,run:({params,session})=>{
    const mob=actor(params.serial);
    if(!mob)return {error:'Player not found.'};
    const watch=watches.get(session?.account);
    return {...playerQuestTrace(ctx,mob),...(watch?.serial===mob.serial &&
      {events:watch.events.slice(),until:watch.until})};
  }});
  routes.push({method:'POST',path,run:({params,body,session})=>{
    const account=session?.account;
    if(!account)return {error:'Operator required.'};
    if(body?.watch===false) {
      if(watches.get(account)?.serial===parseSerial(params.serial))stop(account);
      return {ok:true};
    }
    const mob=actor(params.serial);
    if(!mob || body?.watch!==true || !events?.on)return {error:'Select a player on a running shard.'};
    if(!watches.has(account) && watches.size>=8)return {error:'Eight active observation sessions. Try again shortly.'};
    stop(account);
    const watch={serial:mob.serial,events:[],until:Date.now()+lifetime,unbind:[]};
    watches.set(account,watch);
    watch.timer=setTimeout(()=>stop(account),lifetime);
    watch.timer.unref?.();
    for(const name of ['mobile:killed','craft:completed','combat:practice']){
      const record=ev=>{
        const subject=ev?.killer ?? ev?.player ?? ev?.crafter;
        if(subject?.serial!==watch.serial)return;
        const row=sourceEvent(name,ev);
        if(!row?.actor)return;
        watch.events.push({name,at:Date.now(),target:row.target,excluded:row.excluded,location:location(row.actor)});
        if(watch.events.length>128)watch.events.shift();
      };
      const dispose=events.on(name,record);
      watch.unbind.push(typeof dispose==='function'?dispose:()=>events.off?.(name,record));
    }
    return {ok:true,until:watch.until};
  }});
  return ()=>{for(const key of watches.keys())stop(key);};
}
