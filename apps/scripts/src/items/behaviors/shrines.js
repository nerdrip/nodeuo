// PHASE BV — Shrine lifecycle script + `[shrine` admin command.
//
// onWalkOn: ghost steps on the shrine → instant resurrect.
// onUse:    ghost double-clicks the shrine → resurrect (accessibility).
//
// Both paths call `resurrectAtShrine`, which delegates to corpse.js
// and applies the shrine's HP / mana / stam policy.

import { allItems, sendToClientsNear } from '../../_spatial.js';
import { canCreateItem, destroyItemBySerial } from '../../_items.js';

/**
 * Canonical UO shrines. Coordinates copied from ServUO `Scripts/Items/
 * Decorative/Shrine*.cs`. Loaded once per server boot inside the script
 * disposer scope so a hot-reload re-spawns them at the same spots.
 */
export const SHRINES = [
  { name: 'Spirituality', x: 1738, y: 2967 },
  { name: 'Compassion',   x: 1858, y: 873  },
  { name: 'Valor',        x: 2491, y: 3930 },
  { name: 'Honor',        x: 4264, y: 564  },
  { name: 'Honesty',      x: 4209, y: 562  },
  { name: 'Justice',      x: 1300, y: 630  },
  { name: 'Sacrifice',    x: 1606, y: 2490 },
  { name: 'Humility',     x: 4274, y: 3697 },
];

export function placeCanonicalShrines(api, { facets, restoreOnly } = {}) {
  if (facets && !facets.includes(1)) return { added: 0, skipped: 0 };
  const shrines = api.systems?.shrines;
  if (!shrines || !canCreateItem(api, api.world)) return { added: 0, skipped: SHRINES.length };
  let added = 0;
  let skipped = 0;
  const present = new Set();
  for (const item of allItems(api)) {
    if (item.script !== 'shrine' || item.map !== 1 || item.parent != null) continue;
    const cfg = SHRINES.find(s => item.x === s.x && item.y === s.y);
    if (!cfg) continue;
    // Legacy shrines saved their name but omitted the runtime shrine object.
    if (!item.shrine && item.name === `Shrine of ${cfg.name}`) item.shrine = { name: cfg.name, fullRestore: false };
    if (item.shrine?.name === cfg.name) present.add(cfg.name);
  }
  if (restoreOnly) return { added, skipped: present.size };
  for (const cfg of SHRINES) {
    if (present.has(cfg.name)) { skipped++; continue; }
    shrines.placeShrine(api, api.world, cfg);
    added++;
  }
  return { added, skipped };
}

export function deleteCanonicalShrines(api, { facets } = {}) {
  if (facets && !facets.includes(1)) return { removed: 0 };
  const names = new Set(SHRINES.map((entry) => entry.name));
  const victims = [...allItems(api)]
    .filter((item) => item.map === 1 && item.script === 'shrine' && names.has(item.shrine?.name))
    .map((item) => item.serial);
  for (const serial of victims) destroyItemBySerial(api, serial);
  return { removed: victims.length };
}

export default function register(api) {
  if (!canCreateItem(api, api.world)) return () => {};
  const shrines = api.systems?.shrines;
  if (!shrines) {
    api.log?.('shrines: shrine system unavailable');
    return () => {};
  }

  function visitHumility(item, player) {
    if (!player?.client || player.ghost || item.parent != null || item.shrine?.name !== 'Humility'
      || item.map !== player.map || Math.max(Math.abs(item.x - player.x), Math.abs(item.y - player.y)) > 2
      || Math.abs(item.z - player.z) > 16) return false;
    const visited = api.systems?.questChains?.recordVisit?.(player, 'shrine-of-humility');
    if (!visited?.length) return false;
    player.client.sendSystemMessage?.('You reflect on humility. Use [chain advance cloak-of-humility.');
    return true;
  }

  api.itemScripts?.register?.({
    name: 'shrine',
    onUse(world, item, user) {
      if (visitHumility(item, user)) return true;
      if (!user?.ghost) {
        user?.client?.sendSystemMessage?.('The shrine accepts only the dead.');
        return true;
      }
      const ok = shrines.resurrectAtShrine(world, api.corpse, user, item);
      if (ok) {
        user.client?.sendSystemMessage?.(`The shrine of ${item.shrine?.name ?? 'Light'} restores you.`);
      } else {
        user.client?.sendSystemMessage?.('You must be near the shrine.');
      }
      return true;
    },
    onWalkOn(world, item, mob) {
      if (!mob?.ghost) { visitHumility(item, mob); return; }
      const ok = shrines.resurrectAtShrine(world, api.corpse, mob, item);
      if (ok) {
        mob.client?.sendSystemMessage?.(`The shrine of ${item.shrine?.name ?? 'Light'} restores you.`);
      }
    },
  });

  // Rebind legacy metadata after a partial import without placing missing
  // shrines until the stage is explicitly selected.
  const placed = placeCanonicalShrines(api, { restoreOnly: api.world?._createWorldDone === false });
  if (placed.added) api.log?.(`shrines: placed ${placed.added} new shrines`);

  // Admin: `[shrine <Name>` drops a custom shrine at sender's feet.
  if (api.commands) {
    api.commands.register({
      name: 'shrine',
      help: '[shrine <name> — place a resurrection shrine at your feet',
      access: 'GameMaster',
      run(ctx, args) {
        const name = (args[0] ?? 'Custom').replace(/[^A-Za-z0-9]/g, '');
        const item = shrines.placeShrine(api, api.world, {
          name, x: ctx.sender.x, y: ctx.sender.y, z: ctx.sender.z, map: ctx.sender.map,
          fullRestore: true,
        });
        const wi = api.protocol?.worldItemSA?.({
          serial: item.serial, itemId: item.itemId, hue: item.hue,
          amount: 1, x: item.x, y: item.y, z: item.z,
        });
        if (wi) sendToClientsNear(api, item, wi);
        ctx.state.sendSystemMessage(`Shrine of ${name} placed.`);
      },
    });
  }

  return () => {
    api.commands?.unregister('shrine');
  };
}
