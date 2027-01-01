// One standard UO gump for the towns, personal records and printing press.
// Replies are single-use; callbacks only carry server-owned IDs and revisions.
const stamp = t => new Date(t).toISOString().slice(0, 10);
const clock = t => [Math.floor(t), Math.floor(t * 60) % 60].map(v => String(v).padStart(2, '0')).join(':');

export function folio(api, state, title, distinctButtons = false) {
  const actor = state.mobile;
  const service = api.systems?.livingWorld;
  if (!actor || state._closed) return null;
  if (!service) {
    state.sendSystemMessage('The town registries are not available on this shard.');
    return null;
  }
  const layout = ['{ page 0 }', '{ resizepic 0 0 5054 570 460 }', '{ checkertrans 12 12 546 436 }'];
  const texts = [];
  const controls = [];
  const first = distinctButtons
    ? (state._titleButton = ((state._titleButton ?? 100) % 10000000) + 32) : 0;
  const text = (x, y, value, hue = 1153, width = 548 - x) => {
    layout.push('{ croppedtext ' + x + ' ' + y + ' ' + width + ' 22 ' + hue + ' ' + texts.length + ' }');
    texts.push(String(value));
  };
  const button = (x, y, label, action, width = 548 - x) => {
    const id = first + controls.push(action);
    layout.push('{ button ' + x + ' ' + y + ' 4005 4007 1 0 ' + id + ' }');
    text(x + 33, y, label, 1153, width - 33);
  };
  const field = (y, id, max) => {
    layout.push('{ resizepic 24 ' + y + ' 3000 518 30 }');
    layout.push('{ textentrylimited 29 ' + (y + 3) + ' 508 22 1153 ' + id + ' ' + texts.length + ' ' + max + ' }');
    texts.push('');
  };
  const icon = (x, y, art, hue) => layout.push('{ tilepichue ' + x + ' ' + y + ' ' + art + ' ' + hue + ' }');
  const preview = (art, hue = 0) => {
    if (!state.supportsNodeUO?.('ui.rich-gumps')) return false;
    layout.push('{ tilepicfit 24 55 ' + (art & 0xffff) + ' ' + (hue & 0xffff) + ' 50 50 }');
    return true;
  };
  const page = (index, total, go, y = 353) => {
    if (index > 0) button(24, y, 'Previous', () => go(index - 1), 141);
    if (total > 1) text(231, y, (index + 1) + '  /  ' + total, 70, 90);
    if (index + 1 < total) button(410, y, 'Next', () => go(index + 1));
  };
  function show() {
    const nav = [['Town', 'town'], ['Items', 'legends'], ['Gallery', 'museum'], ['Journal', 'personal'], ['Press', 'print']];
    nav.forEach(([label, key], i) => button(24 + i * 105, 407, label, () => open(api, state, key), 105));
    layout.push('{ button 509 20 4017 4019 1 0 0 }');
    let active = true;
    api.gumps.send(state, {
      definitionId: 'server:commands-system-living-world:folio',
      gumpId: 0x4c495645, layout: layout.join(' '), texts,
    }, response => {
      if (!active || state.mobile !== actor || actor.client !== state || state._closed) return;
      active = false;
      controls[response.buttonId - first - 1]?.(response.textEntries ?? []);
    });
  }
  text(24, 21, title, 53, 469);
  return { actor, service, text, button, field, icon, preview, page, show };
}

// Physical lecterns and stones use the same validated standard gump. Every
// page turn checks the viewer's location, membership and house access again.
export function visitGallery(api, state, serial, index = 0, pageNo = 0) {
  const view = api.systems?.livingWorld?.visit(state.mobile, serial);
  if (!view) return state.sendSystemMessage('Approach a display you are allowed to visit.');
  const panel = folio(api, state, view.title);
  if (!panel) return;
  const { text, button, preview, page, show } = panel;
  const turn = (i, section = 0) => visitGallery(api, state, serial, i, section);
  if (view.memorials) {
    const list = view.memorials.slice(index * 5, index * 5 + 5);
    list.forEach((row, i) => {
      text(24, 72 + 53 * i, stamp(row.at), 70);
      text(24, 96 + 53 * i, row.text);
    });
    page(index, Math.ceil(view.memorials.length / 5), turn);
  } else {
    const exhibit = view.exhibits[index];
    if (!exhibit) text(24, 94, 'The next collection is being prepared.');
    else {
      const start = preview(exhibit.art, exhibit.hue) ? 86 : 24;
      text(start, 63, exhibit.title, 53);
      text(start, 89, 'Selected by ' + exhibit.author, 70);
      exhibit.entries.slice().reverse().slice(6 * pageNo, 6 * pageNo + 6).forEach((row, i) => {
        text(24, 130 + i * 27, stamp(row.at), 70, 105);
        text(135, 130 + i * 27, row.text);
      });
      if (exhibit.entries.length > 6) button(24, 307, pageNo ? 'Newer entries' : 'Earlier entries', () => turn(index, 1 - pageNo));
    }
    page(index, view.exhibits.length, turn);
  }
  show();
}

function open(api, state, screen, offset = 0, selected) {
  const f = folio(api, state, ({
    town: 'Hours & livelihoods', prices: 'The district ledger', legends: 'Legends of the workshop',
    museum: 'The gallery of keepsakes', personal: 'Your personal chronicle', guild: 'Guild chronicle',
    memorials: 'The memorial of returning souls', print: 'The travelling press',
    confirm: 'Public exhibition', withdraw: 'Withdraw from the public gallery',
    share: 'Share a memory', memorial: 'Public memorial',
    neighbours: 'Behind the counter', relief: 'Town hall   /   urgent orders', townhistory: 'The town chronicle',
    curator: 'Open your own museum', close: 'Close this exhibition', heirs: 'Family heirlooms',
    inherit: 'Pass on the original', titles: 'Titles earned in the world',
  })[screen], screen === 'titles');
  if (!f) return;
  const { actor, service, text, button, show, page, field } = f;
  const go = (key, index = 0, value) => open(api, state, key, index, value);
  const act = (request, to, index = 0) => {
    state.sendSystemMessage(service.record(actor, request));
    go(to, index);
  };
  if (screen === 'titles') {
    const query = typeof selected === 'string' ? selected : '';
    const titles = (actor._annals?.honours ?? []).filter(t => t.toLowerCase().includes(query));
    const total = Math.ceil(titles.length / 7);
    const index = Math.max(0, Math.min(offset, total - 1));
    text(24, 62, 'Your public title   /   ' + (actor._annals?.epithet || 'None'), 70);
    if (!titles.length) text(24, 118, query ? 'No matching titles.' : 'Win a fair, help resolve a crisis or create a masterwork.');
    const select = title => {
      state.sendSystemMessage(service.record(actor, { action: 'title', title }));
      go('titles', index, query);
    };
    titles.slice(index * 7, index * 7 + 7).forEach((title, i) => button(24, 95 + i * 30,
      (title === actor._annals?.epithet ? '* ' : '') + title, () => select(title)));
    button(24, 310, 'Remove title', () => select(null), 206);
    if (query) button(249, 310, 'Show all titles', () => go('titles'));
    else text(249, 310, 'Filter with [titles <word>', 70);
    page(index, total, i => go('titles', i, query));
  } else if (screen === 'heirs') {
    text(24, 60, selected.title, 53);
    text(24, 90, 'Choose an offline character on this account.', 70);
    const people = service.heirs(actor);
    if (!people.length) text(24, 135, 'There is no eligible heir on this account.');
    people.forEach((person, i) => button(24, 125 + 32 * i, person.name,
      () => go('inherit', offset, { ...selected, person })));
    button(24, 357, 'Back to item', () => go('legends', offset));
  } else if (screen === 'inherit') {
    text(24, 70, selected.title, 53);
    text(24, 114, 'Send this item permanently to ' + selected.person.name + '?');
    text(24, 146, 'Only plain items in the main backpack can be passed on.', 70);
    button(24, 224, 'Pass on the original', () => act({ action: 'inherit', serial: selected.serial,
      revision: selected.revision, heir: selected.person.serial }, 'legends'), 260);
    button(310, 224, 'Cancel', () => go('legends', offset));
  } else if (screen === 'curator' || screen === 'close') {
    const status = service.gallery(actor);
    const change = req => {
      state.sendSystemMessage(service.curate(actor, req));
      go('curator');
    };
    if (screen === 'close') {
      text(24, 88, 'Remove the display and release its lockdown?', 53);
      button(24, 147, 'Close museum', () => change({ action: 'close', serial: selected }), 230);
      button(258, 147, 'Cancel', () => go('curator'));
    } else {
      text(24, 63, 'Your public exhibits   /   ' + status.count + ' of 3', 53);
      if (status.venue) {
        const venue = status.venue;
        text(24, 110, venue.title + '    /    ' + venue.location.x + ', ' + venue.location.y);
        text(24, 141, 'Visitors can double-click the display. House access applies.', 70);
        button(24, 218, 'Close this exhibition', () => go('close', 0, venue.serial));
      } else if (!status.count) text(24, 108, 'Exhibit an item history from Items first.');
      else if (!status.eligible) text(24, 108, 'Stand inside a house that you own, outside design mode.');
      else {
        text(24, 109, 'Name your collection. Your display uses one lockdown.');
        text(24, 139, 'The display shows your current public exhibits.', 70);
        field(183, 1, 27);
        button(24, 237, 'Open my museum', fields => change({ action: 'open', house: status.house,
          title: fields.find(e => e.entryId === 1)?.text }));
      }
      if (status.stone) text(24, 300, 'Local memorial   /   ' + status.stone.x + ', ' + status.stone.y, 70);
      button(24, 348, 'Public gallery', () => go('museum'));
    }
  } else if (screen === 'neighbours' || screen === 'relief' || screen === 'townhistory') {
    const report = service.town(actor, selected);
    const { profile: p, town, order, road, chronicle } = report;
    const redirect = request => {
      state.sendSystemMessage(service.relief(actor, request));
      go(screen, 0, p?.serial);
    };
    if (screen === 'neighbours') {
      const r = p?.resident;
      if (!r) text(24, 72, 'The merchant is no longer nearby.');
      else {
        text(24, 58, p.name + '   /   House ' + r.family, 53);
        text(24, 85, 'Sibling   ' + (r.kin ?? 'Unknown') + '    /    Friend   ' + (r.friend ?? 'Unknown'));
        text(24, 115, r.coins + ' gold    /    ' + r.materialsUsed + ' raw materials used', 70);
        text(24, 143, 'Hunger  ' + r.hunger + ' / 100    /    Fatigue  ' + r.fatigue + ' / 100');
        text(24, 181, 'Recent memories', 53);
        if (!r.memories.length) text(24, 207, 'It has been a quiet day.');
        r.memories.slice(0, 4).forEach((m, i) => text(24, 207 + 25 * i, m.text));
        if (r.performance) button(24, 314, 'Raise a toast   /   +5 stamina', () => redirect({ action: 'toast', serial: p.serial }));
        else if (r.inn) text(24, 314, 'Return for the next song and share a toast.', 70);
      }
    } else if (screen === 'townhistory') {
      text(24, 58, town || 'On the road', 53);
      if (!chronicle.length) text(24, 98, 'The new volume awaits its first story.');
      const current = Math.max(0, Math.min(offset, Math.ceil(chronicle.length / 4) - 1));
      chronicle.slice(current * 4, current * 4 + 4).forEach((r, i) => {
        text(24, 87 + 54 * i, stamp(r.at) + '  ' + new Date(r.at).toISOString().slice(11, 16) + ' UTC', 70);
        text(24, 111 + 54 * i, r.text);
      });
      page(current, Math.ceil(chronicle.length / 4), i => go('townhistory', i), 310);
    } else {
      text(24, 58, town || 'On the road', 53);
      if (!order) text(24, 90, p ? 'No emergency orders today.' : 'Approach a merchant to ask for a work order.');
      else {
        text(24, 90, order.title, 53);
        text(24, 118, order.delivered + ' / ' + order.target + ' ' + order.resource + '   /   ' +
          Math.max(0, Math.ceil((order.until - Date.now()) / 60_000)) + ' min remaining');
        if (!p.near) text(24, 150, 'Come within three paces of ' + p.name + '.');
        else if (!order.stack) text(24, 150, 'Put five ' + order.resource + ' in the top of your pack.');
        else button(24, 150, 'Deliver five ' + order.resource, () => redirect(order));
      }
      text(24, 202, 'The post road   /   Trammel', 53);
      if (road) {
        for (const [i, rider] of [road, report.freight].entries()) {
          if (!rider) continue;
          const task = rider.delay ? 'delayed' : i ? rider.cargo ?? 'papers' : 'news';
          text(24, 230 + i * 27, (i ? 'Tomas' : 'Alys') + '  /  ' + rider.x + ', ' + rider.y + ' to ' +
            rider.to + '   /   ' + rider.progress + '%   /   ' + task, i ? 70 : 0x481);
        }
      } else text(24, 230, 'The road is quiet.');
      button(24, 307, 'Public chronicle', () => go('townhistory'));
    }
    button(24, 358, 'Merchant', () => go('town', 0, p?.serial), 190);
    button(254, 358, screen === 'relief' ? 'Refresh' : 'Town hall', () => go('relief', 0, p?.serial));
  } else if (screen === 'town' || screen === 'prices') {
    const report = service.town(actor, selected);
    const { town, profile: p, merchants, news } = report;
    text(24, 58, (town ?? 'On the road') + '  |  ' + clock(report.hour) + ' local time', 70, 315);
    button(365, 58, screen === 'town' ? 'Market news' : 'Merchants', () => go(screen === 'town' ? 'prices' : 'town'));
    if (screen === 'prices') {
      if (!town) text(24, 100, 'Visit a port to see local reserves and levies.');
      else {
        text(24, 97, 'Materials', 53, 174);
        text(201, 97, 'Reserve', 53, 106);
        text(314, 97, 'Levy', 53, 80);
        text(417, 97, 'Restocking', 53);
        report.markets.forEach((row, i) => {
          const y = 125 + 24 * i;
          text(24, y, row.resource, 1153, 174);
          text(201, y, row.stock + '/' + row.capacity, 1153, 106);
          text(314, y, '+' + row.pricePct + '%', row.pricePct ? 53 : 70, 80);
          text(417, y, row.restockPct + '%');
        });
      }
      text(24, 262, 'Caravans and reports', 53);
      if (!news.length) text(24, 290, 'The roads are quiet.');
      news.forEach((r, i) => text(24, 290 + i * 24, r.text));
    } else if (!p) {
      text(24, 106, 'Stand within ten paces of a town artisan to view their routine.');
      text(24, 139, 'Try a blacksmith, mage, tailor, carpenter or provisioner.');
      text(24, 203, 'Markets serve the Seven Ports on Trammel and Green Acres.', 70);
      button(24, 319, 'Look again', () => go('town'), 188);
      button(246, 319, 'Town hall', () => go('relief'));
    } else {
      text(24, 95, p.name + '   /   ' + p.kind + '   /   ' + p.relation, 53);
      text(24, 125, p.activity + '   /   destination ' + p.destination.x + ', ' + p.destination.y);
      text(24, 149, p.reason);
      text(24, 174, 'Next shift    ' + p.next, 70);
      text(24, 218, p.stock + '/' + p.capacity + ' ' + p.resource + '   /   your shortage levy +' + p.levy + '%', 53);
      text(24, 245, 'Supply ' + p.quantity + ' ' + p.resource + ' for trust. One plain stack in your pack.');
      if (!p.near) text(24, 275, 'Stand within three paces and in sight of the merchant.', 70);
      else if (!p.stack) text(24, 275, 'No matching stack. Place the goods at the top of your pack.', 70);
      else if (p.stock > p.capacity - p.quantity) text(24, 275, 'The warehouse is full.', 70);
      else button(24, 275, 'Donate ' + p.quantity + ' ' + p.resource, () => {
        state.sendSystemMessage(service.deliver(actor, p));
        go('town', 0, p.serial);
      });
      const current = merchants.findIndex(m => m.serial === p.serial);
      page(current, merchants.length, i => go('town', 0, merchants[i].serial), 353);
      button(24, 316, 'Check again', () => go('town', 0, p.serial), 164);
      button(191, 316, p.resident.performance ? 'Inn toast' : 'Household', () => go('neighbours', 0, p.serial), 164);
      button(358, 316, report.order ? 'Relief order' : 'Town hall', () => go('relief', 0, p.serial));
    }
  } else if (screen === 'legends' || screen === 'museum') {
    const mine = screen === 'legends';
    const rows = mine ? service.inventory(actor) : service.archives(actor, 'museum');
    const index = Math.max(0, Math.min(offset, rows.length - 1));
    const r = rows[index];
    if (!r) {
      text(24, 95, mine ? 'Carry a non-stackable keepsake in your pack or wear it.' : 'No exhibits yet. Publish an item history from Items.');
    } else {
      const start = f.preview(r.art, r.hue) ? 86 : 24;
      text(start, 59, r.title, 53, (r.entries.length > 6 ? 390 : 548) - start);
      text(start, 85, (mine ? 'Item ' + r.serial.toString(16).toUpperCase() : 'Curated by ' + r.author)
        + (r.generation ? '  /  Generation ' + (r.generation + 1) : '') + (r.signature ? '  /  ' + r.signature : ''), 70);
      if (!r.entries.length) {
        text(24, 140, 'Start its history and carry it into the world.');
        text(24, 166, 'Keepers, masterworks, triumphs and recoveries stay with it.');
      }
      const first = selected === 6 && r.entries.length > 6 ? 6 : 0;
      r.entries.slice().reverse().slice(first, first + 6).forEach((e, i) => {
        text(24, 120 + i * 25, stamp(e.at), 70, 102);
        text(135, 120 + i * 25, e.text);
      });
      if (first) button(399, 58, 'Newer', () => go(screen, index));
      else if (r.entries.length > 6) button(399, 58, 'Earlier', () => go(screen, index, 6));
      if (mine) {
        if (!r.entries.length) button(24, 285, 'Begin history', () => {
          state.sendSystemMessage(service.record(actor, { action: 'start', ...r }));
          go('legends', service.inventory(actor).findIndex(i => i.serial === r.serial));
        });
        else {
          button(24, 285, 'Exhibit in gallery', () => go('confirm', index, r), 242);
          button(268, 285, 'Pass to an heir', () => go('heirs', index, r));
        }
      }
      page(index, rows.length, i => go(screen, i));
    }
    if (!mine) {
      button(24, 280, 'My own museum', () => go('curator'));
      button(24, 318, 'Memorials', () => go('memorials'), 209);
      button(247, 318, 'Withdraw my exhibits', () => go('withdraw'));
    }
  } else if (screen === 'confirm' || screen === 'withdraw' || screen === 'share' || screen === 'memorial') {
    const [copy, action, dest] = {
      confirm: ['Your name and the whole item history will be public.', 'exhibit', 'museum'],
      withdraw: ['Remove all your public exhibits and memorial.', 'withdraw', 'museum'],
      share: ['Share this record with all current guild members.', 'guild', 'guild'],
      memorial: ['Put your name and date of death on the public memorial.', 'memorial', 'memorials'],
    }[screen];
    text(24, 94, copy, 53);
    text(24, 135, selected?.text ?? selected?.title ?? '');
    button(24, 235, 'Confirm', () => act({ ...selected, action }, dest), 211);
    button(248, 235, 'Cancel', () => go(screen === 'confirm' ? 'legends' : screen === 'withdraw' ? 'museum' : 'personal', offset));
  } else if (screen === 'print') {
    text(24, 62, 'Print a signed, tradeable newspaper for one blank scroll.', 70);
    text(24, 98, 'Headline', 53);
    field(124, 1, 28);
    text(24, 169, 'Article   /   three lines, 60 characters each', 53);
    for (let i = 0; i < 3; i++) field(195 + i * 37, i + 2, 60);
    text(24, 315, 'Recent port dispatches are included automatically.', 70);
    button(24, 352, 'Print one edition', fields => {
      const value = id => fields.find(e => e.entryId === id)?.text?.trim() ?? '';
      act({ action: 'print', title: value(1), article: [2,3,4].map(value).join(' ') }, 'personal');
    });
  } else {
    const rows = service.archives(actor, screen);
    const pages = Math.ceil(rows.length / 4);
    const index = Math.max(0, Math.min(offset, pages - 1));
    if (!rows.length) text(24, 100, screen === 'guild' ? 'No entries for your current guild.' : 'No recorded events yet.');
    rows.slice(index * 4, index * 4 + 4).forEach((r, i) => {
      const y = 56 + 62 * i;
      text(24, y, stamp(r.at), 70, 120);
      text(24, y + 26, r.text);
      if (screen === 'personal') {
        button(167, y, 'Share to guild', () => go('share', index, r), 180);
        if (r.text === 'Passed into the spirit world.') button(358, y, 'Memorial', () => go('memorial', index, r));
      }
    });
    if (screen === 'guild') button(24, 316, 'Bind book / 1 scroll', () => act({ action: 'guildbook' }, 'guild'), 215);
    else button(24, 316, 'Guild chronicle', () => go('guild'), 215);
    button(244, 316, 'Memorials', () => go('memorials'), 152);
    button(400, 316, 'Titles', () => go('titles'));
    page(index, pages, i => go(screen, i));
  }
  show();
}

export default function register(api) {
  const commands = [
    ['titles', 'titles', 'Choose an earned title, optionally filtering by part of its name.'],
    ['herald', 'herald', 'Read live dispatches and post a signed notice for the next 24 hours.'],
    ['townlife', 'town', 'Visit a merchant, see their routine, help the workshop or read market news.'],
    ['legends', 'legends', 'Record a keepsake, or use [legends <serial> for a worn or carried item.'],
    ['museum', 'museum', 'Browse the public gallery and memorials.'],
    ['guildchronicle', 'guild', 'Read entries shared with your guild.'],
    ['gazette', 'print', 'Print a newspaper with local news on a blank scroll.'],
  ];
  for (const [command, key, description] of commands) {
    api.commands.register({ name: command, access: 'Player', help: '[' + command + ' — ' + description,
      run: ({ state }, args = []) => {
        if (key === 'titles') return open(api, state, 'titles', 0, args.join(' ').slice(0, 64).trim().toLowerCase());
        if (key === 'herald') return api.systems.herald.open(state, api.gumps);
        if (key !== 'legends' || !args.length) return open(api, state, key);
        const serial = Number(args[0]);
        const index = Number.isSafeInteger(serial) && serial > 0 && args.length === 1 && state.mobile
          ? api.systems.livingWorld.inventory(state.mobile).findIndex(row => row.serial === serial) : -1;
        if (index < 0) return state.sendSystemMessage('Wear or carry a non-stackable keepsake to read its history.');
        return open(api, state, key, index);
      } });
  }
  return () => { for (const [name] of commands) api.commands.unregister(name); };
}
