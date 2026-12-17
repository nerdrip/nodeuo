// Run from the repository root with node tools/audit/ai-pressure.mjs.
// Use virtual 500 ms deadlines. CPU time and the production pulse budget are real.
import { World } from '../../apps/server/src/world/world.js';
import { AIScheduler } from '../../apps/server/src/world/ai.js';
import registerGuards from '../../apps/scripts/src/npcs/ai/faction-guard-ai.js';

// Keep the original back-to-back workload as the default. The longer
// run observes one populated world without replacing it mid-process.
const sustained = process.argv.includes('--sustained');
const rounds = sustained ? 1000 : 160;
const warmup = 24;
const remoteCount = 12000;
const activeCount = 160;

function distribution(values) {
  values.sort((a, b) => a - b);
  const at = (p) => (values.length ? Number(values[Math.ceil(values.length * p) - 1].toFixed(3)) : null);
  return { samples: values.length, p50: at(0.5), p95: at(0.95), p99: at(0.99), max: at(1) };
}

function run(players, guards) {
  const world = new World();
  const ai = new AIScheduler(world, { pauseWhenNoPlayers: true });
  const pulseMs = [];
  const responseMs = [];
  let started;
  let clock = 1_800_000_000_000;
  let measured = false;
  let missingTargets = 0;
  let probe;
  let previous;
  let before;
  const realNow = Date.now;
  try {
    Date.now = () => clock;
    const spawn = (x, y) => world.createMobile({ map: 1, x, y, hp: 100 });
    for (let i = 0; i < players; i++) {
      const player = spawn(100 + (i % 12), 100 + Math.floor(i / 12));
      player.client = { send() {} };
      player.faction = 'ally';
    }
    world.enableOnlineMobileIndex();
    registerGuards({ world, ai });
    ai.registerBehavior({
      name: 'watch',
      tick(_ctx, mob) {
        if (!ai.nearestOnline(mob, 18)) missingTargets++;
        if (probe === mob) {
          if (measured)
            responseMs.push(Math.max(0, clock - previous - ai.tickIntervalMs) + performance.now() - started);
          previous = clock;
        }
      },
    });
    // Put active NPCs last so the probe also catches starvation behind distant mobs.
    for (let i = 0; i < remoteCount; i++) {
      ai.attach(spawn(400 + ((i * 193) % 5120), 400 + ((i * 47) % 3200)), 'watch');
    }
    for (let i = 0; i < activeCount; i++) {
      const mob = spawn(98 + (i % 16), 99 + Math.floor(i / 16));
      mob.faction = 'ally';
      ai.attach(mob, i < guards ? 'faction-guard' : 'watch');
      probe = mob;
    }
    previous = clock;
    for (let i = -warmup; i < rounds; i++) {
      if (i === 0) {
        measured = true;
        before = ai.runtimeSnapshot();
      }
      clock += ai.tickIntervalMs;
      started = performance.now();
      ai._tickAll();
      if (measured) pulseMs.push(performance.now() - started);
    }
    const stats = ai.runtimeSnapshot();
    if (missingTargets || Object.values(stats.behaviors).some((b) => b.errors))
      throw new Error('Invalid target or behavior failure');
    return {
      players,
      guards,
      pulseMs: distribution(pulseMs),
      responseMs: distribution(responseMs),
      missedProbeTicks: rounds - responseMs.length,
      activeTicks: stats.ticked - before.ticked,
      expectedTicks: rounds * activeCount,
      budgetYields: stats.budgetYields - before.budgetYields,
    };
  } finally {
    Date.now = realNow;
  }
}

const results = sustained ? [run(96, 32)] : [run(1, 0), run(96, 32)];
console.log(JSON.stringify({ node: process.version, rounds, warmup, remoteCount, activeCount, results }));
