// Both illustrated and unmodified UO clients receive the same standard controls.
export function fieldSheet(gumps, state, id, title, subtitle) {
  const who = state.mobile;
  const texts = [];
  const handlers = new Map();
  const layout = ['{ page 0 }{ resizepic 0 0 5054 570 438 }{ checkertrans 10 10 550 418 }'];
  const text = (x, y, value, hue = 1153, width = 546 - x) => {
    layout.push(`{ croppedtext ${x} ${y} ${width} 22 ${hue} ${texts.length} }`);
    texts.push(String(value).slice(0, 144));
  };
  const button = (n, x, y, label, action, width = 242) => {
    layout.push(`{ button ${x} ${y} 4005 4007 1 0 ${n} }`);
    text(x + 33, y, label, 53, width - 33);
    handlers.set(n, action);
  };
  text(24, 19, title, 53, 465);
  text(24, 46, subtitle, 70);
  layout.push('{ button 512 20 4017 4019 1 0 0 }');
  let active = true;
  return {
    text,
    button,
    entry(y, limit) {
      layout.push(
        `{ resizepic 24 ${y} 3000 514 30 }{ textentrylimited 30 ${y + 4} 501 22 1153 1 ${texts.length} ${limit} }`,
      );
      texts.push('');
    },
    show(definitionId) {
      // UO echoes both serial and gump ID. Keep the ID for skins and overrides,
      // but retire old page replies before reusing a button for another row.
      if (state.activeGumps?.has(id)) gumps.close(state, id);
      const serial = (state._fieldSheetSerial =
        0x30000000 | (((state._fieldSheetSerial ?? 0) + 1) & 0x0fffffff));
      gumps.send(
        state,
        { definitionId, serial, gumpId: id, x: 62, y: 78, texts, layout: layout.join('') },
        ({ buttonId, textEntries }) => {
          if (!active || state._closed || !who || state.mobile !== who || who.client !== state) return;
          active = false;
          const fn = handlers.get(buttonId);
          if (fn) fn(textEntries?.find?.((e) => e.entryId === 1)?.text ?? '');
        },
      );
    },
  };
}
