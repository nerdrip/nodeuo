import { crowdPressure, priorityMobile } from './crowd-policy.js';

// In a dense view, even two steps per second per actor can exceed the
// default NodeUO position rate. Keep small encounters on the immediate path.
export const crowdedView = state => state._visibleMobiles?.size >= 24;

const NORMAL_MS = 25;
const DISTANT_MS = [35, 42, 50];

function movementWindow(state, packet) {
  const pressure = crowdPressure(state);
  if (pressure < 0) return NORMAL_MS;
  // NetState admits only complete 17-byte MobileMoving (0x77) packets.
  const serial = ((packet[1] << 24) | (packet[2] << 16) | (packet[3] << 8) | packet[4]) >>> 0;
  const x = (packet[7] << 8) | packet[8], y = (packet[9] << 8) | packet[10];
  const actor = state.ctx?.world?.mobiles?.get?.(serial);
  return priorityMobile(state, serial, x, y, actor, packet[15], Date.now()) ? NORMAL_MS : DISTANT_MS[pressure];
}

// Only Classic position deltas of already visible bystanders enter this
// buffer. Keep every step, in order, and drain before any other packet.
export function queueClassicMove(state, packet) {
  const moves = state._classicMoves;
  if (moves) {
    moves.push(new Uint8Array(packet));
    if (moves.length === 32) {
      flushClassicMoves(state);
      return true;
    }
    // A queued priority step already has the shortest possible window.
    if (state._classicMoveWindow === NORMAL_MS) return true;
  }
  const windowMs = movementWindow(state, packet);
  if (moves && windowMs >= state._classicMoveWindow) return true;
  // Anchor every deadline to the last write. A nearby step may accelerate
  // queued distant steps, but can never overtake them or extend their wait.
  const now = performance.now();
  const remaining = (state._classicMoveSentAt ?? -Infinity) + windowMs - now;
  if (remaining <= 0) {
    if (moves) flushClassicMoves(state);
    else state._classicMoveSentAt = now;
    return !!moves;
  }
  if (moves) clearTimeout(state._classicMoveTimer);
  else state._classicMoves = [new Uint8Array(packet)];
  state._classicMoveWindow = windowMs;
  state._classicMoveTimer = setTimeout(() => {
    try { flushClassicMoves(state); }
    catch { state.close('movement write failed'); }
  }, Math.ceil(remaining));
  state._classicMoveTimer.unref?.();
  return true;
}

export function flushClassicMoves(state, discard = false) {
  const moves = state._classicMoves;
  if (!moves) return;
  state._classicMoves = null;
  clearTimeout(state._classicMoveTimer);
  state._classicMoveTimer = null;
  if (discard || state.ws.readyState !== 1) return;
  state._classicMoveSentAt = performance.now();
  state.sendBatch(moves, true);
}
