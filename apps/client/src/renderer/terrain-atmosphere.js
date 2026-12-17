import { Graphics } from 'pixi.js';
import { world } from '../world/world.js';
import { gameHour, sunProjection } from '../world/sky.js';
import { assets } from '../assets/asset-manager.js';
import { camera } from './camera.js';
import { profile } from '../managers/profile-manager.js';
import { landEntry } from '../shared/tiledata.js';
import { FLAG_WET } from '../shared/tiledata-flags.js';
import { clientPerformanceGovernor } from '../shared/runtime-governor.js';
import { isWeatherSheltered } from './weather.js';
import { atmosphere } from './atmosphere-settings.js';
import { lightPoints } from './light-points.js';
import { SurfacePass } from './surface-pass.js';
import { weatherCover } from './surface-projection.js';
import { EchoReplay } from './echo-replay.js';
import { Fixtures } from './fixtures.js';
import { Wake } from './wake.js';
import { Habitat } from './habitat.js';
import { FieldTracks } from './field-tracks.js';
import { groundStories } from './ground-stories.js';
import { wearWeather } from '../world/garment-weather.js';
import { Landscape } from './realm-landscape.js';
import { harbourLight } from './tide-atmosphere.js';
import { coveredWater, signalTarget, signalRune, traceSignal, harbourFallback } from './quay-light.js';
import { CombatImpacts } from './combat-impacts.js';
import { CombatSigils } from './combat-sigils.js';
import { PolarSea } from './polar-sea.js';
import { FieldVeil } from './field-veil.js';
import { ForgeFires } from './forge-fires.js';
import { regionalScene } from '../world/regional-scene.js';

export function surfaceKind(id, meta) {
  const name = meta?.name || '';
  if (/lava|acid/i.test(name)) return '';
  if (/swamp|marsh|bog/i.test(name)) return 'marsh';
  if ((meta?.flags & FLAG_WET) || (id >= 0xa8 && id <= 0xab) || /water/i.test(name)) return 'water';
  if (/snow/i.test(name) || (id >= 0x11a && id <= 0x11d)) return 'snow';
  if (/sand|desert|dune/i.test(name)) return 'sand';
  if (/grass|forest|leaves|meadow/i.test(name) || (id >= 3 && id <= 6)) return 'grass';
  return '';
}

// One batched overlay for low-contrast particles, plus terrain-clipped
// geometry in the world layer. Only sample already-resident land data.
export class TerrainAtmosphere {
  constructor(parent, project, tiles, mobiles, renderer) {
    this.project = project;
    this.gfx = parent.addChild(new Graphics());
    this.gfx.eventMode = 'none';
    this.samples = [];
    this.prints = [];
    this.steps = [];
    this.cover = 0;
    this.pass = tiles && mobiles ? new SurfacePass(tiles, mobiles) : null;
    this.tiles = tiles;
    this.combat = tiles?.parent && mobiles?.sprites ? new CombatSigils(tiles.parent,mobiles,world) : null;
    this.impacts = this.combat ? new CombatImpacts(tiles.parent,mobiles,world) : null;
    this.echo = tiles?.parent ? new EchoReplay(tiles.parent) : null;
    this.landscape = tiles?.parent ? new Landscape(tiles, renderer) : null;
    this.fixtures = tiles?.parent ? new Fixtures(tiles) : null;
    this.habitat = this.pass ? new Habitat(tiles,mobiles) : null;
    this.tracks = this.pass ? new FieldTracks(tiles,mobiles) : null;
    this.veil = this.pass ? new FieldVeil(tiles) : null;
    this.wake = this.pass ? new Wake() : null;
    this.nextSample = this.nextFrame = 0;
    this.reduced = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)');
  }
  sample(p, now, radius) {
    this.samples.length = 0;
    this.nextSample = now + 800;
    this.px = p.x;
    this.py = p.y;
    for (let dx = -radius; dx <= radius; dx++) for (let dy = -radius; dy <= radius; dy++) {
      const x = p.x + dx, y = p.y + dy;
      const hash = (Math.imul(x,73856093) ^ Math.imul(y,19349663)) >>> 0;
      if (hash % 5 || x < 0 || y < 0) continue;
      const tile = assets.landAt?.(x,y);
      if (!tile) continue;
      const kind = surfaceKind(tile.id, landEntry(assets.tiledata,tile.id));
      if (kind==='water' && coveredWater(this.tiles,x,y,tile.z,assets.tiledata)) continue;
      if (kind || this.cover) this.samples.push({x,y,z:tile.z ?? 0,kind,phase:(hash%997)/997,d:dx*dx+dy*dy});
    }
    this.samples.sort((a,b)=>a.d-b.d);
  }
  tick(now, weather, field) {
    this.echo?.tick(now);
    if (now < this.nextFrame) return;
    const quality = clientPerformanceGovernor.qualityScale();
    const tier = atmosphere();
    if (now >= (this.nextSun ?? 0)) {
      this.nextSun = now + 250;
      world.sun = tier.shadows
        ? sunProjection(gameHour(world.skyClock, Date.now()), world.lightLevel) : null;
    }
    this.nextFrame = now + tier.sampleMs;
    const p = world.player;
    if (profile.get('graphics.weatherFx') === false || profile.get('graphics.weatherDensity')===0) {
      weather = 0xff;
      this.cover=0;
    }
    const enabled = !!p && tier.surfaces && !this.reduced?.matches && !document.hidden
      && !isWeatherSheltered(world.playerIndoors && !field?.roofs.size,world.lastRegionKind);
    // Keep the objective readable in classic mode and reduced motion.
    // It is attached to a real fixture and released with the world layer.
    this.combat?.tick(this.reduced?.matches || profile.get('ui.reducedMotion') ||
      world.nodeUOWave3?.['ui.accessibility']?.preferences?.reduceMotion,
      !document.hidden && profile.get('video.enhanced2D') === true);
    this.impacts?.tick(now,tier,!!p && !document.hidden && profile.get('video.enhanced2D') === true
      && !world.nodeUOWave3?.['ui.accessibility']?.preferences?.reduceMotion);
    const polar = world.aurora;
    if (p && polar?.intensity && polar.map === world.mapId && !world.playerIndoors &&
        this.tiles?.parent && !document.hidden && Math.hypot(p.x-polar.x,p.y-polar.y)<30) {
      this.polar ??= new PolarSea(this.tiles);
      this.polar.tick(world,now,field,this.reduced?.matches,profile.get('video.enhanced2D'));
    } else if (this.polar) {
      this.polar.destroy();
      this.polar = null;
    }
    const target = !document.hidden && signalTarget(world,this.tiles,field);
    if (target) {
      this.cue ??= this.tiles.parent.addChild(new Graphics());
      this.cue.eventMode='none';
      this.cue.visible=true;
      signalRune(this.cue.clear(),target,now,!enabled || world.lightLevel<8);
    } else if (this.cue?.visible) {
      this.cue.clear();
      this.cue.visible=false;
    }
    if (world.nodeUORegional?.weather?.forges) regionalScene(world);
    if (this.tiles?.items && p && !document.hidden && world.minocForges && profile.get('video.enhanced2D')) {
      this.forges ??= new ForgeFires(this.tiles);
      this.forges.tick(world.minocForges, now, !!tier.surfaces && !profile.get('graphics.noFlicker')
        && !world.nodeUOWave3?.['ui.accessibility']?.preferences?.reduceMotion);
    } else if (this.forges) {
      this.forges.destroy();
      this.forges = null;
    }
    this.fixtures?.tick(document.hidden?null:p,tier,lightPoints.visibleLights,now,
      world.playerIndoors,weather===0||weather===1);
    // Still landscapes stay in place when the motion governor sheds particles.
    if (p && !document.hidden && profile.get('video.enhanced2D')) {
      this.landscape?.tick(p, tier, now);
      if (profile.get('video.fieldWeather') === 'full')
        wearWeather(p, now, weather === 0 || weather === 1 ? 1 : 0, weather === 2 ? 1 : 0,
          world.playerIndoors || field?.covered(p.x, p.y, p.z));
    } else if (this.landscape?.layers.size) this.landscape.clear();
    const g = this.gfx;
    if (!enabled) {
      if (g.visible) g.clear();
      g.visible = false;
      this.prints.length = 0;
      this.steps.length = 0;
      this.pass?.clear();
      if (target && this.pass && world.lightLevel>=12 && clientPerformanceGovernor.level==='critical'
          && profile.get('graphics.atmosphereProfile')!=='classic' && !this.reduced?.matches
          && !profile.get('ui.reducedMotion') && profile.get('graphics.localAtmosphere')!==false
          && profile.get('graphics.animatedWater')!==false && profile.get('graphics.waterIntensity')!==0) {
        harbourFallback(this.pass,world,target,lightPoints.visibleLights,now,assets,field,weather===0||weather===1);
      }
      this.veil?.clear();
      this.tracks?.clear();
      this.habitat?.clear();
      this.wake?.clear();
      this.lastTick = now;
      this.nextSample = 0;
      this.last = null;
      return;
    }
    const map = p.map ?? world.mapId;
    if (map !== this.map) {
      this.veil?.clear();
      this.tracks?.clear();
      this.habitat?.clear();
      this.wake?.clear();
      this.map = map;
      this.prints.length = 0;
      this.steps.length = 0;
      this.cover = 0;
      this.last = null;
      this.nextSample = 0;
    }
    const night = world.lightLevel >= 12, rain = weather === 0 || weather === 1;
    this.cover = weatherCover(this.cover, now-(this.lastTick ?? now), weather===2, true);
    this.lastTick = now;
    this.pass?.tick(p,tier,rain,lightPoints.visibleLights,now,field);
    if (this.pass) this.pass.signalReflections=traceSignal(this.pass,target,now,night);
    if(this.pass&&profile.get('video.enhanced2D'))groundStories(this.pass,p,tier,field);
    if (now >= this.nextSample || Math.abs(p.x-this.px) > 3 || Math.abs(p.y-this.py) > 3) this.sample(p, now, tier.radius);
    this.habitat?.tick(p,tier,this.samples,this.pass,now,weather);
    this.wake?.tick(this.pass,now,p,Math.min(2,Math.max(0,profile.get('graphics.waterIntensity')??1)));
    const mode = this.pass && profile.get('video.enhanced2D') ? profile.get('video.fieldWeather') : 'classic';
    const tracks = mode === 'full' || mode === 'tracks';
    if (mode === 'full' && !world.playerIndoors) this.veil.tick(p,this.pass,this.samples,this.habitat,weather,now);
    else if (this.veil?.used) this.veil.clear();
    const previous = this.last;
    if (tracks) {
      this.steps.length = this.prints.length = 0;
      this.last = null;
      this.tracks.tick(p,this.pass,weather,now);
    } else if (this.tracks?.walkers.size) this.tracks.clear();
    if (!tracks && (!previous || previous.x !== p.x || previous.y !== p.y)) {
      if (previous && !p.isDead && !p.isFlying && Math.max(Math.abs(p.x-previous.x),Math.abs(p.y-previous.y)) === 1) {
        const land = assets.landAt?.(previous.x,previous.y);
        const surface = this.pass?.surfaces.get((previous.y<<16)|(previous.x&65535));
        if (surface && Math.abs(surface.z - previous.z) <= 3) {
          this.steps.push({...previous,born:now});
          if (this.steps.length>6) this.steps.shift();
        }
        if (land && Math.abs(land.z - previous.z) <= 3 &&
            (surfaceKind(land.id, landEntry(assets.tiledata, land.id)) === 'snow' || weather === 2)) {
          this.prints.push({ ...previous, born:now });
          if (this.prints.length > 12) this.prints.shift();
        }
      }
      this.last = { x:p.x, y:p.y, z:p.z ?? 0 };
    }
    while (this.prints.length && now - this.prints[0].born > 5600) this.prints.shift();
    const {viewX, viewY, viewW, viewH, zoom:s} = camera;
    const pad = 32 * s;
    g.visible = true;
    g.clear();
    if (mode === 'full' && world.maritime) harbourLight(g, this.project, s, now);
    const count = Math.min(this.samples.length, Math.floor(tier.surfaces * quality));
    for (let i=0; i<count; i++) {
      const tile = this.samples[i];
      if(field?.covered(tile.x,tile.y,tile.z))continue;
      const {x,y} = this.project(tile.x,tile.y,tile.z);
      if (x < viewX+pad || x > viewX+viewW-pad || y < viewY+pad || y > viewY+viewH-pad) continue;
      const t = now * .001 + tile.phase * 17;
      if (this.cover && tile.kind !== 'water') {
        const size = s * (4 + 12*this.cover);
        g.ellipse(x,y,size,size*.54).fill({color:0xe5f3fc,alpha:this.cover*.22});
      }
      if (tile.kind === 'water') {
        if (profile.get('graphics.animatedWater') === false || profile.get('graphics.waterIntensity')===0) continue;
        if (rain) {
          const phase = (t * 1.65) % 1;
          g.ellipse(x,y,(2+phase*9)*s,(1+phase*4.5)*s).stroke({color:0xc9f0ff,width:s,alpha:.42*(1-phase)});
        } else {
          const glint = Math.max(0, Math.sin(t*1.9)) ** 4;
          if (glint > .15) g.ellipse(x,y,5*s*glint,.65*s).fill({color:night ? 0xbfeaff : 0xffe6a3,alpha:glint*.4});
        }
      } else if (tile.kind === 'marsh' || (tile.kind === 'grass' && (rain || night) && tile.phase<.21)) {
        const cx = x + Math.sin(t*.37)*s*8;
        const cy = y - 6*s + Math.cos(t*.25)*s*3;
        for(let band=1; band<=3;band++) {
          g.ellipse(cx,cy,(8+5*band)*s,(2+band)*s).fill({color:0xb1cfc7,alpha:.024});
        }
      } else if (tile.kind === 'grass' && !rain && tile.phase < .32 && weather !== 2) {
        const cx = x + s * 10 * Math.cos(t), cy = y - s * (11 + 6 * Math.sin(t * 1.31));
        if (night && profile.get('graphics.noFlicker') !== true) {
          const light = .5 + .44*Math.sin(t * 2);
          g.circle(cx,cy,4.8*s).fill({color:0x9ffa65,alpha:.1*light});
          g.circle(cx,cy,1.1*s).fill({color:0xf2ff90,alpha:light});
        } else if (!night && tile.phase < .09) {
          g.ellipse(cx,cy,2*s,.9*s).fill({color:0xc09b4e,alpha:.56});
        }
      }
    }
    while (this.steps.length && now - this.steps[0].born > 740) this.steps.shift();
    for(const step of this.steps){
      const {x,y}=this.project(step.x,step.y,step.z);
      if (x<viewX+pad || x>viewX+viewW-pad || y<viewY+pad || y>viewY+viewH-pad) continue;
      const t=(now-step.born)/740, r=(4+17*t)*s;
      g.ellipse(x,y,r,r*.49).stroke({color:0xc9f0ff,width:s*1.3,alpha:.65*(1-t)});
      if(t<.5) for(let j=0;j<4;j++){
        const dx=(j-1.5)*t*13*s, dy=(2+j)*s*3*t*(2*t-1);
        g.circle(x+dx,y+dy,s).fill({color:0xc3eeff,alpha:.6*(1-2*t)});
      }
    }
    for (const step of this.prints) {
      const {x,y} = this.project(step.x,step.y,step.z);
      if (x < viewX+pad || x > viewX+viewW-pad || y < viewY+pad || y > viewY+viewH-pad) continue;
      g.ellipse(x-2*s,y,1.6*s,2.4*s).ellipse(x+2*s,y+3*s,1.6*s,2.4*s)
        .fill({color:0x274159,alpha:.44*(1-(now-step.born)/5600)});
    }
  }
  destroy() {
    this.forges?.destroy();
    this.impacts?.destroy();
    this.combat?.destroy();
    this.polar?.destroy();
    this.cue?.destroy();
    this.landscape?.destroy();
    this.veil?.destroy();
    this.tracks?.destroy();
    this.wake?.destroy();
    this.habitat?.destroy();
    this.fixtures?.destroy();
    this.echo?.destroy();
    this.pass?.destroy();
    this.gfx.destroy();
    world.sun = null;
  }
}
