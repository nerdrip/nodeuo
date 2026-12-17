import { describe, it, expect } from 'vitest';
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { World } from '../src/world/world.js';
import { AIScheduler } from '../src/world/ai.js';
import { registerInspectorRoutes } from '../src/admin/world-inspector-routes.js';
import { registerLabRoutes } from '../src/admin/gm-land-routes.js';
import { castSpell } from '../src/systems/spells/index.js';
import { registerSpell, unregisterSpell } from '../src/systems/spells/registry.js';
import { LabSupervisor } from '../src/lab/supervisor.js';
import { openWorldDatabase, applyWorldBatch } from '../src/world/sqlite-store.js';
import { runScriptTrial } from '../src/lab/script-run.js';

describe('World inspector', () => {
  it('limits access, follows one actor, profiles resolved casts and drops stale events on shutdown', () => {
    const world = new World(), ai = new AIScheduler(world, {}), abort = new AbortController();
    const routes = [];
    const spell = { id: 49821, name: 'Test flare', skillId: 0, mana: 0, delayMs: 0, effect: () => {} };
    registerSpell(spell);
    const orc = world.createMobile({ map: 1, x: 104, y: 112, name: 'Orc' });
    const target = world.createMobile({ map: 1, x: 114, y: 113, name: 'Tester' });
    Object.assign(orc, { hp: 100, accountName: 'secret' });
    ai.registerBehavior({ name:'guard', tick() {} }, '/secret/npcs/guard.js');
    ai.attach(orc,'guard',{ targetSerial:target.serial, tactic:'cover', internal:'secret' });
    ai._tickAll();
    ai.previewRoute = (m,t,o) => ({ reachable:true, points:[{ x:t.x, y:t.y }], budget:o.maxNodes });
    registerInspectorRoutes(routes, { world, ai, signal: abort.signal });
    const fetch = (accessLevel, query = {}) => routes[0].run({ session:{accessLevel}, query:new URLSearchParams(query) });
    try {
      expect(fetch('GM').error).toMatch(/Admin/);
      expect(castSpell({ caster:orc, world, spellId:spell.id, accessLevel:'Admin', instant:true }).ok).toBe(true);
      world.events.emit('mobile:killed', { victim:target });
      world.events.emit('vendor:trade', { vendor:target, gold:12, type:'buy' });
      const response = fetch('Admin',{serial:orc.serial,follow:1});
      expect(response.npcs).toBe(2);
      expect(response.cells.reduce((n,c) => n + c.spent,0)).toBe(12);
      expect(response.cells.reduce((n,c) => n + c.deaths,0)).toBe(1);
      expect(response.profile.spells[0]).toMatchObject({ spellId:spell.id, calls:1, errors:0 });
      expect(response.costs[0].totalMs).toBeGreaterThanOrEqual(0);
      expect(response.active).toMatchObject({ tactic:'cover', target:{serial:target.serial}, route:{budget:512} });
      expect(JSON.stringify(response)).not.toContain('secret');
      for (let i=0;i<4200;i++) world.events.emit('combat:damage',{ victim:target });
      const full = fetch('Admin',{serial:orc.serial,follow:1,radius:2048});
      expect(full.clipped).toBe(true);
      expect(full.radius).toBe(96);
      expect(full.cells.reduce((n,c) => n+c.hits,0)).toBe(4096);
    } finally { unregisterSpell(spell.id); abort.abort(); }
    expect(world.events.listenerCount('spell:profiled')).toBe(0);
  });

  it('compares immutable registered GM Land saves without serializing accounts or creating sidecars', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'nodeuo-inspect-'));
    const options = { scriptsDir:path.join(root,'scripts'), saveDir:path.join(root,'primary') };
    const lab = new LabSupervisor(options);
    const before = randomUUID(), after = randomUUID();
    try {
      for (const [i,id] of [before,after].entries()) {
        const db = openWorldDatabase(path.join(lab.root,id,'save'));
        applyWorldBatch(db, { rows:[
          { kind:'mobile', data:{ serial:1, x:5+i, kind:'orc', hp:1-i, accountName:'secret', isPlayer:true }},
          { kind:'mobile', data:{ serial:2, x:6, kind:'dragon', hp:80-i }},
          { kind:'item', data:{ serial:0x40000000+i, itemId:0xeed, amount:100+i }},
        ] });
        db.close();
      }
      await lab.update({ world:randomUUID(), checkpoints:[before,after].map((id) => ({id,layout:'town'})) });
      const routes=[];
      registerLabRoutes(routes,{gmLand:lab},options);
      const run = routes.find((r) => r.path.endsWith('/compare')).run;
      expect((await run({session:{accessLevel:'GM'},body:{before,after}})).error).toMatch(/Admin/);
      await expect(lab.compare('../primary',after)).rejects.toThrow();
      await expect(lab.compare(before,before)).rejects.toThrow();
      const d = await run({session:{accessLevel:'Admin'},body:{before,after}});
      expect(d.error).toBeUndefined();
      expect(d.counts.mobiles).toMatchObject({ moved:1,updated:1 });
      expect(d.counts.items).toMatchObject({ added:1,removed:1 });
      expect(d.templates).toEqual([['dragon',1]]);
      expect(d.after).toMatchObject({ gold:101,dead:1 });
      expect(d.before.ledger).toMatchObject({ phase:'idle', carrying:false, notices:0 });
      expect(JSON.stringify(d)).not.toContain('secret');
      const dir = path.join(lab.root,after,'save');
      expect(await readdir(dir)).toEqual(['world.sqlite']);
      await writeFile(path.join(dir,'world.sqlite-wal'),'incomplete');
      await expect(lab.compare(before,after)).rejects.toThrow(/complete/);
    } finally {
      await lab.dispose();
      if (path.basename(root).startsWith('nodeuo-inspect-')) await rm(root,{recursive:true,force:true});
    }
  });

  it('detects changes confined to the Minoc ledger without leaking the carrier or notice text', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'nodeuo-ledger-'));
    const lab = new LabSupervisor({ scriptsDir:path.join(root,'scripts'), saveDir:path.join(root,'primary') });
    const ids = [randomUUID(),randomUUID()], at = Date.now();
    try {
      for (const [i,id] of ids.entries()) {
        const db = openWorldDatabase(path.join(lab.root,id,'save'));
        const livingWorld = {
          version:1,
          minocRaid: i ? {phase:'freight',carrier:19876543,guards:[]} : {phase:'defence',carrier:0,guards:[44,45]},
          ironCrisis:{until:at+(i ? -60_000 : 60_000), remaining:14},
          advertisements:[{at:at-86_400_001, text:'secret'}, ...(i ? [{at, owner:19876543, text:'secret'}] : [])],
          shipments:[{from:'secret'}], news:i ? [{text:'secret'}] : [], morningEditions:i ? [{text:'secret'}] : [],
        };
        try { applyWorldBatch(db, { rows:[], meta:{ worldMeta:{ livingWorld, private:'secret' } } }); }
        finally { db.close(); }
      }
      await lab.update({ world:randomUUID(), checkpoints:ids.map((id) => ({id,layout:'town'})) });
      const diff = await lab.compare(...ids);
      expect(diff.changes).toEqual([]);
      expect(diff.before.ledger).toEqual({phase:'defence',raiders:2,carrying:false,ingotsNeeded:14,
        shipments:1,news:0,notices:0,queuedEditions:0});
      expect(diff.after.ledger).toEqual({phase:'freight',raiders:0,carrying:true,ingotsNeeded:0,
        shipments:1,news:1,notices:1,queuedEditions:1});
      expect(JSON.stringify(diff)).not.toMatch(/secret|19876543/);
    } finally {
      await lab.dispose();
      if (path.basename(root).startsWith('nodeuo-ledger-')) await rm(root,{recursive:true,force:true});
    }
  });

  it('branches a deterministic encounter only at the selected time', async () => {
    const scene = {seed:314,walls:[],groups:[{side:0,kind:'dragon',count:1},{side:1,kind:'evil-mage',count:4}]};
    const pulse={turn:4,side:1,effect:'drain',percent:100};
    const a=await runScriptTrial(scene);
    const b=await runScriptTrial({...scene,pulse});
    expect(a.frames.slice(0,4)).toEqual(b.frames.slice(0,4));
    expect(b.events.some((e) => e.time === 2000 && e.type === 'drain' && e.n < 0)).toBe(true);
    expect(b.digest).not.toEqual(a.digest);
    expect(() => runScriptTrial({...scene,pulse:{...pulse,effect:'eval'}})).toThrow();
  }, 15_000);
});
