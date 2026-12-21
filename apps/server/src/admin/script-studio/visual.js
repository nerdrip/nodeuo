import {$,esc,icon,options} from './elements.js';
import {triggers,actions,checks} from './flow.js';
import {rehearse,regressionModule} from './rehearsal.js';

export function firstFlow(id) {
  return {id,trigger:'command',access:'GM',mode:'all',
    checks:[{kind:'hour',value:18,end:6,invert:false}],
    yes:[{kind:'message',value:'Welcome after dusk, {name}.'},{kind:'sound',value:519}],
    no:[{kind:'message',value:'Good morning, {name}.'}]};
}
const defaults={health:50,mana:25,facet:1,carries:3636,hour:18,sound:519,effect:14186,
  message:'Welcome, {name}.',log:'Visited by {name}.'};
const access={Player:'Player',Counselor:'Counselor',Seer:'Seer',GM:'GM',Admin:'Admin'};
const preset=kind=>({kind,value:defaults[kind],...(kind==='hour'?{end:6}:{})});
function step(block,group,i,count) {
  const condition=group==='checks';
  const string=block.kind==='message'||block.kind==='log';
  const hour=block.kind==='hour',bool=['alive','guild'].includes(block.kind);
  return `<div class="node" data-index="${i}" data-list="${group}">
    <div class="node-title">
      <select aria-label="Block type" data-field="kind">${options(condition?checks:actions,block.kind)}</select>
      ${condition?`<label class="inline"><input type="checkbox" data-field="invert" ${block.invert?'checked':''}> Invert</label>`:''}
      <div class="grow"></div>
      <button data-op="up" aria-label="Move up" ${i?'':'disabled'}>${icon('up')}</button>
      <button data-op="down" aria-label="Move down" ${i<count-1?'':'disabled'}>${icon('down')}</button>
      <button data-op="remove" aria-label="Remove block">${icon('close')}</button>
    </div>
    ${bool?'':`<div class="node-values">${hour?'From':''}<input aria-label="Block value" data-field="value" value="${esc(block.value)}" type="${string?'text':'number'}" maxlength="240">
      ${hour?`until <input type="number" min="0" max="23" aria-label="Until hour" data-field="end" value="${esc(block.end)}">`:''}
      ${!condition&&!string?'<small>UO ID</small>':''}</div>`}
    </div>`;
}

export function paintFlow(flow,changed) {
  const list=key=>flow[key].map((row,i)=>step(row,key,i,flow[key].length)).join('')+
    `<button class="add-block" data-add="${key}" ${flow[key].length>=12?'disabled':''}>${icon('plus')} Add ${key==='checks'?'condition':'action'}</button>`;
  const root=$('visual');
  const paint=()=>paintFlow(flow,changed);
  const oldTop=root.scrollTop;
  root.innerHTML=`<div class="canvas">
    <section class="trigger"><div class="eyebrow">${icon('event')} Trigger</div>
      <div class="node-values">
        <select data-flow="trigger" aria-label="Trigger">${options(triggers,flow.trigger)}</select>
        ${flow.trigger==='command'?`<select data-flow="access" aria-label="Command access">${options(access,flow.access)}</select>`:''}
        ${['enter','leave'].includes(flow.trigger)?`<input data-flow="region" aria-label="Region" list="regions" value="${esc(flow.region)}" placeholder="Region name">`:''}
      </div>
      <p>${flow.trigger==='item'?'Set the item definition’s script to <code>'+esc(flow.id)+'</code>.':flow.trigger==='command'?'Type <code>['+esc(flow.id)+'</code> in game.':'Runs for the player who triggered the event.'}</p>
    </section>
    <div class="connector"></div>
    <section class="decide"><div class="node-title"><div class="eyebrow">${icon('flow')} Conditions</div>
      <select aria-label="How conditions combine" data-flow="mode">${options({all:'Match all',any:'Match any'},flow.mode)}</select></div>
      ${list('checks')}</section>
    <div class="fork"></div>
    <div class="branches">${['yes','no'].map(key=>`<section class="branch" data-branch="${key}">
      <div class="eyebrow">${icon(key==='yes'?'check':'close')}${key==='yes'?'When true':'Otherwise'}</div>${list(key)}</section>`).join('')}</div>
    <p class="help">Use {name} in a message for the current player. Actions run in order. With no conditions, only the first branch runs.</p>
    </div>`;
  root.scrollTop=oldTop;
  root.oninput=e=>{
    const el=e.target;
    if (el.tagName==='SELECT') return;
    if(el.dataset.flow) flow[el.dataset.flow]=el.value;
    else if(el.dataset.field) {
      const {list,index}=el.closest('.node').dataset;
      flow[list][index][el.dataset.field]=el.type==='checkbox'?el.checked:el.type==='number' && el.value!==''?Number(el.value):el.value;
    } else return;
    changed();
  };
  root.onchange=e=>{
    const el=e.target;
    if(el.tagName!=='SELECT') return;
    if(el.dataset.flow) {
      flow[el.dataset.flow]=el.value;
      flow.access??='GM';flow.region??='Britain';
    } else {
      const {list,index}=el.closest('.node').dataset;
      flow[list][index]=preset(el.value);
    }
    paint();changed();
  };
  root.onclick=e=>{
    const btn=e.target.closest('button');
    if(!btn||btn.disabled) return;
    const {add,op}=btn.dataset;
    if (add) flow[add].push(preset(add==='checks'?'health':'message'));
    else if(op) {
      const {list,index}=btn.closest('.node').dataset,rows=flow[list],i=Number(index);
      if(op==='remove') rows.splice(i,1);
      else {
        const to=i+(op==='up'?-1:1);
        [rows[to],rows[i]]=[rows[i],rows[to]];
      }
    }
    paint();changed();
  };
}
export function simulation(flow) {
  const form=$('sim-form'),output=$('sim-output');
  if (!form || !output) return;
  const {hour,health,mana,facet,guild,items}=Object.fromEntries(new FormData(form));
  const sample={actor:{name:'Mira',hp:+health,hpMax:100,mana:+mana,manaMax:100,map:+facet,_guild:!!guild},
    hour:+hour,inventory:items.trim()?items.split(',').map(Number):[]};
  const nodes=[...$('visual').querySelectorAll('.node')];
  for(const node of nodes)node.classList.remove('paused');
  for(const el of $('visual').querySelectorAll('[data-branch]'))el.classList.remove('taken');
  let trace;
  try {
    if(!form.checkValidity() || sample.inventory.some(id=>!Number.isInteger(id)||id<1||id>65535)) {
      throw Error('Check actor fields and comma-separated item IDs (1–65535).');
    }
    trace=rehearse(flow,sample);
  } catch(error) {
    output.textContent=error.message;
    return;
  }
  const {branch,frames}=trace;
  $('visual').querySelector(`[data-branch="${branch}"]`)?.classList.add('taken');
  const omitted=flow.checks.length-frames.filter(frame=>frame.group==='checks').length;
  output.innerHTML=`<small>Preview · no world changes</small>
    <h3>${branch==='yes'?'When true':'Otherwise'}</h3>
    <div class="sim-steps"><button data-restart>Start</button><button data-step>Step</button>
      <button data-run>Continue</button></div><p data-at></p>
    ${frames.map((frame,i)=>`<div class="sim-frame"><input type="checkbox" aria-label="Breakpoint ${i+1}" title="Pause on this block" data-break>
      <button data-index="${i}"><strong>${i+1}. ${frame.ok==null?'':frame.ok?'✓ ':'✗ '}${esc(frame.title)}</strong><small>${esc(frame.value)}</small></button></div>`).join('')}
    ${omitted?`<p>${omitted} later checks skipped by ${flow.mode==='any'?'Match any':'Match all'}.</p>`:''}
    ${trace.result.steps.length?'':'<p>No action in this branch.</p>'}
    <p>Tick a breakpoint to pause Continue on that block.</p>
    <button data-download>Export regression test</button>
    <p>Run <code>node --test &lt;file&gt;</code> in the project root after publishing.</p>`;
  const rows=[...output.querySelectorAll('.sim-frame')];
  let index=-1;
  function seek(target) {
    index=Math.min(target,frames.length);
    const active=frames[index];
    output.querySelector('[data-at]').textContent=index<0?'Ready':active?`Block ${index+1} of ${frames.length}`:'Complete';
    for (const node of nodes) {
      const paused=node.dataset.list===active?.group && Number(node.dataset.index)===active?.index;
      node.classList.toggle('paused',paused);
      if(paused) node.scrollIntoView({block:'nearest'});
    }
    rows.forEach((row,i)=>row.classList.toggle('paused',i===index));
    output.querySelector('[data-step]').disabled=output.querySelector('[data-run]').disabled=index>=frames.length;
  }
  rows.forEach((row,i)=>{row.querySelector('button').onclick=()=>seek(i);});
  output.querySelector('[data-restart]').onclick=()=>seek(-1);
  output.querySelector('[data-step]').onclick=()=>seek(index+1);
  output.querySelector('[data-run]').onclick=()=>{
    const end=rows.findIndex((row,i)=>i>index && row.querySelector('input').checked);
    seek(end<0?frames.length:end);
  };
  output.querySelector('[data-download]').onclick=()=>{
    const link=document.createElement('a');
    link.href=URL.createObjectURL(new Blob([regressionModule(trace.flow,sample)],{type:'text/javascript'}));
    link.download=trace.flow.id+'.test.mjs';
    link.click();
    setTimeout(()=>URL.revokeObjectURL(link.href),1000);
  };
  seek(-1);
}
export function paintTest(flow) {
  $('test').innerHTML=`<div class="eyebrow">Test player · Mira</div>
    <form id="sim-form">
      <label>Shard hour<input required type="number" name="hour" value="21" min="0" max="23"></label>
      <label>Health %<input required type="number" name="health" value="82" min="0" max="100"></label>
      <label>Mana %<input required type="number" name="mana" value="42" min="0" max="100"></label>
      <label>Map<input required type="number" name="facet" value="1" min="0" max="255"></label>
      <label class="inline"><input name="guild" type="checkbox"> Guild member</label>
      <label>Item IDs in backpack<input name="items" maxlength="512" placeholder="3636, 3859"></label>
    </form><div id="sim-output" role="status"></div>`;
  $('sim-form').oninput=()=>simulation(flow);
  $('sim-form').onsubmit=e=>e.preventDefault();
  simulation(flow);
}

export function visualFields(info,change,jump) {
  const root=$('visual');
  root.onclick=root.onchange=root.oninput=null;
  root.innerHTML=`<div class="parameters"><div class="eyebrow">Source parameters</div>
    <h2>Values in this script</h2>
    <p>Edit literal values without regenerating the surrounding JavaScript. Select a line number to see its context.</p>
    <input id="field-query" type="search" placeholder="Filter by property or value" aria-label="Filter parameters">
    <div id="fields"></div></div>`;
  const fields=info?.fields??[];
  function render() {
    const term=$('field-query').value.toLowerCase();
    $('fields').innerHTML=fields.map((row,i)=>{
      if(!String(row.key+' '+row.value).toLowerCase().includes(term)) return '';
      return `<div class="literal">
        <button data-line="${row.line}">L${row.line}</button><span>${esc(row.key)}</span>
        ${row.kind==='boolean'?`<select aria-label="${esc(row.key)}" data-literal="${i}">${options({true:'true',false:'false'},row.value)}</select>`:
          `<input aria-label="${esc(row.key)}" data-literal="${i}" type="${row.kind==='number'?'number':'text'}" value="${esc(row.value)}">`}
      </div>`;
    }).join('')||'<p>No editable literals here. Use Source for expressions, functions and computed values.</p>';
  }
  $('field-query').oninput=render;render();
  $('fields').onclick=e=>{if(e.target.dataset.line)jump(Number(e.target.dataset.line));};
  $('fields').onchange=e=>{
    const i=Number(e.target.dataset.literal), row=fields[i];
    if(!row)return;
    const value=row.kind==='number'?e.target.valueAsNumber:row.kind==='boolean'?e.target.value==='true':e.target.value;
    if(row.kind==='number'&&!Number.isFinite(value)) {e.target.value=row.value;return;}
    const str=JSON.stringify(value),delta=str.length-(row.end-row.start);
    change(row.start,row.end,str);
    row.value=value;row.end+=delta;
    for(const next of fields.slice(i+1)){next.start+=delta;next.end+=delta;}
  };
}
