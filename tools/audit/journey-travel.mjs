// Travel as a player. Only the terrain planner reads world geometry.
// Every step, item use and destination choice goes through the bot's client.
import { heal } from './journey-combat.mjs';
import { resolveStep } from '../../apps/server/src/world/movement.js';
import { canSee } from '../../apps/server/src/world/ai-perception.js';
import { ferries } from '../../apps/scripts/src/quests/_restored-world.js';
import { posts } from '../../apps/scripts/src/quests/_restored-catalog.js';

const dx=[0,1,1,1,0,-1,-1,-1], dy=[-1,-1,0,1,1,1,0,-1];
const distance=(a,b)=>a.map!==b.map ? Infinity : Math.max(Math.abs(a.x-b.x),Math.abs(a.y-b.y));
const key=({map,x,y,z})=>[map,x,y,z].join('/');
const tile=(map,x,y)=>(map*8192+x)*8192+y;
const same=(a,b)=>!distance(a,b) && (b.z==null || a.z===b.z);
function reached(pos,p,r) {
  return distance(pos,p)<=r && (p.z==null || (Math.abs(pos.z-p.z)<=(p.zTolerance??(r?8:0))
    && (!r || r>2 || canSee(pos,p))));
}

// A weighted A* search. Include floor in each node to distinguish underpasses
// from bridge decks. Never assume a reversed sequence of steps is legal.
function plan(start,target,radius,blocked,limit) {
  const {map}=start;
  if (map!==target.map) return null;
  const seen=new Set(), heap=[];
  function enqueue(node) {
    const x=Math.abs(node.x-target.x), y=Math.abs(node.y-target.y);
    node.score=node.cost+20*Math.max(x,y)+8*Math.min(x,y);
    let i=heap.length;
    while (i) {
      const parent=(i-1)>>1;
      if (heap[parent].score<=node.score) break;
      heap[i]=heap[parent];i=parent;
    }
    heap[i]=node;
  }
  function take() {
    const top=heap[0], end=heap.pop();
    if (heap.length) {
      let i=0;
      while (i*2+1<heap.length) {
        let c=i*2+1;
        if (heap[c+1]?.score<heap[c].score) c++;
        if (end.score<=heap[c].score) break;
        heap[i]=heap[c];i=c;
      }
      heap[i]=end;
    }
    return top;
  }
  enqueue({...start,cost:0});
  while (heap.length && seen.size<limit) {
    const node=take();
    const id=tile(map,node.x,node.y)*512+node.z;
    if (seen.has(id)) continue;
    seen.add(id);
    if (reached(node,target,radius)) {
      const path=[];
      for (let n=node;n.prev;n=n.prev) path.push({x:n.x,y:n.y,z:n.z,map,dir:n.dir});
      return path.reverse();
    }
    for (let dir=0;dir<8;dir++) {
      const x=node.x+dx[dir], y=node.y+dy[dir];
      const z=resolveStep(map,node.x,node.y,node.z,x,y);
      const at=tile(map,x,y);
      if (z==null || seen.has(at*512+z) || blocked(at,z)) continue;
      enqueue({map,x,y,z,prev:node,dir,cost:node.cost+(dir%2?14:10)});
    }
  }
  return null;
}

function network(world) {
  const nodes=[], edges=[], obstacles=new Map();
  const marker=(node)=>{nodes.push(node);return node;};
  const link=(from,to,action)=>edges.push({from,to,action});
  const gates=[], compass=new Map(), ports=new Map(), pads=[];
  for (const item of world.items.values()) {
    if (item.parent || (item.nodeUOWorldLayer || 'base')!=='base') continue;
    const {map,x,y,z,serial}=item;
    const node={map,x,y,z,serial,name:item.name};
    if (item.script==='public-moongate' && map===1) gates.push(marker(node));
    if (item.script==='expedition-compass') compass.set(item.definitionId.slice('expedition-compass-'.length),marker(node));
    if (item.script==='night-post' && ferries.has(item.data?.post)) ports.set(item.data.post,marker(node));
    if (item.script==='teleporter' && item.teleportTo &&
        ((map===1 && x===4194 && y===3260) || (map===5 && x===1127 && y===1215))) pads.push(item);
    if (item.solid || item.door || ['teleporter','public-moongate','sa-quest-blocker'].includes(item.script)) {
      const at=tile(map,x,y);
      if (!obstacles.has(at)) obstacles.set(at,[]);
      obstacles.get(at).push(item);
    }
  }
  for (const from of gates) for (const to of gates) if (from!==to)
    link(from,to,{kind:'gate',label:to.name.replace(/^Public Moongate \(|\)$/g,'')});
  for (const [id,destinations] of ferries) for (const dest of destinations) {
    if (ports.has(id) && ports.has(dest)) link(ports.get(id),ports.get(dest),
      {kind:'boat',label:'Packet boat to '+posts.get(dest).name});
  }
  const hub=compass.get('britain');
  for (const [id,label] of [['fire','Fire Island'],['eodon','Valley of Eodon'],['luna','Luna']]) {
    const dest=compass.get(id);
    if (hub && dest) {
      link(hub,dest,{kind:'compass',label});
      link(dest,hub,{kind:'compass',label:'Britain'});
    }
  }
  for (const pad of pads) {
    const {map,x,y,z}=pad;
    const from=marker({map,x,y,z,name:'Underworld crossing'});
    const to=marker({...pad.teleportTo,name:'Underworld landing'});
    link(from,to,{kind:'pad'});
  }
  return {nodes,edges,obstacles};
}

// Choose a public route by walking distance, without jumping across water.
// A failed overland connection is removed and the remaining routes retried.
function route(start,target,{nodes,edges},unreachable) {
  const pending=new Set([start,...nodes,target]);
  const cost=new Map([[start,0]]), via=new Map();
  function relax(from,to,weight,action) {
    const c=cost.get(from)+weight;
    if (pending.has(to) && c<(cost.get(to)??Infinity)) {
      cost.set(to,c);
      via.set(to,{from,to,action});
    }
  }
  while (pending.size) {
    let n;
    for (const p of pending) if (cost.has(p) && (!n || cost.get(p)<cost.get(n))) n=p;
    if (!n) return null;
    if (n===target) {
      const path=[];
      for (let at=n;at!==start;at=via.get(at).from) path.push(via.get(at));
      return path.reverse();
    }
    pending.delete(n);
    for (const to of pending) {
      const d=distance(n,to);
      if (d>850 || unreachable.has(key(n)+'>'+key(to))) continue;
      relax(n,to,d+1);
    }
    for (const e of edges) if (e.from===n) relax(n,e.to,6,e.action);
  }
  return null;
}

// Follow named coastlines around the lake at Cove and the Trinsic inlet.
// The coordinates are ordinary terrain checkpoints, never warp targets.
// Splitting these routes avoids flooding both banks of a body of water.
const coasts=[
  // Take the western trail around the hostile camp north of Britain.
  [[1491,1626],[1280,1280],[[1356,1460]]],
  [[2233,1195],[1970,974],[[2305,1188],[2358,1080],[2242,910],[2063,974]]],
  [[1820,2723],[1828,2948],[[1899,2777],[1994,2840],[1980,2932],[1872,2948]]],
];
function waypoints(a,b) {
  if (a.map!==1 || b.map!==1) return [];
  const near=(p,[x,y])=>Math.max(Math.abs(p.x-x),Math.abs(p.y-y))<=50;
  for (const [from,to,via] of coasts) {
    if (near(a,from) && near(b,to)) return via;
    if (near(a,to) && near(b,from)) return via.slice().reverse();
  }
  return [];
}

export function createTravel(bot) {
  const net=network(bot.world);
  const routes=new Map(), unreachable=new Set();
  const stats={steps:0,gate:0,boat:0,compass:0,pad:0};
  const here=()=>bot.position();
  const explain=()=>bot.messages?.slice(-3).join(' / ');
  async function walk(point,range=1,arrival,onStep) {
    for (const [x,y] of waypoints(here(),point)) await walk({map:1,x,y},1,undefined,onStep);
    const denied=new Set();
    for (let attempt=0;attempt<5;attempt++) {
      const a=here();
      if (arrival && same(a,arrival)) return;
      if (reached(a,point,range) && !arrival) return;
      const k=key(a)+'>'+key(point)+'@'+range+'#'+point.zTolerance;
      const blocked=(at,z)=>denied.has(at) || net.obstacles.get(at)?.some(item=>{
        if (item.script==='teleporter' && arrival && same(item,point)) return false;
        if (item.door?.isOpen) return false;
        return item.z<z+16 && item.z+(item.height??(item.door?20:5))>z;
      });
      const path=routes.get(k) ?? plan(a,point,range,blocked,distance(a,point)<90 ? 5000 : 50000);
      if (!path || !path.length) {
        throw Error('No walk from '+key(a)+' to '+key(point)+' within '+range);
      }
      if (!attempt) routes.set(k,path);
      for (const next of path) {
        const moved=await bot.step(next.dir);
        const now=here();
        if (moved) {
          stats.steps++;
          if (bot.mobile.hp<=bot.mobile.hpMax-20) await heal(bot);
          if (onStep) await onStep();
        }
        if (arrival && same(now,arrival)) return;
        if (reached(now,point,range) && !arrival) return;
        if (!moved || !same(now,next)) {
          routes.delete(k);
          denied.add(tile(next.map,next.x,next.y));
          break;
        }
      }
    }
    throw Error('Stalled at '+key(here())+' approaching '+key(point)+' '+explain());
  }

  async function ride({from,to,action}) {
    const {kind,label}=action;
    if (kind==='pad') {
      await bot.wait(1600);
      await walk(from,0,to);
    } else {
      const cooldown=Math.max(bot.mobile._inCombatUntil??0,bot.mobile.criminalUntil??0)-Date.now();
      if (cooldown>0) await bot.wait(cooldown+50);
      await bot.use(from.serial);
      if (kind==='gate') {
        const index=bot.panel?.texts?.indexOf(label)??-1;
        if (index<1 || index%2!==1) throw Error('No gate to '+label+' at '+key(here())+' '+bot.text());
        await bot.press(100+(index-1)/2);
      } else {
        await bot.press(label);
      }
    }
    if (distance(here(),to)!==0) throw Error(kind+' to '+key(to)+' failed at '+key(here())+' '+explain());
    stats[kind]++;
  }
  async function travel(point,range=1) {
    if (point.map==null || !Number.isInteger(point.x) || !Number.isInteger(point.y))
      throw Error('Missing target coordinates '+JSON.stringify(point));
    const causes=[];
    for (let tries=0;tries<8;tries++) {
      if (reached(here(),point,range)) return;
      const path=route(here(),point,net,unreachable);
      if (!path) break;
      for (const edge of path) {
        if (edge.action) {await ride(edge);continue;}
        try {
          await walk(edge.to,edge.to===point ? range : 1);
        } catch (error) {
          if (!String(error.message).startsWith('No walk')) throw error;
          unreachable.add(key(edge.from)+'>'+key(edge.to));
          causes.push(error.message);
          break;
        }
      }
    }
    if (!reached(here(),point,range)) throw Error('No player route from '+key(here())+' to '+key(point)+' '+causes.join(' / '));
  }
  return Object.assign(travel,{walk:(point,r,onStep)=>walk(point,r,undefined,onStep),stats});
}
