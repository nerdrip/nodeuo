import { initialBoard, playMove, isSolved, nextMove, glyphs } from '../../_puzzle-engine.js';
import { openPuzzleLibrary } from '../../_puzzle-library.js';
import { registerWorldContentSeed } from '../../_world-content.js';
import { mobileBySerial } from '../../_entities.js';
import { awardTitle, enabled } from './_venture-page.js';
import { puzzleSites, seedId, scriptName } from './_puzzle-sites.js';
import { puzzlePage, drawBoard, rowName } from './_puzzle-page.js';

const facet = ['Felucca','Trammel','Ilshenar','Malas','Tokuno','Ter Mur'];
const position = s => facet[s.map] + '   /   ' + s.x + ', ' + s.y + '   /   Z ' + s.z;
const instructions = {
  lights: 'Flip a lamp and each of its four direct neighbours.',
  slide: 'Choose a tile beside the gap to slide it into place.',
  order: 'Play signs in order. A mistake clears the sequence.',
};
function record(actor, trail) {
  const saved = actor._annals?.puzzles?.[trail.id];
  return saved?.version === trail.version ? saved : null;
}
function fresh(trail) {
  return { version: trail.version, stop: 0, board: initialBoard(trail.stages[0]),
    moves: 0, hints: 0, resets: 0, history: [] };
}
function distance(actor, stage) {
  if (actor.map !== stage.map) return 'Travel to ' + facet[stage.map] + ' first.';
  const dx = stage.x - actor.x, dy = stage.y - actor.y;
  const dir = (dy < 0 ? 'N' : dy > 0 ? 'S' : '') + (dx < 0 ? 'W' : dx > 0 ? 'E' : '');
  return dir ? dir + '   /   ' + Math.max(Math.abs(dx),Math.abs(dy)) + ' tiles away' : 'On this tile';
}

export default function register(api) {
  const library = openPuzzleLibrary(api);
  const sites = puzzleSites(api, library);
  const sessions = new WeakMap();
  const controller = { library, refresh: sites.refresh, placed: sites.placed };
  const unregisterSeed = registerWorldContentSeed(api, seedId, sites);
  api.systems.puzzleTrails = controller;

  const live = (state, who) => api.systems.puzzleTrails === controller && who?.isPlayer &&
    state && !state._closed && who.client === state && state.mobile === who &&
    mobileBySerial(api, who.serial) === who && !who.dead && !who.ghost && who.hp > 0;
  function show(state, screen = 'journal', opts = {}) {
    const who = state?.mobile;
    const say = message => state?.sendSystemMessage?.(message);
    if (!live(state, who)) return say('Return alive to follow a puzzle trail.');
    if (!enabled(state, 'puzzles')) return say('Puzzle trails are disabled.');
    const trails = library.trails();
    const available = trails.filter(t => !t.secret || record(who, t));
    const trail = trails.find(t => t.id === opts.id);
    const saved = trail && record(who,trail);
    const token = {};
    sessions.set(state, token);
    const journal = () => show(state);
    const chart = t => show(state, 'chart', {id:t.id});
    function check() {
      if (sessions.get(state) !== token || !live(state,who)) return false;
      sessions.delete(state);
      if (!enabled(state,'puzzles')) return false;
      if (library.trails() !== trails || (trail && record(who,trail) !== saved)) {
        say('The chart has changed. Open the trail again.');
        return false;
      }
      return true;
    }
    const page = (...args) => puzzlePage(api, state, check, ...args);
    if (screen === 'journal' || !trail) {
      const n = Math.max(1, Math.ceil(available.length / 5));
      const i = Math.min(opts.page ?? 0, n - 1);
      const completed = available.filter(t=>record(who,t)?.finished).length;
      const p = page('JOURNAL','The brass compass',completed + ' complete   /   Page ' + (i+1) + ' of ' + n);
      available.slice(i*5,i*5+5).forEach((t,j) => {
        const run = record(who,t);
        const y = 161 + 48*j;
        p.button(28,y,t.name,()=>chart(t),430);
        p.text(462,y,run?.finished ? 'Solved' : (run?.stop ?? 0) + ' / ' + t.stages.length, run?.finished ? 70 : 53);
        p.text(62,y+21,run?.finished ? t.title : position(t.stages[run?.stop ?? 0]),70);
      });
      p.text(28,405,'Follow a chart. Double-click the object within two tiles.');
      p.nav(0,'Refresh',journal);
      if (i) p.nav(1,'Previous',()=>show(state,screen,{page:i-1}));
      if (i+1<n) p.nav(2,'Next',()=>show(state,screen,{page:i+1}));
      if (state._questArrow && api.quest?.hide) p.nav(3,'Hide arrow',()=>{api.quest.hide(state);journal();});
      return p.send();
    }
    const mark = run => {
      const annals = who._annals ??= {};
      (annals.puzzles ??= {})[trail.id] = run;
      api.world.markEntityProperties?.(who,'mobile');
    };
    const run = saved ?? fresh(trail);
    const stop = run.stop;
    const stage = trail.stages[stop];
    const prop = opts.item ?? (stage && sites.find(trail,stop));
    const close = () => !state.ctx?.turnCombat?.active?.(who) && sites.usable(who,prop,trail,stop);
    const go = (mode, extra) => show(state,mode,{ id:trail.id, item:prop, ...extra });
    const card = () => chart(trail);
    if (screen === 'inspect') {
      if (!close()) return say('Move within two tiles of the mechanism, in sight of it.');
      if (!saved) mark(run);
      return go(saved ? 'board' : 'chart');
    }
    if (trail.secret && !saved) return journal();
    if (run.finished) {
      const p = page('ENDING',trail.name,'Title   /   ' + trail.title);
      p.paragraph(trail.ending);
      p.text(28,280,'Moves   ' + run.moves + '     /     Hints   ' + run.hints + '     /     Resets   ' + run.resets,53);
      p.text(28,322,'Wear your title from [titles.');
      p.text(28,356,'To play again, return to the first location.');
      p.text(28,386,position(trail.stages[0]),70);
      p.nav(0,'Journal',journal);
      const first = sites.find(trail,0);
      if (sites.usable(who,first,trail,0)) p.nav(1,'Play again',()=>{
        if (!sites.usable(who,first,trail,0)) return card();
        mark(fresh(trail));
        card();
      });
      return p.send();
    }
    const counter = 'Stop ' + (stop+1) + ' of ' + trail.stages.length;
    const board = feedback => go('board',{feedback});
    const play = fn => () => {
      if (!close()) return say('Move within two tiles of the mechanism, in sight of it.');
      fn();
    };
    if (screen === 'chart') {
      const p = page('CHART',trail.name,counter + '   /   ' + stage.name);
      p.paragraph(trail.intro);
      p.text(28,270,position(stage),53);
      p.text(28,305,prop ? distance(who,stage) : 'This stop is not installed on the current map.',70);
      p.text(28,346,instructions[stage.kind]);
      p.text(28,386,close() ? 'The mechanism is within reach.' : 'Stand within two tiles of the mechanism to play.');
      p.nav(0,'Journal',journal);
      p.nav(1,'Refresh',card);
      if (prop && who.map === stage.map && api.quest?.show) p.nav(2,'Track',()=>{
        if (who.map === stage.map && sites.find(trail,stop) === prop) api.quest.show(state,stage.x,stage.y,prop.serial);
        card();
      });
      if (close()) p.nav(3,'Play',play(()=>{ if (!saved) mark(run); board(); }));
      return p.send();
    }
    if (!saved || !close()) return card();
    const panel = section => page(section, stage.name, counter + '   /   ' + trail.name);
    if (screen === 'reset') {
      const p = panel('RESET');
      p.text(28,160,'Restore this mechanism to its starting position?',53);
      p.text(28,202,'Your earlier stops, moves and hints stay in the log.');
      p.nav(0,'Keep board',()=>board());
      p.nav(1,'Reset now',play(()=>{
        run.board = initialBoard(stage);
        run.history = [];
        run.resets++;
        mark(run);
        board();
      }));
      return p.send();
    }
    if (screen === 'help') {
      const p = panel('HINT');
      p.paragraph(stage.clue);
      p.text(28,270,instructions[stage.kind],53);
      if (opts.hint) p.paragraph(stage.hint,310);
      else p.text(28,310,'Ask for a clue or reveal a move for your current board.');
      p.nav(0,'Board',()=>board());
      if (!opts.hint) p.nav(1,'Clue',play(()=>{run.hints++;mark(run);go('help',{hint:true});}));
      p.nav(2,'Show move',play(()=>{
        const index = nextMove(stage, run.board);
        if (index == null) return board('No move found. Try resetting this stop.');
        run.hints++;
        mark(run);
        const label = stage.kind === 'order' ? glyphs[index] : stage.kind === 'slide' ? 'Tile ' + run.board[index] : 'Lamp';
        board(label + '   /   Column ' + rowName(index)[0] + ', row ' + rowName(index)[1] + ' from the top left.');
      }));
      return p.send();
    }
    function choose(index) {
      const changed = playMove(stage,run.board,index);
      if (changed === run.board) return board('Choose a numbered tile next to the gap.');
      run.history.push(run.board);
      if (run.history.length > 16) run.history.shift();
      run.moves++;
      run.board = changed;
      const done = isSolved(stage,changed);
      if (done) {
        run.stop++;
        run.history = [];
        if (run.stop === trail.stages.length) run.finished = Date.now();
        else run.board = initialBoard(trail.stages[run.stop]);
      }
      mark(run);
      if (!done) return board(changed.length ? '' : 'The sequence fell silent. Start again.');
      if (state._questArrow?.serial === prop.serial) api.quest?.hide?.(state);
      if (run.finished) awardTitle(api,state,trail.title);
      else say(stage.name + ' solved. Follow the chart to the next stop.');
      card();
    }
    const p = panel(stage.kind.toUpperCase());
    drawBoard(p, stage, run, i=>play(()=>choose(i))(), opts.feedback);
    p.nav(0,'Chart',card);
    if (run.history.length) p.nav(1,'Undo',play(()=>{
      run.board = run.history.pop();
      mark(run);
      board();
    }));
    p.nav(2,'Reset',()=>go('reset'));
    p.nav(3,'Help',()=>go('help'));
    p.send();
  }

  api.commands.register({ name:'puzzles', access:'Player',
    help:'[puzzles [trail ID] — browse your puzzle trails and track the next mechanism.',
    run: ({state}, args = []) => show(state,'chart',{id:args[0]?.toLowerCase()}),
  });
  api.itemScripts?.register({
    name: scriptName,
    onUse(world, item, who) {
      if (api.world !== world || !live(who?.client,who)) return false;
      if (!enabled(who.client,'puzzles')) {
        who.client.sendSystemMessage('Puzzle trails are disabled.');
        return true;
      }
      const trail = library.trails().find(t=>t.id===item.data?.trail);
      if (!trail || !sites.usable(who,item,trail,item.data.stop)) {
        who.client.sendSystemMessage('Move within two tiles of the mechanism, in sight of it.');
        return true;
      }
      const run = record(who,trail);
      const current = item.data.stop === (run?.stop ?? 0);
      if (!current && trail.secret && !run) who.client.sendSystemMessage('The mechanism is silent.');
      else show(who.client,current ? 'inspect' : 'chart',{id:trail.id, ...(current ? {item} : {})});
      return true;
    },
  });
  return () => {
    unregisterSeed();
    if (api.systems.puzzleTrails === controller) {
      delete api.systems.puzzleTrails;
      api.commands.unregister('puzzles');
      api.itemScripts?.unregister(scriptName);
    }
  };
}
