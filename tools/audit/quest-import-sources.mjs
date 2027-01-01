// Offline inventory of shipped source paths. No world load, writes to saves or local overrides.
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { FIND_SITES, HUNT_SITES } from '../../apps/scripts/src/quests/_import-atlas.js';
import { buildExtractedQuest, unavailableReason } from '../../apps/scripts/src/quests/_extracted.js';

const root = new URL('../../', import.meta.url);
const src = 'apps/scripts/src/';
const read = path => readFileSync(new URL(src + path, root), 'utf8');
const json = path => JSON.parse(read('data/' + path + '.json'));
const output = new URL('docs/game-systems/quest-import-sources.json', root);
const source = 'world/quests-extracted';
const raw = json(source);
const id = row => buildExtractedQuest(row).id;
const compact = value => String(value).toLowerCase().replace(/[-_ ]/g, '');
const rows = raw.filter(row => !unavailableReason(row));
const refs = new Map();
const target = (kind, name) => kind + ':' + compact(name);
const ref = (file, path) => 'data/' + file + '.json#/' + path;
const add = (kind, name, via, location, details = {}) => {
  const key = target(kind, name);
  if (!refs.has(key)) refs.set(key, []);
  refs.get(key).push({ via, ref: location, ...details });
};
const item = (...args) => add('item', ...args);
const kill = (...args) => add('kill', ...args);

for (const [skill, list] of Object.entries(json('config/recipes'))) {
  list.forEach((r, i) => item(r.result, 'recipe', ref('config/recipes', skill + '/' + i)));
}
for (const [vendor, list] of Object.entries(json('config/vendor-inventory'))) {
  (list.buy ?? []).forEach((r, i) => {
    if (r.stock > 0) item(r.type, 'vendor', ref('config/vendor-inventory', vendor + '/buy/' + i));
  });
}
json('config/loot-tables').forEach((table, i) => table.entries.forEach((entry, j) => {
  if (entry.template && (entry.chance ?? 1) > 0) {
    item(entry.template, 'loot table', ref('config/loot-tables', i + '/entries/' + j), { table: table.name });
  }
}));
// An art number alone cannot satisfy a typed hand-in. Do not join numeric loot packs by artwork.
for (const file of ['world/termur-content', 'world/revamped-dungeons']) {
  json(file).forEach((area, i) => area.rooms.forEach((room, j) => {
    if (room.count > 0) for (const kind of room.spawns) kill(kind, 'dungeon', ref(file, i + '/rooms/' + j), { area: area.id });
  }));
}
json('world/spawns/champions').forEach((site, i) => site.tiers?.forEach((tier, j) => {
  for (const kind of tier.kinds ?? []) kill(kind, 'champion', ref('world/spawns/champions', i + '/tiers/' + j), { site: site.name });
}));

const xml = new Map();
json('world/xmlspawners').forEach((site, i) => {
  if (!site.isRunning || site.maxCount < 1) return;
  site.kinds.forEach((entry, j) => {
    if (entry.max < 1) return;
    const key = compact(entry.name);
    if (!xml.has(key)) xml.set(key, {
      first: ref('world/xmlspawners', i + '/kinds/' + j), entries: 0,
      map: site.map, x: site.x1, y: site.y1,
    });
    xml.get(key).entries++;
  });
});
const lines = path => read(path).split(/\r?\n/);
const xmlLoader = lines('commands/admin/xmlload.js');
const types = new Set(rows.flatMap(r => r.objectives.map(o => o.type)));
for (const name of types) {
  const match = xml.get(compact(name));
  if (!match) continue;
  const { first, ...details } = match;
  if (rows.some(r => r.objectives.some(o => o.kind === 'SlayObjective' && o.type === name))) {
    kill(name, 'XML spawn', first, details);
  } else {
    const line = xmlLoader.findIndex(s => s.includes("['" + compact(name) + "',"));
    const spec = xmlLoader[line] ?? '';
    const review = line < 0 ? 'verify item loader' : spec.includes('blessed: true') && !spec.includes('questItem: true')
      ? 'check blessed hand-in flag' : null;
    item(name, 'XML item', first, { ...details, loader: 'commands/admin/xmlload.js:' + (line + 1), ...(review && { review }) });
  }
}

// Inspect known producer contexts only. A matching name in a journal or item catalogue is insufficient.
function scan(path, regex, consume) {
  lines(path).forEach((line, i) => {
    for (const m of line.matchAll(regex)) consume(m[1], path + ':' + (i + 1));
  });
}
scan('spawns/default.js', /kinds:\s*\[([^\]]+)\]/g, (list, location) => {
  for (const match of list.matchAll(/'([^']+)'/g)) kill(match[1], 'default spawn', location);
});
scan('spawns/quest-encounters.js', /\{ kind: '([^']+)', map: \d/g,
  (kind, location) => kill(kind, 'quest encounter', location));
scan('items/scripts/functional/fillable-container.js', /\be\((?:\d+,\s*)?'([^']+)'/g,
  (name, location) => item(name, 'fillable container', location));
scan('items/scripts/world/kurak.js', /rewards:.*itemType:\s*'([^']+)'/g,
  (name, location) => item(name, 'scripted rescue', location, { quest: 'pride-of-the-ambush' }));
scan('items/scripts/world/xml-objects.js', /definitionId:\s*'(PrismaticAmber)'/g, (name, location) => {
  const crystal = xml.get('prismaticcrystal');
  if (crystal) item(name, 'prismatic crystal', location, { crystal: crystal.first });
});
scan('commands/crafting/disenchant.js', /return \{ type:\s*'([^']+)'/g,
  (name, location) => item(name, 'disenchant', location, { review: 'giveItem uses artwork without a definitionId' }));
scan('commands/crafting/unravel.js', /itemId:.*name: '([^']+)'/g,
  (name, location) => item(name, 'unravel', location, { review: 'verify produced definitionId' }));
scan('items/scripts/functional/decorative-addons.js', /servuoClass:\s*'([^']+)'/g,
  (name, location) => item(name, 'decorative resource', location, { review: 'verify produced definitionId' }));

raw.forEach((row, i) => row.rewards.forEach((reward, j) => {
  if (id(row) === 'pride-of-the-ambush') return; // replaced by kurak.js
  item(reward.type, 'imported reward', ref(source, i + '/rewards/' + j), {
    quest: id(row), ...(unavailableReason(row) && { review: 'source quest has no generic handler' }),
  });
}));
const quests = rows.map(row => {
  const kind = row.objectives[0].kind === 'SlayObjective' ? 'kill' : 'item';
  return {
    id: id(row), kind, objectives: row.objectives.map(o => ({
      type: o.type, qty: o.qty, key: target(kind, o.type),
    })),
  };
});
const keys = [...new Set(quests.flatMap(q => q.objectives.map(o => o.key)))].sort();
// Require a dedicated path even if XML, recipes or vendors also match.
const dedicated = new Set();
for (const [kind, sites, seed] of [['item',FIND_SITES,'import-sources'],['kill',HUNT_SITES,'import-hunts']]) {
  for (const { target:name, gate, map, x, y, z } of sites) {
    const key = target(kind,name);
    assert.ok(!dedicated.has(key), 'Duplicate source '+key);
    assert.ok(gate && [map,x,y,z].every(Number.isInteger),key);
    dedicated.add(key);
    add(kind,name,seed,'quests/_import-atlas.js#'+name,{gate,map,x,y,z});
  }
}
assert.deepEqual([...dedicated].sort(),keys,'Every objective needs a dedicated field route');
const supportedQuests = new Set();
const available = key => refs.get(key)?.some(r => !r.review &&
  (r.via !== 'imported reward' || supportedQuests.has(r.quest)));
// Do not let a circular dependency or an inaccessible reward count as an independent source.
for (;;) {
  const before = supportedQuests.size;
  for (const q of quests) if (q.objectives.every(o => available(o.key))) supportedQuests.add(q.id);
  if (before === supportedQuests.size) break;
}
const sources = Object.fromEntries(keys.map(key => {
  const evidence = refs.get(key) ?? [];
  for (const r of evidence) if (r.via === 'imported reward' && !r.review && !supportedQuests.has(r.quest)) {
    r.review = 'upstream quest has unresolved objectives';
  }
  return [key, { status: available(key) ? 'source' : evidence.length ? 'review' : 'unknown', evidence }];
}));
const summary = {};
for (const q of quests) {
  q.needsReview = q.objectives.filter(o => !available(o.key)).map(o => o.type);
}
for (const kind of ['item', 'kill']) {
  const group = quests.filter(q => q.kind === kind);
  const targets = keys.filter(k => k.startsWith(kind + ':'));
  const followUp = group.filter(q => !supportedQuests.has(q.id)).map(q => q.id);
  summary[kind] = {
    quests: group.length, objectives: group.flatMap(q => q.objectives).length, uniqueTargets: targets.length,
    byTarget: Object.fromEntries(['source', 'review', 'unknown'].map(s => [s, targets.filter(k => sources[k].status === s).length])),
    allTargetsSourced: group.length - followUp.length, followUp,
  };
}
const report = {
  scope: 'Static shipped evidence only. No live NPC, spawn, pickup, quest access or item identity guarantee.',
  matching: 'Case insensitive. Spaces, hyphens and underscores ignored. XML references include the first matching rectangle and total number of entries.',
  pathsRelativeTo: src, summary, quests, sources,
};
const serialized = JSON.stringify(report, null, 2) + '\n';
if (process.argv.includes('--check')) {
  if (readFileSync(output, 'utf8').replaceAll('\r\n', '\n') !== serialized) throw new Error('Stale ' + fileURLToPath(output));
} else writeFileSync(output, serialized);
console.log(JSON.stringify(summary));
