import { runtimeGovernor } from '../systems/runtime-governor.js';

// Count the viewer's visible mobiles, never the shard population. The
// previous 24-mobile batching policy still governs ordinary busy scenes.
export function crowdPressure(state) {
  if (!(state._visibleMobiles?.size >= 64) || state.ctx?.config?.adaptiveCrowd === false) return -1;
  const pressure = runtimeGovernor.budgets.visibility.pressure;
  const pending = state.ws?.bufferedAmount ?? 0;
  const soft = state.backpressureLimits?.soft ?? Infinity;
  const rtt = state.roundTripMs ?? 0;
  const bandwidth = state.nodeUOJsonTransport ? state.nodeUOBandwidth?.pressure?.() : null;
  if (pressure === 'critical' || bandwidth === 'critical' || bandwidth === 'high'
      || pending >= soft * 0.8 || rtt >= 500) return 2;
  if (pressure === 'degraded' || bandwidth === 'moderate' || pending >= soft * 0.5 || rtt >= 250) return 1;
  return 0;
}

// Keep unknown coordinates on the original path. War mode, an active
// opponent and recent combat all matter even outside the close ring.
export function priorityMobile(state, serial, x, y, actor, flags, now) {
  const viewer = state.mobile;
  if (!viewer || serial === viewer.serial || serial === state.combatant
      || serial === viewer.combatant || (flags & 0x40)
      || actor?.combatant || actor?.client?.combatant || actor?._combatUntil > now
      || actor?.controlMaster === viewer.serial) return true;
  return !(Math.max(Math.abs(viewer.x - x), Math.abs(viewer.y - y)) > 8);
}
