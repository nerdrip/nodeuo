import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { scriptItemRecord, studioDefinition } from '../src/admin/item-studio-routes.js';
import { startAdminServer } from '../src/admin/admin-server.js';
import { registerItem, unregisterItem } from '../src/content/items/index.js';
import sharp from '../src/admin/safe-sharp.js';

const authored = {
  definitionId: 'oak.shield', name: 'Oak shield', equipLayer: 2, artId: 7026,
  script: 'oak-passive', defaultHue: 8, hue: 8, servuoClass: 'OakShield',
  special: { materials: ['oak', 'iron'], resistances: { fire: -2 } },
};
const imported = {
  definitionId: 'silk.shirt', name: 'Silk shirt', equipLayer: 5, artId: 5399,
  servuoClass: 'SilkShirt', labelNumber: 1234, source: 'library', tailor: { level: 2 },
};
const skills = [{ id: 1, name: 'Alchemy' }];
const catalog = '/api/item-studio/catalog';
const definition = '/api/item-studio/definition';
const preview = '/api/item-studio/preview?mode=originals&view=paperdoll&body=400&layer=5&artId=5399';

let root, server, origin, admin, load, world;
const config = name => join(root, 'apps/scripts/src/data/config', name);
const local = (layer, name='items.json') => read('../local/'+layer+'/'+name);
const read = async (name = 'items.json') => JSON.parse(await readFile(config(name), 'utf8'));

function request(path, cookie, body, from = origin) {
  return fetch(origin + path, {
    method: body ? 'PUT' : 'GET', redirect: 'manual',
    headers: { cookie, origin: from, 'content-type': 'application/json' },
    body: body && JSON.stringify(body),
  });
}
async function login(username) {
  const response = await fetch(origin + '/api/auth/login', {
    method: 'POST', headers: { origin, 'content-type': 'application/json' },
    body: JSON.stringify({ username, password: 'secret' }),
  });
  expect(response.status).toBe(200);
  return response.headers.get('set-cookie').split(';', 1)[0];
}
async function getCatalog() {
  const response = await request(catalog, admin);
  expect(response.status).toBe(200);
  return response.json();
}
async function put(payload, status = 200) {
  const response = await request(definition, admin, payload);
  const result = await response.json();
  expect(response.status, result.error).toBe(status);
  return result;
}
const fromRecord = record => ({ sourceId: record.data.definitionId, version: record.version });

beforeEach(async () => {
  vi.stubEnv('UO_LAB_CHILD', '0');
  vi.stubEnv('UO_ADMIN_HTTPS_TERMINATED', '0');
  root = await mkdtemp(join(tmpdir(), 'nodeuo-item-studio-'));
  const scriptsDir = join(root, 'apps/scripts/src'), clientAppDir = join(root, 'apps/client');
  await mkdir(config('.'), { recursive: true });
  await mkdir(join(clientAppDir, 'public/assets'), { recursive: true });
  await writeFile(config('items.json'), JSON.stringify([authored]));
  await writeFile(config('item-types.json'), JSON.stringify({
    shirt: imported, shadowed: { ...authored, definitionId: 'OAK.SHIELD', name: 'Overridden shield' },
  }));
  await writeFile(config('skills.json'), JSON.stringify(skills));
  const accounts = new Map([['artist', { username: 'artist', accessLevel: 'Admin' }],
    ['observer', { username: 'observer', accessLevel: 'GM' }]]);
  load = vi.fn(async () => {});
  world = { mobiles: new Map(), items: new Map(), _childrenByParent: new Map() };
  server = startAdminServer({
    port: 0, host: '127.0.0.1', scriptsDir, clientAppDir, saveDir: join(root, 'save'),
    accounts: { accounts, authenticate: (name, password) => accounts.has(name) && password === 'secret'
      ? { ok: true, account: accounts.get(name) } : { ok: false } },
    sharedCtx: { world },
    scriptRuntime: { load, loaded: [] },
  });
  if (!server.listening) await new Promise(resolve => server.once('listening', resolve));
  origin = 'http://127.0.0.1:' + server.address().port;
  admin = await login('artist');
});

afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  if (server) await new Promise(resolve => server.close(resolve));
  if (root) await rm(root, { recursive: true, force: true });
});

describe('Item Studio over HTTP', () => {
  it('keeps the original costume on edits and drops the transformation on duplicates',()=>{
    const source={...imported,definitionId:'WolfCostume',servuoClass:'WolfCostume',costumeBody:225,costumeHue:-1};
    expect(studioDefinition({artId:111},source,false,[])).toMatchObject({costumeBody:225,costumeHue:-1});
    const copy=studioDefinition({definitionId:'new-wolf'},source,true,[]);
    expect(copy).not.toHaveProperty('costumeBody');
    expect(copy).not.toHaveProperty('costumeHue');
    expect(()=>studioDefinition({costumeBody:400},source,false,[])).toThrow();
  });

  it('normalizes the quest greatsword with a legacy weapon marker',()=>{
    const base=scriptItemRecord({definitionId:'ancient-greatsword',name:'Greatsword',artId:5119,layer:1,
      weapon:true,damageMin:18,damageMax:24,weaponSpeed:30});
    expect(studioDefinition({hue:30},base,false,[])).toMatchObject({
      equipLayer:1,hue:30,weapon:{minDamage:18,maxDamage:24,speed:30,swingMs:2000,skill:41,range:1},
    });
  });

  it('edits a live script item without persisting an instance layer, a graphic alias or executable code', async () => {
    const native=registerItem({ id:0x1b72, kind:'shield', name:'Testing Buckler', layer:11, ar:8, effect:()=>true });
    try {
      const source=(await getCatalog()).records.find(r=>r.source==='runtime' && r.data.definitionId===native.definitionId);
      expect(source.data).toMatchObject({definitionId:'testing-buckler@1b72',artId:0x1b72,equipLayer:2,shield:true});
      const saved=await put({...fromRecord(source), changes:{ar:11}});
      expect(saved.record.data).toMatchObject({ar:11,studioDefinition:true,kind:'shield',equipLayer:2});
      for (const key of ['layer','effect','itemId','id']) expect(saved.record.data).not.toHaveProperty(key);
      expect(native.ar).toBe(8);
      const after=(await getCatalog()).records.filter(r=>r.data.definitionId===native.definitionId);
      expect(after).toEqual([saved.record]);
    } finally { unregisterItem(native.definitionId,native); }
  });

  it('streams a private inventory PNG from this installation without requiring a layer or publishing data', async () => {
    const assets = join(root, 'apps/client/public/assets');
    await writeFile(join(assets, 'static-atlas.json'), JSON.stringify({
      tiles: { [authored.artId + 0x4000]: { page: 0, u: 1, v: 0, w: 2, h: 3 } },
    }));
    await sharp({ create: { width: 4, height: 3, channels: 4, background: '#34aaff' } })
      .png().toFile(join(assets, 'static-atlas-000.png'));
    const response = await request('/api/item-studio/preview?mode=classic&view=inventory&artId=' + authored.artId, admin);
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('image/png');
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(response.headers.get('x-frames')).toBe('1');
    expect(await sharp(Buffer.from(await response.arrayBuffer())).metadata()).toMatchObject({
      width: 2, height: 3, format: 'png',
    });
    expect(load).not.toHaveBeenCalled();
  });

  it('requires an administrator session and fresh same-origin writes', async () => {
    const gm = await login('observer');
    const body = { changes: { definitionId: 'sample', name: 'Sample', artId: 1 } };
    expect((await request('/item-studio', '')).status).toBe(302);
    expect((await request('/item-studio', gm)).status).toBe(403);
    for (const [url, data] of [[catalog], [preview], [definition, body]]) {
      expect((await request(url, '', data)).status).toBe(401);
      expect((await request(url, gm, data)).status).toBe(403);
    }
    expect((await request(definition, admin, body, 'https://other.invalid')).status).toBe(403);
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 6 * 60_000);
    expect((await request(definition, admin, body)).status).toBe(428);
    expect(await read()).toEqual([authored]);
    expect(load).not.toHaveBeenCalled();
  });

  it('publishes the trusted record with its custom fields intact, backs up, and rejects stale versions', async () => {
    const data = await getCatalog();
    expect(data.records).toHaveLength(2);
    expect(data.skills).toEqual(skills);
    expect(data.scripts).toContain(authored.script);
    const item = data.records.find(r => r.source === 'server');
    expect(item.data).toEqual(authored);
    const patch = { ...fromRecord(item), changes: { name: '  Winter oak  ', hue: 36, weight: 1.5 } };
    const saved = await put(patch);
    expect(saved).toMatchObject({ ok: true, reloaded: true, record: { source: 'server',
      data: { ...authored, name: 'Winter oak', hue: 36, defaultHue: 36, weight: 1.5, studioDefinition: true } } });
    expect(saved.record.version).not.toBe(item.version);
    expect(saved.backup).toMatch(/^items\.json\.bak\./);
    expect(saved.record).toMatchObject({origin:'override',defaultData:authored});
    expect(await local('overrides',saved.backup)).toEqual([]);
    expect(load).toHaveBeenCalledWith({ reason: 'admin-data-tree:config/items.json', emitEvent: true });
    expect((await getCatalog()).records).toContainEqual(saved.record);
    expect(await put(patch, 409)).toMatchObject({ conflict: true });
    expect(await read()).toEqual([authored]);
    expect(await local('overrides')).toEqual([saved.record.data]);
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('duplicates a library record without importing its identity, then publishes an override of the original', async () => {
    const item = (await getCatalog()).records.find(r => r.source === 'library');
    const source = fromRecord(item);
    const copy = await put({ ...source, copy: true, changes: { definitionId: 'silk.copy', name: 'New silk' } });
    expect(copy.record.data).toMatchObject({ definitionId: 'silk.copy', tailor: imported.tailor, artId: imported.artId });
    for (const key of ['servuoClass', 'source', 'labelNumber']) expect(copy.record.data).not.toHaveProperty(key);
    const saved = await put({ ...source, changes: { hue: 2 } });
    expect(saved.record.data).toMatchObject({ ...imported, hue: 2 });
    expect(await read()).toEqual([authored]);
    expect(await local('custom')).toEqual([copy.record.data]);
    expect(await local('overrides')).toEqual([saved.record.data]);
    expect((await read('item-types.json')).shirt).toEqual(imported);
    expect((await getCatalog()).records.map(r => r.source)).toEqual(['server', 'server', 'server']);
  });

  it('creates a wearable with bonuses and lifecycle effects and rejects duplicate IDs and commands', async () => {
    const changes = {
      definitionId: 'ward', name: 'Ward', equipLayer: 5, artId: 5399,
      itemStudio: { statBonuses: { str: 2, dex: -1 }, skillBonuses: [{ skill: 1, value: 2.5 }],
        command: 'ward', cooldownMs: 1800, effects: {
          onCommand: [{ type: 'heal', value: 5 }], onEquip: [{ type: 'message', text: 'Ready.' }],
          onUse: [{ type: 'sound', value: 500 }], onUnequip: [{ type: 'effect', value: 99 }],
        } },
    };
    const saved = await put({ changes });
    expect(saved.record.data).toMatchObject({ ...changes, clothing: true });
    await put({ changes: { ...changes, definitionId: 'WARD', itemStudio: null } }, 400);
    await put({ changes: { ...changes, definitionId: 'other', itemStudio: { ...changes.itemStudio, command: 'WARD' } } }, 400);
    expect(await read()).toEqual([authored]);
    expect(await local('custom')).toEqual([saved.record.data]);
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('restores only the chosen record, keeps independent copies, and checks revisions on restore', async () => {
    const source = (await getCatalog()).records[0];
    const restore = '/api/item-studio/restore';
    const copy = await put({...fromRecord(source),copy:true,changes:{definitionId:'local.copy'}});
    const edited = await put({...fromRecord(source),changes:{hue:312}});
    const editedAgain = await put({...fromRecord(edited.record),changes:{name:'Updated'}});
    expect(await local('overrides',editedAgain.backup)).toEqual([edited.record.data]);
    expect((await request(restore,admin,fromRecord(edited.record))).status).toBe(409);
    expect((await request(restore,admin,fromRecord(copy.record))).status).toBe(400);
    const restored = await (await request(restore,admin,fromRecord(editedAgain.record))).json();
    expect(restored.record).toEqual(source);
    expect(await local('overrides')).toEqual([]);
    expect(await local('custom')).toEqual([copy.record.data]);
    expect(await read()).toEqual([authored]);
  });

  it('does not strand worn items or move them onto occupied layers on reload', async () => {
    const source = fromRecord((await getCatalog()).records[0]);
    world.mobiles.set(1, { serial: 1 });
    world.items.set(10, { serial: 10, parent: 1, definitionId: authored.definitionId, layer: 2 });
    world.items.set(11, { serial: 11, parent: 1, layer: 1 });
    world._childrenByParent.set(1, new Set([10, 11]));
    await put({ ...source, changes: { equipLayer: 1 } }, 400);
    await put({ ...source, changes: { equipLayer: null } }, 400);
    expect(await read()).toEqual([authored]);
    await put({ ...source, copy: true, changes: { definitionId: 'oak.copy', equipLayer: 1 } });
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('validates weapon properties and removes ammunition on conversion to melee', async () => {
    const weapon = { minDamage: 9, maxDamage: 25, skill: 32, speed: 25, range: 8, ammoId: 3903 };
    const changes = { definitionId: 'hunter', artId: 5042, name: 'Hunter', equipLayer: 1, weapon };
    for (const bad of [{ minDamage: 26 }, { speed: 0 }, { range: 20 }, { skill: 1 }, { proc: 'arbitrary' }]) {
      await put({ changes: { ...changes, weapon: { ...weapon, ...bad } } }, 400);
    }
    await put({ changes: { ...changes, equipLayer: 6 } }, 400);
    await put({ changes: { ...changes, shield: true, equipLayer: 2 } }, 400);
    const saved = await put({ changes });
    expect(saved.record.data.weapon).toEqual({ ...weapon, swingMs: 2400 });
    const melee = await put({ ...fromRecord(saved.record), changes: { weapon: { ...weapon, range: 1, skill: 43 } } });
    expect(melee.record.data.weapon).not.toHaveProperty('ammoId');
    const hat = await put({ ...fromRecord(melee.record), changes: { equipLayer: 6 } });
    expect(hat.record.data).not.toHaveProperty('weapon');
  });

  it('rejects invalid numbers, unsupported scripts, untrusted fields and malformed effects before publishing', async () => {
    const source = fromRecord((await getCatalog()).records.find(r => r.source === 'server'));
    for (const changes of [
      { definitionId: 'renamed' }, { artId: 0 }, { hue: 65536 }, { equipLayer: 26 },
      { script: 'unknown' }, { special: { arbitrary: true } }, { twoHanded: 'yes' },
      { itemStudio: { statBonuses: { str: 101 } } }, { itemStudio: { command: 'unused' } },
      { itemStudio: { skillBonuses: [{ skill: 1, value: 1 }, { skill: 1, value: 2 }] } },
      { itemStudio: { effects: { onUse: [{ type: 'heal', value: 0 }] } } },
      { itemStudio: { effects: { onEquip: [{ type: 'unknown' }] } } },
      { equipLayer: null, itemStudio: { statBonuses: { dex: 1 } } },
    ]) {
      const result = await put({ ...source, changes }, 400);
      expect(result.error).toBeTruthy();
    }
    expect((await request(preview + '&direction=5', admin)).status).toBe(400);
    expect((await request(preview, admin)).status).toBe(404);
    expect(await read()).toEqual([authored]);
    expect(await readdir(config('.'))).toHaveLength(3);
    expect(load).not.toHaveBeenCalled();
  });
});
