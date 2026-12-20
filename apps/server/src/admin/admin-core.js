(function adminCoreBootstrap(global) {
  'use strict';

  const STORAGE_KEY = 'nodeuo.admin.preferences.v1';
  const state = {
    controller: null,
    commands: [],
    paletteIndex: 0,
    preferences: loadPreferences(),
  };
  let preferenceSyncTimer = null;
  let metricsTimer = null;

  function loadPreferences() {
    try { return JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}') || {}; }
    catch { return {}; }
  }
  function persistPreferences() {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state.preferences)); }
    catch { /* Storage can be full or disabled. Keep this session's choices. */ }
  }
  function preference(key, fallback) {
    return Object.prototype.hasOwnProperty.call(state.preferences, key) ? state.preferences[key] : fallback;
  }
  function setPreference(key, value) {
    state.preferences[key] = value;
    persistPreferences();
    clearTimeout(preferenceSyncTimer);
    preferenceSyncTimer = setTimeout(() => {
      fetch('/api/preferences', { method: 'PUT', credentials: 'same-origin', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ preferences: state.preferences }) }).catch(() => {});
    }, 500);
  }

  async function syncPreferences() {
    try {
      const response = await fetch('/api/preferences', { credentials: 'same-origin' });
      if (!response.ok) return;
      const remote = (await response.json()).preferences;
      if (remote && typeof remote === 'object') { state.preferences = { ...state.preferences, ...remote }; persistPreferences(); applyViewPreferences(); }
    } catch { /* local preferences remain available */ }
  }

  function beginView() {
    state.controller?.abort();
    state.controller = new AbortController();
    return state.controller.signal;
  }
  function viewSignal() { return state.controller?.signal; }

  // Keep a single refresh in flight per loop. Switching tabs aborts the
  // whole loop, while switching browser windows pauses it temporarily.
  function watchVisible(task, delay, { signal = viewSignal(), immediate = true } = {}) {
    let timer, pending = false, stopped = false;
    const stop = () => {
      stopped = true;
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', visibility);
      signal?.removeEventListener('abort', stop);
    };
    async function run() {
      if (pending || stopped || document.hidden) return;
      pending = true;
      try {
        if (await task() === false) stop();
      } catch (error) {
        if (!stopped && error.name !== 'AbortError') toast(error.message, 'error');
        stop();
      } finally {
        pending = false;
        if (!stopped && !document.hidden) timer = setTimeout(run, delay);
      }
    }
    function visibility() {
      clearTimeout(timer);
      if (!document.hidden) run();
    }
    if (signal?.aborted) return stop;
    signal?.addEventListener('abort', stop, { once: true });
    document.addEventListener('visibilitychange', visibility);
    if (immediate) run();
    else if (!document.hidden) timer = setTimeout(run, delay);
    return stop;
  }

  function toast(message, kind = 'info', timeout = 3600) {
    let host = document.querySelector('.admin-toast-region');
    if (!host) {
      host = document.createElement('div');
      host.className = 'admin-toast-region';
      host.setAttribute('role', 'status');
      host.setAttribute('aria-live', kind === 'error' ? 'assertive' : 'polite');
      document.body.appendChild(host);
    }
    const el = document.createElement('div');
    el.className = `admin-toast ${kind}`;
    el.textContent = String(message);
    host.appendChild(el);
    const timer = setTimeout(() => el.remove(), timeout);
    el.addEventListener('click', () => { clearTimeout(timer); el.remove(); });
    return el;
  }

  function renderState(host, kind, options = {}) {
    const node = typeof host === 'string' ? document.querySelector(host) : host;
    if (!node) return;
    const labels = {
      loading: options.message || 'Loading…',
      empty: options.message || 'Nothing to display.',
      error: options.message || 'The request failed.',
    };
    const retry = kind === 'error' && typeof options.retry === 'function'
      ? '<button type="button" data-admin-retry>Retry</button>' : '';
    node.innerHTML = `<div class="admin-state" role="${kind === 'error' ? 'alert' : 'status'}"><div>${kind === 'loading' ? '<div class="admin-spinner" aria-hidden="true"></div>' : ''}<div>${escapeHtml(labels[kind] || labels.empty)}</div>${retry}</div></div>`;
    node.querySelector('[data-admin-retry]')?.addEventListener('click', options.retry);
  }

  function escapeHtml(value) {
    return String(value ?? '').replace(/[&<>"']/g, (char) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    })[char]);
  }

  function stableJson(value) {
    if (!value || typeof value !== 'object') return JSON.stringify(value);
    if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`;
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stableJson(value[key])}`).join(',')}}`;
  }

  function redact(value, depth = 0) {
    if (depth > 5) return '[depth-limit]';
    if (typeof value === 'string') return value
      .replace(/(password|secret|token|cookie|authorization)(\s*[:=]\s*)[^\s,;]+/gi, '$1$2[REDACTED]')
      .replace(/\b[0-9a-f]{48,}\b/gi, '[REDACTED]');
    if (Array.isArray(value)) return value.slice(0, 500).map((entry) => redact(entry, depth + 1));
    if (!value || typeof value !== 'object') return value;
    const output = {};
    for (const [key, entry] of Object.entries(value)) output[key] = /password|secret|token|cookie|authorization/i.test(key)
      ? '[REDACTED]' : redact(entry, depth + 1);
    return output;
  }

  function combineSignals(...signals) {
    const active = signals.filter(Boolean);
    if (!active.length) return undefined;
    if (typeof AbortSignal.any === 'function') return AbortSignal.any(active);
    const controller = new AbortController();
    const abort = () => controller.abort();
    for (const signal of active) {
      if (signal.aborted) { abort(); break; }
      signal.addEventListener('abort', abort, { once: true });
    }
    return controller.signal;
  }

  class RequestBroker {
    constructor({ maxConcurrent = 6, cacheEntries = 160, cacheTtlMs = 15_000 } = {}) {
      this.maxConcurrent = Math.max(1, maxConcurrent | 0);
      this.cacheEntries = Math.max(8, cacheEntries | 0);
      this.cacheTtlMs = Math.max(0, cacheTtlMs | 0);
      this.active = 0; this.queue = []; this.inflight = new Map(); this.cache = new Map();
      this.reads = new Set();
      this.metrics = { requested: 0, completed: 0, failed: 0, retried: 0, deduped: 0, cacheHits: 0, aborted: 0, maxQueue: 0 };
    }
    _cacheKey(method, url, body) { return `${method}:${url}:${body == null ? '' : stableJson(body)}`; }
    _touchCache(key, entry) {
      this.cache.delete(key); this.cache.set(key, entry);
      while (this.cache.size > this.cacheEntries) this.cache.delete(this.cache.keys().next().value);
    }
    invalidate(match = '') {
      const predicate = typeof match === 'function' ? match : (key) => !match || key.includes(String(match));
      for (const key of this.cache.keys()) if (predicate(key)) this.cache.delete(key);
      // Older reads may still complete for their original callers. They
      // must not serve a post-save read or refill an invalidated cache.
      for (const read of this.reads) if (predicate(read.key)) read.invalidated = true;
      for (const key of this.inflight.keys()) if (predicate(key)) this.inflight.delete(key);
    }
    async request(method, url, body = null, options = {}) {
      method = String(method || 'GET').toUpperCase();
      if (options.signal?.aborted) {
        this.metrics.aborted++;
        throw new global.DOMException('Aborted', 'AbortError');
      }
      // Mutations are independent operations. In particular don't serialize
      // full catalogues a second time to build a GET cache key.
      if (method !== 'GET') return this._enqueue(method, url, body, options);
      const key = options.key || this._cacheKey(method, url, body);
      const ttl = options.cacheTtlMs ?? this.cacheTtlMs;
      const cached = ttl > 0 ? this.cache.get(key) : null;
      if (cached && Date.now() - cached.at <= ttl) {
        this.metrics.cacheHits++; this._touchCache(key, cached); return cached.value;
      }
      // A replacement view must never inherit the preceding view's cancellation.
      const current = this.inflight.get(key);
      let promise;
      if (options.dedupe !== false && current && current.signal === options.signal) {
        this.metrics.deduped++;
        promise = current.promise;
      } else {
        const read = { ...options, key, ttl };
        this.reads.add(read);
        promise = this._enqueue(method, url, body, read).finally(() => {
          this.reads.delete(read);
          if (this.inflight.get(key)?.promise === promise) this.inflight.delete(key);
        });
        if (options.dedupe !== false) this.inflight.set(key, { promise, signal: options.signal });
      }
      if (cached && options.staleWhileRevalidate) {
        promise.catch(() => {});
        this.metrics.cacheHits++; return cached.value;
      }
      return promise;
    }
    _enqueue(method, url, body, options) {
      this.metrics.requested++;
      return new Promise((resolve, reject) => {
        const job = { method, url, body, options, resolve, reject, enqueuedAt: performance.now() };
        if (options.signal?.aborted) { this.metrics.aborted++; reject(new global.DOMException('Aborted', 'AbortError')); return; }
        if (options.signal && this.active >= this.maxConcurrent) {
          job.cancel = () => {
            const index = this.queue.indexOf(job);
            if (index < 0) return;
            this.queue.splice(index, 1);
            this.metrics.aborted++;
            reject(new global.DOMException('Aborted', 'AbortError'));
          };
          options.signal.addEventListener('abort', job.cancel, { once: true });
        }
        this.queue.push(job); this.queue.sort((a, b) => (a.options.priority ?? 1) - (b.options.priority ?? 1));
        this.metrics.maxQueue = Math.max(this.metrics.maxQueue, this.queue.length); this._drain();
      });
    }
    _drain() {
      while (this.active < this.maxConcurrent && this.queue.length) {
        const job = this.queue.shift();
        if (job.cancel) job.options.signal.removeEventListener('abort', job.cancel);
        if (job.options.signal?.aborted) { this.metrics.aborted++; job.reject(new global.DOMException('Aborted', 'AbortError')); continue; }
        this.active++;
        this._execute(job).then(job.resolve, job.reject).finally(() => { this.active--; this._drain(); });
      }
    }
    async _execute(job) {
      const { method, url, body, options } = job;
      const maxAttempts = method === 'GET' ? Math.max(1, (options.retries ?? 2) + 1) : 1;
      for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        if (options.signal?.aborted) {
          this.metrics.aborted++;
          throw new global.DOMException('Aborted', 'AbortError');
        }
        const timeout = new AbortController();
        const timeoutId = setTimeout(() => timeout.abort(), options.timeoutMs ?? 20_000);
        const headers = { ...(options.headers || {}) };
        if (body != null) headers['content-type'] ||= 'application/json';
        if (method !== 'GET' && method !== 'HEAD') headers['x-idempotency-key'] ||= options.idempotencyKey || `${Date.now().toString(36)}-${crypto.getRandomValues(new Uint32Array(2)).join('-')}`;
        if (options.revision != null) headers['if-match'] = String(options.revision);
        try {
          const response = await fetch(url, { method, credentials: 'same-origin', headers,
            body: body == null ? undefined : (headers['content-type'] === 'application/json' ? JSON.stringify(body) : body),
            signal: combineSignals(options.signal, timeout.signal) });
          if (response.status === 401) {
            location.href = '/login';
            throw Object.assign(new Error('unauthorized'), { status: 401 });
          }
          let payload = null;
          const contentType = response.headers.get('content-type') || '';
          try { payload = contentType.includes('json') ? await response.json() : await response.text(); }
          catch (error) { if (response.ok || error.name === 'AbortError') throw error; }
          if (options.signal?.aborted) throw new global.DOMException('Aborted', 'AbortError');
          if (!response.ok) {
            const error = new Error(payload?.error || `HTTP ${response.status}`);
            error.status = response.status; error.payload = payload; error.conflict = response.status === 409 || response.status === 412;
            throw error;
          }
          if (method === 'GET') {
            if (options.ttl > 0 && !options.invalidated) this._touchCache(options.key, { at: Date.now(), value: payload });
          } else if (options.invalidate) this.invalidate(options.invalidate);
          this.metrics.completed++; return payload;
        } catch (error) {
          if (error.name === 'AbortError') {
            if (timeout.signal.aborted && !options.signal?.aborted) {
              this.metrics.failed++;
              throw new global.DOMException('Request timed out', 'TimeoutError');
            }
            this.metrics.aborted++; throw error;
          }
          if (attempt >= maxAttempts || (error.status && error.status < 500)) {
            this.metrics.failed++; throw error;
          }
          this.metrics.retried++; await new Promise((resolve) => setTimeout(resolve, Math.min(800, 80 * (2 ** (attempt - 1)))));
        } finally { clearTimeout(timeoutId); }
      }
      return null;
    }
    prefetch(url, options = {}) { return this.request('GET', url, null, { ...options, priority: 3, background: true }).catch(() => null); }
    snapshot() { return { ...this.metrics, active: this.active, queued: this.queue.length, inflight: this.inflight.size, cacheEntries: this.cache.size }; }
  }

  class VirtualList {
    constructor(host, { itemHeight = 36, overscan = 6, maxDomNodes = 160, key = (item, index) => item?.id ?? index, renderItem } = {}) {
      this.host = host; this.itemHeight = Math.max(18, itemHeight | 0); this.overscan = Math.max(1, overscan | 0);
      this.maxDomNodes = Math.max(16, maxDomNodes | 0);
      this.key = key; this.renderItem = renderItem || ((item) => String(item)); this.items = []; this.nodes = new Map();
      this.viewport = document.createElement('div'); this.viewport.className = 'admin-virtual-viewport';
      this.spacer = document.createElement('div'); this.spacer.className = 'admin-virtual-spacer'; this.viewport.appendChild(this.spacer);
      this.onScroll = () => this.render(false);
      host.replaceChildren(this.viewport); host.classList.add('admin-virtual-list'); host.addEventListener('scroll', this.onScroll, { passive: true });
      this.resizeObserver = typeof ResizeObserver === 'function' ? new ResizeObserver(() => this.render(false)) : null; this.resizeObserver?.observe(host);
      this.metrics = { renders: 0, peakNodes: 0, lastRenderMs: 0, maxRenderMs: 0, budgetClamps: 0 };
    }
    setItems(items, { preserveAnchor = true } = {}) {
      const oldIndex = Math.floor(this.host.scrollTop / this.itemHeight); const anchorItem = this.items[oldIndex];
      const anchorKey = preserveAnchor && anchorItem != null ? this.key(anchorItem, oldIndex) : null;
      this.items = Array.isArray(items) ? items : []; this.spacer.style.height = `${this.items.length * this.itemHeight}px`;
      if (anchorKey != null) { const next = this.items.findIndex((item, index) => this.key(item, index) === anchorKey); if (next >= 0) this.host.scrollTop = next * this.itemHeight; }
      this.host.scrollTop = Math.min(this.host.scrollTop, Math.max(0, this.items.length * this.itemHeight - (this.host.clientHeight || 320)));
      this.render();
    }
    scrollToIndex(index, align = 'nearest') {
      index = Math.max(0, Math.min(this.items.length - 1, index | 0)); const top = index * this.itemHeight; const bottom = top + this.itemHeight;
      if (align === 'start' || top < this.host.scrollTop) this.host.scrollTop = top;
      else if (align === 'end' || bottom > this.host.scrollTop + this.host.clientHeight) this.host.scrollTop = bottom - this.host.clientHeight;
      this.render();
    }
    render(refresh = true) {
      if (this.destroyed) return;
      const started = performance.now();
      const height = this.host.clientHeight || 320; const start = Math.max(0, Math.floor(this.host.scrollTop / this.itemHeight) - this.overscan);
      let end = Math.min(this.items.length, Math.ceil((this.host.scrollTop + height) / this.itemHeight) + this.overscan);
      if (end - start > this.maxDomNodes) { end = start + this.maxDomNodes; this.metrics.budgetClamps++; }
      const visible = new Set();
      for (let index = start; index < end; index++) {
        const item = this.items[index]; const key = String(this.key(item, index)); visible.add(key); let node = this.nodes.get(key);
        // Scrolling only changes the window. Don't recreate controls that
        // are still visible (which would also steal their keyboard focus).
        if (!refresh && node && node.dataset.index === String(index)) continue;
        if (!node) { node = document.createElement('div'); node.className = 'admin-virtual-row'; node.dataset.key = key; this.nodes.set(key, node); this.spacer.appendChild(node); }
        node.style.transform = `translateY(${index * this.itemHeight}px)`; node.style.height = `${this.itemHeight}px`; node.dataset.index = String(index);
        const rendered = this.renderItem(item, index, node); if (rendered instanceof global.Node && rendered !== node) node.replaceChildren(rendered); else if (typeof rendered === 'string') node.innerHTML = rendered;
      }
      for (const [key, node] of this.nodes) if (!visible.has(key)) { node.remove(); this.nodes.delete(key); }
      const elapsed = performance.now() - started;
      this.metrics.renders++; this.metrics.peakNodes = Math.max(this.metrics.peakNodes, this.nodes.size);
      this.metrics.lastRenderMs = Number(elapsed.toFixed(3)); this.metrics.maxRenderMs = Math.max(this.metrics.maxRenderMs, elapsed);
    }
    destroy() { this.destroyed = true; this.host.removeEventListener('scroll', this.onScroll); this.resizeObserver?.disconnect(); this.items = []; this.nodes.clear(); this.host.replaceChildren(); }
    snapshot() { return { ...this.metrics, maxRenderMs: Number(this.metrics.maxRenderMs.toFixed(3)), items: this.items.length, domNodes: this.nodes.size, maxDomNodes: this.maxDomNodes }; }
  }

  const virtualTables = new WeakMap();
  class VirtualTable {
    constructor(host, { columns = [], rowHeight = 38, overscan = 8, maxDomNodes = 160,
      key = (item, index) => item?.serial ?? item?.id ?? index, renderCells = () => [] } = {}) {
      this.host = host; this.columns = columns; this.renderCells = renderCells;
      this.root = document.createElement('div'); this.root.className = 'admin-virtual-table'; this.root.setAttribute('role', 'table');
      this.header = document.createElement('div'); this.header.className = 'admin-virtual-table-head'; this.header.setAttribute('role', 'row');
      this.hidden = new Set();
      this.root.style.setProperty('--table-columns', this._columnsCss());
      virtualTables.set(this.root, this);
      for (const column of columns) { const cell = document.createElement('div'); cell.setAttribute('role', 'columnheader'); cell.textContent = column.label ?? String(column); this.header.appendChild(cell); }
      this.body = document.createElement('div'); this.body.className = 'admin-virtual-table-body'; this.body.setAttribute('role', 'rowgroup');
      this.root.append(this.header, this.body); host.replaceChildren(this.root);
      this.list = new VirtualList(this.body, { itemHeight: rowHeight, overscan, maxDomNodes, key,
        renderItem: (item, index) => {
          const cells = this.renderCells(item, index) ?? [];
          return `<div class="admin-virtual-table-row" role="row">${cells.map((value,i) => `<div role="cell"${this.hidden.has(i) ? ' hidden' : ''}>${value ?? ''}</div>`).join('')}</div>`;
        } });
    }
    _columnsCss() { return this.columns.filter((_,i) => !this.hidden.has(i)).map(column => column.width ?? 'minmax(90px,1fr)').join(' '); }
    setHidden(hidden) {
      if (hidden.size === this.hidden.size && [...hidden].every(index => this.hidden.has(index))) return;
      this.hidden = hidden;
      this.root.style.setProperty('--table-columns', this._columnsCss());
      [...this.header.children].forEach((cell, index) => { cell.hidden = hidden.has(index); });
      this.list.render();
    }
    setItems(items, options) { this.list.setItems(items, options); }
    scrollToIndex(index, align) { this.list.scrollToIndex(index, align); }
    snapshot() { return this.list.snapshot(); }
    destroy() { this.list.destroy(); this.root.remove(); }
  }

  class EditHistory {
    constructor({ limit = 200 } = {}) { this.limit = Math.max(10, limit | 0); this.undoStack = []; this.redoStack = []; this.batch = null; }
    async execute(command) {
      if (!command || typeof command.do !== 'function' || typeof command.undo !== 'function') throw new TypeError('History command needs do and undo');
      const result = await command.do();
      if (this.batch) this.batch.commands.push(command); else this._push(command);
      this.redoStack = []; return result;
    }
    _push(command) {
      const previous = this.undoStack.at(-1);
      if (command.coalesceKey && previous?.coalesceKey === command.coalesceKey && typeof previous.merge === 'function') previous.merge(command);
      else this.undoStack.push(command);
      while (this.undoStack.length > this.limit) this.undoStack.shift();
    }
    begin(label = 'Batch edit') { if (this.batch) throw new Error('A history batch is already active'); this.batch = { label, commands: [] }; }
    commit() {
      const batch = this.batch; this.batch = null; if (!batch?.commands.length) return;
      this._push({ label: batch.label, do: async () => { for (const command of batch.commands) await command.do(); }, undo: async () => { for (const command of [...batch.commands].reverse()) await command.undo(); } });
    }
    cancel() { const batch = this.batch; this.batch = null; return batch ? Promise.all([...batch.commands].reverse().map((command) => command.undo())) : Promise.resolve(); }
    async undo() { const command = this.undoStack.pop(); if (!command) return false; await command.undo(); this.redoStack.push(command); return true; }
    async redo() { const command = this.redoStack.pop(); if (!command) return false; await command.do(); this.undoStack.push(command); return true; }
    preview() { return this.undoStack.map((command) => command.label || command.coalesceKey || 'Edit'); }
    clear() { this.undoStack = []; this.redoStack = []; this.batch = null; }
    get canUndo() { return this.undoStack.length > 0; } get canRedo() { return this.redoStack.length > 0; }
  }

  class MutationState {
    constructor() { this.pending = new Map(); this.conflicts = []; }
    async run(key, optimistic, request, rollback) {
      const id = String(key); if (this.pending.has(id)) return this.pending.get(id);
      const before = optimistic?.();
      const promise = Promise.resolve().then(request).catch((error) => {
        rollback?.(before, error);
        if (error?.conflict) this.conflicts.push({ at: Date.now(), key: id, payload: redact(error.payload) });
        throw error;
      }).finally(() => this.pending.delete(id));
      this.pending.set(id, promise); return promise;
    }
    isPending(key) { return this.pending.has(String(key)); }
    snapshot() { return { pending: [...this.pending.keys()], conflicts: this.conflicts.slice(-50) }; }
  }

  class WorkTabs {
    constructor(workspace = workspaceState, key = currentViewKey()) { this.workspace = workspace; this.key = `tabs:${key}`; this.tabs = workspace.read(this.key, { tabs: [], active: null }); }
    open(tab) { const id = String(tab.id); this.tabs.tabs = [tab, ...this.tabs.tabs.filter((row) => String(row.id) !== id)].slice(0, 12); this.tabs.active = id; this._save(); return tab; }
    close(id) { id = String(id); this.tabs.tabs = this.tabs.tabs.filter((row) => String(row.id) !== id); if (this.tabs.active === id) this.tabs.active = this.tabs.tabs[0]?.id ?? null; this._save(); }
    activate(id) { if (this.tabs.tabs.some((row) => String(row.id) === String(id))) { this.tabs.active = String(id); this._save(); return true; } return false; }
    _save() { this.workspace.remember(this.key, this.tabs); }
    snapshot() { return structuredClone(this.tabs); }
  }

  function objectDiff(before, after, path = '') {
    const output = []; const keys = new Set([...Object.keys(before || {}), ...Object.keys(after || {})]);
    for (const key of keys) {
      const nextPath = path ? `${path}.${key}` : key; const a = before?.[key]; const b = after?.[key];
      if (stableJson(a) === stableJson(b)) continue;
      if (a && b && typeof a === 'object' && typeof b === 'object' && !Array.isArray(a) && !Array.isArray(b)) output.push(...objectDiff(a, b, nextPath));
      else output.push({ path: nextPath, before: a, after: b });
    }
    return output;
  }

  class DraftStore {
    constructor(prefix = 'nodeuo.admin.draft.v2', ttlMs = 14 * 24 * 60 * 60_000) { this.prefix = prefix; this.ttlMs = Math.max(60_000, ttlMs | 0); }
    key(id) { return `${this.prefix}:${id}`; }
    save(id, value, revision = null) { const draft = { value, revision, savedAt: Date.now() }; localStorage.setItem(this.key(id), JSON.stringify(draft)); return draft; }
    load(id) { try { const draft = JSON.parse(localStorage.getItem(this.key(id)) || 'null'); if (draft && Date.now() - Number(draft.savedAt || 0) > this.ttlMs) { this.remove(id); return null; } return draft; } catch { return null; } }
    remove(id) { localStorage.removeItem(this.key(id)); }
    list() { const output = []; for (let i = 0; i < localStorage.length; i++) { const key = localStorage.key(i); if (key?.startsWith(`${this.prefix}:`)) output.push({ id: key.slice(this.prefix.length + 1), ...this.load(key.slice(this.prefix.length + 1)) }); } return output.sort((a, b) => b.savedAt - a.savedAt); }
  }

  const AdminValidators = Object.freeze({
    required: (value) => String(value ?? '').trim() ? '' : 'This field is required.',
    facet: (value) => Number.isInteger(Number(value)) && Number(value) >= 0 && Number(value) <= 5 ? '' : 'Facet must be in 0..5.',
    x: (value, form) => Number.isInteger(Number(value)) && Number(value) >= 0 && Number(value) <= (Number(form?.facet) <= 1 ? 7167 : 8191) ? '' : 'X is outside the selected facet.',
    y: (value, form) => Number.isInteger(Number(value)) && Number(value) >= 0 && Number(value) <= (Number(form?.facet) <= 1 ? 4095 : 8191) ? '' : 'Y is outside the selected facet.',
    z: (value) => Number.isInteger(Number(value)) && Number(value) >= -128 && Number(value) <= 127 ? '' : 'Z must be in -128..127.',
    hue: (value) => Number.isInteger(Number(value)) && Number(value) >= 0 && Number(value) <= 0xffff ? '' : 'Hue must be in 0..65535.',
    graphic: (value) => Number.isInteger(Number(value)) && Number(value) >= 0 && Number(value) <= 0xffff ? '' : 'Graphic must be in 0..65535.',
    body: (value) => Number.isInteger(Number(value)) && Number(value) >= 0 && Number(value) <= 0xffff ? '' : 'Body must be in 0..65535.',
    templateName: (value) => /^[a-z0-9][a-z0-9._/-]{0,127}$/i.test(String(value ?? '')) ? '' : 'Use a valid template/script name.',
  });

  class FormSession {
    constructor({ id, initial = {}, rules = {}, draftStore = new DraftStore(), autosaveMs = 700 } = {}) {
      this.id = id || currentViewKey(); this.initial = structuredClone(initial); this.value = structuredClone(initial); this.rules = rules; this.errors = {}; this.store = draftStore; this.autosaveMs = autosaveMs; this.timer = null;
    }
    set(field, value) { this.value[field] = value; this.validateField(field); clearTimeout(this.timer); this.timer = setTimeout(() => this.store.save(this.id, this.value), this.autosaveMs); return this.errors[field]; }
    validateField(field) {
      const validators = Array.isArray(this.rules[field]) ? this.rules[field] : [this.rules[field]].filter(Boolean); const errors = [];
      for (const validator of validators) { const result = validator(this.value[field], this.value); if (result) errors.push(String(result)); }
      if (errors.length) this.errors[field] = errors; else delete this.errors[field]; return errors;
    }
    validate() { for (const field of Object.keys(this.rules)) this.validateField(field); return { ok: Object.keys(this.errors).length === 0, errors: structuredClone(this.errors), firstField: Object.keys(this.errors)[0] || null }; }
    restoreDraft() { const draft = this.store.load(this.id); if (draft?.value) this.value = structuredClone(draft.value); return draft; }
    commit(next = this.value) { this.initial = structuredClone(next); this.value = structuredClone(next); this.store.remove(this.id); clearTimeout(this.timer); }
    get dirty() { return stableJson(this.initial) !== stableJson(this.value); }
    diff() { return objectDiff(this.initial, this.value); }
    get canSave() { return this.validate().ok; }
    errorSummary() { const result = this.validate(); return Object.entries(result.errors).flatMap(([field, messages]) => messages.map((message) => ({ field, message }))); }
  }

  class WorkspaceState {
    constructor(key = 'nodeuo.admin.workspace.v2') { this.key = key; this.data = this._load(); }
    _load() { try { return JSON.parse(localStorage.getItem(this.key) || '{}') || {}; } catch { return {}; } }
    _save() { localStorage.setItem(this.key, JSON.stringify(this.data)); }
    remember(view, payload) { this.data[view] = { ...(this.data[view] || {}), ...payload, at: Date.now() }; this._save(); }
    read(view, fallback = {}) { return { ...fallback, ...(this.data[view] || {}) }; }
    pin(type, id) { const key = `pins:${type}`; const pins = new Set(this.data[key] || []); pins.add(String(id)); this.data[key] = [...pins].slice(-100); this._save(); }
    unpin(type, id) { const key = `pins:${type}`; this.data[key] = (this.data[key] || []).filter((value) => value !== String(id)); this._save(); }
    recent(type, entry, limit = 20) { const key = `recent:${type}`; this.data[key] = [entry, ...(this.data[key] || []).filter((value) => stableJson(value) !== stableJson(entry))].slice(0, limit); this._save(); }
    export() { return structuredClone(this.data); }
    import(value) { if (!value || typeof value !== 'object') throw new TypeError('Workspace import must be an object'); this.data = structuredClone(value); this._save(); }
  }

  class AdminDiagnostics {
    constructor() { this.events = []; this.longTasks = []; this.startedAt = Date.now(); this.observer = null; }
    start() {
      if (typeof global.PerformanceObserver === 'function') { try { this.observer = new global.PerformanceObserver((list) => { for (const entry of list.getEntries()) this.longTasks.push({ at: Date.now(), duration: Math.round(entry.duration), name: entry.name }); this.longTasks = this.longTasks.slice(-100); }); this.observer.observe({ type: 'longtask', buffered: true }); } catch { /* unsupported */ } }
      global.addEventListener('unhandledrejection', (event) => this.record('unhandled-rejection', { message: event.reason?.message || String(event.reason) }));
      global.addEventListener('error', (event) => this.record('error', { message: event.message, file: event.filename, line: event.lineno }));
    }
    record(type, details = {}) { this.events.push({ at: Date.now(), type, details: redact(details) }); this.events = this.events.slice(-300); }
    snapshot() { return redact({ generatedAt: new Date().toISOString(), uptimeMs: Date.now() - this.startedAt, view: `${location.pathname}${location.hash}`, broker: requestBroker.snapshot(), mutations: mutationState.snapshot(), events: [...this.events], longTasks: [...this.longTasks], workspace: workspaceState.export(), drafts: draftStore.list().map(({ id, savedAt }) => ({ id, savedAt })) }); }
    download() { const blob = new Blob([JSON.stringify(this.snapshot(), null, 2)], { type: 'application/json' }); const link = document.createElement('a'); link.href = URL.createObjectURL(blob); link.download = `nodeuo-admin-diagnostics-${Date.now()}.json`; link.click(); setTimeout(() => URL.revokeObjectURL(link.href), 0); }
  }

  const requestBroker = new RequestBroker();
  const draftStore = new DraftStore();
  const workspaceState = new WorkspaceState();
  const mutationState = new MutationState();
  const diagnostics = new AdminDiagnostics();

  function addCommand(command) {
    if (!command?.id || !command?.label || typeof command.run !== 'function') return;
    state.commands = state.commands.filter((entry) => entry.id !== command.id);
    state.commands.push(command);
  }
  function collectNavigationCommands() {
    const aliases = {
      world: 'create world setup map generation', isoeditor: 'map iso terrain statics',
      studio: 'editors catalog', dressingroom: 'wardrobe clothing paperdoll outfits',
    };
    document.querySelectorAll('[data-tab]').forEach((button) => addCommand({
      id: `tab:${button.dataset.tab}`,
      label: `Open: ${button.textContent.trim()}`,
      keywords: `navigation tab ${button.dataset.tab} ${aliases[button.dataset.tab] ?? ''}`,
      visible: () => !button.hidden,
      run: () => button.click(),
    }));
    const studioTab = document.querySelector('#tabs [data-tab="studio"]');
    if (!studioTab) {
      addCommand({ id: 'open:studio', label: 'Open: Content Studio', keywords: 'editors catalog', run: () => { location.href = '/studio'; } });
      addCommand({ id: 'open:map', label: 'Open: Isometric map editor', keywords: 'map iso terrain statics', run: () => { location.href = '/editor'; } });
    }
    addCommand({ id: 'open:data', label: 'Open: Data tree editor', keywords: 'json data', visible: () => !studioTab?.hidden, run: () => { location.href = '/data-editor'; } });
    addCommand({ id: 'view:settings', label: 'View: filters, columns and density', keywords: 'layout compact table preferences', run: openViewSettings });
    addCommand({ id: 'diagnostics:download', label: 'Download: admin diagnostics', keywords: 'performance support report logs', run: () => diagnostics.download() });
  }
  function decorateNavigation() {
    const paths = {
      dashboard: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>',
      accounts: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2m20 0v-2a4 4 0 0 0-3-3.87M15 3.13a4 4 0 0 1 0 7.75"/><circle cx="9" cy="7" r="4"/>',
      characters: '<circle cx="12" cy="7" r="4"/><path d="M4 21v-2a6 6 0 0 1 6-6h4a6 6 0 0 1 6 6v2"/>',
      studio: '<path d="m12 3 9 5-9 5-9-5 9-5Zm-9 9 9 5 9-5M3 16l9 5 9-5"/>',
      assets: '<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8" cy="8" r="1.5"/><path d="m21 15-5-5L5 21"/>',
      npcstudio: '<path d="M4 21v-2a6 6 0 0 1 6-6h4a6 6 0 0 1 6 6v2M4 5l4 4m12-4-4 4"/><circle cx="12" cy="7" r="4"/>',
      dressingroom: '<path d="m8 3-6 4 2 5 3-1v10h10V11l3 1 2-5-6-4a4 4 0 0 1-8 0Z"/>',
      itemstudio: '<path d="m3 7 9-4 9 4v11l-9 4-9-4ZM3 7l9 4 9-4m-9 4v11M8 5l9 4v5"/>',
      world: '<circle cx="12" cy="12" r="9"/><ellipse cx="12" cy="12" rx="4" ry="9"/><path d="M3 12h18"/>',
      atelier: '<path d="M9 15 19 3a1.4 1.4 0 0 1 2 2L11 17m0 0q1 5-9 4c4-3 0-7 7-6Z"/>',
      gmland: '<path d="m2 19 7-14 5 10 3-6 5 10Zm4-8 3 2 3-2"/>',
      inspector: '<circle cx="10" cy="10" r="7"/><path d="m15 15 6 6M6 10h8m-4-4v8"/>',
      scriptstudio: '<path d="m8 7-5 5 5 5m8-10 5 5-5 5m-3-13-2 20"/>',
      modelstudio: '<path d="M12 2 3 7v10l9 5 9-5V7L12 2ZM3 7l9 5 9-5M12 12v10"/>',
      isoeditor: '<path d="m3 6 6-3 6 3 6-3v15l-6 3-6-3-6 3V6Zm6-3v15m6-12v15"/>',
      director: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="m10 8 6 4-6 4Z M6 4v16 M18 4v16"/>',
      'ai-graphs': '<circle cx="5" cy="5" r="2"/><circle cx="19" cy="5" r="2"/><circle cx="12" cy="19" r="2"/><path d="m6 7 5 10m7-10-5 10M7 5h10"/>',
      simulators: '<path d="M9 3h6m-5 0v6L4 19a1.3 1.3 0 0 0 1 2h14a1.3 1.3 0 0 0 1-2L14 9V3M7 15h10"/>',
      platform: '<path d="M4 4h16v6H4zM4 14h16v6H4zM8 7h.01M8 17h.01M12 7h5M12 17h5"/>',
      operations: '<path d="M3 12h4l3-8 4 16 3-8h4"/>',
      performance: '<path d="M3 19a10 10 0 1 1 18 0H3Zm9-5 5-6M6 14h1m1-5 1 1m3-4v1m5 7h1"/><circle cx="12" cy="14" r="1.5"/>',
      logs: '<path d="M5 3h14v18H5zM8 7h8M8 11h8M8 15h5"/>',
      docs: '<path d="M12 5v16m0-16C9 3 6 3 2 4v15c4-1 7-1 10 2 3-3 6-3 10-2V4c-4-1-7-1-10 1Z"/>',
    };
    document.querySelectorAll('body > nav button[data-tab]').forEach((button) => {
      const icon = paths[button.dataset.tab];
      if (!icon || button.querySelector('svg')) return;
      button.insertAdjacentHTML('afterbegin', `<svg class="admin-nav-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${icon}</svg>`);
    });
    const header = document.querySelector('body > header');
    if (header && typeof ResizeObserver === 'function') {
      const observer = new ResizeObserver(() => {
        document.documentElement.style.setProperty('--admin-header-height', `${header.getBoundingClientRect().height}px`);
      });
      observer.observe(header);
    }
    const tabs = document.getElementById('tabs');
    if (tabs && typeof ResizeObserver === 'function') {
      // Keep the selected section reachable after rotation without moving the page.
      const observer = new ResizeObserver(() => {
        const active = tabs.querySelector('[aria-current="page"]');
        if (!active || active.hidden) return;
        const { left, right } = active.getBoundingClientRect();
        const bounds = tabs.getBoundingClientRect();
        if (left < bounds.left) tabs.scrollLeft += left - bounds.left - 10;
        if (right > bounds.right) tabs.scrollLeft += right - bounds.right + 10;
      });
      observer.observe(tabs);
      // The signed-in role is known only after the first identity response.
      tabs.querySelectorAll('button[data-tab]').forEach(button => observer.observe(button));
    }
  }
  function currentViewKey() {
    const section = document.querySelector('[data-ops-panel]:not([hidden])')?.dataset.opsPanel;
    return `${location.pathname}:${location.hash || '#default'}${section ? ':' + section : ''}`;
  }
  function firstTable() {
    return [...document.querySelectorAll('main table, main .admin-virtual-table')].find(table => !table.closest('[hidden]'));
  }
  function applyViewPreferences() {
    document.documentElement.dataset.adminDensity = preference('layout.density', 'comfortable');
    const columns = preference(`columns:${currentViewKey()}`, []);
    const hidden = new Set(Array.isArray(columns) ? columns : []);
    const table = firstTable();
    if (!table) return;
    const virtual = virtualTables.get(table);
    if (virtual) virtual.setHidden(hidden);
    else for (const row of table.rows) [...row.cells].forEach((cell, index) => { cell.hidden = hidden.has(index); });
  }
  function reportClientMetrics(extra = {}) {
    state.pendingMetrics = { ...(state.pendingMetrics ?? {}), ...extra, view: `${location.pathname}${location.hash}` };
    if (metricsTimer) return;
    metricsTimer = setTimeout(() => {
      metricsTimer = null;
      if (document.hidden) return;
      const tableRows = Math.max(0, ...[...document.querySelectorAll('main table tbody')].map((body) => body.rows.length), 0);
      const body = { ...state.pendingMetrics, tableRows };
      state.pendingMetrics = {};
      fetch('/api/operations/client-metrics', { method: 'POST', credentials: 'same-origin',
        headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).catch(() => {});
    }, 750);
  }
  function wirePersistentFilters() {
    document.querySelectorAll('main input').forEach((input) => {
      const hint = `${input.id} ${input.placeholder} ${input.type}`.toLowerCase();
      if (!/(filter|search)/.test(hint) || input.dataset.adminPreferenceWired || input.closest('[hidden]')) return;
      input.dataset.adminPreferenceWired = '1';
      const key = `filter:${currentViewKey()}:${input.id || input.placeholder}`;
      const saved = preference(key, '');
      if (saved && !input.value) { input.value = saved; input.dispatchEvent(new Event('input', { bubbles: true })); }
      input.addEventListener('input', () => setPreference(key, input.value));
    });
  }
  function openViewSettings() {
    const table = firstTable();
    const headings = table ? [...table.querySelectorAll('thead th, [role=columnheader]')].map((cell, index) => ({ index, label: cell.textContent.trim() || `Column ${index + 1}` })) : [];
    const saved = preference(`columns:${currentViewKey()}`, []);
    const hidden = new Set(Array.isArray(saved) ? saved : []);
    const root = document.createElement('div'); root.className = 'modal-bg';
    root.innerHTML = `<div class="modal" role="dialog" aria-modal="true"><h3>View settings</h3><label>Density<select data-density><option value="comfortable">Comfortable</option><option value="compact">Compact</option></select></label><fieldset><legend>Visible columns in the first table</legend>${headings.map(({ index, label }) => `<label><input type="checkbox" data-column="${index}" ${hidden.has(index) ? '' : 'checked'}> ${escapeHtml(label)}</label>`).join('') || '<p>No table in this view.</p>'}</fieldset><div class="row" style="justify-content:flex-end"><button data-reset>Reset view</button><button data-close>Done</button></div></div>`;
    document.body.appendChild(root);
    const density = root.querySelector('[data-density]'); density.value = preference('layout.density', 'comfortable');
    density.onchange = () => { setPreference('layout.density', density.value); applyViewPreferences(); };
    root.querySelectorAll('[data-column]').forEach((input) => { input.onchange = () => { const values = [...root.querySelectorAll('[data-column]:not(:checked)')].map((item) => Number(item.dataset.column)); setPreference(`columns:${currentViewKey()}`, values); applyViewPreferences(); }; });
    root.querySelector('[data-reset]').onclick = () => { setPreference(`columns:${currentViewKey()}`, []); setPreference('layout.density', 'comfortable'); root.remove(); applyViewPreferences(); };
    root.querySelector('[data-close]').onclick = () => root.remove(); root.addEventListener('keydown', (event) => { if (event.key === 'Escape') root.remove(); }); density.focus();
  }
  function matchingCommands(query) {
    const q = query.trim().toLowerCase();
    const available = state.commands.filter(entry => !entry.visible || entry.visible());
    if (!q) return available.slice(0, 40);
    const terms = q.split(/\s+/).filter(Boolean);
    const score = (entry) => {
      const text = `${entry.label} ${entry.keywords || ''}`.toLowerCase(); let total = 0;
      for (const term of terms) {
        const direct = text.indexOf(term);
        if (direct >= 0) { total += direct + (text.startsWith(term) ? -20 : 0); continue; }
        let cursor = 0; let gaps = 0;
        for (const char of term) { const found = text.indexOf(char, cursor); if (found < 0) { gaps += 40; continue; } gaps += found - cursor; cursor = found + 1; }
        total += gaps + 20;
      }
      return total;
    };
    return available.map((entry) => ({ entry, score: score(entry) })).filter((row) => row.score < 160)
      .sort((a, b) => a.score - b.score || a.entry.label.localeCompare(b.entry.label)).slice(0, 40).map((row) => row.entry);
  }
  function renderPaletteResults(root) {
    const input = root.querySelector('input');
    const host = root.querySelector('.admin-palette-results');
    const matches = matchingCommands(input.value);
    state.paletteIndex = Math.max(0, Math.min(state.paletteIndex, matches.length - 1));
    host.innerHTML = matches.length ? matches.map((entry, index) => `<button type="button" class="admin-palette-item ${index === state.paletteIndex ? 'active' : ''}" data-command="${escapeHtml(entry.id)}"><span>${escapeHtml(entry.label)}</span><span class="admin-kbd">Enter</span></button>`).join('') : '<div class="admin-state">No matching command.</div>';
    host.querySelectorAll('[data-command]').forEach((button) => button.addEventListener('click', () => runCommand(button.dataset.command, root)));
    const active = host.querySelector('.active');
    if (active) {
      active.setAttribute('aria-current', 'true');
      active.scrollIntoView({ block: 'nearest' });
    }
  }
  function runCommand(id, root) {
    const command = state.commands.find((entry) => entry.id === id);
    if (!command || (command.visible && !command.visible())) return;
    root.close();
    command.run();
  }
  function openPalette() {
    if (document.querySelector('dialog.admin-palette[open]')) return;
    state.paletteIndex = 0;
    const root = document.createElement('dialog');
    root.className = 'admin-palette';
    root.setAttribute('role', 'dialog');
    root.setAttribute('aria-label', 'Command palette');
    root.innerHTML = '<div class="admin-palette-search"><input type="search" aria-label="Search commands" placeholder="Find a section or command…"><button type="button" aria-label="Close search">×</button></div><div class="admin-palette-results"></div>';
    root.querySelector('button').onclick = () => root.close();
    document.body.appendChild(root);
    root.addEventListener('close', () => root.remove(), { once: true });
    root.showModal();
    const input = root.querySelector('input');
    input.addEventListener('input', () => { state.paletteIndex = 0; renderPaletteResults(root); });
    input.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') { event.preventDefault(); root.close(); return; }
      const matches = matchingCommands(input.value);
      if (event.key === 'ArrowDown') { event.preventDefault(); state.paletteIndex = Math.min(matches.length - 1, state.paletteIndex + 1); renderPaletteResults(root); }
      if (event.key === 'ArrowUp') { event.preventDefault(); state.paletteIndex = Math.max(0, state.paletteIndex - 1); renderPaletteResults(root); }
      if (event.key === 'Enter') { event.preventDefault(); runCommand(matches[state.paletteIndex]?.id, root); }
    });
    root.addEventListener('mousedown', (event) => { if (event.target === root) root.close(); });
    renderPaletteResults(root);
    input.focus();
  }

  async function confirmDanger({ title = 'Confirm operation', message, phrase = '', actionLabel = 'Confirm' }) {
    return new Promise((resolve) => {
      const root = document.createElement('div');
      root.className = 'modal-bg';
      root.innerHTML = `<div class="modal" role="alertdialog" aria-modal="true" aria-labelledby="admin-danger-title"><h3 id="admin-danger-title">${escapeHtml(title)}</h3><p>${escapeHtml(message)}</p>${phrase ? `<label>Type <b>${escapeHtml(phrase)}</b> to continue<input data-confirm-input autocomplete="off" style="width:100%"></label>` : ''}<div class="row" style="justify-content:flex-end;margin-top:16px"><button type="button" data-cancel>Cancel</button><button type="button" class="danger" data-confirm ${phrase ? 'disabled' : ''}>${escapeHtml(actionLabel)}</button></div></div>`;
      document.body.appendChild(root);
      const close = (value) => { root.remove(); resolve(value); };
      const confirm = root.querySelector('[data-confirm]');
      const input = root.querySelector('[data-confirm-input]');
      input?.addEventListener('input', () => { confirm.disabled = input.value !== phrase; });
      root.querySelector('[data-cancel]').addEventListener('click', () => close(false));
      confirm.addEventListener('click', () => close(true));
      root.addEventListener('keydown', (event) => { if (event.key === 'Escape') close(false); });
      (input || root.querySelector('[data-cancel]')).focus();
    });
  }

  function installModalAccessibility() {
    const host = document.getElementById('modal-host');
    if (!host) return;
    let opener;
    const focusable = 'input:not(:disabled), select:not(:disabled), textarea:not(:disabled), button:not(:disabled), a[href]';
    const observer = new MutationObserver(() => {
      const modal = host.querySelector('.modal');
      if (!modal) {
        opener?.focus?.({preventScroll:true});
        opener = null;
        return;
      }
      opener ??= document.activeElement;
      modal.setAttribute('role', 'dialog');
      modal.setAttribute('aria-modal', 'true');
      const heading = modal.querySelector('h3');
      if (heading) {
        heading.id ||= `admin-modal-title-${Date.now()}`;
        modal.setAttribute('aria-labelledby', heading.id);
      }
      [...modal.querySelectorAll(focusable)].find(el=>el.getClientRects().length)?.focus();
    });
    // Updates inside an open modal must not reset focus to the first field.
    observer.observe(host, { childList: true });
    host.addEventListener('keydown', event => {
      if (event.defaultPrevented) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        if (!host.querySelector('#modal-actions button:disabled')) host.replaceChildren();
      }
      if (event.key === 'Tab') {
        const nodes = [...host.querySelectorAll(focusable)].filter(el => el.getClientRects().length);
        if (event.target === (event.shiftKey ? nodes[0] : nodes.at(-1))) {
          event.preventDefault();
          (event.shiftKey ? nodes.at(-1) : nodes[0])?.focus();
        }
      }
    });
  }

  function boot() {
    if (!state.booted) { diagnostics.start(); state.booted = true; }
    collectNavigationCommands();
    decorateNavigation();
    installModalAccessibility();
    document.addEventListener('keydown', (event) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        if (!document.querySelector('dialog[open],.modal-bg')) openPalette();
      }
    });
    clearInterval(state.sessionHeartbeat);
    state.sessionHeartbeat = setInterval(() => !document.hidden && fetch('/api/auth/me', { credentials: 'same-origin' })
      .then((response) => { if (response.status === 401) { diagnostics.record('session-expired'); location.href = '/login?expired=1'; } })
      .catch((error) => diagnostics.record('session-heartbeat', { message: error.message })), 5 * 60_000);
    document.querySelector('nav')?.setAttribute('aria-label', 'Administration sections');
    document.querySelector('main')?.setAttribute('aria-live', 'polite');
    if (!document.getElementById('admin-view-settings')) {
      const viewButton = document.createElement('button'); viewButton.id = 'admin-view-settings'; viewButton.type = 'button'; viewButton.textContent = 'View'; viewButton.title = 'Saved filters, columns and layout'; viewButton.addEventListener('click', openViewSettings);
      const actions = document.querySelector('body > header .admin-actions');
      actions?.prepend(viewButton);
      if (actions && document.getElementById('tabs')) {
        const search = document.createElement('button');
        search.id = 'admin-command-search';
        search.type = 'button';
        search.setAttribute('aria-keyshortcuts', 'Control+K Meta+K');
        search.setAttribute('aria-haspopup', 'dialog');
        search.title = 'Find a section or command (Ctrl+K)';
        search.innerHTML = 'Find <kbd>Ctrl K</kbd>';
        search.addEventListener('click', openPalette);
        actions.prepend(search);
      }
    }
    const main = document.querySelector('main');
    if (main) {
      let enhancementFrame = 0;
      new MutationObserver((records) => {
        if (enhancementFrame) return;
        // Text updates (telemetry and log tail) and a virtual list moving
        // its window require neither a full form scan nor another report.
        if (!records.some(record => !record.target.closest?.('.admin-virtual-spacer')
            && [...record.addedNodes].some(node => node.nodeType === 1))) return;
        enhancementFrame = requestAnimationFrame(() => {
          enhancementFrame = 0;
          wirePersistentFilters();
          applyViewPreferences();
          reportClientMetrics();
        });
      }).observe(main, { childList: true, subtree: true });
    }
    wirePersistentFilters(); applyViewPreferences(); reportClientMetrics(); syncPreferences();
  }

  global.AdminCore = Object.freeze({
    beginView, viewSignal, watchVisible, toast, renderState, preference, setPreference, syncPreferences,
    wirePersistentFilters, applyViewPreferences,
    addCommand, openPalette, confirmDanger, escapeHtml, reportClientMetrics, boot,
    RequestBroker, VirtualList, VirtualTable, EditHistory, MutationState, WorkTabs, DraftStore, FormSession, WorkspaceState, AdminDiagnostics, AdminValidators,
    requestBroker, mutationState, draftStore, workspaceState, diagnostics, objectDiff, stableJson, redact,
  });
})(window);
