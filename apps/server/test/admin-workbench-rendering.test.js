import { readFileSync } from 'node:fs';
import { parse } from 'acorn';
import { Window } from 'happy-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const read = name => readFileSync(new URL('../src/admin/' + name, import.meta.url), 'utf8');
let window, document;
beforeEach(() => {
  window = new Window({ url: 'http://admin.local', settings: {
    enableJavaScriptEvaluation: true, suppressInsecureJavaScriptEnvironmentWarning: true,
  } });
  document = window.document;
});
afterEach(() => window.happyDOM.close());

// Run just the local UI declarations under test, without booting workers or making network requests.
function loadDeclarations(file, names) {
  const script = /<script(?: type="module")?\s*>([\s\S]*?)<\/script\s*>/i.exec(read(file))[1];
  const body = parse(script, { ecmaVersion: 'latest', sourceType: 'module' }).body;
  const declarations = body.filter(node => names.includes(node.id?.name ?? node.declarations?.[0].id.name));
  expect(declarations).toHaveLength(names.length);
  return window.eval(declarations.map(node => script.slice(node.start, node.end)).join('\n') +
    '\n;({' + names.join(',') + '})');
}

it('opens only registered admin views and logs tab names separately from the format', async () => {
  document.body.innerHTML = '<nav id="tabs"><button data-tab="statistics">Stats</button>' +
    '<select id="admin-sections"><option value="statistics">Stats</option></select></nav><main id="main"></main>';
  window.AdminCore = { beginView: () => ({ aborted: false }), renderState: vi.fn() };
  window.stopLiveFollow = vi.fn();
  document.documentElement.dataset.adminRank = '4';
  window.eval(read('content-nav.js'));
  const error = vi.spyOn(window.console, 'error').mockImplementation(() => {});
  const { activate, registerTab } = loadDeclarations('admin-ui.html', [
    'tabs', 'activeView', 'directorDirty', 'logTimer', 'opsTestPoll', 'activate', 'registerTab',
    'navigation', 'sections', 'sectionButtons', 'sectionGroups', 'adminTitle', 'syncSection',
  ]);
  const render = vi.fn(() => { throw new Error('test failure'); });
  expect(() => registerTab('unsupported', 'not a renderer')).toThrow('Tab renderer must be a function');
  const external = vi.fn();
  registerTab('studio', external);
  await activate('studio');
  expect(external).toHaveBeenCalledOnce();
  registerTab('statistics', render);
  await activate('unlisted');
  await activate('constructor');
  expect(window.stopLiveFollow).not.toHaveBeenCalled();
  await activate('statistics');
  expect(document.querySelector('#admin-sections').value).toBe('statistics');
  expect(document.querySelector('[aria-current=page]').textContent).toBe('Stats');
  expect(render).toHaveBeenCalledOnce();
  expect(error).toHaveBeenCalledWith('[admin-ui] tab %s failed', 'statistics', expect.anything());
});

it('treats script paths and source as literal text and preserves initial blank lines', async () => {
  window.eval(read('studio-workbenches.js'));
  const content = '\nconst x = "A & B < C";';
  const request = vi.fn(async () => ({ content, size: 20 }));
  await window.ContentStudioWorkbench.openScriptEditor({ request, canEditCode: false }, 'A <draft> & B.js');
  const source = document.querySelector('[data-script-source]');
  expect(source.value).toBe(content);
  expect(source.readOnly).toBe(true);
  expect(document.querySelector('h3').textContent).toBe('Edit script · A <draft> & B.js');
  expect(document.querySelector('[data-save]').disabled).toBe(true);
  expect(document.querySelector('[data-lines]').textContent).toBe('2 lines');
});

it('uses one NPC player for Admin and keeps the read-only preview for source editors', () => {
  window.eval(read('studio-workbenches.js'));
  const subject = { definitionId: 'dragon', bodyId: 59 };
  const editor = window.ContentStudioWorkbench;
  document.body.innerHTML = editor.render('mobiles', subject, 'config/monsters.json', '0', true);
  expect(document.querySelector('[data-motion-screen]')).toBeNull();
  expect(document.querySelector('a[href="/npc-studio?body=59"]')?.rel).toBe('noopener');
  document.body.innerHTML = editor.render('mobiles', subject, 'config/monsters.json', '0', false);
  expect(document.querySelector('[data-motion-screen]')).toBeTruthy();
  expect(document.querySelector('a[href^="/npc-studio"]')).toBeNull();
});

it('limits Content navigation to permitted routes and preserves the current section', () => {
  window.happyDOM.setURL('http://admin.local/studio');
  window.eval(read('content-nav.js'));
  window.ContentNav.mount({ scopes: { edit: true } });
  const targets = () => [...document.querySelectorAll('#content-nav > div > a')].map(a => a.pathname);
  expect(targets()).toEqual(['/studio', '/assets-workbench']);
  expect(document.querySelector('#content-nav [aria-current="page"]').pathname).toBe('/studio');
  expect(document.querySelector('#content-nav select').value).toBe('/studio');
  const commands = [];
  let rank = 3;
  window.ContentNav.commands({ addCommand: command => commands.push(command) }, () => rank, true);
  const allowed = () => commands.filter(command => command.visible()).map(command => command.id);
  expect(allowed()).toEqual(['content:assets']);
  rank = 4;
  expect(allowed()).toContain('content:animations');
  expect(allowed()).toContain('content:npcstudio');
  expect(allowed()).not.toContain('content:studio');
});

function openUpload() {
  const methods = loadDeclarations('assets-workbench.html', ['size', 'pngDimensions', 'previewUpload', 'readPngUpload']);
  const host = document.createElement('div');
  document.body.append(host);
  const drawImage = vi.fn();
  window.HTMLCanvasElement.prototype.getContext = () => ({ drawImage });
  window.createImageBitmap = vi.fn();
  return { ...methods, host, drawImage };
}

function pngFile(width = 1, height = 1) {
  // Only header dimensions vary in tests using the mocked bitmap decoder.
  const bytes = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
  bytes.writeUInt32BE(width, 16);
  bytes.writeUInt32BE(height, 20);
  return new window.File([bytes], 'Tile <A> & B.png', { type: 'image/png' });
}

it('bounds preview resolution, keeps the file name literal and releases the bitmap on success or draw failure', async () => {
  const { previewUpload, host, drawImage, readPngUpload } = openUpload();
  const bitmap = { close: vi.fn() };
  window.createImageBitmap.mockResolvedValue(bitmap);
  const file = pngFile(4096, 4096);
  await previewUpload(host, file);
  expect(host.textContent).toContain('Tile <A> & B.png · 68 B · 4096×4096');
  expect(host.querySelector('canvas')).toMatchObject({ width: 260, height: 260 });
  expect(drawImage).toHaveBeenCalledWith(bitmap, 0, 0, 260, 260);
  expect(bitmap.close).toHaveBeenCalledOnce();
  drawImage.mockImplementationOnce(() => { throw new Error('Drawing failed'); });
  await previewUpload(host, pngFile(4096, 1));
  expect(host.textContent).toContain('Drawing failed');
  expect(bitmap.close).toHaveBeenCalledTimes(2);
  expect(host.querySelector('canvas')).toBeNull();
  await expect(readPngUpload(pngFile())).resolves.toMatch(/^data:image\/png;base64,iVBOR/);
});

it('rejects invalid PNG sizes, headers and dimensions before decoding or starting a FileReader', async () => {
  const { previewUpload, host, readPngUpload } = openUpload();
  const read = vi.spyOn(window.FileReader.prototype, 'readAsDataURL');
  const wrongChunk = new Uint8Array(await pngFile().arrayBuffer());
  wrongChunk[12] = 0;
  for (const file of [
    { size: 0 }, { size: 6 * 1024 * 1024 + 1 }, new window.File(['short'], 'short.png'),
    new window.File([new Uint8Array(33)], 'invalid.png'), new window.File([wrongChunk], 'invalid.png'),
    pngFile(0, 1), pngFile(1, 0), pngFile(4097, 1), pngFile(1, 4097),
  ]) {
    await previewUpload(host, file);
    await expect(readPngUpload(file)).rejects.toThrow(/PNG/);
  }
  expect(window.createImageBitmap).not.toHaveBeenCalled();
  expect(read).not.toHaveBeenCalled();
});

it('closes late bitmaps without overwriting a replacement preview', async () => {
  const { previewUpload, host, drawImage } = openUpload();
  const pending = Promise.withResolvers();
  const first = { close: vi.fn() }, latest = { close: vi.fn() };
  window.createImageBitmap.mockReturnValueOnce(pending.promise).mockResolvedValueOnce(latest);
  const stale = previewUpload(host, pngFile(32, 32));
  await vi.waitFor(() => expect(window.createImageBitmap).toHaveBeenCalledOnce());
  await previewUpload(host, pngFile(16, 16));
  pending.resolve(first);
  await stale;
  expect(first.close).toHaveBeenCalledOnce();
  expect(latest.close).toHaveBeenCalledOnce();
  expect(drawImage).toHaveBeenCalledOnce();
  expect(host.querySelectorAll('canvas')).toHaveLength(1);
  expect(host.textContent).toContain('16×16');
});

function openEditor() {
  const html = read('editor.html');
  document.body.innerHTML = html.slice(html.indexOf('<dialog id="editor-dialog"'), html.indexOf('<script type="module">'));
  return loadDeclarations('editor.html', ['safeStoredArray', 'editorCard', 'editorDialog', 'ed']).ed;
}

it('keeps prefab names intact in the editor and closes the dialog on cancellation', async () => {
  const ed = openEditor();
  const name = 'Hall <North> & Garden';
  window.api = vi.fn(async () => ({ prefabs: [{ name, sizeX: 2, sizeY: 3, tileCount: 6 }] }));
  const pending = ed.browsePrefabs();
  await vi.waitFor(() => expect(document.querySelector('[data-prefab-name]')).toBeTruthy());
  const card = document.querySelector('[data-prefab-name]');
  expect(card.dataset.prefabName).toBe(name);
  expect(card.querySelector('b').textContent).toBe(name);
  expect(document.querySelector('#prefab-rotation').options.length).toBe(4);
  document.querySelector('[data-dialog-cancel]').click();
  await pending;
  expect(window.api).toHaveBeenCalledOnce();
  expect(document.querySelector('dialog').open).toBe(false);
});

it('renders tile names literally, binds numeric brush IDs and skips invalid records', async () => {
  const ed = openEditor();
  document.body.insertAdjacentHTML('beforeend', '<input id="search"><div id="palette"></div>' +
    '<span id="palette-meta"></span><button id="palette-prev"></button><button id="palette-next"></button>');
  window.api = async () => ({ total: 2, matches: [{ id: 3, name: 'Sand <gold>' }, { id: 'unknown' }] });
  window.drawTilePreview = vi.fn();
  ed.setBrushId = vi.fn();
  await ed.refreshPalette();
  const tiles = document.querySelectorAll('.pal');
  expect(tiles.length).toBe(1);
  expect(tiles[0].classList.contains('active')).toBe(true);
  expect(tiles[0].querySelector('.name').textContent).toBe('Sand <gold>');
  expect(tiles[0].querySelector('.id').textContent).toBe('0x0003');
  tiles[0].click();
  expect(ed.setBrushId).toHaveBeenCalledWith(3);
});
