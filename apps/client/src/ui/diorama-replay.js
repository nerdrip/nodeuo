// Client-side snapshots only. No protocol replay, chat capture or world writes.
const maximumBytes = 64 * 1024 * 1024;
const maximumDuration = 30000;

export function createReel(limit = maximumBytes) {
  const frames = [],
    refs = new Map();
  let bytes = 0;
  function retain(source) {
    if (!source) return;
    const users = refs.get(source) ?? 0;
    if (!users) bytes += source.bytes;
    refs.set(source, users + 1);
  }
  function release(source) {
    if (!source) return;
    const users = refs.get(source) - 1;
    if (!users) {
      bytes -= source.bytes;
      refs.delete(source);
    } else refs.set(source, users);
  }
  return {
    frames,
    get bytes() {
      return bytes;
    },
    append(sample) {
      frames.push(sample);
      bytes += sample.bytes;
      retain(sample.scene);
      retain(sample.doors);
      while (frames.length && (sample.at - frames[0].at > maximumDuration || bytes > limit)) {
        const oldest = frames.shift();
        release(oldest.scene);
        release(oldest.doors);
        bytes -= oldest.bytes;
      }
    },
    clear() {
      frames.length = 0;
      bytes = 0;
      refs.clear();
    },
  };
}

export function createDirector(root, assets, pack, restore) {
  const reel = createReel();
  let scene,
    doors,
    recording = false,
    latest = null,
    modal = null,
    loading = false,
    disposed = false,
    failure = '';
  const frames = reel.frames;
  return {
    scene(model, mesh) {
      if (scene?.model.map !== model.map) reel.clear();
      // Scenery buffers are immutable after the worker transfers them.
      scene = {
        model,
        mesh,
        bytes:
          mesh.data?.buffer.byteLength +
          (mesh.serials?.byteLength ?? 0) +
          (mesh.shade?.byteLength ?? 0) +
          (mesh.contact?.byteLength ?? 0) +
          (mesh.air?.instances?.byteLength ?? 0) +
          131072,
      };
      doors = null;
      latest = null;
    },
    doors(mesh) {
      latest = mesh;
    },
    get recording() {
      return recording;
    },
    get active() {
      return !!modal || loading;
    },
    get ready() {
      return frames.length > 1 && !loading;
    },
    get label() {
      const seconds = frames.length ? (frames.at(-1).at - frames[0].at) / 1000 : 0;
      return (
        failure ||
        (!frames.length && !recording
          ? 'Local only · up to 30 s · no chat or microphone'
          : (recording ? 'Recording · ' : 'Local take · ') +
            seconds.toFixed(1) +
            ' s · ' +
            (reel.bytes / 1048576).toFixed(1) +
            ' MiB')
      );
    },
    toggle() {
      if (!recording) {
        reel.clear();
        failure = '';
      }
      recording = !recording;
    },
    capture(view) {
      if (!recording || !scene || view.flight?.lift || (frames.length && view.time - frames.at(-1).at < 82))
        return;
      if (latest) {
        const data = latest.data.slice();
        doors = { data, bytes: data.byteLength };
        latest = null;
      }
      const {
        time,
        first,
        yaw,
        pitch,
        zoom,
        night,
        eye,
        dead,
        cutawayY,
        lanterns,
        climate,
        still,
        flashes,
        fx,
        fxFlash,
        living,
      } = view;
      const people = [view.playerFigure, ...view.travellers].filter(Boolean).map((person) => {
        const item = { ...person };
        delete item.name;
        return item;
      });
      const sites = living?.sites?.map((site) => ({ ...site, history: [], name: '' }));
      const visual = JSON.stringify({
        first,
        yaw,
        pitch,
        zoom,
        night,
        eye,
        dead,
        cutawayY,
        lanterns,
        climate,
        still,
        flashes,
        fxFlash,
        forges: view.forges,
        living: { sites },
        people,
        hidePlayer: view.hidePlayer,
        mounted: !!view.horse,
        step: view.step,
        motion: view.gestureMotion,
      });
      const data = fx?.data?.slice(0, 32000);
      const sample = {
        ...JSON.parse(visual),
        at: time,
        scene,
        doors,
        fx: fx ? { data, light: fx.light?.slice(), bursts: structuredClone(fx.bursts ?? []) } : null,
        bytes: visual.length * 4 + (data?.byteLength ?? 0) + 1024,
      };
      reel.append(sample);
      if (!frames.length) {
        recording = false;
        failure = 'This scene exceeds the local replay budget.';
      }
    },
    async open() {
      if (!this.ready || modal || disposed) return;
      recording = false;
      loading = true;
      try {
        const { openPlayback } = await import('./diorama-playback.js');
        if (!disposed)
          modal = openPlayback({
            frames,
            assets,
            pack,
            root,
            done() {
              modal = null;
              if (!disposed) {
                restore();
                root.focus({ preventScroll: true });
              }
            },
          });
      } catch (error) {
        failure = error.message;
        restore();
      } finally {
        loading = false;
      }
    },
    dispose() {
      disposed = true;
      modal?.close();
      modal = null;
      scene = doors = latest = null;
      reel.clear();
    },
  };
}
