// `[chain` — interact with major quest chains loaded from
// data/world/quest-chains.json by quests/chain-loader.js.

import { normalizeSkillValue } from '../../_rules.js';
import { adjustFame, adjustKarma } from '../../_notoriety.js';
import { destroyItemBySerial } from '../../_items.js';
import { slayKinds } from '../../quests/chain-loader.js';
import { giveQuestReward } from '../../quests/_reward.js';
import { openStandardList } from '../_standard-list-gump.js';

export function payStage(api, player, reward) {
  const given = [];
  if (reward.items?.length || reward.gold > 0) {
    if (!api.game?.inventory?.findBackpack?.(player)) return false;
    try {
      if (reward.gold > 0) {
        giveQuestReward(api, player, {
          itemId:0x0eed, definitionId:'gold', name:'gold', amount:reward.gold, stackable:true,
        }, given);
      }
      for (const tag of reward.items ?? []) {
        const tmpl = api.templates?.get?.(tag) ?? api.templates?.getTemplate?.(tag) ?? api.itemTypes?.resolve?.(tag);
        giveQuestReward(api, player, {
          contentDef: tmpl, definitionId: tmpl?.definitionId ?? tag, itemId: tmpl?.itemId ?? tmpl?.artId ?? 0x14f0,
          hue: tmpl?.hue ?? 0, name: tmpl?.label ?? tmpl?.name ?? tag,
        }, given);
      }
    } catch {
      for (const item of given.reverse()) {
        destroyItemBySerial(api, item.serial);
        if (api.protocol?.removeEntity) player.client?.send?.(api.protocol.removeEntity(item.serial));
      }
      return false;
    }
  }
  if (reward.fame) adjustFame(api, player, reward.fame);
  if (reward.karma) adjustKarma(api, player, reward.karma);
  if (reward.skill) {
    const id = reward.skill.id;
    player.skills ??= {};
    const current = normalizeSkillValue(player.skills[id]);
    const total = Object.values(player.skills).reduce((sum, value) => sum + normalizeSkillValue(value), 0);
    const cap = api.skillGain?.skillCapFor?.(player, id) ?? 100;
    const gain = Math.min(cap - current, 720 - total, reward.skill.amount);
    if (gain > 0) player.skills[id] = Math.round((current + gain) * 10) / 10;
  }
  if (reward.virtue) {
    const virtues = typeof reward.virtue === 'string'
      ? { [reward.virtue]: reward.virtueAmount ?? 100 } : reward.virtue;
    player.virtues ??= {};
    for (const [key, value] of Object.entries(virtues)) {
      player.virtues[key] = Math.min(20000, (player.virtues[key] ?? 0) + value);
    }
  }
  if (reward.mastery) {
    player.masteryUnlocked = new Set(player.masteryUnlocked ?? []);
    player.masteryUnlocked.add(reward.mastery.school + ':' + reward.mastery.spell);
  }
  return true;
}

function checkMonsters(api, chain) {
  if (!api.monsters?.get) return [];
  const missing = new Set();
  for (const stage of chain.stages) for (const obj of stage.objectives) {
    if (obj.kind === 'slay' && !slayKinds(obj.target).some(k => api.monsters.get(k))) missing.add(obj.target);
  }
  return [...missing];
}

function rewardLabel(reward) {
  const values = [];
  if (reward.gold) values.push(reward.gold + ' gold');
  if (reward.fame) values.push(reward.fame + ' fame');
  if (reward.karma) values.push(reward.karma + ' karma');
  if (reward.skill) values.push('skill ' + reward.skill.id + ' +' + reward.skill.amount + ' (up to cap)');
  if (reward.mastery) values.push(reward.mastery.spell + ' mastery');
  if (reward.virtue) values.push(typeof reward.virtue === 'string' ? reward.virtue : Object.keys(reward.virtue).join(', '));
  for (const tag of reward.items ?? []) values.push(tag.replaceAll('-', ' '));
  return values.length ? 'Reward: ' + values.join(', ') : '';
}

function locationLabel(point) {
  if (!point) return '';
  const facet = ['Felucca','Trammel','Ilshenar','Malas','Tokuno','Ter Mur'][point.map];
  return facet + ', ' + point.x + ', ' + point.y + ' (Z ' + point.z + ')';
}

function goalLabel(obj, api, chainId) {
  const places = api.systems?.questDiscoveries?.(chainId,obj);
  if (places?.length) {
    if (obj.target==='puzzle-lever') return 'Set the four tide levers · ' + places.map(p=>p.x+','+p.y).join(' / ') + ' · Ter Mur';
    const point=places[0];
    const action=obj.kind==='collect' ? 'Search ' : 'Solve ';
    return action+point.name+' · '+locationLabel(point);
  }
  if (obj.kind === 'visit') {
    const stone = api.systems?.questWaypoints?.get(obj.region);
    if (stone) return 'Visit ' + stone.name + ' · Use the journey stone at ' + locationLabel(stone) + '.';
  }
  if (obj.npc || obj.kind === 'give' || obj.target === 'trinity-stone-puzzle') {
    const id = obj.target === 'trinity-stone-puzzle' ? 'trinity-keeper' : obj.npc ?? obj.target;
    const person = api.questNamed?.[id];
    if (person?.mapHint) {
      const action = obj.kind === 'give' ? 'Give ' + (obj.count ?? obj.amount ?? 1) + ' ' + obj.resource + ' to '
        : obj.kind === 'deliver' ? 'Deliver ' + obj.target + ' to '
          : obj.kind === 'use' ? 'Ask for the three stones at ' : 'Speak with ';
      return action + person.name + ' · ' + locationLabel(person.mapHint);
    }
  }
  const subject = obj.target ?? obj.resource ?? obj.npc ?? obj.region ?? obj.spell ?? '';
  const count = obj.count ?? obj.amount ?? 1;
  const location = obj.kind === 'slay' && api.systems?.questEncounters?.get(obj.target);
  if (location) {
    const creature = api.monsters?.get(obj.target)?.name ?? obj.target.replaceAll('-', ' ');
    const facet = ['Felucca','Trammel','Ilshenar','Malas','Tokuno','Ter Mur'][location.map];
    return 'Slay ' + creature + (count > 1 ? ' × ' + count : '')
      + ' — ' + location.area + ' (' + facet + ', ' + location.x + ', ' + location.y + ')';
  }
  if (subject === 'duel-opponent') return 'Speak to the trial master at Makoto Shrine (718, 1163) for each of three duels.';
  if (subject === 'tokuno-calligraphy-scroll') return 'Use a scribe’s pen and a blank scroll to make Tokuno calligraphy with [craft 22250.';
  if (subject === 'meditate-2h') return 'Use [meditate and stay still, out of combat. Two hours total. Resume with [meditate.';
  if (obj.kind === 'escort') return 'Speak to Daimyo Tao near Zento Bank (737, 1255). Lead the pilgrim to Makoto gate (802, 1204) and choose Isamu-Jima.';
  if (subject === 'emperor-of-tokuno') return 'Speak to the Emperor near Zento Bank (733, 1255).';
  if (subject === 'yamandon') return 'Hunt a Yamandon north of the Isamu-Jima shrine (1084, 464).';
  if (subject === 'solen-matriarch-red') return 'Speak to the Red or Black Solen Queen to choose your side.';
  if (subject === 'stygian-fiend') return 'Slay Stygian Fiends or Stygian Drakes × ' + count;
  if (subject === 'beggars-robe') return "Equip a beggar's robe from the tailor.";
  if (subject === 'receive-charity') return 'Receive charity using [beg near a townsfolk × ' + count;
  if (subject === 'shrine-of-humility') return 'Visit the Shrine of Humility at 4274, 3697.';
  if (subject === 'trinity-stone-puzzle') return 'Ask the Trinity Keeper to present the three stones.';
  if (subject === 'exodus-component') return 'Collect components from Exodus Minions and Overseers × ' + count;
  if (subject === 'sapling') return 'Plant saplings with [garden rent and [garden seed sapling.';
  if (obj.kind === 'give') return 'Give ' + count + ' ' + obj.resource + ' to ' + obj.target;
  if (obj.kind === 'deliver') return 'Deliver ' + subject + ' to ' + obj.npc;
  return obj.kind + ' ' + subject + (count > 1 ? ' × ' + count : '');
}

export default function register(api) {
  if (!api.commands) return () => {};

  api.commands.register({
    name: 'chain',
    help: '[chain list|start <id>|status [id]|advance <id>',
    access: 'Player',
    run(ctx, args) {
      const sys = api.systems?.questChains;
      if (!sys) { ctx.state.sendSystemMessage('Chain system unavailable.'); return; }
      const sub = args?.[0] ?? 'list';

      if (sub === 'list') {
        const all = sys.list();
        if (api.gumps?.send) {
          const rows = all.map(c => {
            const progress = sys.status(ctx.sender, c.id);
            const blocked = sys.unavailableObjectives(c).length;
            const missing = checkMonsters(api, c);
            const label = progress?.completed ? 'Done' : blocked ? 'Unavailable'
              : progress ? 'Stage ' + (progress.stage + 1) : missing.length ? 'Check with staff' : 'Available';
            return { label: label + ' · ' + c.title, chain: c, missing, rank: progress && !progress.completed ? 0 : blocked ? 4 : progress ? 3 : missing.length ? 2 : 1 };
          }).sort((a,b) => a.rank-b.rank);
          openStandardList(api, ctx.state, {title:'Quest chains', gumpId:0x43484e53, rows,
            onSelect: ({chain, missing}) => {
              if (ctx.state.mobile !== ctx.sender) return;
              const p = sys.status(ctx.sender, chain.id);
              if (p?.completed) return ctx.state.sendSystemMessage(chain.title + ' is complete.');
              const stage = chain.stages[p?.stage ?? 0];
              const blocked = sys.unavailableObjectives(chain);
              if (blocked.length) return ctx.state.sendSystemMessage('Unavailable objectives: ' + blocked.join(', '));
              const index = p?.stage;
              const choices = [{label:p ? 'View progress' : 'Accept quest', action:p ? 'status':'start'}];
              if (p) choices.push({label:'Finish stage and claim reward', action:'advance'});
              choices.push({label:'Back to quest chains',action:'list'});
              ctx.state.sendSystemMessage(chain.intro);
              const giver = api.questNamed?.[chain.giver];
              if (giver?.mapHint) ctx.state.sendSystemMessage(giver.name + ' · ' + locationLabel(giver.mapHint));
              else if (chain.giver === 'daimyo-tao') ctx.state.sendSystemMessage('Daimyo Tao · Tokuno, 737, 1255.');
              if (missing.length) ctx.state.sendSystemMessage('Ask staff where to find these unlisted creatures: ' + missing.join(', '));
              const preview = rewardLabel(stage.reward ?? {});
              if (preview) ctx.state.sendSystemMessage(preview);
              for (const obj of stage.objectives) ctx.state.sendSystemMessage(goalLabel(obj, api, chain.id));
              openStandardList(api, ctx.state, {title:stage.title,gumpId:0x43484e44,rows:choices,
                onSelect: ({action}) => {
                  if (ctx.state.mobile !== ctx.sender || sys.status(ctx.sender,chain.id)?.stage !== index) return;
                  api.commands.dispatch('chain ' + action + ' ' + chain.id,ctx);
                }});
            }});
          return;
        }
        ctx.state.sendSystemMessage(`Quest chains (${all.length}):`);
        for (const c of all) {
          const unavailable = sys.unavailableObjectives?.(c) ?? [];
          const myProg = sys.status(ctx.sender, c.id);
          const mark = myProg?.completed ? '✓'
                     : myProg ? `(${myProg.stage + 1}/${c.stages.length})`
                     : unavailable.length ? '(not yet playable)' : '';
          ctx.state.sendSystemMessage(`  ${c.id} — ${c.title} ${mark}`);
        }
        return;
      }

      if (sub === 'start') {
        const id = args?.[1];
        if (!id) { ctx.state.sendSystemMessage('Usage: [chain start <id>'); return; }
        const r = sys.start(ctx.sender, id);
        if (!r.ok) {
          ctx.state.sendSystemMessage(r.reason === 'content-unavailable'
            ? `This chain is not yet playable: ${r.unavailable.join(', ')} objectives are awaiting game hooks.`
            : `Cannot start: ${r.reason}`);
          return;
        }
        ctx.state.sendSystemMessage(`Accepted: ${r.def.title}`);
        ctx.state.sendSystemMessage(r.def.intro);
        const stage = r.def.stages[0];
        ctx.state.sendSystemMessage(`Stage 1/${r.def.stages.length}: ${stage.title}`);
        for (const obj of stage.objectives ?? []) {
          ctx.state.sendSystemMessage(`  • ${goalLabel(obj, api, id)}`);
        }
        return;
      }

      if (sub === 'status') {
        const id = args?.[1];
        if (id) {
          const def = sys.get(id);
          const prog = sys.status(ctx.sender, id);
          if (!def || !prog) { ctx.state.sendSystemMessage('Not accepted.'); return; }
          ctx.state.sendSystemMessage(`${def.title} — stage ${Math.min(prog.stage + 1, def.stages.length)}/${def.stages.length}${prog.completed ? ' (DONE)' : ''}`);
          const stage = def.stages[prog.stage];
          const unavailable = sys.unavailableObjectives?.(def) ?? [];
          if (unavailable.length) ctx.state.sendSystemMessage(`Some stages are awaiting game hooks: ${unavailable.join(', ')}. Contact staff for existing progress.`);
          if (stage) {
            ctx.state.sendSystemMessage(`Current: ${stage.title}`);
            const items = [...(api.game?.inventory?.packItems?.(ctx.sender) ?? [])];
            for (const obj of stage.objectives ?? []) {
              const {current, required} = sys.objectiveProgress(prog, obj, items);
              if (obj.target === 'meditate-2h') {
                ctx.state.sendSystemMessage('  ' + goalLabel(obj, api, id) + ' [' + Math.floor((prog.meditatedMs ?? 0) / 60000) + '/120 min]');
                continue;
              }
              ctx.state.sendSystemMessage('  • ' + goalLabel(obj, api, id) + ' [' + current + '/' + required + ']');
            }
          }
        } else {
          // List active
          const all = ctx.sender._chainQuests ?? {};
          const active = Object.entries(all).filter(([, p]) => !p.completed);
          if (!active.length) { ctx.state.sendSystemMessage('No active chains.'); return; }
          for (const [id, p] of active) {
            const def = sys.get(id);
            ctx.state.sendSystemMessage(`  ${id}: ${def?.title} — stage ${p.stage + 1}/${def?.stages?.length}`);
          }
        }
        return;
      }

      if (sub === 'advance') {
        const id = args?.[1];
        if (!id) { ctx.state.sendSystemMessage('Usage: [chain advance <id>'); return; }
        const r = sys.advance(ctx.sender, id, api.game?.inventory?.packItems?.(ctx.sender) ?? [],
          reward => payStage(api, ctx.sender, reward));
        if (!r.ok) {
          ctx.state.sendSystemMessage(r.reason === 'reward-delivery'
            ? 'Could not deliver the reward. Check your backpack and try again. Your progress is saved.'
            : 'Cannot advance: ' + r.reason);
          return;
        }
        ctx.state.sendSystemMessage('Stage cleared! ' + rewardLabel(r.reward));
        if (!r.completedChain) {
          const next = sys.get(id).stages[sys.status(ctx.sender,id).stage];
          ctx.state.sendSystemMessage('Next: ' + next.title);
          for (const obj of next.objectives) ctx.state.sendSystemMessage(goalLabel(obj, api, id));
        }
        if (r.completedChain) {
          ctx.state.sendSystemMessage('★ CHAIN COMPLETE ★');
        }
        return;
      }
    },
  });

  // Hook events to track progress automatically.
  api.lifecycle?.event?.(api.events, 'combat:practice', ({ player, dummy }) => {
    if (player && dummy) api.systems?.questChains?.recordAction?.(player, 'use', 'training-dummy');
  });
  api.lifecycle?.event?.(api.events, 'mobile:killed', (ev) => {
    const killer = ev.killer; const victim = ev.victim;
    if (!killer?._chainQuests || !victim || victim.isPlayer || victim.client
      || victim.controlMaster || victim.summoned || victim === killer) return;
    const sys = api.systems?.questChains;
    if (!sys) return;
    const advanced = sys.recordKill(killer, victim.kind ?? victim.definitionId ?? victim.template ?? '', victim.serial);
    for (const a of advanced) {
      killer.client?.sendSystemMessage?.(`Chain ${a.chainId} — stage ${a.stage + 1} objectives complete. Use [chain advance ${a.chainId}.`);
    }
  });

  api.lifecycle?.event?.(api.events, 'craft:completed', (ev) => {
    const crafter = ev.player ?? ev.crafter;
    const recipe = ev.recipe;
    if (!crafter?._chainQuests || !recipe) return;
    if (!ev.result?.ok || !ev.result.item) return;
    api.systems?.questChains?.recordAction?.(crafter, 'craft', recipe.outputDefinitionId ?? recipe.id ?? recipe.name);
  });

  return () => api.commands.unregister('chain');
}
