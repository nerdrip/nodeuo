// Private callbacks, ordinary UO controls. A different button range on every
// page prevents a late double-click from selecting the next page's first row.
export function enabled(state, key) {
  return state.ctx?.nodeUOSettings?.value?.features?.['adventure.' + key] !== false;
}

export function venturePage(api, state, key, heading, title, caption) {
  const who = state.mobile;
  const texts = [];
  const controls = new Map();
  const layout = ['{ page 0 }', '{ resizepic 0 0 5054 600 496 }', '{ checkertrans 10 10 580 476 }'];
  const start = state._ventureButton = ((state._ventureButton ?? 0) % 10000000) + 32;
  function text(x, y, value, hue = 1153, width = 574 - x) {
    const index = texts.push(String(value)) - 1;
    layout.push(`{ croppedtext ${x} ${y} ${width} 24 ${hue} ${index} }`);
  }
  function button(x, y, value, callback, width = 265) {
    const id = start + controls.size;
    controls.set(id, callback);
    layout.push(`{ button ${x} ${y} 4005 4007 1 0 ${id} }`);
    text(x + 34, y, value, 1153, width - 34);
  }
  function action(i, label, fn) {
    button(28 + (i % 2) * 278, 302 + Math.floor(i / 2) * 35, label, fn);
  }
  function nav(i, label, fn) {
    button(28 + i * 139, 448, label, fn, 136);
  }
  function line(i, value, hue) {
    text(28, 149 + i * 24, value, hue);
  }
  function send() {
    // All operations are bound to one character and the very same gump.
    let consumed = false;
    const replyToPage = (reply) => {
      if (consumed || !who || state.mobile !== who || who.client !== state || state._closed) return;
      const fn = controls.get(reply?.buttonId);
      if (!fn) return;
      consumed = true;
      if (!enabled(state, key)) return state.sendSystemMessage('This adventure is currently disabled.');
      return fn(reply);
    };
    const spec = { layout: layout.join(' '), texts };
    if (key === 'prospect') {
      api.gumps.send(state, { definitionId: 'server:ventures:prospect', gumpId: 0x56a50101, ...spec }, replyToPage);
    } else if (key === 'orchard') {
      api.gumps.send(state, { definitionId: 'server:ventures:orchard', gumpId: 0x56a50102, ...spec }, replyToPage);
    } else if (key === 'convoy') {
      api.gumps.send(state, { definitionId: 'server:ventures:convoy', gumpId: 0x56a50103, ...spec }, replyToPage);
    } else if (key === 'masque') {
      api.gumps.send(state, { definitionId: 'server:ventures:masque', gumpId: 0x56a50104, ...spec }, replyToPage);
    } else if (key === 'lifeline') {
      api.gumps.send(state, { definitionId: 'server:ventures:lifeline', gumpId: 0x56a50105, ...spec }, replyToPage);
    } else if (key === 'fair') {
      api.gumps.send(state, { definitionId: 'server:ventures:fair', gumpId: 0x56a50106, ...spec }, replyToPage);
    } else if (key === 'orrery') {
      api.gumps.send(state, { definitionId: 'server:ventures:orrery', gumpId: 0x56a50107, ...spec }, replyToPage);
    } else if (key === 'deepways') {
      api.gumps.send(state, { definitionId: 'server:ventures:deepways', gumpId: 0x56a50108, ...spec }, replyToPage);
    } else if (key === 'vigil') {
      api.gumps.send(state, { definitionId: 'server:ventures:vigil', gumpId: 0x56a50109, ...spec }, replyToPage);
    } else if (key === 'below') {
      api.gumps.send(state, { definitionId: 'server:ventures:below', gumpId: 0x42454c4c, ...spec }, replyToPage);
    } else if (key === 'oaths') {
      api.gumps.send(state, { definitionId: 'server:ventures:oaths', gumpId: 0x4f415448, ...spec }, replyToPage);
    } else if (key === 'heirlooms') {
      api.gumps.send(state, { definitionId: 'server:ventures:heirlooms', gumpId: 0x48454952, ...spec }, replyToPage);
    } else {
      api.gumps.send(state, { definitionId: 'server:ventures:atlas', gumpId: 0x56454e54, ...spec }, replyToPage);
    }
  }
  text(28, 26, heading, 53, 488);
  text(28, 59, title, 1153, 532);
  text(28, 96, caption, 70);
  layout.push('{ button 543 24 4017 4019 1 0 0 }');
  return { text, button, line, action, nav, send };
}

export function dispatchFromPage(api, state, command) {
  if (!api.commands.dispatch(command, { state, sender: state.mobile, world: api.world })) {
    state.sendSystemMessage('That service is unavailable on this shard.');
  }
}

// Annals already persist with the character. Never equip a title in the
// player's place or create repeatable economic rewards for a puzzle.
export function awardTitle(api, state, title) {
  const who = state.mobile;
  const book = who._annals ??= {};
  const titles = book.honours ??= [];
  if (titles.includes(title)) return;
  titles.push(title);
  const rows = book.rows ??= [];
  rows.unshift({ text: 'Earned the title ' + title, at: Date.now() });
  rows.length = Math.min(20, rows.length);
  api.world.markEntityProperties?.(who, 'mobile');
  state.sendSystemMessage('New title: ' + title + '. Select it in the personal journal under Titles.');
}
