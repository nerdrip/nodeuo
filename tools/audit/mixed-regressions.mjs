import { isDeepStrictEqual } from 'node:util';
import { voyageCount, stepMs } from './mixed-patrol.mjs';

// A single noisy run should not fail solely because a sub-ms timer doubled.
// Relative and absolute thresholds must both be crossed.
function measurements(r) {
  const rows = [];
  const add = (name, value, floor = 1, unit = 'ms') => rows.push({ name, value, floor, unit });
  for (const phase of [
    'total',
    'startup',
    'login',
    'encounters',
    'firstShutdown',
    'restart',
    'secondShutdown',
  ])
    add('phase.' + phase, r.phasesMs?.[phase], 50);
  for (const key of ['rssBytes', 'heapUsedBytes']) {
    add('peak.' + key, r.profiler?.[key]?.max / 1048576, 8, 'MiB');
    add('median.' + key, r.profiler?.[key]?.p50 / 1048576, 8, 'MiB');
  }
  if (r.retainedHeap) {
    add('postGC.heap', r.retainedHeap[0]?.after / 1048576, 8, 'MiB');
    add('postGC.restoredHeap', r.retainedHeap[1]?.after / 1048576, 8, 'MiB');
  }
  if (r.autosaveMs?.count) add('save.interval.p95', r.autosaveMs.p95, 10);
  if (r.scenario?.spectator) {
    add('spectator.p95', r.stage?.spectator?.p95);
    add('spectator.p99', r.stage?.spectator?.p99);
    add('spectator.received', r.stage?.spectator?.receivedBytes, 1024, 'B');
  }
  if (r.spellTrace) {
    add('magic.cursor', r.spellTrace.cursorMs, 50);
    add('magic.target', r.spellTrace.targetMs, 5);
  }
  if (r.slow) add('positions.recovery', r.slow.catchUpMs, 100);
  if (r.walkingIntervals?.count) add('movement.loop.p95', r.walkingIntervals.p95, 2);
  for (const kind of ['tcp', 'ws', 'nodeuo']) {
    for (const name of ['create', 'reconnect', 'ping', 'move', 'status', 'skills']) {
      const sample = r.byTransportMs?.[kind]?.[name];
      add(
        kind + '.' + name + '.p95',
        sample?.count ? sample.p95 : NaN,
        ['create', 'reconnect'].includes(name) ? 35 : 1,
      );
    }
  }
  for (const key of ['ai', 'scripts']) {
    add(key + '.mean', r[key]?.calls ? r[key].meanMs : NaN, 0.025);
    add(key + '.max', r[key]?.calls ? r[key].maxMs : NaN, 2);
  }
  return rows;
}

function validation(report, label) {
  const failures = [];
  const check = (ok, name) => {
    if (!ok) failures.push(label + ': ' + name);
  };
  check(report?.schema === 2, 'unsupported format');
  check(report?.ok === true, 'scenario did not finish cleanly');
  for (const key of ['inventory', 'positions', 'movement', 'encounters', 'relog'])
    check(report?.checks?.[key] === true, key);
  const groups = report?.scenario?.groups;
  check(groups >= 1 && report?.clients === groups * 3, 'participant count');
  check(report?.inventoryItems >= report?.clients * 3, 'missing inventory count');
  check(report?.rounds >= report?.scenario?.rounds, 'incomplete patrol');
  check(report?.runtime?.node && report.runtime.arch && report.runtime.platform, 'missing runtime');
  check(report?.rejected === 0, 'rejected movement');
  check(report?.worldDeltas > 0 && report.worldAcks >= report.worldDeltas, 'world acknowledgement');
  if (report?.scenario?.save) check(report.autosaves >= 1, 'missing interval save');
  if (report?.scenario?.slow) {
    check(
      report.slow?.evictions > 0 &&
        report.slow?.repaired > 0 &&
        report.slow?.catchUpMs <= 5000 &&
        !report.slow.active &&
        report.slow.healthyEvictions === 0,
      'position recovery',
    );
  }
  if (report?.scenario?.mode === 'capacity') {
    const walkers = report.clients - (report.scenario.events || report.scenario.spectator ? 1 : 0);
    if (report.scenario.spectator) {
      check(report.checks?.spectator && report.stage?.spectator?.count === report.stage?.completed,
        'incomplete spectator delivery');
    }
    if (report.scenario.events)
      check(
        report.encounters?.legs?.length === voyageCount((report.rounds * stepMs) / 1000),
        'incomplete voyages',
      );
    check(
      report.stage?.completed === report.rounds * walkers && report.stage.missed === 0,
      'missed scheduled patrol',
    );
    check(
      report.encounters?.voyage?.tiles === 2 && report.stage?.shops > 0,
      'missing boat or vendor activity',
    );
  }
  if (['siege', 'capacity'].includes(report?.scenario?.mode)) {
    const e = report.encounters;
    check(e?.spell?.damage > 0 && e.bossSwingMs > 0, 'spell or boss swing');
    check(e?.purchases?.length === groups && e?.pvpSwingsMs?.length === groups, 'purchase or PvP count');
    check(report.waves?.length === report.scenario.waves, 'missing reconnect wave');
    check(
      report.waves?.every((w) => w.count >= 3 && w.count % 3 === 0 && w.durationMs > 0),
      'incomplete reconnect wave',
    );
  }
  return failures;
}

// Client-issued operations must match. Server output, AI decisions and
// packet counts can legitimately vary while performing the same work.
export function workload(r) {
  return {
    scenario: r.scenario,
    rounds: r.rounds,
    saves: r.autosaves,
    shops: r.stage?.shops,
    journeys: r.encounters?.legs?.length,
    transportSamples: ['tcp', 'ws', 'nodeuo'].map((mode) =>
      ['create', 'reconnect', 'ping', 'move', 'status', 'skills'].map(
        (op) => r.byTransportMs?.[mode]?.[op]?.count,
      ),
    ),
    waves: r.waves?.map((w) => w.count),
    scene: r.slow?.records,
    inventory: r.inventoryItems,
    runtime: [r.runtime?.node, r.runtime?.platform, r.runtime?.arch],
    probes: [!!r.retainedHeap, !!r.spellTrace, !!r.autosaveMs?.count],
  };
}

export function compareMixed(before, after, threshold = 20) {
  if (!Number.isFinite(threshold) || threshold < 0 || threshold > 1000)
    throw Error('Choose a percentage between 0 and 1000.');
  const failures = [...validation(before, 'before'), ...validation(after, 'after')];
  if (!isDeepStrictEqual(before.scenario, after.scenario))
    failures.push('The scenarios differ. Use identical workload flags.');
  if (!isDeepStrictEqual(workload(before), workload(after)))
    failures.push('Different workload or measurement setup. Repeat with equal operations, rounds and saves.');
  if (before.inventoryItems !== after.inventoryItems) failures.push('Inventory counts do not match.');
  for (const key of ['node', 'arch', 'platform']) {
    if (before.runtime?.[key] !== after.runtime?.[key]) failures.push('Runtime mismatch: ' + key);
  }
  const rows = [];
  const prior = new Map(measurements(before).map((r) => [r.name, r.value]));
  for (const { name, value, floor, unit } of measurements(after)) {
    const previous = prior.get(name);
    if (![previous, value].every((v) => Number.isFinite(v) && v >= 0)) {
      failures.push('Missing measurement: ' + name);
      continue;
    }
    const delta = value - previous;
    const percent = previous ? (100 * delta) / previous : null;
    const regression = delta > floor && delta > (previous * threshold) / 100;
    rows.push({ name, unit, before: previous, after: value, delta, percent, regression });
  }
  if (before.walkingIntervals?.count && !after.walkingIntervals?.count)
    failures.push('Missing movement interval samples.');
  const scripts = [];
  const old = new Map((before.scripts?.top ?? []).map((r) => [r.label, r]));
  for (const current of after.scripts?.top ?? []) {
    const prev = old.get(current.label);
    if (!prev?.calls || !current.calls) continue;
    const was = prev.totalMs / prev.calls,
      is = current.totalMs / current.calls;
    scripts.push({ name: current.label, before: was, after: is, delta: is - was, calls: current.calls });
  }
  scripts.sort((a, b) => b.delta - a.delta);
  return {
    threshold,
    runs: [before, after].map((r) => ({
      label: r.label,
      release: r.runtime?.release,
      patrolRounds: r.rounds,
      profilerSamples: r.profiler?.heapUsedBytes?.count,
      aiCalls: r.ai?.calls,
      scriptCalls: r.scripts?.calls,
    })),
    failures,
    rows: failures.length ? [] : rows,
    scripts: failures.length ? [] : scripts,
    regressions: failures.length ? [] : rows.filter((r) => r.regression).map((r) => r.name),
  };
}

// Match the first N calls of *each* shared callback. Extra timer firings
// at a sampling boundary must not change the composition of the comparison.
export function matchedPatrolCosts(runs) {
  const traces = runs.map(run => run.stage?.callsMs);
  if (!traces.every(t => t?.ai?.length)) return;
  const counts = Object.entries(traces[0]).map(([key, values]) =>
    [key, Math.min(values.length, ...traces.map(t => t[key]?.length ?? 0))]).filter(([, n]) => n);
  return traces.map((trace, i) => {
    const collect = ai => {
      const ms = counts.filter(([key]) => (key === 'ai') === ai)
        .flatMap(([key, n]) => trace[key].slice(0, n));
      if (!ms.length || !ms.every(v => Number.isFinite(v) && v >= 0)) throw Error('Invalid patrol cost samples');
      return { calls: ms.length, meanMs: ms.reduce((a, b) => a + b, 0) / ms.length };
    };
    return { label: runs[i].label, ai: collect(true), scripts: collect(false) };
  });
}

export function compareSeries(before, after, threshold = 20) {
  if (before.length !== after.length || before.length < 1 || before.length % 2 === 0 || before.length > 15)
    throw Error('Use an equal odd number of runs on both sides, up to 15.');
  const pairs = before.map((run, i) => compareMixed(run, after[i], threshold));
  if (pairs.length === 1) {
    if (!pairs[0].failures.length && before[0].stage?.callsMs)
      pairs[0].matched = matchedPatrolCosts([...before, ...after]);
    return pairs[0];
  }
  const failures = pairs.flatMap((pair, i) => pair.failures.map((line) => 'Pair ' + (i + 1) + ' · ' + line));
  if (before.some((run) => !isDeepStrictEqual(workload(run), workload(before[0]))))
    failures.push('All pairs must use a common workload.');
  const median = (values) => values.sort((a, b) => a - b)[Math.floor(values.length / 2)];
  const rows = [],
    scripts = [];
  if (!failures.length) {
    // Limit callback deltas to labels present on both sides of every run.
    // Membership of the top twelve can change between samples.
    for (const first of pairs[0].scripts) {
      const group = pairs.map((pair) => pair.scripts.find((r) => r.name === first.name));
      if (group.some((r) => !r)) continue;
      const before = median(group.map((r) => r.before));
      const after = median(group.map((r) => r.after));
      scripts.push({
        name: first.name,
        before,
        after,
        delta: after - before,
        calls: median(group.map((r) => r.calls)),
      });
    }
    scripts.sort((a, b) => b.delta - a.delta);
    for (const first of pairs[0].rows) {
      const group = pairs.map((pair) => pair.rows.find((r) => r.name === first.name));
      if (group.some((r) => !r)) continue;
      const old = median(group.map((r) => r.before)),
        current = median(group.map((r) => r.after));
      const delta = current - old,
        percent = old ? (100 * delta) / old : null;
      const flags = group.filter((r) => r.regression).length;
      rows.push({
        ...first,
        before: old,
        after: current,
        delta,
        percent,
        flags,
        regression: flags > pairs.length / 2,
      });
    }
  }
  return {
    threshold,
    failures,
    rows,
    runs: pairs.flatMap((p) => p.runs),
    scripts,
    pairs: pairs.length,
    matched: !failures.length ? matchedPatrolCosts([...before, ...after]) : undefined,
    regressions: rows.filter((r) => r.regression).map((r) => r.name),
  };
}
