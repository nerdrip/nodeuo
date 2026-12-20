import fs from 'node:fs';
import { readContentJSON } from '../../../scripts/src/_content-layers.js';
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { flattenScriptTree, safeJoin, walkScriptTree } from './route-helpers.js';
import { analyzeScript, isNestedScript, linkScripts } from './script-studio/analysis.js';
import { generateFlow, readFlow } from './script-studio/flow.js';
import { scriptingReference } from './scripting-reference.js';
import { checkModuleSyntax } from './module-syntax.js';

const MAX_SOURCE_BYTES = 1024 * 1024;
// data.js also consumes this client-side accessor. The module is readable
// by the runtime but stays outside the editor's writable script tree.
const SHARED_HOUSEDATA = fileURLToPath(new URL('../../../client/src/shared/housedata.js',import.meta.url));
const ACCESS = new Set(['Player', 'Counselor', 'Seer', 'GM', 'Admin']);
const IDENTIFIER = /^[a-z][a-z0-9]*(?:[-_.][a-z0-9]+)*$/;
const ITEM_HOOKS = Object.freeze([
  'onUse', 'onEquip', 'onUnequip', 'onWalkOn', 'onWalkOff',
  'onDrop', 'onPickUp', 'onCreate', 'onDestroy', 'onTick',
]);
const MOBILE_EVENTS = Object.freeze([
  'mobile:created', 'mobile:doubleclick', 'mobile:killed', 'combat:hit', 'combat:damage', 'player:login', 'player:logout',
]);
const WORLD_EVENTS = Object.freeze([
  ...MOBILE_EVENTS, 'item:created', 'item:destroyed', 'world:saved', 'speech', 'character:deleted', 'time:phase-changed', 'weather:changed',
  'placemulti:request', 'scripts:reloaded', 'assets:changed', 'bod:turnedIn',
]);

export const SCRIPT_STUDIO_TYPES = Object.freeze([
  { id: 'item', label: 'Item behavior', path: 'authored/items', hooks: ITEM_HOOKS,
    description: 'Double-click, equipment, tile, drop, creation, destruction and opt-in tick hooks.' },
  { id: 'mobile', label: 'Mobile hooks', path: 'authored/mobiles', hooks: MOBILE_EVENTS,
    description: 'Lifecycle and combat reactions filtered to one mobile template kind.' },
  { id: 'ai', label: 'AI behavior', path: 'authored/ai', hooks: ['tick'],
    description: 'A real scheduler behavior attachable from a monster or NPC definition.' },
  { id: 'command', label: 'Command', path: 'authored/commands', hooks: ['run'],
    description: 'A command with access control, aliases, help and lifecycle ownership.' },
  { id: 'region', label: 'Region boundary', path: 'authored/regions', hooks: ['onEnter', 'onLeave'],
    description: 'Run logic when a mobile enters or leaves a named town, dungeon or custom region.' },
  { id: 'event', label: 'World event', path: 'authored/events', hooks: WORLD_EVENTS,
    description: 'Subscribe to one or more emitted shard events with automatic cleanup.' },
  { id: 'service', label: 'Scheduled service', path: 'authored/services', hooks: ['init', 'interval', 'dispose'],
    description: 'A bounded periodic job using the shared scheduler and script circuit breaker.' },
]);

// JSON quoting handles JavaScript strings. Also encode markup delimiters and
// line separators so a literal stays data when previewed inside an HTML page.
function escapeScriptText(text) {
  return text.replace(/[<>&\u2028\u2029]/g, (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));
}
function q(value) { return escapeScriptText(JSON.stringify(String(value ?? ''))); }
function cleanText(value, max = 256) {
  return String(value ?? '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').slice(0, max);
}
function cleanId(value) { return cleanText(value, 96).trim().toLowerCase(); }
function sourceHash(source) { return crypto.createHash('sha256').update(source).digest('hex'); }
function indentBody(body, spaces = 4) {
  const pad = ' '.repeat(spaces);
  return String(body ?? '').trim().split('\n').map((line) => `${pad}${line}`).join('\n');
}
function messageLine(target, message) {
  const text = cleanText(message || 'The script hook ran successfully.', 512);
  return `${target}?.client?.sendSystemMessage?.(${q(text)});`;
}

function validateSpec(input = {}) {
  const spec = {
    type: cleanId(input.type), id: cleanId(input.id), label: cleanText(input.label, 128).trim(),
    description: cleanText(input.description, 512).trim(), message: cleanText(input.message, 512),
    access: cleanText(input.access || 'GM', 24), region: cleanText(input.region, 128).trim(),
    mobileKind: cleanId(input.mobileKind), intervalMs: Number(input.intervalMs) || 5000,
    aliases: Array.isArray(input.aliases) ? input.aliases.map(cleanId).filter(Boolean).slice(0, 16) : [],
    hooks: Array.isArray(input.hooks) ? [...new Set(input.hooks.map((value) => cleanText(value, 96)))].slice(0, 32) : [],
    eventNames: Array.isArray(input.eventNames) ? [...new Set(input.eventNames.map((value) => cleanText(value, 96).trim()).filter(Boolean))].slice(0, 32) : [],
  };
  const type = SCRIPT_STUDIO_TYPES.find((entry) => entry.id === spec.type);
  const errors = [], warnings = [];
  if (!type) errors.push('Choose a supported script type.');
  if (!IDENTIFIER.test(spec.id)) errors.push('Identifier must start with a letter and contain lowercase letters, numbers, dash, underscore or dot.');
  if (!spec.label) spec.label = spec.id;
  if (spec.type === 'command' && !ACCESS.has(spec.access)) errors.push('Command access must be Player, Counselor, Seer, GM or Admin.');
  if (spec.type === 'region' && !spec.region) errors.push('A region name is required.');
  if (spec.type === 'mobile' && !spec.mobileKind) errors.push('A mobile template kind is required.');
  if (spec.type === 'service' && (spec.intervalMs < 250 || spec.intervalMs > 86_400_000)) errors.push('Interval must be between 250 ms and 24 hours.');
  if (type) {
    const validHooks = new Set(type.hooks);
    for (const hook of spec.hooks) if (!validHooks.has(hook)) errors.push(`Unsupported ${spec.type} hook: ${hook}`);
  }
  if (spec.type === 'event') {
    if (spec.eventNames.length === 0) spec.eventNames = spec.hooks.filter(Boolean);
    if (spec.eventNames.length === 0) errors.push('Select or enter at least one event name.');
  }
  if ((spec.type === 'item' || spec.type === 'region' || spec.type === 'mobile') && spec.hooks.length === 0) {
    warnings.push('No hook selected; a useful default hook will be generated.');
  }
  return { ok: errors.length === 0, errors, warnings, spec, type };
}

function header(spec) {
  const description = (spec.description || spec.label).replace(/[\r\n\u2028\u2029]+/g, ' ');
  return `// Generated by NodeUO Script Studio. Safe to edit by hand.\n`
    + `// ${escapeScriptText(description)}\n\n`;
}

function generateItem(spec) {
  const hooks = spec.hooks.length ? spec.hooks : ['onUse'];
  const methods = hooks.map((hook) => {
    if (hook === 'onDrop') return `  onDrop(world, item, dropped, mobile) {\n${indentBody(`${messageLine('mobile', spec.message)}\n// Pass through to regular container handling until an action owns the drop.\nvoid world; void item; void dropped;\nreturn false;`)}\n  }`;
    if (hook === 'onTick') return `  hasTick: true,\n  onTick(world, item, dt) {\n${indentBody(`// Keep this callback cheap; it runs only because hasTick is true.\nitem._scriptTicks = (item._scriptTicks ?? 0) + 1;\nvoid world; void dt;`)}\n  }`;
    const args = hook === 'onDestroy' || hook === 'onCreate' ? 'world, item' : 'world, item, mobile';
    const target = 'mobile';
    const returnLine = hook === 'onUse' ? '\nreturn true;' : '';
    return `  ${hook}(${args}) {\n${indentBody(`${args.includes('mobile') ? messageLine(target, spec.message) : 'void item;'}\nvoid world;${returnLine}`)}\n  }`;
  });
  return `${header(spec)}export default function register(api) {\n  const behavior = {\n    name: ${q(spec.id)},\n${methods.join(',\n')}\n  };\n  for (const hook of ${escapeScriptText(JSON.stringify(hooks))}) {\n    if (typeof behavior[hook] === 'function') behavior[hook] = api.lifecycle.guard('item:${spec.id}:' + hook, behavior[hook]);\n  }\n  if (api.itemScripts.get?.(behavior.name)) throw Error('Item behavior already registered: ' + behavior.name);\n  api.itemScripts.register(behavior);\n  return () => api.itemScripts.unregister(${q(spec.id)});\n}\n`;
}

function generateCommand(spec) {
  return `${header(spec)}export default function register(api) {\n  const registered = api.lifecycle.command({\n    name: ${q(spec.id)},\n    help: ${q(spec.description || `[${spec.id}]`)},\n    access: ${q(spec.access)},\n    aliases: ${escapeScriptText(JSON.stringify(spec.aliases))},\n    run(ctx, args) {\n${indentBody(`${messageLine('ctx.sender', spec.message)}\n// Arguments are already tokenized and access was checked by the registry.\nvoid args;`, 6)}\n    },\n  });\n  if (registered === null) throw Error('Command registration rejected: ${spec.id}');\n}\n`;
}

function generateAi(spec) {
  return `${header(spec)}export default function register(api) {\n  api.ai.registerBehavior({\n    name: ${q(spec.id)},\n    initState: () => ({ nextThinkAt: 0, targetSerial: 0 }),\n    tick(ctx, mobile, state) {\n      if (ctx.now < state.nextThinkAt) return;\n      state.nextThinkAt = ctx.now + 2000;\n      const nearby = api.ai.nearestOnline?.(mobile, 8);\n      state.targetSerial = nearby?.target?.serial ?? 0;\n      if (nearby?.target) ctx.broadcastSpeech(mobile, ${q(spec.message || 'I see you.')});\n    },\n  });\n  // Preserve live bindings during an atomic hot reload. They pause while the\n  // behavior is absent and resume with their existing state after replacement.\n  return () => api.ai.unregisterBehavior(${q(spec.id)}, { detach: false });\n}\n`;
}

function generateRegion(spec) {
  const hooks = spec.hooks.length ? spec.hooks : ['onEnter'];
  const registrations = [];
  if (hooks.includes('onEnter')) registrations.push(`api.systems.regionOnEnter.onEnterRegion(${q(spec.region)}, (mobile, transition) => {\n    ${messageLine('mobile', spec.message || `You enter ${spec.region}.`)}\n    void transition;\n  })`);
  if (hooks.includes('onLeave')) registrations.push(`api.systems.regionOnEnter.onLeaveRegion(${q(spec.region)}, (mobile, transition) => {\n    ${messageLine('mobile', spec.message || `You leave ${spec.region}.`)}\n    void transition;\n  })`);
  return `${header(spec)}export default function register(api) {\n  const dispose = [\n    ${registrations.join(',\n    ')},\n  ];\n  for (const off of dispose) api.lifecycle.onDispose(off, 'region-hook');\n}\n`;
}

function generateEvents(spec, mobile = false) {
  const names = mobile ? (spec.hooks.length ? spec.hooks : ['mobile:doubleclick']) : spec.eventNames;
  const blocks = names.map((name) => {
    const filter = mobile ? `\n    const mobile = payload?.mobile ?? payload?.target ?? payload?.victim ?? payload?.attacker;\n    if (!mobile || mobile.kind !== ${q(spec.mobileKind)}) return;` : '';
    const target = mobile ? '(mobile.client ? mobile : payload?.player)' : '(payload?.mobile ?? payload?.player ?? payload?.speaker ?? payload?.attacker)';
    return `  api.lifecycle.event(${q(name)}, (payload) => {${filter}\n    const recipient = ${target};\n    if (recipient?.client) ${messageLine('recipient',spec.message)}\n    else api.log?.(${q('['+name+'] '+(spec.message||spec.label))});\n  });`;
  });
  return `${header(spec)}export default function register(api) {\n${blocks.join('\n')}\n}\n`;
}

function generateService(spec) {
  return `${header(spec)}export default function register(api) {\n  let runs = 0;\n  api.lifecycle.setInterval(() => {\n    runs++;\n    // Replace this bounded operation with the service logic. The runtime\n    // profiles it and opens a circuit breaker after repeated errors/slowness.\n    api.log?.(${q(`[${spec.id}] service pulse`)} + ' #' + runs);\n  }, ${Math.trunc(spec.intervalMs)});\n}\n`;
}

export function generateScript(input) {
  const validation = validateSpec(input);
  if (!validation.ok) return { ...validation, source: '' };
  const { spec, type } = validation;
  let source = '';
  if (spec.type === 'item') source = generateItem(spec);
  else if (spec.type === 'command') source = generateCommand(spec);
  else if (spec.type === 'ai') source = generateAi(spec);
  else if (spec.type === 'region') source = generateRegion(spec);
  else if (spec.type === 'mobile') source = generateEvents(spec, true);
  else if (spec.type === 'event') source = generateEvents(spec);
  else source = generateService(spec);
  const rel = `${type.path}/${spec.id}.js`;
  return { ...validation, source, path: rel, bytes: Buffer.byteLength(source),
    graph: { trigger: spec.hooks.length ? spec.hooks : spec.eventNames,
      filter: spec.mobileKind || spec.region || null, registration: spec.type,
      lifecycle: 'owned; disposed automatically on hot reload' } };
}

function rotateBackups(file, keep = 5) {
  if (!fs.existsSync(file)) return null;
  const backup = `${file}.bak.${new Date().toISOString().replace(/[:.]/g, '-')}`;
  fs.copyFileSync(file, backup);
  const backups = savedVersions(file);
  for (const old of backups.slice(keep)) fs.unlinkSync(path.join(path.dirname(file), old));
  return path.basename(backup);
}

function savedVersions(file) {
  const prefix = path.basename(file) + '.bak.';
  return fs.readdirSync(path.dirname(file),{withFileTypes:true})
    .filter(f=>f.isFile() && f.name.startsWith(prefix)
      && /^\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z$/.test(f.name.slice(prefix.length)))
    .map(f=>f.name).sort().reverse();
}

function atomicWrite(file, source) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temporary = `${file}.tmp-${process.pid}-${Date.now()}`;
  fs.writeFileSync(temporary, source, 'utf8');
  try { fs.renameSync(temporary, file); }
  catch (error) { try { fs.unlinkSync(temporary); } catch { /* best effort */ } throw error; }
}

export function registerScriptStudioRoutes(routes, { scriptsDir, scriptRuntime, sharedCtx }) {
  const sources=new Map();
  const liveEntry=abs=>scriptRuntime?.loaded?.find(entry=>path.resolve(entry.file)===abs);
  const withLive=(row,live)=>({...row, loaded:!!live, resources:live?.lifecycle?.stats?.()??null});
  const route=(method,suffix,run)=>routes.push({method,path:'/api/script-studio/'+suffix,run});
  let cache, pending, revision=0;
  const invalidate=rel=>{cache=null; sources.delete(rel); revision++;};
  function pathFor(rel) {
    if (!rel || rel.length>300 || !/\.(?:js|mjs)$/i.test(rel)
      || rel.includes('.nodeuo-hot-') || rel.split(/[\\/]/).some(s=>!s || s.startsWith('.') || s==='node_modules')) return null;
    return safeJoin(scriptsDir,rel);
  }
  async function index() {
    const start=revision;
    const runtime=new Map((scriptRuntime?.loaded??[]).map(entry=>[path.resolve(entry.file),entry]));
    const rows=[], knownEvents=new Set(WORLD_EVENTS), seen=new Set(), failures=[];
    const files=flattenScriptTree(walkScriptTree(scriptsDir));
    let yieldAt=performance.now()+7;
    for (const file of files) {
      if (!/\.(?:js|mjs)$/i.test(file.path) || file.name.includes('.nodeuo-hot-')) continue;
      if (performance.now()>yieldAt) {
        await new Promise(resolve=>setImmediate(resolve));
        yieldAt=performance.now()+7;
      }
      const abs=pathFor(file.path);
      if (!abs || file.size>MAX_SOURCE_BYTES) { failures.push(file.path); continue; }
      try {
        const stat=fs.statSync(abs);
        let saved=sources.get(file.path);
        if (!saved || saved.stamp!==stat.mtimeMs || saved.size!==stat.size) {
          const source=fs.readFileSync(abs,'utf8');
          const row=analyzeScript(file.path,source,false);
          const flow=readFlow(source);
          if(flow) {
            row.type='flow'; row.events=flow.trigger==='login'?['player:login']:[];
            if (flow.trigger==='command') row.commands=[flow.id];
            if (flow.trigger==='item') row.itemScripts=[flow.id];
          }
          saved={stamp:stat.mtimeMs,size:stat.size,row,source};
          sources.set(file.path,saved);
        }
        seen.add(file.path);
        const row=withLive(saved.row,runtime.get(abs));
        rows.push(row);
        for (const name of row.events) knownEvents.add(name);
      } catch { failures.push(file.path); }
    }
    for (const name of sources.keys()) if (!seen.has(name)) sources.delete(name);
    let spells={};
    try { spells=readContentJSON(safeJoin(scriptsDir,'data/config/spells.json')); }
    catch { /* Smaller shards may not use a spell catalogue. */ }
    const byPath=linkScripts(rows,spells);
    const value={scripts:rows,knownEvents:[...knownEvents].sort(),types:SCRIPT_STUDIO_TYPES,itemHooks:ITEM_HOOKS,failures,
      live:{
        commands:[...(sharedCtx?.commands?.commands?.values?.()??[])].filter(item=>!item.aliasOf)
          .map(({name,access,help})=>({name,access,help})).sort((a,b)=>a.name.localeCompare(b.name)),
        ai:[...(sharedCtx?.ai?.behaviors?.keys?.()??[])].sort(),
        itemScripts:(sharedCtx?.systems?.itemScripts?.all?.()??[]).map(entry=>entry.name).sort(),
        regions:(sharedCtx?.regions?.list?.()??[]).map(entry=>entry.name).filter(Boolean).sort(),
      },links:[
        {label:'Items',href:'/studio?domain=items'}, {label:'NPCs',href:'/studio?domain=mobiles'},
        {label:'World',href:'/studio?domain=world'}, {label:'Operations',href:'/#operations'},
      ]};
    const result={byPath,value,expiresAt:Date.now()+5000};
    if(start===revision) cache=result;
    return result;
  }
  async function inventory(refresh=false) {
    if (!refresh && cache?.expiresAt>Date.now()) return cache;
    if (!pending) pending=index().finally(()=>{pending=null;});
    const result=await pending;
    return cache===result ? result : inventory();
  }
  function analyze(rel,source,{needsEntry=false,original=null}={}) {
    const inspection=analyzeScript(rel,source);
    const {diagnostics}=inspection;
    if (!diagnostics.some(d=>d.severity==='error')) {
      if (needsEntry && inspection.role!=='entry') diagnostics.push({severity:'error',line:1,column:1,
        code:'missing-registration',message:'An active script needs a default registration function.'});
      if (original?.hasDefault && !inspection.hasDefault && !needsEntry) diagnostics.push({severity:'error',line:1,column:1,
        code:'missing-export',message:'The previous module exported a default value. Keep its public export.'});
      for (const {specifier,target,line,column} of inspection.imports) {
        if (target && path.resolve(scriptsDir,target) === SHARED_HOUSEDATA && fs.existsSync(SHARED_HOUSEDATA)) continue;
        if (!target || (!target.startsWith('../') && safeJoin(scriptsDir,target) && fs.existsSync(path.resolve(scriptsDir,target)))) continue;
        diagnostics.push({severity:'error',code:'missing-import',line,column,message:'Missing local import '+specifier});
      }
    }
    const impact=sharedCtx?.contentDependencies?.impact?.('script:'+rel,4)??null;
    const flow=readFlow(source);
    if(flow) inspection.type='flow';
    return {ok:!diagnostics.some(r=>r.severity==='error'),diagnostics,imports:inspection.imports.map(r=>r.specifier),
      impact,inspection,flow,hash:sourceHash(source),bytes:inspection.bytes};
  }
  async function validate(body) {
    const rel=String(body?.path||'authored/preview.js').replaceAll('\\','/');
    const abs=pathFor(rel), source=body?.source;
    if (!abs || typeof source!=='string') return {ok:false,error:'Valid file path and source required.'};
    if (Buffer.byteLength(source)>MAX_SOURCE_BYTES) return {ok:false,error:'Script exceeds the 1 MiB editor limit.'};
    const original=fs.existsSync(abs)?analyzeScript(rel,fs.readFileSync(abs,'utf8'),false):null;
    const needsEntry=!!liveEntry(abs) || original?.role==='entry' || (!original&&!isNestedScript(rel)&&!body.helper);
    const result=analyze(rel,source,{needsEntry,original});
    if (result.ok) {
      try { result.syntax=await checkModuleSyntax(source); }
      catch (error) {
        result.ok=false;
        result.diagnostics.push({severity:'error',code:'module-validation',message:error.message,line:1,column:1});
      }
    }
    return result;
  }

  route('GET','catalog',async({query}={})=>(await inventory(query?.get('refresh')==='1')).value);
  route('GET','reference',()=>scriptingReference());
  route('GET','search',async({query})=>{
    const term=String(query.get('q')??'').trim().toLowerCase().slice(0,128);
    const results=[];
    if (term.length<2) return {results};
    const {byPath}=await inventory();
    const filter=query.get('filter');
    for (const [file,{source}] of sources) {
      const row=byPath.get(file);
      if(!row || (filter && !(filter==='@live'?row.loaded:filter==='@helper'?row.role==='helper':row.type===filter))) continue;
      if(!source.toLowerCase().includes(term)) continue;
      let line=0;
      for(const row of source.split('\n')) {
        line++;
        const offset=row.toLowerCase().indexOf(term);
        if(offset<0) continue;
        if(results.length>=150) return {results,truncated:true};
        results.push({file,line,text:row.slice(Math.max(0,offset-45),offset+100).trim()});
      }
    }
    return {results,truncated:false};
  });
  route('POST','preview',({body})=>body?.type==='flow'?generateFlow(body.flow):generateScript(body));
  route('POST','validate',({body})=>validate(body));
  route('GET','file',({query})=>{
    const rel=query.get('path')??'', abs=pathFor(rel);
    if(!abs) return {error:'Invalid script path.'};
    try {
      const stat=fs.statSync(abs);
      if (stat.size>MAX_SOURCE_BYTES) return {error:'Script exceeds the 1 MiB editor limit.'};
      const source=fs.readFileSync(abs,'utf8');
      const info=analyze(rel,source);
      return {ok:true,path:rel,source,mtime:Math.trunc(stat.mtimeMs),hash:info.hash,flow:info.flow,
        inspection:withLive(info.inspection,liveEntry(abs))};
    } catch(error) {return {error:error.message};}
  });
  route('GET','history',({query})=>{
    const rel=query.get('path')??'', abs=pathFor(rel);
    if(!abs || !fs.existsSync(abs)) return {error:'Unknown script.'};
    const versions=savedVersions(abs).slice(0,5);
    const version=query.get('version');
    if (!version) return {ok:true,versions};
    if (!versions.includes(version)) return {error:'Unknown saved version.'};
    const source=fs.readFileSync(path.join(path.dirname(abs),version),'utf8');
    return {ok:true,source};
  });

  // One writer per runtime. A second tab can queue during syntax checking,
  // but must prove that the *same* revision is still current before rename.
  let mutations=Promise.resolve();
  function write(method,name,run) {
    route(method,name,ctx=>{
      const job=mutations.then(()=>run(ctx));
      mutations=job.catch(()=>{});
      return job;
    });
  }
  async function publish(body) {
    const rel=String(body?.path??'').replaceAll('\\','/');
    const abs=pathFor(rel), source=body?.source;
    if(!abs) return {error:'Invalid script path.'};
    const before=fs.existsSync(abs)?fs.statSync(abs):null;
    const previous=before?fs.readFileSync(abs,'utf8'):null;
    const expected=Number(body.expectedMtime);
    if ((before && body.createOnly) || (!before && body.expectedHash)
      || (before && body.expectedMtime!=null && Number.isFinite(expected) && Math.trunc(before.mtimeMs)!==Math.trunc(expected))
      || (before && body.expectedHash && sourceHash(previous)!==body.expectedHash)) {
      return {error:'Script changed since it was opened. Compare the current file before saving.',conflict:true};
    }
    const analysis=await validate(body);
    if (!analysis.ok) return {...analysis,error:analysis.error||'Source validation failed.',phase:'validate'};
    const row=(await inventory()).byPath.get(rel);
    if (pathFor(rel)!==abs || previous!==(fs.existsSync(abs)?fs.readFileSync(abs,'utf8'):null)) {
      return {error:'Script changed while validating.',conflict:true};
    }
    const backup=before?rotateBackups(abs):null;
    atomicWrite(abs,source);
    invalidate(rel);
    scriptRuntime?.invalidateManifest?.();
    let activation=null;
    try {
      if(body.activate!==false && scriptRuntime) {
        const entry=analysis.inspection.role==='entry';
        if ((!entry || (liveEntry(abs) && row?.dependents.length)) && scriptRuntime.reloadAffected && rel.endsWith('.js')) {
          activation=await scriptRuntime.reloadAffected(rel);
        } else if(entry && scriptRuntime.reloadOne) activation=await scriptRuntime.reloadOne(rel);
        else activation={ok:true,skipped:true,reason:'Saved on disk. No active module loader.'};
        if(activation?.ok===false) throw Error(activation.error||'The runtime rejected this module.');
      }
    } catch(error) {
      const changed=!fs.existsSync(abs) || fs.readFileSync(abs,'utf8')!==source;
      if(!changed) {
        if(previous==null) fs.unlinkSync(abs);
        else atomicWrite(abs,previous);
      }
      scriptRuntime?.invalidateManifest?.();
      invalidate(rel);
      return {ok:false,error:'Activation failed. '+error.message,phase:activation?.phase??'activate',
        rolledBack:!changed,conflict:changed,activation};
    }
    return {ok:true,path:rel,backup,mtime:Math.trunc(fs.statSync(abs).mtimeMs),hash:analysis.hash,
      diagnostics:analysis.diagnostics,activation,flow:analysis.flow,inspection:withLive(analysis.inspection,liveEntry(abs))};
  }
  write('PUT','file',({body})=>publish(body));
  const archiveRoot=path.join(scriptsDir,'.script-studio-archive');
  write('DELETE','file',async({query})=>{
    const rel=query.get('path')??'', abs=pathFor(rel);
    if (!abs||!fs.existsSync(abs)) return {error:'Unknown script.'};
    const refs=(await inventory(true)).byPath.get(rel)?.dependents??[];
    if (refs.length) return {error:'Referenced by '+refs.slice(0,5).join(', ')+'. Remove those bindings first.',dependents:refs};
    if (query.get('hash') && sourceHash(fs.readFileSync(abs,'utf8'))!==query.get('hash')) return {error:'File changed on disk.',conflict:true};
    const stamp=Date.now();
    const archived=path.join(archiveRoot,rel.replace(/[\\/]/g,'__')+'.'+stamp+'.archived');
    if (!safeJoin(scriptsDir,path.relative(scriptsDir,archived))) return {error:'Invalid archive directory.'};
    fs.mkdirSync(archiveRoot,{recursive:true});
    const active=!!liveEntry(abs);
    fs.renameSync(abs,archived);
    try {
      scriptRuntime?.invalidateManifest?.();
      if(active && scriptRuntime?.load) await scriptRuntime.load({reason:'script-studio-archive:'+rel,emitEvent:true});
      invalidate(rel);
      return {ok:true,path:rel,archived:path.relative(scriptsDir,archived).replaceAll('\\','/'),recoverable:true};
    } catch(error) {
      if(!fs.existsSync(abs)) fs.renameSync(archived,abs);
      scriptRuntime?.invalidateManifest?.();
      invalidate(rel);
      return {error:error.message,rolledBack:true};
    }
  });
  route('GET','archives',()=>{
    if(!fs.existsSync(archiveRoot)||!safeJoin(scriptsDir,'.script-studio-archive')) return {ok:true,archives:[]};
    const archives=fs.readdirSync(archiveRoot,{withFileTypes:true}).filter(f=>f.isFile()&&f.name.endsWith('.archived')).map(f=>{
      const name=f.name,stat=fs.statSync(path.join(archiveRoot,name));
      const match=name.match(/^(.*)\.(\d+)\.archived$/u);
      return {name,originalPath:match?match[1].replaceAll('__','/'):'',archivedAt:match?Number(match[2]):Math.trunc(stat.mtimeMs),bytes:stat.size};
    }).sort((a,b)=>b.archivedAt-a.archivedAt).slice(0,500);
    return {ok:true,archives};
  });
  write('POST','restore',async({body})=>{
    const name=path.basename(cleanText(body?.archive,500)), rel=cleanText(body?.path,300).replaceAll('\\','/');
    const archived=safeJoin(scriptsDir,'.script-studio-archive/'+name);
    if(!archived||!name.endsWith('.archived')||!fs.existsSync(archived)) return {error:'Invalid archive.'};
    const result=await publish({path:rel,source:fs.readFileSync(archived,'utf8'),createOnly:body.overwrite!==true,helper:true});
    return {...result,archiveRetained:true};
  });
}
