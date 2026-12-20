// Stateless serialization, validation, path, and log helpers shared by admin route groups.

import fs from 'node:fs';
import path from 'node:path';
import { validateGameSystemCatalog } from '../systems/game-systems.js';
import { validateClientGumps } from './client-gump-catalog.js';
import { gumpOverrideCandidate } from './gump-override.js';

// ---- snapshot helpers ----------------------------------------------------

export function snapshotMobile(mob) {
  return {
    serial: '0x' + (mob.serial >>> 0).toString(16),
    definitionId: mob.definitionId ?? mob.kind ?? null,
    name: mob.name,
    bodyId: mob.bodyId ?? mob.body,
    body: mob.body,
    hue: mob.hue,
    x: mob.x, y: mob.y, z: mob.z, map: mob.map,
    direction: mob.direction,
    notoriety: mob.notoriety,
    hp: mob.hp, hpMax: mob.hpMax,
    mana: mob.mana, manaMax: mob.manaMax,
    stam: mob.stam, stamMax: mob.stamMax,
    str: mob.str, dex: mob.dex, int: mob.int,
    gold: mob.gold,
    sex: mob.sex,
    isPlayer: !!mob.isPlayer,
    online: !!mob.client,
    accountName: mob.accountName,
    client: mob.client ? {
      id: mob.client.id ?? null,
      version: mob.client.clientVersionString ?? null,
      transport: mob.client.nodeUOTransportVersion
        || (mob.client.transportKind === 'tcp' ? 'uo.tcp' : 'uo.websocket'),
      features: mob.client.nodeUOFeatures?.size ? Object.fromEntries(mob.client.nodeUOFeatures) : {},
      pendingBytes: Number(mob.client.ws?.bufferedAmount ?? mob.client.socket?.writableLength ?? 0) || 0,
    } : null,
    // Civic-NPC tag exposed for the admin "Vendors" filter — without
    // it the UI couldn't tell a banker from a wild orc and the
    // operator's "where are my shopkeepers" lookup blended into the
    // monster list.
    vendorKind: mob.vendorKind ?? null,
    kind: mob.kind ?? null,
  };
}

export function snapshotItem(it) {
  return {
    serial: '0x' + (it.serial >>> 0).toString(16),
    definitionId: it.definitionId ?? null,
    artId: it.artId ?? it.itemId,
    itemId: it.itemId, hue: it.hue, amount: it.amount,
    paperdollGumpId: it.paperdollGumpId ?? 0,
    paperdollMaleGumpId: it.paperdollMaleGumpId ?? 0,
    paperdollFemaleGumpId: it.paperdollFemaleGumpId ?? 0,
    x: it.x, y: it.y, z: it.z, map: it.map,
    parent: it.parent ? '0x' + (it.parent >>> 0).toString(16) : null,
    layer: it.layer,
    name: it.name,
    movable: it.movable,
    gumpId: it.gumpId,
  };
}

export function flattenScriptTree(nodes, out = []) {
  for (const node of nodes ?? []) {
    if (node?.type === 'file') out.push({ name: node.name, path: node.path, size: node.size ?? 0 });
    else if (node?.type === 'dir') flattenScriptTree(node.children, out);
  }
  return out;
}

const STUDIO_GUMP_CONTROL_TYPES = new Set([
  'panel', 'label', 'button', 'textentry', 'checkbox', 'radio', 'image', 'tilepic', 'html', 'page', 'alpha',
]);

function studioDraftRecords(data) {
  if (Array.isArray(data)) return data;
  if (!data || typeof data !== 'object') return [];
  const records = [];
  for (const value of Object.values(data)) {
    if (Array.isArray(value)) records.push(...value);
    else records.push(value);
  }
  return records;
}

// Both Studio and the JSON editors can publish these two catalogues.
// Resolve relative aliases before picking the server-specific rules.
export function validateServerGumpFile(file, data) {
  if (typeof file !== 'string') return null;
  const source = path.posix.normalize(file.replaceAll('\\', '/')).toLowerCase();
  if (source !== 'config/gumps.json' && source !== 'config/server-gump-catalog.json') return null;
  return validateStudioDraft('gumps', data, { serverGumpFile: source });
}

function validateServerLayout(record, id, errors, warnings) {
  const isNumeric = value => Number.isFinite(Number(value));
  const width = Number(record.width), height = Number(record.height);
  if (!isNumeric(width) || width < 40 || width > 1600) errors.push(`${id}: width must be between 40 and 1600.`);
  if (!isNumeric(height) || height < 40 || height > 1200) errors.push(`${id}: height must be between 40 and 1200.`);
  if (!Array.isArray(record.controls)) errors.push(`${id}: controls must be an array.`);
  else {
    if (record.controls.length > 512) errors.push(`${id}: at most 512 controls are allowed.`);
    const buttonIds = new Set();
    const entryIds = new Set();
    record.controls.forEach((control, controlIndex) => {
      const label = `${id} control ${controlIndex + 1}`;
      if (!control || typeof control !== 'object') { errors.push(`${label}: expected an object.`); return; }
      if (!STUDIO_GUMP_CONTROL_TYPES.has(control.type)) errors.push(`${label}: unsupported type '${control.type}'.`);
      for (const key of ['x', 'y']) if (!isNumeric(control[key] ?? 0)) errors.push(`${label}: ${key} must be numeric.`);
      const x = Number(control.x ?? 0), y = Number(control.y ?? 0);
      const w = Number(control.width ?? control.w ?? (control.type === 'label' ? 120 : 24));
      const h = Number(control.height ?? control.h ?? (control.type === 'label' ? 20 : 24));
      if (x < 0 || y < 0) warnings.push(`${label}: lies partly above/left of the gump.`);
      if (isNumeric(w) && isNumeric(h) && (x + w > width || y + h > height)) warnings.push(`${label}: overflows the ${width}×${height} canvas.`);
      if (control.type === 'button') {
        if (!isNumeric(control.buttonId)) errors.push(`${label}: buttonId is required.`);
        else if (buttonIds.has(Number(control.buttonId))) warnings.push(`${label}: duplicate buttonId ${control.buttonId}.`);
        else buttonIds.add(Number(control.buttonId));
      }
      if (control.type === 'textentry') {
        if (!isNumeric(control.entryId)) errors.push(`${label}: entryId is required.`);
        else if (entryIds.has(Number(control.entryId))) errors.push(`${label}: duplicate entryId ${control.entryId}.`);
        else entryIds.add(Number(control.entryId));
      }
    });
  }
}

export function validateStudioDraft(domain, data, catalogs = {}) {
  const errors = [];
  const warnings = [];
  if (catalogs.serverGumpFile && !Array.isArray(data)) {
    return { ok: false, errors: ['Server gump definitions must be an array.'], warnings, records: 0, domain };
  }
  const records = studioDraftRecords(data);
  if (domain === 'gumps' && !catalogs.serverGumpFile && records.length && records.every(record => record?.scope === 'client')) {
    return validateClientGumps(records);
  }
  if (domain === 'game-systems') {
    const validation = validateGameSystemCatalog(records);
    const compatibilityWarnings = validation.definitions
      .filter((record) => record.clientMode === 'enhanced')
      .map((record) => `${record.id}: Classic UO clients will see the explicit NodeUO-required fallback gump.`);
    return { ok: validation.ok, errors: validation.errors,
      warnings: [...validation.warnings, ...compatibilityWarnings], records: records.length, domain };
  }
  const identities = new Map();
  const finite = (value) => Number.isFinite(Number(value));
  const duplicate = (identity, index) => {
    if (identity == null || identity === '') return;
    const key = String(identity);
    if (identities.has(key)) errors.push(`Record ${index + 1}: duplicate identity '${key}' (also record ${identities.get(key) + 1}).`);
    else identities.set(key, index);
  };

  records.forEach((record, index) => {
    if (!record || typeof record !== 'object' || Array.isArray(record)) {
      errors.push(`Record ${index + 1}: expected an object.`);
      return;
    }
    if ((record._comment || record._schema) && !(domain === 'gumps' && Object.hasOwn(record, 'override'))) return;
    if (domain === 'gumps') {
      const id = record.definitionId ?? record.id;
      duplicate(id, index);
      if (!String(id ?? '').trim()) errors.push(`Gump ${index + 1}: definitionId is required.`);
      if (record.scope === 'client') {
        if (catalogs.serverGumpFile) errors.push(`Gump ${index + 1}: client scope is not allowed in a server catalogue.`);
        else errors.push(...validateClientGumps([record]).errors);
        return;
      }
      const label = id ?? `Gump ${index + 1}`;
      validateServerLayout(record, label, errors, warnings);
      const candidate = gumpOverrideCandidate(record, 'server', label, errors);
      if (candidate) {
        validateServerLayout(candidate, label + '.override.changes', errors, warnings);
        const linked = record.mode === 'source-linked' || catalogs.serverGumpFile === 'config/server-gump-catalog.json';
        if (linked && record.override.enabled === true && !candidate.controls?.length) {
          errors.push(label + '.override requires at least one control when enabled for a source-linked gump.');
        }
      }
    } else if (domain === 'items') {
      const id = record.definitionId;
      duplicate(id, index);
      if (!String(id ?? '').trim()) errors.push(`Item ${index + 1}: definitionId is required.`);
      const artId = record.artId;
      if (!Number.isInteger(Number(artId)) || Number(artId) <= 0 || Number(artId) > 0xffff) errors.push(`${id ?? `Item ${index + 1}`}: artId must be a UO graphic in range 1..65535.`);
      if (record.hue != null && (!Number.isInteger(Number(record.hue)) || Number(record.hue) < 0 || Number(record.hue) > 0xffff)) errors.push(`${id}: hue must be in range 0..65535.`);
      if (Object.hasOwn(record, 'itemId')) errors.push(`${id}: canonical item definitions use artId, not itemId.`);
      if (!Object.hasOwn(record, 'script')) errors.push(`${id}: script must be declared explicitly (string or null).`);
      for (const field of ['paperdollGumpId', 'paperdollMaleGumpId', 'paperdollFemaleGumpId']) {
        if (record[field] != null && (!Number.isInteger(Number(record[field])) || Number(record[field]) < 0 || Number(record[field]) > 0xffff)) {
          errors.push(`${id}: ${field} must be a UO gump id in range 0..65535.`);
        }
      }
      if (record.equipLayer != null && (!Number.isInteger(Number(record.equipLayer)) || Number(record.equipLayer) < 0 || Number(record.equipLayer) > 29)) {
        errors.push(`${id}: equipLayer must be in range 0..29.`);
      }
      if (record.script && !catalogs.itemScripts?.has?.(String(record.script))) warnings.push(`${id}: item script '${record.script}' is not registered in the live runtime.`);
    } else if (domain === 'mobiles') {
      const id = record.definitionId;
      duplicate(id, index);
      if (!String(id ?? '').trim()) errors.push(`Mobile ${index + 1}: definitionId is required.`);
      if (!Number.isInteger(Number(record.bodyId)) || Number(record.bodyId) <= 0 || Number(record.bodyId) > 0xffff) errors.push(`${id ?? `Mobile ${index + 1}`}: bodyId must be a UO body in range 1..65535.`);
      if (record.hue != null && (!Number.isInteger(Number(record.hue)) || Number(record.hue) < 0 || Number(record.hue) > 0xffff)) errors.push(`${id}: hue must be in range 0..65535.`);
      if (Object.hasOwn(record, 'kind')) errors.push(`${id}: canonical mobile definitions use definitionId, not kind.`);
      if (Object.hasOwn(record, 'body')) errors.push(`${id}: canonical mobile definitions use bodyId, not body.`);
      if (record.ai && !catalogs.aiNames?.has?.(String(record.ai))) warnings.push(`${id}: AI behavior '${record.ai}' is not registered in the live runtime.`);
      if (finite(record.dmgMin) && finite(record.dmgMax) && Number(record.dmgMin) > Number(record.dmgMax)) errors.push(`${id}: dmgMin cannot exceed dmgMax.`);
      if (finite(record.hp) && Number(record.hp) < 0) errors.push(`${id}: hp cannot be negative.`);
    } else {
      // Types and kinds are categories, often shared by thousands of
      // placements (for example Static). Only IDs identify a record.
      duplicate(record.definitionId ?? record.tagId ?? record.id, index);
    }
    for (const [key, value] of Object.entries(record)) {
      if (typeof value === 'number' && !Number.isFinite(value)) errors.push(`Record ${index + 1}.${key}: value is not finite.`);
    }
  });
  return { ok: errors.length === 0, errors, warnings, records: records.length, domain };
}

export function parseSerial(s) {
  if (!s) return 0;
  if (typeof s === 'string' && (s.startsWith('0x') || s.startsWith('0X'))) return parseInt(s, 16) >>> 0;
  return Number(s) >>> 0;
}

export function safeJoin(root, rel) {
  if (typeof rel !== 'string' || !rel || /[\0:]/.test(rel)) return null;
  const portable = rel.replace(/\\/g, '/');
  if (portable.startsWith('/') || portable.split('/').some((part) => part === '..')) return null;
  const base = path.resolve(root);
  const abs = path.resolve(base, portable);
  const inside = (parent, child) => child === parent || child.startsWith(parent + path.sep);
  if (!inside(base, abs)) return null;
  // Lexical checks alone allow an editor to follow a symlink/junction out of
  // its root. Check the nearest existing ancestor as new files may not exist.
  try {
    const realRoot = fs.realpathSync(base);
    let ancestor = abs;
    while (true) {
      try { fs.lstatSync(ancestor); break; }
      catch (error) {
        if (error.code !== 'ENOENT') return null;
        const parent = path.dirname(ancestor);
        if (parent === ancestor) return null;
        ancestor = parent;
      }
    }
    if (!inside(realRoot, fs.realpathSync(ancestor))) return null;
  } catch { return null; }
  return abs;
}

export function walkScriptTree(dir, base = '') {
  const out = [];
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); }
  catch { return []; }
  for (const e of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    if (e.name.startsWith('.') || e.name === 'node_modules') continue;
    const rel = base ? `${base}/${e.name}` : e.name;
    if (e.isDirectory()) {
      out.push({ type: 'dir', name: e.name, path: rel, children: walkScriptTree(path.join(dir, e.name), rel) });
    } else if (e.isFile()) {
      let size = 0;
      try { size = fs.statSync(path.join(dir, e.name)).size; } catch { /* ignore */ }
      out.push({ type: 'file', name: e.name, path: rel, size });
    }
  }
  return out;
}

// Tiny ring buffer hooked from main.js via `attachLogHook(line)`.
const LOG_RING = [];
const LOG_MAX = 500;
export function pushLogLine(line) {
  LOG_RING.push({ ts: Date.now(), line: String(line).slice(0, 1024) });
  while (LOG_RING.length > LOG_MAX) LOG_RING.shift();
}
export function getLogTail(limit = 200) { return LOG_RING.slice(-Math.max(1, Math.min(LOG_MAX, limit | 0))); }
