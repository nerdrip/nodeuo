// [quest <x> <y>  — set a quest arrow. [questoff clears it.
import { questsSystem } from '../../_quests.js';
import { gatherProgress, gatherMLProgress } from '../../quests/_gather.js';

// MLQuestsGump requests its rows once mounted, and again on Refresh.
// Only negotiated clients receive the control lines. Classic clients
// already have the paginated server journal.
function sendJournal(api, ctx) {
  const { sender, state } = ctx;
  const quests = questsSystem(api);
  if (!state.supportsNodeUO?.('ui.rich-gumps') || !quests) {
    return api.commands.dispatch?.('questbook', ctx);
  }
  const active = new Set();
  const send = line => state.sendSystemMessage?.('MLQ ' + line);
  for (const q of sender.activeQuests ?? []) {
    const def = quests.getQuest(q.id);
    active.add(q.id);
    if (!def || def.unavailableReason) {
      send(`active ${q.id} 0 ${q.id} (unavailable)`);
      continue;
    }
    gatherProgress(api, sender, q, def);
    send(`active ${q.id} 0 ${def.name ?? q.id}`);
    def.objectives.forEach((obj, index) => {
      send(`obj ${q.id} ${index} ${q.progress[index] ?? 0}/${obj.count ?? 1} ${obj.description ?? obj.kind}`);
    });
  }
  const ml = api.mlQuests ?? api.systems?.mlQuests;
  for (const q of ml?.listActive?.(sender) ?? []) {
    if (q.turnedIn || active.has(q.id)) continue;
    active.add(q.id);
    const def = ml.getQuest?.(q.id);
    if (ml.getQuest && (!def || def.unavailableReason)) {
      send(`active ${q.id} 0 ${q.title ?? q.id} (unavailable)`);
      continue;
    }
    gatherMLProgress(api, sender, q);
    send(`active ${q.id} 0 ${q.title ?? q.id}${q.completed ? ' (complete)' : ''}`);
    if (q.completed && !q.rewardChoices?.length) send('claim ' + q.id);
    (q.objectives ?? []).forEach((obj, index) => {
      const label = obj.kind ?? obj.itemType ?? obj.keyword ?? obj.toRegion ?? '?';
      const key = obj.type === 'escort' ? 'escort' : `${obj.type}:${label}`;
      send(`obj ${q.id} ${index} ${Number(q.progress[key] ?? 0)}/${obj.count ?? 1} ${label}`);
    });
  }
  for (const def of quests.allQuests().filter(q => !q.extracted && !active.has(q.id)).slice(0, 30)) {
    send(`available ${def.id} ${def.name ?? def.id}`);
  }
  send('end');
}

export default function (api) {
  const { commands, quest } = api;
  if (!quest) return;

  commands.register({
    name: 'quest',
    help: '[quest <x> <y> sets a quest arrow. Use [questbook for the journal.',
    access: 'Player',
    run: (ctx) => {
      const state = ctx.state;
      if (!state) return;
      const [action, id] = ctx.args;
      if (action === 'list-gump') return sendJournal(api, ctx);
      if (action === 'abandon' && id) {
        const ml = ctx.sender.mlQuests?.some(q => q.id === id && !q.turnedIn)
          && !ctx.sender.activeQuests?.some(q => q.id === id);
        return commands.dispatch?.(ml ? `mlquest abandon ${id}` : `questabandon ${id}`, ctx);
      }
      if (action === 'accept' && id) return commands.dispatch?.(`questaccept ${id}`, ctx);
      if (action === 'status') return commands.dispatch?.('questprogress', ctx);
      const x = parseInt(ctx.args[0] ?? '', 10);
      const y = parseInt(ctx.args[1] ?? '', 10);
      if (!Number.isFinite(x) || !Number.isFinite(y)) {
        state.sendSystemMessage?.('Usage: [quest <x> <y>');
        return;
      }
      quest.show(state, x, y);
    },
  });

  commands.register({
    name: 'questoff',
    help: 'Hide the quest arrow.',
    access: 'Player',
    run: (ctx) => { if (ctx.state) quest.hide(ctx.state); },
  });

  return () => {
    commands.unregister('quest');
    commands.unregister('questoff');
  };
}
