import './styles/arcane-book.css';
import { arcaneTemplates, templateForShard } from './arcane-templates.js';
import { editWardPlan, destinations } from './ward-plan.js';

const esc = value => String(value ?? '').replace(/[&<>"']/g, c =>
  ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);
const icons = {
  star:'M16 1l3 11 11 4-11 3-3 12-3-12L2 16l11-4z M6 6l5 4M26 6l-5 4M6 26l5-4M26 26l-5-4',
  awaken:'M15 5l-4 5 1 4-2 2 4 2-1 3-5 2-2 5h20l-2-5-6-2v-3l3-3v-4l-2-4z M9 17Q2 14 2 5l8 6M22 17q8-3 8-12l-8 6M13 13h2M18 13h1M13 21l3 4 2-4',
  change:'M17 3A13 13 0 1 0 29 19 11 11 0 0 1 17 3z M24 3l1.5 5.5L31 10l-5.5 1.5L24 17l-1.5-5.5L17 10l5.5-1.5z M10 17v6M7 20h6',
  veil:'M3 27h26M6 26V14Q6 6 16 2q10 4 10 12v12M10 26V14q0-5 6-8 6 3 6 8v12M16 11l3 6-3 5-3-5z M2 13h7M23 13h7',
  graph:'M4 13h6v6H4zM22 3h7v7h-7zM22 22h7v7h-7zM10 16h6V6h6M16 16v10h6',
  clock:'M16 4a12 12 0 1 0 .1 0M16 9v8l5 3M16 1v3M16 28v3',
  eye:'M2 16Q16-2 30 16 16 34 2 16z M16 11a5 5 0 1 0 .1 0',
  book:'M3 5Q10 3 16 8q6-5 13-3v21q-7-2-13 2-6-4-13-2z M16 8v20M7 10l5 1M7 14l5 1M20 11l5-1M20 15l5-1',
  close:'M7 7l18 18M25 7L7 25', up:'M6 20l10-10 10 10', down:'M6 12l10 10 10-10',
  trash:'M5 8h22M12 8V4h8v4M8 8l2 20h12l2-20M13 13l1 10M19 13l-1 10',
};
function icon(key) {
  return `<svg viewBox="0 0 32 32" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true"><path d="${icons[key]}"/></svg>`;
}
const types = {
  awaken:{label:'Awaken',title:'Sentinels of the academy',hint:'Living statues',forms:{sentinel:'Stone gargoyle',elemental:'Earth elemental',stag:'Spectral stag',host:'Ghost steward'}},
  change:{label:'Transfigure',title:'The midnight lanterns',hint:'Changing décor',forms:{lantern:'Lantern',tint:'Original shape',candles:'Candelabra',crystal:'Crystal ball',flowers:'Wildflowers',statue:'Statue',painting:'Living painting',vista:'Window to a room',mirror:'Enchanted mirror',memory:'Memory portrait',garden:'Seasonal garden',moongate:'Full moon gate',shelf:'Sliding bookcase',lock:'Enchanted door'}},
  veil:{label:'Veil',title:'The hidden guildhall',hint:'Secret façade',forms:{ruins:'Ancient ruins',shrine:'Forgotten shrine',grove:'Forest grove'}},
};
const times={always:'At all hours',day:'Day · 06–18',night:'Night · 18–06',dawn:'Dawn · 05–08',dusk:'Dusk · 17–20',hours:'Custom hours',full:'Trammel · Full moon'};
const spans={day:[6,18],night:[18,6],dawn:[5,8],dusk:[17,20]};
const groups={friends:'House friends',guild:'My guild',chosen:'Selected friends',owners:'Owners only'};
const audiences={everyone:'Everyone',invited:'On the list',outsiders:'Outside the list'};
const colors=[[0,'#938b83','Natural'],[1153,'#ebecfa','Moonlight'],[1150,'#9b95c1','Pale amethyst'],[1154,'#abd4da','Frost'],[89,'#6bcdb5','Sea glass'],[53,'#e5af53','Amber'],[37,'#d96650','Ember']];
const covers={moonstone:'Moonstone',jade:'Jade',ember:'Ember',amethyst:'Amethyst'};
const seals={star:'Star',change:'Moon',eye:'Watcher',awaken:'Sentinel'};
const pad=n=>String(n).padStart(2,'0');
function select(field,values,selected,label,attrs='') {
  return `<label><span>${label}</span><select data-field="${field}" ${attrs}>${Object.entries(values).map(([v,s])=>
    `<option value="${esc(v)}" ${String(selected)===v?'selected':''}>${esc(s)}</option>`).join('')}</select></label>`;
}
function tool(action,label,key,disabled=false) {
  return `<button type="button" class="ab-icon" data-action="${action}" aria-label="${label}" title="${label}" ${disabled?'disabled':''}>${icon(key)}</button>`;
}

const scene=form=>['vista','mirror','memory'].includes(form);
const door=form=>['shelf','lock'].includes(form);
function sceneFields(b,r) {
  const anchors=b.decorations.filter(it=>r.exhibits?.includes(it.serial));
  const options=Object.fromEntries(anchors.map(it=>[it.serial,it.name+' · '+it.x+', '+it.y]));
  return `<div class="ab-fields">
    ${select('camera',anchors.length?options:{0:'Select exhibits'},r.camera??0,'Centre')}
    ${select('radiusTiles',{1:'3 × 3',2:'5 × 5',3:'7 × 7'},r.radiusTiles,'Room area')}
    <p class="ab-line">Only selected decorations on the same floor appear in the frame. Visitors and inventories stay private.</p>
    ${r.form!=='memory'?`<label class="ab-line ab-toggle"><input data-field="architecture" type="checkbox" ${r.architecture?'checked':''}>Include committed floors and far walls inside this area</label>`:''}
    ${r.form==='memory'?`<label class="ab-toggle"><input data-field="recapture" type="checkbox" ${r.recapture?'checked':''}>Recapture on bind</label>
      <p>Freezes original art and positions. Releasing an item removes it from the view.</p>`:''}</div>`;
}

function passageFields(book,rule) {
  if (!book.passages || (!rule.after && rule.form!=='moongate') || rule.trial) return '';
  const available=destinations(book,rule);
  const options=Object.fromEntries(available.map(it=>[it.serial,`${it.name} · ${it.x}, ${it.y} · #${it.serial}`]));
  if (rule.passage && !options[rule.passage]) options[rule.passage]='Unavailable · remove';
  return `<div class="ab-ritual"><div class="ab-ritual-head"><label>${rule.form==='moongate'?'Trammel · Full moon':'Passage of the seal'}</label>${icon('veil')}</div>
    <div class="ab-fields">${select('passage',{0:'No passage',...options},rule.passage??0,'Arrival marker')}
    <p>Choose one guide and a second locked decoration, 2–11 tiles apart in a straight row on one floor.
      Only house friends and owners ${rule.form==='moongate'?'during a full moon':'with a seal'} can cross a clear lane beside them.</p></div></div>`;
}

const signals = { none:'Always while eligible',entry:'Approach',step:'Pressure plate',phrase:'Spoken words',
  melody:'Play a melody',circle:'Gather a circle',stage:'Clockwork · [clockwork' };
const signalHints = {
  entry:'Approach within two tiles. Leave the circle and return to trigger it again.',
  step:'Stand on the sensor tile for one second. This illusion cannot harm the visitor.',
  phrase:'Say the words aloud beside the sensor. Use a public phrase, never a password.',
  melody:'With an instrument in your pack, play the notes beside the sensor. A successful Musicianship check uses one charge.',
  circle:'Stand within two tiles on different accounts. Each person must meet the conditions of this rule.',
};
function signalFields(book,rule) {
  if (!book.signals || rule.effect==='veil') return '';
  const t=rule.trigger;
  const anchors=Object.fromEntries(book.decorations.map(it=>[it.serial,it.name+' · '+it.x+', '+it.y]));
  if (t && !anchors[t.anchor]) anchors[t.anchor]='Choose a locked decoration';
  return `<div class="ab-ritual ab-mechanism">
    <div class="ab-ritual-head"><label>${icon('graph')}Activation</label><small>${door(rule.form)?'Physical door · shared passage':'Personal magic · inside the house'}</small></div>
    <div class="ab-fields">${select('signal',signals,t?.type??'none','Trigger')}
      ${t?`${select('sensor',anchors,t.anchor,'Sensor')}
        ${select('duration',{5:'5 seconds',15:'15 seconds',30:'30 seconds',60:'1 minute',120:'2 minutes'},t.seconds,'Duration')}
        ${t.type==='circle'?select('people',{2:'Duet',3:'Trio',4:'Quartet'},t.voices,'People'):''}
        ${['phrase','melody'].includes(t.type)?`<label><span>${t.type==='melody'?'Score · A to G':'Incantation'}</span>
          <input data-field="signal-text" maxlength="${t.type==='melody'?8:36}" value="${esc(t.value)}"></label>`:''}
        <p class="ab-line">${signalHints[t.type]} ${t.type==='melody'?'<code data-tune></code>':''}</p>`:'<p>Enable an event to awaken the spell for a limited time.</p>'}
    </div></div>`;
}

function signalInvalid(r,b) {
  const t=r.trigger;
  return t && ((r.enabled&&!b.decorations.some(it=>it.serial===t.anchor)) || !t.anchor ||
    (t.type==='phrase'&&!/^[\p{L}\p{M}\p{N} ,.!?'-]{2,36}$/u.test(t.value.trim())) ||
    (t.type==='melody'&&!/^[a-g]{2,8}$/i.test(t.value)));
}

function createRule(effect='awaken') {
  return { name:types[effect].title, effect, enabled:true, form:Object.keys(types[effect].forms)[0],
    when:effect==='change'?'night':'always',start:20,end:6,audience:effect==='veil'?'outsiders':'everyone',
    list:effect==='veil'?'guild':'friends',guests:[],targets:[],hue:effect==='veil'?0:effect==='change'?53:1153,
    radius:6,greeting:effect==='awaken'?'Welcome to the academy.':'' };
}

function academyTrial() {
  return {
    question:'I have no voice until the mountains speak. What am I?',
    choices:['A flame', 'An echo', 'A shadow'], correct:1, voices:1,
    success:'You carry the secret of the mountain. Follow the lantern.',
    failure:'Listen again to the wind between the peaks.',
  };
}

function trialFields(rule) {
  const { trial }=rule;
  const field=(key,label,text,max)=>`<label class="ab-line"><span>${label}</span>
    <input data-trial="${key}" value="${esc(text)}" maxlength="${max}"></label>`;
  return `<section class="ab-ritual">
    <div class="ab-ritual-head">
      <label class="ab-toggle"><input data-field="trial" type="checkbox" ${trial?'checked':''}>${icon('star')}Guardian trial</label>
      <small>${trial?'5 mana per participant':'Optional interaction'}</small>
    </div>
    ${trial?`<div class="ab-fields">
      ${field('question','Ask the visitor',trial.question,84)}
      <div class="ab-line ab-answers">${trial.choices.map((choice,i)=>`<label>
        <span><input type="radio" name="correct" data-field="correct" value="${i}" ${trial.correct===i?'checked':''}>Answer ${i+1}</span>
        <input aria-label="Answer ${i+1}" data-trial="${i}" maxlength="30" value="${esc(choice)}"></label>`).join('')}</div>
      ${select('voices', {1:'Solo',2:'Duet',3:'Trio',4:'Quartet'},trial.voices,'Voices')}
      <p>Mark the correct answer. Each voice needs a separate account and must stay within two tiles for the ritual.</p>
      ${field('success','When solved · the guardian steps aside',trial.success,72)}
      ${field('failure','When mistaken · wait five seconds',trial.failure,72)}
    </div>`:'<p>Offer a riddle to visitors. A seal can reveal a hidden clue or summon the next guardian.</p>'}
  </section>`;
}

// Predict the chosen rule for the selected observer. No packets or game
// state are changed by the scrubber. Server validation makes the final call.
export function forecast(rule,hour,invited,distance,fullMoon=false) {
  if (!rule.enabled) return 'Paused';
  const [a,b]=spans[rule.when]??[rule.start,rule.end];
  if (rule.when==='full' && !fullMoon) return 'Waiting for full moon';
  if (!['always','full'].includes(rule.when)&&!(a<b ? hour>=a && hour<b : hour>=a || hour<b)) return 'Outside hours';
  if (rule.audience!=='everyone' && (rule.audience==='invited')!==invited) return 'Original appearance';
  if (rule.effect==='awaken' && distance>rule.radius) return 'Statue at rest';
  return types[rule.effect].forms[rule.form];
}

// Original vector scenery keeps the standard art installation independent
// of the optional private illustration.
function landscape() {
  const towers=[[66,140,26],[111,108,31],[144,72,24],[166,123,29],[204,91,36],[242,134,25],[279,149,18]];
  return `<svg class="ab-sky" viewBox="0 0 340 226" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
    <defs><radialGradient id="ab-glow"><stop stop-color="#538e93"/><stop offset="1" stop-color="#112337"/></radialGradient></defs>
    <rect width="340" height="226" fill="url(#ab-glow)"/>
    ${Array.from({length:80},(_,i)=>`<circle cx="${i*233%331}" cy="${i*i*127%123}" r="${i%7===0?1:.45}" fill="#f3deb4"/>`).join('')}
    <path d="M259 24a21 21 0 1 0 18 29 23 23 0 0 1-18-29" fill="#ffe5ae"/>
    <path fill="#18374a" d="M0 153L49 82l52 74 43-44 80 20 61-42 55 55v100H0"/>
    ${towers.map(([x,y,w])=>`<g transform="translate(${x} ${y})"><path d="M0 95V0h${w}v95" fill="#14202c" stroke="#799193"/>
      <path d="M-4 0L${w/2} -${w*1.6}L${w+4} 0z" fill="#101d2e" stroke="#b19e75"/>
      <path d="M7 8v9m6-9v9m6-9v9M7 25v8m6-8v8" stroke="#fdd28b" stroke-width="2"/></g>`).join('')}
    <path d="M0 196L70 169l50-6 69 9 78-14 73 38v40H0" fill="#081925"/>
    </svg>`;
}

export class ArcaneBook {
  constructor(book,{send,graph,close,library,sell}) {
    this.sell=sell;
    this.library=library;
    this.page=library.codex?'spells':'wards';
    this.book=book; this.send=send; this.graph=graph; this.close=close;
    this.hour=book.hour??12; this.invited=false; this.distance=3;
    this.root=document.createElement('dialog');
    this.root.className='uo-panel arcane-book';
    this.root.setAttribute('aria-label','Arcane Codex');
    this.root.oncancel=e=>{ e.preventDefault(); this.exit(); };
    this.root.onkeydown=e=>e.stopPropagation();
    this.root.onkeyup=e=>e.stopPropagation();
    this.root.oncontextmenu=e=>e.stopPropagation();
    this.root.onclick=e=>this.action(e.target.closest('button'));
    this.root.oninput=e=>this.input(e.target);
    this.root.onchange=e=>this.change(e.target);
    this.reset(book);
  }

  reset(book,keep=false) {
    this.plan?.close();
    this.book=book;
    this.rules=structuredClone(book.rules);
    this.index=keep?Math.min(this.index,Math.max(0,this.rules.length-1)):0;
    this.scratch=createRule();
    this.simSeal=false;this.simSignal=false;
    this.dirty=false; this.pending=false;
    this.notice=''; this.error=false;
  }
  get rule() {return this.rules[this.index]??this.scratch;}
  open() {
    if (!this.root.isConnected) document.body.appendChild(this.root);
    this.render();
    if (!this.root.open) { this.root.showModal(); this.root.focus({preventScroll:true}); }
  }
  dispose() {
    this.plan?.close();
    clearTimeout(this.timeout);
    this.root.close(); this.root.remove();
  }
  exit() {
    if (!this.pending && this.confirmDiscard()) this.close();
  }
  confirmDiscard() {return !this.dirty||globalThis.confirm('Discard unpublished house magic?');}

  mark() {
    if (!this.rules.length) this.rules.push(this.scratch);
    this.dirty=true; this.notice=''; this.error=false;
  }
  request(operation,data) {
    if (this.pending) return;
    this.pending=operation; this.error=false; this.notice='Consulting the codex…';
    this.render();
    const fail=()=>this.result({ok:false,errors:['No response. Reload the book and check the connection.']});
    this.timeout=setTimeout(fail,12000);
    try { if (!this.send(operation,data)) fail(); } catch { fail(); }
  }
  result(payload) {
    clearTimeout(this.timeout);
    this.pending=false;
    if (payload.ok&&payload.operation==='codex-cast') {
      this.close();return;
    } else if (payload.ok&&payload.operation==='codex-save'&&payload.binding) {
      this.library.codex.binding=payload.binding;
      this.binding=null;
      this.notice='Cover and seal applied to this book.';
    } else if (payload.ok&&payload.operation==='codex-save'&&payload.draft) {
      const {draft}=payload;
      const index=this.library.drafts.findIndex(row=>row.id===draft.id);
      if (index<0) this.library.drafts.unshift(draft);
      else this.library.drafts[index]=draft;
      this.selected=draft.spellId;
      this.variation='';
      this.notice=draft.published?'New edition published. Earlier scrolls keep their rights.':'Variation saved. Choose Edit graph to develop it.';
    } else if (payload.ok&&payload.scribed) {
      this.notice='Scroll in your backpack. Drop it on the Codex to learn, or trade it.';
    } else if (payload.ok&&payload.wardBook) {
      this.reset(payload.wardBook,payload.operation==='ward-bind');
      this.notice=payload.operation==='ward-bind'?'Bound to the house. The spellbook is live.':'Book refreshed.';
    } else {
      this.error=true;
      this.notice=payload.errors?.join(' ')||'The Codex could not complete this action.';
    }
    this.render();
  }

  header() {
    const tab=(key,symbol,title)=>this.page===key
      ? `<span aria-current="page">${icon(symbol)}${title}</span>`
      : `<button data-action="${key}">${icon(symbol)}${title}</button>`;
    return `<div class="ab-top"><div class="ab-brand">${icon('book')}<h1>Arcane Codex</h1></div>
      <div class="ab-tabs">${tab('spells','star','Grimoire')}${tab('wards','veil','House magic')}${tab('graph','graph','Spell graph')}</div>
      ${tool('close','Close codex','close')}</div>`;
  }

  illustration(caption) {
    return `<div class="ab-front">${landscape()}<img src="/custom/ui/arcane-academy.webp" alt="">
      <div>${caption}</div></div>`;
  }

  bookbinding() {
    const {cover,seal}=this.binding;
    const swatches=Object.entries(covers).map(([id,label])=>
      `<button data-cover="${id}" aria-pressed="${id===cover}"><i></i>${label}</button>`).join('');
    const stamps=Object.entries(seals).map(([id,label])=>
      `<button data-seal="${id}" aria-pressed="${id===seal}">${icon(id)}${label}</button>`).join('');
    this.root.innerHTML=this.header()+`<div class="ab-binder">
      <div class="ab-cover"><div><small>Arcane Schema</small>
        <div class="ab-sigil">${icon(seal)}</div>
        <h2>Codex of the ${seals[seal]}</h2></div></div>
      <div class="ab-choices"><h2>Bind your Codex</h2>
        <p>Changes the book in your backpack. Its spells and discoveries stay with it.</p>
        <h3>Cover</h3><div>${swatches}</div>
        <h3>Seal</h3><div>${stamps}</div>
      </div>
      </div><footer><span role="status" class="${this.error?'ab-error':''}">${esc(this.notice)}</span>
      <button data-action="spells">Cancel</button><button data-action="impress" class="ab-bind">Apply binding</button></footer>`;
    this.finishRender();
  }

  inscription(current) {
    const source=current?.origin;
    const credit=source?`<p class="ab-credit">Adapted from ${esc(source.name)} · #${esc(source.spellId)} by ${esc(source.creatorName)}
      ${source.generation>1?` · Original #${esc(source.rootSpellId)} by ${esc(source.rootCreator)}`:''}</p>`:'';
    if (!current?.published||!this.library.codex?.binding) return credit;
    if (current.authored) {
      return credit+`<div class="ab-rights"><p>${current.studyAllowed?
        'Study edition · Learners may develop and sell their own variations.':
        'Private recipe · Learners may cast this spell.'}</p>
        <button data-action="edition">${current.studyAllowed?'Issue private edition':'Issue study edition'}</button></div>`;
    }
    if (!current.studyAllowed) return credit;
    return credit+`<div class="ab-rights"><p>Study edition · Develop and sell your own variation. The original author retains credit.</p>
      <label><span>Variation name</span><input data-variation maxlength="40" placeholder="3–40 characters" value="${esc(this.variation)}"></label>
      <button data-action="study">Create draft</button></div>`;
  }

  get pages() {
    const {codex,drafts}=this.library;
    const pages=new Map((codex?.spells??[]).map(row=>[row.spellId,{...row,learned:true,published:true}]));
    for (const draft of drafts) {
      pages.set(draft.spellId,{...pages.get(draft.spellId),...draft,authored:true,canScribe:true});
    }
    return [...pages.values()];
  }

  grimoire() {
    const binding=this.library.codex?.binding;
    const sigil=Object.hasOwn(seals,binding?.seal)?binding.seal:'star';
    const all=this.pages;
    const school=(row)=>row.schoolName||row.school||'custom';
    const schools=[...new Set(all.map(school))].sort();
    if (!schools.includes(this.schoolFilter)) this.schoolFilter='';
    const pages=this.schoolFilter?all.filter(row=>school(row)===this.schoolFilter):all;
    const current=pages.find(row=>row.spellId===this.selected)??pages[0];
    this.selected=current?.spellId;
    const {progression:p={},permissions={},catalog={},truncated}=this.library;
    const known=pages.filter(row=>row.learned).length;
    const rank=p?.level??1;
    const status=row=>row.learned?'Learned':row.published?'Published':'Draft';
    const list=pages.map(row=>`<button data-id="${row.spellId}" aria-pressed="${row===current}">
      ${icon(row.learned?'star':'graph')}<span>${esc(row.name)}<small>${status(row)} · #${row.spellId}</small></span>
      <i class="${row.learned?'lit':''}"></i></button>`).join('');
    const effectNames=new Map((catalog.nodeTypes??[]).map(entry=>[entry.id,entry.label]));
    const effects=current?.effects??current?.graph?.nodes.filter(n=>n.type!=='start').map(n=>n.type)??[];
    const cost=current?.scribingRequirements?.map(m=>esc(m.amount)+' × '+esc(m.name)).join('  ·  ');
    const canScribe=current?.published&&current.canScribe&&permissions.scribe;
    const canCast=current?.learned&&rank>=(current.requiredRank??1);
    const stat=(label,value)=>`<div><small>${label}</small><strong>${esc(value)}</strong></div>`;
    const detail=current?`
      <div class="ab-inscription"><div class="ab-sigil">${icon(sigil)}</div><div>
        <small>${status(current)} · Rank ${current.requiredRank??1} · #${current.spellId}</small>
        <h2>${esc(current.name)}</h2><p>${esc(current.creatorName||'Unknown author')} · ${esc(current.school||'Custom')} magic</p>
        ${current.schoolName?'<p class="ab-school">'+esc(current.schoolName)+'</p>':''}
      </div></div>
      <div class="ab-stats">${stat('Mana', current.mana)}${stat('Target',current.target)}
        ${stat('Range',current.target==='self'?'—':current.range+' tiles')}${stat('Cast',current.castTimeMs/1000+' s')}
        ${stat('Recovery',current.cooldownMs/1000+' s')}</div>
      <div class="ab-effects">${[...new Set(effects)].map(type=>`<span>${esc(effectNames.get(type)||type)}</span>`).join('')}</div>
      ${canScribe?`<p class="ab-bill"><b>Inscription ${current.minScribeSkill??0}</b> · ${cost||'1 × blank scroll'}</p>`:''}
      <p>${!current.published?'Publish your draft in the spell graph before scribing.':
        !current.learned?'Scribe a copy, then drag the scroll onto this Codex to learn it.':
        !canCast?'Reach rank '+current.requiredRank+' to cast this spell.':
        !current.canScribe?'You can cast this edition. Only its author can make more scrolls.':
          'Cast from this page or scribe a transferable copy.'}</p>${this.inscription(current)}`
      :`<div class="ab-inscription"><div class="ab-sigil">${icon(sigil)}</div><div>
          <small>First steps</small><h2>Write your first spell</h2></div></div>
        <ol class="ab-lessons"><li>Choose a pattern below. Connect effects and conditions in the spell graph.</li>
          <li>Give it a name, validate and publish, then scribe a scroll.</li>
          <li>Drag the scroll onto this Codex to learn the spell, or sell it to another mage.</li></ol>`;
    const templates=arcaneTemplates.map((entry,i)=>{
      const blocked=entry.graph.nodes.some(n=>catalog.nodeTypes?.some(t=>t.id===n.type&&t.unlocked===false));
      return `<button data-template="${i}" ${!permissions.edit?'disabled':''}>
        ${icon(['change','star','awaken','veil'][i]??'graph')}<span>${esc(entry.name)}
        <small>${esc(entry.hint)}</small></span><i title="${blocked?'Study the locked blocks to publish this pattern.':'Required rank'}">R${entry.requiredRank}${blocked?' · Study':''}</i></button>`;
    }).join('');
    const top=this.root.querySelector('.ab-list')?.scrollTop??0;
    this.root.dataset.phase='night';
    this.root.innerHTML=this.header()+`<div class="ab-main"><aside>
      ${this.illustration(`${binding?`<button class="ab-customize" data-action="binding">${icon(sigil)}Cover &amp; seal</button>`:''}
        <strong>${esc(p?.rank??'Initiate')}</strong><p>Research ${p?.xp??0}${p?.next?' / '+p.next.xp:''} · Inscription ${p?.inscription??0}</p>`)}
      <div class="ab-library"><h2>My spells <small>${known} learned</small></h2>
        ${schools.length>1?`<select data-schools aria-label="Filter by school"><option value="">All schools</option>${schools.map(s=>'<option '+(s===this.schoolFilter?'selected':'')+'>'+esc(s)+'</option>').join('')}</select>`:''}
        ${list?`<div class="ab-list">${list}</div>`:'<div class="ab-empty">Your Codex is empty. Drop a written scroll on the book in your backpack.</div>'}
        <button data-action="create" class="ab-add" ${!permissions.edit?'disabled':''}>＋ New spell</button>
        <p>${truncated?'Only the most recent drafts are shown. ':''}Double-click a scroll for one cast. Learning consumes it and gives you repeated use.</p>
      </div></aside>
      <div class="ab-work ab-grimoire"><div class="ab-detail">${detail}</div>
        <div class="ab-patterns"><h2>Spell patterns</h2><div>${templates}</div></div>
        ${this.sell?`<div class="ab-sale"><label>Fixed price · GP<input type="number" min="1" max="2147483647" data-price value="250" required></label>
          <button data-action="sell">Select item to sell</button><p>Target a written scroll in your backpack. The selected item will be listed at this price. Fees apply.</p></div>`:
          '<p class="ab-trade">To sell a scroll for 250 gold, type <code>[auction sell 250</code> and select it in your backpack.</p>'}
      </div></div>
      <footer><span role="status" class="${this.error?'ab-error':''}">${esc(this.notice||(
        this.dirty?'House magic has unbound changes.':current?'Choose a spell or start from a pattern.':'Choose a pattern to open the spell graph.'))}</span>
        ${current?.authored?`<button data-action="edit">Edit graph</button>`:''}
        ${canScribe?`<button data-action="scribe" class="${canCast?'':'ab-bind'}">Scribe scroll</button>`:''}
        ${current?.learned?`<button class="ab-bind" data-action="cast" ${canCast?'':'disabled'}>${icon('star')}Cast spell</button>`:''}
        ${!current?'<button class="ab-bind" data-action="graph">Open graph</button>':''}
      </footer>`;
    const sidebar=this.root.querySelector('.ab-list');
    if (sidebar) sidebar.scrollTop=top;
    this.finishRender();
  }

  finishRender() {
    const art=this.root.querySelector('.ab-front img');
    if (art) art.onerror=()=>art.remove();
    if (this.pending) for (const field of this.root.querySelectorAll('input,select,button')) field.disabled=true;
  }

  render() {
    this.root.dataset.cover=this.binding?.cover??this.library.codex?.binding?.cover??'moonstone';
    if (this.binding) return this.bookbinding();
    if (this.page==='spells') return this.grimoire();
    const b=this.book, r=this.rule, d=types[r.effect], isVeil=r.effect==='veil', isAwake=r.effect==='awaken';
    const book=b.houses.find(h=>h.id===b.houseId);
    const selectHome=book?select('home',Object.fromEntries(b.houses.map(h=>[h.id,h.name+' · '+h.x+', '+h.y])),b.houseId,'Bound property'):'<strong>Practice chamber</strong>';
    const steps=['When','For whom','Manifestation'];
    const section=(i,code,html)=>`<section class="ab-step"><div class="ab-legend">${icon(code)}<b>${steps[i-1]}</b><span>0${i}</span></div><div class="ab-fields">${html}</div></section>`;
    const trials=Object.fromEntries(this.rules.slice(0,this.index).flatMap((rule,i)=>
      rule.trial?[[i+1,`${i+1}. ${rule.name}`]]:[]));
    const linked=b.trials&&!isVeil&&(r.after||Object.keys(trials).length);
    const targets=door(r.form)?this.targetList('targets',b.doors??[],'Build a door first, then reload.')
      :this.targetList('targets',b.decorations,'Lock down a decoration inside the house, then reload.');
    const shapes=Object.entries(d.forms).filter(([id])=>{
      if (id==='painting') return b.signals;
      return b.mechanisms || !(scene(id)||door(id)||['host','garden','moongate'].includes(id));
    });
    const form=select('form',Object.fromEntries(shapes),r.form,'Shape');
    const schedules=b.mechanisms?times:Object.fromEntries(Object.entries(times).filter(([id])=>id!=='full'));
    const guests=this.targetList('guests',b.friends,'Add friends through House access first.');
    const hours=Object.fromEntries(Array.from({length:24},(_,n)=>[n,pad(n)+':00']));
    const oldScroll=this.root.querySelector('.ab-work')?.scrollTop||0;
    this.root.innerHTML=this.header()+`<div class="ab-main"><aside>
        ${this.illustration(selectHome)}
        <div class="ab-library"><h2>Enchantments <small>${this.rules.length} / 8</small></h2>
          <div class="ab-list">${(this.rules.length?this.rules:[this.scratch]).map((v,i)=>`<button data-index="${i}" aria-pressed="${i===this.index}">${icon(v.effect)}<span>${esc(v.name)||'Untitled'}<small>${this.rules.length?(!v.enabled?'Paused':types[v.effect].label+' · '+times[v.when]):'New formula'}</small></span><i class="${v.enabled?'lit':''}"></i></button>`).join('')}</div>
          <button data-action="new" class="ab-add" ${this.rules.length>=8?'disabled':''}>＋ New enchantment</button>
          ${b.trials?`<button data-action="academy" class="ab-academy" ${this.rules.length>6?'disabled':''}>${icon('awaken')}Academy trial</button>
          <small>Two linked rules · ${b.seals??0} visitors with seals</small>`:''}
          <button data-action="plan" class="ab-academy" ${!this.rules.length?'disabled':''}>${icon('graph')}Link on plan</button>
          ${b.activity?.length?`<details class="ab-trace"><summary>Recent activations</summary>${b.activity.map(row=>
            `<p>Rule ${esc(row.rule)} · ${esc(signals[row.signal])} · ${esc(new Date(row.at).toLocaleTimeString())}</p>`).join('')}</details>`:''}
          <p>Rules run from top to bottom. The first matching shape wins. A veil takes priority.</p>
        </div></aside>
        <div class="ab-work">
          <div class="ab-name"><input aria-label="Enchantment name" maxlength="40" data-field="name" value="${esc(r.name)}" placeholder="Name this enchantment">
            <label class="ab-toggle"><input data-field="enabled" type="checkbox" ${r.enabled?'checked':''}>${r.enabled?'Active':'Paused'}</label>
            ${tool('up','Raise priority','up',this.index===0)}${tool('down','Lower priority','down',this.index>=this.rules.length-1)}${tool('delete','Remove enchantment','trash',!this.rules.length)}
          </div>
          <div class="ab-forms">${Object.entries(types).map(([key,v])=>`<button data-effect="${key}" aria-pressed="${r.effect===key}">${icon(key)}<span>${v.label}<small>${v.hint}</small></span></button>`).join('')}</div>
          ${section(1,'clock',select('when',schedules,r.when,'Shard time',r.form==='moongate'?'disabled':'')+
            (r.when==='hours'?select('start',hours,r.start,'From')+select('end',hours,r.end,'Until'):'')+
            (linked?select('after',{0:'No seal required',...trials},r.after??0,'Requires seal from'):'')+
            (isAwake?`<label><span>Proximity · ${r.radius} tiles</span><input type="range" min="1" max="18" data-field="radius" value="${r.radius}"></label>`:''))}
          ${section(2,'eye',select('audience',audiences,r.audience,'Visible to',isVeil?'disabled':'')+
            (r.audience!=='everyone'?select('list',groups,r.list,'Access list')+(r.list==='chosen'?guests:''):'<p>Each observer sees the effect independently.</p>'))}
          ${section(3,'star',form+`<div class="ab-swatches"><span>Hue · ${r.hue}</span><div>${colors.map(([n,c,label])=>`<button data-hue="${n}" title="${label}" aria-label="${label}" aria-pressed="${r.hue===n}" style="--swatch:${c}"></button>`).join('')}</div></div>`+
            (isAwake?`<label class="ab-line"><span>Greeting on approach</span><input data-field="greeting" value="${esc(r.greeting)}" maxlength="72"></label>`:'')+
            (isVeil?'<p class="ab-line">Owners and co-owners always see the building. A veil changes appearance only. House permissions and collision still apply.</p>':targets))}
          ${door(r.form)?'<p>Place a sensor inside, beside the door. Only an eligible visitor can open it. Others may follow through until it closes. Keep another exit available.</p>':''}
          ${r.form==='garden'?'<p>The garden follows the season of this shard. Use the original hue for natural colours.</p>':''}
          ${r.form==='host'?'<p>The steward recognises guildmates. Double-click to notify the owner when online.</p>':''}
          ${r.form==='painting'||scene(r.form)?`<section class="ab-ritual"><div class="ab-ritual-head"><label>Living painting</label></div>
            <p>Double-click a frame to view the current forms of these exhibits. All eligible viewers can see the chosen art.</p>
            ${this.targetList('exhibits',b.decorations,'Lock down at least two decorations.')}${scene(r.form)?sceneFields(b,r):''}</section>`:''}
          ${signalFields(b,r)}
          ${b.trials&&isAwake&&!r.passage?trialFields(r):''}
          ${isAwake||r.form==='moongate'?passageFields(b,r):''}
          <div class="ab-preview"><div class="ab-preview-top"><b>Test this rule</b><span data-outcome></span></div>
            <div class="ab-hours" role="group" aria-label="Hourly forecast"></div>
            <div class="ab-fields"><label><span>Hour <output data-hour></output></span><input data-sim="hour" type="range" min="0" max="23" value="${this.hour}"></label>
              <label><span>Observer</span><select data-sim="visitor"><option value="visitor">Outside list</option><option value="member" ${this.invited?'selected':''}>On list</option></select></label>
              ${isAwake?`<label><span>Distance <output data-distance></output></span><input data-sim="distance" type="range" min="0" max="20" value="${this.distance}"></label>`:''}
              ${r.after?`<label class="ab-toggle"><input type="checkbox" data-sim="seal" ${this.simSeal?'checked':''}>Has seal</label>`:''}
              ${r.trigger?`<label class="ab-toggle"><input type="checkbox" data-sim="signal" ${this.simSignal?'checked':''}>Signal received</label>`:''}
            </div></div>
        </div>
      </div>
      <footer><span role="status" class="${this.error?'ab-error':''}"></span>
        <button data-action="refresh">Reload</button><button data-action="bind" class="ab-bind">${icon('star')}Bind to house</button></footer>`;
    this.finishRender();
    this.root.querySelector('.ab-work').scrollTop=oldScroll;
    this.preview();
  }

  targetList(field,items,empty) {
    const picked=this.rule[field]??[];
    const label=field==='targets'?(door(this.rule.form)?'House door':'Locked decorations'):field==='exhibits'?'Gallery exhibits':'Invited friends';
    const rows=[...items];
    for (const serial of picked) if (!rows.some(row=>row.serial===serial)) rows.unshift({serial,name:'Unavailable · remove'});
    if (!rows.length) return `<p class="ab-line">${empty}</p>`;
    return `<details class="ab-line ab-picks" ${picked.length===0?'open':''}><summary>${label} · ${picked.length} selected</summary>
      <div>${rows.map(it=>`<label><input type="checkbox" data-pick="${field}" value="${it.serial}" ${picked.includes(it.serial)?'checked':''}>
      <span>${esc(it.name)} ${it.art!=null?' · '+it.x+', '+it.y+' · #'+it.serial:''}</span></label>`).join('')}</div>
      ${field==='targets'&&this.book.truncated?'<small>Showing the first 256 decorations, including all bound targets.</small>':''}</details>`;
  }
  preview() {
    const $=selector=>this.root.querySelector(selector);
    const b=this.book, r=this.rule;
    $('[data-hour]').textContent=pad(this.hour)+':00';
    if ($('[data-distance]')) $('[data-distance]').textContent=this.distance+' tiles';
    const form=types[r.effect].forms[r.form];
    const check=(hour)=>{
      const state=r.after&&!this.simSeal?'Waiting for seal':forecast(r,hour,this.invited,this.distance,b.fullMoon);
      return r.trigger&&!this.simSignal&&state===form?'Waiting · '+signals[r.trigger.type]:state;
    };
    const outcome=check(this.hour);
    const hours=$('.ab-hours');
    if (!hours.children.length) {
      for (let i=0;i<24;i++) {
        const button=document.createElement('button');
        button.dataset.hourSlot=String(i);
        button.textContent=i%6===0?pad(i):'';
        hours.append(button);
      }
    }
    for (const [i,button] of Array.from(hours.children).entries()) {
      const result=check(i);
      button.classList.toggle('ab-lit',result===form);
      button.setAttribute('aria-pressed',String(i===this.hour));
      button.title=pad(i)+':00 · '+result;
      button.setAttribute('aria-label',button.title);
    }
    if ($('[data-tune]')) $('[data-tune]').textContent='[playinstrument '+r.trigger.value.toUpperCase();
    $('[data-outcome]').textContent=outcome;
    this.root.dataset.phase=this.hour>=6&&this.hour<18?'day':'night';
    const missing=this.rules.find(row=>row.enabled&&row.effect!=='veil'&&!row.targets.length);
    const invalid=this.rules.some(row=>!row.name.trim()||row.when==='hours'&&row.start===row.end);
    const blocked=this.rules.some((row,i)=>row.after && (row.after>i || !this.rules[row.after-1]?.trial
      || (row.enabled&&!this.rules[row.after-1].enabled)));
    const broken=this.rules.some(row=>row.enabled&&row.passage&&((!row.after&&row.form!=='moongate')||
      !destinations(b,row).some(it=>it.serial===row.passage)));
    const incomplete=this.rules.some(({trial})=>trial && (!trial.question.trim() || trial.choices.some(v=>!v.trim())
      || new Set(trial.choices.map(v=>v.trim().toLowerCase())).size!==3));
    const reason=!b.houseId?'Practice only. Own a house to bind enchantments.':invalid?'Check the rule name and hours.':
      this.rules.some(row=>signalInvalid(row,b))?'Check the sensor, phrase or score. Use 2–8 notes from A to G.':
      this.rules.some(row=>door(row.form)&&(!row.trigger||row.targets.length!==1))?'Choose one door and an activation signal.':
      this.rules.some(row=>row.form==='moongate'&&!row.passage)?'Choose an arrival marker.':
      this.rules.some(row=>(row.form==='painting'||scene(row.form))&&(!row.exhibits?.length||row.exhibits.some(id=>row.targets.includes(id))))?
        'Select gallery exhibits separate from the painting.':
      blocked?'Move the required trial above its linked rule and activate it.':
      broken?'Choose one guide and a separate aligned arrival marker.':
      incomplete?'Each trial needs a question and three different answers.':
      missing?'Choose locked decorations for '+missing.name+'.':'';
    $('[role=status]').textContent=this.notice||reason||(this.dirty?'Unbound changes · only this property will change.':'Shard time · '+pad(b.hour)+':00');
    $('[data-action=bind]').disabled=this.pending||!this.dirty||!!reason;
  }
  input(el) {
    if (el.hasAttribute('data-variation')) this.variation=el.value;
    if(this.page!=='wards') return;
    if (el.dataset.sim) {
      if (el.dataset.sim==='visitor') this.invited=el.value==='member';
      else if (el.dataset.sim==='seal') this.simSeal=el.checked;
      else if (el.dataset.sim==='signal') this.simSignal=el.checked;
      else this[el.dataset.sim]=el.valueAsNumber;
    } else if (el.dataset.field==='signal-text') {
      this.mark();this.rule.trigger.value=el.value;
    } else if (el.dataset.trial!=null) {
      this.mark();
      const key=el.dataset.trial;
      if (['0','1','2'].includes(key)) this.rule.trial.choices[Number(key)]=el.value;
      else this.rule.trial[key]=el.value;
    } else if (['name','greeting','radius'].includes(el.dataset.field)) {
      this.mark();
      this.rule[el.dataset.field]=el.type==='range'?el.valueAsNumber:el.value;
      if (el.dataset.field==='radius') el.previousElementSibling.textContent='Proximity · '+el.value+' tiles';
      if (el.dataset.field==='name') this.root.querySelector('.ab-list [aria-pressed=true] span').firstChild.textContent=el.value||'Untitled';
    }
    this.preview();
  }
  change(el) {
    if (this.pending) return;
    if (el.hasAttribute('data-schools')) {
      this.schoolFilter=el.value;
      this.variation=''; this.render(); return;
    }
    const field=el.dataset.field;
    if (field==='home') {
      if (this.confirmDiscard()) this.request('ward-book',{houseId:Number(el.value)});
      else this.render();
      return;
    }
    if (el.dataset.pick) {
      const key=el.dataset.pick, serial=Number(el.value);
      const picked=this.rule[key]??[];
      if (el.checked && picked.length >= (key==='guests'?24:12)) {
        el.checked=false;this.notice='Selection limit reached.';this.preview();return;
      }
      this.mark();
      this.rule[key]=el.checked?[...picked,serial]:picked.filter(s=>s!==serial);
      if (key==='exhibits' && scene(this.rule.form)) {
        if (!this.rule.exhibits.includes(this.rule.camera)) this.rule.camera=this.rule.exhibits[0];
        this.render();
        const group=this.root.querySelector('[data-pick="exhibits"]')?.closest('details');
        if (group) group.open=true;
        return;
      }
      if (key==='targets' && door(this.rule.form) && el.checked) {
        this.rule.targets=[serial]; this.render();return;
      }
      if (key==='targets'&&(this.rule.form==='moongate'||this.rule.after&&this.rule.effect==='awaken')&&this.book.passages) {
        this.render();return;
      }
      el.closest('details').querySelector('summary').textContent=(key==='targets'?(door(this.rule.form)?'House door':'Locked decorations'):key==='exhibits'?'Gallery exhibits':'Invited friends')+' · '+this.rule[key].length+' selected';
      this.preview();return;
    }
    if (!field) return;
    this.mark();
    if (field==='signal-text') return;
    if (field==='signal') {
      const type=el.value, anchor=this.rule.trigger?.anchor??this.rule.targets[0]??this.book.decorations[0]?.serial??0;
      if (type==='none') delete this.rule.trigger;
      else this.rule.trigger={type,anchor,seconds:30,...(type==='phrase'?{value:'Lux aeterna'}:
        type==='melody'?{value:'CEG'}:type==='circle'?{voices:2}:{})};
      this.simSignal=false;this.render();return;
    }
    if (['sensor','duration','people'].includes(field)) {
      this.rule.trigger[{sensor:'anchor',duration:'seconds',people:'voices'}[field]]=Number(el.value);
      this.preview();return;
    }
    if (field==='form') {
      const r=this.rule, form=el.value;
      if (door(r.form)!==door(form)) r.targets=[];
      if (door(form)) {
        r.trigger??={type:form==='shelf'?'phrase':'melody',value:form==='shelf'?'Open sesame':'CEG',
          seconds:30,anchor:this.book.decorations[0]?.serial??0};
        r.when='always';r.hue=0;
      }
      if (form==='garden') { r.hue=0; r.when='always'; }
      if (form==='moongate') r.when='full';
      else if (r.form==='moongate') { delete r.passage; r.when='always'; }
      if (scene(form)) { r.camera??=r.exhibits?.[0]; r.radiusTiles??=2; }
      else { delete r.camera; delete r.radiusTiles; }
      if (form==='memory' || !scene(form)) delete r.architecture;
      if (form!=='memory') { delete r.frame; delete r.recapture; }
      if (form==='painting'||scene(form)) this.rule.exhibits??=[];
      else delete this.rule.exhibits;
    }
    if (field==='trial') {
      if (!el.checked && this.rules.some(row=>row.after===this.index+1)) {
        this.notice='Unlink the dependent rules first.';
      } else if (el.checked) this.rule.trial=academyTrial();
      else delete this.rule.trial;
      this.render();return;
    }
    if (field==='correct'||field==='voices') {
      this.rule.trial[field]=Number(el.value);
      this.preview();return;
    }
    if (field==='after') {
      this.rule.after=Number(el.value);this.simSeal=false;
      if (!this.rule.after && this.rule.form!=='moongate') delete this.rule.passage;
      this.render();return;
    }
    if (field==='passage') {
      if (Number(el.value)) this.rule.passage=Number(el.value);
      else delete this.rule.passage;
      this.render();return;
    }
    this.rule[field]=el.type==='checkbox'?el.checked:['start','end','radius','radiusTiles','camera'].includes(field)?Number(el.value):el.value;
    if (el.type==='text' || ['name','greeting','radius'].includes(field)) return;
    this.render();
  }
  action(button) {
    if (!button||button.disabled||this.pending) return;
    const {index,effect,hue,action}=button.dataset;
    if (button.dataset.hourSlot!==undefined) {
      this.hour=Number(button.dataset.hourSlot);
      this.root.querySelector('[data-sim=hour]').value=String(this.hour);
      this.preview(); return;
    }
    if (action==='sell'&&this.sell) {
      const field=this.root.querySelector('[data-price]');
      if (!field.reportValidity() || !Number.isSafeInteger(field.valueAsNumber)) return;
      if (this.confirmDiscard()) this.sell(field.valueAsNumber);
      return;
    }
    if (action==='binding') {
      this.binding={...this.library.codex.binding};
      this.notice=''; this.render();return;
    }
    if (this.binding) {
      const {cover,seal}=button.dataset;
      if (cover||seal) {
        if (cover) this.binding.cover=cover;
        if (seal) this.binding.seal=seal;
        this.render();
        this.root.querySelector(cover?'[data-cover][aria-pressed=true]':'[data-seal][aria-pressed=true]')?.focus();
        return;
      }
      if (action==='impress') {
        this.request('save',{codexAction:'binding',cover:this.binding.cover,seal:this.binding.seal});return;
      }
      this.binding=null;
    }
    if (action==='edition') {
      const allow=!this.pages.find(row=>row.spellId===this.selected)?.studyAllowed;
      if (!globalThis.confirm(allow?
        'Publish a new study edition? Anyone who learns it can copy the recipe, publish variations and sell them. This permission is permanent for this edition.':
        'Publish a new private edition? Previous study editions keep their permissions.')) return;
      this.request('save',{codexAction:'edition',spellId:this.selected,allow});return;
    }
    if (action==='study') {
      this.request('save',{codexAction:'study',spellId:this.selected,name:this.variation??''});return;
    }
    if (action==='spells'||action==='wards') {
      this.page=action; this.notice=''; this.error=false; this.render();return;
    }
    if (button.dataset.id) {
      this.selected=Number(button.dataset.id); this.variation=''; this.notice=''; this.error=false; this.render();return;
    }
    if (action==='cast'&&!this.confirmDiscard()) return;
    if (action==='cast'||action==='scribe') {
      this.request(action==='cast'?'codex-cast':'scribe',{spellId:this.selected,sourceSerial:this.library.sourceSerial});return;
    }
    if (action==='graph'||action==='edit'||action==='create'||button.dataset.template!==undefined) {
      const draft=action==='edit'?this.library.drafts.find(row=>row.spellId===this.selected)
        :action==='create'?null:templateForShard(Number(button.dataset.template),this.library.catalog);
      this.root.close(); this.graph(draft);return;
    }
    if (action==='close') { this.exit();return; }
    if (action==='refresh') {
      if (this.confirmDiscard()) this.request('ward-book',this.book.houseId?{houseId:this.book.houseId}:{});
      return;
    }
    if (action==='plan' && this.rules.length) { editWardPlan(this);return; }
    if (action==='bind') {
      if (this.book.seals && !globalThis.confirm('Changing the enchantments resets all visitor seals in this house. Bind changes?')) return;
      this.request('ward-bind',{houseId:this.book.houseId,revision:this.book.revision,rules:this.rules});
      return;
    }
    if ((action==='delete'||effect&&effect!=='awaken') && this.rules.some(row=>row.after===this.index+1)) {
      this.notice='Unlink the dependent rules first.';this.preview();return;
    }
    if (index!==undefined) this.index=Number(index);
    else if (action==='academy') {
      const guardian=createRule(), reward=createRule('change');
      guardian.trial=academyTrial();
      guardian.name='The echo at the gate';
      guardian.greeting='Come closer. I hold the first seal.';
      guardian.targets=this.book.decorations.filter(it=>!this.rules.some(row=>row.targets.includes(it.serial))).slice(0,1).map(it=>it.serial);
      reward.name='Beacon of the initiate';reward.when='always';reward.after=this.rules.length+1;
      reward.targets=[...guardian.targets];
      this.index=this.rules.length;
      this.rules.push(guardian,reward);this.mark();
      this.notice='Choose a guardian and a beacon. After the trial, only those with a seal see the light.';
    }
    else if (effect) {
      if (this.rule.effect===effect && this.rules.length) return;
      this.mark();
      const last=this.rule;
      const next=createRule(effect);
      if (last.name!==types[last.effect].title) next.name=last.name;
      if (effect!=='veil' && !door(last.form)) next.targets=last.targets;
      if (effect!=='veil' && last.after) next.after=last.after;
      if (effect!=='veil' && last.trigger) next.trigger=last.trigger;
      next.enabled=last.enabled;
      this.rules[this.index]=next;
    } else if (hue!==undefined) {
      this.mark();this.rule.hue=Number(hue);
    } else if (action==='new') {
      this.rules.push(createRule());this.index=this.rules.length-1;this.mark();
    } else if (action==='delete') {
      this.rules.splice(this.index,1);this.index=Math.max(0,this.index-1);
      for (const row of this.rules) if (row.after>this.index+1) row.after--;
      this.scratch=createRule();this.dirty=true;this.notice='';
    } else if (action==='up'||action==='down') {
      const next=this.index+(action==='up'?-1:1);
      for (const row of this.rules) {
        if (row.after===this.index+1) row.after=next+1;
        else if (row.after===next+1) row.after=this.index+1;
      }
      this.mark();[this.rules[this.index],this.rules[next]]=[this.rules[next],this.rule];this.index=next;
    } else return;
    this.render();
    this.root.querySelector('.ab-list [aria-pressed=true]')?.scrollIntoView({block:'nearest'});
  }
}
