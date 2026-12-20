import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { contentPaths, splitContent } from '../../scripts/src/_content-layers.js';
import { ScriptRuntime } from '../src/scripts.js';
import { GameSystemRuntime } from '../src/systems/game-systems.js';
import { extractedRecipesForSkill } from '../src/systems/crafting/extracted-recipes.js';
import { selectContentRoot } from '../src/world/content-catalog.js';
import { allArtifacts, allMagicProperties } from '../src/world/loot.js';
import { pickFromPool } from '../src/world/npc-names.js';
import { World } from '../src/world/world.js';

const source = path.resolve(import.meta.dirname, '../../scripts/src');
const cleanup = [];
afterEach(async () => {
  selectContentRoot(source);
  for (const dispose of cleanup.splice(0).reverse()) await dispose();
});

function sandbox() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nodeuo-active-content-'));
  cleanup.push(() => fs.rmSync(dir, { recursive: true, force: true }));
  const put = (rel, text) => {
    const file = path.join(dir, rel);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
    return file;
  };
  const install = (rel, rows) => put('data/' + rel, JSON.stringify(rows));
  const edit = (rel, rows) => {
    const paths = contentPaths(rel);
    const original = JSON.parse(fs.readFileSync(path.join(dir, 'data', rel), 'utf8'));
    const local = splitContent(original, rows);
    for (const layer of ['overrides', 'custom']) install(paths[layer], local[layer]);
  };
  return { dir, put, install, edit };
}

it('uses changed, hidden and new world placements and store products across reload and restore', async () => {
  const { dir, put, install, edit } = sandbox();
  for (const file of ['commands/admin/decorate.js', 'commands/admin/doorgen.js',
    '_world-catalog.js', 'systems/store-inventory.js']) {
    put(file, fs.readFileSync(path.join(source, file)));
  }
  for (const file of ['_content-layers.js', '_spatial.js', '_items.js', '_door-motion.js',
    '_inventory.js', 'commands/_bulk-broadcast.js']) {
    put(file, `export * from '${new URL('../../scripts/src/' + file, import.meta.url)}';`);
  }
  put('generate.js', `
    import { applyDecorations } from './commands/admin/decorate.js';
    import { applyDoors } from './commands/admin/doorgen.js';
    export default api => { api.populate = world => [applyDecorations({world}), applyDoors({world})]; };
  `);
  const chair = { type:'Static', itemId:3100, hue:5, x:400, y:400, z:0, map:0 };
  const gate = { ...chair, type:'IronGate', x:401, itemId:0x830 };
  const base = [chair, gate, { ...chair, x:402 }];
  const art = 'world/decorations.json', stock = 'config/store-catalogue.json';
  const shipped = install(art, base);
  const products = [{ sku:'chair', cost:50 }];
  install(stock, products);
  let items;
  const api = { log() {}, systems:{ storeInventory:{ setCatalogue(rows) { items = rows; } } } };
  const runtime = new ScriptRuntime(dir, api);
  cleanup.push(() => runtime.dispose());
  const populate = () => {
    const world = new World();
    api.populate(world);
    expect(api.populate(world).every(r => r.added===0)).toBe(true);
    return [...world.items.values()].map(({itemId,x,hue}) => [itemId,x,hue]);
  };
  await runtime.load();
  expect(runtime.profile.errors).toEqual([]);
  const initial = populate();
  expect(initial).toEqual([[3100,400,5], [3100,402,5], [0x830,401,5]]);
  expect(items).toEqual(products);
  edit(art, [{ ...chair, hue:12 }, { ...gate, x:405 }, { ...chair, x:402 }]);
  edit(stock, [{ sku:'chair', cost:10 }, { sku:'lamp', cost:25 }]);
  // Neither placement stage should see edits from a pending generation.
  expect(populate()).toEqual(initial);
  await runtime.load({ reason:'admin-data-tree:' + art });
  expect(populate()).toEqual([[3100,400,12], [3100,402,5], [0x830,405,5]]);
  expect(items).toEqual([{ sku:'chair', cost:10 }, { sku:'lamp', cost:25 }]);
  edit(art, [chair, gate]);
  await runtime.load();
  expect(populate()).toEqual([[3100,400,5], [0x830,401,5]]);
  edit(art, [...base, { ...chair, x:412 }]);
  await runtime.load();
  expect(populate()).toContainEqual([3100,412,5]);
  edit(art, base);
  edit(stock, products);
  await runtime.load({ reason:'profile-restore' });
  expect(populate()).toEqual(initial);
  expect(items).toEqual(products);
  expect(fs.readFileSync(shipped, 'utf8')).toBe(JSON.stringify(base));
});

it('refreshes engine catalogues from the active shard without re-reading them on each lookup', () => {
  const { dir, install, edit } = sandbox();
  install('config/npc-names.json', { human:{ male:['First'] } });
  install('config/recipes.json', { tailoring:[{ result:'Hat' }] });
  install('world/artifacts.json', [{ name:'Staff' }]);
  install('config/magic-properties.json', [{ id:'light', cost:10 }]);
  selectContentRoot(dir);
  expect(pickFromPool('human','male')).toBe('First');
  const imported = allArtifacts();
  edit('config/npc-names.json', { human:{ male:['Second'] } });
  edit('config/recipes.json', { tailoring:[{ result:'Hat' }, { result:'Robe' }] });
  edit('world/artifacts.json', [{ name:'Staff', weight:2 }]);
  edit('config/magic-properties.json', [{ id:'light', cost:20 }]);
  expect(pickFromPool('human','male')).toBe('First');
  expect(allArtifacts()).toBe(imported);
  selectContentRoot(dir);
  expect(pickFromPool('human','male')).toBe('Second');
  expect(extractedRecipesForSkill('tailoring')).toEqual([{ result:'Hat' }, { result:'Robe' }]);
  expect(allArtifacts()).toEqual([{ name:'Staff', weight:2 }]);
  expect(allMagicProperties()).toEqual([{ id:'light', cost:20 }]);
});

it('activates new game rules once per content change and rejects invalid layers before replacing working rules', async () => {
  const { dir, put, install, edit } = sandbox();
  put('script.js', 'export default api => { api.ready = true; };');
  const rel = 'config/game-systems.json';
  const [shipped] = JSON.parse(fs.readFileSync(path.join(source, 'data', rel), 'utf8'));
  delete shipped.adapter;
  const sourceFile = install(rel, [shipped]);
  const world = new World();
  const gameSystems = new GameSystemRuntime({ sourceFile, world });
  cleanup.push(() => gameSystems.dispose());
  const runtime = new ScriptRuntime(dir, { world, log() {}, systems:{ gameSystems } });
  cleanup.push(() => runtime.dispose());
  await runtime.load();
  edit(rel, [{ ...shipped, name:'Local adventure' }]);
  await runtime.load();
  await runtime.load();
  expect(gameSystems.definition(shipped.id).name).toBe('Local adventure');
  expect(gameSystems.catalogRevision).toBe(2);
  edit(rel, [{ ...shipped, name:'' }]);
  await expect(runtime.load()).rejects.toThrow('name is required');
  expect(gameSystems.definition(shipped.id).name).toBe('Local adventure');
  edit(rel, [shipped]);
  await runtime.load();
  expect(gameSystems.definition(shipped.id).name).toBe(shipped.name);
});
