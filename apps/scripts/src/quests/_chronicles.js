// One index for the shipped adventures. Never send solutions or hidden
// destinations: a scripted story owns its own clues and current waypoint.
import { openStandardList } from '../commands/_standard-list-gump.js';
import { gatherProgress, gatherMLProgress } from './_gather.js';
import { extractedSource } from './_extracted.js';
import { registerQuestSites } from './_quest-sites.js';
import { questsSystem } from '../_quests.js';
import { allItems } from '../_spatial.js';

const facets = ['Felucca','Trammel','Ilshenar','Malas','Tokuno','Ter Mur'];
const board = {id:'britain',map:1,x:1495,y:1628,z:10};
const compass = {map:1,x:1493,y:1628,z:10,name:'Expedition compass'};
const pride = 'pride-of-the-ambush';
const isRescue = def => def?.id===pride && def.objectives?.some(o=>o.type==='rescue' && o.kind==='tiger-cub');
const home = {map:5,x:354,y:1894,z:2,name:'Kurak · home of the cubs'};
const categories = {
  active:'My active adventures', story:'Stories and escorts', parcel:'Sealed deliveries',
  gather:'Fieldwork and supplies', hunt:'Bounties and hunts', all:'All adventures',
};
const trim = s => s.length>55 ? s.slice(0,53)+'…' : s;
const pretty = s => String(s).replace(/([a-z])([A-Z])/g,'$1 $2').replaceAll('-',' ');
export function payout(def) {
  return (def.rewards ?? []).map(r=>r.type==='item'
    ? ((r.amount ?? 1)>1 ? r.amount+' × ' : '') + pretty(r.name ?? r.definitionId ?? r.itemType)
    : (r.amount ?? 0)+' '+r.type).join(', ');
}
const category = q => !q.unavailableReason ? (q.objectives[0].type==='slay'?'hunt':'gather')
  : q.unavailableReason.endsWith('DeliverObjective')?'parcel':'story';

export function registerChronicles(api,catalog,ml) {
  if (!api.systems) return () => {};
  const classic = questsSystem(api);
  const sessions = new WeakMap();
  const categoriesFor = new Map(catalog.map(q=>[q.id,category(q)]));
  const liveDef = id => ml.getQuest?.(id);
  const points = id => {
    if (isRescue(liveDef(id))) {
      // XML groups can roll their cage position again. Track a real free
      // door whenever one is live, otherwise lead to its spawn area.
      for (const item of allItems(api)) if (item.script==='enclosure-door' && item.map===5 && item.cage && !item.cage.owner)
        return [{name:'Free a tiger cub',map:item.map,x:item.x,y:item.y,z:item.z},home];
      return [{name:'Look for an enclosure door',map:5,x:360,y:1888},home];
    }
    if (api.systems.restoredStories?.has(id)) return api.systems.restoredStories.locations(id);
    return liveDef(id)?.sourcePath===extractedSource ? api.systems.importSources?.locations(id) ?? [] : [];
  };
  function inspect() {
    return catalog.map(q=>{
      const def = liveDef(q.id);
      const generic = def?.sourcePath===extractedSource;
      const owned = api.systems.restoredStories?.has(q.id);
      const sites = points(q.id);
      // Shard-authored replacements may have another issuer, location or currency.
      const shipped = generic || owned || isRescue(def) || def?.sourcePath==='quests/restored-stories.js';
      const reason = !def ? 'Missing quest' : !shipped ? null : def.unavailableReason ||
        (!def.rewards.length && !def.rewardChoices?.length ? 'Missing payout'
        : generic && !classic?.getQuest?.(q.id) ? 'Missing classic quest'
        : generic && sites.length!==def.objectives.length ? 'Missing objective source'
        : !sites.length ? 'Missing start' : null);
      return {id:q.id,title:def?.title ?? q.title,category:categoriesFor.get(q.id),reason,
        sites,payout:def ? payout(def):'',restored:!!owned};
    });
  }
  function open(state,query='') {
    const player = state?.mobile;
    if (!player || player.client!==state || state._closed) return;
    const valid = () => api.systems.chronicles===controller && state.mobile===player && player.client===state && !state._closed;
    const say = s => state.sendSystemMessage?.(s);
    const command = line => api.commands.dispatch(line,{state,sender:player,world:api.world});
    const classicRun = id => player.activeQuests?.find(q=>q.id===id && classic?.getQuest?.(q.id));
    const mlRun = id => player.mlQuests?.find(q=>q.id===id && !q.turnedIn);
    const active = id => classicRun(id) || mlRun(id);
    function show(title,rows,page=0) {
      if (!valid()) return;
      const token={};
      sessions.set(state,token);
      openStandardList(api,state,{gumpId:0x4348524E,title:trim(title),rows,page,
        onSelect(row) {
          if (!valid() || sessions.get(state)!==token) return;
          sessions.delete(state);
          row.run();
        }});
    }
    function homePage() {
      const rows = Object.entries(categories).map(([key,title])=>({
        label:title+'   /   '+subset(key).length,run:()=>list(key),
      }));
      if (api.commands.commands?.has?.('secrets')) rows.push({label:'Hidden passages · personal discoveries',run:()=>command('secrets')});
      if (api.commands.commands?.has?.('puzzles') && state.ctx?.nodeUOSettings?.value?.features?.['adventure.puzzles']!==false)
        rows.push({label:'Puzzle trails · the lamp in Britain',run:()=>command('puzzles')});
      show('Chronicles   /   The notice board of Britain',rows);
    }
    function subset(key) {
      return catalog.filter(q=>key==='all' || (key==='active'?active(q.id):categoriesFor.get(q.id)===key));
    }
    function list(key,page=0,results) {
      const choices = results ?? subset(key);
      const rows = [{label:'Back to the notice board',run:homePage}];
      for (const q of choices) {
        const def = liveDef(q.id);
        const label = (active(q.id)?'Active · ':'')+(def?.title ?? q.title);
        const index = rows.length;
        rows.push({label:trim(label),run:()=>detail(q,()=>list(key,Math.floor(index/8),results))});
      }
      show((results?'Search':categories[key])+'   /   '+choices.length,rows,page);
    }
    function locate(site) {
      say(site.name+' · '+facets[site.map]+' ('+site.x+', '+site.y+(Number.isInteger(site.z)?', '+site.z:'')+').');
      if (player.map===site.map) api.quest?.show?.(state,site.x,site.y);
      else say('Travel to '+facets[site.map]+' first, then select this destination again.');
    }
    function detail(q,back=homePage) {
      const id=q.id, def=liveDef(id);
      if (!def || def.unavailableReason) return say(def?.unavailableReason || 'This adventure is unavailable.');
      const current=classicRun(id), mlEntry=mlRun(id);
      const entry=current || mlEntry;
      const again=()=>detail(q,back);
      const rows=[];
      const sites = points(id);
      const generic=def.sourcePath===extractedSource;
      if (generic && !entry) rows.push({label:'Accept this quest',run:()=>{
        if (liveDef(id)!==def || active(id)) return again();
        command('questaccept '+id);
        again();
      }});
      if (generic && !entry && ml.offer) rows.push({label:'Accept in the Mondain journal instead',run:()=>{
        if (liveDef(id)!==def || active(id)) return again();
        const result=ml.offer(player,id);
        say(result.ok ? 'Quest accepted in the Mondain journal: '+def.title : 'Cannot accept: '+result.reason);
        again();
      }});
      if (current) gatherProgress(api,player,current,classic.getQuest(id));
      else if (mlEntry) gatherMLProgress(api,player,mlEntry,def);
      if (api.systems.restoredStories?.has(id)) {
        rows.push({label:entry?'Continue story · show next step':'Read the story and find the starting post',
          run:()=>api.systems.restoredStories?.open(state,id)});
      } else if (isRescue(def)) {
        api.systems.expeditionTruce?.visitKurak?.(player);
        const saved=mlEntry?.progress?.['rescue:tiger-cub'] ?? 0;
        rows.push({label:saved+'/5 · Free the cubs and guide them to Kurak',run:()=>{say(def.description);again();}});
      } else if (!generic) {
        rows.push({label:'Local adventure · read the description',run:()=>{say(def.description || def.title);again();}});
      }
      if (player.map!==5 && (isRescue(def) || (id==='escort-to-dugan' && api.systems.restoredStories?.has(id)))) {
        const route=id===pride ? 'Valley of Eodon' : 'Fire Island';
        rows.push({label:'Find the expedition compass · '+route,run:()=>{
          locate(compass);
          say('Choose '+route+(id===pride ? '.' : ' and walk two steps north into the Underworld.'));
          again();
        }});
      }
      if (entry && (current ? classic.getQuest(id).objectives.every((o,i)=>(current.progress[i] ?? 0)>=(o.count ?? 1)) : mlEntry.completed)) {
        rows.push({label:'Collect reward',run:()=>{
          if (liveDef(id)!==def || active(id)!==entry) return again();
          command((current?'questturn ':'mlquest turn ')+id);
          if (active(id)) again(); else back();
        }});
      }
      if (generic || isRescue(def)) sites.forEach((s,i)=>{
        const o=def.objectives[i];
        const amount=current ? current.progress[i] : mlEntry?.progress?.[o?.type+':'+(o?.kind ?? o?.itemType)];
        const label=generic ? (amount??0)+'/'+o.count+' '+pretty(o.definitionId ?? o.kind) : s.name;
        rows.push({label:trim(label+' · '+facets[s.map]+' '+s.x+', '+s.y),run:()=>{locate(s);again();}});
      });
      if (def.objectives.some(o=>o.type==='slay' && o.variants?.some(v=>v.startsWith('expedition-')))
        && api.commands.commands?.has?.('huntgear')) {
        rows.push({label:'Sword and potions · Britain board · [huntgear',run:()=>command('huntgear')});
      }
      const reward=payout(def);
      if (reward) rows.push({label:trim('Reward · '+reward),run:()=>{say(reward);again();}});
      rows.push({label:'Back',run:back});
      show(def.title+'   /   '+(current?'Classic':mlEntry?'Mondain':id),rows);
    }
    query=String(query).toLowerCase().trim();
    if (!query) return homePage();
    if (Object.hasOwn(categories,query)) return list(query);
    const exact=catalog.find(q=>q.id===query);
    if (exact) return detail(exact);
    const results=catalog.filter(q=>[q.id,liveDef(q.id)?.title,...q.objectives.flatMap(o=>[o.label,o.definitionId,o.kind])]
      .some(t=>String(t ?? '').toLowerCase().includes(query)));
    list('all',0,results);
  }
  const controller={open,inspect};
  api.systems.chronicles=controller;
  api.commands?.register?.({name:'chronicles',access:'Player',help:'[chronicles [name or ID] — browse the notice board, accept a quest or track a source.',
    run:ctx=>open(ctx.state,ctx.args?.join(' '))});
  const detach=api.itemScripts?.register && registerQuestSites(api,{
    seed:'quest-ledger', script:'quest-ledger',rows:new Map([[board.id,board]]),
    appearance:()=>({name:'Chronicles · Britain notice board',itemId:0x1e5e,hue:0x8a5}),
    onUse:({state})=>open(state),
  });
  return ()=>{
    detach?.();
    if (api.systems.chronicles===controller) {
      delete api.systems.chronicles;
      api.commands?.unregister?.('chronicles');
    }
  };
}
