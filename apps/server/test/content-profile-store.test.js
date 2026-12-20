import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ContentProfileStore } from '../src/admin/content-profile-store.js';
import { definitionKinds, definitionPaths, readDefinitionLayers } from '../../scripts/src/_definition-layers.js';

const roots = [];

afterEach(() => {
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nodeuo-content-profiles-'));
  roots.push(root);
  const data = path.join(root, 'data');
  fs.mkdirSync(data, { recursive: true });
  const items = path.join(data, 'items.json');
  const monsters = path.join(data, 'monsters.json');
  fs.writeFileSync(items, '[{"definitionId":"katana","damage":10}]');
  fs.writeFileSync(monsters, '[{"definitionId":"dragon","hue":0}]');
  const store = new ContentProfileStore({
    rootDir: path.join(root, 'safe-profiles'),
    sources: [{ key: 'config/items.json', file: items }, { key: 'config/monsters.json', file: monsters }],
  });
  return { root, store, items, monsters };
}

describe('ContentProfileStore', () => {
  it('keeps immutable defaults and checkpoints every published profile change', () => {
    const { store, items } = fixture();
    const initial = store.state();
    expect(initial.profiles).toEqual([expect.objectContaining({
      id: 'factory-defaults', locked: true, fileCount: 2, changedFiles: 0,
    })]);

    store.ensureWritableProfile({ actor: 'admin' });
    fs.writeFileSync(items, '[{"definitionId":"katana","damage":15}]');
    const commit = store.recordFile('config/items.json', { actor: 'admin' });
    expect(commit).toMatchObject({ changed: true, profile: { locked: false, revision: 2, changedFiles: 1 } });
    const workingId = commit.profile.id;

    const defaults = store.restore('factory-defaults', { actor: 'admin' });
    expect(defaults).toMatchObject({ ok: true, activeProfileId: 'factory-defaults', preservedProfileId: workingId });
    expect(JSON.parse(fs.readFileSync(items, 'utf8'))[0].damage).toBe(10);

    const working = store.restore(workingId, { actor: 'admin' });
    expect(working).toMatchObject({ ok: true, activeProfileId: workingId });
    expect(JSON.parse(fs.readFileSync(items, 'utf8'))[0].damage).toBe(15);
    expect(store.export(workingId)).toMatchObject({
      format: 'nodeuo.content-profile',
      files: { 'config/items.json': [{ definitionId: 'katana', damage: 15 }] },
    });
  });

  it('forks unexpected canonical edits before restoring defaults', () => {
    const { store, monsters } = fixture();
    store.state();
    fs.writeFileSync(monsters, '[{"definitionId":"dragon","hue":88}]');
    const result = store.restore('factory-defaults', { actor: 'admin' });
    expect(result.ok).toBe(true);
    expect(result.preservedProfileId).not.toBe('factory-defaults');
    expect(JSON.parse(fs.readFileSync(monsters, 'utf8'))[0].hue).toBe(0);
    expect(store.state().profiles.some((profile) => profile.id === result.preservedProfileId && profile.changedFiles === 1)).toBe(true);
  });
});

function legacyProfiles() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nodeuo-profile-migration-'));
  roots.push(root);
  const rootDir = path.join(root, 'profiles');
  const write = (file, rows) => {
    fs.mkdirSync(path.dirname(file), { recursive:true });
    fs.writeFileSync(file, JSON.stringify(rows));
  };
  const paths = definitionKinds.map(definitionPaths);
  const oldSources = paths.map(({defaults:key})=>({ key, file:path.join(root,key) }));
  const layered = paths.flatMap(p=>Object.values(p).map(key=>({
    key, file:path.join(root,key), shipped:key===p.defaults, local:key!==p.defaults,
  })));
  const config = kind=>path.join(root,definitionPaths(kind).defaults);
  const writeBase = (kind,rows)=>write(config(kind),rows);
  const layers = kind=>readDefinitionLayers(path.join(root,'config'),kind);
  const legacy = new ContentProfileStore({rootDir,sources:oldSources});
  const lookup = vi.fn(()=>new Set(['from-script']));
  const upgrade = ()=>new ContentProfileStore({rootDir,sources:layered,definitionIds:lookup});
  writeBase('items',[{definitionId:'sword',artId:1},{definitionId:'robe',artId:2}]);
  writeBase('monsters',[{definitionId:'dragon',bodyId:4}]);
  writeBase('npcs',[{definitionId:'banker',bodyId:400}]);
  legacy.state();
  return { legacy, upgrade, lookup, layers, writeBase, write, root, config };
}

describe('content profiles saved before definition layers', () => {
  it('recovers overrides and additions while retaining new defaults and any unpublished local files', () => {
    const { legacy, upgrade, lookup, layers, writeBase, write, root, config } = legacyProfiles();
    const first = legacy.create('First').profile.id;
    const oldItems = [
      {definitionId:'sword',artId:9},{definitionId:'robe',artId:2},
      {definitionId:'my-ring',artId:3},{definitionId:'from-script',artId:5},{definitionId:'staff',artId:6},
    ];
    writeBase('items',oldItems);
    writeBase('npcs',[{definitionId:'banker',bodyId:401},{definitionId:'my-guard',bodyId:605}]);
    writeBase('monsters',[{definitionId:'dragon',bodyId:9}]);
    const second = legacy.create('Second').profile.id;
    writeBase('monsters',[{definitionId:'dragon',bodyId:12}]);
    legacy.checkpoint();
    const installed = [{definitionId:'sword',artId:1},{definitionId:'robe',artId:22},{definitionId:'Staff',artId:33}];
    writeBase('items',installed);
    writeBase('npcs',[{definitionId:'banker',bodyId:605}]);
    writeBase('monsters',[{definitionId:'dragon',bodyId:6}]);
    const manual = [{definitionId:'local-only',artId:55}];
    write(path.join(root,'local/custom/items.json'),manual);
    const store = upgrade();
    const current = store.state().activeProfileId;
    expect(current).not.toBe(second);
    expect(lookup).toHaveBeenCalledTimes(2); // Once per kind with additions, across both profiles.
    expect(layers('items')).toMatchObject({defaults:installed,custom:manual,overrides:[]});
    expect(fs.existsSync(path.join(root,'local/overrides'))).toBe(false);
    const exported = store.export(first);
    expect(exported.files['config/items.json']).toEqual(oldItems);
    expect(exported.files['local/custom/items.json']).toEqual([oldItems[2]]);
    expect(store.restore(first).ok).toBe(true);
    expect(layers('items').overrides).toMatchObject([oldItems[0],oldItems[3],{definitionId:'Staff',artId:6}]);
    expect(layers('items').rows).toContainEqual(installed[1]);
    expect(layers('npcs').rows).toMatchObject([{definitionId:'banker',bodyId:401},{definitionId:'my-guard',bodyId:605}]);
    expect(layers('monsters').rows[0].bodyId).toBe(9);
    expect(store.restore('factory-defaults').ok).toBe(true);
    expect(layers('items').rows).toEqual(installed);
    expect(layers('npcs').rows).toEqual([{definitionId:'banker',bodyId:605}]);
    expect(store.restore(second).ok).toBe(true);
    expect(layers('monsters').rows[0].bodyId).toBe(12);
    expect(store.restore(current).ok).toBe(true);
    expect(layers('items').custom).toMatchObject(manual);
    expect(fs.readFileSync(config('items'),'utf8')).toBe(JSON.stringify(installed));
    const restarted = upgrade();
    expect(restarted.export(first)).toEqual({...exported, exportedAt:expect.any(Number)});
    expect(lookup).toHaveBeenCalledTimes(2);
  });

  it('never replaces manually edited shipped files, even when they still contain a former custom ID', () => {
    const {legacy,upgrade,layers,writeBase,config} = legacyProfiles();
    const id = legacy.create('Manual').profile.id;
    const custom = {definitionId:'innkeeper',bodyId:400};
    writeBase('npcs',[{definitionId:'banker',bodyId:401},custom]);
    legacy.checkpoint();
    const before = fs.readFileSync(config('npcs'),'utf8');
    const store = upgrade();
    expect(store.restore(id).ok).toBe(true);
    expect(layers('npcs').custom).toEqual([]);
    expect(layers('npcs').overrides).toContainEqual({...custom,studioDefinition:true});
    expect(store.restore('factory-defaults').ok).toBe(true);
    expect(fs.readFileSync(config('npcs'),'utf8')).toBe(before);
  });

  it('leaves ambiguous legacy IDs available for export without activating them or clearing the active layers', () => {
    const {legacy,upgrade,layers,writeBase,write,root} = legacyProfiles();
    const id = legacy.create('Broken').profile.id;
    const ambiguous = [{definitionId:'DRAGON',bodyId:2},{definitionId:'dragon',bodyId:3}];
    writeBase('monsters',ambiguous);
    legacy.checkpoint();
    writeBase('monsters',[{definitionId:'dragon',bodyId:7}]);
    const manual = [{definitionId:'my-drake',bodyId:4}];
    write(path.join(root,'local/custom/monsters.json'),manual);
    const store = upgrade();
    expect(store.restore(id).error).toMatch(/duplicate definition/i);
    expect(store.export(id).files['config/monsters.json']).toEqual(ambiguous);
    expect(layers('monsters').custom).toMatchObject(manual);
    expect(store.restore('factory-defaults').ok).toBe(true);
  });
});
