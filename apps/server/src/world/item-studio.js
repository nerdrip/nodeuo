// Only server-registered definitions grant effects. Items retain their stable
// definitionId, so a reload also updates items from existing saves.
import { graphicalEffect, healthUpdate, manaUpdate, staminaUpdate } from '@uo/protocol';
import { nearbyClients } from './visibility.js';

const definitions = new Map();
const bonuses = new Map();
const cooldowns = new WeakMap();
const commandWord = /^[a-z][a-z0-9_-]{0,31}$/i;
const hooks = new Set(['onUse', 'onEquip', 'onUnequip', 'onWalkOn', 'onWalkOff', 'onCommand']);

export function setItemStudio(key, settings) {
  if (definitions.delete(key)) {
    for (const [attribute, values] of bonuses) {
      values.delete(key);
      if (!values.size) bonuses.delete(attribute);
    }
  }
  if (!settings || typeof settings !== 'object') return;
  definitions.set(key, { ...settings });
  // Compile the sparse attribute index once. Unaffected skills (including
  // routine AI and regeneration queries) never inspect the equipment.
  function index(attribute, value) {
    if (!Number.isInteger(value) || !value) return;
    let values = bonuses.get(attribute);
    if (!values) bonuses.set(attribute, values = new Map());
    values.set(key, value);
  }
  for (const stat of ['str', 'dex', 'int']) {
    const value = settings.statBonuses?.[stat];
    if (Number.isInteger(value) && Math.abs(value) <= 100) index(stat, value);
  }
  if (Array.isArray(settings.skillBonuses)) {
    for (const entry of settings.skillBonuses.slice(0, 8)) {
      if (!Number.isInteger(entry?.skill) || entry.skill < 1 || entry.skill > 58) continue;
      if (Number.isFinite(entry.value) && Math.abs(entry.value) <= 100) index(entry.skill, entry.value * 10);
    }
  }
}

export function clearItemStudio() {
  definitions.clear();
  bonuses.clear();
}

function definitionKey(item) {
  const key = item?.definitionId ?? item?.template;
  if (typeof key === 'string') return key.toLowerCase();
}

export function studioForItem(item) {
  if (definitions.size) return definitions.get(definitionKey(item));
}

function isWorn(item, mob) {
  return item?.parent === mob.serial && item.layer > 0 && item.layer < 25 && item.layer !== 21;
}

// Use the authoritative reverse index, including before the first login.
// The combat cache may still contain items that were destroyed or moved.
function bonus(mob, attribute) {
  const values = bonuses.get(attribute);
  if (!values) return 0;
  const world = mob?._world;
  const serials = world?._childrenByParent?.get(mob.serial);
  if (!serials) return 0;
  let total = 0;
  for (const serial of serials) {
    const item = world.items.get(serial);
    if (!isWorn(item, mob)) continue;
    total += values.get(definitionKey(item)) ?? 0;
  }
  return total;
}

export function equippedStat(mob, stat, fallback = 0) {
  return Math.max(0, (Number(mob?.[stat] ?? fallback) || 0) + bonus(mob, stat));
}

export function equippedSkill(mob, skillId, base) {
  const tenths = bonus(mob, Number(skillId));
  if (!tenths) return base;
  return Math.max(0, Math.min(120, (base * 10 + tenths) / 10));
}

// A bank box, trade window, cursor item or a different character's pack
// must never count as a carried item. Bound traversal for malformed saves.
function carried(world, item, mob) {
  if (world.items?.get(item.serial) !== item) return false;
  if (isWorn(item, mob)) return true;
  let cur = item;
  for (let depth = 0; depth < 64 && cur; depth++) {
    if (cur.parent === mob.serial) return cur.layer === 21;
    if (cur.parent == null) return false;
    cur = world.items.get(cur.parent);
    if (cur?.locked) return false;
  }
  return false;
}

function accessible(world, item, mob) {
  if (item.parent != null) return carried(world, item, mob);
  return !item.locked && item.map === mob.map && Math.abs(item.z - mob.z) <= 16
    && Math.max(Math.abs(item.x - mob.x), Math.abs(item.y - mob.y)) <= 2;
}

// One timer per actor, definition and trigger, even if a stack is split.
// Commands share use timers. Stepping off and unequipping stay independent.
function coolingDown(settings, mob, event) {
  const duration = settings.cooldownMs;
  if (!Number.isInteger(duration) || duration <= 0 || duration > 3_600_000) return false;
  let actors = cooldowns.get(settings);
  if (!actors) cooldowns.set(settings, actors = new WeakMap());
  let timers = actors.get(mob);
  if (!timers) actors.set(mob, timers = {});
  const key = event === 'onCommand' ? 'onUse' : event;
  const now = Date.now();
  if (timers[key] > now) return true;
  timers[key] = now + duration;
  return false;
}

function replenish(world, mob, field, amount, packet) {
  const max = mob[field + 'Max'] ?? 50;
  const current = Math.min(max, (mob[field] ?? 0) + amount);
  if (current <= mob[field]) return;
  mob[field] = current;
  world.markMobileVitals?.(mob);
  mob.client?.send?.(packet({ serial: mob.serial, current, max }));
}

function applyEffect(world, mob, effect) {
  const { type, text, value } = effect ?? {};
  if (type === 'message') {
    if (typeof text === 'string' && text.length > 0 && text.length <= 160) mob.client?.sendSystemMessage?.(text);
    return;
  }
  if (!Number.isInteger(value) || value < 1 || value > 0xffff) return;
  if (type === 'sound') return world._combat?.playSoundNear?.(world, mob, value);
  if (type === 'effect') {
    const { serial, x, y, z } = mob;
    const packet = graphicalEffect({ kind: 3, from: serial, fromX: x, fromY: y, fromZ: z,
      toX: x, toY: y, toZ: z, itemId: value, speed: 5, duration: 16 });
    for (const viewer of nearbyClients(world, mob)) viewer.client.send(packet);
    return;
  }
  if (value > 1000) return;
  switch (type) {
    case 'heal': return replenish(world, mob, 'hp', value, healthUpdate);
    case 'mana': return replenish(world, mob, 'mana', value, manaUpdate);
    case 'stamina': return replenish(world, mob, 'stam', value, staminaUpdate);
    case 'damage': return world._combat?.damage?.(world, mob, value);
  }
}

export function runStudioEvent(world, item, event, mob, word) {
  if (!definitions.size || !hooks.has(event) || !mob || mob.ghost || mob.dead || mob.hp <= 0) return false;
  const settings = studioForItem(item);
  const effects = settings?.effects?.[event];
  if (!Array.isArray(effects) || !effects.length) return false;
  if ((event === 'onEquip' || event === 'onUnequip') && !isWorn(item, mob)) return false;
  if ((event === 'onWalkOn' || event === 'onWalkOff') && item.parent != null) return false;
  if (event === 'onCommand') {
    if (typeof word !== 'string' || !commandWord.test(word)
      || settings.command?.toLowerCase?.() !== word.toLowerCase() || !carried(world, item, mob)) return false;
  } else if (event === 'onUse' && !accessible(world, item, mob)) return false;
  if (coolingDown(settings, mob, event)) {
    if (event === 'onUse' || event === 'onCommand') mob.client?.sendSystemMessage?.('That item is not ready yet.');
    return true;
  }
  for (const effect of effects.slice(0, 8)) {
    try { applyEffect(world, mob, effect); }
    catch (error) {
      console.error(`[item-studio] ${definitionKey(item)}.${event} failed:`, error);
      break;
    }
    if (mob.ghost || mob.dead || mob.hp <= 0) break;
  }
  return true;
}
