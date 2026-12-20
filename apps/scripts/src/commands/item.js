// Only a single matching item may fire for one command, even when several
// copies of the same definition are equipped or in nested bags.
import { equipped, findBackpack, packItems } from '../_inventory.js';

export default function register(api) {
  if (!api.commands) return () => {};
  api.commands.register({
    name: 'item',
    access: 'Player',
    help: '[item <word> — activate a carried item.',
    run({ sender, state, args }) {
      if (!sender || args.length !== 1 || !/^[a-z][a-z0-9_-]{0,31}$/i.test(args[0])) {
        state.sendSystemMessage('Usage: [item <word>');
        return;
      }
      const fire = item => api.itemScripts?.dispatch?.(api.world, item, 'onCommand', sender, args[0]);
      for (const item of equipped(api, sender)) {
        if (item.layer < 25 && fire(item)) return;
      }
      if (findBackpack(api, sender)) {
        for (const item of packItems(api, sender)) if (fire(item)) return;
      }
      state.sendSystemMessage('You are not carrying an item with that command.');
    },
  });
  return () => api.commands.unregister('item');
}
