// Time travel composes read-only save comparisons with isolated AI trials.
// A replay has no command field, filesystem path or reference to a live actor.
export function mountTimeMachine(root, { api, esc, signal }) {
  root.innerHTML = `<div class="gl-bar"><h2>Time machine</h2><span class="gl-kicker">Read-only snapshots · isolated trials</span></div>
    <div class="gl-row">
      <label class="wide">Before<select data-t="before"></select></label>
      <label class="wide">After<select data-t="after"></select></label>
      <button data-t="diff">Compare saves</button></div>
    <div data-t="report"></div>
    <h3>Branch an encounter</h3>
    <p>Run a baseline and a changed version with the same seed. The test scripts use a separate arena with team targeting and simplified movement. A pulse affects only living actors at the chosen second.</p>
    <div class="gl-row">
      <label class="wide">Team one<input data-t="one" list="gl-kinds" value="dragon" maxlength="65"></label>
      <label>Count<input type="number" min="1" max="8" value="1" data-t="n1"></label>
      <label class="wide">Team two<input data-t="two" list="gl-kinds" value="evil-mage" maxlength="65"></label>
      <label>Count<input type="number" min="1" max="8" value="4" data-t="n2"></label>
      <label>Seed<input data-t="seed" type="number" min="0" max="4294967295" value="314"></label></div>
    <div class="gl-row">
      <label class="wide">Branch B<select data-t="effect"><option value="heal">Restore health</option><option value="drain">Drain mana</option><option value="rally">Restore mana</option></select></label>
      <label>Team<select data-t="side"><option value="0">One</option><option value="1">Two</option></select></label>
      <label>Second<input data-t="time" type="number" min="0.5" max="60" step="0.5" value="6"></label>
      <label>% of maximum<input data-t="percent" type="number" min="1" max="100" value="50"></label>
      <button class="gl-go" data-t="run">Run A / B</button><button data-t="export" disabled>Export report</button></div>
    <p role="status" data-t="note"></p>
    <div data-t="results"></div>`;
  const el = (key) => root.querySelector('[data-t="' + key + '"]');
  const on = (key, fn) => el(key).addEventListener('click', fn, { signal });
  let revision, diff, trials, busy = false, online, checkpoints;
  const text = (value) => { el('note').textContent = value; };
  function controls() {
    el('diff').disabled = busy || checkpoints.length < 2;
    el('run').disabled = busy || !online;
    el('export').disabled = busy || !(diff || trials);
    el('run').title = online ? '' : 'Start GM Land first.';
  }
  async function run(fn) {
    if (busy) return;
    busy = true; controls();
    try { await fn(); } catch (e) { if (!signal.aborted) text(e.message); }
    finally { busy = false; controls(); }
  }
  const position = (r) => r ? esc(r.join(' · ')) : '—';
  const table = (headers, rows) => '<table><thead><tr>' + headers.map((s) => '<th>' + s + '</th>').join('') +
    '</tr></thead><tbody>' + rows.map((row) => '<tr>' + row.map((v) => '<td>' + v + '</td>').join('') + '</tr>').join('') + '</tbody></table>';
  function showLedger(before, after) {
    if (!before || !after) return '<p>Town ledger unavailable for this comparison.</p>';
    const fields = [
      ['Minoc siege', 'phase'], ['Raiders left', 'raiders'], ['Ore in transit', 'carrying'],
      ['Relief ingots needed', 'ingotsNeeded'], ['Market shipments', 'shipments'],
      ['Dispatches', 'news'], ['Active notices', 'notices'], ['Queued morning editions', 'queuedEditions'],
    ];
    const show = (v) => typeof v === 'boolean' ? (v ? 'Yes' : 'No') : esc(String(v));
    const changes = fields.filter(([,key]) => before[key] !== after[key]).length;
    return '<details' + (changes ? ' open' : '') + '><summary>Minoc and town ledger · ' +
      (changes ? changes + ' changed' : 'unchanged') + '</summary>' +
      table(['At save time','Before','After'], fields.map(([name, key]) => [
        name, show(before[key]), before[key] === after[key] ? show(after[key]) : '<strong>' + show(after[key]) + '</strong>',
      ])) + '</details>';
  }
  on('diff', () => run(async () => {
    const ids = { before: el('before').value, after: el('after').value };
    const key = revision;
    text('Reading immutable checkpoints…');
    const d = await api('POST', '/api/gm-land/compare', ids);
    if (signal.aborted || key !== revision) return;
    if (d.error) throw Error(d.error);
    diff = { ids, ...d };
    const label = (id) => esc(checkpoints.find((c) => c.id === id)?.label);
    el('report').innerHTML = '<h3>' + label(ids.before) + ' → ' + label(ids.after) + '</h3>' +
      table(['Entities','Before','After','Added','Removed','Moved','Updated'], Object.entries(d.counts).map(([k,v]) =>
        [k, d.before[k], d.after[k], v.added,v.removed,v.moved,v.updated])) +
      '<p>Dead mobiles ' + d.before.dead + ' → ' + d.after.dead + ' · Gold stacks (GP) ' + d.before.gold + ' → ' + d.after.gold + '</p>' +
      showLedger(d.before.ledger, d.after.ledger) +
      '<details><summary>Changes by serial · up to 48</summary><div class="wi-changes">' +
      table(['Entity','Change','Before','After'], d.changes.map((c) => ['#' + c.serial,c.action,position(c.from),position(c.to)])) +
      '</div></details>' + (d.templates.length ? '<p>Use a creature from the second save for team one. Replays use current test templates and scripts.</p><div class="gl-buttons">' +
        d.templates.map(([kind,count]) => '<button data-kind="' + esc(kind) + '" data-count="' + count + '">' + esc(kind) + ' × ' + count + '</button>').join('') + '</div>' : '');
    text('Comparison ready. Neither checkpoint was restored.');
  }));
  el('report').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-kind]');
    if (!b) return;
    el('one').value = b.dataset.kind;
    el('n1').value = Math.min(8, +b.dataset.count);
  }, { signal });
  on('run', () => run(async () => {
    const base = { action:'scenario', seed:+el('seed').value, walls:[], groups: [
      { side:0, kind:el('one').value.trim(), count:+el('n1').value },
      { side:1, kind:el('two').value.trim(), count:+el('n2').value },
    ] };
    const pulse = { turn:+el('time').value * 2, percent:+el('percent').value, effect:el('effect').value, side:+el('side').value };
    const results = [];
    for (const spec of [base, { ...base, pulse }]) {
      text(results.length ? 'Running branch B…' : 'Running baseline A…');
      const result = await api('POST','/api/gm-land/control',spec);
      if (signal.aborted) return;
      if (result.error) throw Error(result.error);
      results.push(result);
    }
    const [a,b] = results;
    if (a.code !== b.code) throw Error('Scripts or templates changed during the comparison. Run again.');
    trials = results;
    const side = (t) => t.actors.filter((a) => a.hp > 0 && a.team === pulse.side + 1).length;
    const metrics = [['Survivors on selected team',side(a),side(b)],['Duration (s)',a.time / 1000,b.time / 1000],
      ...Object.keys(a.stats).map((k) => [esc(k),a.stats[k],b.stats[k]])];
    const maxTime = Math.max(a.frames.length,b.frames.length) - 1;
    const hp = (frame) => frame.reduce((n,row,i) => n + (a.actors[i].team === pulse.side + 1 ? row[2] : 0), 0);
    const line = (r, color) => '<polyline stroke="' + color + '" fill="none" stroke-width="2.5" points="' +
      r.frames.map((f,i) => [i * 560 / maxTime, 101 - 99 * hp(f) / Math.max(1,hp(r.frames[0]))].join(',')).join(' ') + '"/>';
    const x = 560 * pulse.turn / maxTime;
    el('results').innerHTML = '<h3>' + esc(base.groups.map((g) => g.count + ' × ' + g.kind).join(' vs ')) + '</h3>' +
      '<p>Team ' + (pulse.side + 1) + ' health · A gold / B mint · ' + esc(pulse.effect) + ' ' + pulse.percent + '% at ' + pulse.turn / 2 + 's · seed ' + base.seed + ' · ' + esc(a.code) + '</p>' +
      '<svg viewBox="-4 -4 568 110" role="img" aria-label="Team health over the simulated encounter">' +
      '<rect width="560" height="102" fill="#081418"/>' + line(a,'#ffd27b') + line(b,'#6be3cc') +
      (x <= 560 ? '<path stroke="#eee" stroke-dasharray="3 3" d="M' + x + ' 0v102"/>' : '') + '</svg>' +
      table(['Metric','A · baseline','B · branch','B − A'], metrics.map(([k,a,b]) => [k,a,b,b - a]));
    text(b.time < pulse.turn * 500 ? 'Encounter ended before the pulse. Choose an earlier time.' :
      a.digest === b.digest ? 'Identical simulation traces.' : 'Comparison complete. Export to review both event logs and frames.');
  }));
  on('export', () => {
    const a = document.createElement('a');
    a.download = 'gm-land-comparison.json';
    a.href = URL.createObjectURL(new Blob([JSON.stringify({ version:1, diff, trials },null,2)], { type:'application/json' }));
    a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  });
  return (lab) => {
    online = lab.phase === 'online' && !lab.busy;
    checkpoints = lab.checkpoints;
    const key = checkpoints.map((c) => c.id).join(',');
    if (key !== revision) {
      revision = key; diff = null;
      const options = checkpoints.map((c) => '<option value="' + esc(c.id) + '">' + esc(c.label) + ' · ' + new Date(c.at).toLocaleString() + '</option>').join('');
      el('before').innerHTML = el('after').innerHTML = options;
      if (checkpoints.length >= 2) el('before').selectedIndex = 1;
      el('report').textContent = checkpoints.length < 2 ? 'Save two checkpoints to compare them.' : '';
    }
    controls();
  };
}
