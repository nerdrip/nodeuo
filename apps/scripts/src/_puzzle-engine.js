// The studio and the shard import exactly the same rules. No network or world state here.
export const glyphs = ['Sun','Moon','Star','Wave','Leaf','Key','Eye','Bell','Crown'];
export const mapSizes = [[7168,4096],[7168,4096],[2304,1600],[2560,2048],[1448,1448],[1280,4096]];
const goal = [1,2,3,4,5,6,7,8,0];
const cells = Array.from({ length: 9 }, (_, i) => i);
const adjacent = cells.map(i => cells.filter(j =>
  Math.abs(i % 3 - j % 3) + Math.abs(Math.floor(i / 3) - Math.floor(j / 3)) === 1));
const same = (a,b) => a.length === b.length && a.every((v,i) => v === b[i]);
const inside = (v, min, max) => Number.isInteger(v) && v >= min && v <= max;
const array = (a,n,limit) => Array.isArray(a) && a.length === n && a.every(i => inside(i,0,limit));
const slideBoard = a => array(a,9,8) && new Set(a).size === 9;
function reachable(board) {
  let inversions = 0;
  for (let i=0; i<9; i++) for (let j=i+1; j<9; j++)
    if (board[j] && board[i] > board[j]) inversions++;
  return inversions % 2 === 0;
}

export function initialBoard(stage) { return [...stage.start]; }
export function isSolved(stage, board) { return same(board,stage.target); }

export function playMove(stage, board, index) {
  if (!inside(index,0,8) || isSolved(stage,board)) return board;
  if (stage.kind === 'lights') {
    return board.map((v,i) => i === index || adjacent[index].includes(i) ? 1 - v : v);
  }
  if (stage.kind === 'slide') {
    const hole = board.indexOf(0);
    if (!adjacent[index].includes(hole)) return board;
    const next = [...board];
    next[hole] = board[index];
    next[index] = 0;
    return next;
  }
  if (stage.kind === 'order') return index === stage.target[board.length] ? [...board,index] : [];
  return board;
}

// Reverse breadth-first searches. Each board stores just the index of the
// next button on a shortest path. Slide positions use 9 decimal digits,
// including a possible leading zero. No per-player copy of the search tree.
const weights = cells.map(i => 10 ** (8-i));
const slideGoal = 123456780;
const slideSteps = new Map([[slideGoal,null]]);
let slideQueue, cursor = 0, tail = 1;
function slideHint(board) {
  if (!slideBoard(board) || !reachable(board)) return null;
  const key = board.reduce((n,v) => n*10+v,0);
  if (!slideQueue) {
    // Exactly half the permutations are reachable on an odd grid.
    slideQueue = new Uint32Array(181440);
    slideQueue[0] = slideGoal;
  }
  while (!slideSteps.has(key) && cursor < tail) {
    const current = slideQueue[cursor++];
    const hole = weights.findIndex(w => Math.floor(current/w)%10 === 0);
    for (const i of adjacent[hole]) {
      const tile = Math.floor(current / weights[i]) % 10;
      const previous = current + tile * (weights[hole]-weights[i]);
      if (slideSteps.has(previous)) continue;
      slideSteps.set(previous,hole);
      slideQueue[tail++] = previous;
    }
  }
  return slideSteps.get(key) ?? null;
}

const masks = adjacent.map((row,i) => row.reduce((mask,j) => mask | (1 << j), 1 << i));
const switches = new Map([[0,null]]);
const pending = [0];
for (const state of pending) {
  masks.forEach((mask,i) => {
    const next = state ^ mask;
    if (!switches.has(next)) { switches.set(next,i); pending.push(next); }
  });
}
function lightHint(board, target) {
  const delta = board.reduce((n,v,i) => n | ((v ^ target[i]) << i),0);
  return switches.get(delta) ?? null;
}
export function nextMove(stage,board) {
  if (isSolved(stage,board)) return null;
  if (stage.kind === 'order') return stage.target[board.length] ?? null;
  if (stage.kind === 'lights') return lightHint(board, stage.target);
  if (stage.kind === 'slide') return slideHint(board);
  return null;
}

// Scramble from a solved board. Do not warm the slide solver at shard boot.
export function makeBoard(kind,seed=1) {
  let value = Number(seed) >>> 0;
  const choose = n => {
    value = (Math.imul(value,1664525) + 1013904223) >>> 0;
    return Math.floor(value * n / 4294967296);
  };
  if (kind === 'order') return { start:[], target:Array.from({length:5},()=>choose(9)) };
  if (kind === 'lights') {
    const target = cells.map(()=>1);
    const start = cells.map(()=>choose(2));
    if (same(start,target)) start[0]=0;
    return {start,target};
  }
  if (kind !== 'slide') throw new Error('Unknown puzzle type.');
  const start = [...goal];
  let prev = -1, hole = 8;
  for (let i=0; i<13; i++) {
    const options = adjacent[hole].filter(v=>v!==prev);
    const index = options[choose(options.length)];
    start[hole]=start[index];
    start[index]=0;
    prev=hole;
    hole=index;
  }
  return {start,target:[...goal]};
}

export function validId(id) {
  return typeof id === 'string' && id.length >= 2 && id.length <= 40 &&
    /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(id) && id !== 'constructor';
}
export const siteKey = s => [s.map,s.x,s.y,s.z].join('/');
export function validateTrail(trail) {
  const errors = [];
  if (!trail || typeof trail !== 'object' || Array.isArray(trail)) return ['A trail is required.'];
  if (!validId(trail.id)) errors.push('Use a 2–40 character ID starting with a letter. Use lowercase letters, digits and single hyphens.');
  function checkText(value, label, max) {
    if (typeof value !== 'string' || !value.trim() || value.length > max || /[\p{Cc}<>]/u.test(value))
      errors.push(label + ' must contain 1–' + max + ' plain characters on one line.');
  }
  checkText(trail.name,'Name',42);
  checkText(trail.intro,'Introduction',180);
  checkText(trail.ending,'Ending',180);
  checkText(trail.title,'Reward title',30);
  if (typeof trail.secret !== 'boolean') errors.push('Specify whether the trail is secret.');
  if (!Array.isArray(trail.stages) || !inside(trail.stages.length,1,8))
    return [...errors,'A trail needs 1–8 stops.'];
  const sites = new Set();
  trail.stages.forEach((stage,i) => {
    const label = 'Stop ' + (i+1) + ' · ';
    if (!stage || typeof stage !== 'object' || Array.isArray(stage)) {
      errors.push(label+'Missing stop.');
      return;
    }
    checkText(stage.name,label+'Name',38);
    checkText(stage.clue,label+'Clue',180);
    checkText(stage.hint,label+'Hint',140);
    if (!inside(stage.map,0,mapSizes.length-1) || !inside(stage.x,0,mapSizes[stage.map][0]-1)
      || !inside(stage.y,0,mapSizes[stage.map][1]-1) || !inside(stage.z,-128,127))
      errors.push(label+'Coordinates are outside the facet or height range.');
    const {start,target,kind} = stage;
    const key = siteKey(stage);
    if (sites.has(key)) errors.push(label+'Another stop uses this location.');
    sites.add(key);
    if (kind === 'order') {
      if (!array(start,0,8) || !Array.isArray(target) || !inside(target.length,3,9) || !array(target,target.length,8))
        errors.push(label+'Start empty and choose 3–9 symbols.');
    } else if (kind === 'slide') {
      if (!slideBoard(start) || !slideBoard(target) || !same(target,goal))
        errors.push(label+'Arrange tiles 1–8 and one empty space. The goal ends with the empty space.');
      else if (!reachable(start)) errors.push(label+'This arrangement is unsolvable. Swap two numbered tiles.');
      else if (same(start,target)) errors.push(label+'The board is already solved.');
    } else if (kind === 'lights') {
      if (!array(start,9,1) || !array(target,9,1)) errors.push(label+'Both light boards need nine on/off values.');
      else if (same(start,target)) errors.push(label+'The lights already match.');
      else if (lightHint(start,target) === null) errors.push(label+'The requested pattern is unreachable.');
    } else errors.push(label+'Choose lights, slide or order.');
  });
  return errors;
}
