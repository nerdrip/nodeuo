const catalogUrl='/api/data-tree/file?path=config%2Fnpcs.json';

export function sampleEvents(quest) {
  return (quest.objectives??[]).map(o=>({
    kind:o.kind,target:o.target??o.resource??o.region??o.npc,amount:o.count??1,
  }));
}

export function previewSession(engine,quest) {
  // The browser has its own quest module and registry. The original definition
  // and shard player are never passed to the rehearsal engine.
  const player={activeQuests:[]};
  const copy=structuredClone(quest);
  engine.registerQuest(copy);
  const id=copy.id;
  let current='intro', history=[];
  function describe(){
    const node=current && engine.getDialogNode(player,id,current);
    const stage=node?._route==='in_progress' && !copy.dialog.in_progress && copy.dialog.inProgress
      ? 'inProgress' : node?._route??current;
    return {stage,node,history:history.slice(),active:!!player.activeQuests.length};
  }
  function push(entry) {
    history.push(entry);
    if(history.length>64) history.shift();
  }
  return {
    describe,
    choose(index,deliver=true) {
      const {stage,node}=describe();
      const next=engine.chooseDialogOption(player,id,stage,index,()=>deliver);
      if(!next)throw Error('No matching choice in this node.');
      push({stage,reply:node.options[index].reply,action:next.action??'goto',next:next.next});
      current=next.action==='delivery-failed'?stage:next.next;
      return describe();
    },
    visit(){current='intro';return describe();},
    finish(){
      for(const event of sampleEvents(copy)) {
        const reports=engine.notifyEvent(player,event);
        push({action:reports.length?'progress':'no change',reply:`${event.kind} · ${event.target} × ${event.amount}`});
      }
      current='intro';
      return describe();
    },
  };
}

export async function castEditor({host,esc,call,download,handle,notify,engine,setDirty}) {
  const [catalog,runtime]=await Promise.all([call('GET',catalogUrl),call('GET','/api/quests')]);
  const roster=catalog.data;
  if(!Array.isArray(roster) || !roster.some(r=>r?.definitionId)) throw Error('The NPC catalogue is empty.');
  const quests=(runtime.quests??[]).filter(q=>q?.dialog?.intro?.text && q.id);
  const $=sel=>host.querySelector(sel);
  let index=roster.findIndex(n=>n.definitionId==='innkeeper');
  if(index<0)index=roster.findIndex(n=>n?.definitionId);
  let npc=structuredClone(roster[index]),qi=0,quest,session,selected='intro';
  let npcDirty=false,questDirty=false;
  const updateDirty=()=>setDirty(npcDirty || questDirty);
  const dropdown=(values,current)=>values.map(v=>`<option value="${esc(v)}" ${v===current?'selected':''}>${esc(v)||'—'}</option>`).join('');
  const keys=['ai','outfit','behavior','vendorKind'];
  const opts=Object.fromEntries(keys.map(key=>[key,[...new Set(['',...roster.map(n=>n[key]).filter(k=>typeof k==='string')])].sort()]));
  host.innerHTML=`<p data-status role="status"></p><div class="dir-columns dir-cast">
    <section class="dir-box">
      <div class="dir-label">Template library · ${roster.length}</div>
      <label>NPC<select data-person>${roster.map((n,i)=>n.definitionId?`<option value="${i}">${esc(n.definitionId)}</option>`:'').join('')}</select></label>
      <div data-template></div>
      <div class="dir-row"><button data-clear>Reset</button><button data-save class="primary">Save template</button></div>
      <p>Saves local changes with a backup. Reload scripts to activate future spawns. <a href="/npc-studio">Compare or restore in NPC Studio</a></p>
    </section>
    <section class="dir-box"><div class="dir-label">Quest dialogue · independent of NPC templates</div>
      <label>Scripted conversation<select data-quest>${quests.map((q,i)=>`<option value="${i}">${esc(q.giver)} · ${esc(q.name??q.id)}</option>`).join('')}</select></label>
      <div data-room></div>
      <div data-author></div>
    </section>
  </div>`;
  function paintNpc() {
    $('[data-person]').value=String(index);
    const form=$('[data-template]');
    form.innerHTML=`<div class="dir-person"><img alt="Base body preview" src="/api/studio/body-art/${Number(npc.bodyId)}">
      <div><h2>${esc(npc.definitionId)}</h2><p>Base artwork · body ${Number(npc.bodyId)}</p></div></div>
      <label>Title<input data-npc="title" value="${esc(npc.title)}" maxlength="96"></label>
      <div class="dir-grid">
      ${[['bodyId','Body ID',1,65535],['hue','Hue',0,65535],['notoriety','Notoriety',1,7]].map(([key,title,min,max])=>
        `<label>${title}<input type="number" required min="${min}" max="${max}" data-npc="${key}" value="${esc(npc[key]??min)}"></label>`).join('')}
      ${keys.map(k=>`<label>${esc(k)}<select data-npc="${k}">${dropdown(opts[k],npc[k])}</select></label>`).join('')}
      </div>
      <details><summary>Attributes and skills</summary><div class="dir-grid">
        ${['stats','skills'].flatMap(group=>Object.entries(npc[group]??{}).map(([field,value])=>`<label>${group==='skills'?'Skill ':''}${esc(field)}
          <input data-group="${group}" data-name="${esc(field)}" value="${esc(String(value))}"></label>`)).join('')}
      </div><p>Enter a whole number or an ordered pair separated by a comma. Skill values use tenths.</p></details>`;
    form.oninput=e=>{
      const el=e.target,k=el.dataset.npc;
      if(k){
        if(el.value==='' && keys.includes(k)) delete npc[k];
        else npc[k]=el.type==='number'?el.valueAsNumber:el.value;
      } else if(el.dataset.group){
        const values=el.value.split(',').map(s=>s.trim());
        const valid=values.length<=2 && values.every(s=>/^\d+$/.test(s)&&Number(s)<=65535) &&
          (values.length===1 || el.dataset.group==='stats' && +values[0]<=+values[1]);
        el.setCustomValidity(valid?'':'Specify a nonnegative value or ordered stat range.');
        if(valid)npc[el.dataset.group][el.dataset.name]=values.length===1?+values[0]:values.map(Number);
      }
      npcDirty=true;updateDirty();
    };
    form.onchange=e=>{
      if(e.target.dataset.npc==='bodyId' && e.target.checkValidity()){
        form.querySelector('img').src='/api/studio/body-art/'+npc.bodyId;
        form.querySelector('.dir-person p').textContent='Base artwork · body '+npc.bodyId;
      }
    };
  }
  function pick(i){
    if(npcDirty && !window.confirm('Discard unsaved template edits?')){
      $('[data-person]').value=String(index);return;
    }
    index=i;npc=structuredClone(roster[i]);npcDirty=false;updateDirty();paintNpc();
    if(!questDirty && quests.length) {
      const key=s=>String(s??'').toLowerCase().replace(/^the /,'').replace(/[^a-z0-9]/g,'');
      const match=quests.findIndex(q=>key(q.giver) && [key(npc.definitionId),key(npc.title)].includes(key(q.giver)));
      if(match>=0)chooseQuest(match);
    }
  }
  $('[data-person]').onchange=e=>pick(+e.target.value);
  $('[data-clear]').onclick=()=>pick(index);
  $('[data-save]').onclick=handle(async()=>{
    if(!npcDirty)return;
    const invalid=$('[data-template] :invalid');
    if(invalid){
      const section=invalid.closest('details');
      if(section)section.open=true;
      invalid.reportValidity();return;
    }
    if(!window.confirm(`Save template ${npc.definitionId} to the active content profile?`))return;
    const data=roster.slice();data[index]=npc;
    host.inert=true;
    try {
      const result=await call('PUT',catalogUrl,{data,expectedMtime:catalog.mtime,expectedRevision:catalog.revision,reload:false});
      if(!result.ok)throw Error('Save rejected.');
      catalog.mtime=result.mtime;catalog.revision=result.revision;
      roster[index]=structuredClone(npc);npcDirty=false;updateDirty();
      notify('Template saved. Activate it with a script reload when ready.');
    } finally {host.inert=false;}
  });
  function paintRoom(){
    const {node,stage,active,history}=session.describe();
    const room=$('[data-room]');
    room.innerHTML=`<div class="dir-conversation">
      <span class="dir-label">${esc(quest.giver)} / ${esc(stage??'Closed')}</span>
      <blockquote>${esc(node?.text??'Conversation ended.')}</blockquote>
      ${(node?.options??[]).map((opt,i)=>`<button data-choice="${i}">${esc(opt.reply)}</button>`).join('')}
      <div class="dir-row"><button data-back>Visit again</button>
      <button data-goal ${active?'':'disabled'}>Simulate objectives</button><button data-begin>Start over</button></div>
      <details><summary>Transcript · ${history.length} events</summary>${history.map(row=>`<p>${esc(row.reply)} · ${esc(row.action)}</p>`).join('')}</details>
      </div>`;
    room.onclick=handle(e=>{
      const b=e.target.closest('button');
      if(!b)return;
      if(b.hasAttribute('data-choice'))session.choose(+b.dataset.choice);
      if(b.hasAttribute('data-back'))session.visit();
      if(b.hasAttribute('data-goal'))session.finish();
      if(b.hasAttribute('data-begin'))session=previewSession(engine,quest);
      paintRoom();
    });
  }
  function draft() {
    questDirty=true;
    updateDirty();
    session=previewSession(engine,quest);
    paintRoom();
  }
  function paintAuthor() {
    const author=$('[data-author]');
    const state=runtime.overrides?.[quest.id];
    const previous=state?.history??[];
    const readOnly=state?.disabled;
    const ids=Object.keys(quest.dialog).filter(k=>k!=='stages');
    const node=quest.dialog[selected];
    const action=o=>o.exit?'exit':o.accept?'accept':o.complete?'complete':'goto';
    author.innerHTML=`<div class="dir-row">
      <span data-version class="${readOnly?'dir-warning':'dir-ok'}">${readOnly?'Unreadable history · writes disabled':
        state?`${state.active?'Saved override':'Script default'} · revision ${state.revision}`:'Session only'}</span>
      ${state?.active?`<button data-default ${readOnly?'disabled':''}>Use script default</button>`:''}</div>
      ${previous.length?`<div class="dir-row">
        <label>Earlier overrides<select data-history>${previous.map(row=>`<option value="${row.revision}">Revision ${row.revision} · ${esc(new Date(row.at).toLocaleString())}</option>`).join('')}</select></label>
        <button data-restore ${readOnly?'disabled':''}>Restore revision</button></div>`:''}
      <div class="dir-row"><label>Node<select data-node>${dropdown(ids,selected)}</select></label><button data-add-node>＋ Node</button></div>
      <label>Speech<textarea rows="3" data-text maxlength="2048">${esc(node.text)}</textarea></label>
      ${(node.options??[]).map((o,i)=>`<div class="dir-choice" data-i="${i}">
        <input aria-label="Reply ${i+1}" maxlength="512" data-reply value="${esc(o.reply)}">
        <select aria-label="Action" data-action>${dropdown(['goto','accept','complete','exit'],action(o))}</select>
        <select aria-label="Destination" data-target ${o.exit?'disabled':''}>${dropdown(ids,o.goto??(o.accept?'accepted':o.complete?'done':selected))}</select>
        <button data-remove aria-label="Remove choice ${i+1}">×</button></div>`).join('')}
      <div class="dir-row"><button data-add-reply>＋ Reply</button><button data-undo>Discard draft</button>
        <button data-export>Export</button><button class="primary" data-apply ${readOnly?'disabled':''}>${state?'Publish override':'Apply live'}</button></div>
      <p>Editing restarts the local rehearsal. ${state?'Overrides survive reloads and restarts. Restoring a revision or returning to the latest script creates a new revision.':'Live changes last until the next script reload.'}</p>`;
    author.oninput=e=>{
      const input=e.target;
      if(input.hasAttribute('data-node'))return;
      if(input.hasAttribute('data-text'))node.text=input.value;
      else {
        const i=input.closest('[data-i]')?.dataset.i;
        if(i==null)return;
        const o=node.options[i];
        if(input.hasAttribute('data-reply'))o.reply=input.value;
        if(input.hasAttribute('data-target'))o.goto=input.value;
        if(input.hasAttribute('data-action')){
          const next=input.value;
          delete o.exit;delete o.accept;delete o.complete;
          if(next!=='goto')o[next]=true;
          if(next==='exit')delete o.goto;
          else o.goto=(next==='accept' && ids.includes('accepted'))?'accepted':
            (next==='complete' && ids.includes('done'))?'done':o.goto??selected;
          paintAuthor();
        }
      }
      draft();
    };
    $('[data-node]').onchange=e=>{selected=e.target.value;paintAuthor();};
    $('[data-add-node]').onclick=handle(()=>{
      const id=window.prompt('Unique node ID');
      if(id===null)return;
      if(ids.length>=128 || !/^[a-z][a-z0-9_-]{0,47}$/.test(id) || id in quest.dialog || id==='stages')throw Error('Choose a unique, lowercase node ID.');
      selected=id;
      quest.dialog[id]={text:'',options:[]};draft();paintAuthor();
    });
    $('[data-add-reply]').onclick=handle(()=>{
      if((node.options?.length??0)>=32)throw Error('Limit reached · 32 choices.');
      (node.options??=[]).push({reply:'',exit:true});
      draft();paintAuthor();
    });
    author.querySelectorAll('[data-remove]').forEach((b,i)=>b.onclick=()=>{
      node.options.splice(i,1);draft();paintAuthor();
    });
    $('[data-export]').onclick=()=>download('quest-dialog.json',{id:quest.id,dialog:quest.dialog});
    $('[data-undo]').onclick=()=>chooseQuest(qi);
    const save=action=>handle(async()=>{
      if(action==='publish' && !questDirty){notify('No dialogue changes to publish.');return;}
      const fromRevision=Number($('[data-history]')?.value);
      const change=action==='reset'?'Return to the latest script definition':
        action==='restore'?'Restore revision '+fromRevision:state?'Publish a persistent override':'Apply until script reload';
      const discard=action!=='publish' && questDirty?' This discards the current draft.':'';
      if(!window.confirm(`${change} for “${quest.name??quest.id}” on the live shard?${discard}`))return;
      host.inert=true;
      try {
        const base={id:quest.id,expectedDialog:quests[qi].dialog};
        const r=state?await call('POST','/api/quests/dialogs',{...base,action,expectedRevision:state.revision,
          ...(action==='restore'?{fromRevision}:action==='publish'?{dialog:quest.dialog}:{})}):
          await call('POST','/api/quests',{...base,editor:'dialog',dialog:quest.dialog});
        if(!r.ok || !r.registered)throw Error(r.errors?.join(' · ') || 'Quest update failed.');
        if(state)runtime.overrides[quest.id]=r.status;
        quests[qi].dialog=structuredClone(r.dialog??quest.dialog);
        questDirty=false;chooseQuest(qi);
        notify(state?'Live dialogue updated · revision '+r.status.revision:'Live dialogue updated until the next script reload.');
      } finally {host.inert=false;}
    });
    $('[data-apply]').onclick=save('publish');
    if($('[data-default]'))$('[data-default]').onclick=save('reset');
    if($('[data-restore]'))$('[data-restore]').onclick=save('restore');
  }
  function chooseQuest(i) {
    if(questDirty && !window.confirm('Discard dialogue changes?')){$('[data-quest]').value=String(qi);return;}
    qi=i;
    quest=structuredClone(quests[i]);
    $('[data-quest]').value=String(qi);
    selected='intro';
    session=previewSession(engine,quest);
    questDirty=false;updateDirty();paintRoom();paintAuthor();
  }
  $('[data-quest]').onchange=e=>chooseQuest(+e.target.value);
  if(quests.length)chooseQuest(0);
  else $('[data-room]').textContent='No branching quests are registered on this shard.';
  pick(index);
}
