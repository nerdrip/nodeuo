// Tokuno Sky Garden — bonsai + cherry blossom economy.
//
// ServUO `Engines/Plants/Sky Garden`: an open-air courtyard on Makoto-Jima
// where players grow bonsai/sakura trees in special pot variants. Each
// tree yields a bonsai item every 24h. Players can trade bonsai for
// `tokuno-pigments` via a Sky Garden Master NPC.
//
// We layer on top of the existing pot-plants system (apps/scripts/src/
// items/pot-plants.js). New species are added to a shared registry +
// hooked into the existing `[plant pot` flow. The Sky Garden Master
// NPC is spawned via this script on boot at the canonical coords.

// Sky Garden center + bonsai species + economy ratios —
// `data/world/spawns/tokuno-sky-garden.json`.
import { readContentJSON } from '../_content-layers.js';
import path from 'node:path';
import url from 'node:url';
import { createItem, destroyItemBySerial } from '../_items.js';
import { findBackpack, packItems } from '../_inventory.js';
import { allMobiles, nearbyItems, nearbyMobiles } from '../_spatial.js';
import { canCreateMobile, createMobile, destroyMobileBySerial } from '../_mobiles.js';
import { registerWorldContentSeed } from '../_world-content.js';
import { mobileBySerial } from '../_entities.js';
import { applyNpcOutfit, broadcastNpc, hasNpcClothing } from '../npcs/vendors/_spawn.js';

const __HERE = path.dirname(url.fileURLToPath(import.meta.url));
const __DATA = path.resolve(__HERE, '../data/world/spawns/tokuno-sky-garden.json');

let __CFG = {
  center: { x: 800, y: 1213, z: 25, map: 4 },
  harvestIntervalMs: 86_400_000, turnInRatio: 5, bonsaiSpecies: [],
};
try { __CFG = { ...__CFG, ...readContentJSON(__DATA) }; }
catch (e) { console.warn('[sky-garden] load failed:', e.message); }

const SKY_GARDEN_CENTER   = __CFG.center;
const BONSAI_SPECIES      = __CFG.bonsaiSpecies;
const HARVEST_INTERVAL_MS = __CFG.harvestIntervalMs;
const TURN_IN_RATIO       = __CFG.turnInRatio;

function placeMaster(api) {
  if (!canCreateMobile(api, api.world)) return null;
  try {
    const npc = createMobile(api, api.world, {
      name: 'Sky Garden Master',
      body: 0x0191, hue: 0x481,
      x: SKY_GARDEN_CENTER.x, y: SKY_GARDEN_CENTER.y, z: SKY_GARDEN_CENTER.z,
      map: SKY_GARDEN_CENTER.map,
      hp: 200, hpMax: 200, str: 100, dex: 50, int: 100,
      notoriety: 2,                        // Townfolk (yellow)
      kind: 'sky-garden-master',
    });
    if (npc) {
      npc._skyGardenMaster = true;
      npc.flags = (npc.flags | 0) | 0x10;          // frozen
    }
    return npc;
  } catch (e) {
    api.log?.(`[sky-garden] master spawn threw: ${e.message}`);
    return null;
  }
}

export default function register(api) {
  if (!api.commands || !api.world) return () => {};

  let canonicalMaster = null;
  const applyMaster = (opts = {}) => {
    if (opts.facets && !opts.facets.includes(SKY_GARDEN_CENTER.map)) return { added: 0 };
    canonicalMaster = [...nearbyMobiles(api, SKY_GARDEN_CENTER, null, 0)].find((mobile) =>
      (mobile._skyGardenMaster || mobile.kind === 'sky-garden-master') &&
      mobile.name === 'Sky Garden Master' && mobile.map === SKY_GARDEN_CENTER.map &&
      mobile.x === SKY_GARDEN_CENTER.x && mobile.y === SKY_GARDEN_CENTER.y &&
      mobile.z === SKY_GARDEN_CENTER.z);
    const added = canonicalMaster ? 0 : 1;
    canonicalMaster ??= placeMaster(api);
    if (canonicalMaster) {
      canonicalMaster._skyGardenMaster = true;
      canonicalMaster._worldContentSeed = 'sky-garden-master';
      if (!hasNpcClothing(api, canonicalMaster)) applyNpcOutfit(api, canonicalMaster, 'mage');
      if (added) broadcastNpc(api, canonicalMaster);
    }
    return { added: canonicalMaster ? added : 0, failed: canonicalMaster ? 0 : 1 };
  };
  const removeMaster = (opts = {}) => {
    if (opts.facets && !opts.facets.includes(SKY_GARDEN_CENTER.map)) return { removed: 0 };
    const serials = new Set();
    for (const mobile of allMobiles(api)) {
      if (mobile._worldContentSeed === 'sky-garden-master' ||
          (mobile.name === 'Sky Garden Master' && mobile.kind === 'sky-garden-master' &&
           mobile.map === SKY_GARDEN_CENTER.map && mobile.x === SKY_GARDEN_CENTER.x &&
           mobile.y === SKY_GARDEN_CENTER.y)) serials.add(mobile.serial >>> 0);
    }
    if (canonicalMaster) serials.add(canonicalMaster.serial >>> 0);
    let removed = 0;
    for (const serial of serials) {
      try { if (mobileBySerial(api, serial)) { destroyMobileBySerial(api, serial); removed++; } }
      catch (error) { api.log?.(`[sky-garden] master remove failed: ${error.message}`); }
    }
    canonicalMaster = null;
    return { removed };
  };
  const unregisterSeed = registerWorldContentSeed(api, 'sky-garden-master', {
    apply: applyMaster,
    remove: removeMaster,
  });
  if (api.world._createWorldDone !== false) {
    (api.lifecycle?.setImmediate ?? setImmediate)(applyMaster);
  }

  api.commands.register({
    name: 'skygarden',
    help: '[skygarden list|harvest|turnin — Tokuno Sky Garden bonsai economy.',
    access: 'Player',
    run(ctx) {
      const sub = String(ctx.args[0] ?? '').toLowerCase();
      const mob = ctx.sender;

      if (sub === 'list') {
        ctx.state.sendSystemMessage?.('Sky Garden bonsai species:');
        for (const sp of BONSAI_SPECIES) {
          ctx.state.sendSystemMessage?.(
            `  ${sp.key.padEnd(16)} — ${sp.name} (fame ${sp.fame})`,
          );
        }
        ctx.state.sendSystemMessage?.(
          `Bring ${TURN_IN_RATIO} bonsai to the Sky Garden Master (Makoto-Jima ${SKY_GARDEN_CENTER.x},${SKY_GARDEN_CENTER.y}) for 1 Greater Pigment.`,
        );
        return;
      }

      if (sub === 'harvest') {
        // Find a bonsai tree the user owns within 4 tiles.
        let target = null;
        for (const it of nearbyItems(api, mob, 4)) {
          if (!it._skyGardenTree) continue;
          if (it.map !== mob.map) continue;
          if (it._skyGardenOwner !== mob.serial) continue;
          const d = Math.max(Math.abs(it.x - mob.x), Math.abs(it.y - mob.y));
          if (d > 4) continue;
          target = it; break;
        }
        if (!target) {
          ctx.state.sendSystemMessage?.('Stand next to one of your bonsai trees.');
          return;
        }
        const last = target._skyGardenLastHarvestAt ?? 0;
        const due = last + HARVEST_INTERVAL_MS;
        if (Date.now() < due) {
          const hrs = Math.ceil((due - Date.now()) / 3_600_000);
          ctx.state.sendSystemMessage?.(`Not ready — next harvest in ~${hrs}h.`);
          return;
        }
        const species = BONSAI_SPECIES.find((s) => s.key === target._skyGardenSpecies)
                      ?? BONSAI_SPECIES[0];
        try {
          const item = api.game?.mobile?.giveItem?.(mob, {
            itemId: species.itemId, hue: species.hue, name: species.name,
            movable: true, weight: 1,
          });
          if (!item) { ctx.state.sendSystemMessage?.('No backpack.'); return; }
          if (item) {
            item._skyGardenBonsai = true;
            item._skyGardenSpecies = species.key;
            target._skyGardenLastHarvestAt = Date.now();
            ctx.state.sendSystemMessage?.(`You harvest a ${species.name}.`);
          }
        } catch (e) { api.log?.(`[sky-garden] harvest threw: ${e.message}`); }
        return;
      }

      if (sub === 'turnin') {
        // Must stand within 4 tiles of the Sky Garden Master.
        const master = [...nearbyMobiles(api, mob, null, 4)]
          .find((m) => m._skyGardenMaster && m.map === mob.map &&
                       Math.max(Math.abs(m.x - mob.x), Math.abs(m.y - mob.y)) <= 4);
        if (!master) {
          ctx.state.sendSystemMessage?.(`Stand at the Sky Garden Master (Makoto-Jima ${SKY_GARDEN_CENTER.x},${SKY_GARDEN_CENTER.y}).`);
          return;
        }
        const pack = findBackpack(api, mob);
        if (!pack) { ctx.state.sendSystemMessage?.('No backpack.'); return; }
        const bonsai = [...packItems(api, mob)]
          .filter((it) => it._skyGardenBonsai)
          .slice(0, TURN_IN_RATIO);
        if (bonsai.length < TURN_IN_RATIO) {
          ctx.state.sendSystemMessage?.(`You need ${TURN_IN_RATIO} bonsai — you have ${bonsai.length}.`);
          return;
        }
        const pigment = api.game?.mobile?.giveItem?.(mob, {
          itemId: 0x4007, hue: 0x47E, name: 'greater pigments of Tokuno',
          movable: true, weight: 1,
        });
        if (!pigment) {
          ctx.state.sendSystemMessage?.('Unable to deliver the pigments. You keep your bonsai.');
          return;
        }
        pigment.tokunoArtifact = true;
        for (const b of bonsai) destroyItemBySerial(api, b.serial);
        ctx.state.sendSystemMessage?.(
          `The Sky Garden Master accepts your ${TURN_IN_RATIO} bonsai and grants Greater Pigments of Tokuno.`,
        );
        return;
      }

      // No sub → admin spawn for a sky garden tree.
      const access = ctx.state?.account?.accessLevel ?? 'Player';
      if (access !== 'GM' && access !== 'Admin') {
        ctx.state.sendSystemMessage?.('Usage: [skygarden list|harvest|turnin');
        return;
      }
      const speciesKey = sub;
      const sp = BONSAI_SPECIES.find((s) => s.key === speciesKey);
      if (!sp) {
        ctx.state.sendSystemMessage?.('Usage: [skygarden <species>  (GM)');
        for (const s of BONSAI_SPECIES) ctx.state.sendSystemMessage?.(`  ${s.key}`);
        return;
      }
      try {
        const tree = createItem(api, api.world, {
          itemId: sp.itemId, hue: sp.hue, name: `${sp.name} (tree)`,
          x: mob.x, y: mob.y, z: mob.z, map: mob.map ?? 1,
          movable: false,
        });
        if (tree) {
          tree._skyGardenTree = true;
          tree._skyGardenSpecies = sp.key;
          tree._skyGardenOwner = mob.serial;
          tree._skyGardenLastHarvestAt = 0;
          ctx.state.sendSystemMessage?.(`A ${sp.name} tree appears.`);
        }
      } catch (e) {
        ctx.state.sendSystemMessage?.(`Tree spawn failed: ${e.message}`);
      }
    },
  });

  return () => {
    unregisterSeed();
    api.commands.unregister('skygarden');
  };
}
