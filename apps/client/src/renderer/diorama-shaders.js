import { surfaceLight } from './diorama-surface-light.js';
import { surfaceFinishes } from './diorama-surface-finishes.js';
import { hairShader } from './diorama-hair-shader.js';
import { garmentShader } from './diorama-garment-shader.js';
// Both cameras use the same right/up/forward basis. The shadow camera has
// a stable world direction and travels with the loaded patch, not the mouse.
export const head = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2DArray;
precision highp sampler2DShadow;
const vec3 sun=vec3(-.691,.457,-.560);
uniform float night;
uniform float time;
uniform mat3 basis;
uniform vec3 eye;
uniform vec4 lens;
uniform sampler2DArray sheets;
uniform int immersed;
uniform vec3 anchor;
uniform int ghost;
uniform vec4 lamps[12];
uniform vec4 forges[4]; // real fireboxes in local space, negative power means absent
uniform float lampPower[12];
uniform vec4 signalRay;
uniform vec4 aurora; // sky gain, seed, meteor age (-1 when absent), eased time
uniform vec4 lodestar; // active crystal, world x / y / z and brightness
uniform int lightCount;
uniform int riding;
uniform vec3 grip;
uniform float cutawayY;
uniform vec4 flash;
uniform vec4 burst[4];
uniform vec3 burstTint[4];
uniform int burstCount;
uniform highp sampler2D terrainDetail;
uniform highp sampler2D footprints;
uniform vec4 trailCentre;
uniform vec4 air; // dungeon mood, ground wetness, snow cover, FX flash
uniform highp sampler2D cells;
uniform int cavern;
uniform float vistaRange;
uniform int economy;
uniform vec4 climate; // precipitation, snow, ground fog and sunset
uniform float gust;
uniform vec2 breeze;
uniform vec2 weatherDrift;
uniform vec2 uSeason;
uniform vec4 coats[8];
uniform int coatCount;
uniform float dayArc;
uniform vec4 ghostShip;
uniform float bolt;
vec4 cell(vec2 at){return textureLod(cells,(at+32.5)/64.,0.);}
vec4 terrainAt(vec2 at){return textureLod(terrainDetail,(at+32.5)/64.,0.);}
float coverHeight(float b){return b==0.?-1000.:(b*255.-128.)/7.;}
// Sample the upwind wall column, ignoring trees and low railings.
float exposure(vec3 p){
 if(economy!=0||gust==0.)return 1.;
 vec4 obstruction=terrainAt(p.xz-breeze*1.28);
 float top=coverHeight(obstruction.g);
 return obstruction.b>.52&&top<=cutawayY?.16+.84*smoothstep(-.32,.37,p.y-top):1.;
}
float breezePulse(vec3 wp){
 return .64+.36*sin(time*1.72-dot(wp.xz,vec2(.74,.43)));
}
float pressure(vec3 p){
 vec2 at=(p.xz-trailCentre.xy)*trailCentre.w+.5;
 if(trailCentre.z<.5||max(abs(at.x-.5),abs(at.y-.5))>.498)return 0.;
 vec2 stamp=textureLod(footprints,at,0.).rg;
 if(stamp.r<.028)return 0.;
 float y=coverHeight(stamp.g/stamp.r);
 return stamp.r*(1.-smoothstep(.19,.57,abs(p.y-y)));
}
vec3 caveLight(){
 if(air.x>4.5)return vec3(.067,.186,.235);
 if(air.x>3.5)return vec3(.152,.128,.189);
 if(air.x>2.5)return vec3(.297,.091,.045);
 if(air.x>1.5)return vec3(.086,.206,.166);
 return vec3(.111,.16,.223);
}
vec3 mistColour(){
 vec3 daylight=mix(vec3(.475,.545,.547),vec3(.86,.43,.236),climate.w);
 daylight=mix(daylight,vec3(.454,.535,.581),climate.z);
 return mix(daylight,vec3(.07,.122,.177),night)+vec3(.69,.85,1.)*bolt;
}
float distanceFog(float d){
 float fog=.31*smoothstep(3.,34.,d)+.69*smoothstep(max(25.,vistaRange*.53),vistaRange*.975,d);
 return min(1.,fog+.154*climate.x*smoothstep(8.,44.,d));
}
float noise2(vec2 uv);
vec3 hills(vec3 v){
 if(vistaRange>0.)return mistColour();
 vec2 s=normalize(v.xz+vec2(.0001));
 float h=v.y;
 vec3 fog=mistColour();
 vec3 c=fog;
 float farPeak=.021+noise2(s*5.)*.122+.033*noise2(s*16.)+.011*noise2(s*54.);
 float slope=.011+.072*noise2(s*6.4)+.021*noise2(s*23.)+.009*noise2(s*145.);
 float trees=.004+.03*noise2(s*17.)+.017*noise2(s*512.);
 vec3 pine=mix(vec3(.151,.236,.214),vec3(.033,.073,.105),night);
 c=mix(c,pine,(1.-smoothstep(farPeak-.003,farPeak,h))*.21);
 c=mix(c,pine,(1.-smoothstep(slope-.002,slope,h))*.31);
 c=mix(c,pine,(1.-smoothstep(trees-.002,trees,h))*.49);
 return mix(fog,c,smoothstep(-.032,.036,h)*(1.-.72*climate.z));
}
vec3 projectSun(vec3 p){
 vec3 r=normalize(cross(sun,vec3(0.,1.,0.)));
 return vec3(dot(p,r)/32.,dot(p,cross(r,sun))/32.,-dot(p,sun)/64.);
}
vec4 project(vec3 p){
 vec3 v=transpose(basis)*(p-eye);
 return vec4(v.xy*lens.xy+vec2(0.,lens.z*v.z),v.z*1.0008-.105,v.z);
}
float noise2(vec2 uv) {return textureLod(sheets,vec3(uv/256.,0.),0.).r;}
// Project the curtain onto a distant, folded sheet. The lower edge and
// drift are shared with the water reflection. No extra framebuffer.
vec3 polarBand(vec3 v, float layer, bool detail) {
 float h=v.y;
 vec2 az=v.xz*inversesqrt(dot(v.xz,v.xz)+.001);
 float north=smoothstep(-.23,.73,-az.y);
 float t=aurora.w*.087+layer*7.9;
 float s=az.x*(1.12-.14*layer)+.052*az.y+aurora.y*.43+.12*h;
 float fold=noise2(vec2(s*5.2+t*.27,31.8+t*.21));
 float w=s+.072*fold+.028*sin(14.*s+t*1.6)+.049*(h-.3)*sin(3.*s+t);
 float detailFold=noise2(vec2(w*21.6-t*.41,17.4+t*.29));
 float base=.246+.124*layer+.084*sin(w*5.3+t)+.052*sin(w*13.2-t)
          +.118*(fold-.5)+.058*(detailFold-.5);
 float rise=h-base;
 float fine=detail?noise2(vec2(w*197.+detailFold*2.7-t,12.76+t*.293)):.5;
 float beam=detail?noise2(vec2(w*84.+detailFold*2.1+t*.91,7.53+t*.39)):.5;
 float ribbon=.33+.52*detailFold+.89*beam*fine;
 float front=smoothstep(-.041,.013,rise)*exp2(-max(0.,rise)*(8.3-3.85*beam));
 float hem=exp2(-abs(rise)*46.);
 vec3 colour=mix(vec3(.048,.89,.451),vec3(.028,.581,.666),smoothstep(.0,.148,rise+layer*.061));
 colour=mix(colour,vec3(.526,.175,.84),smoothstep(.094,.289,rise+.047*layer));
 float contrast=.48+.31*sin(s*9.1+t)+.26*fold;
 float fade=north*smoothstep(.058,.186,h)*(1.-smoothstep(.54,.91,h));
 return fade*contrast*(colour*front*ribbon+vec3(.159,.66,.42)*hem*.34);
}
vec3 distantWater(vec3 wp,vec3 ray){
 float a=noise2(wp.xz*vec2(2.1,8.5)+vec2(.13,.41)*time)-.5;
 float b=noise2(wp.zx*vec2(3.1,11.3)-vec2(.57,.11)*time)-.5;
 vec3 n=normalize(vec3(a*.21,1.,b*.32));
 vec3 sky=mistColour()*(.61+.28*a+.16*b);
 vec3 tint=mix(vec3(.045,.209,.231),vec3(.014,.071,.089),night);
 float rim=1.-clamp(-dot(ray,n),0.,1.);
 vec3 water=mix(tint,sky,.31+.37*rim);
 float glimmer=pow(max(0.,dot(reflect(ray,n),normalize(sun-vec3(0.,.32*climate.w,0.)))),98.);
 return water+vec3(.76,.64,.41)*glimmer*(1.-night);
}
// Cliff strata follow the measured gradient on both sides of the
// streamed boundary. Preserve the land tile and its exact collision Z.
vec3 exposedRock(vec3 albedo,vec3 wp,float slope,float wear){
 vec2 rock=vec2(wp.x+wp.z*.82,wp.y);
 float wash=noise2(rock*vec2(.774,1.43));
 float vein=noise2(rock*vec2(1.11,7.23)+vec2(.61*wash,1.44*wear));
 float breakage=.29*wash+.47*vein+.24*noise2(rock*21.31);
 vec3 stone=mix(vec3(.147,.130,.112),vec3(.704,.658,.551),breakage);
 float seam=sin(.273*rock.x+wp.y*12.32+wash*4.77);
 stone*=.74+.28*smoothstep(-.92,-.47,seam);
 return mix(albedo,stone,(1.-smoothstep(.41,.84,slope+.18*(wear-.5)))*.91);
}
float hedge(vec3 pos){
 vec2 uv=vec2(pos.x+pos.z*.745,pos.y+.4*pos.z);
 return .52*noise2(uv*13.)+.30*noise2(uv*34.)+.18*noise2(uv*4.6);
}
vec3 grade(vec3 v){
 v=max(v,vec3(0.));
 float grey=dot(v,vec3(.277,.616,.107));
 v=mix(vec3(grey),v,.87+.08*night);
 v=(v*(1.68*v+.345))/(v*(1.40*v+.69)+.259);
 v+=vec3(.013,.021,.022)*(1.-min(grey*2.,1.));
 if(ghost==1)v=vec3(dot(v,vec3(.299,.587,.114)))*vec3(.90,.96,1.);
 return v;
}`;
export const depthVertex =
  head +
  `
layout(location=0) in vec3 position;
layout(location=2) in vec3 material;
out vec3 local;
flat out int kind;
void main(){ local=position;kind=int(material.z+.5);gl_Position=vec4(projectSun(position),1.); }`;
export const depthFragment =
  head +
  `
in vec3 local;
flat in int kind;
void main(){if(local.y>cutawayY || ((kind==19||kind==45) && hedge(local+anchor)<.455))discard;}`;
export const solidVertex =
  head +
  `
layout(location=0) in vec3 position;
layout(location=1) in vec3 base;
layout(location=2) in vec3 material;
out vec3 p;
out vec3 tint;
out vec2 skin;
out vec3 smoothDirection;
flat out int kind;
vec3 unpackDirection(float code){
 vec2 f=vec2(mod(code,256.),floor(code/256.))*(2./255.)-1.;
 vec3 d=vec3(f,1.-abs(f.x)-abs(f.y));
 if(d.z<0.)d.xy=(1.-abs(f.yx))*mix(vec2(-1.),vec2(1.),step(vec2(0.),f));
 return normalize(d);
}
void main(){
 p=position;
 if(riding==1) p=eye + basis[0]*position.x + vec3(0.,position.y,0.) + vec3(-basis[0].z,0.,basis[0].x)*position.z;
 if(riding==2) p=eye+basis*vec3((position.xy+grip.xy)*grip.z,position.z);
 kind=int(material.z+.5);
 skin=material.xy;
 bool skinned=kind==26||kind==27||kind==38||kind==39||kind==41;
 tint=skinned?base:base*material.x;
 bool canvas=kind==46||kind==47;
 if(canvas){
   skin.y+=kind==47?64.:44.;
   tint=base;
   kind=15;
 }
 // Negative blue on a skinned mesh holds 8b colour above 16b direction.
 // Rigid meshes have a free material.y channel. Unmarked vertices use
 // the original flat face normal, including hard edges on architecture.
 smoothDirection=vec3(0.);
 float code=-(skinned?base.b:material.y)-1.;
 if(kind==34){
   vec3 wp=p+anchor;
   float wave=sin(time*2.88+wp.x*3.49+wp.y*4.32+wp.z*1.17);
   float pull=gust*code*exposure(p)*breezePulse(wp);
   p.xz+=(breeze*(.118+.045*wave)+vec2(-breeze.y,breeze.x)*.102*wave)*pull;
   p.y+=.023*(1.+wave)*pull;
   kind=15;
 }else if(kind==35){
   if(code>0.){
     vec3 wp=p+anchor;
     float bend=pressure(p-vec3(0.,code,0.));
     float sway=sin(wp.x*1.56+wp.z*1.65+time*2.02)+.42*sin(time*3.54+wp.z*6.33);
     p+=vec3(.52,-.79,.21)*bend*code;
     p.xz+=breeze*code*exposure(p)*.18*gust*(.48*sway+breezePulse(wp));
   }
   kind=10;
 }else if(code>=0.){
   if(skinned){
     tint.b=floor(code/65536.)/255.;
     code=mod(code,65536.);
   }
   vec3 d=unpackDirection(code);
   if(riding==1)d=basis[0]*d.x+vec3(0.,d.y,0.)+vec3(-basis[0].z,0.,basis[0].x)*d.z;
   if(riding==2)d=basis*d;
   smoothDirection=d;
 }
 if(!skinned && material.y>=30. && material.y<=33. && gust>0.){
   bool alongZ=material.y>=32.;
   float chain=material.y-(alongZ?32.:30.);
   vec2 pivot=round(p.xz+anchor.xz+(alongZ?vec2(0.,.312):vec2(-.312,0.)));
   float phase=time*2.91+dot(pivot,vec2(.818,.471));
   float swing=(.064*sin(phase)+.027*sin(.59*phase))*min(gust,1.87)*chain;
   p.xz+=(alongZ?vec2(1.,0.):vec2(0.,1.))*swing;
   p.y+=swing*swing*.48;
 }
 bool wreck=material.y>=60.&&material.y<=62.;
 if(!skinned && (canvas||wreck||material.y>=20.&&material.y<=22.) && gust>0.){
   // The live hull stream stays immutable. Follow the same long water
   // swell on every fitting and give only free sail edges a short gust.
   vec2 sea=p.xz+anchor.xz;
   float lift=sin(time*1.38+dot(sea,vec2(.124,.096)))+.41*cos(time*1.82+dot(sea,vec2(-.274,.208)));
   p.y+=lift*(.017+.017*min(gust,2.));
   float line=wreck?material.y-40.:material.y;
   if(line>21.||canvas){
     float loose=canvas?sin(material.y*3.141593)*(.88-.38*material.x*material.x):line-21.;
     p.xz+=breeze*(.113+.059*sin(time*2.35+p.y*.92))*loose*min(gust,1.7);
     p.y+=loose*.047*sin(time*3.63+p.y*.54+sea.x)*gust;
   }
 }
 if(kind==45){kind=19;skin.x=-1.;}
 if(kind==19 || kind==10&&material.z<11.){
   vec3 wp=p+anchor;
   float wind=sin(time*1.72+wp.x*.74+wp.z*.43)+.55*sin(time*2.7+wp.y*2.+wp.z*1.37);
   float rise=clamp((p.y-coverHeight(terrainAt(p.xz).r))*.19,0.,1.);
   float giving=mix(.16,1.32,rise)*(kind==19?.081:.034);
   p.xz+=breeze*gust*exposure(p)*(breezePulse(wp)+.38*wind)*giving;
   if(kind==19)p.y+=giving*.197*gust*wind;
 }
 if(kind==2&&gust>0.&&economy==0){
   vec2 wave=(p+anchor).xz;
   float swell=sin(dot(wave,vec2(1.46,.697))+time*1.54);
   bool inland=true;
   for(int i=0;i<4;i++){
     vec4 shore=cell(p.xz+vec2(i<2?-.166:.166,(i&1)==0?-.166:.166));
     if(int(shore.r*255.+.5)!=2||shore.a>.015)inland=false;
   }
   // A static sea tile can share its high corner with the sloping
   // harbour bed. Keep troughs above that corner, including in storms.
   float lift=.511+.328*(swell+.51*cos(dot(wave,vec2(-.841,1.63))+time*2.16));
   if(inland)p.y+=(.033+.017*gust)*lift-.004;
 }
 gl_Position=project(p);
 if(immersed==0 && (kind==24 || kind==25))gl_Position=vec4(0.,0.,2.,1.);
}`;
// An unlit placement pass keeps valid/erase colours legible at night.
// The main material shader and depth-only shadow pass stay unchanged.
export const placementFragment =
  head +
  `
in vec3 p;
in vec3 tint;
out vec4 colour;
void main() {
  vec3 n=normalize(cross(dFdx(p),dFdy(p)));
  if(p.y>cutawayY)discard;
  float facing=abs(dot(n,normalize(eye-p)));
  float rim=1.-smoothstep(.02,.48,facing);
  vec3 base=tint*(.81+.19*abs(n.y)) + vec3(.08)*rim;
  colour=vec4(base,.36+.17*rim);
}`;
export const solidFragment =
  head +
  surfaceFinishes +
  `
uniform sampler2DShadow shadowMap;
uniform sampler2DArray occlusion;
uniform float slices[12];
uniform highp sampler2D contact;
uniform vec2 approach; // distance to the avatar, original eye elevation
uniform int shadows;
#ifdef RIG_PASS
in vec2 rigUV;
in vec3 localPoint;
flat in int detailSurface;
flat in int dyeRegion;
uniform vec4 dye;
uniform sampler2D skinMap;
uniform vec3 finishParams;
#endif
in vec3 p;
in vec3 tint;
in vec2 skin;
in vec3 smoothDirection;
flat in int kind;
out vec4 colour;

#ifdef RIG_PASS
// Two slices of the existing noise sheet yield a continuous volume.
// A 3D coat has no UV seam down the throat or behind a moving knee.
float coatNoise(vec3 v){
 vec2 p=v.xy+floor(v.z)*vec2(37.,73.);
 float z=fract(v.z);
 return mix(noise2(p),noise2(p+vec2(37.,73.)),z*z*(3.-2.*z));
}
#endif
float visibility(vec3 n){
 if(shadows==0)return 1.;
 vec3 at=projectSun(p+n*.025)*.5+.5;
 if(any(greaterThan(abs(at.xy-.5),vec2(.495))))return 1.;
 float stepSize=1./float(textureSize(shadowMap,0).x);
 at.z-=.00017+.00042*(1.-max(0.,dot(n,sun)));
 if(economy==1)return texture(shadowMap,at);
 vec2 o=vec2(.73,.41)*stepSize;
 float a=texture(shadowMap,at+vec3(o,0.));
 a+=texture(shadowMap,at-vec3(o,0.));
 a+=texture(shadowMap,at+vec3(o.y,-o.x,0.));
 a+=texture(shadowMap,at-vec3(o.y,-o.x,0.));
 return a*.25;
}
vec3 soilTint(int id){
 if(id==12)return vec3(.408,.485,.194);
 if(id==22)return vec3(.738,.605,.383);
 if(id==11||id==21)return vec3(.485,.457,.393);
 if(id==13)return vec3(.794,.833,.871);
 if(id==2||id==23)return vec3(.155,.222,.132);
 return vec3(.47,.344,.222);
}
// Sample a neighbouring material in its own world projection. Preserve
// the installed pack's grain and tint on both sides of the transition.
vec3 vergeTone(int id,vec2 wp,float lod,float grit){
 vec3 soil=soilTint(id)*(.76+.41*grit);
 if(economy!=0||id==13||id==2||id==23)return soil;
 int layer=id==11?5:id==12?6:id==22?9:8;
 vec2 uv=wp*(id==11?vec2(.45,.475):id==12?vec2(.39):id==22?vec2(.35):vec2(.38));
 vec4 detail=textureLod(sheets,vec3(uv,layer),lod);
 return soil*(.24+.913*detail.r)*vec3(1.+.42*(detail.b-.5),1.+.38*(1.-detail.a),1.-.53*(detail.b-.5));
}
float channelDepth(vec4 sampleAt,float fallback){
 int id=int(sampleAt.r*255.+.5);
 return id==2?sampleAt.g:id==0?fallback:0.;
}
// Trace a few columns of the visible terrain field. This also reflects
// silhouettes outside the camera, without a second world pass. The field
// deliberately omits characters, mobile lights and small objects.
${surfaceLight}
${garmentShader}
${hairShader}
vec3 reflectedWorld(vec3 ray,float range){
 if(cavern==1)return caveLight()*.58;
 vec3 sky=mistColour()*(.83+.18*max(0.,ray.y));
 if(economy==1||range>15.||ray.y<-.08)return sky;
 vec3 reflected=sky;
 float reach=.78;
 for(int i=0;i<6;i++){
   vec3 q=p+ray*reach;
   vec4 hit=terrainAt(q.xz);
   float top=coverHeight(hit.g);
   if(hit.b>.1&&top>q.y&&q.y>=coverHeight(hit.r)-.065&&top<=cutawayY+.08){
     vec3 tint=hit.b<.47?vec3(.149,.239,.176):hit.b<.66?vec3(.413,.286,.22):vec3(.415,.424,.393);
     tint*=1.-night*.81;
     if(hit.b>.84){
       float elevation=top-q.y;
       tint+=vec3(1.3,.731,.239)*(.21+.79*night)*smoothstep(.41,.82,elevation)*(1.-smoothstep(2.,2.33,elevation));
     }
     reflected=mix(sky,tint,(1.-smoothstep(.5,11.,reach))*.89);
     break;
   }
   reach=reach*1.438+.184;
 }
 return mix(reflected,sky,smoothstep(8.,15.,range));
}
void main(){
 vec3 n=normalize(cross(dFdx(p),dFdy(p)));
 if(p.y>cutawayY && riding==0)discard;
  if(optics.y==2.&&(p.y<optics.x+.035||kind==2||kind==23))discard;
 vec3 view=normalize(eye-p);
 if(dot(smoothDirection,smoothDirection)>.04){
   vec3 d=normalize(smoothDirection);
   // The geometry is double sided. Pick the hemisphere of the visible
   // triangle, not the winding order of the generating primitive.
   n=kind==10||kind==19||dot(d,n)>=0.?d:-d;
 }
 float range=length(eye-p);
 // Fade through a roof or a tree between the isometric and eye cameras.
 // Ground near the bottom of the screen can be closer than the avatar.
 // Never cut below the player's gaze when the camera rises above them.
 float lift=approach.x;
 // Projected camera travel is not atmosphere between the avatar and
 // the street. Preserve the true eye distance for occlusion and specular.
 float fogRange=max(0.,range-lift);
 if(lift>.55 && p.y>approach.y && range<lift-.48){
   vec2 axis=gl_FragCoord.xy/lens.w-vec2(lens.y/lens.x,1.)*.5;
   float tunnel=smoothstep(.55,2.2,lift)*(.58+.16*smoothstep(.3,1.8,lift-range));
   if(length(axis)<tunnel)discard;
 }
 vec3 wp=p+anchor;
 vec3 albedo=tint;
 float phantom=0., crestGlow=0.;
 #ifndef RIG_PASS
 if(ghostShip.w>0. && skin.y>59.5 && skin.y<66. && (kind==3||kind==15||kind==16)){
   phantom=ghostShip.w;
   if(skin.y>63.5){
     vec2 uv=vec2(skin.x,skin.y-64.);
     float fray=noise2(vec2(uv.x*27.,.23));
     if(uv.y<.164*pow(fray,3.) || (fray>.66 && noise2(uv*vec2(12.,8.))>.774))discard;
     vec2 q=vec2(uv.x*.67,uv.y-.548);
     float dist=length(q);
     float ray=pow(abs(cos(4.*atan(q.y,q.x+.00001))),7.);
     float edge=abs(dist-.25);
     float star=1.-smoothstep(.059+.148*ray,.074+.149*ray,dist);
     float ring=1.-smoothstep(.004,.016,edge);
     float hem=1.-smoothstep(.011,.026,1.-abs(uv.x));
     float fold=cos(.644*sin(13.*uv.y)+uv.x*27.);
     float weathering=noise2(uv*vec2(27.,5.));
     float sail=.65+.346*weathering+.204*fold+.19*noise2(uv*99.);
     float seam=1.-smoothstep(.007,.03,abs(fract(uv.x*4.+.5)-.5));
     crestGlow=max(max(ring,star*.83),hem*.49)*sail*(.68+.26*weathering);
     albedo=mix(albedo,vec3(.033,.171,.172)*sail*(1.-.39*seam),phantom);
   }else if(kind==15 && skin.y>60.5){
     float nap=noise2(wp.zy*vec2(15.,2.));
     albedo=mix(albedo,vec3(.126,.28,.234)*(.53+.58*nap),phantom);
   }
 }
 #endif
#ifdef RIG_PASS
 if(all(greaterThanEqual(rigUV,vec2(0.)))){
   vec4 texel=texture(skinMap,rigUV);
   if(texel.a<.5)discard;
   albedo*=texel.rgb;
 }
 // Apply the server hue after sampling the atlas. A dye replaces chroma
 // without multiplying two opposing colors into a near-black surface.
 bool fitting=detailSurface==1||detailSurface==3||detailSurface==16||detailSurface==18;
 bool trim=(dye.w==26.||dye.w==27.)&&(detailSurface==0||detailSurface==17);
 if(dye.w==0.)albedo*=dye.rgb;
  else if(dyeRegion==1||(dyeRegion==0&&!trim&&(!fitting||detailSurface==int(dye.w)))){
   float value=.44*max(max(albedo.r,albedo.g),albedo.b)+dot(albedo,vec3(.15,.32,.09));
   float mask=clamp((value-.035)*12.,0.,1.);
    if(detailSurface==0&&dyeRegion!=1)mask*=clamp((1.-value)*6.,0.,1.);
   vec3 paint=dye.rgb*(.26+value*1.12)+value*value*(18./255.);
   albedo=clamp(mix(albedo,paint,mask),0.,1.);
 }
#endif
 if(kind==19){
   float threshold=.455;
   #ifndef RIG_PASS
   if(skin.x<0.)threshold+=.56*smoothstep(4.5,8.35,range);
   #endif
   if(hedge(wp)<threshold)discard;
 }
 if(optics.y==2.){
    vec3 c=albedo*(.48+.38*abs(dot(n,sun)))*(1.-night*.78);
    if(kind==1||kind==18)c=albedo*1.35;
    for(int i=0;i<12;i++){
      if(i>=lightCount)break;
      vec3 l=lamps[i].xyz-p;
      if(lamps[i].w>=0.)c+=abs(lampPower[i])*albedo*vec3(.95,.55,.16)/(1.+dot(l,l));
    }
    colour=vec4(c,1.);
    return;
  }
  vec3 absn=abs(n);
 bool floorFace=absn.y>.65;
 vec2 uv=floorFace?wp.xz:vec2(absn.x>absn.z?wp.z:wp.x,-wp.y);
 vec2 raw=uv;
 if(riding!=0)raw=uv=(p-eye).xy+(p-eye).z*vec2(.737,.319);
 bool armour=kind==38||kind==39;
 if(armour||kind==41)raw=uv=skin;
 if(kind==41&&economy==0&&range<5.)albedo*=hairPigment(skin);
#ifdef RIG_PASS
 // Grain follows the bind pose, including through turns and world rebases.
 raw=uv=skin+vec2(.082*localPoint.y,.13*localPoint.z-.081*localPoint.x);
#endif
 vec3 tangent=floorFace||absn.x<=absn.z?vec3(1.,0.,0.):vec3(0.,0.,1.);
 vec3 bitan=floorFace?vec3(0.,0.,1.):vec3(0.,-1.,0.);
 // Retire high frequency grit once it falls below a screen pixel. The
 // world-space phase remains unchanged across streamed scene boundaries.
 vec2 footprint=fwidth(raw);
 float fine=1.-smoothstep(.009,.058,max(footprint.x,footprint.y));
 float grit=mix(.5,noise2(raw*67.),fine);
 float coast=noise2(raw*.68+vec2(.51,7.));
 float wear=.48*coast+.31*noise2(raw*3.1)+.21*noise2(raw*11.);
 int layer=0;
 float rise=.66;
 float finish=1.;
 float runoff=-1.;
#ifndef RIG_PASS
 if((kind==3||kind==4)&&skin.y>=1.&&skin.y<=7.)finish=skin.y;
 if(skin.y>107.999 && skin.y<148. && (kind==3||kind==4||kind==5||kind==8)) {
   finish=floor((skin.y-99.99)*.125);
   runoff=max(0.,skin.y-100.-8.*finish);
 }
#endif
 if(kind==3){
   layer=1;
   uv*=finish>5.5?vec2(.081,.426):finish>3.5?vec2(.131,.402):vec2(.185,.39);
 }
 if(kind==20){
   // The bark follows the trunk through bends. Cross-fade projections
   // around the circumference instead of swapping planes at 45 degrees.
   vec2 cuts=wp.xz*21.+vec2(.86*noise2(wp.xy*2.),.76*noise2(wp.zy*2.));
   vec2 grooves=vec2(noise2(vec2(cuts.x,wp.y*2.6)),noise2(vec2(cuts.y,wp.y*2.6)));
   float bark=mix(grooves.x,grooves.y,smoothstep(.22,.86,absn.x));
   albedo*=vec3(.92,.9,.84)*(.45+.93*bark+.24*grit);
   n=normalize(n+vec3(grooves.x-.5,.09*(bark-.5),grooves.y-.5)*.53);
 }
 if(kind==4){
   layer=2;
   uv*=vec2(finish>2.5?.329:finish>1.5?.28:.46, floorFace?.46:.46666667);
 }
 if(kind==8){layer=3;uv*=vec2(.48,floorFace?.44:.46666667);}
 if(kind==6||kind==7){layer=4;uv*=vec2(.42,.38);}
 if(kind==11){layer=5;uv=uv*vec2(.45,.475)+vec2(coast-.5,wear-.5)*.022;}
 if(kind==12){layer=6;uv=uv*.39+vec2(coast,wear)*.053;}
 if(kind==21 || kind==24){layer=7;uv=uv*.33+vec2(wear,coast)*.084;}
 if(kind==25){layer=2;uv*=.52;}
 if(kind==14||kind==23){layer=8;uv=uv*.38+vec2(wear,coast)*.036;}
 if(kind==22){layer=9;uv=uv*.35+vec2(coast,wear)*.023;}
 if(layer>0){
   if(economy==0&&fine>.1&&(kind==3||kind==4||kind==8||kind==11)){
      vec2 relief=vec2(dot(view,tangent),dot(view,bitan));
      float reliefHeight=texture(sheets,vec3(uv,layer)).g;
      uv+=relief*(reliefHeight-.54)*fine*(kind==3?.003:.009);
    }
    vec4 tex=texture(sheets,vec3(uv,layer));
   rise=tex.g;
   if(economy==0){
     vec2 stepUv=vec2(1./float(textureSize(sheets,0).x),0.);
     vec2 slope=vec2(texture(sheets,vec3(uv+stepUv,layer)).g,texture(sheets,vec3(uv+stepUv.yx,layer)).g)-tex.gg;
     float strength=kind==21?1.98:kind==12?1.04:kind==4||kind==11?2.45:1.65;
     n=normalize(n-(tangent*slope.x+bitan*slope.y)*strength);
   }
   albedo*=kind==3?.30+.91*tex.r:.128+1.142*tex.r;
   albedo*=vec3(1.+.42*(tex.b-.5),1.+.38*(1.-tex.a),1.-.53*(tex.b-.5));
   // Keep courses aligned. Vary fired clay, stone and grain by individual
   // units in world space with a soft transition through mortar.
   if(economy==0&&fine>.01&&layer<=5){
     vec2 grid=layer==1?vec2(2.,8.):layer==2?vec2(4.,6.):layer==3?vec2(6.,12.):
       layer==4?vec2(6.,9.):vec2(6.,7.);
     vec2 block=uv*grid;
     block.x+=.5*mod(floor(block.y),2.);
     vec2 edge=abs(fract(block)-.5);
     float body=1.-smoothstep(.38,.5,max(edge.x,edge.y));
     float tone=noise2(floor(block)*vec2(7.,19.)+.5)-.5;
     float grain=layer==1?.038*sin(raw.x*3.1+raw.y*91.+coast*7.):0.;
     albedo*=1.+fine*body*(tone*vec3(.39,.306,.19)+grain);
   }
   if(economy==0&&finish>5.5){
     // Keep the installed timber grain while replacing its short end joints.
     albedo=mix(albedo,tint*(.4+.71*tex.r),.56)*dockBoards(raw,fine,grit);
   }else if(economy==0&&finish>1.5&&fine>.02){
     if(finish<2.5){
       // Marble seams follow a slowly warped diagonal through each slab.
       float vein=noise2(raw*vec2(.83,1.24)+wear*.425);
       float line=abs(sin(raw.x*4.34+raw.y*2.39+vein*6.92+.84*coast));
       albedo*=1.-fine*vec3(.225,.151,.093)*(1.-smoothstep(.0,.165,line));
     }else if(finish<3.5){
       float strata=noise2(raw*vec2(.79,19.71)+coast*.471)-.5;
       albedo*=1.+fine*vec3(.153,.216,.247)*strata;
     }else if(finish<4.5){
       float bark=noise2(raw*vec2(.946,43.72)+wear*.518);
       albedo*=1.+fine*.274*(bark-.5);
     }else{
       vec2 reeds=(raw.xy+vec2(.643,-.613)*raw.yx)*51.;
       albedo*=1.+fine*.137*sin(reeds.x)*sin(reeds.y);
     }
   }
   // Broad deposits across many masonry courses mask repetition without
   // fracturing the alignment of the joints at tile boundaries.
   if(kind==4 || kind==8 || kind==11 || kind==25){
     float deposit=noise2(raw*vec2(.186,.25));
     float rim=smoothstep(.34,.59,rise);
     albedo*=mix(vec3(.74,.805,.85),vec3(1.235,1.176,1.02),deposit);
     albedo*=.84+.16*rim;
   }
 }else if(kind==5||kind==13){
   albedo*=.94+.09*noise2(uv*40.)+.035*noise2(uv*3.);
 }
 float damp=1.-smoothstep(.20,.62,wear);
 if((kind==6||kind==7)&&economy==0&&range<19.){
   // Follow the fall line of each real roof pitch. Stagger the joints
   // across courses and roll the underside edge into a narrow shadow.
   vec2 axis=absn.x>absn.z?wp.zx:wp.xz;
   vec2 course=axis*vec2(4.2,3.8);
   course.x+=.5*mod(floor(course.y),2.);
   float joint=fract(course.y);
   float lip=1.-smoothstep(.0,.137,joint);
   float clay=noise2(floor(course)+vec2(.17,.61));
   float curl=sin(fract(course.x)*6.2832);
   if(kind==7){
     float straw=noise2(axis*vec2(46.,2.8));
     albedo*=.693+.59*straw+.092*wear;
   }else{
     float cover=1.-smoothstep(10.,19.,range);
     albedo*=1.+cover*(.256*(clay-.5)-.166*lip-.071*curl);
     n=normalize(n+vec3(curl,0.,lip-.47)*(.076*cover));
   }
 }
 if(kind==3){
   float grain=noise2(raw*vec2(2.4,49.)+vec2(.3,noise2(raw*2.1)*.86));
   float sunwash=smoothstep(.55,.88,coast*.55+.45*wear);
   albedo*=mix(vec3(1.),vec3(1.16,1.19,1.26),sunwash);
   albedo*=(.748+.252*smoothstep(.3,.48,rise))*(1.+.35*(grain-.5)*fine);
 }
 vec4 ground=cell(p.xz);
 float cover=coverHeight(ground.b);
 float sheltered=cover<=cutawayY?smoothstep(.04,.31,cover-p.y):0.;
 float wet=air.y*(1.-sheltered);
 if(runoff>=0. && !floorFace && economy==0 && range<15.) {
   float below=mod(runoff,4.);
   float spill=noise2(raw*vec2(16.7,.76)+vec2(.06,.172));
   float drip=smoothstep(.35,.8,spill+.114*grit)*(1.-smoothstep(.045,.79,below));
   float sill=runoff<4.?1.-smoothstep(.03,.155,abs(abs(fract(raw.x+.5)-.5)-.35)):0.;
   float streak=(.72*drip+.28*sill)*(1.-smoothstep(10.,15.,range));
   albedo*=1.-streak*(.17+.28*air.y)*vec3(1.,.87,.94);
 }
 float bed=coverHeight(terrainAt(p.xz).r);
 float aboveBed=p.y-bed;
 bool walking=floorFace&&n.y>.65&&(kind==3||kind==4||kind==8||kind==11||kind==12||kind==13||kind==14||kind==21||kind==22||kind==23);
 float snow=walking?air.z*(1.-sheltered)*smoothstep(.67,.921,absn.y):0.;
 // Dry G stores a cardinal-neighbour mask computed by the scenery worker.
 if(walking && ground.g>0. && abs(aboveBed)<.61 && kind==int(ground.r*255.+.5)){
   int mask=int(ground.g*255.+.5);
   vec2 edge=fract(p.xz+.5)-.5;
   vec2 signEdge=sign(edge);
   vec2 disturbance=(vec2(wear,coast)-.5)*.226+.15*(grit-.5);
   vec2 fade=smoothstep(vec2(.161),vec2(.83),abs(edge)+signEdge*disturbance);
   if((mask&(edge.x>0.?2:1))==0)fade.x=0.;
   if((mask&(edge.y>0.?8:4))==0)fade.y=0.;
   if(max(fade.x,fade.y)>.005){
     float lod=clamp(log2(max(1.,max(footprint.x,footprint.y)*108.)),0.,8.);
     int ex=fade.x>.001?int(cell(p.xz+vec2(signEdge.x,0.)).r*255.+.5):0;
     int ez=fade.y>.001?int(cell(p.xz+vec2(0.,signEdge.y)).r*255.+.5):0;
     // Sand darkens along the advancing waterline. Keep upper decks dry.
     vec2 waterline=vec2(ex==2||ex==23?1.:0.,ez==2||ez==23?1.:0.);
     float soaked=dot(waterline,fade)*(.75+.19*sin(time*1.72+coast*4.4)+wet*.28);
     albedo*=1.-min(1.,soaked)*vec3(.62,.44,.28);
     fade*=1.-waterline;
     vec3 under=vec3(0.);
     if(fade.x>.001)under+=fade.x*vergeTone(ex,wp.xz,lod,grit);
     if(fade.y>.001)under+=fade.y*vergeTone(ez,wp.xz,lod,grit);
     float sum=fade.x+fade.y;
     float mixWeight=min(.76,sum);
     // Debris settles into the mortar before covering the crown of the road.
     if(kind==11)mixWeight*=1.17-.37*smoothstep(.35,.68,rise);
     albedo=mix(albedo,under/max(.001,sum),mixWeight);
   }
 }
 if(kind==4||kind==8||kind==3||kind==21||kind==24||kind==25){
   float moss=(1.-smoothstep(.20,.488,wear*.78+grit*.22))*(.25+.46*(1.-absn.y));
   moss*=1.33-.58*smoothstep(.39,.71,rise);
   albedo=mix(albedo,albedo*vec3(.38,.73,.285),moss);
   float mineral=(kind==4||kind==8||kind==21||kind==24||kind==25)?1.:0.;
   float seep=cavern==1&&air.x!=3.?.51+.36*damp:wet;
   float rivulet=0.;
   if(mineral>.5&&seep>.02&&economy==0&&!floorFace){
     float run=noise2(raw*vec2(18.,.556)+vec2(0.,-time*.191));
     rivulet=smoothstep(.479,.877,run+.119*(grit-.5))*seep;
     n=normalize(n+tangent*.118*rivulet);
   }
   albedo*=mix(vec3(1.),vec3(.643,.711,.746),.637*seep+.40*rivulet);
   if(kind==21 || kind==24){
     float vein=noise2(raw*vec2(2.2,12.)+wear*1.4);
     albedo*=.61+.28*vein+.39*coast+.20*grit;
     n=normalize(n+bitan*(vein-.5)*.51);
   }
 }
 if(kind>2&&kind<15&&kind!=9){
  float dirt=kind==11||kind==12?.58:.385;
  albedo*=1.08-dirt*damp;
  albedo*=.87+.23*grit;
  if(kind==3||kind==5||kind==4||kind==8){
    float streak=noise2(raw*vec2(16.,1.5));
    albedo*=mix(vec3(.60,.54,.42),vec3(1.08,1.055,1.),smoothstep(.06,.68,streak*.56+wear*.44));
    if(!floorFace){
      float foot=1.-smoothstep(.016,.68,abs(aboveBed)+(wear-.5)*.49);
      albedo*=1.-foot*vec3(.34,.30,.335);
      if(kind!=3&&kind!=5)albedo=mix(albedo,albedo*vec3(.60,.853,.365),foot*(.27+.54*damp));
    }
  }
 }
 if(economy==0&&(kind==12||kind==14||kind==22)&&absn.y<.94)
    albedo=exposedRock(albedo,wp,absn.y,wear);
 if(kind==15||kind==16||kind==17||kind==43||kind==44)albedo*=.835+.245*grit;
 // Close-range spun fibre and hammered metal. Fade the tangent relief
 // with pixel footprint rather than shimmering over distant clothing.
 if((kind==15||kind==16)&&economy==0&&fine>.01){
   vec2 threads=sin(raw*vec2(217.,191.)+vec2(wear*1.1,grit));
   vec2 weave=vec2(threads.x*threads.y,threads.y*.46);
   float patina=smoothstep(.57,.98,wear*.52+grit*.48);
   float bump=kind==16?.036:.094;
   n=normalize(n+(tangent*weave.x+bitan*weave.y)*bump*fine);
   albedo*=1.+fine*(weave.x*(kind==16?.019:.054)-patina*(kind==16?.135:.103));
   if(kind==16)albedo=mix(albedo,albedo*vec3(1.09,.73,.49),patina*fine*.38);
 }
 if(uSeason.y>0. && cavern==0){
   vec3 months=max(vec3(0.),1.-abs(uSeason.x-vec3(1.,2.,3.)))*uSeason.y;
   float bud=max(0.,1.-min(uSeason.x,4.-uSeason.x))*uSeason.y;
   bool leaves=kind==19||kind==10;
   if(kind==12||leaves){
     float v=dot(albedo,vec3(.29,.57,.14));
     vec3 copper=mix(vec3(1.09,.39,.166),vec3(1.72,1.08,.32),smoothstep(.31,.72,coast));
     albedo=mix(albedo,v*vec3(.89,1.31,.49),bud*.48);
     albedo=mix(albedo,v*vec3(1.37,1.17,.54),months.x*(.18+.41*wear));
     albedo=mix(albedo,v*copper,months.y*(leaves?.91:.39+.38*wear));
     albedo=mix(albedo,v*vec3(.84,.9,.91),months.z*.74);
   }
   if(leaves||kind==6||kind==7||kind==12||kind==14||kind==11){
     float crown=leaves?.52:smoothstep(.35,.91,n.y);
     float flakes=smoothstep(.19,.62,wear+.215*(coast-.5));
     float settle=(kind==11?.34:.95)*months.z*crown*flakes*(1.-sheltered);
     albedo=mix(albedo,vec3(.78,.84,.91)*(.77+.31*wear),settle);
   }
 }
 if(coatCount>0 && (kind==15||kind==27||kind==16||kind==37||kind==38||kind==39||kind==40)){
   float best=.59;
   vec2 film=vec2(0.);
   if(riding!=0) film=coats[0].zw;
   else for(int i=0;i<8;i++){
     if(i>=coatCount)break;
     vec2 offset=coats[i].xy-p.xz;
     float d=dot(offset,offset);
     if(d<best){best=d;film=coats[i].zw;}
   }
   wet=max(wet,film.x);
   float hem=riding==0?1.-smoothstep(.06,.68,aboveBed+.13*(wear-.5)):0.;
   albedo*=1.-film.x*(.065+.18*hem);
   float ice=film.y*smoothstep(.24,.91,n.y)*smoothstep(.16,.71,wear);
   albedo=mix(albedo,vec3(.85,.89,.92),ice*.87);
 }
 if(kind==15||kind==27)albedo*=1.-wet*.224;
 if(kind==3) {
   float soak=wet*(.75+.25*coast);
   albedo*=1.-soak*vec3(.216,.255,.249);
   if(finish>5.5)albedo*=mix(vec3(.85,.862,.84),vec3(1.),smoothstep(.21,.56,wear));
 }
 if(economy==0 && range<15. && (kind==3||kind==4||kind==8||kind==11||kind==14)){
   float frost=max(air.z,uSeason.y*max(0.,1.-abs(uSeason.x-3.))*.61)*(1.-sheltered);
   float edge=smoothstep(.57,.91,grit*.33+.67*rise)*smoothstep(.02,.77,n.y);
   albedo=mix(albedo,vec3(.69,.777,.837),frost*edge*.73);
   if(kind==14 && wet>.03){
     float mud=smoothstep(.16,.71,wet*(1.15-.54*rise+.34*(coast-.5)));
     albedo=mix(albedo,vec3(.244,.146,.086)*(.76+.26*wear),mud*.621);
   }
 }
 if(armour){
   vec3 engraving=economy==0?garmentRelief(kind,raw,max(footprint.x,footprint.y)):vec3(.87,0.,0.);
   albedo*=engraving.x;
   n=normalize(n+tangent*engraving.y+bitan*engraving.z);
 }
 if(kind==40){
   float cord=sin((raw.x+raw.y*.34)*469.)*sin(raw.y*298.);
   albedo*=1.+.179*cord*(1.-smoothstep(.003,.011,max(footprint.x,footprint.y)));
 }
 if(kind==37){
   // Grained hide. Keep the dye, darken pores and catch wet edges.
   float pore=smoothstep(.57,.93,grit);
   float crease=1.-smoothstep(.0,.095,abs(wear-.53));
   albedo*=1.-.19*wet-fine*(.115*pore+.078*crease);
   if(economy==0)n=normalize(n+fine*(tangent*(grit-.5)*.094+bitan*(pore-.3)*.06));
 }
 if(kind==26){
   vec2 pattern=skin*vec2(13.7,18.3);
   // Use the unshifted UV gradients. Attenuate scales over compressed
   // joints before the staggered rows turn into stripes or flicker.
   vec2 dx=dFdx(pattern), dy=dFdy(pattern);
   float span=max(length(dx),length(dy));
   float aspect=abs(dx.x*dy.y-dy.x*dx.y)/max(.000001,span*span);
   pattern+=.18*vec2(noise2(skin*7.),noise2(skin*6.3+4.));
   pattern.x+=.5*mod(floor(pattern.y),2.);
   vec2 f=fract(pattern)-.5;
   float rim=abs(length(f*vec2(1.,.79)+vec2(0.,-.18))-.507);
   float ridge=1.-smoothstep(.0,.081,rim);
   float detail=(1.-smoothstep(.197,.648,span))*smoothstep(.061,.308,aspect);
   albedo*=1.+fine*(noise2(skin*9.)-.5)*.39+detail*(f.y*.39-.41*ridge);
   albedo+=vec3(.17,.089,.036)*detail*(1.-smoothstep(0.,.068,abs(rim-.11)));
   n=normalize(n+detail*(tangent*f.x+bitan*f.y)*.38);
 }
 if(kind==27){
#ifdef RIG_PASS
   vec3 fibreAxis=localPoint;
   fibreAxis.y+=.21*localPoint.z;
   float texel=max(length(dFdx(fibreAxis)),length(dFdy(fibreAxis)));
   float strand=1.-smoothstep(.0022,.010,texel);
   float tuft=1.-smoothstep(.012,.036,texel);
   float curl=coatNoise(fibreAxis*vec3(16.,21.,6.))-.5;
   fibreAxis.x+=curl*.008;
   fibreAxis.y+=curl*.018;
   float fibre=(coatNoise(fibreAxis*vec3(164.,125.,27.))-.5)*strand;
   albedo*=1.+.47*fibre+.26*tuft*curl+.16*(coatNoise(localPoint*6.)-.5)*fine;
   if(economy==0)n=normalize(n+fibre*tangent*(.28+.18*wet));
#else
   // Follow the transported coat UV. Fade tight grain first wherever
   // the barrel, muzzle or a flexing hock compresses across a pixel.
   vec2 flow=skin+vec2(.16*skin.y+.009*noise2(skin*5.),0.);
   float texel=max(length(dFdx(skin)),length(dFdy(skin)));
   float clump=noise2(flow*vec2(34.,18.));
   float coat=noise2(flow*vec2(153.,31.)+vec2(1.21*clump,0.));
   float thread=1.-smoothstep(.0024,.011,texel);
   float fibre=(coat-.5)*thread;
   float tuft=1.-smoothstep(.011,.036,texel);
   albedo*=1.+.49*fibre+tuft*.221*(clump-.5)+fine*.154*(noise2(skin*5.)-.5);
   if(economy==0)n=normalize(n+fibre*tangent*(.26+.2*wet));
#endif
 }
 if(kind==12||kind==10||kind==19) {
   albedo*=mix(vec3(.74,.86,.62),vec3(1.24,1.04,.87),coast);
   if(kind==19)albedo*=.69+.66*noise2(raw*16.);
   if(kind==12)albedo=mix(albedo,vec3(.281,.205,.132)*(.63+grit*.55),smoothstep(.48,.93,damp)*.8);
 }
 if(kind==11){
   albedo*=vec3(.88,.89,.87);
   albedo=mix(albedo,vec3(.255,.213,.143)*(.61+grit*.6),.33*damp);
 }
 if(walking){
   if(snow>.0&&kind!=13){
     float settle=smoothstep(.29,.83,snow*.684+.29*coast+.23*rise+.118*grit);
     albedo=mix(albedo,vec3(.807,.846,.872)*(.91+.139*grit),settle*snow);
   }
   if(trailCentre.z>.5&&(kind==13||kind==14||kind==12||kind==22||kind==23||snow>.1)){
     float pressed=pressure(p);
     float imprint=kind==12?.21:kind==22?.312:kind==13?.53:.596;
     albedo*=1.-pressed*max(imprint,.573*snow);
     albedo+=vec3(.196,.222,.251)*pressed*(1.-pressed)*(kind==13?1.64:snow);
   }
 }
 if(kind==2||kind==23){
   float phase=time*.68;
   float channel=ground.g;
   vec2 flow=vec2(.66,.27);
   if(economy==0&&kind==2&&range<23.){
     float west=channelDepth(cell(p.xz-vec2(1.,0.)),channel);
     float east=channelDepth(cell(p.xz+vec2(1.,0.)),channel);
     float north=channelDepth(cell(p.xz-vec2(0.,1.)),channel);
     float south=channelDepth(cell(p.xz+vec2(0.,1.)),channel);
     vec2 at=fract(p.xz+.5)-.5;
     channel=mix(channel,at.x>0.?east:west,abs(at.x));
     channel=mix(channel,at.y>0.?south:north,abs(at.y));
     vec2 alongBank=vec2(north-south,east-west);
     if(dot(alongBank,flow)<0.)alongBank=-alongBank;
     flow=normalize(flow+alongBank*2.35);
   }
   // Blend two short advection cycles. Currents can change across
   // neighbouring cells without accumulating hours of phase error.
   float driftPhase=fract(time*.177);
   vec2 drift=wp.xz-flow*(driftPhase-.5)*.844;
   vec2 second=wp.xz-flow*(fract(driftPhase+.5)-.5)*.844;
   float w=noise2(wp.xz*vec2(3.2,10.)+phase)+.42*noise2(wp.xz*vec2(17.,31.)-phase);
   vec2 ripple=vec2(w-.71,noise2(wp.zx*vec2(6.,16.)-phase)-.5);
   vec2 longWave=cos(vec2(dot(wp.xz,vec2(1.46,.697))+time*1.54,dot(wp.xz,vec2(-.841,1.63))+time*2.16));
   ripple+=longWave*.103;
    if(economy==0&&wet>.0){
      vec2 drop=fract(wp.xz*2.7)-.5;
      float radius=fract(noise2(floor(wp.xz*2.7))*37.+time*1.71);
      ripple+=wet*drop*(1.-radius)*sin(length(drop)*44.-radius*18.)*(1.-smoothstep(.0,.11,abs(length(drop)-radius*.44)));
    }
   n=normalize(n+vec3(ripple.x,0.,ripple.y)*(.24+.27*wet));
   float rim=pow(1.-clamp(dot(view,n),0.,1.),3.);
   if(kind==2){
     vec3 bed=vec3(.32,.44,.32)*(.64+.46*wear+.22*grit);
     albedo=mix(bed,vec3(.045,.209,.231),smoothstep(.02,.84,channel));
     if(economy==0&&range<18.&&ground.a<.01){
       float refractA=noise2(wp.xz*12.18+ripple*1.61);
       float refractB=noise2(wp.zx*8.92-ripple*1.845);
       float glint=1.-smoothstep(.017,.107,abs(refractA-refractB));
       float streak=mix(noise2(second*vec2(4.,12.)),noise2(drift*vec2(4.,12.)),
          1.-abs(2.*driftPhase-1.))+.365*noise2(wp.zx*vec2(9.,6.)-phase);
       float shallows=1.-smoothstep(.19,.664,channel);
       albedo+=vec3(.156,.183,.104)*glint*shallows*(1.-night);
       albedo+=vec3(.098,.161,.152)*smoothstep(.938,1.205,streak)*(.21+.79*shallows);
     }
     albedo=mix(albedo,reflectedDetail(reflectedWorld(reflect(-view,n),range),ripple*vec2(.016,.039))*vec3(.77,.94,1.04),.27+.63*rim);
     if(ground.a>.99)albedo*=.33;
     else if(ground.a>0.){
       vec2 sprayUv=wp.xz*5.77+ripple+phase*.31;
       float spray=noise2(sprayUv)+noise2(wp.zx*16.23-phase*.62)*.56;
       albedo=mix(albedo,vec3(.86,.95,.93),smoothstep(.77,1.56,spray+ground.a*.66)*.87);
     }
     if(economy==0&&ground.a<.01&&range<23.){
       // A wet shoreline is determined by the four real neighbours of
       // this water cell. Exclude covered decks and open ocean centres.
       vec2 delta=fract(p.xz+.5)-.5;
       vec2 edge=.5-abs(delta);
       int across=int(cell(p.xz+vec2(sign(delta.x),0.)).r*255.+.5);
       int along=int(cell(p.xz+vec2(0.,sign(delta.y))).r*255.+.5);
       if(across==0||across==2||across==23)edge.x=1.;
       if(along==0||along==2||along==23)edge.y=1.;
       float shore=min(edge.x,edge.y);
       if(shore<.47){
         float wave=.115+.068*sin(phase*2.7+coast*4.4)+.139*wet;
         float line=abs(shore-wave+.07*ripple.x);
         float bubbles=noise2(wp.xz*18.7+ripple*.865);
         float retreat=abs(shore-wave-.121+.059*ripple.y);
         float froth=(1.-smoothstep(.013,.083,line))*(.31+.46*grit+.29*bubbles);
         froth+=(1.-smoothstep(.006,.057,retreat))*.53*smoothstep(.36,.79,bubbles);
         float wash=(1.-smoothstep(.012,.35,shore))*(.12+.72*wear);
         albedo=mix(albedo,vec3(.81,.914,.881),clamp(.687*froth+wash*.641,0.,1.));
       }
     }
     float reflected=max(0.,dot(reflect(-view,n),normalize(sun-vec3(0.,.32*climate.w,0.))));
     albedo+=vec3(.9,.54,.24)*pow(reflected,110.)*(1.-night);
     albedo+=smoothstep(.99,1.32,w)*vec3(.113,.184,.17);
   }else {
     albedo=mix(vec3(.091,.165,.118),vec3(.381,.429,.169),smoothstep(.31,.77,wear+.19*(w-.61)));
     albedo+=vec3(.068,.087,.078)*rim;
   }
 }
 float ndl=max(0.,dot(n,sun));
 if(kind==28||kind==29){
   vec2 flow=kind==28?wp.zx:wp.xz;
   // Follow the same current down the lip and into the pool. Smoothed
   // slopes spread the transition from streaming water to rolling spray.
   float crossRiver=flow.x+.071*noise2(flow*2.3)+.047*sin(wp.y*1.7+flow.x*2.);
   float fall=(skin.x>.75?flow.y:-flow.y)-wp.y-time*2.7;
   vec2 stream=vec2(crossRiver,fall);
   float w=.42*noise2(stream*vec2(3.,.62))+.31*noise2(stream*vec2(19.,2.3))+.27*noise2(stream*vec2(61.,7.));
   vec2 curl=stream+vec2(.11*w,.08*sin(crossRiver*7.+time));
   float froth=.38*noise2(curl*vec2(5.,3.))+.38*noise2(curl*16.1)+.24*noise2(curl*43.+time*.8);
   float foam=mix(w,.71*froth+.29*w+.061,smoothstep(.57,.98,absn.y));
   albedo=mix(vec3(.057,.235,.252),vec3(.819,.91,.906),smoothstep(.26,.762,foam));
   albedo+=vec3(.104,.129,.143)*smoothstep(.59,.83,w)*(.87+.53*grit);
   ndl=.38+.39*foam;
 }
 if(kind==14&&ground.r>.006&&ground.r<.009&&ground.g>.015){
   float gleam=noise2(raw*4.+time*.46)+noise2(raw*6.-time*.6);
   albedo*=vec3(.34,.88,.872)*(.87+.61*smoothstep(1.11,1.59,gleam));
 }
 float vis=ndl>0.&&night<.995&&cavern==0?visibility(n):0.;
 vec3 ambient=mix(vec3(.39,.343,.285),vec3(.696,.755,.807),clamp(.54+n.y*.46,0.,1.));
 vec3 radiance=mix(ambient*.865,vec3(.18,.281,.412)*(.92+.22*n.y),night);
 radiance+=vec3(.966,.729,.473)*vis*ndl*(1.-night);
 radiance*=mix(vec3(1.),vec3(1.27,.693,.414),climate.w);
 radiance*=mix(vec3(1.),vec3(.62,.72,.81),climate.z*.8);
 // Under a canopy, soften skylight and lightning. Warm lamps stay visible
 // in daytime interiors, and uncovered roofs retain their own reflections.
 if(cavern==0)radiance*=mix(vec3(1.),vec3(.79,.76,.72),sheltered);
 radiance+=vec3(.66,.84,1.)*bolt*(1.-.84*sheltered);
 if(cavern==1){
   float pool=immersed==1?1./(1.+fogRange*fogRange*.115):.45;
   float shadow=1.;
   if(economy==0&&range<13.)shadow=.83+.24*noise2(raw*vec2(.736,.979)+vec2(.173,-.137)*time);
   radiance=(caveLight()*(.81+.22*n.y)+vec3(.826,.566,.287)*pool*(.52+.48*max(0.,dot(n,view)))*(1.-.38*night))*shadow;
 }
 float spec=pow(max(0.,dot(normalize(view+sun),n)),24.);
 vec3 lamp=vec3(0.);
 vec3 wakeLight=vec3(0.);
 // In covered rooms, reflect a lit wick on polished wood or stone. Cave
 // seams retain moisture independently of the weather above the mine.
 bool grotto=cavern==1&&air.x!=3.&&kind==21;
 float glaze=grotto?.19+.41*damp:kind==3?.17+.13*grit:kind==11?.35:.12;
 bool interiorGlint=economy==0&&walking&&range<11.&&
     (grotto||(sheltered>.5&&(kind==3||kind==4||kind==8||kind==11)));
 bool glassy=immersed==1&&(interiorGlint||(night>.12&&range<19.&&cavern==0&&sheltered<.3&&
     ((kind==2&&ground.a<.99)||(wet>.04&&walking&&(kind==3||kind==4||kind==11)))));
 vec2 across=vec2(0.);
 float horizonLength=0.;
 if(glassy){
   horizonLength=max(.001,length(view.xz));
   across=vec2(view.z,-view.x)/horizonLength;
 }
  bool metal=kind==16||armour;
  // A cut plate retains tight highlights, chain scatters them across the
  // links and a raised scale catches the light along its lower edge.
  float polishLevel=kind==16?.275:kind==38?.47:kind==39?.365:kind==26?.42:
                    kind==37?.59:kind==3?.68:kind==2?.25:kind==27||kind==15?.94:.76;
  float conductor=kind==16?.84:armour?.68:0.;
  #ifdef RIG_PASS
    if(detailSurface<0){polishLevel=finishParams.x;conductor=finishParams.y;}
  #endif
  float filmLoss=kind==15||kind==27?.065:kind==37?.29:metal?.081:.19;
  float surfaceRough=clamp(polishLevel+fine*(grit-.5)*.167-wet*filmLoss,.22,.98);
  vec3 reflectance=mix(vec3(.045),albedo,conductor);
  vec3 highlight=vec3(0.);
  bool detailed=economy==0&&range<15.&&kind!=1&&kind!=18;
  if(detailed)highlight=glint(n,view,sun,reflectance,surfaceRough)*vec3(.97,.84,.69)*vis*(1.-night);

 for(int i=0;i<12;i++){
  if(i>=lightCount)break;
  if(lamps[i].w<0.)continue;
  vec3 delta=lamps[i].xyz-p;
  float d2=dot(delta,delta);
  if(d2<40.){
    float facing=max(0.,dot(n,delta*inversesqrt(d2+.0001)));
    float fade=max(0.,1.-d2/40.);
    float transmission=.045+.955*textureLod(occlusion,vec3(.5-delta.xz/13.,slices[i]),0.).r;
    vec2 wick=lamps[i].xz+anchor.xz;
    float flicker=1.+.048*sin(8.7*time+wick.x)+.027*sin(17.2*time+wick.y);
    transmission*=abs(lampPower[i]);
    if(lampPower[i]<0. && p.y>=cover-.075 && lamps[i].y<cover) transmission=0.;
    if(lampPower[i]>0. && sheltered>.5 && lamps[i].y>cover+.04) transmission=0.;
     bool hearth=lamps[i].w==.125;
     if(hearth)flicker*=1.24+.124*sin(4.93*time+lamps[i].x)+.054*sin(13.71*time+lamps[i].z);
     vec3 torch=(hearth?vec3(1.,.376,.086):mix(vec3(1.,.49,.136),vec3(.15,.80,1.),lamps[i].w))*transmission*flicker*fade*fade/(1.+.23*d2);
      lamp+=torch*(.16+.84*facing);
      if(glassy && delta.y>.04 && (interiorGlint||lampPower[i]>0.) &&
         (lamps[i].w<.1||(interiorGlint&&hearth)) && transmission>.08){
        // A reflected lamp lies on the vertical plane through the eye
        // and the flame. Wind perturbs the reflected path with the same
        // normal that displaces the bank and sky in the water pass.
        float along=-dot(delta.xz,view.xz)/horizonLength;
        if(along>-.14){
          float drift=dot(delta.xz,across);
          float alongError=delta.y*horizonLength-along*view.y;
          float wave=dot(n.xz,across);
          float radius=(interiorGlint?.183:.106)+.033*along;
          float acrossError=(drift+wave*(kind==2?2.16:.75))/radius;
          float spread=kind==2?.61+.93*abs(wave):.37;
          float longitudinal=alongError/(.48+spread*delta.y);
          float line=exp2(-acrossError*acrossError*.75-longitudinal*longitudinal*1.73);
          float shimmer=kind==2?.38+1.57*smoothstep(-.046,.147,n.z-.72*n.x):wet*(.19+.52*rise);
          if(interiorGlint)shimmer=glaze*(.41+.76*rise)*(hearth?1.22:1.);
          wakeLight+=vec3(1.,.61,.207)*line*shimmer*transmission*flicker*fade;
        }
      }
      if(detailed&&facing>0.)highlight+=torch*glint(n,view,normalize(delta),reflectance,surfaceRough)*(1.+night*2.);
  }
 }
 // Preserve the falloff at the edge of a cave light, but keep the
 // colours of rock, cloth and tools when several hot pools overlap.
 float lampGain=cavern==1?4.7/(1.+2.35*lamp.r):
   (.44+night*3.21+.87*sheltered*(1.-night))/(1.+.38*lamp.r);
 radiance+=lamp*lampGain;
 for(int i=0;i<4;i++){
   if(i>=burstCount)break;
   vec3 delta=burst[i].xyz-p;
   float d2=dot(delta,delta);
   if(d2>=56.)continue;
   float a=max(0.,dot(n,delta*inversesqrt(d2+.0001)));
   float f=1.-d2/56.;
   if(detailed&&a>0.)highlight+=burstTint[i]*glint(n,view,normalize(delta),reflectance,surfaceRough)*abs(burst[i].w)*f*f;
    radiance+=burstTint[i]*abs(burst[i].w)*(.22+.78*a)*f*f/(1.+.94*d2);
 }
 radiance+=air.w*vec3(.54,.65,.82)*(.43+.57*max(0.,n.y));
 if(flash.w!=0.) {
  vec3 d=flash.xyz-p;
  radiance+=(flash.w<0.?vec3(.29,.64,1.):vec3(1.,.51,.18))*abs(flash.w)/(1.+dot(d,d)*2.);
 }
 bool floorCloth=kind==15&&abs(aboveBed)<.192;
 if(floorFace&&kind!=2&&kind!=6&&kind!=7&&kind!=10&&(kind<15||floorCloth)){
   vec2 atFoot=p.xz/42.+.5;
    float contactShade=texture(contact,atFoot).r;
    if(economy==0&&range<10.){
      vec2 spread=vec2(.0038,0.);
      contactShade=.56*contactShade+.11*(texture(contact,atFoot+spread).r+texture(contact,atFoot-spread).r+texture(contact,atFoot+spread.yx).r+texture(contact,atFoot-spread.yx).r);
    }
   radiance*=1.-contactShade*.78*(1.-smoothstep(.28,1.32,abs(aboveBed)))*(1.-smoothstep(20.,21.,max(abs(p.x),abs(p.z))));
 }
 float puddle=0.;
 if(walking&&wet>.01&&kind!=12&&kind!=13&&kind!=22&&kind!=23){
   float basin=.66*coast+.175*damp+.153*wear+.118*grit-.115*rise;
   puddle=wet*smoothstep(.443,.606,basin)*smoothstep(.79,.99,absn.y)*(1.-snow);
 }
 vec3 result=albedo*radiance*(1.-.26*puddle);
 if(economy==0 && puddle>.01 && kind!=2 && kind!=23){
   float gleam=pow(1.-clamp(dot(n,view),0.,1.),2.);
   float shimmer=.78+.22*sin(time*4.8+grit*15.+wp.x*6.+wp.z*9.);
   result+=lamp*puddle*(.15+.62*gleam)*shimmer;
 }
 if(puddle>.031){
   vec3 mirror=normalize(mix(n,vec3(0.,1.,0.),.835*puddle)+vec3(grit-.5,0.,wear-.5)*.068*climate.x);
   float gleam=pow(1.-clamp(dot(mirror,view),0.,1.),2.);
   vec3 base=reflectedWorld(reflect(-view,mirror),range);
   float film=smoothstep(.10,.39,wet*(1.-snow));
   vec3 reflection=mix(base,reflectedDetail(base,mirror.xz*.023),film);
   result=mix(result,reflection,puddle*(.192+.478*gleam));
 }
 if(kind==4||kind==8||kind==21||kind==24||kind==25){
   float sheen=cavern==1&&air.x!=3.?.52:wet;
   result+=lamp*sheen*(.078+.233*spec)*(.19+.81*rise);
   if(cavern==1&&air.x==2.)result+=vec3(.072,.197,.089)*smoothstep(.694,.958,.64*damp+.24*grit+.12*rise);
 }
 if(detailed && wet>.02 && (kind==11||kind==4||kind==3||kind==8||kind==14))
   result+=ironGlaze(damp,wet,rise,dot(n,view))*(1.-.73*night)+lamp*wet*.073;
 if(detailed && metal && lamp.r>lamp.b)
   result+=lamp*vec3(.283,.144,.082)*(.16+pow(1.-clamp(dot(n,view),0.,1.),2.))*(.79+.24*grit);
 if(kind==11||kind==4||kind==3||kind==8)
  result+=vec3(.23,.207,.185)*spec*vis*(1.-night)*(.24+.87*damp+.36*wet);
 if(kind==10||kind==19){
   float through=pow(max(0.,dot(-view,sun)),3.);
    result+=albedo*vec3(.65,.62,.22)*(.085+.83*through)*(1.-night)*(1.-.75*sheltered);
    if(detailed && kind==19){
      float glow=through*(.37+.63*abs(dot(n,sun)))*(1.-night)*(1.-climate.z);
      result+=vec3(.961,.902,.273)*(.04+.37*albedo.g)*glow*(.59+.47*wear);
    }
 }
 if(kind==2)result+=vec3(.51,.54,.59)*spec*vis*(1.-night);
 if(glassy){
   result+=wakeLight*(interiorGlint?1.-smoothstep(8.,11.,range):smoothstep(.12,.74,night)*(1.-smoothstep(14.,19.,range)));
   if(signalRay.z>0. && kind==2){
     vec3 to=p-lamps[0].xyz;
     float reach=dot(to.xz,signalRay.xy);
     float span=dot(to.xz,vec2(signalRay.y,-signalRay.x));
     float penumbra=.19+max(0.,reach)*.106;
     vec2 miss=vec2(span,to.y+reach*signalRay.w)/penumbra;
     float landing=exp2(-2.41*dot(miss,miss))*(1.-smoothstep(signalRay.z-2.,signalRay.z,reach));
     float glimmer=smoothstep(-.061,.144,dot(n.xz,signalRay.xy));
     result+=vec3(1.,.719,.291)*(.26+.82*glimmer)*landing*smoothstep(.24,.76,night);
   }
 }
 if(kind==37){
   float wax=pow(1.-clamp(dot(view,n),0.,1.),3.);
   vec3 reflected=vec3(.84,.80,.71)*vis*(1.-night)+min(vec3(.9),lamp);
   result+=reflected*(.11+.14*wet)*(.37*wax+spec*(.52+.22*grit));
 }
 if(kind==41||kind==42){
   // Rough keratin and a wet cornea have very different highlights.
   vec3 glint=vec3(.81,.8,.71)*vis*(1.-night)+min(vec3(.86),lamp);
   if(kind==41){
     float rim=pow(1.-clamp(dot(view,n),0.,1.),3.);
     result+=glint*(.27+albedo)*(.096*rim+(.085+.12*wet)*spec);
   }else {
     // Subpixel corneas glint through the eyelid. Keep the sclera in
     // shadow and let the small catchlight on the iris carry the shine.
     if(albedo.r<.93)result*=vec3(.69,.66,.63);
     result+=glint*.085*spec;
   }
 }
 if(kind==16||kind==26||kind==27||kind==15||kind==40||armour){
   float grazing=pow(1.-clamp(dot(n,view),0.,1.),3.);
   float fibre=kind==15||kind==27?1.:0.;
   float polish=kind==16?.83:kind==38?.39:kind==39?.57:kind==26?.42:kind==40?.31:.06;
   vec3 glint=vec3(.74,.84,.96)*vis*(1.-night)+min(lamp,vec3(1.))*.69;
   float gloss=spec*(polish+mix(.34,.08,fibre)*wet);
   result+=glint*(gloss+grazing*(.06+.094*wet+.08*fibre));
   if(kind==15&&detailed){
     // Matte wool catches a soft, dyed rim. Damp fibres collapse and
     // lose that short halo even when a lamp is directly behind them.
     float nap=(1.-.81*wet)*(.16+.09*grit)*grazing;
     result+=nap*sqrt(max(albedo,vec3(0.)))*(min(lamp,vec3(1.))+.67*vis*(1.-night));
   }
   if((kind==16||armour)&&economy==0){
     vec3 ray=reflect(-view,n);
     vec3 metalSky=mix(vec3(.24,.17,.104),vec3(.43,.58,.68),smoothstep(-.16,.52,ray.y));
     // Fade into the same local reflection field used by polished floors.
     if(range<3.6 && riding==0 && ray.y>-.08){
       float nearField=(1.-smoothstep(2.,3.6,range))*smoothstep(-.08,.16,ray.y);
       metalSky=mix(metalSky,reflectedWorld(ray,range),.64*nearField);
     }
     result+=metalSky*(.06+.24*grazing)*(1.-night)*(.37+.63*vis);
   }
 }
 if(kind==36){
   float bead=pow(max(0.,sin(wp.x*17.+wp.y*12.+wp.z*9.+time*1.1)),16.);
   result+=vec3(.086,.119,.131)+(.09+.37*lamp)*bead;
 }
 if(aurora.x>.0 && sheltered<.67){
   if(kind==2 && ground.a<.99){
     vec3 reflected=reflect(-view,n);
     result+=polarBand(reflected,0.,false)*(.26+.21*(1.-abs(view.y)))*aurora.x;
   }else if(kind==13||snow>.03){
     float frost=kind==13?1.:snow;
     float facing=smoothstep(-.43,.93,dot(n,vec3(.08,.75,-.66)));
     result+=vec3(.021,.094,.084)*frost*aurora.x*facing*(.68+.54*wear)*(1.-sheltered);
   }
   if(lodestar.w>0. && (kind==13||kind==48)){
     vec3 delta=wp-lodestar.xyz;
     float glow=exp2(-2.51*dot(delta.xz,delta.xz)-abs(delta.y)*.65)*lodestar.w;
     result+=(kind==48?albedo*1.29+vec3(.181,.312,.411):vec3(.031,.28,.211))*glow;
   }
 }
 if(kind==48){
   // A narrow refraction seam, tilted growth planes and a cool sky
   // reflection break up the rigid silhouette without blended faces.
   float t=skin.y;
   vec3 ray=reflect(-view,n);
   float grazing=pow(1.-clamp(dot(n,view),0.,1.),2.);
   float sky=smoothstep(-.43,.73,ray.y);
   vec2 cut=vec2(dot(wp.xz,vec2(1.41,.84)),wp.y);
   cut+=vec2(dot(n.xz,vec2(.144,.083)),.045*ray.y);
   float vein=noise2(cut*vec2(19.,5.)+wear*1.3);
   float strata=noise2(cut*vec2(4.63,2.77)+vec2(3.28*vein,1.26));
   float fault=fract(cut.y*2.16+cut.x*1.69+vein*.47+strata*1.15);
   float frost=(1.-smoothstep(.013,.074,abs(fault-.5)))*vein*strata;
   float heart=exp2(-18.*(t-.55)*(t-.55))*(.36+.63*vein);
   float flash=smoothstep(.71,.96,dot(ray,normalize(vec3(.32,.68,-.75))));
   float pulse=.89+.11*sin(wp.x*.37+wp.z*1.13+time*.913+6.6*t);
   float lit=1.-sheltered;
   float core=(.29+.48*aurora.x)*lit;
   result+=albedo*(.08+.41*sky+heart*pulse*(.38+core)+.14*frost);
   vec3 reflection=vec3(.147,.276,.419)*(.18+.82*sky);
   if(aurora.x>0.&&lit>.1)reflection+=polarBand(ray,0.,false)*aurora.x;
   result+=reflection*(.143+.57*grazing+.32*frost)*lit;
   result+=vec3(.73,.944,1.)*(.38*grazing+.23*flash+.37*frost+.35*smoothstep(.79,1.,t))*lit;
   result*=.58+.42*smoothstep(.0,.21,t);
 }
 if(kind==31){
   float rim=pow(1.-clamp(dot(n,view),0.,1.),3.);
   result+=vec3(.78,.89,.97)*(rim*.27+.74*spec*vis)*(1.-.85*night);
   result+=lamp*.37*(.35+rim)+albedo*.115;
 }
 if(kind==9){
   vec2 glass=vec2(absn.x>absn.z?wp.z:wp.x,wp.y);
   float phase=dot(floor(wp.xz+.5),vec2(2.07,4.152));
   float warmth=.96+.025*sin(time*4.63+phase)+.022*sin(time*8.46+phase*.634);
   vec2 pane=floor(vec2(glass.x+glass.y,glass.x-glass.y)*2.814);
   float shade=.74+.152*noise2(pane+vec2(.5))+.17*wear;
   vec3 ray=reflect(-view,n);
   vec3 through=mix(vec3(.089,.114,.122),vec3(.441,.591,.712),smoothstep(-.29,.71,ray.y));
   if(economy==0&&range<12.){
     vec2 skyUv=vec2(dot(ray.xz,vec2(.385,.69)),ray.y)*8.+vec2(.37*wear,.041*time);
     float cloud=.61*noise2(skyUv)+.39*noise2(skyUv*2.7);
     through+=vec3(.29,.284,.272)*smoothstep(.413,.766,cloud)*smoothstep(-.35,.17,ray.y);
     float grime=1.-smoothstep(.177,.421,wear+.121*grit);
     through*=1.-.33*grime;
   }
   float shimmer=pow(1.-clamp(dot(n,view),0.,1.),3.);
   result=mix(result*.281+through*(.84+.37*shimmer),vec3(1.35,.719,.229)*warmth,night)*shade;
   // Exterior rain runs down the vertical glazing. Use the exposed
   // half-space, so rain remains visible when looking from indoors.
   if(economy==0&&range<11.&&climate.x>.005&&cavern==0){
     vec2 offset=n.xz*.694;
     float coverA=coverHeight(cell(p.xz+offset).b);
     float coverB=coverHeight(cell(p.xz-offset).b);
     if(min(coverA,coverB)<p.y+.031){
       float lane=floor(glass.x*41.);
       float seed=fract(noise2(vec2(lane+.381,phase))*31.427);
       float rate=.139+.71*seed*seed;
       vec2 grid=glass*vec2(41.,3.2)+vec2(0.,rate*time+seed*3.713);
       float grain=noise2(floor(grid)+vec2(.5));
       grid.x+=.143*sin(7.*glass.y+lane*3.4)+.48*(grain-.5);
       grid.y+=.21*(grain-.5);
       vec2 distanceToDrop=fract(grid)-.5;
       float size=length(distanceToDrop*vec2(1.,8.77));
       float bead=1.-smoothstep(.052,.109+.193*seed,size);
       float trail=(1.-smoothstep(.012,.091,abs(distanceToDrop.x)))*smoothstep(.007,.082,distanceToDrop.y)*(1.-smoothstep(.117,.44,distanceToDrop.y));
       float fall=smoothstep(.346,.769,grain)*climate.x*(1.-smoothstep(5.,11.,range));
       result*=1.-fall*(.222*bead+.189*trail);
       result+=vec3(.91,.952,1.)*fall*(bead*smoothstep(-.009,.025,distanceToDrop.y)*.56+.109*trail);
     }
   }
 }
 if(kind==1) result=albedo*1.27+vec3(.16,.09,.04);
 if(kind==32||kind==33){
   vec2 drift=vec2(.21,-.19)*time;
   float crust=noise2(raw*2.7+drift+noise2(raw*4.-drift*.7));
   float edge=1.-smoothstep(.035,.118,abs(crust-.52));
   vec3 cracks=kind==32?vec3(1.34,.46,.046):vec3(.56,.9,.09);
   result=mix(result*.31,cracks,.13+edge*.9)+pow(edge,3.)*vec3(.19,.28,.09);
 }
 if(kind==30){
   float ember=noise2(wp.xz*15.+wp.y*6.+vec2(.55,-.73)*time);
   float heat=.35+.95*smoothstep(.22,.86,ember)+.075*sin(time*6.+wp.x*21.);
   float power=1.;
   for(int i=0;i<4;i++){
     if(forges[i].w<0.)break;
     vec3 offset=abs(p-forges[i].xyz);
     if(max(offset.x,offset.z)<.545&&offset.y<.77){power=forges[i].w;break;}
   }
   heat*=power;
   vec3 cinder=vec3(.16,.134,.115)*radiance*(.62+ember*.47);
   result=cinder*(1.-min(1.,power))+albedo*heat+vec3(.32,.08,.008)*heat*heat;
 }
 if(kind==18) result=albedo*(.86+.25*sin(2.4*time+wp.y*4.+noise2(raw*4.)*2.))+vec3(.06,.09,.08);
#ifndef RIG_PASS
 // Procedural skin goes through the solid pass, including the eyelids.
 // Keep shaded cheeks readable under a brim without brightening caves.
 if((kind==17||kind==43||kind==44)&&range<8.&&cavern==0){
   float fill=(1.-smoothstep(3.,8.,range))*(1.-.84*sheltered)*(1.-night);
   float facing=max(0.,dot(n,view));
   float shade=1.-vis*clamp(ndl*2.7,0.,1.);
   result+=albedo*fill*(vec3(.17,.072,.045)*(1.-facing) + vec3(.064,.021,.011)*vis*(1.-ndl)+vec3(.26,.223,.201)*shade*(.64+.36*facing));
 }
#else
 float rough=clamp(finishParams.x,.055,1.);
 float metalness=clamp(finishParams.y,0.,1.);
 if(kind==16||armour){metalness=max(metalness,.45);rough=min(rough,.39);}
 if(kind==27||kind==15)rough=max(rough,.83);
 // A soft sky bounce around silhouettes keeps detail readable in shade.
 float horizon=1.-clamp(dot(view,n),0.,1.);
 float skyFill=(cavern==1?.06:1.-.8*sheltered)*(1.-.68*night);
 float edgeLight=horizon*horizon*(.25+.75*max(n.y,0.));
 result+=skyFill*(albedo*(.104+.083*max(0.,dot(n,view)))+vec3(.32,.43,.5)*edgeLight*(kind==27?.55:.31));
 // A shaded face receives diffuse light reflected from the street.
 // Fade with distance and cover. Do not lift sunlit plate highlights.
 bool flesh=kind==17||kind==43||kind==44;
 if(flesh)result+=vec3(.14,.055,.028)*albedo*skyFill*(.25+.75*horizon);
 if(range<8.&&(flesh||kind==15||kind==37||kind==41||kind==16||armour)){
    float bounce=(1.-smoothstep(3.,8.,range))*skyFill*(1.-vis*clamp(ndl*2.7,0.,1.))*(1.-.78*night);
    result+=bounce*albedo*(flesh?vec3(.192,.162,.148):vec3(.10,.106,.12))*(1.-.4*horizon);
 }
 vec3 f0=mix(vec3(.047),albedo,metalness);
 float atEdge=pow(1.-clamp(dot(view,n),0.,1.),5.);
 vec3 fresnel=mix(f0,vec3(1.-.55*rough),atEdge);
 float lobe=pow(max(0.,dot(normalize(view+sun),n)),mix(132.,5.,rough*rough));
 vec3 env=(cavern==1?vec3(.087,.109,.123):mistColour())*(.14+.26*max(0.,n.y));
 vec3 sheen=env+lamp*.46+vec3(1.,.84,.61)*vis*(1.-night)*lobe*(1.+3.*(1.-rough));
 result=result*(1.-metalness*.43)+sheen*fresnel*(1.-.49*rough)+albedo*max(0.,finishParams.z);
#endif
 if(immersed==1){
  result+=highlight*(1.-smoothstep(10.,15.,range));
    if(kind==10||kind==19||kind==15||kind==27){
      float scatter=pow(max(0.,dot(-view,sun)),4.)*max(0.,dot(-n,sun));
      result+=albedo*vec3(1.,.82,.47)*scatter*(1.-night)*(1.-sheltered);
    }
    result*=optics.z;
    result+=vec3(1.,.77,.45)*shafts(-view,fogRange);
    if(kind==2&&vistaRange>0.){
      float edge=max(abs(p.x),abs(p.z));
      result=mix(result,distantWater(wp,-view),smoothstep(17.,25.,edge));
    }
    float heightFog=climate.z*(1.-smoothstep(-2.,4.,p.y-(lift>0.?approach.y:eye.y)+wear*1.4));
  float fog=.18*smoothstep(4.,22.,fogRange)+.82*smoothstep(18.,31.,fogRange);
  fog=max(fog,smoothstep(21.,25.4,max(abs(p.x),abs(p.z))));
  if(vistaRange>0.)fog=distanceFog(fogRange);
  fog+=heightFog*(1.-fog)*smoothstep(1.,17.,fogRange)*.86*(1.-.82*sheltered);
  if(cavern==0&&economy==0&&fogRange>1.37&&sheltered<.3){
    vec4 veil=terrainAt(p.xz);
    if(veil.a>.01){
      float above=p.y-coverHeight(veil.r);
      float wisps=noise2(wp.xz*1.1-vec2(.068,.031)*time);
      float lowFog=1.-smoothstep(.14,1.42,above-.341*wisps);
      fog+=(1.-fog)*lowFog*veil.a*(.113+.229*climate.z+.07*night)*smoothstep(1.37,7.19,fogRange);
    }
  }
  if(cavern==1)result=mix(result,caveLight()*.113,smoothstep(5.,20.,fogRange));
  else result=mix(result,fog>.37?mix(mistColour(),hills(-view),smoothstep(.37,1.,fog)):mistColour(),fog);
 if(ghostShip.w>0. && cavern==0 && sheltered<.5){
   vec3 drift=p-ghostShip.xyz;
   float spread=1.-smoothstep(2.,11.,length(drift.xz));
   if(spread>0.){
     float veil=1.-smoothstep(.4,2.74,abs(drift.y-.31));
     float eddy=.41+.59*noise2((drift.xz+breeze*time*.136)*.71);
     float fade=ghostShip.w*spread*(1.-.77*fog);
     vec3 cold=vec3(.037,.493,.364)*(.39+.61*eddy);
     result=mix(result,cold,fade*veil*(kind==2?.376:.107));
     if(kind==2){
       float gleam=.61*noise2(drift.xz*vec2(4.21,11.51)+vec2(.31,-.52)*time)+.39*noise2(drift.xz*27.+.23*time);
       float ring=sin(7.43*length(drift.xz)-2.4*time+gleam*3.41);
       float foam=smoothstep(.71,.96,gleam+.18*ring);
       result+=vec3(.053,.624,.431)*veil*fade*fade*(foam*.53+.108*eddy);
     }
     if(phantom>0.){
       float rim=1.-abs(dot(n,view));
       float band=1.-smoothstep(.02,.21,abs(drift.y-.24+.036*sin(2.27*time+drift.x)));
       bool sail=kind==15 && skin.y>60.5;
       float aura=sail?.006+.052*rim:kind==15?.204:.029+.089*rim;
       float form=.42+.35*wear+.23*grit;
       result=mix(result,vec3(.021,.048,.067),.26*fade);
       result+=vec3(.094,.954,.652)*fade*(crestGlow*.66+(band*.349+.064*eddy+aura)*form);
     }
   }
 }
 vec2 q=gl_FragCoord.xy/lens.w;
  result*=1.-.265*pow(clamp(length(q-vec2(lens.y/lens.x,.99)*.5),0.,1.),2.);
 }else if(cavern==0) result=mix(result,mix(vec3(.64,.79,.84),vec3(.09,.15,.25),night),smoothstep(67.,94.,range)*.42);
 colour=vec4(grade(result),1.);
}`;
export const skyVertex =
  head +
  `
out vec3 ray;
void main(){
 vec2 s=vec2(gl_VertexID==1?3.:-1.,gl_VertexID==2?3.:-1.);
 ray=basis*vec3(s/lens.xy,1.);
 gl_Position=vec4(s,1.,1.);
}`;
export const skyFragment =
  head +
  `
in vec3 ray;
out vec4 colour;
float cloud(vec2 q){
 return .52*noise2(q)+.26*noise2(q*2.22)+.15*noise2(q*4.64)+.07*noise2(q*9.41);
}
vec3 meteor(vec3 v) {
 if(aurora.z<0. || v.z>-.24)return vec3(0.);
 // In angular space the wake tapers behind its head and dissolves
 // independently of the camera's pitch and aspect ratio.
 vec2 at=v.xy/-v.z;
 vec2 path=vec2(.807,-.414);
 vec2 rel=at-vec2(-.73,.708+aurora.y*.09)-path*aurora.z;
 vec2 axis=normalize(path);
 float u=-dot(rel,axis), d=abs(dot(rel,vec2(axis.y,-axis.x)));
 float tail=exp2(-max(u,0.)*14.)*smoothstep(-.003,.003,u);
 float burn=smoothstep(.0,.12,aurora.z)*(1.-smoothstep(.59,.98,aurora.z));
 float head=exp2(-length(rel)*221.);
 return burn*(vec3(.91,.97,1.)*head*3.1+vec3(.49,.81,1.)*tail*(exp2(-d*581.)*1.78+exp2(-d*69.)*.28));
}
void main(){
 vec3 v=normalize(ray);
 if(cavern==1){colour=vec4(grade(caveLight()*.113),1.);return;}
 float h=max(v.y,0.);
 if(h<=.058){colour=vec4(grade(hills(v)),1.);return;}
 vec3 noon=mix(mistColour(),vec3(.124,.264,.378),1.-exp(-h*4.2));
 vec3 dusk=mix(vec3(.129,.177,.247),vec3(.009,.026,.067),1.-exp(-h*4.9));
 vec3 sky=mix(noon,dusk,night);
 float warm=max(0.,dot(v,sun));
 vec3 disc=normalize(mix(sun-vec3(0.,.32*climate.w,0.),vec3(.29,.415,-.82),night));
 float d=distance(v,disc);
 sky+=mix(vec3(.29,.16,.02)*pow(warm,12.),vec3(0.),night);
 vec2 p=v.xz/max(v.y+.144,.07);
 float mist=cloud(p*vec2(2.7,4.0)+vec2(time*(.013+.059*climate.z),0.));
 if(economy==0&&climate.z>.0)mist=mix(mist,cloud(p*vec2(5.9,5.1)+vec2(time*.186,time*.025))+.21,climate.z*.58);
 float c=smoothstep(.3,.72,mist)*.9*smoothstep(.015,.26,h);
 vec2 starUv=v.xz/(1.+h)*210.;
 vec2 f=fract(starUv)-.5;
 float stars=step(.987,noise2(floor(starUv)+.5))*(1.-smoothstep(.02,.23,length(f)));
 sky+=night*stars*smoothstep(.045,.31,h)*.82;
 if(aurora.x>0.){
   float north=smoothstep(-.22,.75,-v.z);
   c*=1.-.84*aurora.x*north;
   vec2 atlas=v.xz/(1.+h)*104.;
   float seed=fract(52.982*fract(dot(floor(atlas),vec2(.06711056,.00583715))));
   float dist=length(fract(atlas)-.5);
   float spark=step(.956,seed)*(1.-smoothstep(.012,.172,dist));
   sky+=vec3(.68,.81,1.)*spark*smoothstep(.12,.34,h)*aurora.x;
   vec3 veil=polarBand(v,0.,economy==0);
   if(economy==0)veil+=polarBand(v,1.,true)*vec3(.98,.379,.66);
   sky+=aurora.x*(veil+meteor(v));
 }
 sky+=mix(vec3(.76,.49,.21),vec3(.07,.14,.23),night)*exp(-9.*d);
 sky+=vec3(1.,.452,.092)*exp(-6.3*d)*climate.w;
 float maria=noise2(v.xy*88.)*.24+noise2(v.xz*237.)*.12;
 sky=mix(sky,mix(vec3(1.58,1.42,1.21),vec3(.88,.96,1.14)-maria,night),1.-smoothstep(.041,.045,d));
 float twin=distance(v,normalize(vec3(.107,.327,-.797)));
 sky+=night*vec3(.87,.487,.273)*(.16*exp(-16.*twin)+(1.-smoothstep(.019,.021,twin))*(1.-maria));
 vec3 cloudColour=mix(vec3(1.11,1.,.83),vec3(.276,.292,.315),smoothstep(.41,.78,mist));
 cloudColour*=mix(vec3(1.),vec3(1.32,.62,.34),climate.w);
 sky=mix(sky,mix(cloudColour,vec3(.109,.151,.216),night),c);
 sky=mix(sky,mix(vec3(.20,.251,.285),vec3(.044,.075,.106),night)*(.72+mist),climate.z)+bolt+air.w*vec3(.087,.114,.19);
 // A distant painted horizon hides the edge of the locally loaded patch.
 sky=mix(hills(v),sky,smoothstep(.058,.258,h));
 colour=vec4(grade(sky),1.);
}`;
export const particleVertex =
  head +
  `
layout(location=0) in vec3 position;
layout(location=1) in vec3 colour;
layout(location=2) in vec2 properties;
out vec4 glow;
void main(){
 gl_Position=project(position);
 gl_PointSize=clamp(abs(properties.x)*lens.w*lens.y*.5/max(.22,gl_Position.w),1.,320.);
 glow=vec4(colour,sign(properties.x)*properties.y*smoothstep(.12,.48,gl_Position.w));
}`;
export const particleFragment =
  head +
  `
in vec4 glow;
out vec4 colour;
void main(){
 vec2 pt=gl_PointCoord*2.-1.;
 float t=max(0.,1.-length(pt));
 if(glow.a<0.){
   float n=.66*noise2(pt*28.+vec2(0.,time*39.))+.34*noise2(pt*76.+vec2(-time*23.,time*65.));
   float rim=smoothstep(.06,.68,t+.46*(n-.5));
   vec3 tint=mix(glow.rgb*glow.rgb,vec3(1.,.83,.43),smoothstep(.55,.93,t+.4*(n-.55)));
   colour=vec4(grade(tint)*rim*(-glow.a)*(1.08+1.15*t),0.);
   return;
 }
 colour=vec4(grade(mix(glow.rgb,vec3(1.),t*t*t*.55))*t*t*glow.a,0.);
}`;
export const haloVertex =
  head +
  `
flat out float arcane;
flat out float haloGain;
void main(){
 vec4 lamp=lamps[gl_VertexID];
 float energy=lampPower[gl_VertexID];
 float airGlow=energy>0.?climate.z+.45*climate.x:0.;
 float range=length(lamp.xyz-eye);
 haloGain=abs(energy)*(1.-smoothstep(12.,23.,range))*(1.+.39*airGlow);
 // Test the emitter as well as the point fragments. This suppresses
 // light leaking around a roof edge when the flame itself is hidden.
 if(haloGain>.001 && immersed==1 && economy==0){
   for(int i=1;i<=12;i++){
     float t=float(i)/13.;
     vec3 q=mix(eye,lamp.xyz,t);
     vec4 hit=terrainAt(q.xz);
     float top=coverHeight(hit.g);
     if(hit.b>.56&&top<=cutawayY&&q.y<top&&q.y>coverHeight(hit.r)-.06){
       if(hit.b>.65&&hit.b<.9){haloGain=0.;break;}
       if(hit.b>.9)haloGain*=.85;
     }
     float roof=coverHeight(cell(q.xz).b);
     if(roof>min(lamp.y,eye.y)&&roof<max(lamp.y,eye.y)&&roof<=cutawayY){
       if(abs(q.y-roof)<.094+.04*abs(lamp.y-eye.y)){haloGain=0.;break;}
     }
   }
 }
 if(lamp.y>cutawayY){gl_Position=vec4(0.,0.,2.,1.);gl_PointSize=1.;arcane=0.;return;}
 arcane=lamp.w;
 gl_Position=project(lamp.xyz);
 // Clear the glass by a fixed world distance. A clip-space offset
 // would make halos shine through a distant wall as the eye recedes.
 gl_Position.z-=.105*.316/max(gl_Position.w-.316,.2);
 gl_PointSize=clamp(lens.w*lens.y*(1.84+.81*airGlow)/max(gl_Position.w,.1),2.,340.);
}`;
export const haloFragment =
  head +
  `
flat in float arcane;
flat in float haloGain;
out vec4 colour;
void main(){
 float r=length(gl_PointCoord-.5)*2.;
 float alpha=pow(max(0.,1.-r),3.)*(.055+.42*max(night,float(cavern))+.19*arcane);
 vec3 glow=mix(vec3(1.,.51,.13),vec3(.05,.70,1.),arcane);
 colour=vec4(grade(glow)*alpha*haloGain,0.);
}`;

// One depth-tested ribbon follows the actual harbour lamp. It ends at
// the first roof or wall in the worker field. No fullscreen ray march.
export const signalVertex =
  head +
  `
out vec3 where;
out vec2 polar;
void main(){
 vec3 lamp=lamps[0].xyz;
 vec3 axis=vec3(signalRay.x,-signalRay.w,signalRay.y);
 vec3 side=cross(axis,lamp-eye);
 side=dot(side,side)<.001?vec3(-axis.z,0.,axis.x):normalize(side);
 float d=.224+float(gl_VertexID>>1)*(signalRay.z-.224);
 float u=float(gl_VertexID&1)*2.-1.;
 // Interpolate signed metres. A normalised coordinate would have
 // different gradients on the two triangles of the widening ribbon.
 polar=vec2(d,(.161+d*.118)*u);
 where=lamp+axis*d+side*polar.y;
 gl_Position=project(where);
}`;
export const signalFragment =
  head +
  `
in vec3 where;
in vec2 polar;
out vec4 colour;
void main(){
 if(coverHeight(cell(where.xz).b)>where.y)discard;
 float d=polar.x;
 float f=1.-smoothstep(signalRay.z*.61,signalRay.z,d);
 float across=polar.y/(.161+d*.118);
 float u=across*across;
 vec2 drift=(where.xz+anchor.xz)*.736-time*vec2(.107,.061);
 float haze=economy==0?.79+.42*noise2(drift):1.;
 float core=.31*exp2(-12.4*u)+.69*exp2(-3.45*u);
 float streak=.96+.04*sin(across*19.+time*.68);
 float falloff=(.84+.55*climate.z+.14*climate.x)/(1.+.154*d);
 float gain=f*smoothstep(.24,.83,night)*falloff*core*streak*haze*(1.-smoothstep(.72,1.,u));
 colour=vec4(grade(vec3(1.,.69,.294))*gain*.69,0.);
}`;

// Camera-relative instances use world-space seeds. They do not consume
// the combat particle budget and are depth tested against solid geometry.
export const weatherVertex =
  head +
  `
out vec2 uv;
out vec3 light;
float rand(float x){return fract(sin(x*43.157)*7543.557);}
void main(){
 float k=float(gl_InstanceID)+1.;
 vec3 seed=vec3(rand(k),rand(k+5.33),rand(k+7.61));
 bool rain=climate.x>0.;
 vec3 extent=cavern==1?vec3(11.,5.,11.):vec3(19.,10.,19.);
 float fall=rain?10.:cavern==1?.11:1.04;
 vec3 drift=vec3(0.,-fall*time,0.);
 drift.xz=weatherDrift;
 if(!rain)drift.x+=sin(time*1.35+k)*.45;
 vec3 centre=mod(seed*extent+drift-eye-anchor,extent)-extent*.5;
 float d=length(centre);
 float fade=(1.-smoothstep(extent.x*.32,extent.x*.51,d))*smoothstep(.5,1.45,d);
 vec3 pos=centre+eye;
 if(cavern==0){
   float cover=coverHeight(cell(pos.xz).b);
   if(cover<=cutawayY)fade*=smoothstep(0.,.24,pos.y-cover);
 }
 uv=vec2((gl_VertexID&1)==0?-1.:1.,gl_VertexID<2?-1.:1.);
 float size=rain?.005:cavern==1?.018:.035;
 pos+=basis[0]*uv.x*size+(rain?vec3(-.022*gust*breeze.x,.155,-.022*gust*breeze.y):basis[1]*size)*uv.y;
 gl_Position=project(pos);
 light=(cavern==1?vec3(.35,.25,.13):rain?vec3(.17,.21,.23):vec3(.68,.75,.81))*fade*(1.-night*.55);
}`;
export const weatherFragment =
  head +
  `
in vec2 uv;
in vec3 light;
out vec4 colour;
void main(){colour=vec4(light*max(0.,1.-dot(uv,uv)),0.);}`;

// A single instanced strip pass for translucent local weather. Each effect
// keeps its original world seed across camera pans and streamed neighbours.
export const airVertex =
  head +
  `
layout(location=0) in vec4 emitter;
flat out int effect;
out vec2 uv;
out vec4 light;
flat out vec2 variation;
vec3 windowTone(int code){
  int pigment=(code>>3)&3;
  return pigment==2?vec3(.69,.904,1.14):pigment==3?vec3(1.16,.727,.482):
    pigment==1?vec3(1.03,.928,.81):vec3(1.);
}
void main(){
 int token=int(emitter.w);
 effect=token&63;
 float phase=float((token>>6)&1023)/1024.;
 float aux=float(token>>16);
 float a=phase*6.2831853;
 float t=time+a;
 vec3 p=emitter.xyz;
 uv=vec2((gl_VertexID&1)==0?-1.:1.,gl_VertexID<2?-1.:1.);
 vec3 right=basis[0],up=basis[1];
 vec2 size=vec2(.042);
 vec3 c=vec3(.72,.79,.87);
 float f=.5;
 float age=fract(phase+time*.21);
 float fade=p.y>cutawayY?0.:1.;
 float d=distance(eye,p);
 if(immersed==1)fade*=smoothstep(.19,.62,d)*(1.-smoothstep(12.,22.,d));
 if(effect>=18&&effect<=20){
   bool drop=effect==19;
   age=phase;
   float phi=aux*.02464;
   float arc=age*(1.-age);
   p.xz+=vec2(cos(phi),sin(phi))*(.046+age*(.13+.10*fract(aux*.745)));
   p.y+=drop?arc*(.54+.69*fract(aux*.38)):.02+.19*age;
   size=drop?vec2(.01,.027):vec2(.056+.12*age);
   c=drop?vec3(.69,.85,.96):effect==20?vec3(.85,.89,.98):vec3(.64,.48,.31);
   c*=1.-night*.75;
   f=(drop?.78:.29)*(1.-age);
 }else if(effect==1){
   float q=sin(age*3.14159);
   float spiral=1.62*time-11.2*age+dot(p.xz+anchor.xz,vec2(.51,.32));
   p+=vec3(.23*q*sin(spiral),age*(3.46-.49*gust),.217*q*cos(spiral));
   p.xz+=breeze*age*age*(.41+gust*1.51);
   size=vec2(.159,.212)+age*.713;
   c=mix(vec3(.267,.244,.218),vec3(.141,.163,.21),night)+vec3(.346,.36,.369)*age;
   f=(.316+.516*q)*(1.-age);
 }else if(effect==31){
   p+=vec3(cos(a+time*.38)*.7,.126*sin(.4*t),sin(.29*time+a)*.59);
   p.xz+=breeze*(.421*sin(.26*time+a));
   size=vec2(1.71,.644+.133*cos(.81*time+a));
   c=vec3(.132,.931,.669);
   f=(.232+.141*sin(a+time*.53))*ghostShip.w;
 }else if(effect==32){
   float angle=aux*6.2831853/256.;
   right=vec3(-sin(angle),0.,cos(angle));
   up=vec3(cos(angle),0.,sin(angle));
   float pulse=sin(3.21*time+a);
   size=vec2(.51+.28*phase,.781+.123*pulse);
   c=vec3(.648,.863,.842)*(1.-.72*night);
   f=(.712-.574*phase)*(.809+.188*pulse);
 }else if(effect==29||effect==30){
   bool ash=effect==30;
   bool hearth=aux>.5;
   age=fract(time*(ash?.49:1.04)+phase);
   float spiral=time*3.71+3.*age+a;
   p.xz+=vec2(sin(spiral),cos(spiral))*(.069+.118*age);
   float outside=hearth?0.:1.;
   p.xz+=breeze*outside*age*age*gust*.34;
   p.y+=age*(hearth?.358:ash?1.27:.924);
   size=ash?vec2(.021,.017):vec2(.012,.029);
   c=ash?vec3(.483,.431,.378):vec3(1.524,.572,.119);
   f=(ash?.412:.91)*(1.-age)*(1.-.84*outside*climate.x);
 }else if(effect==21){
   p+=vec3(sin(t*.583),sin(t*.411),cos(t*.72))*.156;
   if(economy==0){
     float floor=coverHeight(terrainAt(p.xz).r);
     float stir=pressure(vec3(p.x,floor,p.z))*(1.-smoothstep(.42,1.96,p.y-floor));
     p+=vec3(.11*sin(t*3.2),.24,.104*cos(t*3.7))*stir;
   }
   size=vec2(.004+.008*phase);
   bool along=(int(aux)&1)==1;
   p.xz+=(along?vec2(1.,0.):vec2(0.,1.))*dayArc*.21;
   c=mix(vec3(1.,.87,.59)*windowTone(int(aux)),vec3(.63,.403,.141),night);
   f=(.45+.32*sin(t*3.16))*(1.-.64*climate.z);
 }else if(effect==24||effect==25){
   bool glows=effect==25;
   float beat=t*(glows?1.15:4.81);
   p+=vec3(.26*sin(beat),.096*cos(beat*.673),.23*cos(beat*.782));
   p.xz+=breeze*gust*.123*sin(t*1.33);
   float flash=smoothstep(.14,.92,sin(2.2*t+1.3*sin(a+time)));
   size=vec2(glows?.026+.028*flash:.01);
   c=glows?vec3(1.69,1.416,.462):vec3(.116,.097,.083);
   f=(1.-climate.z)*(1.-clamp(climate.x+climate.y,0.,1.))*
       (glows?night*(.119+.86*flash):.82*(1.-night));
 }else if(effect==22){
   vec2 road=vec2(sin(t*1.21+sin(.94*t)),cos(t*.787));
   p+=vec3(road.x*.604,.113+.198*sin(.91*t)+.079*sin(3.14*t),road.y*.671);
   size=vec2(.061,.048)*(.77+.21*sin(a));
   c=phase>.61?vec3(.607,.843,1.):phase>.33?vec3(1.,.521,.142):vec3(1.,.94,.584);
   f=(1.-night)*(1.-climate.z)*(1.-clamp(climate.x+climate.y,0.,1.));
 }else if(effect==23){
   age=fract(time*.407+phase);
   p+=vec3(.096*sin(a+age*7.),age*1.69,.13*cos(a+age*6.));
   p.xz+=breeze*age*age*gust;
   size=vec2(.017,.041)*(1.-.79*age);
   c=vec3(1.46,.464,.11);
   f=(1.-age)*night*(1.-.83*climate.x);
 }else if(effect==2){
   float span=aux/16.;
   float height=.5*span;
   size=vec2(.022+.033*climate.x,height);
   up=vec3(-.052*gust*breeze.x,1.,-.052*gust*breeze.y);
   p-=up*height;
   f=climate.x*.67;
 }else if(effect==3){
   age=fract(phase+time*.97);
   p+=vec3(sin(a)*.38,1.14*age-age*age,.46*cos(a));
   size=vec2(.245+age*.53,.224+age*.236);
   c=vec3(.75,.89,.94);
   f=sin(age*3.14159)*.48;
 }else if(effect==4||effect==17){
   bool along=(int(aux)&1)==1;
   vec3 tangent=along?vec3(1.,0.,0.):vec3(0.,0.,1.);
   vec3 normal=along?vec3(0.,0.,1.):vec3(1.,0.,0.);
   vec3 dir=dot(eye-p,normal)<0.?-normal:normal;
   int flags=int(aux);
   bool positive=dot(dir,normal)>.5;
   bool inside=(flags&(positive?2:4))!=0;
   bool opposite=(flags&(positive?4:2))!=0;
   // A through-window needs a real roof on the receiving side during
   // daylight, or a lit room behind it on the exterior during the night.
   vec2 sunlight=normalize(vec2(-.61+dayArc*1.41,-.57));
   float incidence=max(0.,dot(dir.xz,-sunlight));
   float daylight=(inside&&!opposite?.13+.87*incidence:0.)*(1.-night);
   float lamplight=!inside&&opposite?night:0.;
   float v=.5-.5*uv.y;
   float aperture=(flags>>5)==0?1.:clamp(float(flags>>5)*.25,.39,1.52);
   float extent=mix(1.76+1.19*abs(dayArc),1.46,night)*aperture;
   vec4 hit=terrainAt(p.xz+dir.xz*.748);
   float h=coverHeight(hit.r);
   if(p.y-h<.54||p.y-h>3.1||p.y>cutawayY)fade=0.;
   if(hit.b>.705&&hit.b<.9&&coverHeight(hit.g)>h+.711)fade=0.;
   vec2 drift=-tangent.xz*dot(sunlight,tangent.xz)*.42*(1.-night);
   vec2 forward=dir.xz+drift;
   if(economy==0){
     for(int i=1;i<=3;i++){
       float d=.53+float(i)*.78;
       if(d>=extent*1.34)break;
       vec4 obstacle=terrainAt(p.xz+forward*d);
       if((obstacle.b>.705&&coverHeight(obstacle.g)>h+.282)||abs(coverHeight(obstacle.r)-h)>.346){
         extent=min(extent,(d-.535)*.71);
         break;
       }
     }
   }
   float travel=effect==17?extent*(.67+.653*v):extent*v;
   p.xz+=forward*(.174+travel);
   p.y=effect==17?h+.019:mix(p.y,h+.062,v);
   right=tangent;
   size=vec2((effect==17?.508:.297)+v*.208,0.);
   vec3 sunTint=mix(vec3(1.11,1.056,.86),vec3(1.47,.69,.27),climate.w);
   c=mix(sunTint*windowTone(flags),vec3(1.48,.748,.278),night);
   f=(effect==17?.522:.247)*(daylight*(1.-climate.z*.71)+lamplight*.72);
   fade*=smoothstep(.38,.93,extent);
 }else if(effect==5){
   p.x+=sin(t*.325)*1.165;
   p.y+=cos(t*.367)*.137;
   size=vec2(2.55,.531);
   c=mistColour();
   f=.069+.219*climate.z+.044*night;
 }else if(effect==6||effect==16){
   age=fract(phase+time*.312);
   if(effect==6){
     float u=min(1.,age/.208);
     size=vec2(.013,.029+.058*u);
     p.y+=aux/32.*(1.-u*u);
     f=.84*smoothstep(.0,.04,age)*(1.-smoothstep(.20,.208,age));
   }else{
     float u=clamp((age-.208)*5.11,0.,1.);
     size=vec2(.224*u);
     f=.36*(1.-u);
   }
 }else if(effect==7||effect==9||effect==14){
   bool dust=effect==9;
   p+=vec3(.53*sin(t*.71+a),.35+.46*sin(t*.95),.41*cos(t*.81));
   size=vec2(dust?.018:effect==7?.048:.033);
   c=dust?vec3(.51,.42,.29):effect==7?vec3(.655,.93,.35):vec3(1.,.839,.284);
   f=(dust?.41:.94)*(.62+.38*sin(t*4.141));
   if(effect==14)f*=smoothstep(.14,.74,night);
 }else if(effect==8||effect==15){
   float orbit=t*(1.362+.474*phase);
   float lift=.235*sin(t*2.43);
   vec2 offset=vec2(.926*sin(orbit),.618*sin(orbit*2.));
   p.xz+=offset;
   if(effect==8)p.y+=lift;
   else p.xz+=vec2(.18,.16)*(1.+lift);
   size=effect==8?vec2(.349,.151):vec2(.438,.186);
   c=vec3(.021,.017,.024);
   f=effect==8?.938:.34;
 }else if(effect==27){
   float h=.5+.5*uv.y;
   float gap=1.-smoothstep(.143,.641,climate.z);
   float summerShade=uSeason.y*(1.-smoothstep(0.,1.,abs(uSeason.x-1.)));
   p.y+=h*(3.28+phase*1.41);
   p.xz+=h*vec2(-.82+.67*dayArc,-.73)+.041*sin(.72*time+a)*breeze;
   vec2 side=vec2(basis[0].x,basis[0].z);
   right=vec3(side.x,0.,side.y);
   size=vec2(.483-.239*h,0.);
   c=mix(vec3(.964,1.056,.713),vec3(1.34,.769,.391),climate.w);
   f=(economy==0?.136:0.)*(1.-night)*gap*(1.-.26*summerShade);
 }else if(effect==28){
   age=phase;
   float bearing=aux*6.2831853/256.;
   float rise=1.-(1.-age)*(1.-age);
   vec2 route=vec2(cos(bearing),sin(bearing));
   p.xz+=route*(1.71*rise+5.33*age)+breeze*.362*gust*age;
   p.y+=rise*2.88+age*1.51+.068*sin(37.37*age);
   a=bearing;
   c=mix(vec3(.086,.073,.049),vec3(.039,.042,.054),phase);
   f=.94*smoothstep(.0,.112,age)*(1.-smoothstep(.67,1.,age));
   size=vec2(.256,.138);
 }else if(effect==26){
   age=phase;
   float direction=aux*6.2831853/256.;
   right=vec3(-sin(direction),0.,cos(direction));
   up=vec3(cos(direction),0.,sin(direction));
   p-=up*.28*age;
   size=vec2(.093+.41*age,.156+.386*age);
   c=vec3(.781,.929,.96)*(1.-night*.715);
   f=(1.-age)*.74;
 }else if(effect==10||effect==13){
   bool rain=effect==13;
   age=fract(phase+time*(rain?1.32:.38));
   size=vec2(.037+age*(rain?.193:.12));
   f=(rain?climate.x*.43:.28)*(1.-age);
 }else if(effect==11){
   age=fract(phase+time*.37);
   p+=vec3(.32*sin(t),age*1.47,.14*cos(a));
   size=vec2(.44,.67)*(.53+age);
   c=mix(vec3(1.09,.496,.14),vec3(.213,.184,.16),age);
   f=sin(age*3.14159)*.368;
 }else if(effect==12){
   p+=vec3(.442*sin(t*2.74),.141*sin(time*6.92+a),.422*cos(t*2.74));
   size=vec2(.034,.012);
   c=vec3(.987,.733,.299);
   f=smoothstep(.31,.71,night)*(.72+.28*sin(time*32.+a));
 }
 if(effect==10||effect==13||effect==15||effect==16){
   right=vec3(1.,0.,0.);
   up=vec3(0.,0.,1.);
 }
 vec3 pos=p+(uv.x*size.x)*right+(uv.y*size.y)*up;
 if(effect==2||effect==3||effect==10||effect==13)c*=1.-night*.74;
 light=vec4(c,fade*f);
 variation=vec2(a,age);
 gl_Position=light.a>.0004?project(pos):vec4(0.,0.,2.,1.);
}
`;

export const airFragment =
  head +
  `
flat in int effect;
in vec2 uv;
in vec4 light;
flat in vec2 variation;
out vec4 colour;
void main(){
 float a=variation.x;
 float age=variation.y;
 float alpha=light.a;
 float r=dot(uv,uv);
 if(effect==25){
   alpha*=.69*(1.-smoothstep(.003,.084,r))+.31*pow(max(0.,1.-r),3.);
 }else if(effect==1||effect==3||effect==5||effect==11||effect==18||effect==20||effect==31){
   vec2 q=uv*vec2(2.06,2.77)+vec2(a,-age*3.);
   float billow=.68*noise2(q)+.32*noise2(q*3.42+time*.43);
   alpha*=smoothstep(.035,.831,billow)*(1.-smoothstep(.019,.96,r));
 }else if(effect==2){
   float braid=.141*sin(uv.y*12.+a-time*4.);
   float filament=1.-smoothstep(.01,.229,abs(uv.x-braid));
   float drip=noise2(vec2(a,uv.y*11.+time*27.));
   alpha*=filament*(.243+.74*drip)+.38*(1.-abs(uv.x))*smoothstep(.51,.92,drip);
 }else if(effect==17){
   vec2 glass=abs(uv);
   float rim=max(glass.x,glass.y);
   float bar=min(glass.x,abs(uv.y-.16));
   // The projected main mullion and the smaller lead diamonds share
   // the proportions of the panel drawn in diorama-joinery.
   vec2 lead=abs(fract(vec2(uv.x*2.+uv.y*2.,uv.x*2.-uv.y*2.))-.5);
   float lattice=smoothstep(.011,.082,min(lead.x,lead.y));
   alpha*=smoothstep(.042,.114,bar)*(1.-smoothstep(.706,.978,rim))*(.47+.53*lattice);
 }else if(effect==22){
   float flap=.23+.77*abs(sin(time*16.36+a));
   vec2 v=vec2(abs(uv.x)/flap,uv.y);
   float fore=length((v-vec2(.477,.237))*vec2(2.03,1.53));
   float hind=length((v-vec2(.317,-.316))*vec2(3.08,2.14));
   float wing=min(fore,hind);
   float body=length(uv*vec2(11.,1.73));
   alpha*=1.-smoothstep(.89,1.,min(body,wing));
   float spot=length((v-vec2(.619,.399))*vec2(8.,7.));
   vec3 tint=mix(vec3(.19,.132,.092),light.rgb,(1.-smoothstep(.71,.91,wing))*smoothstep(.61,.92,spot)*smoothstep(.36,.86,body));
   colour=vec4(grade(tint)*alpha,alpha);
   return;
 }else if(effect==4){
   vec2 q=uv*vec2(8.,3.)+vec2(a,.052*time);
   float streak=(.48+.52*noise2(q))*(.45+.55*smoothstep(.03,.143,abs(uv.x)));
   alpha*=streak*(.65+.35*uv.y)*(1.-smoothstep(.374,1.,abs(uv.x)))*smoothstep(-1.,-.39,uv.y);
 }else if(effect==27){
   float lobe=(1.-smoothstep(.32,.998,abs(uv.x)))*(1.-smoothstep(.552,1.,abs(uv.y)));
   float streak=noise2(vec2(uv.x*9.1+a,uv.y*.43+.091*time));
   alpha*=lobe*(.26+.73*streak);
 }else if(effect==28){
   float x=abs(uv.x);
   float flap=sin(39.2*age+a)*.651;
   float wing=uv.y-x*flap-.216*sin(x*3.141593);
   float body=length(vec2(x*4.3,uv.y+.04))-.409;
   float feather=abs(wing)-(.226-.174*x+.017*sin(35.*x));
   alpha*=1.-smoothstep(-.037,.048,min(body,max(feather,x-.998)));
 }else if(effect==32){
   float wave=noise2(uv*vec2(6.7,3.8)+vec2(a,time*.91));
   alpha*=smoothstep(.27,.768,wave)*(1.-smoothstep(.087,.994,r));
 }else if(effect==26){
   float radius=sqrt(r)+.042*sin(uv.x*13.+age*3.);
   float ring=1.-smoothstep(.009,.108,abs(radius-.785));
   float inner=1.-smoothstep(.016,.09,abs(radius-.47));
   alpha*=(ring+inner*.412)*(.67-.27*uv.y);
 }else if(effect==10||effect==13||effect==16){
   alpha*=1.-smoothstep(.014,.162,abs(sqrt(r)-.837));
 }else if(effect==8||effect==15){
   float x=abs(uv.x);
   float flap=sin(time*19.71+a)*.59;
   float y=uv.y-x*flap;
   float line=.12+.27*sin(x*3.82);
   float scallop=.165*abs(sin(x*11.4));
   float wing=max(y-line,line-.44+scallop+x*x*.335-y);
   float body=length(vec2(x*3.4,uv.y))-.393;
   float wingShape=min(wing,body);
   alpha*=1.-smoothstep(-.037,.074,wingShape);
   if(effect==15)alpha*=.84-.35*r;
 }else{
   float centre=max(0.,1.-r);
   alpha*=centre*centre;
 }
 colour=vec4(grade(light.rgb)*alpha,alpha);
}
`;
