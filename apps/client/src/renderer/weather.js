// Weather — particle overlay for rain / snow / storm. Mirrors ClassicUO
// `Game/Weather.cs`. Server tells us via 0x65 SetWeather:
//
//   kind: 0=rain, 1=fierce-storm, 2=snow, 3=storm-approach, 4=storm-brewing,
//         0xFE/0xFF = stop
//   particles: 0..70 (count cap)
//   temperature: -127..+127 (used as ambient hue tint; we approximate)
//
// Implementation choices for browser:
//   - Single Pixi Graphics primitive cleared+drawn per frame (cheap).
//   - Particle objects are pooled and recycled; steady-state frames allocate no objects.
//   - Mounted on the *UI* (un-transformed) layer so the storm doesn't tilt
//     when the player zooms or pans — looks much better than world-anchored
//     particles in iso projection.
//   - Wind angle oscillates with a sine wave (CUO `windOscill`).

import { Graphics } from 'pixi.js';
import { bus } from '../core/event-bus.js';
import { camera } from './camera.js';
import { world } from '../world/world.js';
import { profile } from '../managers/profile-manager.js';
import { clientPerformanceGovernor } from '../shared/runtime-governor.js';
import { RainField } from './rain-field.js';
import { regionalScene } from '../world/regional-scene.js';
import { atmosphere, flashAllowed } from './atmosphere-settings.js';

// Audit #32 P1 #4 — CUO `Game/Weather.cs:13-22` canonical enum:
//   WT_RAIN=0, WT_STORM_APPROACH=1, WT_SNOW=2, WT_STORM_BREWING=3
// Earlier we defined 5 values with KIND_FIERCE=1 + KIND_APPROACH=3 +
// KIND_BREWING=4. Result: server code 3 (STORM_BREWING) mapped to our
// rain-storm renderer; snow-storm shards never appeared. Re-key
// canonically. The old KIND_FIERCE alias is kept (=1) for any local
// caller that imports it, but server-emitted values now route right.
const KIND_APPROACH = 1;
const KIND_FIERCE   = 1;   // alias — same visual treatment
const KIND_SNOW     = 2;
const KIND_BREWING  = 3;
const KIND_OFF      = 0xFE;

export function weatherTemperatureTint(temperature = 0) {
  const temp = Math.max(-127, Math.min(127, temperature | 0));
  if (temp === 0) return null;
  const amount = Math.min(1, Math.abs(temp) / 127);
  return {
    color: temp > 0 ? 0xffb060 : 0x80b8ff,
    alpha: 0.025 + amount * 0.075,
  };
}

export function weatherParticleBudget(kind, intensity, width, height, density = 1) {
  const k = kind & 0xff;
  const drawsParticles = k === 0 || k === KIND_APPROACH || k === KIND_SNOW;
  if (!drawsParticles) return 0;
  const amount = Math.max(0, Math.min(70, intensity | 0));
  const areaScale = Math.max(0.35, (Math.max(1, width) * Math.max(1, height)) / (640 * 480));
  const scalar = Math.max(0, Math.min(2, Number(density) || 0));
  // Keep a hard upper bound even at 4K / 2x density.  Beyond this point the
  // extra particles are visually indistinguishable but make the single
  // Graphics batch disproportionately expensive on integrated GPUs.
  return Math.max(0, Math.min(160, Math.round(amount * areaScale * scalar)));
}

export function isWeatherSheltered(playerIndoors, regionKind) {
  return !!playerIndoors || regionKind === 'cave'
    || regionKind === 'dungeon' || regionKind === 'underwater';
}

// 0x65 has no separate blizzard opcode. Only heavy snow produces squalls.
// Wind sweeps across the visible rect, while ordinary snow keeps drifting.
export function blizzardStrength(kind,intensity,time,tierWind) {
  if(kind!==KIND_SNOW || !tierWind || intensity<=34) return 0;
  const sweep=.76+.16*Math.sin(time*.00115)+.08*Math.sin(time*.0027);
  return sweep*Math.min(1,(intensity-34)/27)*tierWind;
}

export function stormStrike(distance) {
  const metres=Math.min(900,Math.max(90,distance));
  return {delay:Math.round(1000*metres/343),alpha:.48-.00032*metres,volume:.97-.0008*metres};
}

class Particle {
  constructor() { this.alive = false; this.x = 0; this.y = 0; this.vx = 0; this.vy = 0; this.life = 0; }
}

export class Weather {
  /** @param {import('pixi.js').Container} parent */
  constructor(parent, tiles, isObscured) {
    this._isObscured = isObscured;
    this.field=new RainField(tiles);
    this._reduce=globalThis.matchMedia?.('(prefers-reduced-motion: reduce)');
    this._baseline={};
    this.parent = parent;
    this._gfx = new Graphics();
    this._gfx.eventMode = 'none';
    parent.addChild(this._gfx);
    this._particles = [];
    this._max = 0;
    this._intensity = 0;
    this._kind = KIND_OFF;
    this._wind = 0;
    this._windPhase = 0;
    this._temp = 0;
    this._lastTick = performance.now();
    this._thunderTimers = new Set();
    this._flashDuration = 220;
    this._flashColor = 0xffffff;
    this._flashAlpha = 0.55;
    this._idlePainted = true;
    this._exposure = 1;
    this._unsubs = [
      bus.on('atmosphere:weather', (info) => this.set(info)),
      bus.on('frame:tick', (t) => this._tick(t)),
      bus.on('weather:flash', ({ durationMs = 220, color = 0xffffff, alpha = 0.55 } = {}) => {
        if (!flashAllowed()) return;
        this._flashDuration = Math.max(1, durationMs);
        this._flashColor = color >>> 0;
        this._flashAlpha = Math.max(0, Math.min(1, alpha));
        this._idlePainted = false;
        this._flashUntil = performance.now() + durationMs;
      }),
    ];
  }

  get precipitation() { return this._intensity ? this._kind : KIND_OFF; }

  // Both cameras observe the same strike and thunder timer. Project the
  // screen-space gust back onto the isometric horizontal axis. Preserve
  // the component travelling towards the camera from the regional front.
  lightningAt(now) {
    if (!(this._flashUntil > now) || !flashAllowed() || this._off) return 0;
    return this._flashAlpha * Math.min(1, (this._flashUntil - now) / this._flashDuration);
  }
  snapshot(now) {
    if (this._off) return { kind: KIND_OFF, particles: 0 };
    const crossing = this._wind / 50;
    const along = this._along ?? 0;
    const p = world.player;
    const damp = p && this.field?.active ? this.field.damp(p.x, p.y, p.z, null, now) : 0;
    return { kind: this._kind, particles: this._intensity, fog: this._fog ?? 0,
      windX: (along + crossing) * 0.5, windY: (along - crossing) * 0.5,
      wetness: Math.max(damp, this._frontWet ?? 0) };
  }

  set(info = {}) {
    this._baseline=info;
    if(!this._front)this._apply(info);
  }

  _apply({ kind = KIND_OFF, particles = 0, temperature = 0 } = {}) {
    const previousKind = this._kind;
    this._kind = kind & 0xff;
    this._intensity = Math.max(0, Math.min(70, particles | 0));
    this._temp = temperature | 0;
    if (previousKind !== this._kind) {
      this._clearThunderTimers();
      this._particles.length=0;
      this._max=0;
      this._primed=false;
    }
    if (this._kind === KIND_OFF || this._kind === 0xFF) {
      this._max = 0;
      this._particles.length = 0;
      this._flashUntil = 0;
      this._gfx.clear();
      this._idlePainted = true;
      return;
    }
  }

  _clearThunderTimers() {
    for (const timer of this._thunderTimers) clearTimeout(timer);
    this._thunderTimers.clear();
    this._nextFlashAt = null;
  }

  _resizePool(w, h) {
    const desired = weatherParticleBudget(
      this._kind, this._intensity, w, h,
      (profile.get('graphics.weatherDensity') ?? 1) * clientPerformanceGovernor.qualityScale(),
    );
    if (desired === this._max) return;
    this._max = desired;
    while (this._particles.length < desired) this._particles.push(new Particle());
    if (this._particles.length > desired) this._particles.length = desired;
  }

  _spawn(p, w, h, originX = 0, originY = 0) {
    p.alive = true;
    p.x = originX + Math.random() * w;
    p.y = originY - 10 - Math.random() * 30;
    if (this._kind === KIND_SNOW) {
      p.vx = (Math.random() - 0.5) * 30 + this._wind;
      p.vy = 30 + Math.random() * 20;
      p.life = 5 + Math.random();
    } else {
      // Rain / storm — fast falling streaks.
      const base = this._kind === KIND_APPROACH ? 320 : 220;
      p.vx = this._wind * 1.2 + (Math.random() - 0.5) * 20;
      p.vy = base + Math.random() * 80;
      p.life = 1 + Math.random();
    }
  }

  _tick(now) {
    const dt = Math.min(0.1, (now - this._lastTick) / 1000);
    this._lastTick = now;
    const off=profile.get('graphics.weatherFx') === false || profile.get('graphics.weatherDensity')===0;
    this._off=off;
    const field=this.field;
    if(field&&now>=(this._regionalAt??0)){
      this._regionalAt=now+100;
      // Keep weather continuity under load. A tier drop already reduces the particle
      // pool and stops reflections; it should not reset the storm or the wet ground.
      const enhanced=!off&&!!profile.get('video.enhanced2D')&&profile.get('graphics.localAtmosphere')!==false
        &&profile.get('graphics.atmosphereProfile')!=='classic'&&!isWeatherSheltered(false,world.lastRegionKind)
        &&!profile.get('ui.reducedMotion')&&!this._reduce?.matches;
      const region=enhanced?regionalScene(world):null;
      const front=region?.front;
      if(front){
        const kind=front.kind==='fog'?3:front.kind==='snow'?2:front.kind==='storm'?1:0;
        this._apply({kind,particles:Math.max(1,Math.round(front.intensity*70)),temperature:kind===2?-12:0});
      }else if(this._front)this._apply(this._baseline);
      this._front=!!front;
      this._fog=front?.kind==='fog'?front.intensity:0;
      this._gust=(front?.windX||0)-(front?.windY||0);
      this._along=(front?.windX||0)+(front?.windY||0);
      this._frontWet=front?.wetness ?? 0;
      const rain=this._kind<=1?this._intensity/70:0;
      field.update(world.player,world.mapId,now,enhanced&&(this._intensity>0||field.wet.size>0||region.scars.length>0),rain,world.playerIndoors);
    }
    if (off) {
      if (this._thunderTimers.size || this._nextFlashAt!=null) this._clearThunderTimers();
      if (!this._idlePainted) { this._gfx.clear(); this._idlePainted = true; }
      return;
    }
    const flash = this.lightningAt(now);
    const hasFlash = flash > 0;
    if ((this._kind === KIND_OFF || this._kind === 0xFF) && !hasFlash) {
      if (!this._idlePainted) {
        this._gfx.clear();
        this._idlePainted = true;
      }
      return;
    }
    const indoors = isWeatherSheltered(world.playerIndoors, world.lastRegionKind);
    const local=field?.active&&field.roofs.size>0;
    const exposureTarget = indoors && !local ? 0 : 1;
    this._exposure += (exposureTarget - this._exposure) * (1 - Math.exp(-dt / 0.22));
    if (Math.abs(this._exposure - exposureTarget) < 0.01) this._exposure = exposureTarget;

    this._windPhase += dt * 0.4;
    const targetWind = (this._kind === KIND_FIERCE || this._kind === KIND_APPROACH) ? 90 : 30;
    this._wind = Math.sin(this._windPhase) * targetWind + (this._gust||0)*50;
    const squall = this.squall = blizzardStrength(this._kind,this._intensity,now,atmosphere().wind);

    // Lightning flash + thunder SFX — only during a heavy rain / storm.
    // Average gap ~6s with high jitter so it doesn't strobe.  Each flash
    // emits a brief screen-white plus a delayed thunder sample (sound id
    // 0x028 in the canonical UO sound bank), distance modelled by a
    // random delay so it feels environmental, not synced.
    if (this._intensity > 0
        && (this._kind === KIND_APPROACH || this._kind === KIND_FIERCE || this._kind === KIND_BREWING)) {
      this._nextFlashAt ??= now + 4000 + Math.random() * 4000;
      if (now >= this._nextFlashAt) {
        this._nextFlashAt = now + 4500 + Math.random() * 6500;
        const strike=stormStrike(90+Math.random()*800);
        if (flashAllowed()) bus.emit('weather:flash', { durationMs: 220, color:0xd9eaff, alpha:strike.alpha });
        const timer = setTimeout(() => {
          this._thunderTimers.delete(timer);
          bus.emit('audio:sfx', {
            sound: strike.delay<1200 ? 0x0028 : 0x0029,
            ambient: true,
            volume: strike.volume*(isWeatherSheltered(world.playerIndoors,world.lastRegionKind) ? 0.22 : 1),
          });
        }, strike.delay);
        this._thunderTimers.add(timer);
      }
    } else {
      this._nextFlashAt = null;
    }

    // The full-screen 3D view still needs rain history, wind and thunder.
    // Stop only the hidden PIXI particle work. Retain the pool so switching
    // back to the world does not require allocations or a fresh downpour.
    if (this._isObscured?.()) {
      if (!this._idlePainted) { this._gfx.clear(); this._idlePainted = true; }
      return;
    }
    this._idlePainted = false;
    // Weather is attached to the full window. Paint inside the game only.
    const vx = camera.viewX | 0;
    const vy = camera.viewY | 0;
    const w  = Math.max(64, camera.viewW | 0);
    const h  = Math.max(64, camera.viewH | 0);
    this._resizePool(w, h);
    this._gfx.clear();
    // CUO draws particles for rain/approach/snow. Storm-brewing (3)
    // changes wind/thunder only and must not masquerade as snow.
    const isSnow = this._kind === KIND_SNOW;
    const colour = isSnow ? 0xffffff : 0x6ea0c0;
    const alpha  = 0.7;

    // Temperature tint — 0x65 carries a signed-ish ambient temperature
    // byte. CUO folds this into the scene weather mood; in the browser
    // renderer we apply a very light viewport wash: warm amber for heat,
    // cool blue for cold. Temperature 0 is a strict no-op.
    const tint = weatherTemperatureTint(this._temp);
    if (tint && this._exposure > 0.01) {
      this._gfx.rect(vx, vy, w, h).fill({ color: tint.color, alpha: tint.alpha * this._exposure });
    }

    // Lightning flash overlay — only inside the game viewport.
    if (hasFlash) {
      const flashExposure = indoors ? 0.16 : 1;
      this._gfx.rect(vx, vy, w, h).fill({
        color: this._flashColor,
        alpha: flash * flashExposure,
      });
    }

    if (this._exposure <= 0.01) return;
    if(this._fog) this._gfx.rect(vx,vy,w,h).fill({color:0xb8c9c6,alpha:this._fog*(indoors?.04:.17)*this._exposure});
    if(local&&this._kind<=1)field.drips(this._gfx,camera,now,this._intensity/70);
    if (squall) this._gfx.rect(vx,vy,w,h).fill({color:0xc2def0,alpha:squall*.135*this._exposure});
    for (const p of this._particles) {
      if (!p.alive) {
        this._spawn(p, w, h, vx, vy);
        if(!this._primed) p.y=vy+Math.random()*h;
        else if(squall && Math.random()<.54) { p.x=vx; p.y=vy+Math.random()*h; }
        continue;
      }
      const speedX=p.vx+squall*(170+1.4*p.vy);
      p.x += speedX * dt;
      p.y += (p.vy+squall*(34+25*Math.sin(now*.003+p.x*.018))) * dt;
      p.life -= dt;
      // Recycle when the particle leaves the viewport rect.
      if (p.life <= 0 || p.y > vy + h + 8
          || p.x < vx - 16 || p.x > vx + w + 16) {
        p.alive = false; continue;
      }
      if(p.x<vx+3 || p.x>vx+w-3 || p.y<vy+3 || p.y>vy+h-3) continue;
      if(local&&field.hidden(p.x,p.y,camera))continue;
      if (isSnow) {
        if (squall && p.x>=vx+12 && p.y>=vy+6) {
          this._gfx.moveTo(p.x,p.y).lineTo(p.x-speedX*.031,p.y-2.7).stroke({
            color:colour,width:p.vy>42?1.9:1,alpha:alpha*this._exposure});
        } else this._gfx.rect(p.x,p.y,2,2).fill({color:colour,alpha:alpha*this._exposure});
      } else {
        const lx = Math.max(vx+1,Math.min(vx+w-1,p.x - p.vx * 0.025));
        const ly = Math.max(vy+1,p.y - p.vy * 0.025);
        this._gfx.moveTo(lx, ly).lineTo(p.x, p.y).stroke({
          color: colour, width: 1, alpha: alpha * this._exposure,
        });
      }
    }
    this._primed=true;
  }

  destroy() {
    this._clearThunderTimers();
    for (const u of this._unsubs) u();
    this._unsubs.length = 0;
    try { this._gfx.destroy(); } catch { /* noop */ }
  }
}
