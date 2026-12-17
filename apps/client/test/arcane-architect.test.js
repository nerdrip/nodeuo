import { describe, it, expect } from 'vitest';
import { traceProgram } from '../src/ui/arcane-analysis.js';
import { availableFinishes, projectHouse, modelPalette } from '../src/ui/architect-model.js';

describe('Arcane analysis', () => {
  it('propagates fired branches and ignores inactive delays at a merge', () => {
    const graph = {
      nodes: [
        {id:'start',type:'start'}, {id:'day',type:'time-gate'},
        {id:'a',type:'delay',config:{ms:400}}, {id:'b',type:'delay',config:{ms:800}},
        {id:'end',type:'sound'},
      ],
      edges:[
        {from:'start',to:'day'}, {from:'day',to:'a'}, {from:'day',to:'b',fromPort:'no'},
        {from:'a',to:'end'}, {from:'b',to:'end'},
      ],
    };
    expect(traceProgram(graph).at(-1).at).toBe(400);
    const trace=traceProgram(graph,new Map([['day',false]]));
    expect(trace.at(-1).at).toBe(800);
    expect(trace.find((r)=>r.node.id==='a').active).toBe(false);
  });
});

describe('Architect model', () => {
  it('only offers complete kits matching actual server material names', () => {
    const styles={walls:['Fieldstone'],doors:['Metal Door'],floors:['Grey Pavers'],roofs:['Slate Roof']};
    expect(availableFinishes(styles)).toEqual([{label:'Stone keep',indices:{walls:0,doors:0,floors:0,roofs:0}}]);
    expect(availableFinishes({...styles,roofs:[]})).toEqual([]);
    const palette=modelPalette({styles,materials:{walls:[[10,11]],roofs:[[22]]}});
    expect(palette.get(10)).toEqual(palette.get(11));
    expect(palette.get(10)).not.toEqual(palette.get(22));
  });
  it('keeps corners and roof within the orbit viewport in all four quadrants', () => {
    for (const width of [7,64]) for (const height of [7,64])
      for(let yaw=0; yaw<Math.PI*2; yaw+=.3) for (const pitch of [.18,.55,1.38]) {
        const {point}=projectHouse({width,height,maxFloors:4},yaw,pitch);
        for (const x of [0,width]) for (const y of [0,height]) for (const z of [-.23,4.1]) {
          const [u,v]=point(x,y,z);
          expect(u>=0 && u<=720 && v>=0 && v<=498).toBe(true);
        }
      }
  });
});
