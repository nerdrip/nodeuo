import {afterEach, expect, it, vi} from 'vitest';
import {World} from '../src/world/world.js';
import {AIScheduler} from '../src/world/ai.js';
import {stamp} from '../src/aggression.js';
import register from '../../scripts/src/systems/expedition-truce.js';
import {eligible, focus} from '../../scripts/src/npcs/ai/_pursuit.js';

afterEach(()=>vi.restoreAllMocks());

function setup() {
  const world=new World();
  const api={world,ai:new AIScheduler(world,{}),systems:{},events:world.events};
  const dispose=register(api);
  const home={map:5,x:354,y:1894,z:2};
  const player=world.createMobile({...home,name:'Visitor',hp:100,body:400});
  player.client={mobile:player,send(){}};
  player.isPlayer=true;
  world.markMobileOnline(player);
  function predator(kind) {
    const m=world.createMobile({...home,name:kind,hp:450,body:1254});
    m.kind=kind;
    m.spawnerId='xml-5-322-1886-1';
    return m;
  }
  const tiger=predator('wild-white-tiger'), panther=predator('panther');
  const aims=mob=>eligible(api,mob,player);
  return {api,player,tiger,panther,dispose,aims};
}

it('keeps camp peaceful and grants a timed approach, an active rescue and a timed retreat',()=>{
  let now=Date.now();
  vi.spyOn(Date,'now').mockImplementation(()=>now);
  const {api,player,tiger,panther,aims,dispose}=setup();
  const track={targetSerial:player.serial};
  expect(focus(api,{world:api.world,now},tiger,track,{aggroRange:10},6)).toBeNull();
  expect(track.targetSerial).toBe(0);
  expect(aims(panther)).toBe(false);
  player.x=436;
  expect(aims(panther)).toBe(true);
  api.systems.expeditionTruce.visitKurak(player);
  expect(aims(panther)).toBe(false);
  now+=900_001;
  expect(aims(panther)).toBe(true);
  const quest={id:'pride-of-the-ambush'};
  player.mlQuests=[quest];
  expect(aims(tiger)).toBe(false);
  player.x=600;
  expect(aims(tiger)).toBe(true);
  player.x=436;
  Object.assign(quest,{turnedIn:true,turnedInAt:now});
  expect(aims(tiger)).toBe(false);
  now+=900_001;
  expect(aims(tiger)).toBe(true);
  dispose();
  player.x=354;
  expect(aims(tiger)).toBe(true);
});

it('covers the return through the slug crossing after the Dugan receipt',()=>{
  let now=Date.now();
  vi.spyOn(Date,'now').mockImplementation(()=>now);
  const {api,player,tiger,aims}=setup();
  Object.assign(player,{x:1103,y:1182,z:-36});
  expect(aims(tiger)).toBe(true);
  api.systems.expeditionTruce.visitDugan(player);
  expect(aims(tiger)).toBe(false);
  now+=900_001;
  expect(aims(tiger)).toBe(true);
  player.mlQuests=[{id:'escort-to-dugan',story:{},turnedIn:true,turnedInAt:now}];
  expect(aims(tiger)).toBe(false);
  player.x=1160;
  expect(aims(tiger)).toBe(true);
  player.x=1103;
  now+=900_001;
  expect(aims(tiger)).toBe(true);
});

it('does not suppress retaliation, provocation, pet encounters or unrelated spawns',()=>{
  const {api,player,tiger,panther,aims}=setup();
  player.client.combatant=tiger.serial;
  expect(aims(tiger)).toBe(true);
  player.client.combatant=0;
  stamp(api.world,tiger,player);
  expect(aims(tiger)).toBe(true);
  expect(aims(panther)).toBe(false);
  panther._provokedUntil=Date.now()+60_000;
  panther._provokedTarget=player.serial;
  expect(aims(panther)).toBe(true);
  panther._provokedUntil=0;
  panther.ownerSerial=999;
  expect(aims(panther)).toBe(true);
  panther.ownerSerial=0;
  panther.spawnerId='staff-camp';
  expect(aims(panther)).toBe(true);
});

it('allows a hunt against an echo but a player or their pet attacking wildlife breaks the truce',()=>{
  let now=Date.now();
  vi.spyOn(Date,'now').mockImplementation(()=>now);
  const {api,player,tiger,panther,aims}=setup();
  tiger.map=panther.map=player.map=1;
  api.systems.questTruce=()=>true;
  expect(aims(panther)).toBe(false);
  const damage=(attacker,victim)=>api.events.emit('combat:damage',{attacker,victim,amount:10});
  damage(player,{spawnerId:'import-hunt:rat',kind:'expedition-rat'});
  expect(aims(tiger)).toBe(false);
  damage(player,tiger);
  expect(aims(panther)).toBe(true);
  now+=120_001;
  expect(aims(panther)).toBe(false);
  damage({controlMaster:player.serial},tiger);
  expect(aims(panther)).toBe(true);
});
