// Runs in the same browser and frame loop as enhanced-2d-browser. Clock
// starts before the outbound delay and ends after the matching Pixi render.
export async function receiveTransitions({ url, stages, enhanced, equipment, serials, origin, y, jitter }) {
  const { net, world, gc } = window.__uo;
  const { buildMovementReq } = await import('/src/net/outgoing.js');
  const { frameServerStream } = await import('/src/net/incoming-table.js');
  const { handleNodeUOJsonMessage } = await import('/src/net/nodeuo-modern.js');
  const socket = new WebSocket(url);
  socket.binaryType = 'arraybuffer';
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
  const live = sprite => sprite?.visible && sprite.texture && !sprite.texture.destroyed;
  const replicas = { worldBaseline: 1, worldSequence: 0, entityRevisions: new Map() };
  const sprites = gc.scene._mobiles.sprites;
  const serial = serials[0];
  const actor = () => world.mobiles.get(serial);
  function dressed() {
    const m = actor(), sprite = sprites.get(serial);
    return sprite?.container.visible && live(sprite._sprite) && m?.equipment.size === equipment.length &&
      equipment.every(e => {
        const slot = m.equipment.get(e.layer);
        return slot?.serial === e.serial && slot.itemId === e.itemId && slot.hue === e.hue &&
          live(sprite._equipSprites.get(e.layer));
      });
  }
  let error, probe, ready = false, delivered = 0, lastFrame = performance.now();
  const samples = [];
  function afterRender() {
    const now = performance.now();
    if (probe?.deadline != null) probe.deadlineFrame ??= now - probe.started;
    if (probe?.receipt != null && probe.frame == null && dressed()) {
      // The first stride can still be on the previous pixel at t=0.
      // Check the renderer consumed the lerp rather than waiting one
      // additional frame for the first rounded pixel displacement.
      if (!probe.step || sprites.get(serial)._lastMoveAt > probe.previousMove) {
        probe.frame = now - probe.started;
        probe.frameInterval = now - lastFrame;
      }
    }
    lastFrame = now;
  }
  async function until(fn, label) {
    const limit = performance.now() + 5000;
    while (!fn()) {
      if (error) throw error;
      if (performance.now() > limit) throw Error(label + ' ' + JSON.stringify({
        probe, position: [actor()?.x, actor()?.direction], dressed: dressed(), ready, delivered,
      }));
      await sleep(5);
    }
    if (error) throw error;
  }
  function dispatch(data) {
    if (data === 'ready') { ready = true; return; }
    if (typeof data === 'string' && data.startsWith('deadline ')) {
      if (data !== 'deadline ' + probe?.seq) throw Error('Unmatched movement marker');
      probe.deadline = performance.now() - probe.started;
      return;
    }
    if (typeof data === 'string') {
      // Isolate sequence numbers and ACKs from the lab's own live session.
      const saved = world.nodeUOModern;
      world.nodeUOModern = replicas;
      try {
        const accepted = handleNodeUOJsonMessage({
          sendNodeUOMessage(message) {
            if (message.kind !== 'ack') throw Error('Unexpected resync');
            return true;
          },
        }, JSON.parse(data));
        if (!enhanced || !accepted) throw Error('Rejected observer delta');
      } finally { world.nodeUOModern = saved; }
    } else {
      const { packets, warnings, consumed } = frameServerStream(new Uint8Array(data));
      if (warnings.length || consumed !== data.byteLength) throw Error('Invalid classic frame');
      for (const packet of packets) {
        if (packet[0] === 0x22) {
          if (packet[1] !== probe?.seq || probe.ack != null) throw Error('Unexpected ACK');
          probe.ack = performance.now() - probe.started;
        } else if (packet[0] === 0x21) throw Error('Rejected step');
        else net._dispatch(packet);
      }
    }
    if (probe && probe.receipt == null && actor()?.x === probe.expected && actor().y === y &&
        (actor().direction & 7) === probe.facing) {
      probe.receipt = performance.now() - probe.started;
      delivered++;
    }
  }
  // One ordered delay line per direction. A later frame cannot overtake
  // an earlier frame even when its jitter sample is shorter.
  let line = Promise.resolve(), due = 0;
  const latency = n => jitter ? 18 + (n * 7) % 13 : 0;
  socket.onmessage = ({ data }) => {
    due = Math.max(due, performance.now() + latency((probe?.seq ?? 0) + 3));
    const at = due;
    line = line.then(async () => {
      if (at > performance.now()) await sleep(at - performance.now());
      dispatch(data);
    }).catch(e => { error = e; });
  };
  socket.onclose = () => { error ??= Error('Transition link closed'); };
  gc.app.ticker.add(afterRender, null, -100);
  let nextStep = 0;
  try {
    await until(() => socket.readyState === 1, 'open');
    for (const stage of [...stages, { count: 0 }]) {
      ready = false;
      socket.send('next');
      await until(() => ready && serials.every((s, i) => world.mobiles.has(s) === (i < stage.count)) &&
        (stage.count ? dressed() : serials.every(s => !sprites.has(s))), 'visibility');
      if (!stage.count) break;
      for (const [i, facing] of [2, 6, 6, 2].entries()) {
        const step = i % 2 === 0;
        if (step) await sleep(Math.max(0, nextStep - performance.now()));
        const previousMove = sprites.get(serial)._lastMoveAt;
        const seq = samples.length + 1;
        const expected = origin + (i < 2 ? 9 : 8);
        const priority = expected === origin + 8 || !!stage.combat;
        const packet = buildMovementReq(0x80 | facing, seq);
        probe = { seq, step, facing, expected, previousMove, priority, started: performance.now() };
        if (step) nextStep = probe.started + 235;
        if (jitter) await sleep(latency(seq));
        socket.send(packet);
        await until(() => probe.ack != null && probe.frame != null && probe.deadlineFrame != null, 'movement');
        if (!dressed() || actor().x !== expected || actor().y !== y) throw Error('Wrong gear or final position');
        samples.push({ ...stage, ...probe });
        probe = null;
      }
    }
    await sleep(250);
    if (error) throw error;
    if (delivered !== samples.length || serials.some(s => world.mobiles.has(s) || sprites.has(s)))
      throw Error('Stale or missing actor');
    return samples;
  } finally {
    gc.app.ticker.remove(afterRender, null);
    socket.close();
  }
}
