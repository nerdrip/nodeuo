// AudioManager — plays UO sound effects + music. Mirrors ClassicUO's
// Game/Managers/AudioManager.cs at MVP scope.
//
// Sounds: streamed via HTTP Range from `sounds.bin` (entry index in
// `sounds.json`), decoded by Web Audio API into AudioBuffers, cached
// per id.
//
// Music: ServUO sends 0x6D PlayMusic with a track id. UO ships music as
// MP3s under `Music/`. Authored tracks crossfade when ready. Synthetic
// instrumental phrases fill regions without a recorded track.
//
// Volume gates flow through ProfileManager.

import { bus } from '../core/event-bus.js';
import { profile } from './profile-manager.js';
import { world } from '../world/world.js';
import { acousticMix, CUTOFF_HZ, groundMaterial, stepSound, shelterExposure, terrainUnder } from './world-acoustics.js';
import { regionalScene } from '../world/regional-scene.js';
import { RegionalAudio, regionalWeather } from './regional-audio.js';
import { EnvironmentScore, sceneMotif } from './environment-score.js';
import { surveyPlace, accentForPlace, gearMaterial, instrumentNote } from './acoustic-places.js';
import { MusicTransition } from './music-transition.js';
import { gameHour } from '../world/sky.js';

const BASE = '/assets';

export function resolveSfxSourceMap(requestedMap, playerMap) {
  return Number.isFinite(requestedMap) ? requestedMap : playerMap;
}

class AudioManager {
  constructor() {
    /** @type {AudioContext | null} */
    this.ctx = null;
    /** @type {Map<number, AudioBuffer>} sound id → decoded buffer */
    this._buffers = new Map();
    this._decoding = new Map();
    this._filters = [];
    this._scene = 0;
    /** @type {GainNode | null} master gain */
    this._master = null;
    /** @type {GainNode | null} sfx gain */
    this._sfx = null;
    /** @type {GainNode | null} music gain */
    this._music = null;
    /** @type {GainNode | null} UI feedback gain */
    this._ui = null;
    /** @type {{count:number,entries:Record<number,{offset:number,size:number,name:string}>} | null} */
    this._index = null;
    /** @type {{count:number,entries:Record<number,{file:string,loop:boolean,name:string}>} | null} */
    this._musicIndex = null;
    /** Currently-playing HTMLAudioElement for streaming music. */
    this._musicEl = null;
    this._transition = new MusicTransition(()=>(profile.get('audio.master') ?? .6)*(profile.get('audio.music') ?? .4));
    /** Track id of the currently-playing music (or 0xFFFF if stopped). */
    this._musicId = 0xFFFF;
    /** Per-SFX last-played timestamp for the dedup gate (CUO Sound.cs:121). */
    this._lastPlayedAt = new Map();
    /** lazy-init flag — browsers require user gesture before AudioContext is allowed */
    this._initialized = false;

    bus.on('atmosphere:music', ({ musicId }) => {
      this._silence = musicId === 0xffff;
      this._onMusicRequest(musicId);
    });
    // Audit #38 P2 #5 — refresh music on facet change. CUO
    // `World.cs MapIndex` setter triggers `Audio.PlayMusic` for the
    // new facet's default track. Was: facet:changed fired from game-
    // scene after `setFacet` but no subscriber — Felucca music kept
    // playing on Trammel after a moongate.
    bus.on('facet:changed', ({ mapId }) => {
      // CUO `Data/Maps.cs` default-music table. Trammel + Felucca
      // share "approach" track 2; Ilshenar / Malas / Tokuno / TerMur
      // have distinct themes.
      const FACET_MUSIC = [
        /* 0 Felucca   */ 8,    // Britain1 default
        /* 1 Trammel   */ 8,
        /* 2 Ilshenar  */ 26,
        /* 3 Malas     */ 14,
        /* 4 Tokuno    */ 44,
        /* 5 TerMur    */ 58,
      ];
      const track = FACET_MUSIC[mapId | 0];
      if (Number.isFinite(track)) this._onMusicRequest(track);
    });
    bus.on('profile:changed', ({ path }) => {
      if (path.startsWith('audio.')) this._refreshGains();
    });

    // Positional SFX hook — content scripts emit `audio:sfx-at` with
    // `{ id, x, y, map }`; we attenuate by distance from the player so
    // a faraway forge clang is quieter than one next to you.
    bus.on('audio:sfx-at', ({ id, x, y, z, map, volume }) => this.playAt(id, x, y, map, volume, z));
    bus.on('audio:ui', ({ id, volume = 1 } = {}) => this.playUi(id, volume));
    // Footstep SFX — mobile-renderer fires this on every step.
    bus.on('mob:footstep', ({ terrain, x, y, z, map }) => this.playFootstep({x,y,z,map}, 0, false, groundMaterial({name:terrain})));
    bus.on('combat:target', ({serial})=>{ this._target=serial; });
    bus.on('ui:guild-overlay:open', ()=>{ this._guildUntil=performance.now()+7000; });
    // Ambient loops — region-tracker emits when a player crosses into a
    // region with `ambientSound`. The hook fades between loops on switch.
    bus.on('atmosphere:ambient', ({ name }) => this._onAmbient(name));
    // Combat music swap — when the local player enters combat, fade to
    // a "combat" music slot; on combat end fade back to the region music.
    bus.on('combat:state', ({ inCombat }) => this._onCombatState(inCombat));
    // ClassicUO `GameActions.RequestWarMode` plays a random combat track
    // (38/39/40) on war-enter and stops it on war-exit, client-side.
    // We piggy-back on the same `_onCombatState` path so the war toggle
    // gets audible feedback parity even when no actual hits have flown
    // yet, which keeps peace/war transitions audible.
    bus.on('player:warmode', ({ warMode }) => this._onCombatState(!!warMode));
    // Client audit #3 #9 — stop music + ambient on disconnect. Without
    // this the britain theme kept playing through LoginScene after a
    // server kick and the stale audio refs leaked into the next session.
    bus.on('net:close', () => {
      this.endEnvironment();
      this._beforeScore = this._preCombatMusicId = this._combatTrackId = null;
      try { this._stopMusic?.(true); } catch { /* ignore */ }
      try { this._onAmbient?.(null); } catch { /* ignore */ }
    });
    // Window-level "first user gesture" resume — Chrome/Safari refuse
    // to start an AudioContext until the user has interacted with the
    // page. We hook the very first pointerdown/keydown to kick the
    // context out of 'suspended', then unsubscribe so we don't pay
    // the per-event cost forever.
    if (typeof window !== 'undefined') {
      const kick = () => {
        this._ensureInitialized();
        if (this.ctx?.state === 'suspended') this.ctx.resume().catch(()=>{});
        window.removeEventListener('pointerdown', kick);
        window.removeEventListener('keydown', kick);
      };
      window.addEventListener('pointerdown', kick, { once: false, passive: true });
      window.addEventListener('keydown', kick, { once: false, passive: true });
      // Mute / unmute when the tab loses focus. Without this the
      // music + footsteps + region ambience kept blasting in the
      // background while the user was on a different tab. Suspend
      // the AudioContext outright (cheaper than a gain ramp) and
      // pause any active <audio> music element.
      document.addEventListener('visibilitychange', () => {
        if (!this.ctx) return;
        try {
          const muteOnBlur = profile.get('audio.muteOnBlur') !== false
            && profile.get('audio.reproduceSoundsInBackground') !== true;
          if (document.hidden && muteOnBlur) {
            this.ctx.suspend?.();
            this._musicEl?.pause?.();
            this._transition.previous?.pause();
            // Client audit #4 E1 — also pause the region ambient loop
            // so cave / cathedral hum doesn't keep playing while the
            // tab is hidden.
            this._ambientEl?.pause?.();
          } else if (!document.hidden) {
            this.ctx.resume?.();
            if (this._musicEl && !this._musicEl.ended) {
              this._musicEl.play?.().catch(() => { /* gesture lost */ });
            }
            if (this._ambientEl && !this._ambientEl.ended) {
              this._ambientEl.play?.().catch(() => { /* gesture lost */ });
            }
          }
        } catch { /* advisory */ }
      });
    }
  }

  /** Lazy AudioContext + manifest fetch. Calls on first user gesture. */
  _ensureInitialized() {
    return this._initializing ??= this._bootContext();
  }

  async _bootContext() {
    this._initialized = true;
    try {
      this.ctx = new (window.AudioContext || window.webkitAudioContext)();
      this._master = this.ctx.createGain();
      this._sfx    = this.ctx.createGain();
      this._music  = this.ctx.createGain();
      this._ui     = this.ctx.createGain();
      // Procedural reverb send — the SFX bus splits into a dry path
      // (full volume) and a wet path that runs through a ConvolverNode
      // whose impulse response is synthesised at runtime (no IR mp3
      // files needed). Wet level defaults to 0; `setReverbForRegion`
      // dials it up when the player walks into a cave / cathedral.
      try {
        this._convolver = this.ctx.createConvolver();
        this._convolver.buffer = _buildSyntheticIR(this.ctx, /* duration */ 1.5, /* decay */ 2.5);
        this._wet = this.ctx.createGain();
        this._wet.gain.value = 0;
        this._sfx.connect(this._wet);
        this._wet.connect(this._convolver);
        this._convolver.connect(this._master);
      } catch { /* convolver unsupported (older Safari) — dry only */ }
      this._sfx.connect(this._master);
      this._music.connect(this._master);
      this._ui.connect(this._master);
      this._master.connect(this.ctx.destination);
      this._refreshGains();
    } catch (e) {
      console.warn('[audio] AudioContext init failed', e);
      return;
    }
    try {
      this._index = await fetch(`${BASE}/sounds.json`).then((r) => r.json());
    } catch {
      console.warn('[audio] sounds.json missing — sound playback disabled');
    }
    try {
      this._musicIndex = await fetch(`${BASE}/music.json`).then((r) => r.json());
    } catch {
      // Fallback: shipped placeholder manifest. Lets the engine
      // resolve track names for log + UI even when the extracted
      // music.json from the canonical extractor isn't present.
      try {
        const placeholder = await fetch('/sound/manifest.json').then((r) => r.json());
        if (placeholder?.music) {
          // Convert manifest.json shape (id keys → {name,file}) to
          // the music.json shape we expect (entries[id] = {file}).
          const entries = {};
          for (const [id, e] of Object.entries(placeholder.music)) {
            entries[id] = { file: e.file, name: e.name };
          }
          this._musicIndex = { entries };
        } else {
          console.warn('[audio] music.json + manifest.json both missing — music playback disabled');
        }
      } catch {
        console.warn('[audio] music.json missing — music playback disabled');
      }
    }
  }

  _refreshGains() {
    if (!this._master) return;
    this._master.gain.value = profile.get('audio.master') ?? 0.6;
    this._sfx   .gain.value = profile.get('audio.sfx')    ?? 0.7;
    this._music .gain.value = profile.get('audio.music')  ?? 0.4;
    if (this._ui) this._ui.gain.value = profile.get('audio.ui') ?? 0.65;
    this._transition.refresh();
    // Client audit #6 #7 — also live-update the ambient loop volume.
    // Was static after spawn, so the slider only took effect on next
    // region cross.
    if (this._ambientEl) {
      this._ambientEl.volume = (profile.get('audio.master')  ?? 0.6)
                             * (profile.get('audio.ambient') ?? 0.3);
    }
  }

  /** Range-fetch + decode a sound by id, caching the AudioBuffer.
   *  Returns the buffer or `null` (missing meta / fetch error / decode
   *  unrecoverable). Failures are pinned with a `null` sentinel so we
   *  don't re-fetch + re-decode on every retry.
   *
   *  UO ships sounds as raw 16-bit PCM mono @ 22 050 Hz, NOT a standard
   *  RIFF/WAVE container — `decodeAudioData` rejects them. We build the
   *  AudioBuffer ourselves from the int16 samples. */
  _loadBuffer(id) {
    if (this._buffers.has(id)) return Promise.resolve(this._buffers.get(id));
    if (!this._decoding.has(id)) {
      const request = this._readBuffer(id).catch(() => null).finally(() => this._decoding.delete(id));
      this._decoding.set(id, request);
    }
    return this._decoding.get(id);
  }

  async _readBuffer(id) {
    let buffer = this._buffers.get(id);
    if (buffer === null) return null;
    if (buffer) return buffer;
    const meta = this._index?.entries?.[id];
    if (!meta) return null;
    const res = await fetch(`${BASE}/sounds.bin`, {
      headers: { Range: `bytes=${meta.offset}-${meta.offset + meta.size - 1}` },
    });
    // Client audit #4 E2 — transient HTTP error (503, brief offline)
    // used to fall through to the cache-poison `set(id, null)` below
    // because the wrapping `try` includes decode only — so the network
    // blip was silent-forever for that SFX. Don't cache on fetch fail.
    if (!res.ok && res.status !== 206) return null;
    // A server ignoring Range might otherwise return the whole sound bank
    // and feed hundreds of megabytes to the PCM decoder for a single step.
    if (res.status === 200 && Number(res.headers?.get?.('Content-Length')) !== meta.size) {
      await res.body?.cancel?.();
      return null;
    }
    const ab = await res.arrayBuffer();
    if (ab.byteLength !== meta.size) return null;
    try {
      buffer = await this._decodeUoSound(ab);
    } catch (e) {
      console.warn(`[audio] decode failed for sound ${id} — silencing further attempts`, e?.message);
      this._buffers.set(id, null);
      return null;
    }
    this._buffers.set(id, buffer);
    return buffer;
  }

  /** Build an AudioBuffer from a UO sound payload. Try the browser's
   *  decoder first (covers the rare RIFF entries), fall back to raw
   *  16-bit PCM mono @ 22 050 Hz which is the standard MUL format. */
  async _decodeUoSound(ab) {
    // Probe for RIFF magic — only spend a `decodeAudioData` round-trip
    // when the payload actually claims to be a container.
    const head = new Uint8Array(ab, 0, Math.min(4, ab.byteLength));
    if (head.length === 4 && head[0] === 0x52 && head[1] === 0x49 && head[2] === 0x46 && head[3] === 0x46) {
      // RIFF header present — let the browser decode it.
      try { return await this.ctx.decodeAudioData(ab.slice(0)); }
      catch { /* fall through */ }
    }
    // Raw PCM: int16 LE, mono, 22050 Hz.
    const SAMPLE_RATE = 22050;
    const samples = ab.byteLength >>> 1;
    if (samples === 0) throw new Error('empty');
    const pcm = new Int16Array(ab, 0, samples);
    const buf = this.ctx.createBuffer(1, samples, SAMPLE_RATE);
    // Bug-hunt #6 client B#19: was a hot per-sample JS loop on the main
    // thread; replace with Float32Array.from + native copyToChannel so
    // the conversion happens in V8/C++. Same numeric result.
    const f32 = new Float32Array(samples);
    for (let i = 0; i < samples; i++) f32[i] = pcm[i] / 32768;
    buf.copyToChannel(f32, 0);
    return buf;
  }

  /** Play a SFX by id. Resolves once the buffer is decoded + scheduled.
   *  No-op if id isn't in the manifest. */
  async play(id, volume = 1) {
    await this._ensureInitialized();
    if (!this.ctx || !this._index) return;
    // Browsers create the AudioContext in 'suspended' state and a
    // user gesture is required to resume it. Spell casts fire from
    // server packets, not user input — the ctx may still be
    // suspended at this point. Try to resume; if the gesture
    // requirement isn't met yet, the resume() promise rejects and
    // the buffer.start() call below silently swallows.
    if (this.ctx.state === 'suspended') {
      try { await this.ctx.resume(); } catch { /* gesture required */ }
    }
    const buffer = await this._loadBuffer(id);
    if (!buffer) return;
    const src = this.ctx.createBufferSource();
    src.buffer = buffer;
    const scalar = Math.max(0, Math.min(1, Number(volume) || 0));
    if (scalar < 0.999) {
      const gain = this.ctx.createGain();
      gain.gain.value = scalar;
      src.connect(gain);
      gain.connect(this._sfx);
    } else {
      src.connect(this._sfx);
    }
    src.start();
  }

  /** Play interface feedback on its own gain bus. This deliberately uses
   * the canonical UO sound table, so third-party shards need no extension. */
  async playUi(id, volume = 1) {
    await this._ensureInitialized();
    if (!this.ctx || !this._index || !this._ui) return;
    const buffer = await this._loadBuffer(id);
    if (!buffer) return;
    const src = this.ctx.createBufferSource();
    const gain = this.ctx.createGain();
    src.buffer = buffer;
    gain.gain.value = Math.max(0, Math.min(1, Number(volume) || 0));
    src.connect(gain);
    gain.connect(this._ui);
    src.start();
  }

  // Only these local assets can be selected. Use the same gain, mute and
  // tab suspension as ordinary UI sounds. Missing audio is non-fatal.
  async playVentureCue(cue) {
    if (!['bell', 'spark', 'winch'].includes(cue) || !this._ui || this.ctx?.state !== 'running') return;
    const now = performance.now();
    if (now - (this._ventureAt ?? -Infinity) < 420) return;
    this._ventureAt = now;
    const key = 'venture:' + cue;
    let buffer = this._buffers.get(key);
    try {
      if (!buffer) {
        const response = await fetch('/custom/ventures/' + cue + '.mp3');
        if (!response.ok) return;
        buffer = await this.ctx.decodeAudioData(await response.arrayBuffer());
        this._buffers.set(key, buffer);
      }
      if (this._ventureAt !== now || performance.now() - now > 1500 || this.ctx.state !== 'running') return;
      const source = this.ctx.createBufferSource();
      const gain = this.ctx.createGain();
      gain.gain.value = cue === 'bell' ? 0.9 : 0.5;
      source.buffer = buffer;
      source.connect(gain);
      gain.connect(this._ui);
      source.start();
    } catch { /* Optional, including browsers without MP3 decoding. */ }
  }

  /** One source path for remote sounds and movement feedback. Caller-
   *  supplied volume and the user slider multiply spatial attenuation. */
  async playAt(id, x, y, map, volume=1, z, localStep=false) {
    if (!Number.isFinite(x) || !Number.isFinite(y) || !(volume>0)) return;
    const player=world.player;
    const scope=this._scene;
    if (player && Math.max(Math.abs(x-player.x),Math.abs(y-player.y))>18) return;
    if (player && resolveSfxSourceMap(map, player.map??world.mapId)!==(player.map??world.mapId)) return;
    await this._ensureInitialized();
    if (!this.ctx || !this._index) return;
    const buffer=await this._loadBuffer(id);
    if (!buffer || scope!==this._scene || player!==world.player || this.ctx.state==='suspended') return;
    const source={x,y,z};
    const mix=player ? this.spatialMix(source) : {gain:1,pan:0,barrier:0};
    if(mix.gain<=0) return;
    // Check after await so a burst of simultaneous first loads plays once.
    const now=performance.now();
    const dedupKey=localStep ? -(id+1) : id;
    const note=instrumentNote(id);
    if(note && mix.gain>.025) this._bardUntil=now+2350;
    const last=this._lastPlayedAt.get(dedupKey);
    const dedupMs=note ? 30 : localStep ? 60 : (this._sfxMeta?.get?.(id)?.delayMs
      ?? Math.max(60, Math.floor((buffer.duration??.06)*500)));
    if (last!=null && now-last<dedupMs) return;
    this._lastPlayedAt.set(dedupKey,now);
    const src=this.ctx.createBufferSource(), gain=this.ctx.createGain();
    src.buffer=buffer;
    gain.gain.value=mix.gain * Math.min(1,volume);
    const camera=player && !localStep && this.cameraListener && profile.get('audio.enableSfx3d')!==false
      && (x!==player.x || y!==player.y) ? this.cameraListener : null;
    if((mix.pan || camera) && this.ctx.createStereoPanner){
      const pan=this.ctx.createStereoPanner();
      pan.pan.value=mix.pan;
      camera?.track({node:src, listener:player, source, mix, pan:pan.pan, gain:gain.gain, volume:Math.min(1,volume)});
      src.connect(pan);
      pan.connect(gain);
    }else src.connect(gain);
    if(mix.barrier && this.ctx.createBiquadFilter){
      if(!this._filters[mix.barrier]){
        const filter=this.ctx.createBiquadFilter();
        filter.type='lowpass';
        filter.frequency.value=CUTOFF_HZ[mix.barrier];
        filter.connect(this._sfx);
        this._filters[mix.barrier]=filter;
      }
      gain.connect(this._filters[mix.barrier]);
    }else gain.connect(this._sfx);
    src.start();
  }

  spatialMix(source){
    if (!world.player || profile.get('audio.enableSfx3d')===false)
      return {gain:1,pan:0,barrier:0};
    return acousticMix(world.player,source,profile.get('audio.environment')===false ? null : this._tiles,this._data);
  }

  playFootstep(mob, leg, running, material){
    const volume=profile.get('audio.footsteps')??.7;
    if(!this.ctx || !volume || !profile.get('audio.footstepSfx') || mob.isFlying || mob.isDead || mob.hidden) return;
    const local=mob===world.player;
    const detailed=profile.get('audio.environment')!==false;
    const kind=mob.isMounted ? 'mount' : detailed ? (material ?? terrainUnder(mob,this._data,this._tiles)) : 'generic';
    if(mob.isMounted && !running && !detailed) return;
    const sound=stepSound(kind,leg);
    if(sound==null) return;
    this.playAt(sound,mob.x,mob.y,mob.map,volume*(kind==='wet'?.42:.85),mob.z,local);
    if(local && detailed && running && !(leg&1)){
      const gear=gearMaterial(mob,this._data);
      if (gear==='metal') this._score?.metalStep(volume);
      if (gear==='leather') this.play(995,volume*.18).catch(()=>{});
    }
  }

  endEnvironment(){
    this._scene++;
    this._regional?.stop();
    this._score?.destroy();
    this._score=this._tiles=this._data=null;
    this._target=this._nextAccent=this._guildUntil=this._nextSceneTick=0;
    this._bardUntil=this._nextSurvey=this._accentTurn=0;
    this._place=this._room=null;
    this._transition.duck(false);
    this._setReverb(null);
    this._inCombat=this._silence=false;
    this._lastPlayedAt.clear();
  }

  updateEnvironment(data,tiles,now){
    if(now<(this._nextSceneTick??0)) return;
    this._nextSceneTick=now+250;
    this._data=data;
    this._tiles=tiles;
    if (!world.player || !this.ctx || this.ctx.state!=='running' || !this._master || this._scoreDisabled) return;
    try {
      const me=world.player;
      const enabled=profile.get('audio.environment')!==false;
      if(now>=(this._nextSurvey??0) || this._lastSurveyMap!==world.mapId ||
          this._lastShelter!==world.playerIndoors || this._lastRegion!==world.lastRegionKind){
        this._nextSurvey=now+850;
        this._lastShelter=world.playerIndoors;
        this._lastSurveyMap=world.mapId;
        this._lastRegion=world.lastRegionKind;
        this._place=surveyPlace(me,data,tiles,world.playerIndoors,world.lastRegionKind);
      }
      const region=this._place;
      const room=enabled?(REVERB_PRESETS[region]??null):null;
      if(room!==this._room){this._room=room;this._setReverb(room);}
      const bard=now<this._bardUntil;
      this._transition.duck(bard);
      const ambient=enabled ? (profile.get('audio.ambient')??.3) : 0;
      const score=profile.get('audio.adaptiveScore')!==false && !this._silence
        && !me.isDead && !world.playerGhost && typeof this._musicId!=='string' && (profile.get('audio.music')??.4)>0;
      if(!ambient && !score && !this._score && !this._regional?.voices.size) return;
      const exposure=shelterExposure(me,tiles,data,world.playerIndoors,region);
      const {front,emitters}=regionalScene(world);
      const weather=regionalWeather(world.localWeather,front);
      if(emitters.length || this._regional?.voices.size){
        this._regional ??= new RegionalAudio(this);
        this._regional.update(world,emitters,now,{ambient,exposure,front,bard,combat:this._inCombat});
      }
      const hour=gameHour(world.skyClock,Date.now());
      const night=hour==null ? world.lightLevel>=12 : hour<6 || hour>=20;
      const terrain=terrainUnder(me,data,tiles);
      const coastal=terrain==='wet' || tiles?.visuals?.get(((me.y>>3)<<16)|(me.x>>3))?._water?.length>2;
      const combat=this._inCombat;
      const motif=sceneMotif({combat,region,night,coastal,
        tempest:front?.kind==='storm' && front.intensity*exposure>.46,target:world.mobiles.get(this._target),guild:now<this._guildUntil});
      this._score ??= new EnvironmentScore(this.ctx,this._master,this._music,this._sfx);
      this._score.tick({weather,exposure,ambient,motif,score,recorded:!!this._musicEl,
        combat,bard,allowCombat:profile.get('audio.combatMusic')!==false});
      if(!ambient || now<(this._nextAccent??0) || combat || bard || (weather?.particles && exposure>.5)) return;
      this._nextAccent=now+7000+Math.random()*16000;
      this._accentTurn=(this._accentTurn??0)+1;
      let id=accentForPlace(region,night,this._accentTurn);
      if(id==null && exposure>.7){
        if(coastal) id=0x12;
        else if(terrain==='grass') id=night ? 8 : 0x17+(Math.random()*8|0);
        else if(terrain==='stone' && !night) id=0x505;
        else id=0x14;
      }
      if(id!=null) this.play(id,ambient*(region==='tavern'||region==='town'?.28:.58)).catch(()=>{});
    } catch (error) {
      // An older WebAudio implementation must not block client updates.
      this._regional?.stop();
      this._scoreDisabled=true;
      this._score?.destroy();
      this._score=null;
      console.debug('[audio] Environmental layer unavailable',error);
    }
  }

  /** Ambient loop swap — fades between named ambient tracks. Audit #46
   *  P2 — region → music-id table (CUO `RegionMusic.cs`). When the
   *  region maps to a music id we route via `_onMusicRequest` so the
   *  existing crossfade pipeline handles the swap (and a missing track
   *  doesn't 404 silently). Free-form region names still fall back to
   *  `/ambient/<name>.mp3` for shard-specific overrides. */
  _onAmbient(name) {
    if (!name) {
      if (this._ambientEl) { try { this._ambientEl.pause(); } catch {} this._ambientEl = null; }
      this._ambientName = null;
      return;
    }
    if (name === this._ambientName) return;
    if (this._ambientEl) { try { this._ambientEl.pause(); } catch {} }
    // Music is authoritative from server 0x6D. Do not replace an authored
    // dungeon/town track merely because the local terrain heuristic says
    // "cave". A user override remains available for custom shards.
    const overrides = (() => { try { return JSON.parse(localStorage.getItem('uo.regionMusic') ?? '{}'); } catch { return {}; } })();
    const mid = overrides[name];
    if (mid != null) {
      this._ambientName = name;
      this._onMusicRequest(mid);
      return;
    }
    // The local environment score handles built-in regions. Custom
    // region names may still refer to independent ambience recordings.
    if (Object.hasOwn(REVERB_PRESETS,name)) {
      this._ambientEl=null;
      this._ambientName=name;
      return;
    }
    // Fall back to direct mp3 file lookup for shard-defined ambients.
    const url = `${BASE}/ambient/${encodeURIComponent(name)}.mp3`;
    const el = new Audio(url);
    el.loop = true;
    el.volume = (profile.get('audio.master') ?? 0.6) * (profile.get('audio.ambient') ?? 0.3);
    el.play().catch(() => { /* gesture-blocked or 404 */ });
    this._ambientEl = el;
    this._ambientName = name;
  }

  /** Combat music swap — fade to combat track when entering combat. */
  _onCombatState(inCombat) {
    this._inCombat = !!inCombat;
    if (!profile.get('audio.combatMusic')) return;
    // Combat track ids defined in MUSIC_NAME_TO_ID on the server side
    // (combat=38, combat2=39, combat3=40). ClassicUO `GameActions.cs`
    // picks at random per toggle: `(RandomHelper.GetValue(0,3) % 3) + 38`.
    // Pin once per active combat window so it doesn't strobe between
    // tracks across repeated combat:state pulses; reset on exit.
    if (inCombat) {
      if (this._preCombatMusicId == null) this._preCombatMusicId = typeof this._musicId === 'string'
        ? this._beforeScore ?? 0xFFFF : this._musicId;
      if (this._combatTrackId == null) {
        this._combatTrackId = 38 + (Math.random() * 3) | 0;
      }
      this._onMusicRequest(this._combatTrackId);
    } else if (this._preCombatMusicId != null) {
      this._combatTrackId = null;
      // Audit #40 client P2 #13 — if combat started before any region
      // music was assigned, `_preCombatMusicId` was 0xFFFF (the stop
      // sentinel). Re-issuing it on combat-end killed all music until
      // the next region cross. Skip the restore in that case and let
      // ambient / region logic recompute the right track.
      if (this._preCombatMusicId !== 0xFFFF) {
        this._onMusicRequest(this._preCombatMusicId);
      } else this._stopMusic();
      this._preCombatMusicId = null;
    }
  }

  _onMusicRequest(musicId) {
    const generation = this._musicGeneration = (this._musicGeneration ?? 0) + 1;
    // ServUO uses 0xFFFF to mean "stop music".
    if (musicId === 0xFFFF) {
      this._stopMusic();
      return;
    }
    if (this._musicId === musicId) return;
    this._ensureInitialized().then(() => {
      if (this._musicGeneration === generation) this._playMusic(musicId);
    });
  }

  playScore(id) {
    if (id !== 'vesper-nocturne' && id !== 'vesper-daybreak') return;
    if (this._musicId === id) return;
    if (Number.isInteger(this._musicId)) this._beforeScore = this._musicId;
    this._playMusic(id, { file: id + '.mp3', loop: false });
    const track = this._musicEl;
    const generation = this._musicGeneration;
    const restore = () => {
      if (generation !== this._musicGeneration) return;
      this.stopScore(true);
    };
    track?.addEventListener('ended', restore, { once: true });
    track?.addEventListener('error', restore, { once: true });
  }

  stopScore(ended = false) {
    if (!ended && typeof this._musicId !== 'string') return;
    const resume = this._beforeScore;
    this._beforeScore = null;
    this._stopMusic();
    if (Number.isInteger(resume) && resume !== 0xffff) this._onMusicRequest(resume);
  }

  _stopMusic(force=false) {
    this._musicGeneration = (this._musicGeneration ?? 0) + 1;
    this._transition.stop(force);
    this._musicEl=null;
    this._musicId=0xffff;
  }

  _playMusic(musicId, score = null) {
    const meta = score ?? this._musicIndex?.entries?.[musicId];
    if (!meta) {
      if (this._musicEl) this._stopMusic();
      return;
    }
    this._musicGeneration = (this._musicGeneration ?? 0) + 1;
    const el = new Audio(`${score ? '/custom' : BASE}/music/${encodeURIComponent(meta.file)}`);
    // Audit #31 P2 #7 — CUO `AudioManager.PlayMusic(id, loop)` honors the
    // `loop` column from `Music/Digital/Config.txt`. Was hardcoded `true`
    // → one-shot stings (death id=4, victory fanfare, intro) replayed
    // forever instead of stopping at end-of-clip. The extractor already
    // populates `meta.loop`; we just need to read it.
    el.loop = meta.loop !== false;
    const finished=()=>{
      if(this._musicEl!==el) return;
      this._transition.stop();
      this._musicEl=null;
      this._musicId=0xffff;
    };
    if (!el.loop) el.addEventListener('ended',finished,{once:true});
    el.addEventListener('error',finished,{once:true});
    this._musicEl=el;
    this._musicId=musicId;
    this._transition.begin(el);
    el.preload='auto';
    el.play().catch(e=>{
      if(e.name!=='NotAllowedError') finished();
      console.debug(`[audio] music ${meta.file} deferred: ${e.message}`);
    });
  }
}

/** Region → (wet level 0..1, decay multiplier) reverb presets.
 *  audio-manager subscribes to `region:enter` events and looks the
 *  region name up here. Anything not listed gets dry sound. */
const REVERB_PRESETS = {
  crypt:       { wet: 0.51, decay: 2.0 },
  hall:        { wet: 0.36, decay: 3.2 },
  tavern:      { wet: 0.19, decay: 4.7 },
  guild:       { wet: 0.28, decay: 3.3 },
  library:     { wet: 0.21, decay: 4.0 },
  cave:        { wet: 0.45, decay: 3.5 },
  dungeon:     { wet: 0.42, decay: 4.0 },
  cathedral:   { wet: 0.55, decay: 5.0 },
  shrine:      { wet: 0.30, decay: 2.5 },
  underwater:  { wet: 0.60, decay: 3.0 },
};

/** Build a synthetic exponential-decay impulse response. Takes the
 *  shape of a brief noise burst that fades to silence over `duration`
 *  seconds — generic "small reverb" that's good enough for any
 *  enclosed space. ServUO doesn't ship per-region IR data so we
 *  generate at runtime; ConvolverNode treats this exactly the same
 *  as a recorded impulse. */
function _buildSyntheticIR(ctx, duration = 1.5, decay = 2.5) {
  const sampleRate = ctx.sampleRate;
  const length = Math.floor(sampleRate * duration);
  const ir = ctx.createBuffer(2, length, sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const data = ir.getChannelData(ch);
    for (let i = 0; i < length; i++) {
      // Random noise × exponential envelope.
      data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / length, decay);
    }
  }
  return ir;
}

export const audio = new AudioManager();



// Inject the setter on the singleton — keeps the prototype clean while
// still giving the bus listener access without re-exporting internals.
AudioManager.prototype._setReverb = function _setReverb(preset) {
  if (!this._wet) return;
  if (!preset) {
    try { this._wet.gain.setTargetAtTime(0, this.ctx.currentTime, 0.4); } catch { /* ignore */ }
    return;
  }
  try {
    // 400 ms cross-fade so wet level changes don't pop.
    this._wet.gain.setTargetAtTime(preset.wet, this.ctx.currentTime, 0.4);
    // Rebuild IR if decay differs materially from current setting.
    if (Math.abs((this._irDecay ?? 2.5) - preset.decay) > 0.5) {
      this._convolver.buffer = _buildSyntheticIR(this.ctx, 1.5, preset.decay);
      this._irDecay = preset.decay;
    }
  } catch { /* advisory */ }
};
