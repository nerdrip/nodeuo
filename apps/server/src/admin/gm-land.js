// The parent tab only sends structured requests. No console evaluation or
// raw packets cross the world boundary, including through the inspector.
import { describeResident } from './npc-lens.js';
import { mountEncounterStudio } from './encounter-studio.js';
import { mountTimeMachine } from './time-machine.js';
export function mountLab({ root, signal, api, esc, confirmAccess }) {
  let lab,
    view,
    run,
    lastTrial,
    timeline,
    pending = false,
    scheduled;
  const $ = (s) => root.querySelector(s);
  const el = (id) => $('#gl-' + id);
  const val = (id) => el(id)?.value;
  const num = (id) => Number(val(id));
  const html = (id, s) => {
    el(id).innerHTML = s;
  };
  const action = (id, label, cls = '') =>
    `<button type="button" class="${cls}" data-op="${id}">${label}</button>`;
  const input = (key, label, value, min, max) =>
    `<label>${label}<input type="number" id="gl-${key}" min="${min}" max="${max}" value="${value}"></label>`;
  const opt = (key, label) => `<option value="${esc(String(key))}">${esc(String(label))}</option>`;
  const select = (key, label, options = '') =>
    `<label class="wide">${label}<select id="gl-${key}">${options}</select></label>`;
  const actors = (id, kind, count) =>
    `<div class="gl-row"><label class="wide">Side ${id}<input id="gl-${id}" list="gl-kinds" value="${kind}" autocomplete="off"></label>${input(id + 'count', 'Number', count, 1, 10)}</div>`;
  root.innerHTML = `<div class="gl-shell">
    <section class="gl-banner"><div><div class="gl-kicker" id="gl-phase">Checking world</div>
    <h1>GM Land</h1><p>Green Acres · Trammel<br>Build a town, rehearse a fight or start on open grass. Only this test world changes.</p>
    <div class="gl-buttons" id="gl-launch"></div></div></section>
    <div class="gl-message" role="status" id="gl-message"></div>
    <div id="gl-content" style="display:contents"></div>
  </div>`;
  const shortcuts = `
    <details class="gl-block">
      <summary>Studio shortcuts · current server</summary>
      <p>These tools edit the current server. For isolated changes, open the GM Land panel first.</p>
      <div class="gl-buttons">
        <a class="gl-link" target="_blank" rel="noopener" href="/#world-design">World Design · regions, loot &amp; quests</a>
        <a class="gl-link" target="_blank" rel="noopener" href="/studio?domain=mobiles">Creatures</a>
        <a class="gl-link" target="_blank" rel="noopener" href="/studio?domain=items">Items</a>
        <a class="gl-link" target="_blank" rel="noopener" href="/studio?domain=spells">Spells</a>
        <a class="gl-link" target="_blank" rel="noopener" href="/#ai-graphs">AI Graphs</a>
        <a class="gl-link" target="_blank" rel="noopener" href="/#director">Director</a>
        <a class="gl-link" target="_blank" rel="noopener" href="/#performance">Performance</a>
      </div>
    </details>`;
  const localPanel = (canManage) => `
    <div id="gl-local" class="gl-block"><h2>Inside the rehearsal shard</h2>
      <p>Changes here stay in Green Acres. Restarts and checkpoints are managed from the main panel.</p>
      <div class="gl-buttons"><a class="gl-link gl-go" href="/editor?x=5760&y=1152&facet=1">Edit Green Acres</a>
        ${canManage ? '<a class="gl-link" href="/script-studio">Script Studio</a>' : ''}</div>
    </div>`;
  const connection = `
    <div class="gl-block" id="gl-connection" hidden>
      <div class="gl-bar"><h2>Join with your staff account</h2>
        <div class="gl-buttons" id="gl-links">${action('game', 'Play in browser ↗', 'gl-go')}${action('panel', 'GM Land panel ↗')}${action('classic', 'ClassicUO login')}</div>
      </div>
      <p>The web client and panel use your current sign-in. ClassicUO uses a single-use login code valid for 90 seconds.</p>
      <div class="gl-buttons" id="gl-address"></div>
      <div class="gl-message" id="gl-access" role="status"></div>
      <small>Connect on the server computer or through a private tunnel. Type <code>[gmland</code> in game for travel, encounters, housing and test tools.</small>
    </div>`;
  const invite = `
    <section class="gl-block" id="gl-invite" hidden>
      <div class="gl-bar"><h2>Invite a tester</h2><span class="gl-kicker">GM Land only</span></div>
      <p>Testers start as Players. Their in-game role only applies to this test world and grants no access to the main shard or either admin panel.</p>
      <div class="gl-row">
        <label class="wide"><span>Name after <code>lab_</code> (optional)</span>
          <input id="gl-invite-name" maxlength="24" autocomplete="off" spellcheck="false"
            pattern="[A-Za-z0-9_\\-]{1,24}" title="Use 1–24 letters A–Z, digits, underscores or hyphens." placeholder="Leave blank for a random login">
        </label>
        ${action('invite', 'Create tester', 'gl-go')}
      </div>
      <small>Use 1–24 letters A–Z, digits, underscores or hyphens. The password appears once for 30 seconds.</small>
      <div class="gl-message" id="gl-invite-access" role="status"></div>
      <div id="gl-invite-destination" hidden>
        <div class="gl-message">Web · <a id="gl-invite-link" style="color:inherit" target="_blank" rel="noopener noreferrer"></a></div>
        <div class="gl-message" id="gl-invite-tcp"></div>
        <small>For local play or a private tunnel. Send the tester their password separately.</small>
      </div>
    </section>`;
  const managementTools = () => `
    <div class="gl-bar" id="gl-top" hidden><div class="gl-counts" id="gl-counts"></div>${action('poll', 'Refresh world')}</div>
    <div id="gl-check" class="gl-block" hidden>
      <div class="gl-bar"><h2>World &amp; checkpoints</h2><small>These actions close test connections and restart the test server.</small></div>
      <div class="gl-row"><label class="wide">Save the current scene<input id="gl-label" value="Before the encounter" maxlength="60"></label>${action('snapshot', 'Save checkpoint')}
        ${select('checkpoint', 'Saved scenes')}${action('restore', 'Restore', 'gl-warn')}${action('archive', 'Archive')}</div>
      <div class="gl-buttons">${action('town', 'New town', 'gl-warn')}${action('field', 'Empty meadow', 'gl-warn')}${action('refresh-scripts', 'Copy current scripts')}</div>
      <p>Checkpoints contain world saves and test accounts. The script workspace stays independent, so a replay can use revised scripts. The operator password rotates after restart.</p>
      <div id="gl-time" class="wi-replay"></div>
    </div>
    <div id="gl-live" class="gl-shell" hidden>
      <datalist id="gl-kinds"></datalist>
      <div class="gl-block">
        <div class="gl-bar"><h2>Travel book</h2><span class="gl-kicker" id="gl-layout"></span></div>
        <div class="gl-row">${select('player', 'Test character')} ${select('role', 'Access', ['Player', 'GM', 'Admin'].map((r) => opt(r, r)).join(''))} ${action('role', 'Apply role')}
          <div class="gl-buttons">${action('heal', 'Refill')}${action('die', 'Die', 'gl-warn')}${action('resurrect', 'Resurrect')}</div>
        </div><div class="gl-counts" id="gl-vitals"></div>
        <div class="gl-nav">
          <div class="gl-chart" id="gl-chart"></div>
          <div class="gl-stops" id="gl-stops"></div>
        </div>
        <small>North is up · Orange dots mark residents and creatures · Yellow marks the selected player · Refresh world to update positions.</small>
        <div class="gl-row">
          <div class="wide"><h3>Ember Vault</h3><p id="gl-vault"></p></div>
          ${input('vault-seed', 'Dungeon seed', 314, 0, 4294967295)}${action('rebuild', 'Rebuild as GM', 'gl-warn')}
        </div>
      </div>
      <div class="gl-grid">
        <section class="gl-block"><h2>Character workshop</h2>
          <div class="gl-row">${input('str', 'Strength', 100, 1, 1000)}${input('dex', 'Dexterity', 80, 1, 1000)}${input('int', 'Intelligence', 100, 1, 1000)}</div>
          <div class="gl-row">${input('skillId', 'Skill ID · 0 = all', 0, 0, 58)}${input('skill', 'Skill level', 100, 0, 120)}${action('stats', 'Set & refill')}</div>
          <div class="gl-row">${select('source', 'Main character')}${action('clone', 'Copy build')}</div>
          <p>Copy base attributes, skills and replica gear into the test character. Banks, currency, account access and quest history stay on the main shard.</p>
          ${action('kit', 'Give materials & reagents')}
          <h3>Outfitter</h3>
          <div class="gl-row">${action('wardrobe', 'Load gear')}${select('wearable', 'Test template')}
          ${input('hue', 'Hue · blank for default', '', 0, 16383)}${action('gear', 'Give gear')}</div>
          <small>Equip from the backpack to test skill requirements and layer swaps.</small>
          <h3>Endurance track</h3>
          <p>Travel to the track, head east and refresh after crossing the last marker. Staff do not spend stamina.</p>
          <div class="gl-output" id="gl-laps"></div>
        </section>
        <section class="gl-block"><h2>Conditions &amp; construction</h2>
          <p>Try 0 for midnight, 5 for sunrise, 12 for noon or 23 for sunset. Use [gmland guide lamps in game.</p>
          <div class="gl-row">${input('hour', 'World hour', 0, 0, 23)}
          ${select(
            'weather',
            'Weather',
            [
              [254, 'Clear'],
              [0, 'Rain'],
              [1, 'Storm'],
              [2, 'Snow'],
              [3, 'Gathering storm'],
            ]
              .map(([n, s]) => opt(n, s))
              .join(''),
          )}
          ${action('climate', 'Apply')}</div>
          <div class="gl-buttons">${action('light-on', 'Light lanterns')}${action('light-off', 'Extinguish lanterns')}</div>
          <div class="gl-row">${select(
            'house',
            'Building plot',
            [
              [100, 'Stone plaster house'],
              [118, 'Two-storey house'],
              [122, 'Tower'],
              [152, 'Small tower'],
              [154, 'Log cabin'],
              [158, 'Villa'],
              [5036, 'Custom foundation · 9×9'],
            ]
              .map(([n, s]) => opt(n, s))
              .join(''),
          )}
            ${action('build', 'Place house')}</div>
          <p>The selected player owns the house. Open the isolated ISO editor for free placement and custom scenery.</p>
          <h3>Creature wave</h3>
          <div class="gl-row"><label>Template<input id="gl-kind" value="ogre" list="gl-kinds"></label>${input('count', 'Number', 3, 1, 32)}
            ${select('zone', 'Destination')}</div>
          <div class="gl-buttons">${action('spawn', 'Spawn wave', 'gl-go')}${action('clear', 'Clear spawned wave')}</div>
          <div class="gl-buttons">${action('sentinels', 'Academy · 2 stone sentinels')}${action('wraiths', 'Crypt · 3 wraiths')}</div>
        </section>
        <section class="gl-block"><h2>NPC inspector</h2><div class="gl-row">${select('npc', 'Test resident')}${action('inspect', 'Inspect')}</div>
          <div class="gl-row">${input('market-hour', 'Preview hour', '', 0, 23)}${input('market-stock', 'Preview supply', '', 0, 100)}</div>
          <small>Leave blank for actual conditions. Previews never change the market.</small>
          <div class="gl-output" id="gl-life"><p>Inspect a merchant to see the current shift, destination and local supplies.</p></div>
        </section>
        <section class="gl-block"><h2>Combat log</h2><div id="gl-log" class="gl-output"></div></section>
      </div>
      <div class="gl-grid">
        <section class="gl-block" id="gl-simulation" style="grid-column:1/-1"></section>
        <section class="gl-block"><h2>Repeatable melee trial</h2>
          <p>Two lines of creatures, up to 60 seconds. Uses base templates and server melee formulas in a separate worker. Spell AI and obstacles are excluded.</p>
          ${actors('A', 'orc', 3)}${actors('B', 'ogre', 1)}
          <div class="gl-row">${input('seed', 'Seed', 1234, 0, 4294967295)}${input('samples', 'Battles', 30, 1, 100)}${action('trial-run', 'Run comparison', 'gl-go')}</div>
        </section>
        <section class="gl-block"><div class="gl-bar"><h2>Results</h2>${action('export', 'Export test')}</div>
          <div class="gl-output" id="gl-results"><p>Run a trial to inspect damage, remaining health, movement and the previous result.</p></div></section>
      </div>
    </div>
    <section id="gl-first" class="gl-block" hidden><h2>Choose your starting point</h2>
      <p>The settlement includes a working market, an academy, an arena, stables, a crypt and a lighting street. The empty layout leaves the same ground clear for custom builds. Use [gmland to travel between sites.</p>
      <div class="gl-stops" id="gl-index"></div></section>
    <section class="gl-block" id="gl-main-inspector"><div class="gl-bar"><h2>Main shard · town life</h2><span class="gl-kicker">Read only</span></div>
      <div class="gl-row">${input('main-npc', 'Merchant serial', '', 1, 1073741823)}${input('main-hour', 'Preview hour', '', 0, 23)}${input('main-stock', 'Supply · 0 to 100', '', 0, 100)}${action('preview', 'Preview schedule')}</div>
      <div class="gl-output" id="gl-mainlife"></div>
      <h3>Economy Studio</h3>
      <p>Model 24 trading periods with the shard’s scarcity tariff. Excess supply stays outside the warehouse. Production and imports both incur unit cost. Figures exclude individual discounts.</p>
      <div class="gl-row">
        ${action('markets', 'Load live markets')}${select('good', 'Town and goods')}
        ${input('supply', 'Initial stock · blank for live', '', 0, 100)}
        ${input('production', 'Production', 4, 0, 100)}${input('demand', 'Demand', 8, 0, 100)}
        ${input('shipment', 'Delivery at period 12', 40, 0, 100)}
        ${input('price', 'Base price', 10, 1, 100000)}${input('cost', 'Unit cost', 5, 0, 100000)}
        ${action('project', 'Simulate trade', 'gl-go')}
      </div>
      <div id="gl-flow" aria-live="polite"></div>
    </section>`;
  const message = (s, error = false) => {
    el('message').textContent = s;
    el('message').classList.toggle('error', error);
  };
  function fill(id, s, preferred) {
    const select = el(id),
      old = select.value;
    select.innerHTML = s;
    if (Array.from(select.options).some((o) => o.value === old)) select.value = old;
    else if (preferred != null) select.value = preferred;
  }
  function drawRoute(route) {
    if (!route) return '';
    if (!route.reachable) return '<small>No route found in 512 nodes.</small>';
    if (!route.steps) return '<small>Already at destination.</small>';
    const xs = route.points.map((p) => p.x),
      ys = route.points.map((p) => p.y);
    const cx = (Math.min(...xs) + Math.max(...xs)) / 2,
      cy = (Math.min(...ys) + Math.max(...ys)) / 2;
    const k = Math.min(
      32,
      242 / Math.max(1, Math.max(...xs) - Math.min(...xs)),
      96 / Math.max(1, Math.max(...ys) - Math.min(...ys)),
    );
    const path = route.points.map(({ x, y }) => [140 + (x - cx) * k, 64 + (y - cy) * k]);
    const mark = (p, c) =>
      `<circle cx="${p[0]}" cy="${p[1]}" r="6" fill="${c}" stroke="#091418" stroke-width="2"/>`;
    return `<svg class="gl-route" viewBox="0 0 280 128" role="img" aria-label="Path preview">
      <polyline points="${path.join(' ')}" fill="none" stroke="#82e6d2" stroke-width="3" stroke-linejoin="round"/>
      ${mark(path[0], '#82e6d2')}${mark(path.at(-1), '#ffda92')}</svg>
      <small>Path preview · ${route.steps} steps · green origin → gold ${route.truncated ? 'waypoint' : 'destination'}</small>`;
  }
  function showLife({ life, overview, npc, route, error }, id) {
    if (error) throw Error(error);
    const items = life ? [life] : npc ? [] : (overview?.markets ?? []);
    const detail = npc ? describeResident(npc, esc) + drawRoute(route) : '';
    html(
      id,
      detail +
        (life
          ? `<article><b>${esc(life.name)}</b> · ${esc(life.town)}<br>${esc(life.activity)} — ${esc(life.reason)}
    <br>Destination ${life.destination?.x}, ${life.destination?.y} · Next ${esc(life.next ?? '—')}</article>`
          : '') +
        items
          .slice(0, 12)
          .map(
            (m) =>
              `<article>${esc(m.town)} · ${esc(m.resource)} <b>${m.stock}/${m.capacity}</b> · price change ${m.pricePct > 0 ? '+' : ''}${m.pricePct}%</article>`,
          )
          .join('') +
        (!npc && !life && items.length === 0 ? '<p>No simulated trader here yet.</p>' : ''),
    );
  }
  function showTrial(run) {
    const a = run?.current,
      b = run?.previous;
    $('[data-op="export"]').disabled = !lastTrial;
    if (!a) return;
    const summary = (x) =>
      `${x.groups.map((g) => g.count + ' × ' + esc(g.kind)).join(' vs ')} · seed ${x.seed}<br>${x.wins} wins for A · ${x.losses} wins for B · ${x.samples - x.wins - x.losses} draws · mean ${(x.average / 1000).toFixed(1)} s`;
    html(
      'results',
      `<article><b>Latest</b> · ${summary(a)}</article>${b ? '<article>Previous · ' + summary(b) + '</article>' : ''}
      <h3>First battle</h3>${a.actors
        .map(
          (
            m,
          ) => `<article>${m.side ? 'B' : 'A'} · ${esc(m.kind)} · ${m.hp} HP · ${m.damage} damage · ${m.steps} steps
       <div class="gl-track"><i class="${m.side ? 'rival' : ''}" style="width:${(100 * m.damage) / Math.max(1, ...a.actors.map((x) => x.damage))}%"></i></div></article>`,
        )
        .join('')}
       <details><summary>Combat sequence</summary>${a.trace.map((t) => `<div>${t.time} ms · #${t.from + 1} → #${t.to + 1} · ${t.damage} damage · ${t.hp} HP</div>`).join('')}</details>`,
    );
  }
  // North-up plan. Occupants come from the most recent poll. Show distant
  // destinations as insets so the sea trial doesn't distort the town scale.
  function showChart(selected) {
    const [gate] = lab.zones;
    const project = (p) => [510 + 8 * (p.x - gate.x), 245 + 3.1 * (p.y - gate.y)];
    const coords = (z) => (z.id === 'harbor' ? [885, 62] : z.id === 'vault' ? [885, 427] : project(z));
    const points = Object.fromEntries(lab.zones.map((z) => [z.id, coords(z)]));
    const links = [
      'arena gate build',
      'crypt academy',
      'market lamps',
      'gate run',
      'arena stables',
      'arena thieves',
      'lamps plains',
      'academy gate lamps',
      'crypt gate market',
    ];
    const path = links
      .map(
        (line) =>
          'M' +
          line
            .split(' ')
            .map((id) => points[id].join(','))
            .join('L'),
      )
      .join(' ');
    const trees = Array.from({ length: 160 }, (_, i) => {
      const x = 12 + ((i * 241) % 976),
        y = 12 + ((i * i * 127) % 475);
      if (Math.abs(x - 510) < 298 && Math.abs(y - 239) < 137) return '';
      return `<use href="#gl-pine" x="${x}" y="${y}"/>`;
    }).join('');
    const mark = (p, colour, r) => {
      const [x, y] = project(p);
      if (x < 0 || x > 1000 || y < 0 || y > 500) return '';
      return `<circle ${r === 5 ? 'data-op="inspect" data-npc="' + p.serial + '" role="button" tabindex="0" style="cursor:pointer"' : ''} cx="${x}" cy="${y}" r="${r}" fill="${colour}" stroke="#0a171c" stroke-width="2"><title>${esc(p.name)} · ${p.x}, ${p.y}</title></circle>`;
    };
    const pins = lab.zones
      .map((z) => {
        const [x, y] = coords(z);
        const here =
          selected &&
          Math.max(Math.abs(selected.x - z.x), Math.abs(selected.y - z.y)) < (z.id === 'vault' ? 13 : 8);
        return `<button type="button" class="gl-pin" aria-current="${here ? 'location' : 'false'}" data-op="go" data-zone="${z.id}" style="left:${x / 10}%;top:${y / 5}%" title="${esc(z.hint)}">${esc(z.name)}</button>`;
      })
      .join('');
    const info = lab.info;
    html(
      'chart',
      `<svg role="img" aria-label="Green Acres, north up" viewBox="0 0 1000 500" preserveAspectRatio="none">
      <defs><path id="gl-pine" d="M0 -9L-4 -1H-2L-6 6H6L2 -1H4Z" fill="#355d50" stroke="#142d2a" /></defs>
      <g opacity=".54">${trees}</g>
      <path d="M970 0 Q790 100 993 192L1000 192V0Z" fill="#143445" stroke="#417379" stroke-width="2"/>
      <path d="M806 500 Q760 390 866 369 L1000 335V500Z" fill="#382731" stroke="#895d4e" stroke-width="2"/>
      <path d="${path}" fill="none" stroke="#b48b47" opacity=".8" stroke-width="2.5" stroke-dasharray="4 5"/>
      <circle cx="510" cy="245" r="95" fill="none" stroke="#d4b674" opacity=".33"/>
      ${info.sample.map((p) => mark(p, '#ffb16b', 5)).join('')}
      ${info.players.map((p) => mark(p, p === selected ? '#fff5b4' : '#57eddb', 8)).join('')}
      </svg>${pins}`,
    );
  }
  function selectPlayer() {
    const m = lab?.info?.players.find((m) => m.serial === num('player'));
    if (lab?.info && !lab.local) showChart(m);
    el('vitals').textContent = m
      ? `${m.role} · ${m.x}, ${m.y} · HP ${m.hp} · Mana ${m.mana} · Stamina ${m.stam}${m.ghost ? ' · Ghost' : ''}`
      : 'Join with the web client or ClassicUO, then refresh this list.';
    if (m) el('role').value = m.role;
  }
  function render() {
    const { canManage, role } = lab.staff;
    const mode = (lab.local ? 'local' : 'main') + (canManage ? '-admin' : '-gm');
    if (view !== mode) {
      clearAccess();
      const panel = lab.local ? localPanel(canManage) : connection;
      html('content', panel + (canManage ? invite + shortcuts + (lab.local ? '' : managementTools()) : ''));
      if (canManage && !lab.local) {
        timeline = mountTimeMachine(el('time'), { api, esc, signal });
        mountEncounterStudio(el('simulation'), { api, esc, signal, player: () => num('player') });
        el('player').addEventListener('change', selectPlayer, { signal });
      }
      view = mode;
    }
    const online = lab.phase === 'online' && !lab.busy && !lab.local;
    el('phase').textContent = `Test shard · ${lab.local ? 'connected' : lab.phase} · ${role}`;
    if (canManage) {
      el('invite').hidden = !lab.local && !online;
      el('invite-destination').hidden = !lab.ports;
      if (lab.ports) {
        const { ws, admin, tcp } = lab.ports;
        const link = el('invite-link');
        link.textContent = link.href = `http://localhost:5173/?gmLand=${ws}&gmAdmin=${admin}&tester=1`;
        el('invite-tcp').textContent = `ClassicUO · TCP 127.0.0.1:${tcp}`;
      }
    }
    if (lab.local) return;
    if (lab.error) message(lab.error, true);
    el('connection').hidden = !online;
    if (lab.busy) html('launch', '<small>Preparing the isolated world…</small>');
    else if (online) html('launch', canManage ? action('stop', 'Save & stop') : '');
    else html(
      'launch',
      action('start', lab.world ? 'Resume world' : 'Start town', 'gl-go') +
        (canManage && !lab.world ? action('field', 'Open empty field') : ''),
    );
    if (!online || run !== lab.ports.ws) clearAccess();
    if (online) {
      const { ws, tcp, admin } = lab.ports;
      html('address', `<code>127.0.0.1 · WS ${ws} · TCP ${tcp} · Admin ${admin}</code>` +
        (canManage ? action('confirm', 'Confirm access') + action('credentials', 'Show fallback login · Architect') : ''));
    }
    if (!canManage) return;
    el('first').hidden = online || !!lab.busy;
    el('live').hidden = el('top').hidden = !online;
    el('check').hidden = !lab.world || lab.busy;
    timeline?.(lab);
    const pins = lab.zones
      .map(
        (z) =>
          `<button type="button" data-op="go" data-zone="${z.id}" title="${esc(z.hint)}" ${online ? '' : 'disabled'}><span>${z.x} · ${z.y}</span><strong>${esc(z.name)}</strong><small>${esc(z.hint)}</small></button>`,
      )
      .join('');
    html(online ? 'stops' : 'index', pins);
    fill(
      'checkpoint',
      lab.checkpoints.map((c) => opt(c.id, c.label + ' · ' + new Date(c.at).toLocaleString())).join(''),
    );
    for (const op of ['restore', 'archive']) $('[data-op="' + op + '"]').disabled = !lab.checkpoints.length;
    if (!online) return;
    const { info, ports } = lab;
    if (run !== ports.ws) {
      run = ports.ws;
      lastTrial = null;
      el('results').textContent = 'Run a trial for comparison.';
    }
    html(
      'counts',
      [
        [info.players.length, 'online'],
        [info.entities, 'mobiles'],
        [info.items, 'items'],
        [info.houses, 'houses'],
        [info.scripts, 'scripts'],
        [info.hour + ':00', 'world time'],
      ]
        .map(([v, n]) => `<span><b>${v}</b> ${n}</span>`)
        .join(''),
    );
    if (info.failed) message(info.scriptErrors.map((e) => e.file + ' · ' + e.error).join('\n'), true);
    el('layout').textContent = lab.layout === 'field' ? 'Empty field' : 'Settlement';
    const vault = info.vault;
    el('vault').textContent = vault.active
      ? `Seed ${vault.seed} · ${vault.switches}/2 levers · ${vault.guards} guards · ${vault.complete ? 'Treasury open' : vault.open ? 'Hunt the Warden' : 'Crown sealed'}`
      : 'Enter to discover a new layout, or choose a seed for repeatable tests.';
    fill('player', info.players.map((m) => opt(m.serial, m.name)).join('') || opt('', 'No players online'));
    fill(
      'source',
      lab.profiles.map((m) => opt(m.serial, m.name + ' #' + m.serial)).join('') ||
        opt('', 'No main characters'),
    );
    fill('npc', info.sample.map((m) => opt(m.serial, m.name + ' · ' + m.kind)).join(''));
    fill(
      'zone',
      lab.zones
        .filter((z) => !['harbor', 'vault'].includes(z.id))
        .map((z) => opt(z.id, z.name))
        .join(''),
      'arena',
    );
    if (el('kinds').options.length !== info.kinds.length)
      html('kinds', info.kinds.map((k) => opt(k, k)).join(''));
    html(
      'log',
      info.rehearsal.recent
        .slice()
        .reverse()
        .map(
          (e) =>
            `<article>${esc(new Date(e.at).toLocaleTimeString())} · ${esc(e.a || 'World')} → ${esc(e.b || '—')} · ${e.kind === 'death' ? 'defeat' : e.n + ' damage'}</article>`,
        )
        .join('') || '<p>Use Refresh world after a fight to inspect recent events.</p>',
    );
    html('laps', info.laps.map((t) => `<article>${esc(t)}</article>`).join(''));
    showTrial(info.rehearsal);
    selectPlayer();
  }
  async function reload() {
    clearTimeout(scheduled);
    lab = await api('GET', '/api/gm-land/status');
    if (signal.aborted) return;
    if (!lab?.staff || (!lab.local && !lab.zones)) throw Error(lab?.error || 'World state unavailable');
    render();
    if (lab.busy) scheduled = setTimeout(() => reload().catch((e) => message(e.message, true)), 1400);
  }
  let accessTimer, accessOutput;
  function clearAccess() {
    clearTimeout(accessTimer);
    if (accessOutput) accessOutput.textContent = '';
    accessOutput = null;
  }
  function showAccess(op, { username, password, expiresAt }) {
    clearAccess();
    if (!username || !password) throw Error('Login unavailable. Please try again.');
    const classic = op === 'classic';
    const duration = classic ? Math.min(90_000, expiresAt - Date.now()) : 30_000;
    if (!(duration > 0)) throw Error('The login code expired. Request a new one.');
    accessOutput = el(op === 'invite' ? 'invite-access' : 'access');
    const hint = classic ? 'Use once before ' + new Date(expiresAt).toLocaleTimeString() : 'Hidden in 30 seconds';
    accessOutput.textContent = `Username   ${username}\nPassword   ${password}\n${hint}`;
    accessTimer = setTimeout(clearAccess, duration);
  }
  async function launch(target) {
    // Reserve the new tab while the click is still active. The original panel
    // stays signed in and the child cannot navigate it through window.opener.
    const web = target === 'game' || target === 'panel';
    const tab = web ? window.open('about:blank', '_blank') : null;
    try {
      if (tab) tab.opener = null;
      const result = await api('POST', '/api/gm-land/launch', { target });
      if (signal.aborted) return tab?.close();
      if (result?.error) throw Error(result.error);
      if (target === 'start') return reload();
      if (target === 'classic') return showAccess(target, result);
      const { adminPort, ticket } = result;
      if (!ticket || !Number.isInteger(adminPort) || adminPort !== lab.ports.admin) {
        throw Error('GM Land connection changed. Refresh the panel and try again.');
      }
      const url = `http://127.0.0.1:${adminPort}/login#gmLaunch=${encodeURIComponent(ticket)}`;
      if (!tab) window.location.assign(url);
      else if (!tab.closed) tab.location.replace(url);
    } catch (error) {
      tab?.close();
      throw error;
    }
  }
  async function operate(op, btn) {
    if (!lab.local && ['game', 'panel', 'classic', 'start'].includes(op)) {
      return launch(op);
    }
    if (!lab.staff.canManage) return;
    if (op === 'confirm' && !lab.local) {
      await confirmAccess();
      if (!signal.aborted) message('Access confirmed for this panel and GM Land.');
      return;
    }
    if (op === 'invite' || op === 'credentials') {
      const body = { action: op };
      if (op === 'invite') {
        if (!el('invite-name').reportValidity()) return;
        body.name = val('invite-name');
      }
      const result = await api('POST', '/api/gm-land/control', body);
      if (signal.aborted) return;
      if (result?.error) throw Error(result.error);
      showAccess(op, result);
      if (op === 'invite') el('invite-name').value = '';
      return;
    }
    if (op === 'markets') {
      const { overview, error } = await api('GET', '/api/gm-land/life');
      if (!overview?.markets?.length) throw Error(error || 'No live markets available.');
      fill(
        'good',
        overview.markets
          .map((r) =>
            opt(
              JSON.stringify([r.town, r.resource]),
              r.town + ' · ' + r.resource + ' · ' + r.stock + '/' + r.capacity,
            ),
          )
          .join(''),
      );
      html('flow', '');
      return;
    }
    if (op === 'project') {
      if (!val('good')) throw Error('Load live markets first.');
      const [town, good] = JSON.parse(val('good'));
      const search = new URLSearchParams({ project: 1, town, good });
      if (val('supply') !== '') search.set('stock', val('supply'));
      for (const field of ['production', 'demand', 'shipment', 'price', 'cost'])
        search.set(field, val(field));
      const { steps, gold, unfilled, error } = await api('GET', '/api/gm-land/life?' + search);
      if (!steps) throw Error(error || 'Cannot project this market.');
      const peak = Math.max(1, ...steps.map((r) => r.unit));
      const peakSales = Math.max(1, ...steps.map((r) => Math.max(r.sales, r.expenses)));
      const line = (k, max, c) =>
        `<polyline stroke="${c}" stroke-width="2.5" fill="none" points="${steps.map((r, i) => [i * 30, 110 - (100 * r[k]) / max].join(',')).join(' ')}"/>`;
      html(
        'flow',
        `<h3>${esc(town)} · ${esc(good)} · ${gold.toLocaleString()} gp net · ${unfilled} unmet orders</h3>
        <p><span style="color:#76e1cc">Stock / 100</span> · <span style="color:#f5bf69">Price / ${peak} gp</span> · <span style="color:#b4adff">Sales / ${peakSales} gp</span></p>
        <svg viewBox="-4 0 699 124" style="display:block;width:100%;max-height:210px" role="img" aria-label="Projected stock, price and sales">
          <path d="M0 10H690 M0 60H690 M0 110H690 M330 5V117" stroke="#69808d" opacity=".5" stroke-dasharray="3 5"/>
          ${line('stock', 100, '#76e1cc')}${line('unit', peak, '#f5bf69')}${line('sales', peakSales, '#b4adff')}</svg>
        <details><summary>Inspect all 24 periods</summary><div style="overflow:auto"><table><thead><tr>${Object.keys(
          steps[0],
        )
          .map((k) => '<th>' + esc(k) + '</th>')
          .join('')}</tr></thead>
        <tbody>${steps
          .map(
            (r) =>
              '<tr>' +
              Object.values(r)
                .map((n) => '<td>' + Number(n).toLocaleString() + '</td>')
                .join('') +
              '</tr>',
          )
          .join('')}</tbody></table></div></details>`,
      );
      return;
    }
    if (btn.dataset.npc) el('npc').value = btn.dataset.npc;
    if (op === 'preview') {
      const search = new URLSearchParams();
      if (val('main-hour')) search.set('hour', val('main-hour'));
      if (val('main-stock')) search.set('stock', val('main-stock'));
      if (val('main-npc')) search.set('serial', val('main-npc'));
      showLife(await api('GET', '/api/gm-land/life?' + search), 'mainlife');
      return;
    }
    if (op === 'export') {
      const test = `import assert from 'node:assert/strict';\nimport { batch } from './apps/server/src/lab/rehearsal.js';\nassert.deepEqual(batch(${JSON.stringify(lastTrial.input)}),${JSON.stringify(lastTrial.result)});\n`;
      const link = document.createElement('a');
      link.download = 'green-acres-trial.mjs';
      link.href = URL.createObjectURL(new Blob([test], { type: 'text/javascript' }));
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 1000);
      return;
    }
    if (
      ['town', 'field', 'restore', 'refresh-scripts', 'stop', 'snapshot', 'archive'].includes(op) &&
      lab.world &&
      !window.confirm(
        op === 'archive'
          ? 'Archive the selected checkpoint? Its files remain on disk.'
          : 'This will disconnect GM Land players. Save a checkpoint first if you need to return to this world. Continue?',
      )
    )
      return;
    const body = { action: op, serial: num('player') };
    if (op === 'town' || op === 'field') {
      body.action = 'reset';
      body.layout = op;
    }
    if (op === 'restore' || op === 'archive') body.id = val('checkpoint');
    if (op === 'snapshot') body.label = val('label');
    if (op === 'go') body.zone = btn.dataset.zone;
    if (op === 'rebuild') {
      if (
        lab.info.vault.active &&
        !window.confirm('Reset the vault for everyone? Players inside will return to Moonwell.')
      )
        return;
      body.seed = num('vault-seed');
    }
    if (op === 'role') body.role = val('role');
    if (op === 'spawn') Object.assign(body, { kind: val('kind'), count: num('count'), zone: val('zone') });
    if (op === 'sentinels')
      Object.assign(body, { action: 'spawn', kind: 'stone-gargoyle', count: 2, zone: 'academy' });
    if (op === 'wraiths') Object.assign(body, { action: 'spawn', kind: 'wraith', count: 3, zone: 'crypt' });
    if (op === 'light-on' || op === 'light-off')
      Object.assign(body, { action: 'light', lit: op === 'light-on' });
    if (op === 'clone') body.source = num('source');
    if (op === 'gear') Object.assign(body, { name: val('wearable'), hue: val('hue') });
    if (op === 'inspect') {
      body.serial = num('npc');
      if (val('market-hour') !== '') body.hour = num('market-hour');
      if (val('market-stock') !== '') body.stock = num('market-stock');
    }
    if (op === 'build') body.multiId = num('house');
    if (op === 'stats')
      Object.assign(body, {
        str: num('str'),
        dex: num('dex'),
        int: num('int'),
        skill: val('skill'),
        skillId: num('skillId'),
      });
    if (op === 'climate') Object.assign(body, { hour: num('hour'), weather: num('weather') });
    if (op === 'trial-run')
      Object.assign(body, {
        seed: num('seed'),
        samples: num('samples'),
        groups: ['A', 'B'].map((k) => ({ kind: val(k), count: num(k + 'count') })),
      });
    const result = await api('POST', '/api/gm-land/control', body);
    if (result?.error) throw Error(result.error);
    if (signal.aborted) return;
    if (op === 'wardrobe') {
      fill('wearable', result.names.map((n) => opt(n, n)).join(''));
      return;
    }
    if (op === 'inspect') {
      showLife(result, 'life');
      if (btn.dataset.npc) el('life').scrollIntoView({ block: 'center' });
      return;
    }
    if (op === 'trial-run') lastTrial = result;
    if (op === 'go') el('zone').value = ['harbor', 'vault'].includes(body.zone) ? 'arena' : body.zone;
    const note = result.accepted ? '' : 'Updated · ' + btn.textContent.trim();
    await reload();
    if (!signal.aborted && !lab.error && !lab.info?.failed) message(note);
  }
  window.addEventListener('pagehide', clearAccess, { signal });
  root.addEventListener(
    'keydown',
    (e) => {
      if (e.target.dataset.npc && ['Enter', ' '].includes(e.key)) {
        e.preventDefault();
        e.target.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      }
    },
    { signal },
  );
  root.addEventListener(
    'click',
    async (e) => {
      const button = e.target.closest('[data-op]');
      if (!button || pending || signal.aborted || button.disabled) return;
      pending = true;
      button.disabled = true;
      message('');
      root.setAttribute('aria-busy', 'true');
      try {
        await operate(button.dataset.op, button);
      } catch (e) {
        if (!signal.aborted) message(e.message, true);
      } finally {
        pending = false;
        button.disabled = false;
        if (!signal.aborted) root.removeAttribute('aria-busy');
      }
    },
    { signal },
  );
  signal.addEventListener(
    'abort',
    () => {
      clearTimeout(scheduled);
      clearAccess();
    },
    { once: true },
  );
  reload().catch((e) => {
    if (!signal.aborted) message(e.message, true);
  });
}
