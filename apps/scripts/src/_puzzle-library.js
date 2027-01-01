// Puzzle Studio publishes to a shard's own save directory. A wipe removes
// scenery, never the source material needed to build that scenery again.
import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { validId, validateTrail, siteKey } from './_puzzle-engine.js';

const defaults = new URL('./data/world/puzzle-trails.json', import.meta.url);
const empty = () => ({ revision: 0, drafts: [], published: [] });
const requireValue = (ok, message) => { if (!ok) throw new Error(message); };
const conflict = () => Object.assign(new Error('Puzzle Studio changed. Reload the library before saving.'), { conflict:true });
function checkBook(trails) {
  const ids = new Set(), sites = new Map(), titles = new Set();
  for (const t of trails) {
    const errors = validateTrail(t);
    requireValue(!errors.length, errors.join(' '));
    requireValue(!ids.has(t.id), 'Duplicate trail ID.');
    ids.add(t.id);
    const title = t.title.trim().toLowerCase();
    requireValue(!titles.has(title),'Choose a reward title that is unique to this trail.');
    titles.add(title);
    for (const stage of t.stages) {
      const key = siteKey(stage);
      requireValue(!sites.has(key), 'This site is already in use by ' + sites.get(key) + '.');
      sites.set(key,t.name);
    }
  }
}

function validatedDraft(t) {
  requireValue(validId(t?.id),'Choose a valid trail ID.');
  requireValue(JSON.stringify(t).length <= 16384,'Trail exceeds the editor size limit.');
  requireValue(Array.isArray(t.stages) && t.stages.length <= 8,'A draft can have up to eight stops.');
  // Project onto the fixed content schema, including incomplete form fields.
  // Never keep executable instructions, server object IDs or reward amounts.
  const text = v => typeof v === 'string' ? v : '';
  const position = v => Number.isInteger(v) ? v : null;
  const board = v => Array.isArray(v) ? v.slice(0,9).map(position) : [];
  return {
    id:t.id, name:text(t.name), intro:text(t.intro), ending:text(t.ending),
    title:text(t.title), secret:t.secret === true,
    stages:t.stages.map(s => ({
      name:text(s?.name), map:position(s?.map), x:position(s?.x), y:position(s?.y), z:position(s?.z),
      kind:text(s?.kind), clue:text(s?.clue), hint:text(s?.hint), start:board(s?.start), target:board(s?.target),
    })),
  };
}

function checkState(data, installed) {
  requireValue(Number.isSafeInteger(data?.revision) && data.revision >= 0 &&
    Array.isArray(data.drafts) && Array.isArray(data.published), 'Malformed puzzle library.');
  requireValue(data.drafts.length <= 128 && data.published.length <= 128,'Keep at most 128 drafts and 128 published trails.');
  const taken = new Set(installed.map(t=>t.id));
  const drafts = data.drafts.map(t => {
    requireValue(!taken.has(t?.id),'Duplicate or reserved draft ID.');
    taken.add(t?.id);
    return validatedDraft(t);
  });
  checkBook([...installed,...data.published]);
  return { revision:data.revision, drafts, published:data.published.map(validatedDraft) };
}

function writeLibrary(file, data) {
  fs.mkdirSync(path.dirname(file), {recursive:true});
  const tmp = file + '.' + randomUUID() + '.tmp';
  try {
    fs.writeFileSync(tmp, JSON.stringify(data,null,2)+'\n', {flag:'wx',mode:0o600,
      flush:!(process.env.UO_LAB_CHILD === '1' && process.permission)});
    fs.renameSync(tmp,file);
  } catch (error) {
    try { fs.unlinkSync(tmp); } catch { /* preserve the original error */ }
    throw error;
  }
}
function withVersion(t) {
  const version = createHash('sha256').update(JSON.stringify(t)).digest('hex').slice(0,24);
  return {...t,version};
}

export function openPuzzleLibrary(api = {}, source = defaults) {
  const installed = JSON.parse(fs.readFileSync(source,'utf8'));
  checkBook(installed);
  const saveDir = api.persistence?.saveDir ?? api.ctx?.saveDir ?? api.saveDir;
  const file = saveDir ? path.resolve(saveDir,'puzzle-trails.json') : null;
  function read() {
    if (!file || !fs.existsSync(file)) return empty();
    return checkState(JSON.parse(fs.readFileSync(file,'utf8')),installed);
  }
  let state, problem;
  try { state = read(); }
  catch (error) {
    // Damage to an optional layer must not break the installed adventures.
    state = empty();
    problem = 'Local puzzle library needs recovery. Original file kept. ' + error.message;
    api.log?.(problem);
  }
  let active = [...installed,...state.published].map(withVersion);
  const snapshot = () => structuredClone({installed,...state,...(problem ? {notice:problem} : {})});
  function change(input) {
    if (problem) throw new Error(problem);
    if (input?.revision !== state.revision) throw conflict();
    if (input.action === 'sync') return;
    requireValue(file, 'A shard save directory is required.');
    // Check an independent editor or a restored file before replacing it.
    if (JSON.stringify(read()) !== JSON.stringify(state)) throw conflict();
    const next = structuredClone(state);
    const {action,trail} = input;
    const id = action === 'draft' || action === 'publish' ? trail?.id : input.id;
    requireValue(validId(id),'Invalid trail ID.');
    requireValue(!installed.some(t=>t.id===id),'Installed trails cannot be changed. Make a copy with a new ID.');
    const remove = (rows, required) => {
      const index = rows.findIndex(t=>t.id===id);
      if (index >= 0) rows.splice(index,1);
      else if (required) throw new Error('Trail not found.');
    };
    if (action === 'draft') {
      remove(next.drafts);
      next.drafts.push(validatedDraft(trail));
    } else if (action === 'publish') {
      const errors = validateTrail(trail);
      requireValue(!errors.length,errors.join(' '));
      remove(next.drafts);
      remove(next.published);
      next.published.push(validatedDraft(trail));
    } else if (action === 'discard') remove(next.drafts,true);
    else if (action === 'remove') remove(next.published,true);
    else throw new Error('Unknown editor action.');
    next.revision++;
    const checked = checkState(next,installed);
    writeLibrary(file,checked);
    state = checked;
    if (action === 'publish' || action === 'remove') active = [...installed,...state.published].map(withVersion);
  }
  const edition = () => createHash('sha256').update(active.map(t=>t.version).join('/')).digest('hex').slice(0,24);
  return {trails:()=>active, snapshot, change, edition};
}
