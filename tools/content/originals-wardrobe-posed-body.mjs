// The cloth patterns are cut on the straight reference. The displayed
// figure uses a new pair of painted arms, foreshortened towards the viewer.
import { canvas, clip, half, neutral, piece, resize, sheet, stamp } from './originals-wardrobe-sheets.mjs';
import { reframe } from './originals-wardrobe-stance.mjs';

const empty = () => canvas(1040,948);
const patterns = new Map();

export async function flatAnatomy(female) {
  if (patterns.has(female)) return patterns.get(female);
  const target = empty();
  const figure = clip(await sheet('bases'), female ? [592,0,1152,864] : [0,0,592,864]);
  const art = await resize(figure,undefined,730);
  stamp(target,art,Math.round(365-art.width/2),168,(x,y,p,i) => {
    const gap = Math.abs(x-365);
    // Leave the entire hem between the old and new cuffs intact.
    if (y >= 513 && y <= 611 && gap > (female ? 76 : 85)) return false;
    const bare = y < 278 || gap > (female ? 52 : 63)+Math.max(0,y-445)*0.19
      || (y >= 492 && gap > 76) || y > 618 || gap < (347-y)*0.75;
    if (bare && p[i] > p[i+1]+21 && p[i] > p[i+2]+27) neutral(p,i);
    return true;
  });
  patterns.set(female,target);
  return target;
}

// Each column maps the painted deltoid, elbow or curled fingers to the
// joint positions. Register the two fists independently of shoulder width.
const arms = [
  [
    [[166,34],[190,103],[212,171],[239,290],[260,380],[286,486],[312,570]],
    [[343,45],[367,158],[415,304],[466,450],[488,535]],
    [[428,330],[452,418],[477,504]],
  ], [
    [[418,687],[444,770],[468,869],[491,951],[510,1052],[532,1124],[557,1197]],
    [[343,49],[367,156],[404,310],[439,451],[505,560],[528,640]],
    [[472,460],[498,553],[523,640]],
  ], [
    [[169,43],[190,103],[210,160],[239,290],[260,389],[296,490],[320,566]],
    [[348,653],[369,744],[417,882],[466,1013],[485,1078]],
    [[429,923],[452,998],[475,1077]],
  ], [
    [[408,691],[435,773],[468,831],[491,935],[511,1058],[532,1129],[554,1196]],
    [[348,657],[367,743],[405,891],[439,1011],[503,1150],[526,1219]],
    [[476,1055],[498,1137],[520,1219]],
  ],
];

function interpolate(rows,x) {
  let k=1;
  while (k<rows.length-1 && x>rows[k][0]) k++;
  const [a,u] = rows[k-1], [b,v] = rows[k];
  return u+(x-a)*(v-u)/(b-a);
}

export async function raisedArms(female) {
  const { data,width } = await sheet('stance-arms');
  const target = empty();
  for (const [horizontal,shoulder,palm] of arms.slice(female ? 2 : 0,female ? 4 : 2)) {
    const right = horizontal[0][0] < 365;
    for (let x=horizontal[0][0]; x<horizontal.at(-1)[0]; x++) {
      const t = Math.max(0,Math.min(1,(right ? 255-x : x-463)/49));
      const u = interpolate(horizontal,x);
      // The wrist turns up behind the thumb, ahead of the elbow.
      const lift = right ? 0 : interpolate(female
        ? [[400,0],[446,0],[462,4],[479,9],[493,12],[503,12],[512,9],[522,2],[532,0],[560,0]]
        : [[400,0],[433,0],[448,4],[465,15],[476,18],[491,18],[503,16],[513,10],[522,3],[532,0],[560,0]],x);
      for (let y=shoulder[0][0]; y<shoulder.at(-1)[0]; y++) {
        const row = y+lift*Math.min(1,Math.max(0,(y-393)/45));
        const v = (1-t)*interpolate(shoulder,row)+t*interpolate(palm,row);
        if (v < (female ? 644 : 0) || v >= (female ? 1254 : 640)) continue;
        const dst = (y*target.width+x)*4;
        let alpha=0, shade=0;
        for (let j=-1;j<=1;j++) for (let i=-1;i<=1;i++) {
          const s = ((Math.round(v)+j)*width+Math.round(u)+i)*4;
          const a=data[s+3];
          if (a < 80) continue;
          shade += a*(data[s]*0.32+data[s+1]*0.54+data[s+2]*0.14);
          alpha += a;
        }
        if (alpha < 200) continue;
        const value = Math.min(255,Math.round(1.13*shade/alpha+3));
        target.data[dst] = target.data[dst+1] = target.data[dst+2] = value;
        target.data[dst+3] = Math.round(alpha/9);
      }
    }
  }
  return target;
}

// The reference heads already have round ears. Clip along the ink on the
// cheek, from temple to jaw, before applying the stance. The two sides of
// each painted face are slightly asymmetric. Keep the shared pattern intact.
const pointedEars = [
  { top:194, width:54, left:292, right:382,
    cheek:[[211,331,396],[220,334,393],[233,336,391],[242,338,389]] },
  { top:199, width:48, left:293, right:389,
    cheek:[[217,329,401],[223,331,399],[234,333,397],[244,336,394],[247,337,393]] },
];

function insideCheek(profile,x,y) {
  if (y < profile[0][0] || y > profile.at(-1)[0]) return true;
  let k=1;
  while (y>profile[k][0]) k++;
  const [a,left,right]=profile[k-1], [b,nextLeft,nextRight]=profile[k];
  const t=(y-a)/(b-a);
  return x>=Math.round(left+t*(nextLeft-left)) && x<=Math.round(right+t*(nextRight-right));
}

// The arms on the straight reference meet the rib cage just above the
// armpit. Follow the seam into the transparent gutter between arm and
// waist. Cutting across it with horizontal bands leaves little shelves.
const armholes = [
  [[294,64,63],[310,65,64],[338,67,65],[350,69,67],[375,68,67],[386,68,67],
    [394,68,67],[410,68,67],[435,70,69],[462,72,71],[483,78,78],[513,84,84]],
  [[294,51,51],[325,53,53],[360,55,55],[377,53,53],[383,52,52],[391,52,53],
    [414,51,51],[433,51,52],[458,62,62],[480,71,71],[513,78,78]],
];

// Combine two coincident plates using straight alpha. Copying an
// antialiased edge directly punches holes in the wings or the upper arm.
function overlay(target,front) {
  const dst=target.data, src=front.data;
  for (let i=0;i<src.length;i+=4) {
    const a=src[i+3];
    if (!a) continue;
    const b=dst[i+3]*(1-a/255);
    for (let c=i;c<i+3;c++) dst[c]=Math.round((src[c]*a+dst[c]*b)/(a+b));
    dst[i+3]=Math.round(a+b);
  }
}

// Partial skin dye selects colours within ten levels of grey. Keep the
// brown cloth and wing highlights on the coloured side of that threshold
// even after interpolation. Leave the shared skin and tailoring sheets alone.
function keepWarm({data,width},top,bottom) {
  for (let i=4*top*width; i<4*bottom*width; i+=4) {
    if (!data[i+3] || data[i]-data[i+2]>=16) continue;
    const red=Math.max(16,Math.min(255,Math.round((data[i]+data[i+2])/2)+8));
    data[i]=red;
    data[i+2]=red-16;
  }
}

export async function posedBody(body,{ wings=true }={}) {
  const female = [401,606,667].includes(body);
  const back = empty(), torso = empty();
  const fit = body >= 605 ? pointedEars[Number(female)] : null;
  if (wings && body >= 666) {
    const pair=await resize(await piece('wings'),496,396);
    keepWarm(pair,0,pair.height);
    stamp(back,pair,117,244);
  }
  if (fit) {
    const ears = await piece('ears');
    for (const right of [false,true]) {
      stamp(back,await resize(half(ears,right),fit.width,47),right ? fit.right : fit.left,fit.top,(_x,_y,p,i) => {
        if (p[i]>48) neutral(p,i);
        return true;
      });
    }
  }
  const target = reframe(back,female);
  overlay(target,await raisedArms(female));
  const [left,right]=[1,2].map(side=>armholes[Number(female)].map(row=>[row[0],row[side]]));
  stamp(torso,await flatAnatomy(female),0,0,(x,y) => {
    if (fit && y < 250) return insideCheek(fit.cheek,x,y);
    if (y < 294 || y >= 513) return true;
    return Math.abs(x-365) <= Math.round(interpolate(x<365 ? left : right,y));
  });
  keepWarm(torso,347,female ? 634 : 642);
  overlay(target,reframe(torso,female,'legs'));
  return target;
}
