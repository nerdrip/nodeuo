// Classic 0xB0 controls. Each response belongs to one page on one session.
export function storyPage(api, state, heading, title, caption, valid) {
  const texts = [], controls = new Map();
  const base = state._nightPostButton = ((state._nightPostButton ?? 0) % 10_000_000) + 32;
  const layout = ['{ page 0 }', '{ resizepic 0 0 5054 600 512 }', '{ checkertrans 10 10 580 492 }',
    '{ button 539 23 4017 4019 1 0 0 }'];
  function text(x, y, value, hue = 1153, width = 574 - x) {
    const index = texts.push(value) - 1;
    layout.push(`{ croppedtext ${x} ${y} ${width} 22 ${hue} ${index} }`);
  }
  function paragraph(y, value, hue) {
    let s = '';
    for (const word of value.split(' ')) {
      if (s.length + 1 + word.length > 53) {
        text(28,y,s,hue);
        s = '';
        y += 21;
      }
      s += (s ? ' ' : '') + word;
    }
    if (s) text(28,y,s,hue);
  }
  function button(x,y,label,run,width = 542) {
    const id = base + controls.size;
    controls.set(id, run);
    layout.push(`{ button ${x} ${y} 4005 4007 1 0 ${id} }`);
    text(x + 34,y,label,1153,width - 34);
  }
  function nav(n,label,run) { button(28 + n * 138, 463, label, run, 136); }
  function send() {
    if (!api.gumps?.send) return state.sendSystemMessage?.(texts.join('\n'));
    api.gumps.send(state, {
      definitionId: 'server:quests:night-post', gumpId: 0x4e505354, layout: layout.join(' '), texts,
    }, response => {
      const callback = controls.get(response?.buttonId);
      if (callback && valid()) callback();
    });
  }
  text(28,24,'THE NIGHT POST   /   ' + heading,53,495);
  text(28,55,title);
  text(28,83,caption,70);
  return { text, button, paragraph, nav, send };
}
