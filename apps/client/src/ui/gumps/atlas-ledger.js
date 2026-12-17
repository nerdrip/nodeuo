import { profile } from '../../managers/profile-manager.js';
import { net } from '../../net/net-client.js';
import { updateNodeUOWorldAnnotation } from '../../net/nodeuo-services.js';
import { world } from '../../world/world.js';
import { bus } from '../../core/event-bus.js';
import '../styles/atlas-ledger.css';

const categories = {
  note: ['Landmark', '#ffd06a'], ore: ['Ore vein', '#a8dafa'], timber: ['Timber', '#80e9b3'],
  treasure: ['Treasure', '#ffb34e'], danger: ['Danger', '#ff7163'], harbor: ['Harbor', '#7feaff'],
};
function add(parent, tag, text = '') {
  const node = document.createElement(tag);
  node.textContent = text;
  parent.append(node);
  return node;
}
function select(parent, text, values) {
  const el = add(add(parent, 'label', text), 'select');
  el.setAttribute('aria-label', text);
  for (const [value, name] of Object.entries(values)) add(el, 'option', name).value = value;
  return el;
}
function button(parent, text, click) {
  const el = add(parent, 'button', text);
  el.type = 'button';
  el.onclick = click;
  return el;
}
const local = () => Array.isArray(profile.get('worldmap.markers')) ? profile.get('worldmap.markers') : [];
const message = text => bus.emit('chat:system', { text });

// Each action uses a fixed facet and a preview of the data being shared.
// Only the player's own local layers can be copied to paper.
export function atlasLedger(map, mode, x = Math.round(map._cx), y = Math.round(map._cy)) {
  const facet = map._mapFacet;
  const sync = !!net.supportsNodeUO?.('world.annotations');
  const dialog = add(document.body, 'dialog');
  dialog.className = 'uo-atlas-ledger';
  dialog.dataset.uoOverlay = '';
  const form = add(dialog, 'form');
  const banner = add(form, 'header');
  add(banner, 'small', map._facetName(facet).toUpperCase() + '   /   ' + x + ', ' + y);
  const title = { pin: 'Mark this place', share: 'Share a path', paper: 'Inscribe a chart', notes: 'Atlas notes' }[mode];
  add(banner, 'strong', title);
  dialog.setAttribute('aria-label', title);
  dialog.onkeydown = event => event.stopPropagation();
  dialog.onclose = () => dialog.remove();
  const close = () => dialog.close();
  const error = add(form, 'output');
  error.setAttribute('role', 'status');
  const refresh = () => {
    close();
    if (!map.disposed) map.redrawNotes();
  };
  if (mode === 'notes') {
    const list = [...local().filter(p => (p.facet ?? facet) === facet),
      ...(world.worldAnnotations?.annotations ?? []).filter(p => p.map === facet)];
    if (!list.length) add(form, 'span', 'Right-click on the map to add your first marker.');
    for (const p of list) {
      const row = add(form, 'article');
      const body = add(row, 'div');
      add(body, 'strong', p.label || 'Map pin');
      add(body, 'small', (p.scope ?? 'local') + ' · ' + (p.kind || 'note') + ' · ' + p.x + ', ' + p.y);
      button(row, 'Find', () => { close(); void map.showLocation({ ...p, map: facet }); });
      if (!p.scope || p.createdBy === world.player?.serial) {
        const remove = button(row, 'Delete', async () => {
          if (remove.textContent !== 'Confirm') { remove.textContent = 'Confirm'; return; }
          remove.disabled = true;
          try {
            if (p.scope) {
              await updateNodeUOWorldAnnotation(net, 'remove', { id: p.id }, p.scope);
            } else profile.set('worldmap.markers', local().filter(row => row !== p));
            refresh();
          } catch (e) { error.textContent = e.message; remove.disabled = false; }
        });
      }
    }
    button(form, 'Close', close);
    dialog.showModal();
    return close;
  }
  const name = add(add(form, 'label', mode === 'pin' ? 'Place name' : 'Title'), 'input');
  name.required = true;
  name.maxLength = 48;
  name.placeholder = mode === 'pin' ? 'e.g. North iron seam' : 'e.g. The old Minoc road';
  const lines = map.inkLines();
  const route = map._route;
  const pins = local().filter(p => p.facet === facet);
  let kind, color, scope;
  if (mode === 'paper') {
    add(form, 'span', route.length + ' waypoints · ' + lines.length + ' strokes · ' + pins.length + ' personal pins');
    add(form, 'span', 'Copies all local layers on this facet. A chart can hold 50 waypoints, 12 strokes and 32 pins. The sheet cannot be erased.');
    add(form, 'span', 'Use a blank map from a cartographer for trade. Practice sheets from [map stay on your account.');
  } else {
    const tools = add(form, 'section');
    if (mode === 'pin') {
      kind = select(tools, 'Symbol', Object.fromEntries(Object.entries(categories).map(([k, v]) => [k, v[0]])));
    } else {
      const choices = {};
      if (route.length >= 2) choices.route = 'Route · ' + route.length + ' points';
      if (lines.length) choices.ink = 'Latest ink stroke';
      kind = select(tools, 'Path', choices);
      if (!kind.length) error.textContent = 'Draw a stroke or plot at least two waypoints first.';
    }
    color = add(add(tools, 'label', 'Color'), 'input');
    color.type = 'color';
    color.value = '#ffd06a';
    kind.onchange = () => { color.value = categories[kind.value]?.[1] ?? '#ffd06a'; };
    const scopes = mode === 'pin' ? { local: 'This profile' } : {};
    if (sync) Object.assign(scopes, { personal: 'My character', party: 'My party', guild: 'My guild' });
    scope = select(form, 'Visible to', scopes);
  }
  const footer = add(form, 'footer');
  button(footer, 'Cancel', close);
  const save = add(footer, 'button', { pin: 'Save marker', share: 'Share', paper: 'Inscribe' }[mode]);
  save.type = 'submit';
  if (mode === 'share' && !kind.length) save.disabled = true;
  form.onsubmit = async event => {
    event.preventDefault();
    const label = name.value.trim();
    if (!label || map.disposed || save.disabled) return;
    save.disabled = true;
    try {
      if (mode === 'paper') {
        const chart = { label, x, y, map: facet, route, strokes: lines, pins };
        const result = await updateNodeUOWorldAnnotation(net, 'inscribe', chart);
        if (!result?.serial) throw Error(result?.error || 'The shard did not confirm the sheet.');
        message('Chart in your pack · ' + result.label + (result.bound ? ' · practice sheet' : ' · tradable'));
      } else {
        const points = mode === 'share' ? (kind.value === 'ink' ? lines.at(-1) : route) : undefined;
        const entry = { x: points?.[0]?.x ?? x, y: points?.[0]?.y ?? y, label,
          kind: kind.value, color: parseInt(color.value.slice(1), 16) };
        if (scope.value === 'local') {
          if (local().length >= 512) throw Error('Remove an old marker first.');
          profile.set('worldmap.markers', [...local(), { ...entry, facet }]);
        } else {
          if (points?.length > 96) throw Error('Share up to 96 waypoints.');
          await updateNodeUOWorldAnnotation(net, 'upsert', { ...entry, map: facet, points }, scope.value);
          message('Map saved for ' + scope.selectedOptions[0].textContent.toLowerCase() + '.');
        }
      }
      refresh();
    } catch (e) {
      error.textContent = String(e.message || 'This map could not be saved.');
      save.disabled = false;
    }
  };
  dialog.showModal();
  name.focus();
  return close;
}
