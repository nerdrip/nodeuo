import { assets } from '../assets/asset-manager.js';
import { staticEntry } from '../shared/tiledata.js';
import { world } from '../world/world.js';
import { skillNameFromClientIndex as skill } from '../shared/skill-ids.js';
import { cargo, compareCargo, preset, project, styles, training } from '../managers/wayfinder.js';
import {
  add, block, button, confirm, form, input, library, metric, named, note, number,
  row, select, send, signed, title,
} from './wayfinder-controls.js';

const decimal = n => (n / 10).toFixed(1);
const goods = () => cargo(world, item => String(item.name || staticEntry(assets.tiledata, item.itemId)?.name
  || 'Art ' + item.itemId).replace(/%([^/%]*)(?:\/([^%]*))?%/g, (_m, _many, one) => one ?? ''));
const filters = {
  Everything: () => true,
  Gains: item => item.diff > 0,
  Losses: item => item.diff < 0,
  'Equipment changes': item => !!item.equipped,
  'Multiple stacks': item => item.stacks > 1,
  'Several bags': item => item.bags > 1,
  Unpriced: item => !item.price,
};
const orders = {
  Name: (a,b) => a.name.localeCompare(b.name),
  Value: (a,b) => (b.value ?? 0) - (a.value ?? 0),
  'Biggest change': (a,b) => Math.abs(b.diff) - Math.abs(a.diff),
  Stacks: (a,b) => b.stacks - a.stacks,
};
function addPart(v, item) {
  const parts = v.book.recipe.parts;
  const price = item.price || v.book.prices.find(r => r.key === item.key)?.price || 0;
  let message = '';
  if (parts.some(r => r.key === item.key)) message = 'Already on this order.';
  else if (parts.length >= 12) return v.say('Maximum 12 materials in one order.');
  else {
    parts.push({ key:item.key, name:item.name, qty:1, reserve:0, price });
    v.save();
  }
  v.draw('Workshop',message);
}

export function cargoPage(v, root) {
  const bag = goods();
  const book = v.book;
  const s = book.stamps;
  const index = Math.min(v.stamp || 0, s.length-1);
  const old = s[index];
  title(root,'Cargo manifest');
  note(root,'Open your bags in game, then refresh. Counts include worn gear. Items sharing art and hue are grouped. An emptied or unseen bag can look like a loss.');
  if (!bag) {
    note(root,'Backpack unavailable. Reopen this page once your character has loaded.');
    return;
  }
  const changes = compareCargo(bag,old,book.prices);
  const band = row(root,'wf-summary');
  metric(band,'Known value',changes.value + ' g');
  metric(band,'Unpriced types',changes.missing);
  metric(band,'Value shift',signed(changes.delta));
  const elapsed = old ? Date.now() - old.at : 0;
  metric(band,'Gold / hour',elapsed >= 60000 ? signed(Math.round(changes.delta * (3600000 / elapsed))) : '—');
  const save = form(root, () => {
    if (!name.value.trim()) return v.say('Choose a name for your snapshot.');
    const current = goods();
    if (!current || current.length > 512) return v.say('Cannot record a missing pack or over 512 item types.');
    if (s.length === 5) return v.say('Remove a previous snapshot first.');
    s.unshift({ name:name.value.trim(), at:Date.now(), rows:current });
    v.stamp = v.offset = 0;
    v.change('Snapshot stored in this profile.');
  });
  const name = input(save,'Snapshot name', 'Port ' + (s.length + 1));
  send(save,'Record cargo');
  button(save,'Refresh',()=>v.draw());
  if (s.length) {
    const pick = select(save,'Compare from',s.map((t,i)=>[i,t.name + ' · ' + new Date(t.at).toLocaleString()]),index);
    pick.onchange = () => { v.stamp = +pick.value; v.offset = 0; v.draw(); };
    confirm(save,'Forget',()=>{s.splice(index,1);v.stamp = 0;v.change('Snapshot removed.');});
  }
  note(root,'Local quotes apply to both snapshots. Hourly change needs a minute of history. Market prices are not requested.');
  const find = row(root);
  const q = input(find,'Item or art/hue',v.search);
  const f = select(find,'View',named(Object.keys(filters)),v.filter);
  const sort = select(find,'Order',named(Object.keys(orders)),v.order);
  const list = add(root,'div');
  function show() {
    list.replaceChildren();
    v.search = q.value; v.filter = f.value; v.order = sort.value;
    const search = q.value.trim().toLowerCase();
    const rows = changes.changes.filter(filters[f.value])
      .filter(r => (r.name + ' ' + r.key).toLowerCase().includes(search)).sort(orders[sort.value]);
    const pages = Math.ceil(rows.length/8);
    const page = Math.max(0, Math.min(v.offset ?? 0,pages-1));
    if (!rows.length) note(list,'Nothing matches. Check open bags or change the view.');
    if (pages > 1) {
      const nav = row(list);
      button(nav,'Previous',()=>{v.offset = page-1;show();}).disabled = !page;
      note(nav,(page+1)+' / '+pages);
      button(nav,'Next',()=>{v.offset = page+1;show();}).disabled = page+1 === pages;
    }
    for (const item of rows.slice(page*8,(page+1)*8)) {
      const fields = form(list, () => {
        if (book.prices.length >= 256 && !item.price && +price.value) return v.say('Clear an old price first.');
        book.prices = book.prices.filter(p => p.key !== item.key);
        if (+price.value) book.prices.unshift({key:item.key, price:+price.value});
        v.change(+price.value ? 'Updated local value.' : 'Quote removed.');
      });
      fields.classList.add('wf-line');
      const info = add(fields,'div','','wf-grow');
      add(info,'strong',item.name + ' × ' + item.count + (old ? ' (' + signed(item.diff) + ')' : ''));
      add(info,'small',item.key + ' · ' + item.stacks + ' stacks · ' + item.bags + ' bags · ' + item.worn + ' worn' +
        (item.equipped ? ' (' + signed(item.equipped) + ')' : '') + (item.price ? ' · ' + item.value + ' g' : ''));
      const price = number(fields,'Unit price',item.price ?? 0,0,999999);
      price.setAttribute('aria-label','Unit price · '+item.name);
      send(fields,'Quote',false);
      button(fields,'Use in order',()=>addPart(v,item));
    }
  }
  q.oninput = f.onchange = sort.onchange = () => { v.offset=0;show(); };
  show();
}

export function workshop(v,root) {
  const recipe = v.book.recipe;
  const bag = goods();
  const result = project(recipe, bag ?? []);
  title(root,recipe.name || 'Workshop order');
  if (recipe.parts.length) {
    const panel = block(root);
    const band = row(panel);
    metric(band,'Units out',result.units);
    metric(band,'Batches in pack',bag ? result.possible : '—');
    metric(band,'Buy missing',bag ? result.purchase + ' g' : '—');
    metric(band,'Break-even',result.breakEven + ' g / unit');
    metric(band,'Net',signed(result.profit) + ' g');
    note(panel,'Full cost ' + result.cost + ' g · proceeds after fee ' + result.income + ' g.');
    if (bag) note(panel,'Limiting materials · ' + result.parts.filter(p => p.batches===result.possible).map(p=>p.name).join(' · '));
    if (result.parts.some(p=>!p.price)) note(panel,'Unpriced materials count as free in this estimate.');
  } else note(root,'Choose an item from Cargo or add its numeric art and hue here. Enter cost per material and a selling price for the finished product.');
  const settings = form(root, () => {
    Object.assign(recipe,{ batches:+batches.value, yield:+units.value, fee:+fee.value, overhead:+cost.value, price:+price.value });
    v.change('Recalculated order.');
  });
  const batches = number(settings,'Batches',recipe.batches,1,999);
  const units = number(settings,'Units / batch',recipe.yield,1,9999);
  const cost = number(settings,'Labour / batch',recipe.overhead,0,999999);
  const price = number(settings,'Sale / unit',recipe.price,0,999999);
  const fee = number(settings,'Fee %',recipe.fee,0,99);
  send(settings,'Calculate');
  const options = row(root);
  button(options,'Refresh bag',()=>v.draw());
  if (bag && result.possible) button(options,'Use available',()=>{
    recipe.batches = Math.min(999,result.possible);
    v.change('Sized to available batches, up to 999.');
  });
  if (recipe.parts.length) confirm(options,'Reset order',()=>{
    v.book.recipe = {name:'',batches:1,yield:1,fee:0,price:0,overhead:0,parts:[]};
    v.change();
  });
  note(root,'Estimates use loaded pack contents only. Reserves protect existing stock. The fee applies to the whole sale. Apply each row before saving.');
  for (const [i,p] of result.parts.entries()) {
    const box = block(root);
    add(box,'strong',p.name + ' · ' + p.key);
    if (bag) note(box,'Need ' + p.need + ' · available ' + p.free + ' · buy ' + p.buy +
      ' for ' + p.buy*p.price + ' g · left after order ' + p.left);
    const entry = form(box,()=>{
      Object.assign(recipe.parts[i],{qty:+qty.value, reserve:+reserve.value, price:+unit.value});
      v.change('Material updated.');
    });
    const qty = number(entry,'Per batch',p.qty,1,9999);
    const reserve = number(entry,'Reserve',p.reserve,0,99999);
    const unit = number(entry,'Cost / unit',p.price,0,999999);
    send(entry,'Apply',false);
    button(entry,'Remove',()=>{recipe.parts.splice(i,1);v.change();});
  }
  const material = form(root,()=>{
    const key = (+art.value)+'/'+(+hue.value);
    addPart(v,{ key,name:label.value.trim() || bag?.find(r=>r.key===key)?.name || 'Art ' + art.value });
  });
  const label = input(material,'Material');
  const art = number(material,'Art ID','',1);
  const hue = number(material,'Hue',0);
  send(material,'Add material',false);
  library(v,root,'recipe','orders','Order');
}

export function trainingPage(v,root) {
  const plan = v.book.course;
  const goals = plan.goals;
  title(root,plan.name || 'Training blueprint');
  const summary = block(root);
  const start = row(root);
  const presetMenu = select(start,'Templates',named(Object.keys(styles)));
  confirm(start,'Use template',()=>{
    v.book.course = preset(presetMenu.value); v.change();
  });
  if (goals.length) confirm(start,'Clear targets',()=>{plan.goals=[];v.change();});
  const capRow = form(root,()=>{plan.cap=Math.round(+cap.value*10);v.change();});
  const cap = number(capRow,'Total cap',decimal(plan.cap),.1,10000,.1);
  send(capRow,'Set budget',false);
  const addTarget = form(root,()=>{
    const id = +choice.value;
    const t = Math.round(+goal.value *10);
    const existed = goals.find(r=>r.id===id);
    if (existed) existed.target = t;
    else goals.push({id,target:t});
    v.change();
  });
  const entries = Array.from({length:58},(_,i)=>[i,skill(i)]).sort((a,b)=>a[1].localeCompare(b[1]));
  const choice = select(addTarget,'Skill',entries);
  const goal = number(addTarget,'Base target',100,0,6553.5,.1);
  send(addTarget,'Set target');
  library(v,root,'course','builds','Build');
  const lines = add(root,'div');
  v.onSkills = () => {
    summary.replaceChildren();
    lines.replaceChildren();
    const result = training(plan,v.skills,v.snapshot);
    const band = row(summary);
    metric(band,'Target total',decimal(result.planned));
    metric(band,'Plan balance',decimal(plan.cap-result.planned));
    metric(band,'All skills left', result.free == null ? '—' : decimal(result.free));
    metric(band,'Progress',result.percent==null?'—':result.percent+'%');
    if (!v.snapshot) note(summary,'Open Skills in game after first opening Wayfinder. Missing readings stay blank.');
    else note(summary,'All skills left includes unplanned base skills. Negative means over budget. Only the listed goals are replaced.');
    if (result.lines.some(line=>line.gap!=null)) {
      note(summary,'Known increases ' + decimal(result.gain) + ' · releases ' + decimal(result.release) +
        (result.next ? ' · nearest training goal ' + skill(result.next.id) : ''));
    }
    if (!goals.length) note(lines,'Create a personal plan or load a template. All changes stay local. Skills and locks in game are untouched.');
    else note(lines,'Check status against the server. Legacy data may default to a 100.0 cap. Changes here never affect server locks.');
    for (const g of result.lines) {
      const line = row(lines,'wf-line');
      const left = add(line,'div','','wf-grow');
      add(left,'strong',skill(g.id)+' · '+decimal(g.target)+' · '+g.status);
      if (g.gap!=null) {
        add(left,'small','Base '+decimal(g.base)+' · current '+decimal(g.value)+' · cap '+decimal(g.cap)+
          ' · gap '+signed(g.gap / 10)+(g.gap>0?' · next '+decimal(g.step):''));
        const progress = add(left,'progress');
        progress.max = Math.max(g.target,1); progress.value = g.target ? Math.min(g.target,g.base) : 1;
        progress.setAttribute('aria-label',skill(g.id)+' attained');
      }
      button(line,'Edit',()=>{choice.value = String(g.id);goal.value=decimal(g.target);goal.focus();});
      button(line,'Drop',()=>{plan.goals=goals.filter(x=>x.id!==g.id);v.change();});
    }
    if (v.book.builds.length && v.snapshot) {
      title(lines,'Compare saved builds');
      const costs = v.book.builds.map(plan=>({ name:plan.name,...training(plan,v.skills,true) }));
      for (const c of costs.sort((a,b)=>a.gain-b.gain)) {
        note(lines,c.name+' · '+(c.lines.some(l=>l.gap==null)?'Partial readings · ':'')+
          decimal(c.gain)+' to gain · '+decimal(c.release)+' to release · '+decimal(c.free)+' free');
      }
    }
  };
  v.onSkills();
}
