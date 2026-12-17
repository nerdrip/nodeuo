// Trace a validated DAG with user-selected hypothetical branch results.
// The server alone resolves conditions, targets, rank and material payment.
export function traceProgram(graph, choices = new Map()) {
  const edges = new Map(), pending = new Map(), entries = new Map();
  for (const n of graph.nodes) {
    edges.set(n.id, []);
    pending.set(n.id, 0);
    entries.set(n.id, { node:n, active:n.type === 'start', at:0, incoming:[] });
  }
  for (const edge of graph.edges) {
    edges.get(edge.from).push(edge);
    pending.set(edge.to, pending.get(edge.to) + 1);
  }
  const queue = [...entries.values()].filter((r) => !pending.get(r.node.id));
  const trace = [];
  for (const entry of queue) {
    const { node, at, active } = entry;
    entry.index = trace.push(entry);
    const after = at + (node.type === 'delay' ? Number(node.config.ms) : 0);
    const open = choices.get(node.id) !== false;
    for (const e of edges.get(node.id)) {
      const row = entries.get(e.to);
      const fired = active && (e.fromPort === 'no' ? !open : open);
      row.incoming.push({ from:entry.index, fired, branch:node.type.endsWith('-gate') ? (e.fromPort === 'no' ? 'No' : 'Yes') : '' });
      if (fired) { row.active = true; row.at = Math.max(row.at, after); }
      pending.set(e.to, pending.get(e.to) - 1);
      if (!pending.get(e.to)) queue.push(row);
    }
  }
  return trace;
}

const escape = (v) => String(v ?? '').replace(/[&<>"']/g, (c) =>
  ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' })[c]);

export function openArcaneAnalysis(draft, cost, describe, apply) {
  const root = document.createElement('dialog');
  root.className = 'uo-panel arcane-book ab-analysis';
  root.setAttribute('aria-label','Spell analysis');
  const choices = new Map();
  const stat = (title, actual, needed, suffix = '') =>
    `<div><small>${title}</small><strong class="${actual < needed ? 'ab-error' : ''}">${actual} / ${needed}${suffix}</strong></div>`;
  root.innerHTML = `<header class="ab-top"><div class="ab-brand"><div><small>SPELL ANALYSIS</small>
    <h2>${escape(draft.name)}</h2></div></div><button data-close>Close</button></header>
    <div class="ab-insight"><section><h2>Trace a cast</h2><p>Toggle Yes or No to test a gate. Times start after casting.</p>
      <div class="ab-route"></div></section>
    <section><h2>Publication terms</h2><p>Current / minimum · all branches contribute to the price.</p>
    <div class="ab-stats">${stat('Mana',draft.mana,cost.requiredMana)}
      ${stat('Cast + recovery',draft.castTimeMs + draft.cooldownMs,cost.requiredRecovery,' ms')}</div>
    <p>Rank ${cost.requiredRank} · Power ${cost.impact} · Inscription ${cost.minScribeSkill}</p>
    <h3>One transferable scroll</h3>
    <ul>${cost.materials.map((m) => '<li>' + escape(m.amount) + ' × ' + escape(m.name) + '</li>').join('')}</ul>
    <label><span>Player school · optional</span><input maxlength="28" placeholder="Order of the Lantern" value="${escape(draft.schoolName)}"></label>
    <p>A school name groups editions in the Codex. The original magic school and skill checks still apply.</p>
    <div class="ab-error" role="status">${cost.errors.map(escape).join(' ')}</div>
    </section></div>
    <footer><span>Changes stay in the graph until you save or publish.</span>
      <button data-keep>Keep school</button>
      <button class="ab-bind" data-match>Meet minimums</button></footer>`;
  const route = root.querySelector('.ab-route');
  function refresh() {
    const rows = traceProgram(draft.graph, choices);
    route.innerHTML = rows.map(({node, index, active, at, incoming}) => {
      const sources = incoming.map(({from,branch,fired}) =>
        '<span class="' + (fired ? 'ab-lit' : '') + '">#' + from + ' ' + branch + '</span>').join(' ');
      const gate = node.type.endsWith('-gate');
      return `<div class="ab-step ${active ? 'ab-lit' : ''}"><b>${index}</b>
        <div><small>${sources || 'CAST'}</small><strong>${escape(node.type)} · ${escape(describe(node))}</strong></div>
        ${gate ? '<button data-test="' + (index - 1) + '" aria-pressed="' + (choices.get(node.id) !== false) + '">' +
           (choices.get(node.id) === false ? 'No' : 'Yes') + '</button>' : ''}
        <small>${active ? at + ' ms' : 'Skipped'}</small></div>`;
    }).join('');
    route.onclick = (event) => {
      const button = event.target.closest('[data-test]');
      if (!button) return;
      const id = rows[+button.dataset.test].node.id;
      choices.set(id, choices.get(id) === false);
      refresh();
      route.querySelector('[data-test="' + button.dataset.test + '"]').focus({preventScroll:true});
    };
  }
  refresh();
  root.addEventListener('click', (event) => {
    const b = event.target.closest('button');
    if (!b || b.hasAttribute('data-test')) return;
    if (!b.hasAttribute('data-close')) {
      const schoolName = root.querySelector('input').value.trim().replace(/\s+/gu,' ');
      if (schoolName && !/^[\p{L}\p{N}][\p{L}\p{N}\p{M} '.-]{1,27}$/u.test(schoolName)) {
        root.querySelector('[role=status]').textContent = 'Use 2–28 letters, numbers, spaces or ordinary punctuation for the school name.';
        return;
      }
      apply(schoolName, b.hasAttribute('data-match'));
    }
    root.close();
  });
  root.onkeydown = root.onkeyup = root.oncontextmenu = e => e.stopPropagation();
  root.onclose = () => root.remove();
  document.body.append(root);
  root.showModal();
  return root;
}
