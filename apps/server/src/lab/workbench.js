// All controls use standard UO gump commands. A response can invoke only an
// action bound to the displayed page. Check the live role again on reply.
import { hasAccess } from '../net/commands.js';
import { validateCharacterName } from '../net/handlers/character-creation.js';
import { bindAccountCharacter } from '../net/account-characters.js';
import { templateNames, getTemplate, spawn } from '../world/templates.js';
import { zones } from './green-acres.js';
import { nearestStation, stationNotes } from './field-guide.js';
import { showStudio } from './exhibitions.js';

const pages = [
  ['travel', 'Travel'],
  ['creatures', 'Creatures', true],
  ['houses', 'Housing', true],
  ['character', 'Character'],
  ['items', 'Equipment', true],
  ['magic', 'Magic'],
  ['weather', 'Weather', true],
  ['trials', 'Challenges'],
  ['systems', 'Systems'],
  ['commands', 'Commands'],
];
const activities = [
  ['market', 'townlife', 'Meet a merchant'],
  ['academy', 'university', 'Academy'],
  ['gate', 'dreamwalk', 'Dreamwalking'],
  ['gate', 'dungeon', 'Dungeon Architect'],
  ['build', 'architect', 'Architecture'],
  ['lamps', 'photo', 'Silverglass'],
  ['market', 'orchestra', 'Orchestra'],
  ['gate', 'expedition', 'Guild voyage'],
  ['market', 'gazette', 'Press'],
  ['market', 'carnival', 'Carnival'],
  ['gate', 'wonders', 'Wonders'],
  ['gate', 'legends', 'Legends'],
  ['gate', 'bestiary', 'Bestiary Island'],
  ['market', 'council', 'City government'],
  ['market', 'commission', 'Player commissions'],
  ['market', 'mentor', 'Apprenticeship'],
  ['market', 'ports', 'News and commerce'],
  ['market', 'museum', 'Museum'],
  ['gate', 'guildchronicle', 'Guild chronicle'],
  ['gate', 'society', 'Secret societies'],
  ['gate', 'delve', 'Delve'],
  ['stables', 'garden', 'Husbandry'],
  ['gate', 'relics', 'Archaeology'],
  ['gate', 'vesper', 'The last lighthouse'],
  ['build', 'house', 'House management'],
  ['gate', 'frontier', 'Seven Ports'],
  ['market', 'caravan', 'Merchant caravan'],
  ['plains', 'settlement', 'Found a settlement'],
  ['market', 'lives', 'Meet the residents'],
  ['stables', 'wildlife', 'Wildlife reserve'],
  ['harbor', 'regatta', 'Sailing regatta'],
  [null, 'clockwork', 'Clockwork spells'],
  [null, 'prism', 'Sunlit glass'],
  [null, 'demesne', 'Hidden galleries'],
  [null, 'epochs', 'Two epochs'],
  [null, 'observatory', 'Observatory'],
  [null, 'theatre', 'Player theatre'],
];
const staff = (state) => hasAccess(state.account?.accessLevel, 'GM');
const clean = (s) =>
  String(s ?? '')
    .replace(/[\x00-\x1f]/g, ' ')
    .trim();
const field = (reply, id = 1) => clean(reply.textEntries?.find((e) => e.entryId === id)?.text);
const live = (state, mob) => !state._closed && state.mobile === mob && mob.client === state;

function rename(ctx, state, name) {
  const reason = validateCharacterName(name);
  if (reason || name.length > 16) throw Error('Use 2–16 letters and a non-reserved name.');
  const mob = state.mobile;
  for (const other of ctx.world.mobiles.values()) {
    if (other !== mob && other.isPlayer && other.name?.toLowerCase() === name.toLowerCase())
      throw Error('This character name is taken.');
  }
  const previous = mob.name;
  mob.name = name;
  try {
    bindAccountCharacter(state, mob, state.characterSlot ?? 0);
  } catch (error) {
    mob.name = previous;
    throw error;
  }
  ctx.world.markEntityProperties(mob, 'mobile');
  ctx.handlers.combat.refreshStatus(mob);
}

function addTemplate(ctx, state, name) {
  const m = state.mobile;
  if (m.ghost) throw Error('Resurrect first.');
  const pack = [...ctx.items.childrenOf(ctx.world, m.serial)].find((it) => it.layer === 21);
  if (!pack || !getTemplate(name)) throw Error('Check the item and your backpack.');
  if ([...ctx.items.childrenOf(ctx.world, pack.serial)].length >= 125) throw Error('Your backpack is full.');
  const item = spawn(ctx.world, name, {
    x: m.x,
    y: m.y,
    z: m.z,
    map: m.map,
    parent: pack.serial,
    gridX: 75,
    gridY: 72,
  });
  if (!item) throw Error('Unable to create that template.');
  state.send(ctx.protocol.containerContentUpdate(item, pack.serial));
}

export function openWorkbench(ctx, state, options = {}) {
  const m = state.mobile;
  if (!m || !live(state, m) || !ctx.laboratory) return;
  const canEdit = staff(state);
  const page = pages.find(([id, , exclusive]) => id === options.tab && (!exclusive || canEdit)) ?? pages[0];
  const [tab, title, privileged] = page;
  const station = tab === 'travel' && options.guide && zones.find((z) => z.id === options.guide);
  const texts = [],
    actions = new Map();
  const layout = ['{ page 0 }{ resizepic 0 0 5054 610 500 }{ checkertrans 10 10 590 480 }'];
  const put = (x, y, w, text, hue = 1153) =>
    layout.push(`{ croppedtext ${x} ${y} ${w} 23 ${hue} ${texts.push(String(text)) - 1} }`);
  const input = (x, y, w, text = '', id = 1, limit = 32) => {
    layout.push(
      `{ resizepic ${x} ${y} 9350 ${w} 29 }`,
      `{ textentrylimited ${x + 6} ${y + 4} ${w - 12} 21 0 ${id} ${texts.push(String(text)) - 1} ${limit} }`,
    );
  };
  const button = (x, y, w, label, action, id, selected = false) => {
    put(x + 32, y + 1, w - 34, label, selected ? 53 : 1153);
    layout.push(`{ button ${x} ${y} ${selected ? '4006 4005' : '4005 4006'} 1 0 ${id} }`);
    actions.set(id, action);
  };
  const open = (id, opts) => openWorkbench(ctx, state, { tab: id, ...opts });
  const again = (notice, next) => open(tab, { ...options, ...next, notice });
  const act = (op, { point, ...data } = {}) =>
    ctx.laboratory.action(op, { ...data, serial: m.serial }, point);
  const move = (zone) => act('go', { zone });
  const allowed = (name) => {
    const cmd = ctx.commands.commands.get(name);
    return cmd && hasAccess(state.account.accessLevel, cmd.access ?? 'Admin');
  };
  const run = (name, args = '') => {
    if (!allowed(name)) throw Error('Command unavailable for this role.');
    ctx.commands.dispatch((name + ' ' + args).trim(), { state, sender: m, world: ctx.world });
  };
  const err = (error) => {
    if (live(state, m)) {
      state.sendSystemMessage(error.message);
      again(error.message);
    }
  };
  const target = (label, apply) => {
    state.sendSystemMessage('GM Land / Choose ground within 16 tiles for ' + label + '.');
    const facet = m.map;
    ctx.scriptRuntime.api.targeting.request(
      state,
      (picked) => {
        if (!live(state, m) || !staff(state) || m.map !== facet) return;
        if (!picked) return again('Placement cancelled.');
        try {
          const entity = picked.serial ? ctx.world.items.get(picked.serial) : null;
          if (picked.serial && (!entity || entity.parent || entity.map !== m.map))
            throw Error('Choose the ground.');
          const x = entity?.x ?? picked.x,
            y = entity?.y ?? picked.y;
          if (
            facet !== 1 ||
            Math.max(Math.abs(x - m.x), Math.abs(y - m.y)) > 16 ||
            Math.max(Math.abs(x - zones[0].x), Math.abs(y - zones[0].y)) > 96
          )
            throw Error('Choose a nearby tile in Green Acres.');
          apply({ x, y, z: 0, map: 1 });
        } catch (error) {
          err(error);
        }
      },
      { kind: 1, maxRange: 16 },
    );
  };
  put(24, 19, 385, 'GM Land   /   ' + (station ? 'Field guide' : title), 53);
  put(24, 48, 390, `${m.name}   ·   ${state.account.accessLevel}   ·   ${m.x}, ${m.y}`, 70);
  pages.forEach(([id, name, exclusive], i) => {
    const y = 100 + i * 33;
    if (exclusive && !canEdit) put(53, y + 1, 108, name + ' · GM', 900);
    else button(21, y, 142, name, () => open(id), 10 + i, tab === id);
  });
  button(21, 454, 140, 'Moonwell', () => move('gate'), 50);
  button(
    176,
    454,
    132,
    'Field kit',
    () => {
      run('gmland', 'kit');
      again('Check your backpack and journal.');
    },
    51,
  );
  const guide = (id = nearestStation(m, zones).id) => open('travel', { guide: id });
  if (options.notice) put(320, 455, 268, options.notice, 53);
  else if (station || tab === 'travel')
    put(320, 455, 268, station ? '[gmland ' + station.id : '[gmland guide   ·   Help nearby', 53);
  else button(320, 454, 201, 'Field guide', () => guide(), 52);
  const row = (n, name, callback, id = 101 + n) => button(178, 139 + n * 35, 405, name, callback, id);
  const pair = (i, label, callback, id = 101 + i) =>
    button(178 + (i % 2) * 207, 142 + Math.floor(i / 2) * 36, 201, label, callback, id);
  const heading = (msg) => put(176, 99, 414, msg, 53);
  const illustrated = state.nodeUOProtocol?.json && !options.classic;
  const list = (items, label, activate, search = true) => {
    const q = clean(options.q).toLowerCase();
    const filtered = q ? items.filter((it) => label(it).toLowerCase().includes(q)) : items;
    const pageSize = search ? 7 : 8;
    const total = Math.max(1, Math.ceil(filtered.length / pageSize));
    const p = Math.min(total - 1, Math.max(0, options.p | 0));
    if (search) {
      input(175, 130, 276, q);
      button(460, 134, 130, 'Search', (r) => again('', { p: 0, q: field(r).slice(0, 32) }), 60);
    }
    if (!filtered.length) put(178, 191, 400, 'No matches. Clear the search and try again.');
    filtered.slice(p * pageSize, (p + 1) * pageSize).forEach((it, i) => {
      const y = (search ? 172 : 139) + i * 32;
      const preview = illustrated && ['creatures', 'houses', 'items'].includes(tab);
      button(178, y, preview ? 354 : 404, label(it), () => activate(it), 101 + i);
      if (!preview) return;
      if (tab === 'houses') layout.push(`{ multipic 535 ${y - 4} ${it.id} 48 30 }`);
      if (tab === 'creatures') {
        const monster = ctx.monsters.get(it);
        if (monster?.body)
          layout.push(`{ mobilepic 544 ${y - 4} ${monster.body} ${monster.hue ?? 0} 0 30 30 }`);
      }
      if (tab === 'items') {
        const t = getTemplate(it);
        if (t?.artId) layout.push(`{ tilepicfit 544 ${y - 3} ${t.artId} ${t.hue ?? 0} 28 28 }`);
      }
    });
    if (p) button(178, 402, 125, 'Previous', () => again('', { p: p - 1 }), 61);
    put(311, 403, 155, `${p + 1} / ${total}   ·   ${filtered.length}`, 53);
    if (p + 1 < total) button(482, 402, 101, 'Next', () => again('', { p: p + 1 }), 62);
  };
  if (tab==='travel' && options.studio) {
    showStudio({options,ctx,m,state,open,again,button,pair,row,heading,input,list,put,act,move,run,allowed,canEdit,layout,illustrated,field});
  } else if (station) {
    const n = zones.indexOf(station);
    const [intro, action, ...steps] = stationNotes[station.id];
    heading(`${station.name}   ·   ${n + 1} / ${zones.length}`);
    put(178, 136, 405, intro, 70);
    steps.forEach((s, i) => put(178, 180 + i * 36, 405, `${i + 1}   ${s}`));
    if (ctx.laboratory.lantern && ['lamps', 'crypt'].includes(station.id))
      row(4, 'The Unlit Lantern', () => run('gmland', 'lantern'), 66);
    if (station.id === 'gate' && ctx.laboratory.layout === 'town')
      row(4, 'The Unlit Lantern  /  Britain', () => run('gmland', 'britain'), 67);
    pair(10, 'Visit district', () => move(station.id));
    const tool = pages.find(([id, , exclusive]) => id === action && (!exclusive || canEdit));
    pair(11, tool?.[1] ?? 'All districts', () => open(tool?.[0] ?? 'travel'));
    pair(12, 'Previous', () => guide(zones.at(n - 1).id));
    pair(13, 'Next', () => guide(zones[(n + 1) % zones.length].id));
  } else if (tab === 'travel') {
    button(176,99,220,'Bestiary Island',()=>run('gmland','bestiary'),68);
    button(412,99,178,'Studios',()=>open('travel',{studio:'studio'}),65);
    zones.forEach((zone, i) => pair(i, zone.name, () => move(zone.id)));
    pair(13, 'Field guide', () => guide());
    put(178, 404, 405, ctx.laboratory.guide
      ? 'Double-click Mira or a district sign for tips.'
      : 'Use the Field guide to explore the test sites.');
  } else if (tab === 'creatures') {
    const name = options.kind;
    if (name) {
      heading('Summon   /   ' + name);
      const monster = ctx.monsters.get(name);
      if (illustrated && monster?.body)
        layout.push(`{ mobilepic 433 289 ${monster.body} ${monster.hue ?? 0} 0 132 126 }`);
      for (const [i, count] of [1, 3, 5, 10].entries()) {
        pair(i, 'Point · ' + count, () =>
          target(name, (point) => {
            act('spawn', { kind: name, count, point });
            state.sendSystemMessage(`GM Land / ${count} × ${name} placed.`);
          }),
        );
        pair(i + 4, 'Arena · ' + count, () => {
          act('spawn', { kind: name, count, zone: 'arena' });
          move('arena');
        });
      }
      button(178, 313, 245, 'Choose another creature', () => again('', { kind: null }), 110);
      button(178, 349, 245, 'Manage waves', () => open('trials'), 111);
    } else {
      heading('Creature catalogue   /   search by name');
      list(
        [...ctx.monsters.kinds()].sort(),
        (k) => k,
        (kind) => again('', { kind }),
      );
    }
  } else if (tab === 'houses') {
    const editor = ctx.systems.multiEditor;
    const houses = (editor?.catalog?.() ?? []).filter((h) => h.kind === 'house' && h.tileCount > 0);
    const house = houses.find((h) => h.id === options.house);
    if (!houses.length) {
      heading('Housing catalogue unavailable');
      put(178, 146, 405, 'Check the client data on the server host.');
      put(178, 178, 405, 'apps/client/public/assets/multi.json', 70);
      put(178, 210, 405, 'Restore the file, then restart GM Land.');
      row(4, 'Visit the plot', () => move('build'));
    } else if (house) {
      const [x1, y1, x2, y2] = house.bounds;
      heading(`${house.name}   /   ${x2 - x1 + 1} × ${y2 - y1 + 1}`);
      if (illustrated) layout.push(`{ multipic 428 198 ${house.id} 153 152 }`);
      const build = (point) => {
        const result = act('build', { multiId: house.id, point });
        state._labHouse = { ...result, owner: m.serial };
        state.sendSystemMessage('GM Land / House placed. Reopen Housing to undo this placement.');
      };
      row(0, 'Choose the building site with the cursor', () => target(house.name, build));
      row(1, 'Build on the reserved plot', () => {
        build();
        move('build');
      });
      button(178, 209, 242, 'Visit the plot', () => move('build'), 103);
      button(178, 244, 242, 'Travel to open grass', () => move('plains'), 104);
      if (allowed('architect')) button(178, 279, 242, 'Architect workshop', () => run('architect'), 105);
      button(178, 314, 242, 'Choose a different house', () => again('', { house: null }), 106);
    } else {
      button(178, 99, 210, 'Building plot', () => move('build'), 63);
      const last = state._labHouse;
      if (last?.owner === m.serial)
        button(
          387,
          99,
          202,
          options.undo ? 'Confirm undo' : 'Undo last',
          () => {
            if (!options.undo) return again('Remove your last house?', { undo: true });
            const item = ctx.world.items.get(last.serial);
            if (!item || state._labHouse !== last || item._multi !== last.multiId)
              throw Error('Placement no longer exists.');
            const result = editor.remove({
              multiId: last.multiId,
              instanceId: item._multiInstance ?? last.serial,
              houseId: last.houseId,
              map: item.map,
            });
            if (
              !result?.expected ||
              result.removed !== result.expected ||
              result.failed?.length ||
              (last.houseId != null && !result.registryRemoved)
            )
              throw Error(result?.error || result?.reason || 'Could not remove the whole house.');
            state._labHouse = null;
            open('houses', { notice: 'House removed.' });
          },
          64,
        );
      list(
        houses,
        (h) => `${h.name}   ·   0x${h.id.toString(16)}`,
        (house) => again('', { house: house.id }),
      );
    }
  } else if (tab === 'character' && canEdit && options.pickSkill) {
    heading('Choose a skill   /   current value');
    list(
      ctx.skills.list().filter((s) => s.id >= 1 && s.id <= 58),
      (s) => `${s.id}   ${s.name}   ·   ${Number(m.skills[s.id] ?? 0).toFixed(1)}`,
      (skill) => open('character', { skillId: skill.id }),
    );
  } else if (tab === 'character') {
    heading(`HP ${m.hp}/${m.hpMax}     Mana ${m.mana}/${m.manaMax}     Stam ${m.stam}/${m.stamMax}`);
    input(175, 137, 253, m.name, 1, 16);
    button(
      446,
      141,
      140,
      'Rename',
      (r) => {
        rename(ctx, state, field(r));
        again('Name updated.');
      },
      70,
    );
    if (canEdit) {
      const selected = ctx.skills.get(options.skillId);
      const values = [
        ['STR', m.str],
        ['DEX', m.dex],
        ['INT', m.int],
        ['Skill ID', selected?.id ?? 0],
        ['Value', ''],
      ];
      values.forEach(([key, value], i) => {
        put(180 + 82 * i, 184, 80, key, 53);
        input(175 + 82 * i, 210, 77, value, i + 2, 4);
      });
      put(
        178,
        250,
        405,
        selected
          ? `${selected.name}   ·   ${Number(m.skills[selected.id] ?? 0).toFixed(1)}   /   Value 0–120`
          : 'Skill 0 = all. A blank value keeps current skills.',
      );
      row(4, 'Apply stats and refill vitals', (r) => {
        const skillId = field(r, 5);
        if (field(r, 6) && !skillId) throw Error('Choose a skill ID or 0 for all.');
        act('stats', { str: field(r, 2), dex: field(r, 3), int: field(r, 4), skillId, skill: field(r, 6) });
        open('character', { skillId: Number(skillId), notice: 'Stats updated.' });
      });
      row(5, m.ghost ? 'Resurrect' : 'Restore vitals', () => {
        act(m.ghost ? 'resurrect' : 'heal');
        again('Restored.');
      });
      if (!m.ghost)
        row(6, options.die ? 'Confirm death' : 'Test death', () => {
          if (!options.die) return again('Click again to confirm.', { die: true });
          act('die');
          open('character');
        });
      row(7, 'Find a skill by name', () => open('character', { pickSkill: true }));
    } else put(178, 200, 409, 'Ask a GM to change your test skills or stats.');
  } else if (tab === 'items') {
    heading('Place one item in your backpack');
    list(
      templateNames().sort(),
      (s) => s,
      (name) => {
        addTemplate(ctx, state, name);
        again('Added ' + name);
      },
    );
  } else if (tab === 'magic') {
    heading('Cast by name, school or spell number');
    list(
      ctx.systems.spells.allSpells().sort((a, b) => a.id - b.id),
      (s) => `${s.id}   ${s.name}   ·   ${s.school}`,
      (spell) => ctx.handlers.dispatchCast(state, spell.id),
    );
  } else if (tab === 'weather') {
    const dn = ctx.dayNight;
    const time = Math.floor(dn.hourOfDay() * 60);
    const pad = (n) => String(n).padStart(2, '0');
    heading(
      `${pad(Math.floor(time / 60))}:${pad(time % 60)}   ·   ${dn.currentPhase()}   ·   Darkness ${dn.currentLevel()} / 30`,
    );
    const change = (hour, weather, intensity) => {
      act('climate', { hour, weather, intensity });
      again('Climate updated.');
    };
    for (const [i, hour] of [5, 12, 23, 0].entries())
      pair(i, ['Sunrise', 'Noon', 'Sunset', 'Midnight'][i], () =>
        change(hour, dn.weatherKind ?? 254, dn.weatherIntensity),
      );
    for (const [i, kind] of [254, 0, 1, 2, 2, 3].entries())
      pair(4 + i, ['Clear', 'Rain', 'Storm', 'Snow', 'Blizzard', 'Gathering storm'][i], () =>
        change(Math.floor(dn.hourOfDay()), kind, i === 3 ? 26 : 65),
      );
    for (const [i, lit] of [true, false].entries())
      pair(10 + i, lit ? 'Lamps on' : 'Lamps off', () => {
        act('light', { lit });
        again('Lights updated.');
      });
    pair(12, 'Visit Lantern Row', () => move('lamps'));
    pair(13, 'Lighting guide', () => guide('lamps'));
    put(178, 403, 410, 'For the full effect, turn off custom light levels.', 70);
  } else if (tab === 'trials' && canEdit && options.hunt) {
    heading('Hunt / Live AI in the arena');
    for (const [i,[id,label]] of [
      ['melee','Orc · pursuit'],['archer','Archer · spacing'],['mage','Mage · casting'],
      ['pack','Wolves · pack'],['patrol','Mixed patrol'],['read','Read AI state'],['stop','End my hunt'],
    ].entries()) pair(i,label,()=>run('gmland','hunt '+id));
    pair(7,'Back to challenges',()=>open('trials'));
    put(178,306,410,'Real combat. Heal first. Each choice replaces your hunt.',70);
    put(178,336,410,'Break sight, change distance or hide. Check their target.');
    put(178,366,410,'[gmland hunt read   /   [gmland hunt stop',53);
  } else if (tab === 'trials') {
    heading('Explore and rehearse');
    button(178, 422, 201, 'The Fall of Minoc', () => run('gmland', 'minoc'), 173);
    button(385, 422, 201, 'Britannian Herald', () => run('herald'), 174);
    pair(15, 'Northern Lights', () => run('gmland', 'aurora'));
    pair(14, 'Lantern Watch', () => run('gmland', 'watch'));
    pair(11, 'The Pale Meridian', () => run('gmland', 'tide'));
    if (state.supportsNodeUO?.('world.living')) pair(10, 'Ember Yard', () => run('gmland', 'living'));
    ['arena', 'run', 'crypt', 'thieves', 'harbor', 'vault'].forEach((id, i) =>
      pair(i, zones.find((z) => z.id === id).name, () => move(id)),
    );
    if (canEdit) {
      for (const [i, kind] of ['orc', 'skeleton', 'ogre', 'dragon'].entries()) {
        if (ctx.monsters.get(kind))
          pair(6 + i, 'Arena · ' + kind, () => {
            act('spawn', { kind, count: i < 2 ? 3 : 1, zone: 'arena' });
            move('arena');
          });
      }
      pair(12, 'Hunt · live AI', () => open('trials',{hunt:true}), 171);
      pair(13, options.clear ? 'Confirm clear waves' : 'Clear summoned waves', () => {
        if (!options.clear) return again('All test waves. Confirm?', { clear: true });
        act('clear');
        open('trials', { notice: 'Waves removed.' });
      }, 172);
    }
  } else if (tab === 'systems') {
    heading('Travel and open an activity');
    list(
      activities.filter(([, cmd]) => allowed(cmd)),
      (item) => item[2],
      ([zone, cmd]) => {
        if(zone) move(zone);
        run(cmd);
      },
      false,
    );
  } else if (tab === 'commands') {
    const cmd = ctx.commands.commands.get(options.command);
    if (cmd && allowed(cmd.name)) {
      heading('[' + cmd.name);
      const words = clean(cmd.help || 'No arguments required.').match(/.{1,46}(?:\s|$)|\S{1,46}/g) ?? [];
      words.slice(0, 5).forEach((line, i) => put(178, 134 + i * 25, 409, line));
      put(178, 268, 399, 'Arguments', 53);
      input(175, 294, 404, '', 1, 120);
      row(6, 'Run [' + cmd.name, (r) => run(cmd.name, field(r).slice(0, 120)));
      row(7, 'Back to commands', () => again('', { command: null }));
    } else {
      heading('Commands available to your current role');
      list(
        ctx.commands
          .list()
          .filter((c) => allowed(c.name))
          .sort((a, b) => a.name.localeCompare(b.name)),
        (c) => '[' + c.name,
        (cmd) => again('', { command: cmd.name }),
      );
    }
  }
  ctx.scriptRuntime.api.gumps.send(
    state,
    {
      definitionId: 'server:gm-land:workbench',
      gumpId: 0x474d4c42,
      layout: layout.join(''),
      texts,
      x: 54,
      y: 58,
    },
    (reply) => {
      if (!live(state, m)) return;
      const apply = actions.get(reply.buttonId);
      if (!apply) return;
      if ((privileged || canEdit) && !staff(state)) return open('travel');
      try {
        apply(reply);
      } catch (error) {
        err(error);
      }
    },
  );
}
