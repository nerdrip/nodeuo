import { circle, pick, shuffle } from './_circle.js';

const marks = [['Ivory','Onyx'], ['Wing','Horn'], ['Moon','Sun']];
export const masks = Array.from({ length: 8 }, (_, code) =>
  marks.map((pair, i) => pair[code >> i & 1]).join(' '));
const cast = ['Gull', 'Finch', 'Reed', 'Hare', 'Otter', 'Pike'];
const black = ['First case', 'Blackout'];
const mark = (g, i) => marks[i][g.code >> i & 1];
const statements = (g, p, lie) => marks[p.trait][(g.code >> p.trait & 1) ^ Number(lie)];
const nickname = p => p.mask + (p.bot ? ' *' : '');
const facts = (g, p) => p.claim === 'Fog' ? 'Silence' : p.claim === mark(g,p.trait) ? 'Truth' : 'False';
const plot = ['The ferryman lost his brass eye.', 'Someone stole the last hour of dawn.',
  'A mirror has been robbed of its reflection.', 'An actor left the stage without a shadow.'];

export function deal(players, mode) {
  const people = players.slice();
  while (people.length < 4) people.push({ bot: true, name: 'Understudy' });
  const forger = pick(players.length === 1 ? people.slice(1) : people);
  const names = shuffle(cast);
  const traits = shuffle([0,1,2]);
  const g = { people, forger, mode, incident: pick(plot), code: Math.floor(Math.random() * 8), phase: 'testimony' };
  let n = 0;
  for (const p of people) {
    p.mask = names.pop();
    p.trait = p === forger ? pick(traits) : traits[n++ % 3];
    if (p.bot) p.claim = statements(g,p,p === forger);
  }
  g.people = shuffle(people);
  // A parity clue uses the disputed trait and a second one. In a solo
  // blackout it resolves the conflicting depositions without an audit.
  const a = forger.trait, b = pick(traits.filter(i => i !== a));
  const pair = shuffle([a,b]);
  g.riddle = pair.map(i => marks[i][1]).join(' and ') + '    /    ' +
    (((g.code >> a) ^ (g.code >> b)) & 1 ? 'exactly one' : 'both or neither');
  return g;
}

function resolve(g, players, finish) {
  const guild = players.filter(p => p !== g.forger);
  const thief = guild.filter(p => p.verdict === g.code).length;
  const exposed = guild.filter(p => p.suspect === g.forger).length;
  const match = 2 * thief > guild.length;
  const caught = 2 * exposed > guild.length;
  g.public = 'Mask ' + thief + '/' + guild.length + '    ·    Accomplice ' + exposed + '/' + guild.length;
  const victor = match || (thief * 2 === guild.length && caught);
  finish(victor ? 'The guild recovers the prize' : 'The forger slips away', p => {
    const spy = p === g.forger;
    const win = spy !== victor;
    const perfect = !spy && p.verdict === g.code && p.suspect === g.forger;
    const clean = spy && exposed === 0;
    const score = (win ? 50 + g.mode * 20 : 0) +
      (spy ? 20 * Number(!caught) + 10 * Number(clean) :
        20 * Number(p.verdict === g.code) + 10 * Number(p.suspect === g.forger)) + (p.audit ? 0 : 10);
    p.personal = (win ? 'Won' : 'Lost') + '    /    ' + score + ' points';
    return { win, score,
      title: win && clean ? 'Shadow at the Feast' : win && perfect && g.mode ? 'Reader of Ash' : null,
      extra(log) {
        log.perfect = (log.perfect ?? 0) + Number(perfect);
        log.fooled = (log.fooled ?? 0) + Number(win && clean);
        if (win) log.album = (log.album ?? 0) | 1 << g.code;
      } };
  });
}

function draw({ g, me, players, page, screen, finish, result, step }) {
  const spy = me === g.forger;
  const pending = players.filter(p => !p.locked).length;
  const card = (name, title, caption) => page(name, title, me.mask + '   /   ' + caption);
  function lock() {
    me.locked = true;
    if (players.some(p => !p.locked)) return;
    if (g.phase === 'testimony') {
      g.phase = 'verdict';
      for (const p of players) p.locked = false;
      step();
    } else resolve(g,players,finish);
  }
  if (g.verdict) {
    const p = card('CURTAIN', g.verdict, me.personal);
    p.line(0, 'Stolen mask    /    ' + masks[g.code], 53);
    p.line(1, 'Accomplice    /    ' + nickname(g.forger) + '   ·   ' + g.forger.name);
    p.line(2, g.public);
    p.line(3, 'Only guild ballots count. Personal votes stay sealed.');
    p.line(4, 'Names and the truth behind each claim are now public.');
    if (screen === 'truth') {
      const after = card('UNMASKING', 'The company', 'Truth behind the testimony');
      g.people.forEach((s,i) => after.line(i, s.mask + ' / ' + s.name + ' / ' + s.claim + ' / ' + facts(g,s)));
      after.act(0, 'Verdict', () => 'main');
      return after.done();
    }
    p.act(0, 'Unmask the company', () => 'truth');
    return result(p);
  }
  if (g.phase === 'testimony') {
    const p = card('BACKSTAGE', 'The Ninth Mask', spy ? 'FORGER   /   Hide the mask' : 'GUILD   /   Catch the thief');
    p.line(0, g.incident, 53);
    p.line(1, 'Your clue   /   ' + mark(g,me.trait) + (spy ? '   ·   Thief   /   ' + masks[g.code] : ''));
    p.line(2, spy ? 'Lie, tell the truth or remain silent. Guild votes decide.'
      : 'Tell the truth or keep your clue secret until the trial.');
    p.line(3, 'Your public alias is ' + me.mask + '. Other names stay hidden.');
    p.line(4, me.locked ? 'Sealed. Refresh when everyone has testified.' : 'Pick a claim, then seal your statement.', 70);
    p.line(5, 'Your claim   /   ' + (me.claim ?? 'None') + '   ·   Still waiting   ' + pending);
    if (!me.locked) {
      p.act(0, 'Tell the truth', () => { me.claim = mark(g,me.trait); });
      if (spy) p.act(1, 'Invert my clue', () => { me.claim = statements(g,me,true); });
      p.act(2, 'Stay silent', () => { me.claim = 'Fog'; });
      if (me.claim) p.act(3, 'Seal testimony', lock);
    }
    return p.done();
  }
  if (screen === 'evidence') {
    const p = card('EVIDENCE', 'Testimony', '* Understudy   /   Fog means silence');
    g.people.forEach((s,i) => p.line(i, nickname(s) + '   ·   ' + s.claim + (s.call ?
      '    /    ' + s.call.kind + ' ' + s.call.target.mask : '') + (s === me.audit ? '   /   ' + facts(g,s) : ''),
    s === me ? 53 : 1153));
    if (!me.locked) {
      if (!me.audit && !g.mode) p.act(0, 'Private audit', () => 'audit');
      if (!me.call) {
        p.act(2, 'Back a witness', () => 'Backs');
        p.act(3, 'Challenge a claim', () => 'Doubts');
      }
    }
    p.act(6, 'Return to trial', () => 'main');
    return p.done();
  }
  if (['audit','Backs','Doubts','suspect'].includes(screen) && !me.locked) {
    const suspect = screen === 'suspect';
    const p = card('INQUIRY', ({ audit:'Audit one claim', Backs:'Back a witness', Doubts:'Challenge a witness',
      suspect:'Name the forger' })[screen], suspect ? 'Private ballot' : screen === 'audit' ? 'Only you see the result' : 'Public and final');
    p.line(0, 'Your alias   /   ' + me.mask);
    g.people.filter(s => s !== me && (screen !== 'audit' || s.claim !== 'Fog')).forEach((s,i) =>
      p.act(i, nickname(s) + ' / ' + s.claim, () => {
        if (suspect) { me.suspect = s; return 'main'; }
        if (screen === 'audit') {
          if (!me.audit && !g.mode) me.audit = s;
        } else if (!me.call) me.call = { kind: screen, target: s };
        return 'evidence';
      }));
    p.act(6, 'Back to evidence', () => 'evidence');
    return p.done();
  }
  if (screen === 'mask' && !me.locked && !spy) {
    const p = card('BALLOT', 'Which mask was stolen?', 'Your clue   /   ' + mark(g,me.trait));
    p.line(0, 'Pick one colour, one crest and one sky sign.', 53);
    p.line(1, 'Ivory or Onyx    /    Wing or Horn    /    Moon or Sun');
    if (g.mode) p.line(3, g.riddle);
    masks.forEach((mask,i) => p.act(i, mask, () => { me.verdict = i; }));
    return p.done();
  }
  const p = card('TRIAL', 'The hall of mirrors', spy ? 'Forger   /   ' + masks[g.code] : 'Guild    /    Your clue   ' + mark(g,me.trait));
  p.line(0, g.mode ? 'Blackout clue   /   ' + g.riddle : me.audit
    ? 'Private audit   /   ' + me.audit.mask + '   /   ' + facts(g,me.audit) : 'Open Evidence to audit one witness privately.', 53);
  p.line(1, 'Read all claims and discuss in party chat before sealing.');
  p.line(2, spy ? 'You may back or challenge one claim under Evidence.' : 'Mask   /   ' + (masks[me.verdict] ?? 'Undecided'));
  p.line(3, spy ? 'Your job is to mislead the guild.' : 'Forger   /   ' + (me.suspect?.mask ?? 'Undecided'));
  p.line(4, 'Unsealed   /   ' + pending + (me.locked ? '    ·    Refresh after the others answer.' : ''));
  p.act(0, 'Evidence', () => 'evidence');
  if (!me.locked) {
    if (!spy) {
      p.act(2, 'Choose stolen mask', () => 'mask');
      p.act(3, 'Name the forger', () => 'suspect');
    }
    if (spy || (me.suspect && me.verdict != null)) p.act(1, spy ? 'Slip away' : 'Seal verdict', lock);
  }
  p.act(4, 'Read the rules', () => 'rules');
  p.done();
}

export default function register(api) {
  return circle(api, { key:'masque', title:'The Ninth Mask', modes:black, start:deal, draw,
    intro:['Solve a theft among masked witnesses.', 'One forger lies among the guild. Who can you trust?',
      'Blackout replaces the private audit with a double clue.'],
    rules:[
      ['Each public alias hides one actor. One actor is a forger.', 'Up to three understudies (*) fill the empty chairs.',
        'Each guild member sees one true feature of the mask.', 'The forger knows the mask and may invert one feature.',
        'Choose a claim. Fog means silence. Seal it when ready.', 'Refresh after each phase. In solo the forger is a bot.'],
      ['Guild bots always tell the truth. A bot forger always lies.', 'Audit one claim privately or use the Blackout clue.',
        'Back or challenge someone in public. This can be a bluff.', 'Choose the mask and the forger. Seal both guesses.',
        'A majority of guild players must guess the mask.', 'On a tie the guild also needs a majority naming the spy.'],
    ],
    records(p,log,screen) {
      if (screen === 'album') {
        p.line(0, 'Masks claimed in victorious games', 53);
        const owned = masks.map((s,i) => log.album & 1 << i ? s : 'Unknown');
        for (let i=0; i<4; i++) p.line(i+1, owned[i*2] + '    /    ' + owned[i*2+1]);
        p.act(0, 'Record book', () => 'records');
        return;
      }
      p.line(0, 'Cases with both guesses right    /    ' + (log.perfect ?? 0));
      p.line(1, 'Escapes with no votes against you    /    ' + (log.fooled ?? 0));
      p.line(2, 'Recovered masks and trophies    /    ' + masks.filter((_,i) => log.album & 1 << i).length + ' of 8');
      p.line(3, 'Both guesses right in a Blackout win    /    Reader of Ash');
      p.line(4, 'Escape without suspicion    /    Shadow at the Feast');
      p.act(0, 'See my collection', () => 'album');
    },
  });
}
