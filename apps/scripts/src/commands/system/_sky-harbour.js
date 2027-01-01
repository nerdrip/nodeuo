import { awardTitle, dispatchFromPage, enabled, venturePage } from './_venture-page.js';

export const voyages = [
  ['prospect', 'Prospect', 'Read the fault and return with a fossil.'],
  ['orchard', 'Orchard', 'Tend a seedling until the first harvest.'],
  ['convoy', 'Convoy', 'Deliver a shipment to a merchant.'],
  ['masque', 'Masque', 'Unmask the thief at the tavern.'],
  ['lifeline', 'Lifeline', 'Bring stranded travellers home.'],
  ['fair', 'Fair', 'Win a fair on the festival grounds.'],
  ['orrery', 'Orrery', 'Bring a skyship back to B2.'],
  ['deepways', 'Deepways', 'Open the sun gate and escape.'],
  ['vigil', 'Vigil', 'Survive the last wave at the gate.'],
];
const chapters = [
  ['Common ground','A fossil holds a spring. The orchard blooms under snow.','Orchard of Stone'],
  ['Lantern folk','The thief admits she stole the flood to save a village.','Festival Marshal'],
  ['After dusk','The wolves sleep beneath the ship. Their eyes are stars.','Pilot of Shadows'],
  ['Nine windows','A tenth window opens. You see the harbour from above.','Keeper of Nine Windows'],
];
const passed = (actor, i) => {
  const b = actor._annals?.[voyages[i][0]];
  return Number(i < 3 ? b?.completed : b?.wins) > 0;
};
const clear = (actor, i) => voyages.every((_,j) => i !== 3 && Math.floor(j/3) !== i || passed(actor,j));

export function harbour(api, state, home, screen = 'ports', chapter = 0, missing = false) {
  const who = state.mobile;
  const go = (...args) => () => harbour(api,state,home,...args);
  const available = i => enabled(state,voyages[i][0]) && api.commands.commands.get(voyages[i][0])?.access === 'Player';
  const launch = i => () => {
    if (available(i)) dispatchFromPage(api,state,voyages[i][0]);
    else go()();
  };
  const page = (section, title, caption) =>
    venturePage(api,state,'ventures','VENTURE ATLAS   /   ' + section, title, caption);
  const pins = who._annals?.ventures ?? {};
  const selected = voyages.findIndex(([id]) => id === pins.focus);
  const progress = voyages.filter((_,i) => passed(who,i)).length;
  if (screen === 'cup') {
    const p = page('PASSPORT','Night Cup','Set one personal best in each game below.');
    const total = () => voyages.slice(6).reduce((sum,[key])=>sum + (who._annals?.[key]?.best ?? 0),0);
    const ready = () => clear(who,2) && total() >= 1200;
    p.line(0,'Combined personal best    ' + total() + ' / 1200 points',53);
    p.line(1,'Win all three and reach 1200 to claim the cup.');
    voyages.slice(6).forEach(([key,name],j)=>{
      const b = who._annals?.[key];
      const last = b?.history?.[0]?.points ?? 0;
      p.line(j+3, name + '    /    Best ' + (b?.best ?? 0) + '     Last ' + last);
      if (available(j+6)) p.action(j,name,launch(j+6));
    });
    if (ready() && !who._annals?.honours?.includes('Night Triathlete')) p.action(4,'Claim Night Triathlete',()=>{
      if (ready()) awardTitle(api,state,'Night Triathlete');
      go('cup')();
    });
    p.nav(0,'Harbour',go());
    p.nav(1,'Passport',go('passport',2));
    return p.send();
  }
  if (screen === 'passport') {
    const [label,ending,title] = chapters[chapter];
    const done = clear(who,chapter);
    const p = page('PASSPORT', label, 'Chapter ' + (chapter+1) + ' of 4    /    ' + title);
    p.line(0, done ? ending : 'Complete each stop to read the ending.', 53);
    for (let j=0; j<3; j++) {
      const i = chapter*3+j;
      if (chapter === 3) {
        p.line(2+j, (clear(who,j)?'Done':'Open') + '    /    ' + chapters[j][0]);
        p.action(j,chapters[j][0],go(screen,j));
      } else {
        p.line(2+j,(passed(who,i)?'+   ':'-   ') + voyages[i][2]);
        if (available(i)) p.action(j,voyages[i][1],launch(i));
      }
    }
    if (chapter === 2) p.action(3,'Night Cup',go('cup'));
    if (done && !who._annals?.honours?.includes(title)) p.action(4,'Claim title',()=>{
      if (clear(who,chapter)) awardTitle(api,state,title);
      go(screen,chapter)();
    });
    p.nav(0,'Harbour',go());
    p.nav(1,'Atlas',home);
    if (chapter) p.nav(2,'Previous',go(screen,chapter-1));
    if (chapter<3) p.nav(3,'Next',go(screen,chapter+1));
    return p.send();
  }
  const pick = screen === 'pin';
  const p = page('SKY HARBOUR', pick ? 'Pin your next stop' : 'The nine windows',
    progress + ' of 9 stamps    /    ' + (pick ? 'Choose a destination' : missing ? 'Unfinished journeys' : 'A + marks a finished journey'));
  const slots = voyages.map((_,i)=>i).filter(i=>available(i) && (!missing || !passed(who,i)));
  if (!slots.length) p.line(0,missing?'No unfinished journeys open on this shard.':'The harbour is closed.',70);
  slots.forEach((i,j)=>{
    const x = 28 + j % 2*278;
    const y = 148 + Math.floor(j/2)*50;
    const [id,name] = voyages[i];
    p.button(x,y,(passed(who,i)?'+  ':'') + name + (selected===i?'   *':''),pick ? () => {
      if (available(i)) {
        const annals = who._annals ??= {};
        (annals.ventures ??= {}).focus = selected===i ? null : id;
        api.world.markEntityProperties?.(who,'mobile');
      }
      go()();
    } : launch(i));
    p.text(x+34,y+23,'['+id,70,226);
  });
  if (!pick && slots.length) {
    const today=slots[Math.floor(Date.now()/86400000)%slots.length];
    p.button(28,402,'Today / '+voyages[today][1],launch(today));
    if (selected>=0 && available(selected)) p.button(306,402,'Pinned / '+voyages[selected][1],launch(selected));
  }
  p.nav(0,'Atlas',home);
  p.nav(1,'Passport',go('passport'));
  p.nav(2,pick?'Cancel':'Pin stop',pick?go():go('pin'));
  if (!pick) p.nav(3,missing?'Show all':'Unfinished',go('ports',0,!missing));
  p.send();
}
