import fs from 'node:fs';
import path from 'node:path';
import {
  EffectKind, healthUpdate, huedEffect, playSound, removeEntity, containerContentUpdate,
  worldItemSA,
} from '@uo/protocol';
import { NodeUOFeature, NodeUOSpellComposerMessage } from '@uo/nodeuo-protocol';
import { GEM_ART, isRuby } from '../../../../scripts/src/_gem-art.js';
import { sendNodeUOEvent } from '../../net/handlers/nodeuo-modern.js';
import { getSpell, registerSpell, unregisterSpell } from './registry.js';
import { containerChildrenRecursive, destroyItem } from '../../world/items.js';
import { applyPoison, forceCure, poisonDamageCeiling } from '../../poison.js';

import { getItemScript } from '../../world/item-scripts.js';

const MAX_DRAFTS = 2048;
const MAX_NODES = 64;
const MAX_EDGES = 128;
const MAX_EXECUTED_TARGETS = 8192;
const MAX_SCHEMA_RANGE = 1024;
const MAX_SCHEMA_RADIUS = 1024;
const CUSTOM_SPELL_ID_MIN = 10_000;
const CUSTOM_SPELL_ID_MAX = 19_999;
const INSCRIPTION_SKILL_ID = 24;
const PRACTICE_XP_COOLDOWN_MS = 60_000;
const AUTHORING_SESSION_MS = 30 * 60_000;

// Coordinates are fixed by the shard. A client chooses an arrangement,
// never arbitrary effect positions or a repeat count.
const VISUAL_FORMS = {
  aura: [[0,0]],
  cross: [[-1,0],[1,0],[0,-1],[0,1]],
  diamond: [[-1,-1],[1,-1],[1,1],[-1,1]],
  halo: [[-2,0],[-1,-1],[0,-2],[1,-1],[2,0],[1,1],[0,2],[-1,1]],
};
const VISUAL_BLENDS = { natural:0, glow:3, mist:4 };
const MAX_ADDITIONAL_CUES = 21;

const NODE_TYPES = Object.freeze([
  { id: 'start', label: 'Start', category: 'flow', inputs: [], outputs: ['flow'], requiredRank: 1 },
  { id: 'damage', label: 'Damage', category: 'effect', inputs: ['flow'], outputs: ['flow'], requiredRank: 1 },
  { id: 'heal', label: 'Heal', category: 'effect', inputs: ['flow'], outputs: ['flow'], requiredRank: 2, unlock: 'node:heal' },
  { id: 'mana', label: 'Restore mana', category: 'effect', inputs: ['flow'], outputs: ['flow'], requiredRank: 2, unlock: 'node:mana' },
  { id: 'stamina', label: 'Restore stamina', category: 'effect', inputs: ['flow'], outputs: ['flow'], requiredRank: 2, unlock: 'node:stamina' },
  { id: 'modifier', label: 'Stat modifier', category: 'effect', inputs: ['flow'], outputs: ['flow'], requiredRank: 3, unlock: 'node:modifier' },
  { id: 'shield', label: 'Arcane shield', category: 'effect', inputs: ['flow'], outputs: ['flow'], requiredRank: 3, unlock: 'node:shield' },
  { id: 'poison', label: 'Poison', category: 'effect', inputs: ['flow'], outputs: ['flow'], requiredRank: 3, unlock: 'node:poison' },
  { id: 'cleanse', label: 'Cleanse', category: 'effect', inputs: ['flow'], outputs: ['flow'], requiredRank: 3, unlock: 'node:cleanse' },
  { id: 'time-gate', label: 'Time gate', category: 'logic', inputs: ['flow'], outputs: ['flow', 'no'], requiredRank: 4, unlock: 'node:time-gate' },
  { id: 'chance-gate', label: 'Chance gate', category: 'logic', inputs: ['flow'], outputs: ['flow', 'no'], requiredRank: 4, unlock: 'node:chance-gate' },
  { id: 'health-gate', label: 'Health %', category: 'logic', inputs: ['flow'], outputs: ['flow', 'no'], requiredRank: 4, unlock: 'node:chance-gate' },
  { id: 'mana-gate', label: 'Mana %', category: 'logic', inputs: ['flow'], outputs: ['flow', 'no'], requiredRank: 4, unlock: 'node:chance-gate' },
  { id: 'relation-gate', label: 'Relation', category: 'logic', inputs: ['flow'], outputs: ['flow', 'no'], requiredRank: 4, unlock: 'node:chance-gate' },
  { id: 'transform', label: 'Transform item', category: 'world', inputs: ['flow'], outputs: ['flow'], requiredRank: 5, unlock: 'node:transform' },
  { id: 'visual', label: 'Visual effect', category: 'presentation', inputs: ['flow'], outputs: ['flow'], requiredRank: 1 },
  { id: 'sound', label: 'Sound', category: 'presentation', inputs: ['flow'], outputs: ['flow'], requiredRank: 1 },
  { id: 'delay', label: 'Delay', category: 'flow', inputs: ['flow'], outputs: ['flow'], requiredRank: 1 },
]);

const SPELLCRAFT_RANKS = Object.freeze([
  Object.freeze({ level: 1, name: 'Initiate', xp: 0, inscription: 0,
    maxDrafts: 2, maxNodes: 6, maxEdges: 8, maxImpact: 35,
    maxDamage: 25, maxHealing: 0, maxModifier: 0, maxRadius: 0,
    maxRange: 8, maxDurationMs: 10_000 }),
  Object.freeze({ level: 2, name: 'Apprentice', xp: 75, inscription: 25,
    maxDrafts: 4, maxNodes: 10, maxEdges: 14, maxImpact: 60,
    maxDamage: 40, maxHealing: 30, maxModifier: 0, maxRadius: 0,
    maxRange: 10, maxDurationMs: 30_000 }),
  Object.freeze({ level: 3, name: 'Adept', xp: 200, inscription: 50,
    maxDrafts: 7, maxNodes: 14, maxEdges: 22, maxImpact: 90,
    maxDamage: 60, maxHealing: 50, maxModifier: 15, maxRadius: 4,
    maxRange: 12, maxDurationMs: 60_000 }),
  Object.freeze({ level: 4, name: 'Master', xp: 450, inscription: 75,
    maxDrafts: 12, maxNodes: 22, maxEdges: 38, maxImpact: 120,
    maxDamage: 80, maxHealing: 75, maxModifier: 25, maxRadius: 7,
    maxRange: 15, maxDurationMs: 120_000 }),
  Object.freeze({ level: 5, name: 'Grandmaster', xp: 900, inscription: 100,
    maxDrafts: 20, maxNodes: 40, maxEdges: 80, maxImpact: 5000,
    maxDamage: 500, maxHealing: 500, maxModifier: 100, maxRadius: 32,
    maxRange: 64, maxDurationMs: 3_600_000 }),
  Object.freeze({ level: 6, name: 'Archmage', xp: 2500, inscription: 120,
    maxDrafts: 40, maxNodes: MAX_NODES, maxEdges: MAX_EDGES, maxImpact: 50_000_000_000,
    maxDamage: 10_000, maxHealing: 10_000, maxModifier: 500, maxRadius: MAX_SCHEMA_RADIUS,
    maxRange: MAX_SCHEMA_RANGE, maxDurationMs: 7 * 24 * 60 * 60_000 }),
]);

const SPELLCRAFT_DISCOVERIES = Object.freeze({
  'node:heal': Object.freeze({ label: 'Restoration block', requiredRank: 2 }),
  'node:modifier': Object.freeze({ label: 'Alteration block', requiredRank: 3 }),
  'node:mana': Object.freeze({ label: 'Mana channel block', requiredRank: 2 }),
  'node:stamina': Object.freeze({ label: 'Vigor channel block', requiredRank: 2 }),
  'node:shield': Object.freeze({ label: 'Arcane shield block', requiredRank: 3 }),
  'node:poison': Object.freeze({ label: 'Venom block', requiredRank: 3 }),
  'node:cleanse': Object.freeze({ label: 'Purification block', requiredRank: 3 }),
  'node:time-gate': Object.freeze({ label: 'Astral clock block', requiredRank: 4 }),
  'node:chance-gate': Object.freeze({ label: 'Fate gate block', requiredRank: 4 }),
  'node:transform': Object.freeze({ label: 'World transmutation block', requiredRank: 5 }),
  'scope:area': Object.freeze({ label: 'Area shaping', requiredRank: 3 }),
  'element:fire': Object.freeze({ label: 'Fire attunement', requiredRank: 2 }),
  'element:cold': Object.freeze({ label: 'Cold attunement', requiredRank: 2 }),
  'element:poison': Object.freeze({ label: 'Poison attunement', requiredRank: 3 }),
  'element:energy': Object.freeze({ label: 'Energy attunement', requiredRank: 4 }),
});

export const SPELLCRAFT_PROGRESSION = Object.freeze({
  ranks: SPELLCRAFT_RANKS,
  discoveries: SPELLCRAFT_DISCOVERIES,
});

export const SPELL_COMPOSER_CATALOG = Object.freeze({
  graphVersion: 1,
  schools: ['magery', 'necromancy', 'chivalry', 'mysticism', 'spellweaving', 'custom'],
  targets: ['self', 'mobile', 'location'],
  areaShapes: ['single', 'circle', 'cone', 'line'],
  visualDesign: { forms:VISUAL_FORMS, blends:Object.keys(VISUAL_BLENDS) },
  nodeTypes: NODE_TYPES,
  scopes: ['target', 'caster', 'area'],
  elements: ['physical', 'fire', 'cold', 'poison', 'energy'],
  modifierAttributes: ['str', 'dex', 'int', 'armor'],
  limits: {
    nodes: MAX_NODES, edges: MAX_EDGES,
    mana: [0, 10_000], range: [0, MAX_SCHEMA_RANGE], radius: [0, MAX_SCHEMA_RADIUS],
    castTimeMs: [0, 60_000], cooldownMs: [0, 7 * 24 * 60 * 60_000],
    delayMs: [0, 24 * 60 * 60_000],
  },
});

function isSpellcraftAdmin(value) {
  const access = value?.account?.accessLevel ?? value?.accessLevel;
  return access === 'Admin' || access === 'Administrator';
}

function normalizedSkill(mobile, skillId) {
  const value = Number(mobile?.skills?.[skillId] ?? mobile?.skills?.[String(skillId)] ?? 0) || 0;
  return value > 120 ? value / 10 : value;
}

function ensureSpellcraftState(mobile) {
  if (!mobile) return { version: 1, xp: 0, discoveries: [], lastPracticeAt: 0 };
  const raw = mobile.spellcraft && typeof mobile.spellcraft === 'object' ? mobile.spellcraft : {};
  const discoveries = [...new Set((Array.isArray(raw.discoveries) ? raw.discoveries : [])
    .map(String).filter((key) => SPELLCRAFT_DISCOVERIES[key]))];
  mobile.spellcraft = {
    version: 1,
    xp: clampInt(raw.xp, 0, 100_000),
    discoveries,
    lastPracticeAt: Math.max(0, Number(raw.lastPracticeAt) || 0),
  };
  return mobile.spellcraft;
}

export function getSpellcraftProfile(value) {
  const mobile = value?.mobile ?? value;
  const admin = isSpellcraftAdmin(value) || isSpellcraftAdmin(mobile?.client);
  const state = ensureSpellcraftState(mobile);
  const inscription = normalizedSkill(mobile, INSCRIPTION_SKILL_ID);
  let rank = SPELLCRAFT_RANKS[0];
  if (admin) rank = SPELLCRAFT_RANKS.at(-1);
  else {
    for (const candidate of SPELLCRAFT_RANKS) {
      if (state.xp >= candidate.xp && inscription >= candidate.inscription) rank = candidate;
    }
  }
  const discoveries = new Set(admin ? Object.keys(SPELLCRAFT_DISCOVERIES) : state.discoveries);
  const allowed = (key) => admin || (
    discoveries.has(key) && rank.level >= (SPELLCRAFT_DISCOVERIES[key]?.requiredRank ?? 1)
  );
  const nodeTypes = NODE_TYPES.filter((entry) => (
    rank.level >= entry.requiredRank && (!entry.unlock || allowed(entry.unlock))
  )).map((entry) => entry.id);
  const elements = ['physical'];
  for (const element of ['fire', 'cold', 'poison', 'energy']) {
    if (allowed(`element:${element}`)) elements.push(element);
  }
  const area = allowed('scope:area');
  const next = admin ? null : SPELLCRAFT_RANKS.find((candidate) => candidate.level > rank.level) ?? null;
  return {
    admin,
    level: rank.level,
    rank: rank.name,
    xp: state.xp,
    inscription,
    next: next ? { level: next.level, rank: next.name, xp: next.xp, inscription: next.inscription } : null,
    discoveries: [...discoveries],
    nodeTypes,
    elements,
    scopes: area ? ['target', 'caster', 'area'] : ['target', 'caster'],
    targets: area ? ['self', 'mobile', 'location'] : ['self', 'mobile'],
    areaShapes: area ? ['single', 'circle', 'cone', 'line'] : ['single'],
    limits: { ...rank },
  };
}

export function learnSpellcraft(mobile, unlock = null, xp = 0) {
  const before = getSpellcraftProfile(mobile);
  // getSpellcraftProfile normalizes the persisted shape, so take the live
  // reference afterwards rather than mutating a replaced pre-normalization object.
  const state = ensureSpellcraftState(mobile);
  const key = unlock && SPELLCRAFT_DISCOVERIES[unlock] ? String(unlock) : null;
  const discovered = !!key && !state.discoveries.includes(key);
  if (discovered) state.discoveries.push(key);
  const requestedXp = clampInt(xp, 0, 10_000);
  const gainedXp = key && !discovered ? Math.min(20, requestedXp) : requestedXp;
  state.xp = Math.min(100_000, state.xp + gainedXp);
  const after = getSpellcraftProfile(mobile);
  return {
    ok: discovered || gainedXp > 0,
    discovered,
    unlock: key,
    xpGained: gainedXp,
    leveledUp: after.level > before.level,
    profile: after,
  };
}

function awardPracticeXp(caster) {
  if (!caster || isSpellcraftAdmin(caster.client)) return null;
  const state = ensureSpellcraftState(caster);
  const now = Date.now();
  if (now - state.lastPracticeAt < PRACTICE_XP_COOLDOWN_MS) return null;
  state.lastPracticeAt = now;
  return learnSpellcraft(caster, null, 1);
}

function composerCatalog(profile) {
  return {
    ...SPELL_COMPOSER_CATALOG,
    analysis: true,
    nodeTypes: NODE_TYPES.map((entry) => ({
      ...entry,
      unlocked: profile.admin || profile.nodeTypes.includes(entry.id),
    })),
    availableElements: profile.elements,
    availableScopes: profile.scopes,
    availableTargets: profile.targets,
    availableAreaShapes: profile.areaShapes,
    limits: {
      ...SPELL_COMPOSER_CATALOG.limits,
      nodes: profile.admin ? MAX_NODES : profile.limits.maxNodes,
      edges: profile.admin ? MAX_EDGES : profile.limits.maxEdges,
      range: [0, profile.admin ? MAX_SCHEMA_RANGE : profile.limits.maxRange],
      radius: [0, profile.admin ? MAX_SCHEMA_RADIUS : profile.limits.maxRadius],
    },
  };
}

function clampInt(value, min, max) {
  const number = Number(value);
  if (!Number.isFinite(number)) return min;
  return Math.max(min, Math.min(max, Math.trunc(number)));
}

function slugFromName(name) {
  const slug = name.toLowerCase().normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 48);
  return `custom:${slug || 'spell'}`;
}

function stableDraftId(rawId, name) {
  const id = String(rawId ?? '');
  return /^custom:[a-z0-9][a-z0-9-]{0,47}$/.test(id) ? id : slugFromName(name);
}

function defaultGraph() {
  return {
    version: 1,
    nodes: [
      { id: 'start', type: 'start', x: 30, y: 110, config: {} },
      { id: 'visual-1', type: 'visual', x: 230, y: 55,
        config: { scope: 'target', graphic: 0x36BD, hue: 0 } },
      { id: 'damage-1', type: 'damage', x: 430, y: 110,
        config: { scope: 'target', amount: 20, element: 'physical' } },
    ],
    edges: [
      { from: 'start', to: 'visual-1' },
      { from: 'visual-1', to: 'damage-1' },
    ],
  };
}

function legacyGraph(raw) {
  if (!raw?.effect && !Array.isArray(raw?.sequence)) return defaultGraph();
  const nodes = [{ id: 'start', type: 'start', x: 30, y: 100, config: {} }];
  const edges = [];
  let previous = 'start';
  let x = 190;
  const add = (type, config) => {
    const id = `${type}-${nodes.length}`;
    nodes.push({ id, type, x, y: 100, config });
    edges.push({ from: previous, to: id });
    previous = id;
    x += 160;
  };
  for (const cue of Array.isArray(raw.sequence) ? raw.sequence : []) {
    if ((cue.atMs | 0) > 0) add('delay', { ms: cue.atMs | 0 });
    if (cue.kind === 'visual') add('visual', {
      scope: 'target', graphic: cue.graphic, hue: cue.hue,
    });
    if (cue.kind === 'sound') add('sound', { scope: 'target', sound: cue.sound });
  }
  const effect = raw.effect ?? {};
  if (['damage', 'heal'].includes(effect.type)) add(effect.type, {
    scope: raw?.area?.shape && raw.area.shape !== 'single' ? 'area' : 'target',
    amount: effect.amount, element: effect.element,
  });
  else if (effect.type === 'buff') add('modifier', {
    scope: 'target', attribute: 'str', amount: effect.amount, durationMs: effect.durationMs,
  });
  else if (effect.type === 'visual') add('visual', {
    scope: 'target', graphic: effect.graphic, hue: effect.hue,
  });
  return { version: 1, nodes, edges };
}

function sanitizeNode(raw, index, errors) {
  const id = String(raw?.id ?? `node-${index + 1}`).trim();
  const type = String(raw?.type ?? '').toLowerCase();
  if (!/^[a-z0-9][a-z0-9_-]{0,31}$/.test(id)) errors.push(`Node ${index + 1} has an invalid id.`);
  if (!NODE_TYPES.some((entry) => entry.id === type)) errors.push(`Node ${id || index + 1} has an unknown type.`);
  const cfg = raw?.config && typeof raw.config === 'object' ? raw.config : {};
  const scope = SPELL_COMPOSER_CATALOG.scopes.includes(String(cfg.scope)) ? String(cfg.scope) : 'target';
  let config = {};
  if (type === 'damage') config = {
    scope,
    amount: clampInt(cfg.amount, 0, 10_000),
    element: SPELL_COMPOSER_CATALOG.elements.includes(String(cfg.element)) ? String(cfg.element) : 'physical',
  };
  if (type === 'heal') config = { scope, amount: clampInt(cfg.amount, 0, 10_000) };
  if (type === 'mana' || type === 'stamina') config = {
    scope, amount: clampInt(cfg.amount, 0, 10_000),
  };
  if (type === 'modifier') config = {
    scope,
    attribute: SPELL_COMPOSER_CATALOG.modifierAttributes.includes(String(cfg.attribute))
      ? String(cfg.attribute) : 'str',
    amount: clampInt(cfg.amount, -500, 500),
    durationMs: clampInt(cfg.durationMs, 1000, 300_000),
  };
  if (type === 'shield') config = {
    scope,
    amount: clampInt(cfg.amount, 0, 500),
    durationMs: clampInt(cfg.durationMs, 1000, 7 * 24 * 60 * 60_000),
  };
  if (type === 'poison') config = {
    scope,
    amount: clampInt(cfg.amount, 1, 5),
    durationMs: clampInt(cfg.durationMs, 1000, 60 * 60_000),
  };
  if (type === 'cleanse') config = { scope };
  if (type === 'time-gate') config = {
    phase: ['day', 'night', 'dawn', 'dusk'].includes(String(cfg.phase)) ? String(cfg.phase) : 'night',
  };
  if (type === 'chance-gate') config = { chance: clampInt(cfg.chance ?? cfg.amount, 1, 100) };
  if (type === 'health-gate' || type === 'mana-gate') {
    if (!['target', 'caster'].includes(cfg.scope)) errors.push(`Node ${id} must check the caster or target.`);
    if (!['below', 'at-least', 'above', 'at-most'].includes(cfg.comparison)) errors.push(`Node ${id} needs a valid comparison.`);
    if (!Number.isInteger(cfg.threshold) || cfg.threshold < 0 || cfg.threshold > 100) {
      errors.push(`Node ${id} needs a whole percentage from 0 to 100.`);
    }
    config = { scope, comparison: cfg.comparison, threshold: cfg.threshold };
  }
  if (type === 'relation-gate') {
    if (!['self', 'guild', 'other'].includes(cfg.relation)) errors.push(`Node ${id} needs a valid target relation.`);
    if (cfg.invert !== undefined && typeof cfg.invert !== 'boolean') errors.push(`Node ${id} must use a boolean inversion.`);
    config = { relation: cfg.relation, invert: cfg.invert === true };
  }
  if (type === 'transform') config = {
    artId: clampInt(cfg.artId ?? cfg.graphic, 0, 0xffff),
    hue: clampInt(cfg.hue, 0, 0xffff),
  };
  if (type === 'visual') {
    const form = cfg.form ?? 'aura', blend = cfg.blend ?? 'natural';
    const duration = cfg.duration ?? 15;
    if (typeof form !== 'string' || !Object.hasOwn(VISUAL_FORMS, form)
        || typeof blend !== 'string' || !Object.hasOwn(VISUAL_BLENDS, blend)
        || !Number.isInteger(duration) || duration < 4 || duration > 40) {
      errors.push(`Node ${id} needs a supported visual pattern, blend and duration of 4–40 ticks.`);
    }
    if (scope === 'area' && form !== 'aura') errors.push('Use target or caster scope for patterned effects.');
    config = {
      scope,
      graphic: clampInt(cfg.graphic, 0, 0xffff),
      hue: clampInt(cfg.hue, 0, 0xffff),
      ...(form !== 'aura' ? { form } : {}),
      ...(blend !== 'natural' ? { blend } : {}),
      ...(duration !== 15 ? { duration } : {}),
    };
  }
  if (type === 'sound') config = { scope, sound: clampInt(cfg.sound, 0, 0xffff) };
  if (type === 'delay') config = { ms: clampInt(cfg.ms, 0, 24 * 60 * 60_000) };
  return {
    id, type,
    x: clampInt(raw?.x, 0, 4000),
    y: clampInt(raw?.y, 0, 4000),
    config,
  };
}

function sanitizeGraph(rawGraph, errors) {
  if (!rawGraph || typeof rawGraph !== 'object') {
    errors.push('A spell graph is required.');
    return null;
  }
  const rawNodes = Array.isArray(rawGraph.nodes) ? rawGraph.nodes : [];
  const rawEdges = Array.isArray(rawGraph.edges) ? rawGraph.edges : [];
  if (rawNodes.length < 2 || rawNodes.length > MAX_NODES) errors.push(`A graph must contain 2–${MAX_NODES} nodes.`);
  if (rawEdges.length < 1 || rawEdges.length > MAX_EDGES) errors.push(`A graph must contain 1–${MAX_EDGES} connections.`);
  const nodes = rawNodes.slice(0, MAX_NODES).map((node, index) => sanitizeNode(node, index, errors));
  const ids = new Set();
  for (const node of nodes) {
    if (ids.has(node.id)) errors.push(`Duplicate node id: ${node.id}.`);
    ids.add(node.id);
  }
  const starts = nodes.filter((node) => node.type === 'start');
  if (starts.length !== 1) errors.push('A graph must contain exactly one Start node.');
  const edgeKeys = new Set();
  const edges = [];
  for (const raw of rawEdges.slice(0, MAX_EDGES)) {
    const from = String(raw?.from ?? '');
    const to = String(raw?.to ?? '');
    const fromPort = String(raw?.fromPort ?? 'flow');
    const toPort = String(raw?.toPort ?? 'flow');
    const key = `${from}>${to}`;
    if (!ids.has(from) || !ids.has(to)) errors.push(`Connection ${key} references a missing node.`);
    else if (from === to) errors.push(`Node ${from} cannot connect to itself.`);
    else if (edgeKeys.has(key)) errors.push(`Duplicate connection: ${key}.`);
    else {
      const fromType = NODE_TYPES.find((entry) => entry.id === nodes.find((node) => node.id === from)?.type);
      const toType = NODE_TYPES.find((entry) => entry.id === nodes.find((node) => node.id === to)?.type);
      if (!fromType?.outputs?.includes(fromPort) || !toType?.inputs?.includes(toPort)) {
        errors.push(`Connection ${key} uses incompatible or unknown ports.`);
      } else {
        edgeKeys.add(key);
        edges.push({ from, fromPort, to, toPort });
      }
    }
  }

  if (starts.length === 1 && ids.size === nodes.length) {
    const outgoing = new Map(nodes.map((node) => [node.id, []]));
    const indegree = new Map(nodes.map((node) => [node.id, 0]));
    for (const edge of edges) {
      outgoing.get(edge.from)?.push(edge.to);
      if (indegree.has(edge.to)) indegree.set(edge.to, indegree.get(edge.to) + 1);
    }
    const reachable = new Set([starts[0].id]);
    const stack = [starts[0].id];
    while (stack.length) {
      for (const next of outgoing.get(stack.pop()) ?? []) {
        if (!reachable.has(next)) { reachable.add(next); stack.push(next); }
      }
    }
    if (reachable.size !== nodes.length) errors.push('Every node must be reachable from Start.');
    const queue = [...indegree].filter(([, degree]) => degree === 0).map(([id]) => id);
    let visited = 0;
    while (queue.length) {
      const id = queue.shift(); visited++;
      for (const next of outgoing.get(id) ?? []) {
        const degree = indegree.get(next) - 1;
        indegree.set(next, degree);
        if (degree === 0) queue.push(next);
      }
    }
    if (visited !== nodes.length) errors.push('Spell graphs cannot contain cycles.');
  }
  return { version: 1, nodes, edges };
}

/** Validate and strip a client-authored graph. No code/callback fields survive. */
export function validateSpellDraft(raw) {
  const errors = [];
  const name = String(raw?.name ?? '').trim().replace(/\s+/g, ' ');
  if (name.length < 3 || name.length > 40) errors.push('Name must contain 3–40 characters.');
  const school = String(raw?.school ?? 'custom').toLowerCase();
  if (!SPELL_COMPOSER_CATALOG.schools.includes(school)) errors.push('Unknown school.');
  // A named player school is edition metadata. It grants no skills, new
  // execution paths or exemptions from the base school and rank checks.
  const schoolName = typeof raw?.schoolName === 'string' ? raw.schoolName.trim().replace(/\s+/gu, ' ') : '';
  if (schoolName && !/^[\p{L}\p{N}][\p{L}\p{N}\p{M} '.-]{1,27}$/u.test(schoolName))
    errors.push('Use 2–28 letters, numbers, spaces or ordinary punctuation for the school name.');
  const target = String(raw?.target ?? 'mobile').toLowerCase();
  if (!SPELL_COMPOSER_CATALOG.targets.includes(target)) errors.push('Unknown target type.');
  const areaShape = String(raw?.area?.shape ?? 'single').toLowerCase();
  if (!SPELL_COMPOSER_CATALOG.areaShapes.includes(areaShape)) errors.push('Unknown area shape.');
  if (raw?.effect?.type && !['damage', 'heal', 'buff', 'visual'].includes(String(raw.effect.type))) {
    errors.push('Unknown legacy effect type.');
  }
  const graph = sanitizeGraph(raw?.graph ?? legacyGraph(raw), errors);
  if (errors.length) return { ok: false, errors: [...new Set(errors)] };
  const additional = graph.nodes.reduce((sum,node) => node.type === 'visual' && node.config.form
    ? sum + VISUAL_FORMS[node.config.form].length - 1 : sum, 0);
  if (additional > MAX_ADDITIONAL_CUES) return { ok:false, errors:['Too many visual patterns in one spell. Use up to three halos.'] };
  return {
    ok: true,
    draft: {
      id: stableDraftId(raw?.id, name),
      spellId: Number.isInteger(raw?.spellId) ? clampInt(raw.spellId, CUSTOM_SPELL_ID_MIN, CUSTOM_SPELL_ID_MAX) : null,
      name, school, target, ...(schoolName ? { schoolName } : {}),
      mana: clampInt(raw?.mana, 0, 10_000),
      range: clampInt(raw?.range, 0, MAX_SCHEMA_RANGE),
      castTimeMs: clampInt(raw?.castTimeMs, 0, 60_000),
      cooldownMs: clampInt(raw?.cooldownMs, 0, 7 * 24 * 60 * 60_000),
      area: {
        shape: areaShape,
        radius: areaShape === 'single' ? 0 : clampInt(raw?.area?.radius, 1, MAX_SCHEMA_RADIUS),
        angle: areaShape === 'cone' ? clampInt(raw?.area?.angle, 15, 180) : 0,
      },
      graph,
      updatedAt: new Date().toISOString(),
    },
  };
}

function areaFactor(draft) {
  if (draft.area.shape === 'single') return 1;
  if (draft.area.shape === 'line') return Math.max(1, draft.area.radius * 0.7);
  if (draft.area.shape === 'cone') return Math.max(1, draft.area.radius * draft.area.radius * 0.35);
  return Math.max(1, draft.area.radius * draft.area.radius * 0.55);
}

function spellMetrics(draft) {
  let damage = 0, healing = 0, resources = 0, modifiers = 0, delays = 0;
  let maxDamage = 0, maxHealing = 0, maxModifier = 0, maxDurationMs = 0;
  for (const node of draft.graph.nodes) {
    const multiplier = node.config.scope === 'area' ? areaFactor(draft) : 1;
    if (node.type === 'damage') {
      damage += node.config.amount * multiplier;
      maxDamage = Math.max(maxDamage, node.config.amount);
    }
    if (node.type === 'heal') {
      healing += node.config.amount * multiplier;
      maxHealing = Math.max(maxHealing, node.config.amount);
    }
    if (node.type === 'mana' || node.type === 'stamina') {
      resources += node.config.amount * multiplier;
    }
    if (node.type === 'poison') {
      // The editor numbers doses 1..5. Keep the existing minimum price
      // and account for the full damage potential of longer doses.
      const { amount, durationMs } = node.config;
      const risk = Math.max(amount * 12, poisonDamageCeiling(amount - 1, durationMs));
      damage += risk * multiplier;
      maxDamage = Math.max(maxDamage, risk);
      maxDurationMs = Math.max(maxDurationMs, node.config.durationMs);
    }
    if (node.type === 'shield') {
      modifiers += node.config.amount * multiplier * Math.max(1, node.config.durationMs / 10_000);
      maxModifier = Math.max(maxModifier, node.config.amount);
      maxDurationMs = Math.max(maxDurationMs, node.config.durationMs);
    }
    if (node.type === 'transform') modifiers += 250;
    if (node.type === 'modifier') {
      modifiers += Math.abs(node.config.amount) * multiplier * Math.max(1, node.config.durationMs / 10_000);
      maxModifier = Math.max(maxModifier, Math.abs(node.config.amount));
      maxDurationMs = Math.max(maxDurationMs, node.config.durationMs);
    }
    if (node.type === 'delay') delays += node.config.ms;
  }
  return {
    damage, healing, resources, modifiers, delays,
    impact: damage + healing * 0.8 + resources * 0.55 + modifiers * 0.7,
    maxDamage, maxHealing, maxModifier, maxDurationMs,
  };
}

const SCHEMA_MATERIALS = Object.freeze({
  blank: Object.freeze({ definitionId: 'blank-scroll', artId: 0x0E34, name: 'blank scroll' }),
  ruby: Object.freeze({ definitionId: 'ruby', artId: GEM_ART.Ruby, name: 'ruby' }),
  focus: Object.freeze({ definitionId: 'reagent-black-pearl', artId: 3962, name: 'black pearl' }),
  fire: Object.freeze({ definitionId: 'reagent-sulfurous-ash', artId: 3980, name: 'sulfurous ash' }),
  cold: Object.freeze({ definitionId: 'reagent-mandrake', artId: 3974, name: 'mandrake root' }),
  poison: Object.freeze({ definitionId: 'reagent-nightshade', artId: 3976, name: 'nightshade' }),
  energy: Object.freeze({ definitionId: 'reagent-spider-silk', artId: 3981, name: "spiders' silk" }),
});

/** Physical bill paid when a published program is written to a scroll.
 *  Small utility schemas need only parchment. Large/area/logic programs
 *  scale into substantial gem and reagent costs instead of being rejected
 *  by a small arbitrary damage cap. */
export function schemaScribingRequirements(draft) {
  const metrics = spellMetrics(draft);
  const requirements = [{ ...SCHEMA_MATERIALS.blank, amount: 1 }];
  const scale = Math.floor(Math.max(0, metrics.impact - 50) / 100);
  if (scale > 0) requirements.push({ ...SCHEMA_MATERIALS.ruby, amount: Math.min(9999, scale) });
  const logic = draft.graph.nodes.filter((node) => node.type.endsWith('-gate')).length;
  if (logic) requirements.push({ ...SCHEMA_MATERIALS.focus, amount: logic });
  const elementalDamage = new Map();
  for (const node of draft.graph.nodes) {
    if (node.type !== 'damage' || node.config.element === 'physical') continue;
    const footprint = node.config.amount * (node.config.scope === 'area' ? areaFactor(draft) : 1);
    elementalDamage.set(node.config.element,
      (elementalDamage.get(node.config.element) ?? 0) + footprint);
  }
  for (const [element, footprint] of elementalDamage) {
    const material = SCHEMA_MATERIALS[element];
    if (material) requirements.push({ ...material, amount: Math.min(9999, Math.max(1, Math.ceil(footprint / 100))) });
  }
  return requirements;
}

function publicationTerms(draft) {
  const errors = [];
  const { damage, healing, delays, impact } = spellMetrics(draft);
  const complexity = draft.graph.nodes.filter((node) => node.type !== 'start').length;
  const requiredMana = Math.min(10_000, Math.ceil(Math.sqrt(impact) * 2 + complexity));
  // Even cue-only graphs need a small recovery gate; otherwise a zero-mana
  // visual/sound schema can be packet-spammed into a broadcast flood.
  const requiredRecovery = Math.min(7 * 24 * 60 * 60_000,
    Math.max(250, Math.ceil(Math.sqrt(impact) * 90 + complexity * 40)));
  // Power is governed by resources, not an arbitrary low damage ceiling.
  // A city-scale graph is legal, but its mana/recovery/material bill grows
  // with the complete affected footprint and the executor remains bounded.
  if (draft.mana < requiredMana) {
    const footprint = damage > 150 ? 'damage footprint' : healing > 100 ? 'healing footprint' : 'graph';
    errors.push(`The ${footprint} requires at least ${requiredMana} mana.`);
  }
  if (draft.castTimeMs + draft.cooldownMs < requiredRecovery) errors.push(`Cast time plus cooldown is too short (minimum ${requiredRecovery} ms).`);
  if (delays > 24 * 60 * 60_000) errors.push('The graph contains more than 24 hours of delay.');
  if (draft.target === 'location' && draft.area.shape === 'single'
      && draft.graph.nodes.some((node) => ['damage', 'heal', 'modifier', 'poison', 'cleanse'].includes(node.type))) {
    errors.push('Location-targeted mechanical spells require an area shape.');
  }
  if (draft.area.shape === 'single'
      && draft.graph.nodes.some((node) => node.config.scope === 'area')) {
    errors.push('Area-scoped nodes require a non-single area shape.');
  }
  return { errors, requiredMana, requiredRecovery, impact: Math.ceil(impact) };
}

export function validateSpellForPublication(raw) {
  const base = validateSpellDraft(raw);
  if (!base.ok) return base;
  const { errors } = publicationTerms(base.draft);
  return errors.length ? { ok:false, errors } : base;
}

function progressionErrors(draft, profile) {
  if (profile.admin) return [];
  const errors = [];
  const limits = profile.limits;
  if (draft.graph.nodes.length > limits.maxNodes) errors.push(`${profile.rank} permits at most ${limits.maxNodes} blocks.`);
  if (draft.graph.edges.length > limits.maxEdges) errors.push(`${profile.rank} permits at most ${limits.maxEdges} connections.`);
  if (draft.range > limits.maxRange) errors.push(`${profile.rank} permits range ${limits.maxRange} or lower.`);
  if (!profile.targets.includes(draft.target)) errors.push(`Target mode ${draft.target} has not been unlocked.`);
  if (!profile.areaShapes.includes(draft.area.shape)) errors.push(`Area shape ${draft.area.shape} has not been unlocked.`);
  if (draft.area.radius > limits.maxRadius) errors.push(`${profile.rank} permits area radius ${limits.maxRadius} or lower.`);
  for (const node of draft.graph.nodes) {
    if (!profile.nodeTypes.includes(node.type)) errors.push(`Block ${node.type} has not been unlocked.`);
    if (node.config.scope && !profile.scopes.includes(node.config.scope)) {
      errors.push(`Scope ${node.config.scope} has not been unlocked.`);
    }
    if (node.type === 'damage' && !profile.elements.includes(node.config.element)) {
      errors.push(`Element ${node.config.element} has not been unlocked.`);
    }
  }
  const metrics = spellMetrics(draft);
  if (metrics.impact > limits.maxImpact) errors.push(`${profile.rank} permits a power footprint of ${limits.maxImpact} or lower.`);
  if (metrics.maxDamage > limits.maxDamage) errors.push(`${profile.rank} permits at most ${limits.maxDamage} damage per block.`);
  if (metrics.maxHealing > limits.maxHealing) errors.push(`${profile.rank} permits at most ${limits.maxHealing} healing per block.`);
  if (metrics.maxModifier > limits.maxModifier) errors.push(`${profile.rank} permits stat modifiers up to ${limits.maxModifier}.`);
  if (metrics.maxDurationMs > limits.maxDurationMs) errors.push(`${profile.rank} permits modifier duration up to ${limits.maxDurationMs} ms.`);
  return [...new Set(errors)];
}

function requiredRankForDraft(draft) {
  const metrics = spellMetrics(draft);
  let featureLevel = 1;
  for (const node of draft.graph.nodes) {
    const descriptor = NODE_TYPES.find((entry) => entry.id === node.type);
    featureLevel = Math.max(featureLevel, descriptor?.requiredRank ?? 1);
  }
  if (draft.area.shape !== 'single' || draft.target === 'location'
      || draft.graph.nodes.some((node) => node.config.scope === 'area')) featureLevel = Math.max(featureLevel, 3);
  for (const node of draft.graph.nodes) {
    if (node.type !== 'damage') continue;
    if (node.config.element === 'fire' || node.config.element === 'cold') featureLevel = Math.max(featureLevel, 2);
    if (node.config.element === 'poison') featureLevel = Math.max(featureLevel, 3);
    if (node.config.element === 'energy') featureLevel = Math.max(featureLevel, 4);
  }
  let numericLevel = SPELLCRAFT_RANKS.at(-1).level;
  for (const rank of SPELLCRAFT_RANKS) {
    if (draft.graph.nodes.length <= rank.maxNodes && draft.graph.edges.length <= rank.maxEdges
        && draft.range <= rank.maxRange && draft.area.radius <= rank.maxRadius
        && metrics.impact <= rank.maxImpact && metrics.maxDamage <= rank.maxDamage
        && metrics.maxHealing <= rank.maxHealing && metrics.maxModifier <= rank.maxModifier
        && metrics.maxDurationMs <= rank.maxDurationMs) {
      numericLevel = rank.level;
      break;
    }
  }
  return Math.min(SPELLCRAFT_RANKS.length, Math.max(featureLevel, numericLevel));
}

function pointOf(value, fallback) {
  return {
    x: value?.x ?? fallback?.x ?? 0, y: value?.y ?? fallback?.y ?? 0,
    z: value?.z ?? fallback?.z ?? 0, map: value?.map ?? fallback?.map ?? 1,
  };
}

function mobilesNear(world, center, range) {
  const out = [];
  const serials = world?.sectors?.mobileSerialsNear
    ? world.sectors.mobileSerialsNear(center.map | 0, center.x | 0, center.y | 0, range)
    : world?.mobiles?.keys?.() ?? [];
  for (const serial of serials) {
    const mob = world.mobiles.get(serial);
    if (!mob || mob.map !== center.map || (mob.hp ?? 0) <= 0) continue;
    if (Math.max(Math.abs(mob.x - center.x), Math.abs(mob.y - center.y)) > range) continue;
    out.push(mob);
    if (out.length >= MAX_EXECUTED_TARGETS) break;
  }
  return out;
}

function targetsFor(node, draft, ctx) {
  if (node.config.scope === 'caster') return [ctx.caster];
  const target = ctx.target?.serial ? ctx.world.mobiles.get(ctx.target.serial >>> 0) : null;
  if (node.config.scope !== 'area') return [target ?? (draft.target === 'self' ? ctx.caster : null)].filter(Boolean);
  const center = pointOf(ctx.target, ctx.caster);
  const range = draft.area.radius || 1;
  let targets = mobilesNear(ctx.world, center, range);
  if (draft.area.shape === 'line') {
    const dx = Math.sign(center.x - ctx.caster.x), dy = Math.sign(center.y - ctx.caster.y);
    targets = targets.filter((mob) => Math.abs((mob.x - ctx.caster.x) * dy - (mob.y - ctx.caster.y) * dx) <= 1);
  } else if (draft.area.shape === 'cone') {
    const ax = center.x - ctx.caster.x, ay = center.y - ctx.caster.y;
    const al = Math.hypot(ax, ay) || 1;
    const cosMin = Math.cos((draft.area.angle * Math.PI / 180) / 2);
    targets = targets.filter((mob) => {
      const bx = mob.x - ctx.caster.x, by = mob.y - ctx.caster.y;
      const bl = Math.hypot(bx, by) || 1;
      return (ax * bx + ay * by) / (al * bl) >= cosMin;
    });
  }
  return targets.slice(0, MAX_EXECUTED_TARGETS);
}

function sendNear(world, center, packet, range = 18) {
  for (const mob of mobilesNear(world, center, range)) mob.client?.send?.(packet);
}

function runGraphNode(draft, node, ctx) {
  const targets = targetsFor(node, draft, ctx);
  if (node.type === 'damage') {
    for (const target of targets) ctx.deps?.damage?.(ctx.world, target, node.config.amount, {
      attacker: ctx.caster, damageType: { [node.config.element]: 100 },
    });
  } else if (node.type === 'heal') {
    for (const target of targets) {
      target.hp = Math.min(target.hpMax ?? target.hp ?? 1, (target.hp ?? 0) + node.config.amount);
      sendNear(ctx.world, target, healthUpdate({ serial: target.serial, current: target.hp, max: target.hpMax ?? target.hp }));
    }
  } else if (node.type === 'mana' || node.type === 'stamina') {
    const key = node.type === 'mana' ? 'mana' : 'stam';
    const maxKey = node.type === 'mana' ? 'manaMax' : 'stamMax';
    for (const target of targets) {
      target[key] = Math.min(target[maxKey] ?? target[key] ?? 0,
        (target[key] ?? 0) + node.config.amount);
    }
  } else if (node.type === 'modifier') {
    for (const target of targets) {
      const attribute = node.config.attribute;
      const amount = node.config.amount;
      target[attribute] = (target[attribute] ?? 0) + amount;
      const applied = ctx.deps?.statusEffects?.apply?.(target, {
        name: `${draft.id}:${node.id}`, durationMs: node.config.durationMs,
        data: { attribute, amount },
        onRemove(mob) { mob[attribute] = (mob[attribute] ?? 0) - amount; },
      });
      // Tests and lightweight embedding may omit the shared status manager.
      // Never leave a permanent stat mutation in that case.
      if (!applied) {
        const serial = target.serial >>> 0;
        const timer = setTimeout(() => {
          const current = ctx.world?.mobiles?.get?.(serial);
          if (current) current[attribute] = (current[attribute] ?? 0) - amount;
        }, node.config.durationMs);
        timer.unref?.();
      }
    }
  } else if (node.type === 'shield') {
    for (const target of targets) {
      const amount = node.config.amount;
      target.armor = (target.armor ?? 0) + amount;
      const remove = (mob) => { mob.armor = Math.max(0, (mob.armor ?? 0) - amount); };
      const applied = ctx.deps?.statusEffects?.apply?.(target, {
        name: `${draft.id}:${node.id}`, durationMs: node.config.durationMs,
        data: { attribute: 'armor', amount }, onRemove: remove,
      });
      if (!applied) {
        const serial = target.serial >>> 0;
        const timer = setTimeout(() => {
          const current = ctx.world?.mobiles?.get?.(serial);
          if (current) remove(current);
        }, node.config.durationMs);
        timer.unref?.();
      }
    }
  } else if (node.type === 'poison') {
    for (const target of targets) {
      applyPoison(target, node.config.amount - 1, ctx.caster, node.config.durationMs);
    }
  } else if (node.type === 'cleanse') {
    for (const target of targets) forceCure(target, ctx.world);
  } else if (node.type === 'transform') {
    // World mutation deliberately targets one explicitly selected item. Area
    // transmutation would let a house automation rewrite a neighbour's
    // decorations and is therefore not inferred from the graph area scope.
    const item = ctx.target?.serial
      ? ctx.world?.items?.get?.(ctx.target.serial >>> 0)
      : (ctx.target?.itemId != null ? ctx.target : null);
    if (item && item.parent == null && (isSpellcraftAdmin({ accessLevel: ctx.accessLevel })
        || ctx.deps?.canTransform?.(ctx.caster, item))) {
      item.artId = node.config.artId;
      item.itemId = node.config.artId;
      item.hue = node.config.hue;
      const packet = worldItemSA({
        serial: item.serial, itemId: item.itemId, amount: item.amount ?? 1,
        x: item.x, y: item.y, z: item.z, hue: item.hue,
        flags: (item.movable ?? true) ? 0x20 : 0,
      });
      for (const mob of mobilesNear(ctx.world, item, 18)) {
        if (mob.client?.sendItem) mob.client.sendItem(item);
        else mob.client?.send?.(packet);
      }
    }
  } else if (node.type === 'visual') {
    const visualTargets = targets.length ? targets : [pointOf(ctx.target, ctx.caster)];
    for (const target of visualTargets) {
      const point = pointOf(target, ctx.caster);
      const { graphic, form = 'aura', blend = 'natural', duration = 15, hue } = node.config;
      const source = form === 'aura' ? target?.serial ?? 0 : 0;
      const observers = mobilesNear(ctx.world, point, 18).filter(mob => mob.client);
      if (!observers.length) continue;
      for (const [dx,dy] of VISUAL_FORMS[form]) {
        const x = point.x + dx, y = point.y + dy;
        if (x < 0 || y < 0 || x > 0xffff || y > 0xffff) continue;
        const packet = huedEffect({
          kind: source ? EffectKind.FromSource : EffectKind.Stationary,
          from: source, to: source, itemId:graphic,
          fromX:x, fromY:y, fromZ:point.z,
          toX:x, toY:y, toZ:point.z,
          speed:10, duration, hue, renderMode:VISUAL_BLENDS[blend],
        });
        for (const observer of observers) observer.client?.send?.(packet);
      }
    }
  } else if (node.type === 'sound') {
    const centers = targets.length ? targets : [pointOf(ctx.target, ctx.caster)];
    for (const center of centers) sendNear(ctx.world, center, playSound({
      soundId: node.config.sound, volume: 0xff, x: center.x, y: center.y, z: center.z,
    }));
  }
}

// Read authoritative mobiles before any graph effects run. Complementary
// branches (below 50 / at least 50) must agree even if one restores health.
function mobileCondition(node, draft, ctx) {
  const { config } = node;
  const caster = ctx.world?.mobiles?.get(ctx.caster?.serial);
  const target = draft.target === 'self' ? caster : ctx.world?.mobiles?.get(ctx.target?.serial);
  if (node.type === 'relation-gate') {
    // Neither a location nor an item counts as an outsider, even on an
    // inverted test. Only two actual guild memberships can match.
    if (!caster || !target) return false;
    const sameGuild = caster._guild && caster._guild === target._guild;
    const relation = target === caster ? 'self' : sameGuild ? 'guild' : 'other';
    return (relation === config.relation) !== config.invert;
  }
  const subject = config.scope === 'caster' ? caster : target;
  const key = node.type === 'health-gate' ? 'hp' : 'mana';
  const value = subject?.[key], maximum = subject?.[key + 'Max'];
  if (!Number.isFinite(value) || !Number.isFinite(maximum) || maximum <= 0) return false;
  const current = value * 100, limit = config.threshold * maximum;
  switch (config.comparison) {
    case 'below': return current < limit;
    case 'at-least': return current >= limit;
    case 'above': return current > limit;
    case 'at-most': return current <= limit;
    default: return false;
  }
}

/** Execute an already validated acyclic graph with bounded, unref'd timers. */
export function executeSpellGraph(draft, ctx) {
  const resolveTarget = () => ctx.target?.serial
    ? ctx.world.mobiles.get(ctx.target.serial >>> 0) ?? ctx.world.items?.get?.(ctx.target.serial >>> 0)
    : ctx.target;
  const originalTarget = resolveTarget();
  const nodes = new Map(draft.graph.nodes.map((node) => [node.id, node]));
  const incoming = new Map(draft.graph.nodes.map((node) => [node.id, []]));
  const outgoing = new Map(draft.graph.nodes.map((node) => [node.id, []]));
  for (const edge of draft.graph.edges) {
    incoming.get(edge.to).push(edge.from);
    outgoing.get(edge.from).push(edge);
  }
  const queue = draft.graph.nodes.filter((node) => incoming.get(node.id).length === 0).map((node) => node.id);
  const at = new Map(queue.map((id) => [id, 0]));
  const enabled = new Map(queue.map((id) => [id, true]));
  const conditions = new Map();
  for (const node of draft.graph.nodes) {
    if (node.type === 'health-gate' || node.type === 'mana-gate' || node.type === 'relation-gate') {
      conditions.set(node.id, mobileCondition(node, draft, ctx));
    }
  }
  while (queue.length) {
    const id = queue.shift();
    const node = nodes.get(id);
    const ownAt = at.get(id) ?? 0;
    const after = ownAt + (node.type === 'delay' ? node.config.ms : 0);
    const active = enabled.get(id) !== false;
    let branchOpen = active;
    if (conditions.has(id)) {
      branchOpen = active && conditions.get(id);
    } else if (active && node.type === 'time-gate') {
      const hour = Number(ctx.gameHour ?? ctx.deps?.gameHour?.()
        ?? ctx.world?.gameTime?.hour ?? new Date().getUTCHours()) | 0;
      const phase = node.config.phase;
      branchOpen = phase === 'day' ? hour >= 6 && hour < 18
        : phase === 'night' ? hour < 6 || hour >= 18
          : phase === 'dawn' ? hour >= 5 && hour < 8
            : hour >= 17 && hour < 20;
    } else if (active && node.type === 'chance-gate') {
      branchOpen = Math.random() * 100 < node.config.chance;
    }
    if (active && node.type !== 'start' && node.type !== 'delay' && !node.type.endsWith('-gate')) {
      const invoke = () => {
        const caster = ctx.world?.mobiles?.get?.(ctx.caster.serial >>> 0);
        if (!caster || (caster.hp ?? 0) <= 0) return;
        const target = resolveTarget();
        if (ctx.target?.serial && (!target || target !== originalTarget)) return;
        // A delayed effect must not follow a moved decoration or a target
        // through a gate. Pedestals measure distance from their own tile.
        if (ownAt>0 && ctx.validateTarget) {
          if (!ctx.validateTarget(caster, target)) return;
        } else if (ownAt>0 && target && target!==caster) {
          if (target.parent!=null || target.map!==caster.map
              || Math.max(Math.abs(target.x-caster.x),Math.abs(target.y-caster.y))>draft.range) return;
        }
        runGraphNode(draft, node, { ...ctx, caster, target });
      };
      if (ownAt > 0) {
        const timer = setTimeout(invoke, ownAt);
        timer.unref?.();
      } else invoke();
    }
    for (const {to:next,fromPort} of outgoing.get(id)) {
      // An unreachable gate fires neither port. An inactive delayed path
      // must not postpone the other branch at a later merge.
      const fired = active && (fromPort === 'no' ? !branchOpen : branchOpen);
      if (fired) at.set(next, Math.max(at.get(next) ?? 0, after));
      enabled.set(next, (enabled.get(next) ?? false) || fired);
      incoming.set(next, incoming.get(next).filter((source) => source !== id));
      if (incoming.get(next).length === 0) queue.push(next);
    }
  }
}

function spellDefinition(draft) {
  const mechanical = draft.graph.nodes.reduce((sum, node) => (
    sum + (['damage', 'heal'].includes(node.type) ? node.config.amount : 0)
  ), 0);
  return {
    id: draft.spellId, name: draft.name, school: 'custom', authoredSchool: draft.school,
    skillId: 26,
    minSkill: Math.min(120, Math.max(0, Math.ceil(20 + mechanical * areaFactor(draft) / 4))),
    mana: draft.mana, delayMs: draft.castTimeMs, cooldownMs: draft.cooldownMs,
    range: draft.range, requiresTarget: draft.target !== 'self',
    targetKind: draft.target === 'location' ? 'location' : 'mobile',
    areaCast: draft.area.shape !== 'single', customDraftId: draft.id,
    requiredSpellcraftRank: draft.requiredRank ?? requiredRankForDraft(draft),
    canCast: (ctx) => {
      if (isSpellcraftAdmin({ accessLevel: ctx.accessLevel })) return { ok: true };
      const profile = getSpellcraftProfile(ctx.caster);
      const requiredRank = draft.requiredRank ?? requiredRankForDraft(draft);
      return profile.level >= requiredRank
        ? { ok: true }
        : { ok: false, reason: 'spellcraft-rank', requiredRank };
    },
    effect: (ctx) => {
      executeSpellGraph(draft, ctx);
      // Only a resolved cast counts for a class. Pedestals and previews
      // call executeSpellGraph directly and cannot complete an exam.
      ctx.world?.events?.emit?.('schema:cast', { player: ctx.caster, spellId: draft.spellId });
      const progress = awardPracticeXp(ctx.caster);
      if (progress?.leveledUp) {
        ctx.caster?.client?.sendSystemMessage?.(`Your arcane research advances to ${progress.profile.rank}.`);
      }
    },
  };
}

function accountKey(state) {
  const raw = state?.account?.username ?? state?.accountName ?? state?.mobile?.accountName
    ?? `mobile-${state?.mobile?.serial ?? 0}`;
  return String(raw).trim().toLowerCase();
}

// Standard item fields preserve the binding across world saves. No arbitrary
// UO hues or free-form titles are accepted from the client.
const CODEX_COVERS = new Map([['moonstone',1153],['jade',89],['ember',37],['amethyst',1150]]);
const CODEX_SEALS = new Map([['star','Star'],['change','Moon'],['eye','Watcher'],['awaken','Sentinel']]);
function codexBinding(item) {
  const cover = [...CODEX_COVERS].find(([,hue]) => hue === item.hue)?.[0] ?? 'moonstone';
  const seal = [...CODEX_SEALS].find(([,name]) => item.title === 'Codex of the ' + name)?.[0] ?? 'star';
  return { cover, seal };
}

function parentCredit(draft) {
  return { spellId:draft.spellId, name:draft.name, creatorName:draft.creatorName ?? 'Unknown',
    rootSpellId:draft.origin?.rootSpellId ?? draft.spellId,
    rootCreator:draft.origin?.rootCreator ?? draft.creatorName ?? 'Unknown',
    generation:(draft.origin?.generation ?? 0) + 1 };
}

function playerDraftId(owner, name) {
  const ownerText = String(owner);
  const ownerSlug = ownerText.replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 10) || 'player';
  let hash = 0x811C9DC5;
  for (const char of ownerText) hash = Math.imul(hash ^ char.charCodeAt(0), 0x01000193) >>> 0;
  const accountTag = hash.toString(36).slice(0, 6);
  const spellSlug = slugFromName(name).slice('custom:'.length, 'custom:'.length + 25);
  return `custom:${ownerSlug}-${accountTag}-${spellSlug}`;
}

export class SpellComposerService {
  constructor(saveDir) {
    this.file = path.join(saveDir, 'custom-spells.json');
    this.drafts = new Map();
    this.editions = new Map();
    this._bySpellId = new Map();
    this._registered = new Map();
    this._sessions = new Map();
    this._nextRequestId = 1;
    this.load();
  }

  _allocateSpellId(preferred = null) {
    const free = id => !this._bySpellId.has(id) && !getSpell(id);
    if (Number.isInteger(preferred) && preferred >= CUSTOM_SPELL_ID_MIN
        && preferred <= CUSTOM_SPELL_ID_MAX && free(preferred)) return preferred;
    for (let id = CUSTOM_SPELL_ID_MIN; id <= CUSTOM_SPELL_ID_MAX; id++) {
      if (free(id)) return id;
    }
    throw new Error('The custom spell id range is exhausted.');
  }

  _register(draft) {
    this._bySpellId.set(draft.spellId, draft);
    const previous = this._registered.get(draft.spellId);
    if (previous) unregisterSpell(previous.id, previous);
    if (!draft.published || !draft.spellId) { this._registered.delete(draft.spellId); return; }
    const definition = spellDefinition(draft);
    registerSpell(definition);
    this._registered.set(draft.spellId, definition);
  }

  load() {
    try {
      const parsed = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      const active = (parsed?.spells ?? []).slice(0, MAX_DRAFTS);
      const older = Array.isArray(parsed?.editions) ? parsed.editions : [];
      for (const [index, raw] of [...active, ...older].entries()) {
        const archived = index >= active.length;
        if (archived && !raw?.published) continue;
        const result = validateSpellDraft(raw);
        if (!result.ok) continue;
        // Treat persisted ids as preferences, not authority.  A hand-edited or
        // partially recovered file may contain duplicates; registering both
        // would make one scroll silently cast the other draft.
        const spellId = this._allocateSpellId(raw.spellId);
        const requiredRank = clampInt(
          raw.requiredRank ?? requiredRankForDraft(result.draft), 1, SPELLCRAFT_RANKS.length,
        );
        const draft = {
          ...result.draft, spellId, published: raw.published === true,
          publishedAt: raw.publishedAt ?? null,
          updatedAt: raw.updatedAt ?? result.draft.updatedAt,
          ownerAccount: raw.ownerAccount ?? null,
          creatorName: raw.creatorName ?? null,
          studyAllowed:raw.studyAllowed === true,
          origin: Number.isSafeInteger(raw.origin?.spellId) ? {
            spellId:raw.origin.spellId, name:String(raw.origin.name ?? '').slice(0,40),
            creatorName:String(raw.origin.creatorName ?? '').slice(0,60),
            rootCreator:String(raw.origin.rootCreator ?? '').slice(0,60),
            rootSpellId: Number.isSafeInteger(raw.origin.rootSpellId) ? raw.origin.rootSpellId : raw.origin.spellId,
            generation:clampInt(raw.origin.generation,1,CUSTOM_SPELL_ID_MAX),
          } : null,
          researchAwarded: raw.researchAwarded === true,
          requiredRank,
          minScribeSkill: clampInt(
            raw.minScribeSkill ?? SPELLCRAFT_RANKS[requiredRank - 1].inscription, 0, 120,
          ),
        };
        draft.scribingRequirements = schemaScribingRequirements(draft);
        if (archived) this.editions.set(spellId, draft);
        else this.drafts.set(draft.id, draft);
        this._register(draft);
      }
    } catch (error) {
      if (error?.code !== 'ENOENT') console.warn(`[spell-composer] load failed: ${error.message}`);
    }
  }

  save() {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const temporary = `${this.file}.${process.pid}.tmp`;
    fs.writeFileSync(temporary, JSON.stringify({
      schemaVersion: 4, spells: [...this.drafts.values()], editions: [...this.editions.values()],
    }, null, 2));
    fs.renameSync(temporary, this.file);
  }

  _commit(draft) {
    const previous = this.drafts.get(draft.id);
    if (!previous && this.drafts.size >= MAX_DRAFTS) throw new Error(`At most ${MAX_DRAFTS} custom spells may be stored.`);
    // A scroll, a learned page and a pedestal all refer to the numeric
    // edition. An author's next edit must never rewrite someone else's copy.
    const changed = previous?.published && (!draft.published || [
      'name', 'school', 'schoolName', 'target', 'mana', 'range', 'castTimeMs', 'cooldownMs', 'area', 'graph',
    ].some(key => JSON.stringify(previous[key]) !== JSON.stringify(draft[key])));
    // Sharing is an explicit grant for one edition. A future graph edit
    // starts private, while existing scrolls retain their original terms.
    if (changed) draft.studyAllowed = false;
    const fork = changed || (previous?.published && draft.studyAllowed !== previous.studyAllowed);
    if (fork) {
      draft.spellId = this._allocateSpellId();
      this.editions.set(previous.spellId, previous);
    } else if (!draft.spellId) draft.spellId = previous?.spellId ?? this._allocateSpellId();
    this.drafts.set(draft.id, draft);
    try { this.save(); }
    catch (error) {
      if (fork) this.editions.delete(previous.spellId);
      if (previous) this.drafts.set(draft.id, previous); else this.drafts.delete(draft.id);
      throw error;
    }
    this._register(draft);
  }

  _sendResult(state, requestId, payload) {
    return sendNodeUOEvent(state, {
      feature: NodeUOFeature.SpellComposer,
      eventKind: NodeUOSpellComposerMessage.Result, requestId, payload,
    });
  }

  profile(value) { return getSpellcraftProfile(value); }

  learn(mobile, unlock, xp) { return learnSpellcraft(mobile, unlock, xp); }

  _pruneSessions(now = Date.now()) {
    for (const [id, session] of this._sessions) {
      if (session.expiresAt <= now) this._sessions.delete(id);
    }
  }

  _carriedCodex(state, serial) {
    const item = state.ctx?.world?.items?.get?.(serial >>> 0);
    if (!state.mobile || item?.script !== 'spell-schema-codex'
        || (item.boundAccount && String(item.boundAccount).toLowerCase() !== accountKey(state))
        || !state.ctx?.game?.inventory?.isInPack?.(item, state.mobile)) return null;
    return item;
  }

  _authoringContext(state, requestId) {
    const admin = isSpellcraftAdmin(state);
    const mobile = state?.mobile;
    const owner = accountKey(state);
    const profile = getSpellcraftProfile(state);
    if (admin) return { ok: true, admin, mobile, owner, profile };
    this._pruneSessions();
    const session = this._sessions.get(requestId >>> 0);
    if (!mobile || !session || session.state !== state || session.owner !== owner) {
      return { ok: false, errors: ['Open your Arcane Schema Codex before editing spells.'] };
    }
    if (!this._carriedCodex(state, session.sourceSerial)) {
      return { ok: false, errors: ['Keep the Arcane Schema Codex in your backpack while editing.'] };
    }
    session.expiresAt = Date.now() + AUTHORING_SESSION_MS;
    return { ok: true, admin, mobile, owner, profile };
  }

  _prepareDraft(state, requestId, payload, { publish = false } = {}) {
    const auth = this._authoringContext(state, requestId);
    if (!auth.ok) return auth;
    const result = publish ? validateSpellForPublication(payload) : validateSpellDraft(payload);
    if (!result.ok) return result;
    const errors = progressionErrors(result.draft, auth.profile);
    const requestedId = String(payload?.id ?? '');
    let existing = requestedId ? this.drafts.get(requestedId) : null;
    if (existing && !auth.admin && existing.ownerAccount !== auth.owner) {
      errors.push('You may edit only your own spell schemas.');
    }
    let id = existing?.id ?? result.draft.id;
    if (!existing && !auth.admin) {
      id = playerDraftId(auth.owner, result.draft.name);
      existing = this.drafts.get(id);
      if (existing && existing.ownerAccount !== auth.owner) errors.push('That schema name is already reserved.');
    }
    const ownedDrafts = [...this.drafts.values()].filter((draft) => draft.ownerAccount === auth.owner).length;
    if (!auth.admin && !existing && ownedDrafts >= auth.profile.limits.maxDrafts) {
      errors.push(`${auth.profile.rank} may keep at most ${auth.profile.limits.maxDrafts} spell schemas.`);
    }
    if (errors.length) return { ok: false, errors: [...new Set(errors)] };
    const draft = {
      ...result.draft,
      id,
      spellId: existing?.spellId ?? result.draft.spellId,
      ownerAccount: existing?.ownerAccount ?? auth.owner,
      creatorName: existing?.creatorName ?? auth.mobile?.name ?? state?.account?.username ?? auth.owner,
      studyAllowed: existing?.studyAllowed === true,
      origin: existing?.origin ?? null,
      researchAwarded: existing?.researchAwarded === true,
      requiredRank: requiredRankForDraft(result.draft),
      minScribeSkill: SPELLCRAFT_RANKS[requiredRankForDraft(result.draft) - 1].inscription,
      scribingRequirements: schemaScribingRequirements(result.draft),
    };
    return { ok: true, draft, auth, existing };
  }

  open(state, options = {}) {
    if (!state?.supportsNodeUO?.(NodeUOFeature.SpellComposer)) return false;
    const admin = isSpellcraftAdmin(state);
    const sourceSerial = options.sourceSerial >>> 0;
    const source = this._carriedCodex(state, sourceSerial);
    if ((!admin || sourceSerial) && !source) {
      state.sendSystemMessage?.('You must carry your Arcane Schema Codex to research spells.');
      return false;
    }
    this._pruneSessions();
    for (const [id, session] of this._sessions) {
      if (session.state === state) this._sessions.delete(id);
    }
    const requestId = this._nextRequestId++ >>> 0;
    const owner = accountKey(state);
    const profile = getSpellcraftProfile(state);
    this._sessions.set(requestId, {
      state, owner, sourceSerial,
      expiresAt: Date.now() + AUTHORING_SESSION_MS,
    });
    const drafts = [];
    let truncated = false;
    const visibleDrafts = [...this.drafts.values()]
      .filter((draft) => admin || draft.ownerAccount === owner)
      .sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
    let remaining = 128 * 1024;
    for (const draft of visibleDrafts) {
      remaining -= Buffer.byteLength(JSON.stringify(draft)) + 1;
      if (remaining < 0) { truncated = true; break; }
      drafts.push(draft);
    }
    const spells = [];
    for (const id of new Set(source?.schemaSpells ?? [])) {
      const draft = this.getPublished(id);
      if (!draft) continue;
      const { spellId, name, creatorName, mana, range, school, requiredRank, minScribeSkill,
        cooldownMs, castTimeMs, target, scribingRequirements } = draft;
      const page = { spellId, name, creatorName, mana, range, school, requiredRank, minScribeSkill,
        ...(draft.schoolName ? { schoolName:draft.schoolName } : {}),
        studyAllowed:draft.studyAllowed, origin:draft.origin,
        cooldownMs, castTimeMs, target, scribingRequirements, canScribe:admin || draft.ownerAccount === owner,
        effects:[...new Set(draft.graph.nodes.slice(1).map(node => node.type))] };
      spells.push(page);
    }
    const payload = {
      catalog: composerCatalog(profile), drafts, truncated, progression: profile,
      codex: { spells, ...(source ? { binding:codexBinding(source) } : {}) },
      ...(state.ctx?.wards && state.mobile ? { wardBook: state.ctx.wards.inspect(state.mobile) } : {}),
      permissions: { edit: true, publish: true, scribe: admin || !!sourceSerial },
      sourceSerial,
    };
    sendNodeUOEvent(state, {
      feature: NodeUOFeature.SpellComposer,
      eventKind: NodeUOSpellComposerMessage.Open, requestId, payload,
    });
    return true;
  }

  _invokePage(state, source, spellId) {
    if (!Number.isInteger(spellId) || !source?.schemaSpells?.includes(spellId) || !this.getPublished(spellId)) {
      return { ok:false, error:'Learn this spell in a carried Arcane Schema Codex first.' };
    }
    return getItemScript('spell-schema-codex')?.castLearned?.(state.ctx.world, source, state.mobile, spellId)
      ?? { ok:false, error:'The Codex is unavailable.' };
  }

  castFromBook(state, spellId) {
    const mobile = state.mobile;
    const root = mobile?.backpack?.serial ?? mobile?.equipment?.get?.(21)?.serial ?? mobile?.serial;
    if (root && state.ctx?.world?.items) {
      for (const item of containerChildrenRecursive(state.ctx.world, root)) {
        if (item.schemaSpells?.includes(spellId) && this._carriedCodex(state, item.serial)) {
          return this._invokePage(state, item, spellId);
        }
      }
    }
    return { ok:false, error:'Learn this spell in a carried Arcane Schema Codex first.' };
  }

  castLearned(state, requestId, payload) {
    if (!state?.supportsNodeUO?.(NodeUOFeature.SpellComposer)) return false;
    this._pruneSessions();
    const session = this._sessions.get(requestId >>> 0);
    const source = session?.state === state && session.owner === accountKey(state)
      && this._carriedCodex(state, session.sourceSerial);
    const result = source ? this._invokePage(state, source, payload?.spellId)
      : { ok:false, error:'Reopen your Codex from your backpack.' };
    this._sendResult(state, requestId, { operation:'codex-cast', ok:result.ok,
      targeting:!!result.targeting, errors:result.ok ? [] : [result.error] });
    return result;
  }

  houseMagic(state, requestId, operation, payload) {
    if (!state?.supportsNodeUO?.(NodeUOFeature.SpellComposer)) return false;
    const reply = result => this._sendResult(state, requestId, { ...result, operation });
    const auth = this._authoringContext(state, requestId);
    if (!auth.ok) return reply(auth);
    const wards = state.ctx?.wards;
    if (!wards || !auth.mobile) return reply({ ok:false, errors:['House enchantments are unavailable.'] });
    try {
      const wardBook = operation === 'ward-bind'
        ? wards.edit(auth.mobile, payload) : wards.inspect(auth.mobile, payload.houseId);
      return reply({ ok:true, wardBook });
    } catch (error) {
      return reply({ ok:false, errors:[error.message] });
    }
  }

  _codexAction(state, requestId, payload) {
    const reply = result => {
      this._sendResult(state,requestId,{ ...result, operation:'codex-save' });
      return result;
    };
    const fail = message => reply({ok:false,errors:[message]});
    this._pruneSessions();
    const session = this._sessions.get(requestId >>> 0);
    const source = session?.state === state && session.owner === accountKey(state)
      && this._carriedCodex(state, session.sourceSerial);
    if (!source) return fail('Reopen your Codex from your backpack.');
    const { codexAction, spellId, cover, seal } = payload;
    if (codexAction === 'binding') {
      if (!CODEX_COVERS.has(cover) || !CODEX_SEALS.has(seal)) return fail('Choose an available cover and seal.');
      source.hue = CODEX_COVERS.get(cover);
      source.title = 'Codex of the ' + CODEX_SEALS.get(seal);
      state.ctx.world.markEntityProperties?.(source,'item');
      state.send?.(containerContentUpdate(source,source.parent));
      return reply({ok:true,binding:codexBinding(source)});
    }
    const parent = Number.isSafeInteger(spellId) && this.getPublished(spellId);
    if (!parent) return fail('Choose a published edition.');
    try {
      if (codexAction === 'edition') {
        if (parent.ownerAccount !== session.owner || this.drafts.get(parent.id) !== parent
            || typeof payload.allow !== 'boolean' || parent.studyAllowed === payload.allow) {
          return fail('Only the author may change study rights on the current edition.');
        }
        const now = new Date().toISOString();
        const draft = { ...parent, studyAllowed:payload.allow, publishedAt:now, updatedAt:now };
        this._commit(draft);
        return reply({ ok:true,draft,published:true });
      }
      if (codexAction !== 'study' || !parent.studyAllowed || !source.schemaSpells?.includes(spellId)) {
        return fail('Learn a study edition in this Codex first.');
      }
      // Reconstruct from the actual learned edition. Ignore all submitted
      // graph, credit, owner and permission fields. Normal rank limits apply.
      const name = String(payload.name ?? '').trim().replace(/\s+/g,' ');
      if (name.toLowerCase() === parent.name.toLowerCase()) return fail('Choose a new name for your variation.');
      const id = playerDraftId(session.owner,name);
      if (this.drafts.has(id)) return fail('That draft name is already in use.');
      const prepared = this._prepareDraft(state,requestId,{ ...parent,id,name });
      if (!prepared.ok) return reply({ok:false,errors:prepared.errors});
      const draft = { ...prepared.draft, spellId:this._allocateSpellId(), published:false, publishedAt:null,
        origin:parentCredit(parent), studyAllowed:false, researchAwarded:true };
      this._commit(draft);
      return reply({ok:true,draft,published:false});
    } catch (error) {
      return fail(error.message);
    }
  }

  _analyseDraft(state, requestId, payload) {
    const result = this._prepareDraft(state, requestId, payload);
    const { draft } = result;
    const reply = result.ok ? {
      ok:true, ...publicationTerms(draft), requiredRank:draft.requiredRank,
      minScribeSkill:draft.minScribeSkill, materials:draft.scribingRequirements,
    } : { ok:false, errors:result.errors };
    reply.operation = 'codex-analysis';
    this._sendResult(state,requestId,reply);
    return reply;
  }

  acceptDraft(state, requestId, payload) {
    if (payload?.codexAction === 'analyse') return this._analyseDraft(state, requestId, payload);
    if (payload?.codexAction != null) return this._codexAction(state,requestId,payload);
    const result = this._prepareDraft(state, requestId, payload);
    try {
      if (result.ok) {
        result.draft.spellId = result.existing?.spellId ?? this._allocateSpellId();
        result.draft.published = false;
        result.draft.publishedAt = null;
        this._commit(result.draft);
      }
    } catch (error) { return this._fail(state, requestId, result, error); }
    this._sendResult(state, requestId, result.ok
      ? { ok: true, draft: result.draft, progression: getSpellcraftProfile(state) }
      : { ok: false, errors: result.errors });
    return result;
  }

  publishDraft(state, requestId, payload) {
    const result = this._prepareDraft(state, requestId, payload, { publish: true });
    try {
      if (result.ok) {
        result.draft.spellId = result.existing?.spellId ?? this._allocateSpellId();
        result.draft.published = true;
        result.draft.publishedAt = new Date().toISOString();
        const rewardResearch = !result.auth.admin && !result.draft.researchAwarded;
        if (rewardResearch) result.draft.researchAwarded = true;
        this._commit(result.draft);
        if (rewardResearch) {
          const xp = Math.min(50, Math.max(15, Math.ceil(spellMetrics(result.draft).impact / 3)));
          result.progression = learnSpellcraft(result.auth.mobile, null, xp);
        }
      }
    } catch (error) { return this._fail(state, requestId, result, error); }
    this._sendResult(state, requestId, result.ok
      ? { ok: true, published: true, draft: result.draft,
          progression: getSpellcraftProfile(state), xpGained: result.progression?.xpGained ?? 0 }
      : { ok: false, published: false, errors: result.errors });
    return result;
  }

  _fail(state, requestId, result, error) {
    const failed = { ok: false, errors: [error?.message ?? String(error)] };
    this._sendResult(state, requestId, failed);
    return Object.assign(result, failed);
  }

  getPublished(id) {
    const byDraft = this.drafts.get(String(id));
    if (byDraft?.published) return byDraft;
    const edition = this._bySpellId.get(Number(id));
    return edition?.published ? edition : null;
  }

  /** Execute a published graph from an external mana source such as an
   * Arcane Schema Pedestal. The caller owns charge, cadence and target
   * authorization; this method keeps graph semantics in one implementation. */
  executePublished(id, ctx) {
    const draft = this.getPublished(id);
    if (!draft) return { ok: false, reason: 'missing-schema' };
    executeSpellGraph(draft, ctx);
    return { ok: true, draft };
  }

  scribeDraft(state, requestId, payload) {
    const admin = isSpellcraftAdmin(state);
    const mobile = state?.mobile;
    const world = state?.ctx?.world;
    const game = state?.ctx?.game;
    const source = this._carriedCodex(state, payload?.sourceSerial);
    const draft = this.getPublished(payload?.spellId ?? payload?.id);
    if (!mobile || (!admin && !source)) {
      const result = { ok: false, errors: ['You must carry the Arcane Schema Codex.'] };
      this._sendResult(state, requestId, result);
      return result;
    }
    if (!draft || (!admin && draft.ownerAccount !== accountKey(state))) {
      const result = { ok: false, errors: ['You may only scribe your own published spells.'] };
      this._sendResult(state, requestId, result);
      return result;
    }
    const profile = getSpellcraftProfile(state);
    if (!profile.admin && (profile.level < (draft.requiredRank ?? 1)
        || profile.inscription < (draft.minScribeSkill ?? 0))) {
      const result = {
        ok: false,
        errors: [`Scribing this schema requires spellcraft rank ${draft.requiredRank}`
          + ` and Inscription ${draft.minScribeSkill}.`],
      };
      this._sendResult(state, requestId, result);
      return result;
    }
    const requirements = draft.scribingRequirements ?? schemaScribingRequirements(draft);
    const packSerial = mobile.backpack?.serial ?? mobile.equipment?.get?.(21)?.serial
      ?? source?.parent ?? mobile.serial;
    const carried = [...containerChildrenRecursive(world, packSerial)];
    const matches = (item, material) => {
      if (material.definitionId === 'ruby') return isRuby(item);
      if (item.definitionId === material.definitionId) return true;
      const artId = Number(item.artId ?? item.itemId);
      if (material.definitionId === 'blank-scroll') {
        // Accept both our scribe's parchment and ServUO BlankScroll. Written
        // scrolls and introduction letters can share the same artwork.
        const key = item.definitionId || item.tagId;
        return item.category === 'blank-scroll' || key === 'scroll-blank' || key === 'BlankScroll'
          || (!key && !item.script && (artId === material.artId || artId === 0x0EF3)
            && (!item.name || /^(a )?blank scrolls?$/i.test(item.name)));
      }
      return artId === material.artId && !item.script;
    };
    if (!admin) {
      const missing = requirements.filter((material) => carried
        .filter((item) => matches(item, material))
        .reduce((sum, item) => sum + Math.max(1, item.amount | 0), 0) < material.amount);
      if (missing.length) {
        const result = { ok: false, errors: [`Scribing requires ${missing
          .map((material) => `${material.amount} ${material.name}`)
          .join(', ')}.`] };
        this._sendResult(state, requestId, result);
        return result;
      }
    }
    const scroll = game?.mobile?.giveItem?.(mobile, {
      definitionId: 'custom-spell-scroll', artId: 0x1F2D,
      name: `Schema Scroll: ${draft.name} · ${draft.creatorName ?? 'Unknown'} #${draft.spellId}${draft.studyAllowed ? ' [Study]' : ''}`,
      author:draft.creatorName, hue: 0x0481,
      script: 'custom-spell-scroll', customSpellId: draft.spellId,
      stackable: false, weight: 1,
    });
    if (!scroll) {
      const result = { ok: false, errors: ['The scroll could not be placed in your backpack.'] };
      this._sendResult(state, requestId, result);
      return result;
    }
    if (!admin) {
      // Consume only after the output scroll exists, and only after the full
      // bill was verified. This makes the transaction atomic from a player's
      // perspective and supports costs spread across multiple stacks/bags.
      for (const material of requirements) {
        let remaining = material.amount;
        for (const item of carried) {
          if (remaining <= 0 || !matches(item, material)) continue;
          const have = Math.max(1, item.amount | 0);
          const take = Math.min(have, remaining);
          remaining -= take;
          if (take >= have) {
            game.item?.destroy?.(item);
            if (world.items?.has?.(item.serial)) destroyItem(world, item.serial);
            const packet = state.ctx?.protocol?.removeEntity?.(item.serial) ?? removeEntity(item.serial);
            if (packet) state.send?.(packet);
          } else {
            item.amount = have - take;
            const packet = state.ctx?.protocol?.containerContentUpdate?.(item, item.parent ?? packSerial)
              ?? containerContentUpdate(item, item.parent ?? packSerial);
            if (packet) state.send?.(packet);
          }
        }
      }
    }
    const result = {
      ok: true, scribed: true, draft, scrollSerial: scroll.serial,
      progression: profile,
    };
    this._sendResult(state, requestId, result);
    return result;
  }

  dispose() {
    for (const definition of this._registered.values()) unregisterSpell(definition.id, definition);
    this._registered.clear();
    this._sessions.clear();
  }
}
