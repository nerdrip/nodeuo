import { hasAccess } from '../net/commands.js';
import { fieldSheet } from './field-sheet.js';

const day = 86_400_000;
const sections = ['Trade', 'Help wanted', 'Bounty', 'Guild'];
const clean = (v) =>
  String(v ?? '')
    .normalize('NFC')
    .replace(/[<>{}\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();

// Live stories come from existing market and scenario events.
export function createHerald(world, clock = Date.now) {
  const ledger = () => (world._livingWorld ??= { version: 1, markets: {}, shipments: [], news: [] });
  const recentlyPublished = new WeakMap();
  const dirty = () => world.mutationJournal?.markMetaDirty?.();
  function entries() {
    const now = clock();
    return (world._livingWorld?.advertisements ?? []).filter((a) => a.at > now - day);
  }
  function stories() {
    const list = [];
    for (const row of world._livingWorld?.news ?? []) {
      const match = list.find((r) => r.at === row.at && r.text === row.text);
      if (match) match.town += ' · ' + row.town;
      else list.push({ ...row });
    }
    return list;
  }
  function publish(actor, section, copy) {
    const now = clock(),
      text = clean(copy),
      owner = actor?.serial;
    if (!owner || !actor.isPlayer || !sections.includes(section) || text.length < 5 || text.length > 52)
      return 'Use 5 to 52 characters and choose a section.';
    const active = entries();
    if (recentlyPublished.get(actor) > now || active.some((a) => a.owner === owner && a.at > now - 300000))
      return 'Wait five minutes before replacing your notice.';
    if (active.length >= 80 && !active.some((a) => a.owner === owner)) return 'The noticeboard is full.';
    recentlyPublished.set(actor, now + 300000);
    ledger().advertisements = [
      { owner, text, by: clean(actor.name).slice(0, 24), section, at: now },
      ...active.filter((a) => a.owner !== owner),
    ];
    dirty();
    return '';
  }
  function withdraw(state, row) {
    if (state.mobile.serial !== row.owner && !hasAccess(state.account?.accessLevel, 'GM')) return;
    const list = entries();
    if (!list.includes(row)) return;
    ledger().advertisements = list.filter((a) => a !== row);
    dirty();
  }
  function open(state, gumps, page = 'dispatch', start = 0, message = '') {
    const actor = state.mobile;
    if (!actor || actor.client !== state) return;
    const ads = page === 'ads',
      form = page === 'write';
    const list = ads ? entries() : stories();
    const size = ads ? 3 : 4,
      last = Math.max(0, Math.ceil(list.length / size) - 1),
      index = Math.min(last, Math.max(0, start));
    const { button, text, entry, show } = fieldSheet(
      gumps,
      state,
      0x48455244,
      'The Britannian Herald',
      new Date(clock()).toISOString().slice(0, 10) +
        '   ·   ' +
        (form ? 'Post a notice' : ads ? 'Classifieds' : 'Dispatches from the realm'),
    );
    const go = (next = page, i = 0, msg = '') => open(state, gumps, next, i, msg);
    if (page === 'story') {
      const story = message;
      text(24, 93, clean(story.town), 53);
      text(24, 121, new Date(story.at).toISOString().slice(0, 16).replace('T', ' ') + ' UTC', 70);
      const lines = clean(story.text).match(/.{1,46}(?:\s+|$)|.{1,46}/gu) ?? [];
      lines.slice(0, 6).forEach((line, i) => text(24, 163 + i * 26, line));
      button(6, 24, 342, 'Back to dispatches', () => go('dispatch', index));
    } else if (form) {
      text(24, 98, 'One public notice per character, signed with your name.', 53);
      text(24, 130, 'A new notice replaces the last one. Notices expire in 24 hours.');
      text(24, 160, 'Classifieds are announcements. No gold or items change hands.');
      entry(201, 52);
      sections.forEach((s, i) =>
        button(10 + i, 24 + (i % 2) * 260, 251 + Math.floor(i / 2) * 38, s, (copy) => {
          const err = publish(actor, s, copy);
          go(err ? 'write' : 'ads', 0, err);
        }),
      );
      text(24, 343, message || 'Choose a section to publish.', 70);
    } else {
      list.slice(index * size, index * size + size).forEach((r, i) => {
        const y = 88 + i * (ads ? 77 : 58);
        text(
          24,
          y,
          (ads ? r.section + '  /  ' + r.by : clean(r.town)) +
            '    ·    ' +
            new Date(r.at).toISOString().slice(5, 16).replace('T', ' ') +
            ' UTC',
          53,
          390,
        );
        text(24, y + 24, clean(r.text));
        if (!ads) button(20 + i, 441, y, 'Read', () => go('story', index, r), 99);
        if (ads && (r.owner === actor.serial || hasAccess(state.account?.accessLevel, 'GM')))
          button(
            30 + i,
            425,
            y,
            'Remove',
            () => {
              withdraw(state, r);
              go('ads', index);
            },
            123,
          );
      });
      if (!list.length)
        text(
          24,
          124,
          ads
            ? 'Use Write to place the first notice.'
            : 'The presses are quiet. Local events will appear here.',
        );
      if (index) button(4, 24, 342, 'Previous', () => go(page, index - 1), 160);
      text(231, 342, index + 1 + '   /   ' + (last + 1), 70, 105);
      if (index < last) button(5, 401, 342, 'Next', () => go(page, index + 1), 140);
    }
    ['Dispatches', 'Notices', 'Write'].forEach((name, i) =>
      button(i + 1, 24 + i * 175, 388, name, () => go(['dispatch', 'ads', 'write'][i]), 171),
    );
    show('server:britannian-herald');
  }
  return { open, publish, entries };
}
