import { CUTOFF_HZ } from './world-acoustics.js';
import { hammerBeat } from '../world/forge-scene.js';

export function regionalWeather(local, front) {
  if (!front || front.kind === 'fog') return local;
  return {
    kind: front.kind === 'snow' ? 2 : front.kind === 'storm' ? 1 : 0,
    particles: Math.round(front.intensity * 80),
  };
}

// Audibility depends on a live, visible object. A delayed or retained packet
// cannot keep a deleted sound source alive, even on the same facet.
function visible(w, e) {
  const item = w.items?.get(e.serial) ?? w.mobiles?.get(e.serial);
  return (
    w.player &&
    w.mapId === e.map &&
    item &&
    !item.hidden &&
    !item.parent &&
    item.x === e.x &&
    item.y === e.y &&
    item.z === e.z &&
    Math.max(Math.abs(w.player.x - e.x), Math.abs(w.player.y - e.y)) <= 18 &&
    Math.abs(w.player.z - e.z) <= 16
  );
}

// Driven by the existing environment clock (4 Hz). Long tones get their own
// envelope so the 3D camera can update direction without undoing a crossfade.
export class RegionalAudio {
  constructor(manager) {
    this.manager = manager;
    this.voices = new Map();
    this.frame = 0;
  }
  update(w, emitters, now, { ambient, exposure, front, combat, bard }) {
    const m = this.manager;
    const weather = 1 - (front?.intensity ?? 0) * exposure * (front?.kind === 'storm' ? 0.42 : 0.18);
    const volume = ambient * weather * (bard ? 0.18 : combat ? 0.32 : 1);
    const frame = ++this.frame;
    for (const e of emitters) {
      if (!volume || !e.gain || !visible(w, e)) continue;
      let v = this.voices.get(e.serial);
      if (
        v &&
        (v.e.soundId !== e.soundId ||
          v.e.loop !== e.loop ||
          v.camera !== m.cameraListener ||
          v.listener !== w.player)
      ) {
        this.retire(v);
        v = null;
      }
      if (!v) {
        const forge = e.soundId === 42 && w.minocForges?.phase === 'relit'
          && w.minocForges.hearths.find(h => h.serial === e.serial);
        const first = forge ? now + hammerBeat.first - forge.age : null;
        const skipped = forge ? Math.max(0, Math.ceil((now - first) / hammerBeat.spacing)) : 0;
        v = {
          next: forge ? first + skipped * hammerBeat.spacing : now + 200 + ((e.serial * 313) % 1700),
          lastBlow: forge ? first + (hammerBeat.count - 1) * hammerBeat.spacing : null,
          listener: w.player,
          camera: m.cameraListener,
          source: {},
          frame,
        };
        this.voices.set(e.serial, v);
      }
      v.e = e;
      v.frame = frame;
      v.volume = e.gain * volume;
      Object.assign(v.source, { x: e.x, y: e.y, z: e.z });
      if (!e.loop) {
        if (now < v.next) continue;
        if (v.lastBlow != null) {
          // Keep the five blows on the fire's clock across 4 Hz audio
          // updates. Don't replay missed strikes after a suspended tab.
          const late = now - v.next;
          v.next += (1 + Math.floor(late / hammerBeat.spacing)) * hammerBeat.spacing;
          if (late >= hammerBeat.decay || now >= v.lastBlow + hammerBeat.decay) continue;
        } else v.next = now + e.intervalMs;
        m.playAt(e.soundId, e.x, e.y, e.map, v.volume, e.z).catch(() => {});
      } else if (v.node) {
        const t = m.ctx.currentTime;
        v.envelope.gain.setTargetAtTime(v.volume, t, 0.13);
        if (!v.camera || !v.pan) {
          const mix = m.spatialMix(v.source);
          v.pan?.pan.setTargetAtTime(mix.pan, t, 0.05);
          v.gain.gain.setTargetAtTime(mix.gain, t, 0.06);
          v.filter?.frequency.setTargetAtTime(CUTOFF_HZ[mix.barrier] || 19000, t, 0.06);
        }
      } else if (!v.loading && now >= (v.retry ?? 0)) {
        v.loading = true;
        v.retry = now + 15000;
        this.start(w, v)
          .catch(() => this.retire(v))
          .finally(() => {
            v.loading = false;
          });
      }
    }
    for (const v of this.voices.values()) if (v.frame !== frame) this.retire(v);
  }
  async start(w, v) {
    const m = this.manager;
    const buffer = await m._loadBuffer(v.e.soundId);
    if (
      !buffer ||
      this.voices.get(v.e.serial) !== v ||
      !visible(w, v.e) ||
      v.listener !== w.player ||
      m.ctx?.state !== 'running' ||
      m.cameraListener !== v.camera
    )
      return;
    const ctx = m.ctx,
      mix = m.spatialMix(v.source);
    const source = ctx.createBufferSource(),
      gain = ctx.createGain(),
      envelope = ctx.createGain();
    const pan = ctx.createStereoPanner?.(),
      filter = ctx.createBiquadFilter?.();
    source.buffer = buffer;
    source.loop = true;
    gain.gain.value = mix.gain;
    envelope.gain.value = 0;
    envelope.gain.setTargetAtTime(v.volume, ctx.currentTime, 0.13);
    if (pan) {
      pan.pan.value = mix.pan;
      source.connect(pan);
      pan.connect(gain);
    } else source.connect(gain);
    if (filter) {
      filter.type = 'lowpass';
      filter.frequency.value = CUTOFF_HZ[mix.barrier] || 19000;
      gain.connect(filter);
      filter.connect(envelope);
    } else gain.connect(envelope);
    envelope.connect(m._sfx);
    source.start();
    Object.assign(v, { node: source, gain, envelope, filter, pan });
    if (pan)
      v.camera?.track({
        node: source,
        source: v.source,
        listener: v.listener,
        mix,
        pan: pan.pan,
        gain: gain.gain,
        cutoff: filter?.frequency,
        volume: 1,
      });
  }
  retire(v) {
    if (this.voices.get(v.e.serial) !== v) return;
    this.voices.delete(v.e.serial);
    if (!v.node) return;
    const t = this.manager.ctx.currentTime;
    v.envelope.gain.setTargetAtTime(0, t, 0.024);
    v.node.stop(t + 0.14);
  }
  stop() {
    for (const v of this.voices.values()) this.retire(v);
  }
}
