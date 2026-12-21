(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const esc = text => String(text ?? '').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
  const hex = id => '0x'+Number(id || 0).toString(16).padStart(4,'0');
  const label = value => String(value ?? '').replaceAll(/([a-z])([A-Z])/g,'$1 $2').replaceAll(/[-_]/g,' ').replace(/^./,s=>s.toUpperCase());
  const humanoid = id => [400,401,605,606,666,667].includes(id);
  const people = {400:'Human · Male',401:'Human · Female',605:'Elf · Male',606:'Elf · Female',666:'Gargoyle · Male',667:'Gargoyle · Female'};
  const notoriety = ['','Innocent','Ally','Neutral','Criminal','Enemy','Murderer','Invulnerable'];
  const slots = ['','Main hand','Off hand','Feet','Pants','Shirt','Head','Gloves / kilt','Ring','Talisman','Neck',
    'Hair / horns','Waist','Chest','Bracelet','Face','Beard / jaw','Tunic','Earrings','Arms','Cloak / wings','','Robe / dress','Skirt','Leg armour'];
  const kinds = {npcs:'NPC',monsters:'mob'};
  const baseUrl = '/api/npc-studio/';
  const main = document.querySelector('main');
  const graphics=$('modes').innerHTML;
  let library, templates, selected, draft, initial, copying, busy=false;
  let kind='npcs', tab='profile', scope='all', mode='classic', shown=60;
  let toastTimer, previewTimer, assetTimer, picker, assetPage, queryToken=0;
  let catalogue=[], previewURL, variantIndex=0, motionPreference;
  const npc=()=>kind==='npcs';
  const exploring=()=>kind==='animations';
  const motion=window.createNpcMotion({request,baseUrl,onMode:value=>{
    motionPreference=value;
    if(library.originals) mode=value;
  }});
  const origin=()=>copying || !selected ? 'custom' : selected.origin;
  const dirty=()=>!!draft && (copying || JSON.stringify(draft)!==initial);
  const different=(a,b)=>JSON.stringify(a)!==JSON.stringify(b);
  const read=path=>path.split('.').reduce((value,k)=>value?.[k],draft);
  function set(path,value) {
    const keys=path.split('.'), key=keys.pop();
    let target=draft;
    for(const segment of keys) {
      if(!Object.hasOwn(target,segment) || target[segment]==null) target[segment]=/^\d+$/.test(key)?[]:{};
      target=target[segment];
    }
    if(value===undefined) {
      delete target[key];
      if(path.startsWith('resists.') && !Object.keys(target).length) delete draft.resists;
    } else target[key]=value;
  }
  function toast(text,error=false) {
    clearTimeout(toastTimer);
    $('toast').textContent=text;
    $('toast').className=error?'error':'';
    $('toast').hidden=false;
    toastTimer=setTimeout(()=>{ $('toast').hidden=true; },error?7500:3500);
  }
  function dialog(id) {
    const modal=$(id);
    modal.returnValue='cancel';
    return new Promise(resolve=>{
      modal.onclose=()=>resolve(modal.returnValue==='yes');
      modal.showModal();
    });
  }
  function confirm(title,text,action) {
    $('decisionTitle').textContent=title;
    $('decisionText').textContent=text;
    $('confirm').textContent=action;
    return dialog('decision');
  }
  const abandon=()=>!busy && (!dirty() || confirm('Discard changes?','Your unsaved edits will be lost.','Discard'));
  const json=body=>({headers:{'content-type':'application/json'},body:JSON.stringify(body)});
  async function request(url,body,retry=true) {
    const response=await fetch(url,body?{method:'PUT',...json(body)}:{});
    if(response.status===428 && retry && body) {
      $('auth').querySelector('form').reset();
      $('auth').querySelector('p[role]').textContent='';
      if(await dialog('auth')) return request(url,body,false);
      throw new Error('Access not confirmed. Changes were not saved.');
    }
    const result=await response.json();
    if(!response.ok || result.error) throw new Error(result.error||'Unable to complete request.');
    return result;
  }
  $('auth').querySelector('form').onsubmit=async e=>{
    e.preventDefault();
    const form=e.target, input=form.querySelector('input'), button=form.querySelector('button.primary');
    button.disabled=true;
    try {
      const r=await fetch('/api/auth/reauth',{method:'POST',...json({password:input.value})});
      if(!r.ok) throw new Error('Password not accepted.');
      if($('auth').open) $('auth').close('yes');
    } catch (error) { form.querySelector('p').textContent=error.message; }
    finally { input.value=''; button.disabled=false; }
  };
  document.querySelectorAll('[data-close]').forEach(b=>b.onclick=()=>b.closest('dialog').close());
  function pressed(container,key,value) {
    for(const b of container.querySelectorAll('button')) b.setAttribute('aria-pressed',String(b.dataset[key]===value));
  }
  const icon=(id,body=true)=>'<span class="icon">'+(id?'<img loading="lazy" src="/api/studio/'+
    (body?'body-art':'art')+'/'+Number(id)+'" alt="">':'◇')+'</span>';
  document.addEventListener('error',e=>{
    if(e.target.matches?.('.icon img,.asset-icon img')) e.target.parentNode.textContent='◇';
  },true);
  const note=text=>'<p class="note">'+text+'</p>';
  const badge=source=>'<span class="origin" data-origin="'+esc(source)+'">'+esc(label(source))+'</span>';
  const name=d=>d.name || label(d.definitionId) || 'New '+kinds[kind];
  const includes=(terms,text)=>terms.every(term=>text.toLowerCase().includes(term));
  function filter(reset=true) {
    const query=$('search').value.toLowerCase().trim();
    const terms=query.split(/\s+/).map(term=>/^0x[0-9a-f]{1,4}$/.test(term)?hex(Number(term)).toLowerCase():term);
    if(exploring()) return filterBodies(terms,reset);
    const matches=catalogue.filter(({origin,data:d})=>(scope==='all' || scope===origin)
      && includes(terms,[d.name,d.definitionId,d.title,d.bodyId,hex(d.bodyId),d.vendorKind,d.ai,d.behavior,d.role,d.servuoClass].join(' ')));
    if(reset) { shown=60; $('results').scrollTop=0; }
    const index=query ? matches.findIndex(r=>r.data.definitionId.toLowerCase()===query) : matches.indexOf(selected);
    if(query?index>0:index>=shown && !copying) matches.unshift(...matches.splice(index,1));
    $('count').textContent=matches.length.toLocaleString('en-US')+' '+kinds[kind]+(matches.length===1?'':'s');
    $('results').innerHTML=matches.slice(0,shown).map(r=>'<button class="item" data-index="'+catalogue.indexOf(r)+'" aria-current="'+
      (r===selected && !copying)+'" title="'+esc(r.data.definitionId)+'">'+icon(r.data.bodyId)+'<span><b>'+esc(name(r.data))+
      '</b><small>'+badge(r.origin)+' · '+esc(r.data.definitionId)+'</small></span></button>').join('')+
      (!matches.length?note('No matching definitions. Try another name, role or source.'):matches.length>shown?'<button id="more">Show more</button>':'');
  }
  function resetSearch() {
    scope='all'; $('search').value='';
    shown=60; $('results').scrollTop=0;
    pressed(document.querySelector('.origin-filters'),'origin',scope);
  }
  function showExplorer(value) {
    main.classList.toggle('animations',value);
    for (const section of document.querySelectorAll('header .actions,#new,.origin-filters,#tabs,#spawn,#facts,#summary')) section.hidden=value;
    $('search').placeholder=value?'Name, type or body ID…':'Name, ID, role or body…';
    $('search').ariaLabel=value?'Search animations':'Search definitions';
    for(const section of document.querySelectorAll('.editor,.stage')) section.inert=false;
    clearTimeout(previewTimer);
    previewURL=undefined;
    motion.reset();
  }
  function filterBodies(terms,reset) {
    if(reset) { shown=60; $('results').scrollTop=0; }
    const matches=catalogue.filter(row=>includes(terms,row.search));
    const exact=matches.findIndex(row=>row.body===Number(terms[0]));
    if(exact>0) matches.unshift(...matches.splice(exact,1));
    const current=matches.indexOf(selected);
    if(current>=shown && exact<0) matches.unshift(...matches.splice(current,1));
    $('count').textContent=matches.length.toLocaleString('en-US')+(matches.length===1?' body':' bodies');
    $('results').innerHTML=matches.slice(0,shown).map(row=>
      '<button class="item" data-body="'+row.body+'" aria-current="'+(row===selected)+'">'+
      '<span class="icon body-id">'+row.body+'</span><span><b>'+esc(row.title)+'</b><small>'+hex(row.body)+' · '+
      esc([row.classic?'Classic':'',row.originals?'Originals':'',row.custom?'Custom':''].filter(Boolean).join(' / '))+
      '</small></span></button>').join('')+
      (!matches.length?note('No matching bodies. Enter a body number and press Enter to inspect an alias.'):matches.length>shown?'<button id="more">Show more</button>':'');
  }
  function openBody(body,params=new URLSearchParams()) {
    const chosen=catalogue.find(row=>row.body===body);
    selected=chosen;
    const title=chosen?.title??'Body '+body;
    const matches=library.records.filter(row=>row.data.bodyId===body);
    $('title').innerHTML='<div><div class="eyebrow">Animation · '+hex(body)+'</div><div class="name">'+esc(title)+'</div></div>';
    $('caption').innerHTML='<div class="name">'+esc(title)+'</div><small>'+body+' · '+hex(body)+'</small>';
    const requestedHue=Number(params.get('hue'));
    const hue=Number.isInteger(requestedHue) && requestedHue>=0 && requestedHue<=65535?requestedHue:0;
    $('form').innerHTML=group('Preview',grid(
      '<label>Body ID<input type="number" id="bodyNumber" min="1" max="65535" value="'+body+'"></label>',
      '<label>Hue<input type="number" id="bodyHue" min="0" max="65535" value="'+hue+'"></label>')+
      '<a href="/assets-workbench?kind=animation&amp;id='+body+'">Manage files &amp; 3D model ↗</a>')+
      group('Used by '+matches.length+' definitions',matches.map(row=>
        '<button class="item" data-definition="'+esc(row.data.definitionId)+'" data-type="'+row.kind+'"><span><b>'+
        esc(name(row.data))+'</b><small>'+esc(kinds[row.kind]+' · '+row.data.definitionId)+'</small></span>→</button>').join('')||
        note('No installed definition uses this body directly.'));
    document.querySelector('.editor').scrollTop=0;
    $('bodyNumber').onchange=e=>{ if(e.target.value && e.target.validity.valid) openBody(Number(e.target.value)); };
    $('bodyHue').oninput=e=>{ if(e.target.validity.valid) display(Number(e.target.value)); };
    function display(hue) {
      motion.show({body,hue,exploring:true,hasPack:library.originals,preferred:params.get('mode')|| (chosen?.custom?'custom':motionPreference),
        action:params.has('action')?Number(params.get('action')):undefined,direction:Number(params.get('direction'))});
    }
    history.replaceState(null,'','?body='+body);
    display(hue);
    filter(false);
    const active=$('results').querySelector('[aria-current=true]');
    if(active) {
      const bounds=active.getBoundingClientRect(), container=$('results').getBoundingClientRect();
      if(bounds.top<container.top || bounds.bottom>container.bottom) $('results').scrollTop+=bounds.top-container.top;
    }
  }
  async function explore(body,params) {
    const loading=busy;
    if(!loading && !await abandon()) return;
    busy=main.inert=document.querySelector('header').inert=true;
    try {
      const {bodies}=await request(baseUrl+'animations');
      kind='animations';
      showExplorer(true);
      draft=selected=null;
      copying=false;
      $('status').textContent='Read-only preview';
      $('status').dataset.dirty='false';
      pressed($('kinds'),'kind',kind);
      resetSearch();
      const names=new Map();
      for (const {data} of library.records) {
        if(!names.has(data.bodyId)) names.set(data.bodyId,[]);
        names.get(data.bodyId).push(name(data),data.definitionId);
      }
      catalogue=bodies.map(row=>{
        const ids=names.get(row.body)??[];
        const title=row.name||people[row.body]||ids[0]||label(row.type?.toLowerCase()||'Body')+' '+row.body;
        return {...row,title,search:[title,row.type,row.body,hex(row.body),...ids].join(' ')};
      });
      openBody(body??catalogue.find(row=>row.body===59)?.body??catalogue[0]?.body??59,params);
    } catch (error) { toast(error.message,true); }
    finally { if(!loading) busy=main.inert=document.querySelector('header').inert=false; }
  }
  function chooseKind(value,id,ambiguous=false) {
    showExplorer(false);
    kind=value;
    catalogue=library.records.filter(r=>r.kind===kind);
    // Keep the installed configuration at the top even on a running shard
    // with hundreds of supplemental script and library definitions.
    const rank = r=>({server:0,runtime:1,library:2})[r.defaultSource??r.source];
    catalogue.sort((a,b)=>rank(a)-rank(b));
    pressed($('kinds'),'kind',kind);
    $('new').textContent='＋ New '+kinds[kind];
    resetSearch();
    const current=id==null
      ? catalogue.find(r=>r.data.definitionId===(npc()?'banker':'dragon')) ?? catalogue[0]
      : catalogue.find(r=>String(r.data.definitionId).toLowerCase()===id.toLowerCase());
    if (id!=null && (!current || ambiguous)) {
      // Old spawns may point at a removed definition. Leave the catalogue
      // usable without suggesting edits to the default banker or dragon.
      selected=draft=null;
      clearTimeout(previewTimer);
      previewURL=undefined;
      for (const key of ['form','summary','illustration','caption','facts','command']) $(key).replaceChildren();
      for (const key of ['save','discard','copy']) $(key).disabled=true;
      for (const section of document.querySelectorAll('.editor,.stage')) section.inert=true;
      $('status').textContent=ambiguous?'Choose a definition':'Definition unavailable';
      $('title').textContent=ambiguous
        ? 'Multiple definitions use ID “'+id+'”. Select the matching NPC or mob in the catalogue.'
        : 'No '+kinds[kind]+' with ID “'+id+'” is installed. Select a definition in the catalogue.';
      if (ambiguous) $('search').value=id;
      filter();
      return;
    }
    const index=catalogue.indexOf(current);
    if(index>0) catalogue.unshift(...catalogue.splice(index,1));
    open(current);
  }
  async function load() {
    if(!await abandon()) return;
    main.inert=document.querySelector('header').inert=true;
    busy=true;
    $('status').textContent='Loading catalogue…';
    try {
      library=await request(baseUrl+'catalog');
      templates=new Map(library.items.map(item=>[item.definitionId,item]));
      mode=library.originals?'originals':'classic';
      motionPreference=undefined;
      previewURL=undefined;
      $('modes').innerHTML=library.originals?graphics:'';
      const params=new URLSearchParams(location.search);
      const id=params.get('id');
      const target=params.get('kind');
      if(target==='animations' || (params.has('body') && id==null)) {
        const body=Number(params.get('body'));
        if(params.has('body') && !(Number.isInteger(body) && body>0 && body<=65535)) {
          toast('Choose a body ID from 1 to 65535.',true);
        }
        return await explore(Number.isInteger(body) && body>0 && body<=65535?body:null,params);
      }
      // A serial alone does not distinguish an NPC from a monster.
      // Follow an unambiguous cross-catalogue link from the live inspector.
      const matches=id!=null && !target ? library.records.filter(r=>String(r.data.definitionId).toLowerCase()===id.toLowerCase()) : [];
      chooseKind(target==='monsters' || (matches.length===1 && matches[0].kind==='monsters')?'monsters':'npcs',id,matches.length>1);
    } catch(e) { toast(e.message,true); $('status').textContent='Catalogue unavailable'; }
    finally {
      busy=false; main.inert=document.querySelector('header').inert=false;
      for(const section of document.querySelectorAll('#kinds,#new')) section.inert=!library;
      for(const section of document.querySelectorAll('.editor,.stage')) section.inert=!draft && !exploring();
    }
  }
  function blank() {
    return npc()?{definitionId:'',name:'',title:'',bodyId:400,hue:33770,ai:'wander',behavior:'wander',
      outfit:'peasant',notoriety:1,stats:{hp:60,hpMax:80,str:[40,70],dex:[40,70],int:[40,70]}}:
      {definitionId:'',name:'',bodyId:59,hue:0,ai:'melee',notoriety:5,hp:100,str:80,dex:60,int:30,
        dmgMin:5,dmgMax:10,aggroRange:10,attackInterval:2000};
  }
  function open(record,copy=false,source=record?.data) {
    for (const section of document.querySelectorAll('.editor,.stage')) section.inert=false;
    variantIndex=0;
    selected=record;
    copying=copy;
    draft=record?structuredClone(source):blank();
    if(copy) {
      if(npc() && !variants() && draft.bodyId<666 && record.automaticOutfit && record.origin!=='custom' && !Array.isArray(draft.outfit) &&
          draft.outfit===(record.defaultData??record.data).outfit && draft.outfit!=='none') {
        draft.outfit=structuredClone(record.automaticOutfit);
      }
      draft.definitionId+='-copy';
      if(draft.name) draft.name+=' copy';
    }
    initial=JSON.stringify(draft);
    tab='profile';
    const params=new URLSearchParams({kind});
    if(record && !copy) params.set('id',draft.definitionId);
    history.replaceState(null,'','?'+params);
    $('copy').disabled=!record || copy;
    filter(false);
    render();
    document.querySelector('.editor').scrollTop=0;
    if(!record || copy) $('form').querySelector('input').select();
  }
  const option=(value,text,current)=>'<option value="'+esc(value)+'"'+(String(value)===String(current)?' selected':'')+'>'+esc(text)+'</option>';
  const grid=(...children)=>'<div class="grid">'+children.join('')+'</div>';
  const triple=(...children)=>'<div class="grid triple">'+children.join('')+'</div>';
  const group=(title,body)=>'<div class="block"><h3>'+title+'</h3>'+body+'</div>';
  const action=(key,text)=>'<button data-action="'+key+'">'+text+'</button>';
  const input=(key,title,attrs='',value=read(key))=>'<label>'+title+'<input data-field="'+key+'" value="'+esc(value)+'" '+attrs+'></label>';
  const number=(key,title,attrs='',value=read(key))=>input(key,title,'type="number" step="1" '+attrs,value);
  const select=(key,title,entries,selected=read(key)??'',attrs='')=>'<label>'+title+'<select data-field="'+key+'" '+attrs+'>'+
    entries.map(([k,v])=>option(k,v,selected)).join('')+'</select></label>';
  const pick=(key,title,type)=>'<div class="field"><label for="field-'+key+'">'+title+'</label><div class="inline">'+
    '<input type="number" min="0" max="65535" id="field-'+key+'" data-field="'+key+'" value="'+esc(read(key))+'">'+
    '<button data-pick="'+type+'" data-key="'+key+'" aria-label="Browse '+title+'">Browse</button></div></div>';
  const unique=values=>[...new Set(values.filter(Boolean))].sort();
  const choices=(key,values=[])=>[['','Automatic'],...unique([read(key),...values,...catalogue.map(r=>r.data[key])]).map(v=>[v,label(v)])];
  function profile() {
    const body=humanoid(draft.bodyId);
    return grid(input('definitionId','Definition ID',selected&&!copying?'readonly':'maxlength="96" placeholder="Unique name"'),
      input('name','Display name','maxlength="160" placeholder="'+(npc()?'Random name':'Creature name')+'"'),
      ...(npc() || draft.title!=null?[input('title','Title','placeholder="e.g. the scribe" maxlength="160"')]:[]),
      select('notoriety','Notoriety',notoriety.map((v,k)=>[k,v]).slice(1),draft.notoriety,'data-number'))+
      group('Appearance',grid(pick('bodyId','Body ID','body'),pick('hue','Hue','hue'))+
        '<div class="row"><label>Character type<select id="people"><option value="" disabled '+(body?'':'selected')+'>Other body</option>'+
        Object.entries(people).map(([id,title])=>option(id,title,draft.bodyId)).join('')+'</select></label>'+
        '<button data-action="outfit" '+(body?'':'hidden')+'>Edit outfit →</button></div>')+
      group('Behaviour',grid(select('ai','AI',choices('ai')),
        ...(npc()?[select('behavior','Behaviour script',choices('behavior')),select('vendorKind','Service / shop',choices('vendorKind'))]:
          [number('aggroRange','Aggro range · tiles'),number('attackInterval','Attack interval · ms')]))+
        (npc()?'<div class="checks">'+['guard','invulnerable','aggressive','boss'].map(f=>'<label class="check">'+
          '<input type="checkbox" data-flag="'+f+'" '+(draft.flags?.includes(f)?'checked':'')+'>'+label(f)+'</label>').join('')+'</div>':''));
  }
  const paired=(key,title,example='')=>'<div class="pair">'+number(key+'.0',title+' · min',example)+number(key+'.1',title+' · max',example)+'</div>';
  function stats() {
    const root=npc() && draft.stats?'stats.':'';
    const ranged=(key,title,attrs='')=>Array.isArray(read(root+key))?paired(root+key,title):number(root+key,title,attrs);
    const health=grid(ranged('hp','Hit points'),ranged('hpMax','Max hit points','placeholder="Same as HP"'));
    const attributes=[['str','Strength'],['dex','Dexterity'],['int','Intelligence']];
    const hasRanges=attributes.some(([k])=>Array.isArray(read(root+k)));
    const fields=attributes.map(([k,t])=>ranged(k,t));
    const attrs=hasRanges?fields.join(''):triple(...fields);
    if(npc()) return group('Vitals',health+attrs)+(hasRanges?note('A value within each range is rolled for every new spawn.'):'');
    const tame=Object.hasOwn(draft,'tamable')?'tamable':'tameable';
    const skill=['minTameSkill','tameSkill','tameMinSkill'].find(k=>draft[k]!=null)??'tameMinSkill';
    return group('Vitals',health+attrs+grid(number('mana','Mana'),number('manaMax','Max mana')))+
      group('Combat',triple(number('dmgMin','Min damage'),number('dmgMax','Max damage'),number('ar','Armour rating'))+
      grid(number('fame','Fame'),number('karma','Karma')))+
      group('Resistances · %',triple(...[['phys','Physical'],['fire','Fire'],['cold','Cold'],['pois','Poison'],['engy','Energy']].map(([k,t])=>number('resists.'+k,t))))+
      group('Taming','<label class="check"><input type="checkbox" data-field="'+tame+'" '+(draft[tame]?'checked':'')+'>Tameable</label>'+
        (draft[tame]?grid(input(skill,'Minimum skill','type="number" step="0.1"'+(skill==='minTameSkill'?' data-tenths':''),skill==='minTameSkill'?draft[skill]/10:draft[skill]),
          number('controlSlots','Control slots','min="0" max="5" placeholder="1"')):''));
  }
  function skills() {
    const configured=draft.skills??{}, available=library.skills.filter(row=>!Object.hasOwn(configured,row.id));
    return group('Skills',note('Use in-game values. A skill of 75.5 is stored as 755.')+
      '<div class="inline"><select id="skill" aria-label="Skill">'+available.map(({id,name})=>option(id,name)).join('')+'</select>'+
      (available.length?action('skill','＋ Add skill'):'')+'</div>')+
      Object.entries(configured).map(([key,value])=>'<div class="row">'+
        input('skills.'+Number(key),esc(library.skills.find(row=>String(row.id)===key)?.name??'Skill '+key),'type="number" min="0" step="0.1" data-tenths',value/10)+
        '<button data-skill="'+Number(key)+'">Remove</button></div>').join('');
  }
  const variants=()=>draft.outfit?.variants;
  const variant=()=>variants()?.[variantIndex];
  const kitPath=()=>variant()?'outfit.variants.'+variantIndex+'.items':'outfit';
  const maxVariants=16;
  const nextVariantName=()=>{
    const names=new Set(variants()?.map(v=>v.name.trim().toLowerCase()));
    let n=1;
    while(names.has('outfit '+n)) n++;
    return 'Outfit '+n;
  };
  function editKit() {
    // Presets can have a legacy slot recorded alongside a template. The
    // template's current equipment slot always wins when spawning the NPC.
    return kit().map(piece=>piece.template?
      {template:piece.template,...(!templates.get(piece.template)?.equipLayer && piece.layer ? {layer:piece.layer}:{}),
        ...(piece.hue!=null?{hue:piece.hue}:{})}:{...piece});
  }
  function startVariants() {
    draft.outfit={variants:[{name:'Outfit 1',weight:1,items:editKit()}]};
    variantIndex=0;
  }
  function totalWeight() {
    return variants().reduce((sum,v)=>sum+(Number.isInteger(v.weight)&&v.weight>=1&&v.weight<=100?v.weight:NaN),0);
  }
  function odds(v,total=totalWeight()) {
    return total?Number((100*v.weight/total).toFixed(2))+'%':'—';
  }
  function variantOptions() {
    const total=totalWeight();
    return variants().map((v,i)=>option(i,(v.name.trim()||'Unnamed')+' · '+odds(v,total)+' · '+
      v.items.length+(v.items.length===1?' piece':' pieces'),variantIndex)).join('');
  }
  function updateOdds() {
    if (!$('variantSelect')) return;
    $('variantSelect').innerHTML=variantOptions();
    $('chance').textContent=odds(variant());
    $('drawVariant').disabled=!totalWeight() || variants().length<2;
  }
  function variantEditor() {
    const list=variants(),v=variant(),key='outfit.variants.'+variantIndex;
    const full=list.length>=maxVariants?' disabled':'';
    return '<div class="variant-editor">'+
      '<div class="row"><label>Outfit variants · '+list.length+' / '+maxVariants+
      '<select id="variantSelect">'+variantOptions()+'</select></label>'+
      '<button data-action="drawVariant" id="drawVariant" title="Simulate one spawn using the current weights"'+
      (list.length<2 || !totalWeight()?' disabled':'')+'>Test draw</button></div>'+
      '<div class="variant-meta">'+input(key+'.name','Name','id="variantName" required maxlength="48"')+
      number(key+'.weight','Weight','id="variantWeight" required min="1" max="100"')+
      '<div><small>Chance</small><output id="chance" for="variantWeight">'+odds(v)+'</output></div></div>'+
      '<div class="variant-actions"><button data-action="newVariant"'+full+'>＋ New</button>'+
      '<button data-action="duplicateVariant"'+full+'>Duplicate outfit</button>'+
      '<button data-action="deleteVariant">Remove</button></div></div>'+
      note('One complete outfit is drawn per new spawn. Weights of 3 and 1 give chances of 75% and 25%. Existing characters keep their clothes.');
  }
  function validateVariants() {
    if (!variants()) return true;
    if (!humanoid(draft.bodyId)) {
      tab='outfit';render();
      toast('Choose a humanoid body or remove the outfit variants before saving.',true);
      return false;
    }
    const names=new Set();
    for (const [i,v] of variants().entries()) {
      const key=v.name.trim().toLowerCase();
      const error=!key?'Name this outfit.':names.has(key)?'Each outfit needs its own name.':
        !Number.isInteger(v.weight)||v.weight<1||v.weight>100?'Enter a whole weight from 1 to 100.':
        !v.items.length?'Add equipment or remove the empty variant.':'';
      if (error) {
        tab='outfit'; variantIndex=i; render();
        (!key||names.has(key)?$('variantName'):!v.items.length?$('form').querySelector('[data-action="fitting"]'):$('variantWeight')).focus();
        toast(error,true);
        return false;
      }
      names.add(key);
    }
    return true;
  }
  function drawVariant() {
    const total=totalWeight();
    if (!total) return;
    let roll=Math.random()*total;
    variantIndex=variants().findIndex(v=>(roll-=v.weight)<0);
    render();
    toast('Drawn · '+variant().name+' · '+odds(variant()));
  }
  async function changeVariants(action) {
    if (action==='resetOutfit') {
      if (!await confirm('Restore default outfit?', 'Replace only the wardrobe in this draft with the shipped outfit? Other edits will be kept.', 'Restore outfit')) return;
      const base=selected.defaultData??selected.data;
      set('outfit',structuredClone(base.outfit));
      variantIndex=0;
    } else if (action==='variants') startVariants();
    else if (action==='drawVariant') return drawVariant();
    else if (action==='clearVariants') {
      if (!await confirm('Remove variants?','Return this draft to automatic clothing?','Remove')) return;
      delete draft.outfit;
      variantIndex=0;
    } else if (action==='deleteVariant') {
      const last=variants().length===1;
      if (!await confirm('Remove outfit?',last?'The last variant will be removed. The draft will use automatic clothing.':
        'Remove '+variant().name+' from this draft?', 'Remove')) return;
      if (last) delete draft.outfit;
      else variants().splice(variantIndex,1);
      variantIndex=Math.min(variantIndex,(variants()?.length??1)-1);
    } else {
      if (variants().length>=maxVariants) return;
      const items=action==='duplicateVariant'?structuredClone(variant().items):[];
      variants().push({name:nextVariantName(),weight:action==='duplicateVariant'?variant().weight:1,items});
      variantIndex=variants().length-1;
    }
    $('toast').hidden=true;
    render();
    if ($('variantName') && ['newVariant','duplicateVariant','variants'].includes(action)) $('variantName').select();
  }
  // Match spawn-time layers, including the native gargoyle outfit for presets.
  // A profession can replace a generic preset (e.g. a smith's trade apron).
  // Apply it until the outfit or the service itself is explicitly changed.
  function usesTradeOutfit() {
    const base=selected?.defaultData??selected?.data;
    return npc() && !copying && selected?.origin!=='custom' && selected?.automaticOutfit &&
      !variants() && !Array.isArray(draft.outfit) && draft.outfit!=='none' && draft.outfit!=='naked' &&
      draft.vendorKind===base.vendorKind && draft.outfit===base.outfit && draft.outfit!==selected.automaticOutfit;
  }
  function kit() {
    const role=npc() && draft.vendorKind && catalogue.find(r=>r.data.vendorKind===draft.vendorKind);
    const automatic=(role || selected)?.automaticOutfit;
    const preset=usesTradeOutfit()?selected.automaticOutfit:draft.outfit??automatic??'peasant';
    if(!humanoid(draft.bodyId) || !preset || ['none','naked'].includes(preset)) return [];
    if(variant()) return variant().items;
    if(Array.isArray(draft.outfit)) return draft.outfit;
    if(draft.bodyId>=666) {
      const female=Number(draft.bodyId===667);
      return [{itemId:0x406-female,layer:13,hue:904},{itemId:0x40a-female,layer:4,hue:954},{itemId:0x408-female,layer:7,hue:1107}];
    }
    return Array.isArray(preset)?preset:library.outfits[preset]??[];
  }
  function resolve(piece,allBindings=false) {
    const item=templates.get(piece.template);
    const artId=item?.artId??piece.itemId??piece.artId;
    const layer=item?.equipLayer??piece.layer;
    const hue=piece.hue??item?.hue??0;
    const look={artId,layer,hue};
    for(const key of ['paperdollGumpId','paperdollMaleGumpId','paperdollFemaleGumpId','originalsPaperdollItemId']) {
      if(!allBindings && key==='originalsPaperdollItemId' && mode!=='originals') continue;
      if(item?.[key]) look[key]=item[key];
    }
    if (allBindings) {
      for (const key of ['classicAnimationId','originalsAnimationItemId']) if (item?.[key]) look[key]=item[key];
    }
    return look;
  }
  const remove=(key,i)=>'<button data-remove="'+key+'" data-index="'+i+'" aria-label="Remove '+key+' row '+(i+1)+'">×</button>';
  function outfit() {
    if(!humanoid(draft.bodyId)) return group('Equipment',note('Clothing is available for human, elf and gargoyle bodies. Choose a character type in Profile.')+
      action('profile','Back to profile')+(variants()?action('clearVariants','Remove outfit variants'):''));
    const custom=Array.isArray(draft.outfit)||!!variant(), gargoyle=draft.bodyId>=666;
    const options=[['','Automatic'],['none','No outfit'],...(gargoyle?[['peasant','Gargish clothing']]:
      Object.keys(library.outfits).map(k=>[k,label(k)])),['custom','Custom outfit'],['variants','Random variants']];
    const selectedPreset=variant()?'variants':custom?'custom':usesTradeOutfit()?'':gargoyle && draft.outfit && draft.outfit!=='none'?'peasant':draft.outfit;
    const parts=kit(), path=kitPath();
    const reset=origin()!=='custom' && selected && different(draft.outfit,(selected.defaultData??selected.data).outfit);
    return group('Wardrobe',select('outfit','Outfit',options,selectedPreset)+
      (variant()?variantEditor():'')+
      '<div class="outfit-tools"><button class="primary" data-action="fitting">Fitting room ↗</button>'+
      (!variant()?action('variants','Create variants'):'')+'</div>'+
      (custom?'<div class="outfit-tools">'+action('wear','＋ Add item')+action('graphic','＋ Add by graphic')+'</div>':
        parts.length?action('customise','Customise this outfit'):note(draft.outfit==='none'?'No equipment will be assigned.':'Automatic uses the server defaults for this role.'))+
      (variant()&&!parts.length?note('Open the fitting room to dress this variant or load a saved outfit.'):'')+
      (!variant()?note('Use a fixed outfit or create weighted variants from the current clothes for '+esc(draft.definitionId||'this definition')+'.'):'')+
      (reset?action('resetOutfit','Restore default outfit'):'') )+
      parts.map((piece,i)=>{
        const {artId,layer,hue}=resolve(piece);
        const title=piece.template??library.items.find(r=>r.artId===artId)?.name??'Graphic '+artId;
        return '<div class="piece"><div class="row"><div class="inline">'+icon(artId,false)+'<div><b>'+esc(title)+'</b><small>'+
          esc(slots[layer]??'Choose a layer')+' · '+hex(artId)+(custom?'':' · Hue '+hue)+'</small></div></div>'+
          (custom?remove('outfit',i):'')+'</div>'+
          (custom?grid(piece.template?action('replace-'+i,'Replace item'):
            select(path+'.'+i+'.layer','Slot',slots.map((v,k)=>[k,v]).filter(([,v])=>v),layer,'data-number'),
          pick(path+'.'+i+'.hue','Hue','hue')):'')+'</div>';
      }).join('')+
      note('Choose a wearable from <a href="/item-studio" target="_blank" rel="noopener">Item Studio ↗</a> or use an art ID with an explicit slot.');
  }
  // A short-lived frame belongs to the current draft. A delayed message
  // from a previous fitting must never edit a newly selected definition.
  const fitting=$('fittingDialog');
  let session;
  function openFitting() {
    if (busy || !humanoid(draft.bodyId) || fitting.open) return;
    const frame=document.createElement('iframe');
    frame.id='fittingRoom';
    frame.title='Fitting room for '+name(draft);
    frame.src='/dressing-room?target=npc';
    session={frame,draft,index:variantIndex};
    $('fitError').hidden=true;
    $('fitLoading').hidden=false;
    fitting.append(frame);
    fitting.showModal();
  }
  fitting.onclose=()=>{
    session?.frame.remove();
    session=null;
  };
  function fitError(reason) {
    $('fitError').textContent=reason;
    $('fitError').hidden=false;
  }
  function fitPieces(equipment) {
    if (!Array.isArray(equipment) || equipment.length>slots.filter(Boolean).length) return null;
    const seen=new Set(),items=[];
    const previous=new Map(kit().map(p=>[resolve(p).layer,p]));
    for (const piece of equipment) {
      if (!piece) return null;
      const {layer,artId,hue,template}=piece;
      if (!Number.isInteger(layer) || !slots[layer] || seen.has(layer) ||
          !Number.isInteger(artId) || artId<1 || artId>65535 ||
          !Number.isInteger(hue) || hue<0 || hue>65535) return null;
      seen.add(layer);
      const old=previous.get(layer);
      if (template!=null) {
        const def=templates.get(template);
        if (!def || def.artId!==artId || (def.equipLayer && def.equipLayer!==layer)) return null;
      }
      // Preserve implicit template hues until the operator changes them.
      const previousLook=old && resolve(old);
      if (old && old.template===template && previousLook.artId===artId && previousLook.hue===hue) {
        items.push(old);
      } else if (template) {
        const row={template,hue};
        if (!templates.get(template).equipLayer) row.layer=layer;
        items.push(row);
      } else items.push({itemId:artId,layer,hue});
    }
    return items;
  }
  window.addEventListener('message',event=>{
    if (!fitting.open || !session || event.origin!==window.location.origin ||
        event.source!==session.frame.contentWindow || draft!==session.draft || session.index!==variantIndex) return;
    const type=event.data?.type;
    if (type==='nodeuo:fitting-error') {
      $('fitLoading').hidden=true;
      session.ready=false;
    } else if (type==='nodeuo:fitting-ready') {
      $('fitLoading').hidden=true;
      const title=[name(draft),draft.name?draft.definitionId:null,variant()?.name].filter(Boolean).join(' · ');
      const equipment=kit().map(p=>({...resolve(p,true),template:p.template}));
      session.frame.contentWindow.postMessage({type:'nodeuo:fitting-open',title,
        body:draft.bodyId,skin:draft.hue??0,mode,equipment},window.location.origin);
      session.ready=true;
    } else if (type==='nodeuo:fitting-cancel') fitting.close();
    else if (type==='nodeuo:fitting-apply' && session.ready) {
      const items=fitPieces(event.data.equipment);
      if (!items) return fitError('An equipment slot or template has changed. Close the fitting room and check the draft.');
      if (!items.length && variant()) return fitError('A random outfit needs at least one piece. Add an item or cancel and remove this variant.');
      fitting.close();
      if (!different(items,kit())) return;
      if (variant()) variant().items=items;
      else draft.outfit=items.length?items:'none';
      render();
      toast('Outfit added to the draft. Save the definition to use it for new spawns.');
    }
  });
  function loot() {
    const drops=Array.isArray(draft.loot)?draft.loot:[];
    const tables=unique([...(library.lootTables??[]),...catalogue.map(r=>r.data.loot).filter(v=>typeof v==='string')]);
    return (npc()?'':group('Gold',paired('gold','Gold','placeholder="None"')))+
      group('Drops',select('loot','Source',[['','None'],['custom','Specific items'],...tables.map(key=>[key,'Table · '+key])],
        Array.isArray(draft.loot)?'custom':draft.loot)+action('drop','＋ Add drop'))+
      drops.map((drop,i)=>{
        const title=drop.artifact??library.items.find(r=>r.artId===drop.itemId)?.name??'Graphic '+drop.itemId;
        return '<div class="piece"><div class="row"><div class="inline">'+icon(drop.itemId,false)+'<div><b>'+esc(title)+
          '</b><small>'+(drop.artifact?'Artifact · '+(drop.chance*100)+'%':hex(drop.itemId))+'</small></div></div>'+
          remove('loot',i)+'</div>'+(drop.artifact?'':triple(number('loot.'+i+'.min','Min','min="1"'),number('loot.'+i+'.max','Max','min="1"'),
          input('loot.'+i+'.chance','Chance %','type="number" step="any" min="0" max="100" data-chance',+(drop.chance*100).toFixed(6))))+'</div>';
      }).join('');
  }
  function render() {
    pressed($('tabs'),'tab',tab);
    $('form').innerHTML=({profile,stats,skills,outfit,loot})[tab]();
    refresh();
  }
  function refresh() {
    const source=origin(), changed=dirty();
    $('save').disabled=!changed;
    $('save').textContent=source==='custom'?'Save '+kinds[kind]:'Save override';
    $('discard').disabled=!changed;
    $('status').textContent=changed?'Unsaved changes':!selected?'New '+kinds[kind]:'Up to date';
    $('status').dataset.dirty=changed;
    $('title').innerHTML=icon(draft.bodyId)+'<div><div class="eyebrow">'+badge(source)+' · '+kinds[kind]+
      '</div><div class="name">'+esc(name(draft))+'</div><small>'+esc(draft.definitionId||'Choose an ID')+'</small></div>'+
      (source==='override' && selected.defaultData?'<button id="compare">Compare &amp; restore</button>':'');
    const expanded=$('summary').querySelector('details')?.open;
    $('summary').innerHTML=note(({default:'Saving creates a local override. The shipped definition stays intact.',
      override:selected?.defaultData?'Compare this override with the shipped definition or restore the default.':'The original definition is no longer installed.',
      custom:'This definition belongs to your server and has its own ID.'})[source])+
      '<details '+(expanded?'open':'')+'><summary>Definition JSON</summary><pre>'+esc(JSON.stringify(draft,null,2))+'</pre></details>';
    preview();
  }
  function paperdoll(body,equipped) {
    const query=new URLSearchParams({body,skin:draft.hue??0,mode,equipment:JSON.stringify(equipped)});
    const url=baseUrl+'preview?'+query;
    if(url!==previewURL) {
      motion.reset();
      $('modes').innerHTML=library.originals?graphics:'';
      $('modes').hidden=!library.originals;
      pressed($('modes'),'mode',mode);
      previewURL=url;
      clearTimeout(previewTimer);
      $('illustration').innerHTML=note('Preparing preview…');
      previewTimer=setTimeout(()=>{
        const img=new Image();
        img.alt=label(mode)+' paperdoll';
        img.onload=()=>{ if(url===previewURL) $('illustration').replaceChildren(img); };
        img.onerror=()=>{
          if(url===previewURL) $('illustration').innerHTML=note('This outfit has no complete preview. Check the selected body, assets and slots.');
        };
        img.src=url;
      },140);
    }
  }
  function preview() {
    const body=draft.bodyId, human=humanoid(body), equipped=human?kit().map(p=>resolve(p)):[];
    if (human) paperdoll(body,equipped);
    else {
      clearTimeout(previewTimer);
      previewURL=undefined;
      motion.show({body,definition:draft.definitionId,hue:draft.hue??0,preferred:motionPreference,hasPack:library.originals});
    }
    $('caption').innerHTML='<div class="name">'+esc(name(draft))+'</div><small>'+
      esc([draft.title,people[body],hex(body)].filter(Boolean).join(' · '))+'</small>';
    const stats=draft.stats??draft;
    const outfit=variant()?variant().name+' · '+odds(variant()):Array.isArray(draft.outfit)?'Custom':usesTradeOutfit()?'Trade outfit':draft.outfit && draft.bodyId>=666 && draft.outfit!=='none'?'Gargish':label(draft.outfit??'Automatic');
    $('facts').innerHTML='<div class="stats">'+['hp','str','dex','int'].map(k=>'<div><small>'+k+'</small>'+
      esc(Array.isArray(stats[k])?stats[k].join('–'):stats[k]??'—')+'</div>').join('')+'</div>'+
      '<div class="row"><small>'+ (npc()?'Service':'AI')+'</small>'+esc(label(draft.vendorKind||draft.behavior||draft.ai||'Automatic'))+'</div>'+
      (human?'<div class="row"><small>Outfit</small><span>'+esc(outfit)+(equipped.length?' · '+equipped.length+' pieces':'')+'</span></div>':'');
    $('command').textContent=(npc()?'[spawnnpc ':'[spawnmob ')+draft.definitionId;
    $('copyCommand').disabled=!draft.definitionId || copying || !selected;
  }
  function compare() {
    const base=selected.defaultData, saved=selected.data;
    const keys=new Set([...Object.keys(base),...Object.keys(saved)]);
    keys.delete('studioDefinition');
    const value=v=>esc(v===undefined?'Not set':JSON.stringify(v,null,2));
    $('changeNote').textContent='Saved changes to '+saved.definitionId+(dirty()?'. Unsaved edits are excluded.':'.');
    document.querySelector('#comparison .differences').innerHTML=[...keys].filter(k=>different(base[k],saved[k])).map(k=>
      '<div><b>'+esc(label(k))+'</b><pre>'+value(base[k])+'</pre><pre>'+value(saved[k])+'</pre></div>').join('') ||
      note('All values match the default.');
    $('comparison').showModal();
  }
  async function save(restore=false) {
    if(busy || (!restore && (!dirty() || !validateVariants()))) return;
    if(restore && !await confirm('Restore default?', 'Remove the local override for '+draft.definitionId+
      ' and discard any unsaved edits? This will restore the shipped definition.', 'Restore default')) return;
    const data={kind};
    if(selected) { data.sourceId=selected.data.definitionId; data.version=selected.version; }
    if(!restore) {
      const source=selected?.data??{};
      const changes={definitionId:draft.definitionId};
      for(const key of new Set([...Object.keys(source),...Object.keys(draft)])) {
        if(different(draft[key],source[key])) changes[key]=draft[key]??null;
      }
      Object.assign(data,{changes,copy:copying});
    }
    busy=true;
    main.inert=document.querySelector('header').inert=true;
    $('status').textContent=restore?'Restoring…':'Saving…';
    try {
      const result=await request(baseUrl+(restore?'restore':'definition'),data);
      const record=result.record;
      if(!selected || copying) library.records.unshift(record);
      else library.records[library.records.indexOf(selected)]=record;
      chooseKind(kind,record.data.definitionId);
      $('status').textContent=restore?'Restored':'Saved';
      toast((restore?'Default restored. ':'Definition saved. ')+(result.reloaded?'Applies to new spawns.':'Reload scripts to apply.'));
    } catch(e) { toast(e.message,true); refresh(); }
    finally { busy=false; main.inert=document.querySelector('header').inert=false; }
  }
  // Page asset queries on the server. Wearable IDs refer to local gameplay
  // templates, while explicit slots and loot use inventory graphics.
  function browse(type,key) {
    picker={type,key}; assetPage=0;
    $('pickTitle').textContent=({body:'Choose body',hue:'Choose hue',wear:'Choose a wearable',item:'Choose graphic'})[type];
    $('find').value='';
    $('picker').showModal(); $('find').focus();
    assets();
  }
  async function assets() {
    const {type}=picker, q=$('find').value.trim().toLowerCase(), token=++queryToken;
    const limit=36, offset=assetPage*limit;
    $('assets').textContent='Loading…';
    $('prev').disabled=$('next').disabled=true;
    try {
      let entries,total;
      if(type==='wear') {
        const terms=q.split(/\s+/);
        const matches=library.items.filter(row=>slots[row.equipLayer] && row.artId &&
          includes(terms,[row.definitionId,row.name,slots[row.equipLayer],row.artId,hex(row.artId)].join(' ')));
        total=matches.length;
        entries=matches.slice(offset,offset+limit).map(r=>({id:r.definitionId,name:r.name||r.definitionId,
          preview:'/api/studio/art/'+r.artId,extra:slots[r.equipLayer]}));
      } else {
        const result=await request('/api/studio/asset-catalog?'+new URLSearchParams({kind:type,q,offset,limit}));
        if(token!==queryToken) return;
        entries=result.entries; total=result.total;
      }
      $('assets').innerHTML=entries.filter(a=>type==='hue'||a.id).map(a=>{
        const icon=type==='hue'?'<div class="asset-icon" style="background:'+esc(a.color)+'"></div>':
          '<div class="asset-icon"><img loading="lazy" src="'+esc(a.preview)+'" alt=""></div>';
        return '<button class="asset" data-id="'+esc(a.id)+'" title="'+esc(a.id+' · '+a.name)+'">'+icon+
          '<b>'+esc(a.name)+'</b><small>'+esc(a.extra??a.id+' · '+hex(a.id))+'</small></button>';
      }).join('') || note('No matching assets.');
      $('assets').scrollTop=0; $('prev').disabled=!assetPage; $('next').disabled=offset+limit>=total;
      $('page').textContent=total?(offset+1)+'–'+Math.min(offset+limit,total)+' of '+total:'0 results';
    } catch(e) { if(token===queryToken) $('assets').textContent=e.message; }
  }
  $('find').oninput=()=>{ clearTimeout(assetTimer); ++queryToken; assetPage=0; assetTimer=setTimeout(assets,160); };
  $('prev').onclick=()=>{ assetPage--; assets(); };
  $('next').onclick=()=>{ assetPage++; assets(); };
  $('assets').onclick=e=>{
    const button=e.target.closest('[data-id]');
    if(!button) return;
    const {type,key}=picker, id=button.dataset.id;
    $('picker').close();
    if(type==='wear') {
      const row={template:id}, layer=templates.get(id).equipLayer;
      const at=kit().findIndex(p=>resolve(p).layer===layer);
      if(at>=0 && at!==key) return toast('The '+slots[layer]+' slot is occupied. Replace or remove that item first.',true);
      const items=kit();
      items[key??items.length]=row;
    } else if(key==='graphic') {
      const used=kit().map(piece=>resolve(piece).layer);
      const layer=slots.findIndex((v,i)=>v && !used.includes(i));
      if(layer<0) return toast('All slots are occupied.',true);
      kit().push({itemId:Number(id),layer,hue:0});
    } else if(key==='drop') {
      if(!Array.isArray(draft.loot)) draft.loot=[];
      draft.loot.push({itemId:Number(id),min:1,max:1,chance:1});
    } else {
      const n=Number(id);
      // Preserve the character and partial-hue flag bits.
      set(key,type==='hue' && n?n|((read(key)??0)&0xc000):n);
    }
    render();
  };
  $('form').oninput=e=>{
    const el=e.target, key=el.dataset.field;
    if(!key || el.tagName==='SELECT' || el.type==='checkbox') return;
    let value=el.value;
    if(el.type==='number') {
      if(!value) value=undefined;
      else if(el.hasAttribute('data-tenths')) value=Math.round(Number(value)*10);
      else if(el.hasAttribute('data-chance')) value=Number(value)/100;
      else value=Number(value);
    }
    set(key,value);
    if (el.id==='variantName' || el.id==='variantWeight') updateOdds();
    if(key==='bodyId') {
      $('people').value=humanoid(value)?String(value):'';
      const edit=$('form').querySelector('[data-action="outfit"]');
      if(edit) edit.hidden=!humanoid(value);
    }
    if(key.startsWith('gold.') && draft.gold.every(n=>n==null)) delete draft.gold;
    refresh();
  };
  const replaceDrops=()=>confirm('Replace drops?', 'This changes the loot source and removes the current drops.', 'Replace');
  $('form').onchange=async e=>{
    const el=e.target, key=el.dataset.field, value=el.value;
    if (el.id==='variantSelect') variantIndex=Number(value);
    else if(el.id==='people' && value) draft.bodyId=Number(value);
    else if(el.dataset.flag) {
      const flags=new Set(draft.flags);
      if(el.checked) flags.add(el.dataset.flag); else flags.delete(el.dataset.flag);
      if(flags.size) draft.flags=[...flags]; else delete draft.flags;
    } else if(key) {
      if(el.type==='checkbox') set(key,el.checked);
      else if(key==='outfit') {
        if(value==='variants') return changeVariants('variants');
        if(variants() && !await confirm('Replace all variants?', 'This will replace every variant in this draft with one outfit.', 'Replace all')) return render();
        variantIndex=0;
        if(Array.isArray(draft.outfit) && draft.outfit.length &&
          !await confirm('Replace custom outfit?', 'This will remove the selected pieces from your draft.', 'Replace')) return render();
        // A selected preset identical to the hidden generic fallback must
        // still be distinguishable from the automatic trade outfit.
        const explicit=value && library.outfits[value] && value===(selected?.defaultData??selected?.data)?.outfit &&
          npc() && selected?.automaticOutfit && selected.automaticOutfit!==value;
        set(key,explicit?structuredClone(library.outfits[value]):value==='custom'?[]:value||undefined);
      } else if(key==='loot') {
        if(Array.isArray(draft.loot) && draft.loot.length && !await replaceDrops()) return render();
        set(key,value==='custom'?[]:value||undefined);
      } else if(el.tagName==='SELECT') set(key,el.hasAttribute('data-number')?Number(value):value||undefined);
      else return;
    } else return;
    render();
  };
  $('form').onclick=async e=>{
    const b=e.target.closest('button');
    if(!b) return;
    if(exploring()) {
      if(b.dataset.definition) chooseKind(b.dataset.type,b.dataset.definition);
      return;
    }
    const {action,pick,key,skill,remove,index}=b.dataset;
    if(action==='fitting') return openFitting();
    if(['resetOutfit','variants','drawVariant','duplicateVariant','newVariant','deleteVariant','clearVariants'].includes(action)) return changeVariants(action);
    if(pick) return browse(pick,key);
    if(action==='wear') return browse('wear');
    if(action?.startsWith('replace-')) return browse('wear',Number(action.slice(8)));
    if(action==='graphic') return browse('item','graphic');
    if(action==='drop') {
      if(typeof draft.loot==='string' && !await replaceDrops()) return;
      return browse('item','drop');
    }
    if(action==='customise') draft.outfit=editKit();
    if(action==='skill') {
      draft.skills??={};
      draft.skills[$('skill').value]=50;
    }
    if(skill) {
      delete draft.skills[skill];
      if(!Object.keys(draft.skills).length) delete draft.skills;
    }
    if(remove) (remove==='outfit'?kit():draft[remove]).splice(Number(index),1);
    if(action==='profile'||action==='outfit') tab=action;
    render();
  };
  $('title').onclick=e=>{ if(e.target.id==='compare') compare(); };
  $('restore').onclick=()=>{ $('comparison').close(); save(true); };
  $('copyCommand').onclick=async()=>{
    try { await navigator.clipboard.writeText($('command').textContent); toast('Spawn command copied.'); }
    catch { toast('Select the command text to copy it.',true); }
  };
  $('tabs').onclick=e=>{ if(e.target.dataset.tab) { tab=e.target.dataset.tab; render(); } };
  $('modes').onclick=e=>{
    const value=e.target.dataset.mode;
    if(!value) return;
    if(exploring() || !humanoid(draft?.bodyId)) motion.switchMode(value);
    else if(library.originals) { mode=motionPreference=value; preview(); }
  };
  $('kinds').onclick=async e=>{
    const value=e.target.dataset.kind;
    if(value==='animations' && !exploring() && !busy) return explore(draft?.bodyId);
    if(value && value!==kind && await abandon()) chooseKind(value);
  };
  document.querySelector('.origin-filters').onclick=e=>{
    if(!e.target.dataset.origin) return;
    scope=e.target.dataset.origin;
    pressed(e.currentTarget,'origin',scope);
    filter();
  };
  $('results').onclick=async e=>{
    if(e.target.id==='more') { shown+=60; return filter(false); }
    const button=e.target.closest('.item');
    if(button && exploring()) return openBody(Number(button.dataset.body));
    if(button && await abandon()) open(catalogue[Number(button.dataset.index)]);
  };
  $('search').oninput=()=>filter();
  $('search').onkeydown=e=>{
    if(e.key!=='Enter' || e.isComposing) return;
    if(!exploring()) return $('results').querySelector('[data-index]')?.click();
    const body=Number(e.target.value);
    if(Number.isInteger(body) && body>0 && body<=65535) openBody(body);
    else $('results').querySelector('[data-body]')?.click();
  };
  $('new').onclick=async()=>{ if(await abandon()) open(); };
  $('discard').onclick=async()=>{ if(await abandon()) open(selected); };
  $('copy').onclick=async()=>{
    if(busy || !selected || copying) return;
    if(dirty() && !await confirm('Duplicate draft?', 'Keep the current edits in a new definition and leave the source unchanged.', 'Duplicate')) return;
    open(selected,true,draft);
  };
  $('save').onclick=()=>save();
  window.addEventListener('keydown',event=>{
    if((event.ctrlKey||event.metaKey) && event.key.toLowerCase()==='s'){
      event.preventDefault();
      if(!document.querySelector('dialog[open]')) save();
    }
  });
  $('reload').onclick=load;
  window.addEventListener('beforeunload',event=>{
    if(dirty() || busy) { event.preventDefault(); event.returnValue=true; }
  });
  load();
})();
