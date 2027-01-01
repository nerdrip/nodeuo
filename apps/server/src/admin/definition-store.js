// The studio editors work on a single record. The older data editors submit
// whole catalogues. Both paths publish through this one profile-aware writer.
import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { definitionKey as key, definitionKinds, definitionPaths, readDefinitionLayers } from '../../../scripts/src/_definition-layers.js';
import { validateItemConfig, validateMobileConfig } from '../../../scripts/src/data.js';
import { contentPaths, readContentJSON } from '../../../scripts/src/_content-layers.js';
import { createCatalogueEditor } from './catalogue-editor.js';
import { safeJoin } from './route-helpers.js';

const entries = definitionKinds.map(definitionPaths);
const shipped = new Set([...entries.map(p => p.defaults), 'config/mobile-types.json', 'config/item-types.json', 'world/puzzle-trails.json']);
const local = new Set(entries.flatMap(p => [p.overrides,p.custom]));
const normalize = rel => path.posix.normalize(rel.replaceAll('\\', '/')).toLowerCase();
const hash = data => createHash('sha256').update(JSON.stringify(data)).digest('hex');
const conflict = () => ({ error:'This definition changed. Reload the catalogue before saving.', conflict:true });

export function definitionTarget(rel) {
  const name = normalize(rel);
  if (name.startsWith('local/')) return 'local';
  if (!shipped.has(name)) return null;
  return definitionKinds.find(kind => definitionPaths(kind).defaults === name) ?? 'library';
}

export function addDefinitionSources(sources, root) {
  for (const entry of [...sources]) {
    if (entry.key.startsWith('@') || !entry.key.endsWith('.json')) continue;
    entry.shipped = true;
    if (definitionTarget(entry.key)) continue;
    const paths = contentPaths(entry.key);
    for (const key of [paths.overrides,paths.custom]) {
      sources.push({key,file:path.join(root,key),local:true,catalogue:entry.key});
    }
  }
  for (const key of local) {
    const source = sources.find(entry => entry.key === key);
    if (source) source.local = true;
    else sources.push({ key, file:path.join(root,key), local:true });
  }
}

export function readLibrary(dir, name, fallback = []) {
  try { return readContentJSON(path.join(dir,name + '.json')); }
  catch (error) {
    if (error.code === 'ENOENT') return fallback;
    throw error;
  }
}

// The first source wins. An imported or scripted default stays available
// beneath its override, even though its effective record comes from JSON.
export function definitionBook(kind, layers, sources) {
  const defaults = new Map(), current = new Map(), origins = new Map();
  for (const [source,rows] of Object.entries(sources)) {
    for (const row of rows) {
      if (!row?.definitionId || defaults.has(key(row))) continue;
      defaults.set(key(row), { data:row,source });
      current.set(key(row),row);
    }
  }
  for (const [origin,rows] of [['override',layers.overrides],['custom',layers.custom]]) {
    for (const row of rows) {
      origins.set(key(row),origin);
      current.set(key(row),row);
    }
  }
  function record(data,origin = origins.get(key(data)) ?? 'default') {
    const original = defaults.get(key(data));
    const source = origin === 'default' ? original.source : 'server';
    const defaultData = origin === 'override' ? original?.data : undefined;
    return { kind, data, source, origin, version:hash([kind,source,origin,data,defaultData]),
      ...(defaultData && {defaultData, defaultSource:original.source}) };
  }
  return { kind, layers, current, defaults, record, records:() => Array.from(current.values(),row=>record(row)) };
}

function atomicWrite(file, text) {
  fs.mkdirSync(path.dirname(file),{ recursive:true });
  const tmp = file + '.tmp-' + randomUUID();
  fs.writeFileSync(tmp,text,{ flag:'wx' });
  try { fs.renameSync(tmp,file); }
  catch (error) { fs.rmSync(tmp,{force:true}); throw error; }
}

function backupLayer(file, before) {
  const directory = path.dirname(file);
  const prefix = path.basename(file) + '.bak.';
  const stamp = new Date().toISOString().replace(/[:.]/g,'-');
  const name = prefix + stamp + '-' + randomUUID().slice(0,8);
  fs.mkdirSync(directory,{recursive:true});
  fs.writeFileSync(path.join(directory,name),before ?? '[]\n',{ flag:'wx' });
  const older = fs.readdirSync(directory).filter(f => f.startsWith(prefix) && f!==name).sort().reverse();
  for (const old of older.slice(4)) fs.unlinkSync(path.join(directory,old));
  return name;
}

export function createDefinitionStore({root, profiles, scriptRuntime, studioAssets, catalogues}) {
  const dir = path.join(root,'config');
  let publishing = false, generation = 0;
  function layers(kind) {
    for (const rel of Object.values(definitionPaths(kind))) {
      if (!safeJoin(root,rel)) throw new Error('Invalid definition path');
    }
    return readDefinitionLayers(dir,kind);
  }
  function read(kind) {
    const state = layers(kind);
    const times = Object.values(definitionPaths(kind)).map(rel =>
      fs.statSync(path.join(root,rel),{throwIfNoEntry:false})?.mtimeMs ?? 0);
    const data = state.rows;
    return { data, mtime:Math.trunc(Math.max(...times)), revision:hash(state), size:Buffer.byteLength(JSON.stringify(data)),
      origins:Object.fromEntries([...state.overrides.map(r=>[r.definitionId,'override']), ...state.custom.map(r=>[r.definitionId,'custom'])]) };
  }
  async function publish(kind, changes, session, reload, paths = definitionPaths(kind)) {
    if (publishing) return conflict();
    publishing = true;
    const staged = [];
    let activating = false;
    try {
      const actor = session?.account;
      profiles.ensureWritableProfile({actor});
      for (const [name,rows] of Object.entries(changes)) {
        const rel = paths[name];
        const file = safeJoin(root,rel);
        if (!profiles.local.has(rel) || !file || (name!=='overrides' && name!=='custom')) throw new Error('Invalid local definition path');
        if (kind === 'items') validateItemConfig(rows);
        else if (kind) validateMobileConfig(rows,kind);
        const before = fs.existsSync(file) ? fs.readFileSync(file,'utf8') : null;
        const backup = backupLayer(file,before);
        staged.push({rel,file,before,backup,text:JSON.stringify(rows,null,2)+'\n'});
      }
      for (const entry of staged) {
        atomicWrite(entry.file,entry.text);
        entry.written = true;
      }
      let reloaded = null;
      if (reload && scriptRuntime?.load) {
        const started = Date.now();
        activating = true;
        const activation = await scriptRuntime.load({reason:'admin-data-tree:'+paths.defaults,emitEvent:true});
        if (activation?.ok===false) throw new Error(activation.error || 'Runtime rejected the catalogue.');
        reloaded = { ms:Date.now()-started, loaded:scriptRuntime.loaded?.length ?? 0 };
      }
      const profile = profiles.recordFiles(staged.map(entry=>entry.rel),{actor});
      studioAssets.invalidate();
      generation++;
      return { ok:true, reloaded, profile, backup:staged[0]?.backup };
    } catch (error) {
      // A rejected reload must not become the next boot's content.
      let recovery = '';
      for (const entry of staged.filter(e=>e.written)) {
        try {
          if (entry.before == null) fs.unlinkSync(entry.file);
          else atomicWrite(entry.file,entry.before);
        } catch (failure) { recovery+=' Failed to restore '+entry.rel+': '+failure.message; }
      }
      if (activating) {
        try { await scriptRuntime.load({reason:'definition-rollback',emitEvent:true}); }
        catch (e) { recovery += ' Restart required: '+e.message; }
      }
      return { error:'Publication failed: '+error.message+recovery, rolledBack:!recovery };
    } finally { publishing = false; }
  }

  async function edit(book, {session,body}, restore, build, validate) {
    const { sourceId,version,copy=false,changes } = body ?? {};
    const source = sourceId ? book.current.get(String(sourceId).toLowerCase()) : null;
    const previous = source && book.record(source);
    if (sourceId && (!previous || previous.version !== version)) return conflict();
    if (typeof copy !== 'boolean' || (copy && !source)) throw new Error('Choose a source definition to duplicate.');
    if (restore && (copy || !previous?.defaultData)) throw new Error('Only overrides with an installed default can be restored.');
    const row = restore ? previous.defaultData : build(changes,source,copy);
    const id = key(row);
    const create = !source || copy;
    if (create && book.current.has(id)) throw new Error('A definition already uses this ID.');
    if (!create && row.definitionId !== source.definitionId) throw new Error('The definition ID is fixed. Duplicate to change it.');
    validate?.(row,create ? null : source);
    const layer = create || previous?.origin === 'custom' ? 'custom' : 'overrides';
    const rows = book.layers[layer].filter(item=>key(item)!==id);
    if (!restore) rows.push(row);
    const result = await publish(book.kind,{[layer]:rows},session,true);
    if (!result.ok) return result;
    return { ...result, reloaded:!!result.reloaded, record:book.record(row,restore ? 'default' : layer==='custom' ? 'custom' : 'override') };
  }

  // Preserve the array contract for Content Studio, Director and the JSON
  // editors. Compute changes against the merged view, never write that view
  // into the shipped file, and reject accidental deletion of base records.
  async function publishArray(kind, data, body, session) {
    try {
      if (!definitionKinds.includes(kind)) return {error:'Read-only source. Use Item Studio or NPC Studio to edit a definition.'};
      const current = read(kind);
      if (body.expectedRevision != null ? current.revision !== body.expectedRevision :
          current.mtime !== Math.trunc(Number(body.expectedMtime))) return conflict();
      if (kind === 'items') validateItemConfig(data);
      else validateMobileConfig(data,kind);
      const books = catalogues(kind);
      const state = books[kind].layers;
      const defaults = new Map(state.defaults.map(row=>[key(row),row]));
      const localIds = new Set(state.overrides.map(key));
      const existing = new Set(state.rows.map(key));
      const ids = new Set();
      const next = { overrides:[],custom:[] };
      for (const row of data) {
        const id = key(row);
        if (ids.has(id)) throw new Error('Duplicate definition ID: '+id);
        ids.add(id);
        if (!existing.has(id) && Object.values(books).some(book=>book.current.has(id))) {
          throw new Error('That ID belongs to an installed definition. Edit it in '+(kind==='items'?'Item':'NPC')+' Studio.');
        }
        const base = defaults.get(id);
        if (base && row.definitionId !== base.definitionId) throw new Error('Keep the original definition ID.');
        // The studio marker describes the source of a row. It is not a
        // change to the record when the operator restores the actual values.
        const candidate = {...row};
        delete candidate.studioDefinition;
        if (base && isDeepStrictEqual(candidate,base)) continue;
        const layer = base || localIds.has(id) ? 'overrides' : 'custom';
        next[layer].push({ ...row, studioDefinition:true });
      }
      if (state.defaults.some(row=>!ids.has(key(row)))) throw new Error('Shipped definitions cannot be deleted. Restore a single entry in its studio.');
      const changes = {};
      for (const name of ['overrides','custom']) if (!isDeepStrictEqual(state[name],next[name])) changes[name] = next[name];
      const result = Object.keys(changes).length ? await publish(kind,changes,session,body.reload) : {ok:true};
      if (!result.ok) return result;
      const {mtime,revision,size,origins} = read(kind);
      return { ...result, path:definitionPaths(kind).defaults,mtime,revision,size,bytes:size,origins };
    } catch (error) { return {error:error.message}; }
  }
  async function restoreProfile(id,session,syncBuild) {
    if (publishing) return conflict();
    publishing = true;
    const actor = session?.account;
    let result;
    try {
      result = profiles.restore(id,{actor});
      if (!result.ok) return result;
      for (const kind of definitionKinds) {
        if (!fs.existsSync(root)) break;
        const { rows } = layers(kind);
        if (kind==='items') validateItemConfig(rows);
        else validateMobileConfig(rows,kind);
      }
      result.dist = syncBuild();
      studioAssets.invalidate();
      if (scriptRuntime?.load) {
        const started = Date.now();
        const activation = await scriptRuntime.load({reason:'content-profile:'+id,emitEvent:true});
        if (activation?.ok===false) throw new Error(activation.error || 'Runtime rejected the profile.');
        result.reloaded = {ok:true,ms:Date.now()-started,loaded:scriptRuntime.loaded?.length ?? 0};
      }
      generation++;
      return {...result,clientRefreshRequired:true};
    } catch (error) {
      if (!result?.ok) return {error:error.message};
      try {
        const previous = profiles.restore(result.preservedProfileId,{actor});
        if (!previous.ok) throw new Error(previous.error,{cause:error});
        syncBuild();
        studioAssets.invalidate();
        await scriptRuntime?.load?.({reason:'content-profile:rollback',emitEvent:true});
        return {error:'Profile activation failed. Previous profile restored. '+error.message,rolledBack:true};
      } catch (failure) {
        return {error:'Profile activation failed: '+error.message+'. Recovery failed: '+failure.message,rolledBack:false};
      }
    } finally { publishing = false; }
  }
  // Inspect the sparse local files only. Opening a summary must not read
  // or parse the installed decoration and spawner lists.
  function changeSummary() {
    const files = [];
    if (!fs.existsSync(path.join(root,'local'))) return {files};
    for (const rel of profiles.shipped) {
      const kind = definitionTarget(rel);
      if (kind==='library') continue;
      const paths = kind ? definitionPaths(kind) : contentPaths(rel);
      const change = {path:rel,overrides:0,removed:0,custom:0};
      for (const layer of ['overrides','custom']) {
        const name = paths[layer];
        if (!fs.existsSync(path.join(root,name))) continue;
        const file = safeJoin(root,name);
        if (!file) throw new Error('Invalid local path: '+name);
        const rows = JSON.parse(fs.readFileSync(file,'utf8'));
        if (!Array.isArray(rows)) throw new Error('Invalid local changes: '+name);
        for (const row of rows) {
          if (!kind && row.removed===true) change.removed++;
          else change[layer]++;
        }
      }
      if (change.overrides || change.removed || change.custom) files.push(change);
    }
    return {files:files.sort((a,b)=>a.path.localeCompare(b.path))};
  }
  const editor = createCatalogueEditor({root,read,definitionTarget,publishArray,publish,profiles});
  return { dir,layers,read,edit,publishArray,restoreProfile,changeSummary,...editor,
    get publishing() { return publishing; }, get generation() { return generation; } };
}
