import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parse } from 'acorn';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildHandlers } from '../src/admin/routes.js';
import { safeJoin } from '../src/admin/route-helpers.js';

const tempDirs = [];

afterEach(() => {
  for (const dir of tempDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

function fixture(extraCtx = {}, scriptRuntime = null) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nodeuo-admin-routes-'));
  tempDirs.push(root);
  const scriptsDir = path.join(root, 'scripts');
  fs.mkdirSync(path.join(scriptsDir, 'data', 'config'), { recursive: true });
  const groups = new Map();
  const spawner = {
    groups,
    add(group) { groups.set(group.id, group); return group; },
    remove(id) { groups.delete(id); },
  };
  const admin = { username: 'admin', accessLevel: 'Admin', banned: false, characters: [] };
  const other = { username: 'other', accessLevel: 'GM', banned: false, characters: [] };
  const accounts = {
    accounts: new Map([['admin', admin], ['other', other]]),
    saveSync() {},
  };
  const world = { mobiles: new Map(), items: new Map() };
  const handlers = buildHandlers({
    sharedCtx: { world, spawner, ...extraCtx },
    scriptRuntime,
    scriptsDir,
    saveDir: root,
    persistence: null,
    accounts,
  });
  const route = (method, routePath) => handlers.find((h) => h.method === method && h.path === routePath);
  return { root, scriptsDir, spawner, accounts, world, route };
}

describe('admin route safety and editor behavior', () => {
  it('publishes only the live dialog tree, preserving rewards, and detects stale changes',()=>{
    const source={id:'greeting',name:'A gift',dialog:{intro:{text:'Hello'}},reward:{gold:8},objectives:[]};
    let active=source;
    const {route}=fixture({quests:{getQuest:()=>active,registerQuest:q=>{active=q;}}});
    const send=dialog=>route('POST','/api/quests').run({body:{
      editor:'dialog',id:'greeting',expectedDialog:source.dialog,dialog,reward:{gold:9999},
    }});
    expect(send({intro:{text:'Hello',options:[{reply:'Yes',accept:true}]}}).error).toMatch(/Missing dialogue/);
    expect(send({intro:{text:'Hello',options:[{reply:'Yes',accept:true,exit:true}]}}).error).toMatch(/single dialogue action/);
    expect(send({intro:{text:'Hello'},stages:{}}).error).toMatch(/metadata/);
    expect(send({intro:{text:'Welcome'}}).ok).toBe(true);
    expect(active.reward.gold).toBe(8);
    expect(active.dialog.intro.text).toBe('Welcome');
    expect(send({intro:{text:'Stale'}}).conflict).toBe(true);
  });

  it('does not replace another editor’s timeline when settings advanced',()=>{
    const update=vi.fn();
    const {route}=fixture({nodeUOSettings:{snapshot:()=>({revision:4}),update}});
    const result=route('PUT','/api/nodeuo/settings').run({body:{expectedRevision:3,cinematics:{}}});
    expect(result.conflict).toBe(true);
    expect(update).not.toHaveBeenCalled();
  });

  it('uses an opt-in collision slice for doors and multi floors without exposing other properties',()=>{
    const door={serial:4,map:1,itemId:10,x:12,y:14,z:3,door:{isOpen:false,key:'hidden'}};
    const world={items:new Map([[4,door]]),mobiles:new Map(),
      multiSpatial:{surfacesAt:()=>[{serial:6,z:10,height:1,surface:true,description:'hidden'}]}};
    const {route}=fixture({world,landProvider:{staticsAt:()=>[]}});
    const load=flag=>route('GET','/api/statics/slice').run({query:new URLSearchParams('facet=1&x=12&y=14&w=1&h=1'+flag)});
    expect(load('')).not.toHaveProperty('walk');
    const result=load('&collision=1');
    expect(result.walk['0|0']).toMatchObject([{door:{isOpen:false}},{z:10,surface:true}]);
    expect(JSON.stringify(result)).not.toContain('hidden');
  });
  it('uses the online index for dashboard polls and still supports plain mobile maps', () => {
    const { route, world } = fixture();
    const stats = route('GET', '/api/world/stats');
    world.mobiles.set(1, { client: {} });
    world.mobiles.set(2, { client: null });
    expect(stats.run()).toMatchObject({ onlinePlayers: 1, mobiles: 2 });
    world.onlineMobiles = () => [world.mobiles.get(1)];
    const enumerateAll = vi.spyOn(world.mobiles, 'values');
    expect(stats.run()).toMatchObject({ onlinePlayers: 1, mobiles: 2 });
    expect(enumerateAll).not.toHaveBeenCalled();
  });

  it('restores legacy editor source when explicit activation is rejected', async () => {
    const runtime = { loaded: [], reloadOne: vi.fn(async () => ({ ok: false, error: 'dependency unavailable' })) };
    const { route, scriptsDir } = fixture({}, runtime);
    const file = path.join(scriptsDir, 'active.js');
    const original = 'export default function register() {}';
    fs.writeFileSync(file, original);
    runtime.loaded.push({ file });
    const result = await route('PUT', '/api/scripts/file').run({
      query: new URLSearchParams({ path: 'active.js' }),
      body: { content: "import './missing.js'; export default function register() {}", reload: true },
    });
    expect(result).toMatchObject({ phase: 'activate', rolledBack: true });
    expect(fs.readFileSync(file, 'utf8')).toBe(original);
  });

  it('saving inactive source validates syntax without executing its top-level effects', async () => {
    const { route, scriptsDir } = fixture();
    const source = 'globalThis.__nodeuoEditorEffects = true; export const helper = 1;';
    try {
      const result = await route('PUT', '/api/scripts/file').run({
        query: new URLSearchParams({ path: 'helpers/preview.js' }), body: { content: source },
      });
      expect(result).toMatchObject({ ok: true, reloaded: null });
      expect(globalThis.__nodeuoEditorEffects).toBeUndefined();
      expect(fs.readFileSync(path.join(scriptsDir, 'helpers/preview.js'), 'utf8')).toBe(source);
    } finally { delete globalThis.__nodeuoEditorEffects; }
  });

  it('confines existing and newly authored paths through symlinks and junctions', () => {
    const { root, scriptsDir } = fixture();
    const outside = path.join(root, 'private');
    fs.mkdirSync(outside);
    const link = path.join(scriptsDir, 'external');
    fs.symlinkSync(outside, link, process.platform === 'win32' ? 'junction' : 'dir');
    fs.writeFileSync(path.join(outside, 'secret.js'), 'private');
    expect(safeJoin(scriptsDir, 'external/secret.js')).toBeNull();
    expect(safeJoin(scriptsDir, 'external/new.js')).toBeNull();
    expect(safeJoin(scriptsDir, '../private/secret.js')).toBeNull();
    expect(safeJoin(scriptsDir, 'file.js:stream')).toBeNull();
    expect(safeJoin(scriptsDir, '/absolute.js')).toBeNull();
    expect(safeJoin(scriptsDir, 'nested/new.js')).toBe(path.join(scriptsDir, 'nested', 'new.js'));
    expect(safeJoin(scriptsDir, 'valid..name.js')).toBe(path.join(scriptsDir, 'valid..name.js'));
  });

  it('keeps the main admin workbench inline module syntactically valid', () => {
    const html = fs.readFileSync(new URL('../src/admin/admin-ui.html', import.meta.url), 'utf8');
    const source = /<script\s*>([\s\S]*?)<\/script\s*>/i.exec(html)?.[1];
    expect(source).toBeTruthy();
    expect(() => parse(source, { ecmaVersion: 'latest', sourceType: 'script' })).not.toThrow();
    const nav = /<nav id="tabs">([\s\S]*?)<\/nav>/.exec(html)?.[1] ?? '';
    expect(nav).not.toMatch(/data-tab="(?:items|scripts|data|data-editor|world-design|animations)"/);
    expect(nav).toContain('data-tab="world" data-min-rank="4"');
    expect(nav).toContain('data-tab="dressingroom" data-min-rank="4"');
    expect(source).toContain("registerTab('dressingroom', () => { location.assign('/dressing-room'); })");
    expect(nav).toContain('data-tab="studio"');
    expect(nav).toContain('data-tab="assets"');
    expect(nav).toContain('data-tab="scriptstudio"');
    expect(nav).toContain('data-tab="isoeditor"');
  });

  it('serves the canonical scripting documentation catalogue', async () => {
    const { route } = fixture();
    const docs = await route('GET', '/api/docs/scripting').run({});
    expect(docs).toMatchObject({ version: 1, pages: expect.any(Array), inventory: expect.any(Object) });
    expect(docs.pages.map((page) => page.id)).toEqual(expect.arrayContaining(['start', 'api', 'gumps', 'config', 'examples', 'data', 'systems', 'authoring', 'compatibility', 'runtime']));
    expect(docs.pages.find((page) => page.id === 'gumps')?.content).toContain('client-gumps.json');
    expect(docs.pages.find((page) => page.id === 'api')?.content).toContain('api.gumps.send');
  });

  it('exposes the fullscreen NPC dialog and editable Game Systems controls to Content Studio', async () => {
    const { route } = fixture();
    const catalogue = await route('GET', '/api/studio/client-gump-definitions').run({});
    expect(catalogue.error).toBeUndefined();
    const npcDialog = catalogue.data.find((entry) => entry.definitionId === 'client:npc-dialog-gump');
    expect(npcDialog).toMatchObject({
      scope: 'client', className: 'NpcDialogGump', type: 'npc-dialog',
      frame: { enabled: true },
      behavior: { enabled: true, canMove: false, canCloseWithRMB: false },
    });
    expect(npcDialog.frame).not.toHaveProperty('width');
    expect(npcDialog.frame).not.toHaveProperty('height');
    expect(npcDialog.controlOverrides).toEqual([]);

    const gameSystems = catalogue.data.find((entry) => entry.definitionId === 'client:game-systems-gump');
    expect(gameSystems).toMatchObject({
      scope: 'client', className: 'GameSystemsGump', type: 'game-systems',
      frame: { enabled: true, width: 850, height: 520 },
      behavior: { enabled: true },
    });
    expect(gameSystems.controlOverrides.map((entry) => entry.controlId)).toEqual(expect.arrayContaining([
      'window-background', 'search', 'catalog', 'detail-panel', 'system-stage', 'status',
    ]));

    const source = await route('GET', '/api/studio/client-gump-source').run({
      query: new URLSearchParams({ path: npcDialog.source }),
    });
    expect(source.error).toBeUndefined();
    expect(source.content).toContain('export class NpcDialogGump');
  });

  it('keeps internal parity metadata out while exposing the visual multi workbench', async () => {
    const { route, scriptsDir } = fixture();
    fs.writeFileSync(path.join(scriptsDir, 'data', 'config', 'housedata.json'), '{"walls":[]}');
    fs.mkdirSync(path.join(scriptsDir, 'data', 'world'), { recursive: true });
    fs.writeFileSync(path.join(scriptsDir, 'data', 'world', 'xmlspawners.json'), '[]');
    const catalog = await route('GET', '/api/studio/catalog').run({});
    expect(catalog.domains.some((domain) => domain.id === 'commands')).toBe(false);
    expect(catalog.domains.find((domain) => domain.id === 'gumps')).toMatchObject({ preview: 'gump' });
    expect(catalog.domains.find((domain) => domain.id === 'game-systems')).toMatchObject({ preview: 'game-system' });
    expect(catalog.domains.find((domain) => domain.id === 'housing')).toMatchObject({
      files: ['config/housedata.json'], preview: 'housing',
    });
    expect(catalog.domains.find((domain) => domain.id === 'multis')).toMatchObject({
      preview: 'multi', workbench: '/assets-workbench?kind=multi&embedded=1',
    });
    expect(catalog.domains.find((domain) => domain.id === 'world')).toMatchObject({
      files: ['world/xmlspawners.json'], preview: 'world',
    });
    expect(catalog.domains.some((domain) => domain.id === 'create')).toBe(false);
    expect(catalog.domains.some((domain) => domain.id === 'combat')).toBe(false);
  });

  it('resolves item owners and exposes separate nested backpack and bank inventories', async () => {
    const { route, world } = fixture();
    const player = { serial: 0x100, isPlayer: true, name: 'Alice', body: 400, hue: 0, x: 10, y: 20, z: 0, map: 1 };
    const backpack = { serial: 0x200, itemId: 0x0E75, artId: 0x0E75, name: 'backpack', parent: player.serial, layer: 21 };
    const bank = { serial: 0x201, itemId: 0x0E40, artId: 0x0E40, name: "Alice's bank box", parent: player.serial, layer: 0x1D };
    const bag = { serial: 0x210, itemId: 0x0E76, artId: 0x0E76, name: 'bag', parent: backpack.serial, layer: 0 };
    const katana = { serial: 0x211, definitionId: 'katana', itemId: 0x13FF, artId: 0x13FF, name: 'a katana', parent: bag.serial, layer: 0, amount: 1 };
    const gold = { serial: 0x212, definitionId: 'gold', itemId: 0x0EED, artId: 0x0EED, name: 'gold coins', parent: bank.serial, layer: 0, amount: 1000 };
    world.mobiles.set(player.serial, player);
    for (const item of [backpack, bank, bag, katana, gold]) world.items.set(item.serial, item);

    const detail = await route('GET', '/api/mobiles/:serial').run({ params: { serial: '0x100' } });
    expect(detail.backpack).toMatchObject({ count: 2, items: [{ name: 'bag', children: [{ definitionId: 'katana' }] }] });
    expect(detail.bank).toMatchObject({ count: 1, items: [{ definitionId: 'gold' }] });
    expect(detail.equipped).toEqual([]);

    const found = await route('GET', '/api/items').run({ query: new URLSearchParams({ filter: 'katana', owned: '1' }) });
    expect(found).toMatchObject({ count: 1, items: [{
      definitionId: 'katana', ownerSerial: '0x100', ownerName: 'Alice', location: 'backpack',
      containerPath: [{ name: 'backpack' }, { name: 'bag' }],
    }] });
  });

  it('uses the parent index for inventory leaves and stops fetching after the preview limit', () => {
    const { route, world } = fixture();
    const inspect = route('GET', '/api/mobiles/:serial');
    const params = { serial: '0x100' };
    world.mobiles.set(0x100, { serial: 0x100, name: 'Indexed' });
    world._childrenByParent = new Map();
    const scan = vi.spyOn(world.items, 'values');
    expect(inspect.run({ params }).equipped).toEqual([]);
    world.items.set(0x200, { serial: 0x200, parent: 0x100, layer: 21 });
    world._childrenByParent.set(0x100, [0x200]);
    const pack = new Set();
    for (let serial = 0x300; serial < 0x300 + 1100; serial++) {
      pack.add(serial);
      world.items.set(serial, { serial, parent: 0x200 });
    }
    world._childrenByParent.set(0x200, pack);
    const lookup = vi.spyOn(world.items, 'get');
    const result = inspect.run({ params });
    expect(result.backpack).toMatchObject({ count: 750, truncated: true });
    expect(result.backpack.items).toHaveLength(750);
    expect(scan).not.toHaveBeenCalled();
    expect(lookup.mock.calls.length).toBeLessThan(760);
  });

  it('blocks self-demotion and self-deletion using the string session account', async () => {
    const { route } = fixture();
    const session = { account: 'admin' };

    expect(await route('PATCH', '/api/accounts/:name').run({
      params: { name: 'admin' }, body: { accessLevel: 'Player' }, session,
    })).toEqual({ error: 'cannot change your own accessLevel' });
    expect(await route('DELETE', '/api/accounts/:name').run({
      params: { name: 'admin' }, session,
    })).toEqual({ error: 'cannot delete your own account' });
  });

  it('keeps Felucca map 0 and normalizes reversed spawner rectangles', async () => {
    const { route, spawner } = fixture();
    const result = await route('POST', '/api/spawners').run({ body: {
      id: 'felucca-orcs', map: 0,
      rect: { x1: 20, y1: 40, x2: 10, y2: 30 },
      kinds: ['orc'], maxCount: 3, respawnMs: [30_000, 60_000],
    } });

    expect(result).toEqual({ ok: true, id: 'felucca-orcs' });
    expect(spawner.groups.get('felucca-orcs')).toMatchObject({
      map: 0,
      rect: { x1: 10, y1: 30, x2: 20, y2: 40 },
    });
  });

  it('supports advanced spawner authoring, deterministic preview, diagnostics and bulk changes', async () => {
    const { route, spawner } = fixture();
    await route('POST', '/api/spawners').run({ body: {
      id: 'advanced-a', map: 1, rect: { x1: 10, y1: 20, x2: 12, y2: 22 },
      kinds: [['orc', 3], ['ettin', 1]], maxCount: 4, respawnMs: [10_000, 20_000],
      enabled: true, team: 7, homeRange: 12, roaming: 'home',
      schedule: { days: [1, 2, 2, 9], startHour: 18, endHour: 23 },
      regionConditions: { region: 'Britain', minPlayers: 1, maxPlayers: 12 },
    } });
    expect(spawner.groups.get('advanced-a')).toMatchObject({
      enabled: true, team: 7, homeRange: 12, roaming: 'home',
      schedule: { days: [1, 2], startHour: 18, endHour: 23 },
      regionConditions: { region: 'Britain', minPlayers: 1, maxPlayers: 12 },
    });

    const preview = await route('POST', '/api/spawners/simulate').run({ body: {
      id: 'preview', map: 1, rect: { x1: 0, y1: 0, x2: 1, y2: 1 }, maxCount: 1,
      respawnMs: [1000, 2000], kinds: [['orc', 3], ['ettin', 1]], rolls: 4000, seed: 42,
    } });
    expect(preview.ok).toBe(true);
    expect(preview.simulation.outcomes.reduce((sum, item) => sum + item.count, 0)).toBe(4000);
    expect(preview.simulation.outcomes[0].actualPct).toBeGreaterThan(70);

    spawner.groups.set('advanced-b', { ...spawner.groups.get('advanced-a'), id: 'advanced-b', spawnedSerials: new Set() });
    const diagnostics = await route('GET', '/api/spawners/diagnostics').run({});
    expect(diagnostics.duplicatePairs).toContainEqual(expect.objectContaining({ a: 'advanced-a', b: 'advanced-b' }));
    const bulk = await route('POST', '/api/spawners/bulk').run({ body: { ids: ['advanced-a', 'advanced-b'], action: 'move', dx: 5, dy: -2, map: 3 } });
    expect(bulk).toMatchObject({ ok: true, changed: 2 });
    expect(spawner.groups.get('advanced-a')).toMatchObject({ map: 3, rect: { x1: 15, y1: 18, x2: 17, y2: 20 } });
    await route('POST', '/api/spawners/bulk').run({ body: { ids: ['advanced-a'], action: 'disable' } });
    expect(spawner.groups.get('advanced-a').enabled).toBe(false);
  });

  it('feeds the visual spawner picker with both monster and NPC definitions', async () => {
    const monsters = { kinds: () => ['dragon'], get: () => ({ name: 'Dragon', bodyId: 59, fame: 22_000 }) };
    const npcs = { kinds: () => ['banker'], get: () => ({ name: 'Avery', title: 'the banker', bodyId: 400, hue: 100 }) };
    const { route } = fixture({ monsters, npcs });
    const catalog = await route('GET', '/api/monster-kinds').run({});
    expect(catalog).toMatchObject({ count: 2, kinds: [
      { kind: 'dragon', body: 59, tier: 'boss', source: 'monster' },
      { kind: 'banker', name: 'Avery', title: 'the banker', body: 400, hue: 100, tier: 'npc', source: 'npc' },
    ] });
    const preview = await route('POST', '/api/spawners/simulate').run({ body: {
      id: 'bank', map: 1, rect: { x1: 0, y1: 0, x2: 1, y2: 1 }, maxCount: 1,
      respawnMs: [1000, 2000], kinds: ['banker'], rolls: 10, seed: 1,
    } });
    expect(preview.ok).toBe(true);
  });

  it('plans and applies snapshot migrations with rollback, then manages feature rollout', async () => {
    const { root, route } = fixture();
    fs.writeFileSync(path.join(root, 'players.json'), JSON.stringify({ mobiles: [{ serial: 1 }], items: [] }), 'utf8');
    const plan = await route('GET', '/api/migrations/plan').run({ query: new URLSearchParams({ file: 'players.json' }) });
    expect(plan).toMatchObject({ file: 'players.json', dryRun: true, from: 0, target: 1 });
    expect(plan.steps).toHaveLength(1);
    const applied = await route('POST', '/api/migrations/apply').run({ body: { file: 'players.json' } });
    expect(applied).toMatchObject({ ok: true, restartRequired: true });
    expect(JSON.parse(fs.readFileSync(path.join(root, 'players.json'), 'utf8')).version).toBe(1);
    expect(fs.existsSync(path.join(root, applied.backup))).toBe(true);
    const verified = await route('POST', '/api/backups/verify').run({ body: { name: applied.backup } });
    expect(verified).toMatchObject({ ok: true, version: 0 });

    const flag = await route('PUT', '/api/feature-flags').run({ body: {
      name: 'composer.visual-v2', enabled: true, nodeUOOnly: true,
      rollout: { percent: 25, accounts: ['admin', 'admin'], shards: ['dev'] },
    } });
    expect(flag).toMatchObject({ ok: true, flag: { enabled: true, percent: 25, nodeUOOnly: true, accounts: ['admin'] } });
    expect((await route('GET', '/api/feature-flags').run({})).flags['composer.visual-v2']).toBeTruthy();
  });

  it('rehearses a JSON backup in an isolated world without changing the live save', async () => {
    const { root, route } = fixture();
    const source = path.join(root, 'world.json.bak');
    const original = JSON.stringify({ version: 1, mobiles: [], items: [], serials: {}, worldMeta: {} });
    fs.writeFileSync(source, original);
    const result = await route('POST', '/api/backups/rehearse').run({ body: { name: 'world.json.bak' } });
    expect(result).toMatchObject({ ok: true, source: 'world.json.bak', isolated: true,
      expected: { mobiles: 0, items: 0 }, actual: { mobiles: 0, items: 0 } });
    expect(fs.readFileSync(source, 'utf8')).toBe(original);
    expect(route('POST', '/api/backups/rehearse').run({ body: { name: '../world.json.bak' } }).ok).toBe(false);
  });

  it('publishes validated NodeUO client settings without affecting classic sessions', async () => {
    const snapshot = { schema: 1, revision: 3, theme: { variables: { '--uo-gold': '#fc0' } },
      localization: { pl: { greeting: 'Witaj' } }, webTransportUrl: '' };
    const nodeUOSettings = { snapshot: vi.fn(() => snapshot), update: vi.fn(() => snapshot) };
    const enhanced = { supportsNodeUO: () => true, nodeUOJsonTransport: true,
      nodeUOFeatures: new Map(), sendNodeUOMessage: vi.fn(() => true) };
    const classic = { supportsNodeUO: () => false, sendNodeUOMessage: vi.fn() };
    const { route } = fixture({ nodeUOSettings, connections: new Set([enhanced, classic]) });

    expect(await route('GET', '/api/nodeuo/settings').run({})).toEqual(snapshot);
    const body = { theme: snapshot.theme, localization: snapshot.localization, webTransportUrl: '' };
    expect(await route('PUT', '/api/nodeuo/settings').run({ body })).toMatchObject({ ok: true, revision: 3 });
    expect(nodeUOSettings.update).toHaveBeenCalledWith(body);
    expect(enhanced.sendNodeUOMessage).toHaveBeenCalledTimes(3);
    expect(classic.sendNodeUOMessage).not.toHaveBeenCalled();
  });

  it('treats an empty migration directory as a valid up-to-date state', async () => {
    const { route } = fixture();
    const plan = await route('GET', '/api/migrations/plan').run({ query: new URLSearchParams() });
    expect(plan).toMatchObject({ available: false, dryRun: true, ok: true, from: 1, target: 1, steps: [] });
  });

  it('validates spell lifecycle in a side-effect-free server sandbox', async () => {
    const liveSpell = { id: 42, name: 'Test Flame', school: 'magery', mana: 12, minSkill: 300, delayMs: 900, requiresTarget: true };
    const { route } = fixture({ systems: { spells: { allSpells: () => [liveSpell] } } });
    const result = await route('POST', '/api/studio/sandbox/spell').run({ body: { spell: {
      id: 42, name: 'Test Flame', words: 'Vas Flam', mana: 12, castTimeMs: 900, requiresTarget: true, target: 'mobile', effect: 'fireball',
    } } });
    expect(result).toMatchObject({ ok: true, safe: true, executed: false, matchedRuntime: { id: 42 }, errors: [] });
    expect(result.lifecycle.map((step) => step.stage)).toEqual(['skill','target','resource-debit','roll','incantation','cast-delay','effect']);
    expect(result.lifecycle.at(-1)).toMatchObject({atMs:900,detail:'fireball'});
    const invalid = await route('POST', '/api/studio/sandbox/spell').run({ body: { spell: { requiresTarget: true } } });
    expect(invalid.ok).toBe(false);
    expect(invalid.errors.map((error) => error.field)).toEqual(expect.arrayContaining(['words', 'mana', 'target']));
  });

  it('explains script defaults, blocked paths and fizzles without invoking a spell', async () => {
    let calls=0;
    const spell={id:1,script:'magery/circle1/clumsy.js',skillId:26,minSkill:10,mana:7,delayMs:1500,requiresTarget:true,reagents:[3962]};
    const {route}=fixture({systems:{spells:{allSpells:()=>[{...spell,mantra:'Uus Jux',effect:()=>calls++}]}}});
    const preview=(sample,patch={})=>route('POST','/api/studio/sandbox/spell').run({body:{spell:{...spell,...patch},sample}});
    const pass=await preview({skill:35,mana:10});
    expect(pass).toMatchObject({ok:true,safe:true,executed:false,ingredients:[{itemId:3962}]});
    expect(pass.lifecycle[1].detail).toContain('object');
    expect(pass.lifecycle[4].detail).toContain('Uus Jux');
    for (const [sample,stage] of [[{skill:0},'skill'],[{target:'location'},'target'],[{mana:2},'resource-debit'],[{pack:false},'resource-debit'],[{roll:92},'roll']]) {
      const {lifecycle}=await preview(sample);
      expect(lifecycle.find(row=>row.state==='stop').stage).toBe(stage);
      expect(lifecycle.at(-1).state).toBe('skipped');
    }
    expect((await preview({target:'location'},{targetKind:'location'})).lifecycle[1].state).toBe('next');
    expect((await preview({},{reagents:['unknown']})).ok).toBe(false);
    const oath=await preview({mana:0,points:5},{school:'chivalry'});
    expect(oath.lifecycle[2]).toMatchObject({state:'next',mana:0,tithing:5});
    expect((await preview({mana:99,points:1},{school:'chivalry'})).lifecycle[2].state).toBe('stop');
    expect(calls).toBe(0);
  });

  it('validates visual gumps, item identity and live AI/script bindings', async () => {
    const itemScript = { name: 'door', onUse() {} };
    const { route } = fixture({
      ai: { behaviors: new Map([['aggressive', { name: 'aggressive' }]]) },
      systems: { itemScripts: { all: () => [itemScript] } },
    });
    const gumps = await route('POST', '/api/studio/validate').run({ body: { domain: 'gumps', data: [{
      definitionId: 'sample', width: 200, height: 120,
      controls: [{ type: 'label', x: 190, y: 110, width: 80, height: 20, text: 'overflow' }],
    }] } });
    expect(gumps).toMatchObject({ ok: true, errors: [], records: 1 });
    expect(gumps.warnings.join(' ')).toContain('overflows');

    const clientGumps = await route('POST', '/api/studio/validate').run({ body: { domain: 'gumps', data: [{
      definitionId: 'client:sample', scope: 'client', className: 'SampleGump', type: 'sample',
      frame: { enabled: true, x: 20, y: 30, width: 300, height: 180, opacity: 0.9 },
      controlOverrides: [{ enabled: true, controlId: 'status-label', x: 10, y: 20, width: 80, height: 24 }],
    }] } });
    expect(clientGumps).toMatchObject({ ok: true, errors: [], records: 1 });

    const items = await route('POST', '/api/studio/validate').run({ body: { domain: 'items', data: [
      { definitionId: 'door-red', artId: 100, name: 'Red door', hue: 33, script: 'door',
        equipLayer: 22, paperdollGumpId: 50001, paperdollMaleGumpId: 50002, paperdollFemaleGumpId: 60002 },
      { definitionId: 'door-blue', artId: 100, name: 'Blue door', script: 'missing' },
    ] } });
    expect(items.ok).toBe(true);
    expect(items.warnings).toContain("door-blue: item script 'missing' is not registered in the live runtime.");

    const mobiles = await route('POST', '/api/studio/validate').run({ body: { domain: 'mobiles', data: [
      { definitionId: 'orc', bodyId: 17, hue: 70, ai: 'aggressive', dmgMin: 2, dmgMax: 8 },
      { definitionId: 'broken', bodyId: 17, hue: 88, ai: 'unknown', dmgMin: 9, dmgMax: 1 },
    ] } });
    expect(mobiles.ok).toBe(false);
    expect(mobiles.errors.join(' ')).toContain('dmgMin');
    expect(mobiles.warnings.join(' ')).toContain("AI behavior 'unknown'");

    const gameSystems = await route('POST', '/api/studio/validate').run({ body: {
      domain: 'game-systems', data: [{ id: 'bad id', name: '', summary: '', clientMode: 'magic',
        difficulty: 99, party: { min: 8, max: 2 }, stages: [{ name: '', goal: 0 }] }],
    } });
    expect(gameSystems.ok).toBe(false);
    expect(gameSystems.errors.join(' ')).toContain('invalid id');
    expect(gameSystems.errors.join(' ')).toContain('at least three playable stages');
    expect(gameSystems.errors.join(' ')).toContain('party.min cannot exceed party.max');
  });

  it('catalogues editable AI/item/spell scripts and rejects invalid source before overwrite', async () => {
    const itemScript = { name: 'sample-item', onUse() {} };
    const { scriptsDir, route } = fixture({
      ai: { behaviors: new Map([['sample-ai', { name: 'sample-ai' }]]) },
      systems: { itemScripts: { all: () => [itemScript] } },
    });
    fs.mkdirSync(path.join(scriptsDir, 'npcs', 'ai'), { recursive: true });
    fs.mkdirSync(path.join(scriptsDir, 'items'), { recursive: true });
    fs.mkdirSync(path.join(scriptsDir, 'spells', 'magery', 'circle3'), { recursive: true });
    fs.writeFileSync(path.join(scriptsDir, 'npcs', 'ai', 'sample-ai.js'), "export default api => api.ai.registerBehavior({ name: 'sample-ai', tick() {} });", 'utf8');
    fs.writeFileSync(path.join(scriptsDir, 'items', 'sample.js'), "export default api => api.itemScripts.register({ name: 'sample-item', onUse() {} });", 'utf8');
    fs.writeFileSync(path.join(scriptsDir, 'spells', 'magery', 'circle3', 'test-flame.js'), "export default { name: 'test-flame', cast() {} };", 'utf8');
    const catalog = await route('GET', '/api/studio/script-catalog').run({});
    expect(catalog.ai).toContainEqual(expect.objectContaining({ name: 'sample-ai', path: 'npcs/ai/sample-ai.js', live: true }));
    expect(catalog.items).toContainEqual(expect.objectContaining({ name: 'sample-item', path: 'items/sample.js', hooks: ['onUse'] }));
    expect(catalog.spells).toContainEqual(expect.objectContaining({
      name: 'test-flame', path: 'spells/magery/circle3/test-flame.js', reference: 'magery/circle3/test-flame.js', school: 'magery',
    }));

    const query = new URLSearchParams({ path: 'npcs/ai/sample-ai.js' });
    const before = fs.readFileSync(path.join(scriptsDir, 'npcs', 'ai', 'sample-ai.js'), 'utf8');
    const result = await route('PUT', '/api/scripts/file').run({ query, body: { content: 'export default function (' } });
    expect(result).toMatchObject({ phase: 'validate' });
    expect(fs.readFileSync(path.join(scriptsDir, 'npcs', 'ai', 'sample-ai.js'), 'utf8')).toBe(before);
  });

  it('reports map, table and API performance budgets together', async () => {
    const ai = { maxTicksPerPulse: 0, pathfinding: { maxPathsPerPulse: 0, maxNodesPerPulse: 0 } };
    const scheduler = { maxCallbacksPerTurn: 0, maxTurnMs: 0 };
    const { root, route, spawner } = fixture({ ai, scheduler });
    const session = { account: 'admin' };
    await route('POST', '/api/operations/client-metrics').run({ session, body: { view: '/editor', mapChunkMs: 240, tableRows: 720 } });
    const report = await route('GET', '/api/operations/budgets').run({});
    expect(report.client).toContainEqual(expect.objectContaining({ account: 'admin', mapChunkMs: 240, tableRows: 720 }));
    expect(report.violations).toEqual(expect.arrayContaining([
      expect.objectContaining({ metric: 'map:admin', budget: 180 }),
      expect.objectContaining({ metric: 'table:admin', budget: 500 }),
    ]));
    expect(report.serviceLevels.metrics).toMatchObject({
      eventLoopLag: { target: 50 }, tickDuration: { target: 25 },
    });

    const updated = await route('PUT', '/api/operations/budgets').run({ body: {
      metrics: { eventLoopLag: { target: 35, critical: 120, objective: 0.995, windowMs: 90_000 } },
      client: { mapChunkMs: 140, tableRows: 350 },
      engine: { aiTicksPerPulse: 321, pathRequestsPerPulse: 17, pathNodesPerPulse: 9000,
        spawnerGroupsPerTick: 123, schedulerCallbacksPerTurn: 77, schedulerTurnMs: 6 },
    } });
    expect(updated).toMatchObject({
      ok: true, revision: 2,
      metrics: { eventLoopLag: { target: 35, critical: 120, objective: 0.995, windowMs: 90_000 } },
      client: { mapChunkMs: 140, tableRows: 350 },
      engine: { aiTicksPerPulse: 321, pathRequestsPerPulse: 17, pathNodesPerPulse: 9000,
        spawnerGroupsPerTick: 123, schedulerCallbacksPerTurn: 77, schedulerTurnMs: 6 },
    });
    expect(JSON.parse(fs.readFileSync(path.join(root, 'admin-performance-budgets.json'), 'utf8')))
      .toMatchObject({ revision: 2, client: { mapChunkMs: 140, tableRows: 350 } });
    expect(ai).toMatchObject({ maxTicksPerPulse: 321, pathfinding: { maxPathsPerPulse: 17, maxNodesPerPulse: 9000 } });
    expect(spawner.maxGroupsPerTick).toBe(123);
    expect(scheduler).toMatchObject({ maxCallbacksPerTurn: 77, maxTurnMs: 6 });
    expect((await route('GET', '/api/operations/service-levels').run({})).metrics.eventLoopLag.target).toBe(35);
  });

  it('exposes bounded profiler, admission and privacy-safe replay controls', async () => {
    const { route } = fixture();
    expect(await route('GET', '/api/operations/profiler').run({})).toMatchObject({
      eventLoop: expect.any(Object), gcPauseMs: expect.any(Object), systems: expect.any(Array),
    });
    expect(await route('GET', '/api/operations/admission').run({})).toMatchObject({
      active: expect.any(Number), pressure: expect.any(Number),
    });
    const configured = await route('PUT', '/api/operations/replay').run({ body: { enabled: true, capturePayloads: true } });
    expect(configured).toMatchObject({ enabled: true, capturePayloads: true });
    const cleared = await route('POST', '/api/operations/replay/clear').run({});
    expect(cleared.entriesCount).toBe(0);
    await route('PUT', '/api/operations/replay').run({ body: { enabled: false, capturePayloads: false } });
  });

  it('inspects, follows and safely mutates live entities', async () => {
    const { route, world } = fixture();
    const mob = { serial: 0x101, name: 'rat', body: 0xd7, hue: 0, x: 10, y: 20, z: 0, map: 1, hp: 10, hpMax: 10 };
    world.mobiles.set(mob.serial, mob);
    const context = await route('GET', '/api/live/entity/:serial').run({ params: { serial: '0x101' } });
    expect(context).toMatchObject({ type: 'mobile', entity: { name: 'rat', x: 10, y: 20 } });
    const moved = await route('POST', '/api/live/mutate').run({ body: { serial: '0x101', action: 'move', x: 30, y: 40, z: 5, map: 2 } });
    expect(moved).toMatchObject({ ok: true, action: 'move', after: { x: 30, y: 40, z: 5, map: 2 } });
    const hued = await route('POST', '/api/live/mutate').run({ body: { serial: '0x101', action: 'hue', hue: 77 } });
    expect(hued.after.hue).toBe(77);
  });

  it('prevents a stale data-editor tab from overwriting a newer file', async () => {
    const { scriptsDir, route } = fixture();
    const file = path.join(scriptsDir, 'data', 'config', 'sample.json');
    fs.writeFileSync(file, '{"value":1}', 'utf8');
    const query = new URLSearchParams({ path: 'config/sample.json' });
    const read = await route('GET', '/api/data-tree/file').run({ query });

    fs.writeFileSync(file, '{"value":2}', 'utf8');
    const future = new Date(Date.now() + 2000);
    fs.utimesSync(file, future, future);
    const result = await route('PUT', '/api/data-tree/file').run({
      query,
      body: { data: { value: 3 }, expectedMtime: read.mtime },
    });

    expect(result).toMatchObject({ conflict: true });
    expect(JSON.parse(fs.readFileSync(file, 'utf8'))).toEqual({ value: 2 });
  });

  it('uses the sector index for runtime statics instead of rescanning every world item per tile', async () => {
    const { route, world } = fixture();
    const item = { serial: 0x40000001, itemId: 0x1234, x: 100, y: 200, z: 5, map: 1, parent: null };
    world.items.set(item.serial, item);
    world.items.values = () => { throw new Error('full item scan used'); };
    world.sectors = {
      itemsIndexed: () => 1,
      itemSerialsAt: (_facet, x, y) => x === 100 && y === 200 ? new Set([item.serial]) : new Set(),
    };

    const result = await route('GET', '/api/statics/slice').run({
      query: new URLSearchParams({ facet: '1', x: '100', y: '200', w: '1', h: '1' }),
    });
    expect(result.cells['0|0']).toContainEqual(expect.objectContaining({
      tileId: 0x1234, serial: '0x40000001', source: 'item',
    }));
  });

  it('exports prefabs through exact rectangle indexes for runtime and baked statics', async () => {
    const baked = { x: 101, y: 200, tileId: 0x2222, z: 7, hue: 4 };
    const landProvider = {
      landAt: () => ({ tileId: 1, z: 5 }),
      staticsInRect: vi.fn(() => [baked]),
    };
    const { route, world } = fixture({ landProvider });
    const item = { serial: 0x40000001, itemId: 0x1234, x: 100, y: 200, z: 6, map: 1, parent: null };
    world.items.set(item.serial, item);
    world.items.values = () => { throw new Error('full item scan used'); };
    world.sectors = {
      itemsIndexed: () => 1,
      itemSerialsInRect: vi.fn(function* itemSerialsInRect() { yield item.serial; }),
    };

    const result = await route('POST', '/api/statics/save-prefab').run({ body: {
      facet: 1, x0: 100, y0: 200, x1: 103, y1: 201, name: 'indexed', includeFixed: true,
    } });

    expect(result).toMatchObject({ ok: true, tileCount: 2, sizeX: 4, sizeY: 2 });
    expect(world.sectors.itemSerialsInRect).toHaveBeenCalledWith(1, 100, 200, 103, 201);
    expect(landProvider.staticsInRect).toHaveBeenCalledWith(1, 100, 200, 4, 2);
  });

  it('does not report a decoration removed when the item service rejects it', async () => {
    const destroyItem = vi.fn(() => false);
    const { route, world } = fixture({ items: { destroyItem } });
    const item = { serial: 0x40000002, itemId: 0x1234, x: 100, y: 200, z: 0,
      map: 1, parent: null, isDecoration: true, script: 'static' };
    world.items.set(item.serial, item);

    const result = await route('POST', '/api/statics/remove').run({ body: { serial: item.serial } });

    expect(result).toMatchObject({ error: expect.stringContaining('remained') });
    expect(world.items.has(item.serial)).toBe(true);
  });

  it('decodes baked statics through one rectangle query when supported', async () => {
    const staticsInRect = vi.fn(() => [
      { x: 101, y: 202, tileId: 0x2222, z: 7, hue: 4 },
    ]);
    const { route } = fixture({ landProvider: { staticsInRect } });
    const result = await route('GET', '/api/statics/slice').run({
      query: new URLSearchParams({ facet: '1', x: '100', y: '200', w: '4', h: '4' }),
    });

    expect(staticsInRect).toHaveBeenCalledOnce();
    expect(staticsInRect).toHaveBeenCalledWith(1, 100, 200, 4, 4);
    expect(result.cells['1|2']).toContainEqual(expect.objectContaining({
      tileId: 0x2222, source: 'static', z: 7,
    }));
  });

  it('paginates and categorizes the complete static-art catalogue', async () => {
    const { route } = fixture();
    const first = await route('GET', '/api/tiles/search').run({
      query: new URLSearchParams({ kind: 'static', category: 'lighting', limit: '5', offset: '0' }),
    });
    const second = await route('GET', '/api/tiles/search').run({
      query: new URLSearchParams({ kind: 'static', category: 'lighting', limit: '5', offset: '5' }),
    });

    expect(first.total).toBeGreaterThan(5);
    expect(first.matches).toHaveLength(5);
    expect(first.matches.every((tile) => tile.category === 'lighting')).toBe(true);
    expect(second.matches[0]?.id).not.toBe(first.matches[0]?.id);
  });
});
