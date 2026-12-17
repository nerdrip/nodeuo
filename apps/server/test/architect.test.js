import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { handleNodeUOFeatureRequest } from '../src/net/handlers/nodeuo-features.js';
import { HouseRegistry } from '../src/systems/housing/houses.js';
import { architect, inspectFloorAccess } from '../src/systems/housing/architect.js';

const catalog=JSON.parse(readFileSync(new URL('../../scripts/src/data/config/housedata.json',import.meta.url)));
const room={mode:'room',cover:true,floor:1,rect:[1,2,5,5]};
function setup() {
  const registry=new HouseRegistry();
  registry.setCustomPieceCatalog(catalog);
  const owner={serial:1234,map:1,x:300,y:403,z:17};
  const h=registry.place(owner,{x1:300,y1:400,x2:313,y2:413,z:10,map:1,multiSerial:0x40000023});
  registry.beginEditing(h,owner);
  const plan=(change,command='apply',revision=h.editing.revision)=>architect(registry,h,{command,change,revision});
  return {h,registry,owner,plan};
}

describe('architect drafting table',()=>{
  it('guards in-table undo and redo with the active draft revision',()=>{
    const {plan}=setup();
    const first=plan(null,'open').plan;
    expect(first.materials.walls[0]).toContain(10);
    expect(first.history.canUndo).toBe(false);
    const a=plan(room);
    expect(plan(null,'undo',first.revision).ok).toBe(false);
    const undo=plan(null,'undo');
    expect(undo).toMatchObject({ok:true,applied:true,plan:{rows:[],history:{canRedo:true}}});
    expect(plan(null,'redo',a.plan.revision).ok).toBe(false);
    expect(plan(null,'redo').plan.rows).toEqual(a.plan.rows);
  });
  it('uses the real catalogue including supplementary support rows and one undo for an entire building',()=>{
    const {plan,h,registry}=setup();
    expect(registry.customPieceKind(1657)).toBe('door');
    expect(registry.customPieceKind(10)).toBe('wall');
    const start=plan(null,'open').plan;
    expect(start.styles.walls.length).toBeGreaterThan(10);
    const before=JSON.stringify(h.editing);
    const preview=plan(room,'preview');
    expect(preview).toMatchObject({ok:true,report:{added:54,removed:0}});
    expect(preview.plan.isolated[0]).toEqual([]);
    expect(JSON.stringify(h.editing)).toBe(before);
    const result=plan(room);
    expect(result.plan.rows).toEqual(preview.plan.rows);
    expect(h.editing.tiles).toContainEqual({x:303,y:405,z:17,g:1657,kind:'door'});
    expect(h.editing.tiles.filter(t=>t.kind==='roof')).toHaveLength(20);
    expect(h.tiles).toHaveLength(0);
    expect(plan(room,'apply',start.revision).ok).toBe(false);
    expect(registry.undoCustom(h)).toBe(true);
    expect(h.editing.tiles).toHaveLength(0);
    expect(registry.redoCustom(h)).toBe(true);
    expect(registry.commitCustom(h)).toBe(true);
    expect(h.tiles).toHaveLength(54);
  });

  it('keeps roof geometry when copying a room as a single undoable operation',()=>{
    const {plan,h,registry}=setup();
    expect(plan(room).ok).toBe(true);
    const copy={...room,mode:'copy',dx:7,turns:1,mirror:true,withRoof:true};
    const result=plan(copy);
    expect(result.plan.rows).toHaveLength(108);
    expect(h.editing.tiles.filter(t=>t.kind==='roof')).toHaveLength(40);
    expect(registry.undoCustom(h)).toBe(true);
    expect(h.editing.tiles).toHaveLength(54);
  });

  it('rotates a wall and mirrors coordinates while retaining unrelated layers',()=>{
    const {plan,h}=setup();
    expect(plan({mode:'wall',floor:1,rect:[0,0,3,0]}).ok).toBe(true);
    const copy={mode:'copy',floor:1,rect:[0,0,3,0],dx:2,dy:3,turns:1,mirror:true,toFloor:2};
    const copied=plan(copy);
    expect(copied.plan.rows.slice(-4)).toEqual([[2,6,20,13,'wall'],[2,5,20,13,'wall'],[2,4,20,13,'wall'],[2,3,20,13,'wall']]);
    expect(plan(copy).ok).toBe(false);
    expect(h.editing.tiles).toHaveLength(8);
    expect(plan({...copy,overwrite:true}).report.removed).toBe(4);
    expect(plan({mode:'erase',floor:1,rect:[0,0,10,10]}).plan.rows).toHaveLength(4);
    const after=h.editing.revision;
    expect(plan({mode:'move',floor:2,rect:[0,0,5,9],dx:20}).ok).toBe(false);
    expect(h.editing.revision).toBe(after);
  });

  it('checks imported dimensions, catalogue identity, elevation, bounds and overlay before changing a tile',()=>{
    const {plan}=setup();
    const blueprint=plan(room,'preview').plan;
    const add={mode:'import',floor:1,rect:[0,0,0,0],blueprint};
    const bad=rows=>plan({...add,blueprint:{...blueprint,rows}});
    for (const row of [[0,0,0,10,'door'],[0,0,2,10,'wall'],[0,0,0,0xffff,'wall'],[0,0,0,7600,'stair'],
      [0,0,0,10,'__proto__'],[20,0,0,10,'wall'],[0,0,90,10,'wall'],[0,0,0,10],null]) {
      expect(bad([row]).ok).toBe(false);
    }
    expect(bad(Array(2049).fill([0,0,0,10,'wall'])).ok).toBe(false);
    expect(plan(add).plan.rows).toEqual(blueprint.rows);
    expect(plan(add).ok).toBe(false);
  });

  it('identifies inaccessible surface islands and respects doors and stair landings',()=>{
    const floor=[1,1,0,1305,'floor'];
    const walls=[[1,0],[1,2],[0,1],[2,1]].map(([x,y])=>[x,y,0,10,'wall']);
    const upper=[2,2,20,1305,'floor'];
    expect(inspectFloorAccess([floor,...walls,upper],2)).toEqual([[[1,1]],[[2,2]]]);
    expect(inspectFloorAccess([floor,...walls,[1,2,0,1657,'door'],upper,[2,2,15,1849,'stair']],2)).toEqual([[],[]]);
  });

  it('requires an active nearby owner and sends a standard 0xD8 only after an accepted apply',()=>{
    const {registry,h,owner}=setup();
    const state={mobile:owner,ctx:{houses:registry},send:vi.fn()};
    const call=command=>handleNodeUOFeatureRequest(state,{feature:'housing.tools',
      payload:{operation:'architect',houseSerial:h.multiSerial,command,revision:h.editing.revision,change:room}});
    state.mobile={...owner,serial:1235};
    expect(call('apply').ok).toBe(false);
    state.mobile={...owner,x:250};
    expect(call('apply').ok).toBe(false);
    state.mobile=owner;
    expect(call('preview').ok).toBe(true);
    expect(state.send).not.toHaveBeenCalled();
    expect(call('apply').ok).toBe(true);
    expect(state.send.mock.calls[0][0][0]).toBe(0xd8);
  });
});
