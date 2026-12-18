import { readFileSync, realpathSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { compareSeries } from './mixed-regressions.mjs';

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    threshold: { type: 'string', default: '20' },
    strict: { type: 'boolean' },
    json: { type: 'boolean' },
  },
});
if (positionals.length !== 2)
  throw Error('Usage: node tools/audit/mixed-compare.mjs BEFORE AFTER [--threshold 20] [--strict] [--json]');
const runs = positionals.map((ids) => {
  const labels = ids.split(',');
  const sources = new Set();
  return labels.map((id) => {
    const path = id.endsWith('.json')
      ? id
      : /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,62}$/.test(id)
        ? 'artifacts/audit/mixed-runs/' + id + '.json'
        : null;
    if (!path) throw Error('Use a saved label or a local JSON path.');
    const source = realpathSync(path);
    if (sources.has(source)) throw Error('Use separate runs for each sample.');
    sources.add(source);
    return JSON.parse(readFileSync(source, 'utf8'));
  });
});
const result = compareSeries(runs[0], runs[1], Number(values.threshold));
if (values.json) console.log(JSON.stringify(result, null, 2));
else {
  const fmt = (n) => Number(n.toFixed(3));
  console.log('Mixed shard comparison', ...positionals);
  if (result.pairs)
    console.log(
      'Medians of ' + result.pairs + ' pairs. A majority of threshold breaches flags a regression.',
    );
  console.table(result.runs);
  if (result.matched) {
    console.log('Same call counts per callback during spectator patrol');
    console.table(result.matched.map(({ label, ai, scripts }) => ({
      label, ai: ai.calls, aiMeanMs: fmt(ai.meanMs), scripts: scripts.calls, scriptMeanMs: fmt(scripts.meanMs),
    })));
  }
  console.table(
    result.rows.map((row) => ({
      metric: row.name,
      unit: row.unit,
      before: fmt(row.before),
      after: fmt(row.after),
      change: row.percent == null ? '—' : fmt(row.percent) + '%',
      ...(result.pairs ? { breaches: row.flags } : {}),
      flag: row.regression ? 'slower or larger' : '',
    })),
  );
  if (result.scripts.length) {
    console.log('Matching hot scripts by mean cost per call (ms)');
    console.table(
      result.scripts.map((row) => ({
        name: row.name,
        before: fmt(row.before),
        after: fmt(row.after),
        delta: fmt(row.delta),
        calls: row.calls,
      })),
    );
  }
  if (result.failures.length) console.error(result.failures.join('\n'));
  else console.log('Gameplay and persistence checks passed.');
  console.log('Threshold breaches:', result.regressions.length);
}
if (result.failures.length || (values.strict && result.regressions.length)) process.exitCode = 1;
