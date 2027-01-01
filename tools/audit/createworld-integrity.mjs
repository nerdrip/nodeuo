import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { secretDecorationSources } from '../../apps/scripts/src/commands/admin/decorate.js';
import { loadDoorEntries } from '../../apps/scripts/src/commands/admin/doorgen.js';
import { listChains, loadChains } from '../../apps/scripts/src/quests/chain-loader.js';
import questContent from '../../apps/scripts/src/quests/_quest-content.js';
import { discoveryTarget } from '../../apps/scripts/src/quests/field-discoveries.js';
import { readLocations } from '../../apps/scripts/src/quests/_quest-places.js';

const json = (path) => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'));
const decorations = json('../../apps/scripts/src/data/world/decorations.json');
const signs = json('../../apps/scripts/src/data/world/signs.json');
const teleporters = json('../../apps/scripts/src/data/world/teleporters.json');
const spawners = json('../../apps/scripts/src/data/world/xmlspawners.json');
const monsters = json('../../apps/scripts/src/data/config/monsters.json');
const source = readFileSync(new URL('../../apps/scripts/src/commands/admin/createworld.js', import.meta.url), 'utf8');

assert.ok(decorations.length > 80_000, 'CreateWorld decoration catalogue is unexpectedly small');
assert.ok(signs.length > 800, 'CreateWorld sign catalogue is unexpectedly small');
assert.ok(teleporters.length > 1_300, 'CreateWorld teleporter catalogue is unexpectedly small');
assert.ok(spawners.length > 6_000, 'CreateWorld XmlSpawner catalogue is unexpectedly small');
for (const stage of ['Decorations', 'Signs', 'Doors', 'Teleporters', 'Moongates', 'Shrines', 'XmlSpawners', 'RegionalNPCs', 'Sigils', 'QuestNPCs', 'RuntimeLandmarks']) {
  assert.match(source, new RegExp(`name:\\s*['"]${stage}['"]`), `CreateWorld missing ${stage} stage`);
}

const knownKinds = new Set(monsters.map((m) => String(m.definitionId).replace(/[^a-z0-9]/gi, '').toLowerCase()));
let vendorGroups = 0;
let creatureRefs = 0;
let directMonsterRefs = 0;
const invalid = [];
for (let i = 0; i < spawners.length; i++) {
  const group = spawners[i];
  if (!Number.isInteger(group.map) || group.map < 0 || group.map > 5) invalid.push([i, 'map']);
  if (![group.x1, group.x2, group.y1, group.y2].every(Number.isFinite)) invalid.push([i, 'coords']);
  if (group.x1 > group.x2 || group.y1 > group.y2) invalid.push([i, 'bounds']);
  // Loader clamps legacy zero/undersized delays to [>=1s, >=2s]. Audit the
  // effective range rather than rejecting valid old XmlSpawner semantics.
  const effectiveMin = Math.max(1000, group.minDelayMs | 0);
  const effectiveMax = Math.max(2000, group.maxDelayMs | 0);
  if (effectiveMax < effectiveMin) invalid.push([i, 'delay']);
  if (!Array.isArray(group.kinds) || group.kinds.length === 0) invalid.push([i, 'kinds']);
  if (/vendor|banker|healer|stable|guildmaster/i.test(group.name ?? '')) vendorGroups++;
  for (const kind of group.kinds ?? []) {
    creatureRefs++;
    const normalized = String(kind.name ?? '').replace(/[^a-z0-9]/gi, '').toLowerCase();
    // Other references include item names, vendors and dynamic providers.
    if (!normalized) invalid.push([i, 'empty-kind']);
    if (knownKinds.has(normalized)) directMonsterRefs++;
  }
}
assert.deepEqual(invalid, [], `invalid XmlSpawner groups: ${JSON.stringify(invalid.slice(0, 20))}`);
assert.ok(vendorGroups > 100, `expected broad vendor coverage, got ${vendorGroups}`);

console.log(`[audit:createworld] ok decorations=${decorations.length} signs=${signs.length} teleporters=${teleporters.length} spawners=${spawners.length} vendors=${vendorGroups} refs=${creatureRefs} directMonsterRefs=${directMonsterRefs}`);

const doors = loadDoorEntries().entries.filter(entry => /^Secret.*Door/i.test(entry.type));
const thresholds = new Set(doors.map(d=>[d.map,d.x,d.y,d.z].join(':')));
assert.ok(thresholds.size>0, 'No secret door thresholds');
const scenery = decorations.filter(d => /secret/i.test(d.type) && !/door/i.test(d.type));

const api = { world: { _createWorldDone:false } };
const dispose = questContent(api);
const actors = api.questContent.locations();
const visits = readLocations('quest-visits');
const discoveries = readLocations('quest-discoveries');
const labels = new Map();
for (const point of [...actors,...visits.values(),...discoveries.values()]) {
  const pos = [point.map,point.x,point.y,point.z].join(':');
  assert.ok(!labels.has(pos), point.id+' shares a tile with '+labels.get(pos));
  labels.set(pos,point.id);
}

assert.ok(loadChains() > 0, 'No quest chains');
const chains = listChains();
const givers = new Set(chains.map(c=>c.giver));
const objectives = chains.flatMap(c=>c.stages.flatMap(stage=>stage.objectives));
const required = new Set([...givers, ...objectives.map(o=>o.npc).filter(Boolean)]);
const supplied = new Set(actors.map(o=>o.id));
// Created by the Haochi seed. The Solen Queen accepts either hive.
supplied.add('daimyo-tao');
supplied.add('emperor-of-tokuno');
if (supplied.has('red-solen-queen-npc') && supplied.has('black-solen-queen-npc')) supplied.add('solen-matriarch-red');
for (const id of required) assert.ok(supplied.has(id), 'Missing NPC '+id);
for (const goal of objectives) {
  if (goal.kind==='visit') assert.ok(visits.has(goal.region), 'Missing destination '+goal.region);
  if (goal.kind==='give') assert.ok(supplied.has(goal.target), 'Missing recipient '+goal.target);
  if (goal.target==='trinity-stone-puzzle') assert.ok(supplied.has('trinity-keeper'));
}
const missing = new Set(discoveries.keys());
for (const chain of chains) for (const stage of chain.stages) for (const goal of stage.objectives) {
  const sources = [...discoveries.values()].filter(row=>{
    const {kind,target}=discoveryTarget(row);
    return row.chain===chain.id && goal.kind===kind && (goal.resource ?? goal.target)===target;
  });
  for (const row of sources) missing.delete(row.id);
  if (goal.kind==='use' && ['puzzle-chest','puzzle-lever'].includes(goal.target)) {
    assert.equal(sources.length,goal.count??1,chain.id+' '+goal.target);
  }
}
assert.deepEqual([...missing],[], 'Discovery with no matching quest objective');
dispose();
assert.equal(scenery.length,8);
assert.deepEqual(secretDecorationSources(),scenery);
const extracted = json('../../apps/scripts/src/data/world/quests-extracted.json');
console.log('[audit:createworld] chains='+chains.length+' objectives='+objectives.length+' givers='+givers.size
  +' requiredNPCs='+required.size+' actors='+actors.length+' visits='+visits.size+' discoveries='+discoveries.size);
console.log('[audit:createworld] secretDoorRows='+doors.length+' thresholds='+thresholds.size+' interactiveSecrets='+scenery.length
  +' imported='+extracted.length+' withoutObjectives='+extracted.filter(e=>!e.objectives?.length).length);
