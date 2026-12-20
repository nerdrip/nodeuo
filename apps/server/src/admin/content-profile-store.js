import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { definitionKey, definitionKinds, definitionPaths } from '../../../scripts/src/_definition-layers.js';
import { mergeContent, splitContent, contentPaths } from '../../../scripts/src/_content-layers.js';
import { safeJoin } from './route-helpers.js';

const SCHEMA_VERSION = 1;
const DEFAULT_ID = 'factory-defaults';

function definitions(file) {
  const rows = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (!Array.isArray(rows)) throw new Error('Expected an array of definitions');
  const byId = new Map();
  for (const row of rows) {
    if (typeof row?.definitionId !== 'string' || !row.definitionId.trim()) throw new Error('Missing definition ID');
    const id = definitionKey(row);
    if (byId.has(id)) throw new Error('Duplicate definition ID ' + id);
    byId.set(id, row);
  }
  return byId;
}

function atomicWrite(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temporary = `${file}.tmp-${process.pid}-${Date.now()}`;
  fs.writeFileSync(temporary, text, 'utf8');
  try { fs.renameSync(temporary, file); }
  catch (error) {
    try { fs.unlinkSync(temporary); } catch { /* best effort */ }
    throw error;
  }
}

function cleanLabel(value, fallback = 'Working profile') {
  const label = String(value ?? '').replace(/[\u0000-\u001f]/g, '').trim().slice(0, 80);
  return label || fallback;
}

function publicProfile(profile, baseline) {
  let changedFiles = 0;
  for (const [key, hash] of Object.entries(profile.files ?? {})) {
    if (baseline?.files?.[key] !== hash) changedFiles++;
  }
  return {
    id: profile.id,
    label: profile.label,
    locked: profile.locked === true,
    createdAt: profile.createdAt,
    updatedAt: profile.updatedAt,
    revision: profile.revision | 0,
    fileCount: Object.keys(profile.files ?? {}).length,
    changedFiles,
    basedOn: profile.basedOn ?? null,
    history: (profile.history ?? []).slice(-40).reverse(),
  };
}

/**
 * Tiny content-addressed profile store for Content Studio. Canonical files
 * remain where the runtime expects them; profiles keep immutable blobs under
 * the save directory so a checkout update or browser reset cannot erase them.
 */
export class ContentProfileStore {
  constructor({ rootDir, sources = [], definitionIds }) {
    this.root = path.resolve(rootDir);
    this.indexFile = path.join(this.root, 'index.json');
    this.objectsDir = path.join(this.root, 'objects');
    this.sources = new Map(sources.map((entry) => [String(entry.key), path.resolve(entry.file)]));
    // A profile owns the shard's local definition layers. Restoring even a
    // pre-layer profile must never downgrade files shipped by a newer build.
    this.shipped = new Set(sources.filter(entry => entry.shipped).map(entry => entry.key));
    this.local = new Set(sources.filter(entry => entry.local).map(entry => entry.key));
    this.catalogues = new Set(sources.map(entry=>entry.catalogue).filter(Boolean));
    this.definitionIds = definitionIds;
    this.emptyHash = null;
    this.legacyErrors = new Map();
    this.index = null;
  }

  _objectFile(hash) {
    if (!/^[a-f0-9]{64}$/.test(String(hash))) throw new Error('invalid content object hash');
    return path.join(this.objectsDir, `${hash}.json`);
  }

  _putText(text) {
    const normalized = `${JSON.stringify(JSON.parse(text), null, 2)}\n`;
    const hash = crypto.createHash('sha256').update(normalized).digest('hex');
    const file = this._objectFile(hash);
    if (!fs.existsSync(file)) atomicWrite(file, normalized);
    return { hash, bytes: Buffer.byteLength(normalized) };
  }

  _sourceHash(key, file, factory = false) {
    if (this.local.has(key) && (factory || !fs.existsSync(file))) return this.emptyHash ??= this._putText('[]').hash;
    if (fs.existsSync(file)) return this._putText(fs.readFileSync(file, 'utf8')).hash;
  }

  _snapshotCanonical(factory = false) {
    const files = {};
    for (const [key, file] of this.sources) {
      // A new working copy needs only the local state. Installed catalogues
      // already have immutable objects, including the 100k-row map list.
      const prior = this.shipped.has(key) && this.index?.profiles?.[DEFAULT_ID]?.files?.[key];
      const hash = prior || this._sourceHash(key, file, factory);
      if (hash) files[key] = hash;
    }
    return files;
  }

  _save() {
    this.index.updatedAt = Date.now();
    atomicWrite(this.indexFile, `${JSON.stringify(this.index, null, 2)}\n`);
  }

  // Old profiles stored whole catalogues. Compare them to the *historical*
  // factory blobs so an unrelated engine upgrade cannot become an override.
  // Keep the original objects for export. No scripts/data file is written
  // during migration, even when the operator edited the installed pack.
  _migrateDefinitions(baseline) {
    const catalogues = new Map();
    let updated = false, preserveDisk = false;
    for (const profile of Object.values(this.index.profiles)) {
      if (profile === baseline) continue;
      const additions = {};
      try {
        for (const rel of this.catalogues) {
          const {overrides,custom} = contentPaths(rel);
          const files = profile.files;
          if (files[custom] || files[overrides]) continue;
          let parts = {overrides:[],custom:[]};
          if (files[rel] && files[rel]!==baseline.files[rel]) {
            const load = hash => JSON.parse(fs.readFileSync(this._objectFile(hash),'utf8'));
            parts = splitContent(load(baseline.files[rel]),load(files[rel]));
            // Verify any stable IDs or placement anchors against the current
            // installation before this old profile is eligible for restore.
            mergeContent(JSON.parse(fs.readFileSync(this.sources.get(rel),'utf8')),parts.overrides,parts.custom);
          }
          additions[custom] = this._putText(JSON.stringify(parts.custom)).hash;
          additions[overrides] = this._putText(JSON.stringify(parts.overrides)).hash;
        }
        for (const kind of definitionKinds) {
          const { defaults, custom, overrides } = definitionPaths(kind);
          if (!this.shipped.has(defaults) || !this.local.has(custom) || !this.local.has(overrides)) continue;
          const files = profile.files;
          if (files[custom] || files[overrides]) continue;
          const changed = [], created = [];
          if (files[defaults] && files[defaults] !== baseline.files[defaults]) {
            if (!catalogues.has(kind)) {
              catalogues.set(kind, {
                original: definitions(this._objectFile(baseline.files[defaults])),
                installed: definitions(this.sources.get(defaults)),
              });
            }
            const catalogue = catalogues.get(kind);
            for (const [id, row] of definitions(this._objectFile(files[defaults]))) {
              if (isDeepStrictEqual(row, catalogue.original.get(id))) continue;
              const shipped = catalogue.installed.get(id);
              if (!shipped && !catalogue.original.has(id)) {
                catalogue.ids ??= this.definitionIds?.(kind) ?? new Set();
                if (!catalogue.ids.has(id)) { created.push(row); continue; }
              }
              changed.push(shipped ? { ...row, definitionId:shipped.definitionId } : row);
            }
          }
          additions[custom] = this._putText(JSON.stringify(created)).hash;
          additions[overrides] = this._putText(JSON.stringify(changed)).hash;
        }
      } catch (error) {
        // One damaged legacy profile must not prevent the others from
        // opening or silently restore empty layers over a working shard.
        this.legacyErrors.set(profile.id, error.message);
        if (profile.id === this.index.activeProfileId) preserveDisk = true;
        continue;
      }
      const keys = Object.keys(additions);
      if (!keys.length) continue;
      Object.assign(profile.files, additions);
      profile.revision++;
      profile.updatedAt = Date.now();
      profile.history.push({ actor:'system', at:profile.updatedAt, revision:profile.revision, files:keys,
        message:'Recovered definitions from the original profile catalogues' });
      updated = true;
      if (profile.id === this.index.activeProfileId) {
        preserveDisk = keys.some(key => this._sourceHash(key, this.sources.get(key)) !== additions[key]);
      }
    }
    // A checkpoint of an old active profile would replace the recovered
    // layers with whatever is on disk, usually empty files. Fork first.
    if (preserveDisk) this._createFromCanonical('Installed content before profile migration', 'system');
    return updated;
  }

  _recoverLocalFiles() {
    // Deployments and lab clones may copy data/local without the profile
    // index. Never label that live combination as the installed defaults.
    if (this.index.activeProfileId!==DEFAULT_ID) return;
    const baseline = this.index.profiles[DEFAULT_ID];
    for (const key of this.local) {
      const file = this.sources.get(key);
      if (fs.existsSync(file) && this._sourceHash(key,file)!==baseline.files[key]) {
        this._createFromCanonical('Recovered local changes','system');
        break;
      }
    }
  }

  ensure() {
    if (this.index) return this.index;
    fs.mkdirSync(this.objectsDir, { recursive: true });
    try { this.index = JSON.parse(fs.readFileSync(this.indexFile, 'utf8')); }
    catch (error) {
      if (error.code !== 'ENOENT') throw error;
      const now = Date.now();
      const baseline = {
        id: DEFAULT_ID,
        label: 'Factory defaults',
        locked: true,
        createdAt: now,
        updatedAt: now,
        revision: 1,
        basedOn: null,
        files: this._snapshotCanonical(true),
        history: [{ revision: 1, at: now, actor: 'system', message: 'Immutable baseline captured' }],
      };
      this.index = {
        schemaVersion: SCHEMA_VERSION,
        activeProfileId: DEFAULT_ID,
        createdAt: now,
        updatedAt: now,
        profiles: { [DEFAULT_ID]: baseline },
        audit: [],
      };
      this._save();
      this._recoverLocalFiles();
      return this.index;
    }
    if (this.index?.schemaVersion !== SCHEMA_VERSION || !this.index.profiles?.[DEFAULT_ID]) {
      throw new Error('unsupported or damaged Content Studio profile index');
    }
    // A software update may add a new Studio source. Add only that previously
    // unknown file to the baseline; existing baseline objects are immutable.
    const baseline = this.index.profiles[DEFAULT_ID];
    const migrated = this._migrateDefinitions(baseline);
    let added = false;
    for (const [key, file] of this.sources) {
      if (baseline.files[key]) continue;
      const hash = this._sourceHash(key, file, true);
      if (!hash) continue;
      baseline.files[key] = hash;
      added = true;
    }
    if (added) {
      baseline.updatedAt = Date.now();
      baseline.revision++;
      baseline.history.push({ revision: baseline.revision, at: baseline.updatedAt,
        actor: 'system', message: 'Registered newly shipped Studio sources' });
    }
    if (added || migrated) this._save();
    this._recoverLocalFiles();
    return this.index;
  }

  _newId(label) {
    const slug = cleanLabel(label).toLowerCase().normalize('NFKD')
      .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 36) || 'profile';
    return `${slug}-${Date.now().toString(36)}-${crypto.randomBytes(2).toString('hex')}`;
  }

  _createFromCanonical(label, actor, basedOn = this.index.activeProfileId) {
    const now = Date.now();
    const id = this._newId(label);
    this.index.profiles[id] = {
      id,
      label: cleanLabel(label),
      locked: false,
      createdAt: now,
      updatedAt: now,
      revision: 1,
      basedOn,
      files: this._snapshotCanonical(),
      history: [{ revision: 1, at: now, actor: String(actor ?? 'admin'), message: 'Profile created' }],
    };
    this.index.activeProfileId = id;
    this._save();
    return this.index.profiles[id];
  }

  _canonicalChanges(profile) {
    const changes = [];
    for (const [key, file] of this.sources) {
      if (this.shipped.has(key)) continue;
      const hash = this._sourceHash(key, file);
      if (!hash) continue;
      if (profile.files?.[key] !== hash) changes.push({ key, hash, beforeHash: profile.files?.[key] ?? null });
    }
    return changes;
  }

  ensureWritableProfile({ actor } = {}) {
    this.ensure();
    const active = this.index.profiles[this.index.activeProfileId] ?? this.index.profiles[DEFAULT_ID];
    if (!active.locked) return active;
    const stamp = new Date().toISOString().slice(0, 16).replace('T', ' ');
    return this._createFromCanonical(`Working copy ${stamp}`, actor, active.id);
  }

  recordFile(key, options) {
    return this.recordFiles([String(key)],options);
  }

  // A single publish may change both the override and custom layers. Record
  // both in one revision, only after every immutable blob is on disk.
  recordFiles(keys, {actor,message} = {}) {
    this.ensure();
    const active = this.ensureWritableProfile({actor});
    const baseline = this.index.profiles[DEFAULT_ID];
    const changes = [];
    for (const key of keys) {
      const file = this.sources.get(key);
      if (this.shipped.has(key) || !file || !fs.existsSync(file)) throw new Error('Not a writable Content Studio source: '+key);
      const beforeHash = active.files?.[key] ?? null;
      const {hash,bytes} = this._putText(fs.readFileSync(file,'utf8'));
      if (hash!==beforeHash) changes.push({file:key,beforeHash,afterHash:hash,bytes});
    }
    if (!changes.length) return {changed:false,profile:publicProfile(active,baseline)};
    const next = structuredClone(active);
    for (const change of changes) next.files[change.file] = change.afterHash;
    next.revision++;
    next.updatedAt = Date.now();
    const detail = changes.length===1 ? changes[0] : {files:changes.map(c=>c.file),changes};
    next.history.push({revision:next.revision,at:next.updatedAt,actor:String(actor ?? 'admin'),...detail,
      message:cleanLabel(message,'Published '+changes.map(c=>c.file).join(', '))});
    this.index.profiles[next.id] = next;
    try { this._save(); }
    catch (error) { this.index.profiles[active.id] = active; throw error; }
    return {changed:true,profile:publicProfile(next,baseline)};
  }

  checkpoint({ actor, message = 'Automatic checkpoint before profile restore' } = {}) {
    this.ensure();
    let active = this.index.profiles[this.index.activeProfileId] ?? this.index.profiles[DEFAULT_ID];
    let changes = this._canonicalChanges(active);
    if (!changes.length) return { changed: false, profileId: active.id };
    if (active.locked) {
      active = this._createFromCanonical(`Recovered work ${new Date().toISOString().slice(0, 16).replace('T', ' ')}`, actor, active.id);
      return { changed: true, profileId: active.id, files: changes.length };
    }
    active.files ??= {};
    for (const change of changes) active.files[change.key] = change.hash;
    active.revision++;
    active.updatedAt = Date.now();
    active.history.push({ revision: active.revision, at: active.updatedAt,
      actor: String(actor ?? 'admin'), files: changes.map((entry) => entry.key), message });
    this._save();
    return { changed: true, profileId: active.id, files: changes.length };
  }

  create(label, { actor } = {}) {
    this.ensure();
    this.checkpoint({ actor, message: 'Checkpoint before creating a profile' });
    const profile = this._createFromCanonical(label, actor);
    return { ok: true, profile: publicProfile(profile, this.index.profiles[DEFAULT_ID]), state: this.state() };
  }

  restore(profileId, { actor } = {}) {
    this.ensure();
    const target = Object.hasOwn(this.index.profiles,String(profileId)) ? this.index.profiles[String(profileId)] : null;
    if (!target) return { error: 'profile not found' };
    if (this.legacyErrors.has(target.id)) return { error:'Cannot migrate this profile: ' + this.legacyErrors.get(target.id) };
    const preserved = this.checkpoint({ actor });
    const staged = [];
    const previous = this.index.activeProfileId;
    const historyLength = this.index.audit?.length ?? 0;
    try {
      const files = { ...target.files };
      for (const key of this.local) files[key] ??= this.index.profiles[DEFAULT_ID].files[key];
      const contents = new Map(), pending = new Map();
      for (const [key, hash] of Object.entries(files)) {
        const destination = this.sources.get(key);
        if (!destination || this.shipped.has(key)) continue;
        let text = contents.get(hash);
        if (!text) {
          text = fs.readFileSync(this._objectFile(hash),'utf8');
          if (crypto.createHash('sha256').update(text).digest('hex')!==hash) throw new Error('Damaged content object: '+key);
          contents.set(hash,text);
        }
        const data = JSON.parse(text);
        if (this.local.has(key)) {
          if (!Array.isArray(data)) throw new Error('Invalid local catalogue: '+key);
          if (data.length) pending.set(key,data);
          else if (!fs.existsSync(destination)) continue;
        }
        if (this.local.has(key)) {
          const root = path.resolve(destination,...key.split('/').map(()=>'..'));
          if (safeJoin(root,key)!==destination) throw new Error('Invalid local path: '+key);
        }
        const before = fs.existsSync(destination) ? fs.readFileSync(destination,'utf8') : null;
        if (text===before) continue;
        fs.mkdirSync(path.dirname(destination), { recursive: true });
        const temporary = destination+'.profile-'+crypto.randomUUID();
        staged.push({key,destination,temporary,before});
        fs.writeFileSync(temporary,text,{flag:'wx'});
      }
      for (const rel of this.catalogues) {
        const {overrides,custom} = contentPaths(rel);
        if (!pending.has(overrides) && !pending.has(custom)) continue;
        mergeContent(JSON.parse(fs.readFileSync(this.sources.get(rel),'utf8')),pending.get(overrides)??[],pending.get(custom)??[]);
      }
      for (const entry of staged) {
        fs.renameSync(entry.temporary, entry.destination);
        entry.written = true;
      }
      this.index.activeProfileId = target.id;
      this.index.audit ??= [];
      this.index.audit.push({ at: Date.now(), actor: String(actor ?? 'admin'), action: 'restore',
        profileId: target.id, preservedProfileId: preserved.profileId, files: staged.map((entry) => entry.key) });
      this._save();
    } catch (error) {
      this.index.activeProfileId = previous;
      if (this.index.audit) this.index.audit.length = historyLength;
      const failures = [];
      for (const entry of staged.reverse()) {
        try {
          if (!entry.written) fs.rmSync(entry.temporary,{force:true});
          else if (entry.before==null) fs.unlinkSync(entry.destination);
          else atomicWrite(entry.destination,entry.before);
        } catch (failure) { failures.push(failure.message); }
      }
      return {error:['Profile restore failed: '+error.message,...failures].join(' '),rolledBack:!failures.length};
    }
    return { ok: true, restored: staged.length, activeProfileId: target.id,
      preservedProfileId: preserved.profileId, state: this.state() };
  }

  remove(profileId, { actor } = {}) {
    this.ensure();
    const id = String(profileId);
    if (id === DEFAULT_ID) return { error: 'factory defaults cannot be deleted' };
    if (id === this.index.activeProfileId) return { error: 'the active profile cannot be deleted' };
    if (!Object.hasOwn(this.index.profiles,id)) return { error: 'profile not found' };
    delete this.index.profiles[id];
    this.index.audit ??= [];
    this.index.audit.push({ at: Date.now(), actor: String(actor ?? 'admin'), action: 'delete', profileId: id });
    this._save();
    return { ok: true, state: this.state() };
  }

  export(profileId) {
    this.ensure();
    const profile = Object.hasOwn(this.index.profiles,String(profileId)) ? this.index.profiles[String(profileId)] : null;
    if (!profile) return { error: 'profile not found' };
    const files = {};
    for (const [key, hash] of Object.entries(profile.files ?? {})) {
      files[key] = JSON.parse(fs.readFileSync(this._objectFile(hash), 'utf8'));
    }
    return {
      format: 'nodeuo.content-profile', schemaVersion: 1, exportedAt: Date.now(),
      profile: publicProfile(profile, this.index.profiles[DEFAULT_ID]), files,
    };
  }

  state() {
    this.ensure();
    const baseline = this.index.profiles[DEFAULT_ID];
    const profiles = Object.values(this.index.profiles)
      .map((profile) => publicProfile(profile, baseline))
      .sort((a, b) => Number(b.locked) - Number(a.locked) || b.updatedAt - a.updatedAt);
    return {
      schemaVersion: SCHEMA_VERSION,
      root: this.root,
      defaultProfileId: DEFAULT_ID,
      activeProfileId: this.index.activeProfileId,
      profiles,
    };
  }
}
