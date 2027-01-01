// All navigation and replies use the standard UO gump path, including
// on WebSocket. The script only receives labels and a one-use ticket.
export const adventureEnabled = (state, feature) => state.ctx?.nodeUOSettings?.value?.features?.[feature] !== false;

export function adventureWindow(state, feature, system, page, render) {
  const actor = state.mobile;
  if (!actor || !page || state._closed || !adventureEnabled(state, feature)) return;
  const layout = ['{ page 0 }', '{ resizepic 0 0 5054 592 472 }', '{ checkertrans 10 10 572 452 }'];
  const texts = [];
  // An old double-click must not select the same slot on the next page.
  // Up to 8 actions + 4 tabs. Keep the high bit clear on older clients.
  const first = 1 + (page.ticket % 0x8000000) * 16;
  function text(x, y, value, hue = 1153, width = 568 - x) {
    layout.push(`{ croppedtext ${x} ${y} ${width} 22 ${hue} ${texts.length} }`);
    texts.push(String(value));
  }
  function button(x, y, label, id, width, hue) {
    layout.push(`{ button ${x} ${y} 4005 4007 1 0 ${id} }`);
    text(x + 33, y, label, hue, width - 33);
  }
  layout.push('{ tilepichue 23 19 4081 ' + (page.hue ?? 0x489) + ' }', '{ button 535 19 4017 4019 1 0 0 }');
  text(64, 18, page.title, 53, 465);
  text(24, 51, page.subtitle, 70);
  page.lines.forEach((value, i) => text(24, 83 + i * 22, value));
  const key = page.actions.some(action => action.detail);
  page.actions.forEach(({ label, detail }, i) => {
    const x = 24 + 276 * (i % 2);
    const y = (key ? 192 : 275) + (key ? 55 : 34) * Math.floor(i / 2);
    button(x, y, label, first + i, 268, 1153);
    if (detail) text(x + 33, y + 26, detail, 70, 235);
  });
  page.tabs.forEach((label, i) => button(24 + i * 138, 423, label, first + page.actions.length + i, 136, 53));
  let active = true;
  const reply = result => {
    if (!active || state.mobile !== actor || actor.client !== state || state._closed) return;
    if (!result.buttonId || !adventureEnabled(state, feature)) return;
    const index = result.buttonId - first;
    if (!Number.isInteger(index) || index < 0 || index >= page.actions.length + page.tabs.length) return;
    active = false;
    render(system.reply(actor, page.ticket, index));
  };
  return { layout: layout.join(' '), texts, reply };
}
