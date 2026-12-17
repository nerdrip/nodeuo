import { childrenOf, findItemBy } from '../world/items.js';

const facets = [[7168, 4096], [7168, 4096], [2304, 1600], [2560, 2048], [1448, 1448], [1280, 4096]];
const onMap = (map, x, y) => [map, x, y].every(Number.isInteger) && !!facets[map] &&
  x >= 0 && y >= 0 && x < facets[map][0] && y < facets[map][1];
const title = value => typeof value === 'string'
  ? value.replace(/[\u0000-\u001f\u007f<>]/g, ' ').trim().slice(0, 48) : '';
const kinds = new Set(['note', 'ore', 'timber', 'treasure', 'danger', 'harbor']);
const point = p => ({ x: p.x, y: p.y });

export function validMapPath(map, points, max = 96) {
  return Array.isArray(points) && points.length >= 2 && points.length <= max &&
    points.every(p => onMap(map, p?.x, p?.y));
}

export function validMapPoint(map, x, y) {
  return onMap(map, x, y);
}

function chartFrom(s) {
  if (!s || !title(s.label) || !onMap(s.map, s.x, s.y)) return null;
  const { map, route = [], strokes = [], pins = [] } = s;
  if (!Array.isArray(route) || !Array.isArray(strokes) || !Array.isArray(pins) || pins.length > 32 ||
      strokes.length > 12 || (!pins.length && !strokes.length && !route.length) ||
      (route.length && !validMapPath(map, route, 50)) ||
      strokes.some(line => !validMapPath(map, line)) ||
      pins.some(p => !onMap(map, p?.x, p?.y) || !title(p.label))) return null;
  return { map, ...point(s), label: title(s.label), route: route.map(point), strokes: strokes.map(line => line.map(point)),
    pins: pins.map(p => ({ ...point(p), kind: kinds.has(p.kind) ? p.kind : 'note', label: title(p.label),
      color: Number.isInteger(p.color) ? p.color & 0xFFFFFF : 0xffd06a })) };
}

const isPaper = item => item?.itemId === 0x14eb && (item.playerMap || item.definitionId === 'cartographer-paper');
function paper(state, serial, blank = false) {
  const { world } = state.ctx;
  const m = state.mobile;
  if (!m || m.ghost || m.dead || m.isDead || (m.hp ?? 1) <= 0 || !world?.items) return null;
  const pack = [...childrenOf(world, state.mobile.serial)].find(it => it.layer === 21);
  if (!pack) return null;
  const eligible = item => isPaper(item) && (item.amount ?? 1) === 1 &&
    (serial == null || serial === item.serial) && (!blank || (!item._atlas && !item._mapPins?.length));
  // Prefer purchased paper. The unlimited practice map from [map is account-bound.
  return (blank && findItemBy(world, pack.serial, item => !item.accountBound && eligible(item))) ||
    findItemBy(world, pack.serial, eligible);
}

export function inscribeChart(state, source) {
  const chart = chartFrom(source);
  if (!chart) return { ok: false, error: 'Check the title, facet and point limits on your chart.' };
  const blank = paper(state, source.serial, true);
  if (!blank) return { ok: false, error: 'Carry an empty map. Use [map in chat for a fresh sheet.' };
  blank._atlas = chart;
  blank.name = 'Chart of ' + chart.label;
  state.ctx.world.mutationJournal?.queue(blank.serial, undefined, 'item');
  return { ok: true, serial: blank.serial, label: chart.label, bound: !!blank.accountBound };
}

function pinPacket(serial, action, index = 0, x = 0, y = 0) {
  const pkt = Buffer.alloc(11);
  pkt[0] = 0x56;
  pkt.writeUInt32BE(serial, 1);
  pkt[5] = action;
  pkt[6] = index;
  pkt.writeUInt16BE(x, 7);
  pkt.writeUInt16BE(y, 9);
  return pkt;
}

// Classic clients use map-image pixels in 0x56. Project the route and
// landmarks onto a common 320x320 map. Keep exact names in journal text.
export function openPlayerMap(state, serial, sendChart) {
  const item = state.ctx.world.items.get(serial);
  if (!isPaper(item)) return false;
  if (!paper(state, serial)) {
    state.sendSystemMessage?.('Carry this map in your backpack to read it.');
    return true;
  }
  const chart = item._atlas;
  if (chart && sendChart?.(chart)) return true;
  const size = 320;
  const packet = Buffer.alloc(19);
  packet[0] = 0x90;
  packet.writeUInt32BE(serial, 1);
  packet.writeUInt16BE(0x139D, 5);
  let pins = item._mapPins ?? [];
  if (chart) {
    const points = [...chart.route, ...chart.pins, ...chart.strokes.flat()];
    const xs = points.map(p => p.x), ys = points.map(p => p.y);
    const x1 = Math.max(0, Math.min(...xs) - 12), y1 = Math.max(0, Math.min(...ys) - 12);
    const x2 = Math.min(facets[chart.map][0] - 1, Math.max(...xs) + 12);
    const y2 = Math.min(facets[chart.map][1] - 1, Math.max(...ys) + 12);
    [x1, y1, x2, y2].forEach((value, i) => packet.writeUInt16BE(value, 7 + i * 2));
    pins = points.slice(0, 50).map(p => ({
      x: Math.round((p.x - x1) * (size - 1) / (x2 - x1)),
      y: Math.round((p.y - y1) * (size - 1) / (y2 - y1)),
    }));
    state.sendSystemMessage?.(chart.label + ' · facet ' + chart.map + ' · ' + chart.route.length + ' waypoints');
    for (const p of chart.pins) state.sendSystemMessage?.(p.label + ' at ' + p.x + ',' + p.y);
  } else {
    packet.writeUInt16BE(size, 11);
    packet.writeUInt16BE(size, 13);
  }
  packet.writeUInt16BE(size, 15);
  packet.writeUInt16BE(size, 17);
  state.send(packet);
  state.send(pinPacket(serial, 5));
  for (const p of pins) state.send(pinPacket(serial, 1, 0, p.x, p.y));
  state._editingMap = 0;
  state.send(pinPacket(serial, 7));
  return true;
}

export function handlePlayerMapPin(state, pkt) {
  if (pkt.length !== 11 || !state.mobile) return;
  const view = new DataView(pkt.buffer, pkt.byteOffset, pkt.byteLength);
  const serial = view.getUint32(1), action = pkt[5], index = pkt[6];
  const x = view.getUint16(7), y = view.getUint16(9);
  if (action !== 6 && serial !== state._editingMap) return;
  const item = state.ctx.world.items.get(serial);
  if (!isPaper(item) || !paper(state, serial) || item._atlas) {
    state._editingMap = 0;
    state.send(pinPacket(serial, 7));
    return;
  }
  if (action === 6) {
    state._editingMap = state._editingMap === serial ? 0 : serial;
    state.send(pinPacket(serial, 7, state._editingMap ? 1 : 0));
    return;
  }
  const pins = item._mapPins ?? [];
  if (action >= 1 && action <= 3 && (x >= 320 || y >= 320)) return;
  if ((action === 1 || action === 2) && pins.length < 50 && (action === 1 || index <= pins.length)) {
    pins.splice(action === 1 ? pins.length : index, 0, { x, y, label: 'Pin ' + (pins.length + 1) });
  } else if (action === 3 && index < pins.length) pins[index] = { ...pins[index], x, y };
  else if (action === 4 && index < pins.length) pins.splice(index, 1);
  else if (action === 5) pins.length = 0;
  else return;
  item._mapPins = pins;
  state.ctx.world.mutationJournal?.queue(serial, undefined, 'item');
}
