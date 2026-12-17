// A single local water plane per view. Reuse the skin and door streams so moving
// equipment, ships and hue overrides match the main pass without another upload.
import { visibleGroups } from './diorama-visibility.js';
import { classify, surface } from './diorama-ground.js';

export function waterPlanes(model) {
  const tiles = [];
  for (const t of model.ground ?? []) if (classify(t)[1] === 2) tiles.push(t);
  for (const o of model.objects ?? []) if (o.name === 'water' || o.id === 0x1797) tiles.push(o);
  return tiles;
}

// Gather eligible pavement once per streamed neighbourhood. A stone path
// is raised above its land tile, and a covered floor stays dry.
export function rainPlanes(model, field) {
  const tiles = [];
  if (model.underground) return tiles;
  const add = (t, y, kind) => {
    if (![3, 4, 8, 11, 14, 21].includes(kind)) return;
    const cover = field?.[4 * ((t.z + 32) * 64 + t.x + 32) + 2];
    if (cover && (cover - 128) / 7 - y >= 0.31) return;
    tiles.push({ x: t.x, y, z: t.z });
  };
  for (const t of model.ground ?? []) {
    if (t.known && !t.passage && t.id !== 0x64) add(t, t.y, classify(t)[1]);
  }
  for (const o of model.objects ?? []) {
    if (o.hidden) continue;
    const tile = surface(o);
    if (tile) add(o, o.y + (o.name === 'platform' ? (o.height || 1) / 7 : 0.118), tile[1]);
  }
  return tiles;
}

export function nearestWater(tiles, { eye, basis, lens }, radius = 20, cutaway = Infinity) {
  let nearest = radius * radius,
    level = null;
  for (const t of tiles) {
    if (t.y > cutaway) continue;
    const x = t.x - eye[0],
      y = t.y - eye[1],
      z = t.z - eye[2],
      d = x * x + y * y + z * z;
    if (d >= nearest || y >= 0) continue;
    const depth = x * basis[6] + y * basis[7] + z * basis[8];
    if (
      depth < -0.8 ||
      Math.abs(x * basis[0] + y * basis[1] + z * basis[2]) * lens[0] > depth + 2 ||
      Math.abs(x * basis[3] + y * basis[4] + z * basis[5]) * lens[1] > depth + 2
    )
      continue;
    nearest = d;
    level = t.y;
  }
  return level;
}

// All intersections below the eye lie beneath the projected horizon.
// Pad for normal-map displacement and filtering in reflectedDetail.
export function mirrorRows({ basis, lens }) {
  const horizon = -basis[7] * lens[1] / Math.max(0.001, basis[4]);
  return Math.min(320, Math.max(0, Math.ceil(320 * (0.58 + 0.5 * horizon))));
}

export function reflectedCamera({ eye, basis, lens }, height) {
  return {
    eye: [eye[0], 2 * height - eye[1], eye[2]],
    basis: basis.map((v, i) => (i % 3 === 1 ? -v : v)),
    lens,
  };
}

export function waterMirror(gl, own, stats) {
  let prior, scene, field;
  let target = null,
    tiles = [],
    paving = [],
    available = true;
  const selection = [];
  function prepare() {
    const buffer = own(gl.createFramebuffer(), gl.deleteFramebuffer);
    const depth = own(gl.createRenderbuffer(), gl.deleteRenderbuffer);
    const color = own(gl.createTexture(), gl.deleteTexture);
    gl.activeTexture(gl.TEXTURE8);
    gl.bindTexture(gl.TEXTURE_2D, color);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, 512, 320);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.bindRenderbuffer(gl.RENDERBUFFER, depth);
    gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT16, 512, 320);
    gl.bindFramebuffer(gl.FRAMEBUFFER, buffer);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, depth);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, color, 0);
    available = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.activeTexture(gl.TEXTURE0);
    return buffer;
  }
  return {
    scene(model, exposure) {
      tiles = waterPlanes(model);
      // No paving scan at all in dry weather, at sea or on low detail.
      scene = model;
      field = exposure;
      paving = null;
      prior = null;
    },
    draw(camera, groups, cutaway, width, height, wet, draw, time, interval = 0) {
      if (!available) return null;
      const rows = mirrorRows(camera);
      stats.mirrorRows = 0;
      if (!rows) return null;
      const water = nearestWater(tiles, camera, 20, cutaway);
      const plane = water ?? (wet > 0.1 ? nearestWater(paving ??= rainPlanes(scene, field), camera, 11, cutaway) : null);
      if (plane == null) return null;
      // Only reuse a reflection from the exact same projection. An idle
      // view can update its ripples in the main shader between passes.
      if (
        prior &&
        prior.plane === plane &&
        cutaway === prior.cutaway &&
        time >= prior.at &&
        time - prior.at < interval &&
        camera.eye.every((v, i) => v === prior.eye[i]) &&
        camera.basis.every((v, i) => v === prior.basis[i]) &&
        camera.lens.every((v, i) => v === prior.lens[i])
      ) {
        stats.reusedReflections = (stats.reusedReflections || 0) + 1;
        return plane;
      }
      target ??= prepare();
      if (!available) return null;
      const cam = reflectedCamera(camera, plane);
      const surfaces = groups
        ? visibleGroups(groups, cam, selection, cutaway).filter(
            (g) => g.hi[1] > plane + 0.035 && g.depth < 19,
          )
        : null;
      gl.bindFramebuffer(gl.FRAMEBUFFER, target);
      gl.viewport(0, 0, 512, 320);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      // Clear the entire texture first so a previous camera cannot bleed
      // through near the waterline. Limit only the expensive scene draw.
      gl.enable(gl.SCISSOR_TEST);
      gl.scissor(0, 0, 512, rows);
      try {
        draw(cam, plane, surfaces);
      } finally {
        gl.disable(gl.SCISSOR_TEST);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.viewport(0, 0, width, height);
      }
      stats.mirrorRows = rows;
      stats.mirrorPixels = (stats.mirrorPixels ?? 0) + rows * 512;
      stats.reflections = (stats.reflections ?? 0) + 1;
      prior = { ...camera, at: time, plane, cutaway };
      return plane;
    },
  };
}

// Read the field generated by the worker. Gradual adaptation avoids an exposure
// discontinuity at a doorway. Replay seeks and reduced-motion views snap.
export function adaptEyes(previous, view, field, inside, lamps) {
  const { eye, time } = view;
  let brightness = 1;
  if (view.first && eye) {
    const k = 4 * ((Math.round(eye.z) + 32) * 64 + Math.round(eye.x) + 32);
    const roof = field?.[k + 2] ?? 0;
    if (inside) brightness = 1.26;
    else if (roof > 0 && (roof - 128) / 7 > eye.y && (roof - 128) / 7 <= (view.cutawayY ?? Infinity)) {
      brightness = 1.19;
      if (view.climate) {
        // Ease the change at a doorway. A luminous interior or an open
        // threshold requires less gain than a deep, unlit room.
        let open = 0;
        for (const offset of [4, -4, 256, -256]) {
          const top = field[k + offset + 2];
          if (!top || (top - 128) / 7 <= eye.y) open++;
        }
        let heat = 0;
        for (const lamp of lamps ?? []) {
          if (lamp.y > eye.y + 1.6) continue;
          const d = (lamp.x - eye.x) ** 2 + (lamp.y - eye.y) ** 2 + (lamp.z - eye.z) ** 2;
          if (d < 9) heat = Math.max(heat, (lamp.hearth ? 1 : 0.61) * (1 - d / 9));
        }
        brightness += 0.044 - 0.04 * open - 0.078 * heat;
      }
    }
  }
  const dt = time - previous.time;
  previous.value +=
    (brightness - previous.value) *
    (view.still || !previous.time || dt < 0
      ? 1
      : 1 - Math.exp(-dt / (brightness < previous.value ? 260 : 850)));
  previous.time = time;
  return previous.value;
}
