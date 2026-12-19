// Offline lighting for the registered 4x paintings. All parameters are fixed
// per creature, including the exposure. Never auto-level individual frames.
const surfaces = {
  // local relief, gloss, edge light, shadow RGB, reflected RGB, chroma
  hide:    [.28, .10, 23, [-3, 0, 5], [1, .84, .64], 1.08],
  fur:     [.39, .03, 25, [-4, 0, 6], [1, .89, .69], 1.06],
  feather: [.32, .12, 27, [-4, 0, 7], [.93, .95, 1], 1.13],
  scales:  [.29, .28, 27, [-4, 1, 6], [.72, .93, 1], 1.14],
  chitin:  [.26, .37, 30, [-4,-1, 6], [.79, .87, 1], 1.12],
  iron:    [.28, .41, 28, [-5, 0, 6], [.82, .94, 1], 1.06],
  stone:   [.38, .08, 20, [-4, 0, 4], [1, .91, .75], 1.05],
  rot:     [.26, .13, 26, [-2, 2, 4], [.71, 1, .92], 1.02],
  foliage: [.34, .10, 27, [-4, 2, 3], [.95, 1, .59], 1.17],
  night:   [.24, .24, 33, [-1,-2, 7], [.68, .74, 1], 1.13],
  ember:   [.26, .24, 30, [ 5,-2, 1], [1, .54, .23], 1.15],
  frost:   [.26, .25, 30, [-7, 0, 8], [.58, .91, 1], 1.08],
  sea:     [.23, .32, 29, [-5, 1, 6], [.45, .96, 1], 1.13],
  spirit:  [.14, .18, 19, [-4, 0, 5], [.61, .94, 1], 1.09],
  molten:  [.14, .17, 15, [ 4,-2, 0], [1, .69, .27], 1.06],
};
const groups = {
  fur: [23,25,29,34,63,64,122,167,201,203,205,207,209,211,212,214,215,216,217,220,223,225,232,234,237,238,
    246,248,251,257,277,278,279,290,291,292,432,715,726,727,788,1254,1255,1308,1309,1408,1416,1423,1426,1526,1527,1528,
    1546,1547,1548,1549,1551,1552,1553,1573,1651],
  feather: [5,6,30,95,101,128,132,187,188,208,210,218,219,254,282,831,1026,1286,1440,1657,19513],
  scales: [21,33,35,36,46,48,52,62,80,81,82,85,86,87,92,103,136,172,196,202,240,243,249,265,276,716,718,719,730,
    733,734,794,799,826,1285,1287,1288,1289,1290,1291,1292,1294,1400,1405,1409,1415,1417,1418,1421,1422,1434,
    19503,19504,19508,19510,19511,19512],
  chitin: [11,22,28,70,71,72,152,157,173,242,244,714,729,732,735,736,737,741,778,781,782,783,787,791,808,1293,
    1401,1402,1403,1404,1510,1511,1512,1641,1642,1643,1644,1645,19509],
  iron: [7,17,54,57,76,138,181,182,189,245,262,263,280,281,574,692,717,739,752,753,754,755,756,757,763,764,766,
    637,767,768,771,773,1071,1248,1406,1575,19500],
  stone: [14,67,75,256,829,1431,1574,1652,19507],
  rot: [3,24,31,50,147,148,153,154,155,259,267,302,303,304,308,309,313,315,319,722,775,830,1425,1441,1638,19506],
  foliage: [8,47,51,66,158,162,175,176,266,273,301,779,780,1246,1247,1646],
  night: [39,41,74,78,79,123,124,125,140,143,146,149,247,253,255,258,264,284,310,312,314,317,318,740,765,770,
    777,785,970,1070,1410,1428,1479,1484,1485,1541,1542],
  ember: [90,98,127,130,159,169,174,197,206,287,305,306,713,738,792,793,1069,1419,1420,1433,1576,1653],
  frost: [20,43,55,89,94,163,199,213,250,252,300,784,1424,19505],
  sea: [16,77,144,150,151,221,261,725,1068,1244,1245,1427,1656,19501,19502,19514],
  spirit: [13,26,58,164,165,170,171,191,192,193,194,195,260,316,790,1432],
  molten: [15,131,720,832],
};
const byId = new Map(Object.entries(groups).flatMap(([name, ids]) => ids.map(id => [id, name])));
export const surfaceOf = id => byId.get(id) ?? 'hide';

// Colour stops on actual paint values. Preserve high-chroma inlays, eyes,
// harness and ornaments instead of turning every surface into the coat colour.
const coats = {
  6:   [[0,23,42,68,124,255], '04050c 141321 2b2c42 565c79 c8c9dd fff8eb',.78],
  23:  [[0,42,59,81,117,255], '09080c 21191c 553b2c a07950 f3d59f fffdec',.93],
  25:  [[0,68,96,132,182,255], '090a10 33323b 6c7178 bcb9aa f5e4ce fffffb',.89],
  34:  [[0,119,166,227,243,255], '0c1021 516780 b8c7d4 f4f2e7 fff9ec ffffff',.78],
  79:  [[0,9,27,67,121,255], '080712 1a0e20 481a35 934455 e39f78 fff5ce',.52],
  98:  [[0,28,59,105,155,255], '0c0910 25151b 602e2a a65937 f39950 fff1ac',.54],
  127: [[0,19,40,69,105,255], '080611 241326 651f2b b64427 f58b36 fffac8',.86],
  146: [[0,22,51,92,167,255], '090610 20192a 423755 786fa0 edd9e8 fff8f2',.60],
  159: [[0,18,33,96,172,255], '110712 330d22 7d1422 c53a36 ff8d72 fff3d8',.60],
  214: [[0,44,64,85,142,255], '04050d 191523 363440 726b76 e7d0bc fff5e8',.96],
  238: [[0,45,70,114,169,255], '0a0712 2b2329 594b49 98806b e0caa9 fff8e9',.61],
  793: [[0,28,54,92,168,255], '090810 1c1520 493034 925044 fdb767 fffbe1',.58],
  1069:[[0,23,48,86,154,255], '090812 211623 44252e 8c4637 da8257 fff6dc',.56],
  1410:[[0,27,52,91,163,255], '080611 1c1425 363345 66728d c2dbde fef3e8',.69],
  1541:[[0,19,50,86,152,255], '0d0915 191121 3c2946 7d5065 c99988 fff1de',.52],
  1542:[[0,26,63,93,152,255], '0e0813 271a27 483245 8a6073 d79983 fff6df',.45],
  1551:[[0,18,43,83,151,255], '0e080b 17121b 34323d 666372 bca88c fffbdf',.56],
  1643:[[0,38,68,95,154,255], '0d0812 321b32 694262 a27084 f4bbad fff3dc',.63],
};
const unit = x => Math.max(0, Math.min(1, x));
const byte = x => Math.min(255, Math.max(0, Math.round(x)));
export function materialFor(id, samples) {
  const name = surfaceOf(id), [detail, gloss, edge, shade, reflection, saturation] = surfaces[name];
  const [low, mid, high] = [0,2,4].map(k => samples.reduce((s,f) => s+f.q[k],0)/samples.length);
  const width = high-low;
  const pale = mid > 133;
  const dark = mid < 80;
  const airy = name === 'spirit' || name === 'molten';
  const pivot = Math.max(42,Math.min(190,mid));
  const strength = airy ? .055 : .10 + .42*unit((137-width)/86);
  const lift = airy ? 1 : (dark ? 7 : 3) + 10*unit((75-mid)/40);
  const coat = coats[id];
  const stops = coat?.[1].split(' ').map(s=>[0,2,4].map(t=>parseInt(s.slice(t,t+2),16)));
  const table = new Float32Array(256*6);
  for(let l=0;l<256;l++) {
    const t=l/255;
    const value = l + lift*4*t*(1-t) + Math.max(-28,Math.min(32,(l-pivot)*strength)) *
      unit(l/Math.max(14,low*.76)) * unit((255-l)/55);
    const wash = Math.min(1,l/40)*unit((165-l)/115);
    const gold = Math.min(1,(255-l)/46)*unit((l-98)/80);
    const stop = coat ? coat[0].findIndex(x=>x>=Math.max(1,l)) : 0;
    for(let c=0;c<3;c++){
      const colour = value+wash*shade[c]+gold*(pale ? [.5,0,-1] : [3,1,-2])[c];
      table[l*6+c]=colour;
      if(coat) {
        const f=(l-coat[0][stop-1])/(coat[0][stop]-coat[0][stop-1]);
        table[l*6+3+c]=stops[stop-1][c]*(1-f)+stops[stop][c]*f;
      }
    }
  }
  return {id,name,detail,gloss,edge,reflection,saturation,table,coat:coat?.[2]??0,airy};
}

// Prefix sums are weighted by alpha. Transparent gutters, even with a
// coloured matte, contribute nothing to the surface or the lighting.
export function paintSurface(rgba,w,h,m) {
  if (rgba.length!==w*h*4 || w<=0 || h<=0) throw new RangeError('Expected an RGBA sprite');
  const output=Buffer.from(rgba);
  const {id,detail,gloss,edge,reflection,saturation,table,coat,airy}=m;
  const stride=w+1, n=(w+1)*(h+1);
  const mask=new Uint32Array(n), mass=new Float64Array(n);
  for(let y=0;y<h;y++){
    let a=0, energy=0;
    for(let x=0,i=y*w*4,k=(y+1)*stride+1;x<w;x++,i+=4,k++){
      const opacity=rgba[i+3];
      energy += opacity*(rgba[i]*.24+rgba[i+1]*.65+rgba[i+2]*.11);
      a+=opacity;
      mask[k]=mask[k-stride]+a;
      mass[k]=mass[k-stride]+energy;
    }
  }
  for(let y=0;y<h;y++){
    const up=Math.max(0,y-5)*stride,down=Math.min(h,y+6)*stride;
    const here=y*stride;
    for(let x=0,i=y*w*4;x<w;x++,i+=4){
      const alpha=rgba[i+3];
      if(!alpha)continue;
      const left=Math.max(0,x-5),right=Math.min(w,x+6);
      const aboveLeft=mask[up+left],belowRight=mask[down+right];
      const area=aboveLeft+belowRight-mask[down+left]-mask[up+right];
      const base=(mass[up+left]+mass[down+right]-mass[down+left]-mass[up+right])/area;
      const shadeY=(mask[here+right]-mask[here+left]-mask[up+right]+aboveLeft)/14025;
      const shadeX=(mask[down+x]-mask[up+x]-mask[down+left]+aboveLeft)/14025;
      const silhouette=1-area/30855;
      const facing=.69*(1-shadeY)+.31*(1-shadeX);
      const rim=edge * Math.min(1,2*silhouette) * (.18+.82*facing) * unit(alpha/155);
      const r=rgba[i],g=rgba[i+1],b=rgba[i+2], light=r*.24+g*.65+b*.11;
      const index=Math.round(light)*6;
      const chroma=Math.max(r,g,b)-Math.min(r,g,b);
      const relief=Math.max(-27,Math.min(33,light-base));
      const shine=gloss*unit((light-70)/65)*Math.max(0,relief);
      const contrast=detail*relief*unit(light/45)*unit((255-light)/44);
      const blend=coat*unit((85-chroma)/42);
      const tint=saturation*(1-blend*.79);
      const back=.56+.44*unit(light/100);
      let red=0,green=0,blue=0;
      // Differentiate the three ostards. Retain the russet leather straps
      // and the darkest talons, then glaze the lighter feathers and neck.
      if(id===210||id===218||id===219){
        const feathers=unit((light-31)/54)*unit((81-chroma)/32)*unit((2*g-r-b+7)/13);
        if(id===210){red=23*feathers;green=9*feathers;blue=-16*feathers;}
        if(id===218){red=41*feathers;green=-14*feathers;blue=-8*feathers;}
        if(id===219){red=-27*feathers;green=18*feathers;blue=9*feathers;}
      }
      // Glowing seams in hot rock and ruby eyes keep their paint masks.
      if(m.name==='ember' || id===1576 || id===1247 || id===1246){
        const heat=unit((r-g-32)/68)*unit((r-100)/90)*unit((g-b+8)/38);
        red+=26*heat;green+=12*heat;blue-=4*heat;
      }
      if(id===1575||id===17||id===7||id===138||id===189||id===181||id===182){
        const skin=unit((g-b-3)/17)*unit((35-r+g)/23)*unit((light-34)/52);
        red-=12*skin;green+=12*skin;blue-=6*skin;
      }
      if(id===1512||id===1573||id===1576){
        const shell=unit((b-r+9)/24);
        red-=7*shell;green+=3*shell;blue+=14*shell;
      }
      if(id===214||id===23||id===25||id===34||id===6||id===127){
        const gold=unit((r-b-28)/34)*unit((g-b-8)/28)*unit((light-86)/58);
        red+=30*gold;green+=23*gold;blue-=7*gold;
      }
      const lift=contrast+shine;
      for(let c=0;c<3;c++){
        const rgb=table[index+c]+blend*(table[index+c+3]-table[index+c]);
        const value=rgb+(rgba[i+c]-light)*tint+lift+rim*reflection[c]*back+(c===0?red:c===1?green:blue);
        // Roll highlights off near white. Keep the pigment in translucent
        // mist and the very fine edge of ordinary painted silhouettes.
        const limited=value>239?239+16*(value-239)/(value-223):value;
        const amount=airy ? .87 : 1;
        output[i+c]=byte(rgba[i+c]+amount*(limited-rgba[i+c]));
      }
    }
  }
  return output;
}
