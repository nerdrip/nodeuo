import { createDirector } from './diorama-replay.js';
import { adaptiveDetail } from '../renderer/diorama-load.js';
import { frameGovernor } from './diorama-benchmark.js';
import { activeCombatCues } from '../world/combat-cues.js';
import { attend } from '../renderer/diorama-combat-cues.js';
import { regionalScene } from '../world/regional-scene.js';
import { ghostWaters, movingKeels } from '../renderer/diorama-harbour.js';
import { watchLight } from '../renderer/diorama-signal.js';
import { forgeHeat } from '../renderer/diorama-workshops.js';
import { northernSky, activeCrystal } from '../renderer/diorama-aurora.js';
import { regionalMarks } from '../renderer/diorama-regional-marks.js';
import { livingScene } from '../world/living-scene.js';
import { world } from '../world/world.js';
import { assets } from '../assets/asset-manager.js';
import { originalArtReplacement } from '../assets/gfxv2.js';
import { houseManager } from '../managers/house-manager.js';
import { bus } from '../core/event-bus.js';
import { net } from '../net/net-client.js';
import { samplePeople } from '../renderer/diorama-model.js';
import { carriedLights } from '../renderer/diorama-figures.js';
import { actorStream } from '../renderer/diorama-mesh.js';
import { doorStream } from '../renderer/diorama-doors.js';
import { camera } from '../renderer/camera.js';
import { passage } from '../renderer/diorama-passage.js';
import { idlePoseCache } from '../renderer/diorama-residency.js';
import { prepareReliefs } from '../renderer/diorama-relief.js';
import { createSceneStream, needsOrigin } from '../renderer/diorama-stream.js';
import { createEyeWalk, playerYaw } from '../renderer/diorama-walk.js';
import { mountWorldMesh } from '../renderer/diorama-gl.js';
import { nearDoor } from '../renderer/diorama-buildings.js';
import { createGeometry } from '../renderer/diorama-geometry.js';
import { drawHorseView } from '../renderer/diorama-figures.js';
import { drawGesture, drawHeld } from '../renderer/diorama-gesture.js';
import { createDioramaEffects } from '../renderer/diorama-effects.js';
import { shoulderRig, zoomForFov, cameraCorrection, closeCombatLens } from '../renderer/diorama-camera.js';
import { createHousingPreview } from '../renderer/diorama-housing.js';
import { createGait, gaitEye } from '../renderer/diorama-gait.js';
import { createDioramaAudio } from '../renderer/diorama-audio.js';
import { actorDirector } from '../renderer/diorama-director.js';
import { budgetRigs } from '../renderer/diorama-town.js';
import { windowStream } from '../renderer/diorama-window.js';
import { createCoverage } from '../renderer/diorama-report.js';
import { mountDioramaOverlay } from './diorama-overlay.js';
import { mountAdventure } from './diorama-adventure.js';
import { routeAdventureKey, worldControls } from './diorama-interaction.js';
import { createDeck } from './diorama-deck.js';
import { lootDrawer } from './diorama-loot.js';
import { mountField } from './diorama-field.js';
import { mountDioramaChat } from './diorama-chat.js';
import { isViewHotkey, viewHotkeyLabel } from '../managers/view-hotkey.js';
import { skyConditions } from '../renderer/diorama-climate.js';
import { flashAllowed } from '../renderer/atmosphere-settings.js';
import { profile } from '../managers/profile-manager.js';
import './styles/diorama.css';
import './styles/diorama-deck.css';
import './styles/diorama-chat.css';
import './styles/diorama-passage.css';

let current;
const compass = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
const clamp = (n, min, max) => Math.max(min, Math.min(max, n));
const radians = Math.PI / 180;
const facets = ['Felucca', 'Trammel', 'Ilshenar', 'Malas', 'Tokuno', 'Ter Mur'];
export async function openDiorama(scene, eyes = false) {
  if (!world.player) return;
  if (current?.scene === scene && current.switchView(eyes)) return;
  current?.close();
  const carry =
    eyes && scene._heldDirs?.size && scene._resolveHeldDirection?.() >= 0
      ? {
          dirs: new Set(scene._heldDirs),
          direction: scene._resolveHeldDirection(),
          run: !!scene._heldDirsRun,
        }
      : null;
  scene.releaseWorldInput?.();
  const root = document.createElement('section');
  root.className = 'uo-diorama';
  root.tabIndex = -1;
  root.setAttribute('role', 'dialog');
  root.setAttribute('aria-modal', 'true');
  root.setAttribute('aria-label', '3D world');
  root.innerHTML = `<canvas aria-label="Drag to look around. Scroll to zoom."></canvas>
 <header><div class="d-place">
 <svg viewBox="0 0 52 52" width="46" height="46" aria-hidden="true">
 <circle r="23" cx="26" cy="26" fill="#10232699" stroke="#cfb580"/>
 <path d="M26 0 29 22 50 26 29 30 26 52 23 30 2 26 23 22Z" fill="#d8ae6b"/>
 <path d="M26 8 26 26 20 29Z" fill="#fff3cd"/><path d="M26 8 26 26 32 29Z" fill="#b9eedc"/>
 <circle r="3" cx="26" cy="26" fill="#102326" stroke="#efce81"/></svg>
 <div><small data-realm></small><h2></h2></div></div>
 <div class="d-heading"><div data-bearing></div><i></i><b></b></div>
 <nav><button data-orbit title="Orbit view (F)">Diorama</button><button data-eyes title="First person (F)">First person</button>
 <button data-shoulder title="Over the shoulder (T)">Shoulder</button>
 <button data-chat aria-expanded="false" title="Chat and commands (Enter)">Chat</button>
 <button data-view aria-expanded="false">Camera</button><button data-close aria-label="Close 3D view" title="Exit (Esc)">×</button></nav></header>
 <div class="d-centre"><i></i><button data-door hidden>E · Door</button></div>
 <div class="d-wait" role="status">Surveying the area…</div>
 <footer><div class="d-lower"><div class="d-vitals">
 <div><span>Health</span><meter min="0"></meter><b></b></div>
 <div><span>Mana</span><meter min="0"></meter><b></b></div>
 <div><span>Stamina</span><meter min="0"></meter><b></b></div>
 </div><div class="d-tools">
 <button data-minus aria-label="Zoom out">−</button><button data-plus aria-label="Zoom in">+</button>
 <button data-reset title="Reset camera">Reset</button>
 <button data-look title="Capture mouse (M)">Mouse look</button>
 <button data-items aria-pressed="false" title="Toggle labels on nearby items (O)">Items</button>
 <button data-refresh title="Reload nearby scenery">Refresh</button>
 <button data-hide title="Hide controls (H)">Hide UI</button></div></div>
 <div class="d-help"></div><output hidden></output></footer>`;
  document.body.appendChild(root);
  const $ = (q) => root.querySelector(q),
    canvas = $('canvas'),
    out = $('output'),
    wait = $('.d-wait');
  const ui = new AbortController(),
    bind = (target, type, fn, capture = false) =>
      target.addEventListener(type, fn, { capture, signal: ui.signal });
  const walk = createEyeWalk(scene, world);
  const polar = northernSky();
  const coverage = createCoverage();
  const acoustics = createDioramaAudio();
  const figures = actorStream();
  const idlePoses = idlePoseCache();
  const leaves = doorStream(assets);
  const journey = passage(root, scene.gc.app.canvas, camera);
  let flight,
    bodyVisible = false;
  const effects = createDioramaEffects(world, bus, scene._arcaneStage);
  const director = actorDirector(world, bus);
  const windows = windowStream(scene._arcaneStage, assets);
  let travellers = [];
  let dragonFire = false,
    remoteCast = false;
  const stride = createGait();
  const mount = createGeometry(5000);
  const hands = createGeometry(2600);
  let playerFigure, idleHands, handKey;
  let lanterns = [];
  let horseColor,
    horseId,
    lastHorse,
    horseTick,
    handsBusy,
    moveHorse = false;
  let gpu,
    stream,
    model,
    closed = false,
    frame = 0,
    grab,
    first = eyes,
    clean = false,
    failed = false,
    eye,
    door;
  let yaw = 0,
    pitch = 0,
    zoom = 1,
    night = 0,
    changed = true,
    actorsDue = 0,
    poseRevision = 0,
    actorKey = '',
    clock = 0,
    bearing = -1,
    weather = -1,
    lastInfo = '';
  let metric = null,
    lastFrame = 0,
    drewLastFrame = false,
    governor = frameGovernor(),
    sampleDetail = adaptiveDetail(),
    cpuMs = 0,
    limited = false,
    effectsDue = 0,
    animationDue = 0;
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  let climate,
    forgeFixtures = [],
    exposureField,
    marks = null,
    markModel,
    still = false,
    lastSky = '';
  let third = false,
    rendered,
    pointer,
    options,
    focusOn,
    kit,
    previewDue = 0;
  let rig = shoulderRig();
  const framing = closeCombatLens();
  let revision = 0,
    rewind = false,
    easing;
  const cameraView = () =>
    rendered &&
    !failed &&
    !journey.active &&
    model &&
    world.player &&
    eye &&
    !needsOrigin(model, world.player, world.mapId, 10)
      ? rendered
      : null;
  const deck = createDeck(
    root,
    scene,
    world,
    assets,
    () => (first ? cameraView() : null),
    () => controls.ray(pointer),
  );
  const housing = createHousingPreview(assets, deck.tell);
  const field = mountField(root, world, assets, deck.api.distance);
  const toggleItems = () =>
    deck.tell(field.toggle() ? 'Nearby items · Shift-click to lift' : 'Item labels off', 1250);
  $('[data-items]').onclick = toggleItems;
  const controls = worldControls({
    canvas,
    deck,
    world,
    scene,
    housing,
    camera: cameraView,
    model: () => model,
    inspect(id) {
      import('./field-glass.js').then(({ openGlass }) => {
        if (root.isConnected && world.mobiles.has(id)) openGlass(id);
      });
    },
  });
  // Interactive windows are managed by Pixi. Never leave a server prompt
  // hidden beneath a modal canvas after using an NPC or casting a spell.
  const loot = lootDrawer({
    root,
    scene,
    world,
    assets,
    unlock,
    exit: close,
    show: (gump) => overlay.show(gump),
    enabled: () => first && !failed,
  });
  const chat = mountDioramaChat(root, scene, () => {
    kit?.dismiss();
    scene._cancelAutowalk?.();
    walk.stop();
    unlock();
    grab = null;
    loot.dismiss();
    if (clean) hide();
    root.classList.remove('view-open');
    $('[data-view]').setAttribute('aria-expanded', 'false');
  });
  function pause() {
    walk.stop();
    scene._cancelAutowalk?.();
    unlock();
    grab = null;
    chat.dismiss();
    kit?.dismiss();
  }
  const overlay = mountDioramaOverlay({ root, scene, pause, exit: close, loot, drop: controls.drop });
  const pack =
    assets.graphicsVersion === 'originals' && assets._originalArt
      ? {
          index: assets._originalArt,
          resolve: (file) => originalArtReplacement(assets, file),
          used: (count) => {
            root.dataset.originals = String(count);
          },
        }
      : undefined;
  const replay = createDirector(root, assets, pack, () => {
    changed = true;
    actorsDue = clock = 0;
  });
  kit = mountAdventure({
    replay,
    root,
    overlay,
    chat,
    pause,
    world,
    deck,
    shoulder,
    configure(settings) {
      options = settings;
      if (gpu && gpu.stats.quality !== settings.quality) {
        gpu.setQuality(settings.quality);
        limited = settings.quality === 'auto' && gpu.stats.pixelLimit < 1400;
      }
      clock = 0;
      changed = true;
    },
  });
  const offs = ['cinema:open', 'world-inspector:open', 'ui:admin:open', 'net:session-reset'].map((event) =>
    bus.on(event, close),
  );
  offs.push(bus.on('bestiary:open', pause));
  offs.push(
    bus.on('walker:rewind', () => {
      scene._cancelAutowalk?.();
      rewind = true;
    }),
  );
  offs.push(
    bus.on('player:teleported', () => {
      scene._cancelAutowalk?.();
      easing = focusOn = null;
      rewind = false;
    }),
  );
  offs.push(
    bus.on('nodeuo:npc-dialog', (message) => {
      const m = world.mobiles.get(message?.payload?.npcSerial);
      if (!m || !options.look || !first || still || m.hidden) return;
      focusOn = { serial: m.serial, until: performance.now() + 530 };
    }),
  );
  function diagnostics() {
    const g = gpu.stats,
      a = stream.stats;
    return (
      g.quality +
      ' · ' +
      g.width +
      ' × ' +
      g.height +
      ' · ' +
      (g.visibleCells - (g.hiddenCells ?? 0)) +
      ' / ' +
      g.totalCells +
      ' sections · ' +
      Math.round(a.sampleMs) +
      ' ms sample · ' +
      Math.round(a.meshMs) +
      ' ms mesh · ' +
      Math.round((g.trackedBytes || 0) / 1048576) +
      ' MiB tracked · ' +
      (g.resourceProfile ? g.resourceProfile + ' profile · ' : '') +
      (g.cpuMs != null ? g.cpuMs.toFixed(1) + ' ms CPU · ' : '') +
      (g.gpuMs != null ? g.gpuMs.toFixed(1) + ' ms GPU · ' : '') +
      (g.anisotropy > 1 ? g.anisotropy + '× AF · ' : '') +
      (g.easeMirrors ? 'local reflections · ' : '') +
      (g.easeActors ? 'idle LOD · ' : '') +
      coverage.label()
    );
  }
  function unlock() {
    if (document.pointerLockElement === canvas) document.exitPointerLock();
  }
  function close() {
    if (closed) return;
    closed = true;
    journey.restore();
    if (scene.opaqueView === root) scene.opaqueView = null;
    current = null;
    for (const off of offs) off();
    scene._cancelAutowalk?.();
    replay.dispose();
    overlay.dispose();
    housing.dispose();
    chat.dispose();
    loot.dispose();
    ui.abort();
    unlock();
    cancelAnimationFrame(frame);
    stream?.destroy();
    walk.dispose();
    acoustics.dispose();
    effects.dispose();
    director.dispose();
    deck.dispose();
    gpu?.release();
    root.remove();
  }
  function leave() {
    if (closed || journey.exiting) return;
    if (failed || !eye || !model) return close();
    kit.dismiss();
    overlay.suspend();
    scene._cancelAutowalk?.();
    chat.dismiss();
    unlock();
    // Let a held movement finish through the reverse flight. Key-up and
    // blur continue to cancel immediately through the ordinary walker.
    grab = null;
    loot.dismiss();
    if (scene.opaqueView === root) scene.opaqueView = null;
    journey.leave();
    changed = true;
  }
  function error(e) {
    if (closed || failed) return;
    failed = true;
    close();
    bus.emit('chat:system', { text: '3D unavailable. Returned to 2D. ' + (e.message || String(e)) });
  }
  function daylight() {
    const now = performance.now();
    const level = scene._light?.advanceLightLevel?.(now) ?? world.lightLevel ?? 0;
    night = clamp((level - 1) / 20, 0, 1);
    still = !options.motion || reducedMotion.matches || profile.get('ui.reducedMotion') === true;
    climate = skyConditions(world, night, model?.underground, Date.now(), scene._weather?.snapshot?.(now));
    const signature = JSON.stringify(climate);
    if (signature !== lastSky) {
      changed = true;
      lastSky = signature;
    }
    if (weather !== night) {
      root.classList.toggle('night', night > 0.5);
      changed = true;
      weather = night;
    }
  }
  function updateDeck() {
    root.classList.toggle('first', first);
    $('[data-orbit]').setAttribute('aria-pressed', String(!first));
    $('[data-eyes]').setAttribute('aria-pressed', String(first && !third));
    $('[data-shoulder]').setAttribute('aria-pressed', String(third));
    root.dataset.shoulder = String(third);
    const shortcut = viewHotkeyLabel();
    $('[data-close]').title = shortcut ? `Back to 2D (${shortcut} or Esc)` : 'Back to 2D (Esc)';
    const controls = first
      ? 'WASD Move · Shift Run · M Mouse · U Use · O Items · T Shoulder · Tab Kit · F Orbit'
      : 'Drag to orbit · Scroll to zoom · F First person';
    $('.d-help').textContent = `${controls} · Enter Chat · [ Commands · H Hide UI · ${shortcut || 'Esc'} 2D`;
    root.dataset.mode = first ? 'eyes' : 'orbit';
  }
  function reset() {
    loot.dismiss();
    yaw = first ? playerYaw(world.player) : -0.71;
    pitch = first ? -0.023 : -0.65;
    zoom = 1;
    grab = null;
    walk.stop();
    if (!first) unlock();
    actorsDue = 0;
    actorKey = '';
    bearing = -1;
    door = null;
    deck.reset();
    root.classList.remove('view-open');
    $('[data-view]').setAttribute('aria-expanded', 'false');
    changed = true;
    updateDeck();
    updateCompass();
    root.focus({ preventScroll: true });
  }
  function toggle(next) {
    third = false;
    first = next;
    reset();
  }
  function shoulder() {
    if (!first) toggle(true);
    third = !third;
    rig = shoulderRig();
    actorsDue = clock = 0;
    changed = true;
    updateDeck();
  }
  function scale(v) {
    zoom = first ? clamp(zoom * v, 0.76, 1.9) : clamp(zoom * v, 0.63, 3.8);
    changed = true;
  }
  function rotate(x, y) {
    focusOn = null;
    pointer = null;
    yaw += x;
    pitch = first ? clamp(pitch + y, -1.47, 1.42) : clamp(pitch + y, -1.5, -0.17);
    changed = true;
  }
  function look(dx, dy) {
    const speed = options.sensitivity / 100;
    rotate(dx * speed, dy * speed * (options.invert ? -1 : 1));
  }
  function status(people, actorCount) {
    const lines = [
      (metric.count + actorCount).toLocaleString('en-US') + ' triangles',
      model.objects.length + ' objects',
      model.houses.length ? model.houses.length + ' multis' : '',
      people.length + ' figures',
      metric.lights + ' lights',
      Math.round(metric.ms) + ' ms mesh',
      metric.threaded ? 'Worker' : 'Local',
      metric.missing ? metric.missing + ' terrain gaps' : '',
      metric.limited ? 'Budget reached' : '',
    ];
    out.textContent = lines.filter(Boolean).join('   ·   ');
  }
  function updateCompass() {
    const deg = ((Math.round(yaw / radians) % 360) + 360) % 360;
    if (deg === bearing) return;
    bearing = deg;
    const nearest = Math.round(deg / 45);
    const dial = $('[data-bearing]');
    if (dial.dataset.sector !== String(nearest)) {
      dial.dataset.sector = String(nearest);
      dial.textContent = '';
      for (let i = -2; i <= 2; i++) {
        const label = document.createElement('span');
        label.textContent = compass[(nearest + i + 8) % 8];
        dial.append(label);
      }
    }
    dial.style.transform = 'translateX(' + (nearest * 45 - deg) * 1.95 + 'px)';
    $('.d-heading b').textContent = deg + '°';
    $('.d-place svg').style.transform = 'rotate(' + -yaw + 'rad)';
  }
  // Death can replace the player's mobile before the name arrives again.
  let identity = world.player.serial,
    displayName = world.player.name;
  function updateInfo() {
    const m = world.player;
    if (identity !== m.serial || m.name) {
      displayName = m.name;
      identity = m.serial;
    }
    const vals = [
      [m.hp ?? m.hits, m.hpMax ?? m.hitsMax],
      [m.mana, m.manaMax],
      [m.stam ?? m.st, m.stamMax ?? m.stMax],
    ];
    const key = [world.mapId, m.x, m.y, m.z, displayName, ...vals.flat()].join(',');
    if (key === lastInfo) return;
    lastInfo = key;
    $('[data-realm]').textContent =
      (facets[world.mapId] ?? 'Facet ' + world.mapId) + '   /   ' + m.x + ', ' + m.y;
    $('h2').textContent = displayName || 'Traveller';
    root.querySelectorAll('.d-vitals>div').forEach((row, i) => {
      const [v, max] = vals[i],
        meter = row.querySelector('meter');
      meter.max = Math.max(1, max || 1);
      meter.value = v ?? 0;
      row.querySelector('b').textContent = max ? v + ' / ' + max : '—';
    });
  }
  function actorUpdate(now, cues) {
    const fullCrowd = !limited && ['high', 'ultra', 'cinematic'].includes(options.quality);
    const people = samplePeople(
      scene,
      world,
      assets,
      model,
      now,
      still ? null : effects.pose,
      fullCrowd ? 100 : 79,
      Number(root.dataset.aim) || 0,
    );
    if (!still && cues?.length) attend(people[0], people, cues);
    director.update(people, model, now, still, {
      limited: limited || options.quality === 'low',
      focus: Number(root.dataset.aim) || 0,
      hideSelf: first && !bodyVisible,
      quality: options.quality,
      wind: climate,
      exposureField,
      easeActors: gpu.stats.easeActors,
    });
    budgetRigs(
      people,
      model.overrides,
      now,
      still,
      limited || options.quality === 'low',
      first && !bodyVisible,
      Number(root.dataset.aim) || 0,
      gpu.stats.easeActors,
    );
    travellers = people.slice(1);
    dragonFire = !still && travellers.some((m) => m.enrage);
    remoteCast = travellers.some((m) => m.action === 'cast');
    playerFigure = people[0];
    lanterns = carriedLights(people);
    const gear = playerFigure?.gear;
    const heldKey = JSON.stringify([
      playerFigure?.body,
      playerFigure?.color,
      playerFigure?.ghost,
      playerFigure?.warMode,
      playerFigure?.equip,
      gear?.[1],
      gear?.[2],
      gear?.[7],
      gear?.[8],
      gear?.[14],
      gear?.[5],
      gear?.[13],
      gear?.[19],
      gear?.[22],
    ]);
    if (heldKey !== handKey) {
      handKey = heldKey;
      lastHorse = null;
      idleHands = drawHeld(createGeometry(2300), playerFigure);
      changed = true;
    }
    const hue = people[0]?.gear?.[25]?.color;
    const mountId = playerFigure?.gear?.[25]?.id;
    if (hue !== horseColor || horseId !== mountId) {
      lastHorse = null;
      horseId = mountId;
      horseColor = hue;
      changed = true;
    }
    // The player is the first entry. Moving the first-person camera must
    // not rebuild the crowd or its shadow map on every step.
    const visible = idlePoses(
      first && !bodyVisible ? travellers : people,
      now,
      model,
      first && !journey.active && !replay.recording ? rendered : null,
      gpu.stats,
    );
    const key = (model.overrides?.rigRevision ?? 0) + '/' + JSON.stringify(visible);
    if (key !== actorKey) {
      coverage.actors(people, model.overrides);
      const actors = figures(visible, false, model.overrides, fullCrowd);
      gpu.setActors(actors, visible);
      if (first) deck.api.setActors(visible, actors);
      status(people, actors.count);
      actorKey = key;
      changed = true;
    }
    actorsDue =
      now +
      (director.active || visible.some((m) => m.stride || m.lift || m.action || m.rigTime)
        ? limited
          ? 50
          : 33
        : 150);
  }
  function apply(next, mesh) {
    if (closed || failed) return;
    if (model?.overrides !== next.overrides) handKey = null;
    model = next;
    forgeFixtures = mesh.lamps.filter(l => l.serial && (l.art === 0xfb1 || l.art === 0x197e));
    exposureField = mesh.field;
    easing = null;
    rewind = false;
    revision++;
    rendered = null;
    gpu.setScene(model, mesh);
    replay.scene(model, mesh);
    deck.api.setScene(model, mesh);
    field.scene(model, mesh);
    const extras = prepareReliefs(mesh.unlisted, assets);
    coverage.scene(mesh.unlisted, extras);
    leaves.setScene(model, mesh.doorLeaves, extras);
    root.dataset.reliefs = String(extras.length);
    root.dataset.origin = [model.map, model.ox, model.oz].join(',');
    root.dataset.underground = String(model.underground);
    const { count, lights, ms, missing, limited, threaded } = mesh;
    metric = { count, lights, ms, missing, limited, threaded, animated: mesh.animated };
    actorKey = '';
    actorsDue = 0;
    changed = true;
    clock = 0;
  }
  function loop(now) {
    if (closed || failed) return;
    if (!world.player || !root.isConnected || scene.gc.scene !== scene) return close();
    try {
      if (replay.active) {
        frame = requestAnimationFrame(loop);
        return;
      }
      const cpuStart = performance.now();
      stream.tick(now);
      kit.benchmark.tick(now, document.hidden);
      if (kit.benchmark.active || (replay.recording && now >= animationDue)) changed = true;
      if (!model || needsOrigin(model, world.player, world.mapId, 10)) {
        if (journey.exiting) return close();
        if (model) {
          gpu.clearScene();
          model = rendered = null;
          deck.reset();
          field.update({ first: false }, null, now, true);
          rig = shoulderRig();
          scene._cancelAutowalk?.();
          canvas.style.visibility = 'hidden';
        }
        wait.hidden = false;
        delete root.dataset.ready;
        if (!journey.active) walk.stop();
        frame = requestAnimationFrame(loop);
        return;
      }
      canvas.style.visibility = '';
      if (focusOn) {
        const m = world.mobiles.get(focusOn.serial),
          p = world.player;
        if (m && !m.hidden && now < focusOn.until && first && !still) {
          const delta = Math.atan2(m.x - p.x, p.y - m.y) - yaw;
          yaw += Math.atan2(Math.sin(delta), Math.cos(delta)) * Math.min(1, (now - lastFrame) / 100);
          changed = true;
        } else focusOn = null;
      }
      let pos = walk.tick(now, yaw, model);
      if (rewind && first && !still) easing = cameraCorrection(eye, pos, now, deck.api.distance);
      rewind = false;
      if (pos.moving || pos.dead !== eye?.dead || !first || still) easing = null;
      if (easing) {
        const adjusted = easing(now);
        if (adjusted) pos = adjusted;
        else easing = null;
      }
      if (first && (!eye || pos.moving || eye.x !== pos.x || eye.y !== pos.y || eye.z !== pos.z))
        changed = true;
      if (eye?.dead !== pos.dead || eye?.mounted !== pos.mounted) changed = true;
      eye = pos;
      if (journey.active) {
        flight = journey.frame(now, first, still, pos, yaw);
        if (journey.exiting && !flight) return close();
        changed = true;
      }
      const leafMesh = leaves.frame(world, now, still, loot.check(), loot.preview);
      if (leafMesh) {
        revision++;
        if (leafMesh.boatsChanged) actorsDue = 0;
        gpu.setDoors(leafMesh);
        replay.doors(leafMesh);
        deck.api.setDoors(leafMesh);
        changed = true;
      }
      const shoulderView = third
        ? rig(pos, yaw, pitch, now, deck.api.distance, still, revision, clean && options.frameHero)
        : null;
      // Carry the actual collision-limited shoulder through the reverse arc.
      // Otherwise the first frame of F8 would jump from behind the rider to their eyes.
      const showBody = !!shoulderView?.body || !!(first && flight?.lift > (pos.mounted ? 1.54 : 0.92));
      if (showBody !== bodyVisible) {
        bodyVisible = showBody;
        actorsDue = 0;
        changed = true;
      }
      const step = stride(
        pos,
        model,
        now,
        yaw,
        world.player,
        first && !still && !journey.active && !easing ? options.gait / 100 : 0,
      );
      let lensEye = gaitEye(shoulderView?.eye ?? pos, step, !!shoulderView);
      if (shoulderView?.body && flight?.arrival != null) {
        const a = flight.arrival;
        lensEye = {
          ...pos,
          x: pos.x + (lensEye.x - pos.x) * a,
          y: pos.y + (lensEye.y - pos.y) * a,
          z: pos.z + (lensEye.z - pos.z) * a,
        };
      }
      if (
        first &&
        (lensEye.x !== rendered?.eye.x || lensEye.y !== rendered?.eye.y || lensEye.z !== rendered?.eye.z)
      )
        changed = true;
      const plot = !first && housing.editing ? housing.plot(model, scene._ui, canvas.clientWidth) : null;
      const closeScale = framing(
        now,
        first && options.closeFocus && !third && !still && !eye.dead && !journey.active && world.player.warMode,
        travellers,
        lensEye,
        yaw,
        Number(root.dataset.aim),
      );
      const lensZoom = first ? zoom * zoomForFov(options.fov) * closeScale : plot ? zoom * 2.6 : zoom;
      if (rendered?.zoom !== lensZoom) changed = true;
      if (plot?.offset !== rendered?.plot?.offset || plot?.y !== rendered?.plot?.y) changed = true;
      const signal = watchLight(world, model);
      const forges = forgeHeat(world, model, forgeFixtures, still || !options.flashes ||
        (!!world.minocForges && !flashAllowed()));
      if (forges?.length !== rendered?.forges?.length ||
          forges?.some((h, i) => h.power !== rendered.forges[i].power || h.serial !== rendered.forges[i].serial))
        changed = true;
      const aurora = polar(world, model, now, night, climate, still, first && !eye.dead);
      const lodestar = aurora && activeCrystal(world, aurora);
      if (
        !!aurora !== !!rendered?.aurora ||
        lodestar?.[0] !== rendered?.lodestar?.[0] ||
        lodestar?.[2] !== rendered?.lodestar?.[2] ||
        (still && aurora?.[0] !== rendered?.aurora?.[0])
      )
        changed = true;
      if (signal !== rendered?.watchLight) changed = true;
      rendered = {
        forges,
        aurora,
        lodestar,
        watchLight: signal,
        first,
        eye: lensEye,
        origin: shoulderView?.body || step ? pos : null,
        yaw,
        plot,
        pitch: shoulderView?.pitch ?? pitch,
        zoom: lensZoom,
      };
      const cueTime = world.combatTelegraphs?.length && !eye.dead ? Date.now() : 0;
      const cues = cueTime ? activeCombatCues(world, cueTime) : undefined;
      if (now >= actorsDue || poseRevision !== effects.revision) {
        poseRevision = effects.revision;
        actorUpdate(now, cues);
      }
      if (now >= previewDue && !journey.active) {
        const cursor = housing.active && pointer && document.pointerLockElement !== canvas ? pointer : null;
        const line = housing.active ? controls.ray(cursor) : null;
        const ground =
          line && !housing.editing && first
            ? deck.api.aim(line.eye, line.yaw, line.pitch, rendered.origin).ground
            : null;
        if (housing.frame(model, gpu, line, ground)) changed = true;
        previewDue = now + (housing.active ? 48 : 145);
      }
      if (markModel !== model || now >= clock) {
        const batch = regionalMarks(model, regionalScene(world), now);
        if (marks !== batch) changed = true;
        marks = batch;
        markModel = model;
      }
      if (now >= clock) {
        clock = now + 140;
        updateInfo();
        daylight();
        kit.update(now, eye.dead, diagnostics);
        if (first) deck.update(now);
        door = first ? nearDoor(model, eye, yaw) : null;
        $('[data-door]').hidden = !door;
        if (door) $('[data-door]').textContent = 'E · ' + (door.doorOpen ? 'Close' : 'Open') + ' door';
      }
      const combat = !eye.dead && (remoteCast || cues?.some((cue) =>
        cue.sourceSerial === playerFigure?.serial || cue.targetSerial === playerFigure?.serial));
      const animated = effects.active || dragonFire || combat;
      const timed =
        (first &&
          (metric.animated ||
            gpu.stats.atmosphereActive ||
            aurora ||
            model.underground ||
            climate.rain ||
            climate.snow ||
            climate.storm ||
            metric.lights ||
            livingScene(world).sites.length ||
            lanterns.length) &&
          !still &&
          now >= animationDue) ||
        (!first && forges && !still && now >= animationDue && forges.some(h => h.power > 0)) ||
        (animated
          ? now >= effectsDue
          : !!root.dataset.motion || root.dataset.fx === 'true');
      field.update(rendered, model, now, clean || !!journey.active);
      // Timing between actual draws includes intentional idle gaps. Only
      // consecutive frames tell us if the GPU is falling behind.
      const elapsed = now - lastFrame;
      lastFrame = now;
      const sustained = drewLastFrame && (changed || timed) && elapsed < 500;
      drewLastFrame = !!(changed || timed);
      acoustics.update(yaw, world, model, travellers, climate, now, playerFigure);
      if (changed || timed) {
        updateCompass();
        const scaleAllowed = sampleDetail(gpu.stats, elapsed, sustained, cpuMs);
        const pixels = governor(elapsed, sustained && scaleAllowed);
        if (pixels) {
          gpu.setLimit(pixels);
          limited = pixels < 1400;
        }
        effectsDue = now + (still ? 100 : limited ? 32 : 15);
        animationDue =
          now +
          (limited
            ? 132
            : climate.rain || climate.snow || aurora?.[2] > 0 || (signal && night > 0.24)
              ? 33
              : 84);
        const tells = combat
          ? { cues, at: cueTime, compact: limited || gpu.stats.easeActors || options.quality === 'low' }
          : undefined;
        const fx = animated ? effects.frame(model, now, still, travellers, playerFigure, tells) : null;
        const gestureMotion = fx?.motion ?? (!still && director.gesture(now));
        if (gestureMotion?.bearing) {
          // Project into the actual camera rather than the avatar heading.
          const { x, z } = gestureMotion.bearing;
          gestureMotion.impactPush = -Math.cos(yaw) * x - Math.sin(yaw) * z;
          gestureMotion.impactFront = Math.sin(yaw) * x - Math.cos(yaw) * z;
        }
        if (first && eye.mounted && !bodyVisible) {
          const moving = eye.moving && !still;
          const busy = !!(gestureMotion || playerFigure?.action);
          const tick = still || limited ? undefined : playerFigure?.wildTick;
          if (!lastHorse || moving || moveHorse || handsBusy !== busy || horseTick !== tick) {
            mount.reset();
            drawHorseView(
              mount,
              moving ? now : 0,
              horseColor,
              playerFigure?.gear?.[25],
              playerFigure,
              busy || limited,
            );
            lastHorse = mount.finish();
            moveHorse = moving;
            horseTick = tick;
            handsBusy = busy;
          }
        }
        hands.reset();
        const gesture =
          first && !bodyVisible && !eye.dead && gestureMotion
            ? drawGesture(hands, playerFigure, gestureMotion)
            : null;
        const liveView = {
          ghostShip: ghostWaters(world, model, now),
          keels: still ? undefined : movingKeels(model, world, now),
          living: livingScene(world),
          marks,
          hidePlayer: first && !bodyVisible,
          gestureMotion,
          ...rendered,
          cutawayY: housing.cutawayY,
          night,
          climate,
          horizon: options.horizon,
          still,
          flashes: options.flashes && !still && flashAllowed(),
          flight,
          time: now,
          dead: eye.dead,
          fx,
          panel: windows(model, now),
          lanterns,
          playerEye: pos,
          playerFigure,
          travellers,
          fxFlash: Math.max(fx?.skyFlash ?? 0, model.underground ? 0 : (scene._weather?.lightningAt?.(now) ?? 0)),
          step,
          gesture: gesture ?? (first && !eye.dead && !bodyVisible ? idleHands : null),
          horse: first && eye.mounted && !bodyVisible ? lastHorse : null,
        };
        gpu.render(liveView, world);
        cpuMs = performance.now() - cpuStart;
        if (replay.recording) replay.capture(liveView);
        // Stop drawing the map as soon as the incoming flight fully covers it.
        if (!journey.active || (!journey.exiting && flight?.opacity === 1)) scene.opaqueView = root;
        const motion = gesture ? gestureMotion.kind : '';
        const fxActive = String(fx?.data.length > 0);
        if (root.dataset.motion !== motion) root.dataset.motion = motion;
        if (root.dataset.fx !== fxActive) root.dataset.fx = fxActive;
        changed = false;
        if (!journey.active && root.dataset.ready !== 'true') {
          wait.hidden = true;
          root.dataset.ready = 'true';
        }
        if (root.dataset.threaded !== String(metric.threaded))
          root.dataset.threaded = String(metric.threaded);
      }
      frame = requestAnimationFrame(loop);
    } catch (e) {
      error(e);
    }
  }
  function hide() {
    clean = !clean;
    root.classList.toggle('clean', clean);
  }
  function mouse() {
    if (!first) return;
    if (document.pointerLockElement === canvas) return unlock();
    if (!canvas.requestPointerLock) return;
    try {
      canvas.requestPointerLock()?.catch(() => {});
    } catch {
      /* drag works without mouse capture */
    }
  }
  function useDoor() {
    if (!first || !model || !eye) return;
    const d = nearDoor(model, eye, yaw);
    if (d && world.items.has(d.serial)) scene._sendWorldUse(d.serial);
  }
  function keys(e) {
    if (replay.active || e.target?.closest?.('dialog.uo-glass')) return;
    if (chat.owns(e.target) || overlay.key(e) || routeAdventureKey(e)) return;
    e.stopImmediatePropagation();
    const down = e.type === 'keydown';
    if (e.isComposing || e.keyCode === 229) return;
    if (down && isViewHotkey(e)) {
      e.preventDefault();
      return leave();
    }
    if (journey.active) {
      // A modifier held during key-up must not strand a movement key.
      if (first && (!down || (!e.ctrlKey && !e.altKey && !e.metaKey && !e.repeat))) walk.key(e.code, down);
      if (down && !e.repeat && e.key === 'Escape') leave();
      e.preventDefault();
      return;
    }
    if (down && e.key === 'Alt' && !e.repeat) {
      unlock();
      e.preventDefault();
      return;
    }
    if (down && (e.ctrlKey || e.altKey || e.metaKey)) return;
    if (down && kit.key(e)) {
      e.preventDefault();
      return;
    }
    const enter = e.key === 'Enter' && !e.target?.matches?.('button,select');
    if (down && (enter || e.key === '[' || e.key === '/')) {
      e.preventDefault();
      if (!e.repeat) chat.open(enter ? '' : e.key);
      return;
    }
    if (down && e.target?.tagName === 'SELECT' && e.key !== 'Tab') {
      if (e.key === 'Escape') {
        root.focus();
        return;
      }
      if (!/^(Key[WASDCQRGUXVFMHEY]|Digit[1-4])$/.test(e.code)) return;
      root.focus({ preventScroll: true });
    }
    if (first && !e.repeat && walk.key(e.code, down)) {
      if (down && e.code.startsWith('Key')) scene._cancelAutowalk?.();
      e.preventDefault();
      return;
    }
    if (!down) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      if (document.pointerLockElement === canvas) return unlock();
      if (controls.returnItem()) return;
      if (loot.visible) return loot.dismiss();
      if (first && deck.key(e)) return;
      return leave();
    }
    if (e.key === 'Tab') {
      if (clean) hide();
      const buttons = [...root.querySelectorAll('button,select')].filter((b) => b.offsetWidth);
      const i = buttons.indexOf(document.activeElement);
      buttons[(i + (e.shiftKey ? -1 : 1) + buttons.length) % buttons.length]?.focus();
      e.preventDefault();
      return;
    }
    if (e.key.startsWith('Arrow')) {
      e.preventDefault();
      rotate(
        e.key === 'ArrowRight' ? 0.1 : e.key === 'ArrowLeft' ? -0.1 : 0,
        e.key === 'ArrowUp' ? 0.075 : e.key === 'ArrowDown' ? -0.075 : 0,
      );
    }
    if (e.repeat) return;
    if (first && deck.key(e)) {
      e.preventDefault();
      return;
    }
    if (e.code === 'KeyT') shoulder();
    if (first && e.code === 'KeyO') toggleItems();
    if (e.code === 'KeyF') toggle(!first);
    if (e.code === 'KeyM') mouse();
    if (e.code === 'KeyH') hide();
    if (e.code === 'KeyE') useDoor();
  }
  current = {
    scene,
    close,
    switchView(next) {
      if (failed || journey.exiting) return false;
      if (!journey.active && next !== first) toggle(next);
      return true;
    },
  };
  bind(window, 'keydown', keys, true);
  bind(window, 'keyup', keys, true);
  // Pointer clicks should not leave a button armed for the next Enter.
  // Keyboard activation keeps its normal focus order.
  bind(root, 'click', (e) => {
    if (
      e.detail &&
      !closed &&
      root.contains(document.activeElement) &&
      document.activeElement.matches('button') &&
      !chat.active
    )
      root.focus({ preventScroll: true });
  });
  bind(window, 'resize', () => {
    gpu?.resize();
    changed = true;
  });
  bind(document, 'pointerlockchange', () => {
    grab = null;
    $('[data-look]').textContent = document.pointerLockElement === canvas ? 'Release mouse' : 'Mouse look';
  });
  bind(canvas, 'mousemove', (e) => {
    if (first && document.pointerLockElement === canvas) look(e.movementX * 0.003, -e.movementY * 0.003);
  });
  // The isometric client accepts clicks on any canvas at document level.
  // Browsers dispatch compatibility mouse events even after pointer events.
  root.oncontextmenu = (e) => {
    if (!chat.owns(e.target)) e.preventDefault();
  };
  for (const type of [
    'pointerdown',
    'pointerup',
    'pointermove',
    'pointercancel',
    'click',
    'dblclick',
    'contextmenu',
    'wheel',
    'mousedown',
    'mouseup',
    'mousemove',
    'touchstart',
    'touchmove',
    'touchend',
    'touchcancel',
  ]) {
    root.addEventListener(type, (e) => e.stopPropagation());
  }
  canvas.onpointerdown = (e) => {
    if (e.button !== 0) return;
    if (journey.active || chat.active || kit.active) controls.skipClick();
    if (journey.active) return;
    if (chat.active) return chat.dismiss();
    if (kit.active) return kit.dismiss();
    focusOn = null;
    root.focus({ preventScroll: true });
    if (document.pointerLockElement === canvas) {
      if (first) controls.click(e);
      return;
    }
    canvas.setPointerCapture(e.pointerId);
    grab = { id: e.pointerId, x: e.clientX, y: e.clientY, travel: 0 };
  };
  canvas.onpointermove = (e) => {
    pointer = e;
    if (!grab || e.pointerId !== grab.id) return;
    const dx = e.clientX - grab.x,
      dy = e.clientY - grab.y;
    grab.x = e.clientX;
    grab.y = e.clientY;
    grab.travel += Math.abs(dx) + Math.abs(dy);
    look(dx * (first ? 0.005 : 0.009), -dy * (first ? 0.004 : 0.005));
  };
  canvas.onpointerup = (e) => {
    if (!grab || grab.id !== e.pointerId) return;
    if (grab.travel < 4) controls.click(e);
    else controls.skipClick();
    grab = null;
  };
  canvas.onlostpointercapture = () => {
    grab = null;
  };
  canvas.onwheel = (e) => {
    e.preventDefault();
    if (journey.active || chat.active) return;
    if (e.ctrlKey && first && e.deltaY > 0 && zoom <= 0.76) return leave();
    scale(Math.exp(-clamp(e.deltaY, -150, 150) * 0.002));
  };
  canvas.ondblclick = (e) => {
    if (clean) hide();
    else if (!housing.active && !e.shiftKey && first) controls.click(e, true);
  };
  canvas.oncontextmenu = (e) => {
    if (!journey.active) controls.context(e);
  };
  $('[data-shoulder]').onclick = shoulder;
  $('[data-plus]').onclick = () => scale(1.2);
  $('[data-minus]').onclick = () => scale(1 / 1.2);
  $('[data-orbit]').onclick = () => toggle(false);
  $('[data-eyes]').onclick = () => toggle(true);
  $('[data-look]').onclick = mouse;
  $('[data-view]').onclick = () => {
    kit.dismiss();
    const show = root.classList.toggle('view-open');
    $('[data-view]').setAttribute('aria-expanded', String(show));
  };
  $('[data-door]').onclick = useDoor;
  $('[data-hide]').onclick = hide;
  $('[data-reset]').onclick = reset;
  $('[data-refresh]').onclick = () => {
    if (failed) return openDiorama(scene, first);
    stream?.refresh();
  };
  $('[data-close]').onclick = leave;
  canvas.addEventListener('webglcontextlost', () =>
    error(Error('WebGL context lost. Use Refresh to restore the view.')),
  );
  reset();
  if (carry) walk.inherit(carry);
  daylight();
  try {
    wait.textContent = 'Preparing light and motion…';
    gpu = await mountWorldMesh(
      ui.signal,
      canvas,
      (count) => {
        root.dataset.materials = String(count);
        changed = true;
      },
      assets.texmapAtlas,
      pack,
      {
        assets,
        changed: () => {
          changed = true;
        },
      },
    );
    if (closed) return gpu?.release();
    wait.textContent = 'Surveying the area…';
    gpu.setQuality(options.quality);
    stream = createSceneStream({
      scene,
      world,
      assets,
      custom: houseManager,
      apply,
      onError: error,
      getLocalCatalogue: () => net.nodeUONegotiated,
    });
    overlay.diagnostics = () => ({
      graphics: { ...gpu.stats, benchmark: kit.benchmark.result },
      terrain: { ...stream.stats },
      coverage: coverage.report(),
    });
    frame = requestAnimationFrame(loop);
  } catch (e) {
    error(e);
  }
}
