import './styles/architect-table.css';
import { drawArchitect } from './architect-drawing.js';
import { drawHouseModel, availableFinishes, modelPalette } from './architect-model.js';
import { net } from '../net/net-client.js';
import { buildUnicodeSpeech } from '../net/outgoing.js';

const tools = {room:'Room',wall:'Wall run',floor:'Floor fill',roof:'Gabled roof',
  copy:'Copy room',move:'Move / rotate',erase:'Clear area',import:'Import plan'};
const hint = {
  room:'Drag out a rectangle of at least 3 × 3. The entrance faces south.',
  wall:'Draw a horizontal or vertical run of walls.',
  roof:'Cover the selected room from the storey above.',
  floor:'Drag to fill a rectangular area. Existing walls remain in place.',
  copy:'Mark the source area, then set the destination floor and offset.',
  move:'Rotate or mirror around the north-west corner, then adjust the offset.',
  erase:'Only pieces on the selected storey will be removed.',
  import:'Choose a blueprint. The first marked tile anchors its north-west corner.',
};
const styles = ['walls','doors','floors','roofs'];

export function openArchitect(editor) {
  const root=document.createElement('dialog');
  root.className='uo-panel architect-table';
  root.setAttribute('aria-label','Architect’s table');
  root.innerHTML=`
    <header><div><small>HOUSE WORKSHOP</small><h2>Architect’s table</h2></div>
      <button data-act="undo" hidden>Undo</button><button data-act="redo" hidden>Redo</button>
      <button data-act="export">Export draft</button><button data-act="reload">Reload</button>
      <button data-act="close" aria-label="Close architect">Close</button></header>
    <div class="at-body">
      <section>
        <div class="at-top"><div role="group" aria-label="Plan projection">
          <button data-view="plan">Plan</button><button data-view="iso">Isometric</button>
          <button data-view="section">All floors</button><button data-view="orbit">3D model</button></div>
          <label data-cut hidden><input type="checkbox" name="cut">Cut above</label>
          <label>Storey <select name="floor"></select></label>
        </div>
        <canvas tabindex="0" role="application" aria-label="Select an area by dragging or with the arrow keys. Hold shift to extend." width="1440" height="996"></canvas>
        <div class="at-readout"><output data-box></output><output data-count></output></div>
        <div class="at-hour"><label>Light study <output data-hour></output></label>
          <input type="range" min="0" max="23" value="15" name="hour" aria-label="Preview hour"></div>
        <p data-access></p>
        <details data-studio><summary>Studio · co-owner suggestions</summary>
          <p>Share this draft until you end the session. Co-owners inside the house can use <code>[architect studio</code> to review it and propose a change. Reload to see their suggestions. You decide what to apply.</p>
          <div class="at-trade"><button data-act="share">Share</button>
            <select name="ideas" aria-label="Co-owner suggestions"></select><button data-act="review">Review</button></div>
        </details>
        <details><summary>Architect’s exchange</summary>
          <p>After leaving design mode, arrange locked decorations with <code>[architect furnish</code>. To trade mechanisms, copy Codex slots using <code>[architect kit 1 3</code>.</p>
          <p>Save the draft as a named design in the workshop. Stand inside your house and select a blank scroll to sign a portable copy.</p>
          <div class="at-trade"><select name="saved" aria-label="Saved design"></select><button data-act="sign">Sign plan</button></div>
          <div class="at-trade"><button data-act="exchange">Browse the exchange</button>
            <label>GP <input type="number" name="price" value="500" min="1" max="2147483647" required></label>
            <button data-act="sell">Select design to sell</button></div>
          <p>Target a signed design to list it at a fixed price. Fees apply. The buyer can use <code>[letter study Atrium</code> inside their house.</p>
        </details>
      </section>
      <aside><div class="at-options">
        <label class="at-wide">Drawing tool<select name="mode"></select></label>
        <p class="at-wide" data-hint></p>
        <div class="at-wide at-kits" data-for="room" data-kits></div>
        <label data-for="room wall">Walls<select name="walls"></select></label>
        <label data-for="room">Door<select name="doors"></select></label>
        <label data-for="room floor">Paving<select name="floors"></select></label>
        <label data-for="room roof">Roof<select name="roofs"></select></label>
        <label class="at-wide" data-for="room"><input type="checkbox" name="cover" checked> Add a roof one storey up</label>
        <label class="at-wide" data-for="import">Blueprint file<input type="file" name="file" accept=".json,application/json"></label>
        <label data-for="copy move import">Rotate<select name="turns">
          <option value="0">0°</option><option value="1">90°</option><option value="2">180°</option><option value="3">270°</option>
        </select></label>
        <label data-for="copy move import">Target floor<select name="toFloor"></select></label>
        <label data-for="copy move import">East offset<input type="number" step="1" value="0" min="-64" max="64" name="dx"></label>
        <label data-for="copy move import">South offset<input type="number" step="1" value="0" min="-64" max="64" name="dy"></label>
        <label class="at-wide" data-for="copy move import"><input type="checkbox" name="mirror"> Mirror east to west</label>
        <label class="at-wide" data-for="copy move"><input type="checkbox" name="withRoof" checked> Include roof on storey above</label>
        <label class="at-wide" data-for="room floor wall roof copy move import"><input type="checkbox" name="overwrite"> Replace occupied layers</label>
        <button data-act="all" class="at-wide">Select whole foundation</button>
      </div>
      <div class="at-list">
        <small>DRAWING KEY</small>
        <div><i style="--colour:#dfcca3"></i>Wall <i style="--colour:#e38e54"></i>Door <i style="--colour:#508f98"></i>Roof</div>
        <div><i style="--colour:#a1d1b3"></i>Stairs <i style="--colour:#df8077"></i>Check access</div>
      </div>
      <ul data-notes></ul></aside>
    </div>
    <footer><span role="status"></span>
      <button data-act="preview">Preview</button><button data-act="apply" disabled>Apply to draft</button>
    </footer>`;
  const $=selector=>root.querySelector(selector);
  const field=name=>$('[name='+name+']');
  const action=name=>$('[data-act='+name+']');
  const canvas=$('canvas'),status=$('[role=status]');
  let saved=null,draft=null,proposal=null,view='plan',rect=[1,1,6,6],mapPoint,dragging=null,busy=false;
  const camera={yaw:.75,pitch:.6,palette:new Map()};
  let frame=0,orbit=null,finishes=[];
  const floor=()=>Number(field('floor').value);
  const select=(name,rows)=>{
    const el=field(name);el.replaceChildren();
    for (const [value,label] of rows) {
      const option=document.createElement('option');
      option.value=String(value);option.textContent=label;el.add(option);
    }
  };
  select('mode',Object.entries(tools));
  const message=(text,problem=false)=>{
    status.textContent=text;status.classList.toggle('at-alert',problem);
  };
  function draw() {
    const plan=draft?{...draft,furnishings:saved?.furnishings}:saved;
    if (!plan) return;
    root.querySelectorAll('[data-view]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.view===view)));
    const hour=Number(field('hour').value);
    const level=proposal?.toFloor??floor();
    $('[data-cut]').hidden=view!=='orbit';
    canvas.classList.toggle('at-orbit',view==='orbit');
    if (view==='orbit') {
      mapPoint=null;
      drawHouseModel(canvas,plan,{...camera,cutaway:field('cut').checked,floor:level,hour});
    } else mapPoint=drawArchitect(canvas,plan,{view,floor:level,rect,hour,marker:rect.slice(2)});
    const [x,y,a,b]=rect;
    $('[data-box]').textContent=(Math.abs(x-a)+1)+' × '+(Math.abs(y-b)+1)+' tiles · ('+x+', '+y+') → ('+a+', '+b+')';
    $('[data-count]').textContent=plan.rows.length+' / '+plan.limit+' pieces · '+(draft?'Preview · floor '+level:'Draft '+plan.revision);
    $('[data-hour]').textContent=String(hour).padStart(2,'0')+':00';
    const isolated=plan.isolated[level-1]??[];
    $('[data-access]').textContent=isolated.length?
      'Check '+isolated.length+' isolated tiles on this floor, starting at '+isolated[0].join(', ')+'.':
      'No isolated floor tiles detected. Lighting estimates use locked lamps and scheduled décor.';
    $('[data-access]').classList.toggle('at-alert',!!isolated.length);
  }
  function buttons(){
    action('undo').hidden=action('redo').hidden=!saved?.history;
    action('undo').disabled=busy||!saved?.history?.canUndo;
    action('redo').disabled=busy||!saved?.history?.canRedo;
    action('apply').disabled=busy||!proposal;
    action('preview').disabled=busy||!saved;
    action('export').disabled=busy||!saved;
    action('sign').disabled=busy||!field('saved').value;
    action('reload').disabled=busy;
    action('share').disabled=busy||!saved;
    action('review').disabled=busy||!saved?.proposals?.length;
    $('aside').inert=busy||!saved;
    field('floor').disabled=busy||!saved;
  }
  function edit(){
    proposal=draft=null;
    const mode=field('mode').value;
    root.querySelectorAll('[data-for]').forEach(el=>{el.hidden=!el.dataset.for.split(' ').includes(mode);});
    $('[data-hint]').textContent=hint[mode];
    $('[data-notes]').replaceChildren();message('Preview before applying. Changes stay in your draft.');
    buttons();draw();
  }
  function studio(plan) {
    $('[data-studio]').hidden=typeof plan.shared!=='boolean';
    action('share').textContent=plan.shared?'Stop sharing':'Share';
    select('ideas',plan.proposals?.length?plan.proposals.map(({name,proposal:p},i)=>[i,name+' · '+p.mode+' · storey '+p.floor]):[['','No suggestions']]);
  }
  function accept(plan) {
    studio(plan);
    saved=plan;
    camera.palette=modelPalette(plan);
    finishes=availableFinishes(plan.styles);
    $('[data-kits]').replaceChildren(...finishes.map((row,i)=>{
      const b=document.createElement('button');b.textContent=row.label;b.dataset.kit=String(i);
      return b;
    }));
    const numbers=Array.from({length:plan.maxFloors},(_,i)=>[i+1,String(i+1)]);
    for (const name of ['floor','toFloor']) {
      select(name,numbers);field(name).value=String(Math.min(editor.currentFloor,plan.maxFloors));
    }
    for (const name of styles) select(name,plan.styles[name].map((s,i)=>[i,s]));
    select('saved',editor.toolState.templates.map(row=>[row.name,row.name]));
    rect=[0,0,Math.min(5,plan.width-1),Math.min(4,plan.height-1)];
    edit();
  }
  async function change() {
    const mode=field('mode').value;
    const result={mode,rect:[...rect],floor:floor(),overwrite:field('overwrite').checked,cover:field('cover').checked};
    for (const family of styles) result[family]=Number(field(family).value);
    if (['copy','move'].includes(mode)) result.withRoof=field('withRoof').checked;
    if (['copy','move','import'].includes(mode)) {
      for (const name of ['dx','dy','turns','toFloor']) result[name]=Number(field(name).value);
      result.mirror=field('mirror').checked;
    }
    if (mode==='import') {
      const file=field('file').files[0];
      if (!file || file.size>120000) throw Error('Choose a blueprint file up to 120 KB.');
      let raw;
      try { raw=JSON.parse(await file.text()); } catch { throw Error('This file is not valid JSON.'); }
      if (raw?.version!==1||!Array.isArray(raw.rows)||!raw.rows.length||raw.rows.length>2048) throw Error('Choose a version 1 house blueprint with up to 2048 pieces.');
      result.blueprint={version:1,width:raw.width,height:raw.height,rows:raw.rows};
      result.rect=[rect[0],rect[1],rect[0],rect[1]];
    }
    return result;
  }
  async function request(command) {
    if (busy) return;
    busy=true;buttons();message('Consulting the workshop…');
    try {
      const spec=command==='preview'?await change():command==='share'?{shared:!saved.shared}:command==='apply'?proposal:undefined;
      const result=await editor.architect(command,saved?.revision,spec);
      if (!root.open) return;
      const {plan,report}=result;
      if (command==='open'||command==='share') accept(plan);
      else if (command==='preview'){
        draft=plan;proposal=spec;
        if (view!=='orbit' && ((spec.mode==='room'&&spec.cover)||spec.mode==='roof')) view='section';
        message('Preview · '+report.added+' added, '+report.removed+' removed. Review before applying.');
        $('[data-notes]').replaceChildren(...report.notes.map(text=>{
          const li=document.createElement('li');li.textContent=text;return li;
        }));
      } else {
        saved={...saved,...plan};studio(saved);edit();
        message('Draft updated. Commit in the workshop to publish.');
      }
    } catch (e) {
      proposal=draft=null;message(e.message||'Unable to open the plan.',true);
    } finally {busy=false;buttons();draw();}
  }
  function rotate(yaw,pitch) {
    camera.yaw+=yaw;
    camera.pitch=Math.max(.18,Math.min(1.38,camera.pitch+pitch));
    if (!frame) frame=requestAnimationFrame(()=>{frame=0;if(root.open) draw();});
  }
  function startDrag(e){
    if (view==='orbit'&&e.button===0&&!busy) {
      orbit=[e.clientX,e.clientY,e.pointerId];canvas.setPointerCapture(e.pointerId);return;
    }
    if (busy||!mapPoint||e.button!==0) return;
    if (view==='section') {message('Choose Plan or Isometric to mark an area.',true);return;}
    const at=mapPoint(e.clientX,e.clientY);
    if (!at) return;
    dragging=e.pointerId;canvas.setPointerCapture(e.pointerId);
    rect=[...at,...at];edit();
  }
  canvas.onpointerdown=startDrag;
  canvas.onpointermove=e=>{
    if (orbit&&e.pointerId===orbit[2]) {
      rotate((e.clientX-orbit[0])*.009,(e.clientY-orbit[1])*.007);
      orbit=[e.clientX,e.clientY,e.pointerId]; return;
    }
    if (busy||e.pointerId!==dragging) return;
    const p=mapPoint(e.clientX,e.clientY);
    if (p&&(p[0]!==rect[2]||p[1]!==rect[3])) {rect.splice(2,2,...p);draw();}
  };
  canvas.onlostpointercapture=()=>{dragging=orbit=null;};
  canvas.onkeydown=e=>{
    const d={ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]}[e.key];
    if (!d||busy||!saved||view==='section') return;
    e.preventDefault();
    if(view==='orbit') return rotate(d[0]*Math.PI/12,d[1]*.08);
    rect[2]=Math.min(saved.width-1,Math.max(0,rect[2]+d[0]));rect[3]=Math.min(saved.height-1,Math.max(0,rect[3]+d[1]));
    if (!e.shiftKey) {rect[0]=rect[2];rect[1]=rect[3];}
    edit();
  };
  root.oninput=e=>{
    if (['hour','cut'].includes(e.target.name)) return draw();
    if (e.target.name==='price') return;
    if (e.target.name==='saved') return buttons();
    if (busy) return;
    if (e.target.name==='floor') field('toFloor').value=String(floor());
    edit();
  };
  root.onclick=e=>{
    const b=e.target.closest('button');
    if (!b||b.disabled) return;
    const {view:target,act}=b.dataset;
    if(b.dataset.kit!==undefined){
      for (const [family,i] of Object.entries(finishes[Number(b.dataset.kit)].indices)) field(family).value=String(i);
      edit();return;
    }
    if (target) {view=target;draw();return;}
    if (act==='close') {root.close();return;}
    if (act==='reload') return request('open');
    if (act==='undo'||act==='redo') return request(act);
    if (act==='share') return request('share');
    if (act==='exchange') {net.send(buildUnicodeSpeech('[architect market'));root.close();return;}
    if (act==='sell') {
      const price=field('price');
      if (!price.reportValidity()||!Number.isSafeInteger(price.valueAsNumber)) return;
      net.send(buildUnicodeSpeech('[architect sell '+price.valueAsNumber));root.close();return;
    }
    if (act==='review') {
      const idea=saved?.proposals?.[Number(field('ideas').value)]?.proposal;
      if (!idea) return;
      rect=[...idea.rect];
      field('mode').value=idea.mode;
      field('floor').value=String(idea.floor);
      field('cover').checked=false;
      field('overwrite').checked=false;
      for (const family of styles) field(family).value='0';
      edit();
      return request('preview');
    }
    if (act==='preview'||act==='apply') return request(act);
    if (act==='all') {rect=[0,0,saved.width-1,saved.height-1];edit();return;}
    if (act==='export') {
      const {version,width,height,rows}=saved;
      if (!rows.length||rows.length>2048) return message('Portable blueprints hold 1–2048 pieces.',true);
      const url=URL.createObjectURL(new Blob([JSON.stringify({version,width,height,rows})],{type:'application/json'}));
      const link=document.createElement('a');link.download='nodeuo-house-'+saved.revision+'.json';link.href=url;
      link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);return;
    }
    if (act==='sign') {
      const name=field('saved').value;
      if (!/^[\p{L}\p{N} _.-]{1,40}$/u.test(name)) return;
      net.send(buildUnicodeSpeech('[letter plan '+name));root.close();
    }
  };
  root.onkeydown=root.onkeyup=root.oncontextmenu=e=>e.stopPropagation();
  root.onclose=()=>{cancelAnimationFrame(frame);root.remove();};
  document.body.append(root);root.showModal();
  request('open');
  return root;
}
