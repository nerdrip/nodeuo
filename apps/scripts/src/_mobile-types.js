// Compatibility definitions fill gaps in the native layer. An active
// override must not hide the source entry from the admin's reset action.
export function getDefaultMobile(registry, key) {
  return registry?.getDefault ? registry.getDefault(key) : registry?.get?.(key);
}

export function registerMobileTypes(api, rows) {
  const addedMonsters = [];
  const addedNpcs = [];
  for (const row of rows) {
    if (!row?.kind || row.role === 'player') continue;
    if (row.role === 'npc') {
      if (!getDefaultMobile(api.npcs, row.kind)) {
        api.npcs?.register?.({ ...row, behavior: row.behavior ?? 'wander' });
        addedNpcs.push(row.kind);
      }
      continue;
    }
    // MonsterRegistry resolves both kind and servuoClass aliases.  Skip an
    // existing authored record even when its kebab spelling differs.
    if (getDefaultMobile(api.monsters, row.kind) || getDefaultMobile(api.monsters, row.servuoClass)) continue;
    api.monsters?.register?.({
      ...row,
      behavior: row.behavior ?? (row.ai === 'mage' ? 'mage' : 'aggressive'),
      gold: row.gold ?? [Math.max(0, Math.floor(row.hp / 5)), Math.max(0, Math.floor(row.hp / 2))],
    });
    addedMonsters.push(row.kind);
  }
  api.log?.(`servuo-mobile-catalog: filled ${addedMonsters.length} monsters and ${addedNpcs.length} NPCs`);
  return () => {
    for (const kind of addedMonsters) api.monsters?.unregister?.(kind);
    for (const kind of addedNpcs) api.npcs?.unregister?.(kind);
  };
}
