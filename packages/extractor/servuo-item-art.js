// Constructor signatures and state tables which aren't a literal Item(int itemID).
// Keep the source identity on the record. Only true inventory/world sprites belong
// in artId. An add-on component, a blueprint or a required argument is not one.
import { beverageAppearance } from '../../apps/scripts/src/_beverage-art.js';

function variant(note, variants, hues) {
  const name = Object.keys(variants)[0];
  return { artId: variants[name], ...(hues && { hue: hues[name] }),
    servuoArt: { kind: 'variant', note, variants, ...(hues && { hues }) } };
}
function indirect(kind, note, variants) {
  return { artId: 0, servuoArt: { kind, note, ...(variants && { variants }) } };
}
function indexed(ids, label) {
  return Object.fromEntries(ids.map((id, i) => [label+' '+(i+1), id]));
}
function literal(match, descriptor) {
  if (!match) throw Error('Cannot resolve item art for '+descriptor.className+' in '+descriptor.source);
  return Number(match[1]);
}
function hull(d) {
  const variants = {};
  // NorthID etc. include the damage offset only on galleons.
  const levels = d.baseName === 'BaseBoat' ? 1 : d.className === 'BritannianShip' ? 2 : 3;
  for (const facing of ['North','East','South','West']) {
    const id = literal(d.body.match(new RegExp('\\b'+facing+'ID\\s*\\{\\s*get\\s*\\{\\s*return\\s+(0x[\\da-f]+|\\d+)','i')),d);
    variants[facing] = id;
    for (let i=1;i<levels;i++) variants[facing+' · damage '+i] = id + i*4;
  }
  return { ...indirect('multi','The hull is a placed multi. Facing and damage select its blueprint.',variants),
    multiId: variants.North };
}
function refinement(component) {
  // Services/Armor Refinement/Items.cs, default Reinforcing / Blacksmith.
  const ids = component ? [19673,5163,11617,19672,5162,19674] : [19676,19675,19677,19676,19675,19677];
  const colors = component ? [2967,2587,0,2506,2952,2119] : [2970,2970,2970,2953,2953,2953];
  const variants = {}, hues = {};
  ids.forEach((id,i) => {
    const label = (i<3?'Reinforcing':'Deflecting')+' · '+['Smith','Tailor','Carpenter'][i%3];
    variants[label] = id;
    hues[label] = colors[i];
  });
  return variant('Craft and refinement determine the graphic and hue.',variants,hues);
}

export function servuoAppearance(d, classes) {
  const {className:name, baseName:base, body} = d;
  const beverage = beverageAppearance(name);
  if (beverage) return beverage;
  if (base === 'SpellScroll') {
    // SpellScroll(spellID, itemID, amount), also SpellStone(spellDef.SpellId, ...).
    return { artId: literal(body.match(/:\s*base\s*\(\s*[^,()]+,\s*(0x[\da-f]+|\d+)\s*,/i),d) };
  }
  if (base === 'BaseBoatDeed' || base === 'BaseDockedBoat') {
    // Derived constructors pass the hull index, including zero for SmallBoat.
    return { artId:literal(classes.get(base)?.body.match(/:\s*base\s*\(\s*(0x[\da-f]+)\s*\)/i),d) };
  }
  if (base === 'BaseBoat' || base === 'BaseGalleon') return hull(d);
  if (base === 'BaseWand') {
    const explicit = body.match(/\bItemID\s*=\s*(0x[\da-f]+|\d+)\s*;/i);
    if (explicit) return {artId:Number(explicit[1]),equipLayer:1};
    const list = classes.get(base)?.body.match(/:\s*base\s*\(\s*Utility\.RandomList\(([^)]+)\)/);
    if (!list) throw Error('Missing BaseWand art table');
    const ids = list[1].split(',').map(Number);
    return { ...variant('BaseWand chooses a style independently of charges.', indexed(ids,'Style')),equipLayer:1 };
  }
  if (base === 'MannedCannon') {
    // BaseGalleon.cs, cannon graphic rows in South / West / North / East order.
    const id = { MannedCulverin:16918, MannedCarronade:16922, MannedBlundercannon:41664 }[name];
    if (id) return variant('The ship sets the cannon facing.',{South:id,West:id+1,North:id+2,East:id+3});
  }
  if (base === 'BaseAddon' && /Spinningwheel(East|South)Addon$/.test(name)) {
    const id = literal(body.match(/AddComponent\(new AddonComponent\((0x[\da-f]+)\)/i),d);
    return indirect('components','The wheel is a component of an invisible add-on.',{Idle:id,Spinning:id+(name.startsWith('Elven')?-1:1)});
  }
  if (base === 'Teleporter' && d.artId === 0) {
    // The last number in Point3D is the destination Z coordinate.
    return {artId:0x1BC3,visible:false,movable:false, servuoArt:{kind:'marker',
      note:'Invisible travel trigger. The graphic ID is a placement marker.'}};
  }
  switch (name) {
    case 'ScrollOfAlacrity':
    case 'StarRoomGate':
      return { artId:literal(body.match(/\bItemID\s*=\s*(0x[\da-f]+)\s*;/i),d),
        ...(name==='StarRoomGate' && {movable:false}) };
    case 'MoonstoneGate': return {artId:0x0F6C,movable:false};
    case 'HouseTeleporterTile':
      return variant('The tile uses a charge hue or a veteran reward graphic.',
        {Charged:0x574A,Depleted:0x574A,Veteran:0x40BB},{Charged:541,Depleted:340,Veteran:0});
    case 'PickpocketDip':
      return variant('Add-on facing and swinging state select the component.',
        {South:0x1EC0,'South · swinging':0x1EC1,East:0x1EC3,'East · swinging':0x1EC4});
    case 'EnchantedGraniteCartAddon':
      return indirect('components','The cart uses two components per facing.',
        {South:0xA54B,'South · second part':0xA54D,East:0xA54A,'East · second part':0xA54C});
    case 'Hatch':
      return {...indirect('components','The hatch is assembled from repeated HatchTile components.',{HatchTile:0x07CD}),hue:2969};
    case 'GMEthereal': {
      const names = body.match(/enum EtherealTypes\s*\{([^}]+)\}/)[1].split(',').map(s=>s.trim());
      const ids = [...body.matchAll(/new EtherealInfo\((\w+),\s*\w+\)/g)];
      if (ids.length!==names.length) throw Error('Staff mount list mismatch');
      return variant('The selected mount determines the inventory statuette.',
        Object.fromEntries(ids.map((m,i)=>[names[i],Number(m[1])])));
    }
    case 'RefinementComponent': return refinement(true);
    case 'RefinementItem': return refinement(false);
    case 'LeverPuzzleStatue':
      return {...variant('The Doom lever puzzle places a statue for each facing.',{First:0x12D8,Second:0x12D9}),hue:0x44E};
    case 'FireFieldItem':
      return variant('The field follows the direction of the spell.',{'East–west':0x398C,'North–south':0x3996});
    case 'GooeyMaggotSlime': {
      const ids = body.match(/Utility\.RandomList\(([^)]+)\)/)[1].split(',').map(Number);
      return {...variant('The effect chooses one of these graphics at creation.',indexed(ids,'Style')),hue:363};
    }
    case 'ShadowguardCanal': {
      const variants={}, hues={};
      for (const [,flow,id] of body.matchAll(/case Flow\.(\w+):\s*ItemID\s*=\s*(\d+);/g)) {
        variants[flow]=Number(id); hues[flow]=2500;
        variants[flow+' · filled']=Number(id)-1; hues[flow+' · filled']=0;
      }
      return variant('Direction and water level determine the canal tile.',variants,hues);
    }
    case 'AddonToolComponent': return indirect('parameter','The crafting station supplies its active and inactive graphics.');
    case 'GenericHouseDoor': return indirect('parameter','The house supplies the door art. Facing and open state offset the base ID.');
    case 'HouseTeleporter': return indirect('parameter','The house design supplies the teleporter tile ID.');
    case 'GMEthVirtual': return indirect('parameter','The staff mount supplies both graphic IDs at runtime.');
    case 'PreviewHouse': return indirect('parameter','The placement cursor supplies a house blueprint ID.');
    case 'DisplayCache': return indirect('internal','Private vendor display cache. It has no player-facing graphic.');
    case 'UltimaStoreContainer': return indirect('internal','Internal store container. Its contents have their own graphics.');
    case 'Fists': return indirect('internal','Unarmed combat uses the character animation. There is no weapon sprite.');
  }
}
