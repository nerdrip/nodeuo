import { archiveNotice, extractedSource, readExtractedQuests } from './_extracted.js';

import { registerChronicles } from './_chronicles.js';

export default function register(api) {
  // Classic has a different registry, objective schema and progress store.
  // Its facade.has(id) must never suppress an ML definition of the same name.
  const ml = api.mlQuests ?? api.systems?.mlQuests;
  if (!ml?.registerQuest) return () => {};
  const catalog = readExtractedQuests(api);
  const installed = [];
  for (const q of catalog) {
    const prior = ml.getQuest?.(q.id);
    if (prior && prior.sourcePath !== extractedSource) continue;
    try {
      const current = prior ? ml.replaceQuest(q) : ml.registerQuest(q);
      if (current) installed.push(current);
    } catch (error) {
      api.log?.('quests/bulk-extracted: ' + q.id + ' registration failed: ' + error.message);
    }
  }
  const removeBoard = registerChronicles(api,catalog,ml);
  const archived = installed.filter(q => q.unavailableReason).length;
  api.log?.('quests/bulk-extracted: ' + (installed.length - archived) + ' generic, ' + archived + ' catalog only');

  api.commands?.register?.({
    name: 'quests-catalog',
    help: '[quests-catalog [substring] — inspect imported quests and their availability.',
    access: 'Player',
    run(ctx) {
      if (api.gumps?.send && api.systems?.chronicles && ctx.sender && ctx.sender.client===ctx.state && ctx.state.mobile===ctx.sender)
        return api.systems.chronicles.open(ctx.state,ctx.args?.join(' '));
      const needle = (ctx.args ?? []).join(' ').trim().toLowerCase();
      const rows = catalog.filter(q => q.id.includes(needle) || q.title.toLowerCase().includes(needle));
      ctx.state.sendSystemMessage(`Quests catalog: ${rows.length} of ${catalog.length} entries`);
      for (const q of rows.slice(0, 25)) {
        const def = ml.getQuest?.(q.id);
        const summary = !def ? 'Unavailable'
          : def.unavailableReason ? archiveNotice(api, def)
          : def.sourcePath !== extractedSource ? 'Scripted: ' + def.title
          : def.objectives.map(o => o.type + ' ' + o.count + ' x ' + (o.kind ?? o.itemType)).join(', ')
            + (def.rewards.length ? '' : ' (no item reward)');
        ctx.state.sendSystemMessage(`  ${q.id} — ${summary}`);
      }
      if (rows.length > 25) ctx.state.sendSystemMessage(`  ... ${rows.length - 25} more (refine with substring)`);
    },
  });
  return () => {
    removeBoard();
    for (const def of installed) {
      if (ml.getQuest?.(def.id) === def) ml.unregisterQuest?.(def.id);
    }
    api.commands?.unregister?.('quests-catalog');
  };
}
