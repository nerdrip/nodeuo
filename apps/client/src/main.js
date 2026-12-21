// Browser-side entry point. Mirrors ClassicUO's
// ClassicUO.Bootstrap/Program.cs — only its job is to (1) construct the
// GameController, (2) install the LoginScene, (3) hand control over to the
// Pixi ticker.
//
// Net handlers are registered once here so they survive scene swaps.

// Strip one-time staff credentials before loading the game.
import './scenes/lab-join.js';
import { GameController, clientPerfStats } from './core/game-controller.js';
import { net } from './net/net-client.js';
import { registerHandlers } from './net/handlers.js';
import { bus } from './core/event-bus.js';
import { assets } from './assets/asset-manager.js';
import { startKeepAlive, stopKeepAlive } from './net/keep-alive.js';
import { systemCursor } from './managers/system-cursor.js';
import { world } from './world/world.js';
import { clientGumpDefinitions } from './managers/client-gump-definitions.js';
import { installNodeUOServices } from './net/nodeuo-services.js';
import { installNodeUOJsonProtocol } from './net/nodeuo-modern.js';

const mount = document.getElementById('app');
if (!mount) throw new Error('#app mount point missing');

// Loading splash — shown until the first interactive scene takes over.
// CUO has its own animated loader; we keep it minimal: brand text +
// a progress hint. The DOM node sits OVER the Pixi canvas, no Pixi
// dependency, so it's visible the millisecond the script runs.
const splash = document.createElement('div');
splash.id = 'uo-splash';
splash.style.cssText = `
  position:fixed; inset:0; z-index:9999;
  display:flex; flex-direction:column; align-items:center; justify-content:center;
  background:radial-gradient(ellipse at 50% 40%,#203e40 0%,#101f25 44%,#071016 90%);
  color:#f5dcab; font-family:Georgia,'Times New Roman',serif;
  transition:opacity 0.4s ease;
`;
splash.innerHTML = `
  <div style="font-size:clamp(38px,9vw,58px);letter-spacing:2px;text-shadow:0 2px 6px #0009;">N<span style="font-size:.78em">ODE</span>UO</div>
  <div style="margin-top:5px;font-size:12px;letter-spacing:4.5px;color:#eaca8d;">ULTIMA ONLINE</div>
  <div style="margin-top:34px;width:min(78vw,340px);">
    <div style="height:5px; background:#071317; border:1px solid #776744; border-radius:4px; overflow:hidden;">
      <div id="uo-splash-bar" style="height:100%; width:0%; background:linear-gradient(90deg,#297868,#78c6aa 70%,#f3d9a1); transition:width 0.2s ease;"></div>
    </div>
    <div id="uo-splash-status" style="margin-top:15px; font:11px 'Segoe UI',sans-serif; color:#abc3bd; text-align:center; letter-spacing:1px;">BOOTING</div>
  </div>
`;
document.body.appendChild(splash);
const setSplash = (msg, percent) => {
  const s = splash.querySelector('#uo-splash-status');
  const b = splash.querySelector('#uo-splash-bar');
  if (s) s.textContent = msg;
  if (b && Number.isFinite(percent)) b.style.width = `${Math.max(0, Math.min(100, percent | 0))}%`;
};

const gc = new GameController(mount);
let worldServices = null;
let worldServicesPromise = null;
// LoginScene starts this preload when the user commits a character. That
// overlaps the final server handshake with module fetch/evaluation and keeps
// world-only managers off the initial login path.
gc.prepareWorld = () => {
  const report = (progress, label) => bus.emit('world:bootstrap-progress', {
    progress: Math.max(0, Math.min(1, Number(progress) || 0)),
    label: String(label || 'Preparing world'),
  });
  worldServicesPromise ??= Promise.all([
    (async () => {
      report(0.02, 'Reading world manifests');
      await assets.init({
        facet: world.mapId,
        onProgress: (pct, label) => report(0.04 + Math.max(0, Math.min(1, pct)) * 0.78, label),
      });
      report(0.84, 'World assets ready');
    })(),
    import('./bootstrap-world.js').then((module) => {
      report(0.90, 'Starting world services');
      return module;
    }),
  ]).then(([, { installWorldServices }]) => {
      worldServices = installWorldServices(bus);
      report(1, 'World services ready');
      return worldServices;
    }).catch((error) => {
      // A transient asset/network failure must not poison every later login.
      worldServicesPromise = null;
      throw error;
    });
  return worldServicesPromise;
};
setSplash('INITIALISING RENDERER', 5);
setSplash('LOADING INTERFACE DEFINITIONS', 8);
await clientGumpDefinitions.load();
await gc.init();

// Pre-load static asset manifests + the hues palette texture. Atlas pages
// and map blocks are fetched lazily (on first use). Failures here are
// non-fatal — the renderer has placeholder fallbacks.
gc.setStatus('loading assets…');
setSplash('LOADING ATLASES', 15);
try {
  await assets.initLogin({
    onProgress: (pct, label) => {
      // pct is 0..1 within the asset loader; clamp into the 15-95 % band.
      const overall = 15 + Math.round(pct * 80);
      setSplash(label.toUpperCase(), overall);
    },
  });
  // Expose the login subset for character-creation preview. Full world
  // assets are prepared after the user commits a character.
  // runs before GameScene mounts and can't import assets directly
  // without a circular reference).
  try {
    globalThis.__assets = assets;
    if (typeof window !== 'undefined') window.__assetsBase = '/assets';
  } catch { /* SSR */ }
}
catch (e) { console.warn('[main] asset init failed', e); }
gc.setStatus('idle');
setSplash('OPENING LOGIN', 100);

// One-time handler registration. The registerHandlers() table just sets
// entries on net._handlers (a Map) — calling it again is harmless but the
// single-call here keeps things obvious.
registerHandlers(net);
installNodeUOServices(net, { performanceStats: clientPerfStats, assets });
installNodeUOJsonProtocol(net);

// Use the classic art.mul cursor sprites in place of the OS pointer.
// Keep the OS pointer visible during startup while the cursor
// manager polls the atlas. Switch to the sprite as soon as
// `cursorsImage` finishes loading.
systemCursor.install();

// Surface unhandled opcodes during development so we know which
// PHASE-1+ opcodes are landing before we wire decoders.
bus.on('net:unhandled', ({ opcode }) => {
  if (import.meta.env.DEV) {
    console.debug(`[net] unhandled opcode 0x${opcode.toString(16).padStart(2, '0')}`);
  }
});

// Start the 20s keep-alive once the socket is open; stop on close.
bus.on('net:open',  () => startKeepAlive());
bus.on('net:close', (info) => {
  stopKeepAlive();
  // Surface the close reason — the previous reload showed the game scene
  // briefly then bounced back to login, which means the socket got closed
  // somewhere between LoginConfirm and the first frame. Log code + reason
  // so we can pinpoint the culprit (server crash, kicked, idle timeout).
  console.warn('[net] socket closed', info);
});

// OPT WIN#2 (2026-05-07): register service worker so atlas PNG / .bin /
// .json get cached forever (content-hashed URLs invalidate on re-deploy).
// Skip in dev — vite serves through its dev server and SW would mask
// hot-reload changes. `import.meta.env.PROD` is true on `vite build`.
// Defer SW registration past initial paint so the registration handshake
// + script fetch don't compete with critical asset downloads. `load`
// fires after first frame, then we wait one rAF more before kicking it
// off.
if ('serviceWorker' in navigator && import.meta.env.PROD) {
  const registerSw = () => {
    requestAnimationFrame(() => {
      navigator.serviceWorker.register('/sw.js').catch((e) => {
        console.warn('[sw] registration failed:', e?.message ?? e);
      });
    });
  };
  if (document.readyState === 'complete') registerSw();
  else window.addEventListener('load', registerSw, { once: true });
}

const { LoginScene } = await import('./scenes/login-scene.js');
await gc.setScene(new LoginScene(gc));

// Fade the splash out once the LoginScene is up. Keep it in DOM for
// 600ms — enough for the fade to complete — then remove entirely so
// pointer events fall through to the game.
splash.style.opacity = '0';
setTimeout(() => splash.remove(), 600);

// expose for ad-hoc debugging in DevTools
if (import.meta.env.DEV || new URLSearchParams(globalThis.location?.search ?? '').has('runtimeAudit')) {
  /** @type {any} */ (globalThis).__uo = {
    gc, net, bus, world,
    get camera() { return worldServices?.camera ?? null; },
    get diagnostics() { return worldServices?.diagnosticsManager ?? null; },
  };
}
