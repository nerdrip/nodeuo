import { gpuProbe } from './diorama-load.js';
import { meadow } from './diorama-meadow.js';
import { createVista } from './diorama-vista.js';
import { waterMirror, adaptEyes } from './diorama-optics.js';
import { selectLights, sweepPath } from './diorama-signal.js';
import { depthCells } from './diorama-depth-cells.js';
import { bindMaterials, upgradeMaterials, materialFiltering } from './diorama-materials.js';
import * as shader from './diorama-shaders.js';
import { STRIDE } from './diorama-geometry.js';
import { changedRange, visibleGroups } from './diorama-visibility.js';
import { actorContact, contactPainter } from './diorama-ground.js';
import { flightCamera } from './diorama-passage.js';
import { gpuEnvelope, deviceBudget, weatherBudget } from './diorama-residency.js';
import { createAtmosphere } from './diorama-atmosphere.js';
import { linkProgram, checkLink, preparePrograms } from './diorama-programs.js';
import { createSkinPass, skinSources } from './diorama-skin-pass.js';
import { sampleCoats } from '../world/garment-weather.js';
import { carriedShadows, MAX_CARRIED, STATIC_SLICES } from './diorama-light-field.js';

// The lens uses the same north (+UO X east, +UO Y south) as movement.
export function cameraFrame({ first, yaw, pitch, zoom, eye, plot }, w, h) {
  const sa = Math.sin(yaw),
    ca = Math.cos(yaw),
    sb = Math.sin(pitch),
    cb = Math.cos(pitch);
  const forward = [sa * cb, sb, -ca * cb];
  const basis = [ca, 0, sa, -sa * sb, cb, ca * sb, ...forward];
  const aspect = w / h;
  const f = first ? 1.58 * zoom : zoom * 2.08 * Math.min(1, aspect);
  const shift = plot ? (plot.offset * 61 * aspect) / f : 0;
  return {
    basis,
    eye: first
      ? [eye.x, eye.y, eye.z]
      : [
          (plot?.x ?? 0) - forward[0] * 61 - ca * shift,
          (plot?.y ?? -0.5) - forward[1] * 61,
          (plot?.z ?? 0) - forward[2] * 61 - sa * shift,
        ],
    lens: [f / aspect, f, first ? 0 : 0.16 * Math.min(1, aspect), h],
  };
}
const profiles = {
  cinematic: { pixels: 3840, dpr: 2, lamps: 12, weather: 1.5, shadowMs: 0 },
  low: { pixels: 1024, dpr: 1, lamps: 6, weather: 0.35, shadowMs: 135 },
  medium: { pixels: 1440, dpr: 1.25, lamps: 9, weather: 0.7, shadowMs: 84 },
  high: { pixels: 1920, dpr: 1.5, lamps: 12, weather: 1, shadowMs: 50 },
  ultra: { pixels: 2880, dpr: 2, lamps: 12, weather: 1.35, shadowMs: 0 },
};

export function qualityProfile(quality, limit) {
  return Object.hasOwn(profiles, quality)
    ? profiles[quality]
    : { ...(limit < 1400 ? profiles.low : limit <= 1440 ? profiles.medium : profiles.high), pixels: limit };
}

function context(canvas) {
  const gl = canvas.getContext('webgl2', {
    alpha: true,
    antialias: true,
    preserveDrawingBuffer: false,
    powerPreference: 'high-performance',
  });
  if (!gl) throw Error('WebGL 2 unavailable. Close the preview to continue playing.');
  return gl;
}

export async function mountWorldMesh(signal, canvas, onMaterials, atlas, pack, vistaSource) {
  const gl = context(canvas);
  const programs = await preparePrograms(gl, [
    [shader.solidVertex, shader.solidFragment],
    skinSources,
    [shader.airVertex, shader.airFragment],
    [shader.depthVertex, shader.depthFragment],
    [shader.skyVertex, shader.skyFragment],
    [shader.haloVertex, shader.haloFragment],
    [shader.signalVertex, shader.signalFragment],
    [shader.particleVertex, shader.particleFragment],
    [shader.weatherVertex, shader.weatherFragment],
  ], signal);
  if (!programs || signal.aborted) {
    for (const job of programs ?? []) gl.deleteProgram(job.handle);
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return null;
  }
  return mountMesh(canvas, onMaterials, atlas, pack, vistaSource, programs);
}

export function mountMesh(canvas, onMaterials = () => {}, atlas, pack, vistaSource, prepared = []) {
  const gl = context(canvas);
  const resources = [];
  const multiDraw = gl.getExtension('WEBGL_multi_draw');
  const stats = {
    ...deviceBudget(globalThis.navigator?.deviceMemory, gl.getParameter(gl.MAX_TEXTURE_SIZE)),
    vertexCapacity: 0,
    reusedPoses: 0,
    frames: 0,
    aurora: 0,
    meteor: -1,
    combatCues: 0,
    castCues: 0,
    draws: 0,
    triangles: 0,
    shadowPasses: 0,
    uploadBytes: 0,
    savedBytes: 0,
    visibleCells: 0,
    totalCells: 0,
    quality: 'auto',
    pixelLimit: 1920,
    width: 0,
    height: 0,
    multiDraw: !!multiDraw,
  };
  const selected = [];
  let starts = new Int32Array(0),
    counts = new Int32Array(0);
  const lifetime = new AbortController();
  const own = (object, release) => {
    resources.push(() => release.call(gl, object));
    return object;
  };
  for (const job of prepared) own(job.handle, gl.deleteProgram);
  const program = (vertex, fragment) => {
    const cached = prepared.find((job) => job.vertex === vertex && job.fragment === fragment);
    const handle = cached?.handle ?? own(linkProgram(gl, vertex, fragment), gl.deleteProgram);
    checkLink(gl, handle);
    const names = [
      'basis',
      'lens',
      'eye',
      'night',
      'time',
      'sheets',
      'shadowMap',
      'lamps[0]',
      'lampPower[0]',
      'signalRay',
      'aurora',
      'lodestar',
      'lightCount',
      'anchor',
      'immersed',
      'ghost',
      'shadows',
      'contact',
      'riding',
      'grip',
      'flash',
      'cells',
      'cavern',
      'vistaRange',
      'climate',
      'gust',
      'breeze',
      'weatherDrift',
      'uSeason',
      'coats[0]',
      'coatCount',
      'dayArc',
      'ghostShip',
      'bolt',
      'economy',
      'occlusion',
      'slices[0]',
      'approach',
      'cutawayY',
      'terrainDetail',
      'footprints',
      'trailCentre',
      'air',
      'burst[0]',
      'burstTint[0]',
      'burstCount',
      'joints[0]',
      'skinMap',
      'dye',
      'surface',
      'texelScale',
      'finishParams',
      'planar',
      'optics',
      'forges[0]',
      'lowerCorner',
      'upperCorner',
    ];
    return {
      handle,
      ...Object.fromEntries(names.map((name) => [name, gl.getUniformLocation(handle, name)])),
    };
  };
  const release = () => {
    lifetime.abort();
    for (const drop of resources.splice(0).reverse()) drop();
    gl.getExtension('WEBGL_lose_context')?.loseContext();
  };
  function stream(dynamic) {
    const vao = own(gl.createVertexArray(), gl.deleteVertexArray);
    gl.bindVertexArray(vao);
    const buffer = own(gl.createBuffer(), gl.deleteBuffer);
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    for (let i = 0; i < 3; i++) {
      gl.enableVertexAttribArray(i);
      gl.vertexAttribPointer(i, 3, gl.FLOAT, false, STRIDE * 4, 12 * i);
    }
    let size = 0,
      count = 0;
    return {
      upload(data, start = 0, end = data.length, ranges) {
        count = data.length / STRIDE;
        if (!count) return;
        gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
        if (data.byteLength > size || (stats.pressure && size > 2097152 && data.byteLength < size * 0.35)) {
          stats.vertexCapacity -= size;
          if (!dynamic) {
            gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
            stats.uploadBytes += data.byteLength;
            size = data.byteLength;
            stats.vertexCapacity += size;
            return;
          }
          size = Math.ceil((data.byteLength * (data.byteLength > 1048576 ? 1.25 : 1.75)) / 4096) * 4096;
          stats.vertexCapacity += size;
          gl.bufferData(gl.ARRAY_BUFFER, size, gl.DYNAMIC_DRAW);
          start = 0;
          end = data.length;
          ranges = null;
        }
        if (ranges) {
          for (const row of ranges) {
            gl.bufferSubData(
              gl.ARRAY_BUFFER,
              row.start * data.BYTES_PER_ELEMENT,
              data,
              row.start,
              row.end - row.start,
            );
            stats.uploadBytes += (row.end - row.start) * data.BYTES_PER_ELEMENT;
          }
          return;
        }
        if (end > start) {
          gl.bufferSubData(gl.ARRAY_BUFFER, start * data.BYTES_PER_ELEMENT, data, start, end - start);
          stats.uploadBytes += (end - start) * data.BYTES_PER_ELEMENT;
        }
      },
      draw(groups) {
        if (count) {
          gl.bindVertexArray(vao);
          if (!groups) {
            gl.drawArrays(gl.TRIANGLES, 0, count);
            stats.triangles += count / 3;
            stats.draws++;
          } else if (groups.length) {
            if (multiDraw && starts.length < groups.length) {
              starts = new Int32Array(groups.length * 2);
              counts = new Int32Array(starts.length);
            }
            let run = 0,
              size = 0;
            for (let i = 0; i < groups.length; i++) {
              const { start, count: vertices } = groups[i];
              stats.triangles += vertices / 3;
              if (multiDraw) {
                starts[i] = start;
                counts[i] = vertices;
              } else {
                if (size && start !== run + size) {
                  gl.drawArrays(gl.TRIANGLES, run, size);
                  stats.draws++;
                  size = 0;
                }
                if (!size) run = start;
                size += vertices;
              }
            }
            if (multiDraw) multiDraw.multiDrawArraysWEBGL(gl.TRIANGLES, starts, 0, counts, 0, groups.length);
            else gl.drawArrays(gl.TRIANGLES, run, size);
            stats.draws++;
          }
        }
      },
    };
  }
  try {
    const timer = gpuProbe(gl, own, stats);
    const depth = program(shader.depthVertex, shader.depthFragment);
    const solid = program(shader.solidVertex, shader.solidFragment);
    const sky = program(shader.skyVertex, shader.skyFragment);
    const halos = program(shader.haloVertex, shader.haloFragment);
    const beacon = program(shader.signalVertex, shader.signalFragment);
    const particles = program(shader.particleVertex, shader.particleFragment);
    const weather = program(shader.weatherVertex, shader.weatherFragment);
    const herbs = meadow(gl, { own, program, stats });
    const vista = createVista(gl, { own, program, stats, signal: lifetime.signal }, vistaSource);
    const mirror = waterMirror(gl, own, stats);
    const depthTest = depthCells(gl, { own, program, stats });
    const adaptation = { value: 1, time: 0 };
    let shelter;
    const atmosphere = createAtmosphere(gl, { own, program, stats });
    const skins = createSkinPass(gl, { own, program, stats });
    const bursts = new Float32Array(16),
      burstTints = new Float32Array(12);
    const fxVao = own(gl.createVertexArray(), gl.deleteVertexArray);
    const fxBuffer = own(gl.createBuffer(), gl.deleteBuffer);
    gl.bindVertexArray(fxVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, fxBuffer);
    for (let i = 0; i < 3; i++) {
      gl.enableVertexAttribArray(i);
      gl.vertexAttribPointer(i, i === 2 ? 2 : 3, gl.FLOAT, false, 32, i * 12);
    }
    const horse = stream(true);
    const hands = stream(true);
    let previousHands = null,
      previousMount = null;
    const doors = stream(true);
    const preview = stream(true);
    const windows = stream(true);
    const marks = stream(true);
    let markMesh, panelMesh;
    let placement,
      previewActive = false;
    const terrain = stream(false),
      actors = stream(true);
    const sheets = own(bindMaterials(gl, stats.materialSize), gl.deleteTexture);
    const filtering = materialFiltering(gl, sheets);
    const contact = own(gl.createTexture(), gl.deleteTexture);
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, contact);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.R8, 256, 256);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    const cells = own(gl.createTexture(), gl.deleteTexture);
    const occlusion = own(gl.createTexture(), gl.deleteTexture);
    gl.activeTexture(gl.TEXTURE4);
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, occlusion);
    gl.texStorage3D(gl.TEXTURE_2D_ARRAY, 1, gl.R8, 48, 48, STATIC_SLICES + MAX_CARRIED);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.activeTexture(gl.TEXTURE3);
    gl.bindTexture(gl.TEXTURE_2D, cells);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, 64, 64);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    const shadow = own(gl.createTexture(), gl.deleteTexture),
      fbo = own(gl.createFramebuffer(), gl.deleteFramebuffer);
    const mapSize = stats.shadowSize;
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, shadow);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.DEPTH_COMPONENT24, mapSize, mapSize);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_FUNC, gl.LEQUAL);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, shadow, 0);
    gl.drawBuffers([gl.NONE]);
    gl.readBuffer(gl.NONE);
    const hasShadow = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    let dirty = true,
      lamps = [],
      anchor = [0, 0, 0],
      width = 0,
      height = 0,
      limit = 1920,
      quality = qualityProfile('auto', limit),
      previousTerrain,
      lastCutaway = Infinity,
      shadowDue = 0,
      shadowChanged = false;
    const coats = new Float32Array(32);
    const lampData = new Float32Array(12 * 4);
    const lampPower = new Float32Array(12);
    const signalRay = new Float32Array(4);
    const forges = new Float32Array(16);
    let airField;
    const slices = new Float32Array(12);
    let mobileShadow;
    let driftX = 0,
      driftZ = 0,
      lastWind = 0;
    let underground = false,
      groups;
    let baseContact,
      footprintKey = '';
    const contactData = new Uint8Array(256 * 256),
      stampFoot = contactPainter(contactData);
    function setScene(model, mesh) {
      atmosphere.setScene(model, mesh);
      herbs.scene(model, mesh);
      vista?.scene(model);
      mirror.scene(model, mesh.field);
      depthTest.reset();
      shelter = mesh.field;
      airField = mesh.air?.field;
      baseContact = mesh.contact;
      footprintKey = '';
      // Studio drafts reuse their typed array in place. The previous bytes
      // are already gone in that case, so upload the entire occupied span.
      const { start, end } = changedRange(
        previousTerrain?.buffer === mesh.data.buffer ? null : previousTerrain,
        mesh.data,
      );
      terrain.upload(mesh.data, start, end);
      if (previousTerrain && mesh.data.length <= previousTerrain.length)
        stats.savedBytes += mesh.data.byteLength - (end - start) * Float32Array.BYTES_PER_ELEMENT;
      previousTerrain = mesh.data;
      groups = mesh.groups;
      stats.totalCells = groups?.length ?? 0;
      if (mesh.shade) {
        gl.activeTexture(gl.TEXTURE4);
        gl.bindTexture(gl.TEXTURE_2D_ARRAY, occlusion);
        gl.texSubImage3D(
          gl.TEXTURE_2D_ARRAY,
          0,
          0,
          0,
          0,
          48,
          48,
          mesh.lamps.length,
          gl.RED,
          gl.UNSIGNED_BYTE,
          mesh.shade,
        );
      }
      underground = !!model.underground;
      if (mesh.field) {
        gl.activeTexture(gl.TEXTURE3);
        gl.bindTexture(gl.TEXTURE_2D, cells);
        gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 64, 64, gl.RGBA, gl.UNSIGNED_BYTE, mesh.field);
      }
      if (mesh.contact) {
        gl.activeTexture(gl.TEXTURE2);
        gl.bindTexture(gl.TEXTURE_2D, contact);
        gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 256, 256, gl.RED, gl.UNSIGNED_BYTE, mesh.contact);
      }
      dirty = true;
      lamps = mesh.lamps.map((l) => ({ ...l }));
      mobileShadow = carriedShadows(model);
      anchor = [model.ox, model.height / 7, model.oz];
    }
    function setActors(mesh, people) {
      skins.set(mesh);
      actors.upload(mesh.data, mesh.dirtyStart, mesh.dirtyEnd, mesh.ranges);
      if (baseContact && people) {
        const key = people
          .map((m) =>
            [m.x, m.y, m.z, m.mounted, m.ghost, m.body, m.dir, !!m.stride, !!m.seat, m.seating != null].join(
              '/',
            ),
          )
          .join('|');
        if (key !== footprintKey) {
          footprintKey = key;
          contactData.set(baseContact);
          for (const m of people) actorContact(stampFoot, m);
          gl.activeTexture(gl.TEXTURE2);
          gl.bindTexture(gl.TEXTURE_2D, contact);
          gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 256, 256, gl.RED, gl.UNSIGNED_BYTE, contactData);
        }
      }
      if (mesh.dirtyStart == null || mesh.dirtyEnd > mesh.dirtyStart || !mesh.count) shadowChanged = true;
    }
    function setDoors(mesh) {
      doors.upload(mesh.data, mesh.dirtyStart, mesh.dirtyEnd);
      if (mesh.boatsChanged) shadowChanged = true;
      else dirty = true;
    }
    function resize() {
      const ratio = Math.min(
        quality.dpr,
        window.devicePixelRatio || 1,
        quality.pixels / Math.max(canvas.clientWidth, canvas.clientHeight, 1),
      );
      width = Math.max(1, Math.round(canvas.clientWidth * ratio));
      height = Math.max(1, Math.round(canvas.clientHeight * ratio));
      stats.width = width;
      stats.height = height;
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
      }
    }
    function render(view, actorWorld) {
      const measured = timer?.begin();
      try {
        drawFrame(view, actorWorld);
      } finally {
        if (measured) timer.end();
      }
    }
    function drawFrame(view, actorWorld) {
      const { first, night, eye, time = 0, dead } = view;
      stats.frames++;
      const polar = first && !underground && !dead && night > 0.2 ? view.aurora : null;
      stats.aurora = polar?.[0] ?? 0;
      stats.meteor = polar?.[2] ?? -1;
      const cutaway = Number.isFinite(view.cutawayY) ? view.cutawayY : 10000;
      if (cutaway !== lastCutaway) dirty = true;
      lastCutaway = cutaway;
      if (!width) resize();
      const cam = cameraFrame(
        view.flight?.lift ? { ...view, ...flightCamera(view, view.flight) } : view,
        width,
        height,
      );
      gl.enable(gl.DEPTH_TEST);
      const { rain = 0, snow = 0, haze = 0, sunset = 0, storm = 0 } = view.climate ?? {};
      const pressure = gpuEnvelope(stats, globalThis.navigator?.deviceMemory);
      const low = quality.pixels < 1400 || (pressure && stats.quality === 'auto');
      stats.anisotropy = filtering(stats.quality, low || stats.easeMirrors);
      // A low prevailing breeze eases into weather arriving from a front.
      const wx = view.climate?.windX ?? 0,
        wz = view.climate?.windY ?? 0;
      const base = view.climate?.sharedWeather && view.climate?.windX != null
        ? 0 : Math.max(0, 1 - Math.hypot(wx, wz));
      const bx = 0.91 * base + wx,
        bz = 0.414 * base + wz;
      const gust = view.still ? 0 : 0.45 + rain + storm + snow * 0.38;
      // Integrate travel instead of multiplying an absolute page clock
      // by changing wind speed. The particle grid repeats every 19 tiles.
      const distance =
        Math.min(0.25, Math.max(0, (time - lastWind) / 1000)) * gust * (rain > 0 ? 1.27 : 0.29);
      lastWind = time;
      driftX = (driftX + bx * distance) % 19;
      driftZ = (driftZ + bz * distance) % 19;
      const bolt =
        view.flashes && !view.still
          ? Math.max(
              view.fxFlash ?? 0,
              !view.climate?.sharedWeather && storm > 0.7
                ? Math.max(0, 1 - Math.abs((time % 14700) - 8400) / 360) * 0.38 : 0,
            )
          : 0;
      const values = [rain, snow, haze, sunset];
      if (hasShadow && (dirty || (shadowChanged && time >= shadowDue)) && night < 0.995 && !underground) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
        gl.viewport(0, 0, mapSize, mapSize);
        gl.clear(gl.DEPTH_BUFFER_BIT);
        gl.useProgram(depth.handle);
        gl.uniform3fv(depth.anchor, anchor);
        gl.uniform1i(depth.sheets, 0);
        gl.uniform1f(depth.cutawayY, cutaway);
        terrain.draw();
        doors.draw();
        actors.draw();
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        stats.shadowPasses++;
        shadowDue = time + Math.max(quality.shadowMs, pressure ? 150 : 0);
        shadowChanged = false;
        dirty = false;
      }
      gl.viewport(0, 0, width, height);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      const carried = mobileShadow ? Math.min(MAX_CARRIED, view.lanterns?.length ?? 0) : 0;
      const watch = !underground && first && !view.dead && night > 0.24 ? view.watchLight : 0;
      forges.fill(-1);
      stats.forgeCount = Math.min(4, view.forges?.length ?? 0);
      stats.forgePower = 0;
      for (let i = 0; i < stats.forgeCount; i++) {
        const h = view.forges[i];
        forges.set([h.x, h.y, h.z, h.power], i * 4);
        stats.forgePower += h.power;
      }
      const stationary = selectLights(
        lamps,
        first ? eye : { x: 0, y: 0, z: 0 },
        cutaway,
        quality.lamps - carried,
        watch,
        actorWorld,
        anchor,
        shelter,
        view.forges,
      );
      const count = stationary + carried;
      signalRay.fill(0);
      const sweep =
        watch &&
        stationary &&
        lamps[0].serial === watch &&
        sweepPath(lamps[0], shelter, airField, view, signalRay);
      stats.signalRange = signalRay[2];
      stats.activeLights = count;
      for (let i = 0; i < stationary; i++) {
        const l = lamps[i];
        lampPower[i] = l.covered ? -l.strength : l.strength;
        slices[i] = l.index ?? 0;
        const hearth = l.hearth || l.forgePower != null;
        lampData.set([l.x, l.y, l.z, l.y <= cutaway ? (hearth ? 0.125 : +l.magic) : -1], i * 4);
      }
      for (let i = 0; i < carried; i++) {
        const source = view.lanterns[i];
        const pos = view.playerEye;
        const lamp = source.self && pos ? { x: pos.x, y: pos.y - 0.68, z: pos.z } : source;
        const slice = STATIC_SLICES + i;
        slices[stationary + i] = slice;
        lampPower[stationary + i] = 1;
        lampData.set([lamp.x, lamp.y, lamp.z, lamp.y <= cutaway ? 0 : -1], (stationary + i) * 4);
        const shade = mobileShadow(i, lamp);
        if (shade) {
          gl.activeTexture(gl.TEXTURE4);
          gl.bindTexture(gl.TEXTURE_2D_ARRAY, occlusion);
          gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, 0, 0, slice, 48, 48, 1, gl.RED, gl.UNSIGNED_BYTE, shade);
          stats.uploadBytes += shade.byteLength;
        }
      }
      stats.weatherScale = weatherBudget(stats, quality.weather);
      atmosphere.frame(view, quality, stats.weatherScale);
      const burstCount = view.still || !view.flashes ? 0 : Math.min(4, view.fx?.bursts?.length ?? 0);
      for (let i = 0; i < burstCount; i++) {
        const { x, y, z, power, color } = view.fx.bursts[i];
        bursts.set([x, y, z, power], i * 4);
        burstTints.set([((color >> 16) & 255) / 255, ((color >> 8) & 255) / 255, (color & 255) / 255], i * 3);
      }
      let reflected = null,
        plane = null;
      const coatCount = sampleCoats(coats, view, shelter, underground, actorWorld);
      const exposure = adaptEyes(adaptation, view, shelter, underground, lamps);
      stats.exposure = exposure;
      const vistaRange = vista?.frame(view, low || view.horizon === false ? 0 : quality.pixels) ?? 0;
      function usePass(pass) {
        const camera = reflected ?? cam;
        gl.useProgram(pass.handle);
        gl.uniform1i(pass.planar, reflected || plane == null ? 2 : 8);
        gl.uniform3f(pass.optics, plane ?? 0, reflected ? 2 : plane == null ? 0 : 1, exposure);
        gl.uniformMatrix3fv(pass.basis, false, camera.basis);
        gl.uniform3fv(pass.eye, camera.eye);
        gl.uniform3fv(pass.anchor, anchor);
        gl.uniform4fv(pass.lens, cam.lens);
        gl.uniform4fv(pass['lamps[0]'], lampData);
        if (pass['forges[0]']) gl.uniform4fv(pass['forges[0]'], forges);
        if (pass['lampPower[0]']) gl.uniform1fv(pass['lampPower[0]'], lampPower);
        if (pass.signalRay) gl.uniform4fv(pass.signalRay, signalRay);
        if (pass.aurora) {
          if (polar) gl.uniform4fv(pass.aurora, polar);
          else gl.uniform4f(pass.aurora, 0, 0, -1, 0);
        }
        if (pass.lodestar && polar) {
          if (view.lodestar) gl.uniform4fv(pass.lodestar, view.lodestar);
          else gl.uniform4f(pass.lodestar, 0, 0, 0, 0);
        }
        gl.uniform1i(pass.lightCount, count);
        gl.uniform1i(pass.sheets, 0);
        gl.uniform1i(pass.contact, 2);
        gl.uniform2f(pass.approach, view.flight?.lift || 0, eye?.y ?? 0);
        gl.uniform1i(pass.riding, 0);
        gl.uniform1f(pass.cutawayY, cutaway);
        gl.uniform4fv(pass.flash, (view.flashes && !view.still && view.fx?.light) || [0, 0, 0, 0]);
        gl.uniform1i(pass.shadowMap, 1);
        gl.uniform1i(pass.immersed, +first);
        gl.uniform1i(pass.ghost, +!!dead);
        gl.uniform1i(pass.shadows, +(hasShadow && !underground));
        gl.uniform1i(pass.cells, 3);
        gl.uniform1i(pass.occlusion, 4);
        gl.uniform1fv(pass['slices[0]'], slices);
        gl.uniform1i(pass.cavern, +underground);
        gl.uniform1f(pass.vistaRange, reflected ? 0 : vistaRange);
        gl.uniform1i(pass.economy, +low);
        gl.uniform4fv(pass.climate, values);
        gl.uniform1f(pass.gust, gust);
        gl.uniform2f(pass.weatherDrift, driftX, driftZ);
        gl.uniform2f(pass.uSeason, view.climate?.seasonPhase ?? 0, view.climate?.seasonStrength ?? 0);
        gl.uniform1f(pass.dayArc, view.climate?.dayArc ?? 0);
        if (pass.ghostShip) {
          const ship = view.ghostShip;
          if (ship) gl.uniform4fv(pass.ghostShip, ship);
          else gl.uniform4f(pass.ghostShip, 0, 0, 0, 0);
        }
        gl.uniform2f(pass.breeze, bx, bz);
        gl.uniform1f(pass.bolt, bolt);
        gl.uniform1f(pass.night, night);
        gl.uniform1f(pass.time, view.still ? 0 : time / 1000);
        atmosphere.bind(pass);
        gl.uniform1i(pass.coatCount, coatCount);
        if (coatCount && pass['coats[0]']) gl.uniform4fv(pass['coats[0]'], coats, 0, coatCount * 4);
        gl.uniform1i(pass.burstCount, burstCount);
        if (burstCount) {
          gl.uniform4fv(pass['burst[0]'], bursts);
          gl.uniform3fv(pass['burstTint[0]'], burstTints);
        }
      }
      if (first && vistaRange) vista.draw(usePass);
      if (first && !low && !stats.easeMirrors && !view.flight?.lift) {
        plane = mirror.draw(
          cam,
          groups,
          cutaway,
          width,
          height,
          atmosphere.wetness,
          (reflectedCam, level, surfaces) => {
            reflected = reflectedCam;
            plane = level;
            usePass(solid);
            terrain.draw(surfaces);
            doors.draw();
            skins.draw(usePass, actors, solid);
            reflected = null;
          },
          time,
          quality.shadowMs,
        );
      }
      usePass(solid);
      const cellsInView = first && groups ? visibleGroups(groups, cam, selected, cutaway) : null;
      stats.visibleCells = cellsInView?.length ?? stats.totalCells;
      terrain.draw(depthTest.filter(cellsInView, cam, cutaway));
      depthTest.issue(cellsInView, cam);
      gl.useProgram(solid.handle);
      doors.draw();
      skins.draw(usePass, actors, solid);
      if (view.panel) {
        if (panelMesh !== view.panel) windows.upload(view.panel.data);
        windows.draw();
      }
      panelMesh = view.panel;
      if (view.marks?.data?.length) {
        if (markMesh !== view.marks) marks.upload(view.marks.data);
        marks.draw();
      }
      markMesh = view.marks;
      if (first && view.horse) {
        gl.uniform1i(solid.riding, 1);
        if (previousMount !== view.horse) {
          horse.upload(view.horse.data);
          previousMount = view.horse;
        }
        horse.draw();
      }
      if (first && view.gesture) {
        gl.uniform1i(solid.riding, 2);
        // A held object uses one cached mesh. Camera motion only changes
        // the grip offset, independent of world-space targeting.
        gl.uniform3f(
          solid.grip,
          view.step?.sway ?? 0,
          view.step?.lift ?? 0,
          Math.max(0.52, Math.min(1.18, 1.57 / cam.lens[1], 0.96 / cam.lens[0])),
        );
        if (previousHands !== view.gesture) {
          hands.upload(view.gesture.data);
          previousHands = view.gesture;
        }
        hands.draw();
      }
      // The sky triangle is at depth 1. Opaque land, roofs and actors
      // can reject its fragments before cloud or aurora evaluation.
      if (first) {
        gl.depthFunc(gl.LEQUAL);
        gl.bindVertexArray(null);
        usePass(sky);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        stats.draws++;
        stats.triangles++;
        gl.depthFunc(gl.LESS);
      }
      if (previewActive) {
        // Opaque world geometry still occludes the draft. The draft must
        // never write depth, occlude particle effects or cast a shadow.
        usePass((placement ??= program(shader.solidVertex, shader.placementFragment)));
        gl.depthMask(false);
        gl.enable(gl.BLEND);
        gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
        preview.draw();
        gl.disable(gl.BLEND);
        gl.blendFunc(gl.ONE, gl.ZERO);
        gl.depthMask(true);
      }
      herbs.draw(view, usePass, low);
      atmosphere.draw(usePass);
      const points = view.fx?.data;
      stats.combatCues = view.fx?.combatCues ?? 0;
      stats.castCues = view.fx?.castCues ?? 0;
      const instances =
        first && !view.still
          ? Math.floor(stats.weatherScale * (underground ? 190 : rain * 2200 + snow * 1200))
          : 0;
      if (stationary || points?.length || instances) {
        gl.bindVertexArray(null);
        gl.depthMask(false);
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.ONE, gl.ONE);
        if (instances) {
          usePass(weather);
          gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, instances);
          stats.draws++;
        }
        if (stationary) {
          usePass(halos);
          gl.drawArrays(gl.POINTS, 0, stationary);
          stats.draws++;
        }
        if (sweep) {
          usePass(beacon);
          gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
          stats.draws++;
          stats.triangles += 2;
        }
        if (points?.length) {
          usePass(particles);
          gl.bindVertexArray(fxVao);
          gl.bindBuffer(gl.ARRAY_BUFFER, fxBuffer);
          gl.bufferData(gl.ARRAY_BUFFER, points, gl.STREAM_DRAW);
          stats.uploadBytes += points.byteLength;
          stats.draws++;
          gl.drawArrays(gl.POINTS, 0, points.length / 8);
        }
        gl.disable(gl.BLEND);
        gl.depthMask(true);
      }
    }
    upgradeMaterials(gl, sheets, lifetime.signal, atlas, pack, stats.materialSize)
      .catch(() => 0)
      .then((n) => {
        if (!lifetime.signal.aborted) onMaterials(n);
      });
    return {
      stats,
      setScene,
      setActors,
      setDoors,
      render,
      resize,
      release,
      setPreview(mesh) {
        previewActive = !!mesh?.data?.length;
        preview.upload(mesh?.data ?? []);
      },
      clearScene() {
        skins.clear();
        depthTest.reset();
        herbs.scene(null);
        vista?.scene(null);
        mirror.scene({});
        shelter = null;
        previewActive = false;
        previousTerrain = baseContact = groups = null;
        selected.length = 0;
        lamps = [];
        airField = null;
        mobileShadow = null;
        markMesh = null;
        for (const layer of [terrain, actors, doors, preview, marks]) layer.upload([]);
        stats.visibleCells = stats.totalCells = 0;
        stats.aurora = 0;
        stats.meteor = -1;
        stats.combatCues = stats.castCues = 0;
        dirty = true;
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      },
      setQuality(mode) {
        stats.easeActors = stats.easeMirrors = false;
        stats.quality = Object.hasOwn(profiles, mode) ? mode : 'auto';
        quality = qualityProfile(stats.quality, limit);
        dirty = true;
        resize();
      },
      setLimit(pixels) {
        stats.pixelLimit = limit = pixels;
        if (stats.quality === 'auto') {
          quality = qualityProfile('auto', limit);
          resize();
        }
      },
    };
  } catch (error) {
    release();
    throw error;
  }
}
