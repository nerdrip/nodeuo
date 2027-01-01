// Quest-chain NPC bindings — when a player double-clicks a quest-giver
// (Uzeraan / Mardoth / Sandra / Emino / etc.), the matching chain from
// data/world/quest-chains.json is offered or its current stage status shown.

import { readContentJSON } from '../../_content-layers.js';
import path from 'node:path';
import url from 'node:url';
import { actorId } from '../../quests/_quest-places.js';
import { offerExchange } from '../../quests/_chain-handins.js';

const HERE = path.dirname(url.fileURLToPath(import.meta.url));
const CHAINS_DATA = path.resolve(HERE, '../../data/world/quest-chains.json');

let CHAINS = {};
try { CHAINS = readContentJSON(CHAINS_DATA); } catch { /* optional */ }

// Map NPC name → chain ID. Built from the chain.giver field.
const NPC_TO_CHAIN = {};
for (const [id, def] of Object.entries(CHAINS)) {
  (NPC_TO_CHAIN[def.giver] ??= []).push(id);
  // Also bind common aliases (Sage Humbolt for chain stages, etc.)
}

// Pretty NPC name → quest-giver tag (the canonical key used in JSON).
// Mirrors what scripts/npcs/templates/regional-npcs.js + townspeople.js
// register. Add aliases here as new chain givers are introduced.
const NAME_TO_GIVER = {
  'the Red Solen Queen':        'red-solen-queen-npc',
  'the Black Solen Queen':      'black-solen-queen-npc',
  'Uzeraan':                    'uzeraan',
  'Sandra':                     'sandra-of-trinsic',
  'Old Joh':                    'old-joh',
  'Emino':                      'emino',
  'Daimyo Tao':                 'daimyo-tao',
  'Sir Berran':                 'sir-berran',
  'Felean':                     'felean',
  'Hareus':                     'hareus',
  'Dr. Voltz':                  'dr-voltz',
  'Old Witch Hilde':            'old-witch-hilde',
  'Antiquarian Linus':          'antiquarian-linus',
  'Salty Pete':                 'salty-pete',
  'Elder Celcamoine':           'elder-celcamoine',
  'Elder Treefellow':           'elder-treefellow',
  'Wandering Naturalist':       'wandering-naturalist',
  'Stable Master Merivin':      'stable-master-merivin',
  'Wanderer of Virtues':        'wanderer-of-virtues',
  'High Mage Apollo':           'high-mage-apollo',
  'Scholar of Solen':           'scholar-of-solen',
  'Necromancer Mardoth':        'necromancer-mardoth',
};

export default function register(api) {
  if (!api.events) return () => {};

  function handler(ev) {
    const player = ev.player ?? ev.sender;
    const npc = ev.target;
    if (!player?.client || !npc || npc.isPlayer || npc.client || npc.hidden || npc.controlMaster
      || (player.nodeUOWorldLayer || 'base') !== (npc.nodeUOWorldLayer || 'base')
      || player.ghost || Math.abs((player.z ?? 0) - (npc.z ?? 0)) > 16
      || player.map !== npc.map || Math.max(Math.abs(npc.x-player.x),Math.abs(npc.y-player.y)) > 2) return;
    const tag = npc.definitionId ?? npc.kind;
    const giverTag = actorId(npc) ?? NAME_TO_GIVER[npc.name] ?? tag;
    const sys = api.systems?.questChains;
    if (giverTag) sys?.recordTalk?.(player, giverTag);
    if (npc.kind && npc.kind !== giverTag) sys?.recordTalk?.(player, npc.kind);
    if (!giverTag) return;
    if (offerExchange(api,player,npc,tag)) return;
    const available = NPC_TO_CHAIN[giverTag];
    if (!Array.isArray(available)) return;
    const chainId = available.find(id => {
      const progress = sys?.status?.(player,id);
      return progress && !progress.completed;
    }) ?? available.find(id=>!sys?.status?.(player,id)) ?? available[0];
    const def = CHAINS[chainId];
    const prog = sys?.status?.(player, chainId);
    const lines = [`${npc.name}: "${def.intro}"`];
    if (!prog) {
      lines.push(`  → Use [chain start ${chainId} to accept.`);
    } else if (prog.completed) {
      lines.push('  "You have already proven yourself in this trial."');
    } else {
      const stage = def.stages[prog.stage];
      lines.push(`  Active stage: ${stage?.title ?? '?'}`);
      lines.push(`  Use [chain status ${chainId} for objectives.`);
    }
    for (const l of lines) player.client.sendSystemMessage(l);
  }

  api.events.on?.('mob:doubleclick', handler);
  api.events.on?.('mobile:doubleclick', handler);

  return () => {
    api.events.off?.('mob:doubleclick', handler);
    api.events.off?.('mobile:doubleclick', handler);
  };
}
