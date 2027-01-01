import { defineScript } from '../../_script.js';
import { enabled, venturePage } from '../system/_venture-page.js';
import { chapters, createOaths, medals, scorecard, trials } from './oaths-ledger.js';

function open(api, desk, state, page = 'book', selection) {
  const actor = state.mobile;
  if (!desk.online(actor) || actor.client !== state) return;
  const score = scorecard(actor);
  const active = score.trial;
  const go = (key, value) => open(api, desk, state, key, value);
  const panel = (section, heading, caption) =>
    venturePage(api, state, 'oaths', 'OATHS   /   ' + section, heading, caption);
  const select = trial => {
    const changed = desk.choose(actor, trial, score.revision);
    state.sendSystemMessage(!changed ? 'The book changed. Choose again outside a turn battle.'
      : trial ? 'Oath sworn: ' + trial.name + '.' : 'Oath released. Your seals remain.');
    go('book');
  };
  let f;
  if (page === 'detail') {
    const trial = selection;
    const proof = score.proofs[trial.id];
    f = panel(chapters[trial.chapter].toUpperCase(), trial.name, proof ? 'Sealed' :
      active === trial ? 'Your current oath' : 'Read the terms before you swear.');
    f.line(0, trial.task, 53);
    f.line(1, trial.hint);
    if (proof) {
      f.line(3, proof.mode + '   /   ' + new Date(proof.at).toISOString().slice(0, 10) + ' UTC', 70);
      f.line(4, 'Personal damage: ' + proof.damage + '   /   Foe maximum HP: ' + proof.max);
      f.line(5, 'Damage events: ' + proof.hits + '   /   Last blow: ' + proof.finish);
    } else {
      f.line(3, 'Wild foe, at least 20 maximum HP. Personally deal 25% or more.');
      f.line(4, trial.id === 'pack' ? 'You or a tamed companion must finish.'
        : trial.id === 'summon' ? 'Your summon must finish.' : 'Land the last blow yourself.');
      if (active && active !== trial) f.line(5, 'Swearing replaces ' + active.name + ' and its current attempt.', 53);
      if (active === trial) f.action(0, 'Release oath', () => select(null));
      else f.action(0, active ? 'Replace current oath' : 'Swear this oath', () => select(trial));
    }
    f.action(1, 'Back to chapter', () => go('chapter', trial.chapter));
  } else if (page === 'chapter') {
    const i = selection;
    f = panel('CHAPTER ' + (i + 1), chapters[i], score.byChapter[i] + ' / 4 sealed   |   Choose a trial to read its terms.');
    trials.filter(t => t.chapter === i).forEach((t, n) => {
      f.button(28, 148 + n * 68, t.name + (score.proofs[t.id] ? '   /   Sealed' : active === t ? '   /   Sworn' : ''),
        () => go('detail', t), 540);
      f.text(62, 177 + n * 68, t.task);
    });
  } else if (page === 'titles') {
    const worn = actor._annals?.epithet;
    f = panel('HONOURS', 'The salt line', 'On display: ' + (worn || 'No title'));
    medals.forEach(([title, rule, met], i) => {
      f.line(i * 2, title + '   /   ' + (met(score) ? 'Earned' : 'Locked'), 53);
      f.line(i * 2 + 1, rule);
      if (actor._annals?.honours?.includes(title) && api.systems?.livingWorld?.record) {
        f.action(i, title === worn ? 'Put away title' : 'Wear ' + title, () => {
          if (!desk.online(actor) || actor.client !== state) return;
          if (actor._annals?.epithet === worn) {
            state.sendSystemMessage(api.systems.livingWorld.record(actor, {
              action: 'title', title: title === worn ? null : title,
            }));
          }
          go('titles');
        });
      }
    });
  } else if (page === 'rules') {
    f = panel('RULES', 'Terms of the watch', 'No fees. No gold. No changes to damage or loot.');
    f.line(0, 'Swear before fighting. Only your next eligible win can seal it.');
    f.line(1, 'One wild foe, 20+ max HP. Deal at least 25% of that HP yourself.');
    f.line(2, 'Finish it yourself unless the oath names a companion.');
    f.line(3, 'No players, owned creatures, vendors or arena combat.');
    f.line(4, 'Stay within 18 tiles. A two-minute gap clears fight evidence.');
    f.line(5, 'Reconnecting keeps your oath and seals, but starts a fresh attempt.');
    if (active) f.action(0, 'Review sworn oath', () => go('detail', active));
  } else {
    f = panel('FIVE WATCHES', active?.name ?? 'The Salt Oaths',
      score.total + ' / ' + trials.length + ' sealed   |   ' + (active ? 'Sworn' : 'Choose any chapter'));
    if (active) {
      f.line(0, active.task, 53);
      f.line(1, active.hint);
      const last = desk.last(actor);
      f.line(3, last ? 'Last attempt   /   Try again' : 'A single victory can seal this oath.', 70);
      f.line(4, last ?? 'The oath stays active after a defeat.');
    } else {
      f.line(0, 'Five watches keep the harbour. Each offers four trials.', 53);
      f.line(1, 'Choose one before battle. Switch freely between fights.');
      f.line(3, 'Fight in real time or in a negotiated turn encounter.');
      f.line(4, 'Earn titles and keep a record of each first victory.', 70);
    }
    chapters.forEach((name, i) => f.action(i, name + '   /   ' + score.byChapter[i] + ' of 4',
      () => go('chapter', i)));
    if (active) f.action(5, 'Review or release', () => go('detail', active));
  }
  f.nav(0, 'Oaths', () => go('book'));
  f.nav(1, 'Honours', () => go('titles'));
  f.nav(2, 'Rules', () => go('rules'));
  if (page === 'chapter') f.nav(3, 'Next', () => go('chapter', (selection + 1) % chapters.length));
  f.send();
}

export default function register(api) {
  const desk = createOaths(api);
  return defineScript({
    commands: [{
      name: 'oaths', access: 'Player', help: '[oaths — swear an optional PvE challenge and review your victories.',
      run({ state }) {
        if (!state?.mobile) return;
        if (!enabled(state, 'oaths')) return state.sendSystemMessage('Oaths are disabled on this shard.');
        if (!desk.online(state.mobile)) return state.sendSystemMessage('Visit the oath book alive and outside the arena.');
        open(api, desk, state);
      },
    }],
    events: desk.events,
    dispose: () => desk.close,
  })(api);
}
