/* Domain-specific visual workbenches for Content Studio. */
(function installContentStudioWorkbenches(global) {
  'use strict';

  const local = { selectedControl: 0, catalog: null, catalogPromise: null, mobileDefinitions: null, mobileDefinitionsPromise: null };
  const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
  const num = (value, fallback = 0) => Number.isFinite(Number(value)) ? Number(value) : fallback;
  const esc = (value) => global.AdminCore?.escapeHtml?.(value) ?? String(value ?? '')
    .replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');

  function getPath(host, path) {
    let value = host;
    for (const part of String(path).split('.')) value = value?.[part];
    return value;
  }

  function setPath(host, path, value) {
    const parts = String(path).split('.');
    let target = host;
    for (let i = 0; i < parts.length - 1; i++) {
      if (!target[parts[i]] || typeof target[parts[i]] !== 'object') target[parts[i]] = {};
      target = target[parts[i]];
    }
    target[parts.at(-1)] = value;
  }

  function deletePath(host, path) {
    const parts = String(path).split('.');
    let target = host;
    for (let i = 0; i < parts.length - 1; i++) target = target?.[parts[i]];
    if (target && typeof target === 'object') delete target[parts.at(-1)];
  }

  function quickField(label, path, value, type = 'text', options = []) {
    if (type === 'select') return `<label>${esc(label)}<select data-quick-path="${esc(path)}">${options.map((option) => `<option value="${esc(option)}" ${String(value ?? '') === String(option) ? 'selected' : ''}>${esc(option || '—')}</option>`).join('')}</select></label>`;
    if (type === 'boolean') return `<label><span>${esc(label)}</span><input type="checkbox" data-quick-path="${esc(path)}" data-quick-type="boolean" ${value ? 'checked' : ''}></label>`;
    const shown = type === 'range' && Array.isArray(value) ? value.join(', ') : value ?? '';
    return `<label>${esc(label)}<input data-quick-path="${esc(path)}" data-quick-type="${esc(type)}" type="${type === 'number' ? 'number' : 'text'}" value="${esc(shown)}"></label>`;
  }

  function visualField(label, path, value, kind, scope = 'quick', { optional = false } = {}) {
    const shown = optional && !(Number(value) > 0) ? '' : value;
    let field = quickField(label, path, shown, 'number');
    if (optional) field = field.replace('type="number"', 'data-optional-number="1" type="number"');
    if (scope === 'control') field = field.replace('data-quick-path=', 'data-control-field=');
    const id = num(shown);
    const preview = optional && !id ? '<span class="auto-visual">AUTO</span>'
      : kind === 'item' ? `<img src="/api/studio/art/${id}" alt="">`
      : kind === 'body' ? `<img src="/api/studio/body-art/${id}" alt="">`
        : kind === 'gump' ? `<img src="/api/studio/gump-art/${id}" alt="">`
          : '<i class="hue-dot"></i>';
    return `<div class="visual-field">${field}<button type="button" class="visual-pick" data-visual-picker="${kind}" data-visual-path="${esc(path)}" data-visual-scope="${scope}" title="Choose ${esc(label)} visually" aria-label="Choose ${esc(label)} visually">${preview}</button></div>`;
  }

  // Match MobileAnimation.setDirection. The extractor stores just five
  // views; north through east mirror the corresponding west through south.
  const facings = [
    ['North', 3, true], ['North-east', 2, true], ['East', 1, true],
    ['South-east', 0], ['South', 1], ['South-west', 2], ['West', 3], ['North-west', 4],
  ];

  function mobileHero(value, statValue, canOpenStudio) {
    const body = num(value.bodyId ?? value.body, 400);
    const name = esc(value.name ?? value.definitionId ?? 'Unnamed mobile');
    if (canOpenStudio) return `<div class="definition-hero">
      <div class="definition-visual"><img src="/api/studio/body-art/${body}" alt=""></div>
      <div><span class="definition-kicker">Definition source</span><h3>${name}</h3>
      <p>Body ${body} · hue ${num(value.hue)}</p>
      <a class="link" href="/npc-studio?body=${body}" target="_blank" rel="noopener">Preview animations in NPC Studio ↗</a></div>
    </div>`;
    return `<div class="definition-hero mobile-definition-hero" data-motion="${body}">
      <div class="definition-visual motion-stage">
        <span data-still-missing hidden>No body art</span>
        <img data-still src="/api/studio/body-art/${body}" alt="${name} body">
        <canvas data-motion-screen width="448" height="416" hidden role="img" aria-label="${name} animation"></canvas>
      </div>
      <div class="motion-panel">
        <span class="definition-kicker">Mobile definition</span><h3>${name}</h3>
        <code>${esc(value.definitionId ?? value.kind ?? 'missing-definition-id')}</code>
        <p>Body <b>${body}</b> · hue <b>${num(value.hue)}</b> · AI <b>${esc(value.ai ?? value.behavior ?? 'unassigned')}</b></p>
        <div class="stat-ribbon"><span>STR ${esc(statValue('str'))}</span><span>DEX ${esc(statValue('dex'))}</span><span>INT ${esc(statValue('int'))}</span><span>HP ${esc(statValue('hp') || value.hp || '—')}</span></div>
        <div class="motion-controls">
          <label>Action<select data-motion-action disabled></select></label>
          <label>Facing<select data-motion-facing disabled>${facings.map(([label], i) => `<option value="${i}" ${i === 3 ? 'selected' : ''}>${label}</option>`).join('')}</select></label>
          <label>Speed<select data-motion-speed disabled><option value="0.5">½×</option><option value="1" selected>1×</option><option value="2">2×</option></select></label>
        </div>
        <div class="motion-track">
          <button type="button" data-motion-toggle disabled>Play</button>
          <input type="range" min="1" max="1" value="1" step="1" aria-label="Animation frame" data-motion-seek disabled>
          <span data-motion-count>—</span>
        </div>
        <small data-motion-status role="status">Loading body animations…</small>
      </div>
    </div>`;
  }

  async function wireMotion(ctx) {
    const root = ctx.root.querySelector('[data-motion]');
    if (!root) return;
    const body = Number(root.dataset.motion);
    const find = name => root.querySelector(`[data-motion-${name}]`);
    const action = find('action'), facing = find('facing'), speed = find('speed');
    const toggle = find('toggle'), seek = find('seek'), count = find('count');
    const canvas = find('screen'), status = find('status');
    const still = root.querySelector('[data-still]'), missing = root.querySelector('[data-still-missing]');
    let snapshot, actions, frames = [], timer, index = 0, version = 0, scale = 1, mirror = false;
    let playing = !global.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const gfx = canvas.getContext('2d');
    const showStill = message => {
      canvas.hidden = true;
      missing.hidden = !still.complete || !!still.naturalWidth;
      still.hidden = !missing.hidden;
      toggle.disabled = seek.disabled = speed.disabled = true;
      seek.value = seek.max = 1;
      count.textContent = '—';
      status.textContent = message;
    };
    still.onerror = () => { if (canvas.hidden) { still.hidden = true; missing.hidden = false; } };
    if (!gfx || !Number.isInteger(body) || body < 0 || body > 65535) return showStill('Animation unavailable.');
    try {
      snapshot = await ctx.request('GET', `/api/animations/body/${body}`);
    } catch {
      return showStill('Cannot load animation data. Check the asset export or connection.');
    }
    if (!root.isConnected) return;
    actions = snapshot.actions?.filter(row => Number.isInteger(row.action) && row.directions?.some(dir => dir.frames > 0));
    if (!actions?.length) return showStill('No animation frames for this body. Choose another body or export its atlas.');
    const resolved = snapshot.resolvedActions ?? {};
    for (const row of actions) {
      const labels = Object.entries(resolved).filter(([, id]) => id === row.action)
        .map(([text]) => text[0].toUpperCase() + text.slice(1));
      action.add(new global.Option((labels.join(' / ') || 'Group') + ' · ' + row.action, row.action));
    }
    if (actions.some(row => row.action === resolved.walk)) action.value = String(resolved.walk);
    action.disabled = facing.disabled = false;

    function draw() {
      const frame = frames[index];
      const width = Math.round(frame.naturalWidth * scale), height = Math.round(frame.naturalHeight * scale);
      gfx.setTransform(1, 0, 0, 1, 0, 0);
      gfx.clearRect(0, 0, canvas.width, canvas.height);
      gfx.imageSmoothingEnabled = false;
      // The PNG endpoint includes an eight-pixel transparent gutter.
      gfx.setTransform(mirror ? -1 : 1, 0, 0, 1, canvas.width / 2, canvas.height - 44);
      gfx.drawImage(frame, -Math.round(width / 2), Math.round(8 * scale) - height, width, height);
      seek.value = index + 1;
      count.textContent = `${index + 1} / ${frames.length}`;
    }
    function schedule() {
      global.clearTimeout(timer);
      toggle.textContent = playing && frames.length > 1 ? 'Pause' : 'Play';
      if (!playing || frames.length < 2 || !root.isConnected) return;
      timer = global.setTimeout(() => {
        if (!root.isConnected) return;
        if (!document.hidden && canvas.getClientRects().length) {
          index = (index + 1) % frames.length;
          draw();
        }
        schedule();
      }, 110 / Number(speed.value));
    }
    async function load() {
      const ticket = ++version;
      const active = () => ticket === version && root.isConnected;
      global.clearTimeout(timer);
      frames = [];
      const row = actions.find(item => item.action === Number(action.value));
      const [, requested, flip] = facings[Number(facing.value)];
      const available = row.directions.filter(d => d.frames > 0);
      const dir = available.find(d => d.direction === requested) ?? available[0];
      const length = Math.min(64, dir.frames);
      showStill('Loading frames…');
      // Keep requests bounded. A new selection or leaving the editor stops
      // both workers before they can fetch or display another stale frame.
      const images = new Array(length);
      let cursor = 0;
      const loadNext = async () => {
        while (active() && cursor < length) {
          const i = cursor++;
          const image = new global.Image();
          image.src = `/api/animations/frame/${body}/${row.action}/${dir.direction}/${i}`;
          try {
            await image.decode();
            if (image.naturalWidth && image.naturalHeight) images[i] = image;
          } catch { /* Sparse exports can omit individual frames. */ }
        }
      };
      await Promise.all([loadNext(), loadNext()]);
      if (!active()) return;
      frames = images.filter(Boolean);
      if (!frames.length) return showStill('No usable PNGs for this cycle. Try another action or direction.');
      const w = Math.max(...frames.map(img => img.naturalWidth));
      const h = Math.max(...frames.map(img => img.naturalHeight));
      scale = Math.min(5, (canvas.width - 16) / w, (canvas.height - 54) / h);
      mirror = !!flip;
      index = 0;
      canvas.hidden = false;
      still.hidden = missing.hidden = true;
      seek.max = frames.length;
      toggle.disabled = seek.disabled = speed.disabled = frames.length < 2;
      const details = [snapshot.info?.custom ? 'Custom art' : 'Atlas · base colours'];
      if (snapshot.resolved !== body) details.push(`body ${snapshot.resolved} fallback`);
      if (dir.direction !== requested) details.push(`view ${dir.direction} fallback`);
      if (mirror) details.push('mirrored');
      if (length < dir.frames) details.push('first 64 frames');
      if (frames.length < length) details.push(`${length - frames.length} missing`);
      status.textContent = details.join(' · ');
      draw();
      schedule();
    }
    action.onchange = facing.onchange = load;
    toggle.onclick = () => { playing = !playing; schedule(); };
    speed.onchange = schedule;
    seek.oninput = () => {
      playing = false;
      index = Number(seek.value) - 1;
      draw();
      schedule();
    };
    await load();
  }

  function renderMobile(value, canOpenStudio) {
    const statsRoot = value.stats && typeof value.stats === 'object' ? 'stats.' : '';
    const stat = (name) => getPath(value, `${statsRoot}${name}`);
    const rangeType = (v) => Array.isArray(v) ? 'range' : 'number';
    const resists = value.resists ?? value.resistances ?? {};
    const statValue = (name) => Array.isArray(stat(name)) ? stat(name).join('–') : stat(name) ?? 0;
    return `<div class="domain-workbench special-editor" data-special-editor="mobile">
      ${mobileHero(value, statValue, canOpenStudio)}
      <div class="special-section"><h5>Identity and body</h5><div class="quick-grid">
        ${quickField('Definition ID', 'definitionId', value.definitionId ?? value.kind)}${quickField('Display name', 'name', value.name)}
        ${visualField('Body ID', 'bodyId', value.bodyId ?? value.body, 'body')}${visualField('Hue', 'hue', value.hue ?? 0, 'hue')}
        ${quickField('Title', 'title', value.title)}${quickField('Notoriety', 'notoriety', value.notoriety ?? 3, 'number')}
      </div><p class="muted">Definition ID selects behavior and stats. Body ID and hue are presentation only, so any number of definitions may reuse the same body.</p></div>
      <div class="special-section"><h5>Stats</h5><div class="quick-grid">
        ${quickField('Strength', `${statsRoot}str`, stat('str'), rangeType(stat('str')))}
        ${quickField('Dexterity', `${statsRoot}dex`, stat('dex'), rangeType(stat('dex')))}
        ${quickField('Intelligence', `${statsRoot}int`, stat('int'), rangeType(stat('int')))}
        ${quickField('HP', `${statsRoot}hp`, stat('hp') ?? value.hp, 'number')}
        ${quickField('HP max', `${statsRoot}hpMax`, stat('hpMax') ?? value.hpMax, 'number')}
        ${quickField('Mana', `${statsRoot}mana`, stat('mana') ?? value.mana, 'number')}
      </div></div>
      <div class="special-section"><h5>Combat and AI</h5><div class="quick-grid">
        ${quickField('AI behavior', 'ai', value.ai ?? value.behavior ?? 'aggressive')}
        ${quickField('Runtime script', 'script', value.script ?? value.behavior ?? value.ai ?? 'aggressive')}
        ${quickField('Secondary behavior', 'behavior', value.behavior ?? '')}
        ${quickField('Aggro range', 'aggroRange', value.aggroRange ?? 8, 'number')}
        ${quickField('Attack interval ms', 'attackInterval', value.attackInterval ?? 2000, 'number')}
        ${quickField('Damage min', 'dmgMin', value.dmgMin ?? 1, 'number')}
        ${quickField('Damage max', 'dmgMax', value.dmgMax ?? 4, 'number')}
        ${quickField('Armor', 'armor', value.armor ?? value.virtualArmor ?? 0, 'number')}
        ${quickField('Fight mode', 'fightMode', value.fightMode ?? '')}
      </div><div class="row" style="margin-top:8px"><button data-open-bound-script="ai">Edit AI source</button><button data-open-script-picker="ai">Browse AI scripts</button><a class="button" href="/#ai-graphs">Open graph editor in Admin</a></div></div>
      <div class="special-section"><h5>Resistances</h5><div class="quick-grid">
        ${['phys', 'fire', 'cold', 'pois', 'energy'].map((key) => quickField(key, `resists.${key}`, resists[key] ?? 0, 'number')).join('')}
      </div></div>
      <div class="special-section"><h5>Pet, loot and abilities</h5><div class="quick-grid">
        ${quickField('Tameable', 'tameable', value.tameable ?? false, 'boolean')}${quickField('Taming skill', 'tameMinSkill', value.tameMinSkill ?? 0, 'number')}
        ${quickField('Control slots', 'controlSlots', value.controlSlots ?? 1, 'number')}${quickField('Loot table', 'lootTable', value.lootTable ?? '')}
      </div><p class="muted">Skills, abilities, equipment and complex loot remain available in the structured fields below this workbench.</p></div>
    </div>`;
  }

  function renderItem(value) {
    const flags = Array.isArray(value.flags) ? value.flags.join(', ') : value.flags ?? '';
    const artId = num(value.artId ?? value.itemId);
    return `<div class="domain-workbench special-editor" data-special-editor="item">
      <div class="definition-hero"><div class="definition-visual"><img src="/api/studio/art/${artId}" alt="${esc(value.name ?? value.definitionId ?? 'item')} art"></div><div><span class="definition-kicker">Item definition</span><h3>${esc(value.name ?? value.definitionId ?? 'Unnamed item')}</h3><code>${esc(value.definitionId ?? value.id ?? 'missing-definition-id')}</code><p>Ground art <b>0x${artId.toString(16)}</b> · hue <b>${num(value.hue)}</b>${value.clothing ? ` · layer <b>${num(value.equipLayer ?? value.layer)}</b>` : ''}</p><p class="muted">The definition ID owns behavior. Art, hue and paperdoll gumps are independent presentation fields and may be shared by unlimited definitions.</p></div></div>
      <div class="special-section"><h5>Identity and appearance</h5><div class="quick-grid">
        ${quickField('Definition ID', 'definitionId', value.definitionId ?? value.id)}${quickField('Name', 'name', value.name ?? value.label)}
        ${visualField('Art ID', 'artId', value.artId ?? value.itemId, 'item')}${visualField('Hue', 'hue', value.hue ?? 0, 'hue')}
        ${quickField('Amount', 'amount', value.amount ?? 1, 'number')}${quickField('Weight', 'weight', value.weight ?? 1, 'number')}
      </div></div>
      <div class="special-section item-appearance-section"><h5>Extracted UO appearance</h5><div data-item-gump-resolution data-art-id="${artId}"><p class="muted">Resolving tiledata and paperdoll gumps…</p></div></div>
      <div class="special-section"><h5>Equipment and container</h5><div class="quick-grid">
        ${quickField('Equip layer', 'equipLayer', value.equipLayer ?? value.layer ?? 0, 'number')}${quickField('Wearable', 'clothing', value.clothing ?? false, 'boolean')}
        ${visualField('Paperdoll fallback gump', 'paperdollGumpId', value.paperdollGumpId, 'gump', 'quick', { optional: true })}${visualField('Male paperdoll gump', 'paperdollMaleGumpId', value.paperdollMaleGumpId, 'gump', 'quick', { optional: true })}
        ${visualField('Female paperdoll gump', 'paperdollFemaleGumpId', value.paperdollFemaleGumpId, 'gump', 'quick', { optional: true })}${visualField('Container background gump', 'gumpId', value.gumpId, 'gump', 'quick', { optional: true })}
        ${quickField('Movable', 'movable', value.movable ?? true, 'boolean')}${quickField('Stackable', 'stackable', value.stackable ?? false, 'boolean')}
        ${quickField('Container', 'container', value.container ?? false, 'boolean')}${quickField('Capacity', 'capacity', value.capacity ?? 0, 'number')}
      </div><p class="muted">Blank means automatic resolution from extracted UO data; it is never displayed as a fake gump 0. Set explicit IDs for custom clothing or artifacts whose equipped look intentionally differs from ground art.</p></div>
      <div class="special-section"><h5>Behavior</h5><div class="quick-grid">
        ${quickField('Item script', 'script', value.script ?? '')}${quickField('Flags (comma separated)', 'flags', flags, 'csv')}
        ${quickField('Durability', 'durability', value.durability ?? value.maxDurability ?? 0, 'number')}${quickField('Decay ms', 'decayMs', value.decayMs ?? 0, 'number')}
      </div><div class="row" style="margin-top:8px"><button data-open-bound-script="item">Edit bound script</button><button data-open-script-picker="item">Browse item scripts</button></div><div data-script-binding-status class="muted"></div></div>
      <div class="special-section"><h5>Custom properties</h5>${renderProperties(value.properties)}<button data-add-property>＋ Property</button></div>
    </div>`;
  }

  function renderHousing(value) {
    const styles = Array.isArray(value.styles) ? value.styles : [];
    return `<div class="domain-workbench special-editor" data-special-editor="housing">
      <div class="definition-hero"><div class="definition-visual housing-icon">⌂</div><div><span class="definition-kicker">House customization category</span><h3>${esc(value.comment ?? `Category ${value.category ?? '?'}`)}</h3><code>category:${esc(value.category ?? '?')}</code><p>${styles.length} styles · ${styles.reduce((sum, style) => sum + (style.pieces?.length ?? 0), 0)} selectable pieces</p></div></div>
      <div class="special-section"><h5>Catalogue identity</h5><div class="quick-grid">${quickField('Category', 'category', value.category ?? 0, 'number')}${quickField('Cliloc', 'cliloc', value.cliloc ?? 0, 'number')}${quickField('Description', 'comment', value.comment ?? '')}</div></div>
      <div class="special-section"><h5>Styles and actual tile pieces</h5><div class="housing-style-grid">${styles.map((style, index) => `<article><header><b>Style ${esc(style.style ?? index)}</b><small>feature ${esc(style.featureMask ?? 0)}</small></header><p>${esc(style.comment ?? value.comment ?? '')}</p><div>${(style.pieces ?? []).slice(0, 32).map((id) => `<figure><img src="/api/studio/art/${num(id)}" alt=""><figcaption>0x${num(id).toString(16)}</figcaption></figure>`).join('') || '<span class="muted">No pieces</span>'}</div></article>`).join('') || '<p class="muted">No styles.</p>'}</div><p class="muted">The structured styles array below remains the source of truth for ordering and feature masks.</p></div>
    </div>`;
  }

  function renderVendor(value) {
    const buy = Array.isArray(value.buy) ? value.buy : [];
    const sell = Array.isArray(value.sell) ? value.sell : [];
    const rows = (entries, empty) => entries.slice(0, 120).map((item) => `<tr><td><img src="/api/studio/art/${num(item.artId ?? item.itemId)}" alt=""></td><td>${esc(item.type ?? item.definitionId ?? item.name ?? '?')}</td><td>${num(item.price ?? item.cost ?? item.value)}</td><td>${num(item.stock ?? item.amount ?? 1)}</td></tr>`).join('') || `<tr><td colspan="4" class="muted">${esc(empty)}</td></tr>`;
    if (!buy.length && !sell.length && value.sku) return `<div class="domain-workbench special-editor"><div class="definition-hero"><div class="definition-visual"><img src="/api/studio/art/${num(value.artId ?? value.itemId)}" alt=""></div><div><span class="definition-kicker">Store offer</span><h3>${esc(value.name ?? value.sku)}</h3><code>${esc(value.sku)}</code><p>${num(value.priceSovereign)} sovereigns · ${esc(value.category ?? 'uncategorized')}</p></div></div></div>`;
    return `<div class="domain-workbench special-editor" data-special-editor="vendor"><div class="definition-hero"><div class="definition-visual housing-icon">¤</div><div><span class="definition-kicker">Vendor inventory</span><h3>${esc(value.name ?? value.definitionId ?? 'Stock profile')}</h3><p>${buy.length} buy offers · ${sell.length} sell rules</p></div></div><div class="vendor-columns"><section class="special-section"><h5>Player buys</h5><div class="vendor-table"><table><thead><tr><th></th><th>Definition/type</th><th>Price</th><th>Stock</th></tr></thead><tbody>${rows(buy, 'This vendor sells nothing.')}</tbody></table></div></section><section class="special-section"><h5>Vendor buys</h5><div class="vendor-table"><table><thead><tr><th></th><th>Definition/type</th><th>Price</th><th>Stock</th></tr></thead><tbody>${rows(sell, 'No buyback rules.')}</tbody></table></div></section></div></div>`;
  }

  function renderReagent(value, key) {
    return `<div class="domain-workbench special-editor" data-special-editor="reagent">
      <section class="special-section"><h5>Reagent definition</h5>
      <code class="reagent-key">${esc(key)}</code>
      <p class="muted">Spells refer to this tag. The server resolves it to an item ID before checking the backpack.</p>
      <div class="quick-grid">${quickField('Ingredient name', 'name', value.name)}
        ${visualField('Item ID', 'itemId', value.itemId, 'item')}</div></section>
      <section class="special-section"><h5>Used by saved spells</h5>
        <div data-reagent-uses>Checking the spell catalogue…</div>
      </section>
    </div>`;
  }

  async function wireReagent(ctx) {
    const host = ctx.root.querySelector('[data-reagent-uses]');
    try {
      const {data} = await ctx.request('GET', '/api/data-tree/file?path=config%2Fspells.json');
      if (!host.isConnected) return;
      const spells = Object.values(data).filter(s => Array.isArray(s.reagents) && s.reagents.includes(ctx.recordKey));
      host.innerHTML = spells.map(s => `<span>${esc(s.name)} · #${esc(s.id)}</span>`).join('') || 'No direct references to this tag.';
    } catch { host.textContent = 'Saved spells are unavailable.'; }
  }

  function castPanel(value) {
    return `<section class="special-section cast-guide" data-cast>
      <div class="appearance-summary"><h5>Spell Studio · cast preview</h5><button type="button" data-cast-run>Check draft</button></div>
      <p>Follow the draft with a sample player. This checks dependencies without running scripts or touching the world. Assumes a memorised spell, no equipment modifiers or staff privileges.</p>
      <div class="cast-inputs">
        <label>Skill<input type="number" min="0" max="120" data-cast-skill value="${num(value.minSkill)}"></label>
        <label>Mana<input type="number" min="0" data-cast-mana value="${num(value.mana ?? value.manaCost)}"></label>
        ${value.school === 'chivalry' || value.tithe || value.tithing ? `<label>Tithing points<input type="number" min="0" data-cast-points value="${num(value.tithe ?? value.tithing,5)}"></label>` : ''}
        <label>Target<select data-cast-target><option value="object">Object</option><option value="location" ${value.targetKind==='location'?'selected':''}>Point</option><option value="missing" ${!value.requiresTarget?'selected':''}>None</option></select></label>
        <label>Pack<select data-cast-pack><option value="yes">Stocked</option><option value="no">Empty</option></select></label>
        <label>Roll %<input type="number" min="0" max="100" step="1" value="25" data-cast-roll></label>
      </div>
      <div data-cast-report role="status">Check the draft or adjust a sample value to start.</div>
      <div data-cast-steps></div>
      <div data-cast-focus aria-live="polite"></div>
      <div class="cast-nav" hidden><button type="button" data-cast-back>Previous</button><span data-cast-counter></span><button type="button" data-cast-next>Next</button></div>
    </section>`;
  }

  function wireCast(ctx) {
    const panel = ctx.root.querySelector('[data-cast]');
    if (!panel) return;
    const find = id => panel.querySelector(`[data-cast-${id}]`);
    const report = find('report'), steps = find('steps'), detail = find('focus');
    const nav = panel.querySelector('.cast-nav');
    let index = 0, version = 0;
    async function check() {
      const ticket = ++version;
      const active = () => panel.isConnected && ticket === version;
      report.textContent = 'Checking the draft…';
      steps.replaceChildren();
      detail.replaceChildren();
      nav.hidden = true;
      const sample = {skill:Number(find('skill').value), mana:Number(find('mana').value), points:find('points') ? Number(find('points').value) : undefined,
        target:find('target').value, pack:find('pack').value === 'yes', roll:clamp(num(find('roll').value),0,100)};
      try {
        const result = await ctx.request('POST','/api/studio/sandbox/spell',{spell:ctx.value,sample});
        if (!active()) return;
        const {lifecycle, errors, warnings, ingredients} = result;
        if (!Array.isArray(lifecycle) || !lifecycle.length) throw Error(result.error || 'No preview returned.');
        const stop = lifecycle.find(s => s.state === 'stop');
        report.innerHTML = `<strong>${errors.length ? 'Review the draft' : stop ? 'Sample stops at ' + esc(stop.title) : 'Sample reaches the effect'}</strong>` +
          errors.map(e => `<div class="error">${esc(e.field)} · ${esc(e.message)}</div>`).join('') +
          warnings.map(w => `<div class="muted">${esc(w)}</div>`).join('');
        steps.innerHTML = lifecycle.map((s,i) =>
          `<button type="button" data-idx="${i}" data-state="${esc(s.state)}">${i+1} · ${esc(s.title)}${s.state === 'stop' ? ' !' : ''}</button>`).join('');
        function select(i) {
          index = clamp(i,0,lifecycle.length-1);
          const s = lifecycle[index];
          const state = s.state === 'stop' ? 'Sample stops here' : s.state === 'skipped' ? 'Not reached' : 'Preview';
          steps.querySelectorAll('button').forEach((el,n) => el.setAttribute('aria-pressed',String(n === index)));
          detail.innerHTML = `<div class="definition-kicker">${state} · ${esc(s.title)}</div><b>${esc(s.detail)}</b><p>${esc(s.note)}</p>`;
          if (s.stage === 'resource-debit') {
            detail.innerHTML += `<div class="cast-items">${ingredients.map(item =>
              `<span><img src="/api/studio/art/${num(item.itemId)}" alt="">${esc(item.name)} · #${num(item.itemId)}</span>`).join('') || 'No listed ingredients'}</div>`;
          }
          find('back').disabled = index === 0;
          find('next').disabled = index === lifecycle.length-1;
          find('counter').textContent = `${index+1} / ${lifecycle.length}`;
        }
        steps.querySelectorAll('button').forEach((button,i) => { button.onclick = () => select(i); });
        find('back').onclick = () => select(index-1);
        find('next').onclick = () => select(index+1);
        nav.hidden = false;
        select(index);
      } catch (error) {
        if (active()) report.textContent = 'Preview unavailable. ' + error.message;
      }
    }
    find('run').onclick = check;
    panel.querySelector('.cast-inputs').onchange = check;
  }

  function renderSpell(value) {
    const reagents = Array.isArray(value.reagents) ? value.reagents.join(', ') : value.reagents ?? '';
    const script = value.script ?? value.handler ?? '';
    return `<div class="domain-workbench special-editor" data-special-editor="spell">
      <div class="special-section"><h5>Identity and school</h5><div class="quick-grid">
        <label title="Duplicate the record to assign a different spell ID">Spell ID<input type="number" value="${num(value.id ?? value.spellId)}" readonly></label>${quickField('Name', 'name', value.name)}
        ${quickField('School', 'school', value.school ?? 'magery')}${quickField('Circle / tier', 'circle', value.circle ?? value.tier ?? 1, 'number')}
        ${quickField('Skill ID', 'skillId', value.skillId ?? 26, 'number')}
        ${value.school === 'chivalry' || value.tithe || value.tithing ? quickField('Tithing cost','tithe',value.tithe ?? value.tithing ?? 5,'number') : ''}
      </div></div>
      <div class="special-section"><h5>Casting lifecycle</h5><div class="quick-grid">
        ${quickField('Mana', 'mana', value.mana ?? value.manaCost ?? 0, 'number')}
        ${quickField('Cast delay ms', 'delayMs', value.delayMs ?? value.castTime ?? 0, 'number')}
        ${quickField('Minimum skill', 'minSkill', value.minSkill ?? 0, 'number')}${quickField('Maximum skill', 'maxSkill', value.maxSkill ?? 100, 'number')}
        ${quickField('Requires target', 'requiresTarget', value.requiresTarget ?? false, 'boolean')}${quickField('Target kind', 'targetKind', value.targetKind ?? value.target ?? 'object','select',['object','location'])}
        ${quickField('Sound ID', 'soundId', value.soundId ?? 0, 'number')}
      </div></div>
      <div class="special-section"><h5>Implementation and reagents</h5><div class="quick-grid">
        ${quickField('Spell script', 'script', script)}${quickField('Reagents (comma-separated tags or IDs)', 'reagents', reagents, 'reagents')}
      </div><div class="row" style="margin-top:8px"><button data-open-bound-script="spell">Edit bound spell script</button><button data-open-script-picker="spell">Browse spell scripts</button></div><div data-script-binding-status class="muted"></div></div>
      ${castPanel(value)}
    </div>`;
  }

  function renderGameSystem(value) {
    const party = value.party ?? {};
    const reward = value.reward ?? {};
    const entry = value.entry ?? {};
    const availability = value.availability ?? {};
    const anti = value.antiExploit ?? {};
    const stages = Array.isArray(value.stages) ? value.stages : [];
    const rewardItems = Array.isArray(reward.items) ? reward.items : [];
    const stageCard = (rawStage, index) => {
      const stage = typeof rawStage === 'string' ? { name: rawStage } : rawStage ?? {};
      return `<details class="game-system-stage" open data-stage-card="${index}"><summary>Stage ${index + 1} · ${esc(stage.name ?? 'Untitled')}</summary>
        <div class="quick-grid">
          ${quickField('Stage ID', `stages.${index}.id`, stage.id ?? `stage-${index + 1}`)}
          ${quickField('Name', `stages.${index}.name`, stage.name ?? `Stage ${index + 1}`)}
          ${quickField('Description', `stages.${index}.description`, stage.description ?? stage.name ?? '')}
          ${quickField('Goal', `stages.${index}.goal`, stage.goal ?? 10, 'number')}
          ${quickField('World event', `stages.${index}.event`, stage.event ?? 'activity:action')}
          ${quickField('Skill', `stages.${index}.skill`, stage.skill ?? value.skill ?? 'Tactics')}
          ${quickField('Actions (comma separated)', `stages.${index}.actions`, stage.actions ?? ['attempt'], 'csv')}
          ${quickField('Contribution cap', `stages.${index}.contributionCap`, stage.contributionCap ?? 100, 'number')}
          ${quickField('Unique targets', `stages.${index}.uniqueTargets`, stage.uniqueTargets ?? 0, 'number')}
          ${quickField('Manual action allowed', `stages.${index}.allowManual`, stage.allowManual !== false, 'boolean')}
          ${quickField('Maps (comma separated)', `stages.${index}.maps`, stage.maps ?? [], 'csv')}
          ${quickField('Regions (comma separated)', `stages.${index}.regions`, stage.regions ?? [], 'csv')}
          ${quickField('Target kinds', `stages.${index}.targetKinds`, stage.targetKinds ?? [], 'csv')}
          ${quickField('Source kinds', `stages.${index}.sourceKinds`, stage.sourceKinds ?? [], 'csv')}
        </div><div class="row" style="margin-top:8px">
          <button type="button" data-stage-up="${index}" ${index === 0 ? 'disabled' : ''}>↑ Earlier</button>
          <button type="button" data-stage-down="${index}" ${index === stages.length - 1 ? 'disabled' : ''}>↓ Later</button>
          <button type="button" data-stage-duplicate="${index}">⧉ Duplicate</button>
          <button type="button" class="danger" data-stage-delete="${index}" ${stages.length <= 3 ? 'disabled title="At least three stages are required"' : ''}>Delete</button>
        </div><p class="muted">Branch targets (<code>nextStageByAction</code>) remain available in structured fields and are validated against stage IDs on reload.</p></details>`;
    };
    const rewardCard = (item, index) => `<details open><summary>Reward item ${index + 1} · ${esc(item.name ?? item.id ?? 'Untitled')}</summary><div class="quick-grid">
      ${quickField('Reward ID', `reward.items.${index}.id`, item.id ?? `${value.id ?? 'system'}-reward-${index + 1}`)}
      ${quickField('Item name', `reward.items.${index}.name`, item.name ?? 'Activity reward')}
      ${visualField('Art ID', `reward.items.${index}.artId`, item.artId ?? 5360, 'item')}
      ${visualField('Hue', `reward.items.${index}.hue`, item.hue ?? 0, 'hue')}
      ${quickField('Amount', `reward.items.${index}.amount`, item.amount ?? 1, 'number')}
      ${quickField('Chance per 1000', `reward.items.${index}.chancePermille`, item.chancePermille ?? 1000, 'number')}
      ${quickField('Account bound', `reward.items.${index}.accountBound`, item.accountBound !== false, 'boolean')}
      </div><button type="button" class="danger" data-reward-delete="${index}">Delete reward item</button></details>`;
    return `<div class="domain-workbench special-editor" data-special-editor="game-system">
      <div class="special-section"><h5>Identity and compatibility</h5><div class="quick-grid">
        ${quickField('System ID', 'id', value.id)}${quickField('Display name', 'name', value.name)}
        ${quickField('Definition version', 'version', value.version ?? 1, 'number')}
        ${quickField('Category', 'category', value.category, 'select', ['world','pve','narrative','economy','pvp','culture','progression'])}
        ${quickField('Archetype', 'archetype', value.archetype, 'select', ['campaign','raid','hunt','defense','competition','pvp','crafting','economy','trade','exploration','expedition','narrative','social','puzzle','collection','simulation','creative'])}
        ${quickField('Client mode', 'clientMode', value.clientMode ?? 'hybrid', 'select', ['classic','hybrid','enhanced'])}
        ${quickField('Enhanced view', 'enhancedView', value.enhancedView ?? value.archetype)}
        ${quickField('Enabled', 'enabled', value.enabled ?? true, 'boolean')}${quickField('Existing adapter', 'adapter', value.adapter ?? '')}
      </div><p class="muted"><b>classic</b> and <b>hybrid</b> are playable by ordinary UO clients. Use <b>enhanced</b> only when the interaction cannot be represented by a standard server gump; Classic users then receive the required-client notice.</p></div>
      <div class="special-section"><h5>Rules and rewards</h5><div class="quick-grid">
        ${quickField('Difficulty 1-10', 'difficulty', value.difficulty ?? 3, 'number')}${quickField('Primary skill', 'skill', value.skill ?? 'Tactics')}
        ${quickField('Duration minutes', 'durationMinutes', value.durationMinutes ?? 60, 'number')}${quickField('Action cooldown seconds', 'cooldownSeconds', value.cooldownSeconds ?? 2, 'number')}
        ${quickField('Stamina cost', 'staminaCost', value.staminaCost ?? 1, 'number')}${quickField('Minimum players', 'party.min', party.min ?? 1, 'number')}
        ${quickField('Maximum players', 'party.max', party.max ?? 8, 'number')}${quickField('Teams', 'party.teams', party.teams ?? 1, 'number')}
        ${quickField('Reward gold', 'reward.gold', reward.gold ?? (value.difficulty ?? 3) * 100, 'number')}${quickField('Reward tokens', 'reward.tokens', reward.tokens ?? (value.difficulty ?? 3) * 5, 'number')}
        ${quickField('Reward title', 'reward.title', reward.title ?? '')}${quickField('Reputation', 'reward.reputation', reward.reputation ?? 0, 'number')}
        ${quickField('Entry gold', 'entry.gold', entry.gold ?? 0, 'number')}${quickField('Entry tokens', 'entry.tokens', entry.tokens ?? 0, 'number')}
      </div></div>
      <div class="special-section"><h5>Reward items</h5>${rewardItems.map(rewardCard).join('') || '<p class="muted">No physical reward item configured.</p>'}
        <button type="button" data-reward-add ${rewardItems.length >= 16 ? 'disabled' : ''}>＋ Reward item</button></div>
      <div class="special-section"><h5>Availability and anti-exploit</h5><div class="quick-grid">
        ${quickField('Maps (comma separated)', 'availability.maps', availability.maps ?? [], 'csv')}${quickField('Regions (comma separated)', 'availability.regions', availability.regions ?? [], 'csv')}
        ${quickField('Days UTC (0=Sun)', 'availability.daysOfWeek', availability.daysOfWeek ?? [], 'csv')}${quickField('Required unlocks', 'reward.unlocks', reward.unlocks ?? [], 'csv')}
        ${quickField('Start hour UTC', 'availability.startHourUtc', availability.startHourUtc ?? 0, 'number')}${quickField('End hour UTC', 'availability.endHourUtc', availability.endHourUtc ?? 24, 'number')}
        ${quickField('Minimum account age (days)', 'availability.minAccountAgeDays', availability.minAccountAgeDays ?? 0, 'number')}
        ${quickField('Completion cooldown (minutes)', 'antiExploit.completionCooldownMinutes', anti.completionCooldownMinutes ?? 0, 'number')}
        ${quickField('Daily completion limit', 'antiExploit.dailyCompletionLimit', anti.dailyCompletionLimit ?? 0, 'number')}
        ${quickField('Actions per minute', 'antiExploit.maxActionsPerMinute', anti.maxActionsPerMinute ?? 30, 'number')}
        ${quickField('Maximum event contribution', 'antiExploit.maxEventContribution', anti.maxEventContribution ?? 100, 'number')}
        ${quickField('Minimum participation %', 'antiExploit.minParticipationPercent', anti.minParticipationPercent ?? 10, 'number')}
        ${quickField('Unique event targets', 'antiExploit.requireUniqueEventTarget', anti.requireUniqueEventTarget ?? false, 'boolean')}
        ${quickField('One character per account', 'antiExploit.accountWide', anti.accountWide ?? true, 'boolean')}
      </div><p class="muted">Completion prerequisites and action-based branches remain editable in the structured fields below.</p></div>
      <div class="special-section"><h5>Playable loop · ${stages.length} stages</h5>
        ${stages.map(stageCard).join('')}
        <button type="button" data-stage-add ${stages.length >= 12 ? 'disabled' : ''}>＋ Add stage</button>
        <p class="muted">Each published system requires 3–12 validated stages. World-event stages should disable manual actions so players cannot replace gameplay with a button click.</p></div>
      <div class="special-section"><h5>Player-facing summary</h5>
        ${quickField('Summary', 'summary', value.summary ?? '')}
        <div class="row" style="margin-top:8px"><a class="button" href="/docs#authoring">Authoring tutorial</a><a class="button" href="/docs#compatibility">Compatibility rules</a></div>
      </div>
    </div>`;
  }

  function renderProperties(properties) {
    const entries = Object.entries(properties && typeof properties === 'object' && !Array.isArray(properties) ? properties : {});
    return `<div data-property-list>${entries.map(([key, value], index) => `<div class="quick-grid" data-property="${index}" style="margin-bottom:5px"><label>Key<input data-property-key value="${esc(key)}"></label><label>Value<input data-property-value value="${esc(typeof value === 'object' ? JSON.stringify(value) : value)}"></label><button data-remove-property title="Remove property">×</button></div>`).join('') || '<p class="muted">No custom properties.</p>'}</div>`;
  }

  function gumpNode(control, index, width, height) {
    const x = num(control.x), y = num(control.y);
    const w = Math.max(6, num(control.width ?? control.w, control.type === 'label' ? 120 : 24));
    const h = Math.max(6, num(control.height ?? control.h, control.type === 'label' ? 20 : 24));
    const overflow = x < 0 || y < 0 || x + w > width || y + h > height;
    const selected = index === local.selectedControl;
    let body = '';
    if (control.type === 'panel') {
      const base = num(control.artId ?? control.gumpId, 5054);
      body = `<div class="gump-nine" aria-hidden="true">${Array.from({ length: 9 }, (_unused, part) => `<img src="/api/studio/gump-art/${base + part}" alt="">`).join('')}</div>`;
    }
    else if (control.type === 'image') body = `<img src="/api/studio/gump-art/${num(control.artId ?? control.gumpId, 5054)}" alt="">`;
    else if (control.type === 'button') body = `<img src="/api/studio/gump-art/${num(control.normalId, 4005)}" alt="button ${num(control.buttonId)}">`;
    else if (control.type === 'checkbox' || control.type === 'radio') body = `<img src="/api/studio/gump-art/${num(control.checked ? control.checkedId : control.uncheckedId, control.type === 'radio' ? 208 : 210)}" alt="">`;
    else if (control.type === 'tilepic') body = `<img src="/api/studio/art/${num(control.artId ?? control.itemId)}" alt="">`;
    else if (control.type === 'textentry') body = `<div class="gump-node-entry">${esc(control.text ?? control.initialText ?? 'Text entry')}</div>`;
    else if (control.type === 'html') body = `<div class="gump-node-html">${esc(control.text ?? 'HTML text')}</div>`;
    else if (control.type === 'label') body = `<div class="gump-node-label">${esc(control.text ?? 'Label')}</div>`;
    else if (control.type === 'alpha') body = '<div style="width:100%;height:100%;background:#0008"></div>';
    else body = `<div class="gump-node-page">${esc(control.type)} ${esc(control.page ?? '')}</div>`;
    return `<div class="gump-node ${selected ? 'selected' : ''} ${overflow ? 'overflow' : ''}" data-gump-control="${index}" style="left:${x}px;top:${y}px;width:${w}px;height:${h}px;z-index:${index + 1}" title="#${index + 1} ${esc(control.type)} · ${x},${y} · ${w}×${h}">${body}${selected && !['page'].includes(control.type) ? '<i class="resize-handle" data-resize-handle></i>' : ''}</div>`;
  }

  function controlInspector(control, index) {
    if (!control) return '<p class="muted">Select a control.</p>';
    const types = ['panel', 'label', 'button', 'textentry', 'image', 'tilepic', 'checkbox', 'radio', 'html', 'alpha', 'page'];
    const common = [
      ['X', 'x', 'number'], ['Y', 'y', 'number'], ['Width', 'width', 'number'], ['Height', 'height', 'number'],
    ];
    const specific = {
      panel: [['Panel art', 'artId', 'number', 'gump'], ['Hue', 'hue', 'number', 'hue']],
      label: [['Text / template', 'text', 'text'], ['Hue', 'hue', 'number', 'hue'], ['Page', 'page', 'number']],
      button: [['Normal art', 'normalId', 'number', 'gump'], ['Pressed art', 'pressedId', 'number', 'gump'], ['Button ID', 'buttonId', 'number'], ['Quit after click', 'quit', 'boolean'], ['Switch page', 'page', 'number']],
      textentry: [['Initial text', 'text', 'text'], ['Hue', 'hue', 'number', 'hue'], ['Entry ID', 'entryId', 'number'], ['Page', 'page', 'number']],
      image: [['Gump art', 'artId', 'number', 'gump'], ['Hue', 'hue', 'number', 'hue'], ['Page', 'page', 'number']],
      tilepic: [['Item art', 'artId', 'number', 'item'], ['Hue', 'hue', 'number', 'hue'], ['Page', 'page', 'number']],
      checkbox: [['Unchecked art', 'uncheckedId', 'number', 'gump'], ['Checked art', 'checkedId', 'number', 'gump'], ['Switch ID', 'switchId', 'number'], ['Checked', 'checked', 'boolean'], ['Page', 'page', 'number']],
      radio: [['Unchecked art', 'uncheckedId', 'number', 'gump'], ['Checked art', 'checkedId', 'number', 'gump'], ['Switch ID', 'switchId', 'number'], ['Checked', 'checked', 'boolean'], ['Page', 'page', 'number']],
      html: [['HTML / text', 'text', 'text'], ['Background', 'background', 'boolean'], ['Scrollbar', 'scrollbar', 'boolean'], ['Page', 'page', 'number']],
      alpha: [['Page', 'page', 'number']],
      page: [['Page number', 'page', 'number']],
    }[control.type] ?? [];
    const field = ([label, key, type, picker]) => picker
      ? visualField(label, key, control[key], picker, 'control')
      : quickField(label, key, control[key], type).replace('data-quick-path=', 'data-control-field=');
    const typeField = quickField('Type', 'type', control.type, 'select', types).replace('data-quick-path=', 'data-control-field=');
    return `<h5>Control #${index + 1} · ${esc(control.type)}</h5><div class="quick-grid gump-control-fields">${typeField}${common.map(field).join('')}${specific.map(field).join('')}</div>
      <div class="row" style="margin-top:8px"><button data-duplicate-control>Duplicate</button><button data-control-back>↓ Back</button><button data-control-front>↑ Front</button><button class="danger" data-delete-control>Delete</button></div>`;
  }

  function renderGump(value) {
    const controls = Array.isArray(value.controls) ? value.controls : [];
    const sourceLinked = value.scope === 'server' && value.mode === 'source-linked';
    local.selectedControl = clamp(local.selectedControl, 0, Math.max(0, controls.length - 1));
    const width = clamp(num(value.width, 320), 40, 1600), height = clamp(num(value.height, 240), 40, 1200);
    const selected = controls[local.selectedControl];
    return `<div class="domain-workbench special-editor" data-special-editor="gump">
      ${sourceLinked ? `<div class="special-section"><h5>Server source link</h5><div class="quick-grid">${quickField('Source module', 'source', value.source)}${quickField('Source line', 'sourceLine', value.sourceLine ?? 0, 'number')}${quickField('Optional stable gump ID', 'gumpId', value.gumpId, 'number')}</div><div class="row" style="margin-top:8px"><button data-open-server-gump-source>Edit functional server source</button>${controls.length === 0 ? '<button class="primary" data-create-gump-override>Start a custom layout</button>' : ''}<span class="muted">The script builds the default window at runtime. A visual override replaces the layout. Keep the original button and input IDs for server actions. Editing JavaScript changes the source itself.</span></div></div>` : ''}
      <div class="special-section"><h5>Definition</h5><div class="quick-grid">
        ${quickField('Definition ID', 'definitionId', value.definitionId ?? value.id)}${quickField('Name', 'name', value.name)}
        ${quickField('X', 'x', value.x ?? 100, 'number')}${quickField('Y', 'y', value.y ?? 100, 'number')}
        ${quickField('Width', 'width', width, 'number')}${quickField('Height', 'height', height, 'number')}
        ${quickField('Cannot close', 'noClose', value.noClose ?? false, 'boolean')}${quickField('Cannot move', 'noMove', value.noMove ?? false, 'boolean')}
        ${quickField('Cannot dispose', 'noDispose', value.noDispose ?? false, 'boolean')}${quickField('Cannot resize', 'noResize', value.noResize ?? false, 'boolean')}
      </div></div>
      <div class="special-section"><h5>Visual gump designer</h5><div class="row">
        <button data-add-control="panel">＋ Panel</button><button data-add-control="label">＋ Label</button><button data-add-control="button">＋ Button</button><button data-add-control="textentry">＋ Input</button><button data-add-control="image">＋ Image</button><button data-add-control="tilepic">＋ Item art</button><button data-add-control="checkbox">＋ Check</button><button data-add-control="radio">＋ Radio</button><button data-add-control="html">＋ HTML</button><button data-add-control="alpha">＋ Alpha</button><button data-add-control="page">＋ Page</button>
        <label>Grid <select data-gump-grid><option>1</option><option>2</option><option selected>5</option><option>10</option></select></label>
        <a class="button" href="/docs#gumps">Gump documentation</a>
      </div></div>
      <div class="gump-designer"><div class="gump-canvas-wrap"><div class="gump-stage" data-gump-stage style="width:${width}px;height:${height}px">${controls.map((control, index) => gumpNode(control, index, width, height)).join('')}</div></div>
      <aside class="gump-inspector"><section>${controlInspector(selected, local.selectedControl)}</section><details open><summary>Layers <small>${controls.length}</small></summary><div class="gump-layers">${controls.map((control, index) => `<button class="gump-layer ${index === local.selectedControl ? 'active' : ''}" data-select-control="${index}"><span>${index + 1}</span><span>${esc(control.text ?? control.type)}</span><small>${num(control.x)},${num(control.y)}</small></button>`).join('')}</div></details></aside></div>
      <p class="muted">Drag controls to move them. Use the blue corner to resize. Red inset means the control overflows the gump. Text supports runtime placeholders such as <code>{{player.name}}</code>.</p>
      ${sourceLinked ? '' : '<div class="special-section"><h5>Bundled browser client gumps</h5><p class="muted">Choose the @client/client-gumps.json source above to edit local client layouts. Functional JavaScript remains available from each client record.</p><button data-browse-client-gumps>Browse and edit client source modules</button></div>'}
    </div>`;
  }

  function renderClientGump(value) {
    return global.StudioGumps.render(value, { quickField, esc });
  }

  const placements = {
    'world/decorations.json':'Decoration',
    'world/signs.json':'Sign',
    'world/teleporters.json':'Teleporter',
    'world/regional-npcs.json':'Regional NPC',
  };
  function renderPlacement(row, file) {
    const title = placements[file];
    if (!title) return '';
    const number = (label, key) => quickField(label,key,row[key],'number');
    const text = (label,key) => quickField(label,key,row[key]);
    const coords = prefix => ['Map','X','Y','Z'].map(key =>
      number(key, prefix ? prefix+key : key.toLowerCase())).join('');
    const graphic = (label,key,kind) => visualField(label,key,row[key] ?? 0,kind);
    const hue = graphic('Hue','hue','hue');
    const fields = title === 'Regional NPC' ?
      text('ID','id')+text('Name','name')+text('Title','title')+text('Region','region')+
      text('Profession','vendorKind')+graphic('Body','body','body')+hue :
      coords('')+(title === 'Teleporter' ? '' : graphic('Item graphic','itemId','item')+hue+
      text('Type','type')+text('Name','name')+(title === 'Sign' ? number('Label number','labelNumber') : ''));
    const target = title === 'Teleporter' ? `<section class="special-section"><h5>Destination</h5>
      <div class="quick-grid">${coords('dest')}${quickField('Two way','back',row.back,'boolean')}</div></section>` : '';
    return `<div class="domain-workbench special-editor" data-special-editor="placement">
      <section class="special-section"><h5>${title} · world generation</h5>
      <div class="quick-grid">${fields}</div>
      <p class="muted">These settings control future placements. The World Editor manages objects already in the world.</p></section>
      ${target}</div>`;
  }

  function renderWorld(value) {
    const kinds = Array.isArray(value.kinds) ? value.kinds : [];
    const x1 = num(value.x1), y1 = num(value.y1), x2 = num(value.x2, x1), y2 = num(value.y2, y1);
    const width = Math.abs(x2 - x1) + 1, height = Math.abs(y2 - y1) + 1;
    return `<div class="domain-workbench special-editor" data-special-editor="world-spawner">
      <div class="spawn-hero"><section class="special-section"><h5>Spawn area</h5><div class="spawn-map"><strong>${width} × ${height} tiles</strong><div class="spawn-coords"><span>${x1}, ${y1}</span><span>${x2}, ${y2}</span></div></div><div class="row" style="margin-top:8px"><a class="button" href="/editor?facet=${num(value.map)}&amp;x=${Math.round((x1+x2)/2)}&amp;y=${Math.round((y1+y2)/2)}" target="_blank" rel="noopener">Open area in World Editor ↗</a></div></section>
      <section class="special-section"><h5>Identity, bounds and schedule</h5><div class="quick-grid">
        ${quickField('Name', 'name', value.name)}${quickField('Facet', 'map', value.map ?? 0, 'select', [0, 1, 2, 3, 4, 5])}
        ${quickField('X1', 'x1', x1, 'number')}${quickField('Y1', 'y1', y1, 'number')}${quickField('X2', 'x2', x2, 'number')}${quickField('Y2', 'y2', y2, 'number')}
        ${quickField('Maximum population', 'maxCount', value.maxCount ?? 1, 'number')}${quickField('Active', 'isRunning', value.isRunning !== false, 'boolean')}
        ${quickField('Minimum delay ms', 'minDelayMs', value.minDelayMs ?? 60_000, 'number')}${quickField('Maximum delay ms', 'maxDelayMs', value.maxDelayMs ?? 180_000, 'number')}
        ${quickField('Player proximity', 'proximityRange', value.proximityRange ?? -1, 'number')}${quickField('Team', 'team', value.team ?? 0, 'number')}
      </div></section></div>
      <section class="special-section"><div class="appearance-summary"><div><h5 style="margin:0">Spawned mobiles</h5><small>Choose a definition here. Edit its body, hue and outfit in NPCs &amp; mobs.</small></div><button data-spawn-kind-add>＋ Choose mobile</button></div><div class="spawn-kinds">${kinds.map((entry, index) => `<article class="spawn-kind" data-spawn-kind="${index}" data-spawn-name="${esc(entry?.name ?? entry)}"><span class="spawn-portrait"><img hidden alt=""></span><label>Definition<input data-spawn-name-input="${index}" value="${esc(entry?.name ?? entry)}"><small data-spawn-detail>Resolving definition…</small></label><label>Max<input type="number" min="1" max="10000" data-spawn-max="${index}" value="${num(entry?.max, 1)}"></label><button class="danger" data-spawn-kind-delete="${index}" title="Remove mobile">×</button></article>`).join('') || '<p class="muted">This spawner has no mobile definitions yet.</p>'}</div></section>
    </div>`;
  }

  function render(domain, value, sourceFile = '', recordKey = '', canOpenStudio = false) {
    if (domain === 'gumps') return value?.scope === 'client' ? renderClientGump(value) : renderGump(value);
    if (domain === 'mobiles') return renderMobile(value, canOpenStudio);
    if (domain === 'items') return renderItem(value);
    if (domain === 'housing') return renderHousing(value);
    if (domain === 'world' && (!sourceFile || sourceFile==='world/xmlspawners.json')) return renderWorld(value);
    if (domain === 'links' || domain === 'world') return renderPlacement(value,sourceFile);
    if (domain === 'vendors') return renderVendor(value);
    if (domain === 'spells') return sourceFile === 'config/reagents.json' ? renderReagent(value, recordKey) : renderSpell(value);
    if (domain === 'game-systems') return renderGameSystem(value);
    if (domain === 'create') {
      if (value?.bodyId != null || value?.body != null) return renderMobile(value, canOpenStudio);
      if (value?.artId != null || value?.itemId != null) return renderItem(value);
    }
    return '';
  }

  async function loadCatalog(ctx) {
    if (local.catalog) return local.catalog;
    if (!local.catalogPromise) local.catalogPromise = ctx.request('GET', '/api/studio/script-catalog').then((value) => (local.catalog = value)).finally(() => { local.catalogPromise = null; });
    return local.catalogPromise;
  }

  // Match known live definitions before falling back to an unloaded shard's files.
  async function loadMobileDefinitions(ctx) {
    if (local.mobileDefinitions && Date.now() < local.refreshAfter) return local.mobileDefinitions;
    if (!local.mobileDefinitionsPromise) local.mobileDefinitionsPromise = (async () => {
      const live = await ctx.request('GET', '/api/monster-kinds');
      let entries = live?.kinds;
      if (!entries?.length) {
        const rows = await Promise.all(['monsters','npcs'].map(kind =>
          ctx.request('GET', '/api/data-tree/file?path=config%2F' + kind + '.json')));
        entries = rows.flatMap((row, i) => Array.isArray(row?.data)
          ? row.data.map(entry => ({ ...entry, source: i ? 'npc' : 'monster' })) : []);
      }
      local.mobileDefinitions = entries.filter(entry => entry?.definitionId || entry?.kind);
      local.refreshAfter = Date.now() + 15000;
      return local.mobileDefinitions;
    })().finally(() => { local.mobileDefinitionsPromise = null; });
    return local.mobileDefinitionsPromise;
  }

  function spawnerLookup(definitions) {
    const exact = new Map(), compact = new Map();
    for (const entry of definitions) {
      const key = String(entry.definitionId ?? entry.kind).toLowerCase();
      const alias = key.replaceAll('-', '');
      exact.set(key, entry);
      compact.set(alias, compact.has(alias) ? null : entry);
    }
    return raw => {
      // XML directives follow the class token. Never write the lookup key back into the file.
      const token = String(raw).split(/[,/]/, 1)[0].trim();
      const canonical = token.replace(/([a-z0-9])([A-Z])/g, '$1-$2')
        .replace(/([A-Z]+)([A-Z][a-z])/g, '$1-$2').toLowerCase();
      return exact.get(canonical) ?? exact.get(token.toLowerCase()) ?? compact.get(token.toLowerCase());
    };
  }

  async function showSpawnerMobilePicker(ctx) {
    const definitions = await loadMobileDefinitions(ctx);
    const root = document.createElement('div');
    root.className = 'modal-bg';
    root.innerHTML = `<div class="modal asset-picker-modal" role="dialog" aria-modal="true"><div class="asset-picker-head"><label>Search mobile definitions<input data-mobile-search placeholder="name, definition ID or body"></label><button data-close>Close</button></div><div class="spawn-mobile-grid" data-mobile-grid></div><div class="asset-picker-foot"><span class="muted" data-mobile-status></span></div></div>`;
    document.body.appendChild(root);
    const search = root.querySelector('[data-mobile-search]'), grid = root.querySelector('[data-mobile-grid]'), status = root.querySelector('[data-mobile-status]');
    const close = () => root.remove();
    const renderList = () => {
      const q = search.value.trim().toLowerCase();
      const shown = definitions.filter((entry) => !q || `${entry.definitionId ?? entry.kind} ${entry.name ?? ''} ${entry.title ?? ''} ${entry.bodyId ?? entry.body ?? ''}`.toLowerCase().includes(q)).slice(0, 240);
      grid.innerHTML = shown.map((entry) => { const id = entry.definitionId ?? entry.kind, body = num(entry.bodyId ?? entry.body, 400); return `<button class="spawn-mobile" data-mobile-id="${esc(id)}"><img loading="lazy" src="/api/studio/body-art/${body}" alt=""><b>${esc(entry.name ?? id)}</b><small>${esc(id)} · body ${body}</small></button>`; }).join('') || '<p class="muted">No matching definitions.</p>';
      status.textContent = `${shown.length} shown · ${definitions.length} available`;
      grid.querySelectorAll('[data-mobile-id]').forEach((button) => button.onclick = () => {
        ctx.beforeMutate();
        (ctx.value.kinds ??= []).push({ name: button.dataset.mobileId, max: 1 });
        const sum = ctx.value.kinds.reduce((total, row) => total + Math.max(1, num(row?.max, 1)), 0);
        ctx.value.maxCount = Math.max(num(ctx.value.maxCount, 1), sum);
        close(); ctx.mutated({ rerender: true });
      });
    };
    search.oninput = renderList;
    root.querySelector('[data-close]').onclick = close;
    root.addEventListener('mousedown', (event) => { if (event.target === root) close(); });
    renderList(); search.focus();
  }

  function parseQuickValue(input) {
    if (input.dataset.quickType === 'reagents') return input.value.split(',').map(s => s.trim()).filter(Boolean)
      .map(tag => /^\d+$/.test(tag) ? Number(tag) : tag);
    if (input.dataset.quickType === 'boolean') return input.checked;
    if (input.dataset.quickType === 'number') return num(input.value);
    if (input.dataset.quickType === 'range') return input.value.split(/[,;]+/).map((part) => num(part.trim())).slice(0, 2);
    if (input.dataset.quickType === 'csv') return input.value.split(',').map((part) => part.trim()).filter(Boolean);
    return input.value;
  }

  function wireQuickFields(ctx) {
    ctx.root.querySelectorAll('[data-quick-path]').forEach((input) => {
      input.disabled = !ctx.canEdit;
      input.addEventListener('change', () => {
        if (!ctx.canEdit) return;
        ctx.beforeMutate();
        if (input.dataset.optionalNumber && !input.value.trim()) deletePath(ctx.value, input.dataset.quickPath);
        else setPath(ctx.value, input.dataset.quickPath, parseQuickValue(input));
        ctx.mutated({ rerender: true });
      });
    });
  }

  function pickerChoice(entry, kind) {
    const art = kind === 'hue'
      ? `<i class="hue-swatch" style="background:${esc(entry.color ?? '#000')}"></i>`
      : `<img loading="lazy" data-preview="${esc(entry.preview)}" alt="${esc(entry.name)}">`;
    const source = entry.source === 'custom' ? 'CUSTOM' : entry.source === 'custom-override' ? 'CUSTOM ↺' : 'ULTIMA';
    return `<button type="button" class="asset-choice" data-asset-id="${num(entry.id)}" title="${esc(entry.name)}">${art}<b>${esc(entry.name)}</b><small>${num(entry.id)} · 0x${num(entry.id).toString(16)}${entry.width ? ` · ${num(entry.width)}×${num(entry.height)}` : ''}</small><i class="asset-origin ${entry.source === 'ultima' ? 'native' : 'custom'}">${source}</i></button>`;
  }

  async function showAssetPicker(ctx, trigger, onSelect) {
    const kind = trigger.dataset.visualPicker;
    const path = trigger.dataset.visualPath;
    const scope = trigger.dataset.visualScope ?? 'quick';
    const title = { item: 'Item graphics', body: 'Mobile bodies', gump: 'Gump graphics', hue: 'UO hues' }[kind] ?? 'Assets';
    const root = document.createElement('div');
    root.className = 'modal-bg';
    root.innerHTML = `<div class="modal asset-picker-modal" role="dialog" aria-modal="true"><div class="asset-picker-head"><label>Search ${esc(title)}<input data-picker-search placeholder="name, decimal ID, or 0x…" autocomplete="off"></label><button data-close>Close</button></div><div class="asset-picker-grid" data-picker-grid><p class="muted">Loading visual catalogue…</p></div><div class="asset-picker-foot"><span class="muted" data-picker-status></span><button data-picker-prev>← Previous</button><button data-picker-next>Next →</button></div></div>`;
    document.body.appendChild(root);
    const grid = root.querySelector('[data-picker-grid]');
    window.ModelLibrary?.picker(root, kind);
    const status = root.querySelector('[data-picker-status]');
    const search = root.querySelector('[data-picker-search]');
    const prev = root.querySelector('[data-picker-prev]');
    const next = root.querySelector('[data-picker-next]');
    let offset = 0;
    let total = 0;
    let requestVersion = 0;
    let searchTimer = 0;
    let previewObserver = null;
    let closed = false;
    const pageSize = 48;
    const cancelPreviews = () => {
      previewObserver?.disconnect();
      previewObserver = null;
      grid.querySelectorAll('img').forEach((image) => image.removeAttribute('src'));
    };
    const close = () => {
      if (closed) return;
      closed = true;
      requestVersion += 1;
      clearTimeout(searchTimer);
      cancelPreviews();
      root.remove();
    };
    const observePreviews = () => {
      cancelPreviews();
      const images = [...grid.querySelectorAll('img[data-preview]')];
      const reveal = (image) => {
        if (!image.isConnected || closed) return;
        image.src = image.dataset.preview;
        image.removeAttribute('data-preview');
      };
      if (!('IntersectionObserver' in globalThis)) {
        images.slice(0, 12).forEach(reveal);
        return;
      }
      previewObserver = new globalThis.IntersectionObserver((entries, observer) => {
        entries.forEach((entry) => {
          if (!entry.isIntersecting) return;
          observer.unobserve(entry.target);
          reveal(entry.target);
        });
      }, { root: grid, rootMargin: '120px 0px' });
      images.forEach((image) => previewObserver.observe(image));
    };
    const load = async () => {
      const version = ++requestVersion;
      grid.setAttribute('aria-busy', 'true');
      try {
        const query = new URLSearchParams({ kind, q: search.value.trim(), offset: String(offset), limit: String(pageSize) });
        const result = await ctx.request('GET', `/api/studio/asset-catalog?${query}`);
        if (version !== requestVersion) return;
        total = num(result.total);
        const entries = result.entries ?? [];
        grid.innerHTML = entries.map((entry) => pickerChoice(entry, kind)).join('') || '<p class="muted">No matching extracted assets.</p>';
        window.ModelLibrary?.badges(grid, kind);
        observePreviews();
        status.textContent = total ? `${offset + 1}–${Math.min(offset + entries.length, total)} of ${total}` : '0 results';
        prev.disabled = offset <= 0;
        next.disabled = offset + entries.length >= total;
        grid.querySelectorAll('[data-asset-id]').forEach((button) => button.onclick = () => {
          const value = num(button.dataset.assetId);
          if (root.classList.contains('model-picker')) {
            window.ModelLibrary.open(kind, value, button.title);
            return;
          }
          if (onSelect) { close(); onSelect(value); return; }
          ctx.beforeMutate();
          if (scope === 'control') {
            const control = ctx.value.controls?.[local.selectedControl];
            if (control) control[path] = value;
          } else setPath(ctx.value, path, value);
          close();
          ctx.mutated({ rerender: true });
        });
      } catch (error) {
        if (version === requestVersion) grid.innerHTML = `<p class="error">${esc(error.message)}</p>`;
      } finally { if (version === requestVersion) grid.removeAttribute('aria-busy'); }
    };
    search.addEventListener('input', () => { clearTimeout(searchTimer); searchTimer = setTimeout(() => { offset = 0; load(); }, 180); });
    prev.onclick = () => { offset = Math.max(0, offset - pageSize); load(); };
    next.onclick = () => { offset += pageSize; load(); };
    root.querySelector('[data-close]').onclick = close;
    root.addEventListener('mousedown', (event) => { if (event.target === root) close(); });
    root.addEventListener('keydown', (event) => { if (event.key === 'Escape') close(); });
    search.focus();
    await load();
  }

  function wireAssetPickers(ctx) {
    ctx.root.querySelectorAll('[data-visual-picker]').forEach((button) => {
      button.disabled = !ctx.canEdit;
      button.onclick = () => showAssetPicker(ctx, button);
      window.ModelLibrary?.quickAction(button);
    });
  }

  async function wireItemAppearance(ctx) {
    const host = ctx.root.querySelector('[data-item-gump-resolution]');
    if (!host) return;
    const artId = num(host.dataset.artId);
    try {
      const appearance = await ctx.request('GET', `/api/studio/item-appearance?artId=${artId}`);
      if (!host.isConnected) return;
      if (appearance.error) throw new Error(appearance.error);
      const configuredMale = num(ctx.value.paperdollMaleGumpId ?? ctx.value.paperdollGumpId);
      const configuredFemale = num(ctx.value.paperdollFemaleGumpId ?? ctx.value.paperdollGumpId ?? ctx.value.paperdollMaleGumpId);
      const effectiveMale = configuredMale || appearance.maleGumpId;
      const effectiveFemale = configuredFemale || appearance.femaleGumpId || effectiveMale;
      const renderable = !!effectiveMale;
      const card = (label, id, configured) => `<article class="appearance-card ${id ? '' : 'missing'}"><span>${esc(label)}</span>${id ? `<img src="/api/studio/gump-art/${id}" alt="${esc(label)}"><b>${id} · 0x${id.toString(16)}</b>` : '<div class="missing-art">No extracted gump</div>'}<small>${configured ? `definition: ${configured}` : 'automatic'}</small></article>`;
      host.innerHTML = `<div class="appearance-summary"><div><b>${esc(appearance.tileName || 'Unnamed tile')}</b><small>art 0x${artId.toString(16)} · animation ${appearance.animationId || 'none'} · extracted layer ${appearance.tileLayer || 'none'} · ${esc(appearance.source)}</small></div>${renderable ? `<span class="appearance-ok">${appearance.renderable ? 'Renderable' : 'Custom fallback'}</span>` : '<span class="appearance-warn">Missing asset</span>'}</div><div class="appearance-cards"><article class="appearance-card"><span>Ground</span><img src="/api/studio/art/${artId}" alt="ground art"><b>${artId} · 0x${artId.toString(16)}</b><small>artId</small></article>${card('Male paperdoll', effectiveMale, configuredMale)}${card(appearance.femaleSpecificGumpId ? 'Female paperdoll' : 'Female fallback', effectiveFemale, configuredFemale)}</div>${appearance.renderable ? `<button type="button" data-apply-extracted-appearance ${ctx.canEdit ? '' : 'disabled'}>Use extracted layer and gumps</button>` : renderable ? '<p class="muted">This definition deliberately supplies a custom fallback because the extracted tile has no native paperdoll gump.</p>' : '<p class="admin-inline-error">The extracted client files contain no usable paperdoll gump for this art. Pick a custom gump explicitly or mark the item as non-wearable.</p>'}`;
      host.querySelector('[data-apply-extracted-appearance]')?.addEventListener('click', () => {
        ctx.beforeMutate();
        ctx.value.clothing = true;
        if (appearance.tileLayer > 0) ctx.value.equipLayer = appearance.tileLayer;
        ctx.value.paperdollGumpId = appearance.maleGumpId;
        ctx.value.paperdollMaleGumpId = appearance.maleGumpId;
        ctx.value.paperdollFemaleGumpId = appearance.femaleGumpId;
        ctx.mutated({ rerender: true });
      });
    } catch (error) {
      if (host.isConnected) host.innerHTML = `<p class="admin-inline-error">${esc(error.message)}</p>`;
    }
  }

  function scriptEntries(catalog, kind) {
    if (kind === 'ai') return catalog.ai ?? [];
    if (kind === 'spell') return catalog.spells ?? [];
    return catalog.items ?? [];
  }

  function normalizeScriptRef(value) {
    return String(value ?? '').trim().replaceAll('\\', '/').replace(/^\.\//, '').replace(/^spells\//i, '').toLowerCase();
  }

  function matchingScript(entries, preferred, value = {}) {
    const refs = [preferred, value.script, value.handler, value.name]
      .map(normalizeScriptRef).filter(Boolean);
    return entries.find((entry) => {
      const path = normalizeScriptRef(entry.path);
      const name = normalizeScriptRef(entry.name);
      return refs.some((ref) => ref === path || ref === name || path.endsWith(`/${ref}`)
        || path.endsWith(`/${ref}.js`) || path.endsWith(`/${ref.replace(/\s+/g, '-')}.js`));
    });
  }

  async function showScriptPicker(ctx, kind, preferred) {
    const catalog = await loadCatalog(ctx);
    const entries = scriptEntries(catalog, kind).filter((entry) => entry.path);
    const matched = matchingScript(entries, preferred, ctx.value);
    const label = kind === 'ai' ? 'AI scripts' : kind === 'spell' ? 'Spell scripts' : 'Item scripts';
    const root = document.createElement('div');
    root.className = 'modal-bg';
    root.innerHTML = `<div class="modal" role="dialog" aria-modal="true"><h3>${label}</h3><label>Implementation<select data-script-choice>${entries.map((entry) => `<option value="${esc(entry.path)}" ${entry === matched ? 'selected' : ''}>${esc(entry.name)} · ${esc(entry.path)}</option>`).join('')}</select></label><div class="row" style="justify-content:flex-end;margin-top:12px"><button data-close>Close</button><button class="primary" data-open ${entries.length ? '' : 'disabled'}>Edit source</button></div></div>`;
    document.body.appendChild(root);
    root.querySelector('[data-close]').onclick = () => root.remove();
    root.querySelector('[data-open]').onclick = () => { const path = root.querySelector('[data-script-choice]').value; root.remove(); openScriptEditor(ctx, path); };
  }

  async function showClientGumpPicker(ctx) {
    const catalog = await loadCatalog(ctx);
    const entries = catalog.clientGumps ?? [];
    const root = document.createElement('div');
    root.className = 'modal-bg';
    root.innerHTML = `<div class="modal asset-picker-modal" role="dialog" aria-modal="true"><h3>Built-in client gumps · ${entries.length}</h3><label>Filter<input data-client-gump-filter placeholder="paperdoll, skills, container…"></label><div class="asset-picker-grid" data-client-gump-list></div><div class="row" style="justify-content:flex-end;margin-top:10px"><button data-close>Close</button></div></div>`;
    document.body.appendChild(root);
    const host = root.querySelector('[data-client-gump-list]');
    const filter = root.querySelector('[data-client-gump-filter]');
    const render = () => {
      const q = filter.value.trim().toLowerCase();
      const shown = entries.filter((entry) => !q || `${entry.name} ${entry.path} ${entry.type ?? ''} ${(entry.classes ?? []).map((row) => row.name).join(' ')}`.toLowerCase().includes(q));
      host.innerHTML = shown.map((entry) => `<button class="asset-choice" data-client-gump="${esc(entry.path)}"><span style="font-size:28px">🪟</span><b>${esc(entry.name)}</b><small>${esc(entry.type ?? entry.classes?.[0]?.name ?? entry.path)}</small></button>`).join('') || '<p class="muted">No matching gumps.</p>';
      host.querySelectorAll('[data-client-gump]').forEach((button) => button.onclick = () => { const path = button.dataset.clientGump; root.remove(); openScriptEditor(ctx, path, { clientGump: true }); });
    };
    filter.oninput = render;
    root.querySelector('[data-close]').onclick = () => root.remove();
    root.addEventListener('mousedown', (event) => { if (event.target === root) root.remove(); });
    render(); filter.focus();
  }

  async function openScriptEditor(ctx, path, { clientGump = false, serverSource = false } = {}) {
    if (!path) { global.AdminCore?.toast?.('No source file is mapped to this runtime behavior.', 'warning'); return; }
    const endpoint = clientGump ? '/api/studio/client-gump-source' : serverSource ? '/api/studio/server-source' : '/api/scripts/file';
    const payload = await ctx.request('GET', `${endpoint}?path=${encodeURIComponent(path)}`);
    const root = document.createElement('div');
    root.className = 'modal-bg script-modal';
    root.innerHTML = `<div class="modal" role="dialog" aria-modal="true" style="width:min(1100px,94vw)">
      <h3></h3><div class="script-meta"><span data-size></span><span data-lines></span><span data-script-status>Loaded; live runtime is unchanged.</span></div>
      <textarea data-script-source spellcheck="false" aria-label="JavaScript source"></textarea>
      <div class="row" style="justify-content:flex-end;margin-top:10px"><button data-close>Close</button><button data-reload>Reload from disk</button><button class="primary" data-save>Validate &amp; save</button></div></div>`;
    root.querySelector('h3').textContent = `Edit ${clientGump ? 'client gump' : serverSource ? 'server engine source' : 'script'} · ${path}`;
    root.querySelector('[data-size]').textContent = `${payload.size ?? 0} bytes`;
    const source = root.querySelector('[data-script-source]');
    source.value = payload.content ?? '';
    const status = root.querySelector('[data-script-status]');
    source.readOnly = !ctx.canEditCode;
    root.querySelector('[data-save]').disabled = !ctx.canEditCode;
    if (!clientGump && !serverSource) root.querySelector('[data-save]').textContent += ' & hot-reload';
    if (!ctx.canEditCode) status.textContent = 'Read-only source; Admin access is required to publish code.';
    document.body.appendChild(root);
    let mtime = payload.mtime;
    const lines = () => { root.querySelector('[data-lines]').textContent = `${source.value.split('\n').length} lines`; };
    lines(); source.addEventListener('input', lines);
    source.addEventListener('keydown', (event) => {
      if (event.key === 'Tab') { event.preventDefault(); const start = source.selectionStart; source.setRangeText('  ', start, source.selectionEnd, 'end'); }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') { event.preventDefault(); root.querySelector('[data-save]').click(); }
    });
    root.querySelector('[data-close]').onclick = () => root.remove();
    root.querySelector('[data-reload]').onclick = async () => { const fresh = await ctx.request('GET', `${endpoint}?path=${encodeURIComponent(path)}`); source.value = fresh.content; mtime = fresh.mtime; lines(); status.textContent = 'Reloaded from disk.'; };
    root.querySelector('[data-save]').onclick = async () => {
      status.textContent = 'Validating temporary module…';
      try {
        const result = await ctx.request('PUT', `${endpoint}?path=${encodeURIComponent(path)}`, { content: source.value, expectedMtime: mtime, reload: !clientGump && !serverSource });
        mtime = result.mtime;
        const savedLabel = clientGump ? 'Saved; Vite will reload it in development'
          : serverSource ? 'Saved; restart the Node server to activate engine changes'
            : 'Saved and hot-reloaded';
        status.textContent = result.reloaded?.ok === false ? `Saved, activation failed: ${result.reloaded.error}` : `${savedLabel}${result.backup ? ` · backup ${result.backup}` : ''}.`;
        local.catalog = null;
        global.AdminCore?.toast?.(`Script ${path} saved.`, 'success');
      } catch (error) { status.textContent = error.message; global.AdminCore?.toast?.(error.message, 'error'); }
    };
  }

  function wireScripts(ctx) {
    ctx.root.querySelectorAll('[data-open-bound-script]').forEach((button) => button.onclick = async () => {
      const kind = button.dataset.openBoundScript;
      const preferred = kind === 'ai' ? (ctx.value.ai ?? ctx.value.behavior) : (ctx.value.script ?? ctx.value.handler ?? ctx.value.name);
      const catalog = await loadCatalog(ctx);
      const entry = matchingScript(scriptEntries(catalog, kind), preferred, ctx.value);
      if (entry?.path) openScriptEditor(ctx, entry.path); else showScriptPicker(ctx, kind, preferred);
    });
    ctx.root.querySelectorAll('[data-open-script-picker]').forEach((button) => button.onclick = () => {
      const kind = button.dataset.openScriptPicker;
      showScriptPicker(ctx, kind, kind === 'ai' ? ctx.value.ai : (ctx.value.script ?? ctx.value.handler ?? ctx.value.name));
    });
    loadCatalog(ctx).then((catalog) => {
      const kind = ctx.domain === 'spells' ? 'spell' : ctx.domain === 'mobiles' || ctx.value?.bodyId != null || ctx.value?.body != null ? 'ai' : 'item';
      const entries = scriptEntries(catalog, kind);
      const path = kind === 'ai' ? 'ai' : 'script';
      const input = ctx.root.querySelector(`[data-quick-path="${path}"]`);
      if (!input) return;
      const datalist = document.createElement('datalist');
      datalist.id = `studio-${kind}-catalog`;
      datalist.innerHTML = entries.map((entry) => `<option value="${esc(kind === 'spell' ? entry.reference ?? entry.path : entry.name)}">${esc(entry.name)} · ${esc(entry.path ?? 'runtime')}</option>`).join('');
      input.setAttribute('list', datalist.id); input.after(datalist);
      const selected = matchingScript(entries, input.value, ctx.value);
      const status = ctx.root.querySelector('[data-script-binding-status]');
      if (status) status.textContent = selected
        ? `${selected.live === false ? 'Offline' : 'Mapped'} · ${selected.path}${selected.hooks?.length ? ` · ${selected.hooks.join(', ')}` : ''}${selected.hasTick ? ' · ticking' : ''}`
        : input.value ? 'Unregistered binding' : 'No script bound';
    }).catch(() => {});
  }

  function wireProperties(ctx) {
    if (!ctx.canEdit) {
      ctx.root.querySelectorAll('[data-property] input, [data-remove-property], [data-add-property]').forEach(control=>{ control.disabled = true; });
      return;
    }
    const rows = [...ctx.root.querySelectorAll('[data-property]')];
    const rebuild = () => {
      const next = {};
      for (const row of rows) {
        if (!row.isConnected) continue;
        const key = row.querySelector('[data-property-key]').value.trim();
        if (!key) continue;
        const raw = row.querySelector('[data-property-value]').value;
        try { next[key] = JSON.parse(raw); } catch { next[key] = raw; }
      }
      ctx.value.properties = next;
    };
    rows.forEach((row) => {
      row.querySelector('[data-remove-property]').onclick = () => { ctx.beforeMutate(); row.remove(); rebuild(); ctx.mutated({ rerender: true }); };
      row.querySelectorAll('input').forEach((input) => input.onchange = () => { ctx.beforeMutate(); rebuild(); ctx.mutated({ rerender: true }); });
    });
    ctx.root.querySelector('[data-add-property]')?.addEventListener('click', () => { ctx.beforeMutate(); ctx.value.properties = { ...(ctx.value.properties ?? {}), [`property${Object.keys(ctx.value.properties ?? {}).length + 1}`]: '' }; ctx.mutated({ rerender: true }); });
  }

  function defaultControl(type, value) {
    const base = { type, x: 20, y: 20, width: 100, height: 24 };
    if (type === 'panel') return { ...base, x: 0, y: 0, width: num(value.width, 320), height: num(value.height, 240), artId: 5054 };
    if (type === 'label') return { ...base, width: 140, height: 20, hue: 1149, text: 'New label' };
    if (type === 'button') return { ...base, width: 30, normalId: 4005, pressedId: 4007, buttonId: 1 };
    if (type === 'textentry') return { ...base, width: 180, hue: 1152, entryId: 1, text: '' };
    if (type === 'image') return { ...base, width: 40, height: 40, artId: 0 };
    if (type === 'tilepic') return { ...base, width: 44, height: 44, artId: 0 };
    if (type === 'checkbox') return { ...base, width: 20, height: 20, uncheckedId: 210, checkedId: 211, switchId: 1 };
    if (type === 'radio') return { ...base, width: 20, height: 20, uncheckedId: 208, checkedId: 209, switchId: 1 };
    if (type === 'html') return { ...base, width: 180, height: 70, text: 'HTML text', background: false, scrollbar: false };
    if (type === 'alpha') return { ...base, width: 180, height: 70 };
    if (type === 'page') return { ...base, width: 80, height: 20, page: 1 };
    return base;
  }

  function wireGump(ctx) {
    const controls = ctx.value.controls ?? [];
    const rerender = () => ctx.mutated({ rerender: true });
    ctx.root.querySelectorAll('[data-select-control],[data-gump-control]').forEach((node) => node.addEventListener('click', (event) => {
      if (event.target.closest('[data-resize-handle]')) return;
      local.selectedControl = Number(node.dataset.selectControl ?? node.dataset.gumpControl);
      ctx.rerender();
    }));
    ctx.root.querySelectorAll('[data-add-control]').forEach((button) => button.onclick = () => {
      ctx.beforeMutate();
      ctx.value.controls ??= controls;
      controls.push(defaultControl(button.dataset.addControl, ctx.value));
      local.selectedControl = controls.length - 1;
      rerender();
    });
    ctx.root.querySelector('[data-create-gump-override]')?.addEventListener('click', () => {
      ctx.beforeMutate();
      ctx.value.controls ??= controls;
      controls.push(
        defaultControl('panel', ctx.value),
        { ...defaultControl('label', ctx.value), x: 18, y: 14, text: ctx.value.name ?? 'New visual layout' },
      );
      local.selectedControl = 1;
      rerender();
    });
    ctx.root.querySelectorAll('[data-control-field]').forEach((input) => {
      input.disabled = !ctx.canEdit;
      input.onchange = () => {
        const control = controls[local.selectedControl]; if (!control) return;
        ctx.beforeMutate();
        const value = input.dataset.quickType === 'boolean' ? input.checked : input.type === 'number' ? num(input.value) : input.value;
        if (value === '' && !['text', 'type'].includes(input.dataset.controlField)) delete control[input.dataset.controlField];
        else control[input.dataset.controlField] = value;
        rerender();
      };
    });
    ctx.root.querySelector('[data-delete-control]')?.addEventListener('click', () => { ctx.beforeMutate(); controls.splice(local.selectedControl, 1); local.selectedControl = clamp(local.selectedControl, 0, controls.length - 1); rerender(); });
    ctx.root.querySelector('[data-duplicate-control]')?.addEventListener('click', () => { const control = controls[local.selectedControl]; if (!control) return; ctx.beforeMutate(); controls.splice(local.selectedControl + 1, 0, { ...structuredClone(control), x: num(control.x) + 10, y: num(control.y) + 10 }); local.selectedControl++; rerender(); });
    ctx.root.querySelector('[data-control-front]')?.addEventListener('click', () => { if (local.selectedControl >= controls.length - 1) return; ctx.beforeMutate(); const [control] = controls.splice(local.selectedControl, 1); controls.splice(++local.selectedControl, 0, control); rerender(); });
    ctx.root.querySelector('[data-control-back]')?.addEventListener('click', () => { if (local.selectedControl <= 0) return; ctx.beforeMutate(); const [control] = controls.splice(local.selectedControl, 1); controls.splice(--local.selectedControl, 0, control); rerender(); });

    ctx.root.querySelectorAll('[data-gump-control]').forEach((node) => node.addEventListener('pointerdown', (event) => {
      if (!ctx.canEdit) return;
      event.preventDefault(); event.stopPropagation();
      const index = Number(node.dataset.gumpControl), control = controls[index];
      if (!control) return;
      local.selectedControl = index; ctx.beforeMutate(); node.setPointerCapture(event.pointerId);
      const resize = !!event.target.closest('[data-resize-handle]');
      const startX = event.clientX, startY = event.clientY, x0 = num(control.x), y0 = num(control.y), w0 = num(control.width, node.offsetWidth), h0 = num(control.height, node.offsetHeight);
      const grid = Math.max(1, num(ctx.root.querySelector('[data-gump-grid]')?.value, 5));
      const snap = (v) => Math.round(v / grid) * grid;
      let moved = false;
      node.onpointermove = (move) => {
        if (!moved && Math.abs(move.clientX - startX) + Math.abs(move.clientY - startY) < 3) return;
        moved = true;
        if (resize) { control.width = Math.max(6, snap(w0 + move.clientX - startX)); control.height = Math.max(6, snap(h0 + move.clientY - startY)); node.style.width = `${control.width}px`; node.style.height = `${control.height}px`; }
        else { control.x = snap(x0 + move.clientX - startX); control.y = snap(y0 + move.clientY - startY); node.style.left = `${control.x}px`; node.style.top = `${control.y}px`; }
      };
      node.onpointerup = () => { node.onpointermove = null; node.onpointerup = null; if (moved) rerender(); else ctx.rerender(); };
      node.onpointercancel = () => ctx.rerender();
    }));
    ctx.root.querySelector('[data-browse-client-gumps]')?.addEventListener('click', () => showClientGumpPicker(ctx));
    ctx.root.querySelector('[data-open-server-gump-source]')?.addEventListener('click', () => {
      const source = String(ctx.value.source ?? '');
      if (source.startsWith('@server/')) openScriptEditor(ctx, source.slice('@server/'.length), { serverSource: true });
      else openScriptEditor(ctx, source);
    });
  }

  function wireClientGump(ctx) {
    global.StudioGumps.wire(ctx, {
      openSource: () => openScriptEditor(ctx, ctx.value.source, { clientGump: true }),
      pick: (kind, onSelect) => showAssetPicker(ctx, { dataset: { visualPicker: kind } }, onSelect),
    });
  }

  function wireGameSystem(ctx) {
    const stages = ctx.value.stages ?? [];
    const items = ctx.value.reward?.items ?? [];
    const mutate = (fn) => {
      if (!ctx.canEdit) return;
      ctx.beforeMutate(); fn(); ctx.mutated({ rerender: true });
    };
    ctx.root.querySelectorAll('[data-stage-up]').forEach((button) => button.onclick = () => mutate(() => {
      const index = Number(button.dataset.stageUp);
      if (index > 0) [stages[index - 1], stages[index]] = [stages[index], stages[index - 1]];
    }));
    ctx.root.querySelectorAll('[data-stage-down]').forEach((button) => button.onclick = () => mutate(() => {
      const index = Number(button.dataset.stageDown);
      if (index >= 0 && index < stages.length - 1) [stages[index], stages[index + 1]] = [stages[index + 1], stages[index]];
    }));
    ctx.root.querySelectorAll('[data-stage-duplicate]').forEach((button) => button.onclick = () => mutate(() => {
      if (stages.length >= 12) return;
      const index = Number(button.dataset.stageDuplicate), source = stages[index];
      if (!source) return;
      const copy = structuredClone(typeof source === 'string' ? { name: source } : source);
      copy.id = `${String(copy.id ?? 'stage').slice(0, 48)}-copy-${Date.now().toString(36)}`;
      copy.name = `${copy.name ?? 'Stage'} copy`;
      stages.splice(index + 1, 0, copy);
    }));
    ctx.root.querySelectorAll('[data-stage-delete]').forEach((button) => button.onclick = () => mutate(() => {
      if (stages.length > 3) stages.splice(Number(button.dataset.stageDelete), 1);
    }));
    ctx.root.querySelector('[data-stage-add]')?.addEventListener('click', () => mutate(() => {
      if (stages.length >= 12) return;
      const index = stages.length;
      ctx.value.stages ??= stages;
      stages.push({ id: `stage-${Date.now().toString(36)}`, name: `Stage ${index + 1}`,
        description: 'Describe the authoritative player objective.', goal: 10,
        event: 'activity:action', skill: ctx.value.skill ?? 'Tactics', actions: ['attempt'],
        allowManual: true, targetKinds: [], sourceKinds: [], regions: [], maps: [],
        uniqueTargets: 0, contributionCap: 100, nextStageByAction: {} });
    }));
    ctx.root.querySelectorAll('[data-reward-delete]').forEach((button) => button.onclick = () => mutate(() => {
      items.splice(Number(button.dataset.rewardDelete), 1);
    }));
    ctx.root.querySelector('[data-reward-add]')?.addEventListener('click', () => mutate(() => {
      if (items.length >= 16) return;
      (ctx.value.reward ??= {}).items ??= items;
      items.push({ id: `${ctx.value.id ?? 'system'}-reward-${Date.now().toString(36)}`,
        name: 'Activity reward', artId: 5360, hue: 0, amount: 1,
        chancePermille: 1000, accountBound: true });
    }));
    ctx.root.querySelectorAll('[data-stage-up],[data-stage-down],[data-stage-duplicate],[data-stage-delete],'
      + '[data-stage-add],[data-reward-delete],[data-reward-add]').forEach((button) => {
      if (!ctx.canEdit) button.disabled = true;
    });
  }

  async function wireWorld(ctx) {
    const host = ctx.root.querySelector('[data-special-editor="world-spawner"]');
    if (!host) return;
    const kinds = ctx.value.kinds ?? [];
    const definitions = await loadMobileDefinitions(ctx).catch(() => []);
    if (!host.isConnected) return;
    const lookup = spawnerLookup(definitions);
    ctx.root.querySelectorAll('[data-spawn-kind]').forEach((row) => {
      const definition = lookup(row.dataset.spawnName);
      const image = row.querySelector('img'), detail = row.querySelector('[data-spawn-detail]');
      if ((definition?.bodyId ?? definition?.body) != null) {
        const body = num(definition.bodyId ?? definition.body);
        image.hidden = false;
        image.onerror = () => { image.hidden = true; };
        image.src = `/api/studio/body-art/${body}`;
        detail.textContent = `${definition.name ?? definition.definitionId} · body ${body} · hue ${num(definition.hue)}`;
        if (ctx.canEditCode) {
          const jump = document.createElement('a');
          jump.href = '/npc-studio?' + new URLSearchParams({
            kind: definition.source === 'npc' ? 'npcs' : 'monsters', id: definition.definitionId ?? definition.kind,
          });
          jump.target = '_blank';
          jump.rel = 'noopener';
          jump.textContent = 'Edit definition ↗';
          detail.append(' · ', jump);
        }
      } else detail.textContent = 'No matching mobile preview';
    });
    const addButton = ctx.root.querySelector('[data-spawn-kind-add]');
    if (addButton) {
      addButton.disabled = !ctx.canEdit;
      addButton.addEventListener('click', () => { if (ctx.canEdit) showSpawnerMobilePicker(ctx); });
    }
    if (!ctx.canEdit) {
      host.querySelectorAll('[data-spawn-kind-delete],[data-spawn-name-input],[data-spawn-max]').forEach(control=>{ control.disabled = true; });
      return;
    }
    ctx.root.querySelectorAll('[data-spawn-kind-delete]').forEach((button) => button.onclick = () => {
      if (!ctx.canEdit) return;
      ctx.beforeMutate(); kinds.splice(Number(button.dataset.spawnKindDelete), 1); ctx.mutated({ rerender: true });
    });
    ctx.root.querySelectorAll('[data-spawn-name-input],[data-spawn-max]').forEach((input) => {
      input.disabled = !ctx.canEdit;
      input.onchange = () => {
        const index = Number(input.dataset.spawnNameInput ?? input.dataset.spawnMax), row = kinds[index];
        if (!row) return;
        ctx.beforeMutate();
        if (input.dataset.spawnNameInput != null) row.name = input.value.trim();
        else row.max = Math.max(1, num(input.value, 1));
        ctx.mutated({ rerender: true });
      };
    });
  }

  function wire(ctx) {
    wireQuickFields(ctx);
    wireAssetPickers(ctx);
    if (ctx.domain === 'spells') {
      if (ctx.root.querySelector('[data-special-editor="reagent"]')) return wireReagent(ctx);
      wireCast(ctx);
    }
    if (ctx.domain === 'mobiles' || ctx.domain === 'create') wireMotion(ctx);
    if (ctx.domain === 'items') wireItemAppearance(ctx);
    if (ctx.domain === 'gumps') {
      if (!ctx.root.querySelector('[data-special-editor]')) return;
      if (ctx.value?.scope === 'client') wireClientGump(ctx);
      else {
        wireGump(ctx);
        if (!ctx.canEdit) {
          ctx.root.querySelectorAll('[data-special-editor="gump"] button:not([data-open-server-gump-source],[data-browse-client-gumps])')
            .forEach(button => { button.disabled = true; });
        }
      }
    }
    if (ctx.domain === 'world') wireWorld(ctx);
    if (ctx.domain === 'game-systems') wireGameSystem(ctx);
    if (ctx.domain === 'items' || (ctx.domain === 'create' && ctx.value?.bodyId == null && ctx.value?.body == null)) wireProperties(ctx);
    if (ctx.domain === 'items' || ctx.domain === 'mobiles' || ctx.domain === 'spells' || ctx.domain === 'create') wireScripts(ctx);
  }

  function newRecord(domain, sourceFile = '') {
    if (domain === 'spells') return sourceFile === 'config/reagents.json'
      ? {name:'New reagent',itemId:0}
      : {name:'New spell',school:'magery',circle:1,skillId:26,minSkill:0,maxSkill:40,mana:4,
        delayMs:1000,soundId:0,requiresTarget:false,reagents:[],script:''};
    if (domain === 'gumps' && sourceFile === '@client/client-gumps.json') return { definitionId: `client:new-gump-${Date.now().toString(36)}`, scope: 'client', name: 'New client gump', className: '', type: '', source: '', abstract: false, frame: { enabled: false, x: 0, y: 0, width: 320, height: 240, opacity: 1 }, behavior: { enabled: false, canMove: true, canClose: true, canCloseWithEsc: true, canCloseWithRMB: true }, controlOverrides: [] };
    if (domain === 'gumps') return { definitionId: `new-gump-${Date.now().toString(36)}`, name: 'New gump', width: 320, height: 240, x: 100, y: 100, controls: [{ type: 'panel', x: 0, y: 0, width: 320, height: 240, artId: 5054 }] };
    if (domain === 'items') return { definitionId: `new-item-${Date.now().toString(36)}`, artId: 0, name: 'New item', hue: 0, weight: 1, movable: true, script: null };
    if (domain === 'mobiles') return { definitionId: `new-mobile-${Date.now().toString(36)}`, name: 'New mobile', bodyId: 400, hue: 0, hp: 50, str: 50, dex: 50, int: 50, dmgMin: 1, dmgMax: 4, ai: 'wander', script: 'wander' };
    if (domain === 'game-systems') return { id: `new-system-${Date.now().toString(36)}`, version: 1, name: 'New game system', category: 'world', archetype: 'campaign', summary: 'Describe the complete player-facing loop.', difficulty: 3, skill: 'Tactics', durationMinutes: 60, cooldownSeconds: 2, staminaCost: 1, clientMode: 'hybrid', enhancedView: 'campaign', enabled: true, party: { min: 1, max: 8, teams: 1 }, entry: { gold: 0, tokens: 0 }, availability: { maps: [], regions: [], daysOfWeek: [], startHourUtc: 0, endHourUtc: 24, minAccountAgeDays: 0, requiredCompletions: {} }, antiExploit: { completionCooldownMinutes: 15, dailyCompletionLimit: 10, maxActionsPerMinute: 30, maxEventContribution: 100, minParticipationPercent: 10, requireUniqueEventTarget: false, accountWide: true }, reward: { gold: 300, tokens: 15, title: '', reputation: 6, unlocks: [], items: [{ id: 'activity-sigil', name: 'Activity Sigil', artId: 5360, hue: 0, amount: 1, chancePermille: 200, accountBound: true }] }, stages: [{ id: 'discover', name: 'Discover the objective', description: 'Find and validate the objective.', goal: 10, event: 'activity:action', skill: 'Tactics', actions: ['investigate'], allowManual: true, targetKinds: [], sourceKinds: [], regions: [], maps: [], uniqueTargets: 0, contributionCap: 100, nextStageByAction: {} }, { id: 'challenge', name: 'Complete the central challenge', description: 'Complete the authoritative gameplay objective.', goal: 20, event: 'activity:action', skill: 'Tactics', actions: ['engage'], allowManual: true, targetKinds: [], sourceKinds: [], regions: [], maps: [], uniqueTargets: 0, contributionCap: 100, nextStageByAction: {} }, { id: 'resolve', name: 'Resolve and claim the outcome', description: 'Resolve the activity and claim rewards.', goal: 10, event: 'activity:action', skill: 'Tactics', actions: ['resolve'], allowManual: true, targetKinds: [], sourceKinds: [], regions: [], maps: [], uniqueTargets: 0, contributionCap: 100, nextStageByAction: {} }] };
    if (sourceFile==='world/decorations.json') return {type:'Static',itemId:99,x:1517,y:1670,z:20,map:1,hue:0};
    if (sourceFile==='world/signs.json') return {type:'Sign',itemId:3032,x:1495,y:1635,z:0,map:1,hue:0,name:'New sign'};
    if (sourceFile==='world/teleporters.json') return {x:1495,y:1635,z:0,map:1,destX:1495,destY:1636,destZ:0,destMap:1,back:false};
    if (sourceFile==='world/regional-npcs.json') return {id:'citizen-'+Date.now().toString(36),name:'New citizen',body:400,hue:33770,title:'the citizen',region:'britain',vendorKind:'wanderer'};
    if (sourceFile==='world/decoratives.json') return {id:0,tagId:'new-decoration',name:'New decoration'};
    if (sourceFile==='world/addons.json') return {noDeed:true,servuoClasses:[],components:[]};
    if (sourceFile==='world/spawns/champions.json') return {name:'new-champion',map:1,cx:1496,cy:1625,cz:0,radius:6,tiers:[],bossKind:'dragon'};
    if (sourceFile==='world/peerless-arenas.json') return {name:'new-arena',requiredKeys:[],bossKind:'dragon',spawnAt:{x:1495,y:1635,z:0,map:1},teleportTo:{x:1496,y:1635,z:0,map:1},cooldownMs:3600000};
    if (domain === 'world') return { name: `new-spawner-${Date.now().toString(36)}`, map: 0, x1: 0, y1: 0, x2: 0, y2: 0, maxCount: 1, minDelayMs: 60_000, maxDelayMs: 180_000, proximityRange: -1, team: 0, isRunning: true, kinds: [] };
    return { name: 'New record' };
  }

  global.ContentStudioWorkbench = Object.freeze({ render, wire, newRecord, openScriptEditor });
})(window);
