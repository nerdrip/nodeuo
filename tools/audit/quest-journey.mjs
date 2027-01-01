// Run from the repository root with extracted maps. This launches only a
// temporary loopback shard, with no inherited administrator or live save.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { basename, dirname, join, resolve } from 'node:path';

// Match the printed clues to a visible response independently of the
// server's solution table. Neither row order nor the button ID is fixed.
const answers=[
  [/hard crust/i,/small pick/i], [/fine dust/i,/brush away/i], [/coarse gravel/i,/sieve/i],
  [/runs backwards/i,/mirror/i], [/matching edges/i,/align/i], [/too shallow/i,/charcoal/i],
  [/thorny vines/i,/cut the vines/i], [/mould/i,/spoiled layer/i], [/water beads/i,/blot/i],
  [/bone splinters/i,/forceps/i], [/tendon/i,/slice through/i], [/thawing/i,/crushed ice/i],
  [/heavy sediment/i,/strain/i], [/floats on the surface/i,/skim/i], [/cracked seal/i,/replace the seal/i],
  [/twice as fast/i,/halve/i], [/below zero/i,/raise the pointer/i], [/wound backwards/i,/reverse/i],
  [/scale tips/i,/rebalance/i], [/glowing red/i,/cool/i], [/under soot/i,/scrub/i],
];

const folder=resolve('artifacts/audit/journey');
const selected=process.argv.find(a=>a.startsWith('--only='))?.slice(7) || '';
if (!process.env.NODEUO_JOURNEY_CHILD) {
  mkdirSync(folder,{recursive:true});
  const save=mkdtempSync(join(folder,'shard-'));
  const env=Object.fromEntries(Object.entries(process.env).filter(([k])=>!/^UO_|^NODE_OPTIONS$/i.test(k)));
  Object.assign(env,{NODEUO_JOURNEY_CHILD:'1',NODE_ENV:'development',UO_HOST:'127.0.0.1',
    UO_PORT:'0',UO_ALLOW_EPHEMERAL_PORT:'1',UO_SAVE_DIR:save,UO_SAVE_INTERVAL_MS:'0',
    UO_SCRIPT_WATCH:'0',UO_SCRIPT_INIT_TIMEOUT_MS:'5000'});
  try {
    const run=spawnSync(process.execPath,[fileURLToPath(import.meta.url),...process.argv.slice(2)],
      {env,stdio:'inherit',windowsHide:true});
    if (run.error) throw run.error;
    process.exitCode=run.status??1;
  } finally {
    assert.equal(dirname(save),folder);
    assert.match(basename(save),/^shard-[a-zA-Z0-9]{6}$/);
    rmSync(save,{recursive:true,force:true,maxRetries:5});
  }
} else {
  assert.equal(dirname(process.env.UO_SAVE_DIR),folder);
  assert.match(basename(process.env.UO_SAVE_DIR),/^shard-[a-zA-Z0-9]{6}$/);
  try {await audit();process.exit(0);}
  catch (e) {console.error(e.stack||e);process.exit(1);}
}

async function audit() {
  const {sharedCtx:ctx}=await import('../../apps/server/src/main.js');
  const {awaitInFlightSaves}=await import('../../apps/server/src/world/persistence.js');
  const {makePlayer}=await import('./journey-player.mjs');
  const create=ctx.commands.commands.get('createworld');
  assert.equal(ctx.world._createWorldDone,false);
  const setup=create.worldSetup();
  assert.equal(setup.quests.imports,154);
  assert.deepEqual(setup.missing,[]);
  // Provision the shard before the test account exists. No operator
  // character is created or connected.
  create.run({state:{sendSystemMessage:s=>console.log(s)},args:[],world:ctx.world});
  assert.equal(ctx.world._createWorldDone,true);
  await awaitInFlightSaves(120000);
  const beforeLogin=new Map(Array.from(ctx.commands.usage,([name,row])=>[name,row.calls]));
  const bot=await makePlayer(ctx);
  const started=Date.now();
  const report={version:setup.version,access:bot.state.account.accessLevel,starting:bot.position(),
    bank:[],profile:{str:bot.mobile.str,dex:bot.mobile.dex,int:bot.mobile.int,skills:{...bot.mobile.skills}},runs:[]};
  const output=join(folder,selected?'sample-'+process.pid+'.json':'results.json');
  function save() {
    report.steps={...bot.steps};
    report.transport={...bot.travel.stats};
    report.elapsed=Date.now()-started;
    writeFileSync(output,JSON.stringify(report,null,2)+'\n');
  }
  console.log('JOURNEY start',report.access,bot.position(),bot.inventory().map(i=>i.name));
  const pending=setup.adventures.filter(q=>!selected || selected.split(',').some(t=>[q.id,q.category,'*'].includes(t)));
  assert(pending.length,'Empty selection');
  const group=q=>q.category==='gather'?0:q.category==='hunt'?2:q.id==='pride-of-the-ambush'?3:1;
  const area=q=>q.sites[0]?.gate??q.sites[0]?.name??'';
  pending.sort((a,b)=>group(a)-group(b) || area(a).localeCompare(area(b)));
  const initial=new Set(bot.inventory().map(it=>it.serial));
  let fighting=false;
  const {bank}=await import('./journey-bank.mjs');
  try {
    for(const q of pending) {
      const row={id:q.id,title:q.title,category:q.category,payout:q.payout,from:bot.position(),start:Date.now()-started};
      report.runs.push(row);
      const previous={...bot.steps};
      console.log('JOURNEY begin',report.runs.length,q.id,bot.position(),bot.mobile.hp+' HP',bot.inventory().length+' packed');
      const deposit=await bank(bot, bot.inventory().filter(it=>!initial.has(it.serial)));
      if (deposit.deposited || deposit.dropped?.length) report.bank.push(deposit);
      if (!fighting && (q.category==='hunt' || q.sites.some(s=>s.name?.match(/elemental/i)) ||
          bot.inventory().some(it=>it.itemId===0xeed && it.amount>=95))) {
        const {prepareCombat}=await import('./journey-combat.mjs');
        report.purchase=await prepareCombat(bot);
        fighting=true;
      }
      if (q.category==='hunt' || q.sites.some(s=>s.name?.match(/elemental/i))) {
        const {restock}=await import('./journey-combat.mjs');
        const bought=await restock(bot);
        if (bought) row.potions=bought;
      }
      if (q.restored) {
        const {playStory}=await import('./journey-stories.mjs');
        row.receipt=await playStory(bot,q.id);
        assert(bot.mobile.mlQuests.find(r=>r.id===q.id)?.turnedIn);
      } else if (q.id==='pride-of-the-ambush') {
        const {rescue}=await import('./journey-rescue.mjs');
        row.receipt=await rescue(bot);
        assert(bot.mobile.mlQuests.find(r=>r.id===q.id)?.turnedIn);
      } else row.receipt=await field(bot,q,ctx.quests.getQuest(q.id).reward);
      assert.equal(bot.state.account.accessLevel,'Player');
      row.to=bot.position();
      row.elapsed=Date.now()-started-row.start;
      row.steps=Object.fromEntries(Object.keys(bot.steps).map(k=>[k,bot.steps[k]-previous[k]]));
      row.complete=true;
      console.log('JOURNEY paid',report.runs.length,q.id,row.steps.walk,'steps',row.elapsed,'ms');
      save();
    }
    assert.equal(report.runs.length,pending.length);
    if (!selected) assert.equal(new Set(report.runs.map(r=>r.id)).size,154);
    // Include nested journal dispatches, not only typed text.
    report.commands=[];
    for (const [name,stat] of ctx.commands.usage) {
      const calls=stat.calls-(beforeLogin.get(name)??0);
      if (!calls) continue;
      const access=ctx.commands.commands.get(name)?.access;
      assert.equal(access,'Player','Unexpected elevated command '+name);
      assert.equal(stat.denied+stat.errors,0,'Denied or errored command '+name);
      report.commands.push({name,calls,access});
    }
    assert(report.commands.length>0);
    console.log('JOURNEY PASS',pending.length,bot.steps);
  } catch(e) {
    report.failure={position:bot.position(),message:e.message,text:bot.text(),messages:bot.messages.slice(-12)};
    console.error('JOURNEY stopped',report.runs.at(-1)?.id,report.failure);
    throw e;
  } finally {save();bot.dispose();}
}

async function field(bot,q,expected) {
  const open=()=>bot.command('chronicles '+q.id);
  await open();
  await bot.press('Accept this quest');
  const entry=bot.mobile.activeQuests.find(r=>r.id===q.id);
  assert(entry,'Offer not accepted');
  const objectives=[];
  for(const [index,site] of q.sites.entries()) {
    const count=()=>entry.progress[index]??0;
    let attempts=0;
    const kills=[];
    while(count()<site.count) {
      const before=count();
      if (site.type==='kill') {
        const {kind,serial}=await bot.hunt(site);
        assert.equal(kind,'expedition-'+site.kind);
        kills.push(serial);
      }
      else {
        if (!attempts) await bot.travel(site,1);
        await bot.wait(2100);
        const item=[...bot.world.items.values()].find(i=>i.definitionId==='import-source-'+site.target && !i.parent && i.map===site.map && i.x===site.x && i.y===site.y);
        assert(item,'Missing '+site.target);
        await bot.use(item.serial);
        const task=answers.find(([clue])=>clue.test(bot.panel?.texts[0]));
        assert(task,'Missing field interaction for '+site.target);
        await bot.press(task[1]);
      }
      assert(count()>before,'No progress on '+(site.target??site.kind)+' at '+before);
      attempts++;
    }
    assert.equal(new Set(kills).size,kills.length);
    objectives.push({target:site.target??site.kind,required:site.count,progress:count(),attempts,...(kills.length && {kills})});
  }
  const totals=()=>new Map(bot.inventory().map(i=>[i.serial,i.amount??1]));
  const before=totals();
  await open();
  await bot.press('Collect reward');
  assert(!bot.mobile.activeQuests.includes(entry),'Could not collect '+q.id);
  const rewards=bot.inventory().filter(i=>(before.get(i.serial)??0)<(i.amount??1))
    .map(i=>({id:i.definitionId??i.name??i.itemId,amount:(i.amount??1)-(before.get(i.serial)??0)}));
  assert(rewards.length,'Missing payment for '+q.id);
  const normalized=id=>String(id).toLowerCase().replace(/[-_ ]/g,'');
  const promised=[...(expected.items??[])];
  if (expected.gold) promised.push({template:'gold',amount:expected.gold});
  assert(promised.length,'Empty offer for '+q.id);
  for (const {template,amount=1} of promised) {
    const actual=rewards.filter(r=>normalized(r.id)===normalized(template)).reduce((n,r)=>n+r.amount,0);
    assert.equal(actual,amount,'Payment mismatch for '+q.id+' / '+template+' '+JSON.stringify(rewards));
  }
  return {objectives,rewards};
}
