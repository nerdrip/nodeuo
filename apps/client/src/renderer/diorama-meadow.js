import { woodlandSeeds } from './diorama-woodland.js';
import { head } from './diorama-shaders.js';
import { noise, classify } from './diorama-ground.js';

// Instance rows are local positions and a motif. Per-blade motion, petal
// colour, wind, glowing pollen and ember trajectories live entirely on GPU.
export function meadowSeeds(model, field) {
  const result = [];
  if (model.underground || !model.half || !field) return result;
  const side = model.half * 2 + 2;
  woodlandSeeds(model, field, result);
  for (let i = 0; i < model.ground.length; i++) {
    const t = model.ground[i],
      { x, z, y } = t;
    if (x * x + z * z > 260 || !t.known || field[((z + 32) * 64 + x + 32) * 4 + 2] || classify(t)[1] !== 12)
      continue;
    if ([1, side, side + 1].some((off) => model.ground[i + off]?.y !== y)) continue;
    const a = noise((x + model.ox) * 29, z + model.oz);
    const b = noise((z + model.oz) * 7, x + model.ox);
    if (a > 0.45) result.push(x + b - 0.5, y, z + a - 0.65, b > 0.81 ? 2 : 1);
    if (a < 0.055) result.push(x, y, z, 3);
  }
  return result.slice(0, 3200);
}
export function livingSeeds(model, sites) {
  const rows = [];
  for (const s of sites ?? []) {
    if (s.map !== model.map) continue;
    const x = s.x - model.ox,
      z = s.y - model.oz,
      y = (s.z - model.height) / 7;
    if (x * x + z * z > 784) continue;
    const rad = Math.min(s.radius, 5);
    const seed = (a, b, c, k) => rows.push(x + a, y + b, z + c, k);
    if (s.phase === 'burning' || s.spell === 'hearth')
      for (const p of s.parts.length ? s.parts : [s]) {
        if (p.phase !== 'burning' && s.spell !== 'hearth') continue;
        for (let j = 0; j < 8; j++)
          seed(p.x - s.x + Math.sin(j) * 0.173, (p.z - s.z) / 7, p.y - s.y + Math.cos(j) * 0.173, 6);
      }
    if (s.spell === 'arches' || s.spell === 'sanctuary') {
      for (const sign of [-1, 1])
        for (let i = 0; i <= 44; i++) {
          const a = (i / 44) * Math.PI;
          seed(Math.cos(a) * 1.58, Math.sin(a) * 2.8, sign * rad, 5 + i / 64);
        }
    }
    for (let i = 0; i < 128; i++) {
      const a = i * 2.39996,
        r = rad * Math.sqrt((i + 0.5) / 128);
      if (s.spell === 'bloom' || s.spell === 'sanctuary') {
        const x = Math.sin(a) * r;
        if (Math.abs(x) > 0.94 || i % 4 === 0) seed(x, 0, Math.cos(a) * r, i % 4 ? 7 : 3);
      }
      if (s.spell === 'rain') seed(Math.sin(a) * r, 0, Math.cos(a) * r, 8);
      if (s.phase === 'rebuilding' && i < 32) seed(Math.sin(a) * r, 0, Math.cos(a) * r, 9);
    }
  }
  return rows;
}
const vertex =
  head +
  `
layout(location=0) in vec4 seed;
out vec3 rgb;
out vec2 spot;
flat out int leaf;
void main(){
  spot=vec2(0.);
  int motif=int(seed.w),blade=gl_VertexID/6;
  leaf=motif==4?1:0;
  int corner=int[6](0,1,2,2,1,3)[gl_VertexID%6];
  float b=float(blade);
  vec3 p=seed.xyz;
  float n=fract(dot(p.xz+anchor.xz,vec2(.7147,.379)));
  float a=n*6.28+b*2.4;
  float height=float(corner>>1),side=float(corner&1)-.5;
  float rate=time*(.67+n*.28);
  float span=distance(p,eye);
  float fade=immersed==0?1.:1.-smoothstep(10.,17.,span);
  if(fade==0.||p.y>cutawayY){gl_Position=vec4(0.,0.,2.,1.);return;}
  float autumn=uSeason.y*(1.-smoothstep(.0,.97,abs(uSeason.x-2.)));
  float winter=uSeason.y*(1.-smoothstep(.0,.91,abs(uSeason.x-3.)));
  if(motif>=10&&motif<=12){
    vec2 axis=vec2(cos(a),sin(a));
    vec2 across=vec2(-axis.y,axis.x);
    float size=fade* (.71+.43*n);
    spot=vec2(side*2.,height);
    if(motif==10){
      leaf=2;
      float lifted=.62+.34*sin(b*5.+n);
      float bend=pressure(p);
      p.xz+=size*(axis*(.029+height*(.385-.154*lifted))+
        across*side*(.067+.083*height));
      p.xz+=height*size*breeze*gust*.048*exposure(p)*breezePulse(p+anchor);
      p.y+=size*height*(.163+.152*lifted)*(1.-.56*bend);
      rgb=mix(vec3(.089,.146,.039),vec3(.409,.542,.172),height)*(.89+.139*lifted);
      rgb=mix(rgb,vec3(.489,.295,.073),.63*autumn);
    }else if(motif==11){
      leaf=3;
      float width=(.051+.047*fract(a*.47))*size;
      p.xz+=axis*(.052+.245*fract(a*.67))+(axis*(height-.5)*1.76+across*side)*width;
      p.y+=.003*b+width*height*.184;
      if(economy==0 && span<8.){
        float stir=pressure(p);
        p.xz+=axis*.127*stir;
        p.y+=stir*width*(.36+height*.81+.29*sin(time*6.+a));
      }
      rgb=mix(vec3(.19,.132,.047),vec3(.468,.263,.077),fract(a*.373));
      rgb=mix(rgb,vec3(.711,.302,.061),.45*autumn);
    }else{
      // Two crossed pairs per mushroom share the eight meadow quads.
      float second=step(4.,b);
      float cap=step(2.,mod(b,4.));
      float angle=n*6.28+mod(b,2.)*1.5708;
      size*=1.-second*.31;
      p.xz+=vec2(second-.53,.7*second-.28)*.18;
      p.xz+=vec2(sin(angle),cos(angle))*side*size*mix(.042,.169,cap);
      p.y+=size*mix(height*.112,.092+height*.082,cap);
      leaf=cap>.5?4:0;
      rgb=cap>.5?mix(vec3(.399,.136,.049),vec3(.736,.367,.114),height):vec3(.694,.578,.327);
      if(cap<.5)spot=vec2(0.);
    }
    rgb*=1.-night*.79;
    rgb=mix(rgb,vec3(.579,.648,.697)*(1.-night*.73),.47*winter+.42*air.z);
  }else if(motif<=2||motif==7){
    float bent=pressure(p);
    vec2 dir=vec2(cos(a),sin(a));
    float meadowTone=noise2((p.xz+anchor.xz)*.287);
    float size=(.14+.173*n+.176*meadowTone)*fade;
    float h=size*(1.-b*.054)*(1.-bent*.78);
    float flutter=sin(rate*2.+(p.z+anchor.z)*1.1+(p.x+anchor.x)*.72);
    float sway=(breezePulse(p+anchor)+.43*flutter)*gust*.19*exposure(p);
    p.xz+=size*(dir*(height*(.18+.31*bent+b*.065))+vec2(dir.y,-dir.x)*side*mix(.14,.014,height));
    p.xz+=breeze*sway*height*h;
    p.y+=height*h;
    vec3 tip=mix(vec3(.386,.536,.251),vec3(.682,.592,.243),.7*meadowTone+.3*n);
    tip=mix(tip,vec3(.617,.391,.113),.51*autumn);
    tip=mix(tip,vec3(.641,.597,.463),.62*winter);
    rgb=mix(vec3(.119,.157,.066),tip,height)*(.8+.34*n);
    if((motif==2||motif==7)&&blade>=3){
      p=seed.xyz+vec3(breeze.x*sway,1.,breeze.y*sway)*size;
      p.xz+=size*(dir*height*.147+vec2(dir.y,-dir.x)*side*mix(.01,.136,height));
      p.y+=height*size*.062;
      rgb=mix(vec3(1.,.51,.06),motif==7?mix(vec3(.96,.41,.69),vec3(.42,.78,1.),n):vec3(1.,.95,.74),height);
    }
    rgb*=mix(vec3(.91,.97,.88),vec3(.21,.32,.49),night);
    if(motif==7)rgb+=blade>=3?vec3(.52,.36,.15)*(.78+.18*sin(rate*2.+n*9.)):vec3(.051,.131,.079);
    else rgb=mix(rgb,vec3(.68,.76,.82)*(.95-night*.56),air.z);
  }else{
    float cycle=fract(rate+n+b*.19);
    spot=vec2(side,height-.5)*2.;
    float scale=.012;
    rgb=vec3(1.,.91,.37);
    if(motif==3){
      p+=vec3(sin(rate+a),.58+n+.26*sin(rate*1.32+a),cos(a-rate*.72));
      scale=.028*night*(.66+.34*cos(a+rate*5.))*(1.-climate.z);
      p.xz+=breeze*gust*.31*exposure(p)*sin(rate);
    }else if(motif==4){
      cycle=fract(rate*.219+n+b*.497);
      float spin=a+rate*3.72;
      float pulse=breezePulse(p+anchor);
      p+=vec3(cos(a),3.54*(1.-cycle)+.096*sin(spin),sin(a));
      float draft=exposure(p);
      vec2 swirl=vec2(sin(cycle*6.+a),cos(a-cycle*6.));
      p.xz+=swirl*(.39+.61*draft)+breeze*cycle*gust*(.38+.53*pulse)*draft;
      vec2 turn=vec2(cos(spin),sin(spin));
      vec2 off=turn*side*.619+vec2(-turn.y,turn.x)*(height-.5)*(1.+.47*sin(spin*.719));
      p+=.109*fade*min(1.3,gust)*sin(cycle*3.14)*(basis[0]*off.x+basis[1]*off.y);
      scale=0.;
      rgb=mix(vec3(.518,.341,.129),vec3(.377,.413,.12),fract(n+b*.742));
      rgb=mix(rgb,vec3(.773,.316,.065),autumn);
      rgb*=1.-night*.8;
    }else if(motif==5){
      float index=round(fract(seed.w)*64.);
      float arc=index*3.141593/44.;
      if(blade<=3){
        float u=min(44.,index+height)*3.141593/44.;
        vec2 axis=vec2(cos(u),sin(u));
        p.xy+=axis*vec2(1.58,2.8)-vec2(cos(arc),sin(arc))*vec2(1.58,2.8);
        float width=blade==0?.056:.016;
        float band=blade==0?0.:blade==1?.107:blade==2?-.11:.076*sin(18.*u+time);
        p.xy+=axis*(band+side*width);
        rgb=blade==0?vec3(.09,.79,.78):blade==3?vec3(.56,1.,.95):vec3(1.,.78,.342);
        rgb*=.86+.14*cos(u*16.-time*2.);
        scale=0.;spot=vec2(0.);
      }else{
        p.xz+=vec2(sin(a+rate),cos(a-rate))*.156;
        p.y+=.255*cycle;
        scale=.068+.034*sin(a+rate*4.);
        rgb=mix(vec3(.12,.77,.94),vec3(1.,.85,.54),cycle);
      }
    }else if(motif>=13&&motif<=16){
      // The spark bed and the furnace lamp share a heat sample. A short
      // flare lifts the hottest cinders above the usual updraft.
      float fire=forges[motif-13].w;
      if(fire<.06||time==0.){gl_Position=vec4(0.,0.,2.,1.);return;}
      float arc=cycle*(.43+.58*fire);
      p+=vec3(.165*sin(a+arc*2.),arc,.187*cos(a));
      p.xz+=breeze*arc*arc*.14*exposure(p);
      scale=.036*fade*min(1.3,fire)*(1.-cycle);
      rgb=mix(vec3(1.,.96,.56),vec3(.88,.14,.012),cycle);
    }else if(motif==6||motif==9){
      p+=vec3(sin(a+cycle*2.)*.19,cycle*1.91,cos(a)*.24);
      scale=.038*(1.-cycle);
      rgb=mix(vec3(1.,.82,.31),vec3(.87,.17,.02),cycle);
    }else{
      p+=vec3(sin(a)*.33,(1.-fract(cycle*2.))*3.05,cos(a)*.33);
      scale=.009;
      rgb=vec3(.53,.73,.81);
    }
    p+=fade*scale*(basis[0]*side+basis[1]*(height-.5)*(motif==8?9.:1.3));
  }
  gl_Position=project(p);
}`;
const fragment = `#version 300 es
precision highp float;
precision highp int;
in vec3 rgb;
in vec2 spot;
flat in int leaf;
out vec4 colour;
void main(){
  float radius=dot(spot,spot);
  if(leaf==2||leaf==3){
    float rib=abs(spot.x);
    float edge=pow(max(0.,sin(spot.y*3.141593)),.668);
    float veins=fract(spot.y*9.4-.433*rib);
    float teeth=leaf==2?.594+.395*sin(veins*3.141593):.944;
    if(rib>edge*teeth+.027)discard;
    vec3 surface=rgb*(.84+.137*sin(veins*3.141593)+.17*spot.x);
    colour=vec4(surface+.36*rgb*(1.-smoothstep(.0,.067,rib)),1.);
    return;
  }
  if(leaf==4){
    float y=spot.y;
    if(y>1.-spot.x*spot.x*.83||y<.162*spot.x*spot.x)discard;
    float fleck=sin(spot.x*16.4)*cos(y*14.);
    colour=vec4(rgb*(.89+.44*smoothstep(.807,.974,fleck)+.138*spot.x),1.);
    return;
  }
  if(leaf==1){
    if(abs(spot.x)>.947*(1.-pow(abs(spot.y),1.46)))discard;
    colour=vec4(rgb*(.85+.22*spot.x+.27*(1.-smoothstep(.0,.162,abs(spot.x)))),1.);
    return;
  }
  if(radius>1.)discard;
  colour=vec4(rgb*(1.-radius*.55),1.);
}`;

export function meadow(gl, { program, own, stats }) {
  let base = [],
    model,
    key = null,
    count = 0,
    pass;
  const vao = own(gl.createVertexArray(), gl.deleteVertexArray);
  const buffer = own(gl.createBuffer(), gl.deleteBuffer);
  gl.bindVertexArray(vao);
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 16, 0);
  gl.vertexAttribDivisor(0, 1);
  return {
    scene(next, mesh) {
      model = next;
      base = next ? meadowSeeds(next, mesh.field) : [];
      key = null;
      count = 0;
    },
    draw(view, bind, low) {
      if (!model) return;
      const sites = view.living?.sites;
      const signature =
        (low ? 'l' : 'h') +
        (view.forges?.map(h => h.serial).join(',') ?? '') + ':' +
        (sites?.length
          ? sites.map((s) => [s.id, s.x, s.y, s.z, s.phase, s.health, s.spell, s.radius].join('/')).join('|')
          : '');
      if (signature !== key) {
        const spell = livingSeeds(model, sites);
        for (const [i, h] of (view.forges ?? []).entries())
          spell.push(h.x, h.y - 0.205, h.z, 13 + i);
        const data = new Float32Array(low ? spell : base.concat(spell));
        gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
        gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
        stats.uploadBytes += data.byteLength;
        count = data.length / 4;
        key = signature;
      }
      stats.meadowInstances = count;
      if (!count) return;
      bind((pass ??= program(vertex, fragment)));
      gl.bindVertexArray(vao);
      gl.drawArraysInstanced(gl.TRIANGLES, 0, 48, count);
      stats.draws++;
      stats.triangles += count * 16;
    },
  };
}
