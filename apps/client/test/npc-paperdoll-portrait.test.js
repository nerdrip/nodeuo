// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Texture } from 'pixi.js';
import { assets } from '../src/assets/asset-manager.js';
import * as fittedArtwork from '../src/assets/originals-wearable-fit.js';
import { renderPaperdollPortrait } from '../src/ui/npc-paperdoll-portrait.js';
import { PaperdollGump } from '../src/ui/gumps/paperdoll-gump.js';

const equipment = [{ layer: 5, itemId: 0x1517, paperdollGumpId: 0xc36f }];
let texture;
let renderer;

beforeEach(() => {
  texture = new Texture({ source: Texture.WHITE.source });
  const frame = Object.assign(document.createElement('canvas'), { width: 1, height: 1 });
  renderer = { extract: { canvas: vi.fn(() => frame) } };
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
    drawImage: vi.fn(),
    getImageData: () => ({ data: new Uint8ClampedArray([10, 20, 30, 255]) }),
  });
  vi.spyOn(assets, 'gumpTexture').mockResolvedValue(texture);
  vi.spyOn(assets, 'ensureMobileBody').mockResolvedValue(true);
  vi.spyOn(assets, 'mobileBodyInfo').mockReturnValue({ type: 'MONSTER' });
  vi.spyOn(assets, 'mobileActionExists').mockImplementation((body, group) => body === 265 && group === 1);
  vi.spyOn(assets, 'mobileFrameTexture').mockResolvedValue({ texture });
  vi.spyOn(assets, 'mobileRenderHue').mockReturnValue(0);
});

afterEach(() => {
  texture.destroy(false);
  vi.restoreAllMocks();
});

describe('dialogue portrait sources', () => {
  it('uses the creature’s idle group and body hue without humanoid artwork', async () => {
    const canvas = await renderPaperdollPortrait(renderer, { body: 265, hue: 2301, equipment });
    expect(assets.ensureMobileBody).toHaveBeenCalledWith(265);
    expect(assets.mobileFrameTexture).toHaveBeenCalledWith(265, 1, 0, 0);
    expect(assets.mobileRenderHue).toHaveBeenCalledWith(265, 2301);
    expect(assets.gumpTexture).not.toHaveBeenCalled();
    expect(canvas.classList.contains('uo-vn-portrait--creature')).toBe(true);
    expect(texture._uoLiveSpriteRefs).toBe(0);
  });

  it('uses the same definition-specific creature art as the world', async () => {
    const resolveAppearance = vi.spyOn(assets, 'mobileDefinitionArtBody').mockReturnValue(19506);
    await renderPaperdollPortrait(renderer, { body: 265, definitionId: 'abscess', hue: 2301 });
    expect(resolveAppearance).toHaveBeenCalledWith(265, 'abscess');
    expect(assets.ensureMobileBody).toHaveBeenCalledWith(19506);
    expect(assets.mobileFrameTexture).toHaveBeenCalledWith(19506, 1, 0, 0);
    expect(assets.mobileRenderHue).toHaveBeenCalledWith(19506, 2301);
  });

  it('keeps equipped humanoids and ghosts on their layered paperdoll art', async () => {
    const human = await renderPaperdollPortrait(renderer, { body: 0x190, equipment });
    const ghost = await renderPaperdollPortrait(renderer, { body: 0x193 });
    expect(assets.gumpTexture.mock.calls).toEqual([[0x0c], [0xc36f], [0x0d]]);
    expect(assets.mobileFrameTexture).not.toHaveBeenCalled();
    expect(human.classList.contains('uo-vn-portrait--creature')).toBe(false);
    expect(ghost.classList.contains('uo-vn-portrait--creature')).toBe(false);
    expect(texture._uoLiveSpriteRefs).toBe(0);
  });

  it.each([[0x025f, 0x000e], [0x0260, 0x000f], [0x02b6, 0x029a], [0x02b7, 0x0299]])(
    'keeps the original race and body variant for body %i',
    async (body, gumpId) => {
      await renderPaperdollPortrait(renderer, { body });
      expect(assets.gumpTexture).toHaveBeenCalledWith(gumpId);
      expect(assets.mobileFrameTexture).not.toHaveBeenCalled();
    },
  );

  it('keeps every layer on the same origin when the caller uses the whole canvas', async () => {
    const frame = Object.assign(document.createElement('canvas'), { width: 260, height: 237 });
    renderer.extract.canvas.mockImplementation(({ target }) => {
      expect(target.children.map(({ x, y }) => [x, y])).toEqual([[0, 0], [0, 0]]);
      return frame;
    });
    const canvas = await renderPaperdollPortrait(renderer, { body: 400, equipment }, () => true, { crop: false });
    expect([canvas.width, canvas.height]).toEqual([260, 237]);
    expect(canvas.getContext('2d').drawImage).toHaveBeenCalledExactlyOnceWith(frame, 0, 0);
  });

  it('selects the exact outfit without requiring backpack or invisible accessory plates', async () => {
    const backpack = { layer: 21, itemId: 0xe75 };
    const accessory = { layer: 8, itemId: 0xffff };
    const file = '/custom/nodeuo-originals/fits/fit-400-aaaaaaaaaaaaaaaa.json';
    const descriptor = vi.spyOn(fittedArtwork, 'originalsPaperdollFitDescriptor').mockReturnValue(file);
    const fit = vi.spyOn(fittedArtwork, 'originalPaperdollFit').mockResolvedValue({
      textures: new Map([[0x0c, texture], [fittedArtwork.originalPaperdollFitKey(0xc36f, 5399, 5), texture]]),
    });
    const stillOpen = () => true;
    const canvas = await renderPaperdollPortrait(renderer, { body: 400, equipment: [...equipment, backpack, accessory] }, stillOpen);
    expect(descriptor).toHaveBeenCalledWith(assets, 400, new Map([[5, equipment[0]], [21, backpack], [8, accessory]]));
    expect(fit).toHaveBeenCalledWith(assets, 400, [0x0c, { gumpId: 0xc36f, itemId: 5399, layer: 5 }], file, stillOpen,
      new Map([[5, equipment[0]], [21, backpack], [8, accessory]]));
    expect(assets.gumpTexture).not.toHaveBeenCalled();
    expect(canvas).toBeInstanceOf(HTMLCanvasElement);
    expect(texture._uoLiveSpriteRefs).toBe(0);
  });

  it.each(['classic', 'front'])('keeps an installed %s body visible while a new equipment plate resolves', async registration => {
    const file = `/custom/nodeuo-originals/fits/paperdoll-400-${'d'.repeat(64)}.json`;
    const fit = { file, registration };
    vi.spyOn(fittedArtwork, 'originalsPaperdollFitDescriptor').mockReturnValue(file);
    let finish;
    vi.spyOn(fittedArtwork, 'originalPaperdollFit').mockReturnValue(new Promise(resolve => { finish = resolve; }));
    const slot = { setTextureOverride: vi.fn(), visible: registration !== 'front', _applyPageVisibility: vi.fn() };
    const doll = Object.assign(Object.create(PaperdollGump.prototype), {
      _body: { gumpId: 0x0c, setTextureOverride: vi.fn() },
      _slots: new Map([[5, slot]]),
      _originalPaperdollFit: fit,
      captureAsyncGeneration: () => 1,
      asyncGenerationValid: () => true,
    });
    const mob = { body: 400, equipment: new Map([[5, equipment[0]]]) };
    const desired = [{ layer: 5, eq: equipment[0], gumpId: 0xc36f }];
    doll._refreshOriginalPaperdollFit(mob, desired);
    expect(doll._originalPaperdollFit).toBe(fit);
    expect(doll._body.setTextureOverride).not.toHaveBeenCalled();
    expect(slot.setTextureOverride).not.toHaveBeenCalled();
    expect(slot.visible).toBe(registration !== 'front');
    finish({ fit, textures: new Map([[0x0c, texture], [fittedArtwork.originalPaperdollFitKey(0xc36f, 5399, 5), texture]]) });
    await vi.waitFor(() => expect(slot.setTextureOverride).toHaveBeenCalledExactlyOnceWith(texture));
    expect(doll._body.setTextureOverride).toHaveBeenCalledExactlyOnceWith(texture);
    expect(slot.visible).toBe(true);
  });
});
