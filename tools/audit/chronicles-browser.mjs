// Run from the repository root. This helper creates a private GM Land
// save and browser session. All actions use client packets or the actual UI.
import assert from 'node:assert/strict';
import path from 'node:path';
import {writeFile} from 'node:fs/promises';
import {inFieldSession} from '../../apps/client/test/field-notes-browser.mjs';

const partial=process.argv.includes('--secrets');
const chronicleId=0x4348524E;
const puzzleId=0x50555a4c;

await inFieldSession('chronicles',async({page,out,shot})=>{
  const report=[], errors=[], checks={};
  page.on('pageerror',e=>errors.push(String(e)));
  const command=text=>page.evaluate(async text=>{
    const {buildUnicodeSpeech}=await import('/src/net/outgoing.js');
    window.__uo.net.send(buildUnicodeSpeech('['+text));
  },text);
  const move=async (map,x,y,z)=>{
    await command('go '+[x,y,z].join(' '));
    await page.waitForFunction(([map,x,y])=>{
      const {world}=window.__uo;
      return world.mapId===map && world.player.x===x && world.player.y===y;
    },[map,x,y],{timeout:100000});
  };
  const terrain=async ()=>{
    const size=await page.evaluate(async ()=>(await import('/src/world/map.js')).CHUNK_SIZE);
    await page.waitForFunction(size=>{
      const {world,gc}=window.__uo, visible=gc.scene._tiles.visuals;
      const x=Math.floor(world.player.x/size), y=Math.floor(world.player.y/size);
      for (let i=x-1;i<=x+1;i++) for (let j=y-1;j<=y+1;j++)
        if (!visible.get((j<<16)|i)?.ready) return false;
      return true;
    },size);
  };
  const use=async (x,y,itemId)=>{
    await page.waitForFunction(([x,y,itemId])=>[...window.__uo.world.items.values()]
      .some(i=>i.x===x && i.y===y && i.itemId===itemId),[x,y,itemId],{timeout:20000});
    return page.evaluate(async ([x,y,id])=>{
      const {world,net}=window.__uo;
      const {buildUseReq}=await import('/src/net/outgoing.js');
      const item=[...world.items.values()].find(i=>i.x===x && i.y===y && i.itemId===id);
      net.send(buildUseReq(item.serial));
      return item.serial;
    },[x,y,itemId]);
  };
  const wait=(id,text='',absent=false)=>page.waitForFunction(({id,text,absent})=>{
    const panel=window.__uo.gc.scene._ui.findGump(g=>g.isServerLayout && g.gumpSerial===id);
    return absent ? !panel : panel && (!text || panel.children.some(c=>(c._rawText??c._cachedText)?.includes(text)));
  },{id,text,absent},{timeout:20000});

  const inspect=id=>page.evaluate(id=>{
    const g=window.__uo.gc.scene._ui.findGump(g=>g.isServerLayout && g.gumpSerial===id);
    if (!g) return null;
    const label=c=>c?._rawText??c?._cachedText;
    const labels=g.children.filter(c=>typeof label(c)==='string');
    const art=g.node.children.flatMap(n=>n.children??[]).find(n=>n.mask && n.children?.some(s=>s.texture?.width>=500));
    return {
      illustration:!!art,
      texts:labels.map(label),
      clipped:labels.filter(l=>l._label?._cachedText!=null ? l._rawText!==l._label._cachedText
        : l.x+l.width>565 || l.y+l.height>385).map(label),
      buttons:g.children.filter(b=>b.buttonId!=null).map(b=>{
        const text=labels.find(l=>Math.abs(l.y-b.y)<=3 && [33,34].includes(l.x-b.x));
        const point=b.node.toGlobal({x:b.buttonId && text?._rawText && !b._wrap?.visible?48:10,y:11});
        return {id:b.buttonId,label:b.buttonId?label(text):'Close',x:point.x,y:point.y,bx:b.x,by:b.y};
      }),
    };
  },id);
  const click=async (id,name)=>{
    const state=await inspect(id);
    const button=state?.buttons.find(b=>typeof name==='number' ? b.bx===28+name%3*104 && b.by===253+49*Math.floor(name/3)
      : b.label?.startsWith(name));
    assert(button,'Missing '+name+' on '+JSON.stringify(state));
    const previous=await page.evaluateHandle(id=>window.__uo.gc.scene._ui.findGump(g=>g.isServerLayout && g.gumpSerial===id),id);
    await page.mouse.click(button.x,button.y);
    await page.waitForFunction(({id,previous})=>window.__uo.gc.scene._ui.findGump(g=>g.isServerLayout && g.gumpSerial===id)!==previous,
      {id,previous},{timeout:10000});
    await previous.dispose();
  };
  const capture=async (name,id,text)=>{
    await wait(id,text);
    await terrain();
    await page.waitForTimeout(700);
    const state=await inspect(id);
    assert(state,'Missing '+name);
    await shot(name);
    report.push({name,...state});
    console.log(name,state.texts.slice(0,3),'clipped',state.clipped);
    assert.deepEqual(state.clipped,[]);
    const {width,height}=page.viewportSize();
    for(const b of state.buttons) assert(b.x>0 && b.x<width && b.y>0 && b.y<height && b.label,name+' button '+JSON.stringify(b));
  };
  const close=async id=>{
    const state=await inspect(id);
    if (!state) return;
    if (state.buttons.some(b=>!b.id)) await click(id,'Close');
    else await page.mouse.click(state.buttons[0].x+20,state.buttons[0].y,{button:'right'});
    await wait(id,'',true);
  };
  const home=()=>wait(chronicleId,'The notice board');
  try {
    assert(await page.evaluate(()=>window.__uo.net.supportsNodeUO('ui.rich-gumps')));
    console.log('Creating GM Land world');
    await command(partial?'createworld 1 3 5':'createworld');
    await command('go britain');
    await move(1,1496,1628,10);
    console.log('Arrived in Britain');
    await use(1495,1628,0x1e5e);
    await capture('01-board',chronicleId,'The notice board');
    await click(chronicleId,'Fieldwork');
    await capture('02-fieldwork',chronicleId,'Back to the notice board');
    await click(chronicleId,'Back to the notice board');
    await home();
    await click(chronicleId,'Hidden passages');
    await capture('03-secrets',puzzleId,'The House of Eight Doors');
    await close(puzzleId);
    const compassId=0x45585044;
    const expectLanding=(map,x,y)=>page.waitForFunction(([map,x,y])=>{
      const {world}=window.__uo;
      return world.mapId===map && world.player.x===x && world.player.y===y;
    },[map,x,y],{timeout:20000});
    await move(1,1494,1628,10);
    await use(1493,1628,0x0e2d);
    await capture('03b-compass',compassId,'Choose a landing');
    const fireRoute=report.at(-1).texts.some(t=>t.startsWith('Fire Island'));
    if (fireRoute) {
      // The public compass stops at Fire Island. Test the actual pair of
      // invisible floor triggers with normal movement packets both ways.
      const walk=(x,y)=>page.evaluate(([x,y])=>window.__uo.gc.scene._beginAutowalk(x,y),[x,y]);
      await click(compassId,'Fire Island');
      await expectLanding(1,4194,3262);
      await terrain();
      await walk(4194,3260);
      await expectLanding(5,1127,1215);
      await terrain();
      await walk(1127,1214);
      await expectLanding(5,1127,1214);
      await page.waitForTimeout(1700);
      await walk(1127,1215);
      await expectLanding(1,4194,3261);
      await use(4194,3262,0x0e2d);
      await wait(compassId,'Britain');
      await click(compassId,'Britain');
      await expectLanding(1,1493,1628);
      await use(1493,1628,0x0e2d);
      await wait(compassId,'Luna');
      checks.fireIslandRoundTrip=true;
      console.log('Verified Fire Island to Underworld and return');
    }
    await click(compassId,'Luna');
    await expectLanding(3,1013,527);
    await move(3,1072,451,-90);
    await use(1073,451,1182);
    await capture('04-embers',puzzleId,'Embers in the Glass');
    await click(puzzleId,1);
    await wait(puzzleId,'Moves   1');
    await click(puzzleId,'Reset');
    await wait(puzzleId,'Resets   1');
    await close(puzzleId);
    await command('secrets');
    await wait(puzzleId,'Started');
    assert.equal((await inspect(puzzleId)).texts.filter(t=>t==='Sealed').length,7);
    await close(puzzleId);
    await move(3,1013,527,-69);
    await use(1013,527,0x0e2d);
    await wait(compassId,'Britain');
    await click(compassId,'Britain');
    await expectLanding(1,1493,1628);
    checks.lunaRoundTrip=true;
    checks.emberMoveAndReset=true;
    await command('chronicles');
    await home();
    await click(chronicleId,'Bounties');
    await capture('05-bounties',chronicleId,'Back to the notice board');
    await close(chronicleId);
    if (!partial) {
      // Click a real board entry, follow its pin and gather on location.
      const sourceId=0x4649454c;
      const accept=async (id,goal)=>{
        await command('chronicles '+id);
        await wait(chronicleId,'Accept this quest');
        await click(chronicleId,'Accept this quest');
        await wait(chronicleId,goal);
        assert(!(await inspect(chronicleId)).texts.includes('Accept this quest'));
        await click(chronicleId,goal);
        await wait(chronicleId,goal);
        await close(chronicleId);
      };
      await accept('token-of-love','0/1 ');
      await move(1,1366,1996,0);
      await use(1367,1996,0x0e79);
      await capture('06-search',sourceId);
      const {TASKS}=await import('../../apps/scripts/src/quests/_import-fieldwork.js');
      const [observation]=report.at(-1).texts;
      const answer=TASKS.sift.find(([prompt])=>prompt===observation)?.[1];
      assert(answer,observation);
      await click(sourceId,answer);
      await wait(sourceId,'',true);
      await command('chronicles token-of-love');
      await capture('07-payout',chronicleId,'Collect reward');
      assert(report.at(-1).texts.some(t=>t.startsWith('1/1 ')));
      await click(chronicleId,'Collect reward');
      await home();
      assert((await inspect(chronicleId)).texts.some(t=>/My active adventures\s*\/\s*0$/.test(t)));
      await close(chronicleId);

      checks.gatherAndTurnIn='token-of-love';

      // Hunt one ordinary rat at the listed site, via normal melee input.
      // Train only this disposable character so a scripted chase is less
      // dependent on early misses and animal flight. Damage and kill credit
      // still go through the ordinary weapon, turn and quest systems.
      for (const id of [41,28,2]) await command('setskill '+id+' 120');
      await accept('discipline','0/50 ');
      await move(1,1337,2068,5);
      const rat=await page.waitForFunction(()=>{
        const {player,mobiles}=window.__uo.world;
        const distance=m=>Math.max(Math.abs(m.x-player.x),Math.abs(m.y-player.y));
        return [...mobiles.values()].filter(m=>m.body===238 && distance(m)<=6)
          .sort((a,b)=>distance(a)-distance(b))[0]?.serial;
      },null,{timeout:120000}).then(handle=>handle.jsonValue());
      const target=()=>page.evaluate(id=>{
        const {player,mobiles}=window.__uo.world;
        const m=mobiles.get(id);
        if (!m || m.body!==238) return null;
        return {x:m.x,y:m.y,z:m.z,range:Math.max(Math.abs(m.x-player.x),Math.abs(m.y-player.y))};
      },rat);
      const attack=()=>page.evaluate(async id=>{
        const {world,net}=window.__uo, m=world.mobiles.get(id);
        if (!m || m.body!==238 || world.mapId!==1 || Math.max(Math.abs(m.x-1337),Math.abs(m.y-2068))>25)
          throw Error('Rat left the hunting grounds');
        const {buildWarMode,buildAttackReq}=await import('/src/net/outgoing.js');
        // Real-time combat clears the target if the player is still in peace mode.
        net.send(buildWarMode(true));
        net.send(buildAttackReq(id));
      },rat);
      const pos=await target();
      if (pos.range>1) await move(1,pos.x-1,pos.y,pos.z);
      await terrain();
      await attack();
      await page.waitForTimeout(1200);
      await shot('08-hunt');
      const action=kind=>page.locator('.tc-skill[data-action="'+kind+'"][aria-disabled="false"]');
      const strike=action('attack'), guard=action('guard');
      let strikes=0, turnBased=false;
      for (let i=0;i<120 && await target();i++) {
        const turnVisible=await page.locator('.tc-skill').first().isVisible();
        if (turnVisible) turnBased=true;
        if (await strike.isVisible()) {await strike.click({timeout:5000});strikes++;}
        else if (await guard.isVisible()) await guard.click({timeout:5000});
        else if (!turnVisible && i%(turnBased?10:4)===3) {
          const escaped=await target();
          if (!escaped) break;
          if (escaped.range>1) await move(1,escaped.x,escaped.y,escaped.z);
          if (await target()) await attack();
        }
        await page.waitForTimeout(600);
      }
      console.log('Additional turn-based strikes',strikes);
      assert.equal(await target(),null,'Rat survived combat');
      const victory=page.getByRole('button',{name:'Return to world',exact:false});
      // Real-time shards return directly to the world. The optional
      // turn-based UI can show a result dialog even on a one-hit kill.
      await page.waitForTimeout(1200);
      if (turnBased || await victory.isVisible()) {
        await victory.waitFor({timeout:15000});
        await shot('08b-victory');
        await victory.click();
        await victory.waitFor({state:'hidden'});
        turnBased=true;
      }
      await command('chronicles discipline');
      await capture('09-credit',chronicleId,'1/50 ');
      checks.hunt={quest:'discipline',credit:'1/50',weapon:'swordsmanship',trainedSkills:[41,28,2],turnBased,extraAttacks:strikes};
      await close(chronicleId);
    }
    assert(fireRoute,'Missing route to Fire Island');
    assert.deepEqual(errors,[]);
  } catch(error) {
    errors.push(String(error));
    console.log('Failure details',await inspect(chronicleId),await inspect(puzzleId),await inspect(0x4649454c),await page.evaluate(()=>{
      const {world}=window.__uo, {x,y,z}=world.player;
      return {x,y,z,map:world.mapId,actors:[...world.mobiles.values()].map(m=>[m.x,m.y,m.z,m.body]).slice(0,20),nearby:[...world.items.values()].filter(i=>Math.max(Math.abs(x-i.x),Math.abs(y-i.y))<4)
        .map(i=>[i.x,i.y,i.z,i.itemId])};
    }));
    throw error;
  } finally {await writeFile(path.join(out,'report.json'),JSON.stringify({partial,checks,report,errors},null,2));}
});
