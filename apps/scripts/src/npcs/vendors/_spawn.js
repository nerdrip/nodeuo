// Shared clothing and first appearance for NPC commands, shops and spawners.

import { fileURLToPath } from 'node:url';
import { readDefinitionRows } from '../../_definition-layers.js';
import { studioEquipLayer } from '../../_item-types.js';
import { chooseOutfitVariant, hasStudioProfile } from '../../_studio-outfits.js';
import { CLOTHING_PRESETS } from '../../items/behaviors/clothing-presets.js';
import { equipped } from '../../_inventory.js';
import { nearbyClients } from '../../_spatial.js';
import { createMobile } from '../../_mobiles.js';
import { createItem } from '../../_items.js';

/** Heuristic: an article-prefixed name like "a banker" / "an alchemist"
 *  is generic — replace it with a personal name from the pool. Anything
 *  else (caller passed "Lord British" or "Hawkins") wins as-is. */
function looksGeneric(name, kind = '') {
  if (!name) return true;
  const lower = String(name).trim().toLowerCase();
  const role = String(kind).trim().toLowerCase().replace(/[_-]+/g, ' ');
  return lower.startsWith('a ') || lower.startsWith('an ') || lower.startsWith('the ')
    || (!!role && lower === role);
}

function titleForKind(kind) {
  const role = String(kind ?? '').trim().toLowerCase().replace(/[_-]+/g, ' ');
  return role ? `the ${role}` : '';
}

/**
 * Default outfit per kind. Wardrobe presets live in
 * items/behaviors/clothing-presets.js — we reference them by name
 * so a balance pass on the preset table propagates to every NPC.
 */
const KIND_OUTFIT = {
  banker:  'noble',
  trainer: 'mage',
  healer:  'mage',
  vendor:  'noble',
  guard:   'warrior',
  crier:   'peasant',
};

// Named characters use more specific wardrobe labels than [outfit.
const OUTFIT_ALIASES = {
  druid: 'mage', necro: 'mage', robed: 'mage',
  ranger: 'warrior', paladin: 'warrior', guard: 'warrior', samurai: 'warrior',
  ninja: 'bandit', bard: 'noble', guild: 'noble',
};

const HUMAN_OR_ELF = new Set([400, 401, 605, 606]);

// ServUO BaseVendor.InitOutfit uses race-specific art. Gargish cloth kilts
// occupy Gloves, so they can coexist with the leggings on Pants.
function gargishOutfit(body) {
  const female = body === 667 ? 1 : 0;
  return [
    { itemId: 0x0406 - female, layer: 13, hue: 904 },
    { itemId: 0x040A - female, layer: 4, hue: 954 },
    { itemId: 0x0408 - female, layer: 7, hue: 1107 },
  ];
}

// Script hosts without the active item registry still have the authored
// clothes. Read once, and only when a template cannot be resolved live.
let fallbackClothing;
function fallbackDefinition(name) {
  if (!fallbackClothing) {
    const dir = fileURLToPath(new URL('../../data/config', import.meta.url));
    const rows = readDefinitionRows(dir, 'items');
    fallbackClothing = new Map(rows.filter(row => row.clothing).map(row => [row.definitionId, row]));
  }
  return fallbackClothing.get(name);
}

// Shop packs, hair, hats, weapons and cloaks are not clothing coverage.
// In particular older armorers had trousers and a cloak, but no shirt.
export function hasNpcClothing(api, mob) {
  let torso = false;
  let legs = false;
  const body = mob.bodyId ?? mob.body;
  const gargoyle = body === 666 || body === 667;
  for (const { layer, itemId } of equipped(api, mob)) {
    if (layer === 22 && itemId !== 0x153B) return true;
    // Older vendors in Ter Mur were given a human shirt on layer 5.
    if (layer === 13 || (!gargoyle && (layer === 5 || (layer === 17 && itemId !== 0x1541)))) torso = true;
    if (layer === 4 || layer === 23 || layer === 24 || itemId === 0x407 || itemId === 0x408) legs = true;
    if (torso && legs) return true;
  }
  return false;
}

/** Fill vacant layers only. Both creation and save repair use this path.
 * The caller sends one mobileIncoming after all layers have been created. */
export function applyNpcOutfit(api, mob, requestedPreset, { cosmetic = false, authored = false, restoring = false } = {}) {
  if (!mob || mob.isPlayer || mob._outfitChosen) return;
  // Loading an old save is not a spawn. In particular a newly added pool
  // must never be sampled to fill holes in another, already worn outfit.
  if (restoring && requestedPreset?.variants) return;
  if (requestedPreset === 'none' || requestedPreset === 'naked') {
    if (authored) mob._outfitChosen = true;
    return;
  }
  const body = mob.bodyId ?? mob.body;
  const gargoyle = body === 666 || body === 667;
  if (requestedPreset?.variants && !HUMAN_OR_ELF.has(body) && !gargoyle) return;
  const variant = chooseOutfitVariant(requestedPreset);
  let pieces = variant?.items ?? requestedPreset;
  // Explicit art lists are already tailored to the creature. The human
  // templates used by shopkeepers must not be put on animals or gargoyles.
  const chosen = !!variant || (authored && Array.isArray(pieces));
  const explicit = chosen || (Array.isArray(pieces) && !pieces.some(piece => piece.template));
  if (chosen) mob._outfitChosen = true;
  if (!HUMAN_OR_ELF.has(body) && !explicit) {
    if (!gargoyle) return;
    pieces = gargishOutfit(body);
  } else if (!Array.isArray(pieces)) {
    const key = String(requestedPreset ?? 'peasant').replace(/^elf-/, '');
    const name = OUTFIT_ALIASES[key] ?? key;
    pieces = Object.hasOwn(CLOTHING_PRESETS, name) ? CLOTHING_PRESETS[name] : CLOTHING_PRESETS.peasant;
  }
  const occupied = new Set(Array.from(equipped(api, mob), item => item.layer));
  for (const piece of pieces) {
    try {
      const live = piece.template && (api.templates?.getTemplate?.(piece.template) ?? api.templates?.get?.(piece.template));
      const def = live ?? (piece.template && (api.catalog?.items?.getItem?.(piece.template)
        ?? api.itemTypes?.resolve?.(piece.template) ?? fallbackDefinition(piece.template)));
      if (piece.template && !def) throw new Error('unknown clothing template');
      const layer = (def && studioEquipLayer(def)) || piece.layer;
      if (!Number.isInteger(layer) || layer < 1 || layer > 24 || layer === 21 || occupied.has(layer)) continue;
      const data = {
        parent: mob.serial, layer, movable: false,
        x: mob.x, y: mob.y, z: mob.z, map: mob.map,
        hue: piece.hue ?? def?.defaultHue ?? def?.hue ?? 0,
      };
      // Short-lived actors only need the visual. A blessed, untyped item
      // contributes no armour or scripts and is deleted with the wearer.
      const item = !cosmetic && live && api.templates?.spawn
        ? api.templates.spawn(api.world, piece.template, data)
        : createItem(api, {
          ...data, ...(cosmetic ? { blessed: true } : { definitionId: def?.definitionId, contentDef: def }),
          ...(!cosmetic && def ? { equipLayer: layer } : {}),
          itemId: def?.artId ?? def?.itemId ?? piece.artId ?? piece.itemId,
        });
      if (!item) continue;
      occupied.add(layer);
      if (!cosmetic) api.itemScripts?.dispatch?.(api.world, item, 'onEquip', mob);
    } catch (e) {
      api.log?.(`NPC outfit: ${piece?.template ?? piece?.itemId} failed: ${e.message}`);
    }
  }
}

export function broadcastNpc(api, mob) {
  if (!api.protocol?.mobileIncoming) return;
  const observers = [...nearbyClients(api, mob)];
  if (!observers.length) return;
  const equipment = Array.from(equipped(api, mob), it => ({
    serial: it.serial, itemId: it.itemId, layer: it.layer, hue: it.hue ?? 0,
  }));
  const incoming = api.protocol.mobileIncoming({
    serial: mob.serial, body: mob.body,
    x: mob.x, y: mob.y, z: mob.z,
    direction: mob.direction ?? 0, hue: mob.hue ?? 0,
    flags: mob.flags ?? 0, notoriety: mob.notoriety ?? 1,
    equipment,
  });
  for (const other of observers) other.client.send(incoming);
}

/**
 * @param {import('@uo/server/src/scripts.js').ScriptAPI} api
 * @param {*} sender    the GM/player whose feet we spawn at (used for x/y/z/map)
 * @param {Object} opts
 * @param {string}  opts.name
 * @param {string}  [opts.definitionId]
 * @param {number}  [opts.bodyId]
 * @param {number}  [opts.body]        legacy alias of bodyId
 * @param {number}  [opts.hue]
 * @param {number}  [opts.notoriety]   default 7 (Invulnerable yellow)
 * @param {boolean} [opts.invulnerable]   default true
 * @param {string}  [opts.kind]        for default-outfit lookup
 * @param {string|Array|{variants:Array<{name:string, weight:number, items:Array}>}} [opts.outfit]
 * @param {string[]} [opts.keywords]   speech-listen keywords; sets _listensToSpeech
 * @param {string}  [opts.behavior]    AI behavior name to attach via api.ai.attach
 * @param {string}  [opts.title]       role suffix, e.g. "the banker"
 * @param {Object}  [opts.fields]      extra fields to copy onto the mob (teaches, vendorKind, etc.)
 * @returns {*}                        the freshly-spawned mob
 */
export function spawnNPC(api, sender, opts) {
  const world = api.world;
  // Service shortcuts (e.g. [banker) predate the catalogue. An explicit
  // local definition uses the same factory and speech wiring as [spawnnpc.
  // Keep named quest actors' own appearance and mission fields intact.
  let studioOutfit;
  if (!opts.definitionId && opts.kind) {
    const key = opts.kind === 'crier' ? 'town-crier' : opts.kind;
    const template = api.npcs?.get?.(key);
    if (api.vendors?.spawnAt && hasStudioProfile(api.npcs, template)) {
      const { x, y, z, map } = sender;
      return api.vendors.spawnAt(key, { x, y, z, map });
    }
    if (template?.studioDefinition) studioOutfit = template.outfit;
  } else if (opts.definitionId && opts.outfit == null) {
    const template = api.npcs?.get?.(opts.definitionId);
    if (template?.studioDefinition) studioOutfit = template.outfit;
  }
  // Personal name: if the caller passed a generic article-name
  // ("a banker") or omitted name entirely, pick from the human pool.
  // Named callers (regional NPCs, Lord British, quest-givers) win.
  let displayName = opts.name;
  if (looksGeneric(displayName, opts.kind)) {
    const picked = api.names?.pickForMob?.({ body: opts.bodyId ?? opts.body });
    if (picked) displayName = picked;
  }
  const mob = createMobile(api, world, {
    definitionId: opts.definitionId ?? opts.kind,
    name: displayName,
    bodyId: opts.bodyId ?? opts.body,
    hue: opts.hue ?? 0,
    x: sender.x, y: sender.y, z: sender.z,
    map: sender.map ?? 1,
    notoriety: opts.notoriety ?? 7,
    invulnerable: opts.invulnerable ?? true,
    direction: sender.direction ?? 0,
    hp: opts.hp ?? 100, hpMax: opts.hpMax ?? opts.hp ?? 100,
  });

  // Copy any extra runtime fields (teaches, vendorKind, _profileBody, etc.)
  if (opts.fields) {
    for (const [k, v] of Object.entries(opts.fields)) mob[k] = v;
  }
  // Keep identity and function separate. The personal name is presentation;
  // role fields are authoritative service routing and survive even when many
  // unrelated NPCs happen to share the same body or clothing graphics.
  if (opts.kind) {
    mob.definitionId ??= opts.definitionId ?? opts.kind;
    mob.kind ??= mob.definitionId;
    mob.npcKind ??= opts.kind;
    mob.npcRole ??= opts.kind;
  }
  mob.title ??= opts.title ?? titleForKind(opts.kind);

  // Speech-listen flag + keywords. Without `_listensToSpeech` the speech
  // dispatcher in handlers.js drops chat before the AI sees it (PHASE AY
  // bugfix #15), so AI behaviours never get to react.
  if (opts.keywords && opts.keywords.length) {
    mob._listensToSpeech = true;
    mob._speechKeywords = opts.keywords;
  }

  applyNpcOutfit(api, mob, studioOutfit ?? opts.outfit ?? KIND_OUTFIT[opts.kind], { authored: studioOutfit != null });

  // Attach AI.
  if (opts.behavior && api.ai) {
    try {
      api.ai.attach(mob, opts.behavior);
      mob.aiBehavior = opts.behavior;
    }
    catch (e) { api.log?.(`spawn: attach ${opts.behavior} failed: ${e.message}`); }
  }

  broadcastNpc(api, mob);
  return mob;
}
