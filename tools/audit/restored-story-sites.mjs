// Read-only geometry verification against locally extracted client assets.
import assert from 'node:assert/strict';
import { readFileSync, statSync } from 'node:fs';
import { landProvider as land } from '../../apps/server/src/world/land-provider.js';
import * as movement from '../../apps/server/src/world/movement.js';
import { createScriptGameApi } from '../../apps/server/src/script-game-api.js';
import { AIScheduler } from '../../apps/server/src/world/ai.js';
import { World } from '../../apps/server/src/world/world.js';
import { Spawner } from '../../apps/server/src/spawner.js';
import { hunts, posts, readStories, seedId } from '../../apps/scripts/src/quests/_restored-catalog.js';
import { storyWorld } from '../../apps/scripts/src/quests/_restored-world.js';

const read = file => JSON.parse(readFileSync(new URL('../../apps/' + file, import.meta.url), 'utf8'));
assert(movement.tileDataTable().statics.length);
const world = new World();
const monsters = new Map(read('scripts/src/data/config/monsters.json').map(t=>[t.definitionId,t]));
const spawner = new Spawner(world, (_w,kind,pos)=>world.createMobile({...pos,kind}));
const ai = new AIScheduler(world, {});
const api = {world,spawner,monsters,ai,game:createScriptGameApi({world})};
const post = storyWorld(api);
world.enableSpatialIndexes();
const seed = api.systems.worldContentSeeds.get(seedId);
assert.deepEqual(seed.apply(),{added:28,removed:0,failed:0});
const who = world.createMobile({name:'Guide',hp:100});
who.isPlayer = true;
who.client = {mobile:who};
world.markMobileOnline(who);
const reserved = new Set();
const key = (map,x,y) => [map,x,y].join('/');
for (const map of [1,5]) {
  for (const asset of ['map','statics','staidx']) {
    assert(statSync(new URL('../../apps/client/public/assets/' + asset + map + '.bin',import.meta.url)).size);
  }
  assert(land.metaFor(map));
}
for (const file of ['decorations','signs','teleporters','quest-actors','quest-visits','quest-discoveries','regional-npcs']) {
  for (const p of read('scripts/src/data/world/' + file + '.json')) {
    reserved.add(key(p.map,p.x,p.y));
    if (p.back) reserved.add(key(p.destMap,p.destX,p.destY));
  }
}
for (const t of read('scripts/src/data/world/puzzle-trails.json')) {
  for (const p of t.stages) reserved.add(key(p.map,p.x,p.y));
}
const seen = new Set();
for (const {id,map,x,y,z} of posts.values()) {
  const tile = key(map,x,y);
  assert(!seen.has(tile) && !reserved.has(tile),id);
  seen.add(tile);
  assert.equal(movement.findStandingZ(map,x,y,z),z,id);
  assert.deepEqual(land.staticsAt(map,x,y),[],id);
}
const escorts = [...readStories().values()].filter(s=>s.guest);
for (const story of escorts) {
  const {guest,route:[start,end]} = story;
  const {map} = start;
  const dx = Math.sign(end.x-start.x), dy = Math.sign(end.y-start.y);
  assert.equal(map,end.map);
  assert.equal(Math.abs(dx)+Math.abs(dy),1);
  let {x,y,z} = start;
  const q = {id:story.id,acceptedAt:Date.now(),story:{}};
  who.mlQuests = [q];
  api.game.mobile.move(who,{x,y,z,map});
  assert(post.enlist(who,q,story),guest);
  const npc = post.guest(who,q);
  const binding = ai.bindings.get(npc.serial);
  const follow = ai.behaviors.get(binding.behavior).tick;
  for (let i=0;i<24;i++) {
    const nx = x+dx, ny = y+dy;
    assert(!reserved.has(key(map,nx,ny)),guest);
    assert.deepEqual(land.staticsAt(map,nx,ny),[],guest);
    const h = movement.resolveStep(map,x,y,z,nx,ny);
    assert.notEqual(h,null,guest);
    assert.equal(movement.resolveStep(map,nx,ny,h,x,y),z,guest);
    x=nx; y=ny; z=h;
    api.game.mobile.move(who,{x,y,z,map});
    follow({now:q.acceptedAt+500*i},npc,binding.state);
  }
  assert.deepEqual([x,y,z],[end.x,end.y,end.z],guest);
  assert(post.close(who,q,end) && post.at(who,end),guest);
  post.dismiss(who,q);
  assert(!world.mobiles.has(npc.serial));
}
console.log(posts.size + ' clear posts, ' + escorts.length + ' escort routes of 24 reversible steps.');
// The Fire Island gateway is the entry point, so walking onto another
// departure pad is explicitly avoided during this route search.
function pathToDugan() {
  const gate = read('scripts/src/data/world/teleporters.json').find(t =>
    t.map===1 && t.x===4194 && t.y===3260 && t.destMap===5);
  const goal = posts.get('dugan'), map=goal.map;
  const height = movement.findStandingZ(map,gate.destX,gate.destY,gate.destZ);
  assert.notEqual(height,null);
  const queue = [[gate.destX,gate.destY,height,0]];
  const seen = new Set();
  for (const [x,y,z,n] of queue) {
    if (Math.max(Math.abs(x-goal.x),Math.abs(y-goal.y))<=1 && Math.abs(z-goal.z)<=8) return n;
    if (n>200) continue;
    for (const [dx,dy] of [[1,0],[0,1],[-1,0],[0,-1]]) {
      const nx = x+dx, ny = y+dy;
      if (reserved.has(key(map,nx,ny))) continue;
      const nz = movement.resolveStep(map,x,y,z,nx,ny);
      const k = key(nz,nx,ny);
      if (nz===null || seen.has(k) || movement.resolveStep(map,nx,ny,nz,x,y)!==z) continue;
      seen.add(k);
      queue.push([nx,ny,nz,n+1]);
    }
  }
  throw Error('Cannot reach the Underworld dispatch from Fire Island.');
}
console.log('Underworld gateway to dispatch · ' + pathToDugan() + ' steps.');
for (const h of hunts) {
  const queue = [h], visited = new Set();
  for (const {x,y,z,map} of queue) {
    if (visited.has(key(map,x,y))) continue;
    visited.add(key(map,x,y));
    for (const [dx,dy] of [[1,0],[0,1],[-1,0],[0,-1]]) {
      const nx = x+dx, ny = y+dy;
      if (Math.abs(nx-h.x)>4 || Math.abs(ny-h.y)>4 || reserved.has(key(map,nx,ny))) continue;
      const nz = movement.resolveStep(map,x,y,z,nx,ny);
      if (nz!==null && movement.resolveStep(map,nx,ny,nz,x,y)===z) queue.push({x:nx,y:ny,z:nz,map});
    }
  }
  assert(visited.size>=20,h.name);
  api.game.mobile.move(who,h);
  const spawned = spawner.primeWhere(g=>g.id===seedId+':'+h.kind);
  assert(spawned>0,h.name);
  console.log(h.name + ' · ' + visited.size + '/81 connected tiles in the encounter rectangle.');
}
seed.remove();
post.dispose();
assert.equal(world.items.size,0);
assert.equal(world.mobiles.size,1);
