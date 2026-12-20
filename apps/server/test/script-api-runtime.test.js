import { afterEach, describe, expect, it, vi } from 'vitest';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ScriptRuntime, buildScriptDependencyGraph } from '../src/scripts.js';
import { createScriptGameApi } from '../src/script-game-api.js';
import { createScriptItemsFacade, createScriptQuestsFacade } from '../src/script-facades.js';
import { createWorldOpsApi } from '../src/world/ops-api.js';
import { createWorldQueryApi } from '../src/world/query-api.js';
import { World } from '../src/world/world.js';
import { scriptingReference } from '../src/admin/scripting-reference.js';

const cleanup = [];
function fixture(extra = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nodeuo-script-api-'));
  const api = { log: vi.fn(), events: new EventEmitter(), ...extra };
  const runtime = new ScriptRuntime(dir, api);
  cleanup.push(async () => {
    await runtime.dispose();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const put = (rel, source) => {
    const file = path.join(dir, rel);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, source);
    return file;
  };
  return { dir, api, runtime, put };
}

afterEach(async () => {
  for (const dispose of cleanup.splice(0)) await dispose();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('ScriptRuntime dependency generations', () => {
  it('reloads re-exports, keeps sibling singleton identity and never reverts a changed helper', async () => {
    const { api, runtime, put } = fixture();
    put('helper.js', 'export const value = 1;');
    put('bridge.js', "export { value } from './helper.js';");
    put('sibling.js', 'export const state = {};');
    put('owner.js', "import { state } from './sibling.js'; export default api => { api.state = state; };");
    put('reader.js', "import { state } from './sibling.js'; import { value } from './bridge.js';"
      + 'export default api => { api.value = value; api.seen = state; };');
    await runtime.load();
    expect(api.state).toBe(api.seen);
    put('helper.js', 'export const value = 2;');
    expect(await runtime.control('helper.js', 'dry-run')).toMatchObject({
      ok: true, helper: true, affected: ['reader.js'], exports: ['value'],
    });
    expect(api.value).toBe(1);
    expect(await runtime.control('helper.js', 'reload')).toMatchObject({ ok: true, affected: ['reader.js'] });
    expect(api.value).toBe(2);
    expect(api.state).toBe(api.seen);
    expect(await runtime.reloadOne('reader.js')).toMatchObject({ ok: true });
    expect(api.value).toBe(2);
    put('helper.js', 'export const value = 3;');
    await runtime.load();
    expect(api.value).toBe(3);
    put('helper.js', 'export const renamed = 4;');
    expect(await runtime.dryRunOne('helper.js')).toMatchObject({ ok: false });
    expect(await runtime.reloadAffected('helper.js')).toMatchObject({ ok: false, phase: 'import' });
    expect((await runtime.reloadOne('reader.js')).ok).toBe(true);
    expect(api.value).toBe(3);
  });

  it('refreshes real spell catalog imports and rejects broken effects before registry swap', async () => {
    const registry = new Map();
    const spells = {
      registerSpell: (def) => registry.set(def.id, def),
      unregisterSpell: (id, def) => registry.get(id) === def && registry.delete(id),
    };
    const { dir, runtime, put } = fixture({ systems: { spells } });
    put('_content-layers.js', `export { readContentJSON } from '${new URL('../../scripts/src/_content-layers.js', import.meta.url)}';`);
    const index = put('spells/index.js', fs.readFileSync(new URL('../../scripts/src/spells/index.js', import.meta.url)));
    put('spells/_helpers.js', 'export const SPELL_MANTRAS = {};');
    const config = 'data/config/spells.json';
    const catalog = put(config, JSON.stringify({ 1: { id: 1, name: 'Light', script: 'sample/light.js' } }));
    const effect = 'spells/sample/light.js';
    const file = put(effect, "export default { name:'light', cast(api, ctx) { ctx.sender.level = 1; } };");
    const graph = buildScriptDependencyGraph(dir);
    expect(graph.dependents.get(file)).toEqual(new Set([index]));
    expect(graph.dependents.get(catalog)).toEqual(new Set([index]));
    await runtime.load();
    const caster = {};
    registry.get(1).effect({ caster });
    expect(caster.level).toBe(1);
    put(effect, "export default { name:'light', cast(api, ctx) { ctx.sender.level = 2; } };");
    expect(await runtime.reloadAffected(effect)).toMatchObject({ ok: true, affected: ['spells/index.js'] });
    registry.get(1).effect({ caster });
    expect(caster.level).toBe(2);
    const working = registry.get(1);
    put(effect, 'export default {};');
    expect(await runtime.reloadAffected(effect)).toMatchObject({ ok: false, phase: 'import' });
    expect(registry.get(1)).toBe(working);
    put(config, '{');
    expect(await runtime.reloadAffected(config)).toMatchObject({ ok: false });
    expect(registry.get(1)).toBe(working);
    put(config, '{}');
    expect(await runtime.reloadAffected(config)).toMatchObject({ ok: true, affected: ['spells/index.js'] });
    expect(registry.size).toBe(0);
    expect(fs.readFileSync(catalog, 'utf8')).toBe('{}');
    expect(fs.readdirSync(dir, { recursive: true }).some((p) => p.includes('.nodeuo-hot-'))).toBe(false);
  });

  it('serializes competing activations and releases partially restored listeners after a rollback error', async () => {
    const { api, runtime, put } = fixture();
    put('shared.js', 'export const ready = true;');
    put('first.js', "import { ready } from './shared.js'; export default api => {"
      + "api.lifecycle.event('first', () => {}); if (!ready || api.reject) throw Error('rejected'); };");
    put('second.js', "import { ready } from './shared.js'; export default api => {"
      + "api.lifecycle.event('second', () => {}); };");
    await runtime.load();
    const results = await Promise.all([runtime.reloadOne('first.js'), runtime.reloadAffected('shared.js')]);
    expect(results.every((result) => result.ok)).toBe(true);
    expect(api.events.listenerCount('first')).toBe(1);
    expect(api.events.listenerCount('second')).toBe(1);
    api.reject = true;
    put('shared.js', 'export const ready = false;');
    expect(await runtime.reloadAffected('shared.js')).toMatchObject({ ok: false, phase: 'activate', rolledBack: false });
    expect(api.events.listenerCount('first')).toBe(0);
    expect(api.events.listenerCount('second')).toBe(1);
    expect(runtime.diagnostics().owners.map((o) => o.file)).toEqual(['second.js']);
  });

  it('coalesces a multi-file save and keeps real edits during the watch quiet window', async () => {
    vi.useFakeTimers();
    let changed;
    vi.spyOn(fs, 'watch').mockImplementation((_dir, _opts, fn) => { changed = fn; return { close() {} }; });
    const { api, runtime, put } = fixture();
    put('a.js', 'export default api => { api.a = 1; };');
    put('b.js', 'export default api => { api.b = 1; };');
    await runtime.load();
    runtime.watch();
    put('a.js', 'export default api => { api.a = 2; };');
    changed('change', 'a.js');
    put('b.js', 'export default api => { api.b = 2; };');
    changed('change', 'b.js');
    await vi.advanceTimersByTimeAsync(runtime._watchDebounceMs);
    await runtime._loadChain;
    expect([api.a, api.b]).toEqual([2, 2]);
    put('a.js', 'export default api => { api.a = 33; };');
    changed('change', 'a.js');
    await vi.advanceTimersByTimeAsync(runtime._watchDebounceMs);
    await runtime._loadChain;
    expect(api.a).toBe(33);
    put('a.js', 'export default api => { api.a++; };');
    changed('change', 'a.js');
    expect(await runtime.reloadOne('a.js')).toMatchObject({ ok: true });
    changed('change', 'a.js');
    await vi.advanceTimersByTimeAsync(runtime._watchDebounceMs);
    await runtime._loadChain;
    expect(api.a).toBe(34);
  });

  it('releases completed and cancelled timers and event subscriptions immediately', async () => {
    vi.useFakeTimers();
    const { api, runtime, put } = fixture();
    put('timers.js', 'export default api => { api.scope = api.lifecycle; };');
    await runtime.load();
    const { scope } = api;
    const fn = vi.fn();
    const release = scope.event('example', fn);
    scope.immediate(fn);
    scope.timeout(fn, 10);
    const timer = scope.interval(fn, 50);
    expect(scope.stats().total).toBe(4);
    await vi.advanceTimersByTimeAsync(11);
    expect(scope.stats().total).toBe(2);
    expect(scope.cancelTimer(timer)).toBe(true);
    expect(scope.cancelTimer(timer)).toBe(false);
    api.events.emit('example');
    release();
    release();
    expect(scope.stats().total).toBe(0);
    await vi.advanceTimersByTimeAsync(100);
    expect(fn).toHaveBeenCalledTimes(3);
    expect(api.events.listenerCount('example')).toBe(0);
  });
});

describe('game refs, facade parity and scripting reference', () => {
  it('updates properties using a serial or reference and isolates stale observers', () => {
    const observer = { ctx: { propertyProvider: () => ({ entries: ['updated'] }) } };
    const world = { propertyObservers: vi.fn(() => [
      { ctx: { propertyProvider: () => { throw Error('stale'); } } }, observer,
    ]) };
    const properties = { computeHash: () => 99, nudge: vi.fn() };
    const items = createScriptItemsFacade({}, world, properties);
    expect(items.invalidateProps({ serial: 42 })).toBe(1);
    expect(items.invalidateProps(42)).toBe(1);
    expect(items.invalidateProps(null)).toBe(0);
    expect(properties.nudge).toHaveBeenCalledTimes(2);
    expect(properties.nudge).toHaveBeenCalledWith(observer, 42, 99);
    const catalog = new Map();
    const quests = createScriptQuestsFacade({
      registerQuest: (quest) => catalog.set(quest.id, quest),
      getQuest: (id) => catalog.get(id),
    });
    expect(quests.has('delivery')).toBe(false);
    quests.register({ id: 'delivery' });
    expect(quests.has('delivery')).toBe(true);
  });

  it.each([true, false])('counts accepted sends only (indexed query: %s)', (indexed) => {
    const mobiles = new Map([{}, { send: () => false }, { send() {} }, { send() { throw Error('closed'); } }]
      .map((client, i) => [i + 1, { serial: i + 1, client }]));
    const world = { mobiles };
    const game = createScriptGameApi({ world, query: indexed ? createWorldQueryApi(world) : null });
    expect(game.sendToOnline(new Uint8Array([1]))).toBe(1);
    expect(game.mobileRef(1).send(new Uint8Array([1]))).toBe(false);
    expect(game.mobileRef(2).send(new Uint8Array([1]))).toBe(false);
    expect(game.mobileRef(3).send(new Uint8Array([1]))).toBe(true);
  });

  it.each([true, false])('keeps object, serial and live refs in sync with indexes (query and ops: %s)', (indexed) => {
    const world = new World();
    const game = createScriptGameApi({
      world,
      ...(indexed ? { ops: createWorldOpsApi(world), query: createWorldQueryApi(world) } : {}),
    });
    const mob = world.createMobile({ body: 0x190, x: 1, y: 1, z: 0, map: 1 });
    const actor = game.mobileRef(mob);
    expect(game.mobile.move(mob.serial, { x: 4 })?.mob).toBe(mob);
    expect(game.mobile.teleport(actor, { x: 5 })?.mob).toBe(mob);
    expect(actor.x).toBe(5);
    expect(actor.distanceTo(0x1234)).toBe(Infinity);
    expect(actor.distanceTo({ map: 1, x: 7, y: 3 })).toBe(2);
    const pack = game.item.create({ itemId: 0x0E75, layer: 21, parent: actor });
    const bag = game.item.create({ itemId: 0x0E79 });
    const bagRef = game.itemRef(bag);
    expect(bagRef.move({ parent: game.itemRef(pack) }).parentChanged).toBe(true);
    expect(game.inventory.isInPack(bag.serial, actor)).toBe(true);
    expect(game.inventory.findChild(pack, null)).toBeNull();
    expect(game.inventory.findDescendant(pack, null)).toBeNull();
    expect(game.item.move(pack, { parent: bagRef })).toBeNull();
    expect(game.item.setParent(pack, bag)).toBeNull();
    expect(game.item.setParent(pack, pack)).toBeNull();
    expect(pack.parent).toBe(mob.serial);
    expect([...game.inventory.childrenOf(pack)]).toEqual([bag]);
    expect(bagRef.destroy()).toBe(true);
    expect(bagRef.destroy()).toBe(false);
    expect(game.item.setParent(pack, bagRef)).toBeNull();
    expect(actor.distanceTo(bag)).toBe(Infinity);
    expect(actor.destroy()).toBe(true);
    expect(actor.destroy()).toBe(false);
    expect(game.mobile.move(actor, { x: 9 })).toBeNull();
  });

  it('does not silently bypass a declined operation or notify observers of a failed teleport', () => {
    const world = new World();
    const protocol = { removeEntity: vi.fn() };
    const game = createScriptGameApi({ world, protocol, ops: { moveMobile: () => null, moveItem: () => null } });
    const mob = world.createMobile({ body: 0x190, x: 1, y: 1, z: 0, map: 1 });
    const item = game.item.create({ itemId: 0x0E79, x: 1, y: 1 });
    expect(game.mobile.teleport(mob, { x: 9 })).toBeNull();
    expect(game.item.move(item, { x: 9 })).toBeNull();
    expect([mob.x, item.x]).toEqual([1, 1]);
    expect(protocol.removeEntity).not.toHaveBeenCalled();
  });

  it('indexes every game method, inherited reference property, lifecycle method and scoped command', async () => {
    const { runtime, put } = fixture();
    put('sample.js', 'export default () => {};');
    await runtime.load();
    const data = scriptingReference();
    const index = new Map(data.entries.map((row) => [row.path, row]));
    expect(index.size).toBe(data.entries.length);
    expect(data.groups.reduce((n, group) => n + group.count, 0)).toBe(index.size);
    expect(data.entries.every((e) => e.signature.startsWith(e.path) && e.description && e.line > 0
      && typeof e.example === 'string' && !e.source.includes('\\') && !e.source.includes('..'))).toBe(true);
    const game = createScriptGameApi({ world: new World() });
    const check = (prefix, obj) => {
      for (const [name, value] of Object.entries(obj)) {
        const path = prefix + '.' + name;
        expect(index.has(path), path).toBe(true);
        if (typeof value === 'object' && value) check(path, value);
      }
    };
    check('api.game', game);
    check('api.lifecycle', runtime.loaded[0].lifecycle);
    for (const [name, Ref] of Object.entries(game.refs)) {
      for (let proto = Ref.prototype; proto !== Object.prototype; proto = Object.getPrototypeOf(proto)) {
        for (const prop of Object.getOwnPropertyNames(proto)) {
          if (prop !== 'constructor') expect(index.has('api.game.refs.' + name + '.' + prop), prop).toBe(true);
        }
      }
    }
    for (const method of [
      'api.commands.register', 'api.catalog.items.registerItem', 'api.quests.register', 'api.quests.has',
      'api.items.invalidateProps', 'api.gumps.send', 'api.targeting.beneficial', 'api.systems.spells.castSpell',
      'api.systems.resolveServerGumpOverride', 'api.systems.serverGumps.openConfiguredGump',
      'api.protocol.mobileStatus', 'api.nodeUO.send', 'api.ctx.scriptRuntime.reloadAffected',
      'api.combat.animateSemantic', 'api.scriptAudit.report', 'api.log',
    ]) expect(index.get(method)?.kind, method).toBe('function');
    expect(index.get('api.ctx.systems')?.aliasOf).toBe('api.systems');
    expect(index.get('api.lifecycle.event').example).toContain('scripts:reloaded');
    expect(index.get('api.game.clientsNear').kind).toBe('iterator');
  });
});
