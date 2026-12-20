// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { assets } from '../src/assets/asset-manager.js';
import { LoginPortrait, creationPortrait } from '../src/scenes/login-portraits.js';
import { portraitSlot, recordPortrait, rosterPortrait } from '../src/scenes/roster-portrait.js';
import { NpcDialogGump } from '../src/ui/gumps/npc-dialog-gump.js';
import { illustratedSession } from '../src/ui/illustrated-portrait.js';
import { renderPaperdollPortrait } from '../src/ui/npc-paperdoll-portrait.js';
import { world } from '../src/world/world.js';
import { portraitShape } from '../src/renderer/diorama-portrait.js';

vi.mock('../src/ui/npc-paperdoll-portrait.js', () => ({
  renderPaperdollPortrait: vi.fn(async () => document.createElement('canvas')),
}));
vi.mock('../src/ui/illustrated-portrait.js', () => ({
  illustratedSession: vi.fn(() => ({
    render: vi.fn(() => ({
      canvas: Object.assign(document.createElement('canvas'), { id: 'model' }),
      update: vi.fn(),
    })),
    dispose: vi.fn(),
  })),
}));

const login = () => ({
  _serverIndex: 0,
  _servers: [{ index: 3 }],
  _host: 'example.invalid',
  _port: 2593,
  _account: 'test',
  _characters: [{ name: 'Seren' }],
  gc: { app: { renderer: {} } },
});

afterEach(() => {
  vi.clearAllMocks();
  vi.restoreAllMocks();
  localStorage.clear();
  document.body.replaceChildren();
});

describe('last seen portraits', () => {
  it('uses the confirmed player and isolates account, server, name and slot without persisting game serials', async () => {
    const scene = login();
    const events = {};
    const game = { _sub: (name, fn) => (events[name] = fn) };
    const player = {
      body: 606,
      hue: 23,
      serial: 0x3000192,
      x: 1304,
      equipment: new Map([
        [5, { itemId: 0x1518, hue: 1113, serial: 123456, durability: 50 }],
        [21, { itemId: 0xe75 }],
        [25, { itemId: 0x3e9f }],
      ]),
    };
    const key = portraitSlot(scene, 0);
    expect(rosterPortrait(scene, 0)).toBeUndefined();
    recordPortrait(game, { player }, key, 'Seren');
    const saved = rosterPortrait(scene, 0);
    expect(portraitShape({ body: saved.body, serial: saved.visualSeed }, true)).toEqual(
      portraitShape(player, true),
    );
    expect(JSON.parse(localStorage.getItem(key))).toEqual({
      name: 'Seren',
      visualSeed: 402,
      body: 606,
      hue: 23,
      equipment: [{ layer: 5, itemId: 0x1518, hue: 1113 }],
    });
    for (const [k, v] of [
      ['_account', 'another'],
      ['_port', 8888],
      ['_host', 'local'],
      ['_serverIndex', 2],
    ]) {
      expect(rosterPortrait({ ...scene, [k]: v }, 0)).toBeUndefined();
    }
    expect(portraitSlot(scene, 1)).not.toBe(key);
    expect(portraitSlot({ ...scene, _labSession: {} }, 0)).toBeUndefined();
    player.equipment.get(5).hue = 1190;
    events['mobile:equip']({ mobile: 401 });
    await Promise.resolve();
    expect(rosterPortrait(scene, 0).equipment[0].hue).toBe(1113);
    events['mobile:equip']({ mobile: player.serial });
    await Promise.resolve();
    expect(rosterPortrait(scene, 0).equipment[0].hue).toBe(1190);
    player.body = 0xc8;
    events['mobile:incoming'](player);
    await Promise.resolve();
    expect(rosterPortrait(scene, 0).body).toBe(606);
    scene._characters[0].name = '';
    expect(rosterPortrait(scene, 0)).toBeUndefined();
    expect(localStorage.getItem(key)).toBeNull();
  });
  it('handles malformed local data and prefers an appearance supplied by the shard', () => {
    const scene = login();
    localStorage.setItem(portraitSlot(scene, 0), '{oops');
    expect(rosterPortrait(scene, 0)).toBeUndefined();
    Object.assign(scene._characters[0], { body: 666, hue: 81, equipment: [{ layer: 7, itemId: 0x13dc }] });
    expect(rosterPortrait(scene, 0)).toMatchObject({ source: 'Shard portrait', body: 666, hue: 81 });
  });
});

describe('creation portrait', () => {
  const appearance = {
    race: 2,
    sex: 1,
    hairId: 2,
    hairHue: 1811,
    beardId: 0,
    skinHue: 0x8138,
    shirtHue: 1155,
  };
  function mount() {
    vi.spyOn(assets, 'initCharacterCreation').mockResolvedValue();
    return new LoginPortrait(document.body.appendChild(document.createElement('aside')), login());
  }
  it('keeps the classic gargoyle preview without pants or a beard', () => {
    expect(creationPortrait(appearance)).toEqual({
      body: 667,
      hue: 0x8138,
      source: 'Gargoyle',
      equipment: [
        { layer: 5, itemId: 0x1518, hue: 1155 },
        { layer: 11, itemId: 2, hue: 1811 },
      ],
    });
  });
  it.each([400, 401, 605, 606, 666, 667])('shows starter pants in the selected hue on Originals body %i', body => {
    const version = assets.graphicsVersion;
    try {
      assets.graphicsVersion = 'originals';
      const race = body < 605 ? 0 : body < 666 ? 1 : 2;
      const sex = [401, 606, 667].includes(body) ? 1 : 0;
      const preview = creationPortrait({ ...appearance, race, sex, pantsHue: 954 });
      expect(preview.body).toBe(body);
      expect(preview.equipment).toContainEqual({ layer: 4, itemId: 0x1539, hue: 954 });
    } finally {
      assets.graphicsVersion = version;
    }
  });
  it('keeps 2D as the default and switches only the local canvas with a reusable inspection angle', async () => {
    const view = mount();
    await view.update(creationPortrait(appearance), 'Seren');
    expect(illustratedSession).not.toHaveBeenCalled();
    await view.select(true);
    const models = view.models;
    view.buttons.left.click();
    view.buttons.zoom.click();
    expect(view.view.update).toHaveBeenLastCalledWith(-0.29 - Math.PI / 6, true);
    await view.update(creationPortrait({ ...appearance, shirtHue: 1163 }), 'Seren');
    expect(view.models).toBe(models);
    expect(models.render.mock.calls[1][2]).toMatchObject({ angle: -0.29 - Math.PI / 6, close: true });
    await view.select(false);
    expect(models.dispose).toHaveBeenCalledOnce();
    expect(document.getElementById('model')).toBeNull();
    view.dispose();
  });
  it('discards a late 2D render after switching to 3D and leaves the controls usable after failure', async () => {
    const view = mount();
    let finish;
    renderPaperdollPortrait.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const old = view.update(creationPortrait(appearance), 'Seren');
    await vi.waitFor(() => expect(finish).toBeDefined());
    await view.select(true);
    finish(document.createElement('canvas'));
    await old;
    expect(view.target.querySelector('canvas').id).toBe('model');
    view.models.render.mockImplementationOnce(() => {
      throw Error('Unavailable');
    });
    await view.update(creationPortrait(appearance), 'Seren');
    expect(view.buttons.classic.getAttribute('aria-pressed')).toBe('true');
    expect(view.target.querySelector('canvas').id).toBe('');
    expect(view.note.textContent).toContain('3D unavailable');
    view.dispose();
  });
});

describe('dialogue model switch', () => {
  it('preserves dialogue, actions, actor direction and disabled options across style changes', async () => {
    const previous = world.player;
    world.player = { body: 606, serial: 7, equipment: new Map() };
    const packet = {
      requestId: 5,
      payload: {
        npcSerial: 44,
        name: 'Mara',
        dialogue: { text: 'Welcome.' },
        portrait: { body: 400, hue: 81, equipment: [] },
        actions: [{ id: 'secret', enabled: false, label: 'Locked' }],
      },
    };
    const g = new NpcDialogGump(packet, { renderer: {} });
    try {
      expect(illustratedSession).not.toHaveBeenCalled();
      g._modelsButton.click();
      await vi.waitFor(() => expect(g._models?.render).toHaveBeenCalledTimes(2));
      const models = g._models;
      expect(models.render.mock.calls[0][1]).toMatchObject({ npc: true, serial: 44, name: 'Mara' });
      expect(models.render.mock.calls[1][1]).toMatchObject({ npc: false, serial: 7 });
      expect(models.render.mock.calls[0][2].angle * models.render.mock.calls[1][2].angle).toBeLessThan(0);
      g.applyMessage(packet);
      expect(models.render).toHaveBeenCalledTimes(2);
      g._modelsButton.click();
      expect(models.dispose).toHaveBeenCalledOnce();
      expect(g._text.textContent).toBe('Welcome.');
      expect(g._actionControls[0].disabled).toBe(true);
      expect(g.requestId).toBe(5);
      expect(g._selectionPending).toBe(false);
    } finally {
      g.dispose();
      world.player = previous;
    }
  });
});
