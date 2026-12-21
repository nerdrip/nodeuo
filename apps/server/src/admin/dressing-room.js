(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const esc = text => String(text ?? '').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
  const hex = id => '0x'+Number(id).toString(16).padStart(4,'0');
  const valid = id => Number.isInteger(id) && id>0 && id<=65535;
  const slots = ['Skin','Main hand','Off hand','Feet','Pants','Shirt','Head','Gloves / kilt','Ring',
    'Talisman','Neck','Hair / horns','Waist','Chest','Bracelet','Face','Beard / jaw','Tunic','Earrings',
    'Arms','Cloak / wings','','Robe / dress','Skirt','Leg armour'];
  const bindings = ['classicAnimationId','paperdollGumpId','paperdollMaleGumpId','paperdollFemaleGumpId',
    'originalsAnimationItemId','originalsPaperdollItemId'];
  const catalogue=[], equipment=new Map(), palette=new Map();
  const npcTarget=window.parent!==window && new URLSearchParams(window.location.search).get('target')==='npc';
  const definitions=new Map();
  let npcDraft;
  const storageKey='nodeuo.dressingRoom.outfits.v1';
  const skinFor=body=>Number(body)>=666 ? 0x86db : 0x841c;
  let mode='classic', skin=skinFor(400), originals=false, shown=60, notice;
  let sets=[], current='', recent=[];
  const hueOf=layer=>layer===0 ? skin : equipment.get(layer)?.hue;
  const colour=id=>id && /^#[\da-f]{6}$/i.test(palette.get(id)?.color) ? palette.get(id).color : '';
  const rowFor=piece=>catalogue[piece.index] ?? {
    name:piece.template || slots[piece.layer]+' '+hex(piece.artId),
    source:piece.template?'definition':'equipment',definition:piece.template,
  };
  const matches=(text,words)=>words.every(word=>text.includes(word));
  const terms=input=>input.value.trim().toLowerCase().split(/\s+/);
  const supports=(select,value)=>[...$(select).options].some(o=>o.value===String(value));
  const setMode=value=>{
    mode=originals && value==='originals' ? value : 'classic';
    zoom=mode==='classic'?4:2;
    $('worldInfo').hidden=mode!=='originals';
    for (const button of $('modes').children) button.setAttribute('aria-pressed',mode===button.dataset.mode);
  };
  function toast(message) {
    clearTimeout(notice);
    $('toast').textContent=message;
    $('toast').hidden=false;
    notice=setTimeout(()=>$('toast').hidden=true,4200);
  }
  async function get(url) {
    const response=await fetch(url);
    if (!response.ok || response.redirected) throw Error(response.status===401 || response.redirected
      ? 'Session expired. Sign in again.' : 'Unable to load catalogue.');
    return response.json();
  }
  function appearance(data) {
    const piece={layer:data.layer,artId:data.artId,hue:valid(data.hue)?data.hue:0};
    for (const key of bindings) if(valid(data[key])) piece[key]=data[key];
    return piece;
  }
  function add(data,source) {
    const layer=data.equipLayer??data.layer;
    if (!valid(layer) || !slots[layer] || !valid(data.artId)) return;
    const name=String(data.name || data.definitionId || data.part || slots[layer]+' '+hex(data.artId));
    const text=[name,data.definitionId,data.part,slots[layer],data.artId,hex(data.artId)].join(' ').toLowerCase();
    const piece=appearance({...data,layer,hue:data.defaultHue??data.hue});
    const definition=source==='definition'?data.definitionId:undefined;
    // The form belongs to the definition. A raw art tile with the same
    // graphic, or an NPC's appearance-only outfit, has no equip trigger.
    const form=!npcTarget && definition && data.costumeBody
      ? {costumeBody:data.costumeBody,costumeHue:data.costumeHue} : null;
    catalogue.push({name,text,source,piece,definition,form,index:catalogue.length});
  }
  const sources={definition:'Definition',equipment:'Classic art',wardrobe:'Originals'};
  // Legacy hair and beard inventory tiles are green debug labels.
  function icon(id,layer) {
    const path=layer===11 ? 'M4 20C8 14 0 11 6 5S22 3 20 12Q18 19 21 21Q14 20 15 13Q16 10 12 7Q11 12 8 13Q9 20 4 20Z'
      : layer===16 ? 'M4 6Q6 13 12 10Q18 13 20 6Q21 17 12 22Q3 17 4 6ZM8 7Q12 4 16 7' : '';
    return '<span class="icon">'+(path?'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="'+path+'"/></svg>':
      '<img src="/api/studio/art/'+id+'" loading="lazy" alt="">')+'</span>';
  }
  function results(reset=true) {
    const slot=Number($('filter').value), source=$('source').value, words=terms($('search'));
    const rows=catalogue.filter(r=>(!slot||slot===r.piece.layer) && (source==='all'||source===r.source) && matches(r.text,words));
    $('count').textContent=rows.length.toLocaleString('en-US')+(rows.length===1?' item':' items');
    for (const button of $('shortcuts').children) button.setAttribute('aria-pressed',Number(button.dataset.slot)===slot);
    if (reset) {
      shown=60;
      $('results').scrollTop=0;
    }
    $('results').innerHTML=rows.slice(0,shown).map(({index,piece:p,name,source,definition})=>
      '<button class="item" data-index="'+index+'" aria-pressed="'+(equipment.get(p.layer)?.index===index)+
      '" title="'+esc([definition || sources[source],name,slots[p.layer],hex(p.artId)].join(' · '))+'">'+icon(p.artId,p.layer)+
      '<span class="details"><b>'+esc(name)+'</b><small>'+esc(slots[p.layer])+' · '+hex(p.artId)+' · '+sources[source]+'</small></span></button>').join('')+
      (rows.length>shown?'<button class="more">Show more</button>':'')+
      (rows.length?'':'<p class="empty">No matching pieces.<button data-reset>Clear filters</button></p>');
  }
  function selectSlot(slot) {
    $('filter').value=slot;
    $('search').value='';
    $('source').value='all';
    results();
  }
  $('filter').onchange=$('source').onchange=$('search').oninput=()=>results();
  $('shortcuts').onclick=e=>{
    const slot=e.target.dataset.slot;
    if(slot) selectSlot(slot===$('filter').value?0:slot);
  };
  $('results').onclick=e=>{
    const button=e.target.closest('button');
    if (!button) return;
    if (button.matches('.more')) {shown+=60;results(false);return;}
    if (button.hasAttribute('data-reset')) return selectSlot(0);
    const {piece,index,name,form}=catalogue[button.dataset.index];
    if (form && [...equipment.values()].some(p=>p.layer!==piece.layer && rowFor(p).form)) {
      return toast('Remove the current transformation before choosing another.');
    }
    equipment.set(piece.layer,{...piece,index});
    changed();
    if (window.matchMedia('(max-width:930px)').matches) toast(name+' equipped');
  };
  document.addEventListener('error',e=>{
    if (e.target.matches?.('.icon img')) e.target.parentNode.textContent='◇';
  },true);
  function paintChips() {
    for(const button of document.querySelectorAll('[data-hue]')) {
      const layer=Number(button.dataset.hue), hue=hueOf(layer), id=hue&0x3fff;
      button.lastElementChild.textContent=String(id);
      button.firstElementChild.style.setProperty('--dye',colour(id));
      button.title=slots[layer]+' · Hue '+id+' · '+hex(hue);
      button.setAttribute('aria-label','Change '+slots[layer].toLowerCase()+' hue, currently '+id);
    }
  }
  function equipped() {
    $('clear').disabled=!equipment.size;
    $('worn').textContent=equipment.size+' / '+(slots.length-2);
    $('equipped').innerHTML=[...equipment.values()].sort((a,b)=>a.layer-b.layer).map(piece=>{
      const {name}=rowFor(piece);
      const {layer,artId}=piece;
      const badge=piece.index==null?'<span class="icon" aria-hidden="true">◇</span>':icon(artId,layer);
      return '<div class="piece">'+badge+'<button class="details" data-browse="'+layer+'" title="Browse '+esc(slots[layer])+
        '"><b>'+esc(name)+'</b><small>'+esc(slots[layer])+' · '+hex(artId)+'</small></button>'+
        '<button class="colour" data-hue="'+layer+'"><span class="swatch"></span><span></span></button>'+
        '<button data-remove="'+layer+'" aria-label="Remove '+esc(name)+'">×</button></div>';
    }).join('')||'<p class="empty">Choose a preset or add a piece from the catalogue.<a href="#browse">Browse pieces →</a></p>';
    paintChips();
  }
  function changed(set='') {
    current=set;
    $('sets').value=current;
    $('delete').hidden=npcTarget || !current.startsWith('local-');
    for (const button of $('results').querySelectorAll('[data-index]')) {
      const row=catalogue[button.dataset.index];
      button.setAttribute('aria-pressed',equipment.get(row.piece.layer)?.index===row.index);
    }
    equipped();
    preview();
  }
  $('equipped').onclick=e=>{
    const button=e.target.closest('button');
    if (!button) return;
    if (button.dataset.remove) {equipment.delete(Number(button.dataset.remove));changed();}
    if (button.dataset.browse) {
      selectSlot(button.dataset.browse);
      $('search').focus();
    }
  };
  $('clear').onclick=()=>{equipment.clear();warnOutfit();changed();};
  $('body').onchange=()=>{
    if ([skinFor(400),skinFor(666)].includes(skin)) skin=skinFor($('body').value);
    changed();
  };
  $('modes').onclick=e=>{
    if (e.target.dataset.mode) {setMode(e.target.dataset.mode);changed();}
  };
  function preset(name) {
    const female=[401,606,667].includes(Number($('body').value)) ? 1:0;
    const presets={
      guard:[[11,0x203c,1107],[1,0x13b9],[2,0x1b76],[13,0x13db],[4,0x1539,1109],[3,0x170b],[19,0x13c5],[20,0x1515,1157]],
      mage:[[11,0x203c,1107],[6,0x1718,15],[22,0x1f03,15],[2,0x0e89],[3,0x170d]],
      traveller:[[11,0x203c,1107],[5,0x1517],[2,0x0a25],[3,0x170b],[4,0x1539,1109],[20,0x1515,902]],
      gargoyle:[[13,0x406-female,904],[4,0x40a-female,954],[7,0x408-female,1107]],
    };
    if (name==='gargoyle' && !npcTarget) {$('body').value=666+female;skin=skinFor(666);}
    equipment.clear();
    for(const [layer,artId,hue=0] of presets[name]) {
      // Built-in samples are artwork. Never auto-attach an item script
      // just because a named definition shares the same graphic.
      const row=catalogue.find(r=>r.piece.layer===layer && r.piece.artId===artId && (!npcTarget || !r.definition));
      if (row) equipment.set(layer,{...row.piece,index:row.index,hue});
      else if(npcTarget) equipment.set(layer,{layer,artId,hue});
    }
    warnOutfit();
    changed(name);
    if (equipment.size!==presets[name].length) toast('Some preset pieces are unavailable in this catalogue.');
  }
  function localMenu() {
    $('local').replaceChildren(...sets.map(({name},i)=>new window.Option(name,'local-'+i)));
    $('local').hidden=!sets.length;
  }
  function persist(rows) {
    try { window.localStorage.setItem(storageKey,JSON.stringify(rows)); }
    catch {toast('Browser storage unavailable. Outfit changes were not saved.');return false;}
    sets=rows;
    localMenu();
    return true;
  }
  $('save').onclick=()=>{
    $('setName').value=current.startsWith('local-') ? sets[Number(current.slice(6))].name : '';
    $('saveDialog').showModal();
    $('setName').select();
  };
  $('saveForm').onsubmit=e=>{
    e.preventDefault();
    const name=$('setName').value.trim();
    if (!name) return $('setName').focus();
    const index=sets.findIndex(row=>row.name.toLowerCase()===name.toLowerCase());
    if (index>=0 && !window.confirm('Replace the saved outfit “'+name+'”?')) return;
    const next=[...sets];
    const row={name,mode,body:$('body').value,skin,equipment:[...equipment.values()].map(piece=>({
      ...appearance(piece),definition:rowFor(piece).definition,source:rowFor(piece).source,
    }))};
    const i=index>=0 ? index : next.length;
    next[i]=row;
    $('saveDialog').close();
    if(persist(next)) {changed('local-'+i);toast('Outfit saved in this browser.');}
  };
  $('sets').onchange=e=>{
    const value=e.target.value;
    if (!value) return changed();
    if (value==='npc' && npcDraft) return restoreNpc();
    if (!value.startsWith('local-')) return preset(value);
    const set=sets[Number(value.slice(6))];
    if (npcTarget) {
      loadNpcEquipment(set.equipment,false);
      return changed(value);
    }
    if (!supports('body',set.body)) return toast('This saved character is unavailable.');
    $('body').value=set.body;
    skin=valid(set.skin)?set.skin:0;
    setMode(set.mode);
    equipment.clear();
    for (const p of set.equipment) {
      if (!p || !valid(p.artId) || !valid(p.layer) || !slots[p.layer]) continue;
      const rows=catalogue.filter(r=>r.piece.layer===p.layer && r.piece.artId===p.artId);
      const row=rows.find(r=>r.source===p.source && r.definition===p.definition) ?? rows.find(r=>!r.form);
      if (row) equipment.set(p.layer,{...appearance(p),index:row.index});
    }
    if (equipment.size!==set.equipment.length) toast('Some pieces are unavailable in the current catalogue.');
    changed(value);
  };
  $('delete').onclick=()=>{
    const index=Number(current.slice(6));
    if (current.startsWith('local-') && window.confirm('Delete “'+sets[index].name+'” from this browser?') &&
      persist(sets.filter((_,i)=>i!==index))) changed();
  };

  function warnOutfit(message='') {
    $('outfitWarning').textContent=message;
    $('outfitWarning').hidden=!message;
  }
  // Incoming drafts and browser presets are snapshots. A graphic may be
  // shared by multiple definitions with different equip effects. Only an
  // explicit template reference can carry those effects back to the NPC.
  function loadNpcEquipment(pieces,fromDraft) {
    equipment.clear();
    let skipped=0, detached=0;
    for (const p of pieces) {
      if (!p || !valid(p.layer) || !slots[p.layer] || equipment.has(p.layer) || !valid(p.artId) ||
          (p.hue!=null && p.hue!==0 && !valid(p.hue))) {
        skipped++;
        continue;
      }
      const {layer,artId}=p;
      const key=fromDraft?p.template:p.definition;
      const def=definitions.get(key);
      const named=def && def.artId===artId && (!def.equipLayer || def.equipLayer===layer);
      if (key && !named) detached++;
      const matches=catalogue.filter(r=>r.piece.layer===layer && r.piece.artId===artId);
      const row=named ? matches.find(r=>r.definition===key)
        : matches.find(r=>!r.definition && r.source===p.source) ?? matches.find(r=>!r.definition);
      // Re-read the current model bindings from the definition. A stale
      // local preset must not preview an effect that cannot be returned.
      const piece=appearance(named?{...def,artId,layer,hue:p.hue}:{artId,layer,hue:p.hue});
      if (named) piece.template=key;
      if (row) piece.index=row.index;
      equipment.set(layer,piece);
    }
    warnOutfit([skipped ? 'Skipped invalid or duplicate pieces · '+skipped : '',
      detached ? 'Changed or missing definitions kept as graphics only · '+detached : ''].filter(Boolean).join('. '));
  }
  function restoreNpc() {
    $('body').value=npcDraft.body;
    skin=npcDraft.skin??0;
    setMode(npcDraft.mode);
    loadNpcEquipment(npcDraft.equipment,true);
    changed('npc');
  }
  function toStudio(type,fields={}) {
    window.parent.postMessage({type:'nodeuo:fitting-'+type,...fields},window.location.origin);
  }
  function receiveNpc(event) {
    if (event.origin!==window.location.origin || event.source!==window.parent ||
        event.data?.type!=='nodeuo:fitting-open' || npcDraft) return;
    const data=event.data;
    if (!supports('body',data.body) || !Array.isArray(data.equipment) ||
        (data.skin!=null && data.skin!==0 && !valid(data.skin))) {
      $('status').textContent='Invalid character. Check the draft in NPC Studio.';
      return;
    }
    npcDraft=data;
    window.removeEventListener('message',receiveNpc);
    $('npcTitle').textContent=$('npcTitle').title=String(data.title || 'NPC Studio');
    $('npcReset').hidden=$('npcReset').disabled=false;
    $('status').textContent='';
    restoreNpc();
    document.querySelector('main').inert=false;
    $('useOutfit').disabled=false;
  }
  if (npcTarget) {
    document.body.classList.add('npc');
    $('standaloneActions').hidden=true;
    $('npcContext').hidden=$('npcActions').hidden=false;
    $('cancelOutfit').onclick=()=>toStudio('cancel');
    window.addEventListener('keydown',e=>{
      if (e.key==='Escape' && !document.querySelector('dialog[open]')) {
        e.preventDefault();
        toStudio('cancel');
      }
    });
    $('useOutfit').onclick=()=>{
      const warning=$('outfitWarning').textContent;
      if (warning && !window.confirm(warning+'\nUse the displayed pieces in this NPC draft?')) return;
      const pieces=[...equipment.values()].map(piece=>{
        const {layer,artId,hue}=piece;
        const template=rowFor(piece).definition;
        return template ? {layer,artId,hue,template} : {layer,artId,hue};
      });
      toStudio('apply',{equipment:pieces});
    };
  }
  for (const button of document.querySelectorAll('[data-close]')) button.onclick=()=>button.closest('dialog').close();

  // Preserve the character / partial-dye bits when selecting a UO colour.
  let dyeLayer, originalHue, huePage=0;
  const pageSize=96;
  async function loadHues() {
    try {
      let offset=0;
      do {
        const {total,entries}=await get('/api/studio/asset-catalog?kind=hue&limit=200&offset='+offset);
        for (const entry of entries) palette.set(entry.id,entry);
        offset+=entries.length;
        paintChips();
        if ($('palette').open) showPalette();
        if (!entries.length || offset>=total) break;
      } while (true);
    } catch {toast('Hue palette unavailable. Enter a hue ID manually.');}
  }
  const parseHue=()=>{
    const s=$('hueId').value.trim(), id=Number(s);
    return /^(0x[\da-f]+|\d+)$/i.test(s) && Number.isInteger(id) && id>=0 && id<=0x3fff ? id : null;
  };
  function tryDye(hue) {
    if (hue===hueOf(dyeLayer)) return;
    if (dyeLayer) equipment.get(dyeLayer).hue=hue;
    else skin=hue;
    preview();
  }
  function sample() {
    const id=parseHue();
    $('applyHue').disabled=id==null;
    if (id!=null) tryDye(id ? ((originalHue&0xc000) | id) : 0);
    $('sample').style.setProperty('--dye',colour(id));
    $('sample').title=palette.get(id)?.name??'';
    for (const button of $('dye').querySelectorAll('[data-id]')) button.setAttribute('aria-pressed',Number(button.dataset.id)===id);
  }
  function showPalette() {
    const words=terms($('findHue'));
    const rows=[...palette.values()].filter(r=>matches((r.name+' '+r.id+' '+hex(r.id)).toLowerCase(),words));
    const offset=huePage*pageSize;
    const swatches=list=>list.map(({id,name})=>'<button type="button" class="swatch" data-id="'+id+'" title="'+
      esc(name)+' · '+id+' · '+hex(id)+'" aria-label="'+esc(name)+' · '+id+'"'+
      (colour(id)?' style="--dye:'+colour(id)+'"':'')+'></button>').join('');
    $('hues').innerHTML=swatches(rows.slice(offset,offset+pageSize));
    $('recent').innerHTML=recent.length?'<small>Recent</small>'+swatches(recent.map(id=>palette.get(id)).filter(Boolean)):'';
    $('hueCount').textContent=rows.length?(1+offset)+'–'+Math.min(offset+pageSize,rows.length)+' / '+rows.length:'No hues';
    $('earlier').disabled=!huePage;
    $('later').disabled=offset+pageSize>=rows.length;
    sample();
  }
  document.querySelector('main').addEventListener('click',e=>{
    const button=e.target.closest('[data-hue]');
    if (!button) return;
    dyeLayer=Number(button.dataset.hue);
    originalHue=hueOf(dyeLayer);
    $('hueTitle').textContent=slots[dyeLayer]+' hue';
    $('hueId').value=originalHue&0x3fff;
    $('findHue').value='';
    huePage=Math.floor((originalHue&0x3fff)/pageSize);
    if (!palette.has(originalHue&0x3fff)) huePage=0;
    showPalette();
    $('palette').returnValue='';
    $('palette').showModal();
    copyDoll('sampleDoll');
    $('hueId').select();
    $('hues').querySelector('[aria-pressed=true]')?.scrollIntoView({block:'nearest'});
  });
  $('palette').oncancel=()=>tryDye(originalHue);
  $('dye').querySelector('[data-close]').onclick=()=>{
    tryDye(originalHue);
    $('palette').close();
  };
  $('findHue').oninput=()=>{huePage=0;showPalette();};
  $('earlier').onclick=()=>{huePage--;showPalette();};
  $('later').onclick=()=>{huePage++;showPalette();};
  $('natural').onclick=()=>{$('hueId').value=0;sample();};
  $('hueId').oninput=sample;
  $('dye').onclick=e=>{
    if (e.target.dataset.id!=null) {$('hueId').value=e.target.dataset.id;sample();}
  };
  $('dye').onsubmit=e=>{
    e.preventDefault();
    const id=parseHue();
    if (id==null) return;
    tryDye(id ? ((originalHue&0xc000) | id) : 0);
    recent=[id,...recent.filter(n=>n!==id)].slice(0,8);
    $('palette').close('apply');
    changed();
  };

  let strip, playing=!window.matchMedia('(prefers-reduced-motion: reduce)').matches, clock, zoom=2;
  const requests={};
  function zoomMap() {
    $('map').style.width=$('map').width*zoom+'px';
    $('zoom').textContent=zoom+'×';
  }
  function paint(frame) {
    if (!strip) return;
    const {image,frames}=strip;
    const canvas=$('map'), w=canvas.width, h=canvas.height, ctx=canvas.getContext('2d');
    ctx.clearRect(0,0,w,h);
    ctx.drawImage(image,frame*w,0,w,h,0,0,w,h);
    $('phase').value=frame;
    $('frame').value=(frame+1)+' / '+frames;
  }
  function play(value) {
    playing=value;
    clearInterval(clock);
    $('play').setAttribute('aria-label',value?'Pause':'Play');
    $('play').textContent=value?'Ⅱ':'▶';
    $('phase').disabled=$('play').disabled=!strip || strip.frames<2;
    if (value && strip?.frames>1) clock=setInterval(()=>paint((Number($('phase').value)+1)%strip.frames),110);
  }
  $('play').onclick=()=>play(!playing);
  $('phase').oninput=()=>{play(false);paint(Number($('phase').value));};
  $('worldInfo').onclick=()=>$('baseInfo').showModal();
  $('zoom').onclick=()=>{zoom=zoom%4+1;zoomMap();};
  function copyDoll(target) {
    const c=$(target), source=$('paperdoll');
    c.hidden=source.hidden;
    c.width=source.width;c.height=source.height;
    c.getContext('2d').drawImage(source,0,0);
    if (target==='sampleDoll') {
      const holder=source.parentElement;
      $('swatchPreview').lastElementChild.textContent=holder.lastElementChild.textContent || $('paperdollNote').textContent;
      $('swatchPreview').setAttribute('aria-busy',holder.getAttribute('aria-busy'));
    }
  }
  $('enlarge').onclick=()=>{
    copyDoll('large');
    $('inspect').showModal();
  };
  function requestPreview(view) {
    const canvas=$(view), surface=canvas.parentElement;
    const gear=[...equipment.values()].map(item=>{
      const piece=appearance(item);
      if (view==='map') Object.assign(piece,rowFor(item).form);
      for (const key of bindings) if(key.startsWith('originals')!==(mode==='originals')) delete piece[key];
      return piece;
    });
    const q=new URLSearchParams({mode,view,body:$('body').value,skin,equipment:JSON.stringify(gear)});
    const direction=Number($('direction').value);
    if (view==='map') {
      q.set('group',$('motion').value);
      q.set('direction',Math.min(direction,8-direction));
      if (direction>4) q.set('mirrored','1');
    }
    const url='/api/dressing-room/preview?'+q;
    if (requests[view]?.url===url) return;
    requests[view]?.controller.abort();
    clearTimeout(requests[view]?.timer);
    const controller=new AbortController();
    const {signal}=controller;
    surface.setAttribute('aria-busy','true');
    surface.lastElementChild.textContent='Rendering…';
    $(view+'Note').textContent='';
    if(view==='paperdoll') {
      $('enlarge').disabled=true;
      if ($('palette').open) copyDoll('sampleDoll');
    } else {
      clearInterval(clock);
      strip?.image.close();
      strip=null;
      $('play').disabled=$('phase').disabled=true;
      $('frame').value='';
    }
    const timer=setTimeout(async()=>{
      try {
        const response=await fetch(url,{signal});
        if (!response.ok || response.redirected) throw Error(response.status===401 || response.redirected
          ? 'Sign in again.' : 'No preview for this combination.');
        const image=await window.createImageBitmap(await response.blob());
        if (signal.aborted) {image.close();return;}
        const frames=Number(response.headers.get('x-frame-count'))||1;
        const missing=(response.headers.get('x-missing-layers')||'').split(',').map(Number).filter(n=>equipment.has(n));
        const form=gear.find(piece=>piece.costumeBody);
        $(view+'Note').textContent=form?'World form '+hex(form.costumeBody)+' · remove the item to see the outfit':
          missing.length?'Missing equipped art · '+missing.map(n=>slots[n]).join(', '):'';
        canvas.hidden=false;
        canvas.width=image.width/frames;canvas.height=image.height;
        if(view==='map') {
          strip={image,frames};
          canvas.classList.toggle('mirrored',direction>4);
          $('phase').max=frames-1;
          zoomMap();
          paint(playing?0:Math.min(frames-1,Number($('phase').value)));
          play(playing);
        } else {
          canvas.classList.toggle('classic',mode==='classic');
          canvas.getContext('2d').drawImage(image,0,0);
          image.close();
          $('enlarge').disabled=false;
        }
        surface.lastElementChild.textContent='';
      } catch (error) {
        if (signal.aborted) return;
        canvas.hidden=true;
        surface.lastElementChild.textContent=error.message;
        requests[view]=null;
      } finally {
        if(!signal.aborted) {
          surface.setAttribute('aria-busy','false');
          if (view==='paperdoll' && $('palette').open) copyDoll('sampleDoll');
        }
      }
    },105);
    requests[view]={url,controller,timer};
  }
  function preview() {
    const canFly=Number($('body').value)>=666;
    $('flight').hidden=$('flight').disabled=!canFly;
    if (!canFly && Number($('motion').value)>=62) $('motion').value='4';
    requestPreview('paperdoll');
    requestPreview('map');
  }
  $('motion').onchange=$('direction').onchange=()=>requestPreview('map');
  function turn(delta) {
    $('direction').value=(Number($('direction').value)+delta+8)%8;
    requestPreview('map');
  }
  $('prev').onclick=()=>turn(-1);
  $('next').onclick=()=>turn(1);

  async function init() {
    const library=await get('/api/item-studio/catalog');
    originals=library.originals===true;
    $('modes').hidden=!originals;
    setMode(originals?'originals':'classic');
    for (const row of library.records) {
      if (npcTarget && row.data.definitionId) definitions.set(row.data.definitionId,row.data);
      add(row.data,'definition');
    }
    if(originals) {
      $('source').add(new window.Option(sources.wardrobe,'wardrobe'));
      for (const row of library.wardrobe) add(row,'wardrobe');
    }
    for (const row of library.equipment) add(row,'equipment');
    for (let layer=1;layer<slots.length;layer++) if(slots[layer]) $('filter').add(new window.Option(slots[layer],layer));
    try {
      const saved=JSON.parse(window.localStorage.getItem(storageKey)??'[]');
      if (Array.isArray(saved)) sets=saved.filter(row=>typeof row?.name==='string' && Array.isArray(row.equipment));
    } catch {toast('Could not read local outfits.');}
    localMenu();
    if (npcTarget) {
      results();
      $('status').textContent='Loading NPC draft…';
      window.addEventListener('message',receiveNpc);
      toStudio('ready');
      loadHues();
      return;
    }
    preset('guard');
    results();
    $('status').textContent='Preview only · Outfits saved in this browser';
    $('save').disabled=false;
    document.querySelector('main').inert=false;
    loadHues();
  }
  init().catch(error=>{
    $('status').textContent=error.message;
    if (npcTarget) {
      toStudio('error');
      $('npcContext').hidden=true;
    }
    // Keep retry outside the inert editor, including after a session timeout.
    const retry=npcTarget?$('useOutfit'):$('save');
    retry.textContent='Try again';
    retry.disabled=false;
    retry.onclick=()=>window.location.reload();
    $('results').innerHTML='<p class="empty">'+esc(error.message)+'</p>';
  });
})();
