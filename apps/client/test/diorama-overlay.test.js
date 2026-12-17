// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Container, Texture } from 'pixi.js';
import { assets } from '../src/assets/asset-manager.js';
import { bus } from '../src/core/event-bus.js';
import { GameController } from '../src/core/game-controller.js';
import { SpritePool } from '../src/renderer/sprite-pool.js';
import { dragDrop } from '../src/managers/drag-drop.js';
import { targetManager } from '../src/managers/target-manager.js';
import { net } from '../src/net/net-client.js';
import { buildTextEntryResponse } from '../src/net/outgoing.js';
import { world } from '../src/world/world.js';
import { Control } from '../src/ui/control.js';
import { mountDioramaOverlay } from '../src/ui/diorama-overlay.js';
import { Gump } from '../src/ui/gump.js';
import { TextEntryDialogGump } from '../src/ui/gumps/text-entry-dialog-gump.js';
import { parseGumpLayout } from '../src/ui/gump-layout.js';
import { collectTextEntries } from '../src/ui/gump-responses.js';
import { UIManager } from '../src/ui/ui-manager.js';

function panel(type, x = 20, y = 40) {
  const g = new Gump();
  Object.defineProperty(g, 'type', { value: type });
  g.setSize(160, 100);
  g.setPosition(x, y);
  return g;
}

let ui, scene, root, hud, overlay, pause, exit, drop, loot, renderer, host, render;
beforeEach(() => {
  vi.stubGlobal('CanvasRenderingContext2D', class {});
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
    measureText(text) {
      return {
        width: text.length * 7,
        actualBoundingBoxAscent: 10,
        actualBoundingBoxDescent: 3,
        actualBoundingBoxLeft: 0,
        actualBoundingBoxRight: text.length * 7,
      };
    },
  });
  vi.spyOn(assets, 'gumpTexture').mockResolvedValue(Texture.WHITE);
  ui = new UIManager(new Container());
  ui.setScale(1.25);
  hud = ui.addGump(panel('topbar', 500, 300));
  root = document.body.appendChild(document.createElement('section'));
  host = document.body.appendChild(document.createElement('div'));
  root.className = 'uo-diorama';
  pause = vi.fn();
  exit = vi.fn();
  drop = vi.fn(() => true);
  loot = { visible: false, check: () => 7 };
  renderer = { render: vi.fn() };
  scene = { _ui: ui, gc: { mountPoint: host }, opaqueView: root, _sendWorldUse: vi.fn() };
  overlay = mountDioramaOverlay({ root, scene, pause, exit, drop, loot });
  render = () => GameController.prototype._render.call({ scene, app: { renderer, render: vi.fn() } });
  world.player = { serial: 99, equipment: new Map([[21, { serial: 17 }]]) };
});

afterEach(() => {
  overlay.dispose();
  ui.destroy();
  document.body.replaceChildren();
  world.player = null;
  targetManager.active = false;
  dragDrop.held = null;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('shared classic windows over the 3D camera', () => {
  it('only releases quarantined world sprites after two actual world renders', () => {
    let time = 0;
    const pool = new SpritePool(8, 80, () => time);
    const original = pool.acquire(Texture.WHITE);
    pool.release(original);
    time = 200;
    render();
    ui.addGump(panel('shop'));
    render();
    render();
    const during = pool.acquire(Texture.WHITE);
    expect(during).not.toBe(original);
    root.remove();
    render();
    const first = pool.acquire(Texture.WHITE);
    expect(first).not.toBe(original);
    render();
    expect(pool.acquire(Texture.WHITE)).toBe(original);
    for (const sprite of [during, first, original]) pool.release(sprite);
    pool.destroyAll();
  });

  it('only renders visible native windows and returns the original HUD on exit', () => {
    render();
    expect(renderer.render).not.toHaveBeenCalled();
    const shop = ui.addGump(panel('shop'));
    render();
    expect(pause).toHaveBeenCalledOnce();
    expect(renderer.render).toHaveBeenCalledWith({
      container: ui.parent,
      clear: true,
      clearColor: [0, 0, 0, 0],
    });
    expect(host.classList.contains('d-window-host')).toBe(true);
    expect(hud.node.renderable).toBe(false);
    expect(ui.pickAtScreen(635, 385)).toBeNull();
    expect(ui.pickAtScreen(30, 55)?.gump).toBe(shop);
    const zone = document.querySelector('[data-window="shop"]');
    expect(zone.style.width).toBe('200px');
    expect(zone.style.transform).toBe('translate(25px, 50px)');
    shop.setPosition(80, 20);
    render();
    expect(zone.style.transform).toBe('translate(100px, 25px)');
    overlay.dispose();
    expect(ui.pickAtScreen(635, 385)?.gump).toBe(hud);
    expect(hud.node.renderable).toBe(true);
    expect(ui.gumps).toContain(shop);
    expect(zone.isConnected).toBe(false);
    expect(scene.viewOverlay).toBeNull();
  });

  it('delivers a single real click, captures drag edges and releases capture on blur', () => {
    const shop = ui.addGump(panel('shop'));
    shop.onClick = vi.fn();
    render();
    const layer = document.querySelector('.d-window-layer');
    const zone = layer.firstElementChild;
    for (const type of ['mousedown', 'mouseup']) {
      zone.dispatchEvent(new MouseEvent(type, { bubbles: true, clientX: 45, clientY: 70, button: 0 }));
      expect(layer.classList.contains('d-capture')).toBe(type === 'mousedown');
    }
    expect(shop.onClick).toHaveBeenCalledOnce();
    zone.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, clientX: 45, clientY: 70 }));
    window.dispatchEvent(new Event('blur'));
    expect(ui._pressed).toBeNull();
    expect(layer.classList.contains('d-capture')).toBe(false);
  });

  it('uses the reticle ray callback only for actual world drops', () => {
    ui.addGump(panel('container'));
    ui.addGump(panel('paperdoll'));
    dragDrop.held = { serial: 42 };
    expect(overlay.drop({ clientX: 35, clientY: 65 })).toBe(false);
    const event = { clientX: 970, clientY: 440 };
    expect(overlay.drop(event)).toBe(true);
    expect(drop).toHaveBeenCalledExactlyOnceWith(dragDrop.held, event);
  });

  it('keeps the quick-loot chest singular while nested bags open as full windows', async () => {
    loot.visible = true;
    const chest = ui.addGump(Object.assign(panel('container'), { containerSerial: 7 }));
    await Promise.resolve();
    expect(overlay.active).toBe(false);
    overlay.show(chest);
    expect(overlay.active).toBe(true);
    chest.close();
    const pack = ui.addGump(Object.assign(panel('container'), { containerSerial: 17 }));
    await Promise.resolve();
    render();
    expect(overlay.active).toBe(true);
    expect(document.querySelectorAll('.d-window-hit')).toHaveLength(1);
    expect(overlay.open('backpack')).toBe(true);
    expect(scene._sendWorldUse).not.toHaveBeenCalled();
    pack.close();
    expect(overlay.active).toBe(false);
    expect(overlay.open('backpack')).toBe(true);
    expect(scene._sendWorldUse).toHaveBeenCalledWith(17);
  });

  it('routes modal text and replies without forwarding keys to movement', () => {
    const dialog = panel('text-entry-dialog');
    dialog._input = dialog.add(new Control());
    dialog._input.acceptKeyboardInput = true;
    dialog._input.onKeyDown = vi.fn();
    dialog._reply = vi.fn(() => dialog.close());
    ui.addGump(dialog);
    expect(ui.isModalOpen()).toBe(true);
    expect(overlay.key(new KeyboardEvent('keydown', { key: 'w' }))).toBe(true);
    expect(dialog._input.onKeyDown).toHaveBeenCalledOnce();
    expect(overlay.key(new KeyboardEvent('keydown', { key: 'Enter' }))).toBe(true);
    expect(dialog._reply).toHaveBeenCalledExactlyOnceWith(true);
    expect(ui.isModalOpen()).toBe(false);
    expect(overlay.active).toBe(false);
  });

  it('sends a single cancel on a right-click inside a text prompt', () => {
    const dialog = panel('text-entry-dialog');
    dialog._input = dialog.add(new Control());
    dialog._reply = vi.fn(() => dialog.close());
    ui.addGump(dialog);
    render();
    const zone = document.querySelector('.d-window-hit');
    zone.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, clientX: 45, clientY: 70, button: 2 }));
    expect(dialog._reply).toHaveBeenCalledExactlyOnceWith(false);
    expect(ui.isModalOpen()).toBe(false);
  });

  it('submits 0xAB prompts over 3D and only sends a negative reply for a user cancellation', () => {
    const send = vi.spyOn(net, 'send').mockReturnValue(true);
    const info = { serial: 2001, parentId: 31, buttonId: 8, maxLen: 4, prompt: 'Name' };
    const key = (name) => overlay.key(new KeyboardEvent('keydown', { key: name, cancelable: true }));
    const dialog = ui.addGump(new TextEntryDialogGump(info));
    for (const letter of 'swarm') expect(key(letter)).toBe(true);
    expect(dialog._input.value).toBe('swar');
    key('Enter');
    expect(send).toHaveBeenCalledExactlyOnceWith(buildTextEntryResponse({ ...info, ok: true, text: 'swar' }));
    ui.addGump(new TextEntryDialogGump(info));
    key('Escape');
    expect(send).toHaveBeenLastCalledWith(buildTextEntryResponse({ ...info, ok: false }));
    const replaced = ui.addGump(new TextEntryDialogGump(info));
    ui.removeGump(replaced);
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('cycles visible server fields with Tab and Shift+Tab, preserving text in the native response', () => {
    const g = ui.addGump(
      parseGumpLayout({
        serverSerial: 2002,
        gumpSerial: 2003,
        x: 30,
        y: 30,
        textLines: ['', 'locked'],
        layout:
          '{ page 1 }{ textentrylimited 10 5 140 24 0 7 0 3 }{ textentry 10 31 140 24 0 9 0 }' +
          '{ button 10 62 4005 4007 1 0 123 }{ page 2 }{ textentry 10 5 140 24 0 11 1 }',
      }),
    );
    const key = (key, shiftKey = false) =>
      overlay.key(new KeyboardEvent('keydown', { key, shiftKey, cancelable: true }));
    const respond = (ui.serverGumpResponder = vi.fn());
    key('Tab');
    expect(ui.focused.entryId).toBe(7);
    for (const letter of 'aaab') key(letter);
    key('Tab');
    expect(ui.focused.entryId).toBe(9);
    key('w');
    key('Tab', true);
    expect(ui.focused.entryId).toBe(7);
    key('Tab', true);
    expect(ui.focused.buttonId).toBe(123);
    expect(collectTextEntries(g)).toEqual([
      { id: 7, text: 'aaa' },
      { id: 9, text: 'w' },
      { id: 11, text: 'locked' },
    ]);
    key('Enter');
    expect(respond).toHaveBeenCalledExactlyOnceWith({ serverSerial: 2002, gumpSerial: 2003, buttonId: 123 });
  });

  it('releases text focus when returning to the canvas or opening a new panel', () => {
    const form = ui.addGump(
      parseGumpLayout({
        serverSerial: 8,
        gumpSerial: 50,
        x: 30,
        y: 30,
        textLines: [''],
        layout: '{ textentry 0 0 140 24 0 9 0 }',
      }),
    );
    const key = (name) => overlay.key(new KeyboardEvent('keydown', { key: name, cancelable: true }));
    key('Tab');
    expect(ui.focused).toBe(form.children[0]);
    root.dispatchEvent(new Event('pointerdown'));
    expect(key('w')).toBe(false);
    key('Tab');
    ui.addGump(panel('journal'));
    expect(key('w')).toBe(false);
    expect(form.children[0].value).toBe('');
  });

  it('respects noclose and nodispose, and never responds to shard-driven removals', () => {
    const open = (flags) =>
      ui.addGump(
        parseGumpLayout({
          serverSerial: 0,
          gumpSerial: 2088,
          x: 20,
          y: 40,
          textLines: [''],
          layout: flags + '{ textentry 0 0 110 26 0 7 0 }',
        }),
      );
    const send = (ui.serverGumpResponder = vi.fn());
    const esc = () => overlay.key(new KeyboardEvent('keydown', { key: 'Escape' }));
    const right = () => ui._onMouseDown(new MouseEvent('mousedown', { clientX: 41, clientY: 63, button: 2 }));
    const first = open('{ noclose }');
    right();
    expect(ui.gumps).toContain(first);
    esc();
    expect(send).toHaveBeenCalledExactlyOnceWith({ serverSerial: 0, gumpSerial: 2088, buttonId: 0 });
    const second = open('{ nodispose }');
    esc();
    expect(ui.gumps).toContain(second);
    right();
    expect(send).toHaveBeenCalledTimes(2);
    const third = open('');
    ui.removeGump(third);
    expect(ui.dismissGump(third)).toBe(false);
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('keeps dragged server positions distinct and honors nomove through viewport recovery', () => {
    const panel = (id, flags = '') =>
      ui.addGump(
        parseGumpLayout({
          serverSerial: 45,
          gumpSerial: id,
          x: 20,
          y: 40,
          layout: flags + '{ textentry 0 0 110 26 0 7 0 }',
          textLines: [''],
        }),
      );
    const first = panel(2060);
    first.setPosition(160, 140);
    first.persistPosition();
    ui.removeGump(first);
    expect(panel(2060).x).toBe(160);
    expect(panel(2061).x).toBe(20);
    const fixed = panel(2060, '{ nomove }');
    expect(fixed.x).toBe(20);
    ui.recoverGumps({ width: 90, height: 30 });
    expect(fixed.x).toBe(20);
  });

  it('borrows the current bar for digits and returns it to the HUD without disposing it', () => {
    const bar = ui.addGump(Object.assign(panel('actionbar'), { activate: vi.fn() }));
    expect(overlay.active).toBe(false);
    expect(overlay.open('actionbar')).toBe(true);
    render();
    expect(root.classList.contains('d-quickbar-open')).toBe(true);
    const key = (key, repeat) => overlay.key(new KeyboardEvent('keydown', { key, repeat }));
    expect(key('0')).toBe(true);
    expect(key('0', true)).toBe(true);
    expect(bar.activate).toHaveBeenCalledExactlyOnceWith(9);
    expect(key('Escape')).toBe(true);
    expect(overlay.active).toBe(false);
    expect(key('1')).toBe(false);
    expect(root.classList.contains('d-quickbar-open')).toBe(false);
    expect(ui.gumps).toContain(bar);
  });

  it('preserves target priority and respects server-driven window replacement and closure', () => {
    const first = ui.addGump(Object.assign(panel('generic'), { isServerLayout: true }));
    const escape = () => overlay.key(new KeyboardEvent('keydown', { key: 'Escape' }));
    targetManager.active = true;
    expect(escape()).toBe(false);
    targetManager.active = false;
    ui.removeGump(first);
    const next = ui.addGump(Object.assign(panel('generic'), { isServerLayout: true }));
    render();
    expect(document.querySelectorAll('.d-window-hit')).toHaveLength(1);
    expect(escape()).toBe(true);
    expect(ui.gumps).not.toContain(next);
    expect(escape()).toBe(false);
    expect(exit).not.toHaveBeenCalled();
  });

  it('keeps DOM dialogue in charge and releases subscriptions with the camera', () => {
    const npc = ui.addGump(panel('npc-dialog'));
    render();
    expect(document.querySelector('.d-window-hit')).toBeNull();
    expect(overlay.key(new KeyboardEvent('keydown', { key: 'Escape' }))).toBe(true);
    expect(ui.gumps).toContain(npc);
    overlay.dispose();
    ui.addGump(panel('trading'));
    bus.emit('paperdoll:open', { serial: 99 });
    expect(pause).toHaveBeenCalledOnce();
  });

  it('falls back to the existing 2D stack if the overlay renderer fails', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const prompt = ui.addGump(panel('resurrect-offer'));
    render();
    renderer.render.mockImplementation(() => {
      throw Error('renderer unavailable');
    });
    render();
    expect(exit).toHaveBeenCalledOnce();
    expect(ui.gumps).toContain(prompt);
    expect(hud.node.renderable).toBe(true);
    expect(host.classList.contains('d-window-host')).toBe(false);
  });
});
