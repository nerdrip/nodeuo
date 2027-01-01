import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { NodeUOFeature } from '@uo/nodeuo-protocol';
import { pushCommandCatalogue } from '../src/net/handlers/command-catalogue.js';

const games = [
  'ventures', 'puzzles', 'below', 'hearth', 'crew', 'heirlooms', 'oaths', 'wildsong',
  'prospect', 'orchard', 'convoy', 'masque', 'lifeline', 'fair', 'orrery', 'deepways', 'vigil',
];

it('gives each adventure, story routes and activity forecasts its own switch', () => {
  const ui = readFileSync(new URL('../src/admin/admin-ui.html', import.meta.url), 'utf8');
  const flags = [...ui.matchAll(/\['adventure\.([a-z]+)',/g)].map(m => m[1]);
  expect(flags.sort()).toEqual([...games, 'routes', 'tactics'].sort());
});

it('withdraws each disabled entry from Folio without sending a catalogue to classic clients', () => {
  const sent = [];
  const commands = [...games, 'help'].map(name => ({ name, access: 'Player' }));
  const features = { 'adventure.routes': false, 'adventure.tactics': false };
  const state = {
    ctx: { commands: { commands }, nodeUOSettings: { value: { features } } },
    nodeUOFeatures: new Map(), nodeUOJsonTransport: true,
    supportsNodeUO: id => state.nodeUOFeatures.has(id),
    sendNodeUOMessage: message => sent.push(message),
  };
  pushCommandCatalogue(state);
  expect(sent).toHaveLength(0);
  state.nodeUOFeatures.set(NodeUOFeature.RichGumps, 1);
  for (const disabled of [...games, null]) {
    const key = 'adventure.' + disabled;
    if (disabled) features[key] = false;
    pushCommandCatalogue(state);
    expect(sent).toHaveLength(1);
    const data = sent.pop().payload.data;
    expect(data.operation).toBe('command-catalogue');
    expect(data.commands.map(c => c.name)).toEqual([...games, 'help'].filter(n => n !== disabled).sort());
    delete features[key];
  }
});
