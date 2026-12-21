import { readFileSync } from 'node:fs';
import { Window } from 'happy-dom';
import { expect, it } from 'vitest';

it('ignores asset catalogue and detail responses from an earlier selection', async () => {
  const html = readFileSync(new URL('../src/admin/assets-workbench.html', import.meta.url), 'utf8');
  const window = new Window({ url: 'http://admin.local', settings: {
    enableJavaScriptEvaluation: true, suppressInsecureJavaScriptEnvironmentWarning: true,
  } });
  const template = window.document.createElement('template');
  template.innerHTML = html;
  const script = template.content.querySelector('script:not([src])').textContent.replace(/init\(\);\s*$/, '');
  for (const element of template.content.querySelectorAll('script, link')) element.remove();
  window.document.body.replaceChildren(template.content);
  let finishCatalogue;
  let finishDetail;
  let finishPatches;
  const requests = [];
  const response = (data) => ({ status: 200, ok: true, json: async () => data });
  window.fetch = async (url) => {
    requests.push(url);
    if (url.includes('/entries/multi')) return new Promise((resolve) => { finishCatalogue = resolve; });
    if (url.includes('/entry/multi/1')) return new Promise((resolve) => { finishDetail = resolve; });
    if (url.includes('/entry/multi/2')) return response({ id: '2', value: [], mtime: 7 });
    if (url.endsWith('/patches')) return new Promise((resolve) => { finishPatches = resolve; });
    return response({ entries: [], total: 0, filtered: 0, mtime: 0 });
  };
  window.eval(`${script}\nwindow.__workbenchTest = { state, selectKind, selectEntry, openExactId, previewHtml, renderPatches, loadEntries };`);
  const workbench = window.__workbenchTest;
  workbench.state.catalog = { modules: [{ kind: 'multi' }, { kind: 'animation' }, { kind: 'static' }] };
  try {
    const earlierCatalogue = workbench.selectKind('multi');
    await workbench.selectKind('animation');
    finishCatalogue(response({ entries: [{ id: '0' }], total: 1, filtered: 1 }));
    await earlierCatalogue;
    expect(workbench.state.kind).toBe('animation');
    expect(workbench.state.entries).toHaveLength(0);
    expect(requests.some((url) => url.includes('/entry/animation/0'))).toBe(false);

    workbench.state.kind = 'multi';
    const earlierDetail = workbench.selectEntry('1');
    await workbench.selectKind('static');
    finishDetail(response({ id: '1', value: [] }));
    await earlierDetail;
    expect(workbench.state.kind).toBe('static');
    expect(workbench.state.selected).toBeNull();

    // An exact graphic lookup can race the initial catalogue. Another
    // graphic's metadata can contain the same digits as the requested ID.
    const loading = workbench.selectKind('multi');
    const stale = finishCatalogue;
    window.document.getElementById('query').value = '0x02';
    const opening = workbench.openExactId();
    expect(requests.at(-1)).toContain('&q=2&');
    finishCatalogue(response({ entries: [{ id: '1' }, { id: '2' }], total: 2, filtered: 2 }));
    await opening;
    stale(response({ entries: [{ id: '1' }], total: 1, filtered: 1 }));
    await loading;
    expect(requests.at(-1)).toBe('/api/assets/editor/entry/multi/2');
    expect(workbench.state.entries.map((entry) => entry.id)).toEqual(['1', '2']);
    expect(workbench.state.selected.id).toBe('2');

    // Raw and visual edits share one draft. Filtering should not replace
    // either that draft or the version used when saving against it.
    const main = window.document.getElementById('main');
    main.querySelector('[data-multi-add]').click();
    expect(workbench.state.dirty).toBe(true);
    const raw = main.querySelector('#json');
    raw.value = '[{"id": 13, "x": 1}]';
    raw.dispatchEvent(new window.Event('input', { bubbles: true }));
    expect(main.querySelector('.visual-editor').inert).toBe(true);
    main.querySelector('#apply-blueprint').click();
    expect(main.querySelector('[data-multi-field="id"]').value).toBe('13');
    const filtering = workbench.loadEntries();
    finishCatalogue(response({ entries: [{ id: '3' }], total: 1, filtered: 1, mtime: 8 }));
    await filtering;
    expect(workbench.state.mtime).toBe(7);
    expect(workbench.state.selected.id).toBe('2');
    window.confirm = () => false;
    await workbench.selectKind('animation');
    expect(workbench.state.kind).toBe('multi');
    expect(workbench.state.selected.value).toEqual([{ id: 13, x: 1 }]);
    window.confirm = () => true;
    await workbench.selectKind('animation');
    expect(workbench.state.dirty).toBe(false);

    // Playback belongs to the NPC editor. Working with files never starts a second player.
    workbench.state.kind = 'animation';
    const entry = { id: 59, source: 'custom-override' };
    main.innerHTML = workbench.previewHtml(entry);
    expect(main.querySelector('.animation-link')).toBeNull();
    workbench.state.canOpenStudio = true;
    main.innerHTML = workbench.previewHtml(entry);
    expect(main.querySelector('.animation-link').getAttribute('href')).toBe('/npc-studio?body=59');
    expect(main.querySelectorAll('img')).toHaveLength(2);
    expect(main.querySelector('img[src*="layer=ultima"]')).toBeTruthy();
    expect(requests.some(url => url.includes('/api/animations/'))).toBe(false);
    const patches = workbench.renderPatches();
    await workbench.selectKind('static');
    finishPatches(response({ value: {}, mtime: 1 }));
    await patches;
    expect(main.querySelector('#patch-json')).toBeNull();
  } finally { await window.happyDOM.close(); }
});
