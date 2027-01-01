// The script receives display strings only. Each character has at most one
// pending page per activity. World-specific controls stay on this shard.
import { alive, inform, online, transaction } from './frontier-common.js';

export function createAdventureWindow(env, { feature, tabs, view, act, after }) {
  const enabled = actor => actor.client?.ctx?.nodeUOSettings?.value?.features?.[feature] !== false;
  const { world } = env;
  const sessions = new WeakMap();
  let next = 0;
  let busy = false;

  function open(actor, request, now) {
    if (!online(world, actor) || !enabled(actor)) return null;
    if (!alive(actor)) {
      inform(actor, 'Return to the living to continue.');
      return null;
    }
    const { actions, ...page } = view(env, actor, request, now);
    const ticket = ++next;
    sessions.set(actor, { ticket, at: now, client: actor.client, controls: [...actions, ...tabs] });
    return { ...page, ticket, actions: actions.map(({ label, detail }) => ({ label, detail })),
      tabs: tabs.map(tab => tab.label) };
  }

  function reply(actor, ticket, index, now = Date.now()) {
    const session = sessions.get(actor);
    if (busy || !session || session.ticket !== ticket || session.client !== actor.client) return null;
    sessions.delete(actor);
    if (!online(world, actor) || !enabled(actor) || !alive(actor) || !Number.isInteger(index)) return null;
    const req = session.controls[index];
    if (!req) return null;
    if (now - session.at > 120_000) {
      inform(actor, 'The page has expired. Check the latest information.');
      return open(actor, {}, now);
    }
    if (req.op === 'open') return open(actor, req, now);
    busy = true;
    try {
      const message = transaction(world, () => act(env, actor, req, now));
      if (message) inform(actor, message);
      return open(actor, after(req), now);
    } finally { busy = false; }
  }
  return { view: (actor, now = Date.now()) => open(actor, {}, now), reply };
}
