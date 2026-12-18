import { setTimeout as delay } from 'node:timers/promises';

// Observe stalls in the driver independently of the shard. If the event
// loop was suspended there may be no poll at the scheduled timeout.
export function driverClock(intervalMs = 20) {
  let cpu = process.cpuUsage();
  let loop = performance.eventLoopUtilization();
  let worst = null;
  let previous = performance.now(),
    max = 0,
    stalls = 0;
  const tick = () => {
    const now = performance.now(),
      lag = now - previous - intervalMs;
    previous = now;
    const nextCpu = process.cpuUsage();
    const nextLoop = performance.eventLoopUtilization();
    if (lag > 100) {
      stalls++;
      if (lag > max) worst = {
        wallMs: Math.round(lag + intervalMs),
        processCpuMs: Math.round((nextCpu.user + nextCpu.system - cpu.user - cpu.system) / 1000),
        loopActiveMs: Math.round(nextLoop.active - loop.active),
        loopIdleMs: Math.round(nextLoop.idle - loop.idle),
      };
    }
    cpu = nextCpu;
    loop = nextLoop;
    max = Math.max(lag, max);
  };
  const timer = setInterval(tick, intervalMs);
  timer.unref();
  return () => {
    clearInterval(timer);
    tick();
    return { over100Ms: stalls, maxLagMs: Math.round(max), worst };
  };
}
export function failureType(client, error) {
  if (client.identity?.transport === 'nodeuo' && client.client?.state === 'open' && !client.client.nodeUOJsonTransport)
    return 'upgrade-missing';
  if (client.refused) return 'login-refused';
  if (client.closeCode === 1013) return 'service-busy';
  if (client.closeCode != null) return 'ws-closed';
  if (client.socket?.destroyed) return 'tcp-closed';
  if (/Timed out|TimeoutError/i.test(error?.message ?? '')) return 'timeout';
  return 'protocol-or-transport';
}

// Only aggregate machine-generated timings and fixed vocabulary leave this
// process. Never include a connection object, a close reason or an exception.
export function summarizeEntry(clients, mode, stats) {
  const transports = {};
  for (const kind of ['tcp', 'ws', 'nodeuo']) {
    const selected = clients.filter((c) => c.identity.transport === kind);
    const phases = {};
    const errors = [];
    for (const client of selected) {
      for (const [phase, ms] of Object.entries(client.entry.ms)) (phases[phase] ??= []).push(ms);
      if (client.entry.failure) errors.push(client.entry.failure);
    }
    transports[kind] = {
      attempts: selected.length,
      ready: selected.length - errors.length,
      errors,
      phasesMs: Object.fromEntries(Object.entries(phases).map(([k, a]) => [k, stats(a)])),
    };
  }
  return { mode, transports };
}

export async function serverEntry(server) {
  server.entry = null;
  server.child.send({ type: 'entry' });
  const deadline = performance.now() + 3000;
  while (!server.entry && performance.now() < deadline) await delay(5);
  if (!server.entry) throw Error('No login counters from child');
  return server.entry;
}

export async function drainLogins(server, clients) {
  await Promise.all(clients.map((c) => c.close()));
  const until = performance.now() + 5000;
  do {
    const actual = await serverEntry(server);
    if (actual.connections === 0) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  } while (performance.now() < until);
  throw Error('A previous login wave did not drain');
}
