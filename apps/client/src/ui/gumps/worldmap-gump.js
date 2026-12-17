// A draggable atlas. The canvas holds the visible land and statics.
// Blips, paths and labels are separate, masked Pixi overlays.
import { Texture, Graphics } from 'pixi.js';
import { Gump } from '../gump.js';
import { Control } from '../control.js';
import { BRASS, FACETS, IVORY, JADE, INK, addHudFrame, compassRose, fitHud, fitHudLabel, hudViewport, playerPin, watchHudLayout } from './hud-frame.js';
import { world } from '../../world/world.js';
import { assets } from '../../assets/asset-manager.js';
import { profile } from '../../managers/profile-manager.js';
import { Label } from '../controls/label.js';
import { Button } from '../controls/button.js';
import { worldMapEntities } from '../../managers/world-map-entity-manager.js';
import { packCanvasColor, packedLandRadarColor } from '../../shared/radar-color.js';
import { acquireUiSprite, releaseUiSprite } from '../../renderer/sprite-pool.js';
import { bus } from '../../core/event-bus.js';
import { net } from '../../net/net-client.js';
import { atlasLedger } from './atlas-ledger.js';
import { listNodeUOWorldAnnotations } from '../../net/nodeuo-services.js';

const VIEWPORT_W = 600;
const VIEWPORT_H = 400;
const FOOTER_H = 132;
const MAP_X = 10, MAP_Y = 28;
const HELP = 'Drag to pan   ·   Wheel to zoom   ·   Right-click to pin   ·   Routes are visual guides only';
const WM_PROFILE_KEYS = Object.freeze({
  showCoordinates: 'worldmap.showCoordinates',
  showParty: 'worldmap.showParty',
  showGuild: 'worldmap.showGuild',
  showMarkers: 'worldmap.userMarkers',
  showGrid: 'worldmap.showGridIfZoomed',
  markerSize: 'worldmap.markerSize',
  showMobiles: 'ui.worldMapShowMobiles',
});

export class WorldmapGump extends Gump {
  constructor() {
    super();
    const frame = addHudFrame(this, VIEWPORT_W + 20, VIEWPORT_H + FOOTER_H, 'World Map');
    fitHud(this);
    this._unwatch = watchHudLayout(this, reason =>
      fitHud(this, hudViewport(this), reason === 'opened' ? this.contentScale : 1));
    frame.rect(MAP_X - 1, MAP_Y - 1, VIEWPORT_W + 2, VIEWPORT_H + 2)
      .fill(0x0b1417).stroke({ width: 1, color: BRASS });
    this._mapFacet = (world.player?.map ?? world.mapId ?? assets.currentFacet ?? 0) | 0;
    // Keep every facet reachable inside the frame. A dropdown extending
    // below its parent cannot be picked by the UIManager's hit test.
    this._facetButtons = FACETS.map((name, i) => {
      const button = this.add(new Button({ width: 70, height: 18, label: name, flat: true,
        backgroundColor: i === this._mapFacet ? 0x205245 : INK, selected: i === this._mapFacet }));
      button.setPosition(170 + i * 74, 5);
      button.onClick = () => { void this._setFacet(i); };
      return button;
    });

    // Prefer OffscreenCanvas where available (Chrome / Edge / Safari):
    // mutating its bitmap doesn't reflow the layout tree and lets Pixi
    // pull the texture without a synchronous DOM round-trip. Falls
    // back to a regular <canvas> when the platform lacks it.
    if (typeof OffscreenCanvas !== 'undefined') {
      this._canvas = new OffscreenCanvas(VIEWPORT_W, VIEWPORT_H);
      this._isOffscreen = true;
    } else {
      this._canvas = document.createElement('canvas');
      this._canvas.width = VIEWPORT_W;
      this._canvas.height = VIEWPORT_H;
      this._isOffscreen = false;
    }
    this._ctx = this._canvas.getContext('2d');
    // Pre-allocated typed-array view of the framebuffer. Writing
    // Uint32 colours is one store per pixel vs four for ImageData, and
    // we never need to recreate the buffer because `_render` paints
    // every pixel each pass. Saves ~3× CPU on the inner loop.
    this._imgData = this._ctx.createImageData(VIEWPORT_W, VIEWPORT_H);
    this._pixelsU32 = new Uint32Array(this._imgData.data.buffer);
    this._tex = Texture.from(this._canvas);
    this._sprite = acquireUiSprite(this._tex);
    this._sprite.position.set(10, 28);
    this.node.addChild(this._sprite);

    // Hard viewport clipping. Route lines/player markers may be outside the
    // current pan window; without a mask Pixi rendered them over controls
    // and neighbouring gumps.
    this._mapMask = new Graphics().rect(10, 28, VIEWPORT_W, VIEWPORT_H).fill({ color: 0xffffff });
    this.node.addChild(this._mapMask);
    this._sprite.mask = this._mapMask;

    this._overlay = new Graphics();
    this._overlay.mask = this._mapMask;
    this.node.addChild(this._overlay);
    this._playerDot = playerPin();
    this._playerDot.mask = this._mapMask;
    this.node.addChild(this._playerDot);

    // Keep north and a scale bar legible against either water or snow.
    const compass = new Graphics().circle(581, 60, 22)
      .fill({ color: INK, alpha: .87 }).stroke({ width: 1, color: BRASS });
    const rose = compassRose(19);
    rose.position.set(581, 60);
    this.node.addChild(compass, rose);
    this._ruler = new Graphics();
    this.node.addChild(this._ruler);
    this._scaleLabel = this.add(new Label('', { fontSize: 10, hue: IVORY }));

    // Raw Pixi sprites are not in the UIManager's pick tree. Give the
    // canvas its own target above the draggable frame, including RMB
    // suppression only here. Right-clicking the frame still closes it.
    const surface = this.add(new Control());
    surface.setPosition(MAP_X, MAP_Y);
    surface.setSize(VIEWPORT_W, VIEWPORT_H);
    surface.contextMenuOnRightClick = true;
    surface.onMouseDown = (btn, lx, ly, event) => this.onMouseDown(btn, lx + MAP_X, ly + MAP_Y, event);
    surface.onMouseUp = () => this.onMouseUp();
    surface.onWheel = (delta, lx, ly) => this.onMouseWheel(-delta, lx, ly);
    this._surface = surface;
    this._pinHints = [];
    this._pinBadge = new Graphics();
    this.node.addChild(this._pinBadge);
    this._pinLabel = this.add(new Label('', { fontSize: 12, hue: IVORY }));
    this._pinBadge.visible = this._pinLabel.node.visible = false;
    this._trackPin = event => {
      const scale = this._uiManager?.scale || 1;
      this._pointerX = (event.clientX / scale - this.x) / this.contentScale;
      this._pointerY = (event.clientY / scale - this.y) / this.contentScale;
      this._showPin(this._pointerX, this._pointerY);
    };
    surface.onMouseEnter = event => {
      window.addEventListener('mousemove', this._trackPin);
      this._trackPin(event);
    };
    surface.onMouseLeave = () => {
      window.removeEventListener('mousemove', this._trackPin);
      this._pointerX = null;
      this._hidePin();
    };

    this._coordLabel = this.add(new Label('', { fontSize: 12, hue: IVORY }));
    this._routeLabel = this.add(new Label('', { fontSize: 11, hue: JADE }));
    this._plotMode = false;
    this._route = this._savedRouteForFacet(this._mapFacet);
    const action = (x, width, label, onClick, row = 0) => {
      const button = this.add(new Button({ width, height: 24, label, flat: true }));
      button.setPosition(x, MAP_Y + VIEWPORT_H + 26 + row * 28);
      button.onClick = onClick;
      return button;
    };
    this._centerBtn = action(11, 99, 'Follow me', () => this._centerOnPlayer());
    this._plotBtn = action(116, 100, 'Start route', () => this._togglePlot());
    this._clearRouteBtn = action(222, 91, 'Clear route', () => this._clearRoute());
    const canSync = !!net.supportsNodeUO?.('world.annotations');
    this._annotationBtn = action(319, 134, 'Mark center', () => this.ledger('pin'));
    this._inkBtn = action(11, 99, 'Draw ink', () => this.toggleInk(), 1);
    this._undoInk = action(116, 100, 'Undo ink', () => {
      const lines = this.inkLines();
      if (lines.length) profile.set('worldmap.ink.' + this._mapFacet, lines.slice(0, -1));
      this.redrawNotes();
    }, 1);
    action(222, 91, 'Notes', () => this.ledger('notes'), 1);
    if (canSync) {
      action(319, 134, 'Share path', () => this.ledger('share'), 1);
      this._paperBtn = action(459, 150, 'Copy chart', () => {
        if (this._chart) {
          this._chart = null;
          this._paperBtn.setLabel('Copy chart');
          this.help(HELP);
          this.redrawNotes();
        } else this.ledger('paper');
      }, 1);
    }
    this._zoomOut = action(485, 29, '−', () => this.onMouseWheel(-1));
    this._zoomIn = action(580, 29, '+', () => this.onMouseWheel(1));
    this._zoomLabel = this.add(new Label('', { font: 'Georgia', fontSize: 14, hue: IVORY }));
    this._helpLabel = this.add(new Label(HELP, { fontSize: 11, hue: 0xc5c6b7 }));
    fitHudLabel(this._helpLabel, 14, 509, 590, 16, 'left');

    /** centre of the visible window in *tile* coords */
    this._cx = world.player?.x ?? 1500;
    this._cy = world.player?.y ?? 1600;
    /** zoom — pixels per tile (>=1) */
    this._zoom = Math.min(8, Math.max(1, Math.round(Number(profile.get('worldmap.zoom')) || 1)));
    this._drawScale();
    /** auto-pan: if true, recenter on player every tick */
    this._autoPan = profile.get('worldmap.autoPan') ?? false;
    this._dragging = false;
    this._lastDrag = { x: 0, y: 0 };

    this._lastRedraw = 0;
    this._terrainPendingKey = '';
    this._terrainToken = 0;
    this._staticRadarKey = '';
    this._staticRadarPendingKey = '';
    this._staticRadar = new Map();
    this._lastOverlayPaintAt = 0;
    this._visibleSerials = new Uint32Array(32);
    this._visibleSerialCount = 0;
    this._mobileClusterBuckets = new Map();
    this._markerClusterBuckets = new Map();
    this.worldMapStats = {
      mobilePins: 0,
      mobileClusters: 0,
      markerPins: 0,
      markerClusters: 0,
    };
    this._syncProfileFlags();
    this._profileSub = bus.on('profile:changed', ({ path } = {}) => {
      if (!path || path.startsWith('worldmap.') || path === WM_PROFILE_KEYS.showMobiles) {
        this._syncProfileFlags();
        this._coordText = '';
        this._lastOverlayPaintAt = 0;
      }
    });
    this._profileResetSub = bus.on('profile:reset', () => {
      this._syncProfileFlags();
      this._coordText = '';
      this._lastOverlayPaintAt = 0;
    });
    this._profileBoundSub = bus.on('profile:bound', () => {
      this._syncProfileFlags();
      this._coordText = '';
      this._lastOverlayPaintAt = 0;
    });
    // The manager is already statically imported. Delayed enable after
    // disposal would leave polling switched on until the next map close.
    this._prevEntityEnabled = worldMapEntities._enabled;
    worldMapEntities.setEnabled(true);
    this._facetReady = false;
    this._ensureFacet(this._mapFacet);
    if (net.supportsNodeUO?.('world.annotations')) {
      for (const scope of ['personal', 'party', 'guild']) {
        void listNodeUOWorldAnnotations(net, scope).catch(() => {});
      }
    }
    this._updatePlayerOverlay(true);
  }

  get type() { return 'worldmap'; }

  restorePosition() {
    // On first open, use the space between the two HUD strips if we can
    // do so without making the map controls too small. A saved position
    // always takes precedence over this default.
    const viewport = hudViewport(this);
    const top = this._uiManager?.gumps.find(g => g.type === 'topbar');
    const bar = this._uiManager?.gumps.find(g => g.type === 'actionbar');
    const start = top ? top.y + top.height * (top.contentScale || 1) + 6 : 6;
    const end = bar ? bar.y - 6 : viewport.height - 6;
    const fit = (end - start) / this.height;
    const between = fit >= this.contentScale * .86;
    if (between && fit < this.contentScale) {
      this.contentScale = fit;
      this.node.scale.set(fit);
    }
    this.setPosition((viewport.width - this.width * this.contentScale) / 2,
      between ? (start + end - this.height * this.contentScale) / 2 : 60);
    super.restorePosition();
  }

  _syncProfileFlags() {
    this._showCoordinates = profile.get(WM_PROFILE_KEYS.showCoordinates) ?? true;
    this._showParty = profile.get(WM_PROFILE_KEYS.showParty) ?? true;
    this._showGuild = profile.get(WM_PROFILE_KEYS.showGuild) ?? false;
    this._showMarkers = profile.get(WM_PROFILE_KEYS.showMarkers) ?? true;
    this._showGrid = profile.get(WM_PROFILE_KEYS.showGrid) ?? true;
    this._showMobiles = profile.get(WM_PROFILE_KEYS.showMobiles) ?? true;
    this._markerSize = Math.max(4, Math.min(24, profile.get(WM_PROFILE_KEYS.markerSize) ?? 10));
  }

  dispose() {
    this._closeLedger?.();
    this.onMouseUp(false);
    this._surface.onMouseLeave();
    this._unwatch();
    worldMapEntities.setEnabled(this._prevEntityEnabled);
    this._terrainToken++;
    this._profileSub?.();
    this._profileResetSub?.();
    this._profileBoundSub?.();
    this._facetLoadToken = ((this._facetLoadToken | 0) + 1) >>> 0;
    this._staticRadarToken = ((this._staticRadarToken | 0) + 1) >>> 0;
    releaseUiSprite(this._sprite);
    this._sprite = null;
    this._tex.destroy(true);
    super.dispose?.();
  }

  _hidePin() {
    this._hoveredPin = null;
    this._pinBadge.visible = this._pinLabel.node.visible = false;
  }

  _showPin(lx, ly) {
    if (this._dragging || !this._showMarkers || !this._facetReady) return;
    const radius = Math.max(9, this._markerSize);
    const pin = this._pinHints.find(p => (p.x - lx) ** 2 + (p.y - ly) ** 2 <= radius ** 2);
    if (!pin) { this._hidePin(); return; }
    if (pin === this._hoveredPin) return;
    this._hoveredPin = pin;
    const text = String(pin.label).replace(/\s+/g, ' ').trim();
    this._pinLabel.setText(text.length > 32 ? text.slice(0, 31) + '…' : text);
    const w = Math.min(230, this._pinLabel.width + 16);
    const x = Math.max(MAP_X + 3, Math.min(pin.x - w / 2, MAP_X + VIEWPORT_W - w - 3));
    const y = pin.y < MAP_Y + 38 ? pin.y + 12 : pin.y - 35;
    this._pinBadge.clear().roundRect(x, y, w, 23, 3).fill(INK).stroke({ width: 1, color: BRASS });
    fitHudLabel(this._pinLabel, x + 5, y + 2, w - 10, 19);
    this._pinBadge.visible = this._pinLabel.node.visible = true;
  }

  onMouseDown(btn, lx, ly, event) {
    if (!this._facetReady || !this._inWindow(lx, ly) || (btn !== 0 && btn !== 2)) return;
    if (this._plotMode || btn === 2) {
      const x = Math.round(this._cx + (lx - MAP_X - VIEWPORT_W / 2) / this._zoom);
      const y = Math.round(this._cy + (ly - MAP_Y - VIEWPORT_H / 2) / this._zoom);
      if (this._plotMode) {
        if (this._route.length >= 96) return this.help('A route holds 96 waypoints. Clear the route to start over.');
        this._route.push({ x, y });
        this._persistRoute();
        this._updatePlayerOverlay(true);
      } else {
        this.ledger('pin', x, y);
      }
      return;
    }
    this.onMouseUp();
    this._dragging = true;
    if (this._ink) {
      this._autoPan = false;
      this._stroke = [];
      this.strokePoint(lx, ly);
    }
    this._lastDrag.x = lx;
    this._lastDrag.y = ly;
    // UIManager deliberately does not dispatch mousemove to held controls.
    // Track a press even outside the viewport and stop on blur/disposal.
    if (!event) return;
    const scale = (this._uiManager?.scale || 1) * (this.contentScale || 1);
    const pan = () => {
      this._panFrame = null;
      this.onMouseMove(this._panX, this._panY);
    };
    this._panMove = (e) => {
      if (!(e.buttons & 1)) { this.onMouseUp(); return; }
      this._panX = lx + (e.clientX - event.clientX) / scale;
      this._panY = ly + (e.clientY - event.clientY) / scale;
      // On a high-polling mouse, one frame can receive several moves.
      // Paint only the latest position, never multiple 600×400 buffers.
      this._panFrame ??= requestAnimationFrame(pan);
    };
    this._panStop = () => this.onMouseUp();
    window.addEventListener('mousemove', this._panMove);
    window.addEventListener('mouseup', this._panStop);
    window.addEventListener('blur', this._panStop);
  }

  onMouseUp(flush = true) {
    if (this._panFrame != null) {
      cancelAnimationFrame(this._panFrame);
      this._panFrame = null;
      if (flush) this.onMouseMove(this._panX, this._panY);
    }
    this._dragging = false;
    if (this._stroke) {
      if (flush && this._stroke.length >= 2) {
        const lines = this.inkLines();
        if (lines.length < 24) profile.set('worldmap.ink.' + this._mapFacet, [...lines, this._stroke]);
        else this.help('This facet has 24 strokes. Undo a stroke to continue.');
      }
      this._stroke = null;
      if (flush) this.redrawNotes();
    }
    if (!this._panMove) return;
    window.removeEventListener('mousemove', this._panMove);
    window.removeEventListener('mouseup', this._panStop);
    window.removeEventListener('blur', this._panStop);
    this._panMove = this._panStop = null;
  }

  async _setFacet(f, follow = false) {
    const facet = f | 0;
    if (facet < 0 || facet >= FACETS.length) return;
    if (facet === this._mapFacet && !this._facetFailed) return;
    this.onMouseUp();
    this._autoPan = follow;
    this._mapFacet = facet;
    this._facetButtons.forEach((button, i) => {
      button.backgroundColor = i === facet ? 0x205245 : INK;
      button.selected = i === facet;
    });
    this._route = this._savedRouteForFacet(facet);
    await this._ensureFacet(facet);
  }

  async _ensureFacet(facet) {
    const token = (this._facetLoadToken = ((this._facetLoadToken | 0) + 1) >>> 0);
    this._terrainToken++;
    this._terrainPendingKey = '';
    this._staticRadarToken = (this._staticRadarToken | 0) + 1;
    this._staticRadarPendingKey = '';
    this._facetReady = false;
    this._hidePin();
    this._facetFailed = false;
    this._sprite.visible = false;
    this._updatePlayerOverlay(true);
    let ready = false;
    try { ready = await assets.ensureFacetLoaded?.(facet); }
    catch { ready = false; }
    if (token !== this._facetLoadToken || (this._mapFacet | 0) !== (facet | 0)) return;
    this._facetReady = !!ready;
    this._facetFailed = !ready;
    this._sprite.visible = !!ready;
    this._lastTerrainFacet = -1;
    this._render(true);
    this._updatePlayerOverlay(true);
  }

  _facetName(f) {
    return FACETS[f] ?? `Facet ${f}`;
  }

  /** Audit rev.9 P2 #6 — toggle Plot Route mode. */
  _togglePlot() {
    if (this._ink) this.toggleInk();
    this._plotMode = !this._plotMode;
    if (!this._plotMode) {
      this._persistRoute();
    }
    this._plotBtn.setLabel?.(this._plotMode ? 'Save route' : 'Start route');
    this._plotBtn.backgroundColor = this._plotMode ? 0x205245 : null;
    this._plotBtn.selected = this._plotMode;
    this._helpLabel.setText(this._plotMode
      ? 'Click the map to add waypoints   ·   Save route to finish   ·   Clear route removes every point'
      : HELP);
    fitHudLabel(this._helpLabel, 14, 509, 590, 16, 'left');
    this._updatePlayerOverlay(true);
  }

  _savedRouteForFacet(facet) {
    const saved = profile.get?.(`worldmap.routes.${facet | 0}`);
    return Array.isArray(saved)
      ? saved.filter((p) => Number.isFinite(p?.x) && Number.isFinite(p?.y))
        .map((p) => ({ x: p.x | 0, y: p.y | 0 }))
      : [];
  }

  _persistRoute() {
    try { profile.set?.(`worldmap.routes.${this._mapFacet}`, this._route.slice()); }
    catch { /* localStorage full / SSR */ }
  }

  _clearRoute() {
    this._route = [];
    this._persistRoute();
    this._updatePlayerOverlay(true);
  }

  async showLocation({ x, y, map }) {
    if (![x, y, map].every(Number.isInteger) || map < 0 || map >= FACETS.length) return;
    this._autoPan = false;
    await this._setFacet(map);
    if (this.disposed || this._mapFacet !== map || this._facetFailed) return;
    this._cx = x;
    this._cy = y;
    this._render(true);
    this._updatePlayerOverlay(true);
  }

  _centerOnPlayer() {
    if (!world.player) return;
    const facet = world.player.map ?? world.mapId ?? 0;
    this._cx = world.player.x | 0;
    this._cy = world.player.y | 0;
    this._autoPan = true;
    if (facet !== this._mapFacet || this._facetFailed) {
      void this._setFacet(facet, true);
      return;
    }
    this._render(true);
    this._updatePlayerOverlay(true);
  }

  ledger(mode, x, y) {
    this._closeLedger?.();
    this._closeLedger = atlasLedger(this, mode, x, y);
  }

  openChart(chart) {
    if (!Array.isArray(chart.route) || !Array.isArray(chart.pins) || !Array.isArray(chart.strokes)) return;
    this._chart = chart;
    this._paperBtn?.setLabel('Hide chart');
    this.help('Chart  ·  ' + String(chart.label).slice(0, 48) + '   /   Read only');
    this.redrawNotes();
  }

  help(text) {
    this._helpLabel.setText(text);
    fitHudLabel(this._helpLabel, 14, 509, 590, 16, 'left');
  }

  redrawNotes() {
    this._lastOverlayPaintAt = -Infinity;
    this._updatePlayerOverlay(true);
  }

  inkLines() {
    const lines = profile.get('worldmap.ink.' + this._mapFacet);
    return Array.isArray(lines) ? lines.filter(line => Array.isArray(line) && line.length <= 96 &&
      line.every(p => Number.isInteger(p?.x) && Number.isInteger(p?.y))).slice(-24) : [];
  }

  toggleInk() {
    if (this._plotMode) this._togglePlot();
    this._ink = !this._ink;
    this._inkBtn.selected = this._ink;
    this._inkBtn.setLabel(this._ink ? 'Finish ink' : 'Draw ink');
    this.help(this._ink ? 'Drag to sketch   ·   Finish ink to pan   ·   Share path sends the latest stroke' : HELP);
  }

  strokePoint(lx, ly) {
    if (!this._inWindow(lx, ly)) return;
    const x = Math.round(this._cx + (lx - MAP_X - VIEWPORT_W / 2) / this._zoom);
    const y = Math.round(this._cy + (ly - MAP_Y - VIEWPORT_H / 2) / this._zoom);
    const tail = this._stroke.at(-1);
    if (tail && Math.hypot(x - tail.x, y - tail.y) * this._zoom < 4) return;
    if (this._stroke.length >= 96) this._stroke = this._stroke.filter((_, i) => !(i & 1));
    this._stroke.push({ x, y });
    this.redrawNotes();
  }

  /** Drag distances are logical pixels in the map viewport. */
  onMouseMove(lx, ly) {
    if (!this._dragging) return;
    if (this._stroke) return this.strokePoint(lx, ly);
    const ddx = lx - this._lastDrag.x;
    const ddy = ly - this._lastDrag.y;
    if (ddx === 0 && ddy === 0) return;
    this._autoPan = false;
    this._cx -= ddx / this._zoom;
    this._cy -= ddy / this._zoom;
    this._lastDrag.x = lx;
    this._lastDrag.y = ly;
    this._render();
    this._updatePlayerOverlay(true);
  }

  _drawScale() {
    this._zoomIn.enabled = this._zoom < 8;
    this._zoomOut.enabled = this._zoom > 1;
    this._zoomLabel.setText(`${this._zoom}×`);
    fitHudLabel(this._zoomLabel, 515, 456, 64, 20);
    const tiles = this._zoom >= 5 ? 10 : this._zoom >= 3 ? 20 : 50;
    const w = tiles * this._zoom;
    this._ruler.clear().roundRect(16, 399, w + 62, 22, 3).fill({ color: INK, alpha: .88 })
      .moveTo(23, 406).lineTo(23, 413).lineTo(23 + w, 413).lineTo(23 + w, 406)
      .moveTo(23 + w / 2, 409).lineTo(23 + w / 2, 413).stroke({ width: 1.5, color: IVORY });
    this._scaleLabel.setText(`${tiles} tiles`);
    fitHudLabel(this._scaleLabel, 26 + w, 403, 47, 14);
  }

  /** Zoom around the hovered tile, or around the player in follow mode. */
  onMouseWheel(dir, lx = VIEWPORT_W / 2, ly = VIEWPORT_H / 2) {
    if (!dir) return;
    const next = Math.max(1, Math.min(8, this._zoom + (dir > 0 ? 1 : -1)));
    if (next === this._zoom) return;
    if (!this._autoPan) {
      const shift = 1 / this._zoom - 1 / next;
      this._cx += (lx - VIEWPORT_W / 2) * shift;
      this._cy += (ly - VIEWPORT_H / 2) * shift;
    }
    this._zoom = next;
    this._drawScale();
    profile.set?.('worldmap.zoom', next);
    this._render(true);
    this._updatePlayerOverlay(true);
  }

  /** Called from GameScene tick. */
  tick(dt) {
    this._lastRedraw += dt;
    if (this._autoPan && world.player) {
      const facet = world.player.map ?? world.mapId ?? 0;
      if (facet !== this._mapFacet) { this._centerOnPlayer(); return; }
      // Move the marker over the existing texture until the next terrain
      // refresh. Moving the center alone misregisters all blips while walking.
      if (this._lastRedraw >= .5) {
        this._cx = world.player.x;
        this._cy = world.player.y;
      }
    }
    if (this._lastRedraw < 0.5) {
      this._updatePlayerOverlay(false);
      return;
    }
    this._lastRedraw = 0;
    this._render();
    this._updatePlayerOverlay(true);
  }

  _updatePlayerOverlay(repaintOverlay = true) {
    if (!world.player) { this._playerDot.visible = false; return; }
    const playerFacet = (world.player.map ?? world.mapId ?? 0) | 0;
    const sameFacet = playerFacet === (this._mapFacet | 0);
    this._playerDot.visible = this._facetReady && sameFacet;
    this._overlay.visible = this._facetReady;
    const dx = (world.player.x - this._cx) * this._zoom;
    const dy = (world.player.y - this._cy) * this._zoom;
    this._playerDot.position.set(10 + VIEWPORT_W / 2 + dx, 28 + VIEWPORT_H / 2 + dy);

    const cx = Math.round(this._cx), cy = Math.round(this._cy);
    this._coordLabel.node.visible = !this._facetReady || this._showCoordinates;
    const name = this._facetName(this._mapFacet);
    const coordText = this._facetReady
      ? `Center  ${cx}, ${cy}     ·     ${sameFacet ? `You  ${world.player.x | 0}, ${world.player.y | 0}` : `You are on ${this._facetName(playerFacet)}`}`
      : this._facetFailed ? `${name} unavailable. Select it to retry.` : `Loading ${name}…`;
    if (this._coordText !== coordText) {
      this._coordText = coordText;
      this._coordLabel.setText(coordText);
      fitHudLabel(this._coordLabel, 12, 432, 403, 18, 'left');
    }
    if (this._centerBtn.selected !== this._autoPan) {
      this._centerBtn.backgroundColor = this._autoPan ? 0x205245 : null;
      this._centerBtn.selected = this._autoPan;
      this._centerBtn.setLabel(this._autoPan ? 'Following' : 'Follow me');
    }
    if (this._displayedRouteCount !== this._route.length) {
      this._displayedRouteCount = this._route.length;
      this._clearRouteBtn.enabled = !!this._route.length;
      this._routeLabel.setText(this._route.length === 0 ? '' :
        `${this._route.length} waypoint${this._route.length === 1 ? '' : 's'}`);
      fitHudLabel(this._routeLabel, 416, 432, 191, 18, 'right');
    }

    if (!repaintOverlay) return;

    const savedRoute = profile.get?.(`worldmap.routes.${this._mapFacet}`);
    const ovFacet = this._mapFacet | 0;
    const ovCx = Math.round(this._cx * 10);
    const ovCy = Math.round(this._cy * 10);
    const ovZoom = this._zoom | 0;
    const ovPlayerX = world.player.x | 0;
    const ovPlayerY = world.player.y | 0;
    const ovMap = world.mapId | 0;
    const ovMobileRev = world._mobileSpatialRevision ?? 0;
    const ovEntityRev = worldMapEntities.revision ?? 0;
    const ovShowParty = this._showParty;
    const ovShowGuild = this._showGuild;
    const ovShowMarkers = this._showMarkers;
    const ovShowMobiles = this._showMobiles;
    const ovShowGrid = this._showGrid;
    const ovMarkerSize = this._markerSize;
    const ovPartyMarkerRevision = Number(world.partyMarkers?.revision) || 0;
    const ovPartyPingRevision = Number(world.partyPings?.revision) || 0;
    const ovAnnotationRevision = Number(world.worldAnnotations?.revision) || 0;
    const ovMarkersLen = Array.isArray(profile.settings?.worldmap?.markers) ? profile.settings.worldmap.markers.length : 0;
    const ovPlotMode = this._plotMode ? 1 : 0;
    const ovRouteLen = this._route?.length ?? 0;
    const ovSavedRouteLen = Array.isArray(savedRoute) ? savedRoute.length : 0;
    const overlayNow = performance.now();
    if (ovFacet === this._ovFacet
        && ovCx === this._ovCx
        && ovCy === this._ovCy
        && ovZoom === this._ovZoom
        && ovPlayerX === this._ovPlayerX
        && ovPlayerY === this._ovPlayerY
        && ovMap === this._ovMap
        && ovMobileRev === this._ovMobileRev
        && ovEntityRev === this._ovEntityRev
        && ovShowParty === this._ovShowParty
        && ovShowGuild === this._ovShowGuild
        && ovShowMarkers === this._ovShowMarkers
        && ovShowMobiles === this._ovShowMobiles
        && ovShowGrid === this._ovShowGrid
        && ovMarkerSize === this._ovMarkerSize
        && ovPartyMarkerRevision === this._ovPartyMarkerRevision
        && ovPartyPingRevision === this._ovPartyPingRevision
        && ovAnnotationRevision === this._ovAnnotationRevision
        && ovMarkersLen === this._ovMarkersLen
        && ovPlotMode === this._ovPlotMode
        && ovRouteLen === this._ovRouteLen
        && ovSavedRouteLen === this._ovSavedRouteLen
        && overlayNow - this._lastOverlayPaintAt < 2000) return;
    this._ovFacet = ovFacet;
    this._ovCx = ovCx;
    this._ovCy = ovCy;
    this._ovZoom = ovZoom;
    this._ovPlayerX = ovPlayerX;
    this._ovPlayerY = ovPlayerY;
    this._ovMap = ovMap;
    this._ovMobileRev = ovMobileRev;
    this._ovEntityRev = ovEntityRev;
    this._ovShowParty = ovShowParty;
    this._ovShowGuild = ovShowGuild;
    this._ovShowMarkers = ovShowMarkers;
    this._ovShowMobiles = ovShowMobiles;
    this._ovShowGrid = ovShowGrid;
    this._ovMarkerSize = ovMarkerSize;
    this._ovPartyMarkerRevision = ovPartyMarkerRevision;
    this._ovPartyPingRevision = ovPartyPingRevision;
    this._ovAnnotationRevision = ovAnnotationRevision;
    this._ovMarkersLen = ovMarkersLen;
    this._ovPlotMode = ovPlotMode;
    this._ovRouteLen = ovRouteLen;
    this._ovSavedRouteLen = ovSavedRouteLen;
    this._lastOverlayPaintAt = overlayNow;

    // Repaint blip overlay (party + guild + user markers).
    this._overlay.clear();
    this._hidePin();
    this._pinHints.length = 0;
    const showParty = this._showParty;
    const showGuild = this._showGuild;
    const showMarkers = this._showMarkers;
    const showMobiles = this._showMobiles;
    const showGrid = this._showGrid && this._zoom >= 4;
    const markerSize = this._markerSize;
    const blipRadius = Math.max(2, Math.round(markerSize / 3));
    const markerRadius = Math.max(3, Math.round(markerSize / 2));
    this._resetVisibleSerials();
    this.worldMapStats.mobilePins = 0;
    this.worldMapStats.mobileClusters = 0;
    this.worldMapStats.markerPins = 0;
    this.worldMapStats.markerClusters = 0;

    if (showGrid) {
      const xMin = Math.ceil(this._cx - VIEWPORT_W / 2 / this._zoom);
      const xMax = Math.floor(this._cx + VIEWPORT_W / 2 / this._zoom);
      const yMin = Math.ceil(this._cy - VIEWPORT_H / 2 / this._zoom);
      const yMax = Math.floor(this._cy + VIEWPORT_H / 2 / this._zoom);
      for (let tx = xMin; tx <= xMax; tx++) {
        const x = this._screenX(tx);
        this._overlay.moveTo(x, 28).lineTo(x, 28 + VIEWPORT_H)
          .stroke({ width: 1, color: 0x2a2418, alpha: 0.35 });
      }
      for (let ty = yMin; ty <= yMax; ty++) {
        const y = this._screenY(ty);
        this._overlay.moveTo(10, y).lineTo(10 + VIEWPORT_W, y)
          .stroke({ width: 1, color: 0x2a2418, alpha: 0.35 });
      }
    }

    // Party blue / guild green dots.
    if (showParty || showGuild) {
      const drawEntityPin = (ent) => {
        if (!ent || ent.serial === world.player.serial) return;
        if ((ent.map ?? world.mapId ?? 0) !== (this._mapFacet | 0)) return;
        const x = this._screenX(ent.x);
        const y = this._screenY(ent.y);
        if (!this._inWindow(x, y)) return;
        const isGuild = !!ent.isGuild;
        const color = isGuild ? 0x00ff80 : 0x60c0ff;
        if ((!isGuild && !showParty) || (isGuild && !showGuild)) return;
        this._addVisibleSerial(ent.serial >>> 0);
        this._overlay.circle(x, y, blipRadius).fill({ color });
      };
      if (worldMapEntities.forEachPin) {
        worldMapEntities.forEachPin(drawEntityPin);
      } else {
        for (const ent of worldMapEntities.getPins?.() ?? []) drawEntityPin(ent);
      }
    }
    if (showMobiles) {
      const mapId = this._mapFacet | 0;
      const clusterMobiles = this._zoom <= 2;
      if (clusterMobiles) this._mobileClusterBuckets.clear();
      const radius = Math.max(
        Math.ceil(VIEWPORT_W / 2 / Math.max(1, this._zoom)) + 1,
        Math.ceil(VIEWPORT_H / 2 / Math.max(1, this._zoom)) + 1,
      );
      const drawMobile = (mob) => {
        if (!mob || mob.serial === world.player.serial) return;
        if (this._hasVisibleSerial(mob.serial >>> 0)) return;
        if ((mob.map ?? world.mapId ?? 0) !== mapId) return;
        const x = this._screenX(mob.x);
        const y = this._screenY(mob.y);
        if (!this._inWindow(x, y)) return;
        const color = mob.notoriety >= 5 ? 0xff6060 : mob.notoriety === 2 ? 0x60ff90 : 0xffd06a;
        this.worldMapStats.mobilePins++;
        if (clusterMobiles) {
          this._addOverlayCluster(this._mobileClusterBuckets, x, y, color, 22);
          return;
        }
        this._overlay.circle(x, y, Math.max(2, blipRadius - 1)).fill({ color, alpha: 0.8 });
      };
      if (typeof world.forEachMobileNear === 'function') {
        world.forEachMobileNear(this._cx | 0, this._cy | 0, mapId, radius, true, drawMobile);
      } else {
        const mobiles = typeof world.mobilesNear === 'function'
          ? world.mobilesNear(this._cx | 0, this._cy | 0, mapId, radius, true)
          : (world.mobiles?.values?.() ?? []);
        for (const mob of mobiles) drawMobile(mob);
      }
      if (clusterMobiles) {
        this.worldMapStats.mobileClusters = this._drawOverlayClusters(
          this._mobileClusterBuckets,
          Math.max(2, blipRadius - 1),
          'circle',
        );
      }
    }

    // Negotiated tactical markers decorate authoritative party members. They
    // never create map entities and therefore cannot reveal hidden players.
    if (showParty && Array.isArray(world.partyMarkers?.markers)) {
      for (const marker of world.partyMarkers.markers.slice(0, 32)) {
        if (marker.kind === 'location') {
          if ((marker.map | 0) !== (this._mapFacet | 0)) continue;
          const x = this._screenX(marker.x), y = this._screenY(marker.y);
          if (!this._inWindow(x, y)) continue;
          const color = marker.color || 0xb080ff;
          this._overlay.poly([x, y - markerRadius, x + markerRadius, y,
            x, y + markerRadius, x - markerRadius, y]).fill({ color, alpha: 0.9 });
          continue;
        }
        const mob = world.mobiles.get(Number(marker.serial) >>> 0);
        if (!mob || (mob.map | 0) !== (this._mapFacet | 0)) continue;
        const x = this._screenX(mob.x), y = this._screenY(mob.y);
        if (!this._inWindow(x, y)) continue;
        const color = marker.marker === 'danger' ? 0xff5050
          : marker.marker === 'objective' ? 0xffdc55 : 0xb080ff;
        this._overlay.circle(x, y, markerRadius + 2).stroke({ width: 2, color, alpha: 0.95 });
      }
    }

    // Short-lived tactical pings are server-authoritative party data. Their
    // expiry uses the synchronized server clock so a slow/local clock cannot
    // keep stale danger rings on the map.
    if (showParty && Array.isArray(world.partyPings?.pings)) {
      const serverNow = Date.now() + (world.nodeUOClock?.offsetMs ?? 0);
      for (const ping of world.partyPings.pings.slice(0, 64)) {
        if ((ping.map | 0) !== (this._mapFacet | 0) || Number(ping.expiresAt) <= serverNow) continue;
        const x = this._screenX(ping.x), y = this._screenY(ping.y);
        if (!this._inWindow(x, y)) continue;
        const color = ping.color || (ping.kind === 'danger' ? 0xff4d4d : 0xffd65a);
        const pulse = markerRadius + 3 + Math.round((Math.sin(performance.now() / 180) + 1) * 2);
        this._overlay.circle(x, y, pulse).stroke({ width: 2, color, alpha: 0.95 });
        this._overlay.moveTo(x - markerRadius, y).lineTo(x + markerRadius, y)
          .moveTo(x, y - markerRadius).lineTo(x, y + markerRadius)
          .stroke({ width: 1, color, alpha: 0.9 });
        this.worldMapStats.markerPins++;
      }
    }

    // Server-synchronized personal, party and guild notes. These are kept
    // separate from the local profile pins, but share the same visibility
    // toggle so a crowded map can be decluttered in one action.
    if (showMarkers && Array.isArray(world.worldAnnotations?.annotations)) {
      for (const annotation of world.worldAnnotations.annotations.slice(0, 768)) {
        if ((annotation.map | 0) !== (this._mapFacet | 0)) continue;
        if (Array.isArray(annotation.points) && annotation.points.length <= 96) {
          this._drawRoute(annotation.points, annotation.color || JADE, annotation.kind === 'ink');
        }
        const x = this._screenX(annotation.x), y = this._screenY(annotation.y);
        if (!this._inWindow(x, y)) continue;
        const color = annotation.color || (annotation.scope === 'guild' ? 0x55e890
          : annotation.scope === 'party' ? 0x60c0ff : 0xffd06a);
        const radius = markerRadius + (annotation.kind === 'danger' ? 2 : 0);
        if (annotation.label) this._pinHints.push({ x, y, label: annotation.label });
        this._overlay.poly([x, y - radius, x + radius, y, x, y + radius, x - radius, y])
          .fill({ color, alpha: 0.88 })
          .stroke({ width: 1, color: 0x20180c, alpha: 0.9 });
        this.worldMapStats.markerPins++;
      }
    }

    // Local map pins. Store label hit areas at the same positions as the
    // rendered pins, including the centers of low-zoom clusters.
    const markers = profile.get?.('worldmap.markers') ?? profile.settings?.worldmap?.markers;
    if (showMarkers && Array.isArray(markers)) {
      const clusterMarkers = this._zoom <= 2;
      if (clusterMarkers) this._markerClusterBuckets.clear();
      for (const m of markers) {
        if ((m.facet ?? this._mapFacet) !== this._mapFacet) continue;
        const x = this._screenX(m.x);
        const y = this._screenY(m.y);
        if (!this._inWindow(x, y)) continue;
        const color = m.color ?? 0xffd06a;
        this.worldMapStats.markerPins++;
        if (clusterMarkers) {
          const cluster = this._addOverlayCluster(this._markerClusterBuckets, x, y, color, 28);
          cluster.label ||= m.label;
          continue;
        }
        if (m.label) this._pinHints.push({ x, y, label: m.label });
        this._overlay.poly([
          x, y - markerRadius,
          x + markerRadius, y,
          x, y + markerRadius,
          x - markerRadius, y,
        ]).fill({ color }).stroke({ width: 1, color: INK });
      }
      if (clusterMarkers) {
        this.worldMapStats.markerClusters = this._drawOverlayClusters(
          this._markerClusterBuckets,
          markerRadius,
          'diamond',
        );
      }
    }

    const lines = this.inkLines();
    this._undoInk.enabled = !!lines.length;
    for (const line of lines) this._drawRoute(line, 0xffd77f, true);
    if (this._stroke) this._drawRoute(this._stroke, IVORY, true);
    const chart = this._chart;
    if (chart?.map === this._mapFacet) {
      this._drawRoute(chart.route, 0xf6c270);
      for (const line of chart.strokes) this._drawRoute(line, JADE, true);
      for (const p of chart.pins) {
        const x = this._screenX(p.x), y = this._screenY(p.y);
        if (!this._inWindow(x, y)) continue;
        this._overlay.circle(x, y, 5).fill(p.color || BRASS).stroke({ width: 1.5, color: INK });
        this._pinHints.push({ x, y, label: p.label });
      }
    }
    if (this._pointerX != null) this._showPin(this._pointerX, this._pointerY);

    // Keep saved routes visible when editing ends.
    if (this._plotMode || this._route?.length) {
      this._drawRoute(this._route, this._plotMode ? 0xffe080 : 0x80c0ff);
    }
    if (!this._plotMode && this._route.length === 0
        && Array.isArray(savedRoute) && savedRoute.length) {
      this._drawRoute(savedRoute, 0x80c0ff);
    }
  }

  _screenX(tx) {
    return 10 + VIEWPORT_W / 2 + (tx - this._cx) * this._zoom;
  }

  _screenY(ty) {
    return 28 + VIEWPORT_H / 2 + (ty - this._cy) * this._zoom;
  }

  _inWindow(x, y) {
    return x >= 10 && x <= 10 + VIEWPORT_W && y >= 28 && y <= 28 + VIEWPORT_H;
  }

  _resetVisibleSerials() {
    this._visibleSerialCount = 0;
  }

  _ensureVisibleSerialCapacity(nextCount) {
    if (nextCount <= this._visibleSerials.length) return;
    let size = this._visibleSerials.length || 32;
    while (size < nextCount) size <<= 1;
    const next = new Uint32Array(size);
    next.set(this._visibleSerials.subarray(0, this._visibleSerialCount));
    this._visibleSerials = next;
  }

  _addVisibleSerial(serial) {
    const s = serial >>> 0;
    if (!s || this._hasVisibleSerial(s)) return;
    const count = this._visibleSerialCount | 0;
    this._ensureVisibleSerialCapacity(count + 1);
    this._visibleSerials[count] = s;
    this._visibleSerialCount = count + 1;
  }

  _hasVisibleSerial(serial) {
    const s = serial >>> 0;
    if (!s) return false;
    const list = this._visibleSerials;
    for (let i = 0; i < this._visibleSerialCount; i++) {
      if (list[i] === s) return true;
    }
    return false;
  }

  _clusterKey(x, y, cellSize) {
    const cx = Math.floor((x - 10) / cellSize);
    const cy = Math.floor((y - 28) / cellSize);
    return ((cy & 0xffff) * 0x10000) + (cx & 0xffff);
  }

  _addOverlayCluster(buckets, x, y, color, cellSize) {
    const key = this._clusterKey(x, y, cellSize);
    let bucket = buckets.get(key);
    if (!bucket) {
      bucket = { x: 0, y: 0, count: 0, color };
      buckets.set(key, bucket);
    }
    bucket.x += x;
    bucket.y += y;
    bucket.count++;
    return bucket;
  }

  _drawOverlayClusters(buckets, baseRadius, shape = 'circle') {
    let drawn = 0;
    for (const bucket of buckets.values()) {
      const count = bucket.count | 0;
      if (count <= 0) continue;
      const x = bucket.x / count;
      const y = bucket.y / count;
      const radius = count === 1 ? baseRadius : Math.min(baseRadius + 6, baseRadius + Math.ceil(Math.sqrt(count)));
      const alpha = count === 1 ? 0.82 : 0.92;
      if (shape === 'diamond') {
        if (bucket.label) this._pinHints.push({ x, y, label: count > 1 ? `${count} pins` : bucket.label });
        this._overlay.poly([
          x, y - radius,
          x + radius, y,
          x, y + radius,
          x - radius, y,
        ]).fill({ color: bucket.color, alpha }).stroke({ width: 1, color: INK });
      } else {
        this._overlay.circle(x, y, radius).fill({ color: bucket.color, alpha });
      }
      if (count > 1) {
        this._overlay.circle(x, y, Math.max(1, Math.floor(radius / 3))).fill({ color: 0xffffff, alpha: 0.72 });
      }
      drawn++;
    }
    return drawn;
  }

  _drawRoute(route, hue = 0xffe080, ink = false) {
    if (!route || route.length < 1) return;
    if (route.length > 1) {
      // A dark casing keeps the route visible on pale ground and roofs.
      const line = route.flatMap(point => [this._screenX(point.x), this._screenY(point.y)]);
      this._overlay.poly(line, false).stroke({ width: 4, color: INK, alpha: .8 })
        .poly(line, false).stroke({ width: 2, color: hue });
    }
    if (ink) return;
    for (const point of route) {
      const x = this._screenX(point.x);
      const y = this._screenY(point.y);
      if (this._inWindow(x, y)) {
        this._overlay.circle(x, y, 4).fill(hue).stroke({ width: 1.5, color: INK });
      }
    }
  }

  _render(force = false) {
    if (!this._ctx || !this._facetReady) return;
    const zoom = Math.max(1, this._zoom | 0);
    const halfW = VIEWPORT_W / 2 / zoom;
    const halfH = VIEWPORT_H / 2 / zoom;
    // Tile coordinates refer to centers. Keep partially visible edge
    // tiles registered with the blips at every zoom, including odd scales.
    const x0 = Math.round(this._cx - halfW);
    const y0 = Math.round(this._cy - halfH);
    const offsetX = Math.round((x0 - this._cx + halfW - .5) * zoom);
    const offsetY = Math.round((y0 - this._cy + halfH - .5) * zoom);
    const radarRev = assets.radarcol?.land?.length ?? 0;
    const facet = this._mapFacet | 0;
    if (!force
        && facet === this._lastTerrainFacet
        && zoom === this._lastTerrainZoom
        && radarRev === this._lastTerrainRadarRev
        && offsetX === this._lastOffsetX
        && offsetY === this._lastOffsetY
        && x0 === this._lastTerrainX0
        && y0 === this._lastTerrainY0) return false;
    this._lastTerrainFacet = facet;
    this._lastTerrainZoom = zoom;
    this._lastTerrainRadarRev = radarRev;
    this._lastTerrainX0 = x0;
    this._lastTerrainY0 = y0;
    this._lastOffsetX = offsetX;
    this._lastOffsetY = offsetY;
    const w = Math.ceil((VIEWPORT_W - offsetX) / zoom);
    const h = Math.ceil((VIEWPORT_H - offsetY) / zoom);
    const cx0 = Math.floor(x0 / 8), cy0 = Math.floor(y0 / 8);
    const cx1 = Math.floor((x0 + w - 1) / 8), cy1 = Math.floor((y0 + h - 1) / 8);
    const terrainKey = `${facet}|${cx0}|${cy0}|${cx1}|${cy1}`;
    if (!assets.isMapRegionLoaded?.(cx0, cy0, cx1, cy1, facet)) {
      this._prepareTerrainRegion(terrainKey, facet, cx0, cy0, cx1, cy1);
    }

    const px32 = this._pixelsU32;
    px32.fill(0xff000000); // RGBA little-endian; alpha=0xFF, RGB=0
    // Hot loop. Two specialisations:
    //   zoom == 1 → one pixel per tile, single Uint32 store per iter.
    //   zoom >  1 → block fill of `zoom × zoom` pixels per tile.
    const paintBlock = (dx, dy, color) => {
      const left = dx * zoom + offsetX, top = dy * zoom + offsetY;
      const start = Math.max(0, left), end = Math.min(VIEWPORT_W, left + zoom);
      const bottom = Math.min(VIEWPORT_H, top + zoom);
      for (let py = Math.max(0, top); py < bottom; py++) {
        const row = py * VIEWPORT_W;
        px32.fill(color, row + start, row + end);
      }
    };
    if (zoom === 1 && offsetX === 0 && offsetY === 0) {
      for (let dy = 0; dy < h; dy++) {
        const row = dy * VIEWPORT_W;
        const ty = y0 + dy;
        for (let dx = 0; dx < w; dx++) {
          const land = assets.landAt(x0 + dx, ty, facet);
          px32[row + dx] = land ? packedLandRadarColor(land.id) : 0xff000000;
        }
      }
    } else {
      for (let dy = 0; dy < h; dy++) {
        const ty = y0 + dy;
        for (let dx = 0; dx < w; dx++) {
          const land = assets.landAt(x0 + dx, ty, facet);
          const packed = land ? packedLandRadarColor(land.id) : 0xff000000;
          paintBlock(dx, dy, packed);
        }
      }
    }
    const staticKey = `${facet}|${x0}|${y0}|${w}|${h}`;
    // A completed empty region (e.g. open ocean) is also a cache hit.
    if (this._staticRadarKey === staticKey) {
      // Statics are what make streets, roofs, bridges and buildings readable
      // on a radar map. Land-only rendering showed large black/grey blocks
      // wherever architecture sits on otherwise empty foundation tiles.
      for (const [tileIndex, color] of this._staticRadar) {
        const dx = tileIndex % w;
        const dy = Math.floor(tileIndex / w);
        paintBlock(dx, dy, color);
      }
    } else {
      this._prepareStaticRadar(staticKey, facet, x0, y0, w, h);
    }
    this._ctx.putImageData(this._imgData, 0, 0);
    this._tex.source.update();
  }

  async _prepareTerrainRegion(key, facet, cx0, cy0, cx1, cy1) {
    if (this._terrainPendingKey === key) return;
    this._terrainPendingKey = key;
    const token = ++this._terrainToken;
    try {
      await assets.fetchBlockRegion?.(cx0, cy0, cx1, cy1, facet);
    } catch { /* a partial radar map is still useful offline */ }
    if (token !== this._terrainToken || this._terrainPendingKey !== key) return;
    this._terrainPendingKey = '';
    if (!assets.isMapRegionLoaded?.(cx0, cy0, cx1, cy1, facet)) return;
    this._lastTerrainFacet = -1;
    this._render(true);
  }

  async _prepareStaticRadar(key, facet, x0, y0, w, h) {
    if (this._staticRadarPendingKey === key) return;
    this._staticRadarPendingKey = key;
    const token = (this._staticRadarToken = ((this._staticRadarToken | 0) + 1) >>> 0);
    const cx0 = Math.floor(x0 / 8), cy0 = Math.floor(y0 / 8);
    const cx1 = Math.floor((x0 + w - 1) / 8), cy1 = Math.floor((y0 + h - 1) / 8);
    const top = new Map();
    const palette = assets.radarcol?.statics;
    const pending = [];
    // Queue neighbouring blocks together so AssetManager can combine
    // their byte ranges. Retain only the topmost non-empty static per tile.
    if (palette?.length) for (let cx = cx0; cx <= cx1; cx++) {
      for (let cy = cy0; cy <= cy1; cy++) {
        pending.push(assets.fetchStatics(cx, cy, facet).then(items => {
          if (!Array.isArray(items) || token !== this._staticRadarToken) return;
          for (const it of items) {
            const dx = cx * 8 + (it.x | 0) - x0, dy = cy * 8 + (it.y | 0) - y0;
            if (dx < 0 || dy < 0 || dx >= w || dy >= h) continue;
            const idx = dy * w + dx;
            const prev = top.get(idx);
            if (prev && prev.z > (it.z | 0)) continue;
            const rgb = palette[it.id | 0];
            if (rgb == null) continue;
            top.set(idx, { z: it.z | 0, color: packCanvasColor(rgb) });
          }
        }));
        if (pending.length < 64) continue;
        await Promise.allSettled(pending);
        pending.length = 0;
        if (token !== this._staticRadarToken) return;
        await new Promise(resolve => {
          if (typeof requestAnimationFrame === 'function') requestAnimationFrame(resolve);
          else setTimeout(resolve, 0);
        });
        if (token !== this._staticRadarToken) return;
      }
    }
    await Promise.allSettled(pending);
    if (token !== this._staticRadarToken || key !== this._staticRadarPendingKey) return;
    this._staticRadar = new Map();
    for (const [idx, value] of top) this._staticRadar.set(idx, value.color);
    this._staticRadarKey = key;
    this._staticRadarPendingKey = '';
    if (!top.size) return;
    this._lastTerrainFacet = -1;
    this._render(true);
  }
}
