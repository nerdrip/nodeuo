import assert from 'node:assert/strict';

import {
  CLIENT_PERF_BUDGETS,
  collectClientBudgetSnapshot,
  evaluateClientPerfBudgets,
  tickClientWindows,
} from '../src/shared/perf-budget.js';

const calls = [];
const tick = (dt, now) => calls.push(['manager', dt, now]);
const tickGumps = [{ tick: (dt, now) => calls.push(['gump', dt, now]) }];
assert.equal(tickClientWindows(null, 1, 2), 0);
assert.ok(tickClientWindows({ tick, tickGumps, gumps: [{ tick: assert.fail }] }, 1, 2) >= 0);
assert.ok(tickClientWindows({ gumps: tickGumps }, 3, 4) >= 0);
assert.deepEqual(calls, [['manager', 1, 2], ['gump', 1, 2], ['gump', 3, 4]]);

const ok = collectClientBudgetSnapshot({
  clientPerfStats: { tickMs: 52, uiTickMs: 3.5 },
  lightFrameStats: { lastMs: 2.0 },
  movementStats: { pending: 2 },
  pathfindStats: { lastMs: 4.0, lastVisited: 120 },
});

assert.deepEqual(evaluateClientPerfBudgets(ok), []);
assert.equal(ok.uiTickMs, 3.5);
assert.equal(collectClientBudgetSnapshot({ clientPerfStats: { tickMs: 40 } }).uiTickMs, 0);
assert.deepEqual(evaluateClientPerfBudgets({ uiTickMs: CLIENT_PERF_BUDGETS.uiTickMs }), []);

const bad = collectClientBudgetSnapshot({
  clientPerfStats: { uiTickMs: CLIENT_PERF_BUDGETS.uiTickMs + 1 },
  lightFrameStats: { lastMs: CLIENT_PERF_BUDGETS.lightTickMs + 1 },
  movementStats: { pending: CLIENT_PERF_BUDGETS.movementPending + 1 },
  pathfindStats: {
    lastMs: CLIENT_PERF_BUDGETS.pathfindMs + 1,
    lastVisited: CLIENT_PERF_BUDGETS.pathfindVisited + 1,
  },
});

const violations = evaluateClientPerfBudgets(bad);
assert.deepEqual(violations.map((v) => v.key).sort(), [
  'lightTickMs',
  'movementPending',
  'pathfindMs',
  'pathfindVisited',
  'uiTickMs',
]);

for (const v of violations) {
  assert.ok(v.value > v.limit, `${v.key} should report value over budget`);
}

console.log('[smoke:perf-budgets] ok');
