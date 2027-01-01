// Run from the repository root. inFieldSession starts and disposes a private
// GM Land save. Use the actual CreateWorld command, never seed the live shard.
import assert from 'node:assert/strict';
import path from 'node:path';
import {writeFile} from 'node:fs/promises';
import {inFieldSession} from '../../apps/client/test/field-notes-browser.mjs';

await inFieldSession('puzzle-trails', async ({page,shot,out})=>{
  const id=0x50555a4c, report=[], errors=[];
  const chat=page.getByLabel('Message or command');
  const command=async line=>{await chat.fill('['+line);await chat.press('Enter');};
  const move=async(x,y,z)=>{
    await command('go '+[x,y,z].join(' '));
    await page.waitForFunction(([x,y])=>window.__uo.world.player.x===x && window.__uo.world.player.y===y,[x,y]);
  };
  const wait=async button=>page.waitForFunction(({id,button})=>{
    const g=window.__uo.gc.scene._ui.findGump(g=>g.isServerLayout && g.gumpSerial===id);
    return button===0 ? !g : g && (button==null || !g.children.some(c=>c.buttonId===button));
  },{id,button},{timeout:20000});
  const inspect=()=>page.evaluate(id=>{
    const g=window.__uo.gc.scene._ui.findGump(g=>g.isServerLayout && g.gumpSerial===id);
    if (!g) return null;
    const labels=g.children.filter(c=>typeof c._rawText==='string');
    const art=g.node.children.flatMap(n=>n.children??[]).find(n=>n.mask && n.children?.some(s=>s.texture?.width>=500));
    return {
      illustration:!!art,
      texts:labels.map(l=>l._rawText),
      clipped:labels.filter(l=>l._rawText!==l._label._cachedText).map(l=>l._rawText),
      buttons:g.children.filter(b=>b.buttonId!=null).map(b=>{
        const text=labels.find(l=>l.y===b.y && l.x===b.x+34);
        const point=b.node.toGlobal({x:b.buttonId && !b._wrap?.visible?48:10,y:11});
        return {id:b.buttonId,label:b.buttonId?text?._rawText:'Close',x:point.x,y:point.y,bx:b.x,by:b.y};
      }),
    };
  },id);
  const click=async target=>{
    const state=await inspect();
    const button=state?.buttons.find(b=>typeof target==='string'?b.label===target:
      b.bx===28+target%3*104 && b.by===253+49*Math.floor(target/3));
    assert(button, 'Missing button '+target+' on '+JSON.stringify(state?.texts));
    await page.mouse.click(button.x,button.y);
    await wait(button.id);
  };
  const capture=async (name,heading,art=true)=>{
    if (art) await page.waitForFunction(id=>{
      const g=window.__uo.gc.scene._ui.findGump(g=>g.isServerLayout && g.gumpSerial===id);
      return g?.node.children.flatMap(n=>n.children??[]).some(n=>n.mask && n.children?.some(s=>s.texture?.width>=500));
    },id,{timeout:20000});
    await page.waitForTimeout(500);
    const state=await inspect();
    assert(state,'Missing '+name);
    await shot(name);
    report.push({name,...state});
    console.log(name,state.texts.slice(0,2),state.clipped);
    assert(state.texts[0].endsWith(heading),state.texts.join(' '));
    assert.equal(state.illustration,art);
    assert.deepEqual(state.clipped,[]);
    const {width,height}=page.viewportSize();
    for(const b of state.buttons) assert(b.x>0 && b.x<width && b.y>0 && b.y<height && b.label,name+' button '+JSON.stringify(b));
  };
  page.on('response', r=>{if(r.url().includes('ventures/puzzles.webp'))console.log('Artwork HTTP',r.status());});
  page.on('pageerror',error=>errors.push(String(error)));
  try {
    assert(await page.evaluate(()=>window.__uo.net.supportsNodeUO('ui.rich-gumps')));
    await command('createworld 1');
    await command('go britain');
    await move(1497,1629,10);
    await page.waitForFunction(()=>window.__uo.gc.scene._mobiles.sprites.get(window.__uo.world.player.serial)?._sprite?.visible);
    await command('puzzles');
    await wait();
    await capture('journal','JOURNAL');
    assert(!(await inspect()).texts.includes('The Spare Heart'));
    await click('The Ship the Tide Forgot');
    await capture('chart','CHART');
    await click('Play');
    await capture('lights','LIGHTS');
    await click('Help');
    await click('Clue');
    await capture('hint','HINT');
    await click('Show move');
    for (const index of [0,4,8]) await click(index);
    await move(1442,1694,0);
    await click('Refresh');
    await click('Play');
    await capture('slide','SLIDE');
    for (const index of [7,4,1,0,3,4,7,8]) await click(index);
    await move(1462,1733,0);
    await click('Refresh');
    await click('Play');
    await click(1);
    await click(3);
    await capture('order','ORDER');
    for (const index of [2,7,7]) await click(index);
    await capture('ending','ENDING');
    assert((await inspect()).texts.some(t=>t.includes('Lamplighter of Lost Ships')));
    await click('Close');
    await page.evaluate(async()=>{
      const {profile}=await import('/src/managers/profile-manager.js');
      profile.set('ui.illustratedGumps',false);
    });
    await command('puzzles');
    await wait();
    await capture('standard','JOURNAL',false);
    assert.deepEqual(errors,[]);
  } catch(error) {
    errors.push(String(error));
    console.log('Failure details',await inspect(),await page.evaluate(()=>{
      const {world}=window.__uo, {x,y,z,map}=world.player;
      return {x,y,z,map,nearby:[...world.items.values()].filter(i=>i.x===1498&&i.y===1629).map(i=>[i.itemId,i.z])};
    }));
    throw error;
  } finally {await writeFile(path.join(out,'report.json'),JSON.stringify({report,errors},null,2));}
});
