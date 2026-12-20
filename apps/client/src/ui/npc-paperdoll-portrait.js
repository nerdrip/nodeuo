import { Container, Sprite, Rectangle } from 'pixi.js';
import { assets } from '../assets/asset-manager.js';
import { canonicalPaperdollFitDescriptor, originalPaperdollFit, originalPaperdollFitKey, originalPaperdollWearer,
  originalsPaperdollFitDescriptor, paperdollStack, standardPaperdollFitDescriptor } from '../assets/originals-wearable-fit.js';
import { applyHueTo, artworkHueMode, paperdollSkinHue } from '../renderer/hue-filter.js';
import { Action, resolveRenderableGroup } from '../renderer/mobile-animation.js';
import { retainTexture, releaseTexture } from '../renderer/sprite-pool.js';
import { BODY_HUMAN_MALE, isDeadBody, isHumanoidBody, paperdollBodyGump } from '../shared/bodies.js';
import { LAYER_BACKPACK } from '../shared/layers.js';
import { staticFlags } from '../shared/tiledata.js';
import { FLAG_PARTIAL_HUE } from '../shared/tiledata-flags.js';
import { figureParts, paperdollEquipment } from './gumps/paperdoll-gump.js';
import { paperdollItemId } from '../assets/equipment-presentation.js';

function portraitArtwork({ body = BODY_HUMAN_MALE, hue = 0, equipment = [] }) {
  const entries = Array.isArray(equipment) ? equipment.filter((item) => item && typeof item === 'object').slice(0, 32) : [];
  const mob = { body, equipment: new Map(entries.map((item) => [item.layer | 0, item])) };
  const base = { gumpId: paperdollBodyGump(body), hue, mode: 2 };
  const worn = paperdollEquipment(mob).filter(({ layer }) => layer !== LAYER_BACKPACK);
  const layers = [base, ...worn.map(({ eq, gumpId }) => ({ gumpId, hue: eq.hue ?? 0,
    mode: ((eq.hue & 0x4000) || (staticFlags(assets.tiledata, paperdollItemId(eq, assets.graphicsVersion)) & FLAG_PARTIAL_HUE)) ? 2 : 1,
  }))];
  return { layers, equipment: mob.equipment, fitParts: figureParts(base.gumpId, worn) };
}

export function portraitLayers(appearance = {}) {
  return portraitArtwork(appearance).layers;
}

async function loadHumanoidPortrait(body, appearance, valid) {
  const { layers, equipment, fitParts } = portraitArtwork(appearance);
  const wearer = originalPaperdollWearer(assets, body, equipment);
  const file = body === wearer ? originalsPaperdollFitDescriptor(assets, wearer, equipment)
    : standardPaperdollFitDescriptor(assets, wearer, equipment);
  const classic = Boolean(canonicalPaperdollFitDescriptor(assets, wearer));
  const fitted = await originalPaperdollFit(assets, wearer, fitParts, file, valid, equipment);
  if (!valid() || (body === wearer && file !== originalsPaperdollFitDescriptor(assets, wearer, equipment))) return [];
  const rows = layers.map((art, index) => ({ art, layer: fitParts[index]?.layer ?? 0, itemId: fitParts[index]?.itemId }))
    .filter((_, index) => fitted?.fit?.characterPaperdoll || !fitParts[index]?.characterOnly);
  const stack = paperdollStack(fitted?.fit, rows);
  return stack.map(async ({ art, itemId, layer }) => ({ ...art,
    texture: fitted ? fitted.textures.get(originalPaperdollFitKey(art.gumpId, itemId, layer))
      : await (classic ? assets.gumpTexture(art.gumpId, { classic: true }) : assets.gumpTexture(art.gumpId)).catch(() => null),
  }));
}

async function loadCreaturePortrait(body, hue) {
  await assets.ensureMobileBody(body);
  // The world sprite's southeast pose faces the conversation from the left.
  const direction = 0;
  const group = resolveRenderableGroup(body, Action.Idle, null, direction);
  const frame = await assets.mobileFrameTexture(body, group, direction, 0);
  return { texture: frame?.texture, hue: assets.mobileRenderHue(body, hue), mode: 1 };
}

// Render one cropped canvas from layered paperdoll art or a creature's idle pose.
export async function renderPaperdollPortrait(renderer, appearance = {}, valid = () => true, { crop = true } = {}) {
  const body = appearance.body ?? BODY_HUMAN_MALE;
  const creature = !isHumanoidBody(body) && !isDeadBody(body);
  const layers = creature ? [loadCreaturePortrait(assets.mobileDefinitionArtBody(body, appearance.definitionId), appearance.hue)]
    : await loadHumanoidPortrait(body, appearance, valid);
  const textures = [];
  const stage = new Container();
  try {
    const loaded = await Promise.all(layers.map(async (pending) => {
      const layer = await pending;
      const { texture } = layer;
      if (texture) { retainTexture(texture); textures.push(texture); }
      return layer;
    }));
    if (!valid() || !loaded[0]?.texture) return null;
    let width = 1, height = 1;
    for (const { texture, hue, mode, gumpId } of loaded) {
      if (!texture) continue;
      const sprite = new Sprite(texture);
      // Hue filters default to a 1x render target, which would discard the
      // remaster's detail before the 4x portrait canvas is extracted.
      const tint = paperdollSkinHue(hue, texture, gumpId);
      applyHueTo(sprite, tint, artworkHueMode(tint, texture, mode === 2), assets.huesTexture, assets.huesMeta?.count,
        { resolution: texture.source?.resolution || 1, dyeMix: texture._uoDyeMix,
          premultiplied: Boolean(texture._uoGfxV2) });
      stage.addChild(sprite);
      width = Math.max(width, texture.width);
      height = Math.max(height, texture.height);
    }
    if (!valid()) return null;
    const density = Math.max(1, ...textures.map((texture) => texture.source?.resolution || 1));
    const source = renderer.extract.canvas({ target: stage, frame: new Rectangle(0, 0, width, height), resolution: density });
    width = source.width; height = source.height;
    const raw = document.createElement('canvas');
    raw.width = width; raw.height = height;
    const ctx = raw.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(source, 0, 0);
    if (!crop) return raw;
    const pixels = ctx.getImageData(0, 0, width, height).data;
    let left = width, top = height, right = -1, bottom = -1;
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      if (pixels[(y * width + x) * 4 + 3] < 16) continue;
      left = Math.min(left, x); top = Math.min(top, y);
      right = Math.max(right, x); bottom = Math.max(bottom, y);
    }
    if (right < left || bottom < top || !valid()) return null;
    const canvas = document.createElement('canvas');
    canvas.width = right - left + 1; canvas.height = bottom - top + 1;
    canvas.getContext('2d').drawImage(raw, left, top, canvas.width, canvas.height, 0, 0, canvas.width, canvas.height);
    if (creature) {
      canvas.classList.add('uo-vn-portrait--creature');
      // Keep Originals at their authored density and magnify Classic with sharp pixels.
      canvas.style.setProperty('--uo-vn-creature-height', `${canvas.height / density * 4}px`);
      if (density === 1) canvas.style.imageRendering = 'pixelated';
    }
    return canvas;
  } finally {
    stage.destroy({ children: true });
    for (const texture of textures) releaseTexture(texture);
  }
}
