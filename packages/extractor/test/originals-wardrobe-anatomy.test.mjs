import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import test from 'node:test';
import { wardrobeDesigns } from '../../../tools/content/originals-wardrobe-designs.mjs';
import { wearable } from '../../../tools/content/originals-wardrobe-garments.mjs';
import { flatAnatomy, posedBody } from '../../../tools/content/originals-wardrobe-posed-body.mjs';
import { canvas, piece, resize, stamp } from '../../../tools/content/originals-wardrobe-sheets.mjs';
import { reframe } from '../../../tools/content/originals-wardrobe-stance.mjs';

const source = new URL('../../../apps/client/public/custom/nodeuo-originals/.sources/characters/wardrobe-v2/source/',
  import.meta.url);
const local = (...files) => ({
  skip: files.some(file => !existsSync(new URL(file,source))) && 'Requires the private Originals sheets',
});

// The front plate is partially dyed. The game and both studios treat a
// channel spread of ten levels or less as skin, including near-black shades.
function takesSkinHue(data,i) {
  const r=data[i], g=data[i+1], b=data[i+2];
  return Math.max(r,g,b)-Math.min(r,g,b)<=10;
}

test('antialiased arm and torso edges preserve the wings underneath and the wings keep their colours',
  local('bases.png','stance-arms.png','details.png','details-color.jpg'), async () => {
    const back=canvas(1040,948);
    stamp(back,await resize(await piece('wings'),496,396),117,244);
    for (const body of [666,667]) {
      const bare=await posedBody(body,{wings:false});
      const full=await posedBody(body);
      const wings=reframe(back,body===667);
      let overlaps=0, exposed=0, holes=0, grey=0;
      for (let i=0;i<full.data.length;i+=4) {
        const wing=wings.data[i+3], front=bare.data[i+3];
        if (full.data[i+3]<Math.max(wing,front)) holes++;
        if (wing<240) continue;
        if (front>0 && front<220) overlaps++;
        if (!front) {
          exposed++;
          if (takesSkinHue(full.data,i)) grey++;
        }
      }
      assert.ok(overlaps>500 && exposed>40000,'sample both the overlap and the outer wing');
      assert.equal(holes,0,'transparent seams on '+body);
      assert.equal(grey,0,'patches of skin colour on wings of '+body);
    }
  });

test('the base shorts stay outside the skin palette while the face and both hands remain dyeable',
  local('bases.png','stance-arms.png'), async () => {
    for (const body of [400,401]) {
      const { data,width }=await posedBody(body);
      for (const [x0,y0,w,h,skin] of [
        [335,560,26,45,false], [400,560,26,45,false],
        [350,240,28,18,true], [180,443,25,18,true], [521,489,25,18,true],
      ]) {
        for (let y=y0;y<y0+h;y++) for (let x=x0;x<x0+w;x++) {
          const i=(y*width+x)*4;
          assert.ok(data[i+3]>230,'missing base at '+[body,x,y]);
          assert.equal(takesSkinHue(data,i),skin,'skin mask at '+[body,x,y]);
        }
      }
    }
  });

test('full aprons in the tunic, sleeves and robe slots meet both shoulders without crossing the neck',
  local('bases.png','stance-arms.png','sashes.png'), async () => {
    const item=0x153d;
    const choices=new Map([17,19,22].map(layer=>[layer,new Map([[item,'apron']])]));
    const styles=wardrobeDesigns(choices,{ [item]: { layer:17,animId:465 } });
    for (const female of [false,true]) {
      const body=await posedBody(female ? 401 : 400);
      for (const [layer,items] of styles) {
        const flat=canvas(body.width,body.height);
        await items.get(item).paint(flat,female,await flatAnatomy(female));
        const front=reframe(flat,female);
        const alpha=(img,x,y)=>img.data[(y*img.width+x)*4+3];
        const label=[layer,female ? 'female' : 'male'].join('/');
        for (let y=325;y<=380;y++) {
          for (let x=350;x<=380;x++) assert.ok(alpha(front,x,y)<64,'loop across throat '+label);
        }
        for (const sign of [-1,1]) {
          const shoulder=female ? 351 : 342;
          for (let y=shoulder;y<=380;y++) {
            let contact=0;
            for (let d=18;d<=51;d++) {
              const x=365+sign*d;
              if (alpha(front,x,y)>160 && alpha(body,x,y)>160) contact++;
            }
            assert.ok(contact>=6,'strap missing at '+[label,sign,y]);
          }
        }
        assert.ok(alpha(front,365,430)>200,'missing bib '+label);
      }
    }
  });

test('a map apron has a front bib, crossed back straps and no rear skirt even on a solid source', async () => {
  const cloth=canvas(43,95);
  cloth.data.fill(255);
  const poses=Array.from({ length:5 },(_,d)=>{
    const side=d<3 ? 1 : -1;
    const points={ chest:[90,60], belt:[90,100], right:[90-side*30,123], left:[90+side*30,123] };
    const pose={ rect:{ points }, nearArm:[[side*22,-28],[side*27,0]], otherArm:[[-22,-28],[-27,0]] };
    return Array(38).fill(pose);
  });
  const images=[];
  const pack={ place(image,cx,cy,z) {
    return { x:images.push(image)-1, y:0, cx, cy, z, w:image.width, h:image.height };
  } };
  const builds=new Map([[false,poses],[true,poses]]);
  const {clips}=await wearable(pack,'apron',builds,{ sprite:()=>cloth });
  const alpha=(frame,dx,y)=>{
    const { data,width }=images[frame.x];
    return data[(y*width+Math.floor(width/2)+dx)*4+3];
  };
  const front=clips['*'][0][0];
  assert.equal(alpha(front,0,72),255);
  for (const d of [3,4]) {
    for (const frame of [clips['*'][d][0],...clips[2][d]]) {
      assert.equal(alpha(frame,0,20),0,'open upper back');
      assert.equal(alpha(frame,0,29),255,'straps meet in the middle');
      assert.equal(alpha(frame,0,43),255,'belt');
      assert.equal(alpha(frame,0,72),0,'no pocket on the back');
    }
  }
  const back=clips['*'][4][0];
  for (const sign of [-1,1]) {
    assert.ok(alpha(back,sign*8,20)>200,'shoulder strap');
    assert.ok(alpha(back,sign*3,52)>180,'waist tie');
  }
  for (const frame of clips[2][2]) {
    // Measure the trailing edge at the hem against the hip in profile.
    const angle=frame.turn*Math.PI/180;
    let edge=-Infinity;
    for (let x=0;x<frame.w;x++) {
      if (alpha(frame,x-Math.floor(frame.w/2),90)<128) continue;
      edge=Math.max(edge,(x-frame.cx)*Math.cos(angle)-(90-frame.cy)*frame.sy*Math.sin(angle));
    }
    assert.ok(Number.isFinite(edge) && edge<15,'running apron trails behind the hip');
  }
});
