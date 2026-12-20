// The seven local Tokuno trials. Landmarks are installed by [createworld;
// all progress lives on the existing per-character chain entry.
import { registerWorldContentSeed } from '../_world-content.js';
import { getDefaultMobile } from '../_mobile-types.js';
import { applyNpcOutfit, broadcastNpc, hasNpcClothing } from '../npcs/vendors/_spawn.js';

const CHAIN = 'haochis-trials';
const PILGRIM = 'haochi-pilgrim';
const TRANCE = 'haochi-meditation';
const TWO_HOURS = 2 * 60 * 60 * 1000;
const ESCORT_KEY = 'zento:isamu-jima';
const TRIAL_MASTER = 'haochi-trial-master';
const TAO = 'daimyo-tao';
const TOKUNO = 4;
const ZENTO_GATE = { x: 802, y: 1204, z: 25, map: TOKUNO };
const ISAMU_GATE = { x: 1169, y: 998, z: 41, map: TOKUNO };

// Near the Makoto shrine and Zento Bank in ServUO Data/Locations/tokuno.xml.
const LANDMARKS = [
  { kind: TRIAL_MASTER, name: 'Haochi, master of trials', x: 718, y: 1163, z: 25 },
  { kind: TAO, name: 'Daimyo Tao', x: 737, y: 1255, z: 30 },
  { kind: 'emperor-of-tokuno', name: 'The Emperor of Tokuno', x: 733, y: 1255, z: 30 },
];

export const DUEL_OPPONENT = {
  definitionId: 'duel-opponent', name: 'a student of Haochi', bodyId: 0x190,
  hp: 65, str: 55, dex: 45, int: 35, notoriety: 6, aggroRange: 5,
  attackInterval: 2400, behavior: 'aggressive', gold: [0, 0],
};

const progress = player => player?._chainQuests?.[CHAIN];
const active = (p, stage) => p && !p.completed && p.stage === stage;
const alive = m => m && m.hp > 0 && !m.ghost;
const sameLayer = (a, b) => (a.nodeUOWorldLayer || 'base') === (b.nodeUOWorldLayer || 'base');
const distance = (a, b) => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));
const near = (a, b, range = 2) => a.map === b.map && distance(a,b) <= range
  && Math.abs(a.z - b.z) <= 16;
const say = (player, message) => player.client?.sendSystemMessage?.(message);

function standing(api, pos) {
  const z = api.game.movement.findStandingZ(TOKUNO, pos.x, pos.y, pos.z);
  return Number.isFinite(z) ? { map: TOKUNO, x: pos.x, y: pos.y, z } : null;
}

function removeMobile(api, mob) {
  if (!mob || mob.client || mob.isPlayer) return false;
  api.ai?.detach?.(mob);
  if (!api.game.mobile.destroy(mob)) return false;
  if (api.protocol?.removeEntity) api.game.sendToClientsNear(mob, api.protocol.removeEntity(mob.serial));
  return true;
}

function dressNpc(api, npc) {
  const preset = npc.kind === PILGRIM ? 'peasant' : npc.kind === TRIAL_MASTER ? 'warrior' : 'noble';
  if (!hasNpcClothing(api, npc)) applyNpcOutfit(api, npc, preset);
}

function createNpc(api, data) {
  const npc = api.game.mobile.create({ body: 0x190, hp: 75, notoriety: 7, invulnerable: true, ...data });
  if (npc) {
    dressNpc(api, npc);
    broadcastNpc(api, npc);
  }
  return npc;
}

function seed(api) {
  const marker = cfg => api.game.findMobile(m => !m.client && !m.isPlayer
    && m.kind === cfg.kind && m.map === TOKUNO && distance(m,cfg) <= 3);
  return registerWorldContentSeed(api, CHAIN, {
    apply(opts) {
      if (opts?.facets && !opts.facets.includes(TOKUNO)) return { added: 0 };
      let added = 0, failed = 0;
      for (const cfg of LANDMARKS) {
        if (marker(cfg)) continue;
        const pos = standing(api, cfg);
        if (pos && createNpc(api, { ...cfg, ...pos })) added++;
        else failed++;
      }
      return { added, failed };
    },
    remove(opts) {
      if (opts?.facets && !opts.facets.includes(TOKUNO)) return { removed: 0 };
      let removed = 0;
      for (const cfg of LANDMARKS) {
        const mob = marker(cfg);
        if (mob?.name === cfg.name && mob.x === cfg.x && mob.y === cfg.y && removeMobile(api,mob)) removed++;
      }
      return { removed };
    },
  });
}

function challenge(api, player, teacher, p) {
  if (p.counters['slay:duel-opponent'] >= 3) return say(player, 'Claim your victory in the quest journal.');
  const previous = p.duelSerial && api.game.mobileBySerial(p.duelSerial);
  if (alive(previous) && previous.kind === DUEL_OPPONENT.definitionId) {
    return say(player, 'Your challenger is still waiting at ' + previous.x + ', ' + previous.y + '.');
  }
  const pos = standing(api, { x: teacher.x + 2, y: teacher.y + 1, z: teacher.z });
  const opponent = pos && api.ctx?.spawnFactory?.(api.world, DUEL_OPPONENT.definitionId, pos);
  if (!opponent || opponent.kind !== DUEL_OPPONENT.definitionId || !alive(opponent)
    || api.game.mobileBySerial(opponent.serial) !== opponent) return say(player, 'No student is ready to duel.');
  p.duelSerial = opponent.serial;
  api.ai.wake?.(opponent, player);
  say(player, 'Defeat this student, then return to me for your next duel.');
}

// Count online server ticks only. A reload, sleep, disconnect or long
// scheduler gap can never grant the missing wall-clock interval.
function meditate(api, player, focused) {
  const p = progress(player);
  if (!active(p, 2) || p.counters['special:meditate-2h'] || !player.client || !alive(player)) return;
  const { client, x, y, z, map, hp, _lastMoveAt, _lastDamageAt } = player;
  const still = m => alive(m) && m.client === client && m.x === x && m.y === y && m.z === z && m.map === map
    && m._lastMoveAt === _lastMoveAt && m._lastDamageAt === _lastDamageAt && m.hp >= hp
    && !(m.flags & 0x40) && !client.combatant && !m.combatant;
  if (!still(player)) return say(player, 'Leave combat to begin the Trial of Self-Mastery.');
  let last = Date.now();
  api.statusEffects.apply(player, {
    name: TRANCE, icon: api.statusEffects.BUFF_ICONS?.ActiveMeditation,
    durationMs: TWO_HOURS + 5000, tickIntervalMs: 1000,
    onRemove(m) { focused.delete(m); },
    tick(m, world, now) {
      if (progress(m) !== p || !active(p, 2) || !still(m)) {
        api.statusEffects.remove(m, TRANCE, world);
        if (m.client === client) say(m, 'Meditation paused. Use [meditate to resume.');
        return;
      }
      const elapsed = now - last;
      last = now;
      if (elapsed < 0 || elapsed > 3000) return;
      p.meditatedMs = Math.min(TWO_HOURS, (p.meditatedMs ?? 0) + elapsed);
      if (p.meditatedMs < TWO_HOURS) return;
      api.statusEffects.remove(m, TRANCE, world);
      api.systems.questChains.recordAction(m, 'special', 'meditate-2h');
      say(m, 'Self-Mastery complete. Claim your reward with [chain advance haochis-trials.');
    },
  });
  focused.add(player);
  say(player, 'Self-Mastery: ' + Math.floor((p.meditatedMs ?? 0) / 60000) + '/120 minutes. Stay still and out of combat.');
}

function pilgrimFor(api, player, p) {
  const mob = p?.escortSerial && api.game.mobileBySerial(p.escortSerial);
  return mob?.kind === PILGRIM && mob.escortMasterSerial === player.serial && mob.escortQuestId === CHAIN ? mob : null;
}

function takeEscort(api, player, tao, p) {
  if (p.counters['escort:' + ESCORT_KEY]) return say(player, 'The pilgrim has arrived. Claim your reward.');
  const old = pilgrimFor(api, player, p);
  if (old && alive(old) && near(old, tao, 6)) {
    return say(player, 'Your pilgrim awaits. Lead them to the Makoto moongate at 802, 1204.');
  }
  const pos = standing(api, { ...tao, y: tao.y + 1 });
  if (!pos) return say(player, 'There is no space for a pilgrim here.');
  if (old) removeMobile(api, old);
  const npc = createNpc(api, {
    ...pos, kind: PILGRIM, name: 'a pilgrim to Isamu-Jima',
    escortMasterSerial: player.serial, escortQuestId: CHAIN,
    escortDestination: 'isamu-jima', escortAcceptedAt: Date.now(),
    escortExpiresAt: Date.now() + 30 * 60 * 1000,
  });
  if (!npc) return;
  p.escortSerial = npc.serial;
  api.ai.attach(npc, PILGRIM);
  say(player, 'Take the pilgrim to the Makoto gate (802, 1204) within 30 minutes. Wait for them and select Isamu-Jima.');
}

function follow(api, ctx, npc, state) {
  if (ctx.now < (state.nextStepAt ?? 0)) return;
  state.nextStepAt = ctx.now + 300;
  const master = api.game.mobileBySerial(npc.escortMasterSerial);
  const p = progress(master);
  if (!active(p, 3) || p.escortSerial !== npc.serial || npc.escortExpiresAt <= ctx.now) {
    removeMobile(api, npc);
    return;
  }
  if (!master.client || !alive(master) || npc.map !== master.map || !sameLayer(npc, master)) return;
  const dist = distance(npc, master);
  if (dist <= 1 || dist > 18) return;
  // Keep the escort on walkable terrain and in the owner's sight.
  const path = api.ai.findPath(npc, master.x, master.y, { maxNodes: 180 });
  if (path?.length && api.ai.stepMobile(npc, path[0])) ctx.broadcastMove(npc);
}

function arrive(api, { player, gate, origin }) {
  const p = progress(player);
  if (!active(p, 3) || !alive(player) || !player.client || !near(origin, ZENTO_GATE)
    || gate?.script !== 'public-moongate' || !near(gate, ZENTO_GATE, 0)
    || !near(player, ISAMU_GATE, 0) || api.game.itemBySerial(gate.serial) !== gate) return;
  const npc = pilgrimFor(api, player, p);
  if (!alive(npc) || npc.escortExpiresAt <= Date.now() || !sameLayer(npc, player)
    || !near(npc, origin, 3) || !near(npc, gate, 3)) {
    say(player, 'Your pilgrim was not at the gate. Return to Makoto-Jima to collect them.');
    return;
  }
  const landing = standing(api, { ...ISAMU_GATE, x: ISAMU_GATE.x + 1 }) ?? ISAMU_GATE;
  if (!api.game.mobile.teleport(npc, landing, { selfUpdate:false }) || !near(npc, player)) return;
  api.systems.questChains.recordAction(player, 'escort', ESCORT_KEY);
  delete p.escortSerial;
  removeMobile(api, npc);
  say(player, 'The pilgrim has reached Isamu-Jima. Claim your reward with [chain advance haochis-trials.');
}

export default function register(api) {
  if (!api.monsters || !api.game?.mobile || !api.ai || !api.events) return () => {};
  const focused = new Set();
  const ownsTemplate = !getDefaultMobile(api.monsters, DUEL_OPPONENT.definitionId);
  if (ownsTemplate) api.monsters.register(DUEL_OPPONENT);
  const template = getDefaultMobile(api.monsters, DUEL_OPPONENT.definitionId);
  const unseed = seed(api);
  api.ai.registerBehavior({
    name: PILGRIM,
    tick: (ctx, mob, state) => follow(api, ctx, mob, state),
  });
  for (const mob of api.game.allMobiles()) {
    if (!mob.isPlayer && !mob.client && (mob.kind === PILGRIM || LANDMARKS.some(cfg => cfg.kind === mob.kind))) {
      dressNpc(api, mob);
    }
    if (mob.kind === PILGRIM && mob.escortQuestId === CHAIN) api.ai.attach(mob, PILGRIM);
    if (mob.kind === DUEL_OPPONENT.definitionId && !mob.client && alive(mob)
      && api.ai.behaviors?.has('aggressive') && !api.ai.bindings?.has(mob.serial)) api.ai.attach(mob, 'aggressive');
  }
  function speak({ player, target }) {
    const p = progress(player);
    if (!p || p.completed || !player.client || !alive(player) || !alive(target)
      || target.client || target.isPlayer || target.hidden || target.controlMaster || target.map !== TOKUNO
      || !sameLayer(target, player) || !near(player, target)
      || api.game.mobileBySerial(target.serial) !== target) return;
    if (target.kind === TRIAL_MASTER && active(p, 0) && near(target, { ...LANDMARKS[0], map:TOKUNO }, 4)) {
      challenge(api, player, target, p);
    }
    if (target.kind === TAO && active(p, 3) && near(target, { ...LANDMARKS[1], map:TOKUNO }, 4)) {
      takeEscort(api, player, target, p);
    }
  }
  function leave(player) {
    const p = progress(player);
    if (!p) return;
    if (focused.has(player)) api.statusEffects.remove(player, TRANCE, api.world);
    const pilgrim = pilgrimFor(api, player, p);
    if (pilgrim) removeMobile(api, pilgrim);
    delete p.escortSerial;
    const opponent = p.duelSerial && api.game.mobileBySerial(p.duelSerial);
    if (opponent?.kind === DUEL_OPPONENT.definitionId) removeMobile(api, opponent);
    delete p.duelSerial;
  }
  const handlers = {
    'mobile:doubleclick': speak,
    'skill:meditation': ({ player }) => meditate(api, player, focused),
    'travel:moongate': event => arrive(api, event),
    'player:logout': ({ mobile }) => leave(mobile),
    'mobile:killed': ({ victim }) => leave(victim),
  };
  for (const [event, fn] of Object.entries(handlers)) api.events.on(event, fn);
  return () => {
    for (const [event, fn] of Object.entries(handlers)) api.events.off(event, fn);
    for (const player of focused) api.statusEffects.remove(player, TRANCE, api.world);
    api.ai.unregisterBehavior(PILGRIM);
    unseed();
    if (ownsTemplate && getDefaultMobile(api.monsters, DUEL_OPPONENT.definitionId) === template) api.monsters.unregister(DUEL_OPPONENT.definitionId);
  };
}
