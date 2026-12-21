import assert from 'node:assert/strict';
import test from 'node:test';
import { addonAppearance } from '../servuo-addon-art.js';

const descriptor = (className, baseName, body) => ({className, baseName, body});
const parts = result => Object.values(result.servuoArt.variants);

test('an invisible anchor lists only distinct component graphics across parent and child layouts', () => {
  const parent = descriptor('Building', 'BaseAddon', 'AddComponent(new AddonComponent(0x399),1,0,8);');
  const room = descriptor('Room', 'Building', [
    'AddComponent(new LocalizedAddonComponent(455, 1060216), 13, 14, 15);',
    'AddComponent(new LocalizedAddonComponent(455, 1060216), 14, 14, 15);',
    'AddComponent(new AddonComponent(1), 0, 0, 0);',
    '// AddComponent(new AddonComponent(0xFFFF),0,0,0);',
    'AddComplexComponent((BaseAddon)this, 520, 0, 0, 0, 137, -1, "", 1);',
    'int[,] m_AddOnSimpleComponents = new int[,] { { 1000, -2, 13, 9 }, { 0xAAA, 4, -2, 0 } };',
    'private class InternalTimer { public InternalTimer() : base(5) {} }',
  ].join('\n'));
  const result = addonAppearance(room, new Map([['Building',parent]]));
  assert.equal(result.artId, 0);
  assert.equal(result.servuoArt.kind, 'components');
  assert.deepEqual(parts(result), [455,520,1000,0xAAA,0x399]);
  assert.equal(addonAppearance({...room,baseName:'BaseAddonDeed'},new Map()), undefined);
});

test('visible components and add-on containers resolve their own constructors, excluding nested classes', () => {
  const ctor = descriptor('Dummy','AddonComponent',
    'public Dummy() : this(0x1074) {} public Dummy(int itemID) : base(itemID) {} class Timer { Timer() : base(75) {} }');
  assert.equal(addonAppearance(ctor,new Map()).artId,0x1074);
  const fountain = descriptor('Fountain','BaseAddonContainer',
    'public Fountain() : this(10) {} public Fountain(int charges) : base(0x2AC0) {}');
  assert.equal(addonAppearance(fountain,new Map()).artId,0x2AC0);
  const aquarium = descriptor('Aquarium','BaseAddonContainer','class Examine { Examine() : base(6235,2) {} }');
  assert.deepEqual(parts(addonAppearance(aquarium,new Map())),[0x3060,0x3062]);
  const external = descriptor('Part','AddonComponent',
    'public Part(int itemID) : base(itemID) {} class Examine { Examine() : base(6195,2) {} }');
  const unknown = addonAppearance(external,new Map());
  assert.equal(unknown.artId,0);
  assert.equal(unknown.servuoArt.kind,'parameter');
  assert.equal(addonAppearance(descriptor('Layout','BaseAddon',''),new Map()).servuoArt.kind,'parameter');
});

test('an internal component belongs to its enclosing class even when a different one has the same short name', () => {
  const forge = descriptor('TemporaryForge','BaseAddon',
    'AddComponent(new InternalComponent(),0,0,0); class InternalComponent { InternalComponent() : base(0xFB1) {} }');
  const other = descriptor('InternalComponent','AddonComponent','InternalComponent() : base(0x9C18) {}');
  assert.deepEqual(parts(addonAppearance(forge,new Map([['InternalComponent',other]]))),[0xFB1]);
});

test('parameter previews follow component callers without promoting an arbitrary part to the default', () => {
  const component = descriptor('WaterContainerComponent','AddonComponent',
    'WaterContainerComponent(int itemID, int fullID, int maxQuantity) : base(itemID) {}');
  const sink = descriptor('Sink','BaseAddon', [
    'new WaterContainerComponent(0xA2AF, 0xA2B0, 100);',
    'new WaterContainerComponent(0xA2AF, 0xA2B1, 200);',
    'new AddonComponent(1234);',
  ].join('\n'));
  const deed = descriptor('Deed','BaseAddonDeed','new WaterContainerComponent(5555, 5556, 9);');
  const classes = new Map([component,sink,deed].map(d => [d.className,d]));
  const result = addonAppearance(component,classes);
  assert.equal(result.artId,0);
  assert.equal(result.servuoArt.kind,'parameter');
  assert.deepEqual(parts(result),[0xA2AF,0xA2B0,0xA2B1]);
  assert.equal(addonAppearance(component,new Map()).servuoArt.variants,undefined);
});

test('placement plans supply graphics from generators, deeds and house tables', () => {
  const classes = new Map([
    ['ShameGenerator',{body:'dictionary[new Point3D(-1, 0, 0)] = 2272; dictionary[new Point3D(1, 0, 0)] = 1059;'}],
    ['TreeStumpDeed',{body:'m_ItemID = 0xE56; m_ItemID = 0xE59;'}],
    ['MiniHouseInfo',{body:'new MiniHouseInfo(0x22E2, 4, 1011315); new MiniHouseInfo(1072215, 0x2318, 0x2317, 0x2319, 0x1);'}],
  ]);
  const layout = name => parts(addonAppearance(descriptor(name,'BaseAddon',''),classes));
  assert.deepEqual(layout('ShameWall'),[2272,1059]);
  assert.deepEqual(layout('TreeStump'),[0xE56,0xE59]);
  assert.deepEqual(layout('MiniHouseAddon'),[0x22E2,0x22E3,0x22E4,0x22E5,0x2318,0x2317,0x2319]);
});

test('sequential art, directional offsets and craft stations omit coordinates, charges and labels', () => {
  const layouts = [
    ['GiantWeb3','int itemID = 4290; int count = 4; AddComponent(new AddonComponent(itemID++),i,i,0);',
      [4290,4291,4292,4293]],
    ['Fountain','int itemID = 0x1731; new AddonComponent(itemID++); new AddonComponent(++itemID);',
      [0x1731,0x1733]],
    ['Tile','if (east) offset = 0; else offset = 4; new AddonComponent(5287 + offset);',[5287,5291]],
    ['Station','new AddonToolComponent(CraftSystem, 40323, 40324, 1155521);',[40323,40324]],
  ];
  for (const [name,body,expected] of layouts) {
    assert.deepEqual(parts(addonAppearance(descriptor(name,'BaseAddon',body),new Map())),expected,name);
  }
});
