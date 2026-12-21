import { afterEach, expect, it, vi } from 'vitest';
import { resolveItemType, setAuthoredType } from '../src/world/item-types.js';
import { studioDefinition } from '../src/admin/item-studio-routes.js';
import { _TEST as fillable } from '../../scripts/src/items/scripts/functional/fillable-container.js';
import fire from '../../scripts/src/spells/magery/circle4/fire-field.js';

const itemTypes={resolve:resolveItemType};
afterEach(()=>{
  vi.useRealTimers();
  setAuthoredType('pitcher',null);
});

it('resolves contents, hues and facings per call without changing the shipped template',()=>{
  const milk=fillable.resolveSpec({itemTypes},{type:'Pitcher',beverage:'Milk'});
  expect(milk.itemId).toBe(0x09F0);
  expect(resolveItemType('PITCHER',{content:'water',currentId:0x0FF9})).toMatchObject({artId:0x0FF9,itemId:0x0FF9});
  expect(resolveItemType('Pitcher')).toMatchObject({artId:0x0FF6,itemId:0x0FF6});
  expect(resolveItemType('BeverageBottle',{content:'wine',quantity:0})).toBeNull();
  expect(resolveItemType('SmugglersLiquor',{content:'EldadorElvenWine'})).toMatchObject({artId:0x099B,hue:540});
  expect(resolveItemType('SmallBoat')).toMatchObject({artId:0,multiId:0});
  expect(resolveItemType('SmallBoat',{variant:'West'})).toMatchObject({artId:0,multiId:3});
  expect(resolveItemType('ShadowguardCanal',{variant:'NorthSouth · filled'})).toMatchObject({artId:39910,hue:0});
  expect(resolveItemType('ClumsyWand',{variant:'Style 4'})).toMatchObject({itemId:0xDF5,equipLayer:1});
  expect(resolveItemType('ClumsyWand',{variant:'Style 4'}).paperdollGumpId).toBeUndefined();
  expect(resolveItemType('ClumsyWand').paperdollGumpId).toBe(50980);
});

it('preserves variants on a rename, honors explicit graphic overrides and safely detaches copies',()=>{
  const base=resolveItemType('Pitcher');
  setAuthoredType('pitcher',studioDefinition({name:'New name'},base,false,[]));
  expect(resolveItemType('Pitcher',{content:'Wine'}).artId).toBe(0x1F9B);
  const local=studioDefinition({artId:0x1234},base,false,[]);
  expect(local.servuoArt).toBeUndefined();
  setAuthoredType('pitcher',local);
  expect(fillable.resolveSpec({itemTypes},{type:'Pitcher',beverage:'Milk'}).itemId).toBe(0x1234);
  setAuthoredType('pitcher',null);
  expect(resolveItemType('Pitcher',{content:'Milk'}).itemId).toBe(0x09F0);
  const copy=studioDefinition({definitionId:'local-boat',artId:0x14F4},resolveItemType('SmallBoat'),true,[]);
  expect(copy.multiId).toBeUndefined();
  expect(copy.servuoArt).toBeUndefined();
  const marker=resolveItemType('PrismOfLightTele');
  expect(marker.visible).toBe(false);
  expect(studioDefinition({definitionId:'local-tile'},marker,true,[]).visible).toBeUndefined();
});

it('uses the perpendicular fire ribbon for each direction when casting in the world',()=>{
  vi.useFakeTimers();
  for(const [x,y,graphic] of [[6,0,0x3996],[0,6,0x398C]]){
    const tiles=[];
    const api={world:{mobiles:new Map()},itemTypes,combat:{animate(){}},protocol:{playSound(){}},
      game:{item:{create(data){tiles.push(data);return data;}}}};
    fire.cast(api,{sender:{serial:1,x:0,y:0},state:{sendSystemMessage(){}}},{x,y});
    expect(tiles.map(r=>r.itemId)).toEqual(Array(5).fill(graphic));
  }
});
