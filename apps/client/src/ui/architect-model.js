// Orthographic study model of the server's proposed tile stack. Camera
// changes never transform the draft. No WebGL context or frame loop.
const kits = [
  ['Stone keep', ['Fieldstone', 'Metal Door', 'Grey Pavers', 'Slate Roof']],
  ['Harbour lodge', ['Dark Wood', 'Wood Door', 'Dark Wood', 'Wooden Shingles']],
  ['Sun court', ['Tan Marble', 'Rattan', 'Sandstone', 'Red Ceramic']],
  ['Moon tower', ['White Marble', 'Crystal Door', 'Blue Tile', 'Crystal Roof']],
];
const families = ['walls', 'doors', 'floors', 'roofs'];
export function availableFinishes(styles) {
  const finishes = [];
  for (const [label, names] of kits) {
    const values = names.map((name,i) => styles[families[i]]?.findIndex((s) => s.startsWith(name)) ?? -1);
    if (!values.includes(-1)) finishes.push({ label, indices:Object.fromEntries(values.map((v,i) => [families[i],v])) });
  }
  return finishes;
}

const pigments = [
  [/red|brick/i, [13,36,51]], [/crystal|blue/i, [197,44,58]], [/slate/i, [209,22,44]],
  [/sandstone|\btan\b/i, [31,45,65]], [/marble|white/i,[40,20,82]], [/wood|log|rattan/i,[26,43,43]],
  [/stone|paver/i, [40,12,59]], [/green/i,[158,30,40]], [/straw|thatch|gold/i,[39,57,51]],
];
export function modelPalette(plan) {
  const result = new Map();
  for (const family of families) {
    const groups = plan.materials?.[family] ?? [];
    groups.forEach((ids,i) => {
      const row = pigments.find(([pattern]) => pattern.test(plan.styles?.[family]?.[i] ?? ''));
      if (row) for (const id of ids) if (id > 0) result.set(id, row[1]);
    });
  }
  return result;
}

export function projectHouse(plan, yaw, pitch) {
  const c=Math.cos(yaw), s=Math.sin(yaw);
  const tilt=Math.sin(pitch), up=Math.cos(pitch)*1.6;
  const w=plan.width, h=plan.height;
  const scale=Math.min(644/(Math.abs(c)*w+Math.abs(s)*h),
    405/((Math.abs(c)*h+Math.abs(s)*w)*tilt+(plan.maxFloors+0.6)*up));
  const depth=(x,y)=>s*x+c*y;
  const point=(x,y,z=0)=>[
    360 + (c*(x-w/2)-s*(y-h/2))*scale,
    247 + (depth(x-w/2,y-h/2)*tilt+(plan.maxFloors/2-z)*up)*scale,
  ];
  return {point,depth,scale,c,s};
}

export function drawHouseModel(canvas, plan, {yaw,pitch,cutaway,floor,hour,palette}) {
  const g=canvas.getContext('2d');
  const {point,depth,scale,c,s}=projectHouse(plan,yaw,pitch);
  const night=hour<6||hour>=18;
  const polygon=(vertices,fill,stroke='#08182388',width=.7)=>{
    g.beginPath();
    for (const p of vertices) g.lineTo(...p);
    g.closePath(); g.fillStyle=fill; g.fill();
    if (stroke) {g.strokeStyle=stroke;g.lineWidth=width;g.stroke();}
  };
  const rect=(x,y,z,w=1,h=1)=>[point(x,y,z),point(x+w,y,z),point(x+w,y+h,z),point(x,y+h,z)];
  const side=(a,b,i)=>[a[i],a[(i+1)%4],b[(i+1)%4],b[i]];
  g.setTransform(2,0,0,2,0,0);
  const bg=g.createRadialGradient(360,243,1,360,243,440);
  bg.addColorStop(0,night?'#213550':'#28454a');bg.addColorStop(1,'#08141d');
  g.fillStyle=bg;g.fillRect(0,0,720,498);
  const {width:w,height:h}=plan;
  const top=rect(0,0,0,w,h),base=rect(0,0,-.23,w,h);
  const faces=[s>0?1:3,c>0?2:0];
  g.shadowColor='#000a';g.shadowBlur=42;g.shadowOffsetY=16;polygon(base,'#0b1720');
  g.shadowBlur=0;g.shadowOffsetY=0;
  for (const i of faces) polygon(side(base,top,i),'#1d3039');
  polygon(top,'#16323b','#94cdb8',1.5);
  for(let i=0;i<w;i++) for(let j=0;j<h;j++) polygon(rect(i,j,0),'#1d394333','#81cec536');
  const band=(z)=>Math.floor((z+3)/20);
  const rows=plan.rows.filter((r)=>!cutaway||band(r[2])<floor);
  // Sort far to near on each storey, including variable roof elevations.
  const rank={floor:0,stair:1,wall:2,door:2,roof:3};
  rows.sort((a,b)=>band(a[2])-band(b[2]) || depth(a[0]-b[0],a[1]-b[1]) || (rank[a[4]]??1)-(rank[b[4]]??1));
  const roofs=new Map();
  for (const [x,y,z,,k] of rows) if(k==='roof') {
    for(const key of [x+80*y,x+1+80*y,x+80*(y+1),x+1+80*(y+1)]) {
      const id=key+band(z)*10000;
      roofs.set(id,Math.max(roofs.get(id)??-1,z/20));
    }
  }
  for(const [x,y,z,id,k] of rows) {
    const [hue,sat,l]=palette.get(id) ?? (k==='roof'?[175,31,42]:k==='floor'?[33,21,56]:k==='door'?[27,54,51]:[38,18,70]);
    const tone=(delta)=>'hsl('+hue+' '+sat+'% '+Math.max(6,Math.min(96,l+delta+(night?-16:0)+((id+x*7+y*13)%5)-2))+'%)';
    const bottom=z/20;
    const rise=({wall:.99,door:.93,floor:.035,roof:.12,stair:.23}[k]??.36);
    const quad=(height)=>k==='roof' ?
      [[x,y],[x+1,y],[x+1,y+1],[x,y+1]].map(([u,v])=>point(u,v,roofs.get(u+80*v+band(z)*10000)+height)):
      rect(x,y,bottom+height);
    const a=quad(0),b=quad(rise);
    for(const i of faces) {
      const light=i===0||i===3?-21:-9;
      polygon(side(a,b,i),tone(light));
      if(scale>17 && k==='wall') {
        for(const z of [.32,.66]) polygon(side(quad(z),quad(z+.022),i),tone(light-12),null);
        if (sat<30) {
          for(let row=0; row<3; row++) {
            const u=(i+1)%4,v=row%2 ? .28 : .73;
            const at=(z)=>{const a=quad(z);return [a[i][0]+v*(a[u][0]-a[i][0]),a[i][1]+v*(a[u][1]-a[i][1])];};
            g.beginPath();g.moveTo(...at(row*.33));g.lineTo(...at(row*.33+.32));
            g.strokeStyle=tone(light-14);g.lineWidth=.65;g.stroke();
          }
        }
        polygon(side(quad(.9),b,i),tone(light+5),null);
      }
      if(k==='door') {
        const [p,q,r,t]=side(a,b,i);
        const mid=(u,v)=>[u[0]*.85+v[0]*.15,u[1]*.85+v[1]*.15];
        const panel=[mid(p,q),mid(q,p),mid(r,t),mid(t,r)];
        polygon(panel,'#59331f','#e3b585',1.1);
        g.fillStyle='#ffe397';g.beginPath();g.arc((panel[1][0]+panel[2][0])/2,(panel[1][1]+panel[2][1])/2,1.9,0,Math.PI*2);g.fill();
      }
    }
    polygon(b,tone(k==='roof' ? 3 : 7));
    if(k==='roof') polygon([b[0],b[1],b[2]],'#ffffff12',null);
  }
  // Compass uses the same camera transform as the model.
  g.save();g.translate(44,47);g.rotate(yaw);
  polygon([[0,-22],[-7,6],[0,2],[7,6]],'#f6d79d','#362810');g.restore();
  g.fillStyle='#ffe8c7';g.font='14px Georgia';g.textAlign='center';g.fillText('N',44+30*s,51-30*c);g.textAlign='left';
  g.fillStyle='#b9cec9';g.font='13px system-ui';g.fillText('Drag to orbit · Arrow keys to turn',18,476);
}
