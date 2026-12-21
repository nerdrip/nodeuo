// Build the real client geometry and WebGL shaders into the authenticated
// admin bundle. No connection to a game session, world mutation or Pixi app.
import { mountMesh, cameraFrame } from '../../../client/src/renderer/diorama-gl.js';
import { createGeometry, STRIDE } from '../../../client/src/renderer/diorama-geometry.js';
import { rig } from '../../../client/src/renderer/diorama-craft.js';
import { drawModel } from '../../../client/src/renderer/diorama-model-kit.js';
import { prepareRig, socketPoint, drawRig } from '../../../client/src/renderer/diorama-rig.js';
import { jointLinks } from '../../../client/src/renderer/diorama-rig-motion.js';
import { bindEquipment } from '../../../client/src/renderer/diorama-hand-model.js';
import { drawLife, sampleFigure, drawFigures } from '../../../client/src/renderer/diorama-life.js';
import {
  buildingHints,
  drawBuildings,
  sampleBuilding,
} from '../../../client/src/renderer/diorama-buildings.js';
import { drawPaths } from '../../../client/src/renderer/diorama-ground.js';
import { buildHousedataAccessor } from '../../../client/src/shared/housedata.js';
import { staticEntry } from '../../../client/src/shared/tiledata.js';
import { FLAG_WEARABLE } from '../../../client/src/shared/tiledata-flags.js';
import { localExhibit } from '../../../client/src/renderer/diorama-exhibits.js';
import { locationScene } from './model-sites.js';

export async function previewSite(site, signal) {
  if (!site) return null;
  const [art, house] = await Promise.all([previewArt(), asset('housedata').catch(() => null)]);
  const roles = buildHousedataAccessor(house);
  return locationScene(site, { ...art, houseRole: roles?.roleFor, doorPiece: roles?.doorPiece }, signal);
}

const origin = { ox: 0, oz: 0, height: 0 };
const center = { x: 0, y: 0, z: 0, dir: 4 };
const assets = new Map();
let effectiveTiles;
async function effectiveArt() {
  const [tiledata, overrides] = await Promise.all([
    asset('tiledata'),
    fetch('/api/assets/editor/overrides', { cache: 'no-store' }).then(async (res) => {
      if (!res.ok) throw Error('Could not read the custom artwork layer.');
      return (await res.json()).value;
    }),
  ]);
  // This cache belongs only to the preview. Match the client's metadata
  // overlay without loading Pixi, individual PNGs or animation frames.
  for (const [id, row] of Object.entries(overrides?.static ?? {})) {
    if (/^\d+$/.test(id) && Number(id) <= 65535 && row?.metadata)
      tiledata.statics[id] = { ...tiledata.statics[id], ...row.metadata };
  }
  return { tiledata, blueprints: overrides?.multi };
}
async function asset(name) {
  if (!assets.has(name))
    assets.set(
      name,
      fetch('/assets/' + name + '.json')
        .then((res) => {
          if (!res.ok) throw Error('Missing local ' + name + '.json.');
          return res.json();
        })
        .catch((e) => {
          assets.delete(name);
          throw e;
        }),
    );
  return assets.get(name);
}
let access;
function previewArt() {
  return (effectiveTiles ??= effectiveArt().catch((error) => {
    effectiveTiles = null;
    throw error;
  }));
}
export async function fittingLayer(id) {
  const { tiledata } = await previewArt();
  const row = staticEntry(tiledata, id);
  if (
    !(row?.flags & FLAG_WEARABLE) ||
    !Number.isInteger(row.layer) ||
    row.layer < 1 ||
    row.layer > 24 ||
    row.layer === 15
  )
    return 0;
  return row.layer;
}
function fitEquipment(g, record, { body, layer }, pose, art, stock) {
  const person = {
    ...center,
    body,
    serial: 4,
    equipment: new Map([
      [11, { itemId: 0x203b }],
      [layer, { itemId: record.id }],
    ]),
  };
  const actor = {
    ...sampleFigure(person, { player: person }, art, origin),
    ...pose,
    detailTier: 3,
    refine: true,
    portrait: true,
  };
  if (!stock)
    bindEquipment(actor, {
      [record.variant === 'outfit' ? 'outfit' : 'equipment']: new Map([[record.id, record]]),
    });
  drawFigures(g, [actor]);
}
async function drawStock(g, kind, id, pose) {
  if (kind === 'body') {
    const actor = { ...center, body: id, serial: 1, name: pose.name, visualKey: pose.visualKey };
    drawFigures(g, [
      { ...sampleFigure(actor, {}, {}, origin), ...pose, detailTier: 3, refine: true, portrait: true },
    ]);
    return;
  }
  const [{ tiledata, blueprints }, housedata, multis] = await Promise.all([
    previewArt(),
    asset('housedata').catch(() => null),
    kind === 'multi' ? asset('multi') : null,
  ]);
  if (!access) access = buildHousedataAccessor(housedata);
  const local = {
    tiledata,
    housedata,
    houseRole: access?.roleFor,
    doorPiece: access?.doorPiece,
    multiTiles: (i) => blueprints?.[i]?.components ?? multis?.multis?.[i],
  };
  const scene = { ...origin, houses: [], objects: [], ground: [], half: 18 };
  if (kind === 'multi') {
    const house = sampleBuilding({ ...center, multiId: id }, local, origin);
    if (!house) {
      const tiles = local.multiTiles(id);
      if (tiles?.length && tiles.every(t => !t?.id || t?.visible === false))
        throw Error('This blueprint contains only a footprint or hidden fixtures. Inspect it in 2D artwork.');
      throw Error('No matching multi in local assets.');
    }
    scene.houses.push(house);
  } else {
    const row = staticEntry(tiledata, id);
    if (!row) throw Error('No local static for this ID.');
    scene.objects.push({
      ...center,
      id,
      ...buildingHints(id, local),
      exhibit: localExhibit(id, row),
      name: row.name?.toLowerCase(),
      layer: row.layer,
      height: row.height,
      flags: row.flags,
    });
  }
  const handled = drawBuildings(g, scene);
  drawPaths(g, scene, handled);
  drawLife(g, scene, handled);
  return scene.houses[0]?.boat === true;
}

// A small freestanding platform. Brass marks indicate the horizontal axes.
// Preserve the model's pivot. Fit its bounds once when a new model is opened.
function dais(g, y) {
  g.cone(0, y - 0.48, 0, 2.4, 2.4, 0.15, 0x646869, 32, 1, 4);
  g.cone(0, y - 0.33, 0, 2.22, 2.18, 0.24, 0x39464a, 32, 1, 4);
  g.cone(0, y - 0.12, 0, 2.24, 2.24, 0.048, 0xc79954, 32, 1, 16);
  g.cone(0, y - 0.072, 0, 2.19, 2.19, 0.069, 0x788385, 32, 1, 11);
  for (let i = 0; i < 32; i++) {
    const angle = (Math.PI * i) / 16;
    const mark = (a, r) => [Math.cos(a) * r, y, Math.sin(a) * r];
    g.quad(
      mark(angle, 1.88),
      mark(angle + 0.196, 1.88),
      mark(angle + 0.196, 1.92),
      mark(angle, 1.92),
      0xc9a76b,
      1,
      16,
    );
    g.face(
      mark(angle - 0.022, 2.1),
      mark(angle + 0.022, 2.1),
      mark(angle, i % 4 ? 1.95 : 1.55),
      0xebc577,
      1,
      16,
    );
  }
  g.box(0, y - 0.6, 0, 36, 0.12, 36, 0x344246, 1, 11);
  for (let i = 0; i < 16; i++) {
    const a = (i * Math.PI) / 8 - 0.11,
      x = Math.sin(a) * 9,
      z = Math.cos(a) * 9;
    const r = rig(g, x, y, z, a + Math.PI);
    r.taper(0, -0.48, 0, 1.1, 1.1, 0.81, 0.81, 4.2, 0x566162, 4, 8);
    r.taper(0, 3.72, 0, 0.97, 0.97, 0.97, 0.97, 0.35, 0x6d7070, 4, 8);
    r.taper(0, 4.07, 0, 1.1, 1.1, 0, 0, 1.84, 0x444f57, 6, 8);
    r.taper(0, 4.07, 0, 0.91, 0.91, 0.91, 0.91, 0.14, 0xc09c6d, 16, 8);
    r.block(0, 1.3, 0.904, 0.23, 1.01, 0.07, 0xffbd6e, 9);
    r.block(0, 1.23, 0.92, 0.42, 0.09, 0.19, 0x64646a, 4);
    r.taper(0, 2.31, 0.904, 0.115, 0.035, 0, 0, 0.24, 0xffbd6e, 9, 4);
    const parapet = rig(
      g,
      Math.sin(a + Math.PI / 16) * 8.83,
      y,
      Math.cos(a + Math.PI / 16) * 8.83,
      a + Math.PI / 16,
    );
    parapet.block(0, -0.48, 0, 2.57, 1.36, 0.5, 0x49575b, 4);
    parapet.block(0, 0.88, 0, 2.61, 0.14, 0.56, 0x697074, 4);
    for (const dx of [-0.72, 0, 0.72]) parapet.block(dx, 1.02, 0, 0.43, 0.31, 0.52, 0x697074, 4);
  }
}
function bounds(data) {
  const lo = [Infinity, Infinity, Infinity],
    hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < data.length; i += STRIDE)
    for (let k = 0; k < 3; k++) {
      lo[k] = Math.min(lo[k], data[i + k]);
      hi[k] = Math.max(hi[k], data[i + k]);
    }
  return { lo, hi, size: hi.map((n, i) => n - lo[i]) };
}
export function createPreview(canvas, onError) {
  let camera;
  let frame = 0,
    token = 0,
    drag,
    ready = false,
    night = 0.56,
    stageMode = '',
    stageKey,
    stageFit,
    stagePivot,
    stageY,
    climateTimer,
    pivot = 1.3,
    portrait = false,
    portraitScale = 1,
    zoom = 1,
    framing = 1,
    frameKey,
    yaw = -0.48,
    pitch = -0.235;
  const gpu = mountMesh(canvas, schedule);
  gpu.setLimit(1500);
  function schedule() {
    if (!frame)
      frame = requestAnimationFrame(() => {
        frame = 0;
        if (!ready) return;
        const distance = portrait ? 0.87 * portraitScale : 4.75 / framing;
        const d = (distance / zoom) * Math.max(1, canvas.clientHeight / canvas.clientWidth);
        const eye = {
          x: -d * Math.sin(yaw) * Math.cos(pitch),
          y: (portrait ? 1.46 * portraitScale : pivot) - d * Math.sin(pitch),
          z: d * Math.cos(yaw) * Math.cos(pitch),
        };
        const time = performance.now();
        const combat = stageMode === 'combat',
          rain = stageMode === 'rain';
        camera = {
          ...cameraFrame(
            { first: true, eye, yaw, pitch, zoom: 1 },
            canvas.clientWidth,
            canvas.clientHeight,
          ),
          width: canvas.clientWidth,
          height: canvas.clientHeight,
        };
        gpu.render({
          first: true,
          eye,
          yaw,
          pitch,
          zoom: 1,
          night,
          time,
          climate: rain
            ? { rain: 0.92, haze: 0.25, storm: 0.7 }
            : stageMode === 'snow'
              ? { snow: 0.88, haze: 0.38 }
              : undefined,
          flashes: combat,
          fxFlash: combat ? Math.max(0, 1 - (time % 2400) / 380) * 0.36 : 0,
        });
        if ((rain || combat || stageMode === 'snow') && !climateTimer)
          climateTimer = setTimeout(() => {
            climateTimer = null;
            schedule();
          }, 45);
      });
  }
  const observer = new ResizeObserver(() => {
    gpu.resize();
    schedule();
  });
  observer.observe(canvas);
  canvas.onpointerdown = (e) => {
    canvas.setPointerCapture(e.pointerId);
    drag = { x: e.clientX, y: e.clientY, yaw, pitch };
  };
  canvas.onpointermove = (e) => {
    if (!drag) return;
    yaw = drag.yaw + (e.clientX - drag.x) * 0.009;
    pitch = Math.max(-1.43, Math.min(0.13, drag.pitch + (e.clientY - drag.y) * 0.007));
    schedule();
  };
  canvas.onlostpointercapture = () => {
    drag = null;
  };
  function zoomBy(factor) {
    zoom = Math.max(0.4, Math.min(2.4, zoom * factor));
    schedule();
  }
  canvas.onwheel = (e) => {
    e.preventDefault();
    zoomBy(e.deltaY > 0 ? 0.92 : 1.09);
  };
  canvas.onkeydown = (e) => {
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') yaw += e.key === 'ArrowRight' ? 0.2 : -0.2;
    else if (e.key === '+' || e.key === '-') zoomBy(e.key === '+' ? 1.1 : 0.91);
    else return;
    e.preventDefault();
    schedule();
  };
  canvas.onwebglcontextlost = () => {
    ready = false;
    onError('Graphics context lost. Reload this page.');
  };
  const draft = createGeometry(8000),
    pedestal = createGeometry(4000);
  let mannequin;
  let previousRig = false,
    previousSite;
  async function show(record, stock, phase, guides = false, fitting = null, context = {}) {
    const nonce = ++token;
    // Keep room for the same detailed anatomy, clothing and hair as the
    // in-game portrait, even when the override mesh is close to its limit.
    const g = fitting ? (mannequin ??= createGeometry(70000)) : stock ? createGeometry(70000) : draft;
    g.reset();
    const pose =
      phase === 'idle' ? {} : { frame: 4, frames: 8, action: phase, stride: phase === 'walk' ? 0.26 : 0 };
    try {
      const { site, ...controls } = context;
      Object.assign(pose, controls);
      const prepared =
        !stock && record.shape === 'glb' && record.mesh?.rig
          ? prepareRig(record, { ...center, ...pose })
          : null;
      let ship = false;
      if (record.variant === 'outfit' && fitting) {
        // The procedural garment has no standalone mesh. Measure the
        // complete fitted mannequin shown by the character renderer.
        const art = await previewArt();
        if (nonce !== token) return;
        fitEquipment(g, record, fitting, pose, art, stock);
      } else if (stock) ship = await drawStock(g, record.kind, record.id, pose);
      else if (prepared) drawRig(g, prepared);
      else drawModel(g, record, { ...center, ...pose });
      if (token !== nonce) return;
      if (!g.count && !(stock && fitting)) throw Error('No standalone 3D model for this ID.');
      if (g.full) throw Error('This multi exceeds the preview geometry budget.');
      const count = g.count;
      // Report the dimensions and cost of the mesh alone. The mannequin
      // uses the client's actual grip and head joints and is never saved.
      let modelSize;
      if (fitting && record.variant !== 'outfit') {
        if (g.count) modelSize = bounds(g.finish().data).size;
        const art = await previewArt().catch(() => ({}));
        if (nonce !== token) return;
        g.reset();
        fitEquipment(g, record, fitting, pose, art, stock);
      }
      const { data } = g.finish();
      const visibleCount = g.count;
      const { lo, hi, size } = bounds(data);
      // Keep relative scale legible when changing the slider, with a second
      // fit for unusually large pieces that would otherwise fill the camera.
      const reach = stock
        ? 0
        : 2 * Math.max(Math.abs(lo[0]), Math.abs(hi[0]), Math.abs(lo[2]), Math.abs(hi[2]));
      let fit = Math.min(2.8 / Math.max(0.01, ...size, hi[1], reach), 1.03);
      // Move closer for small meshes and low, wide silhouettes. Hold the
      // distance during transforms so scale and anchor edits are visible.
      const key = stock ? 'default-' + (fitting?.layer ?? 0) : (fitting?.layer ?? record.shape);
      const closeFit =
        fitting && !stock && modelSize && Math.max(...modelSize) <= 0.72 && Math.abs(record.lift) < 0.3;
      if (key !== frameKey) {
        frameKey = key;
        const wide = Math.max(size[0], size[2], reach);
        framing = Math.max(1, Math.min(3.2, 2.45 / (size[1] * fit), 3.95 / (wide * fit)));
        if (closeFit) framing = fitting.layer === 6 ? 2.9 : 1.75;
      }
      let y = Math.min(0, lo[1] * fit) - 0.005;
      pivot = (hi[1] * fit + y) / 2;
      if (prepared) {
        if (stageFit == null) {
          stageFit = fit;
          stagePivot = pivot;
          stageY = -0.005;
        }
        fit = stageFit;
        pivot = stagePivot;
        y = stageY;
      }
      if (site) {
        framing = Math.min(1.7, Math.max(0.18, 2.1 / Math.max(1.4, ...size)));
        fit = 1;
        pivot = Math.max(0.22, hi[1] * 0.5);
      }
      if (closeFit) pivot = (fitting.layer === 6 ? 1.515 : 1.17) * fit;
      portraitScale = fit;
      for (let i = 0; i < data.length; i += STRIDE) {
        data[i] = (data[i] - (stock ? (lo[0] + hi[0]) / 2 : 0)) * fit;
        data[i + 1] *= fit;
        data[i + 2] = (data[i + 2] - (stock ? (lo[2] + hi[2]) / 2 : 0)) * fit;
      }
      const stage = prepared ? pedestal : g;
      const signature = prepared ? [guides, record.lift, fit, y].join('/') : '';
      const updateStage = !prepared || signature !== stageKey;
      if (prepared) {
        if (updateStage) pedestal.reset();
        if (context.showJoints) {
          const skeleton = prepared.mesh.rig;
          const joints = skeleton.bones.map((_, joint) =>
            socketPoint(prepared, { joint, x: 0, y: 0, z: 0 }).map((v) => v * fit),
          );
          const parents = jointLinks(skeleton);
          for (let joint = 0; joint < joints.length; joint++) {
            const [x, y, z] = joints[joint];
            g.box(x, y - 0.017, z, 0.034, 0.034, 0.034, 0x4afacd, 1, 18);
            const p = joints[parents[joint]];
            if (p)
              for (const d of [
                [0.008, 0, 0],
                [0, 0.008, 0],
                [0, 0, 0.008],
              ]) {
                const edge = (point, s) => point.map((v, k) => v + s * d[k]);
                g.quad(
                  edge(p, 1),
                  edge(p, -1),
                  edge(joints[joint], -1),
                  edge(joints[joint], 1),
                  0x6bb2a8,
                  1,
                  18,
                );
              }
          }
        }
        const marker = socketPoint(prepared, context.marker);
        if (marker) {
          const [x, y, z] = marker.map((v) => v * fit);
          g.cone(x, y - 0.05, z, 0.05, 0.05, 0.1, 0xffbb33, 12, 1, 18);
          for (let axis = 0; axis < 3; axis++)
            g.box(
              x,
              y,
              z,
              axis === 0 ? 0.34 : 0.009,
              axis === 1 ? 0.34 : 0.009,
              axis === 2 ? 0.34 : 0.009,
              0xffb637,
              1,
              18,
            );
        }
      }
      if (updateStage) dais(stage, y);
      if (guides && updateStage) {
        const height = stock ? 0 : record.lift * fit;
        for (let i = -1.5; i <= 1.5; i++) {
          stage.box(i * fit, -0.003, 0, 0.008, 0.008, 3 * fit, 0xb7e3dd, 1, 1);
          stage.box(0, -0.003, i * fit, 3 * fit, 0.008, 0.008, 0xb7e3dd, 1, 1);
        }
        stage.box(0.55, height, 0, 1.1, 0.015, 0.015, 0xfb8050, 1, 1);
        stage.box(0, height, 0.55, 0.015, 0.015, 1.1, 0x54d8e6, 1, 1);
        stage.box(0, height, 0, 0.015, 1.1, 0.015, 0xfaca4b, 1, 1);
      }
      if (g.full || stage.full) throw Error('Preview exceeds geometry budget.');
      const lamps = [
        { x: -1.7, y: 2.56, z: 2.3, magic: false },
        { x: 1.2, y: 0.6, z: -1.8, magic: true },
      ];
      if (site) {
        if (previousSite !== site) gpu.setScene(site.model, site.mesh);
      } else if (updateStage || previousSite) gpu.setScene(origin, { ...stage.finish(), lamps });
      previousSite = site;
      stageKey = signature;
      if (prepared && context.showJoints) {
        gpu.setActors({ data: g.finish().data.subarray(count * 3 * STRIDE), count: g.count - count }, []);
      } else if (prepared) {
        const palette = prepared.palette.map((n) => n * fit);
        gpu.setActors({ ...g.finish(), rigs: [{ ...prepared, palette, start: 0, end: count }] }, []);
      } else if (site)
        gpu.setActors({ data: data.subarray(0, visibleCount * STRIDE * 3), count: visibleCount }, []);
      else if (previousRig) gpu.setActors({ data: new Float32Array(0), count: 0 }, []);
      previousRig = !!prepared || !!site;
      ready = true;
      schedule();
      return {
        inspect: context.editing && prepared ? { prepared, data: data.slice(0, count * 3 * STRIDE) } : null,
        count,
        size: modelSize ?? size,
        ship,
        fit,
        depth: -lo[1],
        accelerated: gpu.stats.rigActors > 0,
        inspected: prepared && socketPoint(prepared, context.marker),
        joints: !!context.showJoints,
        cost: prepared ? gpuFootprint(prepared.mesh) : 0,
      };
    } catch (error) {
      if (nonce === token) onError(error.message);
    }
  }
  return {
    show,
    camera: () => camera,
    portrait(on) {
      portrait = !!on;
      if (portrait) {
        yaw = -0.29;
        pitch = -0.06;
        zoom = 1;
      } else {
        yaw = -0.48;
        pitch = -0.235;
        zoom = 1;
      }
      schedule();
    },
    orient(angle, tilt, scale) {
      yaw = angle;
      pitch = tilt;
      zoom = scale;
      schedule();
    },
    light(n) {
      stageMode = n;
      night = n === 'rain' ? 0.52 : n === 'snow' ? 0.23 : n === 'combat' ? 0.74 : Number(n);
      schedule();
    },
    reset() {
      portrait = false;
      yaw = -0.48;
      pitch = -0.235;
      zoom = 1;
      frameKey = undefined;
      stageFit = null;
      schedule();
    },
    destroy() {
      token++;
      ready = false;
      observer.disconnect();
      cancelAnimationFrame(frame);
      clearTimeout(climateTimer);
      canvas.onwebglcontextlost = null;
      gpu.release();
    },
  };
}
const footprints = new WeakMap();
function gpuFootprint(mesh) {
  if (footprints.has(mesh)) return footprints.get(mesh);
  const texture = mesh.rig.texture,
    vertices = new Set(),
    faces = mesh.faces;
  for (let i = 0; i < faces.length; i += 4)
    for (let k = 0; k < 3; k++) vertices.add(faces[i + k] * 16777216 + faces[i + 3]);
  const size = Math.ceil(
    (vertices.size * 19 * 4 +
      faces.length * 1.5 +
      (texture ? (texture.width * texture.height * 4 * 4) / 3 : 4)) /
      1024,
  );
  footprints.set(mesh, size);
  return size;
}
