// Both the definition editor and the body explorer render one bounded strip.
// The browser seeks and mirrors it locally without a request per frame.
window.createNpcMotion = function createNpcMotion(options) {
  'use strict';
  const {request,baseUrl,onMode}=options;
  const $=id=>document.getElementById(id);
  const modes=$('modes'), controls=$('motion'), stage=$('illustration'), status=$('clipSource');
  const action=$('action'), facing=$('direction'), phase=$('phase'), play=$('play');
  const titles={classic:'Classic',originals:'Originals',custom:'Custom'};
  const angles=['Front','Front ¾','Side','Back ¾','Back','Back ¾ ↔','Side ↔','Front ¾ ↔'];
  const names={
    high:{0:'Walk',1:'Idle',2:'Death',3:'Death',4:'Attack',5:'Attack',6:'Attack',12:'Cast',13:'Hit',19:'Fly'},
    low:{0:'Walk',1:'Run',2:'Idle',5:'Attack',6:'Attack',7:'Attack',8:'Death',12:'Death'},
    uop:{22:'Walk',23:'Run',25:'Idle',2:'Death',3:'Death',4:'Attack',13:'Hit'},
    people:{0:'Walk',1:'Walk armed',2:'Run',3:'Run armed',4:'Idle',5:'Fidget',6:'Fidget',7:'Guard',8:'Guard',
      9:'Attack',10:'Attack',11:'Attack',12:'Attack',13:'Attack',14:'Attack',15:'Combat walk',16:'Cast',17:'Cast',
      18:'Bow shot',19:'Crossbow',20:'Hit',21:'Death',22:'Death',23:'Ride',24:'Gallop',25:'Mounted idle'},
  };
  let subject, banks, timer, tick, pending, image, serial=0, frames=0, mode, choice, heading=0;
  let playing=!window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const select=(select,values,current)=>{
    select.replaceChildren(...values.map(([id,text])=>new window.Option(text,id)));
    if (values.some(([id])=>id===current)) select.value=String(current);
    return Number(select.value);
  };
  function seek(value) {
    if (!image) return;
    phase.value=value;
    image.style.transform='translateX('+(-100*value/frames)+'%)';
    $('frame').value=(value+1)+' / '+frames;
  }
  function playback() {
    clearInterval(tick);
    const active=playing && frames>1 && image;
    play.ariaLabel=active?'Pause':'Play';
    play.textContent=active?'Ⅱ':'▶';
    phase.disabled=play.disabled=!image || frames<2;
    if (active && !document.hidden) tick=setInterval(()=>seek((Number(phase.value)+1)%frames),115);
  }
  function clear() {
    serial++;
    clearTimeout(timer);
    if (pending) {
      pending.onload=pending.onerror=null;
      pending.removeAttribute('src');
      pending=null;
    }
    image=null;
    frames=0;
    phase.value=0;
    $('frame').value='';
    playback();
  }
  function message(text) {
    const p=document.createElement('p');
    p.className='note'; p.textContent=text;
    stage.replaceChildren(p);
  }
  function reset() {
    clear();
    subject=banks=choice=undefined;
    heading=0;
    controls.hidden=true;
    modes.hidden=true;
    modes.replaceChildren();
  }
  function showClip(warning='') {
    clear();
    const id=serial, bank=banks[mode];
    const groups=bank.actions.map(({group})=>[group,(names[bank.family]?.[group] ?? 'Action')+' · '+group]);
    // Many creatures have just one idle frame. Start them walking to
    // demonstrate the animation, with Idle still available for comparison.
    const walk=bank.actions.find(row=>names[bank.family]?.[row.group]==='Walk' && row.directions[0]>1);
    choice=select(action,groups,bank.actions.some(row=>row.group===choice)?choice:(walk?.group??bank.idle));
    const directions=bank.actions.find(row=>row.group===choice).directions;
    const source=d=>directions[d]?d:Math.min(d,8-d);
    const options=angles.flatMap((angle,d)=>directions[source(d)]?[[d,angle]]:[]);
    heading=select(facing,options,heading);
    const direction=source(heading), count=directions[direction];
    const {body,definition,hue,exploring}=subject;
    const query=new URLSearchParams({body,mode,action:choice,direction,hue});
    if (definition) query.set('definition',definition);
    if (exploring) history.replaceState(null,'','?'+new URLSearchParams({body,mode,action:choice,direction:heading,hue}));
    for (const button of modes.children) button.setAttribute('aria-pressed',String(button.dataset.mode===mode));
    const details=[titles[mode],bank.name,bank.resolved!==body?'Body '+bank.resolved:null].filter(Boolean).join(' · ');
    status.classList.toggle('warning',!!warning);
    status.textContent=warning?warning+' '+details:details;
    message('Preparing animation…');
    timer=setTimeout(()=>{
      const img=pending=new Image();
      img.alt=titles[mode]+' · '+action.selectedOptions[0].text+' · '+facing.selectedOptions[0].text;
      img.className=mode==='classic'?'sprite':'';
      img.onerror=()=>{
        if(id!==serial) return;
        pending=null;
        if(!warning && mode!=='classic' && banks.classic) {
          const missing=titles[mode];
          mode='classic';
          showClip(missing+' clip unavailable. Showing');
        } else message('Animation unavailable. Try another action or facing.');
      };
      img.onload=()=>{
        if(id!==serial) return;
        pending=null;
        const crop=document.createElement('div'), ratio=img.naturalWidth/count/img.naturalHeight;
        crop.className='clip'+(heading!==direction?' mirror':'');
        crop.style.width='min(88cqw,'+(88*ratio)+'cqh)';
        crop.style.aspectRatio=String(ratio);
        img.style.width=(100*count)+'%';
        crop.append(img);
        stage.replaceChildren(crop);
        frames=count;
        phase.max=count-1;
        image=img;
        seek(0);
        playback();
      };
      img.src=baseUrl+'clip?'+query;
    },90);
  }
  function show(next) {
    const same=subject?.body===next.body && subject?.definition===next.definition && subject?.exploring===next.exploring;
    if (same && subject.hue===next.hue) return;
    subject=next;
    if (same && banks && mode) return showClip();
    clear();
    banks=null;
    controls.hidden=modes.hidden=true;
    modes.replaceChildren();
    message('Loading animation groups…');
    const id=serial;
    timer=setTimeout(async()=>{
      const {body,definition,preferred,exploring,hasPack}=next;
      const query=new URLSearchParams({body});
      if (definition) query.set('definition',definition);
      try {
        const data=await request(baseUrl+'animations?'+query);
        if(id!==serial) return;
        const available=Object.keys(data).filter(key=>Object.hasOwn(titles,key));
        if(!available.length) return message('No animation is installed for body '+body+'.');
        banks=data;
        const preferredSource=!exploring && data.custom ? 'custom' : preferred || 'originals';
        mode=available.includes(preferredSource)?preferredSource:available[0];
        modes.replaceChildren(...(available.length>1?available:[]).map(key=>{
          const button=document.createElement('button');
          button.dataset.mode=key;
          button.textContent=titles[key];
          return button;
        }));
        modes.hidden=available.length<2;
        controls.hidden=false;
        choice=next.action;
        heading=next.direction??0;
        showClip(hasPack && preferredSource==='originals' && !banks.originals?'No Originals animation for this body. Showing':'');
      } catch {
        if(id===serial) message('Could not load this body. Refresh the catalogue to retry.');
      }
    },90);
  }
  action.onchange=()=>{ choice=Number(action.value); showClip(); };
  facing.onchange=()=>{ heading=Number(facing.value); showClip(); };
  phase.oninput=()=>{ playing=false; playback(); seek(Number(phase.value)); };
  play.onclick=()=>{ playing=!playing; playback(); };
  document.addEventListener('visibilitychange',playback);
  function switchMode(value) {
    if (!banks?.[value] || mode===value) return;
    mode=value;
    if(value!=='custom') onMode(value);
    showClip();
  }
  return {show,reset,switchMode};
};
