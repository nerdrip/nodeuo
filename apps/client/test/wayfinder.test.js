// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { route, shortest, survey, range, Echo, rendezvous, modes } from '../src/managers/wayfinder-navigation.js';
import { loadBook, cargo, compareCargo, training, preset, project } from '../src/managers/wayfinder.js';

const origin = {map:1, x:100,y:100};
const point = (x,y) => ({map:1,x,y});
const material = { name:'Lumber', key:'2/4', qty:2, reserve:3, price:7 };
const pack = [{ ...material, count:13, worn:2, stacks:3, bags:2 }];

describe('Wayfinder chart table',()=>{
  it('uses diagonal distances, time at stops and an optional return leg',()=>{
    const r = route([point(1,1),point(5,5),point(5,13)],true,2,45,1);
    expect(r.legs.map(l=>l.direction)).toEqual(['Here','SE','S','N']);
    expect(r.length).toBe(24);
    expect(r.legs.map(l=>l.arrival)).toEqual([0,2,51,102]);
    expect(r.within).toBe(1);
    expect(r.spent).toBe(102);
    expect(r.longest).toBe(12);
  });
  it('estimates skippable detours without mutating a chart',()=>{
    const path = [point(2,2),point(8,2),point(4,2)];
    expect(route(path,false,1,0,1).legs[1].saved).toBe(8);
    expect(path).toHaveLength(3);
  });
  it.each([true,false])('matches brute force on every valid small tour, round trip %s',loop=>{
    const points = [origin,point(104,101),point(98,96),point(80,98),point(113,108),point(112,101)];
    function cost(last,remaining) {
      if (!remaining.length) return range(last,loop?origin:points.at(-1));
      return Math.min(...remaining.map((p,i)=>range(last,p)+cost(p,remaining.filter((_,idx)=>idx!==i))));
    }
    const best = shortest(points,loop);
    expect(route(best,loop,1,0,0).length).toBe(cost(origin,points.slice(1,loop?undefined:-1)));
    expect(best[0]).toBe(origin);
    if (!loop) expect(best.at(-1)).toBe(points.at(-1));
    expect(new Set(best)).toEqual(new Set(points));
  });
  it('refuses cross-facet tours and keeps exponential work bounded',()=>{
    expect(shortest(Array(12).fill(origin),true)).toBe(null);
    const bad = [origin,origin,{...origin,map:2}];
    expect(route(bad,true,1,0,1)).toBe(null);
    expect(rendezvous(bad)).toBe(null);
    expect(shortest(bad,false)).toBe(null);
    expect(shortest(Array(11).fill(origin),true)).toHaveLength(11);
  });
  it('finds an integer meeting tile with minimax radius',()=>{
    expect(rendezvous([point(0,0),point(8,9),point(2,4)])).toEqual({ x:4,y:4,map:1,distance:5 });
  });
  it.each(['Sweep','Spiral'])('generates contiguous unique %s survey sites',pattern=>{
    const sites = survey(origin,pattern,7,15);
    expect(sites).toHaveLength(49);
    expect(new Set(sites.map(p=>p.x+'/'+p.y)).size).toBe(49);
    expect(sites.every((p,i)=>!i||range(p,sites[i-1])===15)).toBe(true);
    expect(survey(point(1,0),pattern,5,7)).toBe(null);
    expect(survey(origin,pattern,6,1)).toBe(null);
  });
});
describe('Echo',()=>{
  it.each([0,1,2])('keeps the true site after every sounding at difficulty %i',level=>{
    const h = new Echo(origin,level,0,()=>.75);
    h.ping(100);
    h.ping(200);
    expect(h.samples).toHaveLength(1);
    h.hint();
    expect(!!h.hinted).toBe(level!==2);
    for(let i=1;i<=modes[level].charges+2;i++){
      h.move(point(origin.x,origin.y+i),false,100*i);
      h.ping(100*i);
      expect(h.cells).toContain(h.target);
    }
    expect(h.samples.length).toBeLessThanOrEqual(modes[level].charges);
  });
  it('recognises a recovery without a ping and does not award it twice',()=>{
    const h = new Echo(origin,0,0,()=>0);
    h.move(h.target,false,1100);
    h.recover(1100);
    expect(h.end).toBe('Found');
    expect(h.score).toBe(893);
    h.finish('Missed',20000);
    expect(h.score).toBe(893);
  });
  it('penalizes hints and counts a ping near the cache as recovery',()=>{
    const h = new Echo(origin,0,0,()=>0);
    h.hint();h.hint();
    h.move(point(96,96),false,0);h.ping(0);
    expect(h.end).toBe('Found');
    expect(h.score).toBe(696);
  });
  it.each([[point(106,100),false,false],[{...origin,map:2},false,false],[origin,false,true],[origin,true,false]])(
    'ends without score on breaks or death', (p,dead,breaks)=>{
      const h = new Echo(origin,0,0);
      h.move(p,dead,100,breaks);
      h.recover(200);
      expect(h.end).toBe(dead?'Fallen':'Travel break');
      expect(h.score).toBe(0);
    });
  it('handles the northwestern map corner',()=>{
    const h = new Echo(point(0,0),2,0);
    expect(h.cells.every(p=>p.x>=0&&p.y>=0)).toBe(true);
    h.recover(0);
    expect(h.end).toBe('Missed');
  });
});
describe('Cargo ledger and workshop',()=>{
  it('uses only worn gear and backpack descendants, with hues, stack counts and bag counts',()=>{
    const first = { serial:1,parent:88,amount:2,itemId:2,hue:4 };
    const equipment = new Map([[21,{serial:88}],[2,{...first,serial:50,amount:1}],[11,{serial:200,itemId:3}]]);
    const actual = cargo({player:{equipment},descendantsOf(serial){
      expect(serial).toBe(88);
      return [first,first,{...first,serial:2,parent:90},{...first,serial:3,hue:2}];
    }},()=>'Lumber');
    expect(actual).toEqual([
      { key:'2/4',name:'Lumber',count:5,stacks:2,bags:2,worn:1 },
      { key:'2/2',name:'Lumber',count:2,stacks:1,bags:1,worn:0 },
    ]);
    expect(cargo({player:{equipment:new Map()}})).toBe(null);
  });
  it('shows missing, newly visible and unquoted goods at equal unit prices',()=>{
    const result = compareCargo(pack,{rows:[{key:'1/2',name:'Oak',count:9,worn:2}]},[{key:'1/2',price:3}]);
    expect(result).toMatchObject({value:0,missing:1,delta:-27});
    expect(result.changes.map(r=>[r.diff,r.equipped])).toEqual([[13,2],[-9,-2]]);
    expect(compareCargo(pack,null,[]).delta).toBe(null);
  });
  it('prices a shortfall after reservations and excludes worn pieces',()=>{
    const r = project({ parts:[material],batches:5,fee:10,price:8,overhead:3,yield:2 },pack);
    expect(r).toMatchObject({ possible:4,purchase:14,cost:85,units:10,income:72,breakEven:10,profit:-13 });
    expect(r.parts[0]).toMatchObject({ stock:11, need:10, free:8, buy:2, left:3 });
  });
  it('selects the bottleneck and accounts for aggregate rounding at the break-even price',()=>{
    const order = { parts:[material,{...material,key:'7/0'}],batches:3,fee:31,price:0,overhead:1,yield:3 };
    const r = project(order,pack);
    expect(r.possible).toBe(0);
    expect(project({...order,price:r.breakEven},pack).profit).toBeGreaterThanOrEqual(0);
    expect(project({...order,price:r.breakEven-1},pack).profit).toBeLessThan(0);
  });
});
describe('Training blueprints',()=>{
  it('keeps unknown readings separate and prescribes no numerical balance without a snapshot',()=>{
    const r = training(preset('Trail ranger'),new Map(),false);
    expect(r).toMatchObject({ planned:7000,percent:null,free:null });
    expect(r.lines.every(l=>l.status==='No reading')).toBe(true);
  });
  it('retains the rest of the build and compares base values with caps and locks',()=>{
    const plan = { cap:2000, goals:[{id:0,target:500},{id:1,target:780},{id:2,target:250},{id:3,target:350}] };
    const skills = new Map([499,700,400,310,101].map((base,id)=>[id,{id,base,value:600,lock:id===3?2:0,cap:id===1?750:1000}]));
    const r = training(plan,skills,true);
    expect(r.lines.map(l=>l.status)).toEqual(['Training','Above cap','Set to fall','Set to rise']);
    expect(r).toMatchObject({ planned:1880,free:19,gain:121,release:150,next:{id:0,step:500} });
  });
  it('round-trips saved charts, orders, builds and records',()=>{
    const data = loadBook(null);
    data.charts.push({...data.route,name:'Plan',points:[{...origin,name:'Here'}]});
    data.orders.push({...data.recipe,name:'Frame',parts:[material]});
    data.builds.push(preset('Harbour smith'));
    data.records.push({level:1,score:340,ms:1000,walked:20,pings:5});
    expect(loadBook(JSON.stringify(data))).toEqual(data);
  });
  it('bounds local data and omits malformed and cross-facet records',()=>{
    const bad = loadBook(JSON.stringify({route:{points:[null,origin,{...origin,map:2}],pace:0},
      recipe:{fee:100,batches:-4,parts:[material,material,{key:'bad'}]},prices:[{},null],records:[{score:-1}]}));
    expect(bad.route.points).toHaveLength(1);
    expect(bad.route.pace).toBe(4);
    expect(bad.recipe).toMatchObject({fee:0,batches:1,parts:[material]});
    expect(bad.records).toEqual([]);
    expect(bad.prices).toEqual([]);
    expect(loadBook('corrupt')).toEqual(loadBook(null));
  });
});
