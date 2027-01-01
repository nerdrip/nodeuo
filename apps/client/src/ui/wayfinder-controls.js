export function add(parent, tag, text = '', cls = '') {
  const node = document.createElement(tag);
  node.className = cls;
  node.textContent = text;
  parent.append(node);
  return node;
}
export function write(node, value) {
  if (node.textContent !== String(value)) node.textContent = String(value);
}
export const row = (parent, cls = '') => add(parent, 'div', '', 'wf-row ' + cls);
export const note = (parent, text) => add(parent, 'p', text);
export const block = parent => add(parent, 'div', '', 'wf-block');
export const title = (parent, text) => add(parent, 'h3', text);
export const metric = (parent, label, value = '') => {
  const cell = add(parent, 'div', '', 'wf-cell');
  add(cell, 'small', label);
  return add(cell, 'strong', value);
};
export function button(parent, label, action, primary = false) {
  const b = add(parent, 'button', label, primary ? 'wf-primary' : '');
  b.type = 'button';
  b.onclick = action;
  return b;
}
export function confirm(parent, label, action) {
  const b = button(parent, label, () => {
    if (b.textContent === 'Confirm') action();
    else write(b, 'Confirm');
  });
  return b;
}
export function form(parent, submit) {
  const f = add(parent, 'form', '', 'wf-row');
  f.onsubmit = e => { e.preventDefault(); submit(); };
  return f;
}
export function send(parent, label, primary = true) {
  const b = button(parent, label, null, primary);
  b.type = 'submit';
  return b;
}
function control(parent, tag, label) {
  const l = add(parent, 'label');
  add(l, 'small', label);
  const c = add(l, tag);
  c.setAttribute('aria-label', label);
  return c;
}
export function input(parent, label, value = '') {
  const c = control(parent, 'input', label);
  c.type = 'text';
  c.maxLength = 40;
  c.value = value;
  c.autocomplete = 'off';
  return c;
}
export function number(parent, label, value, min = 0, max = 65535, step = 1) {
  const c = input(parent, label, value);
  c.type = 'number';
  c.min = min;
  c.max = max;
  c.step = step;
  c.required = true;
  c.parentNode.className = 'wf-num';
  return c;
}
export function select(parent, label, options, value) {
  const c = control(parent, 'select', label);
  for (const [k,v] of options) add(c, 'option', v).value = String(k);
  if (value != null) c.value = String(value);
  return c;
}
export const signed = n => n == null ? '—' : (n > 0 ? '+' : '') + n;
export const named = list => list.map(s => [s,s]);
export const place = p => p.x + ', ' + p.y;

export function library(view, root, source, shelf, noun) {
  const book = view.book;
  const list = book[shelf];
  const r = form(root, () => {
    const name = label.value.trim();
    if (!name) return view.say('Enter a name.');
    if (list.some(item => item.name === name)) return view.say('Use a new name or remove the old copy.');
    if (list.length >= 8) return view.say('Remove an earlier copy to make room.');
    book[source].name = name;
    list.unshift(structuredClone(book[source]));
    view.change('Saved ' + name + ' on this device.');
  });
  const label = input(r, noun + ' name', book[source].name);
  send(r, 'Save copy', false);
  if (!list.length) return;
  const saved = select(r, 'Saved ' + noun.toLowerCase() + 's', list.map((item,i) => [i,item.name]));
  confirm(r, 'Load', () => {
    book[source] = structuredClone(list[+saved.value]);
    view.change('Loaded ' + book[source].name + '.');
  });
  confirm(r, 'Remove copy', () => {
    list.splice(+saved.value, 1);
    view.change('Copy removed.');
  });
}
