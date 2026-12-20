// An installed catalogue is the permanent bottom layer. A changed entry
// replaces one record, a removal masks it, a new entry goes in custom.
// These files are shared by gameplay and all of the admin JSON editors.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual as equal } from 'node:util';

export function contentPaths(relative) {
  const name = relative.replaceAll('\\', '/');
  if (!name.endsWith('.json') || name.startsWith('/') || name.includes(':') ||
      name.split('/').some(part => !part || part === '.' || part === '..') || /^local\//i.test(name)) {
    throw new Error('Invalid content path');
  }
  return { defaults:name, overrides:'local/overrides/'+name, custom:'local/custom/'+name };
}

function localRows(file) {
  if (!fs.existsSync(file)) return [];
  const rows = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (!Array.isArray(rows)) throw new Error(file + ' must contain an array of local changes.');
  return rows;
}

export function readContentJSON(file) {
  const full = path.resolve(file instanceof URL ? fileURLToPath(file) : file);
  const base = JSON.parse(fs.readFileSync(full, 'utf8'));
  let dir = path.dirname(full);
  while (dir !== path.dirname(dir) && path.basename(dir) !== 'data') dir = path.dirname(dir);
  if (path.basename(dir) !== 'data') return base;
  const rel = path.relative(dir, full).replaceAll('\\','/');
  if (/^local\//i.test(rel) || !rel.endsWith('.json')) return base;
  const paths = contentPaths(rel);
  try {
    const overrides = localRows(path.join(dir,paths.overrides));
    const custom = localRows(path.join(dir,paths.custom));
    if (!overrides.length && !custom.length) return base;
    return mergeContent(base, overrides, custom).data;
  } catch (error) {
    // When a software update removes the original record, keep the world
    // populated. Studio offers recovery without silently deleting the edits.
    console.warn('Using installed '+rel+' because local changes conflict: '+error.message);
    return base;
  }
}

function check(ok, message) {
  if (!ok) throw new Error(message);
}
function indexBy(rows, name) {
  const index = new Map();
  for (let i=0; i<rows.length; i++) {
    const id = rows[i]?.[name];
    if ((typeof id !== 'string' && typeof id !== 'number') || id === '' || index.has(id)) return null;
    index.set(id,i);
  }
  return index;
}
function identity(rows) {
  if (!rows.length) return null;
  for (const field of ['definitionId','tagId','id','sku','tag','class','servuoClass','result','name']) {
    if (rows[0]?.[field] == null) continue;
    const index = indexBy(rows,field);
    if (index) return {field,index};
  }
  return null;
}

// Retain an identity guard for positional changes. Never apply row 50 to
// a different decoration after a fresh ServUO import inserted more rows.
function arrayOverrides(base, changes) {
  const byKey = new Map(), fields = new Map();
  let positions;
  for (const op of changes) {
    let key = op.key;
    if (op.field) {
      if (!fields.has(op.field)) fields.set(op.field,indexBy(base,op.field));
      key = fields.get(op.field)?.get(op.id);
    } else if (Object.hasOwn(op,'original') && !equal(base[key],op.original)) {
      if (!positions) {
        positions = new Map();
        for (let i=0; i<base.length; i++) {
          const value = JSON.stringify(base[i]);
          positions.set(value, positions.has(value) ? -1 : i);
        }
      }
      key = positions.get(JSON.stringify(op.original));
    }
    check(Number.isInteger(key) && key>=0 && key<base.length && !byKey.has(key),
      'Cannot identify the original record for override '+op.key+'. Review the updated catalogue.');
    byKey.set(key,op);
  }
  return byKey;
}

function mergeArray(base, overrides, custom) {
  const layers = {type:'array',overrides:{},custom:[],removed:[]};
  if (!overrides.length && !custom.length) return {data:base,layers};
  const byKey = arrayOverrides(base,overrides);
  const fixed = new Map(), data = [], keys = [];
  let tail = base.length + custom.length;
  for (const [key,op] of byKey) {
    if (op.removed) {
      layers.removed.push({key,value:base[key]});
      tail--;
    }
  }
  function place(op,key) {
    check(Number.isInteger(op.at) && op.at>=0 && op.at<tail && !fixed.has(op.at), 'Invalid local row position.');
    fixed.set(op.at,{key,value:op.value});
  }
  for (const [key,op] of byKey) if (!op.removed && op.at!=null) place(op,key);
  let append = tail-custom.filter(op=>op.at==null).length;
  for (const op of custom) place(op.at==null ? {...op,at:append++} : op,null);
  let source = 0;
  for (let at=0; at<tail; at++) {
    let row = fixed.get(at);
    if (!row) {
      while (byKey.get(source)?.removed || byKey.get(source)?.at!=null) source++;
      const op = byKey.get(source);
      row = {key:source,value:op ? op.value : base[source]};
      source++;
    }
    if (row.key===null) layers.custom.push(at);
    else if (byKey.has(row.key)) {
      layers.overrides[at] = base[row.key];
      if (byKey.get(row.key).at!=null) {
        (layers.moved ??= {})[at] = row.key;
      }
    }
    data.push(row.value);
    keys.push(row.key);
  }
  // A local ID may have become part of a newer distribution. Never
  // create a second runtime record for the same stable ID.
  if (base.length && data.length) {
    for (const field of ['definitionId','tagId','id','sku']) {
      if (base[0]?.[field]==null || !indexBy(base,field)) continue;
      check(indexBy(data,field),'Every '+field+' must be present and unique.');
      break;
    }
  }
  return {data,layers,keys};
}

export function mergeContent(base, overrides, custom) {
  for (const entry of [...overrides,...custom]) {
    check(entry && (entry.removed === true || Object.hasOwn(entry,'value')), 'Invalid local record.');
  }
  if (Array.isArray(base)) return mergeArray(base,overrides,custom);
  check(base && typeof base==='object','Expected a JSON list or object.');
  const layers = {type:'object',overrides:Object.create(null),custom:[],removed:[],groups:Object.create(null)};
  const groups = new Map(), touched = new Set();
  const data = {...base};
  for (const [name,rows] of [['overrides',overrides],['custom',custom]]) {
    for (const op of rows) {
      if (op.group!=null) {
        check(typeof op.group==='string' && Array.isArray(base[op.group]) && !touched.has(op.group),'Unknown list for local change.');
        if (!groups.has(op.group)) groups.set(op.group,{overrides:[],custom:[]});
        groups.get(op.group)[name].push(op);
        continue;
      }
      const {key} = op;
      check(typeof key==='string' && !touched.has(key) && !groups.has(key),'Duplicate or invalid local key.');
      touched.add(key);
      if (name==='custom') {
        check(!Object.hasOwn(base,key) && !op.removed,'Local key conflicts with an installed record: '+key);
        layers.custom.push(key);
      } else {
        check(Object.hasOwn(base,key),'Unknown original record: '+key);
        if (op.removed) {
          layers.removed.push({key,value:base[key]});
          delete data[key];
          continue;
        }
        layers.overrides[key] = base[key];
      }
      Object.defineProperty(data,key,{value:op.value,writable:true,configurable:true,enumerable:true});
    }
  }
  for (const [key,rows] of groups) {
    const group = mergeArray(base[key],rows.overrides,rows.custom);
    data[key] = group.data;
    layers.groups[key] = group.layers;
    layers.overrides[key] = base[key];
  }
  return {data,layers};
}

// The visual editors provide previous row indices. Raw JSON imports have
// no row IDs, so pair stable IDs first, then unchanged runs for placements.
// Never scan every other row when saving a single change to a large map.
function align(base, next, id) {
  if (id && indexBy(next,id.field)) {
    return next.map(row=>id.index.get(row[id.field]) ?? null);
  }
  const keys = new Array(next.length).fill(null);
  let start=0, end=base.length, to=next.length;
  while (start<end && start<to && equal(base[start],next[start])) { keys[start]=start; start++; }
  while (start<end && start<to && equal(base[end-1],next[to-1])) keys[--to]=--end;
  if (end===start || to===start) return keys;
  const matches = new Map();
  for (let i=start;i<end;i++) {
    const sig = JSON.stringify(base[i]);
    if (!matches.has(sig)) matches.set(sig,[]);
    matches.get(sig).push(i);
  }
  const used = new Set();
  for (let i=to-1;i>=start;i--) {
    const key = matches.get(JSON.stringify(next[i]))?.pop();
    if (key!=null) { keys[i]=key; used.add(key); }
  }
  // Within a run, pair changed rows only up to the next surviving
  // original. A deletion before the next anchor and an insertion after it
  // are separate changes even if the total row count is identical.
  let key=start, run=start;
  for (let i=start;i<=to;i++) {
    if (i<to && keys[i]==null) continue;
    const stop=i===to ? end : keys[i];
    for (let j=run;j<i && key<stop;j++) {
      while (used.has(key)) key++;
      if (key<stop) keys[j]=key++;
    }
    run=i+1;
    key=Math.max(key,stop+1);
  }
  return keys;
}

function splitArray(base, next, current, rowKeys) {
  const id = identity(base);
  let keys;
  if (rowKeys!=null) {
    check(Array.isArray(rowKeys) && rowKeys.length===next.length && current?.layers, 'Invalid row selection. Reopen this file.');
    const removed = new Set(current.layers.removed.map(op=>op.key));
    keys = rowKeys.map(i=>{
      if (i===null) return null;
      check(Number.isSafeInteger(i) && (i<0 ? removed.has(-i-1) : i<current.data.length), 'Unknown source row.');
      return i<0 ? -i-1 : current.keys ? current.keys[i] : i;
    });
  } else keys = align(base,next,id);
  const seen = new Set(), overrides = [], custom = [];
  function source(key) {
    return id ? {key,field:id.field,id:base[key][id.field]} : {key,original:base[key]};
  }
  const order = keys.filter(k=>k!==null);
  const natural = order.every((k,i)=>!i || k>order[i-1]) ? order : [...order].sort((a,b)=>a-b);
  let pos=0;
  for (let i=0;i<keys.length;i++) {
    const key = keys[i], value = next[i];
    if (key===null) {
      custom.push({key:custom.length,at:i,value});
      continue;
    }
    check(!seen.has(key),'A source record can only be used once. Duplicate it as a new record.');
    seen.add(key);
    const moved = natural[pos++]!==key;
    if (moved || !equal(base[key],value)) overrides.push({...source(key),...(moved?{at:i}:{}),value});
  }
  for (let key=0;key<base.length;key++) {
    if (!seen.has(key)) overrides.push({...source(key),removed:true});
  }
  // Trailing additions should stay at the end if the shipped pack grows.
  if (custom.every((op,i)=>op.at===next.length-custom.length+i)) for (const op of custom) delete op.at;
  return {overrides,custom};
}

export function splitContent(base, next, current, rowKeys) {
  check(base && next && typeof next==='object' && typeof base==='object' && Array.isArray(base)===Array.isArray(next),
    'Keep the installed JSON structure (list or object).');
  if (Array.isArray(base)) return splitArray(base,next,current,rowKeys);
  const overrides = [], custom = [];
  for (const [key,original] of Object.entries(base)) {
    if (!Object.hasOwn(next,key)) overrides.push({key,removed:true});
    else if (!equal(original,next[key])) {
      if (Array.isArray(original) && Array.isArray(next[key])) {
        const part = splitArray(original,next[key]);
        for (const op of part.overrides) overrides.push({...op,group:key});
        for (const op of part.custom) custom.push({...op,group:key});
      } else overrides.push({key,value:next[key]});
    }
  }
  for (const [key,value] of Object.entries(next)) {
    if (!Object.hasOwn(base,key)) custom.push({key,value});
  }
  return {overrides,custom};
}
