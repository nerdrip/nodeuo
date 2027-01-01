// Produce a standalone local report only from a complete, paid campaign.
import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import assert from 'node:assert/strict';

const dir=resolve('artifacts/audit/journey');
const data=JSON.parse(readFileSync(join(dir,'results.json'),'utf8'));
const {runs,steps,transport,profile}=data;
assert.equal(data.access,'Player');
assert(!data.failure && runs.length===154 && new Set(runs.map(q=>q.id)).size===154);
assert(data.commands?.length && data.commands.every(c=>c.access==='Player' && c.calls>0));
const kills=new Set();
const categories={gather:'Zbiórka',hunt:'Polowanie',HUNT:'Żywiołaki',COURIER:'Przesyłka',
  ESCORT:'Eskorta',TRIAL:'Próba',COLLECTION:'Kolekcja',rescue:'Ratunek'};
const counts=new Map();
const esc=value=>String(value).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
const num=n=>Number(n).toLocaleString('pl-PL');
const list=data.commands.map(c=>'<code>['+esc(c.name)+' × '+num(c.calls)+'</code>').join(' ');
const bought=runs.reduce((n,q)=>n+(q.potions??0),0);
const visits=data.bank.filter(b=>b.banker).length;
const dropped=data.bank.reduce((sum,b)=>sum+(b.dropped?.length??0),0);
const duration=ms=>Math.floor(ms/60000)+' min '+String(Math.floor(ms/1000)%60).padStart(2,'0')+' s';
function record(serials,expected) {
  assert.equal(serials.length,expected);
  for (const id of serials) {
    assert(Number.isInteger(id) && !kills.has(id),'Duplicate kill credit');
    kills.add(id);
  }
}
function evidence(r) {
  if (r.cubs) {
    assert.equal(new Set(r.cubs.map(c=>c.cub)).size,5);
    return '5 młodych w Kurak · '+r.cubs.reduce((s,c)=>s+c.lock.moves,0)+' ruchów w zamkach';
  }
  if (r.kills) {
    record(r.kills.serials,r.kills.count);
    return r.kills.kind+' × '+r.kills.count;
  }
  if (r.escort) return r.escort.name+' · '+r.escort.steps+' kroków z gościem';
  if (r.cargo) return r.cargo+' → '+r.actions[0];
  if (r.actions) return r.donation?'Przekazano eksponat':'Decyzje · '+r.actions.length;
  return r.objectives.map(o=>{
    assert(o.progress>=o.required);
    if (o.kills) record(o.kills,o.required);
    return o.target+' × '+num(o.required);
  }).join(' · ');
}
const rows=runs.map((q,i)=>{
  const r=q.receipt;
  assert(q.complete && (r.paid??r.rewards)?.length && q.payout, q.id);
  const category=r.cubs?'rescue':r.role??q.category;
  assert(categories[category]);
  counts.set(category,(counts.get(category)??0)+1);
  return '<tr data-kind="'+category+'"><td>'+String(i+1).padStart(3,'0')+'</td><td><strong>'+esc(q.title)+
    '</strong><code>'+esc(q.id)+'</code></td><td>'+categories[category]+'</td><td>'+esc(evidence(r))+
    '</td><td><span>✓</span> '+esc(q.payout)+'</td><td>'+num(q.steps.walk)+'</td><td>'+duration(q.elapsed)+'</td></tr>';
});
assert.equal(kills.size,613);
const filters=[...counts].map(([key,n])=>'<option value="'+key+'">'+categories[key]+' · '+n+'</option>');
const html= `<!doctype html>
<html lang="pl"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>NodeUO · Dziennik 154 wypraw</title>
<style>
*{box-sizing:border-box}body{margin:0;color:#16382e;background:#f7f5eb;font:16px/1.5 system-ui,sans-serif}
header{background:#123a31;color:#f7f5eb}header>div,main{max-width:1380px;margin:auto;padding:2.4rem 4vw}
h1{font:normal clamp(2.4rem,5vw,4.6rem)/1 Georgia,serif;margin:1.2rem 0}header p{max-width:75ch;color:#dfece4}
small{font-size:.77rem;letter-spacing:.14em;color:#d8bf80;font-weight:650}section{display:flex;gap:1.4rem 3.6rem;flex-wrap:wrap;margin-top:1.8rem}
section b{display:block;font:normal 2.3rem Georgia,serif;color:#f7d69e}
nav{display:flex;gap:1rem;align-items:center;flex-wrap:wrap;margin-bottom:1.5rem}
input,select{background:#fffef8;color:inherit;border:1px solid #aebcb1;border-radius:6px;padding:.7rem;font:inherit;max-width:100%}
input{flex:1;min-width:16rem}.sheet{overflow:auto}table{width:100%;border-collapse:collapse;font-size:.92rem;text-align:left}
td,th{padding:.8rem .7rem;border-bottom:1px solid #cdd7cb;vertical-align:top}th{background:#e2e8de;white-space:nowrap}
td:first-child,code{color:#536b61;font-size:.79rem}code{display:block;overflow-wrap:anywhere;min-width:10rem}
details code{display:inline-block;margin:0 .6rem .5rem 0;min-width:auto}td:nth-last-child(-n+2){text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}
span{color:#087044;font-weight:bold}tr:hover{background:#fffef8}details{margin:1rem 0 2rem;max-width:90ch}summary{cursor:pointer;font-weight:bold}
@media print{nav{display:none}.sheet{overflow:visible}td,th{padding:4px}table,code{font-size:8pt}tr{break-inside:avoid}header,header p,small,section b{color:#123a31;background:white}}
</style>
<header><div><small>NODEUO  /  CREATE WORLD ${data.version}  /  BRITAIN</small>
<h1>154 wyprawy, 154 wypłaty</h1>
<p>Jedna postać od utworzenia do ostatniej nagrody. Wojowniczka zaczęła w Britain ze statystykami STR ${profile.str}, DEX ${profile.dex} i INT ${profile.int}. Przez całą próbę miała uprawnienia Player.</p>
<section><div><b>${num(steps.walk)}</b>kroków</div><div><b>${num(kills.size)}</b>pokonanych celów</div>
<div><b>${num(transport.gate)}</b>przejść przez bramy</div><div><b>${num(transport.boat)}</b>rejsów</div><div><b>0</b>poleceń GM gracza</div></section>
</div></header>
<main><nav><input id="query" type="search" aria-label="Szukaj w raporcie" placeholder="Szukaj zadania, celu lub nagrody">
<select id="kind" aria-label="Rodzaj zadania"><option value="">Wszystkie rodzaje</option>${filters.join('')}</select>
<output id="number" aria-live="polite">154 z 154</output></nav>
<details><summary>Jak przebiegała próba</summary>
<p>Po wygenerowaniu świata test wysyłał akcje gracza do obsługi pakietów serwera w jednym procesie. Sprawdzał przyjęcie, postęp i faktyczne rozliczenie każdego zadania. Na polowaniach wykorzystał echa wyprawowe. Ta próba nie mierzy zdolności pokonania pełnych bossów rajdowych w pojedynkę.</p>
<p>Zegar gry był przyspieszony. Czas przy zadaniu obejmuje też dojście, oczekiwanie na odrodzenia i ewentualną wizytę w banku. Symulacja obejmowała otoczenie gracza, bez renderowania klienta, transmisji TCP i innych graczy.</p>
<p>Pałasz kosztował ${num(data.purchase.cost)} sztuk złota. Postać kupiła też mikstury po 80 monet za sztukę (${num(bought)} szt.). Wizyty w banku · ${num(visits)}. Torby odłożone na ziemię · ${num(dropped)}. Łączny czas gry wyniósł ${duration(data.elapsed)}.</p>
<p>Serwer zarejestrował następujące polecenia z dostępem Player, w tym działania wywołane z okien gry.</p>${list}
</details><div class="sheet"><table><thead><tr><th>Lp.</th><th>Zadanie</th><th>Rodzaj</th><th>Wykonanie</th><th>Odebrana nagroda</th><th>Kroki</th><th>Czas gry</th></tr></thead>
<tbody>${rows.join('\n')}</tbody></table></div></main>
<script>
const input=document.querySelector('#query'), kind=document.querySelector('#kind');
const rows=Array.from(document.querySelectorAll('tbody tr'));
function filter(){
  let count=0;
  const term=input.value.trim().toLowerCase();
  for(const row of rows){
    row.hidden=!!(kind.value && row.dataset.kind!==kind.value)||!row.textContent.toLowerCase().includes(term);
    if(!row.hidden) count++;
  }
  document.querySelector('#number').textContent=count+' z '+rows.length;
}
kind.addEventListener('change',filter);
input.addEventListener('input',filter);
</script></html>`;
writeFileSync(join(dir,'report.html'),html);
console.log('Verified',Object.fromEntries(counts),kills.size,'unique kills',steps);
