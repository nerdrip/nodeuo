import assert from 'node:assert/strict';

async function movement(wait) {
  const { world, gc } = window.__uo;
  const { assets } = await import('/src/assets/asset-manager.js');
  const { movementStats } = await import('/src/managers/walker.js');
  const player = world.player;
  const actor = gc.scene._mobiles.sprites.get(player.serial);
  const idle = () => !movementStats.pending && player.offsetEndAt <= performance.now() && actor._anim.action === 'idle';
  const deadline = performance.now() + 5000;
  while (wait && !idle() && performance.now() < deadline) await new Promise(resolve => requestAnimationFrame(resolve));
  const banks = [];
  for (const [bank, index] of assets._classicCombat) {
    if ([...index.shards.values()].some(row => row.ready)) banks.push(bank);
  }
  return {
    x: player.x, acks: movementStats.acks, rejects: movementStats.rejects, banks, war: player.warMode, idle: idle(),
  };
}

export async function peacefulStep(page) {
  const before = await page.evaluate(movement);
  let requests = 0;
  const count = request => {
    if (new URL(request.url()).pathname.startsWith('/assets/classic-poses/combat-')) requests++;
  };
  page.on('request', count);
  try {
    try {
      await page.keyboard.down('ArrowRight');
      await page.waitForFunction(x => window.__uo.world.player.x > x, before.x, { timeout: 5000 });
    } finally {
      await page.keyboard.up('ArrowRight');
    }
    const after = await page.evaluate(movement, true);
    const row = { steps: after.x - before.x, acks: after.acks - before.acks, rejects: after.rejects - before.rejects,
      requests, banksBefore: before.banks, banksAfter: after.banks };
    console.log('Peaceful step', row);
    assert.ok(!before.war && !after.war && after.idle && row.steps && row.acks >= row.steps && !row.rejects);
    assert.equal(requests, 0, 'Walking fetched combat metadata');
    assert.deepEqual(after.banks, before.banks, 'Walking prepared combat banks');
    return row;
  } finally {
    page.off('request', count);
  }
}

// This fixed GM Land outfit uses exact Classic People groups. Look only at
// existing metadata and resident atlas sources. Even a sync frame lookup
// would populate the crop cache and change the observation.
async function listen(spell) {
  const { gc, world } = window.__uo;
  const { assets } = await import('/src/assets/asset-manager.js');
  const { bus } = await import('/src/core/event-bus.js');
  const { clientPerformanceGovernor } = await import('/src/shared/runtime-governor.js');
  const { classicPose } = await import('/src/assets/classic-poses.js');
  const { mobileStrip } = await import('/src/assets/classic-mobile-atlas.js');
  const player = world.player;
  const actor = gc.scene._mobiles.sprites.get(player.serial);
  const direction = actor._anim.direction;
  const layers = [[0, player.body]];
  for (const [layer, sp] of actor._equipSprites) {
    if (!sp.visible) continue;
    const item = player.equipment.get(layer);
    layers.push([layer, assets.resolveEquipAnim(player.body, item.itemId, item.hue).animBody]);
  }
  const groups = (spell ? [16] : [9, 20]).map(group => {
    const cycles = layers.map(([layer, body]) => {
      const frames = assets.mobilesAtlas.bodies[body]?.actions[group]?.dirs[direction];
      if (!frames?.length) throw Error('Missing audit cycle ' + [body, group, direction]);
      return { layer, body, frames };
    });
    function missing() {
      return cycles.filter(({ body, frames }) => !frames.every(meta => {
        const pose = classicPose(assets, body, group, frames.length, meta);
        const page = assets._atlasPages.get(pose?.page.key) ?? mobileStrip(assets, body, meta)
          ?? assets._atlasPages.get(assets._atlasPageKey('mobiles', meta.page));
        return page && !page.destroyed && !page.source.destroyed;
      })).map(c => c.layer);
    }
    const needed = missing();
    return { group, missing, needed, readyMs: needed.length ? null : 0 };
  });
  let icon, point;
  if (spell) {
    const { UseSpellButtonGump } = await import('/src/ui/gumps/use-spell-button-gump.js');
    const { spellById } = await import('/src/ui/gumps/spell-data.js');
    icon = new UseSpellButtonGump(spellById(4), 340, 250);
    gc.scene._ui.addGump(icon);
    const bounds = icon.node.getBounds();
    point = { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 };
  }
  const signal = spell ? 'spell:aim' : 'player:warmode';
  let at, sent, pressure, stanceMs, cancelled = false, unintended = 0, gaps = 0;
  const off = [
    bus.on(signal, event => {
      if (spell && !event && at != null) cancelled = true;
      if (at == null && (spell ? event?.id === 4 : event?.warMode)) {
        at = performance.now();
        pressure = clientPerformanceGovernor.level;
      }
    }),
    bus.on('anim:custom', event => { if (event.serial === player.serial) unintended++; }),
    bus.on('diorama:spell', () => { unintended++; }),
  ];
  return {
    start() { sent = performance.now(); return point; },
    async wait() {
      const deadline = sent + 4000;
      while (performance.now() < deadline) {
        if (at != null) {
          const complete = layers.every(([layer]) => {
            const sp = layer ? actor._equipSprites.get(layer) : actor._sprite;
            return sp?.visible && sp.renderable && !sp.texture?.destroyed;
          });
          if (!complete) gaps++;
          if (!spell && complete && stanceMs == null && actor._equipGroup === 7) {
            stanceMs = +(performance.now() - at).toFixed(1);
          }
          for (const row of groups) {
            if (row.readyMs == null && !row.missing().length) row.readyMs = +(performance.now() - at).toFixed(1);
          }
          // Keep the pointer over Heal through the ordinary hover delay
          // even if an earlier animation left native pages resident.
          const settled = spell ? performance.now() - at >= 100 : stanceMs != null;
          if (settled && groups.every(row => row.readyMs != null)) break;
        }
        await new Promise(resolve => requestAnimationFrame(resolve));
      }
      return {
        signal, pressure, signalMs: at == null ? null : +(at - sent).toFixed(1), direction, war: player.warMode,
        layers: layers.map(([layer]) => layer), cancelled, unintended, gaps, stanceMs,
        groups: groups.map(({ group, needed, readyMs, missing }) =>
          ({ group, needed, residentBeforeSignal: !needed.length, readyMs, missing: missing() })),
      };
    },
    dispose() {
      for (const unsubscribe of off) unsubscribe();
      if (icon) gc.scene._ui.removeGump(icon);
    },
  };
}

export async function cue(page, spell, report) {
  const probe = await page.evaluateHandle(listen, spell);
  try {
    const point = await probe.evaluate(p => p.start());
    if (spell) await page.mouse.move(point.x, point.y);
    else await page.keyboard.press('Tab');
    const row = await probe.evaluate(p => p.wait());
    report.push(row);
    console.log('Combat prediction', JSON.stringify(row));
    assert.ok(row.signalMs != null && !row.cancelled && !row.unintended && row.war === !spell, row.signal);
    assert.equal(row.gaps, 0, 'Lost a visible layer while preparing ' + row.signal);
    if (!spell) assert.ok(row.stanceMs != null, 'Missing the fighting stance');
    for (const g of row.groups) {
      assert.ok(g.readyMs != null && !g.missing.length, 'Incomplete predicted group ' + g.group);
    }
  } finally {
    if (spell) await page.mouse.move(2, 2);
    await probe.evaluate(p => p.dispose());
    await probe.dispose();
  }
}
