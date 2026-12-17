import assert from 'node:assert/strict';

// Use the game's camera, mobile renderer, worker and textures in a private
// scene. Advance the clock by hand to inspect the exact frame at admission.
export async function checkEncounter(assets, gets) {
  const fixture = await assets.evaluate(async manager => {
    const { gc, net, world } = window.__uo;
    net.send = () => {};
    world.mapId = 1;
    const spawn = (serial, body, tiles) => Object.assign(world.ensureMobile(serial), {
      body, bodyId: body, direction: 3, map: 1, x: 1845 + tiles, y: 2748 - tiles, z: 0,
    });
    const player = world.player = spawn(0xca50, 400, 0);
    player.isPlayer = true;
    const { GameScene } = await gc.scene._prepareWorld();
    // LoginScene.unload restarts Pixi's ticker. Stop it before the first
    // world frame so the fixture advances only on the explicit ticks below.
    const loading = gc.setScene(new GameScene(gc));
    gc.app.ticker.stop();
    await loading;
    const { camera } = window.__uo;
    camera.setZoom(2);
    camera.follow(player.x, player.y);
    camera.apply(gc.world);
    const cold = [...manager._originalCreatureAnimations].filter(([, entry]) =>
      entry.type === 'ANIMAL' && !entry.flags && !entry.variantOf && entry.shard?.bounds?.halfWidth <= 64
      && entry.actions[0]?.dirs[0]?.length > 1);
    if (cold.length < 2) throw Error('Expected two unrequested small animal banks');
    const [[body, front], [other, rear]] = cold;
    const tiles = Math.floor((camera.viewW / (2 * camera.zoom) + 64 + 44) / 44) + 1;
    const a = spawn(0xca51, body, tiles);
    const b = spawn(0xca52, other, -tiles);
    const renderer = gc.scene._mobiles;
    renderer.update(0, performance.now());
    if (![a, b].every(m => renderer.sprites.get(m.serial)?._anim.deferred)) throw Error('Expected dormant actors');
    return { body, file: front.shard.file, behind: rear.shard.file };
  });
  const result = await assets.evaluate(async (manager, { body }) => {
    const { gc, world } = window.__uo;
    const renderer = gc.scene._mobiles;
    const player = world.player;
    const timeout = performance.now() + 15000;
    const wait = async predicate => {
      while (!predicate()) {
        if (performance.now() > timeout) throw Error('Encounter timeout ' + JSON.stringify(renderer.encounters.stats));
        await new Promise(resolve => setTimeout(resolve, 10));
      }
    };
    // Measure a crossing during an ongoing walk. Allow the local player's
    // ordinary walking cycle to finish loading before timing the animal.
    await manager.prefetchMobileCycle(player.body, 0, 0);
    await wait(() => manager.canPrepareCreature());
    if (!manager._originalCreatureAnimations.get(body)?.shard) throw Error('Premature creature request');
    const start = performance.now();
    player.x++; player.y--;
    player.beginMoveStep(1, -1, 0, 400, start, false);
    // The animal crosses our path perpendicular to the camera stride.
    const animal = world.mobiles.get(0xca51);
    animal.x++; animal.y++;
    animal.beginMoveStep(1, 1, 0, 400, start, false);
    world.markSpatialDirty();
    const lead = { dx: 1, dy: -1, tiles: 1, until: start + 400 };
    renderer.update(0, start, lead);
    await wait(() => !renderer.encounters.pending);
    const anim = manager._originalCreatureAnimations.get(body);
    if (anim.shard || !renderer.encounters.stats.ready) throw Error('No first pose prepared ' + JSON.stringify({
      ...renderer.encounters.stats, predict: renderer.encounters.predict, cold: !!anim.shard,
      selected: renderer.encounters.best?.serial, capacity: manager.canPrepareCreature(),
    }));
    const files = anim.actions[0].dirs[0].map(row => row.customFile);
    const sprite = renderer.sprites.get(0xca51);
    if (sprite._sprite || sprite.container.visible) throw Error('Speculation rendered the offscreen actor');
    return { files, preparationMs: performance.now() - start };
  }, fixture);
  assert.equal(gets.filter(path => path === fixture.file).length, 1);
  assert.deepEqual(gets.filter(path => result.files.includes(path)), [result.files[0]]);
  const arrival = await assets.evaluate(() => {
    const { gc, camera, world } = window.__uo;
    const player = world.player;
    const renderer = gc.scene._mobiles;
    camera.follow(player.x, player.y);
    camera.apply(gc.world);
    renderer.update(1 / 60, player.offsetEndAt - 1);
    const sprite = renderer.sprites.get(0xca51);
    return { visible: sprite.container.visible && sprite._sprite?.visible,
      file: sprite._sprite?.texture?._uoGfxV2File, ...renderer.encounters.stats };
  });
  assert.equal(arrival.visible, true);
  assert.equal(arrival.file, result.files[0]);
  assert.equal(arrival.used, 1);
  assert.ok(!gets.includes(fixture.behind), 'An animal behind the player should stay cold');
  console.log('Creature encounter', JSON.stringify({ ...arrival, preparationMs: result.preparationMs }));
}
