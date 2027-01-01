// Run from the repository root with node tools/audit/second-atlas-browser.mjs.
// Click rendered buttons in an isolated GM Land world, including the default
// controls on the negotiated client with illustrated gumps turned off.
import assert from 'node:assert/strict';
import path from 'node:path';
import { writeFile } from 'node:fs/promises';
import { inFieldSession } from '../../apps/client/test/field-notes-browser.mjs';

const names = ['prospect','orchard','convoy','masque','lifeline','fair','orrery','deepways','vigil'];
const ids = Object.fromEntries(names.map((s,i) => [s,0x56a50101 + i]));
ids.ventures = 0x56454e54;

await inFieldSession('second-atlas',async ({page,shot,out}) => {
  const report = [], assets = {}, errors = [];
  const chat = page.getByLabel('Message or command');
  const negotiated = await page.evaluate(() => window.__uo.net.supportsNodeUO('ui.rich-gumps'));
  const save = () => writeFile(path.join(out,'report.json'),JSON.stringify({negotiated,assets,report,errors},null,2));
  page.on('response', r => {
    const url = new URL(r.url());
    if (!url.pathname.startsWith('/custom/ventures/')) return;
    const name = path.basename(url.pathname);
    assets[name] = { status:r.status(),type:r.headers()['content-type'] };
    if (r.status() !== 200) errors.push('Failed loading '+name);
  });
  page.on('pageerror', e => errors.push(e.message.slice(0,200)));
  page.on('console', e => {
    if (e.type()==='error' && !e.text().includes('404')) errors.push(e.text().slice(0,200));
  });
  let key = 'ventures';
  const inspect = () => page.evaluate(id => {
    const g = window.__uo.gc.scene._ui.findGump(g => g.isServerLayout && g.gumpSerial === id);
    if (!g) return null;
    const labels = g.children.filter(c => typeof c._rawText === 'string');
    // A masked container and a real sprite in the panel, not just a successful HTTP fetch.
    const art = g.node.children.flatMap(n => n.children ?? []).find(n => n.mask &&
      n.children?.some(s => s.texture?.width >= 500));
    const sprite = art?.children.find(s => s.texture?.width >= 500);
    return {
      id, viewport:[window.innerWidth,window.innerHeight],
      sprite: sprite ? [sprite.texture.width,sprite.texture.height,sprite.texture.source?.label ?? ''] : null,
      text: labels.map(c => c._rawText),
      clipped: labels.filter(c => c._label?._cachedText !== c._rawText).map(c => c._rawText),
      buttons:g.children.filter(c=>c.buttonId != null).map(b => {
        const label = labels.find(c => c.y===b.y && c.x-b.x===34);
        const {x,y}=b.node.toGlobal({x:b.buttonId && !b._wrap?.visible?48:10,y:11});
        return {id:b.buttonId,x,y,label:b.buttonId?label?._rawText:'Close'};
      }),
    };
  },ids[key]);
  async function wait(button=null) {
    await page.waitForFunction(({id,button}) => {
      const g = window.__uo.gc.scene._ui.findGump(g => g.isServerLayout && g.gumpSerial === id);
      return button===0 ? !g : !!g && (button===null || !g.children.some(c => c.buttonId===button));
    },{id:ids[key],button},{timeout:10000});
  }
  async function capture(name,expected,art=key) {
    await page.waitForTimeout(380);
    const panel = await inspect();
    assert.ok(panel,'Missing '+name);
    report.push({name,art,...panel});
    await shot(name);
    console.log(name, panel.text.slice(0,2), panel.clipped, panel.sprite);
    const prefix = key === 'ventures' ? 'VENTURE ATLAS' : key.toUpperCase();
    assert.ok(panel.text[0].startsWith(prefix+'   /   '),name+' heading');
    if (expected) assert.ok(panel.text.some(s => s.includes(expected)),name+' missing '+expected+' in '+panel.text.join(' '));
    if (!!art !== !!panel.sprite) errors.push(name+' illustration mismatch');
    const [w,h] = panel.viewport;
    if (panel.clipped.length) errors.push(name+' clipped '+panel.clipped.join(' / '));
    if (panel.buttons.some(b=>!b.label || b.x<0 || b.x>=w || b.y<0 || b.y>=h)) errors.push(name+' invalid button');
  }
  async function type(command) {
    await chat.fill('[' + command);
    await chat.press('Enter');
  }
  async function open(command) {
    key = command.split(' ')[0];
    await type(command);
    await wait();
  }
  async function click(prefix) {
    const panel = await inspect();
    const b = panel?.buttons.find(b=>b.label?.startsWith(prefix));
    assert.ok(b,'Missing '+prefix+' in '+panel?.buttons.map(b=>b.label).join(' / '));
    await page.mouse.click(b.x,b.y);
    await wait(b.id);
  }
  async function check(name,run) {
    try { await run(); }
    catch (error) {
      errors.push(name+' '+error.message);
      await shot(name+'-error');
    } finally {
      if (await inspect()) await click('Close');
      await save();
    }
  }
  const tour = [
    ['prospect','The whispering fault',['Open survey','East'],'Standing at B1'],
    ['orchard','The lantern orchard',['Plant a tree','Plant Moon pear'],'Moon pear'],
    ['convoy','The salt road',['Market board','Next material'],'Ports of call'],
    ['masque','The Ninth Mask',['First case','Tell the truth','Seal testimony','Evidence'],'Testimony'],
    ['lifeline','The Last Ferry',['Flood tide','East'],'Ferry D3'],
    ['fair','The Lantern Fair',['Open a fair','Wind archery','Aim 4'],'Round 2/3'],
    ['orrery','The wind between islands',['Free captain','North B1'],'Rose Lighthouse'],
    ['deepways','The hunter under glass',['Lantern bearer','East B1'],'Steps 1'],
    ['vigil','The wolves of dawn',['First watch','Strike '],'2 of 13'],
  ];
  try {
    assert.ok(negotiated,'Missing rich gumps');
    await type('go 5782 1132 0');
    await page.waitForFunction(() => {
      const actor = window.__uo.world.player;
      return actor.x===5782 && actor.y===1132;
    });
    await check('atlas',async () => {
      await open('ventures');
      await capture('atlas','Sky Harbour / New journeys','atlas');
      await click('Sky Harbour');
      await capture('harbour','The nine windows','skyship');
      for (const command of names) assert.ok(report.at(-1).text.includes('['+command),command+' missing in harbour');
      await click('Passport');
      await capture('passport','Common ground','ledger');
      for (const chapter of ['Lantern folk','After dusk','Nine windows']) {
        await click('Next');
        assert.equal((await inspect()).text[1],chapter);
      }
      await capture('passport-final','Chapter 4 of 4','ledger');
      await click('Harbour');
      await click('Pin stop');
      await click('Fair');
      await capture('pinned','Pinned / Fair','skyship');
    });
    for (const [command,heading,sequence,proof] of tour) await check(command,async () => {
      await open(command);
      await capture(command,heading);
      for (const label of sequence) await click(label);
      await capture(command+'-step',proof);
    });
    await check('standard',async () => {
      await page.evaluate(async () => {
        const {profile} = await import('/src/managers/profile-manager.js');
        profile.set('ui.illustratedGumps',false);
      });
      await open('ventures harbour');
      await capture('standard','Pinned / Fair',null);
      await click('Passport');
      await capture('standard-passport','Chapter 1 of 4',null);
    });
    for (const name of [...names,'atlas','skyship','ledger']) {
      const file = assets[name+'.webp'];
      if (file?.status !== 200 || file.type !== 'image/webp') errors.push('No artwork for '+name);
    }
    assert.deepEqual(errors,[]);
  } finally { await save(); }
});
