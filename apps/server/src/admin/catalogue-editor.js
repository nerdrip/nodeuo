// Both JSON editors publish the same effective view. The paths in the browser
// are logical catalogue names, never destinations for a write or a delete.
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { isDeepStrictEqual as equal } from 'node:util';
import { contentPaths, mergeContent, splitContent } from '../../../scripts/src/_content-layers.js';
import { regionalNpcPosition } from '../../../scripts/src/spawns/regional-npcs.js';
import { safeJoin, validateServerGumpFile, validateStudioDraft } from './route-helpers.js';

export function validateCatalogue(rel,data) {
  if (rel==='config/item-types.json') {
    // The ServUO class index includes composite addons whose individual
    // parts supply the art. Publishing an actual item still needs an art ID.
    const errors=[], ids=new Set();
    let noGraphic=0;
    if (!data || typeof data!=='object' || Array.isArray(data)) errors.push('Expected an item class index.');
    else for (const [key,row] of Object.entries(data)) {
      if (!row?.definitionId || ids.has(row.definitionId)) errors.push('Missing or duplicate definition ID for '+key+'.');
      else ids.add(row.definitionId);
      if (!Number.isInteger(row?.artId) || row.artId<0 || row.artId>65535) errors.push('Invalid graphic for '+key+'.');
      else if (row.artId===0) noGraphic++;
    }
    const warnings=noGraphic ? [noGraphic+' imported classes have no single inventory graphic. Choose one in Item Studio before saving an override.'] : [];
    return {readOnly:true,ok:!errors.length,errors,warnings,records:ids.size};
  }
  const gump = validateServerGumpFile(rel,data);
  if (gump) return gump;
  if (rel==='config/game-systems.json') return validateStudioDraft('game-systems',data);
  const fields = {
    'world/regional-npcs.json':[],
    'world/decorations.json':['x','y','z','map','itemId'],
    'world/signs.json':['x','y','z','map','itemId'],
    'world/teleporters.json':['x','y','z','map','destX','destY','destZ','destMap'],
    'world/xmlspawners.json':['x1','y1','x2','y2','map'],
  }[rel];
  if (!fields) return;
  const errors=[], ids=new Set();
  const bounds = {map:[0,rel==='world/signs.json'?6:5],destMap:[0,5],itemId:[0,65535],
    x:[0,65535],y:[0,65535],destX:[0,65535],destY:[0,65535],z:[-128,127],destZ:[-128,127]};
  if (!Array.isArray(data)) errors.push('Expected a placement list.');
  else for (let i=0;i<data.length && errors.length<25;i++) {
    const row=data[i];
    if (rel==='world/regional-npcs.json') {
      if (typeof row?.id!=='string' || !row.id.trim() || ids.has(row.id)) errors.push('Record '+(i+1)+': supply a unique regional NPC ID.');
      ids.add(row?.id);
      if (typeof row?.name!=='string' || !row.name.trim()) errors.push('Record '+(i+1)+': provide a name.');
      if (!regionalNpcPosition(row)) errors.push('Record '+(i+1)+': check the region or explicit coordinates.');
    }
    for (const field of fields) {
      const n = row?.[field], limit = bounds[field];
      if (!Number.isSafeInteger(n)) errors.push('Record '+(i+1)+': '+field+' must be an integer.');
      else if (limit && (n<limit[0] || n>limit[1])) errors.push('Record '+(i+1)+': '+field+' must be in '+limit.join('..')+'.');
    }
  }
  return {ok:!errors.length,errors,warnings:[],records:data?.length??0};
}

export function createCatalogueEditor({root,read,definitionTarget,publishArray,publish,profiles}) {
  function locate(relative) {
    const file = safeJoin(root,relative);
    if (!file || !/\.json$/i.test(file)) throw new Error('Expected a JSON catalogue under data/.');
    const rel = path.relative(root,file).replaceAll('\\','/');
    const target = definitionTarget(rel);
    if (target==='local') throw new Error('Open the original catalogue to inspect local changes.');
    return {rel,file,target};
  }
  function load(rel,metadataOnly=false) {
    const paths = contentPaths(rel);
    const digest = createHash('sha256');
    let mtime = 0;
    function parse(name) {
      const file = safeJoin(root,paths[name]);
      if (!file) throw new Error('Invalid local catalogue path.');
      const stat = fs.statSync(file,{throwIfNoEntry:false});
      if (!stat && name!=='defaults') return [];
      if (!stat?.isFile()) throw new Error('Unknown catalogue. Add a new entry in an installed catalogue.');
      const text = fs.readFileSync(file,'utf8');
      digest.update(name).update(text).update('\0');
      mtime = Math.max(mtime,Math.trunc(stat.mtimeMs));
      if (!metadataOnly) return JSON.parse(text);
    }
    const base = parse('defaults'), overrides = parse('overrides'), custom = parse('custom');
    return {paths,base,overrides,custom,mtime,revision:digest.digest('hex')};
  }

  function openFile(relative, factory=false) {
    const {rel,file,target} = locate(relative);
    if (target) {
      if (target!=='library' && !factory) return {path:rel,...read(target)};
      const data = JSON.parse(fs.readFileSync(file,'utf8'));
      const {size,mtimeMs} = fs.statSync(file);
      return {path:rel,data,readOnly:target==='library',size,mtime:Math.trunc(mtimeMs),
        ...(target==='library'?{}:{revision:read(target).revision})};
    }
    const {base,overrides,custom,mtime,revision} = load(rel);
    let data=base, layers, layerError;
    if (!factory) {
      try { ({data,layers}=mergeContent(base,overrides,custom)); }
      catch (error) {
        layerError=error.message;
        layers=mergeContent(base,[],[]).layers;
      }
    }
    return {path:rel,data,mtime,revision,size:Buffer.byteLength(JSON.stringify(data)),layers,layerError};
  }

  async function saveFile(relative, data, body, session) {
    const {rel,target} = locate(relative);
    if (target) return publishArray(target,data,body,session);
    const validation = validateCatalogue(rel,data);
    if (validation && !validation.ok) return {error:validation.errors[0],errors:validation.errors,phase:'validate'};
    const state = load(rel);
    if (body.expectedRevision!=null ? body.expectedRevision!==state.revision :
        body.expectedMtime==null || state.mtime!==Math.trunc(Number(body.expectedMtime))) {
      return {error:'Catalogue changed. Reopen it before publishing.',conflict:true,actualMtime:state.mtime};
    }
    if (!profiles.shipped.has(rel)) return {error:'Unregistered catalogue. Restart the panel after adding a source file.'};
    let current, next;
    try {
      current = mergeContent(state.base,state.overrides,state.custom);
    } catch (error) {
      if (body.resetConflicts!==true || !body.expectedRevision || !equal(data,state.base)) {
        return {error:'Review conflicting local changes before saving: '+error.message,conflict:true};
      }
      next = {overrides:[],custom:[]};
    }
    next ??= splitContent(state.base,data,current,body.rowKeys);
    const preview = mergeContent(state.base,next.overrides,next.custom);
    if (!Array.isArray(data) && !equal(data,preview.data)) throw new Error('Cannot preserve the submitted catalogue.');
    const changes = {};
    for (const layer of ['overrides','custom']) {
      if (!equal(state[layer],next[layer])) changes[layer]=next[layer];
    }
    const result = Object.keys(changes).length ?
      await publish(null,changes,session,body.reload,state.paths) : {ok:true};
    if (!result.ok) return result;
    const {mtime,revision} = result.profile ? load(rel,true) : state;
    const size = Buffer.byteLength(JSON.stringify(data));
    return {...result,path:rel,size,bytes:size,mtime,revision,layers:preview.layers};
  }
  return {openFile,saveFile};
}
