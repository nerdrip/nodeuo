import { expect, it } from 'vitest';
import { World } from '../src/world/world.js';
import { Spawner } from '../src/spawner.js';

function setup() {
  const world = new World();
  const spawner = new Spawner(world, (w, name, pos) => w.createMobile({name,...pos}));
  spawner.maxGroupsPerTick = 4;
  const visitor = world.createMobile({name:'Hunter',map:1,x:10,y:10,z:0});
  visitor.client = {};
  world.markMobileOnline(visitor);
  function add(id, x = 10, foreground = true) {
    return spawner.add({
      id, map:1, rect:{x1:x,x2:x,y1:10,y2:10}, kinds:[id],
      maxCount:3, respawnMs:[2000,2000], nextSpawnAt:foreground ? 100 : 1,
      proximityRange:foreground ? 10 : 0, foreground,
    });
  }
  const backlog = Array.from({length:20},(_,i)=>add('idle-'+i,30,false));
  return {spawner,backlog,add};
}

it('services an occupied hunt without raising the budget or starving the normal queue',()=>{
  const {spawner,backlog,add}=setup();
  const empty=add('empty',100);
  const a=add('occupied-a'), b=add('occupied-b');
  spawner.tick(100);
  expect(a.spawnedSerials.size).toBe(1);
  expect(a.nextSpawnAt).toBe(2100);
  expect(b.spawnedSerials.size).toBe(0);
  expect(backlog.filter(g=>g.spawnedSerials.size)).toHaveLength(3);
  spawner.tick(101);
  expect(a.spawnedSerials.size).toBe(1);
  expect(b.spawnedSerials.size).toBe(1);
  expect(empty.spawnedSerials.size).toBe(0);
  expect(spawner.diagnostics.groupsChecked).toBe(8);
  for(let n=0;n<10;n++) spawner.tick(200);
  expect(a.spawnedSerials.size).toBe(1);
  expect(b.spawnedSerials.size).toBe(1);
  expect(backlog.every(g=>g.spawnedSerials.size===1)).toBe(true);
});

it('preserves recovery, removal and replacement during a backlog',()=>{
  const {spawner,add}=setup();
  const boss=add('solo');
  boss.recoverUntil=500;
  const gone=add('gone');
  spawner.remove('gone');
  add('old');
  const replaced=add('old',30,false);
  spawner.tick(110);
  expect(boss.spawnedSerials.size).toBe(0);
  expect(gone.spawnedSerials.size).toBe(0);
  expect(replaced.spawnedSerials.size).toBe(0);
  spawner.tick(500);
  expect(boss.spawnedSerials.size).toBe(1);
});
