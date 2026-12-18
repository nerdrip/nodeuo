// Browser-side instrumentation only. Count the diorama's WebGL objects,
// excluding the isometric canvas and the UI renderer underneath it.
export function trackDioramaResources() {
  const getContext = HTMLCanvasElement.prototype.getContext;
  const tracked = new WeakMap();
  window.viewProbe.resources = tracked;
  HTMLCanvasElement.prototype.getContext = function (...args) {
    const gl = getContext.apply(this, args);
    if (!gl || args[0] !== 'webgl2' || tracked.has(gl) || !this.matches('.uo-diorama > canvas')) return gl;
    const counts = { textures: 0, buffers: 0 };
    tracked.set(gl, counts);
    for (const [kind, field] of [['Texture', 'textures'], ['Buffer', 'buffers']]) {
      const live = new WeakSet();
      const create = gl['create' + kind], remove = gl['delete' + kind];
      gl['create' + kind] = function () {
        const handle = create.call(this);
        if (handle) {
          live.add(handle);
          counts[field]++;
        }
        return handle;
      };
      gl['delete' + kind] = function (handle) {
        if (live.delete(handle)) counts[field]--;
        remove.call(this, handle);
      };
    }
    return gl;
  };
}

// Replay decoded graphic events locally. The first two projectiles leave
// and hit the player. The next 30 deliberately exceed the 22 effect limit.
export async function spellVolley() {
  const { bus } = await import('/src/core/event-bus.js');
  const { gc, world } = window.__uo;
  const { x, y, z, serial } = world.player;
  const gl = window.viewProbe.gl;
  const info = gl.getExtension('WEBGL_debug_renderer_info');
  const renderer = info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
  const stats = () => gc.scene.viewOverlay.diagnostics().graphics;
  const start = stats();
  const waits = [], intervals = [], waves = [];
  let wave, lastDraw, particles, particleBytes = 0;
  const upload = gl.bufferData, draw = gl.drawArrays;
  gl.bufferData = function (target, data, usage, ...rest) {
    if (target === gl.ARRAY_BUFFER && usage === gl.STREAM_DRAW && data instanceof Float32Array) {
      particles = data;
      particleBytes += data.byteLength;
    }
    return upload.call(this, target, data, usage, ...rest);
  };
  gl.drawArrays = function (mode, first, count) {
    draw.call(this, mode, first, count);
    if (!particles || mode !== gl.POINTS || particles.length !== count * 8) return;
    const now = performance.now();
    if (lastDraw) intervals.push(now - lastDraw);
    lastDraw = now;
    // paintBolt sends a negative width for the plasma core. Only the
    // two player missiles use the fire and poison palettes in this scene.
    if (!wave.draws++) {
      for (let i = 0; i < particles.length; i += 8) {
        if (particles[i + 6] >= 0) continue;
        const red = particles[i + 3];
        if (red === 1) wave.outgoing = true;
        if (red === Math.fround(0.53)) wave.incoming = true;
        wave.cores++;
      }
    }
    particles = null;
  };
  const frame = () => new Promise(resolve => requestAnimationFrame(resolve));
  const cast = data => bus.emit('fx:graphic', {
    type: 0, speed: 7, sx: x, sy: y, sz: z, tx: x, ty: y - 7, tz: z, ...data,
  });
  try {
    let previous = await frame();
    for (let n = 0; n < 4; n++) {
      wave = { draws: 0, cores: 0, outgoing: false, incoming: false };
      waves.push(wave);
      lastDraw = 0;
      const until = previous + 1200;
      cast({ graphic: 0x36bd, sourceSerial: serial });
      cast({ graphic: 0x374a, sx: x + 1, sy: y - 7, targetSerial: serial, ty: y });
      for (let i = 0; i < 30; i++) {
        const lane = i % 6 - 3;
        cast({ graphic: 0x37cc, spellId: [30, 101, 601][i % 3],
          sx: x + lane, sy: y - 1, tx: x - lane, ty: y - 3 - Math.floor(i / 6) });
      }
      do {
        const now = await frame();
        waits.push(now - previous);
        previous = now;
      } while (previous < until);
    }
  } finally {
    gl.bufferData = upload;
    gl.drawArrays = draw;
  }
  const end = stats();
  const timing = rows => {
    rows.sort((a, b) => a - b);
    const p = q => rows.length ? +rows[Math.ceil(rows.length * q) - 1].toFixed(2) : null;
    return { samples: rows.length, p50: p(0.5), p95: p(0.95), p99: p(0.99) };
  };
  return {
    renderer, width: end.width, height: end.height, quality: end.quality,
    rafMs: timing(waits), effectDrawMs: timing(intervals), waves,
    frames: end.frames - start.frames, uploadBytes: end.uploadBytes - start.uploadBytes, particleBytes,
    gpuSamples: end.gpuSamples - start.gpuSamples, gpuMs: end.gpuMs,
    trackedBytes: end.trackedBytes, ...window.viewProbe.resources.get(gl), glError: gl.getError(),
  };
}
