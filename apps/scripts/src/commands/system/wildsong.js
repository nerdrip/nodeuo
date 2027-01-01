import { adventureEnabled, adventureWindow } from './_adventure-window.js';

const feature = 'adventure.wildsong';

function render(api, state, page) {
  const panel = adventureWindow(state, feature, api.systems.wildsong, page, next => render(api, state, next));
  if (!panel) return;
  api.gumps.send(state, {
    definitionId: 'server:wildsong:field-book', gumpId: 0x57494c44, layout: panel.layout, texts: panel.texts,
  }, panel.reply);
}

export default function register(api) {
  api.commands.register({
    name: 'wildsong', access: 'Player', help: '[wildsong — Track mythical wildlife and bind a field book.',
    run: ({ state }) => {
      if (!api.systems?.wildsong || !adventureEnabled(state, feature)) return state.sendSystemMessage('The field guild is closed.');
      render(api, state, api.systems.wildsong.view(state.mobile));
    },
  });
  return () => api.commands.unregister('wildsong');
}
