import { Graphics } from 'pixi.js';

// Draw only the known 3 × 3 control positions. All labels and actions stay
// in the native layout so disabling illustrated windows keeps the same game.
const rows = [253,302,351];
function ring(g,x,y,r,color) { g.circle(x,y,r).stroke({color,width:1.55}); }
function symbol(g,name,color) {
  const edge={color,width:1.6,join:'round',cap:'round'};
  switch(name) {
    case 'Sun':
    case 'Lit':
      g.circle(0,0,4).fill(color);
      for (let i=0;i<8;i++) {
        const a=i*Math.PI/4, x=Math.cos(a), y=Math.sin(a);
        g.moveTo(6.7*x,6.7*y).lineTo(9*x,9*y).stroke(edge);
      }
      break;
    case 'Moon':
    case 'Dark':
      g.moveTo(0,-8).bezierCurveTo(-12,-5,-9,10,5,7).bezierCurveTo(-2,4,-3,-4,0,-8).stroke(edge);
      g.moveTo(4,-4).lineTo(9,-4).moveTo(6.5,-6.5).lineTo(6.5,-1.5).stroke(edge);
      break;
    case 'Bell':
      g.moveTo(-8,5).quadraticCurveTo(-5,3,-5,-1).bezierCurveTo(-5,-10,5,-10,5,-1)
        .quadraticCurveTo(5,3,8,5).lineTo(-8,5).stroke(edge);
      g.circle(0,8,1.5).fill(color);
      break;
    case 'Star':
      g.poly([0,-9,2.4,-3,9,-2,4,2,5,8,0,5,-5,8,-4,2,-9,-2,-2.4,-3],true).stroke(edge);
      break;
    case 'Wave':
      for (const y of [-3,3]) g.moveTo(-9,y).bezierCurveTo(-1,y-9,1,y+9,9,y).stroke(edge);
      break;
    case 'Leaf':
      g.moveTo(-5,5).quadraticCurveTo(-11,-5,7,-8).quadraticCurveTo(9,8,-5,5).stroke(edge);
      g.moveTo(-8,8).lineTo(3,-3).stroke(edge);
      break;
    case 'Eye':
      g.moveTo(-10,0).quadraticCurveTo(0,-12,10,0).quadraticCurveTo(0,12,-10,0).stroke(edge);
      g.circle(0,0,2.8).fill(color);
      break;
    case 'Key':
      ring(g,4,-4,4,color);
      g.moveTo(1,-1).lineTo(-8,8).moveTo(-6,6).lineTo(-3,9).moveTo(-3,3).lineTo(-1,5).stroke(edge);
      break;
    case 'Crown':
      g.poly([-9,-5,-4,0,0,-7,4,0,9,-5,6,6,-6,6],true).stroke(edge);
      g.moveTo(-6,9).lineTo(6,9).stroke(edge);
      break;
    default:
      if (/^[1-8]$/.test(name)) {
        const n=Number(name);
        for (let i=0;i<n;i++) g.circle(-5+(i%3)*5,-5+Math.floor(i/3)*5,1.6).fill(color);
      }
  }
}

export function paintPuzzleGrid(gump, labels, base, typeset) {
  const edges = new Set(), tiles = [];
  for (const c of gump.children) {
    if (!c.buttonId || ![28,132,236].includes(c.x) || !rows.includes(c.y)) continue;
    const label=labels.get((c.x+34)+':'+c.y);
    if (!label || label.width !== 64) return new Set();
    tiles.push([c,label]);
  }
  if (tiles.length !== 9) return new Set();
  for (const [button,label] of tiles) {
    const {x,y}=button;
    const name=label._rawText, lit=name==='Lit', empty=name==='-';
    const ink=lit ? 0xffecba : empty ? 0x86a2a3 : 0xb9eee6;
    const line=lit ? 0xffce73 : empty ? 0x35505a : 0x588f93;
    base.roundRect(x-2,y-7,97,38,6).fill(0x030b11)
      .roundRect(x-2,y-8,97,36,6).fill(lit ? 0x9b500e : empty ? 0x081318 : 0x153844)
      .stroke({color:line,width:1.2})
      .roundRect(x+1,y-5,91,30,4).stroke({color:ink,alpha:lit ? .38 : .12,width:1});
    if (lit) base.circle(x+15,y+10,13).fill({color:0xffbb39,alpha:.18});
    typeset(label,ink,/^[1-8]$/.test(name)?18:14,700);
    button._wrap.visible=false;
    button.hitTest=(px,py)=>px>=-2 && px<95 && py>=-8 && py<28;
    const glyph=button.node.addChild(new Graphics());
    glyph.eventMode='none';
    glyph.position.set(15,10);
    symbol(glyph,name,ink);
    const hover=button.node.addChild(new Graphics());
    hover.eventMode='none';
    hover.roundRect(-2,-8,97,36,6).fill({color:ink,alpha:.09}).stroke({color:ink,width:1.5});
    hover.visible=false;
    button.onMouseEnter=()=>{hover.visible=true;};
    button.onMouseLeave=()=>{hover.visible=false;};
    edges.add(button);
  }
  for (const y of rows) for (const x of [356,428,500]) {
    const label=labels.get(x+':'+y);
    if (!label) continue;
    const lit=label._rawText==='Lit';
    base.roundRect(x-1,y-4,65,30,4).fill(lit ? 0x663a11 : 0x0d222c)
      .stroke({color:lit ? 0xf2bc62 : 0x385361,width:1});
    typeset(label,lit?0xffdfa1:0xc2dedf,14,600);
    label._label.node.x=Math.max(0,(63-label._label.width)/2);
  }
  return edges;
}
