import { calendarRequest } from '../systems/realm-calendar.js';
import { lanternWatch, northernLights } from '../admin/director-course.js';
import { hauntedPlan } from '../systems/haunted-tide.js';
import { directEvent } from '../systems/event-direction.js';
import path from 'node:path';
import fs from 'node:fs';
import { once } from 'node:events';
import { randomBytes, createHash } from 'node:crypto';
import { hashPassword } from '../net/accounts.js';
import { createStaffAccess } from './staff-access.js';
import { openWorkbench } from './workbench.js';
import { entry as yardEntry } from '../systems/living-yards.js';
import { climates } from './climates.js';
import { isLabStaffLogin } from '../net/lab-identities.js';
import { center, zones, zoneFor, prepareTown, supply } from './green-acres.js';
import { greet, nearestStation, stationForUse } from './field-guide.js';
import { boardHarbor, leaveHarbor } from './harbor.js';
import { isTownPaving } from './moonwell-town.js';
import { createMinoc } from './minoc.js';
import { createHunt } from './hunt.js';
import { createRehearsal } from './rehearsal.js';
import { createVault } from './vault.js';
import { installLantern } from './unlit-lantern.js';
import { bridgeStart, installBritain } from './britain-lantern.js';
import { legendsSeat, playLegends, stopLegends } from './legends.js';
import { enterIsland, stopIsland } from './bestiary-island.js';
import { runScriptTrial } from './script-run.js';
import { inspectNpc } from './npc-trace.js';
import { getTemplate, templateNames, spawn } from '../world/templates.js';

function wearable(name) {
  const t = getTemplate(name);
  return (
    t && Number.isInteger(t.equipLayer) && t.equipLayer >= 1 && t.equipLayer <= 24 && t.equipLayer !== 21
  );
}

export const isLaboratory = process.env.UO_LAB_CHILD === '1' && typeof process.send === 'function';

export function labScripts(normal) {
  if (!isLaboratory) return normal;
  const root = path.resolve(normal, '../.gm-land');
  const scripts = path.resolve(process.env.UO_LAB_SCRIPTS);
  const saves = path.resolve(process.env.UO_SAVE_DIR);
  const relative = (p) => path.relative(root, p).split(path.sep);
  const [id, version, leaf] = relative(scripts),
    [owner, session, last] = relative(saves);
  if (
    !/^[a-f0-9]{16}$/.test(id) ||
    owner !== id ||
    version === session ||
    ![version, session].every((v) => /^[a-f0-9-]{36}$/.test(v)) ||
    leaf !== 'src' ||
    last !== 'save' ||
    relative(scripts).length !== 3 ||
    relative(saves).length !== 3
  )
    throw Error('Invalid laboratory paths.');
  return scripts;
}

function teleport(ctx, mob, p) {
  if (!p) throw Error('Unknown district.');
  if (
    !ctx.game.mobile.teleport(
      mob,
      { x: p.x, y: p.y, z: p.z, map: p.map },
      { state: mob.client, refresh: true },
    )
  )
    throw Error('Cannot reach district.');
}
function go(ctx, mob, id) {
  if (id === 'doorway') {
    const serials=ctx.laboratory.townBuildings ?? [];
    const anchor=serials.map(s=>ctx.world.items.get(s)).find(it=>it && !it.parent && it.map===1);
    if(!anchor) throw Error('A furnished town is required.');
    teleport(ctx,mob,{...anchor,z:(anchor.z??0)+7});
    leaveHarbor(ctx,mob);
    return;
  }
  if (id === 'vault') {
    ctx.laboratory.vault.enter(mob);
    leaveHarbor(ctx, mob);
    return;
  }
  const district = climates.find(c => c.id === id);
  if (district) {
    if(ctx.laboratory.layout==='field')throw Error('Climate gardens require the town layout.');
    teleport(ctx, mob, { ...center,x:center.x+district.x,y:center.y+district.y });
    leaveHarbor(ctx, mob);
    mob.client.sendSystemMessage('GM Land / '+district.name+' · [gmland climates');
    return;
  }
  const pos = zoneFor(id);
  if (!pos) throw Error('Unknown district.');
  if (id === 'harbor') {
    boardHarbor(ctx, mob, pos, teleport);
  } else {
    teleport(ctx, mob, id === 'run' ? { ...pos, x: pos.x - 30 } : pos);
    leaveHarbor(ctx, mob);
    if (id === 'run') ctx.laboratory.course.start(mob);
  }
  mob.client.sendSystemMessage('GM Land / ' + pos.name + ' / ' + pos.hint + '   ·   [gmland guide');
  greet(ctx, mob.client, id);
}
function refresh(ctx, mob) {
  ctx.world.markMobileVitals(mob);
  ctx.handlers.combat.refreshStatus(mob);
  const skills = Object.entries(mob.skills ?? {})
    .map(([id, value]) => ({ id: Number(id), value, base: value, cap: 120 }))
    .filter((s) => Number.isFinite(s.value) && s.id >= 1 && s.id <= 58);
  if (skills.length) mob.client.send(ctx.protocol.sendSkills({ skills, type: 0x02 }));
}
function integer(value, min, max) {
  const n = Number(value);
  if (!Number.isInteger(n) || n < min || n > max)
    throw Error('Use an integer between ' + min + ' and ' + max + '.');
  return n;
}
export function setConditions(ctx, { hour, weather, intensity = 65 }) {
  const kind = integer(weather, 0, 254);
  if (![0, 1, 2, 3, 254].includes(kind)) throw Error('Invalid weather.');
  ctx.dayNight.setConditions({
    hour: integer(hour, 0, 23), weather: kind, intensity: integer(intensity, 0, 70),
  });
}
export function createCourse() {
  const starts = new WeakMap();
  const track = zoneFor('run');
  const results = [];
  return {
    results,
    start(mob) {
      starts.set(mob, { x: track.x - 30, y: track.y, steps: 0, run: 0, stam: mob.stam });
      mob.client.sendSystemMessage('Walk or run east between the lines. Timing starts on the first step.');
    },
    step(mob, from, running, now) {
      const lap = starts.get(mob);
      if (!lap) return;
      if (
        from.x !== lap.x ||
        from.y !== lap.y ||
        mob.map !== 1 ||
        mob.ghost ||
        Math.abs(mob.y - track.y) > 1 ||
        mob.x < track.x - 30 ||
        lap.steps > 240
      ) {
        starts.delete(mob);
        mob.client.sendSystemMessage('Off the track. Use [gmland run to restart.');
        return;
      }
      lap.at ??= now;
      lap.steps++;
      if (running) lap.run++;
      lap.x = mob.x;
      lap.y = mob.y;
      if (mob.x !== track.x + 30) return;
      starts.delete(mob);
      const seconds = (now - lap.at) / 1000;
      const text =
        mob.name +
        ' · ' +
        seconds.toFixed(2) +
        ' s · ' +
        lap.run +
        '/' +
        lap.steps +
        ' running · stamina ' +
        lap.stam +
        ' → ' +
        mob.stam;
      results.unshift(text);
      results.length = Math.min(8, results.length);
      mob.client.sendSystemMessage(text);
    },
  };
}
export function createLabRuntime(ctx) {
  const { world, accounts } = ctx;
  const access = createStaffAccess(ctx);
  const rehearsal = createRehearsal(ctx);
  const vault = createVault(ctx);
  const course = createCourse();
  const prepared = new WeakSet();
  const players = () => [...ctx.connections].filter((s) => s.mobile && !s._closed && s.mobile.client === s);
  const controlled = new Set();
  const hunt = createHunt(ctx,controlled,players,(mob,p)=>{
    teleport(ctx,mob,p);
    leaveHarbor(ctx,mob);
  });
  const minoc = createMinoc(ctx, (m, p) => {
    teleport(ctx, m, p);
    leaveHarbor(ctx, m);
  }, controlled);
  for (const m of world.mobiles.values()) if (m.labWave && !m.isPlayer) controlled.add(m.serial);
  let running = false;
  function prepareLogin(mob) {
    if (isLabStaffLogin(mob.name) && mob.name === mob.accountName) mob.name = 'Adventurer';
    if (minoc.inside(mob) || ctx.laboratory?.britain?.inside(mob)) return;
    if (mob.map !== 1 || Math.abs(mob.x - center.x) > 96 || Math.abs(mob.y - center.y) > 96) {
      ctx.game.mobile.move(mob, center);
      leaveHarbor(ctx, mob);
    }
  }
  function status() {
    return {
      players: players().map(({ mobile: m, account }) => ({
        serial: m.serial,
        name: m.name,
        role: account.accessLevel,
        x: m.x,
        y: m.y,
        hp: m.hp,
        mana: m.mana,
        stam: m.stam,
        str: m.str,
        dex: m.dex,
        int: m.int,
        ghost: !!m.ghost,
      })),
      entities: world.mobiles.size,
      items: world.items.size,
      houses: ctx.houses.houses.size,
      vault: vault.status(),
      laps: course.results,
      hour: Math.floor(ctx.dayNight.hourOfDay()),
      weather: ctx.dayNight.weatherKind,
      scripts: ctx.scriptRuntime.loaded.length,
      failed: ctx.scriptRuntime.profile?.failed ?? 0,
      scriptErrors: ctx.scriptRuntime.profile?.errors
        ?.slice(0, 10)
        .map((e) => ({ file: e.file ?? e.path, error: String(e.message ?? e.error ?? e).slice(0, 360) })),
      kinds: [...(ctx.monsters.kinds?.() ?? [])].slice(0, 2000),
      rehearsal: rehearsal.status(),
      sample: [...world.mobiles.values()]
        .filter((m) => !m.isPlayer)
        .slice(0, 100)
        .map((m) => ({ name: m.name, serial: m.serial, x: m.x, y: m.y, kind: m.kind || m.vendorKind || '' })),
    };
  }
  function action(op, data, location) {
    if (op === 'calendar') return calendarRequest(world,data);
    if (op === 'direction') return directEvent(ctx,data);
    if (op === 'atelier') return ctx.atelier.request(data);
    if (op === 'scenario') {
      if (running) throw Error('A script rehearsal is already running.');
      running = true;
      return runScriptTrial(data, process.env.UO_LAB_SCRIPTS).finally(() => {
        running = false;
      });
    }
    if (op === 'trace-ward') {
      const state = players().find((s) => s.mobile.serial === Number(data.serial));
      if (!state) throw Error('Choose a connected test character.');
      return ctx.wards.debug(data.houseId || undefined, state.mobile.serial);
    }
    if (op === 'copy-npc') {
      for (const id of controlled) if (!world.mobiles.has(id)) controlled.delete(id);
      if (controlled.size >= 128) throw Error('Clear the previous wave first.');
      if (data.behavior && !data.graph && !ctx.ai.behaviors.has(data.behavior))
        throw Error('The active script copy lacks this behavior. Refresh the scripts first.');
      const zone = zoneFor(data.vendor ? 'market' : 'arena');
      const loc = { x: zone.x, y: zone.y + 3, z: 0, map: zone.map };
      if (data.vendor) loc.spawnAs = 'vendor';
      const m = ctx.spawnFactory(world, data.kind, loc);
      if (!m) throw Error('The active script copy does not have this creature template.');
      if (data.graph) {
        // Keep a separately editable graph in the lab. A repeated import
        // reuses identical data and never overwrites a tester's local edit.
        try {
          const hash = createHash('sha256').update(JSON.stringify(data.graph)).digest('hex').slice(0, 12);
          const graph = { ...data.graph, id: 'replay-' + hash };
          const existing = ctx.aiGraphs.get(graph.id);
          if (existing && JSON.stringify(existing) !== JSON.stringify(graph))
            throw Error('The replay graph has local edits. Rename it before importing again.');
          if (!existing && !ctx.aiGraphs.save(graph).ok) throw Error('Invalid behavior graph.');
          if (!ctx.aiGraphs.attach(m, graph.id)) throw Error('Could not bind replay graph.');
        } catch (error) {
          ctx.ai.detach(m);
          world.destroyMobile(m.serial);
          throw error;
        }
      }
      m.labWave = true;
      controlled.add(m.serial);
      for (const field of ['hpMax', 'str', 'dex', 'int', 'stamMax', 'manaMax', 'hp', 'stam', 'mana'])
        if (Number.isFinite(data[field])) m[field] = data[field];
      if (
        !data.graph &&
        data.behavior &&
        ctx.ai.behaviors.has(data.behavior) &&
        ctx.ai.bindings.get(m.serial)?.behavior !== data.behavior
      ) {
        ctx.ai.attach(m, data.behavior, {
          ...ctx.ai.behaviors.get(data.behavior).initState?.(),
          kind: data.kind,
          home: loc,
        });
      }
      world.markMobileVitals(m);
      for (const s of players()) ctx.handlers.refreshSurroundings(s);
      return { id: m.serial, zone: zone.name, behavior: ctx.ai.bindings.get(m.serial)?.behavior };
    }
    if (op === 'inspect') {
      const m = world.mobiles.get(Number(data.serial));
      if (!m || m.isPlayer) throw Error('Choose a GM Land resident.');
      return inspectNpc(ctx, m, data);
    }
    if (op === 'poll') return { ok: true };
    if (op === 'wardrobe') return { names: templateNames().filter(wearable) };
    if (op === 'climate') return setConditions(ctx, data);
    if (op === 'light') {
      const lit = data.lit;
      if (typeof lit !== 'boolean') throw Error('Choose a lighting mode.');
      let changed = 0;
      for (const it of world.items.values()) {
        if (
          it.parent != null ||
          it.map !== 1 ||
          it.name !== 'Green Acres lantern' ||
          ![0xb20, 0xb21].includes(it.itemId)
        )
          continue;
        it.itemId = it.artId = lit ? 0xb20 : 0xb21;
        it.light = lit ? 1 : 0;
        world.markEntityProperties(it, 'item');
        const packet = ctx.protocol.worldItemSA({ ...it, flags: 0 });
        for (const s of players()) if (s._visibleItems?.has(it.serial)) s.send(packet);
        changed++;
      }
      if (!changed) throw Error('No settlement lanterns in this layout.');
      return { changed };
    }
    if (op === 'invite') {
      const name = String(data?.name ?? '').trim() || randomBytes(5).toString('hex');
      if (!/^[a-z0-9_-]{1,24}$/i.test(name)) throw Error('Use 1–24 letters, numbers, underscores or hyphens.');
      const username = 'lab_' + name.toLowerCase(), password = randomBytes(15).toString('base64url');
      const testers = [...accounts.accounts.keys()].filter((key) => /^(lab_|tester[0-9a-f]{8}$)/i.test(key));
      if (testers.length >= 64) throw Error('This world has reached the test account limit.');
      if (accounts.accounts.has(username)) throw Error('That tester name is already in use.');
      accounts.createAccount(username, password, 'Player');
      return { username, password };
    }
    if (op === 'clear') {
      minoc.reset();
      for (const id of controlled) {
        const m = world.mobiles.get(id);
        if (!m || m.isPlayer || m.client || m.controlMaster) continue;
        for (const s of players()) s.send(ctx.protocol.removeEntity(id));
        ctx.ai.detach?.(m);
        world.destroyMobile(id);
      }
      controlled.clear();
      return;
    }
    if (op === 'spawn') {
      const kind = String(data.kind),
        count = integer(data.count, 1, 32);
      const zone = location ?? zoneFor(data.zone);
      if (!zone || ['harbor', 'vault'].includes(zone.id) || !ctx.monsters.get(kind))
        throw Error('Choose a registered creature and a land district.');
      for (const id of controlled) if (!world.mobiles.has(id)) controlled.delete(id);
      if (controlled.size + count > 128) throw Error('Clear the previous wave first.');
      const positions = [];
      const occupied = new Set();
      for (const m of world.mobiles.values()) if (m.map === zone.map) occupied.add(m.x + ':' + m.y);
      for (const it of world.items.values())
        if (it.parent == null && it.map === zone.map && !isTownPaving(it.itemId))
          occupied.add(it.x + ':' + it.y);
      const candidates = Array.from({ length: 81 }, (_, j) => ({ dx: (j % 9) - 4, dy: Math.floor(j / 9) - 4 }));
      if (location) candidates.sort((a, b) => a.dx ** 2 + a.dy ** 2 - b.dx ** 2 - b.dy ** 2);
      for (const { dx, dy } of candidates) {
        if (positions.length === count) break;
        const x = zone.x + dx, y = zone.y + dy;
        if (x === zone.x && y === zone.y && !location) continue; // Keep the arrival tile clear.
        if (occupied.has(x + ':' + y) || ctx.houses.houseAt?.(x, y, zone.map)) continue;
        positions.push({ x, y, z: 0, map: zone.map });
      }
      if (positions.length !== count) throw Error('No more free positions.');
      for (const p of positions) {
        const created = ctx.spawnFactory(world, kind, p);
        if (!created) throw Error('Creature factory failed.');
        created.labWave = true;
        controlled.add(created.serial);
      }
      for (const s of players()) ctx.handlers.refreshSurroundings(s);
      return { count };
    }
    if (op.startsWith('trial-')) return rehearsal.action(op.slice(6), data);
    const state = players().find((s) => s.mobile.serial === Number(data.serial));
    if (!state) throw Error('Select a connected GM Land character.');
    const m = state.mobile;
    if (op === 'go') return go(ctx, m, data.zone);
    if (op === 'rebuild') {
      const result = vault.enter(m, integer(data.seed, 0, 0xffffffff));
      leaveHarbor(ctx, m);
      return result;
    }
    if (op === 'role') {
      if (!['Player', 'GM', 'Admin'].includes(data.role)) throw Error('Invalid role.');
      state.account.accessLevel = data.role;
      if (state.labGrant) state.account.labPlayRole = data.role;
      const acc = accounts.accounts.get(state.account.username.toLowerCase());
      if (acc) acc.accessLevel = data.role;
      if (acc) accounts.saveSync(acc);
      state.sendSystemMessage('GM Land / access ' + data.role + '. Reconnect to refresh the command list.');
      return;
    }
    if (op === 'resurrect') {
      if (!m.ghost) throw Error('Character is alive.');
      ctx.corpse.resurrectMobile(world, m);
      return;
    }
    if (m.ghost) throw Error('Resurrect the player first.');
    if (op === 'gear') {
      if (typeof data.name !== 'string' || !wearable(data.name)) throw Error('Choose a wearable template.');
      const pack = [...ctx.items.childrenOf(world, m.serial)].find((it) => it.layer === 21);
      if (!pack) throw Error('Equip a backpack first.');
      const item = spawn(world, data.name, {
        x: m.x,
        y: m.y,
        z: m.z,
        map: m.map,
        parent: pack.serial,
        gridX: 80,
        gridY: 65,
        ...(data.hue === '' ? {} : { hue: integer(data.hue, 0, 0x3fff) }),
      });
      state.send(ctx.protocol.containerContentUpdate(item, pack.serial));
      state.sendSystemMessage('Test gear placed in your backpack. Equip it from there.');
      return { id: item.serial, layer: item.equipLayer };
    }
    if (op === 'die') {
      ctx.corpse.killMobile(world, m);
      return;
    }
    if (op === 'kit') {
      const bag = supply(ctx, m);
      state.send(ctx.protocol.containerContentUpdate(bag, bag.parent));
      state.sendSystemMessage('Field kit placed in your backpack.');
      return;
    }
    if (op === 'build') {
      const b = zoneFor('build'),
        id = integer(data.multiId, 0, 65535);
      const pos = location ?? { x: b.x, y: b.y - 9, z: b.z, map: b.map };
      const result = ctx.systems.multiEditor.place(m, { ...pos, multiId: id });
      if (!result.ok) throw Error(result.error || 'House placement failed.');
      return result;
    }
    if (op === 'stats' || op === 'clone') {
      const source = op === 'clone' ? data.profile : data;
      const str = integer(source.str, 1, 1000),
        dex = integer(source.dex, 1, 1000),
        int = integer(source.int, 1, 1000);
      if (op === 'stats' && data.skill !== '') {
        const value = integer(data.skill, 0, 120),
          index = integer(data.skillId ?? 0, 0, 58);
        for (let i = 1; i <= 58; i++) if (!index || index === i) m.skills[i] = value;
      }
      if (op === 'clone') {
        for (let i = 1; i <= 58; i++) m.skills[i] = Math.max(0, Math.min(120, Number(source.skills[i]) || 0));
        m.tithingPoints = source.tithingPoints;
        const pack = [...ctx.items.childrenOf(world, m.serial)].find((it) => it.layer === 21);
        if (pack && source.items.length) {
          const bag = world.createItem({
            itemId: 0xe76,
            parent: pack.serial,
            gumpId: 0x3d,
            gridX: 80,
            gridY: 80,
            name: 'Replica gear',
          });
          source.items.forEach((it, i) => {
            const props = {
              itemId: it.itemId,
              hue: it.hue,
              parent: bag.serial,
              gridX: 35 + (i % 5) * 20,
              gridY: 45 + Math.floor(i / 5) * 17,
            };
            const template = source.templates?.[i];
            if (template && wearable(template) && getTemplate(template).artId === it.itemId)
              spawn(world, template, { ...props, x: m.x, y: m.y, z: m.z, map: m.map });
            else world.createItem(props);
          });
          state.send(ctx.protocol.containerContentUpdate(bag, bag.parent));
        }
      }
      Object.assign(m, {
        str,
        dex,
        int,
        hpMax: source.hpMax ?? str,
        manaMax: source.manaMax ?? int,
        stamMax: source.stamMax ?? dex,
      });
    } else if (op !== 'heal') throw Error('Unknown GM Land action.');
    Object.assign(m, { hp: m.hpMax, stam: m.stamMax, mana: m.manaMax });
    refresh(ctx, m);
  }
  ctx.commands.register({
    name: 'gmland',
    aliases: ['lab'],
    access: 'Player',
    help: '[gmland opens test tools. Try [gmland bestiary for Bestiary Island, [gmland legends for a private show or [gmland britain for a quest.',
    run({ state, sender }, args) {
      try {
        const tab = args[0]?.toLowerCase();
        if (tab === 'minoc') {
          const op = args[1]?.toLowerCase();
          if (op === 'start' || op === 'join') {
            stopIsland(state);
            stopLegends(state);
          }
          return minoc.run(state, op);
        }
        if (tab === 'hunt') {
          if (!args[1]) return openWorkbench(ctx,state,{tab:'trials',hunt:true});
          const op=args[1].toLowerCase();
          if(op!=='read'&&op!=='stop'){stopIsland(state);stopLegends(state);}
          return hunt(state,op);
        }
        if (tab === 'bestiary') {
          stopLegends(state);
          return enterIsland(ctx, state, args.slice(1), (seat) => {
            teleport(ctx, sender, seat);
            leaveHarbor(ctx, sender);
          });
        }
        if (tab === 'gate' || tab === 'legends' || tab === 'living') stopIsland(state);
        if (tab === 'aurora') {
          let song = ctx.world._livingWorld?.aurora;
          if (!song && !directEvent(ctx, { op: 'status' }).active) {
            directEvent(ctx, { op: 'start', plan: northernLights() });
            song = ctx.world._livingWorld.aurora;
          }
          if (!song) return state.sendSystemMessage('Finish the active event first.');
          stopIsland(state);
          stopLegends(state);
          const {x,y,z,map} = song;
          teleport(ctx, sender, {x,y,z,map});
          leaveHarbor(ctx, sender);
          state.sendSystemMessage('Northern Lights / Use [aurora to play. Look north after dark.');
          state.sendSystemMessage('For a clear view, choose Weather > Midnight in [gmland. This changes time for everyone here.');
          return;
        }
        if (tab === 'watch') {
          const tide = ctx.world._livingWorld?.tide;
          if (!tide && !directEvent(ctx, { op: 'status' }).active)
            directEvent(ctx, { op: 'start', plan: lanternWatch() });
          else if (!tide?.watch) return state.sendSystemMessage('Finish the active event first.');
          stopIsland(state);
          stopLegends(state);
          teleport(ctx, sender, { map: 1, x: 1482, y: 1764, z: -2 });
          leaveHarbor(ctx, sender);
          state.sendSystemMessage('Britain south pier / Use [watch or double-click the north post to begin.');
          return;
        }
        if (tab === 'tide') {
          stopIsland(state);
          stopLegends(state);
          go(ctx, sender, 'harbor');
          if (!directEvent(ctx, { op: 'status' }).active && !ctx.world._livingWorld?.tide)
            directEvent(ctx, { op: 'start', plan: hauntedPlan() });
          state.sendSystemMessage('Sea trials / Wait for the bell, then use [tide to board. [tide also opens your manifest.');
          return;
        }
        if (tab === 'living') {
          ctx.livingPlaces.enter(sender);
          stopLegends(state);
          sender.direction = 0;
          teleport(ctx, sender, yardEntry);
          leaveHarbor(ctx, sender);
          state.sendSystemMessage('Ember Yard / [living opens workshops, residents, magic and restoration.');
          return ctx.livingPlaces.open(state);
        }
        if (tab === 'legends') {
          if (args[1]?.toLowerCase() === 'stop') return stopLegends(state);
          if ((state._legendUntil ?? 0) > Date.now()) {
            throw Error('Wait a few seconds before replaying the rehearsal.');
          }
          stopLegends(state);
          sender.direction = 6;
          teleport(ctx, sender, legendsSeat);
          leaveHarbor(ctx, sender);
          state._legendUntil = Date.now() + 4000;
          playLegends(world, state);
        } else if (tab === 'britain') {
          if (!installBritain(ctx)) throw Error('Britain requires a complete GM Land town.');
          sender.direction = 6;
          teleport(ctx, sender, bridgeStart);
          leaveHarbor(ctx, sender);
          state.sendSystemMessage('The Unlit Lantern / Double-click Elian by the lamp. Ida sells supplies. Hale is the healer.');
        } else if (tab === 'lantern') {
          if (!ctx.laboratory.lantern) throw Error('The Unlit Lantern requires a town with Finn and the crypt.');
          ctx.laboratory.lantern.command(state, zone => go(ctx, sender, zone));
        } else if (!tab || tab === 'tour' || ['travel','creatures','houses','items','character','magic','weather','trials','systems','commands'].includes(tab))
          openWorkbench(ctx, state, { tab: tab === 'tour' ? 'systems' : tab });
        else if (['studio','climates','gallery','materials','arena-test','showcase','compatibility'].includes(tab))
          openWorkbench(ctx, state, {tab:'travel',studio:tab});
        else if (tab === 'guide') {
          const station = args[1] ? zoneFor(args[1].toLowerCase()) : nearestStation(sender, zones);
          if (!station) throw Error('Unknown district. Try [gmland guide or [gmland guide lamps.');
          openWorkbench(ctx, state, { tab: 'travel', guide: station.id });
        } else if (tab === 'kit') {
          if ((state._kitUntil ?? 0) > Date.now()) throw Error('Try again in a minute.');
          action('kit', { serial: sender.serial });
          state._kitUntil = Date.now() + 60000;
        } else if (tab === 'rebuild') action('rebuild', { serial: sender.serial, seed: args[1] });
        else go(ctx, sender, args[0].toLowerCase());
      } catch (e) {
        state.sendSystemMessage(e.message);
      }
    },
  });
  world.events.on('player:login', ({ state }) => {
    if (!prepared.has(state)) {
      prepared.add(state);
      state.sendSystemMessage(ctx.laboratory.guide
        ? 'GM Land / [gmland opens the workbench. Double-click Mira or type [gmland guide for tips.'
        : 'GM Land / [gmland opens the workbench. Use [gmland guide for station tips.');
      greet(ctx, state, 'gate');
      if (ctx.laboratory.britain?.inside(state.mobile)) ctx.laboratory.britain.reminder(state);
      else ctx.laboratory.lantern?.reminder(state);
      if (isLabStaffLogin(state.mobile.name) || isLabStaffLogin(state.accountName) && state.mobile.name === 'Adventurer')
        openWorkbench(ctx, state, { tab: 'character', notice: 'Choose a character name.' });
    }
  });
  function useStation(state, serial) {
    if (minoc.use(state, serial)) return true;
    if (ctx.laboratory.britain?.use(state, serial)) return true;
    if (ctx.laboratory.lantern?.use(state, serial)) return true;
    const guide = stationForUse(world, state.mobile, serial, zones);
    if (!guide) return false;
    openWorkbench(ctx, state, { tab: 'travel', guide });
    return true;
  }
  return { prepareLogin, status, action, vault, course, access, useStation, minoc };
}

export async function attachLaboratory(ctx, servers) {
  if (!isLaboratory) throw Error('GM Land requires the supervisor.');
  const shutdown = () => ctx.requestShutdown('GM_LAND_STOP');
  process.once('disconnect', shutdown);
  const account = ctx.accounts.accounts.get('architect');
  if (!account) throw Error('Missing lab operator.');
  account.hash = hashPassword(process.env.UO_BOOTSTRAP_ADMIN_PASSWORD);
  ctx.accounts.saveSync(account);
  ctx.laboratory = createLabRuntime(ctx);
  const marker = path.join(ctx.saveDir, 'green-acres.json');
  const layout = process.env.UO_LAB_LAYOUT;
  ctx.laboratory.layout = layout;
  const previous = fs.existsSync(marker) ? JSON.parse(fs.readFileSync(marker, 'utf8')) : null;
  const plan = prepareTown(ctx, layout, previous);
  ctx.laboratory.guide = (plan ?? previous)?.guide;
  ctx.laboratory.townBuildings = (plan ?? previous)?.buildings;
  ctx.laboratory.lamplighter = (plan ?? previous)?.lamplighter;
  ctx.laboratory.lantern = installLantern(ctx);
  installBritain(ctx, true);
  if (plan || ctx.laboratory.lantern?.changed) {
    ctx.scriptRuntime.api.persistence.saveWorldSync(ctx.world, ctx.saveDir);
  }
  if (plan) {
    fs.writeFileSync(marker + '.tmp', JSON.stringify(plan));
    fs.renameSync(marker + '.tmp', marker);
  }
  const { http_server: ws, tcpServer: tcp, adminServer: admin } = servers;
  await Promise.all([ws, tcp, admin].map((s) => (s.listening ? null : once(s, 'listening'))));
  ctx.laboratory.ports = { ws: ws.address().port, tcp: tcp.address().port, admin: admin.address().port };
  process.on('message', async ({ id, action, data = {} }) => {
    if (action === 'shutdown') return shutdown();
    try {
      if (action === 'staff-revoke') return ctx.laboratory.access.revoke(data.id);
      if (action === 'staff-confirm') return ctx.laboratory.access.confirm(data.id, data.freshUntil);
      const result = action === 'staff-pass'
        ? ctx.laboratory.access.issue(data)
        : await ctx.laboratory.action(action, data);
      if (process.connected) process.send({ id, result, info: ctx.laboratory.status() });
    } catch (error) {
      if (process.connected) process.send({ id, error: error.message });
    }
  });
  if (!process.connected) return shutdown();
  process.send({
    ready: true,
    ports: ctx.laboratory.ports,
    info: ctx.laboratory.status(),
  });
}
