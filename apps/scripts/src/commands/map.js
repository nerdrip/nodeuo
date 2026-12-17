// `[map` — blank-map pin editor commands.
//
//   [map                 → emit MapPinEditorGump sentinel for a blank
//                          map item in your pack (or spawns one if absent)
//   [map pins            → same as above (alias)
//   [map pin add <x> <y> <label>  — append a pin (called by client gump)
//   [map pin del <idx>            — remove a pin by 0-indexed position
//   [map pin clear                — wipe all pins
//
// Pins live as `item._mapPins = [{ x, y, label }]` (max 50). Persisted
// via the normal item save loop.

const MAP_ITEM_ID = 0x14EB;       // blank-map graphic.
const MAX_PINS = 50;
const CANVAS_W = 320;
const CANVAS_H = 320;

import { childrenOf, findBackpack } from '../_inventory.js';

function findBlankMap(api, sender) {
  const pack = findBackpack(api, sender);
  if (!pack) return null;
  for (const it of childrenOf(api, pack)) {
    if (it?.itemId === MAP_ITEM_ID && !it._atlas && (it.playerMap ||
        it.definitionId === 'cartographer-paper' || (!it.script && !it.tagId && !it.definitionId &&
          !it.hue && /^(?:a )?blank map$/i.test(it.name)))) return it;
  }
  return null;
}

function spawnBlankMap(api, sender) {
  return api.game?.mobile?.giveItem?.(sender, {
    itemId: MAP_ITEM_ID,
    name: 'a blank map',
    accountBound: true, stackable: false,
  }, { randomGrid: true });
}

function emitGump(ctx, item) {
  const pins = (item._mapPins ?? []).slice(0, MAX_PINS);
  if (!ctx.state?.supportsNodeUO?.('ui.rich-gumps')) {
    ctx.state.sendSystemMessage?.(`Map pins (${pins.length}/${MAX_PINS}):`);
    pins.forEach((pin, index) => ctx.state.sendSystemMessage?.(
      `${index}: ${pin.label || 'Pin'} at ${pin.x},${pin.y}`));
    ctx.state.sendSystemMessage?.('Edit with [map pin add <x> <y> <label>, [map pin del <index>, or [map pin clear.');
    return;
  }
  const rows = pins.map((p) =>
    `${p.x | 0}|${p.y | 0}|${(p.label ?? '').replace(/[|;]/g, '_')}`,
  ).join(';');
  const payload = [
    (item.serial >>> 0).toString(16),
    CANVAS_W, CANVAS_H, rows,
  ].join('||');
  ctx.state.sendSystemMessage?.(`@@OPEN_MAPPINS_GUMP@@${payload}`);
}

export default function register(api) {
  if (!api.commands || !api.game?.mobile?.giveItem) return () => {};

  api.commands.register({
    name: 'map',
    help: '[map [pins | pin add <x> <y> <label> | pin del <idx> | pin clear]',
    access: 'Player',
    run(ctx, args) {
      const sender = ctx.sender;
      if (!sender) return;
      if (sender.ghost || sender.dead || sender.isDead || (sender.hp ?? 1) <= 0) {
        ctx.state._editingMap = 0;
        ctx.state.sendSystemMessage?.('You cannot edit a map while dead.');
        return;
      }
      const sub = String(args?.[0] ?? '').toLowerCase();

      // Bare `[map` or `[map pins` opens the editor.
      if (sub === '' || sub === 'pins' || sub === 'gump') {
        let item = findBlankMap(api, sender);
        if (!item) item = spawnBlankMap(api, sender);
        if (!item) {
          ctx.state.sendSystemMessage?.('Failed to spawn a blank map.');
          return;
        }
        item.playerMap = true;
        ctx.state._editingMap = item.serial;
        api.world.mutationJournal?.queue(item.serial, undefined, 'item');
        emitGump(ctx, item);
        return;
      }

      if (sub === 'pin') {
        const op = String(args[1] ?? '').toLowerCase();
        const item = findBlankMap(api, sender);
        if (!item) {
          ctx.state.sendSystemMessage?.('No blank map in your pack.');
          return;
        }
        item.playerMap = true;
        item._mapPins ??= [];
        const dirty = () => api.world.mutationJournal?.queue(item.serial, undefined, 'item');
        if (op === 'add') {
          if (item._mapPins.length >= MAX_PINS) {
            ctx.state.sendSystemMessage?.('Map is full.');
            return;
          }
          const x = Number(args[2]);
          const y = Number(args[3]);
          const label = (args.slice(4).join(' ').trim() || `Pin ${item._mapPins.length + 1}`)
            .replace(/[\x00-\x1f\x7f]/g, ' ').slice(0, 40);
          if (!Number.isInteger(x) || !Number.isInteger(y)
              || x < 0 || x >= CANVAS_W || y < 0 || y >= CANVAS_H) {
            ctx.state.sendSystemMessage?.('Map coordinates must be whole numbers from 0 to 319.');
            return;
          }
          item._mapPins.push({ x, y, label });
          dirty();
          ctx.state.sendSystemMessage?.(`Map pin added at ${x},${y}.`);
          return;
        }
        if (op === 'del') {
          const idx = Number(args[2]);
          if (!Number.isInteger(idx) || idx < 0 || idx >= item._mapPins.length) {
            ctx.state.sendSystemMessage?.('Bad pin index.');
            return;
          }
          item._mapPins.splice(idx, 1);
          dirty();
          ctx.state.sendSystemMessage?.('Map pin removed.');
          return;
        }
        if (op === 'clear') {
          item._mapPins = [];
          dirty();
          ctx.state.sendSystemMessage?.('All map pins cleared.');
          return;
        }
      }
    },
  });

  return () => api.commands.unregister('map');
}
