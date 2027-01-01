// Run from the repository root after extracting the client maps.
// Read-only geometry audit. Walk the five stops in narrative order and avoid
// all authored decoration, sign and transport tiles, even passable ones.
import assert from 'node:assert/strict';
import { readFileSync, statSync } from 'node:fs';
import { openPuzzleLibrary } from '../../apps/scripts/src/_puzzle-library.js';
import { LandProvider } from '../../apps/server/src/world/land-provider.js';
import { createMovement } from '../../apps/server/src/world/movement-core.js';
import { STARTER_CITIES } from '../../apps/server/src/net/handlers/character-creation.js';

const read = file => JSON.parse(readFileSync(new URL('../../apps/' + file, import.meta.url), 'utf8'));
const land = new LandProvider();
const data = read('client/public/assets/tiledata.json');
const movement = createMovement(land, () => data);
const city = STARTER_CITIES.find(c => c.name === 'Britain');
const { map } = city;
for (const asset of ['map','statics','staidx']) {
  assert(statSync(new URL('../../apps/client/public/assets/' + asset + map + '.bin',import.meta.url)).size);
}
assert(land.metaFor(map), 'Extract the client map for Britain first.');
const avoided = new Set();
for (const name of ['decorations','signs','teleporters']) {
  for (const row of read('scripts/src/data/world/' + name + '.json')) {
    if (row.map === map) avoided.add(row.x + '/' + row.y);
    if (row.back && row.destMap === map) avoided.add(row.destX + '/' + row.destY);
  }
}
function walk(from, goal) {
  const x0 = Math.min(from.x,goal.x) - 48, x1 = Math.max(from.x,goal.x) + 48;
  const y0 = Math.min(from.y,goal.y) - 48, y1 = Math.max(from.y,goal.y) + 48;
  const queue = [[from.x,from.y,from.z,0]];
  const seen = new Set();
  for (const [x,y,z,n] of queue) {
    if (x===goal.x && y===goal.y && z===goal.z) return n;
    for (const [dx,dy] of [[1,0],[0,1],[-1,0],[0,-1]]) {
      const nx = x + dx, ny = y + dy;
      if (nx<x0 || nx>x1 || ny<y0 || ny>y1 || avoided.has(nx+'/'+ny)) continue;
      const nz = movement.resolveStep(map,x,y,z,nx,ny);
      const key = nx+'/'+ny+'/'+nz;
      if (nz == null || seen.has(key)) continue;
      seen.add(key);
      queue.push([nx,ny,nz,n+1]);
    }
  }
  throw Error('No safe route from ' + from.name + ' to ' + goal.name);
}
let current = { ...city, z:movement.findStandingZ(map,city.x,city.y,city.z) };
assert.notEqual(current.z,null);
const library = openPuzzleLibrary();
for (const id of ['tide-forgot','spare-heart']) {
  const trail = library.trails().find(t=>t.id===id);
  if (id === 'spare-heart') {
    // The epilogue promises these *exact* steps, not just some route.
    let {x,y,z} = current;
    for (let i=0; i<20; i++) {
      const nx = i < 3 ? x+1 : x, ny = i < 3 ? y : y+1;
      assert(!avoided.has(nx + '/' + ny));
      z = movement.resolveStep(map,x,y,z,nx,ny);
      assert.notEqual(z,null);
      x = nx; y = ny;
    }
    const first = trail.stages[0];
    assert.deepEqual([x,y,z],[first.x,first.y,first.z]);
  }
  for (const stage of trail.stages) {
    const {x,y,z} = stage;
    assert.equal(stage.map,map);
    assert.deepEqual(land.staticsAt(map,x,y),[],stage.name);
    assert.equal(movement.findStandingZ(map,x,y,z),z,stage.name);
    const steps = walk(current,stage);
    console.log(`[puzzle-sites] ${current.name} -> ${stage.name} (${x},${y},${z}) in ${steps} cardinal steps`);
    current = stage;
  }
}
