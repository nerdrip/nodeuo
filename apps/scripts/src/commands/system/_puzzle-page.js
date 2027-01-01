import { glyphs } from '../../_puzzle-engine.js';

export const rowName = i => 'ABC'[i % 3] + (1 + Math.floor(i / 3));

function lines(value, width = 52) {
  const result = [];
  let row = '';
  for (const word of value.trim().split(/\s+/)) {
    if (row && row.length + word.length + 1 > width) {
      result.push(row);
      row = '';
    }
    const letters = Array.from(word);
    while (letters.length > width) result.push(letters.splice(0, width).join(''));
    row += (row ? ' ' : '') + letters.join('');
  }
  if (row) result.push(row);
  return result;
}

// Native layouts and ordinary button replies work with or without RichGumps.
// No HTML, tile values, text fields or user-supplied commands in the layout.
export function puzzlePage(api, state, check, section, title, caption) {
  const texts = [], controls = new Map();
  const start = state._puzzleButton = ((state._puzzleButton ?? 0) % 10000000) + 32;
  const layout = ['{ page 0 }', '{ resizepic 0 0 5054 600 496 }', '{ checkertrans 10 10 580 476 }'];
  function text(x, y, value, hue = 1153, width = 574 - x) {
    const index = texts.push(String(value)) - 1;
    layout.push(`{ croppedtext ${x} ${y} ${width} 22 ${hue} ${index} }`);
  }
  function button(x, y, label, callback, width = 136, hue) {
    const id = start + controls.size;
    controls.set(id, callback);
    layout.push(`{ button ${x} ${y} 4005 4007 1 0 ${id} }`);
    text(x + 34, y, label, hue, width - 34);
  }
  const nav = (i, label, fn) => button(28 + i * 139, 448, label, fn);
  function paragraph(value, y = 139, limit = 6) {
    // At most 180 characters. The card also shows the full clue in case a
    // local author used many long words and it did not fit above the grid.
    const rows = lines(value);
    rows.slice(0, limit).forEach((row,i) => text(28,y + 20*i,row));
    return rows.length <= limit;
  }
  function send() {
    api.gumps.send(state, {
      definitionId: 'server:puzzles:trail', gumpId: 0x50555a4c, layout: layout.join(' '), texts,
    }, reply => {
      const action = controls.get(reply?.buttonId);
      if (action && check()) action();
    });
  }
  text(28,26,'PUZZLE TRAILS   /   ' + section,53,488);
  text(28,59,title);
  text(28,96,caption,70);
  layout.push('{ button 543 24 4017 4019 1 0 0 }');
  return { text, button, paragraph, nav, send };
}

export function drawBoard(p, stage, run, choose, feedback) {
  const order = stage.kind === 'order', lights = stage.kind === 'lights';
  const fits = p.paragraph(stage.clue, 139, 4);
  p.text(28,220,lights ? 'Your lamps' : order ? 'Your signs' : 'Your tiles',53);
  p.text(356,220,order ? 'Played   ' + run.board.length + ' / ' + stage.target.length : 'Target',53);
  const label = v => lights ? (v ? 'Lit' : 'Dark') : order ? glyphs[v] : String(v || '-');
  const hue = v => lights && v ? 53 : 1153;
  for (let i=0; i<9; i++) {
    const x = i % 3, y = 253 + 49 * Math.floor(i / 3);
    const v = order ? i : run.board[i];
    p.button(28 + x*104, y, label(v), () => choose(i), 98, hue(v));
    const target = order ? run.board[i] : stage.target[i];
    if (target != null) p.text(356 + x*72, y, label(target), hue(target), 68);
    else if (i < stage.target.length) p.text(356 + x*72, y, '-', 70, 68);
  }
  p.text(28,400,feedback || (!fits ? 'See Help for the full clue.' :
    'Moves   ' + run.moves + '     /     Hints   ' + run.hints + '     /     Resets   ' + run.resets),70);
}
