// Keep the command, civic spawn and save/reload paths subscribed to the
// same words. Each NPC owns its list so scripts may extend it independently.
export function serviceKeywords(behavior) {
  if (behavior === 'banker') return ['bank', 'balance', 'withdraw', 'check'];
  if (behavior === 'healer') return ['heal', 'resurrect', 'resurrection'];
  return null;
}

export function listenForService(mob, behavior) {
  const keywords = serviceKeywords(behavior);
  if (!keywords) return false;
  mob._listensToSpeech = true;
  mob._speechKeywords = keywords;
  if (behavior === 'healer') mob.canHearGhosts = true;
  return true;
}

// Generic bindings in old worlds predate the specialised service AI.
// Explicit XML assignments and other scripted roles still take precedence.
export function assignedBehavior(mob) {
  const saved = mob.aiBehavior;
  if (!saved || typeof saved !== 'string') return null;
  if (saved === mob.xmlAiOverride) return saved;
  return saved === 'vendor' || saved === 'wander' ? null : saved;
}

// aiBehavior is serialized, the scheduler binding is not. Standalone
// [banker / [healer NPCs also need to work without a vendor registry row.
export function restoreService(api, mob, behavior) {
  if (mob.isPlayer || mob.client || mob.controlled) return false;
  const assigned = assignedBehavior(mob);
  if (assigned && assigned !== behavior) return false;
  listenForService(mob, behavior);
  if (api.ai?.attach && api.ai.bindings?.get?.(mob.serial)?.behavior !== behavior) {
    api.ai.attach(mob, behavior);
    mob.aiBehavior = behavior;
  }
  return true;
}
