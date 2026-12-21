// Shared by the sprite/animation workbench and the Content Studio picker.
// Only launch the full WebGL bundle on demand, in the same admin session.
(() => {
  const families = new Map([
    ['static', 'art'],
    ['item', 'art'],
    ['animation', 'body'],
    ['body', 'body'],
    ['multi', 'multi'],
  ]);
  let enabled = false,
    readOnly = false,
    models,
    revision = 0;
  const accepts = (kind) => enabled && families.has(kind);
  const valid = (id) => /^\d{1,5}$/.test(id) && Number(id) <= 65535;
  const hex = (id) => '0x' + Number(id).toString(16).padStart(4, '0').toUpperCase();

  async function refresh() {
    const request = ++revision;
    try {
      const result = await fetch('/api/studio/client-models?summary=1', { cache: 'no-store' });
      if (!result.ok) throw Error();
      const data = await result.json();
      if (request !== revision) return;
      const summary = new Map();
      for (const { kind, id, variant, starter } of data.entries) {
        const key = kind + '/' + id;
        const row = summary.get(key) ?? { base: false, variants: 0 };
        if (starter) row.starter = true;
        else if (variant) row.variants++;
        else row.base = true;
        summary.set(key, row);
      }
      models = summary;
      readOnly = data.readOnly;
    } catch {
      if (request !== revision) return;
      models = null; // Never report an unreadable catalogue as all defaults.
    }
    for (const badge of document.querySelectorAll('[data-model-key]')) mark(badge);
  }
  function init(session) {
    enabled = session?.scopes?.administer === true;
    if (enabled) void refresh();
  }
  function mark(badge) {
    const row = models?.get(badge.dataset.modelKey);
    const variants = row?.variants ?? 0;
    const message = !models
      ? models === null
        ? 'Status unavailable'
        : 'Checking models…'
      : (row?.base ? 'Published override' : row?.starter ? 'Animated starter rig' : 'Automatic model') +
        (variants ? ' · ' + variants + (variants === 1 ? ' variant' : ' variants') : '');
    badge.title = message;
    badge.classList.toggle('assigned', !!row);
    if (badge.classList.contains('model-status')) {
      badge.textContent = (readOnly ? 'GM Land · Read only · ' : '') + message;
    } else {
      badge.hidden = !row;
      badge.textContent = '3D';
      badge.setAttribute('aria-label', message);
    }
  }
  function badgeFor(kind, id, full = false) {
    const badge = document.createElement('span');
    badge.className = full ? 'model-status' : 'model-badge';
    badge.dataset.modelKey = families.get(kind) + '/' + Number(id);
    mark(badge);
    return badge;
  }
  function badges(root, kind) {
    if (!accepts(kind)) return;
    for (const button of root.querySelectorAll('[data-asset-id], [data-id]')) {
      const id = button.dataset.assetId ?? button.dataset.id;
      if (valid(id) && !button.querySelector('[data-model-key]')) button.append(badgeFor(kind, id));
    }
  }

  function switcher(active, onChange, picker = false) {
    const group = document.createElement('div');
    group.className = 'model-switch';
    group.setAttribute('role', 'group');
    group.setAttribute('aria-label', picker ? 'Graphic picker mode' : 'Graphic view');
    const choices = picker ? ['2D · Select', '3D · Models'] : ['2D artwork', '3D model'];
    const paths = [
      'M3 4H21V20H3ZM3 17L9 11L13 15L16 12L21 17M15 8H16V9H15Z',
      'M12 2L21 7V17L12 22L3 17V7ZM3 7L12 12L21 7M12 12V22',
    ];
    const buttons = choices.map((name, index) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.innerHTML = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor"
        stroke-width="1.6" stroke-linejoin="round" aria-hidden="true"><path d="${paths[index]}"/></svg>${name}`;
      button.dataset.dimension = index ? '3d' : '2d';
      button.setAttribute('aria-pressed', String(index === active));
      button.onclick = () => {
        if (active === index || onChange(index) !== true) return;
        active = index;
        buttons.forEach((item, i) => item.setAttribute('aria-pressed', String(i === active)));
      };
      button.onkeydown = (event) => {
        if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
        event.preventDefault();
        buttons[1 - index].focus();
      };
      group.append(button);
      return button;
    });
    return group;
  }

  const assetKinds = { art: 'static', body: 'animation', multi: 'multi' };
  let prefer3D = new URLSearchParams(location.search).get('view') === '3d';

  // Field pickers belong to an unrelated draft. Keep the picker in
  // place and open exactly the same asset view as the library uses.
  function open(kind, id) {
    if (!accepts(kind) || !valid(id)) return;
    const params = new URLSearchParams({ kind: assetKinds[families.get(kind)], id, view: '3d' });
    window.open('/assets-workbench?' + params, '_blank', 'noopener');
  }
  function leave() {
    const frame = document.querySelector('iframe.model-inline');
    if (!frame) return true;
    if (!frame.dispatchEvent(new Event('model-exit', { cancelable: true }))) return false;
    frame.parentElement.classList.remove('show-model');
    frame.remove();
    return true;
  }
  function detail(container, kind, entry) {
    if (!accepts(kind) || !valid(entry.id)) return;
    const bar = document.createElement('div');
    bar.className = 'model-toolbar';
    const code = document.createElement('code');
    code.textContent = hex(entry.id);
    function show() {
      const frame = document.createElement('iframe');
      frame.className = 'model-inline';
      const params = new URLSearchParams({ kind: families.get(kind), id: entry.id, embedded: '1' });
      frame.src = '/model-studio?' + params;
      frame.title = '3D Studio for ' + hex(entry.id);
      frame.addEventListener('model-close', () => {
        const back = bar.querySelector('[data-dimension="2d"]');
        back.click();
        if (!frame.isConnected) back.focus();
      });
      frame.addEventListener('model-published', refresh);
      container.classList.add('show-model');
      bar.after(frame);
      container.scrollTop = 0;
    }
    const switchView = (index) => {
      if (index) show();
      else if (!leave()) return false;
      prefer3D = Boolean(index);
      container.dispatchEvent(new Event('model-view-changed'));
      return true;
    };
    const title = document.createElement('strong');
    title.textContent = entry.value?.name || '';
    bar.append(switcher(Number(prefer3D), switchView), code, title, badgeFor(kind, entry.id, true));
    container.querySelector('.detail-head')?.after(bar);
    if (prefer3D) show();
  }
  function picker(root, kind) {
    if (!accepts(kind)) return;
    const toolbar = document.createElement('div');
    toolbar.className = 'model-toolbar';
    const info = document.createElement('span');
    info.textContent = 'Choose a graphic for this record.';
    info.setAttribute('role', 'status');
    toolbar.append(
      switcher(
        0,
        (index) => {
          root.classList.toggle('model-picker', !!index);
          info.textContent = index
            ? 'Open the selected model in a new tab. Your record stays unchanged.'
            : 'Choose a graphic for this record.';
          return true;
        },
        true,
      ),
      info,
    );
    root.querySelector('.asset-picker-head').after(toolbar);
  }
  function quickAction(picker) {
    const kind = picker.dataset.visualPicker;
    const field = picker.closest('.visual-field');
    const input = field?.querySelector('input');
    if (!accepts(kind) || !valid(input?.value) || field.querySelector('.model-quick')) return;
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'model-quick';
    button.title = 'Open 3D model for ' + hex(input.value) + ' in a new tab';
    button.setAttribute('aria-label', button.title);
    button.textContent = '3D';
    button.onclick = () => open(kind, input.value);
    field.append(button);
  }
  window.ModelLibrary = { init, detail, badges, picker, quickAction, open, leave };
})();
