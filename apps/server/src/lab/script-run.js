// Run trusted shard behaviour modules in a disposable worker. Randomness is
// scoped to that worker. The parent shard and its other jobs never replace Math.random.
import { Worker, workerData, parentPort } from 'node:worker_threads';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import * as protocol from '@uo/protocol';
import { hitChance, rollDamage } from '../combat-formulas.js';
import { readDefinitionRows } from '../../../scripts/src/_definition-layers.js';

const files = {
  aggressive: 'aggressive',
  mage: 'mage-ai',
  archer: 'archer-ai',
  necro: 'necro-ai',
  mystic: 'mystic-ai',
  necromage: 'necromage-ai',
  paladin: 'paladin-ai',
  samurai: 'samurai-ai',
  spellbinder: 'spellbinder-ai',
  spellweaving: 'spellweaving-ai',
};
const directions = [
  [0, -1],
  [1, -1],
  [1, 0],
  [1, 1],
  [0, 1],
  [-1, 1],
  [-1, 0],
  [-1, -1],
];
function validate(input) {
  if (
    !Number.isInteger(input?.seed) ||
    input.seed < 0 ||
    input.seed > 0xffffffff ||
    !Array.isArray(input.groups) ||
    input.groups.length < 2 ||
    input.groups.length > 6 ||
    ![0, 1].every((side) => input.groups.some((g) => g.side === side))
  )
    throw Error('Choose a seed and two teams.');
  for (const g of input.groups)
    if (
      ![0, 1].includes(g.side) ||
      typeof g.kind !== 'string' ||
      g.kind.length > 65 ||
      !Number.isInteger(g.count) ||
      g.count < 1 ||
      g.count > 8
    )
      throw Error('Invalid creature group.');
  if (input.groups.reduce((n, g) => n + g.count, 0) > 24) throw Error('At most 24 actors.');
  if (
    !Array.isArray(input.walls) ||
    input.walls.length > 100 ||
    input.walls.some((p) => !Number.isInteger(p) || p < 0 || p >= 289 || p % 17 < 5 || p % 17 > 11)
  )
    throw Error('Use the central 7 columns for walls.');
  const pulse = input.pulse;
  if (pulse != null && (!Number.isInteger(pulse.turn) || pulse.turn < 1 || pulse.turn > 120 ||
      ![0, 1].includes(pulse.side) || !['heal', 'drain', 'rally'].includes(pulse.effect) ||
      !Number.isInteger(pulse.percent) || pulse.percent < 1 || pulse.percent > 100))
    throw Error('Choose a valid team, time and pulse strength.');
  return {
    seed: input.seed,
    ...(pulse != null ? { pulse: { turn: pulse.turn, side: pulse.side, effect: pulse.effect, percent: pulse.percent } } : {}),
    groups: input.groups.map(({ kind, side, count }) => ({ kind, side, count })),
    walls: [...new Set(input.walls)].sort((a, b) => a - b),
  };
}
export function runScriptTrial(data, root = path.resolve(import.meta.dirname, '../../../scripts/src')) {
  const input = validate(data);
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL(import.meta.url), {
      execArgv: [],
      workerData: { job: 'script-trial', input, root },
      resourceLimits: { maxOldGenerationSizeMb: 128 },
    });
    const timer = setTimeout(() => {
      reject(Error('Trial exceeded its time budget.'));
      worker.terminate();
    }, 9000);
    worker.once('error', reject);
    worker.once('message', (r) => {
      if (r.error) reject(Error(r.error));
      else resolve(r.value);
      worker.terminate();
    });
    worker.once('exit', () => {
      clearTimeout(timer);
      reject(Error('Trial ended without a result.'));
    });
  });
}
async function execute(input, root) {
  let rand = input.seed;
  Math.random = () => (rand = (Math.imul(rand, 1664525) + 1013904223) >>> 0) / 4294967296;
  const defs = readDefinitionRows(path.join(root, 'data/config'), 'monsters');
  const templates = new Map(defs.map((t) => [t.definitionId, t]));
  const behaviors = new Map(),
    walls = new Set(input.walls);
  const world = { mobiles: new Map(), items: new Map() };
  const actors = [],
    events = [],
    frames = [],
    stats = { damage: 0, mana: 0, casts: 0, steps: 0, targetChanges: 0, ticks: 0 };
  let time = 0;
  const event = (type, from, to, n) => {
    if (events.length < 512) events.push({ time, type, from: from.serial, to: to?.serial ?? 0, n });
  };
  const cell = (x, y) => x + 17 * y;
  const free = (x, y) => x >= 0 && x < 17 && y >= 0 && y < 17 && !walls.has(cell(x, y));
  function step(m, d) {
    const [dx, dy] = directions[d & 7];
    if (!free(m.x + dx, m.y + dy) || actors.some((a) => a.hp > 0 && a.x === m.x + dx && a.y === m.y + dy))
      return false;
    m.x += dx;
    m.y += dy;
    m.direction = d & 7;
    m.steps++;
    stats.steps++;
    return true;
  }
  function findPath(m, gx, gy) {
    const queue = [[m.x, m.y, []]],
      seen = new Set([cell(m.x, m.y)]);
    for (const [x, y, route] of queue) {
      if (x === gx && y === gy) return route;
      for (const [dir, [dx, dy]] of directions.entries()) {
        const next = cell(x + dx, y + dy);
        if (
          free(x + dx, y + dy) &&
          !seen.has(next) &&
          ((x + dx === gx && y + dy === gy) ||
            !actors.some((a) => a !== m && a.hp > 0 && a.x === x + dx && a.y === y + dy))
        ) {
          seen.add(next);
          queue.push([x + dx, y + dy, [...route, dir]]);
        }
      }
    }
    return [];
  }
  const api = {
    world,
    protocol,
    monsters: { get: (id) => templates.get(id), kinds: () => templates.keys() },
    log() {},
    ai: { behaviors, registerBehavior: (b) => behaviors.set(b.name, b), stepMobile: step, findPath },
    commands: { register() {} },
    combat: {
      hitChance,
      rollDamage,
      animate() {},
      damage(w, victim, n, source) {
        const a = source?.attacker ?? source;
        const amount = Math.max(0, Math.min(victim.hp, n | 0));
        victim.hp -= amount;
        a.damage += amount;
        stats.damage += amount;
        event(victim.hp ? 'hit' : 'defeat', a, victim, amount);
      },
    },
  };
  const tally = [0, 0],
    hash = createHash('sha256');
  for (const g of input.groups) {
    const cfg = templates.get(g.kind);
    if (!cfg) throw Error('Unknown template in the script copy: ' + g.kind);
    const behavior = cfg.ai === 'melee' ? 'aggressive' : cfg.ai || 'aggressive';
    if (!Object.hasOwn(files, behavior))
      throw Error('The rehearsal does not implement ' + behavior + ' yet. Try a combat template.');
    if (!behaviors.has(behavior)) {
      const file = path.join(root, 'npcs/ai', files[behavior] + '.js');
      hash.update(await readFile(file));
      const { default: register } = await import(pathToFileURL(file).href);
      register(api);
      if (!behaviors.has(behavior)) throw Error('Missing AI behavior ' + behavior);
    }
    hash.update(JSON.stringify(cfg));
    for (let i = 0; i < g.count; i++) {
      const n = tally[g.side]++;
      const attr = (k, fb) => (Number.isFinite(cfg[k]) ? cfg[k] : fb);
      const hp = attr('hp', 100),
        mana = attr('mana', attr('manaMax', 0));
      const a = {
        kind: g.kind,
        name: cfg.name,
        body: cfg.bodyId,
        behavior,
        team: g.side + 1,
        serial: actors.length + 1,
        x: g.side ? 13 + Math.floor(n / 15) : 3 - Math.floor(n / 15),
        y: 8 + (n % 2 ? 1 : -1) * Math.ceil((n % 15) / 2),
        z: 0,
        map: 1,
        str: attr('str', 50),
        dex: attr('dex', 50),
        int: attr('int', 50),
        armor: attr('ar', attr('armor', Math.floor(attr('str', 50) / 10))),
        weaponSkill: attr('weaponSkill', Math.min(100, Math.floor(attr('str', 50) * 0.7))),
        stam: attr('dex', 50),
        hp,
        hpMax: hp,
        mana,
        manaMax: attr('manaMax', mana),
        damage: 0,
        steps: 0,
        spent: 0,
        client: { send() {} },
        state: { ...behaviors.get(behavior).initState?.(), kind: g.kind, targetSerial: 0 },
      };
      actors.push(a);
    }
  }
  actors.forEach((a) => world.mobiles.set(a.serial, a));
  const frame = () =>
    frames.push(actors.map((a) => [a.x, a.y, a.hp, Math.floor(a.mana), a.state.targetSerial || 0]));
  const costs = new Map();
  frame();
  const started = performance.now();
  for (let turn = 1; turn <= 120; turn++) {
    time = turn * 500;
    const pulse = input.pulse;
    if (pulse?.turn === turn) {
      for (const a of actors) {
        if (a.team !== pulse.side + 1 || a.hp <= 0) continue;
        const field = pulse.effect === 'heal' ? 'hp' : 'mana';
        const maximum = field === 'hp' ? a.hpMax : a.manaMax;
        const initial = a[field], amount = Math.ceil(maximum * pulse.percent / 100);
        a[field] = Math.max(0, Math.min(maximum, initial + (pulse.effect === 'drain' ? -amount : amount)));
        event(pulse.effect, a, a, a[field] - initial);
      }
    }
    for (const a of actors) {
      if (a.hp <= 0) continue;
      let target = world.mobiles.get(a.state.targetSerial);
      if (!target || target.hp <= 0) {
        const dist = (b) => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));
        target = actors.filter((b) => b.hp > 0 && b.team !== a.team).sort((l, r) => dist(l) - dist(r))[0];
        if (!target) break;
        a.state.targetSerial = target.serial;
        stats.targetChanges++;
        event('target', a, target, 0);
      }
      const before = a.mana,
        t = performance.now();
      behaviors
        .get(a.behavior)
        .tick({ world, now: time, broadcastMove() {}, broadcastSpeech() {} }, a, a.state);
      const cost = performance.now() - t;
      costs.set(a.behavior, (costs.get(a.behavior) ?? 0) + cost);
      stats.ticks++;
      if (before - a.mana > 0.5) {
        const spent = Math.round(before - a.mana);
        stats.mana += spent;
        stats.casts++;
        a.spent += spent;
        event('cast', a, target, spent);
      }
    }
    frame();
    if (new Set(actors.filter((a) => a.hp > 0).map((a) => a.team)).size < 2) break;
  }
  const elapsed = performance.now() - started;
  const summary = actors.map(({ kind, behavior, serial, team, hp, hpMax, damage, steps, spent }) => ({
    kind,
    behavior,
    serial,
    team,
    hp,
    hpMax,
    damage,
    steps,
    spent,
  }));
  const digest = createHash('sha256').update(JSON.stringify({ summary, frames, events })).digest('hex');
  return {
    input,
    code: hash.digest('hex').slice(0, 12),
    time,
    stats,
    actors: summary,
    frames,
    events,
    digest,
    elapsed,
    costs: Object.fromEntries(costs),
  };
}
if (workerData?.job === 'script-trial') {
  try {
    parentPort.postMessage({ value: await execute(workerData.input, workerData.root) });
  } catch (e) {
    parentPort.postMessage({ error: e.message });
  }
}
