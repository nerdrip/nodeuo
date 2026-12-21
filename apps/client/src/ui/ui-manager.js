import { ownsDomInput } from './dom-input.js';

// UIManager — top-level UI controller. Mirrors ClassicUO's
// Game/Managers/UIManager.cs.
//
// Owns:
//   - the list of open Gumps (Z-ordered, last = top)
//   - mouse routing: hit-test top-down, dispatch enter/leave/click/drag
//   - keyboard focus: one control may have it at a time
//   - drag handling: gumps with `canMove = true` track mouse-down on
//     their drag handle (defaults to whole gump background) and follow
//     subsequent mousemoves until release
//   - page swap requests from buttons inside server gumps
//
// Constructed once, attached to a Pixi Container that lives in the
// scene's UI overlay layer.

import { bus } from '../core/event-bus.js';
import { dragDrop } from '../managers/drag-drop.js';
import { profile } from '../managers/profile-manager.js';
import { uiManagerInstance } from './ui-manager-singleton.js';
import { Graphics } from 'pixi.js';
import { auditGumpQuality } from './ui-quality.js';
import { clientGumpDefinitions } from '../managers/client-gump-definitions.js';
import { mountGumpStudio } from './gump-studio.js';

// Audit #46 P2 — convenience accessor used by show-modal helpers
// (showMessageBox, showRaceChange, showChatChooseName). Acts as a
// proxy that delegates every call to the *current* scene's UIManager
// (the singleton in `ui-manager-singleton.js`). Calling a method on a
// not-yet-bound singleton is a silent no-op so it's safe to invoke
// from login-scene popups before GameScene mounts.
const UI_PROXY_METHODS = [
  'addGump', 'removeGump', 'findGump', 'bringToFront',
  'setModal', 'clearModal', 'isModalOpen', 'canReceiveInput',
  'show', 'topClosableGump', 'searchOpenGumps', 'closeUnpinnedGumps',
  'recoverGumps', 'recentlyClosedGumps', 'reopenLastGump', 'resetGump',
];
const _proxy = {};
for (const m of UI_PROXY_METHODS) {
  _proxy[m] = (...args) => {
    const mgr = uiManagerInstance.get();
    if (!mgr) return undefined;
    // `show` is an alias for addGump used by older code paths.
    if (m === 'show') return mgr.addGump?.(...args);
    return typeof mgr[m] === 'function' ? mgr[m](...args) : undefined;
  };
}
export const uiManager = _proxy;

const DOUBLE_CLICK_MS = 350;
// CUO `Constants.MIN_PICKUP_DRAG_DISTANCE_PIXELS = 5`. Below 5 px a
// trembling hand was triggering an unwanted lift and stealing the
// double-click window for items in containers / paperdoll slots.
const DRAG_THRESHOLD_PX = 5;

export class UIManager {
  /** @param {import('pixi.js').Container} parent  the Pixi container we mount gumps under */
  constructor(parent) {
    /** @type {import('pixi.js').Container} */
    this.parent = parent;
    /** @type {import('./gump.js').Gump[]} */
    this.gumps = [];
    /** @type {import('./gump.js').Gump[]} gumps with per-frame tick hooks */
    this.tickGumps = [];
    /** @type {import('./control.js').Control | null} */
    this.focused = null;
    /** @type {import('./control.js').Control | null} */
    this.hovered = null;
    /** @type {{ ctrl: import('./control.js').Control, btn: number, sx: number, sy: number, lx:number, ly:number, t:number, moved:boolean } | null} */
    this._pressed = null;
    /** @type {{ gump: import('./gump.js').Gump, ox: number, oy: number } | null} */
    this._dragging = null;
    /** @type {{ ctrl: import('./control.js').Control, t: number } | null} */
    this._lastClick = null;
    /** dispatcher for `[opcode, params]` button presses inside server-driven gumps */
    this.serverGumpResponder = null;
    // Last mousemove screen coords. Useful for controls whose drag
    // pipeline needs the global cursor position but only receives
    // control-local lx/ly (e.g. the spellbook icon spawning a hotbar
    // shortcut at the press point).
    this.lastMouseX = 0;
    this.lastMouseY = 0;
    this._pickVersion = 0;
    this._pickCache = null;
    this._pickControlHit = { control: null, lx: 0, ly: 0 };
    this._pickScreenHit = { gump: null, control: null, lx: 0, ly: 0 };
    this.scale = 1;
    this._focusRing = new Graphics();
    this._focusRing.eventMode = 'none';
    this._focusRing.visible = false;
    // Pointer clicks must not paint a yellow rectangle over native UO
    // button art. The ring remains available for Tab/gamepad navigation.
    this._focusVisible = false;
    this.parent.addChild(this._focusRing);
    this._debugOverlay = new Graphics();
    this._debugOverlay.eventMode = 'none';
    this._debugOverlay.visible = false;
    this.parent.addChild(this._debugOverlay);
    this._gamepad = { buttons: new Set(), axisAt: 0 };
    this._closedGumps = [];
    this._destroying = false;
    this.setScale(profile.get('ui.scale'));
    try {
      globalThis.localStorage?.setItem?.('uo.reduced-motion', profile.get('ui.reducedMotion') ? '1' : '0');
    } catch { /* storage unavailable */ }
    this._profileUnsubs = [
      bus.on('profile:changed', ({ path, value } = {}) => {
        if (path === 'ui.scale') this.setScale(value);
        if (path === 'ui.reducedMotion') {
          try { globalThis.localStorage?.setItem?.('uo.reduced-motion', value ? '1' : '0'); }
          catch { /* storage unavailable */ }
        }
      }),
      bus.on('profile:bound', () => this.setScale(profile.get('ui.scale'))),
      bus.on('profile:reset', () => this.setScale(profile.get('ui.scale'))),
      bus.on('ui:viewport-resized', ({ width, height } = {}) => {
        const viewport = { width: Number(width) || innerWidth, height: Number(height) || innerHeight };
        profile.saveResolutionLayout?.(this._layoutViewport ?? viewport);
        const result = profile.activateResolutionLayout?.(viewport);
        this._layoutViewport = viewport;
        if (result?.found) {
          for (const gump of this.gumps) {
            const state = profile.loadGumpState?.(gump.positionKey);
            if (state) gump.setPosition?.(state.x, state.y);
          }
        }
        this.recoverGumps(viewport);
      }),
    ];

    // Wire DOM events. We listen on `window` so the UI keeps responding
    // even when the cursor leaves the canvas (drag continues past edge).
    window.addEventListener('mousedown', this._onMouseDown);
    window.addEventListener('mousemove', this._onMouseMove);
    window.addEventListener('mouseup',   this._onMouseUp);
    window.addEventListener('keydown',   this._onKeyDown);
    // Wheel scrolling — route to the topmost gump's ScrollArea (or any
    // control that exposes `onWheel`). Without this, journals / skill
    // lists / option panels could only scroll via the bar handle drag.
    // Listen with `passive:false` so we can call preventDefault and stop
    // the page from scrolling underneath the gump.
    window.addEventListener('wheel', this._onWheel, { passive: false });
    this._removeGumpStudio = mountGumpStudio(this, clientGumpDefinitions);
  }

  destroy() {
    this._destroying = true;
    this._removeGumpStudio?.();
    window.removeEventListener('mousedown', this._onMouseDown);
    window.removeEventListener('mousemove', this._onMouseMove);
    window.removeEventListener('mouseup',   this._onMouseUp);
    window.removeEventListener('keydown',   this._onKeyDown);
    window.removeEventListener('wheel',     this._onWheel);
    for (const off of this._profileUnsubs ?? []) off?.();
    this._profileUnsubs = [];
    while (this.gumps.length) this.removeGump(this.gumps[this.gumps.length - 1]);
    this._focusRing?.destroy?.();
    this._debugOverlay?.destroy?.();
    // The Pixi UI container is reused by the next scene. Do not leak an
    // in-game accessibility zoom into the login scene or loading overlays.
    this.parent?.scale?.set?.(1);
  }

  /** Scale the UI overlay in one place while keeping every gump in its
   * native logical coordinate system. Mouse routing converts back to those
   * coordinates, so buttons, drops and drag offsets stay exact. */
  setScale(value) {
    const n = Number(value);
    const next = Math.max(0.75, Math.min(2, Number.isFinite(n) ? n : 1.25));
    this.scale = Math.round(next * 100) / 100;
    this.parent?.scale?.set?.(this.scale);
    this._invalidatePickCache?.();
  }

  _logicalPoint(sx, sy) {
    const s = this.scale || 1;
    return { x: sx / s, y: sy / s };
  }

  screenToLogical(sx, sy) { return this._logicalPoint(sx, sy); }

  _onWheel = (e) => {
    if (ownsDomInput(e)) return;
    const hit = this.pickAtScreen(e.clientX, e.clientY);
    if (!hit) return;
    // Walk up from the hit control toward the gump root, looking for
    // the first ancestor that owns an `onWheel` handler. ScrollArea
    // exposes one; bare gump backgrounds don't. Stops the wheel event
    // from bubbling to the page when a gump consumed it.
    let n = hit.control;
    while (n) {
      if (typeof n.onWheel === 'function') {
        try { n.onWheel(e.deltaY, hit.lx, hit.ly); }
        catch (err) { console.error('[ui] onWheel threw', err); }
        e.preventDefault();
        return;
      }
      n = n.parent;
    }
  }

  // -------------------------------------------------------------------------
  // Gump lifecycle

  /** Add a Gump to the UI. New gumps render on top of any existing
   *  ones — push at the end of the children list so the latest open
   *  is the topmost layer. CUO does the same: every newly-opened
   *  gump becomes the focused / topmost panel. */
  addGump(gump) {
    if (this.gumps.includes(gump)) {
      this.bringToFront(gump);
      return gump;
    }
    gump._uiManager = this;
    this.gumps.push(gump);
    this._invalidatePickCache();
    if (typeof gump.tick === 'function') this.tickGumps.push(gump);
    this.parent.addChild(gump.node);
    // Audit #46 P2 — AnchorManager auto-register. Gumps opt out via
    // `anchorable = false` (the AnchorManager checks this). Default-
    // allow lets HealthBar / InfoBar / CounterBar / StatusGump etc.
    // dock without per-gump boilerplate.
    if (gump.anchorable !== false) {
      try {
        // Lazy import to avoid circular: ui-manager → anchor-manager →
        // (potentially) ui-manager. We resolve from globalThis if the
        // module was already loaded by main.js.
        const am = (typeof globalThis !== 'undefined') && globalThis.__anchorManager;
        am?.register?.(gump);
      } catch { /* best-effort */ }
    }
    // Auto-restore the last-known position from localStorage. Subclasses
    // used to opt-in by calling `this.restorePosition()` in their
    // constructor — which a third of them (book, profile, journal,
    // skills, options, …) never did. Running it once here, AFTER the
    // gump's own constructor has settled its default coords, means
    // every gump that exposes a `positionKey` gets sticky positioning
    // for free, including across page changes. `restorePosition` already clamps to the
    // current viewport so a save from a wider monitor still lands the
    // gump on-screen.
    // Constructors have finished adding their synchronous controls at this
    // point. Grow local WindowGumps for accidental child overflow so labels
    // and buttons remain inside their chrome on every DPI/font setup.
    // Optional local JSON overrides are applied here — after construction,
    // before fit/position restore. Standard server gumps are not present in
    // the client catalogue and therefore stay byte-for-byte protocol driven.
    try { clientGumpDefinitions.apply(gump); } catch (error) {
      console.warn('[client-gumps] definition apply failed:', error?.message ?? error);
    }
    try { gump.fitContentBounds?.(); } catch { /* best-effort */ }
    try { gump.restorePosition?.(); } catch { /* best-effort */ }
    try {
      gump._qualityAudit = auditGumpQuality(gump);
      if (!gump._qualityAudit.ok) bus.emit('diagnostics:gump-quality', {
        type: gump.type, issues: gump._qualityAudit.issues.slice(0, 20),
      });
    } catch { /* diagnostics must never block opening */ }
    // Explicit bringToFront — addChild already appends but on Pixi
    // containers with sortableChildren the add order doesn't always
    // win z-fighting. The bringToFront call also sets `gump.node.zIndex`.
    this.bringToFront(gump);
    if (gump.isModal || gump.type === 'text-entry-dialog') this.setModal(gump);
    try { bus.emit('gump:opened', { gump }); } catch { /* ignore */ }
    return gump;
  }

  removeGump(gump) {
    const idx = this.gumps.indexOf(gump);
    if (idx < 0) return;
    this.gumps.splice(idx, 1);
    this._invalidatePickCache();
    const tickIdx = this.tickGumps.indexOf(gump);
    if (tickIdx >= 0) this.tickGumps.splice(tickIdx, 1);
    gump._uiManager = null;
    if (this._pressed && this._isAncestor(gump, this._pressed.ctrl)) this._pressed = null;
    if (this._dragging?.gump === gump) this._dragging = null;
    if (this._modalGump === gump) this._modalGump = null;
    if (this.focused && this._isAncestor(gump, this.focused)) this._setFocused(null);
    if (this.hovered && this._isAncestor(gump, this.hovered)) this.hovered = null;
    if (!this._destroying && !gump.isServerLayout && !gump._skipCloseHistory) {
      const factory = typeof gump?._reopenFactory === 'function'
        ? gump._reopenFactory
        : (gump?.serverSerial ? null : (gump?.constructor?.length === 0 ? () => new gump.constructor() : null));
      this._closedGumps.push({
        type: String(gump?.type ?? 'generic'), title: String(gump?.title ?? gump?._toggleKey ?? gump?.type ?? 'gump'),
        x: gump?.x | 0, y: gump?.y | 0, closedAt: Date.now(), factory,
      });
      if (this._closedGumps.length > 30) this._closedGumps.shift();
    }
    // Audit #46 P2 — emit gump:disposed so AnchorManager / other
    // listeners can deregister.
    try { bus.emit('gump:disposed', { gump }); } catch { /* ignore */ }
    gump.dispose();
    // Audit #46 P1#12 — server gump-layout 'mastergump <serial>' binds
    // child gumps to a master so when the master closes its children
    // cascade-close too. CUO `UIManager.cs::OnClose` does the same walk.
    const closingSerial = gump.serial >>> 0;
    if (closingSerial) {
      for (let i = this.gumps.length - 1; i >= 0; i--) {
        const child = this.gumps[i];
        if ((child.masterGumpSerial >>> 0) === closingSerial) this.removeGump(child);
      }
    }
  }

  /**
   * Locate any open gump that matches a predicate (e.g. "this kind, this serial").
   * @returns {import('./gump.js').Gump | undefined}
   */
  findGump(pred) {
    return this.gumps.find(pred);
  }

  // Only an explicit user cancellation should reply to the shard. Incoming
  // close packets, page replacement and scene teardown use removeGump()
  // directly, so they cannot trigger a duplicate response.
  dismissGump(gump, viaEscape = false) {
    if (!gump || gump._uiManager !== this || gump.canClose === false) return false;
    if ((viaEscape ? gump.canCloseWithEsc : gump.canCloseWithRMB) === false) return false;
    if (gump.type === 'text-entry-dialog') gump._reply(false);
    else if (gump.isServerLayout) {
      gump.respond({ buttonId: 0 });
      if (gump._uiManager === this) this.removeGump(gump);
    } else gump.close();
    return true;
  }

  /** Search all open windows without walking the Pixi tree. Used by the
   * command palette and accessibility shortcuts. */
  searchOpenGumps(query = '') {
    const needle = String(query).trim().toLowerCase();
    return this.gumps.filter((gump) => {
      if (!needle) return true;
      return [gump.type, gump.title, gump._toggleKey, gump.positionKey]
        .some((value) => String(value ?? '').toLowerCase().includes(needle));
    });
  }

  recentlyClosedGumps() { return this._closedGumps.map((row) => ({ ...row, factory: undefined })); }

  closeUnpinnedGumps() {
    let closed = 0;
    for (const gump of [...this.gumps].reverse()) {
      if (gump?.pinned || (this._windowFilter && !this._windowFilter(gump))) continue;
      if (this.dismissGump(gump)) closed++;
    }
    return closed;
  }

  recoverGumps(viewport = {}) {
    const width = Number(viewport.width) || (globalThis.innerWidth || 1024) / (this.scale || 1);
    const height = Number(viewport.height) || (globalThis.innerHeight || 768) / (this.scale || 1);
    for (const gump of this.gumps) {
      if (gump.isServerLayout && !gump.canMove) continue;
      const factor = gump.contentScale || 1;
      const x = Math.max(0, Math.min(width - (gump.width || 1) * factor, Number(gump.x) || 0));
      const y = Math.max(0, Math.min(height - (gump.height || 1) * factor, Number(gump.y) || 0));
      gump.setPosition(x, y);
      if (!gump.isServerLayout) gump.persistPosition?.();
    }
    this._invalidatePickCache();
    return this.gumps.length;
  }

  reopenLastGump() {
    while (this._closedGumps.length) {
      const closed = this._closedGumps.pop();
      if (typeof closed.factory !== 'function') continue;
      try {
        const gump = closed.factory();
        if (!gump) continue;
        gump.setPosition?.(closed.x, closed.y);
        gump._skipCloseHistory = false;
        return this.addGump(gump);
      } catch (error) { console.warn('[ui] reopen gump failed', error); }
    }
    return null;
  }

  resetGump(gump) {
    if (!gump) return false;
    profile.resetGumpState?.(gump.positionKey);
    if (Number.isFinite(gump.defaultX) && Number.isFinite(gump.defaultY)) gump.setPosition(gump.defaultX, gump.defaultY);
    else gump.setPosition(16, 16);
    gump.persistPosition?.();
    return true;
  }

  _isGumpLocked(gump) {
    if (!gump) return true;
    if (gump.locked === true) return true;
    if (!profile.get('ui.lockKeyGumps')) return false;
    return ['topbar', 'actionbar', 'paperdoll'].includes(String(gump._toggleKey ?? gump.type));
  }

  _snapGump(gump) {
    const threshold = Math.max(0, Math.min(64, Number(profile.get('ui.gumpSnapThreshold')) || 0));
    if (!threshold || !gump) return;
    const width = (globalThis.innerWidth || 1024) / (this.scale || 1);
    const height = (globalThis.innerHeight || 768) / (this.scale || 1);
    let x = Number(gump.x) || 0; let y = Number(gump.y) || 0;
    const gw = (gump.width || 1) * (gump.contentScale || 1);
    const gh = (gump.height || 1) * (gump.contentScale || 1);
    if (Math.abs(x) <= threshold) x = 0;
    if (Math.abs(y) <= threshold) y = 0;
    if (Math.abs((x + gw) - width) <= threshold) x = width - gw;
    if (Math.abs((y + gh) - height) <= threshold) y = height - gh;
    for (const other of this.gumps) {
      if (other === gump || (this._windowFilter && !this._windowFilter(other))) continue;
      const ox = Number(other.x) || 0; const oy = Number(other.y) || 0;
      const ow = (other.width || 1) * (other.contentScale || 1);
      const oh = (other.height || 1) * (other.contentScale || 1);
      if (Math.abs(x - (ox + ow)) <= threshold) x = ox + ow;
      else if (Math.abs((x + gw) - ox) <= threshold) x = ox - gw;
      if (Math.abs(y - (oy + oh)) <= threshold) y = oy + oh;
      else if (Math.abs((y + gh) - oy) <= threshold) y = oy - gh;
    }
    gump.setPosition(Math.round(x), Math.round(y));
  }

  bringToFront(gump) {
    const idx = this.gumps.indexOf(gump);
    if (idx < 0) return;
    const alreadyTop = idx === this.gumps.length - 1;
    if (!alreadyTop) {
      this.gumps.splice(idx, 1);
      this.gumps.push(gump);
      this._invalidatePickCache();
      const tickIdx = this.tickGumps.indexOf(gump);
      if (tickIdx >= 0) {
        this.tickGumps.splice(tickIdx, 1);
        this.tickGumps.push(gump);
      }
    }
    if (gump.node.parent !== this.parent) {
      this.parent.addChild(gump.node);
      this._invalidatePickCache();
      return;
    }
    const childTop = this.parent.children[this.parent.children.length - 1] === gump.node;
    if (!childTop) {
      this.parent.removeChild(gump.node);
      this.parent.addChild(gump.node);
      this._invalidatePickCache();
    }
  }

  /** Audit rev.4 P2 — modal gate. CUO `UIManager` has the same idea:
   *  while a modal gump is open, every event is routed to it first and
   *  background gumps don't receive focus / clicks. Use `setModal(g)`
   *  on dialogue gumps (Resurrect prompt, Buy/Sell confirm, etc.) and
   *  `clearModal(g)` when the dialog closes. */
  setModal(gump) {
    this._modalGump = gump || null;
    if (gump) {
      this.bringToFront(gump);
      this._focusFirst(gump);
    }
  }

  clearModal(gump) {
    if (!gump || this._modalGump === gump) this._modalGump = null;
  }

  isModalOpen() { return !!this._modalGump; }

  // Keep the existing stack, controls and saved positions while a second
  // camera shows a subset of the windows. Hit testing and focus must agree
  // with the render pass, including after a server replaces an open page.
  setWindowFilter(filter) {
    this._windowFilter = filter;
    this._invalidatePickCache();
    this._pressed = this._dragging = this._lastClick = null;
    this._setFocused(null, false);
    this.clearHover();
  }

  clearHover() {
    const x = this.lastMouseX, y = this.lastMouseY;
    if (!this.hovered?.node?.destroyed) {
      this.hovered?.onMouseLeave?.({ global: { x, y }, clientX: x, clientY: y });
    }
    this.hovered = null;
    this._lastCursorHint = null;
  }

  /** Returns true when `gump` is allowed to receive events. False
   *  background gumps while a modal is active. */
  canReceiveInput(gump) {
    return (!this._windowFilter || this._windowFilter(gump))
      && (!this._modalGump || this._modalGump === gump);
  }

  /** Audit #33 P2.5 — ESC walks the gump stack top-down for the first
   *  one that opts in via `canCloseWithRMB !== false`. CUO ESC chain
   *  closes the highest closable gump after a target cancel. */
  topClosableGump(viaEscape = false) {
    for (let i = this.gumps.length - 1; i >= 0; i--) {
      const g = this.gumps[i];
      if (!g) continue;
      if (!this.canReceiveInput(g)) continue;
      if (g.canCloseWithRMB === false && !(viaEscape && g.isServerLayout)) continue;
      return g;
    }
    return null;
  }

  // -------------------------------------------------------------------------
  // Hit testing

  /**
   * Top-down search: gump → its deepest control under (sx, sy).
   * Returns `{ gump, control, lx, ly }` (lx/ly are control-local), or null.
   */
  pickAtScreen(sx, sy) {
    const ix = sx | 0;
    const iy = sy | 0;
    const cached = this._pickCache;
    if (cached && cached.x === ix && cached.y === iy && cached.version === this._pickVersion) {
      return cached.hit;
    }
    const remember = (hit) => {
      const cache = this._pickCache ?? (this._pickCache = { x: 0, y: 0, version: 0, hit: null });
      cache.x = ix;
      cache.y = iy;
      cache.version = this._pickVersion;
      cache.hit = hit;
      return hit;
    };
    const screenHit = (g, hit) => {
      if (!hit) return null;
      const out = this._pickScreenHit;
      out.gump = g;
      out.control = hit.control;
      out.lx = hit.lx;
      out.ly = hit.ly;
      return out;
    };
    const logical = this._logicalPoint(sx, sy);
    const ux = logical.x;
    const uy = logical.y;
    // Audit #46 P1#15 — modal gate: when a modal is open, only that
    // gump is hittable. Background clicks fall through to world (or
    // nothing) instead of waking buttons/inputs behind the modal.
    if (this._modalGump) {
      const g = this._modalGump;
      if (!g.node.visible) return null;
      const factor = g.contentScale || 1;
      if (g.width > 0 && g.height > 0) {
        if (ux < g.x || uy < g.y) return null;
        if (ux >= g.x + g.width * factor || uy >= g.y + g.height * factor) return null;
      }
      const hit = g.pickAt((ux - g.x) / factor, (uy - g.y) / factor, this._pickControlHit);
      return remember(screenHit(g, hit));
    }
    for (let i = this.gumps.length - 1; i >= 0; i--) {
      const g = this.gumps[i];
      if (!g.node.visible || (this._windowFilter && !this._windowFilter(g))) continue;
      // Quick AABB reject — every Gump declares (x, y, width, height)
      // so we can skip the deep hitTest walk for ~95 % of mousemove
      // events that don't hit a gump at all. Cuts the worst-case
      // pickAtScreen from O(gumps × controls) to O(gumps) on idle hovers.
      const factor = g.contentScale || 1;
      if (g.width > 0 && g.height > 0) {
        if (ux < g.x || uy < g.y) continue;
        if (ux >= g.x + g.width * factor || uy >= g.y + g.height * factor) continue;
      }
      const hit = g.pickAt((ux - g.x) / factor, (uy - g.y) / factor, this._pickControlHit);
      if (hit) return remember(screenHit(g, hit));
    }
    return remember(null);
  }

  // -------------------------------------------------------------------------
  // Event dispatch

  _isAncestor(maybeAncestor, target) {
    let n = target;
    while (n) {
      if (n === maybeAncestor) return true;
      n = n.parent;
    }
    return false;
  }

  _onMouseMove = (e) => {
    if (!this._dragging && ownsDomInput(e)) return;
    const pointer = this._logicalPoint(e.clientX, e.clientY);
    this.lastMouseX = pointer.x;
    this.lastMouseY = pointer.y;
    if (this._dragging) {
      const g = this._dragging.gump;
      const oldX = g.x | 0, oldY = g.y | 0;
      g.setPosition(pointer.x - this._dragging.ox, pointer.y - this._dragging.oy);
      // Audit #46 P2 — emit per-step delta so AnchorManager can move
      // attached children with the parent in real time.
      const dx = (g.x | 0) - oldX;
      const dy = (g.y | 0) - oldY;
      if (dx || dy) {
        this._invalidatePickCache();
        try { bus.emit('gump:dragged', { gump: g, dx, dy }); } catch { /* ignore */ }
      }
      return;
    }
    const hit = this.pickAtScreen(e.clientX, e.clientY);
    // Notify the system cursor whenever we cross into / out of a gump
    // so it can flip from the directional walk arrow to the default
    // pointer over UI panels. Recompute the cursor shape when
    // the pointer crosses between the world and a gump.
    const overGump = !!hit;
    if (this._lastOverGump !== overGump) {
      this._lastOverGump = overGump;
      bus.emit('ui:over-gump', { over: overGump });
    }
    if (this._pressed && !this._pressed.moved) {
      const dx = e.clientX - this._pressed.sx;
      const dy = e.clientY - this._pressed.sy;
      if (dx * dx + dy * dy > DRAG_THRESHOLD_PX * DRAG_THRESHOLD_PX) {
        // Only suppress the upcoming onClick when the press landed on
        // an actual drag-handle (gump background / title bar / explicit
        // flag). Without this guard a Button received `moved = true`
        // from any tiny cursor jitter and its click was eaten — the
        // paperdoll side buttons looked dead.
        const g = this._gumpOf(this._pressed.ctrl);
        const ctrl = this._pressed.ctrl;
        // Walk the parent chain looking for an `isDragHandle` ancestor
        // (gump bg, title strip, etc) so a click that landed on a
        // decorative child label still drags the gump. Skip when
        // the clicked control or any ancestor below the drag handle
        // declares an `onDragStart` of its own — that path is for
        // item-lift drags from slot grids and shouldn't move the gump.
        let dragViaAncestor = false;
        if (g && g.canMove && !this._isGumpLocked(g)) {
          if (typeof ctrl.onDragStart !== 'function') {
            let n = ctrl;
            while (n && n !== g) {
              if (n.isDragHandle) { dragViaAncestor = true; break; }
              n = n.parent;
            }
            // Gump-level drag too — clicking the background of the
            // gump itself (no interactive control under cursor) drags.
            if (!dragViaAncestor && ctrl === g) dragViaAncestor = true;
          }
        }
        if (dragViaAncestor) {
          this._pressed.moved = true;
          this._dragging = { gump: g, ox: pointer.x - g.x, oy: pointer.y - g.y };
          this.bringToFront(g);
        } else if (typeof ctrl.onDragStart === 'function') {
          // The control wants to participate in drag-with-mouse-down:
          // first cursor movement past DRAG_THRESHOLD asks it to start
          // a drag (e.g. SlotControl issues `dragDrop.tryLift` here
          // instead of on mouse-down). This keeps a quick click → DC
          // path alive: a user double-clicking a slot never crosses
          // the threshold, so `onDragStart` is never called and the
          // click → onDoubleClick path can fire normally.
          this._pressed.moved = true;
          try { ctrl.onDragStart(this._pressed.btn, this._pressed.lx, this._pressed.ly); }
          catch (err) { console.error('[ui] onDragStart threw', err); }
        } else if (dragDrop.isHolding()) {
          // Already-holding case (lift originated elsewhere, e.g.
          // paperdoll re-equip): cursor moved → dispatch onDrop on
          // mouse-up via the moved branch in `_onMouseUp`.
          this._pressed.moved = true;
        }
      }
    }
    // NOTE: do NOT forward onMouseMove to pressed.ctrl here. Different
    // controls use incompatible signatures — ScrollArea expects
    // `(btn, lx, ly)`, ResizeGrip/Worldmap expect `(lx, ly)`. Calling
    // them with the wrong shape silently feeds the btn-byte as lx and
    // turns the drag math into an infinite mutation loop. That can
    // freeze the whole tab while dragging a gump element that
    // exposes onMouseMove. Drag-aware controls
    // register their own window-level mousemove listener for the
    // duration of the drag — see scroll-area.js onMouseDown.
    const newCtrl = hit?.control ?? null;
    // Cursor-hint dispatch. system-cursor listens for this to flip
    // between the UO default-arrow sprite ('pointer'), the OS I-beam
    // when the cursor sits over a text-entry control ('text'), and
    // any explicit overrides (target reticles, attack cursor) set
    // elsewhere via setOverride.
    const hint = (newCtrl?.acceptKeyboardInput ? 'text' : 'pointer');
    if (hint !== this._lastCursorHint) {
      this._lastCursorHint = hint;
      bus.emit('ui:cursor-hint', { hint });
    }
    if (newCtrl !== this.hovered) {
      // Forward the originating PointerEvent so handlers that anchor a
      // tooltip near the cursor can read `e.global.{x,y}` (or
      // `e.clientX/Y` as a flat fallback). Earlier handlers crashed on
      // `Cannot read properties of undefined (reading 'global')` after
      // the spell-prepare hover triggered `tooltips.showText(e.global.x,
      // ...)` with `e === undefined`.
      const evt = { global: { x: e.clientX, y: e.clientY }, clientX: e.clientX, clientY: e.clientY };
      this.hovered?.onMouseLeave?.(evt);
      this.hovered = newCtrl;
      newCtrl?.onMouseEnter?.(evt);
    }
  };

  _onMouseDown = (e) => {
    if (ownsDomInput(e)) { this._pressed = null; return; }
    const hit = this.pickAtScreen(e.clientX, e.clientY);
    if (!hit) return; // let the world layer handle it
    // Universal RMB-close (CUO behaviour). Right-click on any gump
    // closes it unless the gump explicitly opted out via
    // `canCloseWithRMB = false` (top-bar toolbar, hotbar — anything
    // pinned-by-default). Right-click-to-close replaces the per-gump close-X chrome we used to
    // mount in the title bar.
    if (e.button === 2 && hit.gump && hit.gump.canCloseWithRMB !== false
        && hit.control?.contextMenuOnRightClick !== true) {
      e.preventDefault();
      e.stopPropagation();
      try { this.dismissGump(hit.gump); } catch (err) { console.error('[ui] gump.close threw', err); }
      this._pressed = null;
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    if (hit.control.enabled === false) { this._pressed = null; return; }
    this.bringToFront(hit.gump);
    if (e.button === 2 && hit.control?.contextMenuOnRightClick === true) {
      // The server reply is asynchronous; preserve the originating pointer
      // before this control sends its 0xBF context-menu request.
      bus.emit('popup:anchor', { x: e.clientX, y: e.clientY });
    }
    this._setFocused(hit.control.acceptKeyboardInput || hit.control.keyboardFocusable
      ? hit.control : null, false);
    this._pressed = {
      ctrl: hit.control, btn: e.button,
      sx: e.clientX, sy: e.clientY,
      lx: hit.lx, ly: hit.ly, t: performance.now(), moved: false,
      // CUO `Game/Managers/StackedSelectionGump.cs` shift+drag on a
      // stackable item pops the split-amount UI. We capture the
      // modifier here so per-slot onDragStart can branch on it.
      shift: !!e.shiftKey, ctrlKey: !!e.ctrlKey, alt: !!e.altKey,
    };
    hit.control.onMouseDown(e.button, hit.lx, hit.ly, e);
  };

  _onMouseUp = (e) => {
    if (this._dragging) {
      this._snapGump(this._dragging.gump);
      // Persist the gump's new (x, y) so it reopens at the user's last
      // chosen position. `persistPosition` is overridable per-gump for
      // shadow saves (e.g. paperdoll → also save status-bar coords).
      try { this._dragging.gump.persistPosition?.(); } catch { /* ignore */ }
      // Audit #46 P2 — emit gump:dropped for AnchorManager to evaluate
      // snap targets at the drop position.
      try { bus.emit('gump:dropped', { gump: this._dragging.gump }); } catch { /* ignore */ }
      this._dragging = null; this._pressed = null; return;
    }
    if (!this._pressed) return;
    const press = this._pressed;
    this._pressed = null;
    press.ctrl.onMouseUp(press.btn, press.lx, press.ly, e);
    if (ownsDomInput(e)) return;
    if (press.ctrl.enabled === false || press.ctrl.activateOnLeftClick && press.btn !== 0) return;
    // Physical-drag drop dispatch. When the user pressed on one control
    // and released over a DIFFERENT one (mouse moved past the drag
    // threshold), invoke `onDrop` on whatever control sits under the
    // release point. This is how UO handles drag-from-pack-to-paperdoll
    // — without this branch the user has to click TWICE (once to lift,
    // once to drop) which doesn't match the "drag-and-drop" mental
    // model players come in with.
    if (press.moved && press.btn === 0) {
      const upHit = this.pickAtScreen(e.clientX, e.clientY);
      let claimed = false;
      if (upHit && upHit.control !== press.ctrl) {
        if (typeof upHit.control.onDrop === 'function') {
          try { upHit.control.onDrop(press.btn, upHit.lx, upHit.ly); }
          catch (err) { console.error('[ui] onDrop threw', err); }
          claimed = true;
        } else {
          // The drop landed on a control with no onDrop handler — walk
          // up the parent chain so a child icon (e.g. ItemPic inside a
          // SlotControl) can be drop-transparent and let the parent
          // SlotControl claim the drop.
          //
          // Translate the screen point to each ancestor's LOCAL space
          // as we walk up — passing 0,0 here used to send every drop
          // to the bag's top-left corner regardless of where the user
          // released the item. ContainerGump.onDrop uses the local
          // coordinates to compute the in-bag pixel position that
          // the server stores for the item.
          let n = upHit.control.parent;
          let lx = upHit.lx + upHit.control.x;
          let ly = upHit.ly + upHit.control.y;
          while (n) {
            if (typeof n.onDrop === 'function') {
              try { n.onDrop(press.btn, lx, ly); }
              catch (err) { console.error('[ui] onDrop threw', err); }
              claimed = true;
              break;
            }
            lx += n.x;
            ly += n.y;
            n = n.parent;
          }
        }
      }
      // Drop landed on the world (no control under the cursor, OR a
      // control with no `onDrop` anywhere up its parent chain — e.g.
      // the journal panel or a chat-line label). Fire a dedicated
      // bus event so the scene's drop-on-ground handler can run.
      // Earlier code only emitted when `upHit` was strictly null,
      // which meant any decorative gump body absorbed the drop and
      // the item simply vanished from the cursor with no packet.
      if (!claimed) {
        bus.emit('drag:dropped-on-world', { x: e.clientX, y: e.clientY });
      }
      // Higher-level drag payloads (spells, abilities, future macros) need a
      // deterministic completion signal after the target had a chance to
      // consume them. Item dragging keeps using drag:dropped-on-world above.
      bus.emit('ui:physical-drag-finished', {
        claimed, x: e.clientX, y: e.clientY,
      });
    }
    if (!press.moved) {
      // Drop-on-click while holding: if the user lifted an item from the
      // ground / paperdoll / another bag and clicks on an OPEN gump
      // (e.g. a container body, header, decorative chrome), the press
      // may have landed on a child control with no `onClick` of its
      // own — the bare background sprite, a paperdoll panel, etc. Walk
      // up the parent chain to find the first ancestor that knows how
      // to take the drop, so e.g. clicking anywhere on an open
      // backpack/chest puts the held item inside instead of vanishing
      // into a no-op base-Control.onClick.
      let claimedDrop = false;
      if (press.btn === 0 && dragDrop.isHolding()) {
        let n = press.ctrl;
        let lx = press.lx;
        let ly = press.ly;
        while (n) {
          // Base Control has no onDrop, so any `typeof === 'function'`
          // is an explicit subclass handler (ContainerGump, paperdoll
          // slots, etc).
          if (typeof n.onDrop === 'function') {
            try { n.onDrop(press.btn, lx, ly); }
            catch (err) { console.error('[ui] onDrop threw', err); }
            claimedDrop = true; break;
          }
          // Translate to parent's coord space (same pattern as the
          // drag-release path above) so the (lx, ly) we hand the
          // parent's onDrop is in that parent's local space.
          lx += n.x; ly += n.y;
          n = n.parent;
        }
      }
      if (!claimedDrop) press.ctrl.onClick(press.btn, press.lx, press.ly, e);
      const now = performance.now();
      if (this._lastClick && this._lastClick.ctrl === press.ctrl
          && now - this._lastClick.t < DOUBLE_CLICK_MS) {
        press.ctrl.onDoubleClick?.(press.btn, press.lx, press.ly);
        this._lastClick = null;
      } else {
        this._lastClick = { ctrl: press.ctrl, t: now };
      }
    }
  };

  _onKeyDown = (e) => {
    if (ownsDomInput(e)) return;
    if ((e.ctrlKey || e.metaKey) && e.shiftKey) {
      const key = String(e.key).toLowerCase();
      if (key === 'w') { e.preventDefault(); this.closeUnpinnedGumps(); return; }
      if (key === 't') { e.preventDefault(); this.reopenLastGump(); return; }
      if (key === 'home') { e.preventDefault(); this.recoverGumps(); return; }
      if (key === 'f') {
        e.preventDefault();
        bus.emit('gump:search-results', { gumps: this.searchOpenGumps() });
        return;
      }
    }
    if (e.key === 'Tab') {
      e.preventDefault();
      e.__uoUiHandled = true;
      this._cycleFocus(e.shiftKey ? -1 : 1);
      return;
    }
    if (e.key === 'Escape' && this._modalGump) {
      e.preventDefault();
      e.__uoUiHandled = true;
      if (!e.repeat) this.dismissGump(this._modalGump, true);
      return;
    }
    if (e.key === 'Enter' && this._modalGump?.type === 'text-entry-dialog' &&
        this.focused === this._modalGump._input && !e.isComposing) {
      e.preventDefault();
      e.__uoUiHandled = true;
      if (!e.repeat) this._modalGump._reply(true);
      return;
    }
    if (!this.focused || this.focused.enabled === false) return;
    this.focused.onKeyDown(e);
    if (e.defaultPrevented) { e.__uoUiHandled = true; return; }
    if ((e.key === 'Enter' || e.key === ' ') && this.focused.keyboardFocusable) {
      e.preventDefault();
      e.__uoUiHandled = true;
      this.focused.onClick?.(0, 0, 0, e);
    }
  };

  _focusableControls(root = this._modalGump ?? this.gumps.findLast(g => this.canReceiveInput(g))) {
    if (!root) return [];
    const out = [];
    const visit = (control) => {
      if (!control?.node?.visible || control.enabled === false) return;
      if (control.acceptKeyboardInput || control.keyboardFocusable) out.push(control);
      for (const child of control.children ?? []) visit(child);
    };
    visit(root);
    return out;
  }

  _focusFirst(root) {
    this._setFocused(this._focusableControls(root)[0] ?? null, true);
  }

  _cycleFocus(direction = 1) {
    const controls = this._focusableControls();
    if (!controls.length) { this._setFocused(null, false); return; }
    const current = controls.indexOf(this.focused);
    const next = current < 0
      ? (direction < 0 ? controls.length - 1 : 0)
      : (current + direction + controls.length) % controls.length;
    this._setFocused(controls[next], true);
  }

  _setFocused(control, focusVisible = this._focusVisible) {
    this._focusVisible = !!focusVisible && !!control;
    if (this.focused === control) { this._drawFocusRing(); return; }
    try { this.focused?.onBlur?.(); } catch { /* ignore */ }
    this.focused = control;
    try { control?.onFocus?.(); } catch { /* ignore */ }
    this._drawFocusRing();
  }

  _drawFocusRing() {
    const ring = this._focusRing;
    if (!ring || ring.destroyed) return;
    ring.clear();
    const control = this.focused;
    if (!this._focusVisible || !control?.node?.visible) { ring.visible = false; return; }
    try {
      const bounds = control.node.getBounds();
      const scale = this.scale || 1;
      ring.rect(bounds.x / scale - 2, bounds.y / scale - 2,
        Math.max(4, bounds.width / scale + 4), Math.max(4, bounds.height / scale + 4))
        .stroke({
          width: 2,
          color: profile.get('ui.highContrast') ? 0xffffff : 0xf5c451,
          alpha: 0.98,
        });
      ring.visible = true;
      this.parent.addChild(ring);
    } catch { ring.visible = false; }
  }

  tick(_dt, now = performance.now()) {
    this._drawFocusRing();
    this._drawDebugOverlay();
    if (profile.get('ui.gamepadNavigation')) this._pollGamepad(now);
  }

  _drawDebugOverlay() {
    const overlay = this._debugOverlay;
    if (!overlay || overlay.destroyed) return;
    const enabled = !!profile.get('debug.gumpBounds');
    overlay.visible = enabled;
    overlay.clear();
    if (!enabled) return;
    for (let i = 0; i < this.gumps.length; i++) {
      const g = this.gumps[i];
      overlay.rect(g.x, g.y, g.width, g.height)
        .stroke({
          width: 1,
          color: i === this.gumps.length - 1 ? 0xffd54f : 0x4fc3f7,
          alpha: 0.9,
        });
    }
    this.parent.addChild(overlay);
  }

  _pollGamepad(now) {
    const pad = globalThis.navigator?.getGamepads?.()?.[0];
    if (!pad) return;
    const pressed = new Set();
    for (let i = 0; i < pad.buttons.length; i++) if (pad.buttons[i]?.pressed) pressed.add(i);
    const edge = (id) => pressed.has(id) && !this._gamepad.buttons.has(id);
    if (edge(0) && this.focused?.enabled !== false) this.focused?.onClick?.(0, 0, 0);
    if (edge(1)) this.dismissGump(this.topClosableGump());
    if (edge(12) || edge(14)) this._cycleFocus(-1);
    if (edge(13) || edge(15)) this._cycleFocus(1);
    const axis = Math.abs(pad.axes?.[1] ?? 0) > 0.65 ? Math.sign(pad.axes[1]) : 0;
    if (axis && now >= this._gamepad.axisAt) {
      this._cycleFocus(axis);
      this._gamepad.axisAt = now + 180;
    }
    this._gamepad.buttons = pressed;
  }

  /** Walk up from a control to find the gump it belongs to. */
  _gumpOf(ctrl) {
    let n = ctrl;
    while (n && n.parent) n = n.parent;
    // Top of UI tree should be a Gump (which has _uiManager).
    return n && n._uiManager ? n : null;
  }

  _invalidatePickCache() {
    this._pickVersion = (this._pickVersion + 1) >>> 0;
    this._pickCache = null;
  }
}
