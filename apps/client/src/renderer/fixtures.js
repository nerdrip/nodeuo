import { Graphics } from 'pixi.js';
import { depthKey, LAYER_STATIC, worldToScreenX, worldToScreenY } from './iso.js';
import { assets } from '../assets/asset-manager.js';
import { profile } from '../managers/profile-manager.js';
import { world } from '../world/world.js';
import { acousticBarrier } from '../managers/world-acoustics.js';
import { OPEN_OFFSETS_BY_PIECE } from './door-tile-index.js';
import { staticEntry } from '../shared/tiledata.js';
import { FLAG_WINDOW } from '../shared/tiledata-flags.js';

// Art orientation order comes from housedata. Reverse the open swing so
// light starts at the doorway, not at the relocated door leaf.
export function openThreshold(door,data) {
  if (!door || door.sprite?.visible===false || door.sprite?.destroyed || data?.doorPiece?.(door.id)) return null;
  const piece=data?.doorPiece?.(door.id-1)?.pieceIdx;
  if (!Number.isInteger(piece)) return null;
  const {dx,dy}=OPEN_OFFSETS_BY_PIECE[piece&7];
  return {x:door.x-dx,y:door.y-dy,z:door.z,alongX:(piece&7)>=4};
}

function sealed(t,point) {
  if (!t || t.sprite?.destroyed || t.isTransparent || t.isCeilingSurface || t.isOpenDoor) return false;
  return (t.isRoof && t.sprite?.visible && t.z>point.z+4)
    || (!t.isRoof && (t.isWall || assets.doorPiece?.(t.id)) && t.z<=point.z+6 && t.z+(t.height||15)>point.z+6);
}
function blocked(tiles,x,y,point) {
  const statics=tiles.visuals?.get(((y>>3)<<16)|(x>>3))?.tallStaticsAt?.(x,y);
  for (const t of statics??[]) if (sealed(t,point)) return true;
  for (const t of tiles.dynamicTallsAt?.(x,y)??[]) if(sealed(t,point)) return true;
  return false;
}

// At a doorway sum only light that can reach the opening. Opposing
// beams cancel smoothly. Mixed light on the same side keeps its hue.
// Limit wall probes even in rooms full of candles.
function transmitted(door,lights,tiles,data) {
  let total=0,r=0,g=0,b=0,net=0,probes=0,flame=0;
  for(const light of lights){
    const dx=light.tileX-door.x,dy=light.tileY-door.y;
    const axis=door.alongX?dx:dy;
    const d2=dx*dx+dy*dy;
    if(!axis||Math.abs(light.tileZ-door.z)>8||d2>=25)continue;
    const strength=light.strength*Math.min(1,(25-d2)*.2)/(1+.08*d2);
    if(!(strength>.025))continue;
    if(++probes>8)break;
    const source={x:Math.round(light.tileX),y:Math.round(light.tileY),z:light.tileZ};
    if(acousticBarrier(door,source,tiles,data))continue;
    const color=light.color??0xffe6a8;
    net-=Math.sign(axis)*strength;
    total+=strength;
    flame+=(light.flame??0)*strength;
    r+=((color>>>16)&255)*strength;
    g+=((color>>>8)&255)*strength;
    b+=(color&255)*strength;
  }
  if(Math.abs(net)<.025)return null;
  const color=(Math.round(r/total)<<16)|(Math.round(g/total)<<8)|Math.round(b/total);
  return {sign:Math.sign(net),strength:Math.min(1,Math.abs(net)),color,flame:flame/total};
}

export function throughLight(door,p,lights,daylight,indoors,tiles,data,enhanced=false) {
  if(enhanced&&lights?.length){
    const beam=transmitted(door,lights,tiles,data);
    if(beam)return beam;
    lights=null;
  }
  const axis=door.alongX ? 'x' : 'y';
  let sign=0, strength=.025, color;
  for (const l of lights??[]) {
    const diff=(door.alongX?l.tileX:l.tileY)-door[axis];
    if (!diff || Math.abs(l.tileZ-door.z)>8) continue;
    const dx=l.tileX-door.x,dy=l.tileY-door.y;
    if (dx*dx+dy*dy>25) continue;
    const intensity=l.strength/(1+.08*(dx*dx+dy*dy));
    if (intensity<=strength || acousticBarrier(door,{x:l.tileX,y:l.tileY,z:l.tileZ},tiles,data)) continue;
    sign=-Math.sign(diff);
    strength=intensity;
    color=l.color;
  }
  if (!sign && daylight && indoors && !acousticBarrier(p,door,tiles,data)) {
    sign=Math.sign(p[axis]-door[axis]);
    strength=.72;
    color=0xffe6a8;
  }
  return sign ? {sign,strength,color} : null;
}

export function windowOpening(t,meta,p,wall) {
  if (!t || !meta || t.isRoof || t.sprite?.destroyed || t.sprite?.visible===false || t.sprite?.renderable===false ||
    (!(meta.flags & FLAG_WINDOW) && !/\bwindow\b|stained glass/i.test(meta.name??''))) return null;
  const {x,y,z}=t;
  const eastWest=Number(wall(x-1,y,t))+Number(wall(x+1,y,t));
  const northSouth=Number(wall(x,y-1,t))+Number(wall(x,y+1,t));
  const alongX=eastWest===northSouth ? Math.abs(x-p.x)>Math.abs(y-p.y) : northSouth>eastWest;
  return {x,y,z,alongX,glass:/stained|colored|coloured/i.test(meta.name??'')};
}

// Scenery is sorted alongside the world. Floors catch the light; figures
// crossing it and tree trunks in front of mist retain their original depth.
export class Fixtures {
  constructor(tiles) {
    this.tiles=tiles;
    this.beams=[];
    this.windows=[];
    this.mist=[];
    this.shade=[];
    this.nextDoor=0;
    this.nextMist=0;
  }
  stamp(pool,index,depth) {
    const g=pool[index]??(pool[index]=this.tiles.parent.addChild(new Graphics()));
    g.eventMode='none';
    g.zIndex=depth;
    g.visible=true;
    return g.clear();
  }
  // Paint only the foot of an exposed wall. Intersections receive a
  // second, shorter contact shadow. Roof cuts and door swings invalidate it.
  corners(p,tier,lights,enabled) {
    let used=0;
    const r=Math.min(tier.radius,10),cap=tier.id==='cinematic'?42:21;
    const wall=(x,y,t)=>blocked(this.tiles,x,y,t);
    const scan=entries=>{
      for(const t of entries??[]){
        if(used>=cap)break;
        if(!t.isWall||t.isOpenDoor||t.isTransparent||!t.sprite?.visible||t.sprite.renderable===false||t.sprite.destroyed||
          Math.abs(t.z-p.z)>5||Math.max(Math.abs(t.x-p.x),Math.abs(t.y-p.y))>r)continue;
        const along=wall(t.x+1,t.y,t)||wall(t.x-1,t.y,t);
        const across=wall(t.x,t.y+1,t)||wall(t.x,t.y-1,t);
        if(!along&&!across)continue;
        let level=world.lightLevel>15?.76:1;
        for(const a of lights??[]){
          if(Math.abs(a.tileZ-t.z)>8)continue;
          level=Math.min(level,1-.58*a.strength/(1+(t.x-a.tileX)**2+(t.y-a.tileY)**2));
        }
        const g=this.stamp(this.shade,used++,depthKey(t.x,t.y,t.z,LAYER_STATIC)-.04);
        g.position.set(worldToScreenX(t.x,t.y),worldToScreenY(t.x,t.y,t.z));
        g.rotation=along?Math.PI/4:-Math.PI/4;
        g.ellipse(0,0,20,9).fill({color:0x171421,alpha:level*.18});
        g.ellipse(0,0,16,5).fill({color:0x120f16,alpha:level*.24});
        if(along&&across)g.ellipse(0,0,7,17).fill({color:0x100e13,alpha:level*.22});
      }
    };
    if(enabled&&profile.get('experimental.enableShadows')!==false&&profile.get('experimental.shadowsStatics')!==false){
      scan(this.tiles._dynamicTallsInBox?.(p.x-r,p.y-r,p.x+r,p.y+r));
      const cx=p.x>>3,cy=p.y>>3;
      for(let d=0;d<=2&&used<cap;d++)for(let y=-d;y<=d;y++)for(let x=-d;x<=d;x++){
        if(Math.max(Math.abs(x),Math.abs(y))!==d)continue;
        const chunk=this.tiles.visuals?.get(((cy+y)<<16)|(cx+x));
        if(chunk?._active)scan(chunk._tallStatics);
      }
    }
    for(let i=used;i<this.shade.length;i++)this.shade[i].visible=false;
  }
  glazing(p,tier,lights,now,indoor,rain) {
    const {tiles}=this;
    const wall=(x,y,t)=>blocked(tiles,x,y,t);
    const enhanced=profile.get('video.enhanced2D')===true;
    const r=Math.min(11,tier.radius), cap=tier.id==='cinematic'?8:4;
    let used=0, count=0;
    const scan=entries=>{
      for (const t of entries??[]) {
        if (count>=cap) break;
        if (!t.id || Math.abs(t.z-p.z)>8 || Math.max(Math.abs(t.x-p.x),Math.abs(t.y-p.y))>r) continue;
        const opening=windowOpening(t,staticEntry(assets.tiledata,t.id),p,wall);
        if (!opening) continue;
        const daylight=world.lightLevel<9 && world.lastRegionKind!=='dungeon' && world.lastRegionKind!=='cave';
        const light=throughLight(opening,p,lights,daylight,indoor,tiles,assets,enhanced);
        if (!light) continue;
        const {alongX,z}=opening;
        const {sign,flame=0}=light;
        const power=Math.sqrt(Math.min(1,light.strength))*(rain?.48:1)*(1+flame*2.2);
        const drift=(world.sun?.skew||0)*sign*4+flame*sign*8;
        const scatter=enhanced?Math.min(.55,Math.abs(drift)*.15+(rain?.14:0)):0;
        // The three panes project onto separate floor tiles. Stop at
        // the first wall, even if an adjacent room is also sunlit.
        for(let i=1;i<=3;i++) {
          const x=t.x+(alongX?sign*i:0), y=t.y+(alongX?0:sign*i);
          if (blocked(tiles,x,y,t)) break;
          const g=this.stamp(this.windows,used++,depthKey(x,y,z,LAYER_STATIC)+.55);
          g.position.set(worldToScreenX(x,y),worldToScreenY(x,y,z));
          g.rotation=alongX?Math.PI/4:Math.PI*.75;
          if(enhanced)g.ellipse(0,drift*i,22,17+i*2).fill({color:light.color,alpha:power*(.091-i*.019)});
          const d=sign*15.56, width=6+i*.8, alpha=power*(.35-.085*i);
          g.ellipse(0,drift*i,20,width*2.35).fill({color:light.color,alpha:alpha*.26});
          for(let j=-1;j<=1;j++) {
            const a=j*width+drift*i, b=a+drift+.8*j;
            const color=opening.glass ? [0x98dafc,0xffcd85,0xf5a7c3][j+1] : light.color;
            g.poly([-d,a-width*.36,d,b-width*.4,d,b+width*.4,-d,a+width*.36],true)
              .fill({color,alpha});
            if(enhanced){
              // Penumbra widens away from the aperture, never crossing a blocked tile.
              const blur=width*(.43+.06*i+scatter*.27);
              g.poly([-d,a-blur,d,b-blur-.6,d,b+blur+.6,-d,a+blur],true)
                .fill({color,alpha:alpha*(.24+.17*scatter)});
            }
          }
          const mote=now*.0017+i*47+t.x+t.y;
          g.circle(12*Math.sin(mote),drift*i+7*Math.cos(mote*.7),.9).fill({color:0xfffae7,alpha:alpha*2.5});
        }
        count++;
      }
    };
    if ((indoor && world.lightLevel<9) || lights?.length) {
      scan(tiles._dynamicTallsInBox?.(p.x-r,p.y-r,p.x+r,p.y+r));
      for(let x=(p.x-r)>>3;x<=((p.x+r)>>3)&&count<cap;x++) for(let y=(p.y-r)>>3;y<=((p.y+r)>>3);y++) {
        const chunk=tiles.visuals?.get((y<<16)|x);
        if(chunk?._active) scan(chunk._tallStatics);
      }
    }
    this.windowSegments=used;
    for(let i=used;i<this.windows.length;i++) this.windows[i].visible=false;
  }
  tick(p,tier,lights,now,indoor,rain) {
    if (!tier.surfaces || !p) return this.clear();
    const rev=this.tiles._dynamicTallsRevision;
    if (this.revision!==rev || this.nextDoor<=now) {
      this.revision=rev;
      this.nextDoor=now+180;
      this.glazing(p,tier,lights,now,indoor,rain);
      let used=0;
      const r=Math.min(9,tier.radius);
      const enhanced=profile.get('video.enhanced2D')===true;
      this.corners(p,tier,lights,enhanced);
      const near=this.tiles._dynamicTallsInBox?.(p.x-r,p.y-r,p.x+r,p.y+r)??[];
      for (const t of near) {
        if(Math.abs(t.z-p.z)>8 || !t.id) continue;
        const door=openThreshold(t,assets);
        if (!door || blocked(this.tiles,door.x,door.y,door)) continue;
        const light=throughLight(door,p,lights,world.lightLevel<9,indoor,this.tiles,assets,enhanced);
        if(!light) continue;
        const {sign,color}=light;
        const strength=Math.sqrt(Math.min(1,light.strength))*(1+(light.flame??0)*1.8);
        const dx=door.alongX?sign:0, dy=door.alongX?0:sign;
        for(let i=0;i<3;i++) {
          const x=door.x+i*dx,y=door.y+i*dy;
          if(i && blocked(this.tiles,x,y,door)) break;
          const g=this.stamp(this.beams,used++,depthKey(x,y,door.z,LAYER_STATIC)+.5);
          g.position.set(worldToScreenX(x,y),worldToScreenY(x,y,door.z));
          g.rotation=door.alongX ? Math.PI/4 : Math.PI*.75;
          const s=sign*15.56, width=11+i*2;
          if(enhanced&&!i){
            for(const side of [-1,1])g.poly([-s,side*width,s,side*(width+2),s,side*(width+6),-s,side*(width+3)],true)
              .fill({color:0x191319,alpha:.31*strength});
          }
          if(enhanced)g.ellipse(0,0,21,width+7).fill({color,alpha:strength*(.12-i*.04)});
          g.poly([-s,-width,s,-width-2,s,width+2,-s,width],true)
            .fill({color,alpha:strength*(.29-i*.085)});
          g.poly([-s,-width*.4,s,-width*.5,s,width*.22,-s,width*.18],true)
            .fill({color,alpha:strength*(.14-i*.045)});
        }
        if(used>=18) break;
      }
      this.litSegments=used;
      for(let i=used;i<this.beams.length;i++) this.beams[i].visible=false;
    }
    if (this.nextMist>now) return;
    this.nextMist=now+90;
    let used=0;
    if (!indoor && (rain || world.lightLevel>7 || world.localWeather?.kind===2)) {
      const max=tier.id==='cinematic'?28:12;
      outer: for(const vis of this.tiles.visuals.values()){
        if(!vis._active || !vis._foliage?.length) continue;
        for(const leaf of vis._foliage) {
          if(!leaf.sprite.visible || Math.abs(leaf.x-p.x)>tier.radius || Math.abs(leaf.y-p.y)>tier.radius
            || Math.abs(leaf.z-p.z)>8 || ((leaf.x+leaf.y*3)&3)) continue;
          const phase=leaf.x*3.41+leaf.y*.35+now*.00037;
          const g=this.stamp(this.mist,used++,depthKey(leaf.x,leaf.y,leaf.z,LAYER_STATIC)-.1);
          g.position.set(worldToScreenX(leaf.x,leaf.y)+13*Math.sin(phase),worldToScreenY(leaf.x,leaf.y,leaf.z)-7);
          for(let j=0;j<4;j++) g.ellipse(6*j,Math.cos(j*2+phase)*3,29+6*j,6+j*2)
            .fill({color:0xbad8d9,alpha:.034});
          if(used>=max) break outer;
        }
      }
    }
    for(let i=used;i<this.mist.length;i++) this.mist[i].visible=false;
  }
  clear() {
    this.nextMist=this.nextDoor=this.litSegments=this.windowSegments=0;
    for(const g of this.shade) g.visible=false;
    for(const g of this.windows) g.visible=false;
    for(const g of this.beams) g.visible=false;
    for(const g of this.mist) g.visible=false;
  }
  destroy() {
    for(const g of [...this.beams,...this.mist,...this.windows,...this.shade]) g.destroy();
    this.beams.length=this.mist.length=this.windows.length=this.shade.length=0;
  }
}
