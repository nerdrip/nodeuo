// The scene owns these resources through mountMesh. No framebuffers, scene
// copies or readbacks are needed for weather, footprints or reflections.
import { airField, moodNames } from './diorama-air-field.js';
import { woodlandFlight } from './diorama-woodland.js';
import { createTrails } from './diorama-trails.js';
import { waterParticles } from './diorama-harbour.js';
import { airVertex, airFragment } from './diorama-shaders.js';
const strength = (v) => (Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 0);
export function createAtmosphere(gl, { own, program, stats }) {
  const trails = createTrails();
  const birds = woodlandFlight();
  const pass = program(airVertex, airFragment);
  const air = new Float32Array(4);
  const bursts = new Float32Array(32 * 4);
  let soil,
    surface,
    burstCount = 0;
  const vao = own(gl.createVertexArray(), gl.deleteVertexArray);
  const stream = own(gl.createBuffer(), gl.deleteBuffer);
  gl.bindVertexArray(vao);
  gl.bindBuffer(gl.ARRAY_BUFFER, stream);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 16, 0);
  gl.vertexAttribDivisor(0, 1);
  gl.bindVertexArray(null);

  function channel(slot, size, format, filter) {
    gl.activeTexture(slot);
    const target = own(gl.createTexture(), gl.deleteTexture);
    gl.bindTexture(gl.TEXTURE_2D, target);
    gl.texStorage2D(gl.TEXTURE_2D, 1, format, size, size);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  }
  channel(gl.TEXTURE5, 64, gl.RGBA8, gl.NEAREST);
  channel(gl.TEXTURE6, trails.size, gl.RG8, gl.LINEAR);
  gl.activeTexture(gl.TEXTURE0);
  let region,
    total = 0,
    count = 0,
    always = false,
    trackable = false,
    lastTime = 0;
  function setScene(model, mesh) {
    const patch = mesh.air ?? airField(model, mesh);
    soil = mesh.field;
    surface = patch.field;
    burstCount = 0;
    if (region !== model.map || patch.mood !== air[0]) air.fill(0);
    region = model.map;
    always = patch.always;
    trackable = patch.trackable;
    air[0] = patch.mood;
    stats.airGroup = moodNames[air[0]];
    trails.rebase(model);
    birds.rebase(model);
    total = patch.instances.length / 4;
    gl.activeTexture(gl.TEXTURE5);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 64, 64, gl.RGBA, gl.UNSIGNED_BYTE, patch.field);
    gl.activeTexture(gl.TEXTURE0);
    if (total || soil) {
      gl.bindBuffer(gl.ARRAY_BUFFER, stream);
      gl.bufferData(gl.ARRAY_BUFFER, patch.instances.byteLength + bursts.byteLength, gl.DYNAMIC_DRAW);
      if (total) gl.bufferSubData(gl.ARRAY_BUFFER, 0, patch.instances);
    }
    stats.uploadBytes += patch.field.byteLength + patch.instances.byteLength;
  }
  function frame(view, quality, weather = quality.weather) {
    const now = view.time ?? 0;
    const dt = Math.max(0, now - lastTime) / 1000;
    lastTime = now;
    const rain = air[0] ? 0 : strength(view.climate?.rain);
    const snow = air[0] ? 0 : strength(view.climate?.snow);
    const wet = air[0] ? 0 : Math.max(rain, strength(view.climate?.wetness));
    air[1] = view.still ? wet : Math.max(wet, air[1] - dt / 24);
    air[2] = view.still ? snow : Math.max(snow, air[2] - (dt * (1 + rain * 2)) / 39);
    air[3] = view.flashes && !view.still ? strength(view.fxFlash) : 0;
    count = view.still ? 0 : Math.min(total, Math.ceil(total * weather));
    if (trails.frame(view, trackable || air[2] > 0 || air[1] > 0.48)) {
      gl.activeTexture(gl.TEXTURE6);
      gl.texSubImage2D(
        gl.TEXTURE_2D,
        0,
        0,
        0,
        trails.size,
        trails.size,
        gl.RG,
        gl.UNSIGNED_BYTE,
        trails.data,
      );
      gl.activeTexture(gl.TEXTURE0);
      stats.uploadBytes += trails.data.byteLength;
    }
    burstCount =
      view.still || !trails.active
        ? 0
        : trails.puffs(bursts, now, soil, surface, air[1], air[2], weather < 0.5 ? 8 : 32);
    if (!air[0] && weather >= 0.5) burstCount = birds.sample(view, surface, soil, bursts, burstCount, 32);
    else birds.reset();
    if (view.keels || view.ghostShip)
      burstCount = waterParticles(view, soil, bursts, burstCount, weather < 0.5 ? 10 : 32);
    if (burstCount) {
      gl.bindBuffer(gl.ARRAY_BUFFER, stream);
      gl.bufferSubData(gl.ARRAY_BUFFER, total * 16, bursts, 0, burstCount * 4);
      stats.uploadBytes += burstCount * 16;
    }
    stats.atmosphereActive =
      !view.still &&
      !!(
        always ||
        birds.active ||
        burstCount ||
        trails.active ||
        air[1] ||
        air[2] ||
        (count && view.night > 0.3)
      );
    stats.airInstances = count + burstCount;
    stats.imprints = trails.count;
  }
  function bind(p) {
    if (p.terrainDetail != null) gl.uniform1i(p.terrainDetail, 5);
    if (p.footprints != null) gl.uniform1i(p.footprints, 6);
    if (p.trailCentre != null) gl.uniform4fv(p.trailCentre, trails.uniform);
    if (p.air != null) gl.uniform4fv(p.air, air);
  }
  function draw(usePass) {
    if (!count && !burstCount) return;
    usePass(pass);
    gl.bindVertexArray(vao);
    gl.enable(gl.BLEND);
    gl.depthMask(false);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    if (burstCount && count < total) {
      // Lower tiers draw a prefix of the static stream. Do not accidentally
      // turn all atmospheric effects back on when displaying footsteps.
      gl.bindBuffer(gl.ARRAY_BUFFER, stream);
      gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 16, total * 16);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, burstCount);
      gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 16, 0);
      if (count) gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, count);
      if (count) stats.draws++;
    } else gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, count + burstCount);
    gl.depthMask(true);
    gl.disable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ZERO);
    gl.bindVertexArray(null);
    stats.draws++;
    stats.triangles += (count + burstCount) * 2;
  }
  return { setScene, frame, bind, draw, get wetness() { return air[1] * (1 - air[2]); } };
}
