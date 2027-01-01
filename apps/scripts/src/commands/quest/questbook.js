// `[questbook` — quest log gump.
//
// Phase H.3 UNIFICATION: previously this command sent a server-rendered
// 0xB0 gump (`api.gumps.send`) while `[questbook overlay` emitted a
// sentinel for the client-side overlay. Two gumps for the same data —
// confusing. Now `[questbook` ALSO emits the sentinel so both verbs
// route to the SAME MLQuestsGump overlay. The richer overlay wins.
//
// Classic clients receive a paginated journal with the commands belonging
// to each engine. Claimed ML records stay in persistent quest history.

import { dispatchFromPage, enabled } from '../system/_venture-page.js';
import { questsSystem } from '../../_quests.js';
import { destroyItemBySerial } from '../../_items.js';
import { giveQuestReward } from '../../quests/_reward.js';
import { gatherMLProgress, handInGathered } from '../../quests/_gather.js';
import { openStandardList } from '../_standard-list-gump.js';
import { FIELD_NPCS, FIELD_ROUTES } from '../../quests/_fieldwork.js';

const FACETS = ['Felucca', 'Trammel', 'Ilshenar', 'Malas', 'Tokuno', 'Ter Mur'];

function fieldGuide(api, ml, ctx, id) {
  const rows = Object.entries(FIELD_ROUTES).flatMap(([key, route]) => {
    const def = ml.getQuest(key);
    const npc = def && Object.values(FIELD_NPCS).find(n => n.kind === def.giverKind);
    if (!npc) return [];
    const entry = ctx.sender.mlQuests?.find(q => q.id === key);
    const status = entry?.turnedIn && def.unique ? 'Done' : entry && !entry.turnedIn ? 'Active' : npc.city;
    return [{ label: def.title + '  /  ' + status, key, npc, def, route }];
  });
  const show = row => {
    const { npc, key, def, route } = row;
    const { map, x, y } = npc.mapHint;
    ctx.state.sendSystemMessage?.(`${def.title} — ${npc.name}, ${npc.city}, ${FACETS[map]} (${x}, ${y}).`);
    ctx.state.sendSystemMessage?.(route.hint);
    ctx.state.sendSystemMessage?.('Claim with [mlquest turn ' + key + '.');
    if (ctx.sender.map === map) api.quest?.show?.(ctx.state, x, y);
  };
  if (id) {
    const row = rows.find(r => r.key === id);
    if (row) return show(row);
    return ctx.state.sendSystemMessage?.('Unknown field quest. Try [mlquest guide.');
  }
  openStandardList(api, ctx.state, { title: 'Field guide · Select a quest to locate its giver',
    rows, onSelect: show, gumpId: 0x4d4c4647 });
}

export default function register(api) {
  if (!api.commands) return () => {};
  const quests = questsSystem(api);
  const ml = api.mlQuests ?? api.systems?.mlQuests;
  const unavailable = q => {
    if (!ml?.getQuest) return false;
    const def = ml.getQuest(q.id);
    return !def || Boolean(def.unavailableReason);
  };
  if (!quests) {
    api.log?.('questbook: quests system unavailable');
    return () => {};
  }

  api.commands.register({
    name: 'questbook',
    help: '[questbook — open the quest log overlay.',
    access: 'Player',
    run(ctx) {
      const player = ctx.sender;
      const active = player.activeQuests ?? [];
      const mlActive = (ml?.listActive?.(player) ?? []).filter(q => !q.turnedIn);
      for (const q of mlActive) if (!unavailable(q)) gatherMLProgress(api, player, q);
      const definitions = new Map(quests.allQuests().map(q => [q.id, q]));
      const current = active.map(q => definitions.get(q.id) ?? { ...q, name: q.id, unavailableReason: 'Unavailable' });
      const activeIds = new Set(active.map(q => q.id));
      const available = [...definitions.values()].filter(q => !activeIds.has(q.id));
      if (!ctx.state?.supportsNodeUO?.('ui.rich-gumps')) {
        const row = (quest, status, hint) => ({
          label: `${status}: ${quest.name ?? quest.title ?? quest.id}`, quest, hint,
        });
        const puzzles = enabled(ctx.state,'puzzles') && api.commands.commands?.has?.('puzzles');
        const rows = [
          ...(api.commands.commands?.has?.('chronicles') ? [{label:'Chronicles   /   Find quests, sources and rewards',chronicles:true}] : []),
          ...(puzzles ? [{label:'Puzzle trails   /   Find a clockwork mechanism', puzzles:true}] : []),
          ...current.map(q => q.unavailableReason ? row(q, 'Unavailable', `[questabandon ${q.id}`)
            : row(q, 'Active', `[questprogress, [questturn ${q.id} or [questabandon ${q.id}`)),
          ...mlActive.map(q => unavailable(q) ? row(q, 'Unavailable', `[mlquest abandon ${q.id}`)
            : row(q, q.completed ? 'Complete' : 'Active', q.completed
            ? `[mlquest turn ${q.id}` : `[mlquest status or [mlquest abandon ${q.id}`)),
          ...available.map(q => row(q, 'Available', `[questaccept ${q.id}`)),
        ];
        openStandardList(api, ctx.state, { title: 'Quest journal', rows,
          emptyText: 'No quests available.', gumpId: 0x51554553,
          onSelect: (row, state) => {
            if (row.chronicles) return dispatchFromPage(api,state,'chronicles');
            if (row.puzzles) return dispatchFromPage(api,state,'puzzles');
            state.sendSystemMessage?.(`${row.quest.name ?? row.quest.title ?? row.quest.id}: ${row.quest.description ?? ''}`);
            state.sendSystemMessage?.(`Use ${row.hint}.`);
          },
        });
        return;
      }
      const source = active.length || mlActive.length ? [...current, ...mlActive] : available;
      const rows = source.slice(0, 30).map((def) => {
        return `${def.id}|${String(def.name ?? def.title ?? '?').replace(/[|;]/g, '_')}|${def.expansion ?? ''}`;
      }).join(';');
      ctx.state.sendSystemMessage?.(`@@OPEN_MLQUESTS_GUMP@@${rows}`);
    },
  });

  // The ML quest engine is separate from the older authored quest registry.
  // Give both enhanced and classic clients a complete, text-command fallback
  // for status, abandon and reward collection.
  if (ml) api.commands.register({
    name: 'mlquest',
    help: '[mlquest guide [id] | status | abandon <id> | turn <id> [choice] — manage Mondain quests.',
    access: 'Player',
    run(ctx) {
      const action = String(ctx.args?.[0] ?? 'status').toLowerCase();
      const id = String(ctx.args?.[1] ?? '');
      if (action === 'guide') return fieldGuide(api, ml, ctx, id);
      if (action === 'status') {
        const rows = ml.listActive?.(ctx.sender) ?? [];
        for (const q of rows) if (!unavailable(q)) gatherMLProgress(api, ctx.sender, q);
        if (!rows.length) return ctx.state.sendSystemMessage?.('You have no active Mondain quests.');
        ctx.state.sendSystemMessage?.(rows.map((q) =>
          `${q.id}: ${q.title ?? q.id}${q.turnedIn ? ' [claimed]' : unavailable(q) ? ' [unavailable]' : q.completed ? ' [complete]' : ''}`,
        ).join('\n'));
        return;
      }
      const progress = ctx.sender.mlQuests?.find?.((q) => q.id === id);
      if (!progress) return ctx.state.sendSystemMessage?.('That Mondain quest is not active.');
      if (action === 'abandon') {
        const removed = ml.abandon?.(ctx.sender, id);
        if (removed) api.systems?.restoredStories?.dismiss?.(ctx.sender,progress);
        ctx.state.sendSystemMessage?.(removed ? `Quest abandoned: ${id}.` : 'You cannot abandon that quest.');
        return;
      }
      if (action !== 'turn') {
        ctx.state.sendSystemMessage?.('Usage: [mlquest status|abandon|turn <id> [choice]');
        return;
      }
      const def = ml.getQuest?.(id);
      if (!def || def.unavailableReason) return ctx.state.sendSystemMessage?.('This quest is currently unavailable.');
      if (ctx.sender.ghost || ctx.sender.dead) return ctx.state.sendSystemMessage?.('Return to life before claiming a reward.');
      const takes = gatherMLProgress(api, ctx.sender, progress, def);
      if (!progress.completed || progress.turnedIn) {
        ctx.state.sendSystemMessage?.(progress.turnedIn
          ? 'That reward has already been claimed.' : 'The objectives are not complete.');
        return;
      }
      if (def.sourcePath === 'quests/restored-stories.js' && !api.systems?.restoredStories?.canClaim(ctx.sender,id)) {
        return ctx.state.sendSystemMessage?.('Check the next step with [stories ' + id + ' before collecting your reward.');
      }
      const choiceKey = String(ctx.args?.[2] ?? '');
      let chosen = null;
      if (def?.rewardChoices?.length) {
        chosen = def.rewardChoices.find((row) => row.key === choiceKey);
        if (!chosen) {
          ctx.state.sendSystemMessage?.(`Choose one: ${def.rewardChoices.map((row) => row.key).join(', ')}`);
          return;
        }
      }
      const itemRewards = [
        ...(def?.rewards ?? []).filter((row) => row.type === 'item'),
        ...(chosen?.item ? [{ type: 'item', ...chosen.item }] : []),
      ];
      if (itemRewards.length && !api.game?.mobile?.giveItem) {
        ctx.state.sendSystemMessage?.('Item reward delivery is unavailable; nothing was consumed.');
        return;
      }
      const delivered = [];
      try {
        for (const reward of itemRewards) {
          const type = reward.definitionId ?? reward.itemType ?? reward.typeId ?? reward.template
            ?? (reward.type !== 'item' ? reward.type : undefined);
          const direct = type && (api.templates?.get?.(type) ?? api.templates?.get?.(reward.itemType ?? type)
            ?? api.itemTypes?.resolve?.(type));
          const fallback = reward.fallbackDefinitionId;
          const tpl = direct ?? (fallback && (api.templates?.get?.(fallback) ?? api.itemTypes?.resolve?.(fallback)));
          giveQuestReward(api, ctx.sender, {
            definitionId: tpl?.definitionId ?? type,
            contentDef: tpl,
            itemId: reward.itemId ?? tpl?.artId ?? tpl?.itemId,
            name: (direct && fallback ? null : reward.name) ?? tpl?.label ?? tpl?.name,
            hue: reward.hue ?? tpl?.hue ?? 0,
            amount: reward.amount ?? 1,
          }, delivered);
        }
        const rewards = ml.turnIn?.(ctx.sender, id) ?? [];
        if (!rewards.length && !(def?.rewards?.length === 0)) throw new Error('quest turn-in was rejected');
        if (chosen) progress.rewardChoice = chosen.key;
      } catch (error) {
        for (const item of delivered.reverse()) {
          destroyItemBySerial(api, item);
          if (api.protocol?.removeEntity) ctx.state.send?.(api.protocol.removeEntity(item.serial));
        }
        ctx.state.sendSystemMessage?.(`Reward delivery failed; the quest remains claimable (${error.message}).`);
        return;
      }
      handInGathered(api, ctx.sender, takes);
      const coins = def.rewards?.find(r=>r.type==='gold')?.amount;
      const receipt = coins ? ' Reward delivered (' + coins + ' gold).' : def.rewards?.length || chosen ? ' Reward delivered.' : '';
      ctx.state.sendSystemMessage?.(`Quest complete: ${def.title ?? id}.${receipt}`);
    },
  });

  return () => {
    api.commands.unregister('questbook');
    if (ml) api.commands.unregister('mlquest');
  };
}
