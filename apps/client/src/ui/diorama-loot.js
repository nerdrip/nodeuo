import { staticEntry } from '../shared/tiledata.js';
import { dragDrop } from '../managers/drag-drop.js';
import { bus } from '../core/event-bus.js';
import './styles/diorama-loot.css';

export function label(assets, item) {
  const name = item.name || staticEntry(assets.tiledata, item.itemId)?.name || 'Item';
  const text = name.replace(/%([^%/]*)\/?([^%]*)%/g, (_, plural, one) => (item.amount > 1 ? plural : one));
  return (
    text.charAt(0).toUpperCase() +
    text.slice(1) +
    (item.amount > 1 && /^(gold|silver) coin$/i.test(text) ? 's' : '')
  );
}
export async function picture(canvas, assets, id) {
  try {
    const tex = await assets.staticTexture(id);
    if (!canvas.isConnected || !tex?.frame) return;
    const { x, y, width: w, height: h } = tex._uoAtlasOriginalFrame ?? tex.frame,
      d = tex.source?.resolution || 1;
    const scale = Math.min(4, 38 / Math.max(w, h)),
      ctx = canvas.getContext('2d');
    ctx.imageSmoothingEnabled = false;
    const draw = (img) =>
      ctx.drawImage(
        img,
        x * d,
        y * d,
        w * d,
        h * d,
        (42 - w * scale) / 2,
        (42 - h * scale) / 2,
        w * scale,
        h * scale,
      );
    try {
      draw(tex.source.resource);
    } catch {
      // Compressed GPU pages have no CPU pixels. Use the same local PNG
      // companion as Pixi's gump hit testing, without reading back WebGL.
      if (!tex._uoAtlasPageUrl) return;
      const img = new Image();
      img.src = tex._uoAtlasPageUrl.replace(/\.ktx2$/i, '.png');
      await img.decode();
      if (canvas.isConnected) draw(img);
    }
  } catch {
    /* The item name and action remain available without a sprite. */
  }
}

// Mirror only live, nearby world containers. Ordinary windows, spellbooks,
// bank boxes, trading and nested inventories retain their full Pixi view.
export function lootDrawer({ root, scene, world, assets, unlock, exit, enabled, show }) {
  const panel = document.createElement('aside');
  panel.className = 'd-loot';
  panel.hidden = true;
  panel.setAttribute('aria-label', 'Open container');
  panel.innerHTML = `<div class="d-loot-head"><div><small>CONTENTS</small><h3></h3></div><button aria-label="Close container" title="Close (Esc)">×</button></div>
    <div class="d-loot-list"></div><div class="d-loot-foot"><span aria-live="polite"></span><button data-native>Full bag</button><button data-iso>Open in 2D</button></div>`;
  root.appendChild(panel);
  const el = (q) => panel.querySelector(q),
    list = el('.d-loot-list'),
    info = el('span');
  let serial = 0,
    dirty = false,
    offset = 0,
    nextTake = 0,
    gump,
    facet,
    preview;
  const size = 6;
  function dismiss(keep = false) {
    if (!serial) return;
    const old = gump;
    serial = 0;
    gump = null;
    preview = undefined;
    list.replaceChildren();
    panel.hidden = true;
    if (!keep && old && scene._ui?.findGump((g) => g === old)) scene._ui.removeGump(old);
    if (!keep) root.focus({ preventScroll: true });
  }
  function nearby(item) {
    const p = world.player;
    return (
      item &&
      p &&
      !item.parent &&
      !item.hidden &&
      !(item.flags & 0x80) &&
      (item.map ?? facet) === world.mapId &&
      facet === world.mapId &&
      Math.max(Math.abs(p.x - item.x), Math.abs(p.y - item.y)) <= 2
    );
  }
  function take(id) {
    const it = world.items.get(id),
      pack = world.player?.equipment?.get?.(21);
    if (!serial || it?.parent !== serial || !nearby(world.items.get(serial))) return;
    if (!pack || dragDrop.isHolding() || performance.now() < nextTake) return;
    if (!dragDrop.tryLift(it)) return;
    // The existing drag manager serializes UO lift/drop. Do not remove a row
    // locally: only the shard's updates determine success or a bounced item.
    dragDrop.dropToContainer(pack.serial, 0xffff, 0xffff);
    nextTake = performance.now() + 360;
  }
  function render() {
    dirty = false;
    const items = [...world.childrenOf(serial)];
    const top = items.slice(0, 5);
    if (
      !preview ||
      top.length !== preview.length ||
      top.some((it, i) => it.itemId !== preview[i].id || it.amount !== preview[i].amount)
    ) {
      preview = top.map((it) => ({
        id: it.itemId,
        amount: it.amount,
        name: staticEntry(assets.tiledata, it.itemId)?.name?.toLowerCase() ?? '',
      }));
    }
    if (offset >= items.length) offset = Math.max(0, Math.floor((items.length - 1) / size) * size);
    list.replaceChildren();
    for (const it of items.slice(offset, offset + size)) {
      const row = document.createElement('div');
      row.className = 'd-loot-row';
      row.innerHTML =
        '<canvas width="42" height="42" aria-hidden="true"></canvas><div><b></b><small></small></div><button>Take</button>';
      const name = label(assets, it);
      row.querySelector('b').textContent = name;
      row.querySelector('small').textContent = '× ' + (it.amount || 1).toLocaleString('en-US');
      const btn = row.querySelector('button');
      btn.setAttribute('aria-label', 'Take ' + name);
      btn.onclick = () => take(it.serial);
      list.appendChild(row);
      picture(row.querySelector('canvas'), assets, it.itemId);
    }
    if (!items.length) list.textContent = 'Nothing inside.';
    info.textContent = items.length + ' ' + (items.length === 1 ? 'item' : 'items');
    if (items.length > size)
      for (const step of [-size, size]) {
        const button = document.createElement('button');
        button.disabled = offset + step < 0 || offset + step >= items.length;
        button.textContent = step < 0 ? 'Previous' : 'Next';
        button.onclick = () => {
          offset += step;
          dirty = true;
        };
        list.appendChild(button);
      }
  }
  function check() {
    if (!serial) return 0;
    if (!nearby(world.items.get(serial)) || !scene._ui?.findGump((g) => g === gump)) dismiss();
    else if (dirty) render();
    return serial;
  }
  el('.d-loot-head button').onclick = () => dismiss();
  el('[data-native]').onclick = () => {
    if (!check()) return;
    const native = gump;
    dismiss(true);
    show(native);
  };
  el('[data-iso]').onclick = () => {
    dismiss(true);
    exit();
  };
  const off = [
    bus.on('container:open', ({ serial: id, gumpId }) => {
      const it = world.items.get(id >>> 0);
      facet = world.mapId;
      const native = scene._ui?.findGump((g) => g.type === 'container' && g.containerSerial === id >>> 0);
      if (!enabled() || !native || !nearby(it) || gumpId >= 0xffb1) return;
      dismiss();
      unlock();
      serial = id >>> 0;
      gump = native;
      offset = 0;
      dirty = true;
      el('h3').textContent = label(assets, it);
      panel.hidden = false;
      check();
    }),
    ...['entity:removed', 'container:contents', 'container:item-update', 'drag:rejected'].map((type) =>
      bus.on(type, () => {
        if (serial) dirty = true;
      }),
    ),
  ];
  return {
    check,
    dismiss,
    get preview() {
      return preview;
    },
    get visible() {
      return !!serial;
    },
    dispose() {
      for (const f of off) f();
      dismiss(true);
    },
  };
}
