// Joint fitting for sleeves cut from the registered front plates. All distances
// use the portrait's 4x canvas. Keep ornaments, cuffs and lining with their arm.
import { raisedArms } from './originals-wardrobe-posed-body.mjs';
import { project, stance } from './originals-wardrobe-stance.mjs';

// [wrist row, cuff end, forearm radius at cuff, skirt rejoin row].
// Bell sleeves have a long hanging lining behind the embroidered cuff.
// Heights vary even on robes with the same hem.
const shirts = {
  434:[442,485],435:[509,541],691:[501,539],733:[519,543],734:[500,539],
  736:[509,541],907:[501,550,41],908:[500,541],911:[463,510],914:[502,540],
  915:[507,575,48],1413:[520,542],486:[513,540],
};
// Short sleeves end above the elbow. The 913 shirt is a sleeveless
// waistcoat, while the 913 tunic has two large, gathered sleeves. Measure
// their side seams and cuff centres on the projected plate, per build.
// [cuff row, last row, men's left/right seam and cuff, women's equivalents]
const shortSleeves = {
  735: [451,476, [68,83,105,117], [54,71,86,98]],
  909: [440,465, [62,74,97,111], [50,62,79,91]],
  910: [435,456, [65,77,100,110], [52,65,79,91]],
  912: [469,530, [56,68,102,116], [45,58,80,92]],
  913: [450,470, [63,76,103,116], [51,64,82,94]],
};
const gowns = new Map([
  [-2,518,575,51,680],[-1,522,585,49,651],[341,530,619,41,650],[342,539,628,44,658],
  [447,497,525,0,532],[448,498,527,0,536],[469,540,578,46,591],[517,543,602,50,612],
  [553,500,532,0,537],[558,519,561,47,621],[559,515,562,50,655],[690,503,539,50,546],
  [731,508,628,47,653],[732,538,585,48,598],[761,543,646,53,661],[898,525,649,42,676],
  [899,539,650,40,663],[970,519,632,46,651],[987,518,577,45,674],
  [990,533,576,46,586],[991,526,564,45,579],[994,500,557,32,566],
  [1249,535,575,49,648],[1261,539,645,43,666],[1278,526,591,46,605],
  [1284,478,505,0,524],[1411,540,636,47,679],[1435,526,662,36,683],
  [1437,534,571,49,585],[1439,543,629,49,648],[1443,516,629,41,643],[1445,547,633,44,650],
  [1671,534,632,47,664],[1672,547,646,48,663],[1673,520,655,44,670],[1674,535,615,40,641],
].map(([id,...measure]) => [id,measure]));

const mix = (a,b,t) => a + (b-a)*t;
const fraction = (v,lo,hi) => Math.min(1,Math.max(0,(v-lo)/(hi-lo)));
function interpolate(x,points) {
  let i = 1;
  while (i<points.length-1 && x>points[i][0]) i++;
  const [a,u] = points[i-1], [b,v] = points[i];
  return mix(u,v,fraction(x,a,b));
}

// Each side has its own waist seam. When a gap is present, split at that
// gap. Otherwise follow the cut over the ribs into the flank of the skirt.
function pattern(flat, style, female, sign, measure) {
  const { anim, layer } = style;
  const [cuff,end,bell,skirt] = measure;
  const wedding = anim === 1284;
  const radius = female ? [[340,60],[393,55],[436,57],[464,63],[485,74],[525,81],[575,88],[630,95],[695,108]]
    : [[340,72],[393,69],[436,68],[464,76],[485,83],[525,92],[575,99],[630,105],[695,117]];
  const rows = [];
  const limit = skirt ? Math.max(skirt,610) : end;
  const alpha = (d,y) => flat.data[(y*flat.width+365+sign*d)*4+3] >= 100;
  const bone = female ? [[330,75],[410,81],[470,92],[522,101]]
    : [[330,91],[410,94],[470,107],[522,119]];
  const hem = Math.min(196,Array.from({length:232},(_,i)=>i).findLast(d=>alpha(d,limit)) ?? 100);
  for (let y=315; y<=limit; y++) {
    let edge = 232;
    while (edge > 0 && !alpha(edge,y)) edge--;
    const expected = interpolate(y,radius);
    let seam = Math.round(expected);
    for (let k=0;k<15;k++) {
      if (!alpha(seam-k,y)) { seam-=k; break; }
      if (!alpha(seam+k,y)) { seam+=k; break; }
    }
    const iron = layer === 19;
    if (iron) seam=5;
    if (anim === 915 && y > 465) seam = Math.min(seam, Math.round(61 + fraction(y,462,511)*(female?1:7)));
    if (wedding && y>=401) {
      const flower=[[401,53],[416,65],[430,76],[441,79],[454,89],[465,97],[477,101],[491,109],[502,111],[525,118]];
      seam = Math.round(sign>0 ? interpolate(y,flower)*(female?1:1.08) : interpolate(y,[[401,51],[430,59],[450,63],[477,71],[498,83],[537,97]])*(female?1:1.09));
    }
    if (skirt && y>470 && !wedding) seam = Math.min(seam,Math.round(expected));
    let low=seam+1;
    while (low < edge && !alpha(low,y)) low++;

    const neutral = interpolate(y,bone);
    const middle = !iron && edge-low>=20 && y<=cuff ? (edge+low)/2 : neutral;
    const axis = wedding ? interpolate(y,[[330,72],[390,87],[445,113],[490,124]])*(female?1:1.16) : iron ? neutral-(female?4:3) : mix(neutral,middle,bell ? 0.8 : 0.64);
    rows[y]={ edge,seam,axis,width:1,remaining:seam };
    if (skirt && y>470 && !wedding) {
      const t = fraction(y,Math.max(470,cuff-25),limit);
      const desired = mix(female ? 64 : 74,hem,fraction(y,465,limit));
      const contour = Math.min(expected,desired);
      rows[y].remaining = mix(expected,desired,fraction(y,470,510));

      const max = mix(contour,desired,t*t);
      rows[y].seam = Math.min(edge,Math.round(mix(contour,max,t)));
    }
  }
  if(wedding)for(let y=500;y<=limit;y++) {
    rows[y].remaining=interpolate(y,[[500,rows[499].remaining],[545,sign>0 ? 123 : 98],[limit,hem]]);
    rows[y].seam=rows[y].remaining;
  }
  // Suppress local jitter when a metal spike or a pendant crosses the seam.
  for (let y=325;y<=end;y++) {
    let axis=0, count=0;
    for (let k=Math.max(315,y-9);k<=Math.min(cuff,y+9);k++) {
      axis+=rows[k].axis;
      count++;
    }
    const r=rows[y];
    const radius=4;
    let centre=0;
    for(let k=y-radius;k<=Math.min(y+radius,limit);k++)centre+=rows[k].seam;
    r.lower=Math.round(centre/(Math.min(y+radius,limit)-y+radius+1));
    if (anim === 990 && sign>0 && y>430) r.lower = Math.max(r.lower, Math.round(interpolate(y,[[430,62],[475,79],[515,99],[547,108]]))+(female?0:8));
    if (anim === 1278 && y>340) r.lower = Math.max(r.lower, Math.round(interpolate(y,[[340,61],[395,62],[428,65],[453,69],[529,77]]))+(female?0:10));
    if (anim === 559 && sign>0 && y>354) r.lower = Math.max(r.lower, Math.round(interpolate(y,[[354,60],[393,65],[436,74],[482,85],[530,92]]))+(female?0:12));
    r.centre=count ? axis/count : rows[y-1].centre;
    if (bell) r.width=mix(1,0.78,fraction(y,428,cuff));
  }
  return rows;
}

// Reconstruct the side of the garment beneath the displaced cuff. The
// shoulder itself remains on the original plate.
function torso(flat,target,rows,sign,measure) {
  const [,end,,skirt]=measure;
  const last = skirt ? Math.max(skirt,610) : end;
  let r=330;
  for(let y=Math.round(project(365,r)[1]);y<=Math.round(project(365,last)[1]);y++){
    while (r<last && project(365,r+0.5)[1]<y) r++;
    const {seam,remaining,lower} = rows[r], cx = Math.round(project(365,r)[0]);
    const edge = Math.round((!skirt || r<=470) && lower ? Math.min(remaining,lower) : remaining);
    for(let d=edge+1;d<251;d++) target.data[(y*target.width+cx+sign*d)*4+3]=0;
    if (skirt && r>470 && seam!==remaining) {
      const start = Math.min(seam-18,edge-32);
      for(let d=start;d<=edge;d++){
        const s=Math.round(mix(start,seam,fraction(d,start,edge)));
        const source = (r*flat.width+365+sign*s)*4;
        const dest=(y*target.width+cx+sign*d)*4;
        const shade=1-0.35*fraction(d,edge-5,edge);
        target.data[dest+3]=flat.data[source+3];
        for(let c=0;c<3;c++)target.data[dest+c]=flat.data[source+c]*shade;
      }
    }
  }
}

function paint(flat,target,x,y,sign,row,d,shade=1) {
  const X=365+sign*d, ix=Math.floor(X), iy=Math.floor(row);
  const i=4*(iy*flat.width+ix), j=4*(y*target.width+x), stride=4*flat.width;
  const src=flat.data, dst=target.data, u=X-ix, v=row-iy;
  const a=src[i+3]*(1-u)*(1-v), b=src[i+7]*u*(1-v);
  const c=src[i+stride+3]*(1-u)*v, f=src[i+stride+7]*u*v;
  const total=a+b+c+f;
  if (total<32) return;
  for (let k=0;k<3;k++) {
    dst[j+k]=Math.min(255,Math.round(shade*(src[i+k]*a+src[i+k+4]*b+src[i+stride+k]*c+src[i+stride+k+4]*f)/total));
  }
  dst[j+3]=total;
}

function sleeve(flat,target,rows,arm,measure,iron,female) {
  const { sign,elbow:[ex,ey],wrist:[wx,wy] }=arm;
  const [cuff,end,bell]=measure;
  const length=Math.hypot(wx-ex,wy-ey), tx=(wx-ex)/length, ty=(wy-ey)/length;
  const hinge = Math.min(bell ? 435 : 421,cuff-63);
  const start = project(365,330)[1];
  // Match the broadest point of the shoulder cap to the deltoid.
  const pad = iron ? (female ? 14 : 9) : (female ? 10 : 4);
  const raise = iron ? 5 : 8;
  for(let y=322;y<start;y++)for(let d=24;d<=245;d++) {
    const t=fraction(d,24,iron ? 53:75)*fraction(y,322,348);
    const x=365+sign*d;
    target.data[(y*target.width+x)*4+3]=0;
    const rise=raise*t*fraction(y,start,347);
    const offset = iron ? pad : pad*fraction(d,rows[330].lower,rows[330].lower+31);
    const shift = mix(pad*t,offset,fraction(y,start-20,start));
    paint(flat,target,x,y,sign,270+(y-332+rise)/0.8,d-shift-sign*fraction(y,332,start));
  }
  for(let y=start;y<=ey+48;y++){
    const t=fraction(y,start,ey);
    const sy=mix(330,hinge,t);
    const r=rows[Math.round(sy)];
    const cx=project(365+sign*(r.centre+pad),sy)[0];
    const axis=mix(cx,ex,t);
    const low = r.lower;
    const inner = project(365+sign*low,sy)[0];
    const anchor=(axis-inner)*sign;
    const top=1-fraction(t,0,.38);
    for(let x=Math.floor(axis-88);x<=Math.ceil(axis+88);x++) {
      const offset=sign*(x-axis);
      const startOffset = offset + anchor;
      const contour=1-fraction(startOffset,-3,31);
      const d=r.centre+offset+(iron?0:top*contour*(anchor-(r.centre-low)));
      if(d<low-1 || (!iron && startOffset<-2)) continue;
      const radius=bell ? 26 : 20;
      const margin = radius+0.011*Math.max(0,ey-y)**2-Math.hypot(offset,Math.max(0,y-ey));
      if(margin<0)continue;
      paint(flat,target,x,y,sign,sy,d,0.68+0.32*fraction(margin,0,5));
    }
  }
  for(let y=ey-80;y<=Math.max(ey,wy)+90;y++)for(let x=Math.min(wx,ex)-75;x<=Math.max(wx,ex)+75;x++){
    const dx=x-ex,dy=y-ey;
    const u=dx*tx+dy*ty, v=sign*(dx*ty-dy*tx);
    const flare=bell ? 25+0.32*Math.max(0,u) : 21+0.33*Math.max(0,u);
    if(Math.hypot(Math.min(u,0),v)>flare)continue;
    const row=hinge+(Math.max(-15,u)/length)*(cuff-hinge);
    if(row>end || u>length+7 - Math.max(0,Math.abs(v)-22)*0.14)continue;
    const r=rows[Math.round(row)],d=r.centre+v/r.width;
    if(bell && u>length+5-Math.abs(v)*0.25)continue;
    const inner=r.lower+(!iron ? 3:1);
    if(d<inner && (!bell || Math.abs(v)>26 || u>length-5)) continue;
    const shadow=1-0.23*fraction(-u,2,18)-0.25*fraction(inner-d,0,20);
    const edge = d<inner ? inner+Math.min(inner-d,10) : d;
    paint(flat,target,x,y,sign,row,edge,shadow);
  }
}

// A folded arm can expose a few pixels of the lining just beyond the
// painted contour. Sample adjacent cloth there, restricted to the arm.
function lining(target, arms, arm){
  const {sign,elbow:[ex,ey],wrist:[wx,wy]}=arm;
  const length=Math.hypot(wx-ex,wy-ey), tx=(wx-ex)/length, ty=(wy-ey)/length;
  const data=target.data, exposed=[];
  for(let y=343;y<510;y++)for(let x=(sign<0?206:408);x<=(sign<0?320:519);x++) {
    const i=4*(y*target.width+x);
    if(arms.data[i+3]<92||data[i+3]>=150)continue;
    const u=(x-ex)*tx+(y-ey)*ty;
    if(u>length-5)continue;
    exposed.push(i);
  }
  const stride=target.width*4;
  const steps=[-stride-4,-stride,-stride+4,-4,4,stride-4,stride,stride+4];
  while(exposed.length){
    const fill=[];
    for(const i of exposed){
      let r=0,g=0,b=0,n=0;
      for(const d of steps){
        const j=i+d;
        if(data[j+3]<160) continue;
        n++;
        r+=data[j];g+=data[j+1];b+=data[j+2];
      }
      if(n)fill.push([i,r/n,g/n,b/n]);
    }
    if(!fill.length)break;
    for(const [i,r,g,b] of fill){
      data[i]=r*0.962; data[i+1]=g*0.962; data[i+2]=b*0.962;
      data[i+3]=255;
    }
    let left=0;
    for(const i of exposed)if(data[i+3]<150)exposed[left++]=i;
    exposed.length=left;
  }
}

// A source plate can contain a few disconnected pixels where the sleeve
// crosses the skirt or a trinket. Discard only isolated flecks.
function trim(target) {
  const {data,width} = target;
  const w = 450, h = 380, start=330*width+140;
  const seen = new Uint8Array(w*h), queue=new Int32Array(w*h);
  const index = i=>4*(start+Math.floor(i/w)*width+i%w)+3;
  const next = [-w-1,-w,-w+1,-1,1,w-1,w,w+1];
  for(let i=0;i<seen.length;i++) {
    if(seen[i] || data[index(i)]<32)continue;
    seen[i]=1;
    let size=1;
    queue[0]=i;
    for(let n=0;n<size;n++) {
      for(const d of next) {
        const j=queue[n]+d;
        if(j<0 || j>=seen.length || seen[j] || data[index(j)]<32)continue;
        queue[size++]=j;
        seen[j]=1;
      }
    }
    if(size<86)for(let k=0;k<size;k++)data[index(queue[k])]=0;
  }
}
const cache = new Map();

// Work on the already posed plate. The two cuff centres follow the turn
// of their own arm. Keep the centre of the shirt still and pull a narrow
// band of shaded cloth over the seam exposed by lifting each sleeve.
function shortSleeve(target,female,anim) {
  const [cuff,last,men,women] = shortSleeves[anim];
  const source = { ...target, data:Buffer.from(target.data) };
  for (const { sign } of stance(female).arms) {
    const side=sign<0 ? 0 : 1;
    const fit=female ? women : men;
    const seam=fit[side], centre=fit[side+2];
    const joint=sign<0 ? (female ? 83 : 89) : (female ? 90 : 88);
    // The bells of the jester sleeve extend beside a flared skirt.
    const cut = y => seam+fraction(430-y,0,35)*3+
      (anim===912 ? fraction(y-460,0,65)*(side?36:24) : 0);
    const hem=sign<0 ? 419 : 409;
    const cap=female ? 337 : 334;
    const shoulder=female ? 356 : 350;
    const scale=female ? 1.07 : 0.88;
    for(let y=320;y<=last;y++) {
      const row=mix(shoulder,cuff,(y-cap)/(hem-cap));
      const allowance=fraction(y,365,397)*(1-fraction(y,421,454));
      const edge=cut(y)+(anim===912 ? 11 : 1)*allowance;
      const blend=fraction(y,369,402);
      const lap=fraction(y,366,406);
      const u=fraction(y,cap,hem);
      const out=mix(female ? 9 : 0,joint-centre,u);
      for (let d=24;d<=172;d++) {
        const x=365+sign*d;
        const i=4*(y*target.width+x);
        const inside=d<edge;
        const weight=mix(fraction(d,24,70),inside?0:1,blend);
        const shade=inside ? fraction(y,379,409)*(1-fraction(y,435,458))*fraction(d,edge-22,edge) : 0;
        if (!weight && !shade) continue;
        target.data[i+3]=0;
        const sy=mix(y,row,weight);
        if (sy>last) continue;
        const offset=centre+(d-centre-out)/scale;
        const src=mix(d,offset,weight)-shade*(anim===912 ? 15 : 9);
        if (src<cut(sy) && !inside && sy>429) continue;
        paint(source,target,x,y,sign,sy,src,1-shade*0.45);
        // A turned cuff can project in front of the ribs. Let the overlap
        // grow from the armpit, preserving the placket and the waist below.
        if (inside && d>edge-18*lap && row<=last && offset>=cut(row)+2) {
          paint(source,target,x,y,sign,row,offset,1-fraction(edge-d,0,12)*0.18);
        }
      }
    }
  }
}

export async function raiseSleeves(flat,target,style,female) {
  const {anim,base,layer} = style;
  if ((layer===17 || (layer===5 && anim===735)) && shortSleeves[anim]) {
    shortSleeve(target,female,anim);
    return;
  }
  const iron=base==='sleeves';
  const measure=iron ? [529,536] : layer===22 ? gowns.get(anim) :
    (layer===5 || layer===17) && shirts[anim];
  if(!measure) return;
  if(!cache.has(female))cache.set(female,raisedArms(female));
  const arms=await cache.get(female);
  for (const arm of stance(female).arms) {
    const rows = pattern(flat,style,female,arm.sign,measure);
    torso(flat,target,rows,arm.sign,measure);
    sleeve(flat,target,rows,arm,measure,iron,female);
    lining(target,arms,arm);
  }
  trim(target);
}
