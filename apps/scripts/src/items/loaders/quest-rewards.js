// Quest reward item template loader — pushes scripts/data/world/quest-reward-items.json
// into the world template registry so quest chains (chain-loader.js) can
// resolve reward tags to real items with proper itemId + hue + label.

import { readContentJSON } from '../../_content-layers.js';
import path from 'node:path';
import url from 'node:url';
import { getDefaultTemplate } from '../../_item-types.js';

const HERE = path.dirname(url.fileURLToPath(import.meta.url));
const DATA = path.resolve(HERE, '../../data/world/quest-reward-items.json');

export default function register(api) {
  if (!api.templates?.registerTemplate) {
    api.log?.('quest-rewards: templates API missing, skipping');
    return () => {};
  }
  let list = [];
  try { list = readContentJSON(DATA); }
  catch (e) { api.log?.(`quest-rewards: ${e.message}`); return () => {}; }
  const registered = [];
  const existing = tag => getDefaultTemplate(api.templates, tag);
  for (const a of list) {
    try {
      if (existing(a.tag)) continue;
      const { tag, itemId, label, hue = 0, ...properties } = a;
      if (!tag || !Number.isInteger(itemId) || itemId < 1 || itemId > 0xFFFF || !label) continue;
      api.templates.registerTemplate({
        ...properties, name: tag, itemId, hue, label, movable: true, _questReward: true,
      });
      registered.push([tag, existing(tag)]);
    } catch (e) {
      api.log?.(`quest-rewards: ${a.tag} — ${e.message}`);
    }
  }
  api.log?.(`quest-rewards: registered ${registered.length} reward templates`);
  return () => {
    for (const [tag, owned] of registered) {
      if (owned && existing(tag) !== owned) continue;
      try { api.templates.unregisterTemplate?.(tag); }
      catch { /* hot-reload tolerant */ }
    }
  };
}
