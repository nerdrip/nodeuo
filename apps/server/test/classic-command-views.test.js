import { describe, expect, it, vi } from 'vitest';
import registerAchievements from '../../scripts/src/commands/quest/achievements.js';
import registerQuestbook from '../../scripts/src/commands/quest/questbook.js';
import registerHelp from '../../scripts/src/commands/help.js';

describe('classic command views', () => {
  it('shows achievements and quests through ordinary server gumps', () => {
    const commands = new Map();
    const gumps = [];
    const messages = [];
    const account = { achievements: { unlocked: new Set() } };
    const state = { account, supportsNodeUO: () => false,
      sendSystemMessage: (line) => messages.push(line) };
    const api = {
      commands: { register: (entry) => commands.set(entry.name, entry), unregister: vi.fn() },
      gumps: { send: (_state, spec) => gumps.push(spec) },
      systems: { achievements: {
        listAchievements: () => [{ id: 'explorer', name: 'Explorer', description: 'Visit every town.' }],
        isUnlocked: () => false,
      } },
      quests: { allQuests: () => [{ id: 'lost-map', name: 'Lost Map', description: 'Find the old map.' }] },
    };
    registerAchievements(api);
    registerQuestbook(api);
    commands.get('achievements').run({ state }, ['gump']);
    commands.get('questbook').run({ state, sender: {} }, []);
    expect(gumps).toHaveLength(2);
    expect(gumps[0].texts.join(' ')).toContain('Explorer');
    expect(gumps[1].texts.join(' ')).toContain('Lost Map');
    expect(messages).not.toContain(expect.stringMatching(/@@OPEN/));
  });

  it('offers the puzzle journal only when registered and enabled by the shard', () => {
    const commands=new Map([['puzzles',{access:'Player'}]]);
    const dispatch=vi.fn(()=>true);
    const features={};
    const state={mobile:{},ctx:{nodeUOSettings:{value:{features}}}};
    const send=vi.fn();
    const api={world:{},commands:{commands,register:entry=>commands.set(entry.name,entry),dispatch},
      quests:{allQuests:()=>[]},gumps:{send}};
    registerQuestbook(api);
    const open=()=>commands.get('questbook').run({state,sender:state.mobile});
    open();
    const [,spec,respond]=send.mock.calls[0];
    expect(spec.texts.join(' ')).toContain('Puzzle trails');
    respond({buttonId:100});
    expect(dispatch).toHaveBeenCalledWith('puzzles',{state,sender:state.mobile,world:api.world});
    features['adventure.puzzles']=false;
    open();
    expect(send.mock.calls[1][1].texts.join(' ')).not.toContain('Puzzle trails');
  });

  it('[help gump routes classic clients through the standard Help flow', () => {
    let command;
    let opened = 0;
    const messages = [];
    registerHelp({ commands: { register: (entry) => { command = entry; } },
      standardHelpRequest: () => { opened++; } });
    const state = { supportsNodeUO: () => false, sendSystemMessage: (line) => messages.push(line),
      ctx: { gumps: { send: vi.fn() } } };
    command.run({ state }, ['gump']);
    expect(opened).toBe(1);
    expect(messages).toHaveLength(0);
  });
});
