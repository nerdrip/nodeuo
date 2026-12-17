import {
  EffectKind,
  computeOPLHash,
  graphicalEffect,
  huedEffect,
  objectProperties,
  oplInfo,
  questArrow,
  readOPLRequest,
} from '@uo/protocol';
import { NodeUOChannel, NodeUOChannelFlag, NodeUOChannelMessage } from '@uo/nodeuo-protocol';
import { nearbyClients } from '../../world/visibility.js';
import { sendNodeUOChannel } from './nodeuo-modern.js';
import { canQueryMobile, queryTarget } from './query-visibility.js';

function structuredEffect(params) {
  return {
    kind: 'graphic', type: params.kind ?? 0,
    sourceSerial: Number(params.from) >>> 0, targetSerial: Number(params.to) >>> 0,
    graphic: Number(params.itemId) & 0xffff,
    sx: params.fromX | 0, sy: params.fromY | 0, sz: params.fromZ | 0,
    tx: params.toX | 0, ty: params.toY | 0, tz: params.toZ | 0,
    speed: params.speed ?? 1, duration: params.duration ?? 0,
    fixed: params.fixedDirection ? 1 : 0, explode: params.explodes ? 1 : 0,
    hue: params.hue ?? 0, renderMode: params.renderMode ?? 0,
  };
}

// ---------------------------------------------------------------------------
// Object properties / tooltips — 0xD6.
//
// The client sends 0xD6 with a list of serials it wants property-lists for.
// We look them up via `state.ctx.propertyProvider(serial)` which returns
// `{entries, hash}`. Providers hang off sharedCtx; scripts register them.
// ---------------------------------------------------------------------------

/** @typedef {(serial:number, state:import('../net-state.js').NetState)=>({entries:Array<{cliloc:number,args?:string}>, hash?:number}|null)} PropertyProvider */

export function handleOPLRequest(state, pkt) {
  if (!state.ctx.propertyProvider) return;
  let req;
  try { req = readOPLRequest(pkt); }
  catch { return; }
  for (const serial of new Set(req.serials)) sendQueryProperties(state, serial);
}

/** BF/10 and D6 query the same object list. Shop stock can be virtual. */
export function sendQueryProperties(state, serial) {
  if (!state.mobile || !state.ctx.propertyProvider) return;
  if (!queryTarget(state, serial)) {
    const { world } = state.ctx;
    const shop = state._vendorSession;
    if (world?.items?.has(serial) || world?.mobiles?.has(serial)
        || !shop?.entries?.has(serial) || !canQueryMobile(state, world?.mobiles?.get(shop.vendorSerial))) return;
  }
  const result = state.ctx.propertyProvider(serial, state);
  if (!result) return;
  state.ctx.world?.observeProperties?.(state, serial);
  const hash = result.hash ?? computeOPLHash(result.entries);
  state.send(objectProperties({ serial, hash, entries: result.entries }));
}

export const properties = {
  /**
   * Register a global provider that maps `serial → {entries, hash?}`.
   * @param {Object} ctx  sharedCtx
   * @param {PropertyProvider} fn
   */
  setProvider(ctx, fn) { ctx.propertyProvider = fn; },

  /** Send an OPLInfo hash nudge to one client. */
  nudge(state, serial, hash) {
    state.ctx?.world?.markEntityProperties?.(serial);
    state.send(oplInfo(serial, hash));
  },

  /** Send a full 0xD6 packet to one client. */
  send(state, serial, entries) {
    const hash = computeOPLHash(entries);
    state.send(objectProperties({ serial, hash, entries }));
  },

  computeHash: computeOPLHash,
};

// ---------------------------------------------------------------------------
// Graphical effects.
// ---------------------------------------------------------------------------

export const effects = {
  EffectKind,
  /**
   * Play a graphical effect at `mob`'s position, broadcast to every nearby
   * client.
   */
  playAt(world, origin, { itemId, hue = 0, kind = EffectKind.Stationary, speed = 5, duration = 10, renderMode = 0 }) {
    const params = {
      kind, from: origin.serial ?? 0, to: origin.serial ?? 0,
      itemId, fromX: origin.x, fromY: origin.y, fromZ: origin.z,
      toX: origin.x, toY: origin.y, toZ: origin.z,
      speed, duration, hue, renderMode,
    };
    const usesHue = hue !== 0 || renderMode !== 0;
    const build = usesHue ? huedEffect : graphicalEffect;
    const bytes = build(params);
    for (const m of nearbyClients(world, origin, null, 24)) {
      const enhanced = sendNodeUOChannel(m.client, {
        channel: NodeUOChannel.Combat, namespace: 'nodeuo.effects',
        kind: NodeUOChannelMessage.Event, flags: NodeUOChannelFlag.LossTolerant,
        payload: structuredEffect(params),
      });
      if (!enhanced) m.client.send(bytes);
    }
  },

  // Fired after consuming ammunition, before the hit roll. Never publish
  // a hidden archer or a target outside the observer's update range.
  shoot(world, archer, target, ammoId) {
    const params = {
      kind: EffectKind.Moving, from: archer.serial, to: target.serial,
      fromX: archer.x, fromY: archer.y, fromZ: archer.z + 10,
      toX: target.x, toY: target.y, toZ: target.z + 8,
      itemId: ammoId === 0x1bfb ? 0x1bfe : 0x0f42, speed: 5, duration: 0,
    };
    for (const m of nearbyClients(world, archer, null, 24)) {
      if (canQueryMobile(m.client, archer) && canQueryMobile(m.client, target))
        effects.send(m.client, params);
    }
  },

  /** Send a single effect packet to one client. */
  send(state, params) {
    const usesHue = params.hue !== undefined || params.renderMode !== undefined;
    const enhanced = sendNodeUOChannel(state, {
      channel: NodeUOChannel.Combat, namespace: 'nodeuo.effects',
      kind: NodeUOChannelMessage.Event, flags: NodeUOChannelFlag.LossTolerant,
      payload: structuredEffect(params),
    });
    if (!enhanced) state.send((usesHue ? huedEffect : graphicalEffect)(params));
  },
};

// ---------------------------------------------------------------------------
// Quest arrow helper.
// ---------------------------------------------------------------------------

export const quest = {
  // ClassicUO keys each arrow by serial. High Seas uses Serial.MinusOne
  // for a location, and the same coordinates and serial to cancel it.
  show(state, x, y, serial = 0xffffffff) {
    if (state._questArrow && state._questArrow.serial !== serial) quest.hide(state);
    state._questArrow = { x, y, serial };
    state.send(questArrow({ active: true, ...state._questArrow }));
  },
  hide(state) {
    const target = state._questArrow ?? { x: -1, y: -1, serial: 0xffffffff };
    state._questArrow = null;
    state.send(questArrow({ active: false, ...target }));
  },
};
