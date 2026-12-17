import { world } from '../world/world.js';
import { bus } from '../core/event-bus.js';
import { assets } from '../assets/asset-manager.js';
import { bodyStudioURL } from '../managers/admin-panel-link.js';
import { loadDioramaOverrides } from '../renderer/diorama-overrides.js';
import { bindEquipment } from '../renderer/diorama-hand-model.js';
import { createGeometry } from '../renderer/diorama-geometry.js';
import { sampleFigure } from '../renderer/diorama-figures.js';
import { swatch } from '../renderer/diorama-dye.js';
import { actorStream } from '../renderer/diorama-mesh.js';
import { cameraFrame, mountMesh } from '../renderer/diorama-gl.js';
import { terrainField, contactField } from '../renderer/diorama-ground.js';
import { MobileAnimation, resolveRenderableGroup } from '../renderer/mobile-animation.js';
import { socketPoint } from '../renderer/diorama-rig.js';
import './styles/field-glass.css';

const poses = ['Idle', 'Walk', 'Run', 'Attack', 'Cast', 'Hit', 'Block', 'Dodge', 'Fall'];
const native = { hit: 'getHit', fall: 'die1' };
const looks = {
  Scholar: [
    [22, 0x1f03],
    [6, 0x1718],
    [1, 0xefa],
    [20, 0x1515],
  ],
  Warden: [
    [13, 0x1415],
    [6, 0x1412],
    [4, 0x1411],
    [19, 0x1410],
    [7, 0x1414],
    [1, 0xf5e],
    [2, 0x1b76],
  ],
  Rider: [
    [13, 0x13cc],
    [4, 0x152e],
    [6, 0x1db9],
    [1, 0x13b9],
    [25, 0x3e9f],
    [20, 0x1515],
  ],
};
let dispose;

function jointsOverlay(canvas, view, rig, actor, height) {
  const w = canvas.clientWidth,
    h = canvas.clientHeight;
  if (!w || !h) return;
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
  }
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, w, h);
  const { basis, eye, lens } = cameraFrame(view, w, h);
  const positions = rig
    ? rig.mesh.rig.bones.map((_, joint) => socketPoint(rig, { joint, x: 0, y: 0, z: 0 }))
    : [
        [actor.x, 0, actor.z],
        [0, height, 0],
        [0, height * 2, 0],
      ];
  ctx.strokeStyle = '#041420';
  ctx.lineWidth = 1.5;
  for (const [x, y, z] of positions) {
    const dot = (i) => (x - eye[0]) * basis[i] + (y - eye[1]) * basis[i + 1] + (z - eye[2]) * basis[i + 2];
    const depth = dot(6);
    if (depth < 0.05) continue;
    ctx.beginPath();
    ctx.arc(
      w * 0.5 * (1 + (dot(0) * lens[0]) / depth),
      h * 0.5 * (1 - (dot(3) * lens[1]) / depth),
      rig ? 3 : 5,
      0,
      Math.PI * 2,
    );
    ctx.fillStyle = rig ? '#7bffed' : '#f6c95d';
    ctx.stroke();
    ctx.fill();
  }
}

// A separate turntable. No entity is moved, targeted or equipped on the server.
function dais(gpu) {
  const ground = [];
  for (let x = -15; x <= 16; x++)
    for (let z = -15; z <= 16; z++) ground.push({ x, z, y: 0, id: 3, name: 'rock', known: true });
  const model = { ground, height: 0, half: 15, ox: 0, oz: 0, people: [], houses: [], objects: [] };
  const g = createGeometry(12000);
  g.box(0, -0.28, 0, 40, 0.22, 40, 0x413c34, 1, 4);
  for (let i = 0; i < 20; i++) {
    const a = (i * Math.PI) / 10,
      x = 9 * Math.sin(a),
      z = 9 * Math.cos(a);
    g.cone(x, -0.1, z, 0.46, 0.39, 7, 0x645951, 10, 1, 4);
    for (const y of [0, 0.45, 4.7, 5.1]) g.cone(x, y, z, 0.67, 0.67, 0.23, 0xa49982, 10, 1, 4);
    for (let j = 0; j < 5; j++)
      g.box(10 * Math.sin(a), j * 1.1, 10 * Math.cos(a), 3.7, 1.08, 3.7, 0x594f4c, 0.69, 4);
  }
  for (const [r, h, c, m] of [
    [4, -0.038, 0xa2835c, 5],
    [3.93, -0.03, 0x494442, 4],
    [3.48, -0.02, 0xc0a259, 5],
    [3.44, -0.01, 0x635d56, 4],
  ]) {
    g.cone(0, -0.07, 0, r, r, h + 0.07, c, 64, 1, m);
  }
  const lamps = [];
  for (const sign of [-1, 1]) {
    const x = sign * 4.65,
      z = -5;
    g.cone(x, 0, z, 0.31, 0.16, 1.4, 0x685141, 10, 1, 4);
    g.cone(x, 1.36, z, 0.2, 0.58, 0.35, 0x825c35, 10, 1, 5);
    g.cone(x, 1.69, z, 0.39, 0, 0.4, 0xffb44a, 9, 1.5, 0);
    lamps.push({ x, y: 2, z, magic: false });
  }
  gpu.setScene(model, { ...g.finish(), lamps, field: terrainField(model), contact: contactField(model) });
}

function spriteReader(canvas, caption) {
  const facing = new MobileAnimation();
  const ctx = canvas.getContext('2d');
  let last = '',
    alive = true,
    atlas,
    loading;
  return {
    frames: 1,
    close() {
      alive = false;
    },
    async draw(body, pose, angle, t) {
      facing.setDirection((3 - Math.round((angle * 4) / Math.PI)) & 7);
      const dir = facing.direction,
        mirror = facing.mirror;
      const group = resolveRenderableGroup(body, native[pose] ?? pose, null, dir);
      const meta = assets.mobileFrameTextureSync(body, group, dir, 0);
      const frame = Math.floor(t * (meta?.frameCount || 1));
      const key = [body, dir, group, frame, mirror].join();
      if (last === key) return;
      last = key;
      try {
        const row = await assets.mobileFrameTexture(body, group, dir, frame);
        if (!alive || last !== key) return;
        this.frames = row?.frameCount || 1;
        const texture = row?.texture,
          src = texture?.source?.resource;
        if (!texture?.frame) throw Error('Missing local sprite');
        const { x, y, width: w, height: h } = texture._uoAtlasOriginalFrame ?? texture.frame;
        const scale = Math.min(270 / w, 180 / h, 2.4);
        ctx.imageSmoothingEnabled = false;
        const paint = (source) => {
          ctx.clearRect(0, 0, 300, 224);
          ctx.setTransform(mirror ? -1 : 1, 0, 0, 1, 150, 99);
          ctx.drawImage(source, x, y, w, h, (-w * scale) / 2, (-h * scale) / 2, w * scale, h * scale);
          ctx.resetTransform();
        };
        try {
          paint(src);
        } catch {
          ctx.resetTransform();
          const url = texture._uoAtlasPageUrl?.replace(/\.ktx2(?=\?|$)/i, '.png');
          if (!url) throw Error('No plane for compressed frame');
          if (atlas !== url) {
            const img = new window.Image();
            img.src = url;
            atlas = url;
            loading = img.decode().then(() => img);
          }
          const img = await loading;
          if (!alive || last !== key) return;
          paint(img);
        }
        caption.textContent = '2D · Group ' + group + '   /   ' + (frame + 1) + ' of ' + row.frameCount;
      } catch (e) {
        if (alive && last === key) {
          ctx.resetTransform();
          ctx.clearRect(0, 0, 300, 224);
          caption.textContent = '2D · Frame unavailable';
          caption.title = e.message;
        }
      } finally {
        ctx.resetTransform();
      }
    },
  };
}

function roster() {
  const player = world.player;
  if (!player) return [];
  const dist = (m) => Math.max(Math.abs(m.x - player.x), Math.abs(m.y - player.y));
  return [...world.mobiles.values()]
    .filter(
      (m) =>
        m !== player &&
        m.serial !== player.serial &&
        !m.hidden &&
        !(m.flags & 0x80) &&
        m.body &&
        (m.map == null || m.map === world.mapId) &&
        dist(m) <= 18,
    )
    .sort((a, b) => dist(a) - dist(b) || a.serial - b.serial)
    .slice(0, 120)
    .concat(player);
}

export function openGlass(initial) {
  dispose?.();
  if (!world.player) return;
  bus.emit('bestiary:open');
  const root = document.createElement('dialog');
  root.className = 'uo-glass';
  root.setAttribute('aria-label', 'Bestiary and wardrobe');
  root.innerHTML = `<header><div><small>NodeUO &nbsp; / &nbsp; Natural history</small><h2>Bestiary &amp; wardrobe</h2></div>
 <button data-close>Close &nbsp; ×</button></header>
 <div class="glass-body"><figure><canvas aria-label="Rotating 3D model"></canvas>
 <canvas data-bones hidden aria-hidden="true" style="position:absolute;inset:0;width:100%;height:100%;pointer-events:none"></canvas>
 <span class="glass-tag">The Round Hall</span><div class="glass-hint">Drag to turn &nbsp; · &nbsp; Wheel to zoom &nbsp; · &nbsp; Double-click to reset</div></figure>
 <aside><label>Nearby figures<select data-list></select></label>
 <div class="glass-native"><canvas width="300" height="224" aria-label="Local UO body animation"></canvas><output></output></div>
 <label>Rehearse an action<select data-pose></select></label>
 <label>Stage light<select data-light><option>Daylight</option><option>Sunset</option><option>Midnight</option></select></label>
 <div class="glass-dyes">
 <label>3D dye preview<select data-target aria-label="Dye target"></select></label>
 <label>Hue ID<input data-hue type="number" min="0" step="1" value="0" aria-label="Preview hue ID"></label>
 <div data-swatches role="group" aria-label="Local dye colors"></div>
 </div>
 <output data-readout></output></aside></div>
 <nav><button data-toggle>Pause</button><button data-step>Step</button>
 <input type="range" min="0" max="999" value="0" aria-label="Animation position">
 <button data-joints aria-pressed="false">Joints</button>
 <button data-gear aria-pressed="true">Equipment</button>
 <select data-looks aria-label="Wardrobe preset" hidden><option>Current</option><option>Scholar</option><option>Warden</option><option>Rider</option></select>
 <select data-source aria-label="Preview model source" hidden><option value="">In game</option><option value="native">Native rig</option><option value="procedural">Procedural</option></select>
 <button data-zoomout aria-label="Zoom out">−</button><button data-zoomin aria-label="Zoom in">+</button></nav>
 <footer><span>Local preview &nbsp; · &nbsp; The 2D reference shows the base body and its closest native action.</span>
 <a target="_blank" rel="noopener noreferrer" hidden>Open 3D Studio ↗</a></footer>`;
  const $ = (s) => root.querySelector(s),
    canvas = $('figure canvas'),
    list = $('[data-list]'),
    seek = $('input[type=range]');
  const toggle = $('[data-toggle]'),
    mode = $('[data-pose]'),
    light = $('[data-light]');
  const reference = spriteReader($('.glass-native canvas'), $('.glass-native output'));
  for (const pose of poses) mode.add(new window.Option(pose, pose.toLowerCase()));
  document.body.append(root);
  document.exitPointerLock?.();
  const previous = document.activeElement;
  root.showModal();
  let gpu,
    frame,
    stopped = false,
    dirty = true,
    last = 0,
    refreshAt = 0,
    progress = 0,
    selection = '',
    drag,
    actor = null;
  let yaw = -0.32,
    zoom = 1,
    spin = 0,
    focusY = 1,
    radius = 1,
    scaleKey = '',
    equipment = true,
    joints = false;
  const playing = () => toggle.textContent === 'Pause';
  if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) toggle.textContent = 'Play';
  const catalogue = loadDioramaOverrides(() => {
    dirty = true;
    actor = null;
  });
  const draw = actorStream();
  const markers = $('[data-bones]'),
    presets = $('[data-looks]');
  const hue = $('[data-hue]'),
    target = $('[data-target]'),
    chips = $('[data-swatches]');
  hue.max = Math.min(16383, assets.huesMeta?.count ?? 0);
  let dyeKey = '';
  function previewDye() {
    actor = null;
    dirty = true;
    for (const chip of chips.children)
      chip.setAttribute('aria-pressed', String(Number(chip.value) === Number(hue.value)));
  }
  for (const id of [0, 33, 53, 67, 89, 99, 14, 1175, 1153]) {
    const color = swatch(assets, id);
    if (id && color == null) continue;
    const chip = document.createElement('button');
    chip.value = id;
    chip.title = id ? 'Hue ' + id : 'Restore original colors';
    chip.setAttribute('aria-label', chip.title);
    if (id) chip.style.backgroundColor = '#' + color.toString(16).padStart(6, '0');
    else chip.textContent = '↶';
    chip.onclick = () => {
      hue.value = id;
      previewDye();
    };
    chips.append(chip);
  }
  hue.oninput = target.onchange = previewDye;
  previewDye();
  function paintPreview(m) {
    // Only the disposable figure produced by sampleFigure is changed.
    // Re-sampling restores real equipment, hue and the active art set.
    const items = Object.entries(m.gear);
    const targets = items.length ? [['outfit', 'Equipment']] : [];
    targets.push(['body', m.humanoid ? 'Skin' : 'Creature']);
    for (const [layer, item] of items) targets.push([layer, (item.name || 'Art ' + item.id) + ' · ' + layer]);
    if (m.pack) targets.push(['pack', 'Backpack']);
    const key = JSON.stringify(targets);
    if (key !== dyeKey) {
      dyeKey = key;
      target.replaceChildren(...targets.map(([value, name]) => new window.Option(name, value)));
    }
    $('.glass-dyes').hidden = !!m.ghost || !Number(hue.max);
    if (m.ghost || !hue.validity.valid) return;
    const id = Number(hue.value),
      color = swatch(assets, id);
    if (color == null) return;
    const chosen = target.value;
    const apply = (item) => {
      item.hue = id;
      item.color = color;
    };
    if (chosen === 'body') apply(m);
    if (chosen === 'pack' && m.pack) apply(m.pack);
    for (const [layer, item] of items) {
      if (chosen === layer || (chosen === 'outfit' && ![11, 16, 25].includes(Number(layer)))) apply(item);
    }
  }
  const resizeObserver = new window.ResizeObserver(() => {
    gpu?.resize();
    dirty = true;
  });
  resizeObserver.observe(canvas);
  let subjects = [];
  let wanted = Number(initial === 'me' ? world.player.serial : initial);
  function refresh() {
    const listBefore = list.value;
    subjects = roster();
    if (!subjects.length) return close();
    const key = subjects.map((m) => [m.serial, m.body, m.name]).join('|');
    if (selection !== key) {
      selection = key;
      list.replaceChildren(
        ...subjects.map(
          (m) =>
            new window.Option(
              (m === world.player ? 'You' : m.name || m.visualKey || 'Body ' + m.body) +
                '   ·   #' +
                m.serial,
              String(m.serial),
            ),
        ),
      );
      const id = wanted || Number(listBefore);
      if (subjects.some((m) => m.serial === id)) list.value = String(id);
      wanted = 0;
    }
    actor = null;
    dirty = true;
  }
  function close() {
    if (stopped) return;
    stopped = true;
    cancelAnimationFrame(frame);
    reference.close();
    resizeObserver.disconnect();
    catalogue.destroy();
    gpu?.release();
    root.close();
    root.remove();
    if (previous?.isConnected) previous.focus({ preventScroll: true });
    dispose = null;
  }
  dispose = close;
  root.oncancel = root.onclose = $('[data-close]').onclick = close;
  root.onkeydown = (e) => {
    e.stopPropagation();
    if (e.key === 'Escape') close();
  };
  for (const event of [
    'mousedown',
    'mouseup',
    'mousemove',
    'dblclick',
    'keyup',
    'wheel',
    'contextmenu',
    'touchstart',
    'touchmove',
    'touchend',
    'touchcancel',
  ])
    root.addEventListener(event, (e) => e.stopPropagation());
  function reset() {
    zoom = 1;
    yaw = -0.32;
    spin = 0;
    dirty = true;
  }
  function resize(k) {
    zoom = Math.max(0.56, Math.min(3.6, zoom * k));
    dirty = true;
  }
  canvas.onpointerdown = (e) => {
    canvas.setPointerCapture(e.pointerId);
    drag = { x: e.clientX, y: e.clientY, yaw, spin };
  };
  canvas.onpointermove = (e) => {
    if (drag) {
      yaw = drag.yaw + (e.clientX - drag.x) * 0.012;
      spin = Math.min(0.57, Math.max(-0.18, drag.spin + (e.clientY - drag.y) * 0.006));
      dirty = true;
    }
  };
  canvas.onlostpointercapture = () => {
    drag = null;
  };
  canvas.ondblclick = reset;
  canvas.onwheel = (e) => {
    e.preventDefault();
    resize(e.deltaY < 0 ? 1.1 : 1 / 1.1);
  };
  $('[data-zoomout]').onclick = () => resize(0.83);
  $('[data-zoomin]').onclick = () => resize(1.2);
  list.onchange = () => {
    actor = null;
    hue.value = 0;
    dyeKey = '';
    previewDye();
    $('[data-source]').selectedIndex = 0;
    progress = 0;
    presets.selectedIndex = 0;
    reset();
  };
  $('[data-source]').onchange = () => {
    actor = null;
    reset();
  };
  presets.onchange = () => {
    actor = null;
    reset();
  };
  mode.onchange = () => {
    progress = 0;
    dirty = true;
  };
  light.onchange = () => {
    dirty = true;
  };
  toggle.onclick = () => {
    toggle.textContent = playing() ? 'Play' : 'Pause';
    dirty = true;
  };
  seek.oninput = () => {
    toggle.textContent = 'Play';
    progress = Number(seek.value) / 1000;
    dirty = true;
  };
  $('[data-step]').onclick = () => {
    const steps = reference.frames > 1 ? reference.frames : 16;
    seek.value = Math.ceil((((Math.floor(progress * steps) + 1) % steps) * 1000) / steps);
    seek.oninput();
  };
  $('[data-joints]').onclick = (e) => {
    joints = !joints;
    markers.hidden = !joints;
    e.target.setAttribute('aria-pressed', String(joints));
    dirty = true;
  };
  $('[data-gear]').onclick = (e) => {
    equipment = !equipment;
    e.target.setAttribute('aria-pressed', String(equipment));
    actor = null;
    dirty = true;
  };
  function render(now) {
    const mob = subjects.find((m) => m.serial === Number(list.value));
    if (
      !mob ||
      !world.player ||
      (mob !== world.player && (mob.hidden || world.mobiles.get(mob.serial) !== mob))
    )
      return refresh();
    if (!actor) {
      const kit = looks[presets.value];
      const appearance = kit
        ? { ...mob, equipment: new Map(kit.map(([layer, itemId]) => [layer, { itemId }])) }
        : mob;
      actor = sampleFigure(appearance, world, assets, { ox: mob.x, oz: mob.y, height: mob.z }, null, now);
      presets.hidden = !actor.humanoid || actor.ghost || !equipment;
      if (!equipment) {
        actor.gear = {};
        actor.mounted = false;
        actor.pack = null;
        actor.self = false;
        actor.hue = 0;
      }
      paintPreview(actor);
      bindEquipment(actor, catalogue.value);
      const source = $('[data-source]');
      const slot = catalogue.value?.body.get(actor.body);
      source.hidden = actor.humanoid || !(slot instanceof Map && slot.has('skin-species/' + actor.species));
      if (!source.hidden) actor.previewSource = source.value;
      const url = bodyStudioURL(actor.body);
      $('a').hidden = !url;
      if (url) $('a').href = url;
    }
    const action = mode.value;
    const moving = action === 'walk' || action === 'run';
    const cycle = Math.sin(progress * Math.PI * 2);
    Object.assign(actor, {
      x: 0,
      y: 0,
      z: 0,
      dir: 4,
      turn: 0,
      action: action === 'idle' || action === 'fall' ? undefined : action,
      previewU: progress,
      frame: Math.round(progress * 30),
      frames: 31,
      fall: action === 'fall' ? progress : undefined,
      stride: moving ? cycle * 0.12 : 0,
      lift: moving ? Math.abs(cycle) * 0.04 : 0,
      running: action === 'run',
      rigTime: now,
      breath: Math.sin(progress * 6.28) * 0.013,
      wildTick: Math.round(progress * 32),
    });
    void reference.draw(actor.body, action, yaw, progress);
    if (!gpu) return;
    const mesh = draw([actor], false, catalogue.value);
    const rig = mesh.rigs[0];
    const key = [actor.serial, actor.body, equipment, presets.value, rig?.key, actor.mounted].join();
    if (key !== scaleKey && mesh.data.length) {
      let top = 0.1,
        extent = 0.1;
      for (let k = 0; k < mesh.data.length; k += 9) {
        top = Math.max(top, mesh.data[k + 1]);
        extent = Math.max(extent, Math.hypot(mesh.data[k], mesh.data[k + 2]));
      }
      focusY = top * 0.5;
      radius = Math.max(top * 0.59, extent * 0.92, 0.28);
      scaleKey = key;
    }
    gpu.setActors(mesh, [actor]);
    // Keep the entire orbit inside the braziers and the eye above the floor.
    // A wide creature on a narrow screen needs a wider lens, not a longer orbit.
    const framing = (radius * 2.08) / Math.min(1, canvas.clientWidth / canvas.clientHeight);
    const distance = Math.min(framing, 6);
    const pitch = Math.max(0.115 + spin, Math.asin(Math.max(-1, (0.05 - focusY) / distance)));
    const eye = {
      x: -Math.sin(yaw) * distance * Math.cos(pitch),
      y: focusY + distance * Math.sin(pitch),
      z: Math.cos(yaw) * distance * Math.cos(pitch),
    };
    const view = {
      first: true,
      eye,
      yaw,
      pitch: -pitch,
      zoom: zoom * (distance / framing),
      night: [0.06, 0.22, 0.77][light.selectedIndex],
      time: now,
      dead: false,
      climate: { haze: 0.085, sunset: light.selectedIndex === 1 ? 0.93 : 0 },
    };
    gpu.render(view);
    if (joints) jointsOverlay(markers, view, rig, actor, focusY);
    const text =
      (rig ? rig.clip : actor.species || 'Humanoid') +
      ' · ' +
      mesh.count.toLocaleString('en-US') +
      ' triangles';
    if ($('[data-readout]').textContent !== text) $('[data-readout]').textContent = text;
    $('[data-joints]').textContent = rig ? 'Joints' : 'Bounds';
    $('.glass-tag').textContent =
      'Body ' +
      actor.body +
      (rig
        ? (rig.record.nativeSkin ? '   /   Native   /   ' : '   /   ') + rig.mesh.rig.bones.length + ' joints'
        : '   /   Procedural');
  }
  function tick(now) {
    if (stopped) return;
    if (!root.isConnected || !world.player) return close();
    if (now >= refreshAt) {
      refreshAt = now + 800;
      refresh();
    }
    if (stopped) return;
    if (!document.hidden && (dirty || (playing() && now - last >= 32))) {
      if (playing())
        progress =
          (progress +
            Math.min(60, now - last) / (mode.value === 'idle' ? 3800 : mode.value === 'run' ? 650 : 1250)) %
          1;
      last = now;
      dirty = false;
      seek.value = Math.round(progress * 999);
      try {
        render(now);
      } catch (e) {
        $('[data-readout]').textContent = e.message;
        toggle.textContent = 'Play';
      }
    }
    frame = requestAnimationFrame(tick);
  }
  try {
    gpu = mountMesh(canvas);
    gpu.setQuality('medium');
    dais(gpu);
  } catch (e) {
    gpu?.release();
    gpu = null;
    $('[data-readout]').textContent = 'WebGL preview unavailable · ' + e.message;
    for (const node of root.querySelectorAll(
      '[data-joints],[data-light],[data-gear],[data-looks],[data-zoomin],[data-zoomout],[data-source],[data-hue],[data-target],[data-swatches] button',
    ))
      node.disabled = true;
    $('figure').replaceChildren($('.glass-native'));
    $('.glass-native').style.cssText = 'max-height:none;height:100%';
  }
  tick(performance.now());
}
