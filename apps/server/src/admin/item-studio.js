(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const esc = text => String(text ?? '').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
  const hex = id => '0x'+Number(id || 0).toString(16).padStart(4,'0');
  const layers = ['Not worn','Main hand','Off hand','Feet','Pants','Shirt','Head','Gloves / kilt','Ring',
    'Talisman','Neck','Hair / horns','Waist','Chest','Bracelet','Face','Beard / jaw','Tunic','Earrings',
    'Arms','Cloak / wings','Backpack','Robe / dress','Skirt','Leg armour','Mount'];
  const slots = ['world','weapon','shield','feet','pants','shirt','head','gloves','jewelry','jewelry','neck',
    'hair','waist','armor','jewelry','face','beard','tunic','jewelry','arms','cloak','backpack','outertorso','pants','innerlegs','mount'];
  const triggers = {onUse:'Double-click',onEquip:'Equip',onUnequip:'Remove',onWalkOn:'Step on',onWalkOff:'Step off',onCommand:'Command'};
  const effectNames = { message:'Message', heal:'Heal', mana:'Restore mana', stamina:'Restore stamina',
    damage:'Damage', sound:'Sound ID', effect:'Visual effect ID' };
  const originalFields = ['originalsAnimationItemId','originalsPaperdollItemId'];
  const displayFields = ['artId','hue','classicAnimationId','paperdollGumpId','paperdollMaleGumpId','paperdollFemaleGumpId',...originalFields];
  const editable = [...displayFields,'definitionId','name','equipLayer','weight','movable','stackable','container','capacity',
    'maxWeight','gumpId','script','ar','strReq','slot','shield','twoHanded','weapon','itemStudio'];
  let library, records=[], selected, draft, initial, copying=false, creating=false, busy=false;
  const origins={default:'Default',override:'Override',custom:'Custom'};
  const sources={server:'Server',library:'Library',runtime:'Script',wardrobe:'Outfit'};
  let activeTab='details', trigger='onUse', mode='classic', shown=60, notice, picker, page=0, pickVersion=0, frameRequest;
  let originFilter='all';
  const visibleField=key=>library.originals || !originalFields.includes(key);
  let previewClock=0, playback=true, phase=0, lastDraw=0, strips=[], previewToken=0, pending, pickerDelay;
  const messages = (message, error=false) => {
    clearTimeout(notice);
    $('toast').textContent=message;
    $('toast').className=error?'error':'';
    $('toast').hidden=false;
    notice=setTimeout(() => { $('toast').hidden=true; },error?8200:4000);
  };
  async function request(url,body) {
    const options=body?{method:'PUT',headers:{'content-type':'application/json'},body:JSON.stringify(body)}:{};
    let response=await fetch(url,options);
    if (response.status===428 && body) {
      const modal=$('auth');
      modal.querySelector('form').reset();
      modal.querySelector('p[role]').textContent='';
      modal.returnValue='cancel';
      const confirmed=await new Promise(resolve=>{
        modal.onclose=()=>resolve(modal.returnValue==='authenticated');
        modal.showModal();
      });
      if(!confirmed)throw new Error('Change cancelled.');
      // Retry the exact operation, including restore, with its original version.
      response=await fetch(url,options);
    }
    const value=await response.json();
    if (!response.ok || value.error) throw new Error(value.error||'Unable to fetch data.');
    return value;
  }
  $('auth').querySelector('form').onsubmit=async e => {
    e.preventDefault();
    const input=e.target.querySelector('input'), submit=e.target.querySelector('.primary');
    if(submit.disabled)return;
    submit.disabled=true;
    const current=$('auth').onclose;
    try {
      const r=await fetch('/api/auth/reauth',{method:'POST',headers:{'content-type':'application/json'},
        body:JSON.stringify({password:input.value})});
      if(!r.ok) throw new Error('Password not accepted.');
      if($('auth').open && $('auth').onclose===current)$('auth').close('authenticated');
    } catch (error) { e.target.querySelector('p').textContent=error.message; }
    finally { input.value='';submit.disabled=false; }
  };
  function choose(title,text,button) {
    $('decisionTitle').textContent=title;
    $('decisionText').textContent=text;
    $('confirm').textContent=button;
    const modal=$('decision');
    modal.returnValue='cancel';
    return new Promise(resolve => {
      modal.onclose=()=>resolve(modal.returnValue==='yes');
      modal.showModal();
    });
  }
  const dirty=()=>!!draft && (copying || JSON.stringify(draft)!==initial);
  const abandon=()=>!busy && (!dirty() || choose('Discard unsaved changes?', 'Your changes to this item will be lost.', 'Discard changes'));
  const opt=(key,label,value)=>'<option value="'+esc(key)+'"'+(String(key)===String(value)?' selected':'')+'>'+esc(label)+'</option>';
  const picture=(id,kind)=>'<span class="icon">'+(id?'<img loading="lazy" src="/api/studio/art/'+Number(id)+'" alt="">':({multi:'▧',marker:'↳',internal:'⚙',parameter:'ƒ'}[kind]??'◇'))+'</span>';
  const field=(key,label,extra='')=>'<label>'+label+'<input data-field="'+key+'" value="'+esc(draft[key])+'" '+extra+'></label>';
  const num=(key,label,extra='')=>field(key,label,'inputmode="decimal" data-number '+extra);
  const check=(key,label)=>'<label class="check"><input type="checkbox" data-field="'+key+'" '+((draft[key]??(key==='movable'))?'checked':'')+'>'+label+'</label>';
  const visual=(key,label,kind)=>'<div class="field"><label for="field-'+key+'">'+label+'</label><div class="inline"><input id="field-'+key+'" inputmode="text" data-number data-field="'+key+'" placeholder="'+(key==='artId' && !draft.artId && draft.servuoArt?'No static ID':'Auto')+'" value="'+esc(key==='artId' && !draft.artId?'':draft[key])+'"><button data-pick="'+kind+'" data-key="'+key+'" title="Browse '+label+'">Browse</button></div></div>';
  const group=(title,body)=>'<div class="block"><h3>'+title+'</h3>'+body+'</div>';
  const grid=(...children)=>'<div class="grid">'+children.join('')+'</div>';
  const button=(action,label)=>'<button data-action="'+action+'">'+label+'</button>';
  const note=text=>'<p class="note">'+text+'</p>';
  const settings=()=>draft.itemStudio??{};
  const artLabels={variant:'Variants',multi:'Multi blueprint',components:'Add-on',marker:'Hidden trigger',parameter:'Set at creation',internal:'Internal'};
  const needsArt=data=>!data.artId && !['multi','components','parameter','internal'].includes(data.servuoArt?.kind);
  const sourceArt=()=>draft.artId===selected?.data.artId?draft.servuoArt:null;
  function previewChoice(art, variants) {
    if(!variants.length) return '';
    if(Object.hasOwn(art.variants,$('variant').value)) return $('variant').value;
    // Open a large variant list at the graphic or state used to find it.
    const query=$('search').value.toLowerCase().trim();
    const ids=query.split(/\s+/).filter(term=>/^(?:0x[a-f\d]{1,4}|\d{1,5})$/.test(term)).map(Number);
    const graphic=variants.find(([,id])=>ids.includes(id));
    if(graphic) return graphic[0];
    const label=variants.find(([name])=>query===name.toLowerCase() || query.endsWith(' '+name.toLowerCase()));
    const defaultId=art.kind==='multi'?draft.multiId:draft.artId;
    return label?.[0]??variants.find(([,id])=>id===defaultId)?.[0]??variants[0][0];
  }
  const copyableArt=art=>['variant','components','parameter'].includes(art?.kind);
  const thumb=data=>data.servuoArt?.kind==='marker'?null:data.artId ||
    (copyableArt(data.servuoArt) && Object.values(data.servuoArt.variants??{})[0]);
  const artLabel=data=>artLabels[data.servuoArt?.kind] || (data.artId?hex(data.artId):'Needs graphic');
  function record(entry) {
    const {data}=entry;
    const haystack=[data.name,data.definitionId,data.artId,hex(data.artId),data.script,data.slot,data.servuoClass,
      ...Object.entries(data.servuoArt?.variants??{}).flatMap(([name,id])=>[name,id,hex(id)])].join(' ').toLowerCase();
    return {...entry,haystack};
  }
  function setOrigin(value) {
    originFilter=value;
    for (const btn of document.querySelectorAll('.origin-filters button')) btn.setAttribute('aria-pressed',btn.dataset.origin===value);
  }
  function filter(reset=true) {
    const scope=$('scope').value, slot=Number($('filter').value);
    const query=$('search').value.toLowerCase().trim();
    const q=query.split(/\s+/).map(term=>/^0x[0-9a-f]{1,4}$/.test(term)?hex(Number(term)):term);
    const matches=records.filter(r=>(originFilter==='all'||r.origin===originFilter) &&
      ((scope==='all' && r.source!=='wardrobe') || scope===(r.defaultSource??r.source) || (scope==='missing' && needsArt(r.data)) || scope===r.data.servuoArt?.kind) &&
      (slot===-1 || (slot===-2 ? r.data.equipLayer : (r.data.equipLayer||0)===slot)) && q.every(word=>r.haystack.includes(word)));
    if(query) {
      const exact=matches.findIndex(r=>r.data.definitionId.toLowerCase()===query);
      if(exact>0) matches.unshift(...matches.splice(exact,1));
    }
    if(reset) { shown=60; $('results').scrollTop=0; }
    $('count').textContent=matches.length.toLocaleString('en-US')+(scope==='wardrobe'?' templates':matches.length===1?' item':' items');
    $('results').innerHTML=matches.slice(0,shown).map(r=>'<button class="item" data-index="'+r.index+'" aria-current="'+
      (r===selected && !copying)+'" title="'+esc(r.data.definitionId)+'">'+picture(thumb(r.data),r.data.servuoArt?.kind)+'<span><b>'+esc(r.data.name||r.data.definitionId)+
      '</b><small><span class="origin" data-origin="'+esc(r.origin)+'">'+(origins[r.origin]||'Outfit')+'</span> · '+
      (r.data.legacy?'Legacy · ':'')+esc(artLabel(r.data))+' · '+esc(layers[r.data.equipLayer||0])+'</small></span></button>').join('')+
      (!matches.length?note('No matching items. Try another name, slot or source.'):matches.length>shown?'<button id="more">Show more</button>':'');
  }
  async function load() {
    try {
      library=await request('/api/item-studio/catalog');
      records=library.records.map(record);
      mode=library.originals?'both':'classic';
      $('modes').hidden=!library.originals;
      $('modes').innerHTML=library.originals?
        '<button data-mode="both" aria-pressed="true">Compare</button><button data-mode="originals" aria-pressed="false">Originals</button><button data-mode="classic" aria-pressed="false">Classic</button>':'';
      $('scope').querySelector('[value="wardrobe"]')?.remove();
      if(library.originals) {
        $('scope').add(new window.Option('Outfit templates','wardrobe'));
        for(const row of library.wardrobe) {
          records.push(record({source:'wardrobe',data:{artId:row.artId,name:row.name,definitionId:'outfit-'+row.layer+'-'+row.artId,
            equipLayer:row.layer,slot:slots[row.layer],hue:0,script:null}}));
        }
      }
      const link=new URLSearchParams(location.search).get('id');
      $('new').disabled=false;
      $('tabs').inert=false;
      const id=(link??'robe').toLowerCase();
      const index=records.findIndex(r=>String(r.data.definitionId).toLowerCase()===id);
      if(index>0) records.unshift(...records.splice(index,1));
      records.forEach((r,i)=>{ r.index=i; });
      if (link!=null && index<0) {
        // A live item can outlast its template. Never open a different
        // definition for editing just because it comes first in the list.
        selected=draft=null;
        $('variantRow').hidden=true;
        pending?.abort();
        clearTimeout(previewClock);
        previewToken++;
        strips.forEach(strip=>strip.img.close());
        strips=[];
        for(const key of ['form','summary','display','previewNote']) $(key).replaceChildren();
        for(const key of ['save','discard','copy']) $(key).disabled=true;
        $('tabs').inert=true;
        document.querySelector('.stage').inert=true;
        $('status').textContent='Definition unavailable';
        $('title').textContent='No item with ID “'+link+'” is installed. Select an item in the catalogue.';
        filter();
        return;
      }
      openItem(records[0]);
    } catch (e) { messages(e.message,true); $('status').textContent='Catalogue unavailable'; }
  }
  function openItem(r,copy=false,source=r?.data) {
    $('tabs').inert=false;
    document.querySelector('.stage').inert=false;
    selected=r;
    creating=!r || r.source==='wardrobe';
    copying=copy && !creating;
    draft=r?structuredClone(source):{definitionId:'',name:'',artId:0,hue:0,movable:true,script:null};
    if (draft.defaultHue!=null) draft.hue=draft.defaultHue;
    if (copy) {
      if(draft.servuoArt?.kind==='multi') delete draft.multiId;
      if(draft.servuoArt?.kind==='marker') {
        delete draft.visible;
        if(draft.artId===selected.data.artId) draft.artId=0;
      }
      const art=sourceArt(), label=$('variant').value, chosen=art?.variants?.[label];
      if(chosen!=null && copyableArt(art)) {
        if(chosen!==draft.artId) for(const key of displayFields.slice(2)) delete draft[key];
        draft.artId=chosen;
        if(art.hues?.[label]!=null && draft.hue===selected.data.hue) assign('hue',art.hues[label]);
      }
      delete draft.costumeBody;
      delete draft.costumeHue;
      delete draft.servuoArt;
      delete draft.servuoArtId;
      delete draft.legacy;
    }
    $('variant').replaceChildren();
    $('copy').textContent='Duplicate';
    if (copy || r?.source==='wardrobe') {
      draft.definitionId=(copy?draft.definitionId+'-copy':draft.definitionId);
      if (copy) draft.name=(draft.name??'Item')+' copy';
      if (copy && draft.itemStudio?.command) draft.itemStudio.command='';
    }
    initial=JSON.stringify(draft);
    trigger='onUse'; activeTab='details';
    $('copy').disabled=!r;
    if(!creating && !copy) history.replaceState(null,'','?id='+encodeURIComponent(draft.definitionId));
    else history.replaceState(null,'',location.pathname);
    filter(false);
    refresh();
    schedulePreview(true);
    document.querySelector('.editor').scrollTop=0;
    if(copy || !r) $('form').querySelector('input').select();
  }
  const handSlot=()=>[1,2].includes(draft.equipLayer);
  const wearableSlot=()=>!!draft.equipLayer && ![21,25].includes(draft.equipLayer);
  const allowedSlot=i=>![21,25].includes(i) || i===selected?.data.equipLayer;
  function combat() {
    const w=draft.weapon;
    const stat=(key,title,max=1000,min=1)=>'<label>'+title+'<input type="number" min="'+min+'" max="'+max+'" data-weapon="'+key+'" value="'+esc(w[key])+'"></label>';
    return group('Combat','<div class="checks">'+(draft.equipLayer===2 && !w?check('shield','Shield'):'')+check('twoHanded','Two-handed')+
      (!draft.shield?'<label class="check"><input type="checkbox" data-arm '+(w?'checked':'')+'>Weapon</label>':'')+'</div>'+
      (w?grid(stat('minDamage','Min damage',1000,0),stat('maxDamage','Max damage',1000,0),stat('speed','Speed',100),stat('range','Range',18),
        '<label>Weapon skill<select data-weapon="skill">'+library.skills.filter(s=>[32,41,42,43,58].includes(s.id)).map(s=>opt(s.id,s.name,w.skill)).join('')+'</select></label>',
        '<div class="field"><label for="ammo">Ammo graphic</label><div class="inline"><input id="ammo" data-weapon="ammoId" value="'+esc(w.ammoId)+'" placeholder="Arrows"><button data-pick="item" data-key="ammoId">Browse</button></div></div>')+
        note('Range 1 is melee. Longer ranges consume ammunition. Higher speed shortens the swing delay.'):''));
  }
  function details() {
    return '<p id="artNote" class="note" hidden></p>'+
      grid(field('definitionId','Definition ID',creating||copying?'placeholder="e.g. midnight-robe"':'readonly'),
      field('name','Display name','maxlength="160" placeholder="Item name"'),
      visual('artId','Inventory graphic','item'),visual('hue','Colour · hue','hue'),
      '<label>Equipment slot<select data-field="equipLayer" data-number>'+layers.map((l,i)=>allowedSlot(i)?opt(i,l,draft.equipLayer||0):'').join('')+'</select></label>',
      num('weight','Weight','placeholder="From graphic"'))+
      '<div class="checks">'+check('movable','Movable')+check('stackable','Stackable')+check('container','Container')+'</div>'+
      (draft.container?group('Container',grid(visual('gumpId','Container skin','gump'),num('capacity','Capacity'),num('maxWeight','Max weight'))):'')+
      (draft.equipLayer?group('Equipment',grid(num('ar','Armour rating'),num('strReq','Strength required'))+
        button('appearance','Edit appearance →')):'')+
      (handSlot()?combat():'')+
      group('Lifecycle script','<label>Existing server behaviour<select data-field="script">'+opt('','None',draft.script||'')+
        [...new Set([draft.script,...library.scripts].filter(Boolean))].map(s=>opt(s,s,draft.script)).join('')+'</select></label>'+note('Effects run alongside this script. Only registered behaviours can be selected.'));
  }
  function appearance() {
    return grid(visual('artId','Inventory graphic','item'),visual('hue','Colour · hue','hue'))+
      '<div class="row">'+button('match','Match graphic to slot')+button('automatic','Reset to automatic')+'</div>'+
      (draft.costumeBody?note('Equipping changes the wearer to body '+hex(draft.costumeBody)+'. A duplicate copies the artwork only.'):'')+
      (draft.equipLayer?group('Classic',grid(draft.costumeBody?'':visual('classicAnimationId','World animation','body'),visual('paperdollGumpId','Default paperdoll','gump'),
        visual('paperdollMaleGumpId','Male paperdoll','gump'),visual('paperdollFemaleGumpId','Female paperdoll','gump'))+
        note('Male and female art takes precedence over the default. Empty fields use the graphic’s natural appearance.'))+
      (library.originals?group('Originals',grid(draft.costumeBody?'':visual('originalsAnimationItemId','World pattern','wardrobe'),visual('originalsPaperdollItemId','Paperdoll pattern','wardrobe'))+
        note('Pick any item from the same slot. Its fitted art follows the character’s body and keeps your colour.')):'') :
      note('Choose an equipment slot in Details to edit the worn appearance.'));
  }
  function bonuses() {
    const s=settings();
    if (!wearableSlot()) return note('Bonuses apply while worn. Choose an equipment slot in Details first.')+button('details','Go to details');
    const stats=['str','dex','int'].map(k=>'<label>'+k.toUpperCase()+'<input type="number" min="-100" max="100" step="1" data-stat="'+k+'" value="'+esc(s.statBonuses?.[k]??0)+'"></label>').join('');
    return '<div><h3>While equipped</h3>'+note('These bonuses end when the wearer removes the item. Negative values apply penalties.')+'</div>'+
      '<div class="grid" style="grid-template-columns:repeat(3,minmax(0,1fr))">'+stats+'</div>'+
      group('Skill bonuses',(s.skillBonuses??[]).map((skill,i)=>'<div class="action-row"><select aria-label="Skill" data-skill="'+i+'">'+
        library.skills.map(t=>opt(t.id,t.name,skill.skill)).join('')+'</select><input aria-label="Skill points" type="number" min="-100" max="100" step=".1" data-value="'+i+'" value="'+esc(skill.value)+'"><button aria-label="Remove skill" data-remove-skill="'+i+'">×</button></div>').join('')+
        ((s.skillBonuses?.length??0)<8?button('skill','＋ Add skill'):'')+note('Up to eight skills. Use whole points or tenths, for example 7.5.'));
  }
  function effects() {
    const s=settings(), list=s.effects?.[trigger]??[];
    return '<div id="events">'+Object.entries(triggers).map(([k,label])=>'<button data-event="'+k+'" aria-pressed="'+(trigger===k)+'" '+
      ((!wearableSlot() && ['onEquip','onUnequip'].includes(k))?'disabled':'')+'>'+label+(s.effects?.[k]?.length?' · '+s.effects[k].length:'')+'</button>').join('')+'</div>'+
      (trigger==='onCommand'?'<label>Command word<input data-word maxlength="32" placeholder="e.g. sunrise" value="'+esc(s.command)+'"></label>'+
        note('Type <code id="cmd">[item '+esc(s.command||'sunrise')+'</code> in game while wearing or carrying this item.'):'')+
      group(triggers[trigger],list.map((a,i)=>'<div class="action-row effect-row"><select aria-label="Effect" data-type="'+i+'">'+
        Object.entries(effectNames).map(([key,title])=>opt(key,title,a.type)).join('')+'</select>'+
        (a.type==='message'?'<input aria-label="Message" maxlength="160" placeholder="Message to player" data-text="'+i+'" value="'+esc(a.text)+'">':
          '<input aria-label="Effect value" type="number" min="1" data-amount="'+i+'" value="'+esc(a.value)+'">')+
        '<div class="order">'+(i?'<button aria-label="Move effect up" data-up="'+i+'">↑</button>':'')+
        (i+1<list.length?'<button aria-label="Move effect down" data-down="'+i+'">↓</button>':'')+
        '<button aria-label="Remove effect" data-remove-effect="'+i+'">×</button></div></div>').join('')+
        (list.length<8?button('effect','＋ Add effect'):'')+note('Effects run in order, from top to bottom. Step triggers apply to objects placed on the ground.'))+
        group('Reuse delay','<label>Cooldown in seconds<input type="number" min="0" max="3600" step="0.001" data-delay value="'+esc((s.cooldownMs??0)/1000)+'"></label>'+
          note('Double-click and command share the delay. The other triggers have separate timers.'));
  }
  function updateHeader() {
    const changed=dirty(), origin=creating||copying?'custom':selected.origin;
    const label=creating?'New item':copying?'Duplicate':origins[origin]+' · '+sources[selected.defaultSource??selected.source];
    $('status').textContent=busy?'Saving…':changed?'Unsaved changes':creating?'New draft':'Saved';
    $('status').dataset.dirty=changed;
    $('save').textContent=origin==='custom'?'Save item':'Save override';
    const art=sourceArt(), marker=art?.kind==='marker';
    const slot=$('form').querySelector('[data-field="equipLayer"]');
    if(slot) slot.disabled=marker && !draft.equipLayer;
    const match=$('form').querySelector('[data-action="match"]');
    if(match) match.disabled=!draft.artId || marker;
    if($('artNote')) {
      const hint=art?'<b>'+esc(artLabels[art.kind])+'</b> · '+esc(art.note)
        :!draft.artId?'Choose an inventory graphic before saving.'
        :draft.servuoArt?'Saving this graphic replaces the imported appearance rules for this definition.':'';
      $('artNote').innerHTML=hint;
      $('artNote').hidden=!hint;
    }
    const missing=!draft.definitionId || !draft.name || !draft.artId;
    $('save').disabled=!(changed || creating) || busy || missing;
    $('save').title=missing?'Enter an ID, display name and inventory graphic.':'';
    $('discard').disabled=!changed || busy;
    $('new').disabled=busy;
    $('copy').disabled=!selected || busy;
    $('form').inert=busy;
    $('title').innerHTML=picture(art?thumb(draft):draft.artId,art?.kind)+'<div><div class="eyebrow origin" data-origin="'+esc(origin)+'">'+esc(label)+'</div><div class="name">'+esc(draft.name||'Untitled item')+
      '</div><small>'+esc(draft.definitionId||'Choose an ID')+' · '+(draft.artId?hex(draft.artId):esc(artLabel(draft)))+'</small></div>'+
      (origin==='override'&&selected.defaultData?'<button id="compare" '+(busy?'disabled':'')+'>Compare &amp; restore</button>':'');
    const s=settings(), total=Object.values(s.effects??{}).flat().length;
    $('summary').innerHTML=esc(layers[draft.equipLayer||0])+' · '+(Object.keys(s.statBonuses??{}).length+(s.skillBonuses?.length??0))+' bonuses · '+total+' effects'+
      (!draft.artId && art?note('This definition has no inventory graphic. Assign a graphic to save a standalone override.'):
        marker?note('The marker stays hidden. Changing its graphic converts it to a visible item.'):
        origin==='default'?note('Saving creates an override. You can restore the supplied definition at any time.'):'')+
      (origin==='override'&&!selected.defaultData?note('The supplied definition is no longer installed. Reinstall it to restore this item.'):'')+
      (!changed && !creating && (origin!=='default'||selected.source==='server')?'<div class="row"><code id="give">[give '+esc(draft.definitionId)+'</code><button id="copyGive">Copy command</button></div>':'')+
      '<details><summary>Definition data</summary><pre>'+esc(JSON.stringify(draft,(k,v)=>visibleField(k)?v:undefined,2))+'</pre></details>';
  }
  function refresh(preview=false) {
    document.querySelectorAll('[data-tab]').forEach(btn=>btn.setAttribute('aria-pressed',btn.dataset.tab===activeTab));
    $('form').innerHTML=({details,appearance,bonuses,effects})[activeTab]();
    updateHeader();
    if(preview) schedulePreview();
  }
  function assign(key,value) {
    if (key==='ammoId') { draft.weapon.ammoId=value; return; }
    if (key==='equipLayer') {
      if (value!==draft.equipLayer) {
        for(const field of displayFields.slice(2).filter(visibleField)) delete draft[field];
        draft.slot=slots[value||0];
        delete draft.shield; delete draft.twoHanded;
        if(![1,2].includes(value)) delete draft.weapon;
        if(!value) {
          delete draft.ar; delete draft.strReq;
          const s=settings();
          delete s.statBonuses;delete s.skillBonuses;
          if(s.effects) { delete s.effects.onEquip; delete s.effects.onUnequip; }
          trigger='onUse';
        }
      }
      value=value||null;
    }
    if (key==='hue' && draft.defaultHue!=null) draft.defaultHue=value??0;
    draft[key]=value;
  }
  function powers() { return draft.itemStudio??={}; }
  function effectList() { return (powers().effects??={})[trigger]??=[]; }
  $('form').oninput=e=>{
    const input=e.target,d=input.dataset, value=input.value;
    if(d.field) {
      const field=d.field;
      if(field==='equipLayer') return;
      assign(field,input.type==='checkbox'?input.checked : d.number!==undefined?(value.trim()?Number(value):null):value||null);
      if(field==='container'||field==='shield') refresh();
      if(displayFields.includes(field)) schedulePreview();
    } else if (d.arm!==undefined) {
      if(input.checked) draft.weapon={minDamage:3,maxDamage:8,speed:30,skill:41,range:1};
      else delete draft.weapon;
      refresh();
    } else if (d.weapon) {
      if (value==='' && d.weapon==='ammoId') delete draft.weapon.ammoId;
      else draft.weapon[d.weapon]=value.trim()?Number(value):null;
      if (d.weapon==='speed') draft.weapon.swingMs=Math.round(60000/draft.weapon.speed);
    } else if (d.stat) {
      const stats=powers().statBonuses??={};
      if(Number(value)) stats[d.stat]=Number(value); else delete stats[d.stat];
    } else if (d.skill!==undefined) powers().skillBonuses[d.skill].skill=Number(value);
    else if (d.value!==undefined) powers().skillBonuses[d.value].value=Number(value);
    else if (d.text!==undefined) effectList()[d.text].text=value;
    else if (d.amount!==undefined) effectList()[d.amount].value=Number(value);
    else if (d.word!==undefined) { powers().command=value; $('cmd').textContent='[item '+value; }
    else if (d.delay!==undefined) powers().cooldownMs=Math.round(Number(value)*1000);
    else if (d.type!==undefined) {
      effectList()[d.type]=value==='message'?{type:value,text:''}:{type:value,value:1};
      refresh();
    }
    updateHeader();
  };
  $('form').onchange=async e=>{
    if(e.target.dataset.field!=='equipLayer') return;
    if(!Number(e.target.value) && (settings().skillBonuses?.length || Object.keys(settings().statBonuses??{}).length ||
      settings().effects?.onEquip?.length || settings().effects?.onUnequip?.length)) {
      if(!await choose('Remove equipment settings?', 'Changing to Not worn removes stat and skill bonuses and equip / remove effects.', 'Remove settings')) return refresh();
    }
    assign('equipLayer',Number(e.target.value));refresh(true);
  };
  $('form').onclick=async e=>{
    const btn=e.target.closest('button');
    if(!btn)return;
    const d=btn.dataset;
    if (d.pick) return openPicker(d.key,d.pick);
    if (d.event) trigger=d.event;
    if(d.up!==undefined || d.down!==undefined) {
      const actions=effectList(), i=Number(d.up??d.down), j=i+(d.up===undefined?1:-1);
      [actions[i],actions[j]]=[actions[j],actions[i]];
    }
    if(d.removeEffect!==undefined) {
      effectList().splice(Number(d.removeEffect),1);
      if(trigger==='onCommand' && !effectList().length) delete powers().command;
    }
    if(d.removeSkill!==undefined) powers().skillBonuses.splice(Number(d.removeSkill),1);
    if(d.action==='effect') effectList().push({type:'message',text:''});
    if(d.action==='skill') {
      const list=powers().skillBonuses??=[];
      list.push({skill:library.skills.find(s=>!list.some(a=>a.skill===s.id)).id,value:5});
    }
    if(d.action==='details' || d.action==='appearance') activeTab=d.action;
    if(d.action==='automatic') for(const k of displayFields.slice(2).filter(visibleField)) delete draft[k];
    if(d.action==='match') {
      const target=draft, artId=draft.artId;
      try {
        const a=await request('/api/studio/item-appearance?artId='+Number(artId));
        if(target!==draft || artId!==draft.artId) return;
        if(!layers[a.tileLayer] || !a.tileLayer || !allowedSlot(a.tileLayer)) return messages('No natural slot. Choose one in Details.',true);
        assign('equipLayer',a.tileLayer);
        for(const k of displayFields.slice(2).filter(visibleField)) delete draft[k];
        messages('Using the natural slot and art for '+hex(artId)+'.');
      } catch(error) { messages(error.message,true); }
    }
    refresh(['match','automatic'].includes(d.action));
  };
  $('tabs').onclick=e=>{
    if(e.target.dataset.tab&&!busy) { activeTab=e.target.dataset.tab; refresh(); }
  };
  $('new').onclick=async()=>{if(await abandon()) openItem(null);};
  $('copy').onclick=async()=>{
    if(!busy && selected) {
      if(dirty() && !await choose('Duplicate draft?', 'Keep the current edits in a new item and leave the source unchanged.', 'Duplicate')) return;
      openItem(selected,true,draft);
    }
  };
  $('discard').onclick=async()=>{
    if(await abandon()) openItem(records[selected?.index]??records[0]);
  };
  $('reload').onclick=async()=>{if(await abandon()) await load();};
  for(const btn of document.querySelectorAll('.origin-filters button')) btn.onclick=()=>{
    setOrigin(btn.dataset.origin);
    if($('scope').value==='wardrobe') $('scope').value='all';
    filter();
  };
  $('results').onclick=async e=>{
    const btn=e.target.closest('button');
    if(!btn) return;
    if(btn.id==='more') { shown+=60; filter(false); return; }
    if (await abandon()) openItem(records[Number(btn.dataset.index)]);
  };
  $('search').onkeydown=e=>{
    if(e.key==='Enter' && !e.isComposing) $('results').querySelector('[data-index]')?.click();
  };
  for (const id of ['search','scope','filter']) $(id).oninput=()=>{
    if($('scope').value==='wardrobe') setOrigin('all');
    filter();
  };
  $('filter').insertAdjacentHTML('beforeend',layers.slice(1).map((text,i)=>opt(i+1,text,-1)).join(''));
  async function save() {
    if(busy||!draft||(!dirty()&&!creating))return;
    if (!draft.definitionId || !draft.name || !draft.artId) {activeTab='details';refresh();return messages('Enter an ID, display name and inventory graphic.',true);}
    const changes={};
    if(draft.weapon && Object.values(draft.weapon).some(v=>!Number.isFinite(v))) {
      activeTab='details';refresh();return messages('Enter valid numbers for all weapon properties.',true);
    }
    for(const k of editable.filter(visibleField)) {
      if(typeof draft[k]==='number'&&!Number.isFinite(draft[k]))return messages('Enter a number or a hex ID for '+k+'.',true);
      if(draft[k]!==undefined || selected?.data[k]!==undefined) changes[k]=draft[k]??null;
    }
    if(changes.itemStudio && Object.keys(changes.itemStudio).length===0) changes.itemStudio=null;
    const body={sourceId:creating?null:selected.data.definitionId,version:selected?.version,copy:copying,changes};
    return persist('definition',body);
  }
  async function persist(operation,body) {
    if(busy)return;
    busy=true;updateHeader();
    try {
      const result=await request('/api/item-studio/'+operation,body);
      const r=record(result.record);
      if(creating||copying) records.unshift(r);
      else records[selected.index]=r;
      records.forEach((v,i)=>{v.index=i;});
      setOrigin('all');$('scope').value='all';$('filter').value='-1';$('search').value=r.data.definitionId;
      const tab=activeTab;
      openItem(r);activeTab=tab;refresh();filter();
      const status=operation==='restore'?'Default restored.':r.origin==='override'?'Override saved.':'Item saved.';
      messages(status+(result.reloaded?' New items now use this definition.':' Load the scripts to apply the definition.'));
    } catch (e) { messages(e.message,true); }
    finally { busy=false;updateHeader(); }
  }
  $('save').onclick=save;
  $('title').onclick=e=>{
    if(e.target.id!=='compare' || busy || selected?.origin!=='override')return;
    const {defaultData,data}=selected;
    // Saving materialises these gameplay defaults even if a script omitted
    // them. Compare equivalent values so they do not obscure intentional edits.
    const base={hue:defaultData.defaultHue??0, script:null, ...(defaultData.equipLayer?{clothing:true}:{}), ...defaultData};
    const fields=[...new Set([...Object.keys(base),...Object.keys(data)])]
      .filter(k=>visibleField(k) && k!=='servuoArt' && k!=='studioDefinition' && JSON.stringify(base[k])!==JSON.stringify(data[k]));
    const labels={ ar:'Armour rating', strReq:'Strength required', artId:'Inventory graphic', equipLayer:'Equipment slot',
      hue:'Colour · hue', itemStudio:'Bonuses and effects', classicAnimationId:'Classic animation',
      originalsAnimationItemId:'Originals world pattern', originalsPaperdollItemId:'Originals paperdoll pattern' };
    const show=value=>value==null?'—':esc(typeof value==='string'?value:JSON.stringify(value,null,2));
    $('compareInfo').textContent='Saved changes to '+data.definitionId+'.'+(dirty()?' Unsaved edits are excluded.':'');
    $('comparison').querySelector('.differences').innerHTML=fields.map(k=>
      '<div><b>'+esc(labels[k]??k.replace(/([A-Z])/g,' $1').replace(/^./,s=>s.toUpperCase()))+'</b>'+
      '<pre>'+show(base[k])+'</pre><pre>'+show(data[k])+'</pre></div>').join('') || note('The visible fields match the default.');
    $('comparison').showModal();
  };
  $('restore').onclick=async()=>{
    $('comparison').close();
    const {data,version}=selected;
    const warning='Remove the saved override for '+data.definitionId+(dirty()?' and discard your unsaved edits':'')+'? New items will use the supplied definition.';
    if(await choose('Restore default?',warning,'Restore default')) await persist('restore',{sourceId:data.definitionId,version});
  };
  $('summary').onclick=async e=>{
    if (e.target.id!=='copyGive') return;
    const text=$('give').textContent;
    try { await navigator.clipboard.writeText(text); messages('Command copied. Paste it in game as GM or Admin.'); }
    catch { messages('Select and copy the command next to this button.'); }
  };
  window.addEventListener('beforeunload',e=>{ if(dirty()){e.preventDefault();e.returnValue='';} });
  document.addEventListener('keydown',e=>{
    if((e.metaKey||e.ctrlKey)&&e.key.toLowerCase()==='s'){
      e.preventDefault();if(!document.querySelector('dialog[open]'))save();
    }
  });
  document.addEventListener('error',e=>{
    if(e.target.tagName==='IMG') {e.target.hidden=true;e.target.parentElement.textContent='◇';}
  },true);
  for(const btn of document.querySelectorAll('[data-close]')) btn.onclick=()=>btn.closest('dialog').close();
  function openPicker(key,kind) {
    clearTimeout(pickerDelay);
    picker={key,kind};
    $('showAll').hidden=kind!=='gump'||key==='gumpId';
    $('allArt').checked=!library.equipment.length;
    $('pickTitle').textContent=({item:'Inventory graphic',gump:'Gump artwork',body:'Classic animation',wardrobe:'Originals · '+layers[draft.equipLayer],hue:'Colour palette'})[kind];
    $('find').value=''; page=0;$('picker').showModal();$('find').focus();showAssets();
  }
  $('allArt').onchange=()=>{page=0;showAssets();};
  function matchingArt(kind,key,q) {
    if (/^0x[0-9a-f]{1,4}$/.test(q)) q=hex(Number(q));
    const catalogue=kind==='wardrobe'?library.wardrobe:library.equipment;
    const seen=new Set(), out=[];
    for (const t of catalogue) {
      if (t.layer!==draft.equipLayer) continue;
      const id=kind==='wardrobe'?t.artId:kind==='body'?t.animation:key==='paperdollFemaleGumpId'?t.femaleGumpId:t.maleGumpId;
      if (!id || seen.has(id) || ![t.name,t.part,hex(id),id,hex(t.artId),t.artId].join(' ').toLowerCase().includes(q)) continue;
      seen.add(id);
      out.push({id,name:t.name||t.part||hex(id),artId:t.artId});
    }
    return out;
  }
  function assetUrl(kind,key,a) {
    if(kind==='gump') return '/api/studio/gump-art/'+a.id;
    if(kind==='item') return '/api/studio/art/'+a.id;
    const options={mode:kind==='body'?'classic':'originals',view:key==='originalsPaperdollItemId'?'paperdoll':'map',
      body:$('body').value,layer:draft.equipLayer,artId:a.artId,group:4,direction:0,frame:0};
    if(kind==='body') options.classicAnimationId=a.id;
    return '/api/item-studio/preview?'+new URLSearchParams(options);
  }
  async function showAssets() {
    const token=++pickVersion, {kind,key}=picker, q=$('find').value.trim().toLowerCase();
    const fitted=kind==='wardrobe'||kind==='body'||(kind==='gump' && !$('showAll').hidden && !$('allArt').checked);
    const limit=fitted?18:42, offset=page*limit;
    $('assets').classList.toggle('fitted',fitted);
    $('assets').textContent='Loading…';
    try {
      let total,entries;
      if(fitted){
        const all=matchingArt(kind,key,q);
        total=all.length;
        entries=all.slice(offset,offset+limit);
      } else {
        const result=await request('/api/studio/asset-catalog?'+new URLSearchParams({kind,q,limit,offset}));
        total=result.total;entries=result.entries;
      }
      if(token!==pickVersion) return;
      $('assets').innerHTML=entries.map(a=>{
        const icon=kind==='hue'?'<div class="asset-icon" style="background:'+esc(a.color)+'"></div>':
          '<div class="asset-icon"><img loading="lazy" src="'+assetUrl(kind,key,a)+'" alt=""></div>';
        return '<button class="asset" data-id="'+a.id+'" title="'+esc(a.name)+'">'+icon+'<b>'+esc(a.name)+'</b><small>'+a.id+' · '+hex(a.id)+'</small></button>';
      }).join('') || note(kind==='body' && !q?'No installed Classic animation for this slot. Its paperdoll art is selected separately.':'No matching assets.');
      $('assets').scrollTop=0; $('prev').disabled=!page;$('next').disabled=offset+limit>=total;
      $('page').textContent=(total?offset+1:0)+'–'+Math.min(offset+limit,total)+' of '+total;
    } catch(e) { if(token===pickVersion) $('assets').textContent=e.message; }
  }
  $('find').oninput=()=>{clearTimeout(pickerDelay);page=0;pickerDelay=setTimeout(showAssets,160);};
  $('prev').onclick=()=>{page--;showAssets();};
  $('next').onclick=()=>{page++;showAssets();};
  $('assets').onclick=e=>{
    const btn=e.target.closest('[data-id]'); if(!btn)return;
    assign(picker.key,Number(btn.dataset.id));$('picker').close();refresh(true);
  };
  function schedulePreview(immediate=false) {
    if(!draft)return;
    ++previewToken;
    pending?.abort();
    clearTimeout(previewClock);
    // Never leave the previous item's canvas or variant controls on screen
    // while showing a different definition. Debounce edits within a draft.
    if(immediate===true) void preview();
    else previewClock=setTimeout(preview,140);
  }
  $('variant').onchange=schedulePreview;
  async function showBlueprint(id,token) {
    $('display').innerHTML='<div class="scene single"><h3>Multi blueprint · '+hex(id)+'</h3>'+
      '<figure><div id="hull">Loading…</div><figcaption><a href="/assets-workbench?kind=multi&amp;id='+Number(id)+
      '" target="_blank" rel="noopener">Open in Assets ↗</a></figcaption></figure></div>';
    const host=$('hull'),current=()=>token===previewToken && host.isConnected;
    try {
      const [{renderBlueprint},entry,overrides]=await Promise.all([
        import('/admin-assets/multi-preview.js'), request('/api/assets/editor/entry/multi/'+Number(id)),
        request('/api/assets/editor/overrides'),
      ]);
      await renderBlueprint({host,entry,current,request,source:entry.value.components??entry.value,
        overrides:overrides.value?.static,compact:true});
    } catch (error) {
      if(current()) host.textContent='Blueprint '+hex(id)+' is unavailable in this installation. '+error.message;
    }
  }
  async function preview() {
    const token=++previewToken;
    pending=new AbortController();
    const backpack=draft.equipLayer===21;
    const wearable=wearableSlot();
    // The fitted character panel docks the pack in a separate inventory slot.
    // Classic also has a native pack plate. Neither mode has a pack walk cycle.
    const views=m=>wearable?['paperdoll','map','inventory']:
      backpack && m==='classic'?['paperdoll','inventory']:['inventory'];
    const modes=mode==='both'?['originals','classic']:[mode];
    $('controls').hidden=!wearable;
    $('body').disabled=!wearable;
    $('previewNote').textContent=wearable?'Drag the timeline to inspect a pose.':
      backpack?'Backpacks use the inventory slot. Classic also shows the paperdoll plate.':
        'The inventory graphic is also used on the ground.';
    for(const strip of strips)strip.img.close();
    strips=[];
    const art=sourceArt();
    const variants=Object.entries(art?.variants??{});
    const choice=previewChoice(art,variants);
    $('variant').innerHTML=variants.map(([name,id])=>opt(name,name+' · '+hex(id),choice)).join('');
    $('variantRow').hidden=variants.length<2;
    const label=$('variant').value;
    const chosen=art?.variants?.[label];
    const standalone=chosen!=null && copyableArt(art);
    $('copy').textContent=standalone?(art.kind==='components'?'Copy component':'Duplicate variant'):'Duplicate';
    const sprite=art?.kind==='marker'?null:chosen??draft.artId;
    const hull=art?.kind==='multi';
    $('modes').hidden=!library.originals || hull || !sprite;
    $('body').hidden=!wearable;
    if(art) $('previewNote').textContent=variants.length>1
      ? standalone?'Preview only. Duplicate to create a standalone item with the selected graphic.':'Preview only. Changing the selection leaves the definition unchanged.'
      : art.note;
    if(wearable && draft.costumeBody) $('previewNote').textContent='World form '+hex(draft.costumeBody)+
      (draft.base==='BaseCostume'?' · ends when removed or hit.':' · lasts until the item is removed.');
    if(art?.nonVisualParts?.length) $('previewNote').textContent+=' Hidden Classic tiles '+art.nonVisualParts.map(hex).join(', ')+'.';
    if(hull && Number.isInteger(chosen??draft.multiId)) return showBlueprint(chosen??draft.multiId,token);
    if(!sprite) {
      $('display').innerHTML='<div class="scene single"><h3>'+esc(artLabel(draft))+'</h3><figure><small>'+
        esc(art?.note??'Choose a graphic to see the preview.')+'</small></figure></div>';
      $('previewNote').textContent='';
      return;
    }
    const caption={paperdoll:'Paperdoll',map:'World',inventory:art?.kind==='components'?'Component':art?.kind==='parameter'?'Example':'Inventory'};
    $('display').innerHTML=modes.map(m=>'<div class="scene '+(views(m).length>1?'':'single')+'"><h3>'+
      (m==='classic'?'Classic':'Originals')+'</h3>'+views(m).map(v=>'<figure class="'+(v==='inventory'&&views(m).length>1?'thumb':'')+'" title="'+caption[v]+'"><div id="'+m+v+'"><small>Loading…</small></div><figcaption>'+
        caption[v]+'</figcaption></figure>').join('')+'</div>').join('');
    for(const m of modes)for(const view of views(m)) {
      const holder=$(m+view);
      const q=new URLSearchParams({mode:m,view,body:$('body').value,group:$('motion').value,direction:$('direction').value});
      if(wearable || view==='paperdoll') q.set('layer',draft.equipLayer);
      for(const field of displayFields.filter(visibleField)) if(draft[field]!=null) q.set(field,draft[field]);
      if(chosen!=null) {
        q.set('artId',chosen);
        if(art.hues?.[label]!=null && draft.hue===selected.data.hue) q.set('hue',art.hues[label]);
        // Alternate wand designs have their own natural paperdoll bindings.
        if(chosen!==draft.artId) for(const key of displayFields.slice(2)) q.delete(key);
      }
      if(view==='map' && draft.costumeBody!=null) {
        q.set('costumeBody',draft.costumeBody);
        q.set('costumeHue',draft.costumeHue);
      }
      drawPreview(holder,q,token);
    }
  }
  async function drawPreview(holder,q,token) {
    try {
      const res=await fetch('/api/item-studio/preview?'+q,{signal:pending.signal});
      if (res.status===204) {
        if (token!==previewToken) return;
        const reason=res.headers.get('x-world-omission');
        const message=document.createElement('small');
        message.textContent=({
          'no-bank':'No separate world animation in the installed Classic files. The paperdoll still shows this item.',
          suppressed:'Classic hides this layer on the selected body.',
          facing:'Classic has no separate layer from this angle. Try another direction.',
          'costume-base':'This is a costume template. Choose a specific costume to preview its form.',
          gargoyle:'This Classic animation needs a gargoyle.',
        })[reason] ?? 'No separate world layer.';
        holder.replaceChildren(message);
        if (reason==='gargoyle') {
          const change=document.createElement('button');
          change.type='button';
          change.textContent='Show on gargoyle';
          change.onclick=()=>{
            $('body').value=String(666+(Number($('body').value)===401 || Number($('body').value)===606 ? 1 : 0));
            schedulePreview();
          };
          holder.append(change);
        }
        return;
      }
      if (res.status===404 && q.has('costumeBody')) {
        if (token===previewToken) holder.innerHTML='<small>This creature has no matching pose in this pack. Try Idle or another direction.</small>';
        return;
      }
      if (res.status===404 && q.get('mode')==='classic' && q.get('view')==='map') {
        if (token===previewToken) holder.innerHTML='<small>No Classic world layer for this pose. Try another action or choose an animation in Appearance.</small>';
        return;
      }
      if (!res.ok) throw new Error('No matching art');
      const img=await window.createImageBitmap(await res.blob());
      if(token!==previewToken){img.close();return;}
      const frames=Number(res.headers.get('x-frames'))||1;
      const canvas=document.createElement('canvas');
      canvas.width=img.width/frames;canvas.height=img.height;
      holder.replaceChildren(canvas);
      const strip={ctx:canvas.getContext('2d'),img,frames,w:canvas.width,h:canvas.height};
      strips.push(strip);paint(strip);
    } catch (e) {
      if(token===previewToken && e.name!=='AbortError') holder.innerHTML='<small>Art unavailable</small>';
    }
  }
  function paint(strip) {
    const {ctx,img,frames,w,h}=strip;
    const frame=Math.floor(phase*frames);
    if(frame===strip.last)return;
    strip.last=frame;
    ctx.clearRect(0,0,w,h);
    ctx.drawImage(img,frame*w,0,w,h,0,0,w,h);
  }
  function animate(now) {
    if(!playback) return;
    if(now-lastDraw>=70 && strips.some(s=>s.frames>1)) {
      phase=(phase+Math.min(now-lastDraw,120)/1200)%1;
      lastDraw=now;
      $('phase').value=Math.floor(phase*100);
      strips.forEach(paint);
    }
    frameRequest=requestAnimationFrame(animate);
  }
  function play(value) {
    playback=value;cancelAnimationFrame(frameRequest);
    $('play').textContent=value?'Ⅱ':'▶';
    $('play').setAttribute('aria-label',value?'Pause':'Play');
    if(value)frameRequest=requestAnimationFrame(animate);
  }
  $('play').onclick=()=>play(!playback);
  $('phase').oninput=e=>{play(false);phase=Number(e.target.value)/100;strips.forEach(paint);};
  $('modes').onclick=e=>{
    if(!e.target.dataset.mode)return;
    mode=e.target.dataset.mode;
    for(const btn of $('modes').children)btn.setAttribute('aria-pressed',mode===btn.dataset.mode);
    schedulePreview();
  };
  for (const id of ['motion','body','direction']) $(id).onchange=schedulePreview;
  play(!window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  $('tabs').inert=true;
  load();
})();
