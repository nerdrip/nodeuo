import { NODEUO_JSON_BATCH_MAX_MESSAGES, NODEUO_JSON_MAX_BYTES } from '@uo/nodeuo-protocol';

// Consecutive damage events for an opted-in WebSocket can share the
// existing protocol.batch frame. Flush before any intervening UO or JSON
// write. A synchronous burst never waits for a timer or another world tick.
const MAX_EVENTS = Math.min(32, NODEUO_JSON_BATCH_MAX_MESSAGES);
const MAX_BYTES = Math.min(16 * 1024, NODEUO_JSON_MAX_BYTES);

export function flushCombatFrames(state) {
  const batch = state._combatFrames;
  if (!batch) return;
  state._combatFrames = null;
  const count = batch.rows.length;
  const text = count === 1 ? batch.rows[0] : '[' + batch.rows.join(',') + ']';
  if (!state._writeNodeUOText(text, batch.bytes, count)) state.nodeUOJsonStats.dropped += count;
}

// The first message can still go out as an ordinary single envelope.
// Adding a second one costs two array delimiters and the first comma.
export function combatFrameCost(state, bytes) {
  const batch = state._combatFrames;
  if (!batch) return bytes;
  const cost = bytes + (batch.rows.length === 1 ? 3 : 1);
  if (batch.bytes + cost <= MAX_BYTES) return cost;
  flushCombatFrames(state);
  return bytes;
}

export function enqueueCombatFrame(state, text, cost) {
  const batch = state._combatFrames ??= { rows: [], bytes: 0 };
  batch.rows.push(text);
  batch.bytes += cost;
  if (batch.rows.length >= MAX_EVENTS || batch.bytes >= MAX_BYTES) {
    flushCombatFrames(state);
  } else if (!state._combatFlushScheduled) {
    state._combatFlushScheduled = true;
    queueMicrotask(() => {
      state._combatFlushScheduled = false;
      try { flushCombatFrames(state); }
      catch { state.close('combat frame write failed'); }
    });
  }
}
