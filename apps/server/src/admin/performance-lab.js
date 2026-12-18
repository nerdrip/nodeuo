import { showIncidentPlot } from './incident-plot.js';
const labels = {
  acknowledgements: 'Movement acknowledgements',
  steps: 'Accepted steps',
  broadcast: 'Classic packet stream',
  visibility: 'Visible entities',
  integrity: 'World integrity',
  restored: 'Restored state',
};
const metricNames = {
  eventLoopLag: 'Event loop',
  packetHandler: 'Packet handling',
  tickDuration: 'Server tick',
  adminRequest: 'Admin API',
};
const packetNames = {
  '0x1D': 'Remove',
  '0x22': 'Acknowledgement',
  '0x21': 'Rejection',
  '0x77': 'Movement',
  '0x78': 'Incoming',
  '0xA1': 'Health',
  '0xA3': 'Stamina',
  '0xF3': 'World item',
};
const format = (value) => Number(value).toLocaleString('en-US', { maximumFractionDigits: 2 });
const mib = (value) => format(value / 1_048_576) + ' MiB';
const time = (value) => new Date(value).toLocaleTimeString();
function chart(values, description, id, floor = 0) {
  if (values.length < 2) return '<div class="pl-wait">Collecting samples…</div>';
  const max = Math.max(...values, 1);
  const min = floor ?? Math.min(...values);
  const points = values
    .map(
      (value, i) =>
        `${((i * 600) / (values.length - 1)).toFixed(2)},${(76 - ((value - min) / Math.max(1, max - min)) * 70).toFixed(2)}`,
    )
    .join(' ');
  return `<svg role="img" aria-label="${description}" viewBox="0 0 600 80" preserveAspectRatio="none">
    <defs><linearGradient id="${id}" x1="0" x2="0" y1="0" y2="1">
      <stop offset="0" stop-color="currentColor" stop-opacity=".32"/>
      <stop offset="1" stop-color="currentColor" stop-opacity=".02"/>
    </linearGradient></defs>
    <path d="M0 6H600M0 41H600M0 76H600" stroke="currentColor" opacity=".15" stroke-dasharray="4 4"/>
    <polygon points="0,76 ${points} 600,76" fill="url(#${id})"/>
    <polyline points="${points}" stroke="currentColor" stroke-width="2" fill="none" vector-effect="non-scaling-stroke"/>
  </svg>`;
}

function loginView(login) {
  if (!login) return '';
  const { active, channels, work } = login;
  const labels = {
    request: 'First login request',
    account: 'Account check · 0xA8',
    selection: 'Player choosing server',
    relay: 'Server relay · 0x8C',
    gameLogin: 'Relay hand-off',
    roster: 'Character list · 0xA9',
    choice: 'Player choosing character',
    character: 'Character entry · 0x1B',
    world: 'World ready · 0x55',
    negotiation: 'NodeUO acceptance',
  };
  const names = { tcp: 'TCP', ws: 'WebSocket', nodeuo: 'NodeUO' };
  const arrivals = Object.values(channels);
  const sum = (key) => arrivals.reduce((n, row) => n + row[key], 0);
  const waits = Object.entries(active)
    .map(([k, v]) => `<span>${labels[k]}</span><b>${v.waiting} · ${format(v.oldestMs)} ms</b>`)
    .join('');
  const percentile = (row) => (row?.samples ? format(row.p95) : '—');
  const columns = ['account', 'relay', 'roster', 'character', 'world', 'negotiation'];
  return `<section data-login-flow>
    <div class="pl-line"><strong>World entry</strong><small>Waiting · oldest</small></div>
    ${waits ? `<div class="pl-pairs">${waits}</div>` : '<p>No pending game logins.</p>'}
    <div class="pl-pairs">
      ${
        work
          ? `<span>Authentication workers</span><b>${work.active} / ${work.concurrency}</b>
      <span>Queued now / capacity</span><b>${work.waiting} / ${work.maxWaiting}</b>
      <span>Oldest queued job</span><b>${format(work.oldestWaitMs)} ms</b>
      <span>Queue peak / rejected jobs</span><b>${work.peakWaiting} / ${work.rejected}</b>
      <span>Queue / work p95</span><b>${percentile(work.queue)} / ${percentile(work.service)} ms</b>`
          : ''
      }
      <span>Entered / left early</span><b>${sum('ready')} / ${sum('abandoned')}</b>
      <span>Admission / login refusals</span><b>${sum('blocked')} / ${sum('rejected')}</b>
      <span>Expired NodeUO offers</span><b>${sum('expired')}</b>
    </div>
    <details><summary>Server phases · p95 in ms</summary>
      <div class="pl-pairs">
      ${Object.entries(channels)
        .map(
          ([name, ch]) =>
            `<span><strong>${names[name]}</strong></span><b>${ch.ready} entered</b>` +
            columns
              .filter((k) => ch.timings[k])
              .map(
                (k) =>
                  `<span>${labels[k]}</span><b>${percentile(ch.timings[k])} <small>n=${ch.timings[k].samples}</small></b>`,
              )
              .join(''),
        )
        .join('')}
      </div>
      <small>Up to 256 recent samples per phase. Totals since startup. Authentication also serves the panel. Server timings stop when packets are handed to the socket.</small>
    </details>
  </section>`;
}
function outboundView(q) {
  if (!q) return '';
  const size = (n) => format(n / 1024) + ' KiB';
  const status = q.slow ? 'Slow sockets' : q.waiting ? 'Queued' : 'Clear';
  const health = q.slow ? 'degraded' : q.waiting ? 'warming' : 'healthy';
  return `<section data-outbound>
    <div class="pl-line"><strong>Outbound queues</strong><span class="pl-label" data-health="${health}">${status}</span></div>
    <div class="pl-pairs">
      <span>Waiting / connected</span><b>${q.waiting} / ${q.connections}</b>
      <span>Above socket soft limit</span><b>${q.slow}</b>
      <span>Buffered by sockets</span><b>${size(q.socketBytes)}</b>
      <span>Oldest queued frame</span><b>${format(q.oldestMs)} ms</b>
      <span>Classic updates</span><b>${format(q.classic)}</b>
      <span>NodeUO reliable</span><b>${format(q.reliable)} · ${size(q.reliableBytes)}</b>
      <span>NodeUO replaceable</span><b>${format(q.latest)} · ${size(q.latestBytes)}</b>
    </div>
    <details><summary>Delivery totals · current sessions</summary>
      <div class="pl-pairs">
        <span>Removed or out of view</span><b>${format(q.invalidated)}</b>
        <span>Replaced by fresh data</span><b>${format(q.superseded)}</b>
        <span>Expired / replaceable evictions</span><b>${format(q.expired)} / ${format(q.evicted)}</b>
        <span>Drain turns yielding</span><b>${format(q.yields)}</b>
        <span>Peak NodeUO frames per turn</span><b>${format(q.peakFrames)}</b>
      </div>
      <small>Age covers application queues. Socket byte counts include data already handed to the transport. Check position recovery separately.</small>
    </details>
  </section>`;
}
function liveView(live, esc) {
  const rows = (entries) =>
    entries
      .map(
        (r) =>
          `<span style="overflow-wrap:anywhere">${esc(r.file)}<br><small>${esc(r.kind)} · ${r.calls} calls · ${r.errors} errors</small></span><b>${format(r.totalMs)} ms<br><small>max ${format(r.maxMs)}</small></b>`,
      )
      .join('');
  const { levels, eventLoopUtilizationPercent: elu, gcPauseMs: gc, memory, cache, queues } = live;
  const positions = live.positions;
  const load = cache.hits + cache.misses;
  const health =
    levels.status === 'healthy' && Object.values(levels.metrics).some((m) => m.status === 'warming')
      ? 'warming'
      : levels.status;
  const metrics = Object.values(levels.metrics)
    .map(
      (m) => `<div class="pl-metric">
    <span>${esc(metricNames[m.name] ?? m.name)}</span><b data-health="${esc(m.status)}">${m.samples ? format(m.p99) + ' ms' : '—'}</b>
    <small>${format(m.samples)} samples · target ${m.target} ms</small>
  </div>`,
    )
    .join('');
  return `<div class="pl-line">
    <strong>Live shard</strong><span class="pl-label" data-health="${esc(health)}">${esc(health)}</span>
    <small>${live.online == null ? '' : live.online + ' online · '}${time(live.at)}</small>
  </div>
  <div class="pl-caption">99th percentile · current service windows</div>
  <div class="pl-metrics">${metrics}</div>
  <div class="pl-line"><strong>JavaScript heap</strong><b>${memory ? mib(memory.heapUsed) : '—'}</b></div>
  ${chart(live.heap, 'Heap usage over the last samples', 'pl-heap', null)}
  <div class="pl-line"><small>${live.heap.length} snapshots</small><small>${memory ? 'Resident memory ' + mib(memory.rss) : 'Waiting for profiler'}</small></div>
  <div class="pl-pairs">
    <span>Event loop use · p95</span><b>${elu.samples ? format(elu.p95) + '%' : '—'}</b>
    <span>GC pause · p99</span><b>${gc.samples ? format(gc.p99) + ' ms' : '—'}</b>
    <span>Visibility cache hits</span><b>${load ? format((100 * cache.hits) / load) + '%' : '—'}</b>
    <span>Visibility / background queues</span><b>${queues.visibility} / ${queues.background}</b>
  </div>
  ${
    positions
      ? `<div class="pl-line"><strong>Position recovery</strong><small>Active connections</small></div>
  <div class="pl-pairs" data-position-recovery>
    <span>Queued / viewers repairing</span><b>${format(positions.pending)} / ${format(positions.repairing)}</b>
    <span>Oldest / peak wait</span><b>${format(positions.oldestMs)} / ${format(positions.peakAgeMs)} ms</b>
    ${positions.distantStaged ? `<span>Distant positions waiting</span><b>${format(positions.distantPending)}</b>
    <span>Distant updates combined</span><b>${format(positions.distantCombined)} / ${format(positions.distantCombined + positions.distantStaged)}</b>` : ''}
    <span>Evictions</span><b>${format(positions.evictions)}</b>
    <span>Positions resent / sweeps</span><b>${format(positions.repaired)} / ${format(positions.scans)}</b>
  </div>`
      : ''
  }
  ${loginView(live.login)}
  ${outboundView(live.outbound)}
  <div class="pl-line"><strong>Slowest systems</strong><small>p99</small></div>
  <div class="pl-pairs">${live.systems.map((s) => `<span>${esc(s.name)}</span><b>${format(s.p99)} ms</b>`).join('') || '<span>No system samples yet</span>'}</div>
  <div class="pl-line"><strong>Script callbacks & AI</strong><small>${live.scripts?.count ?? 0} sampled · total time</small></div>
  <div class="pl-pairs">${rows(live.scripts?.top ?? [])}</div>
  ${live.scripts?.alerts?.length ? `<p>Errors, slow calls or peak over 16.67 ms</p><div class="pl-pairs">${rows(live.scripts.alerts)}</div>` : ''}`;
}

function reportView(row, previous, esc) {
  const r = row.result;
  if (!r) return `<p>${esc(row.message || row.phase)}</p>`;
  const baseline = previous?.result;
  const comparable =
    baseline?.ok &&
    r.ok &&
    baseline.digest === r.digest &&
    baseline.requests === r.requests &&
    baseline.displacements === r.displacements &&
    baseline.windows === r.windows &&
    baseline.pulses.samples === r.pulses.samples;
  const difference = comparable && r.pulses.p95 - baseline.pulses.p95;
  const checks = Object.entries(r.checks)
    .map(
      ([name, ok]) =>
        `<span data-health="${ok ? 'healthy' : 'critical'}">${ok ? '✓' : '✕'} ${esc(labels[name])}</span>`,
    )
    .join('');
  return `<div class="pl-metrics">
    <div><span>Steps / s</span><b>${format(r.stepsPerSecond)}</b></div>
    <div><span>Pulse p50</span><b>${format(r.pulses.p50)} ms</b></div>
    <div><span>Pulse p95</span><b>${format(r.pulses.p95)} ms</b></div>
    <div><span>Peak</span><b>${format(r.pulses.max)} ms</b></div>
  </div>
  ${chart(r.trace, 'Elapsed milliseconds for each simulated pulse', 'pl-steps')}
  <div class="pl-line"><small>${r.pulses.samples} pulses · ${format(r.elapsedMs)} ms total</small>
  <small>${comparable ? `p95 ${difference > 0 ? '+' : ''}${format(difference)} ms vs. run #${previous.id}` : baseline ? 'Different workload or state' : 'Repeat this scenario to compare p95'}</small></div>
  <div class="pl-checks">${checks}</div>
  <div class="pl-pairs">
    <span>Visibility checks · failed / total</span><b>${r.stale} / ${format(r.windows)}</b>
    <span>Cache hit rate</span><b>${format(r.cache.percent)}%</b>
    <span>Movement requests / steps</span><b>${format(r.requests)} / ${format(r.displacements)}</b>
    <span>Snapshot / restore · in memory</span><b>${format(r.save.writeMs)} / ${format(r.save.restoreMs)} ms</b>
    <span>State digest${baseline ? (baseline.digest === r.digest ? ' · matched' : ' · changed') : ''}</span><b>${esc(r.digest)}</b>
  </div>
  <details><summary>${format(r.packets)} outgoing packets · ${mib(r.bytes)} before compression</summary>
  <div class="pl-pairs">${Object.entries(r.distribution)
    .map(([id, count]) => `<span>${esc(id)} ${esc(packetNames[id])}</span><b>${format(count)}</b>`)
    .join('')}</div></details>`;
}

export async function mountPerformanceLab({ root, signal, api, esc }) {
  const url = '/api/performance-lab/';
  const initial = await api('GET', url + 'status');
  if (signal.aborted) return;
  if (!initial?.profiles) throw Error(initial?.error || 'Replay service unavailable');
  const profiles = initial.profiles;
  const title = (id) => profiles.find((p) => p.id === id)?.title || id;
  root.innerHTML = `<section class="pl-shell">
    <div class="pl-heading"><div><div class="pl-caption">Server diagnostics</div><h2>Performance lab</h2></div>
      <button data-pl="refresh">Refresh</button></div>
    <div class="pl-body">
      <section class="pl-card">
        <div class="pl-line"><strong>Movement replay</strong><span class="pl-label">Isolated worker</span></div>
        <p>Run classic movement packets on a private flat world. A pulse moves every player once. The worker shares this host’s CPU and memory.</p>
        <div class="pl-profiles" role="group" aria-label="Load scenario">${profiles
          .map(
            (p) => `
          <button data-scenario="${esc(p.id)}"><span>${esc(p.title)}</span><b>${p.players} players</b>
          <small>${p.npcs} NPCs · ${format(p.items)} items</small><small>${p.steps} pulses</small></button>`,
          )
          .join('')}
        </div>
        <div class="pl-line pl-actions">
          <button class="primary" data-pl="start">Run replay</button>
          <button class="danger" data-pl="cancel" hidden>Stop replay</button>
          <span data-pl="status" role="status"></span>
        </div>
        <progress data-pl="progress" max="100" aria-label="Replay progress" hidden></progress>
        <div data-pl="error" role="alert"></div>
        <div class="pl-line"><strong>Results</strong><select data-pl="history" aria-label="Replay history"></select></div>
        <div data-pl="report"></div>
        <div data-pl="compare" hidden>
          <div class="pl-line"><input maxlength="50" data-pl="version" placeholder="Build label" aria-label="Build label"><button data-pl="pin">Save baseline</button></div>
          <p data-pl="delta"></p>
        </div>
        <hr>
        <div class="pl-line"><strong>Client frame times</strong></div>
        <p>Choose an Export bundle JSON from Resource diagnostics. This comparison stays in your browser. Select two files to compare builds in sequence.</p>
        <input data-pl="bundle" type="file" accept=".json" aria-label="Client diagnostics" multiple>
        <div data-pl="frames" role="status"></div>
      </section>
      <aside class="pl-card" data-pl="live"></aside>
    </div>
    <section class="pl-card pl-trace" data-pl="incidents"></section>
  </section>`;
  const get = (name) => root.querySelector('[data-pl="' + name + '"]');
  const buttons = [...root.querySelectorAll('[data-scenario]')];
  let scenario = initial.active?.profile ?? initial.history[0]?.profile ?? profiles[0].id;
  let latest,
    rendered,
    state,
    timer,
    busy = false,
    generation = 0;
  function showReport() {
    const index = state.history.findIndex((row) => row.id === Number(get('history').value));
    const selected = state.history[index];
    get('compare').hidden = !selected?.result?.ok;
    if (selected?.result?.ok) compareVersion(selected);
    const earlier = state.history
      .slice(index + 1)
      .find((r) => r.profile === selected?.profile && r.result?.ok);
    get('report').innerHTML = selected
      ? reportView(selected, earlier, esc)
      : '<p>Choose a scenario and run a replay to verify movement, visibility and save integrity.</p>';
  }
  function compareVersion({ profile, result }, write = false) {
    const key = 'nodeuo.perf.v2.' + profile;
    const output = get('delta');
    const { stepsPerSecond, pulses, digest } = result;
    const { players, npcs, items, steps, side } = profiles.find((p) => p.id === profile);
    const workload = JSON.stringify([
      players,
      npcs,
      items,
      steps,
      side,
      result.requests,
      result.displacements,
      result.windows,
      pulses.samples,
    ]);
    try {
      if (write)
        localStorage.setItem(
          key,
          JSON.stringify({
            label: get('version').value.trim() || new Date().toLocaleString(),
            stepsPerSecond,
            p95: pulses.p95,
            digest,
            workload,
            bytes: result.bytes,
            saveMs: result.save.writeMs,
            restoreMs: result.save.restoreMs,
          }),
        );
      const base = JSON.parse(localStorage.getItem(key));
      if (!base) {
        output.textContent = 'Save this successful run locally to compare after the next update.';
        return;
      }
      if (base.workload !== workload || base.digest !== digest) {
        output.textContent =
          'Comparison paused. Replay load or final world state differs from ' + base.label + '.';
        return;
      }
      const diff = (a, b) => (a > b ? '+' : '') + format(a - b);
      output.textContent = `Against ${base.label} · same workload and state · ${diff(stepsPerSecond, base.stepsPerSecond)} steps/s · p95 ${diff(pulses.p95, base.p95)} ms · traffic ${diff(result.bytes, base.bytes)} B · snapshot ${diff(result.save.writeMs, base.saveMs)} ms · restore ${diff(result.save.restoreMs, base.restoreMs)} ms`;
    } catch {
      output.textContent = 'Browser storage unavailable.';
    }
  }
  get('pin').addEventListener(
    'click',
    () => {
      const selected = state.history.find((r) => r.id === Number(get('history').value));
      if (selected?.result?.ok) compareVersion(selected, true);
    },
    { signal },
  );
  let reading = 0;
  get('bundle').addEventListener(
    'change',
    async (e) => {
      const ticket = ++reading;
      const target = get('frames');
      const files = Array.from(e.target.files).slice(0, 2);
      target.replaceChildren();
      let first;
      try {
        for (const [i, file] of files.entries()) {
          if (file.size > 12 * 1024 * 1024) throw Error('Maximum report size is 12 MiB.');
          const { performance: p, frames } = JSON.parse(await file.text());
          if (signal.aborted || ticket !== reading) return;
          if (!Array.isArray(frames) || !Number.isFinite(p?.frameP95Ms))
            throw Error('Choose a NodeUO diagnostics bundle.');
          const values = frames.slice(-600).filter((v) => Number.isFinite(v) && v > 0 && v < 60000);
          const delta = i ? ` · Δ p95 ${format(p.frameP95Ms - first)} ms` : '';
          first = p.frameP95Ms;
          target.insertAdjacentHTML(
            'beforeend',
            `<p>${esc(file.name)} · ${esc(String(p.renderer))} · ${values.length} frames${delta}</p>
          ${chart(values, 'Frame duration in milliseconds', 'pl-client-' + i)}
          <div class="pl-pairs"><span>p50 / p95 / p99</span><b>${[p.frameP50Ms, p.frameP95Ms, p.frameP99Ms].map(format).join(' / ')} ms</b>
          <span>Update / render</span><b>${format(p.updateMs)} / ${format(p.renderMs)} ms</b>
          <span>Long tasks / worst</span><b>${format(p.longTaskCount)} / ${format(p.maxLongTaskMs)} ms</b></div>`,
          );
        }
      } catch {
        if (ticket === reading) target.textContent = 'Choose a valid client diagnostics JSON up to 12 MiB.';
      }
    },
    { signal },
  );
  function controls() {
    const active = state.active;
    for (const button of buttons) {
      button.disabled = !!active || busy;
      button.setAttribute('aria-pressed', String(button.dataset.scenario === scenario));
    }
    get('start').disabled = !!active || busy;
    get('cancel').hidden = !active;
    get('cancel').disabled = busy || active?.phase === 'Cancelled';
    get('progress').hidden = !active;
    get('progress').value = active?.progress ?? 0;
    get('status').textContent = active
      ? title(active.profile) + ' · ' + active.phase + ' · ' + active.progress + '%'
      : busy
        ? 'Requesting…'
        : title(scenario) + ' selected';
  }
  function render(next) {
    state = next;
    controls();
    if (rendered !== next.live.at) {
      const expanded = ['[data-login-flow] details', '[data-outbound] details'].filter(
        (selector) => get('live').querySelector(selector)?.open,
      );
      get('live').innerHTML = liveView(next.live, esc);
      for (const selector of expanded) get('live').querySelector(selector)?.setAttribute('open', '');
      if (!get('incidents').contains(document.activeElement))
        showIncidentPlot(get('incidents'), next.live.incidents, esc);
      rendered = next.live.at;
    }
    if (latest !== (next.history[0]?.id ?? 0)) {
      latest = next.history[0]?.id ?? 0;
      get('history').hidden = !latest;
      get('history').innerHTML = next.history
        .map(
          (row) =>
            `<option value="${row.id}">#${row.id} · ${esc(title(row.profile))} · ${esc(row.phase)} · ${time(row.finishedAt)}</option>`,
        )
        .join('');
      showReport();
    }
  }

  function schedule() {
    clearTimeout(timer);
    if (!document.hidden && !signal.aborted) timer = setTimeout(() => refresh(), state.active ? 1250 : 5000);
  }
  async function refresh(action) {
    if (signal.aborted || busy) return;
    clearTimeout(timer);
    const ticket = ++generation;
    busy = !!action;
    controls();
    try {
      const result = await (action
        ? api(
            'POST',
            url + 'control',
            action === 'start' ? { action, profile: scenario } : { action, id: state.active?.id },
          )
        : api('GET', url + 'status'));
      if (ticket !== generation || signal.aborted) return;
      if (!result?.profiles) throw Error(result?.error || 'Cannot reach the replay service.');
      get('error').textContent = '';
      render(result);
    } catch (error) {
      if (!signal.aborted && ticket === generation) get('error').textContent = error.message;
    } finally {
      if (ticket === generation && !signal.aborted) {
        busy = false;
        controls();
        schedule();
      }
    }
  }
  for (const b of buttons)
    b.addEventListener(
      'click',
      () => {
        scenario = b.dataset.scenario;
        controls();
      },
      { signal },
    );
  for (const action of ['start', 'cancel', 'refresh']) {
    get(action).addEventListener('click', () => refresh(action === 'refresh' ? undefined : action), {
      signal,
    });
  }
  get('history').addEventListener('change', showReport, { signal });
  document.addEventListener(
    'visibilitychange',
    () => {
      if (document.hidden) clearTimeout(timer);
      else refresh();
    },
    { signal },
  );
  signal.addEventListener('abort', () => clearTimeout(timer), { once: true });
  render(initial);
  schedule();
}
