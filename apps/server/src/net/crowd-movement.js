// In a dense view, even two steps per second per actor can exceed the
// default NodeUO position rate. Keep small encounters on the immediate path.
export const crowdedView = state => state._visibleMobiles?.size >= 24;

// Only Classic position deltas of already visible bystanders enter this
// buffer. Keep every step, in order, and drain before any other packet.
export function queueClassicMove(state, packet) {
  if (!state._classicMoves) {
    const now = performance.now();
    const remaining = (state._classicMoveAt ?? 0) - now;
    if (remaining <= 0) {
      // A single moving actor among idle spectators still sends immediately.
      state._classicMoveAt = now + 25;
      return false;
    }
    state._classicMoves = [];
    state._classicMoveTimer = setTimeout(() => {
      try { flushClassicMoves(state); }
      catch { state.close('movement write failed'); }
    }, Math.ceil(remaining));
    state._classicMoveTimer.unref?.();
  }
  state._classicMoves.push(new Uint8Array(packet));
  if (state._classicMoves.length === 32) flushClassicMoves(state);
  return true;
}

export function flushClassicMoves(state, discard = false) {
  const moves = state._classicMoves;
  if (!moves) return;
  state._classicMoves = null;
  clearTimeout(state._classicMoveTimer);
  state._classicMoveTimer = null;
  if (discard || state.ws.readyState !== 1) return;
  state._classicMoveAt = performance.now() + 25;
  state.sendBatch(moves, true);
}
