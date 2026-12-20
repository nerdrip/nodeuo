// LoginScene — port of ClassicUO `Game/Scenes/LoginScene.cs` flow.
//
// State machine (mirrors CUO `LoginSteps`):
//
//   Main             user types account/password, picks Connect
//   Connecting       socket open in flight (loading)
//   VerifyingAccount 0xEF + 0x80 sent, waiting for 0xA8 server list
//   ServerSelection  pick a shard from the list (we usually have 1)
//   LoginInToServer  0xA0/0x91/0xA9 round-trip (loading)
//   CharacterSelection  shard-defined character slots; Play / Delete / New
//   CharacterCreation   4 sub-pages: Appearance → Profession → Trade → City
//   CharacterCreationDone   final 0xF8 sent, waiting for 0x1B
//   EnteringBritania        post-login warm-up (loading)
//   PopUpMessage     blocking error / disclaimer dialog
//

import { Scene } from '../core/scene.js';
import { themeFor } from '../ui/voyage.js';
import { compass, loginIcon, professionMark, cityMark, loadInterfaceArt, updateSwatches } from './login-decoration.js';
import { loadHuePalette } from '../shared/hue-palette.js';
import { ensureLoginStyles } from './login-styles.js';
import { confirmCharacterDeletion, installCharacterDeletion } from './character-deletion.js';
import { net } from '../net/net-client.js';
import { buildBridgeRelayUrl } from '../net/relay-target.js';
import { bus } from '../core/event-bus.js';
import {
  buildLoginSeed, buildAccountLogin, buildPlayServer, buildGameLogin,
  buildPlayCharacter, buildClientVersion, buildSystemInfo,
  buildCreateCharacter, buildPing,
} from '../net/outgoing.js';
import { assets } from '../assets/asset-manager.js';
import { saveGraphicsVersion, usesGfxV2 } from '../assets/gfxv2.js';
import { originalsStatus, prepareLoginGraphics, probeLoginGraphics, restoreClassicGraphics } from '../assets/login-graphics.js';
import { world } from '../world/world.js';
import { LoginPortrait, creationPortrait, rosterPortraitControls, showsCreationPants } from './login-portraits.js';
import { portraitSlot, recordPortrait, rosterPortrait } from './roster-portrait.js';
import {
  ADVANCED_PROFESSION_ID, CLOTHING_HUES,
  PROFESSIONS, _loadCustomProfessions, creationBeardStyles, creationHairHues,
  creationHairStyles, creationSkinHues, normalizeCreationAppearance,
  normalizeCreationSkills, validateCreationName,
} from './login-character-creation.js';
import { renderCharacterStatsAndSkills } from './login-stats-and-skills.js';
import { availableCharacterSlot, characterCreationLimit, receiveCharacterRoster, visibleCharacterSlots } from './character-roster.js';
import { showLoginRejection } from './login-errors.js';
import { takeLabJoin } from './lab-join.js';

// A local rehearsal never overwrites the user's usual shard or account.
const loginQuery = new URLSearchParams(globalThis.location?.search ?? '');
const proposedLab = Number(loginQuery.get('gmLand'));
const labPort = Number.isInteger(proposedLab) && proposedLab > 1023 && proposedLab <= 65535 ? proposedLab : null;
const LS_PREFIX = labPort ? 'uo.lab.login.' : 'uo.login.';
// Terrain priming is an optional visual optimization. It must never hold the
// login state machine indefinitely when a range request or texture decode is
// slow on a cold disk/browser cache.
const INITIAL_TERRAIN_WARMUP_BUDGET_MS = 4_000;
let loginProfileCache;

function loginStorageGet(key, fallback) {
  try { return localStorage.getItem(LS_PREFIX + key) ?? fallback; }
  catch { return fallback; }
}

function loginStorageSet(key, value) {
  try { localStorage.setItem(LS_PREFIX + key, String(value)); }
  catch { /* sign-in still works when storage is disabled */ }
}

// Login only needs four scalar preferences. Importing the full in-game
// ProfileManager here pulled its large defaults, layout migration and gump
// state machinery into the cold login graph. Read the same persisted global
// document directly and let ProfileManager perform its normal full migration
// when the world bundle is prepared.
function loginProfileSetting(path, fallback) {
  if (loginProfileCache === undefined) {
    try { loginProfileCache = JSON.parse(localStorage.getItem('uo.profile') || '{}'); }
    catch { loginProfileCache = {}; }
  }
  let value = loginProfileCache;
  for (const part of String(path).split('.')) value = value?.[part];
  return value ?? fallback;
}

/** CUO `LoginSteps` enum. */
export const LoginSteps = Object.freeze({
  Main:                  'Main',
  Connecting:            'Connecting',
  Reconnecting:          'Reconnecting',
  VerifyingAccount:      'VerifyingAccount',
  ServerSelection:       'ServerSelection',
  LoginInToServer:       'LoginInToServer',
  CharacterSelection:    'CharacterSelection',
  EnteringBritania:      'EnteringBritania',
  CharacterCreation:     'CharacterCreation',
  CharacterCreationDone: 'CharacterCreationDone',
  PopUpMessage:          'PopUpMessage',
});


export class LoginScene extends Scene {
  constructor(gc) {
    super(gc);
    this._panel = null;
    this._unsubs = [];
    // _step starts as null — the first `_setStep(Main)` from load() must
    // run the renderer. Pre-seeding it to Main here would trip the
    // `if (this._step === step) return` guard and the form would never
    // mount (otherwise the account panel would never appear).
    this._step = null;
    this._popupOnDismiss = null;
    /** Account form state — survives across step transitions. */
    this._account = '';
    this._password = '';
    this._host = '127.0.0.1';
    this._port = 2593;
    /** 'ws' (direct to our shard) or 'bridge' (ws→tcp proxy to ServUO).
     *  Kept on the scene so `_onRelay` knows whether to do the canonical
     *  UO disconnect-and-reconnect dance — required for ServUO + the
     *  bridge, harmful for our same-socket WS path. */
    this._mode = 'ws';
    this._bridgeUrl = '';
    /** Server-list reply payload. */
    this._servers = [];
    this._serverIndex = 0;
    this._serverPingSeq = 0;
    this._serverPingSent = new Map();
    this._serverPingMs = null;
    this._serverPingTimer = null;
    /** 0x8C relay reply (kept so the resend at LoginInToServer reuses authKey). */
    this._relay = null;
    /** 0xA9 reply: character slots (including holes) and city list. */
    this._characters = [];
    this._cities = [];
    /** CharCreation working buffer — built page-by-page. */
    this._creation = null;
    this._creationPage = 0;
    this._portrait = null;
    this._reconnectTryCounter = 0;
    this._reconnectTimer = null;
    this._reconnectTicker = null;
    this._reconnectCancelled = false;
  }

  // --------------------------------------------------------------------------
  // Scene lifecycle

  async load() {
    // Login is drawn entirely in DOM. Keep the WebGL backbuffer idle while
    // players fill the account form; even an empty Pixi frame is expensive
    // with software WebGL and contributes no pixels to this screen.
    this._tickerWasRunningBeforeLogin = this.gc.app.ticker.started;
    this.gc.app.ticker.stop();
    this.gc.setOriginalsRendering?.(false);

    // Re-read preferences after a logout; the Options gump may have changed
    // reconnect behaviour while the previous world scene was active.
    loginProfileCache = undefined;
    this._mountBg();

    this._sub('login:rejected',     (info) => this._onRejected(info));
    this._sub('login:server-list',  (info) => this._onServerList(info));
    this._sub('login:relay',        (info) => this._onRelay(info));
    this._sub('login:char-list',    (info) => this._onCharList(info));
    this._sub('nodeuo:character-limits', () => { if (this._step === LoginSteps.CharacterSelection) this._renderCharacterSelection(); });
    installCharacterDeletion(this, LoginSteps);
    this._sub('world:login-confirm', () => {
      if (this._enterWorldPromise) return;
      this._enterWorldPromise = this._onLoginConfirm()
        .catch(async (error) => {
          console.error('[login] world entry failed', error);
          // GameScene.load may have failed after setScene unloaded this scene.
          // Restore an interactive login screen before showing the error.
          let active = this;
          if (this.gc.scene !== this) {
            const login = new LoginScene(this.gc);
            await this.gc.setScene(login);
            active = login;
          }
          active._showPopup('World resources could not be loaded. Check the server and try again.',
            null, () => { net.close(); active._setStep(LoginSteps.Main); });
        })
        .catch((error) => console.error('[login] error recovery failed', error))
        .finally(() => { this._enterWorldPromise = null; });
    });
    this._sub('world:bootstrap-progress', (info) => this._onWorldBootstrapProgress(info));
    this._sub('net:close',          ()     => this._onSocketClosed());
    this._sub('net:ping',           (info) => this._onServerPing(info));

    const join = takeLabJoin(labPort);
    if (join) {
      void this._joinLab(join);
      return;
    }
    this._setStep(LoginSteps.Main);
    this.gc.setStatus('idle');
    // Login intro music — UO uses track 0 (oldult01 / "Stones") as the
    // ambient title-screen loop. Profile gate (`audio.loginMusic`)
    // lets the user disable it from Options. Browsers will not start
    // playback until the first user gesture (click on the panel),
    // which audio-manager handles via its 'pointerdown' kicker.
    try {
      // Defer one tick so the AudioContext init can fire from the
      // backdrop's hover handlers before we ask for music.
      setTimeout(() => bus.emit('atmosphere:music', { musicId: 0 }), 100);
    } catch { /* audio is best-effort */ }
  }

  unload() {
    this._portrait?.dispose();
    this._portrait = null;
    this._labSession = null;
    this._stopLoadingHeartbeat();
    this._stopServerPingProbe();
    this._cancelReconnect({ returnToMain: false });
    for (const u of this._unsubs) u();
    this._unsubs.length = 0;
    this._panel?.remove(); this._panel = null;
    this._bg?.remove();    this._bg = null;
    if (this._tickerWasRunningBeforeLogin) this.gc.app.ticker.start();
    this._tickerWasRunningBeforeLogin = null;
  }

  resize() { /* DOM panels centered via CSS */ }

  // --------------------------------------------------------------------------
  // State machine driver

  /** Swap to a new step — tears down the current panel and mounts the next. */
  _setStep(step, payload = null) {
    if (this._step === step) return;
    if (step === LoginSteps.Main) this._labSession = null;
    if (this._step === LoginSteps.ServerSelection && step !== LoginSteps.ServerSelection) {
      this._stopServerPingProbe();
    }
    this._stopLoadingHeartbeat();
    this._step = step;
    this._panel?.remove(); this._panel = null;
    switch (step) {
      case LoginSteps.Main:                  this._renderMain(); break;
      case LoginSteps.Connecting:            this._renderLoading('Connecting to server'); break;
      case LoginSteps.Reconnecting:          this._renderReconnect(payload); break;
      case LoginSteps.VerifyingAccount:      this._renderLoading('Verifying account'); break;
      case LoginSteps.ServerSelection:       this._renderServerSelection(); break;
      case LoginSteps.LoginInToServer:       this._renderLoading('Logging in to server'); break;
      case LoginSteps.CharacterSelection:    this._renderCharacterSelection(); break;
      case LoginSteps.CharacterCreation:     this._renderCharacterCreation(); break;
      case LoginSteps.CharacterCreationDone: this._renderLoading('Creating character'); break;
      case LoginSteps.EnteringBritania:      this._renderLoading('Entering Britannia'); break;
      case LoginSteps.PopUpMessage:          this._renderPopup(payload); break;
      default: break;
    }
    this.gc.setStatus(step.toLowerCase());
  }

  // --------------------------------------------------------------------------
  // Artwork belongs to the login scene. It is torn down at world entry.
  _mountBg() {
    this._bg = document.createElement('div');
    this._bg.id = 'uo-login-bg';
    this._bg.className = 'uo-login-ambient';
    const savedTheme = loginStorageGet('theme');
    if (savedTheme && savedTheme !== 'Classic') {
      this._bg.style.backgroundImage = 'url("/custom/ui/' + themeFor(savedTheme)[4] + '.webp")';
    }
    this._bg.setAttribute?.('aria-hidden', 'true');
    this._bg.innerHTML = '<div class="uo-login-mist"></div>';
    this._injectStyles();
    this.gc.domMount(this._bg);
  }

  /** Mount a fresh panel element (replaces any previous panel). */
  _mountPanel(html, opts = {}) {
    this._portrait?.dispose();
    this._portrait = null;
    this._panel?.remove();
    this._injectStyles();
    const wrap = document.createElement('div');
    wrap.innerHTML = html.trim();
    this._panel = wrap.firstElementChild;
    this._panel.classList.add('uo-panel', 'uo-login-surface');
    for (const kind of this._artLoads ?? []) {
      if (this._bg?.classList.contains('with-' + kind)) this._panel.classList.add('with-' + kind);
    }
    if (this._bg?.dataset) this._bg.dataset.step = this._step;
    if (this._panel.dataset) this._panel.dataset.loginStep = this._step ?? '';
    else this._panel.setAttribute?.('data-login-step', this._step ?? '');
    Object.assign(this._panel.style, {
      position: 'fixed',
      zIndex: 10,
    });
    if (opts.minWidth) this._panel.style.minWidth = opts.minWidth;
    if (opts.maxWidth) this._panel.style.maxWidth = opts.maxWidth;
    this.gc.domMount(this._panel);
    return this._panel;
  }

  // --------------------------------------------------------------------------
  // Step: Main — account login form

  _renderMain() {
    const remembered = {
      host: loginStorageGet('host', this._host),
      port: loginStorageGet('port', String(this._port)),
      account: loginStorageGet('account', this._account),
      mode: loginStorageGet('mode', 'ws'),
      bridgeUrl: loginStorageGet('bridgeUrl', 'ws://127.0.0.1:2595/bridge'),
    };
    if (labPort) Object.assign(remembered, {
      host: '127.0.0.1', port: String(labPort), mode: 'ws',
      account: loginQuery.get('tester') === '1' ? '' : 'architect',
    });
    const modeBridge = remembered.mode === 'bridge';
    this._mountPanel(`
      <section class="uo-login-frame uo-login-frame--auth">
        <main class="uo-login-content">
          <header class="uo-title">
            ${compass}
            <h1>N<span>ode</span>UO</h1>
            <div class="uo-flourish">${labPort ? 'GM Land · isolated world' : 'Ultima Online'}</div>
          </header>
          <div class="uo-auth-tabs" role="group" aria-label="Account access">
            <button type="button" id="m-sign-in" aria-pressed="true">${labPort ? 'GM Land account' : 'Sign in'}</button>
            <button type="button" id="m-register" aria-pressed="false" ${labPort ? 'hidden disabled' : ''}>Create account</button>
          </div>
          <div class="uo-form-grid">
            <div class="uo-field uo-field--wide">
              <label for="m-account">Account name</label>
              <div class="uo-input-icon">${loginIcon('user')}
                <input id="m-account" type="text" value="${esc(remembered.account)}" maxlength="30"
                  autocomplete="${labPort ? 'section-gmland ' : ''}username" autocapitalize="off" spellcheck="false" placeholder="Your account" />
              </div>
            </div>
            <div class="uo-field uo-field--wide">
              <label for="m-password">Password</label>
              <div class="uo-input-icon">${loginIcon('lock')}
                <input id="m-password" type="password" maxlength="30" autocomplete="${labPort ? 'section-gmland ' : ''}current-password" />
                <button id="m-reveal" type="button" aria-label="Show password" aria-pressed="false">${loginIcon('eye')}</button>
              </div>
            </div>
            <div id="m-confirm-row" class="uo-field uo-field--wide" hidden>
              <label for="m-confirm">Confirm password</label>
              <div class="uo-input-icon">${loginIcon('lock')}
                <input id="m-confirm" type="password" maxlength="30" autocomplete="new-password" placeholder="Repeat password" />
              </div>
              <p>Choose an unused name. Shards with registration enabled create the account on first sign-in.</p>
            </div>
            <div id="m-graphics-choice" class="uo-field uo-field--wide" hidden></div>
            <details class="uo-connection-settings uo-field--wide" ${modeBridge ? 'open' : ''}>
              <summary>${loginIcon('world')}<span>Connection settings</span><small id="m-address">${esc(remembered.host)}:${esc(remembered.port)}</small></summary>
              <div class="uo-settings-grid">
                <div class="uo-field uo-field--wide">
                  <label for="m-mode">Transport</label>
                  <select id="m-mode">
                    <option value="ws" ${modeBridge ? '' : 'selected'}>WebSocket · UO-Node server</option>
                    <option value="bridge" ${modeBridge ? 'selected' : ''}>TCP bridge · ServUO / RunUO / OSI</option>
                  </select>
                </div>
                <div class="uo-field uo-field--host">
                  <label for="m-host">Shard host</label>
                  <input id="m-host" type="text" value="${esc(remembered.host)}" />
                </div>
                <div class="uo-field uo-field--port">
                  <label for="m-port">Port</label>
                  <input id="m-port" type="text" inputmode="numeric" value="${esc(remembered.port)}" />
                </div>
                <div id="m-bridge-row" class="uo-field uo-field--wide" style="display:${modeBridge ? '' : 'none'}">
                  <label for="m-bridge">Bridge WebSocket URL</label>
                  <input id="m-bridge" type="text" value="${esc(remembered.bridgeUrl)}" />
                </div>
              </div>
            </details>
          </div>
          <div id="m-msg" class="uo-status-line" role="status"></div>
          <footer class="uo-actions">
            <button id="m-login" class="uo-button primary"><span id="m-action">${labPort ? 'Enter GM Land' : 'Enter Britannia'}</span> ${loginIcon('arrow')}</button>
          </footer>
        </main>
      </section>
    `);
    const panel = this._panel;
    const field = id => panel.querySelector('#m-' + id);
    const accIn = field('account'), pwIn = field('password'), confirm = field('confirm');
    const transport = field('mode'), bridgeRow = field('bridge-row');
    const updateAddress = () => {
      bridgeRow.style.display = transport.value === 'bridge' ? '' : 'none';
      field('address').textContent = field('host').value + ':' + field('port').value;
    };
    transport.addEventListener('change', updateAddress);
    field('host').addEventListener('input', updateAddress);
    field('port').addEventListener('input', updateAddress);
    const reveal = show => {
      pwIn.type = show ? 'text' : 'password';
      field('reveal').setAttribute('aria-pressed', String(show));
      field('reveal').setAttribute('aria-label', show ? 'Hide password' : 'Show password');
    };
    const mode = register => {
      if (this._checkingGraphics === panel || this._registering === register) return;
      this._registering = register;
      field('sign-in').setAttribute('aria-pressed', String(!register));
      field('register').setAttribute('aria-pressed', String(register));
      field('confirm-row').hidden = !register;
      field('action').textContent = register ? 'Create & enter' : 'Enter Britannia';
      pwIn.autocomplete = register ? 'new-password' : 'current-password';
      pwIn.value = confirm.value = '';
      reveal(false);
      this._setMainMsg('');
      accIn.focus();
      accIn.select?.();
    };
    this._registering = false;
    field('sign-in').addEventListener('click', () => mode(false));
    field('register').addEventListener('click', () => mode(true));
    field('reveal').addEventListener('click', () => reveal(pwIn.type === 'password'));
    loadInterfaceArt(this, 'valley-at-dawn');
    loadInterfaceArt(this, 'astrolabe');
    void this._showGraphicsChoice(panel);
    const enter = (input, fn) => input.addEventListener('keydown', e => {
      if (e.key === 'Enter' && !e.isComposing && !e.repeat) { e.preventDefault(); fn(); }
    });
    enter(accIn, () => pwIn.focus());
    enter(pwIn, () => this._registering ? confirm.focus() : this._doConnect());
    enter(confirm, () => this._doConnect());
    field('login').addEventListener('click', () => this._doConnect());
    accIn.value ? pwIn.focus() : accIn.focus();
  }

  async _showGraphicsChoice(panel) {
    const probe = assets._loginGraphicsProbe ?? probeLoginGraphics();
    assets._loginGraphicsProbe = null;
    this._graphicsProbe = probe;
    const available = await probe;
    if (this._graphicsProbe === probe) this._graphicsProbe = null;
    if (this._panel !== panel || this._checkingGraphics === panel) return;
    if (!available) {
      this._useClassicGraphics();
      return;
    }
    const field = panel.querySelector('#m-graphics-choice');
    field.innerHTML = `
      <label for="m-graphics">Graphics</label>
      <select id="m-graphics">
        <option value="classic">Classic · original graphics</option>
        <option value="originals">NodeUO Originals · 4×</option>
      </select>
      <small id="m-graphics-status" role="status" hidden></small>`;
    const graphics = field.querySelector('#m-graphics');
    const status = field.querySelector('#m-graphics-status');
    graphics.value = assets.graphicsVersion;
    graphics.addEventListener('change', async () => {
      const selected = graphics.value;
      saveGraphicsVersion(selected);
      if (selected !== assets.graphicsVersion && this._reloadForGraphicsChange()) return;
      assets.graphicsVersion = selected;
      status.hidden = !usesGfxV2(selected);
      if (status.hidden) return;
      status.textContent = 'Checking Originals index…';
      const mode = await prepareLoginGraphics(assets, available);
      if (this._panel !== panel || graphics.value !== selected || this._checkingGraphics === panel) return;
      if (mode === 'classic') {
        restoreClassicGraphics(assets);
        graphics.value = 'classic';
        status.textContent = 'Originals index unreadable or incompatible. Using Classic.';
      } else status.textContent = mode === 'reload' ? 'New Originals release detected. Reload on login.' : originalsStatus(assets);
    });
    if (usesGfxV2(graphics.value) && assets._originalArt) {
      status.hidden = false;
      status.textContent = originalsStatus(assets);
    }
    field.hidden = false;
  }

  // A fresh page releases the previous world's textures after logout.
  _reloadForGraphicsChange() {
    if (!(assets._worldReady || assets._characterCreationReady
      || assets._worldInitPromise || assets._characterCreationInitPromise)) return false;
    loginStorageSet('account', this._panel?.querySelector('#m-account')?.value?.trim() ?? this._account);
    globalThis.location.reload();
    return true;
  }

  _useClassicGraphics() {
    this._panel?.querySelector('#m-graphics-choice')?.remove();
    if (!usesGfxV2(assets.graphicsVersion)) return false;
    restoreClassicGraphics(assets);
    return this._reloadForGraphicsChange();
  }

  _setMainMsg(text) {
    const el = this._panel?.querySelector('#m-msg');
    if (el) el.textContent = text ?? '';
  }

  // Bypass both the account form and the reconnect cache. Only the initial
  // 0x80 needs the one-use password. Our in-place 0x91 uses the relay key.
  async _joinLab(join) {
    // Staff login skips the account screen that loads the valley artwork.
    this._bg?.classList.add('with-town');
    this._labSession = {};
    this._setStep(LoginSteps.Connecting);
    try {
      if (usesGfxV2(assets.graphicsVersion)) {
        const mode = await prepareLoginGraphics(assets, assets._loginGraphicsProbe ?? undefined);
        assets._loginGraphicsProbe = null;
        if (mode === 'reload') return this._labSignInFailed();
        if (mode === 'classic') restoreClassicGraphics(assets);
      }
      if (!this._labSession || this._step !== LoginSteps.Connecting) return;
      if (!join.active()) return this._labSignInFailed();
      await net.connect(join.url);
      if (!this._labSession || this._step !== LoginSteps.Connecting) return;
      const login = join.consume(net.ws?.url);
      if (!login) return this._labSignInFailed();
      this._port = join.port;
      this._labSession.account = login.account;
      this._setStep(LoginSteps.VerifyingAccount);
      if (!net.send(buildLoginSeed(0x7F000001)) || !net.send(buildAccountLogin(login.account, login.password))) {
        this._labSignInFailed();
      }
    } catch {
      this._labSignInFailed();
    } finally {
      join.discard();
    }
  }

  _labSignInFailed() {
    if (!this._labSession) return;
    this._goBackToMain();
    this._setMainMsg('Reopen GM Land from the admin panel or sign in with a tester account.');
  }

  async _doConnect(cached = null) {
    if (!cached && !this._panel) return;
    if (this._checkingGraphics && this._checkingGraphics === this._panel) return;
    const host = cached?.host ?? this._panel.querySelector('#m-host').value.trim();
    const port = Number(cached?.port ?? this._panel.querySelector('#m-port').value.trim());
    const account = cached?.account ?? this._panel.querySelector('#m-account').value.trim();
    const password = cached?.password ?? this._panel.querySelector('#m-password').value;
    const mode = cached?.mode ?? this._panel.querySelector('#m-mode')?.value ?? 'ws';
    const bridgeUrl = cached?.bridgeUrl ?? this._panel.querySelector('#m-bridge')?.value?.trim()
                   ?? 'ws://127.0.0.1:2595/bridge';
    if (!host || !account || !Number.isInteger(port) || port < 1 || port > 65535) {
      this._setMainMsg('please fill server, port and account');
      return;
    }
    if (!cached && this._registering) {
      // UO's account packet uses fixed-width single-byte fields.
      if (!/^[\x21-\x7e]{1,30}$/.test(account) || !/^[\x20-\x7e]{1,30}$/.test(password) || !password.trim()) {
        this._setMainMsg('Use printable ASCII characters and a password. Account names cannot contain spaces.');
        return;
      }
      if (this._panel.querySelector('#m-confirm').value !== password) {
        this._setMainMsg('The passwords do not match.');
        this._panel.querySelector('#m-confirm').focus();
        return;
      }
    }
    if (usesGfxV2(assets.graphicsVersion)) {
      const panel = this._panel;
      this._checkingGraphics = panel;
      const select = panel?.querySelector('#m-graphics');
      if (select) select.disabled = true;
      if (!cached) this._setMainMsg('Checking graphics…');
      const graphicsMode = await prepareLoginGraphics(assets, this._graphicsProbe ?? undefined);
      if (this._checkingGraphics === panel) this._checkingGraphics = null;
      if (this._panel !== panel) return;
      if (graphicsMode === 'reload') {
        loginStorageSet('account', account);
        globalThis.location.reload();
        return;
      }
      if (graphicsMode === 'classic' && this._useClassicGraphics()) return;
    }
    loginStorageSet('host', host);
    loginStorageSet('port', port);
    loginStorageSet('account', account);
    loginStorageSet('mode', mode);
    loginStorageSet('bridgeUrl', bridgeUrl);
    this._host = host; this._port = port;
    this._account = account; this._password = password;
    this._mode = mode;
    this._bridgeUrl = bridgeUrl;

    this._setStep(LoginSteps.Connecting);
    // Bridge mode: ws connection to the local bridge with `?target=host:port`
    // — the bridge opens a raw TCP socket to the real shard. WS mode talks
    // directly to our @uo/server on /game.
    try {
      if (mode === 'bridge') {
        const url = new URL(bridgeUrl);
        url.searchParams.set('target', `${host}:${port}`);
        url.searchParams.delete('relayKey');
        await net.connect(url.toString(), { bridge: true });
      } else {
        await net.connect(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${host}:${port}/game`);
      }
    } catch (e) {
      if (cached && !this._reconnectCancelled) {
        this._scheduleReconnect({ immediateFailure: e.message });
        return;
      }
      this._showPopup(`Connection failed: ${e.message}`, () => this._setStep(LoginSteps.Main));
      return;
    }
    this._clearReconnectTimers();
    this._reconnectTryCounter = 0;
    this._reconnectCancelled = false;
    this._setStep(LoginSteps.VerifyingAccount);
    net.send(buildLoginSeed(0x7F000001));
    net.send(buildAccountLogin(account, password));
  }

  // --------------------------------------------------------------------------
  // Step: ServerSelection — pick a shard

  _onServerList(info) {
    this._servers = info?.servers?.length ? info.servers
      : [{ index: 0, name: 'Local Shard', percent: 0, timezone: 0, ip: 0 }];
    this._setStep(LoginSteps.ServerSelection);
  }

  _renderServerSelection() {
    const pingText = () => this._serverPingMs == null ? '...' : `${this._serverPingMs} ms`;
    const rows = this._servers.map((s, i) => `
      <div class="uo-server-row" data-idx="${i}" tabindex="0" role="option" aria-selected="false">
        <span class="uo-server-icon" aria-hidden="true">${loginIcon('world')}</span>
        <span class="uo-server-copy"><strong class="uo-server-name">${esc(s.name)}</strong><small>Online shard</small></span>
        <span class="uo-server-load"><b>${s.fullPercent ?? s.percent ?? 0}%</b><small>load</small></span>
        <span class="uo-server-ping"><b>${pingText()}</b><small>latency</small></span>
      </div>
    `).join('');
    this._mountPanel(`
      <section class="uo-login-frame uo-login-frame--selection">
        <aside class="uo-login-aside uo-login-aside--compact">
          ${compass}
          <div class="uo-eyebrow">WORLD GATEWAY</div>
          <h1>Choose<br><em>your shard</em></h1>
          <p>Select the world you want to enter. Latency is measured live.</p>
        </aside>
        <main class="uo-login-content">
          <header class="uo-screen-heading">
            <div class="uo-eyebrow">Shard selection</div>
            <h2>Available worlds</h2>
            <p>${this._servers.length} ${this._servers.length === 1 ? 'shard is' : 'shards are'} ready.</p>
          </header>
          <div class="uo-server-list uo-choice-list" role="listbox" aria-label="Available shards">${rows}</div>
          <footer class="uo-actions">
            <button id="ss-back" class="uo-button uo-button--quiet">← Back</button>
            <button id="ss-next" class="uo-button primary">Connect <span>→</span></button>
          </footer>
        </main>
      </section>
    `);
    const rowsEl = [...this._panel.querySelectorAll('.uo-server-row')];
    const select = (i) => {
      this._serverIndex = i;     // Client audit #6 #2 — was hardcoded 0
      rowsEl.forEach((r, j) => {
        r.classList.toggle('selected', j === i);
        r.setAttribute('aria-selected', String(j === i));
      });
    };
    bindChoiceKeys(rowsEl);
    rowsEl.forEach((r, i) => {
      r.addEventListener('click', () => select(i));
      r.addEventListener('dblclick', () => { select(i); this._doSelectServer(); });
      r.addEventListener('keydown', (event) => {
        if (event.key !== 'Enter' && event.key !== ' ') return;
        event.preventDefault();
        select(i);
        if (event.key === 'Enter') this._doSelectServer();
      });
    });
    select(0);
    this._panel.querySelector('#ss-back').addEventListener('click', () => this._goBackToMain());
    this._panel.querySelector('#ss-next').addEventListener('click', () => this._doSelectServer());

    this._injectStyles();
    this._startServerPingProbe();

    if (this._servers.length === 1) {
      this._serverIndex = 0;
      setTimeout(() => this._doSelectServer(), 30);
    }
  }

  _doSelectServer() {
    if (this._step !== LoginSteps.ServerSelection) return;
    this._setStep(LoginSteps.LoginInToServer);
    net.send(buildPlayServer(this._servers?.[this._serverIndex]?.index ?? this._serverIndex));
  }

  _startServerPingProbe() {
    this._stopServerPingProbe();
    const send = () => {
      if (this._step !== LoginSteps.ServerSelection) return;
      if (!net.ws || net.ws.readyState !== WebSocket.OPEN) return;
      const seq = (this._serverPingSeq = (this._serverPingSeq + 1) & 0xff);
      this._serverPingSent.set(seq, performance.now());
      while (this._serverPingSent.size > 8) {
        const first = this._serverPingSent.keys().next().value;
        this._serverPingSent.delete(first);
      }
      try { net.send(buildPing(seq)); } catch { /* socket may close mid-probe */ }
    };
    send();
    this._serverPingTimer = setInterval(send, 10_000);
  }

  _stopServerPingProbe() {
    if (this._serverPingTimer) {
      clearInterval(this._serverPingTimer);
      this._serverPingTimer = null;
    }
    this._serverPingSent.clear();
  }

  _onServerPing({ seq } = {}) {
    const sentAt = this._serverPingSent.get(seq & 0xff);
    if (!sentAt) return;
    this._serverPingSent.delete(seq & 0xff);
    this._serverPingMs = Math.max(0, Math.round(performance.now() - sentAt));
    if (this._step !== LoginSteps.ServerSelection || !this._panel) return;
    for (const el of this._panel.querySelectorAll('.uo-server-ping')) {
      const value = el.querySelector('b');
      if (value) value.textContent = `${this._serverPingMs} ms`;
      else el.textContent = `${this._serverPingMs} ms`;
    }
  }

  _onRelay(info) {
    this._relay = info;
    // ServUO (and OSI/RunUO) requires the client to DISCONNECT after
    // 0x8C Relay and reconnect to the game-server address embedded in
    // the relay payload. The new connection must begin with a 4-byte
    // bare authKey, then 0x91 GameLogin. Without the reconnect ServUO
    // re-runs Encryption.DetermineClientType on the next received
    // packet on the original socket, sees the wrong seed pattern and
    // logs "Encrypted Client Unsupported". Marcin's symptom exactly.
    //
    // Our same-port WS shard (our @uo/server) accepts the in-place
    // continuation just fine — keep the legacy behaviour there since
    // bouncing the WS would otherwise add a needless 200 ms reconnect
    // round-trip. Detection: `this._mode === 'bridge'`.
    if (this._mode === 'bridge') {
      this._relayReconnect(info);
      return;
    }
    net.send(buildClientVersion('7.0.95.0'));
    net.send(buildSystemInfo());
    if (this._labSession) {
      net.send(buildGameLogin(info.authKey, this._labSession.account, ''));
      this._labSession.account = '';
    } else {
      net.send(buildGameLogin(info.authKey, this._account, this._password));
    }
  }

  async _relayReconnect(info) {
    // Decode IP — ServUO writes the relay's listen IP in the
    // 0x8C payload. We point the bridge at THAT IP:port so it opens a
    // fresh TCP socket to the game server (which is the same ServUO
    // process on classic single-port setups, but a different host in
    // a multi-server shard). authKey rides as the FIRST 4 bytes of the
    // new socket (bridge's auto-prepend bows out when buf[4]==0x91).
    try {
      // A bridge locked to the login endpoint accepts this exact relay only
      // when it observed the server's 0x8C packet and the auth key matches.
      const url = buildBridgeRelayUrl(this._bridgeUrl, info, this._host);
      net.close();
      await net.connect(url, { bridge: true });
    } catch (e) {
      this._showPopup(`Game-server relay failed: ${e.message}. Check the bridge and the shard's advertised game address.`,
        () => this._setStep(LoginSteps.Main));
      return;
    }
    // A single write preserves the repeated key even through third-party
    // bridges that inspect only the first WS message for a four-byte seed.
    const game = buildGameLogin(info.authKey, this._account, this._password);
    const fused = new Uint8Array(4 + game.length);
    fused[0] = (info.authKey >>> 24) & 0xff;
    fused[1] = (info.authKey >>> 16) & 0xff;
    fused[2] = (info.authKey >>>  8) & 0xff;
    fused[3] =  info.authKey         & 0xff;
    fused.set(game, 4);
    net.send(fused);
    // Do NOT send ClientVersion (0xBD) / SystemInfo (0xA4) here. ServUO
    // marks 0xBD as `ingame=true` in PacketHandlers — at the character-
    // list phase state.Mobile is null and ServUO rejects with "Packet
    // (0xBD) Requires State Mobile" + disconnect (Marcin's symptom on
    // the bridge path). ClassicUO actually sends ClientVersion only in
    // RESPONSE to a server-side 0xBD request, never proactively here.
    // We deferred the version push to the in-game phase — see the
    // 0xBD-from-server handler that echoes our version back.
  }

  // --------------------------------------------------------------------------
  // Step: CharacterSelection — stable slots + Play / Delete / New

  _onCharList(info) {
    const enteringLab = this._labSession && this._step === LoginSteps.LoginInToServer;
    receiveCharacterRoster(this, info, LoginSteps);
    for (let slot = 0; slot < this._characters.length; slot++) rosterPortrait(this, slot);
    if (enteringLab) {
      const characters = this._characters.filter(c => c.name.trim());
      if (characters.length === 1) {
        this._chosenSlot = characters[0].slot;
        this._doPlay();
      }
    }
  }

  _renderCharacterSelection() {
    const canCreate = availableCharacterSlot(this) >= 0;
    const slots = visibleCharacterSlots(this).map((c) => {
      const i = c.slot;
      const empty = !c?.name || !c.name.trim();
      return `
        <div class="uo-char-slot ${empty ? 'empty' : ''}" data-slot="${i}" tabindex="0" role="option" aria-selected="false">
          <div class="uo-slot-num">${String(i + 1).padStart(2, '0')}</div>
          <div class="uo-slot-avatar" aria-hidden="true">${empty ? (canCreate ? '+' : '—') : loginIcon('user')}</div>
          <div class="uo-slot-copy">
            <strong class="uo-slot-name">${empty ? 'Empty character slot' : esc(c.name)}</strong>
            <small>${empty ? (canCreate ? 'Create a new adventurer' : 'Account creation limit reached') : 'Ready to enter Britannia'}</small>
          </div>
          <span class="uo-slot-chevron">›</span>
        </div>
      `;
    }).join('');
    this._mountPanel(`
      <section class="uo-login-frame uo-login-frame--roster">
        <aside class="uo-login-aside uo-login-aside--compact">
          ${compass}
          <div class="uo-eyebrow">YOUR LEGACY</div>
          <h1>Return to<br><em>Britannia</em></h1>
          <p>Choose an adventurer or begin a new story.</p>
          <div class="uo-roster-count"><strong>${this._characters.filter((c) => c?.name?.trim()).length}</strong><span>active characters</span></div>
        </aside>
        <main class="uo-login-content">
          <header class="uo-screen-heading">
            <button type="button" class="uo-button" id="cs-portrait" disabled>Portrait</button>
            <div class="uo-eyebrow">Character selection</div>
            <h2>Character roster</h2>
            <p>Creation limit: ${characterCreationLimit(this)} per account.</p>
          </header>
          <div class="uo-char-list uo-choice-list" role="listbox" aria-label="Characters">${slots}</div>
          <div id="cs-msg" class="uo-status-line" role="status"></div>
          <dialog id="cs-inspect" aria-label="Character portrait">
            <div class="uo-character-preview"></div>
            <button type="button" class="uo-button" id="cs-portrait-close">Close</button>
          </dialog>
          <footer class="uo-actions uo-actions--roster">
            <button id="cs-back" class="uo-button uo-button--quiet">← Back</button>
            <button id="cs-delete" class="uo-button uo-button--danger">Delete</button>
            <button id="cs-new" class="uo-button">New character</button>
            <button id="cs-play" class="uo-button primary" disabled>Enter world <span>→</span></button>
          </footer>
        </main>
      </section>
    `);
    this._injectStyles();
    let chosen = Number.isInteger(this._chosenSlot) ? this._chosenSlot : -1;
    const slotsEl = [...this._panel.querySelectorAll('.uo-char-slot')];
    const playBtn = this._panel.querySelector('#cs-play');
    const delBtn  = this._panel.querySelector('#cs-delete');
    const portrait = rosterPortraitControls(this);
    const refresh = () => {
      this._chosenSlot = chosen >= 0 ? chosen : null;
      slotsEl.forEach((r) => {
        const selected = Number(r.dataset.slot) === chosen;
        r.classList.toggle('selected', selected);
        r.setAttribute('aria-selected', String(selected));
      });
      const c = this._characters[chosen];
      const isEmpty = !c?.name || !c.name.trim();
      portrait(chosen >= 0 && !isEmpty);
      playBtn.disabled = chosen < 0 || isEmpty;
      delBtn.disabled  = chosen < 0 || isEmpty || this._deletingSlot != null;
    };
    bindChoiceKeys(slotsEl);
    slotsEl.forEach((r) => {
      const i = Number(r.dataset.slot);
      r.addEventListener('click', () => { chosen = i; refresh(); });
      r.addEventListener('dblclick', () => {
        chosen = i; refresh();
        const c = this._characters[chosen];
        if (c?.name?.trim()) this._doPlay();
        else this._beginCreation();
      });
      r.addEventListener('keydown', (event) => {
        if (event.key !== 'Enter' && event.key !== ' ') return;
        event.preventDefault();
        chosen = i; refresh();
        if (event.key === 'Enter') {
          if (this._characters[chosen]?.name?.trim()) this._doPlay();
          else this._beginCreation();
        }
      });
    });
    refresh();
    this._panel.querySelector('#cs-new').disabled = !canCreate;
    this._panel.querySelector('#cs-back').addEventListener('click', () => this._goBackToMain());
    this._panel.querySelector('#cs-new').addEventListener('click', () => this._beginCreation());
    this._panel.querySelector('#cs-delete').addEventListener('click', () => {
      if (chosen >= 0) confirmCharacterDeletion(this, chosen, LoginSteps);
    });
    playBtn.addEventListener('click', () => { if (chosen >= 0) { this._chosenSlot = chosen; this._doPlay(); } });
  }

  _doPlay() {
    const slot = this._chosenSlot;
    const c = this._characters[slot];
    if (!Number.isInteger(slot) || !c?.name?.trim()) return;
    this._enteringAs = c.name.trim();
    // Diagnostic — surfaces the (slot, name) we're about to send so a
    // server-side "Invalid Character Selection" error is traceable
    // back to the wire payload without packet captures. Names dump
    // includes every slot ServUO advertised in 0xA9 so we can tell
    // whether the clicked index lines up.
    if (net?.tracePackets || import.meta?.env?.DEV) {
      const allNames = (this._characters ?? [])
        .map((cc, i) => `${i}:${cc?.name?.trim() || '—'}`).join(' ');
      console.log(`[login] PlayCharacter slot=${slot} name='${c?.name ?? ''}' | char list: ${allNames}`);
    }
    this._setStep(LoginSteps.EnteringBritania);
    this._sendEntry(buildPlayCharacter(c?.name ?? '', slot));
  }

  // --------------------------------------------------------------------------
  // Step: CharacterCreation — 4 sub-pages

  _beginCreation() {
    const slot = availableCharacterSlot(this);
    if (slot < 0) return;
    void Promise.resolve().then(() => assets.initCharacterCreation?.()).catch((error) => {
      console.warn('[login] character art preload failed', error?.message ?? error);
    });
    this._creation = {
      name: '',
      sex: 0, race: 0,
      profession: 1, skipTrade: true,
      str: 45, dex: 35, int: 10,
      skills: normalizeCreationSkills(PROFESSIONS[0].skills),
      skinHue: creationSkinHues(0)[2].hue,
      hairId: creationHairStyles(0, 0)[1].id,
      hairHue: 1117,
      beardId: 0,
      beardHue: 1117,
      shirtHue: 0,
      pantsHue: 0,
      city: this._cities?.[0]?.index ?? 0,
      slot,
    };
    this._creationPage = 0;
    this._setStep(LoginSteps.CharacterCreation);
  }

  _renderCharacterCreation() {
    // Audit #46 P2 — CUO canonical char-create order is:
    //   0 = Appearance → 1 = Profession → 2 = Trade → 3 = City
    // (per `CharCreationGump.cs:27,160,174`). Was Profession-first
    // which forced the user to pick a class before knowing how the
    // avatar looks. Profession step also pre-fills Trade stats so it
    // still has to come BEFORE Trade — only Appearance and Profession
    // swap.
    switch (this._creationPage) {
      case 0: this._renderCcAppearance(); break;
      case 1: this._renderCcProfession(); break;
      case 2: this._renderCcTrade(); break;
      case 3: this._renderCcCity(); break;
    }
  }

  _creationHeader(page, title, subtitle) {
    const steps = ['Appearance', 'Profession', 'Skills', 'Starting city'];
    return `
      <header class="uo-creation-header">
        <div class="uo-creation-brand">
          ${compass}
          <div><div class="uo-eyebrow">NEW CHARACTER</div><h2>${esc(title)}</h2><p>${esc(subtitle)}</p></div>
        </div>
        <ol class="uo-creation-progress" aria-label="Character creation progress">
          ${steps.map((step, i) => `<li ${i === page ? 'aria-current="step"' : ''} class="${i === page ? 'active' : ''} ${i < page ? 'done' : ''}"><span>${i < page ? '✓' : i + 1}</span><small>${step}</small></li>`).join('')}
        </ol>
      </header>
    `;
  }

  _renderCcProfession() {
    loadInterfaceArt(this, 'profession-portraits');
    // Audit rev.4 P2 — merge custom shard professions from
    // `assets.professions` if present (Prof.txt extractor output).
    try {
      if (assets?.professions) _loadCustomProfessions(assets);
    } catch { /* noop */ }
    const profRows = PROFESSIONS.map((p) => `
      <div class="uo-prof-row" data-id="${p.id}" tabindex="0" role="option" aria-selected="false">
        ${professionMark(p.name)}
        <div class="uo-prof-copy"><div class="uo-prof-name">${esc(p.name)}</div>
          <div class="uo-prof-desc">${esc(p.desc.replaceAll(' + ', ' · '))}</div></div>
        <span class="uo-choice-check">✓</span>
      </div>
    `).join('');
    this._mountPanel(`
      <section class="uo-login-frame uo-login-frame--creation">
        ${this._creationHeader(1, 'Choose a profession', 'Start with a proven path or shape every skill yourself.')}
        <div class="uo-creation-content">
          <div class="uo-prof-list uo-choice-grid" role="listbox" aria-label="Professions">${profRows}</div>
        </div>
        <footer class="uo-actions uo-creation-actions">
          <button id="cc-back" class="uo-button uo-button--quiet">← Appearance</button>
          <span id="cc-stats" class="uo-review" aria-live="polite"></span>
          <button id="cc-next" class="uo-button primary">Continue <span>→</span></button>
        </footer>
      </section>
    `);
    this._injectStyles();
    let chosen = this._creation.profession;
    const rows = [...this._panel.querySelectorAll('.uo-prof-row')];
    const refresh = () => {
      rows.forEach((r) => {
        const selected = +r.dataset.id === chosen;
        r.classList.toggle('selected', selected);
        r.setAttribute('aria-selected', String(selected));
      });
      const current = PROFESSIONS.find(p => p.id === chosen);
      this._panel.querySelector('#cc-stats').textContent = current?.id
        ? `STR ${current.str}   ·   DEX ${current.dex}   ·   INT ${current.int}`
        : 'Custom stats & skills';
    };
    const advance = () => {
      if (chosen !== ADVANCED_PROFESSION_ID || chosen !== this._creation.profession) this._commitProfession(chosen);
      this._creationPage = this._creation.skipTrade ? 3 : 2;
      this._renderCharacterCreation();
    };
    bindChoiceKeys(rows);
    rows.forEach((r) => {
      r.addEventListener('click', () => { chosen = +r.dataset.id; refresh(); });
      r.addEventListener('dblclick', () => { chosen = +r.dataset.id; advance(); });
      r.addEventListener('keydown', (event) => {
        if (event.key !== 'Enter' && event.key !== ' ') return;
        event.preventDefault();
        chosen = +r.dataset.id; refresh();
        if (event.key === 'Enter') advance();
      });
    });
    refresh();
    // Audit #46 P2 — CUO order has Profession at page 1 (after Appearance).
    // Back returns to Appearance (page 0). Next advances to Trade (page 2).
    this._panel.querySelector('#cc-back').addEventListener('click', () => {
      this._creationPage = 0;
      this._renderCharacterCreation();
    });
    this._panel.querySelector('#cc-next').addEventListener('click', advance);
  }

  _commitProfession(id) {
    const p = PROFESSIONS.find((x) => x.id === id) ?? PROFESSIONS[0];
    this._creation.profession = id;
    this._creation.str = p.str;
    this._creation.dex = p.dex;
    this._creation.int = p.int;
    this._creation.skills = normalizeCreationSkills(p.skills);
    this._creation.skipTrade = id !== ADVANCED_PROFESSION_ID;
  }

  async _renderCcPreview(target) {
    if (!target || !this.gc.app?.renderer) return;
    const c = this._creation;
    this._portrait ??= new LoginPortrait(target, this);
    await this._portrait.update(creationPortrait(c), c.name.trim());
  }

  _renderCcAppearance() {
    loadInterfaceArt(this, 'gallery-at-dusk');
    const c = normalizeCreationAppearance(this._creation);
    const skinOpts = creationSkinHues(c.race).map((h) => `<option value="${h.hue}" ${h.hue === c.skinHue ? 'selected' : ''}>${esc(h.label)}</option>`).join('');
    const hairOpts = (hue) => creationHairHues(c.race).map((h) => `<option value="${h.hue}" ${h.hue === hue ? 'selected' : ''}>${esc(h.label)}</option>`).join('');
    const clothingOpts = CLOTHING_HUES.map((h) => `<option value="${h.hue}" ${h.hue === c.shirtHue ? 'selected' : ''}>${esc(h.label)}</option>`).join('');
    const pantsOpts = CLOTHING_HUES.map((h) => `<option value="${h.hue}" ${h.hue === c.pantsHue ? 'selected' : ''}>${esc(h.label)}</option>`).join('');
    const styleList = creationHairStyles(c.race, c.sex);
    const styleOpts = styleList.map((s) => `<option value="${s.id}" ${s.id === c.hairId ? 'selected' : ''}>${esc(s.label)}</option>`).join('');
    const beardList = creationBeardStyles(c.race, c.sex);
    const beardOpts = beardList.map((s) => `<option value="${s.id}" ${s.id === c.beardId ? 'selected' : ''}>${esc(s.label)}</option>`).join('');
    const showBeard = beardList.length > 1;
    const showPants = showsCreationPants(c.race);
    const hairStyleLabel = c.race === 2 ? 'Horn Style' : 'Hair Style';
    const hairColorLabel = c.race === 2 ? 'Horn Color' : 'Hair Color';
    const beardLabel = c.race === 2 ? 'Facial Horns' : 'Beard Style';
    this._mountPanel(`
      <section class="uo-login-frame uo-login-frame--creation">
        ${this._creationHeader(0, 'Shape your adventurer', 'Choose a name and define how your character appears in the world.')}
        <div class="uo-creation-content uo-appearance-layout">
          <div class="uo-appearance-form">
            <div class="uo-field uo-field--wide">
              <label for="cc-name">Character name</label>
              <input id="cc-name" type="text" maxlength="16" value="${esc(c.name)}" autocomplete="off" placeholder="e.g. Elara Vale" aria-describedby="cc-msg" />
              <div id="cc-msg" class="uo-status-line" role="status"></div>
            </div>
            <div class="uo-segment-row">
              <fieldset class="uo-segmented">
                <legend>Body</legend>
                <label><input type="radio" name="cc-sex" value="0" ${c.sex===0?'checked':''}><span>Male</span></label>
                <label><input type="radio" name="cc-sex" value="1" ${c.sex===1?'checked':''}><span>Female</span></label>
              </fieldset>
              <div class="uo-field">
                <label for="cc-race">Race</label>
                <select id="cc-race">
                  <option value="0" ${c.race===0?'selected':''}>Human</option>
                  <option value="1" ${c.race===1?'selected':''}>Elf</option>
                  <option value="2" ${c.race===2?'selected':''}>Gargoyle</option>
                </select>
              </div>
            </div>
            <div class="uo-appearance-grid">
              <div class="uo-field"><label for="cc-skin">Skin tone</label><select id="cc-skin">${skinOpts}</select></div>
              <button type="button" class="uo-randomize" id="cc-randomize">${loginIcon('dice')} Randomize appearance</button>
              <div class="uo-field"><label for="cc-hair-id">${hairStyleLabel}</label><select id="cc-hair-id">${styleOpts}</select></div>
              <div class="uo-field"><label for="cc-hair-hue">${hairColorLabel}</label><select id="cc-hair-hue">${hairOpts(c.hairHue)}</select></div>
              <div id="cc-beard-block" class="uo-field" ${showBeard?'':'style="display:none"'}><label for="cc-beard-id">${beardLabel}</label><select id="cc-beard-id">${beardOpts}</select></div>
              <div class="uo-field" ${showBeard?'':'style="display:none"'}><label for="cc-beard-hue">${c.race === 2 ? 'Facial Horn Color' : 'Beard Color'}</label><select id="cc-beard-hue">${hairOpts(c.beardHue)}</select></div>
              <div class="uo-field"><label for="cc-shirt-hue">Shirt color</label><select id="cc-shirt-hue">${clothingOpts}</select></div>
              <div id="cc-pants-block" class="uo-field" ${showPants?'':'style="display:none"'}><label for="cc-pants-hue">Pants color</label><select id="cc-pants-hue">${pantsOpts}</select></div>
            </div>
          </div>
          <aside id="cc-preview" class="uo-character-preview"></aside>
        </div>
        <footer class="uo-actions uo-creation-actions">
          <button id="cc-back" class="uo-button uo-button--quiet">← Character list</button>
          <button id="cc-next" class="uo-button primary">Choose profession <span>→</span></button>
        </footer>
      </section>
    `);
    this._injectStyles();
    // Live-preview refresh: read every dropdown into _creation then
    // re-render. Wire to change events on every select.
    const previewEl = this._panel.querySelector('#cc-preview');
    const panel = this._panel;
    const nameInput = panel.querySelector('#cc-name');
    nameInput.addEventListener('input', () => {
      c.name = nameInput.value;
      const caption = previewEl.querySelector('.uo-preview-caption strong');
      if (caption) caption.textContent = c.name.trim() || 'Adventurer';
      panel.querySelector('#cc-msg').textContent = '';
      nameInput.removeAttribute('aria-invalid');
    });
    nameInput.addEventListener('keydown', e => {
      if (e.key === 'Enter' && !e.isComposing && !e.repeat) panel.querySelector('#cc-next').click();
    });
    this._hueSamples ??= loadHuePalette();
    const readAppearanceForm = () => {
      const cc = this._creation;
      cc.name = this._panel.querySelector('#cc-name')?.value ?? cc.name;
      const checkedSex = this._panel.querySelector('input[name="cc-sex"]:checked');
      if (checkedSex) cc.sex = +checkedSex.value;
      cc.race = +this._panel.querySelector('#cc-race')?.value || 0;
      cc.skinHue = +this._panel.querySelector('#cc-skin')?.value || cc.skinHue;
      const hairIdValue = this._panel.querySelector('#cc-hair-id')?.value;
      if (hairIdValue != null) cc.hairId = +hairIdValue;
      cc.hairHue = +this._panel.querySelector('#cc-hair-hue')?.value || cc.hairHue;
      cc.shirtHue = +this._panel.querySelector('#cc-shirt-hue')?.value || 0;
      cc.pantsHue = +this._panel.querySelector('#cc-pants-hue')?.value || 0;
      cc.beardId = +this._panel.querySelector('#cc-beard-id')?.value || 0;
      const beardColor = panel.querySelector('#cc-beard-hue');
      beardColor.disabled = !cc.beardId;
      cc.beardHue = +beardColor.value;
      normalizeCreationAppearance(cc);
    };
    const showPreviewError = (err) => {
        console.warn('[login] character preview failed', err);
        if (previewEl) {
          previewEl.innerHTML = `
            <div class="uo-preview-frame"><div class="uo-preview-halo"></div><div class="uo-preview-ground"></div></div>
            <div class="uo-preview-caption">Preview temporarily unavailable</div>
          `;
        }
    };
    const refreshPreview = () => {
      try {
        readAppearanceForm();
        this._hueSamples.then(palette => { if (this._panel === panel) updateSwatches(panel, palette); });
        void this._renderCcPreview(previewEl).catch(showPreviewError);
      } catch (err) {
        showPreviewError(err);
      }
    };
    ['cc-skin', 'cc-hair-id', 'cc-hair-hue', 'cc-beard-id', 'cc-beard-hue', 'cc-shirt-hue', 'cc-pants-hue']
      .forEach((id) => this._panel.querySelector('#' + id)?.addEventListener('change', refreshPreview));
    panel.querySelector('#cc-randomize').addEventListener('click', () => {
      for (const el of panel.querySelectorAll('.uo-appearance-grid select')) {
        if (el.options.length > 1 && el.offsetWidth) el.selectedIndex = Math.floor(Math.random() * el.options.length);
      }
      refreshPreview();
    });
    this._panel.querySelector('#cc-race')?.addEventListener('change', (ev) => {
      readAppearanceForm();
      this._creation.race = +(ev.currentTarget?.value ?? 0);
      normalizeCreationAppearance(this._creation);
      this._renderCharacterCreation();
    });
    const sexRadios = this._panel.querySelectorAll('input[name="cc-sex"]');
    sexRadios.forEach((r) => r.addEventListener('change', () => {
      readAppearanceForm();
      this._creation.sex = +r.value;
      normalizeCreationAppearance(this._creation);
      this._renderCharacterCreation();
    }));
    // Audit #46 P2 — CUO order: Appearance is page 0, so back returns
    // to CharacterSelection (not to a prior creation page). Next
    // advances to Profession (page 1).
    this._panel.querySelector('#cc-back').addEventListener('click', () => {
      this._setStep(LoginSteps.CharacterSelection);
    });
    this._panel.querySelector('#cc-next').addEventListener('click', () => {
      const c2 = this._creation;
      const rawName = this._panel.querySelector('#cc-name').value;
      const nameError = validateCreationName(rawName);
      if (nameError) {
        panel.querySelector('#cc-msg').textContent = nameError;
        nameInput.setAttribute('aria-invalid', 'true');
        nameInput.focus();
        nameInput.parentElement.scrollIntoView({ block: 'nearest' });
        return;
      }
      c2.name = rawName.trim();
      c2.race = +this._panel.querySelector('#cc-race').value;
      c2.skinHue = +this._panel.querySelector('#cc-skin').value;
      c2.hairId = +this._panel.querySelector('#cc-hair-id').value;
      c2.hairHue = +this._panel.querySelector('#cc-hair-hue').value;
      // Audit #46 P2 — shirt + pants hues (CUO `CreateCharAppearanceGump`).
      c2.shirtHue = +this._panel.querySelector('#cc-shirt-hue')?.value || 0;
      c2.pantsHue = +this._panel.querySelector('#cc-pants-hue')?.value || 0;
      c2.beardId = +this._panel.querySelector('#cc-beard-id')?.value || 0;
      c2.beardHue = +this._panel.querySelector('#cc-beard-hue').value;
      normalizeCreationAppearance(c2);
      this._creationPage = 1;       // → Profession
      this._renderCharacterCreation();
    });
    refreshPreview();
  }

  _renderCcTrade() { renderCharacterStatsAndSkills(this, esc); }

  _renderCcCity() {
    loadInterfaceArt(this, 'starting-cities');
    const c = this._creation;
    const cities = (this._cities && this._cities.length) ? this._cities :
      [{ index: 0, name: 'Britain', area: 'a faded map' }];
    // Audit #46 P2 — per-city lore blurb. CUO ships a paragraph per
    // city via the server's `0xA9::cities` payload (`description` /
    // `descTrue`). When the shard provides one we render it under the
    // area string; otherwise fall back to a generic line.
    const CITY_LORE = {
      Britain: 'The mercantile heart of Britannia, ruled by Lord British himself.',
      Trinsic: 'A walled city of paladins on Britannia\'s southern coast.',
      Yew: 'A wooded community famed for the Empath Abbey.',
      Moonglow: 'Centre of magery study on the island of Verity.',
      'Skara Brae': 'A village of rangers between river and bay.',
      Minoc: 'A mining town nestled in the northern mountains.',
      Vesper: 'Trading port at the mouth of the Tokuno Strait.',
      Magincia: 'Once-proud island city, rebuilt after the Daemon raid.',
      Jhelom: 'Warriors\' isle south of Cape of Heroes.',
      'New Haven': 'Modern starter town with training NPCs for every skill.',
      // Audit rev.9 P3 #3 — extra canonical cities the 0xA9 list may
      // include depending on the shard's expansion set.
      Cove:           'A small fishing village on the east coast of Britannia.',
      'Nujel\'m':     'Island gem of poets and royalty — the Justice shrine.',
      'Serpent\'s Hold': 'Stone fortress of the Britannian army on Verity Isle.',
      Wind:           'High-mountain mage colony, hidden behind Lord Wind\'s veil.',
      Buccaneer:      'A pirate refuge — Buccaneer\'s Den, off Trinsic\'s coast.',
      Delucia:        'Lost Lands trading outpost ringed by hostile fauna.',
      Papua:          'Ish Naka-Tan jungle port at the south of the Lost Lands.',
      Zento:          'Tokuno samurai academy on the Isle of Makoto.',
      'Royal City':   'The TerMur capital — gargoyle dynasty seat at the Stygian Abyss gate.',
      Heartwood:      'Elven village deep within the Twin Oaks woodland.',
    };
    const rows = cities.map((city, i) => {
      const blurb = city.description ?? city.descTrue ?? CITY_LORE[city.name] ?? '';
      return `
      <div class="uo-city-row" data-i="${i}" tabindex="0" role="option" aria-selected="false">
        ${cityMark(city.name)}
        <div class="uo-city-copy">
          <div class="uo-city-name">${esc(city.name)}</div>
          <div class="uo-city-area">${esc(city.area ?? 'Britannia')}</div>
          <div class="uo-city-lore">${esc(blurb)}</div>
        </div>
        <span class="uo-choice-check">✓</span>
      </div>`;
    }).join('');
    this._mountPanel(`
      <section class="uo-login-frame uo-login-frame--creation">
        ${this._creationHeader(3, 'Choose a starting city', 'Select where your first chapter in Britannia begins.')}
        <div class="uo-creation-content">
          <div class="uo-city-list uo-city-grid" role="listbox" aria-label="Starting cities">${rows}</div>
        </div>
        <footer class="uo-actions uo-creation-actions">
          <button id="cc-back" class="uo-button uo-button--quiet">← Previous step</button>
          <span class="uo-review">${esc(c.name)} &nbsp; · &nbsp; ${esc(PROFESSIONS.find(p => p.id === c.profession)?.name ?? 'Adventurer')}</span>
          <button id="cc-finish" class="uo-button primary">Create character <span>→</span></button>
        </footer>
      </section>
    `);
    this._injectStyles();
    let chosen = Math.max(0, cities.findIndex((cc) => cc.index === c.city));
    const rowsEl = [...this._panel.querySelectorAll('.uo-city-row')];
    const refresh = () => rowsEl.forEach((r, j) => {
      if (j === chosen) c.city = cities[j].index;
      r.classList.toggle('selected', j === chosen);
      r.setAttribute('aria-selected', String(j === chosen));
    });
    bindChoiceKeys(rowsEl);
    rowsEl.forEach((r, i) => {
      r.addEventListener('click', () => { chosen = i; refresh(); });
      r.addEventListener('dblclick', () => { chosen = i; this._submitCreation(cities[chosen].index); });
      r.addEventListener('keydown', (event) => {
        if (event.key !== 'Enter' && event.key !== ' ') return;
        event.preventDefault();
        chosen = i; refresh();
        if (event.key === 'Enter') this._submitCreation(cities[chosen].index);
      });
    });
    refresh();
    this._panel.querySelector('#cc-back').addEventListener('click', () => {
      this._creationPage = c.skipTrade ? 1 : 2;
      this._renderCharacterCreation();
    });
    this._panel.querySelector('#cc-finish').addEventListener('click', () => this._submitCreation(cities[chosen].index));
  }

  _submitCreation(cityIndex) {
    const c = this._creation;
    this._chosenSlot = c.slot;
    this._enteringAs = c.name.trim();
    c.city = cityIndex;
    this._setStep(LoginSteps.CharacterCreationDone);
    this._sendEntry(buildCreateCharacter({
      name: c.name, sex: c.sex, race: c.race, profession: c.profession,
      str: c.str, dex: c.dex, int: c.int,
      skills: c.skills.map((s) => ({ id: s.id, value: s.val })),
      skinHue: c.skinHue, hairId: c.hairId, hairHue: c.hairHue,
      beardId: c.beardId, beardHue: c.beardHue,
      shirtHue: c.shirtHue | 0, pantsHue: c.pantsHue | 0,
      city: c.city, slot: c.slot,
    }));
  }

  _sendEntry(packet) {
    // Queue the one-time character request before starting asset decoding.
    // Never replay it automatically. Creation may have succeeded even if
    // the server's reply was lost.
    if (net.send(packet) === false) {
      this._showPopup('Disconnected before the request was sent. Sign in again.', () => this._setStep(LoginSteps.Main));
      return;
    }
    void this._prepareWorld().catch((error) => {
      console.warn('[login] world prefetch failed; next entry will retry', error?.message ?? error);
    });
  }

  // --------------------------------------------------------------------------
  // Step: Loading screens

  _renderLoading(label) {
    const initialProgress = ({
      [LoginSteps.Connecting]: 0.12,
      [LoginSteps.VerifyingAccount]: 0.32,
      [LoginSteps.LoginInToServer]: 0.54,
      [LoginSteps.CharacterCreationDone]: 0.58,
      [LoginSteps.EnteringBritania]: 0.08,
    })[this._step] ?? 0.1;
    const initialDetail = ({
      [LoginSteps.Connecting]: 'Opening shard connection',
      [LoginSteps.VerifyingAccount]: 'Checking account credentials',
      [LoginSteps.LoginInToServer]: 'Requesting character roster',
      [LoginSteps.CharacterCreationDone]: 'Creating your character',
      [LoginSteps.EnteringBritania]: 'Preparing world resources',
    })[this._step] ?? 'Preparing the next stage';
    this._mountPanel(`
      <section class="uo-loading-card">
        ${compass}
        <div class="uo-eyebrow">WORLD GATEWAY</div>
        <h2>${esc(label)}</h2>
        <p>Please wait while the next gate opens.</p>
        <div class="uo-loading-status">
          <span id="uo-loading-detail">${esc(initialDetail)}</span>
          <b id="uo-loading-percent">${Math.round(initialProgress * 100)}%</b>
        </div>
        <div class="uo-loading-track" id="uo-loading-track" role="progressbar"
             aria-label="${esc(label)}" aria-valuemin="0" aria-valuemax="100"
             aria-valuenow="${Math.round(initialProgress * 100)}">
          <span id="uo-loading-progress"></span>
        </div>
        <div class="uo-loading-heartbeat" role="timer">
          <i class="uo-spinner" aria-hidden="true"></i><span id="uo-loading-elapsed">Gateway active · 0s</span>
        </div>
        <div id="uo-entry-wait" hidden>
          <p>Still waiting for the shard. If you disconnect, check your character list when you sign in again.</p>
          <button type="button" class="uo-btn" id="uo-entry-cancel">Disconnect</button>
        </div>
      </section>
    `);
    this._injectStyles();
    this._setLoadingProgress(initialProgress, initialDetail);
    this._panel?.querySelector?.('#uo-entry-cancel')?.addEventListener('click', () => {
      if (this._enterWorldPromise) return;
      this._cancelReconnect({returnToMain:false});
      net.close();
      this._setStep(LoginSteps.Main);
    });
    this._startLoadingHeartbeat();
  }

  _setLoadingProgress(progress, detail = null) {
    if (!this._panel?.classList?.contains('uo-loading-card') && !this._panel?.querySelector?.('#uo-loading-track')) return;
    const p = Math.max(0, Math.min(1, Number(progress) || 0));
    // Never visually move backwards when two parallel preload jobs report in
    // a different order. New loading panels reset `_loadingProgress` below.
    this._loadingProgress = Math.max(Number(this._loadingProgress) || 0, p);
    const pct = Math.round(this._loadingProgress * 100);
    const fill = this._panel.querySelector('#uo-loading-progress');
    const track = this._panel.querySelector('#uo-loading-track');
    const percent = this._panel.querySelector('#uo-loading-percent');
    const detailEl = this._panel.querySelector('#uo-loading-detail');
    if (fill) fill.style.setProperty('--uo-loading-progress', String(this._loadingProgress));
    if (track) track.setAttribute('aria-valuenow', String(pct));
    if (percent) percent.textContent = `${pct}%`;
    if (detail && detailEl) detailEl.textContent = String(detail);
  }

  _startLoadingHeartbeat() {
    if (this._loadingHeartbeat) clearInterval(this._loadingHeartbeat);
    this._loadingHeartbeat = null;
    this._loadingStartedAt = performance.now();
    this._loadingHeartbeat = setInterval(() => {
      const elapsed = Math.max(0, Math.floor((performance.now() - this._loadingStartedAt) / 1000));
      const node = this._panel?.querySelector?.('#uo-loading-elapsed');
      if (node) node.textContent = `Gateway active · ${elapsed}s`;
      if (elapsed >= 15 && (this._step === LoginSteps.CharacterCreationDone || this._step === LoginSteps.EnteringBritania)) {
        const wait = this._panel?.querySelector?.('#uo-entry-wait');
        if (wait) wait.hidden = !!this._enterWorldPromise;
      }
    }, 500);
  }

  _stopLoadingHeartbeat() {
    if (this._loadingHeartbeat) clearInterval(this._loadingHeartbeat);
    this._loadingHeartbeat = null;
    this._loadingStartedAt = 0;
    this._loadingProgress = 0;
  }

  _onWorldBootstrapProgress(info) {
    if (this._step !== LoginSteps.EnteringBritania) return;
    const p = Math.max(0, Math.min(1, Number(info?.progress) || 0));
    this._setLoadingProgress(0.1 + p * 0.56, info?.label || 'Preparing world resources');
  }

  // --------------------------------------------------------------------------
  // Step: Popup (errors, confirmations, disclaimer)

  _showPopup(message, onCancel = null, onOk = null) {
    this._popupOnDismiss = { onCancel, onOk };
    this._setStep(LoginSteps.PopUpMessage, message);
  }

  _renderPopup(message) {
    const hasOk = !!this._popupOnDismiss?.onOk;
    const hasCancel = !!this._popupOnDismiss?.onCancel;
    this._mountPanel(`
      <section class="uo-dialog-card">
        <div class="uo-dialog-icon">!</div>
        <div class="uo-eyebrow">NOTICE</div>
        <h2>One moment</h2>
        <div class="uo-dialog-message"></div>
        <footer class="uo-actions">
          ${hasCancel ? '<button id="p-cancel" class="uo-button uo-button--quiet">Cancel</button>' : ''}
          <button id="p-ok" class="uo-button primary">${hasCancel && hasOk ? 'Confirm' : 'Continue'}</button>
        </footer>
      </section>
    `);
    this._panel.querySelector('.uo-dialog-message').textContent = message ?? '';
    if (hasCancel) {
      this._panel.querySelector('#p-cancel').addEventListener('click', () => {
        const cb = this._popupOnDismiss?.onCancel;
        this._popupOnDismiss = null;
        cb?.();
      });
    }
    this._panel.querySelector('#p-ok').addEventListener('click', () => {
      const cb = this._popupOnDismiss?.onOk ?? this._popupOnDismiss?.onCancel;
      this._popupOnDismiss = null;
      cb?.();
    });
  }

  // --------------------------------------------------------------------------
  // Bus event handlers

  _onRejected(info) {
    if (this._labSession && info.source !== 'connection-error') return this._labSignInFailed();
    showLoginRejection(this, info, LoginSteps);
  }

  _onSocketClosed() {
    if (this._step === LoginSteps.Main) return;
    if (this._step === LoginSteps.PopUpMessage || this._reconnectCancelled) return;
    if (this._labSession) return this._labSignInFailed();
    const enabled = loginProfileSetting('login.autoReconnect', true) !== false;
    if (!enabled) {
      this._showPopup('Connection lost.', () => this._setStep(LoginSteps.Main));
      return;
    }
    this._scheduleReconnect();
  }

  _clearReconnectTimers() {
    clearTimeout(this._reconnectTimer);
    clearInterval(this._reconnectTicker);
    this._reconnectTimer = null;
    this._reconnectTicker = null;
  }

  _cancelReconnect({ returnToMain = true } = {}) {
    this._reconnectCancelled = true;
    this._clearReconnectTimers();
    this._reconnectTryCounter = 0;
    if (returnToMain && this._step !== LoginSteps.Main) this._setStep(LoginSteps.Main);
  }

  _scheduleReconnect({ immediateFailure = '' } = {}) {
    const intervalMs = (loginProfileSetting('login.reconnectIntervalMs', 5000) | 0) || 5000;
    const maxTries   = (loginProfileSetting('login.reconnectMaxTries', 12) | 0) || 12;
    this._reconnectTryCounter = (this._reconnectTryCounter | 0) + 1;
    if (this._reconnectTryCounter > maxTries) {
      this._clearReconnectTimers();
      this._reconnectTryCounter = 0;
      this._showPopup('Connection lost (max retries reached).', () => this._setStep(LoginSteps.Main));
      return;
    }
    this._reconnectCancelled = false;
    this._clearReconnectTimers();
    this._setStep(LoginSteps.Main);
    this._setStep(LoginSteps.Reconnecting, {
      attempt: this._reconnectTryCounter,
      maxTries,
      waitMs: intervalMs,
      error: immediateFailure,
    });
    this._reconnectTimer = setTimeout(() => {
      this._reconnectTimer = null;
      clearInterval(this._reconnectTicker);
      this._reconnectTicker = null;
      if (this._reconnectCancelled) return;
      this._doConnect({
        host: this._host,
        port: this._port,
        account: this._account,
        password: this._password,
        mode: this._mode,
        bridgeUrl: this._bridgeUrl,
      });
    }, intervalMs);
  }

  /** Audit #46 P2 — AutoLogin (CUO `LoginScene.cs:79-97`). When the
   *  profile flag is on AND we have a saved username + password, skip
   *  the Main panel and submit immediately on scene mount. Called once
   *  from _load() after the initial _setStep(Main). */
  _tryAutoLogin() {
    if (labPort) return false;
    if (!loginProfileSetting('login.autoLogin', false)) return false;
    const acc = loginStorageGet('account', '');
    if (!acc) return false;
    // Wait one tick so the Main panel is fully mounted, then submit.
    setTimeout(() => { try { this._doConnect?.(); } catch { /* ignore */ } }, 80);
    return true;
  }

  async _onLoginConfirm() {
    // LoginConfirm carries a serial and position. Until the shard supplies a
    // display name, keep the chosen character name on the local GM avatar.
    if (this._labSession && this._enteringAs && world.player
      && (!world.player.name || /^staff_[a-f0-9]{10,20}$/i.test(world.player.name))) {
      world.player.name = this._enteringAs;
    }
    // Keep the several-hundred-kilobyte world renderer out of the login and
    // character-creation payload. Vite now emits GameScene (and its renderer
    // graph) as a separate async chunk that is fetched only after the server
    // has accepted a character. This materially improves cold login without
    // changing the UO network flow.
    this._setLoadingProgress(0.68, 'Shard accepted · warming nearby terrain');
    const { GameScene, prepareArrivalCharacters } = await this._prepareWorld();
    let stopPreparing;
    try {
      const warmup = this._warmInitialTerrain().then(
        () => ({ completed: true }),
        (error) => ({ error }),
      );
      stopPreparing = prepareArrivalCharacters?.();
      let timeoutId;
      const outcome = await Promise.race([
        warmup,
        new Promise((resolve) => {
          timeoutId = setTimeout(
            () => resolve({ timedOut: true }),
            INITIAL_TERRAIN_WARMUP_BUDGET_MS,
          );
        }),
      ]);
      clearTimeout(timeoutId);
      if (outcome.error) throw outcome.error;
      if (outcome.timedOut) {
        this._setLoadingProgress(0.98, 'Entering world · terrain continues streaming');
        console.warn(`[login] terrain warm-up exceeded ${INITIAL_TERRAIN_WARMUP_BUDGET_MS}ms; continuing in background`);
      }
    } catch (error) {
      // Streaming can recover inside GameScene, so a corrupt optional static
      // block must not strand the user on the gateway forever.
      console.warn('[login] initial terrain warm-up failed', error?.message ?? error);
    } finally {
      stopPreparing?.();
    }
    this._setLoadingProgress(1, 'Britannia is ready');
    // Allow the completed bar to paint once before the DOM scene is swapped.
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const identity = this._enteringAs ? {
      server: [this._host, this._port, this._servers?.[this._serverIndex]?.index ?? this._serverIndex]
        .map(part => encodeURIComponent(String(part))).join('/'),
      character: this._enteringAs,
    } : null;
    const portraitKey = portraitSlot(this, this._chosenSlot);
    const game = new GameScene(this.gc, identity);
    await this.gc.setScene(game);
    recordPortrait(game, world, portraitKey, this._enteringAs);
  }

  /** Warm the 5×5 chunk neighbourhood centred on the confirmed player.
   *  Range requests are coalesced by AssetManager, so this is normally five
   *  compact terrain/static reads rather than fifty individual HTTP calls.
   *  Land atlas pages are resolved before GameScene mounts, eliminating the
   *  large blue diamonds around the avatar on a cold cache. */
  async _warmInitialTerrain() {
    const p = world.player;
    const meta = assets.mapMeta;
    if (!p || !meta?.blocksWide || !meta?.blocksTall) return;
    const centerCx = Math.floor((p.x | 0) / 8);
    const centerCy = Math.floor((p.y | 0) / 8);
    const radius = 2;
    const coords = [];
    for (let cx = centerCx - radius; cx <= centerCx + radius; cx++) {
      for (let cy = centerCy - radius; cy <= centerCy + radius; cy++) {
        if (cx < 0 || cy < 0 || cx >= meta.blocksWide || cy >= meta.blocksTall) continue;
        coords.push([cx, cy]);
      }
    }
    if (!coords.length) return;

    let settled = 0;
    const ioTotal = coords.length * 2;
    const markIo = () => {
      settled++;
      this._setLoadingProgress(
        0.70 + 0.16 * (settled / ioTotal),
        `Streaming nearby world · ${settled}/${ioTotal}`,
      );
    };
    const ioJobs = [];
    for (const [cx, cy] of coords) {
      ioJobs.push(assets.fetchBlock(cx, cy, world.mapId).finally(markIo));
      ioJobs.push(assets.fetchStatics(cx, cy, world.mapId).finally(markIo));
    }
    await Promise.allSettled(ioJobs);

    // Prime only unique land graphics. A typical city neighbourhood uses a
    // few dozen IDs, all sharing a handful of atlas pages; statics continue
    // asynchronously after opaque terrain is present.
    const landIds = new Set();
    for (const [cx, cy] of coords) {
      for (let dy = 0; dy < 8; dy++) {
        for (let dx = 0; dx < 8; dx++) {
          const tile = assets.landAt(cx * 8 + dx, cy * 8 + dy, world.mapId);
          if (tile) landIds.add(tile.id | 0);
        }
      }
    }
    const ids = [...landIds];
    if (!ids.length) return;
    let texturesReady = 0;
    await Promise.allSettled(ids.map((id) => assets.landTexture(id).finally(() => {
      texturesReady++;
      this._setLoadingProgress(
        0.86 + 0.12 * (texturesReady / ids.length),
        `Preparing terrain art · ${texturesReady}/${ids.length}`,
      );
    })));
  }

  _prepareWorld() {
    this._gameSceneModulePromise ??= Promise.all([
      this.gc.prepareWorld?.(),
      import('./game-scene.js'),
    ]).then(([, gameSceneModule]) => gameSceneModule).catch((error) => {
      this._gameSceneModulePromise = null;
      throw error;
    });
    return this._gameSceneModulePromise;
  }

  _goBackToMain() {
    net.close();
    this._setStep(LoginSteps.Main);
    // Audit #46 P2 — try AutoLogin AFTER the Main panel mounts.
    try { this._tryAutoLogin?.(); } catch { /* ignore */ }
  }

  // --------------------------------------------------------------------------
  // Bootstrap helpers

  _sub(topic, fn) { this._unsubs.push(bus.on(topic, fn)); }

  /** Inject step-specific styling once per scene mount. */
  _injectStyles() { ensureLoginStyles(); }

  _renderReconnect({ attempt = 1, maxTries = 12, waitMs = 5000, error = '' } = {}) {
    this._mountPanel(`
      <section class="uo-loading-card uo-reconnect-card" role="status" aria-live="polite">
        ${compass}
        <div class="uo-eyebrow">CONNECTION RECOVERY</div>
        <h2>Reconnecting</h2>
        <p id="uo-reconnect-copy"></p>
        ${error ? '<small class="uo-reconnect-error"></small>' : ''}
        <div class="uo-loading-track uo-reconnect-track"><span id="uo-reconnect-progress"></span></div>
        <button id="uo-reconnect-cancel" class="uo-button uo-button--quiet">Cancel reconnect</button>
      </section>
    `);
    this._injectStyles();
    if (error) this._panel.querySelector('.uo-reconnect-error').textContent = error;
    this._panel.querySelector('#uo-reconnect-cancel')?.addEventListener('click', () => {
      this._cancelReconnect({ returnToMain: true });
    });
    const started = performance.now();
    const update = () => {
      const ratio = Math.min(1, (performance.now() - started) / Math.max(1, waitMs));
      const bar = this._panel?.querySelector('#uo-reconnect-progress');
      const copy = this._panel?.querySelector('#uo-reconnect-copy');
      if (bar) bar.style.width = `${Math.round(ratio * 100)}%`;
      if (copy) copy.textContent = `Attempt ${attempt} of ${maxTries} · retry in ${Math.max(0, Math.ceil((waitMs - (performance.now() - started)) / 1000))}s`;
    };
    update();
    clearInterval(this._reconnectTicker);
    this._reconnectTicker = setInterval(update, 100);
  }
}

// Infer the column count from the rendered rows, including after a resize.
function bindChoiceKeys(rows) {
  rows.forEach((row, i) => row.addEventListener('keydown', event => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.isComposing) return;
    if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return;
    const columns = rows.findIndex(el => el.offsetTop !== rows[0].offsetTop);
    const step = columns < 1 ? rows.length : columns;
    const next = {
      ArrowLeft: i - 1, ArrowRight: i + 1, ArrowUp: i - step, ArrowDown: i + step,
      Home: 0, End: rows.length - 1,
    }[event.key];
    event.preventDefault();
    if (rows[next]) {
      rows[next].focus();
      rows[next].click();
    }
  }));
}

function esc(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
