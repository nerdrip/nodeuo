// Run after createworld-cycle.mjs, puzzle-studio-browser.mjs,
// puzzle-trails-browser.mjs and chronicles-browser.mjs. The resulting Polish report works offline.
import { readFile,writeFile,mkdir } from 'node:fs/promises';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import { openPuzzleLibrary } from '../../apps/scripts/src/_puzzle-library.js';

const read = file => readFile(file,'utf8');
const out='artifacts/puzzle-trails';
const audit='artifacts/audit/';
const cycle=JSON.parse(await read(audit+'createworld/cycle.json'));
const play=JSON.parse(await read(audit+'puzzle-trails/report.json'));
const [first,repair,restore]=cycle.flatMap(g=>g.runs);
assert(first.status.populated && cycle[1].boot.populated);
for (const run of [first,repair,restore]) {
  assert(run.ok && run.persistence.saved && run.report.fullWorldRun);
  assert.equal(run.report.failed,0);
}
assert.equal(repair.report.added,0);
assert.equal(restore.report.added,0);
const field=JSON.parse(await read(audit+'chronicles/report.json'));
assert.deepEqual(field.errors,[]);
assert(!field.partial && field.checks.fireIslandRoundTrip && field.checks.lunaRoundTrip);
assert(field.checks.emberMoveAndReset && field.report.every(r=>!r.clipped.length));
assert.equal(field.checks.gatherAndTurnIn,'token-of-love');
assert.equal(field.checks.hunt.credit,'1/50');
assert.deepEqual(play.errors,[]);
assert(play.report.some(r=>r.name==='ending'));
assert(play.report.every(r=>!r.clipped.length));
const publicTrail=openPuzzleLibrary().trails().find(t=>t.id==='tide-forgot' && !t.secret);
assert.deepEqual(publicTrail.stages.map(s=>s.kind),['lights','slide','order']);
const captures = [
  ['chronicles/01-board','Britain · tablica zleceń'],
  ['chronicles/02-fieldwork','Kroniki · prace terenowe'],
  ['chronicles/05-bounties','Kroniki · polowania'],
  ['chronicles/03-secrets','Sekrety · osiem przejść'],
  ['chronicles/03b-compass','Britain · wybór wyprawy'],
  ['chronicles/04-embers','Malas · świetlny krzyż'],
  ['chronicles/06-search','Praca terenowa · skrytka złodzieja'],
  ['chronicles/07-payout','Kroniki · odbiór nagrody'],
  ['chronicles/08-hunt','Łowiska · walka na Trammel'],
  ['chronicles/09-credit','Łowiska · pierwszy zaliczony przeciwnik'],
  ['puzzle-studio/lanterns','Edytor · próba świateł'],
  ['puzzle-studio/map','Edytor · wybór miejsca na mapie'],
  ['puzzle-studio/sliding','Edytor · przesuwane płytki'],
  ['puzzle-studio/sequence','Edytor · kolejność znaków'],
  ['puzzle-trails/lights','Gra · latarnia'],
  ['puzzle-trails/slide','Gra · księga pilota'],
  ['puzzle-trails/order','Gra · dziennik pokładowy'],
  ['puzzle-trails/standard','Gra · standardowe okno UO'],
];
const seed = first.report.stages.find(s=>s.id==='RuntimeLandmarks');
const added = id=>seed.seeds.find(s=>s.id===id).added;
assert.equal(added('puzzle-trails'),openPuzzleLibrary().trails().flatMap(t=>t.stages).length);
// Use the very same routes and payouts the running server presented to the administrator.
// Reveal only the first post of a story. Further clues belong in the adventure itself.
const sources=JSON.parse(await read('docs/game-systems/quest-import-sources.json'));
const imports=cycle[0].adventures.map(({id,title,payout,category,sites,reason})=>{
  assert(!reason && payout && sites.length,id);
  const entry=sources.quests.find(item=>item.id===id);
  if (entry) {
    assert.equal(entry.needsReview.length,0);
    assert.equal(entry.objectives.length,sites.length);
    entry.objectives.forEach((obj,i)=>{
      const point=sites[i];
      assert.equal(obj.type,point.target,id);
      assert.equal(obj.qty,point.count,id);
      assert(sources.sources[obj.key].evidence.some(e=>e.map===point.map && e.x===point.x && e.y===point.y),id);
    });
  }
  return {id,title,payout,category,sites:entry ? sites : sites.slice(0,1)};
}).sort((a,b)=>a.title.localeCompare(b.title,'en'));
assert.equal(imports.length,154);
assert.equal(cycle[0].quests.archived,0);
const data={imports,stages:publicTrail.stages,version:first.status.appliedVersion,counts:first.status,
  checks:[first.status,repair.status,cycle[1].boot,restore.status],
  quests:{...cycle[0].quests,actors:first.report.stages.find(s=>s.id==='QuestNPCs').added,
    finds:added('import-sources'),grounds:added('import-hunts'),secrets:added('eight-secrets'),
    visits:added('quest-visits'),sites:added('quest-discoveries'),puzzles:added('puzzle-trails'),encounters:added('quest-encounters')},
  audit:first.report.stages.map(s=>[s.id,s.added]),captures:[]};
for (const [image,label] of captures) {
  const img=await sharp(audit+image+'.png').webp({quality:90}).toBuffer();
  data.captures.push([label,'data:image/webp;base64,'+img.toString('base64')]);
}
const art=await readFile('apps/client/public/custom/ventures/puzzles.webp');
const rules=(await read('apps/scripts/src/_puzzle-engine.js')).replace(/^export /gm,'');
assert(!rules.includes('</script>'));
const html=(await read('tools/audit/puzzle-report.html'))
  .replace('ARTWORK',()=>art.toString('base64'))
  .replace('/*RULES*/',()=>rules)
  .replace('/*DATA*/null',()=>JSON.stringify(data).replaceAll('<','\\u003c'));
await mkdir(out,{recursive:true});
await writeFile(out+'/Szlaki.html',html);
console.log('Offline report · '+data.captures.length+' screenshots · '+data.stages.length+' playable boards.');
