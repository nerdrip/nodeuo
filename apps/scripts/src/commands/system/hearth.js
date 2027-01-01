import { adventureEnabled, adventureWindow } from './_adventure-window.js';

const feature = 'adventure.hearth';

function render(api, state, page) {
  const panel = adventureWindow(state, feature, api.systems.hearth, page, next => render(api, state, next));
  if (!panel) return;
  api.gumps.send(state, {
    definitionId: 'server:hearth:kitchen', gumpId: 0x48454152, layout: panel.layout, texts: panel.texts,
  }, panel.reply);
}

export default function register(api) {
  api.commands.register({
    name: 'hearth', access: 'Player', help: '[hearth — Cook with neighbours, host a feast or deliver meals.',
    run: ({ state }) => {
      if (!api.systems?.hearth || !adventureEnabled(state, feature)) return state.sendSystemMessage('The kitchens are closed.');
      render(api, state, api.systems.hearth.view(state.mobile));
    },
  });
  return () => api.commands.unregister('hearth');
}
