// The architect edits ordinary custom-house pieces. Previews never enter
// the world or undo stack. Every apply regenerates and checks the same plan.
import { roomOverlay } from './studio.js';

const FAMILIES = ['walls','doors','floors','roofs'];
const MAX_FILE = 2048;
const MAX_BOARD = 64;
const valid = (n,lo,hi) => Number.isInteger(n) && n>=lo && n<=hi;
const reject = message => { throw new RangeError(message); };
const band = dz => Math.floor((dz+3)/20);
const slot = kind => kind==='door' ? 'wall' : kind;

// Housedata stores N/E/S/W quads for roofs and stairs, but facing pairs
// for walls and doors. Never invent IDs by incrementing a graphic.
export function architectPalette(catalog) {
  const styles={}, directional = new Map();
  for (const family of FAMILIES) {
    styles[family] = [];
    for (const category of catalog?.[family] ?? []) {
      for (const row of category.styles ?? []) {
        const parts = row.pieces ?? [];
        if (!parts.length) continue;
        if (family==='walls' && parts.length>=8) {
          for (let i=0;i<3;i++) pair(parts[i],parts[i+4]);
          if (parts.length===10) pair(parts[8],parts[9]);
          if (parts.length>=12) { pair(parts[8],parts[10]); pair(parts[9],parts[11]); }
          if (parts.length===14) pair(parts[12],parts[13]);
        } else if (family==='doors' && parts.length===8) {
          for (let i=0;i<4;i++) pair(parts[i],parts[i+4]);
        } else if (family==='roofs' && parts.length>=15) {
          for (const offset of [0,6,10]) compass(parts.slice(offset,offset+4));
          pair(parts[4],parts[5]);
        }
        if (styles[family].length<64 && (!styles[family].length || row===category.styles[0])
          && parts.length>=({walls:8,doors:8,floors:1,roofs:15})[family]) {
          styles[family].push({name:String(row.comment||category.comment||family).slice(0,44),pieces:parts});
        }
      }
    }
  }
  for (const category of catalog?.stairs ?? []) for (const row of category.styles ?? []) {
    const parts=row.pieces ?? [];
    if (parts.filter(n=>n>=7600&&n<=7675).length===4) compass(parts.slice(0,4));
  }
  function pair(a,b) {
    if (!a || !b || a===b) return;
    if (!directional.has(a)) directional.set(a,(turns)=>turns%2?b:a);
    if (!directional.has(b)) directional.set(b,(turns)=>turns%2?a:b);
  }
  function compass(ids) {
    ids.forEach((g,i)=>directional.set(g,(turns,flip)=>ids[((flip?4-i:i)+turns)%4]));
  }
  return {styles,directional};
}

// Topological report, not a substitute for checking the collision map.
// Only authored surfaces count. Foundation cells have no implicit doors.
export function inspectFloorAccess(tiles,floors) {
  const layers=Array.from({length:floors},()=>new Map());
  for (const [x,y,z,,kind] of tiles) {
    const layer=layers[band(z)];
    if (!layer||!['floor','wall','door','stair','teleport'].includes(kind)) continue;
    const id=x+128*y;
    if (!layer.has(id)) layer.set(id,{x,y});
    layer.get(id)[kind]=true;
  }
  return layers.map((layer,i)=>{
    const reachable=new Set(), queue=[], blocked=[];
    for (const [id,cell] of layer) {
      if (cell.wall && !cell.door) continue;
      if (cell.stair || cell.teleport || (!i && (cell.door || cell.floor && [1,-1,128,-128].some(d=>!layer.has(id+d))))
          || (i && cell.floor && [0,1,-1,128,-128].some(d=>layers[i-1].get(id+d)?.stair))) {
        queue.push(id);reachable.add(id);
      }
    }
    for (let k=0;k<queue.length;k++) {
      for (const d of [1,-1,128,-128]) {
        const id=queue[k]+d, cell=layer.get(id);
        if (cell && !reachable.has(id) && (!cell.wall || cell.door)
          && (cell.floor || cell.door || cell.stair || cell.teleport)) {
          reachable.add(id);queue.push(id);
        }
      }
    }
    for (const [id,cell] of layer) {
      if (cell.floor && !cell.wall && !reachable.has(id)) blocked.push([cell.x,cell.y]);
    }
    return blocked;
  });
}

const tuple = (h,t) => [t.x-h.x1,t.y-h.y1,t.z-(h.z|0)-7,t.g,t.kind];
function sheet(registry,h,tiles,full) {
  const rows=tiles.map(t=>tuple(h,t));
  const maxFloors=registry.maxCustomFloors(h);
  const result={version:1,width:h.x2-h.x1+1,height:h.y2-h.y1+1,maxFloors,limit:registry._customLimit(h),
    revision:h.editing.revision,rows,isolated:inspectFloorAccess(rows,maxFloors),
    history:registry.customHistory(h)};
  if (full) result.furnishings=roomOverlay(registry,h);
  result.shared=!!h.editing.shared;
  result.proposals=h.editing.shared?[...(h.editing.proposals??[])].filter(([serial,suggestion])=>
    registry.roleOf(h,serial)==='coowner' && suggestion.revision===h.editing.revision).map(([,s])=>structuredClone(s)):[];
  if (full) {
    result.styles=Object.fromEntries(FAMILIES.map(k=>[k,(registry._architect?.styles[k]??[]).map(s=>s.name)]));
    result.materials=Object.fromEntries(FAMILIES.map(k=>[k,(registry._architect?.styles[k]??[]).map(s=>s.pieces.slice(0,16))]));
  }
  return result;
}

function box(raw,w,h) {
  if (!Array.isArray(raw)||raw.length!==4||raw.some((n,i)=>!valid(n,0,(i%2?h:w)-1))) reject('Select a rectangle inside the foundation.');
  const [a,b,c,d]=raw;
  return [Math.min(a,c),Math.min(b,d),Math.max(a,c),Math.max(b,d)];
}

function imported(data,registry,floors) {
  if (data?.version!==1||!Array.isArray(data.rows)||!data.rows.length||data.rows.length>MAX_FILE
    || !valid(data.width,1,MAX_BOARD)||!valid(data.height,1,MAX_BOARD)) reject('Expected a version 1 blueprint of 1–2048 pieces.');
  if (!registry._customPieces?.size) reject('Import requires a loaded shard catalogue.');
  return data.rows.map(row=>{
    if (!Array.isArray(row)||row.length!==5) reject('Invalid blueprint row.');
    const [x,y,z,g,kind]=row;
    if (!Number.isInteger(z)) reject('A blueprint elevation must be an integer.');
    const k=band(z), offset=z-k*20;
    if (!valid(x,0,data.width-1)||!valid(y,0,data.height-1)||!valid(z,-3,floors*20-4)
      || !valid(g,1,65535)||registry._customPieces.get(g)!==kind || registry._customStairs?.has(g)
      || (kind==='roof' ? offset>12||offset%3!==0 : kind==='stair' ? offset%5!==0 : offset!==0)) {
      reject('A blueprint piece has invalid coordinates, height or catalogue type.');
    }
    return [x,y,z,g,kind];
  });
}

function author(registry,h,change) {
  const {mode,rect,floor,turns=0,mirror=false,toFloor=floor,dx=0,dy=0}=change;
  const floors=registry.maxCustomFloors(h), w=h.x2-h.x1+1, height=h.y2-h.y1+1;
  const [x1,y1,x2,y2]=box(rect,w,height);
  if (!valid(floor,1,floors)||!valid(toFloor,1,floors)||!valid(turns,0,3)||typeof mirror!=='boolean'
    || !valid(dx,-MAX_BOARD,MAX_BOARD)||!valid(dy,-MAX_BOARD,MAX_BOARD)) reject('Invalid floor, offset or rotation.');
  const base=(h.z|0)+7, z=20*(floor-1);
  const inRect=(x,y)=>x>=x1&&x<=x2&&y>=y1&&y<=y2;
  const retained=[], added=[], removed=[], notes=[];
  const pieces=(family)=>{
    const index=change[family]??0;
    const ids=Number.isInteger(index)&&registry._architect?.styles[family]?.[index]?.pieces;
    if (!ids) reject('Select an available material from the shard catalogue.');
    return ids;
  };
  const put=(x,y,dz,g,kind)=>{
    const tile={x:x+h.x1,y:y+h.y1,z:base+dz,g,kind};
    if (!valid(x,0,w-1)||!valid(y,0,height-1)||!valid(band(dz),0,floors-1)
      ||!registry._validCustomPiece(kind,g,tile.x,tile.y,tile.z,h)) reject('A transformed piece falls outside the house or its catalogue.');
    added.push(tile);
  };
  const original=h.editing.tiles;
  if (mode==='copy'||mode==='move'||mode==='erase'||mode==='import') {
    let rows=[], width=x2-x1+1, depth=y2-y1+1;
    if (mode==='import') {
      rows=imported(change.blueprint,registry,floors);
      width=change.blueprint.width;depth=change.blueprint.height;
      retained.push(...original);
    } else {
      for (const t of original) {
        const [x,y,dz,g,kind]=tuple(h,t);
        const select=inRect(x,y)&&(band(dz)===floor-1
          || change.withRoof===true && mode!=='erase' && t.kind==='roof' && band(dz)===floor);
        if (select) rows.push([x-x1,y-y1,dz-z,g,kind]);
        if (select && mode!=='copy') removed.push(t);
        else retained.push(t);
      }
    }
    if (!rows.length) reject('This area has no pieces on the selected floor.');
    if (mode!=='erase') for (const [a,b,dz,g,kind] of rows) {
      const u=mirror?width-1-a:a;
      const [x,y]=[[u,b],[depth-1-b,u],[width-1-u,depth-1-b],[b,width-1-u]][turns];
      const graphic=registry._architect?.directional.get(g)?.(turns,mirror)??g;
      put(x1+x+dx,y1+y+dy,20*(toFloor-1)+dz,graphic,kind);
    }
    if (turns||mirror) notes.push('Check hinges and unusual trim. Unmapped graphics retain their original facing.');
  } else {
    retained.push(...original);
    const room=mode==='room', cover=mode==='roof'||(room&&change.cover===true);
    if (!['room','floor','wall','roof'].includes(mode)) reject('Unknown architect tool.');
    if (room && (x2-x1<2||y2-y1<2)) reject('A room needs at least 3 × 3 tiles.');
    if (mode==='wall' && x1!==x2 && y1!==y2) reject('Draw a horizontal or vertical wall.');
    if (cover&&floor>=floors) reject('Place the roof over a lower storey.');
    const walls=room||mode==='wall'?pieces('walls'):null;
    const roofs=cover?pieces('roofs'):null;
    const floorIds=room||mode==='floor'?pieces('floors'):null;
    const door=room?pieces('doors')[0]:null;
    for (let y=y1;y<=y2;y++) for (let x=x1;x<=x2;x++) {
      if (floorIds) put(x,y,z,floorIds[0],'floor');
      if (walls) {
        const westEast=x===x1||x===x2, northSouth=y===y1||y===y2;
        if (room&&y===y2&&x===Math.floor((x1+x2)/2)) put(x,y,z,door,'door');
        else if (westEast||northSouth) {
          const part=room&&westEast&&northSouth?3:(room?northSouth:y1===y2)?0:4;
          put(x,y,z,walls[part],'wall');
        }
      }
      if (cover) {
        const across=x2-x1<y2-y1, left=across?x-x1:y-y1, right=across?x2-x:y2-y;
        const side=left===right?(across?4:5):left<right?(across?3:0):(across?1:2);
        put(x,y,z+20+Math.min(4,left,right)*3,roofs[side],'roof');
      }
    }
  }
  const key=t=>[t.x,t.y,band(t.z-base),slot(t.kind),t.kind==='stair'?t.z:''].join('|');
  const incoming=new Set();
  for (const t of added) {
    const k=key(t);
    if (incoming.has(k)) reject('Two new pieces occupy the same layer.');
    incoming.add(k);
  }
  const kept=retained.filter(t=>{
    if (!incoming.has(key(t))) return true;
    if (change.overwrite!==true) reject('Layer occupied. Move the plan or allow replacement and preview again.');
    removed.push(t);return false;
  });
  if (kept.length+added.length>registry._customLimit(h)) reject('This change exceeds the piece limit.');
  const tiles=[...kept,...added];
  const validation=registry.validateCustom({...h,editing:{tiles}});
  if (!validation.ok) reject(validation.errors[0]);
  return {tiles,notes:[...notes,...validation.warnings].slice(0,6),added:added.length,removed:removed.length};
}

export function architect(registry,house,payload) {
  const {editing}=house;
  if (!editing) return {ok:false,message:'This editing session has ended.'};
  if (!valid(house.x2-house.x1+1,1,MAX_BOARD)||!valid(house.y2-house.y1+1,1,MAX_BOARD)) {
    return {ok:false,message:'The architect board supports up to 64 × 64 tiles.'};
  }
  if (payload.command==='share' && payload.revision===editing.revision && typeof payload.change?.shared==='boolean') {
    editing.shared=payload.change.shared;
    if (!editing.shared) editing.proposals?.clear();
    return {ok:true,plan:sheet(registry,house,editing.tiles,true)};
  }
  if (payload.command==='open') return {ok:true,plan:sheet(registry,house,editing.tiles,true)};
  if (['undo','redo'].includes(payload.command)) {
    if (payload.revision!==editing.revision) return {ok:false,message:'The design changed. Reload the plan to continue.'};
    if (!registry._allowCustomMutation(house,0)) return {ok:false,message:'The workshop is busy. Please retry.'};
    const changed=payload.command==='undo'?registry.undoCustom(house):registry.redoCustom(house);
    if (!changed) return {ok:false,message:'No more edits in this direction.'};
    return {ok:true,applied:true,plan:sheet(registry,house,editing.tiles,false)};
  }
  if (!['preview','apply'].includes(payload.command) || !payload.change || payload.revision!==editing.revision) {
    return {ok:false,message:'The design changed. Reload the plan to continue.'};
  }
  try {
    const {tiles,...report}=author(registry,house,payload.change);
    if (payload.command==='apply') {
      if (!registry._allowCustomMutation(house,0)) return {ok:false,message:'The workshop is busy. Please retry.'};
      editing.tiles=tiles;
      registry._recordCustom(house);
    }
    return {ok:true,plan:sheet(registry,house,tiles,false),report,applied:payload.command==='apply'};
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
    return {ok:false,message:error.message};
  }
}
