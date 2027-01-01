import { describe, expect, it } from 'vitest';
import { initialBoard, isSolved, makeBoard, nextMove, playMove, validateTrail } from '../../scripts/src/_puzzle-engine.js';
import { openPuzzleLibrary } from '../../scripts/src/_puzzle-library.js';

function solve(stage) {
  let board=initialBoard(stage);
  for (let n=0; n<=31; n++) {
    if (isSolved(stage,board)) return n;
    const step=nextMove(stage,board);
    if (step === null) break;
    board=playMove(stage,board,step);
  }
  throw new Error('Hints led to a dead end for '+JSON.stringify(stage));
}

describe('Rules shared by the puzzle studio and the player', () => {
  const trails=openPuzzleLibrary().trails();
  it('can finish both installed stories with hints, including the hidden return journey', () => {
    expect(trails.map(t=>t.secret)).toEqual([false,true]);
    expect(trails.map(t=>t.stages.map(solve))).toEqual([[3,8,5],[5,6]]);
    for (const trail of trails) expect(validateTrail(trail)).toEqual([]);
  });
  it('solves all 512 patterns even when not trying to light the entire board', () => {
    const target=[1,0,1,1,1,1,0,1,0];
    const distances=[];
    for (let value=0; value<512; value++) {
      const start=target.map((_,i)=>value>>i & 1);
      distances.push(solve({kind:'lights',target,start}));
    }
    expect(distances.filter(n=>!n)).toHaveLength(1);
    expect(Math.max(...distances)).toBe(9);
  });
  it('does not wrap an edge, accept a detached tile or mutate an undo snapshot', () => {
    const stage={kind:'slide',start:[1,2,0,4,5,3,7,8,6],target:[1,2,3,4,5,6,7,8,0]};
    const start=Object.freeze(initialBoard(stage));
    for (const index of [-1,0,2,3,3.5,8,9,null,undefined,'1']) expect(playMove(stage,start,index)).toBe(start);
    expect(solve(stage)).toBe(2);
    expect(nextMove(stage,stage.target)).toBeNull();
    expect(playMove(stage,stage.target,7)).toBe(stage.target);
  });
  it('solves a 31-move board and rejects the opposite parity', () => {
    const stage={kind:'slide',target:[1,2,3,4,5,6,7,8,0],start:[8,6,7,2,5,4,3,0,1]};
    expect(solve(stage)).toBe(31);
    const bad=[6,8,7,2,5,4,3,0,1];
    expect(nextMove(stage,bad)).toBeNull();
    const trail=structuredClone(trails[0]);
    trail.stages[1].start=bad;
    expect(validateTrail(trail).join(' ')).toMatch(/unsolvable/);
  });
  it('handles repeated signs and restarts the phrase on a mistake', () => {
    const stage={kind:'order',start:[],target:[8,0,8,8,8]};
    expect(playMove(stage,[8],1)).toEqual([]);
    expect(solve(stage)).toBe(5);
  });
  it('constructs reproducible, nontrivial and solvable boards', () => {
    for (const kind of ['order','lights','slide']) for (let seed=0; seed<100; seed++) {
      const board=makeBoard(kind,seed);
      expect(makeBoard(kind,seed)).toEqual(board);
      expect(solve({kind,...board})).toBeGreaterThan(0);
    }
  });
  it('checks names, bounds, collisions and malformed inputs', () => {
    const trail=trails[0], row=trail.stages[0];
    for (const invalid of [null,{},[],{...trail,id:'../lamp'},{...trail,name:'<x>'},{...trail,secret:0},
      {...trail,stages:[row,row]},{...trail,stages:[]},{...trail,stages:Array(9).fill(row)}])
      expect(validateTrail(invalid).length).toBeGreaterThan(0);
    for (const patch of [{map:6},{x:7168},{y:4096},{z:-129},{map:4,x:1448},{z:128},{x:1.9},{hint:''},
      {kind:'unknown'},{start:row.target},{target:null},{kind:'order',start:[],target:[9,0,1]}])
      expect(validateTrail({...trail,stages:[{...row,...patch}]}).length).toBeGreaterThan(0);
  });
});
