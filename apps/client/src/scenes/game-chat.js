import { chatManager } from '../managers/chat-manager.js';
import { commandManager } from '../managers/command-manager.js';
import { net } from '../net/net-client.js';
import { buildPartyMessage, buildUnicodeSpeech } from '../net/outgoing.js';
import { world } from '../world/world.js';
import { bus } from '../core/event-bus.js';

// Chat modes — mirrors CUO `SystemChatControl.ChatMode` enum.
// Prefix-keyed: a leading character on the line picks the mode for
// that one message. With a "sticky" mode (set via dropdown) the
// user types plain text and we wrap it for them.
//
// CUO/UO speech `type` byte values (UnicodeSpeech 0xAD):
//   0x00 Normal, 0x02 Emote, 0x08 Whisper, 0x09 Yell,
//   0x0D Guild, 0x0E Alliance.
// Party uses 0xBF subop 0x06 sub 0x03 instead of 0xAD.
const MODES = [
  { id: 'normal',   prefix: '',  hue: 0x03B2, label: 'Normal',  type: 0x00 },
  { id: 'whisper',  prefix: ';', hue: 0x002D, label: 'Whisper', type: 0x08 },
  { id: 'emote',    prefix: ':', hue: 0x07B5, label: 'Emote',   type: 0x02 },
  { id: 'yell',     prefix: '!', hue: 0x002B, label: 'Yell',    type: 0x09 },
  { id: 'guild',    prefix: '\\', hue: 0x0044, label: 'Guild',  type: 0x0D },
  { id: 'alliance', prefix: '|', hue: 0x005A, label: 'Alliance', type: 0x0E },
  { id: 'party',    prefix: '/', hue: 0x0040, label: 'Party',   type: -1   },
];

// The panel mounts after the chat bar. Read its current command list on Tab
// so role and shard changes apply without rebuilding the input.
export function createGameChat(getCommands, scene) {
  let stickyMode = MODES[0];
  const wrap = document.createElement('form');
  wrap.setAttribute('aria-label', 'Game chat');
  wrap.className = 'uo-panel uo-game-panel uo-chatbar';
  wrap.style.position = 'fixed';
  wrap.style.bottom = '8px';
  wrap.style.left = '8px';
  wrap.style.right = '8px';

  // Mode selector dropdown.
  const sel = document.createElement('select');
  sel.setAttribute('aria-label', 'Chat channel');
  sel.className = 'uo-panel uo-chat-mode';
  for (const m of MODES) {
    const opt = document.createElement('option');
    opt.value = m.id;
    opt.textContent = m.label + (m.prefix ? ` (${m.prefix})` : '');
    sel.appendChild(opt);
  }
  sel.addEventListener('change', () => {
    stickyMode = MODES.find((m) => m.id === sel.value) || MODES[0];
    input.placeholder = chatPlaceholder(stickyMode);
  });

  const input = document.createElement('input');
  input.type = 'text';
  input.setAttribute('aria-label', 'Message or command');
  input.placeholder = chatPlaceholder(stickyMode);
  input.className = 'uo-panel uo-chat-input';
  input.autocomplete = 'off';
  input.spellcheck = false;

  // History — Up/Down arrows scroll back through prior lines.
  /** @type {string[]} */
  const history = [];
  let histIdx = -1, tabIdx = -1, lastTabSeed = '', draft = '';
  input.addEventListener('input', () => {
    histIdx = tabIdx = -1;
    lastTabSeed = '';
  });
  input.addEventListener('keydown', (e) => {
    // Keep game shortcuts from handling the same key after blur on submit.
    e.stopPropagation();
    if (e.isComposing || e.keyCode === 229) return;
    if (e.key !== 'Tab') {
      tabIdx = -1;
      lastTabSeed = '';
    }
    if (e.key === 'ArrowUp') {
      if (history.length === 0) return;
      e.preventDefault();
      if (histIdx < 0) draft = input.value;
      histIdx = Math.min(history.length - 1, histIdx + 1);
      input.value = history[history.length - 1 - histIdx] ?? '';
      return;
    }
    if (e.key === 'ArrowDown') {
      if (histIdx < 0) return;
      e.preventDefault();
      if (histIdx === 0) { histIdx = -1; input.value = draft; return; }
      histIdx--;
      input.value = history[history.length - 1 - histIdx] ?? '';
      return;
    }
    if (e.key === 'Escape') {
      // Esc returns focus to the game viewport without sending.
      e.preventDefault();
      histIdx = tabIdx = -1;
      input.value = '';
      try { input.blur(); } catch { /* detached */ }
      return;
    }
    if (e.key === 'Tab') {
      // Tab completion against the shard command catalogue (pushed
      // at LoginComplete via 0xBF 0xA0). Only fires when the input
      // starts with `[` so plain chat tab still bubbles to the
      // browser. Cycles through matches on repeated Tab.
      const v = input.value;
      if (!v.startsWith('[')) return;
      e.preventDefault();
      const cmds = getCommands();
      if (!cmds.length) return;
      const cursor = tabIdx >= 0 ? lastTabSeed : v.slice(1).split(' ')[0].toLowerCase();
      // Cycle through matches across consecutive Tab presses.
      if (lastTabSeed !== cursor) { tabIdx = -1; lastTabSeed = cursor; }
      let matchCount = 0;
      for (const c of cmds) {
        if (c.name.startsWith(cursor)) matchCount++;
      }
      if (matchCount === 0) return;
      tabIdx = (tabIdx + 1) % matchCount;
      let seen = 0;
      let matchName = '';
      for (const c of cmds) {
        if (!c.name.startsWith(cursor)) continue;
        if (seen++ === tabIdx) { matchName = c.name; break; }
      }
      input.value = `[${matchName} `;
      const end = input.value.length;
      input.setSelectionRange?.(end, end);
      return;
    }
    if (e.key !== 'Enter') return;
    e.preventDefault();
    if (!e.repeat) send();
  });
  wrap.addEventListener('submit', (e) => {
    e.preventDefault();
    send();
  });
  function send() {
    const raw = input.value;
    if (net?.tracePackets) {
      console.log(`[trace chat] Enter raw=${JSON.stringify(raw)} wsState=${net?.ws?.readyState}`);
    }
    if (!raw.trim()) {
      // Empty enter just blurs back to game (lets the next Enter
      // re-activate via the viewport-level shortcut).
      input.value = '';
      histIdx = tabIdx = -1;
      try { input.blur(); } catch { /* detached */ }
      return;
    }
    if (/^\[film\s*$/i.test(raw)) bus.emit('cinema:open');
    else if (scene?._field && /^\[wayfinder\s*$/i.test(raw)) bus.emit('ui:wayfinder');
    else if (scene?._field && /^\[fieldnotes\s*$/i.test(raw)) bus.emit('ui:field-notes');
    else if (scene && /^\[frametime\s*$/i.test(raw)) {
      import('../ui/frame-monitor.js').then(({toggleFrames})=>{
        if(wrap.isConnected)toggleFrames(scene);
      });
    } else if (scene && /^\[bestiary(?:\s+(?:me|0x[\da-f]+|\d+))?\s*$/i.test(raw)) {
      const id=raw.trim().split(/\s+/)[1]?.toLowerCase();
      import('../ui/field-glass.js').then(({openGlass})=>{
        if(wrap.isConnected)openGlass(id);
      });
    }
    else if (scene && /^\[(?:diorama|3d(?:\s+(?:eyes|fps))?|fps)\s*$/i.test(raw)) {
      import('../ui/diorama.js').then(({ openDiorama }) => {
        if (wrap.isConnected) openDiorama(scene, /(?:eyes|fps)\s*$/i.test(raw));
      });
    } else if (scene && /^\[inspectworld(?:\s+(?:0x[\da-f]+|\d+))?\s*$/i.test(raw)) {
      const serial = Number(raw.trim().split(/\s+/)[1]) >>> 0;
      import('../ui/world-inspector.js').then(({ inspectWorld }) => {
        if (wrap.isConnected) inspectWorld(scene, serial);
      });
    } else dispatchChat(raw, stickyMode);
    history.push(raw);
    if (history.length > 64) {
      history.splice(0, history.length - 64);
    }
    histIdx = tabIdx = -1;
    draft = lastTabSeed = '';
    input.value = '';
    // Blur back to viewport so walk keys / hotkeys work immediately
    // and the next Enter re-opens the chat (CUO chat cadence).
    try { input.blur(); } catch { /* detached */ }
  }

  wrap.appendChild(sel);
  wrap.appendChild(input);
  return { wrap, input };
}

function chatPlaceholder(mode) {
  return `[${mode.label}] Enter to send — prefixes: ; whisper · : emote · ! yell · / party · \\ guild · | alliance`;
}

/** Resolve the active mode for one input line and dispatch the right
 *  outgoing packet. */
function dispatchChat(raw, stickyMode) {
  if (/^\/c\s+/i.test(raw)) {
    chatManager.sendToCurrent(raw.slice(3).trim());
    return;
  }
  // Consume local slash commands synchronously before routing party speech.
  if (raw.startsWith('/')) {
    if (commandManager?.handle(raw, { world })) return;
  }
  // Resolve [Name] targets before checking for bracket commands such as [go.
  if (/\[[^\]]{2,40}\]/.test(raw)) {
    const cleaned = commandManager?.resolveBracket?.(raw, { world });
    if (typeof cleaned === 'string') raw = cleaned;
    if (!raw) return;
  }
  // ServUO bracket commands always use normal speech, even in a sticky guild channel.
  if (raw.startsWith('[')) {
    try { net.send(buildUnicodeSpeech(raw, { type: 0x00, hue: 0x03B2 })); }
    catch { /* socket transient */ }
    return;
  }
  let mode = stickyMode;
  let text = raw;
  // Single-message override prefix: starts with one of the mode chars.
  const first = raw.charAt(0);
  const found = MODES.find((m) => m.prefix && m.prefix === first);
  if (found) {
    mode = found;
    text = raw.slice(1).trimStart();
    if (!text) return;
  }
  if (mode.id === 'party') {
    try { net.send(buildPartyMessage(text)); } catch { /* socket */ }
    return;
  }
  try { net.send(buildUnicodeSpeech(text, { type: mode.type, hue: mode.hue })); }
  catch { /* socket */ }
}
