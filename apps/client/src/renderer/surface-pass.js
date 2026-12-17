import { Graphics, MeshSimple, Texture } from 'pixi.js';
import { assets } from '../assets/asset-manager.js';
import { world } from '../world/world.js';
import { profile } from '../managers/profile-manager.js';
import { landEntry, staticEntry } from '../shared/tiledata.js';
import { camera } from './camera.js';
import { depthKey, LAYER_LAND, TILE_HALF_H, TILE_W, worldToScreenX, worldToScreenY } from './iso.js';
import { walkedSurface } from './field-tracks.js';
import { retention } from './rain-field.js';
import { settleShadow, shadowVector, singleShadowVector } from './atmosphere-settings.js';
import { releaseTexture, retainTexture, spriteLeaseValid } from './sprite-pool.js';
import { isOriginalsAcidPlane, isShorelineStatic } from './water-shoreline.js';
import { mirrorStrip, poolEdge, shapePool, SLICES, triangleStripIndices } from './surface-projection.js';
import { coveredWater, quayLights } from './quay-light.js';

const key = (x,y) => (y<<16) | (x & 65535);
const QUAD = triangleStripIndices(1), STRIP = triangleStripIndices(SLICES);
const UV = new Float32Array([0,0,1,0,0,1,1,1]);
const valid = t => t.sprite?.visible && t.sprite.renderable !== false && t.sprite.parent && !t.sprite.destroyed
  && (t.lease == null || spriteLeaseValid(t.sprite,t.lease));
const distance = (x,y,p) => Math.max(Math.abs(x-p.x), Math.abs(y-p.y));

function addSource(list,t,p,r) {
  if(!t?.sprite?.anchor || t.isCeilingSurface || t.isTransparent) return;
  const d=distance(t.x,t.y,p);
  if(d<=r && (t.isRoof || t.isWall || t.height>=8 || t.sprite._lightId || t.bridge)) {
    list.push({x:t.x,y:t.y,z:t.z,roof:t.isRoof,sp:t.sprite,lease:t.sprite._uoPoolGeneration,
      owner:t.ownerSerial || 0,bridge:t.bridge,d});
  }
}

function makePlane(parent, strip) {
  const size = strip ? 4*(SLICES+1) : 8;
  const mesh = new MeshSimple({texture:Texture.EMPTY, vertices:new Float32Array(size),
    uvs:strip ? new Float32Array(size) : new Float32Array(UV), indices:strip ? STRIP : QUAD});
  mesh.autoUpdate = false;
  mesh.onRender = null;
  mesh.eventMode = 'none';
  mesh.visible = false;
  mesh.tint = strip ? 0x9acfef : 0x000000;
  return parent.addChild(mesh);
}

function bind(mesh, texture, depth, alpha) {
  if (mesh.texture !== texture) {
    const old = mesh.texture;
    mesh.texture = texture;
    retainTexture(texture);
    releaseTexture(old);
  }
  mesh.zIndex = depth;
  mesh.visible = true;
  mesh.alpha = alpha;
  mesh.geometry.getBuffer('aPosition').update();
}

function hide(mesh) {
  if (!mesh.visible) return;
  mesh.visible = false;
  const old = mesh.texture;
  mesh.texture = Texture.EMPTY;
  releaseTexture(old);
}

// Secondary art stays on the existing isometric draw list, below the next
// item's depth. No framebuffer copy, texture readback or full-screen filter.
export class SurfacePass {
  constructor(tiles,mobiles) {
    this.tiles = tiles;
    this.mobiles = mobiles;
    this.parent = tiles.parent;
    this.surfaces = new Map();
    this.sources = [];
    this.moving = [];
    this.mirrors = [];
    this.shadows = [];
    this.shimmer = [];
    this.rows = new Map();
    this.reflect = {};
    this.nextScan = 0;
  }
  destroy() {
    this.clear();
    for (const pool of [this.shadows,this.mirrors,this.shimmer]) {
      for (const item of pool) item.destroy();
      pool.length = 0;
    }
  }
  clear() {
    this.finish(0,0);
    this.reflections=this.castShadows=0;
    this.lampReflections=this.signalReflections=0;
    this.nextScan = 0;
    this.surfaces.clear();
    this.sources.length = 0;
    this.moving.length = 0;
    this.revision = null;
  }
  finish(mirrors, shadows) {
    for(let i=mirrors;i<this.mirrors.length;i++) hide(this.mirrors[i]);
    for(let i=shadows;i<this.shadows.length;i++) hide(this.shadows[i]);
    for(const g of this.rows.values()) { g.clear(); g.visible=false; }
    this.rows.clear();
  }
  row(t) {
    const zIndex = t.depth+.18;
    let g = this.rows.get(zIndex);
    if (!g) {
      const i = this.rows.size;
      g = this.shimmer[i] ?? (this.shimmer[i] = this.parent.addChild(new Graphics()));
      g.eventMode = 'none';
      g.visible = true;
      g.zIndex = zIndex;
      this.rows.set(zIndex,g);
    }
    return g;
  }
  scan(p, tier, rain, water, now) {
    this.surfaces.clear();
    this.sources.length=0;
    this.nextScan=now+650;
    this.map=p.map ?? world.mapId;
    this.z=p.z;
    this.enhanced=profile.get('video.enhanced2D')===true;
    this.x=p.x; this.y=p.y; this.tier=tier; this.rain=rain; this.water=water;
    const r=tier.radius;
    const add=(x,y,z,depth,puddle,sp=null) => {
      const tile={x,y,z,cx:worldToScreenX(x,y),cy:worldToScreenY(x,y,z),depth,
        puddle,rx:puddle?16:21.5,ry:puddle?6:21.5,sprite:sp,lease:sp?._uoPoolGeneration};
      this.surfaces.set(key(x,y),tile);
      return tile;
    };
    const pools=rain || this.field?.wet?.size;
    const shape=this.enhanced && this.field?.active;
    for(let cy=(p.y-r)>>3;cy<=(p.y+r)>>3;cy++) for(let cx=(p.x-r)>>3;cx<=(p.x+r)>>3;cx++){
      const chunk=this.tiles.visuals.get(key(cx,cy));
      if(!chunk?.ready || !chunk._active) continue;
      if(water || pools) for(const bed of chunk._surfaceBeds??[]) {
        if(bed.water ? !water : !pools || !(shape ? bed.pool : bed.classic)) continue;
        const {x,y,tile}=bed, z=tile.z;
        if(distance(x,y,p)>r || Math.abs(z-p.z)>10 || this.field?.covered(x,y,z)) continue;
        const depth=depthKey(x,y,z,LAYER_LAND)+.25;
        if(!bed.water && shape){
          const surface=walkedSurface(this.tiles,x,y,z,assets,tile)??landEntry(assets.tiledata,tile.id);
          const amount=this.field.damp(x,y,z,surface,now) || (rain ? retention(surface) : 0);
          if(amount<.25)continue;
          shapePool(add(x,y,z,surface?.depth??depth,true),bed.hash,amount);
        }else add(x,y,z,depth,!bed.water);
      }
      for(const entry of chunk._tallStatics) addSource(this.sources,entry,p,r);
      if(!water) continue;
      if(this.enhanced)for(const t of chunk._bridgeFaces??[])addSource(this.sources,t,p,r);
      for(const t of chunk._water) {
        if(distance(t.x,t.y,p)>r || isOriginalsAcidPlane(t.id) || isShorelineStatic(t.id)
          || /lava|acid/i.test(staticEntry(assets.tiledata,t.id)?.name)) continue;
        add(t.x,t.y,t.z,t.sprite.zIndex+.5,false,t.sprite);
      }
    }
    this.sources.sort((a,b)=>a.d-b.d);
    if(water)for(const [id,t] of this.surfaces) {
      if(!t.puddle && coveredWater(this.tiles,t.x,t.y,t.z,assets.tiledata))this.surfaces.delete(id);
    }
    this.scanMoving(p,r);
  }
  scanMoving(p,r) {
    // Doors, moving multis and carried lights change independently of
    // the land/water sample. Never re-scan 31 × 31 land tiles for one item.
    this.moving.length=0;
    this.revision=this.tiles._dynamicTallsRevision;
    for (const t of this.tiles._dynamicTallsInBox?.(p.x-r,p.y-r,p.x+r,p.y+r) ?? [])
      addSource(this.moving,t,p,r);
    this.moving.sort((a,b)=>a.d-b.d);
  }
  project(sp, x, y, z, centerX, ground, intensity, start, max, now) {
    const tex=sp?.texture;
    if(!tex?.width || !tex.height || tex.destroyed || !sp.visible || !sp.parent) return start;
    const source=this.reflect;
    source.width=tex.width;
    source.height=tex.height*.78;
    source.mirror=sp.scale.x<0;
    source.left=centerX-(source.mirror?1-sp.anchor.x:sp.anchor.x)*source.width;
    const bottom=ground + (1-sp.anchor.y)*tex.height;
    // Reflections fall towards the viewer. Only the next few rows can
    // receive one, even for the tallest doors and towers.
    const rows = z>24 ? 10 : 7;
    for(let row=0; row<rows; row++){
      for(let dx=Math.ceil((row-2)/2); dx<=Math.floor((row+2)/2); dx++) {
        const tile=this.surfaces.get(key(x+dx,y+row-dx));
        if(!tile || (tile.sprite && !valid(tile)) || tile.z>z+2 || z-tile.z>48) continue;
        if(source.left>=tile.cx+tile.rx || source.left+source.width<=tile.cx-tile.rx) continue;
        source.top=ground+.78*(ground-bottom)+(z-tile.z)*7.12;
        if(source.top>=tile.cy+tile.ry || source.top+source.height<=tile.cy-tile.ry) continue;
        const mesh=this.mirrors[start] ?? (this.mirrors[start]=makePlane(this.parent,true));
        const pos=mesh.geometry.getBuffer('aPosition');
        const uv=mesh.geometry.getBuffer('aUV');
        if(!mirrorStrip(pos.data, uv.data, tile, source, now*.0026)) continue;
        uv.update();
        bind(mesh,tex,tile.depth,Math.min(.58,(tile.puddle ? .16*(tile.film??1) : .46)*intensity*sp.alpha));
        if(++start>=max) return start;
      }
    }
    return start;
  }
  shadow(t, lights, i, now, enhanced) {
    const sp=t.sp, tex=sp.texture;
    const ox=t.owner ? sp.x-worldToScreenX(t.x,t.y) : 0;
    const oy=t.owner ? sp.y-worldToScreenY(t.x,t.y,t.z)-TILE_HALF_H : 0;
    const vector=enhanced?shadowVector:singleShadowVector;
    const target=vector(world.sun,t.x+(oy+ox)/TILE_W,t.y+(oy-ox)/TILE_W,t.z,t.owner,lights);
    const sun=enhanced?settleShadow(sp,t.lease,target,now):target;
    if(!sun || !tex?.height || tex.destroyed) return false;
    const mesh=this.shadows[i] ?? (this.shadows[i]=makePlane(this.parent,false));
    const x=sp.x-sp.anchor.x*tex.width, y=sp.y+(1-sp.anchor.y)*tex.height-10;
    const dx=Math.min(100,tex.height)*sun.skew, dy=-Math.min(100,tex.height)*sun.height;
    const pos=mesh.geometry.getBuffer('aPosition').data;
    pos[0]=x+dx; pos[1]=y+dy; pos[2]=x+dx+tex.width; pos[3]=y+dy;
    pos[4]=x; pos[5]=y; pos[6]=x+tex.width; pos[7]=y;
    bind(mesh,tex,sp.zIndex-.4,sun.opacity*.62*sp.alpha);
    return true;
  }
  tick(p, tier, rain, lights, now, field) {
    this.field=field;
    const level=Math.min(2,Math.max(0,profile.get('graphics.waterIntensity')??1));
    const water=profile.get('graphics.animatedWater')!==false && level>0;
    const cast=profile.get('experimental.enableShadows')!==false && profile.get('experimental.shadowsStatics')!==false;
    const enhanced=profile.get('video.enhanced2D')===true;
    if(now>=this.nextScan || this.map!==(p.map??world.mapId) || this.tier!==tier || this.rain!==rain || this.water!==water
       || this.enhanced!==enhanced || Math.abs(this.z-p.z)>3
       || Math.abs(this.x-p.x)>2 || Math.abs(this.y-p.y)>2) this.scan(p,tier,rain,water,now);
    else if(this.revision!==this.tiles._dynamicTallsRevision) this.scanMoving(p,tier.radius);
    let count=0, shadows=0;
    if(this.surfaces.size){
      const reflectMobile=(id,m)=>{
        if(count>=tier.mirrors || !m?.container.visible || !m?._sprite?.visible) return;
        const a=world.mobiles.get(id);
        if(!a || a.hidden || a.isDead || a.isFlying || distance(a.x,a.y,p)>tier.radius) return;
        const layers=[m._mountSprite,m._sprite,m._equipSprites.get(20),m._equipSprites.get(22)];
        for(const layer of layers){
          if(!layer?.visible || count>=tier.mirrors) continue;
          count=this.project(layer,a.x,a.y,a.z,m.container.x,m.container.y,water?level:1,count,tier.mirrors,now);
        }
      };
      reflectMobile(p.serial,this.mobiles.sprites.get(p.serial));
      for(const [id,m] of this.mobiles.sprites) {
        if(count>=tier.mirrors) break;
        if(id!==p.serial) reflectMobile(id,m);
      }
    }
    // Merge the two distance-ordered lists under the same draw budget.
    let a=0,b=0;
    while(a<this.sources.length || b<this.moving.length) {
      if((!this.surfaces.size || count>=tier.mirrors) && (!cast || shadows>=tier.shadows)) break;
      const t=b<this.moving.length && (a===this.sources.length || this.moving[b].d<=this.sources[a].d)
        ? this.moving[b++] : this.sources[a++];
      if(!t.sp.visible || t.sp.renderable===false || !t.sp.parent || !spriteLeaseValid(t.sp,t.lease)) continue;
      if(cast && !t.roof && !t.bridge && shadows<tier.shadows && Math.abs(t.z-p.z)<8 && this.shadow(t,lights,shadows,now,enhanced)) shadows++;
      if(this.surfaces.size && count<tier.mirrors)
        count=this.project(t.sp,t.x,t.y,t.z,t.sp.x,t.sp.y-10,water?level:1,count,tier.mirrors,now);
    }
    this.finish(count,shadows);
    this.reflections=count;
    this.castShadows=shadows;
    this.lampReflections=quayLights(this,lights,now,assets.tiledata,rain);
    const otherLights = lights?.some(l=>!l.streetLamp);
    let patches=0;
    const width=camera.viewW/(2*camera.zoom)+22,height=camera.viewH/(2*camera.zoom)+22;
    for(const tile of this.surfaces.values()){
      if(Math.abs(tile.cx-camera.cx)>width || Math.abs(tile.cy-camera.cy)>height || (tile.sprite && !valid(tile))) continue;
      if(!tile.puddle && enhanced && rain && field?.active && ((tile.x^tile.y)&3)===0 && !field.covered?.(tile.x,tile.y,tile.z)) {
        const a=(now*.0018+((tile.x*3+tile.y*17)%47)/47)%1;
        const g=this.row(tile);
        g.ellipse(tile.cx,tile.cy,10*a,5*a).stroke({color:0xbfddff,width:.85,alpha:.4*(1-a)});
        if(++patches>=tier.surfaces) break;
      }
      if(!tile.puddle && !otherLights) continue;
      const {cx,cy}=tile;
      if(tile.puddle) {
        const g=this.row(tile);
        const film=tile.film??1;
        if (tile.path) {
          g.poly(tile.path,true).fill({color:0x537488,alpha:.31*film});
          g.ellipse(cx-film,cy-2*film,6*film,.6).fill({color:0xc9ebfd,alpha:.19*film});
        } else {
          g.ellipse(cx,cy,16,6).fill({color:0x537488,alpha:.31});
          g.ellipse(cx-2,cy-3,8,.7).fill({color:0xc9ebfd,alpha:.19});
        }
        if(rain&&field?.active){
          const t=(now*.0017+((tile.x*3+tile.y*7)%29)/29)%1;
          g.ellipse(cx,cy,tile.rx*.57*t,tile.ry*.58*t).stroke({color:0xbce3f3,width:.8,alpha:.45*(1-t)});
        }
      }
      if(lights?.length) {
        for(const light of lights) {
          if(light.streetLamp&&!tile.puddle)continue;
          if(Math.abs(light.tileZ-tile.z)>10) continue;
          const dx=light.groundX-cx,dy=cy-light.groundY;
          if(Math.abs(dx)>tile.rx+4 || dy<0 || dy>134) continue;
          const g=this.row(tile);
          const strength=light.strength*(1-Math.abs(dy-Math.max(25,light.elevation))/142)*(1-Math.abs(dx)/(tile.rx+5));
          for(let k=-2;k<=2;k++) {
            const wave=Math.sin(now*.003+k*3.1+cy);
            const x=cx+dx*.6+wave*1.35;
            const y=cy+k*tile.ry*.25;
            let half=2+(1+wave)*2;
            if(tile.path) {
              half=Math.min(half,x-poolEdge(tile,y,-1),poolEdge(tile,y,1)-x);
              if(half<.4) continue;
            }
            g.ellipse(x,y,half,.9).fill({color:light.color,alpha:strength*.74*(tile.film??1)*(1+(light.flame??0)*1.8)});
          }
          break;
        }
      }
      if(++patches>tier.surfaces) break;
    }
  }
}
