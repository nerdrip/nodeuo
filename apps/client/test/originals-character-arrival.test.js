// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { assets } from '../src/assets/asset-manager.js';
import * as atlas from '../src/assets/originals-character-atlas.js';
import { warmCharacterSet } from '../src/assets/originals-character-set.js';
import { bus } from '../src/core/event-bus.js';
import { MobilePreparation, prepareArrivalCharacters } from '../src/renderer/mobile-preparation.js';
import { world } from '../src/world/world.js';

const file = '/custom/nodeuo-originals/characters/world-400-' + 'e'.repeat(64) + '.json';
const frame = { x: 0, y: 0, w: 60, h: 120, cx: 30, cy: 110 };
const manifest = {
  schemaVersion: 1, format: 'nodeuo.character-world', wearer: 400,
  atlases: [{ file: 'art/characters/test.png', w: 180, h: 120, scale: 2 }],
  layouts: { body: { 4: { 1: [frame] } } },
  parts: {
    body: { layout: 'body', atlas: 0 }, shirt: { layout: 'body', atlas: 0, dx: 60 },
    pants: { layout: 'body', atlas: 0, dx: 120 },
  },
  looks: [{ body: 'body', optional: [4, 5], slots: {
    4: [{ part: 'pants', items: [0x1539] }], 5: [{ part: 'shirt', items: [0x1517] }],
  } }],
};

const actors = [];
let previous, player, stop, lookup, native;
function join(id, x = 100) {
  const mob = Object.assign(world.ensureMobile(0x02001000 + id), { body: 400, map: 1, x, y: 100, direction: 4 });
  actors.push(mob);
  return mob;
}

beforeEach(() => {
  previous = { player: world.player, pack: assets.graphicsVersion, index: assets._originalArt, atlas: assets.mobilesAtlas };
  assets.graphicsVersion = 'originals';
  assets._originalArt = { characterSets: { 400: { world: file } } };
  assets.mobilesAtlas = { bodies: {} };
  world.player = player = join(0);
  lookup = vi.spyOn(atlas, 'originalCharacterFrame').mockReturnValue(null);
  native = vi.spyOn(assets, 'mobileFrameTexture').mockResolvedValue(null);
  vi.stubGlobal('fetch', vi.fn(async () => Response.json(manifest)));
});

afterEach(() => {
  stop?.();
  stop = null;
  for (const mob of actors) world.removeEntity(mob.serial);
  actors.length = 0;
  world.player = previous.player;
  assets.graphicsVersion = previous.pack;
  assets._originalArt = previous.index;
  assets.mobilesAtlas = previous.atlas;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('warms a nearby NPC already in the world and the final outfit of a new arrival during terrain loading', async () => {
  const resident = join(1);
  world.equipOnMobile(resident, 5, { itemId: 0x1517, serial: 0x40000101 });
  const gate = Promise.withResolvers();
  vi.mocked(fetch).mockReturnValueOnce(gate.promise);
  stop = prepareArrivalCharacters();
  const arrival = join(2);
  bus.emit('mobile:incoming', arrival);
  world.equipOnMobile(arrival, 4, { itemId: 0x1539, serial: 0x40000102 });
  bus.emit('mobile:equip', { mobile: arrival.serial });
  bus.emit('mobile:incoming', join(3, 119));
  bus.emit('mobile:incoming', Object.assign(join(4), { map: 2 }));
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(lookup).not.toHaveBeenCalled();
  gate.resolve(Response.json(manifest));
  await warmCharacterSet(assets, 400);
  expect(lookup.mock.calls.map(([, , rect]) => rect.x)).toEqual([0, 0, 60, 0, 120]);
  stop();
  stop = null;
  bus.emit('mobile:incoming', join(5));
  await Promise.resolve();
  expect(lookup).toHaveBeenCalledTimes(5);
  expect(native).not.toHaveBeenCalled();
});

it('leaves Classic untouched and abandons stale character requests after a scene change', async () => {
  assets.graphicsVersion = 'classic';
  expect(prepareArrivalCharacters()).toBeUndefined();
  expect(fetch).not.toHaveBeenCalled();
  assets.graphicsVersion = 'originals';
  stop = prepareArrivalCharacters();
  const loading = warmCharacterSet(assets, 400);
  world.player = null;
  await loading;
  expect(lookup).not.toHaveBeenCalled();
  expect(native).not.toHaveBeenCalled();
});

it('skips duplicate native requests during sheet decoding but still prepares unsupported outfits', async () => {
  await warmCharacterSet(assets, 400);
  vi.spyOn(assets, 'mobileActionExists').mockReturnValue(true);
  const queue = new MobilePreparation();
  queue.offer(player);
  await Promise.resolve();
  expect(lookup).toHaveBeenCalledTimes(1);
  expect(native).not.toHaveBeenCalled();
  world.equipOnMobile(player, 4, { itemId: 0xfffe, serial: 0x40000103 });
  queue.offer(player);
  await Promise.resolve();
  expect(native).toHaveBeenCalledWith(400, 4, 1, 0, false);
  queue.destroy();
});
