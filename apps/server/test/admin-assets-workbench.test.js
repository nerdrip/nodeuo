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
  let finishAnimation;
  let finishPatches;
  const requests = [];
  const response = (data) => ({ status: 200, ok: true, json: async () => data });
  window.fetch = async (url) => {
    requests.push(url);
    if (url.includes('/entries/multi')) return new Promise((resolve) => { finishCatalogue = resolve; });
    if (url.includes('/entry/multi/1')) return new Promise((resolve) => { finishDetail = resolve; });
    if (url.includes('/entry/multi/2')) return response({ id: '2', value: [] });
    if (url.includes('/animations/body/')) return new Promise((resolve) => { finishAnimation = resolve; });
    if (url.endsWith('/patches')) return new Promise((resolve) => { finishPatches = resolve; });
    return response({ entries: [], total: 0, filtered: 0, mtime: 0 });
  };
  window.eval(`${script}\nwindow.__workbenchTest = { state, selectKind, selectEntry, openExactId, loadAnimationPreview, renderPatches };`);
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

    // Neither a late animation nor a late document may supersede the
    // operator's newer selection or restart background frame downloads.
    const main = window.document.getElementById('main');
    main.innerHTML = '<div id="animation-controls"></div><img id="animation-frame">';
    workbench.state.kind = 'animation';
    const preview = workbench.loadAnimationPreview(workbench.state.selected);
    workbench.state.animationTimer = window.setInterval(() => {}, 5000);
    const patches = workbench.renderPatches();
    expect(workbench.state.animationTimer).toBeNull();
    await workbench.selectKind('static');
    finishPatches(response({ value: {}, mtime: 1 }));
    finishAnimation(response({ actions: [{ action: 1, directions: [{ direction: 0, frames: 1 }] }] }));
    await Promise.all([preview, patches]);
    expect(workbench.state.animationSnapshot).toBeNull();
    expect(workbench.state.animationTimer).toBeNull();
    expect(main.querySelector('#patch-json')).toBeNull();
  } finally { await window.happyDOM.close(); }
});
