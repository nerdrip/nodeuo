// Fit the death pose and worn layers to a lootable item. The tile renderer
// owns the item and can display its native sprite while the fit loads.
import { assets } from '../assets/asset-manager.js';
import { animationItemId } from '../assets/equipment-presentation.js';
import { characterPose, reusableCharacterPose, warmCharacterSet } from '../assets/originals-character-set.js';
import { loadOriginalMobileFitCycles, originalsFitDescriptor } from '../assets/originals-wearable-fit.js';
import { CHARACTER_FALL_MS } from '../managers/corpse-manager.js';
import { profile as profileManager } from '../managers/profile-manager.js';
import { applyHueTo } from './hue-filter.js';
import { depthKey, LAYER_ITEM, TILE_HALF_H, worldToScreenX, worldToScreenY } from './iso.js';
import { Action, animationFacing, MobileAnimation } from './mobile-animation.js';
import { pickLayerOrder } from './mobile-layer-order.js';
import { acquireSprite, releaseSprite, spriteLeaseValid } from './sprite-pool.js';

export async function loadOriginalCorpseFit(animBody, facing, appearance) {
  if (assets.graphicsVersion === 'originals' && await warmCharacterSet(assets, appearance.body)) {
    const direction = animationFacing(facing.dir), group = facing.run ? 22 : 21;
    const pending = Symbol('pending');
    const read = frame => characterPose(assets, appearance.body, appearance.equipment, group, direction, frame, 0, pending);
    let last = read(-1);
    if (last === pending) {
      // Sampling all worn layers schedules their sheets together. Only
      // await actual character PNGs; unrelated texture loads can be slow.
      const loads = [];
      for (const [key, load] of assets._customMobileTextureLoads) {
        if (typeof key === 'string' && key.startsWith('character:')) loads.push(load);
      }
      await Promise.allSettled(loads);
      last = read(-1);
    }
    if (last && last !== pending) {
      return { last, mirror: (facing.dir & 7) < 3, sample: frame => {
        const pose = read(frame);
        return pose === pending ? null : pose;
      } };
    }
  }
  const wearer = assets.mobileRenderBody(appearance.body);
  if (assets.mobileRenderBody(animBody) !== wearer || !originalsFitDescriptor(assets, wearer)
    || appearance.equipment.has(25)) return null;
  const anim = new MobileAnimation();
  anim.setBody(appearance.body);
  anim.setDirection(facing.dir);
  anim.setAction(facing.run ? Action.DieBack : Action.DieFwd, { oneShot: true, holdLastFrame: true });
  const hues = new Map();
  const layers = [];
  for (const layer of pickLayerOrder(anim.direction)) {
    const item = appearance.equipment.get(layer);
    if (!item) continue;
    const itemId = animationItemId(item, assets.graphicsVersion);
    const { animBody: id, hue } = assets.resolveEquipAnim(appearance.body, itemId, item.hue, item.classicAnimationId);
    layers.push({ layer, id, hue, itemId });
  }
  await Promise.all(layers.filter(({ id }) => !assets.isMobileBodyMetadataReady(id, appearance.body))
    .map(({ id }) => assets.ensureMobileBody(id, appearance.body)));
  const equipment = [];
  for (const { layer, id, hue, itemId } of layers) {
    equipment.push({ layer, itemId, animBody: id, body: assets.mobileRenderBody(id, appearance.body),
      nonVisual: assets.isNonVisualEquipment(id, appearance.body),
      action: anim.currentGroupId(id, appearance.body) });
    hues.set(layer, hue);
  }
  const tracks = await loadOriginalMobileFitCycles(assets, wearer, anim.currentGroupId(), anim.direction, equipment);
  return tracks ? { anim, tracks, hues } : null;
}

function mountCharacterCorpse(parent, it, vis, hue, appearance, { last, mirror, sample }) {
  if (assets.graphicsVersion !== 'originals' || !reusableCharacterPose(last, appearance.equipment)) return false;
  const sign = mirror ? -1 : 1, sprites = new Map();
  const depth = depthKey(it.x, it.y, it.z, LAYER_ITEM);
  // The compact pivots already use the mobile ground reference. Keep
  // the same screen origin while ownership passes to the lootable item.
  const x = worldToScreenX(it.x, it.y), y = worldToScreenY(it.x, it.y, it.z) - 3;
  const draw = pose => {
    const bodyIndex = pose.order.indexOf(0);
    for (let i = 0; i < pose.order.length; i++) {
      const layer = pose.order[i];
      const piece = layer ? pose.layers.get(layer) : pose.body;
      let sp = sprites.get(layer);
      if (!sp) {
        sp = acquireSprite(piece.texture);
        sp.position.set(x, y);
        sp._worldX = it.x | 0;
        sp._worldY = it.y | 0;
        const dye = layer ? appearance.equipment.get(piece.sourceLayer ?? layer)?.hue
          : assets.mobileRenderHue?.(appearance.body, hue) ?? hue;
        const tint = piece.dye === 'none' ? 0 : dye || (piece.dye === 'skin' ? 0x841c : 0);
        if (tint && assets.huesTexture && assets.huesMeta) {
          const mode = piece.dye === 'partial' || piece.dye === 'skin' ? 2 : 1;
          applyHueTo(sp, tint, mode, assets.huesTexture, assets.huesMeta.count,
            { resolution: 2, premultiplied: true, dyeMix: piece.mix });
        }
        sprites.set(layer, sp);
        parent.addChild(sp);
        if (layer) vis.children.push(sp);
        else vis.sprite = sp;
      } else sp.texture = piece.texture;
      // Keep all parts within one item depth unit. The body itself
      // remains the picker's ordinary item sprite throughout the fall.
      sp.zIndex = depth + (i - bodyIndex) / 64;
      sp.anchor.set(piece.cx / piece.w, (piece.h + piece.cy) / piece.h);
      sp.scale.set(sign * (piece.transform?.sx ?? 1), piece.transform?.sy ?? 1);
      sp.rotation = sign * (piece.transform?.angle ?? 0);
    }
  };
  const previous = vis.sprite;
  const end = last.count - 1;
  const phaseAt = now => Math.min(end, Math.max(0, Math.floor((now - appearance.fallAt) * last.count / CHARACTER_FALL_MS)));
  let phase = !appearance.played && appearance.fallAt != null && !profileManager.get('ui.reducedMotion')
    ? phaseAt(performance.now()) : end;
  const start = phase < end && sample(phase);
  if (!start) phase = end;
  draw(start || last);
  appearance.played = appearance.compactReady = true;
  if (previous) releaseSprite(previous);
  if (phase === end) return true;
  const body = vis.sprite, generation = body._uoPoolGeneration;
  const tick = now => {
    if (!spriteLeaseValid(body, generation) || vis.sprite !== body || assets.graphicsVersion !== 'originals') return;
    const next = phaseAt(now);
    if (next !== phase) {
      const pose = next === end && reusableCharacterPose(last, appearance.equipment) ? last : sample(next);
      if (pose) draw(pose);
      phase = next;
    }
    if (phase < end) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
  return true;
}

export function mountOriginalCorpseFit(renderer, it, vis, hue, appearance, fit, playOnArrival = true) {
  if (fit.last) return mountCharacterCorpse(renderer.parent, it, vis, hue, appearance, fit);
  const { anim, tracks, hues } = fit;
  if ([...tracks.values()].some(rows => rows.some(({ texture }) => texture.destroyed))) return false;
  const previousSprite = vis.sprite;
  const last = tracks.get(null).length - 1;
  const fresh = playOnArrival && !appearance.played;
  appearance.played = true;
  const first = fresh ? 0 : last;
  const sprites = [];
  const fitSprite = (sprite, { texture, w, h, cx, cy }) => {
    sprite.texture = texture;
    sprite.anchor.set(cx / w, (h + cy) / h);
  };
  for (const [layer, rows] of tracks) {
    const sp = acquireSprite(rows[first].texture);
    fitSprite(sp, rows[first]);
    sp.scale.x = anim.mirror ? -1 : 1;
    sp.position.set(worldToScreenX(it.x, it.y), worldToScreenY(it.x, it.y, it.z) + TILE_HALF_H);
    sp.zIndex = depthKey(it.x, it.y, it.z, LAYER_ITEM);
    sp._worldX = it.x | 0;
    sp._worldY = it.y | 0;
    const tint = layer === null ? (assets.mobileRenderHue?.(appearance.body, hue) ?? hue) : hues.get(layer);
    if (tint && assets.huesTexture && assets.huesMeta) applyHueTo(sp, tint, 1, assets.huesTexture, assets.huesMeta.count);
    renderer.parent.addChild(sp);
    if (layer === null) vis.sprite = sp;
    else vis.children.push(sp);
    sprites.push({ sp, rows });
  }
  if (previousSprite) releaseSprite(previousSprite);
  if (it._deathRevealAt > performance.now()) renderer._revealCorpseSprite(vis.sprite, it._deathRevealAt, vis.children);
  if (!fresh || last === 0) return true;
  anim._frameCount = last + 1;
  const generation = vis.sprite._uoPoolGeneration;
  const body = vis.sprite;
  let previous = performance.now();
  let frame = first;
  const tick = (now) => {
    if (!spriteLeaseValid(body, generation)) return;
    anim.tick((now - previous) / 1000);
    previous = now;
    if (anim.frame !== frame) {
      frame = anim.frame;
      for (const { sp, rows } of sprites) fitSprite(sp, rows[frame]);
    }
    if (frame < last) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
  return true;
}
