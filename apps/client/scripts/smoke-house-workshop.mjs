// Isolated Pixi/UIManager smoke. Uses the local art if present, with no shard
// connection or account. Run from apps/client with node scripts/smoke-house-workshop.mjs.
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdir, readFile } from 'node:fs/promises';
import { HouseRegistry } from '../../server/src/systems/housing/houses.js';
import { architect } from '../../server/src/systems/housing/architect.js';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { createServer } from 'vite';
import { chromium } from 'playwright';
import sirv from 'sirv';

const root = fileURLToPath(new URL('../', import.meta.url));
const out = resolve(root, process.argv[2] || '../../artifacts/house-workshop');
const real = existsSync(resolve(root, 'public/assets/housedata.json')) && !process.env.HOUSE_NO_ASSETS;
const fixture = `
import { Application, Container, Texture } from 'pixi.js';
import { assets } from '/src/assets/asset-manager.js';
import { bus } from '/src/core/event-bus.js';
import { profile } from '/src/managers/profile-manager.js';
import { net } from '/src/net/net-client.js';
import { world } from '/src/world/world.js';
import { UIManager } from '/src/ui/ui-manager.js';
import { houseCustomization as editor } from '/src/managers/house-customization-manager.js';
import { HouseCustomizationGump } from '/src/ui/gumps/house-customization-gump.js';

const app = new Application();
await app.init({width:innerWidth,height:innerHeight,background:0x151d20,antialias:false,roundPixels:true,resolution:1,autoStart:false});
document.body.append(app.canvas);
if (${real}) await assets.init({ facet: 0 });
else {
  assets.staticTexture = async () => Texture.WHITE;
  assets.gumpTexture = async () => Texture.WHITE;
  const category = {comment:'Dark Wood', styles:[{comment:'Dark Wood',pieces:[10,7,10]}]};
  assets.housedata = {walls:[category],roofs:[category],stairs:[{...category, styles:[{pieces:[1849,7600]}]}]};
}
world.player = Object.assign(world.ensureMobile(12), { x: 90, y: 80, z: 7 });
const serial = 0x40001000;
Object.assign(world.ensureItem(serial), { x: 90, y: 80, z: 0, multiId: 5100 });
const packets = [], requests = [];
net.send = bytes => { packets.push([...bytes]); return true; };
net.sendNodeUORequest = async options => {
  requests.push(options);
  if (options.payload.operation==='architect') return globalThis.planHouse(options.payload);
  return {ok:true,architect:true,history:{canUndo:true,canRedo:false,maxFloors:4,floor:1},templates:[{name:'Townhouse',tileCount:7}]};
};
const ui = new UIManager(app.stage.addChild(new Container()));
function open(enhanced, scale = 1) {
  globalThis.test.gump?.close();
  profile.set('ui.scale',scale);
  net.supportsNodeUO = feature => enhanced && feature === 'housing.tools';
  const gump = ui.addGump(new HouseCustomizationGump(serial));
  gump.setPosition(12,12);
  globalThis.test.gump = gump;
  bus.emit('house:design',{serial,tiles:[{graphic:7,x:1,y:2,z:7},{graphic:10,x:1,y:2,z:27}]});
}
globalThis.test = { app, open, ui, editor, bus, packets, requests, serial };
open(false);
`;
const serve = sirv(resolve(root, 'public'), { dev: true });
const server = await createServer({
  root, configFile: false, publicDir: false, logLevel: 'error',
  server: { host: '127.0.0.1', port: 5497, watch: null, hmr: false },
  cacheDir: resolve(root, 'node_modules/.vite-house-workshop'),
  optimizeDeps: { include: ['pixi.js', 'pixi.js/ktx2'], noDiscovery: true },
  plugins: [{
    name: 'workshop-only',
    configureServer(vite) {
      vite.middlewares.use((request, response, next) => {
        if (request.url === '/house') {
          response.setHeader('content-type', 'text/html');
          response.end('<!doctype html><meta charset="utf-8"><style>body{margin:0;overflow:hidden}</style><script type="module" src="/house-fixture.js"></script>');
        } else if (request.url.startsWith('/assets/') || request.url.startsWith('/custom/')) {
          serve(request, response, () => { response.writeHead(404); response.end(); });
        } else next();
      });
    },
    resolveId(id) { if (id === '/house-fixture.js') return id; },
    load(id) { if (id === '/house-fixture.js') return fixture; },
  }],
});

let browser;
try {
  await mkdir(out, { recursive: true });
  await server.listen();
  browser = await chromium.launch({channel:process.env.BROWSER_CHANNEL||undefined});
  const page = await browser.newPage({ viewport: { width: 1000, height: 900 } });
  const registry=new HouseRegistry();
  registry.setCustomPieceCatalog(JSON.parse(await readFile(resolve(root,'../scripts/src/data/config/housedata.json'),'utf8')));
  const actor={serial:12,map:1,x:90,y:80};
  const house=registry.place(actor,{x1:84,y1:74,x2:97,y2:87,map:1,z:0});
  registry.beginEditing(house,actor);
  await page.exposeFunction('planHouse',payload=>({...architect(registry,house,payload),houseSerial:payload.houseSerial}));
  const errors = [];
  page.on('pageerror', e => { errors.push(e.message); console.error(e.stack); });
  await page.goto(server.resolvedUrls.local[0] + 'house');
  await page.waitForFunction(() => !!globalThis.test?.gump);
  const click = async id => {
    const [x,y] = await page.evaluate(id => {
      const {gump,ui} = globalThis.test;
      const c = id === 'piece' ? gump._pieceTiles[0] : gump.children.find(child => child.layoutId === id);
      return [(gump.x + (c.x + c.width/2 + (c.parent === gump ? 0 : c.parent.x))*gump.contentScale)*ui.scale,
        (gump.y + (c.y + c.height/2 + (c.parent === gump ? 0 : c.parent.y))*gump.contentScale)*ui.scale];
    }, id);
    await page.mouse.click(x,y);
  };
  const shot = async name => {
    await page.mouse.move(1,1);
    await page.waitForFunction(() => globalThis.test.gump._pieceTiles.every(t => !t.visible || t._pic._sprite));
    const clip = await page.evaluate(() => {
      const { app, gump, ui } = globalThis.test;
      app.render();
      return { x:0, y:0, width:Math.ceil((gump.width*gump.contentScale+24)*ui.scale),
        height:Math.ceil((gump.height*gump.contentScale+24)*ui.scale) };
    });
    await page.screenshot({path: resolve(out, name + '.png'), clip});
  };
  await click('piece');
  assert.equal(await page.evaluate(() => globalThis.test.editor.brush), 10);
  assert.equal(await page.evaluate(() => globalThis.test.gump._controls.has('undo')), false);
  await shot('classic');
  await click('eraser');
  await click('piece');
  assert.equal(await page.evaluate(() => globalThis.test.editor.state), 1);
  await click('clear');
  assert.equal(await page.evaluate(() => globalThis.test.packets.length), 1);
  await click('clear');
  assert.equal(await page.evaluate(() => globalThis.test.packets.at(-1)[8]), 0x10);
  await click('commit');
  assert.equal(await page.evaluate(() => globalThis.test.ui.gumps.length), 1);
  assert.equal(await page.evaluate(() => globalThis.test.requests.length), 0);
  await page.evaluate(() => globalThis.test.open(true,1.25));
  await click('roofs');
  await click('roof-up');
  await click('piece');
  assert.equal(await page.evaluate(() => globalThis.test.editor.roofOffset), 3);
  await click('next-template');
  await shot('nodeuo-roofs');
  await click('copy');
  await page.evaluate(() => globalThis.test.editor.place(91,80));
  await shot('nodeuo-copy');
  await page.evaluate(() => globalThis.test.editor.place(93,82));
  await click('paste');
  await page.evaluate(() => globalThis.test.editor.place(94,83));
  assert.deepEqual(await page.evaluate(() => globalThis.test.requests.map(req => req.payload.eventKind)), [4,5,6]);
  await click('architect');
  const dialog=page.locator('dialog.architect-table');
  await dialog.waitFor();
  await dialog.locator('[data-studio] summary').click();
  await dialog.locator('[data-act=share]').click();
  await dialog.getByRole('button',{name:'Stop sharing'}).waitFor();
  assert.equal(house.editing.shared,true);
  await dialog.locator('[data-studio] summary').click();
  await dialog.getByRole('button',{name:'Stone keep'}).click();
  await dialog.locator('[data-act=preview]').click();
  await dialog.locator('[data-act=apply]:enabled').waitFor();
  assert.equal(house.editing.tiles.length,0);
  await dialog.locator('[name=hour]').fill('21');
  await dialog.screenshot({path:resolve(out,'architect.png')});
  await dialog.locator('[data-view=orbit]').click();
  await dialog.locator('canvas').press('ArrowRight');
  await dialog.locator('[name=hour]').fill('16');
  await dialog.screenshot({path:resolve(out,'model.png')});
  await dialog.locator('[data-act=apply]').click();
  await dialog.getByText('Draft updated.',{exact:false}).waitFor();
  assert.equal(house.editing.tiles.length,78);
  await dialog.locator('[data-act=undo]').click();
  await dialog.locator('[data-act=redo]:enabled').waitFor();
  assert.equal(house.editing.tiles.length,0);
  await dialog.locator('[data-act=redo]').click();
  await dialog.locator('[data-act=undo]:enabled').waitFor();
  assert.equal(house.editing.tiles.length,78);
  await dialog.locator('[data-view=plan]').click();
  await dialog.locator('[name=mode]').selectOption('copy');
  await dialog.locator('[name=turns]').selectOption('1');
  await dialog.locator('[name=dx]').fill('7');
  await dialog.locator('[data-act=preview]').click();
  await dialog.locator('[data-act=apply]:enabled').waitFor();
  await dialog.screenshot({path:resolve(out,'architect-copy.png')});
  await dialog.locator('[data-view=orbit]').click();
  await dialog.screenshot({path:resolve(out,'model-copy.png')});
  await dialog.locator('[data-act=close]').click();
  await dialog.waitFor({state:'detached'});
  assert.equal(house.editing.tiles.length,78);
  await click('stairs');
  await shot('nodeuo-stairs');
  await click('walls');
  await click('material-search');
  await page.keyboard.type('missing material');
  assert.equal(await page.evaluate(() => globalThis.test.gump._pieceTiles.every(t => !t.visible)),true);
  await page.evaluate(() => globalThis.test.bus.emit('house:custom-end',{serial: globalThis.test.serial}));
  assert.equal(await page.evaluate(() => globalThis.test.ui.gumps.length), 0);
  assert.deepEqual(errors, []);
  console.log('house workshop UI smoke: ok', { real, out });
} finally {
  await browser?.close();
  await server.close();
}
