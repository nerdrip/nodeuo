// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Texture } from 'pixi.js';
import { assets } from '../src/assets/asset-manager.js';
import { dragDrop } from '../src/managers/drag-drop.js';
import { net } from '../src/net/net-client.js';
import { PaperdollGump } from '../src/ui/gumps/paperdoll-gump.js';
import { macroManager } from '../src/managers/macro-manager.js';
import { world } from '../src/world/world.js';
import { uiManagerInstance } from '../src/ui/ui-manager-singleton.js';
import { ContainerGump } from '../src/ui/gumps/container-gump.js';
import { ActionBarGump, carriedActionItem } from '../src/ui/gumps/action-bar-gump.js';
import { MacroGump } from '../src/ui/gumps/macro-gump.js';
import { SkillsGump } from '../src/ui/gumps/skills-gump.js';
import { drawPortrait, portraitFigure, portraitMesh } from '../src/ui/gumps/paperdoll-portrait.js';
import {
  beginActionShortcutDrag,
  beginSkillShortcutDrag,
  beginSpellShortcutDrag,
  cancelShortcutDrag,
  dropSpellShortcutOnActionBar,
  exportActionBarProfile,
  importActionBarProfile,
  readActionBarActions,
} from '../src/ui/gumps/spell-shortcut-drag.js';

let bag;
const item = (serial, name, amount = 1) => ({ serial, itemId: serial + 100, name, amount, parent: 17 });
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
  vi.spyOn(assets, 'staticTexture').mockResolvedValue(Texture.WHITE);
  world.player = { serial: 99, equipment: new Map([[21, { serial: 17 }]]) };
});

afterEach(() => {
  bag?.dispose();
  bag = null;
  uiManagerInstance.set(null);
  cancelShortcutDrag();
  localStorage.clear();
  world.player = null;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('container list', () => {
  it('drags an inventory-only graphic onto its authored slot after the lift removes the container row', () => {
    const send = vi.spyOn(net, 'send').mockReturnValue(true);
    const serial = 0x40000061;
    const piece = { serial, itemId: 0x0ff1, hue: 14, amount: 1, parent: 17, equipLayer: 22,
      originalsPaperdollItemId: 0x1f03, paperdollFemaleGumpId: 60123 };
    const doll = new PaperdollGump(world.player.serial, { classicView: true });
    try {
      bag = new ContainerGump(17);
      world.replaceContainerContents(17, [piece]);
      bag._onContents({ containerSerial: 17, items: [piece] });
      bag._byItem.get(serial).onDragStart(0);
      world.removeEntity(serial);
      expect(dragDrop.held).toMatchObject({ serial, itemId: piece.itemId, layer: 22,
        originalsPaperdollItemId: piece.originalsPaperdollItemId, paperdollFemaleGumpId: 60123 });
      doll._equipFromHeld();
      expect([...send.mock.lastCall[0]]).toEqual([0x13, 0x40, 0, 0, 0x61, 22, 0, 0, 0, 99]);
    } finally {
      dragDrop.held = null;
      world.removeEntity(serial);
      doll.dispose();
    }
  });

  it('filters and sorts a bounded set of visible rows, then restores native positions', async () => {
    bag = new ContainerGump(17);
    const items = Array.from({ length: 60 }, (_, i) => item(i + 1, `Sword ${60 - i}`, i + 1));
    items.push(item(100, 'A potion', 700));
    bag._onContents({ containerSerial: 17, items });
    const { width, height } = bag;
    const native = bag._byItem.get(1);
    const { x, y } = native;
    bag._listButton.onClick();
    const list = bag._listPanel;
    expect(list._rows).toHaveLength(8);
    expect(list._rows[0].item.name).toBe('A potion');
    list.onWheel(1);
    expect(list._rows[0].item.name).toBe('Sword 1');
    list.search.setValue('SWoRd 5');
    expect(list.items).toHaveLength(11);
    list.sort.onClick();
    expect(list._rows[0].item.amount).toBe(56);
    bag._onUpdate(item(93, 'Sword 51', 900));
    await Promise.resolve();
    expect(list._rows[0].item.serial).toBe(93);
    expect(bag.children.at(-1)).toBe(list);
    expect(bag.pickAt(27, 96).control).toBe(list._rows[0]);
    bag._toggleList();
    expect(bag).toMatchObject({ width, height });
    expect(bag._byItem.get(1)).toBe(native);
    expect(native).toMatchObject({ x, y });
    expect(list.node.destroyed).toBe(true);
  });

  it('copies a shortcut on Alt-drag without lifting the real item', () => {
    bag = new ContainerGump(17);
    bag._onUpdate(item(2, 'A potion'));
    bag._listButton.onClick();
    const row = bag._listPanel._rows[0];
    const lift = vi.spyOn(dragDrop, 'tryLift').mockReturnValue(true);
    uiManagerInstance.set({ _pressed: { alt: true } });
    row.onDragStart(0);
    expect(lift).not.toHaveBeenCalled();
    expect(dropSpellShortcutOnActionBar(2)).toBe(true);
    expect(readActionBarActions()[2]).toEqual({ type: 'item', id: 2, art: 102, name: 'A potion' });
    uiManagerInstance.get()._pressed.alt = false;
    row.onDragStart(0);
    expect(lift).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ serial: 2, amount: 1 }));
  });
});

describe('shared quickbar', () => {
  it('runs the current local macro after dragging its saved row, and detaches key capture on close', async () => {
    const previous = macroManager.macros;
    const macro = { key: 'f4', ctrl: true, actions: [{ kind: 'open-skills' }], stepDelayMs: 120 };
    macroManager.macros = [macro];
    const run = vi.spyOn(macroManager, 'runAsync').mockResolvedValue(undefined);
    const bar = new ActionBarGump();
    const panel = new MacroGump();
    try {
      panel._listItems[0].onDragStart(0);
      expect(bar._slots[3].onDrop()).toBe(true);
      macro.actions = [{ kind: 'open-status' }];
      bar.activate(3);
      await vi.dynamicImportSettled();
      expect(run).toHaveBeenCalledExactlyOnceWith(macro.actions, { stepDelayMs: 120 });
      macroManager.macros = [];
      bar.activate(3);
      await vi.dynamicImportSettled();
      expect(run).toHaveBeenCalledOnce();
      panel._startRecording();
    } finally {
      panel.dispose();
      bar.dispose();
      macroManager.macros = previous;
    }
    const event = new KeyboardEvent('keydown', { key: 'F24', cancelable: true });
    document.dispatchEvent(event);
    expect(panel._draft.key).toBe('');
    expect(event.defaultPrevented).toBe(false);
  });

  it('accepts a usable skill from the standard folder view with a one-based ID', () => {
    const panel = {
      _skills: new Map([
        [16, {}],
        [57, {}],
      ]),
      _uiManager: {
        pickAtScreen: () => ({ gump: { type: 'actionbar' }, control: { actionBarSlotIndex: 4 } }),
      },
    };
    for (const skillId of [16, 57]) {
      SkillsGump.prototype._startDrag.call(panel, { skillId }, { clientX: 10, clientY: 10 });
      window.dispatchEvent(new MouseEvent('mouseup', { clientX: 110, clientY: 150 }));
      expect(readActionBarActions()[4]).toMatchObject({ type: 'skill', id: 17 });
    }
  });

  it('supports all four drag sources without embedding commands in imported profiles', () => {
    beginActionShortcutDrag({ type: 'macro', id: 'ctrl+f3', name: 'Bank', actions: ['say bank'] });
    expect(dropSpellShortcutOnActionBar(0)).toBe(true);
    beginActionShortcutDrag({ type: 'item', id: 11, art: 0xf0f });
    dropSpellShortcutOnActionBar(1);
    beginSkillShortcutDrag({ id: 47, name: 'Stealth' });
    dropSpellShortcutOnActionBar(2);
    beginSpellShortcutDrag({ id: 4, name: 'Heal' });
    dropSpellShortcutOnActionBar(3);
    const exported = exportActionBarProfile();
    expect(exported).not.toContain('say bank');
    localStorage.clear();
    importActionBarProfile(exported);
    expect(
      readActionBarActions()
        .slice(0, 4)
        .map((a) => a.type),
    ).toEqual(['macro', 'item', 'skill', 'spell']);
    expect(readActionBarActions()[0]).toEqual({ type: 'macro', id: 'Ctrl+F3', name: 'Bank' });
    expect(beginActionShortcutDrag({ type: 'item', id: -1, art: 55 })).toBe(false);
  });

  it('refuses stale, transferred and cyclic references while accepting nested bags', () => {
    const action = { id: 12, art: 98 };
    const item = { itemId: 98, parent: 15 };
    const bag = { parent: 17 };
    const state = {
      player: world.player,
      items: new Map([
        [12, item],
        [15, bag],
      ]),
    };
    expect(carriedActionItem(action, state)).toBe(item);
    for (const parent of [0, 12, 777]) {
      bag.parent = parent;
      expect(carriedActionItem(action, state)).toBeNull();
    }
    item.parent = 99;
    item.itemId++;
    expect(carriedActionItem(action, state)).toBeNull();
  });
});

describe('paperdoll turntable', () => {
  it('uses the equipped geometry and local hues and rotates with real depth', () => {
    const equipment = new Map([
      [22, { itemId: 0x1f03, hue: 1 }],
      [25, { itemId: 0x3e9f }],
    ]);
    const player = { body: 400, serial: 12, equipment };
    const pose = portraitFigure(player, { huesMeta: { hues: [{ tableEnd: 0x7c00 }] } });
    expect(pose.gear[22]).toMatchObject({ id: 0x1f03, color: 0xcc0000 });
    expect(pose.gear[25]).toBeUndefined();
    expect(equipment.has(25)).toBe(true);
    const mesh = portraitMesh(pose);
    const image = { width: 180, height: 240, data: new Uint8ClampedArray(180 * 240 * 4) };
    const depth = new Float32Array(180 * 240);
    drawPortrait(mesh, 0, image, depth);
    expect(depth.filter(Number.isFinite).length).toBeGreaterThan(2000);
    const front = image.data.slice();
    drawPortrait(mesh, Math.PI / 2, image, depth);
    expect(image.data.some((value, i) => value !== front[i])).toBe(true);
    player.body = 0xc8;
    expect(portraitFigure(player, {}).gear).toEqual({});
  });
});
