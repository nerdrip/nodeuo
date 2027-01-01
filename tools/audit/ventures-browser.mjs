// node tools/audit/ventures-browser.mjs · actual commands, Pixi clicks and gump replies on an isolated shard.
import assert from 'node:assert/strict';
import path from 'node:path';
import { writeFile } from 'node:fs/promises';
import { inFieldSession } from '../../apps/client/test/field-notes-browser.mjs';

const ids = {
  ventures: 0x56454e54, below: 0x42454c4c, crew: 0x43524557, wildsong: 0x57494c44, hearth: 0x48454152,
  oaths: 0x4f415448, heirlooms: 0x48454952,
};
const covers = ['atlas', 'bell', 'city', 'crew', 'dawn', 'forge', 'hearth', 'heirlooms', 'oaths', 'port', 'stories', 'wildsong'];
const sounds = ['bell', 'spark', 'winch'];

await inFieldSession('ventures', async ({ page, shot, out }) => {
  const report = [];
  const assets = {};
  const folio = {};
  const chat = page.getByLabel('Message or command');
  const errors = [];
  page.on('response', r => {
    const url = new URL(r.url());
    if (!url.pathname.startsWith('/custom/ventures/')) return;
    const name = path.basename(url.pathname);
    assets[name] = { status: r.status(), type: r.headers()['content-type'] };
    if (r.status() !== 200) errors.push('Failed loading ' + name + ': ' + r.status());
  });
  page.on('console', e => {
    if (e.type() === 'error' && !e.text().includes('404')) errors.push(e.text().slice(0, 250));
  });
  const negotiated = await page.evaluate(() => window.__uo.net.supportsNodeUO('ui.rich-gumps'));
  assert.ok(negotiated, 'ui.rich-gumps did not negotiate');
  let id;
  async function waitFor(text) {
    await page.waitForFunction(({ id, text }) => {
      const ui = window.__uo.gc.scene._ui;
      const g = ui.findGump(g => g.isServerLayout && g.gumpSerial === id);
      return text === null ? !g : !!g?.children.some(c => c._rawText?.includes(text));
    }, { id, text }, { timeout: 8000 });
  }
  async function inspect() {
    return page.evaluate(id => {
      const g = window.__uo.gc.scene._ui.findGump(g => g.isServerLayout && g.gumpSerial === id);
      if (!g) throw Error('Missing venture window');
      const labels = g.children.filter(c => typeof c._rawText === 'string');
      return {
        viewport: [window.innerWidth, window.innerHeight],
        text: labels.map(c => c._rawText),
        clipped: labels.filter(c => c._label?._cachedText !== c._rawText).map(c => c._rawText),
        buttons: g.children.filter(c => c.buttonId != null).map(b => {
          const label = labels.find(c => c.y === b.y && [33, 34].includes(c.x - b.x));
          const { x, y } = b.node.toGlobal({ x: b.buttonId && !b._wrap?.visible ? 48 : 10, y: 11 });
          return { id: b.buttonId, x, y, label: b.buttonId ? label?._rawText : 'Close' };
        }),
      };
    }, id);
  }
  async function capture(name) {
    await page.waitForTimeout(420);
    const panel = await inspect();
    assert.ok(panel.buttons.every(b => b.label), name + ' missing button labels');
    const [width, height] = panel.viewport;
    assert.ok(panel.buttons.every(b => b.x >= 0 && b.y >= 0 && b.x < width && b.y < height), name + ' buttons outside viewport');
    report.push({ name, ...panel });
    await shot(name);
    console.log(name, panel.text.slice(0, 2), panel.clipped);
  }
  async function open(command, text, name = command) {
    id = ids[command.split(' ')[0]];
    await chat.fill('[' + command);
    await chat.press('Enter');
    await waitFor(text);
    await capture(name);
  }
  async function click(prefix, nextText = null, name, nextId = id) {
    const { buttons } = await inspect();
    const point = buttons.find(p => p.label?.startsWith(prefix));
    assert.ok(point, 'Cannot find ' + prefix + ' in ' + JSON.stringify(buttons));
    await page.mouse.click(point.x, point.y);
    id = nextId;
    await waitFor(nextText);
    if (name) await capture(name);
  }
  // GM Land travel isolates the position-dependent checks from pathfinding.
  async function visit(x, y) {
    await chat.fill('[go ' + x + ' ' + y + ' 0');
    await chat.press('Enter');
    await page.waitForFunction(({ x, y }) => {
      const { player } = window.__uo.world;
      return player.x === x && player.y === y;
    }, { x, y }, { timeout: 5000 });
  }
  const illustrations = enabled => page.evaluate(async enabled => {
    const { profile } = await import('/src/managers/profile-manager.js');
    profile.set('ui.illustratedGumps', enabled);
  }, enabled);
  async function fromFolio() {
    await page.keyboard.press('Alt+Shift+KeyF');
    const book = page.getByRole('dialog', { name: 'Traveler’s folio' });
    await book.getByRole('button', { name: 'Shard', exact: true }).click();
    const cards = book.locator('.vf-offers button');
    folio.commands = await cards.locator('code').allTextContents();
    for (const command of Object.keys(ids)) assert.ok(folio.commands.includes('[' + command), 'Missing card ' + command);
    await book.getByRole('button', { name: 'Explore', exact: true }).click();
    const atlas = cards.filter({ hasText: 'Venture atlas' });
    assert.ok((await atlas.evaluate(el => el.style.backgroundImage)).includes('/custom/ventures/atlas.webp'));
    await page.waitForTimeout(420);
    await shot('folio');
    const search = book.getByRole('searchbox');
    await search.fill('[heirlooms');
    await book.getByRole('button', { name: 'No matches. Clear filters' }).click();
    await search.fill('[ventures');
    assert.equal(await cards.count(), 1);
    await atlas.click();
    await book.waitFor({ state: 'hidden' });
    id = ids.ventures;
    await waitFor('Where to next?');
    await capture('ventures');
    folio.opened = true;
  }
  async function checkAssets() {
    for (const name of covers) assert.equal(assets[name + '.webp']?.type, 'image/webp', name);
    for (const name of sounds) assert.equal(assets[name + '.mp3']?.type, 'audio/mpeg', name);
    const durations = await page.evaluate(async names => {
      const { audio } = await import('/src/managers/audio-manager.js');
      return names.map(name => audio._buffers.get('venture:' + name)?.duration);
    }, sounds);
    sounds.forEach((name, i) => {
      assert.ok(durations[i] > 0, 'No decoded audio for ' + name);
      assets[name + '.mp3'].seconds = durations[i];
    });
  }
  try {
    await fromFolio();
    await click('Browse disciplines', 'Seven ways to play', 'disciplines');
    await click('Atlas', 'Where to next?');
    await click('Plan a session', 'View results', 'filters');
    await click('Atlas', 'Where to next?');
    await click('Stories', 'Story of the day', 'stories');
    await click('Story of the day', 'of 3 stamps', 'story');
    await click('Atlas', 'Where to next?');
    await click('City and guild services', 'City life', 'services');
    await click('Close');
    await open('ventures tactics', 'Change filters', 'tactics');
    const first = (await inspect()).buttons.find(b => b.label !== 'Close' && !['Change filters', 'Disciplines'].includes(b.label));
    assert.ok(first && first.label !== 'Start fresh', 'No activities for Tactics');
    await click(first.label, 'Save favourite', 'activity');
    assert.ok((await inspect()).text.some(t => t.includes('Tactics')));
    await click('Save favourite', 'Remove favourite');
    await click('Rewards and limits', 'Entry and reward conditions', 'rewards');
    await click('Back', 'Remove favourite');
    await click('Stage guide', 'Stage 1', 'stages');
    await click('Close');
    await open('ventures no_such_undertaking', 'No matches.', 'empty');
    await click('Start fresh', 'Next');
    await click('Next', 'Previous');
    await click('Atlas', 'Where to next?');
    await page.setViewportSize({ width: 1024, height: 720 });
    await capture('small');
    await click('Favourites', 'Favourites    /', 'favourites');
    assert.ok((await inspect()).buttons.some(b => b.label === first.label), 'Missing saved activity');
    await click('Close');
    await page.setViewportSize({ width: 1360, height: 900 });
    await open('below', 'The thirteenth stroke');
    await click('Rules', 'Scoring and training', 'below-rules');
    await click('Pier', 'The thirteenth stroke');
    await click('Smith', 'Market of drowned clocks', 'city');
    await click('Enter the forge', 'Teeth of the sea', 'forge');
    await click('Jam the gears', 'Market of drowned clocks');
    await click('Follow the ray', 'A sky with fins', 'reef');
    await click('Cut the net', 'Climb the tower');
    await click('Climb the tower', 'Raise the island', 'tower');
    await click('Raise the island', 'Back to the pier', 'ending');
    await click('Close');
    await open('wildsong', 'Wildsong');
    await click('Routes', 'Migration routes', 'migration');
    await click('Trail', 'Start here');
    await click('Start here', '1 of 3 stations', 'wildsong-trail');
    await visit(5782, 1152);
    await click('Listen here', '2 of 3 stations');
    await visit(5782, 1132);
    await click('Listen here', 'Name the visitor', 'wildsong-traces');
    // Match the three displayed clues against the public identification key.
    const { text } = await inspect();
    const clues = text.slice(2, 5).join(' ');
    const traits = [
      clues.includes('Wing tips') ? 'Air' : 'Ground',
      clues.includes('Overlapping scales') ? 'Scales' : 'Fur',
      clues.includes('Small bones') ? 'Prey' : 'Fruit',
    ];
    const answer = text.indexOf(traits.join(' / '));
    assert.ok(answer > 0, 'No matching animal');
    await click(text[answer - 1], 'Return within 4 steps');
    await visit(5760, 1152);
    await click('Check position', 'Release into shelter');
    await click('Release into shelter', 'The missing chorus');
    await click('Folio', '1 of 8 species', 'wildsong-folio');
    await click(text[answer - 1], 'Sightings', 'wildsong-story');
    await click('Close');
    await open('crew', 'The Lantern Crew');
    await click('Roster and ready check', 'Muster', 'muster');
    await click('Start ready check', 'Need aid');
    await click('Ready', 'Signal departure', 'muster-ready');
    await click('Signal departure', 'Departure called.');
    await click('Crew desk', 'Play Pearl divers');
    await click('Play Pearl divers', 'Start diving');
    await click('Start diving', 'Diver:', 'pearls');
    await click('Close');
    await visit(5782, 1132);
    await open('hearth', 'The Seven Kitchens');
    await click('Ports', 'Update ports', 'kitchens');
    await click('Kitchen', 'Quay flatbread');
    await click('Quay flatbread', 'Buy for', 'recipe');
    await click('Buy for', 'Stage 1 of 3', 'batch');
    for (const [label, delay, next] of [
      ['Knead', 3000, 'Stage 2 of 3'], ['Press', 3000, 'Stage 3 of 3'], ['Turn', 4000, 'Eat here'],
    ]) {
      await page.waitForTimeout(delay + 200);
      await click(label, next);
    }
    await capture('meal');
    await click('Eat here', 'You already took your share');
    await click('Diary', 'Recipes tasted    /    1 of 3', 'diary');
    await click('Close');
    await open('oaths', 'OATHS   /   ');
    await click('Steel', 'Salt on steel', 'oaths-steel');
    await click('Next', 'Circle of gulls');
    await click('Circle of gulls', 'Swear this oath', 'oath');
    await click('Swear this oath', 'Review or release', 'sworn');
    await click('Honours', 'The salt line', 'honours');
    await click('Rules', 'Review sworn oath');
    await click('Review sworn oath', 'Release oath');
    await click('Release oath', 'Choose any chapter');
    await click('Close');
    await open('heirlooms', 'HEIRLOOMS   /   ');
    await click('My case', 'Latest entry', 'my-case');
    await click('[0]', 'Begin item history');
    await click('Begin item history', 'Pin for comparison', 'private-record');
    // The pinned item keeps the same caption and buttons but gets a fresh page identity.
    const pin = (await inspect()).buttons.find(b => b.label === 'Pin for comparison');
    await page.mouse.click(pin.x, pin.y);
    await page.waitForFunction(({ id, button }) => {
      const g = window.__uo.gc.scene._ui.findGump(g => g.isServerLayout && g.gumpSerial === id);
      return g && !g.children.some(b => b.buttonId === button);
    }, { id, button: pin.id }, { timeout: 8000 });
    await click('Back', 'Latest entry');
    await click('[0]', 'Begin item history');
    await click('Begin item history', 'Compare with pin');
    await click('Compare with pin', 'Pinned piece on the left', 'comparison');
    await click('Back', 'Compare with pin');
    await click('Commission', 'Pledge / Victory');
    await click('Pledge / Victory', 'Release pledge', 'commission');
    await click('Release pledge', 'Start a commission');
    await click('Passport', 'A history in eight marks', 'passport');
    await click('Close');
    await checkAssets();
    await illustrations(false);
    await open('ventures', 'Where to next?', 'standard');
    await click('The Bell Below', 'The thirteenth stroke', 'standard-below', ids.below);
    await click('Close');
    assert.deepEqual(errors, []);
  } catch (error) {
    errors.push(error.message);
    throw error;
  } finally {
    await writeFile(path.join(out, 'report.json'), JSON.stringify({ negotiated, folio, assets, report, errors }, null, 2));
  }
});
