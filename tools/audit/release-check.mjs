import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

const root = fileURLToPath(new URL('../../', import.meta.url));
const pkg = process.env.npm_execpath;
if (!pkg) throw Error('Use pnpm release:check from the workspace root.');
const node = process.execPath;
const checks = [];
function add(name, command, args, cwd = root) {
  checks.push({ name, command, args, cwd });
}
const script = (name, file, ...args) => add(name, node, ['tools/audit/' + file + '.mjs', ...args]);
const test = (where, workers, ...files) =>
  add(where + ' tests', node, [
    pkg,
    '--dir',
    'apps/' + where,
    'exec',
    'vitest',
    'run',
    '--maxWorkers=' + workers,
    '--testTimeout=25000',
    '--hookTimeout=25000',
    ...files,
  ]);

add('Whitespace', 'git', ['diff', '--check', 'HEAD']);
script('Architecture limits', 'architecture-budget');
script('Script Studio reference', 'scripting-reference', '--check');
script('World population and NPC outfits', 'xml-live-catalog', '--require-full', '--probe-kinds');
add('Production and workspace dependencies', node, [pkg, 'run', 'audit:security']);
if (process.argv.includes('--github')) script('Dependabot alerts', 'dependency-alerts', '--github');
add('Launcher isolation and lifecycle', node, [pkg, '--dir', 'apps/control-panel', 'test']);
add('Classic packets, negotiated schema and asset tools', node, [
  pkg, '-r', '--workspace-concurrency=1', '--filter', '@uo/protocol',
  '--filter', '@uo/nodeuo-protocol', '--filter', '@uo/extractor', 'test',
]);
test('bridge', 2);
test(
  'server',
  2,
  'server-production.test.js',
  'combat-feedback.test.js',
  'iron-road.test.js',
  'living-frontier.test.js',
  'player-charts.test.js',
  'world-inspector.test.js',
  'architect.test.js',
  'spell-composer.test.js',
  'world-boot-recovery.test.js',
  'createworld-spawners.test.js',
  'world-population-audit.test.js',
  'spawner.test.js',
  'civic-speech.test.js',
  'npc-outfits.test.js',
  'xml-servuo-items.test.js',
  'ml-fieldwork.test.js',
  'quest-landmark-upgrade.test.js',
  'admin-server.test.js',
  'admin-core-dom.test.js',
  'admin-world-setup.test.js',
  'catalogue-editor.test.js',
  'content-profile-store.test.js',
  'definition-layers-runtime.test.js',
  'layered-catalog-runtime.test.js',
  'item-studio-routes.test.js',
  'item-studio-preview.test.js',
  'servuo-costumes.test.js',
  'servuo-item-art.test.js',
  'servuo-template-art.test.js',
  'beverage-art.test.js',
  'npc-studio-animation.test.js',
  'item-studio-runtime.test.js',
  'npc-studio-routes.test.js',
  'map-terrain.test.js',
  'admin-workbench-rendering.test.js',
  'admin-assets-workbench.test.js',
  'multi-character-session.test.js',
  'netstate-close.test.js',
  'script-studio.test.js',
  'game-websocket-server.test.js',
  'wave2-architecture.test.js',
  'character-slot-config.test.js',
  'tcp-adapter.test.js',
  'local-control.test.js',
  ...'incident-window incident-costs mixed-patrol transaction-recovery event-direction haunted-tide harbour-watch aurora outbound-queues movement-visibility login-phases ai-pressure ai-perception combat-formulas enemy-behaviors gameplay-catalog-audit hunt.test boat-visibility boat-transactions realm-cycle async-login position-backlog mixed-regressions save-stages admin-routes performance-lab nodeuo-wave7 nodeuo-wave6 nodeuo-wave4 templates-ai native-client-login performance-wave3 mount-layer regional-scenes server-pressure ai-step ai-graphs nodeuo-replication nodeuo-modern operational-diagnostics sqlite-persistence persistence.test corpse-decay-broadcast'.split(
    ' ',
  ),
);
add('Save and population rehearsals', node, ['--test', 'tools/audit/shard-readiness.test.mjs']);
script('Interrupted write and recovery', 'recovery-drill');
script('TCP, WebSocket and negotiated clients', 'mixed-shard', '--groups', '1', '--rounds', '4');
script('Content catalogues and local changes', 'content-layers-browser');
script('World setup', 'world-setup-browser');
script('NPC outfits and fitting room', 'npc-wardrobe-browser');
script('Event editor', 'admin-director-browser');
script('Performance lab', 'performance-lab-browser');
test('client', 4);
add('Build client', node, [pkg, '--dir', 'apps/client', 'run', 'build']);
for (const label of [
  'dist',
  'hotkeys',
  'gump-layout',
  'movement-animation',
  'light-overlay',
  'light-points',
  'client-perf',
  'perf-budgets',
  'asset-cache',
]) {
  add('Built client / ' + label, node, ['scripts/smoke-' + label + '.mjs'], resolve(root, 'apps/client'));
}
const started = Date.now();
for (const [i, step] of checks.entries()) {
  console.log(`\n[${i + 1}/${checks.length}] ${step.name}`);
  const result = spawnSync(step.command, step.args, { cwd: step.cwd, stdio: 'inherit', windowsHide: true });
  if (result.error) throw result.error;
  if (result.status !== 0) throw Error(`Failed at ${step.name} (${result.signal ?? result.status})`);
}
console.log(
  `Local release checks passed in ${Math.round((Date.now() - started) / 1000)} s. No deployment was performed.`,
);
