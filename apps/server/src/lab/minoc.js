import { childrenOf, containerChildrenRecursive } from '../world/items.js';
import { canCarry } from '../world/weight.js';
import { randomUUID } from 'node:crypto';
import { hasAccess } from '../net/commands.js';
import { fieldSheet } from '../systems/field-sheet.js';

function canTakeSeal(world, actor) {
  const pack = [...childrenOf(world, actor.serial)].find((it) => it.layer === 21);
  if (!pack || !canCarry(world, actor, 1)) return false;
  const limit = pack.maxItems ?? 125;
  let count = 0;
  for (const _ of containerChildrenRecursive(world, pack.serial)) if (++count >= limit) return false;
  return true;
}

const point = (x, y) => ({ x, y, z: 0, map: 1 });
const gate = point(2564, 486),
  foreman = point(2563, 488),
  vein = point(2575, 478);
const district = point(2479, 439);
const guards = [
  ['orc', 2573, 482],
  ['orc-scout', 2573, 480],
  ['orcish-mage', 2573, 478],
];
const dressing = [
  [0x19b9, 2575, 478, 'Sealed iron shipment'],
  [0x1bf2, 2576, 478, 'Mine stock'],
  [0x0de3, 2575, 477, 'Ore fire'],
  [0x0a15, 2563, 487, 'Watch lantern'],
  [0x0e3c, 2562, 488, 'Miners’ stores'],
  [0x0faf, 2562, 487, 'Anvil'],
  [0x0e77, 2561, 488, 'Provisions'],
  [0x0fb1, 2561, 487, 'Field forge'],
  [0x0e86, 2564, 489, 'Pickaxe'],
  [0x1bd7, 2565, 489, 'Spare timber'],
  [0x1a82, 2563, 484, 'Empty ore cart'],
  [0x0e77, 2564, 484, 'Water barrel'],
  [0x0de3, 2568, 486, 'Embers'],
  [0x1b0f, 2569, 486, 'Bones'],
  [0x1b7a, 2570, 486, 'Splintered shield'],
  [0x0a15, 2572, 478, 'Survey lamp'],
  [0x1a87, 2574, 477, 'Ore cart'],
  [0x0e77, 2574, 476, 'Supplies'],
  [0x0e3c, 2576, 477, 'Stores'],
  [0x0e85, 2576, 479, 'Broken pickaxe'],
];
const close = (m, p, r = 2) =>
  m && m.map === p.map && Math.abs(m.z - p.z) < 8 && Math.max(Math.abs(m.x - p.x), Math.abs(m.y - p.y)) <= r;
const gm = (s) => hasAccess(s.account?.accessLevel, 'GM');
const live = (r) => r?.phase === 'defence' || r?.phase === 'freight';
const phaseNames = {
  defence: 'Break the siege',
  freight: 'Bring the iron home',
  won: 'The road is open',
  lost: 'The mine fell',
};

// Only installed in the supervised sandbox. All persisted references are
// owned by a particular run. Despawns, old replies and unrelated orcs do not score.
export function createMinoc(ctx, move, controlled, clock = Date.now) {
  const { world } = ctx;
  const market = () => ctx.systems.livingWorld;
  const raid = () => world._livingWorld?.minocRaid;
  const dirty = () => world.mutationJournal?.markMetaDirty?.();
  const press = (text) => market().publicEvent(district, text, clock());
  const visitors = () => [...ctx.connections].filter((s) => !s._closed && s.mobile && s.mobile.client === s);
  function tell(message) {
    for (const s of visitors()) s.sendSystemMessage('Minoc / ' + message);
  }
  function clean(r, keepForge = false) {
    const retained = [];
    for (const id of r.refs) {
      const m = world.mobiles.get(id),
        it = world.items.get(id);
      // Keep the firelight, tools and crew in view for the end of the shift.
      // The claimed shipment and any remaining enemies disappear immediately.
      if (keepForge && (id === r.mara || (it?.atelierKey === r.key && id !== r.ore))) {
        retained.push(id);
        continue;
      }
      controlled.delete(id);
      if (m?.labWave === r.key && !m.isPlayer && !m.client && !m.controlMaster) {
        ctx.ai.detach?.(m);
        world.destroyMobile(id);
      } else if (it?.atelierKey === r.key && !it.parent) world.destroyItem(id);
      else continue;
      for (const s of visitors()) s.send(ctx.protocol.removeEntity(id));
    }
    r.refs = retained;
    r.carrier = 0;
  }
  function reset() {
    const r = raid();
    if (!r) return;
    clean(r);
    market().setMinocShortage(false, clock());
    delete world._livingWorld.minocRaid;
    dirty();
  }
  function finish(r, winner) {
    if (!live(r)) return;
    r.phase = winner ? 'won' : 'lost';
    const now = clock();
    clean(r, !!winner);
    if (winner) {
      r.cleanupAt = now + 30_000;
      market().recoverMinocShipment(now);
    }
    const headline = winner
      ? winner.name + ' brought the last cart of iron out of Minoc.'
      : 'Minoc fell. Smelters appeal for iron on the trade road.';
    press(headline);
    const hour = ctx.dayNight.hourOfDay(now);
    const queue = (world._livingWorld.morningEditions ??= []);
    queue.push({
      due: now + (((hour < 6 ? 6 : 30) - hour) / 24) * ctx.dayNight.cyclePeriodMs,
      text: winner
        ? 'Morning edition / Minoc thanks ' + winner.name + ' for bringing the last cart home.'
        : 'Morning edition / Minoc counts the cost of the orc siege.',
    });
    if (queue.length > 12) queue.shift();
    dirty();
    tell(headline + '  [herald');
  }
  let lastHour;
  function tick() {
    const now = clock(),
      r = raid(),
      queue = world._livingWorld?.morningEditions;
    if (queue?.length) {
      const hour = ctx.dayNight.hourOfDay(now);
      for (let i = queue.length - 1; i >= 0; i--) {
        if (queue[i].due <= now || (lastHour < 6 && hour >= 6)) press(queue.splice(i, 1)[0].text);
      }
      lastHour = hour;
    } else lastHour = undefined;
    if (r?.phase === 'won' && r.cleanupAt) {
      if (r.cleanupAt <= now) {
        clean(r);
        delete r.cleanupAt;
        dirty();
      } else {
        const mara = world.mobiles.get(r.mara);
        const elapsed = now - world._livingWorld.ironRelitAt;
        const strike = Math.floor((elapsed - 1300) / 3600);
        if (mara?.labWave === r.key && strike >= 0 && strike < 5 && strike !== r.strike) {
          r.strike = strike;
          ctx.scriptRuntime.api.combat?.animate?.(world, mara, 9, { frameCount: 6 });
        }
      }
    }
    if (!live(r)) return;
    if (now >= r.ends) return finish(r, null);
    if (r.carrier) {
      const m = world.mobiles.get(r.carrier);
      if (!m?.client || m.client._closed || m.ghost || m.dead || !close(m, gate, 22)) {
        r.carrier = 0;
        dirty();
        tell('The shipment is back at the vein. Use [gmland minoc load.');
      }
    }
  }
  world.events.on('mobile:killed', ({ victim }) => {
    const r = raid();
    if (r?.phase !== 'defence' || r.key !== victim?.labWave || clock() >= r.ends) return;
    const i = r.guards.indexOf(victim.serial);
    if (i < 0) return;
    r.guards.splice(i, 1);
    controlled.delete(victim.serial);
    if (!r.guards.length) {
      r.phase = 'freight';
      tell('The road is clear! Double-click the ore at 2575, 478, then return to Mara.');
    }
    dirty();
  });
  function start(actor) {
    for (const id of controlled) if (!world.mobiles.has(id)) controlled.delete(id);
    if (controlled.size + guards.length + 1 > 128) throw Error('Clear previous waves first.');
    const r = {
      key: 'minoc:' + randomUUID(),
      phase: 'defence',
      ends: clock() + 600000,
      refs: [],
      guards: [],
      carrier: 0,
    };
    try {
      for (const [kind, x, y] of guards) {
        const m = ctx.spawnFactory(world, kind, point(x, y));
        if (!m || m.isPlayer) throw Error('Missing raider: ' + kind);
        m.labWave = r.key;
        m.tameable = false;
        r.guards.push(m.serial);
        r.refs.push(m.serial);
        controlled.add(m.serial);
        if (!ctx.ai.bindings.has(m.serial)) throw Error('Missing AI on ' + kind);
      }
      const guide = world.createMobile({
        ...foreman,
        name: 'Mara the forewoman',
        body: 401,
        direction: 7,
        hue: 0x83ea,
        kind: 'minoc-forewoman',
        invulnerable: true,
        notoriety: 7,
      });
      guide.labWave = r.key;
      guide.invulnerable = true;
      guide.kind = 'minoc-forewoman';
      r.mara = guide.serial;
      r.refs.push(guide.serial);
      controlled.add(guide.serial);
      for (const [layer, itemId, hue] of [
        [22, 0x1f03, 0x489],
        [11, 0x203c, 0x45e],
        [6, 0x140c, 0x973],
        [1, 0x13e3, 0],
      ]) {
        world.createItem({ itemId, layer, hue, parent: guide.serial, movable: false });
      }
      for (const [itemId, x, y, name] of dressing) {
        const it = world.createItem({ ...point(x, y), itemId, name, movable: false, _noDecay: true });
        it.atelierKey = r.key;
        if (!r.ore) r.ore = it.serial;
        r.refs.push(it.serial);
      }
      move(actor, gate);
    } catch (error) {
      clean(r);
      throw error;
    }
    market().setMinocShortage(true, clock());
    world._livingWorld.minocRaid = r;
    press('Mara calls for aid! Orcs have taken the Minoc iron mine.');
    for (const s of visitors()) ctx.handlers.refreshSurroundings(s);
    tell('The iron road is cut. Help Mara at [gmland minoc join.');
  }
  function show(state) {
    const r = raid(),
      m = state.mobile,
      gumps = ctx.scriptRuntime.api.gumps;
    const status = market().minocStatus(clock());
    const {
      button,
      text,
      show: send,
    } = fieldSheet(
      gumps,
      state,
      0x4d494e43,
      'The Fall of Minoc',
      'Trammel   /   ' +
        (phaseNames[r?.phase] ?? 'A call from the miners') +
        (live(r) ? '    ·    ' + Math.ceil((r.ends - clock()) / 1000) + ' s remaining' : ''),
    );
    const act = (op) => () => {
      if (raid() === r) run(state, op);
    };
    text(24, 92, 'MARA   /   Forewoman of the North Shaft', 53);
    const quote =
      r?.phase === 'won'
        ? '“The forges are lit again. You have our thanks.”'
        : r?.phase === 'lost'
          ? '“The shaft is lost. Our smiths still need supplies.”'
          : r?.phase === 'freight'
            ? '“The shaft is clear. Bring me the sealed shipment.”'
            : '“My last cart is still inside. Please bring my miners home.”';
    text(24, 121, quote);
    text(
      24,
      158,
      'I     Clear the shaft to the northeast.' + (live(r) ? '   ' + r.guards.length + ' raiders left.' : ''),
      r?.phase === 'defence' ? 70 : 1153,
    );
    text(
      24,
      186,
      'II    Take the iron at 2575, 478. Return to Mara at 2563, 488.',
      r?.phase === 'freight' ? 70 : 1153,
    );
    text(
      24,
      221,
      status.active
        ? 'Iron levy   +' +
            status.surchargePct +
            '%    /    Deliver ' +
            status.remaining +
            ' ingots for relief.'
        : 'Iron trade   /   No emergency levy.',
      53,
    );
    text(
      24,
      248,
      r?.carrier
        ? r.carrier === m.serial
          ? 'You carry the iron. Stay near the mine.'
          : 'Another miner is carrying the shipment.'
        : 'You can also help local smiths with [townlife.',
    );
    if (live(r)) {
      button(1, 24, 297, 'Go to mine entrance', act('join'));
      if (r.phase === 'freight')
        button(
          2,
          285,
          297,
          r.carrier === m.serial ? 'Hand in iron' : 'Load shipment',
          act(r.carrier === m.serial ? 'deliver' : 'load'),
        );
    } else if (gm(state)) button(3, 24, 297, 'Start the raid', act('start'));
    else text(24, 297, 'A GM can start a new raid.');
    button(4, 24, 341, 'Refresh report', act('report'));
    button(5, 285, 341, 'Read the Herald', () => ctx.systems.herald.open(state, gumps));
    if (gm(state) && r) button(6, 24, 386, 'Stop and clear raid', act('stop'));
    send('server:gm-land:fall-of-minoc');
  }
  function run(state, op = '') {
    const actor = state.mobile;
    if (!actor?.isPlayer || actor.client !== state || state._closed) return;
    tick();
    const r = raid();
    const say = (msg) => state.sendSystemMessage('Minoc / ' + msg);
    if (['start', 'stop'].includes(op) && !gm(state)) return say('Only a GM can change the siege.');
    if (op === 'stop') {
      reset();
      return say('The exercise has ended.');
    }
    if (!['start', 'join', 'load', 'deliver'].includes(op)) return show(state);
    if (actor.ghost || actor.dead) return say('Return to life before joining the miners.');
    try {
      if (op === 'start') {
        if (live(r)) return say('A raid is already in progress.');
        if (r?.refs.length) clean(r);
        return start(actor);
      }
      if (!live(r)) return say('No raid is in progress.');
      if (op === 'join') {
        if (actor.serial === r.carrier) return say('Return on foot with the shipment.');
        move(actor, gate);
        return say('Clear the northeast shaft. Use [gmland minoc for the report.');
      }
      if (r.phase !== 'freight') return say('Clear the shaft first.');
      if (op === 'load') {
        if (!close(actor, vein) || r.carrier) return say('Stand by the unclaimed ore at 2575, 478.');
        r.carrier = actor.serial;
        dirty();
        return say(
          'Take the sealed iron to Mara at 2563, 488. Double-click her or use [gmland minoc deliver.',
        );
      }
      if (!close(actor, foreman) || r.carrier !== actor.serial) return say('The carrier must stand by Mara.');
      if (
        !canTakeSeal(world, actor) ||
        !ctx.game.mobile.giveItem(
          actor,
          {
            itemId: 0x1f09,
            weight: 1,
            name: 'Minoc • Seal of the Iron Road',
            hue: 0x8a5,
            blessed: true,
            accountBound: true,
          },
          { randomGrid: true },
        )
      )
        return say('Make space in your pack for the miners’ seal.');
      finish(r, actor);
    } catch (e) {
      say(e.message);
    }
  }
  function use(state, id) {
    const r = raid();
    if (!live(r) || (id !== r.ore && id !== r.mara)) return false;
    run(state, id === r.ore ? 'load' : r.carrier === state.mobile?.serial ? 'deliver' : 'report');
    return true;
  }
  return { run, tick, reset, use, inside: (m) => live(raid()) && close(m, gate, 22) };
}
