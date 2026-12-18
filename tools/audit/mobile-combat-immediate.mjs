import assert from 'node:assert/strict';
import { mobileIncoming, playerAnimation } from '../../packages/protocol/src/index.js';
import { classicPacketForClient } from '../../apps/server/src/net/classic-packet-compatibility.js';
import { observe } from './mobile-combat.mjs';

// Keep the real keyboard dispatcher and outbound client code. Replace only
// the server's reaction to an attack or cast in this disposable GM Land tab.
async function arm(play, { action, target, key }) {
  const { net, world } = window.__uo;
  const { bus } = await import('/src/core/event-bus.js');
  const { hotkeys, MacroAction } = await import('/src/managers/hotkeys-manager.js');
  const { buildAttackReq, buildTextCommand } = await import('/src/net/outgoing.js');
  if (world.player.warMode) throw Error('Expected peaceful player without prior warmode');
  const cast = action === 'cast';
  hotkeys.bind(key, {}, cast ? MacroAction.CastHeal : MacroAction.AttackClosest);
  const expected = cast ? buildTextCommand(0x56, '4') : buildAttackReq(target);
  const socket = net.ws, original = socket.send;
  let pose, keyToSendMs, sendToAnimationMs, commands = 0, animations = 0, hover = 0, sent;
  const off = [
    bus.on('spell:aim', value => { if (value) hover++; }),
    bus.on('anim:custom', event => {
      if (event.serial !== world.player.serial) return;
      animations++;
      sendToAnimationMs = +(performance.now() - sent).toFixed(2);
    }),
  ];
  socket.send = function (bytes) {
    if (bytes[0] !== 0x05 && !(bytes[0] === 0x12 && bytes[3] === 0x56)
        && !(bytes[0] === 0xbf && bytes[3] === 0 && bytes[4] === 0x1c)) return original.call(this, bytes);
    commands++;
    if (commands !== 1 || bytes.length !== expected.length || !expected.every((v, i) => bytes[i] === v)) return;
    sent = performance.now();
    const event = window.event;
    if (event?.isTrusted && event.type === 'keydown') keyToSendMs = +(sent - event.timeStamp).toFixed(2);
    // Let the synchronous input handler finish. No I/O, idle frame or
    // prediction timeout may precede the incoming animation packet.
    pose = Promise.resolve().then(play);
  };
  return {
    async result() {
      if (!pose) throw Error('No matching ' + action + ' command from ' + key);
      const row = await pose;
      return { ...row, commands, animations, hover, keyToSendMs, sendToAnimationMs };
    },
    dispose() {
      socket.send = original;
      for (const unsubscribe of off) unsubscribe();
      hotkeys.unbind(key, {});
    },
  };
}

export async function immediateCombat(page, report, delayMs) {
  const { serial, x, y, z } = await page.evaluate(() => {
    const { serial, x, y, z } = window.__uo.world.player;
    return { serial, x, y, z };
  });
  const target = 0x30000000;
  const dummy = classicPacketForClient({ clientVersion: { major: 7, minor: 0, revision: 99, patch: 0 } },
    mobileIncoming({ serial: target, body: 17, x: x + 2, y, z, direction: 6, notoriety: 5, equipment: [] }));
  await page.evaluate(bytes => window.__uo.net._dispatch(Uint8Array.from(bytes)), [...dummy]);
  const result = {
    simulation: 'GM Land. Fresh browser context per delay. Actual keyboard Heal and Attack Closest, intercepted at WebSocket.send. Local target and immediate 0x6E response. No gameplay on the server.',
    delayMs, requests: [], actions: [],
  };
  (report.immediate ??= []).push(result);
  const mobileAsset = /\/assets\/(?:classic-poses\/[^/]+\.(?:png|json)|mobiles-atlas-[^/]+\.(?:png|ktx2))(?:\?|$)/i;
  const delay = async route => {
    result.requests.push(new URL(route.request().url()).pathname);
    if (delayMs) await new Promise(resolve => setTimeout(resolve, delayMs));
    await route.fallback();
  };
  await page.route(mobileAsset, delay);
  try {
    for (const [action, group, key] of [['cast', 16, 'F6'], ['attack', 9, 'F7']]) {
      const packet = [...playerAnimation({ serial, action: group, frameCount: 7 })];
      for (const pass of ['first', 'repeat']) {
        const pose = await page.evaluateHandle(observe, { group, packet });
        const probe = await pose.evaluateHandle(arm, { action, target, key });
        try {
          const before = result.requests.length;
          await page.keyboard.press(key);
          const row = { action, pass, ...await probe.evaluate(p => p.result()) };
          row.requests = result.requests.length - before;
          result.actions.push(row);
          console.log('Immediate', delayMs, action, pass, JSON.stringify({
            firstFrame: row.firstDressedFrame, firstDressedMs: row.firstDressedMs, frames: row.frames, endedMs: row.endedMs,
            waiting: row.waiting, requests: row.requests, keyToSendMs: row.keyToSendMs, commands: row.commands,
          }));
        } finally {
          await probe.evaluate(p => p.dispose());
          await probe.dispose();
          await pose.dispose();
        }
      }
    }
  } finally {
    await page.unroute(mobileAsset, delay);
  }
  const sum = field => result.actions.reduce((n, row) => n + row[field], 0);
  result.summary = {
    lateFirstPoses: result.actions.filter(row => row.firstDressedFrame !== 0).length,
    bodyGaps: sum('bodyGaps'), layerGaps: sum('layerGaps'), outOfSync: sum('outOfSync'),
    extraCommands: sum('commands') - result.actions.length,
  };
}

export function verifyImmediate({ immediate }) {
  for (const { delayMs, actions } of immediate) {
    for (const row of actions) {
      const label = [delayMs, row.action, row.pass].join(' ');
      assert.equal(row.commands, 1, label + ' command count');
      assert.equal(row.animations, 1, label + ' animation count');
      assert.equal(row.hover, 0, label + ' unexpected hover');
      assert.ok(row.keyToSendMs != null, label + ' command deferred past keydown');
      assert.ok(row.ended && row.tracks.length > 2, label + ' missing clothes or unfinished action');
      assert.equal(row.bodyGaps + row.layerGaps + row.outOfSync, 0, label + ' body/gear discontinuity');
      assert.deepEqual(row.handoff.missing, [], label + ' incomplete return to rest');
      assert.deepEqual(row.dressedFrames, [0, 1, 2, 3, 4, 5, 6], label + ' first pose or progression lost');
      assert.ok(row.tracks.every(track => track.frames === 7), label + ' frozen equipment');
      if (row.pass === 'repeat') assert.equal(row.waiting, 0, label + ' warm pose did not resolve immediately');
      else assert.ok(row.requests > 0 && row.tracks.some(t => !t.firstCached), label + ' cold pose not exercised');
    }
  }
}
