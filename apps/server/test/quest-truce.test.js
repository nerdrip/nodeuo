import {expect, it} from 'vitest';
import {questTruce} from '../../scripts/src/quests/_quest-truce.js';
import register from '../../scripts/src/systems/expedition-truce.js';

const site={map:1,x:750,y:773,z:0};
function fixture() {
  const beast={...site,serial:21,spawnerId:'quest-encounter:renowned-forest-creature'};
  const player={...site,client:{},serial:3,activeQuests:[],mlQuests:[]};
  const api={world:{mobiles:new Map()},systems:{}};
  const routes=new Map([
    ['work',[{...site,type:'item',target:'JarHoney',count:3}]],
    ['hunt',[{...site,type:'kill',kind:'rat',count:2}]],
  ]);
  const off=questTruce(api,routes);
  register(api);
  return {api,player,beast,off,protectedHere:()=>api.systems.expeditionTruce(beast,player)};
}

it('leaves wildlife alone except for active work at the assigned location',()=>{
  const {player,off,protectedHere}=fixture();
  expect(protectedHere()).toBe(false);
  const entry={id:'work',progress:[2]};
  player.activeQuests.push(entry);
  expect(protectedHere()).toBe(true);
  player._aggressors=new Map([[21,Date.now()]]);
  expect(protectedHere()).toBe(true);
  entry.progress[0]++;
  expect(protectedHere()).toBe(false);
  player.activeQuests.length=0;
  player.mlQuests=[{id:'work',importFinds:{JarHoney:1}}];
  player.x+=11;
  expect(protectedHere()).toBe(false);
  player.x-=11;
  expect(protectedHere()).toBe(true);
  player.mlQuests[0].completed=true;
  expect(protectedHere()).toBe(false);
  player.mlQuests[0].completed=false;
  off();
  expect(protectedHere()).toBe(false);
});

it('prevents interference in a hunt but keeps retaliation, other fights and the quarry active',()=>{
  const {api,player,beast,protectedHere}=fixture();
  const quarry={...site,serial:44,hp:20,kind:'expedition-rat',spawnerId:'import-hunt:rat'};
  api.world.mobiles.set(quarry.serial,quarry);
  player.activeQuests.push({id:'hunt',progress:[1]});
  player.client.combatant=quarry.serial;
  expect(protectedHere()).toBe(true);
  expect(api.systems.expeditionTruce(quarry,player)).toBe(false);
  beast.spawnerId='skara-beach';
  expect(protectedHere()).toBe(true);
  beast.spawnerId='private-beach';
  expect(protectedHere()).toBe(false);
  beast.spawnerId='skara-beach';
  quarry.kind='wolf';
  expect(protectedHere()).toBe(false);
  player.client.combatant=0;
  beast._aggressors=new Map([[player.serial,Date.now()]]);
  expect(protectedHere()).toBe(false);
});

it('requires a current Night Post assignment at its own post or clearing',()=>{
  const {api,player,protectedHere}=fixture();
  api.systems.restoredStories={has:id=>id==='atangled-web',locations:()=>[site]};
  const job={id:'atangled-web',story:{}};
  player.mlQuests=[job];
  expect(protectedHere()).toBe(true);
  Object.assign(player,{x:1280,y:1280});
  expect(protectedHere()).toBe(true);
  player.z=50;
  expect(protectedHere()).toBe(false);
  player.z=0;
  job.turnedIn=true;
  expect(protectedHere()).toBe(false);
});
