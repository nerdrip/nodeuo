import { readFileSync } from 'node:fs';
import { Window } from 'happy-dom';
import { afterEach, expect, it, vi } from 'vitest';

let window;
afterEach(async () => { await window?.happyDOM.close(); });

function openAdmin() {
  window = new Window({ url: 'http://admin.local', settings: {
    enableJavaScriptEvaluation: true, suppressInsecureJavaScriptEnvironmentWarning: true,
  } });
  window.fetch = async () => ({ ok: false, status: 503 });
  window.document.body.innerHTML = '<main id="list"></main>';
  const source = readFileSync(new URL('../src/admin/admin-core.js', import.meta.url), 'utf8');
  window.eval(source);
  return window.AdminCore;
}

it('keeps filtered virtual lists visible and releases their scroll handlers on destruction', () => {
  openAdmin();
  const host = window.document.getElementById('list');
  const list = new window.AdminCore.VirtualList(host, {
    itemHeight: 30, renderItem: (item) => `<span>${item.name}</span>`,
  });
  list.setItems(Array.from({ length: 1000 }, (_, id) => ({ id, name: `Record ${id}` })));
  list.scrollToIndex(900, 'start');
  list.setItems([{ id: 'filtered', name: 'Filtered record' }]);
  expect(host.scrollTop).toBe(0);
  expect(host.textContent).toBe('Filtered record');
  list.destroy();
  const renders = list.snapshot().renders;
  host.dispatchEvent(new window.Event('scroll'));
  expect(list.snapshot().renders).toBe(renders);
  expect(list.snapshot().items).toBe(0);
  expect(list.snapshot().domNodes).toBe(0);
});

it('isolates tab cancellation from a replacement view requesting the same URL', async () => {
  const { beginView, requestBroker: broker } = openAdmin();
  window.fetch = vi.fn()
    .mockImplementationOnce((_url, { signal }) => new Promise((_resolve, reject) => {
      signal.addEventListener('abort', () => reject(new window.DOMException('Aborted', 'AbortError')));
    }))
    .mockResolvedValueOnce(window.Response.json({ fresh: true }));
  const firstSignal = beginView();
  const first = broker.request('GET', '/items', null, { signal: firstSignal });
  const signal = beginView();
  const next = broker.request('GET', '/items', null, { signal });
  const duplicate = broker.request('GET', '/items', null, { signal });
  await expect(first).rejects.toMatchObject({ name: 'AbortError' });
  await expect(next).resolves.toEqual({ fresh: true });
  await expect(duplicate).resolves.toEqual({ fresh: true });
  await expect(broker.request('GET', '/items', null, { signal: firstSignal }))
    .rejects.toMatchObject({ name: 'AbortError' });
  expect(window.fetch).toHaveBeenCalledTimes(2);
  expect(broker.snapshot()).toMatchObject({ completed: 1, deduped: 1, aborted: 2, inflight: 0 });
});

it('reports permanent request errors once and retries only transient reads', async () => {
  const { requestBroker: broker } = openAdmin();
  window.fetch = vi.fn()
    .mockResolvedValueOnce(window.Response.json({ error: 'denied' }, { status: 403 }))
    .mockResolvedValueOnce(window.Response.json({ error: 'busy' }, { status: 503 }))
    .mockResolvedValueOnce(window.Response.json({ error: 'busy' }, { status: 503 }))
    .mockResolvedValueOnce(window.Response.json({ ok: true }));
  await expect(broker.request('GET', '/private')).rejects.toMatchObject({ status: 403 });
  await expect(broker.request('POST', '/save')).rejects.toMatchObject({ status: 503 });
  await expect(broker.request('GET', '/stats')).resolves.toEqual({ ok: true });
  expect(window.fetch).toHaveBeenCalledTimes(4);
  expect(broker.snapshot()).toMatchObject({ failed: 2, retried: 1, completed: 1 });
});

it('reports a timeout to the active view and never caches truncated JSON', async () => {
  const { requestBroker: broker } = openAdmin();
  window.fetch = vi.fn()
    .mockImplementationOnce((_url, { signal }) => new Promise((_resolve, reject) => {
      signal.addEventListener('abort', () => reject(new window.DOMException('Aborted', 'AbortError')));
    }))
    .mockResolvedValueOnce(new window.Response('{', { headers: { 'content-type': 'application/json' } }));
  await expect(broker.request('GET', '/stats', null, { timeoutMs: 5 })).rejects.toMatchObject({ name: 'TimeoutError' });
  await expect(broker.request('GET', '/stats', null, { retries: 0 })).rejects.toThrow();
  expect(broker.snapshot()).toMatchObject({ failed: 2, aborted: 0, cacheEntries: 0 });
});

it('does not rejoin a pending read or cache its stale result after a write', async () => {
  const { requestBroker: broker } = openAdmin();
  const pending = Promise.withResolvers();
  window.fetch = vi.fn()
    .mockReturnValueOnce(pending.promise)
    .mockResolvedValueOnce(window.Response.json({ ok: true }))
    .mockResolvedValueOnce(window.Response.json({ revision: 2 }));
  const old = broker.request('GET', '/items');
  await broker.request('PUT', '/items', { revision: 2 }, { invalidate: '/items' });
  const next = broker.request('GET', '/items');
  expect(window.fetch).toHaveBeenCalledTimes(3);
  await expect(next).resolves.toEqual({ revision: 2 });
  pending.resolve(window.Response.json({ revision: 1 }));
  await expect(old).resolves.toEqual({ revision: 1 });
  await expect(broker.request('GET', '/items')).resolves.toEqual({ revision: 2 });
  expect(broker.snapshot()).toMatchObject({ cacheHits: 1, inflight: 0 });
});

it('releases the queue for a discarded view and skips caching live samples', async () => {
  const { RequestBroker } = openAdmin();
  const broker = new RequestBroker({ maxConcurrent: 1 });
  const pending = Promise.withResolvers();
  window.fetch = vi.fn().mockReturnValueOnce(pending.promise);
  const sample = broker.request('GET', '/stats', null, { cacheTtlMs: 0 });
  const controller = new window.AbortController();
  const queued = broker.request('GET', '/stale', null, { signal: controller.signal });
  expect(broker.snapshot().queued).toBe(1);
  controller.abort();
  expect(broker.snapshot().queued).toBe(0);
  pending.resolve(window.Response.json({ players: 2 }));
  await expect(queued).rejects.toMatchObject({ name: 'AbortError' });
  await expect(sample).resolves.toEqual({ players: 2 });
  expect(window.fetch).toHaveBeenCalledOnce();
  expect(broker.snapshot()).toMatchObject({ cacheEntries: 0, aborted: 1, inflight: 0 });
});

it('keeps focus and reuses visible row controls on scroll, while applying edited records', () => {
  const { VirtualList } = openAdmin();
  const host = window.document.getElementById('list');
  const renderItem = vi.fn(item => '<button>' + item.name + '</button>');
  const list = new VirtualList(host, { itemHeight: 40, renderItem });
  const items = Array.from({ length: 1_000 }, (_, id) => ({ id, name: String(id) }));
  list.setItems(items);
  const button = host.querySelector('button');
  button.focus();
  renderItem.mockClear();
  host.scrollTop = 40;
  host.dispatchEvent(new window.Event('scroll'));
  expect(renderItem).toHaveBeenCalledOnce();
  expect(window.document.activeElement).toBe(button);
  list.setItems([{ id: 0, name: 'new' }]);
  expect(host.querySelector('button').textContent).toBe('new');
  list.destroy();
});

it('suspends polling while hidden, serializes refreshes and stops on a view change', async () => {
  const { beginView, watchVisible } = openAdmin();
  const document = window.document;
  const pending = Promise.withResolvers();
  const task = vi.fn().mockReturnValueOnce(pending.promise);
  const visibility = hidden => {
    Object.defineProperty(document, 'hidden', { configurable: true, value: hidden });
    document.dispatchEvent(new window.Event('visibilitychange'));
  };
  beginView();
  visibility(true);
  watchVisible(task, 60_000);
  expect(task).not.toHaveBeenCalled();
  visibility(false);
  visibility(true);
  visibility(false);
  expect(task).toHaveBeenCalledOnce();
  pending.resolve();
  await pending.promise;
  await new Promise(resolve => setTimeout(resolve, 0));
  visibility(true);
  visibility(false);
  expect(task).toHaveBeenCalledTimes(2);
  beginView();
  visibility(true);
  visibility(false);
  expect(task).toHaveBeenCalledTimes(2);
});
