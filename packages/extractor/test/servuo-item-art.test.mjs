import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { servuoAppearance } from '../servuo-item-art.js';

const root=join(import.meta.dirname,'../../..');
const items=JSON.parse(readFileSync(join(root,'apps/scripts/src/data/config/item-types.json'),'utf8'));
const all=Object.values(items);
const family=base=>all.filter(r=>r.base===base);
const forms=kind=>all.filter(r=>r.servuoArt?.kind===kind);

test('the graphic argument follows ServUO constructor signatures, including valid index zero',()=>{
  const scroll={className:'Example',baseName:'SpellScroll',body:': base(0, 0x1F2E, amount)'};
  assert.equal(servuoAppearance(scroll).artId,0x1F2E);
  assert.equal(servuoAppearance({...scroll,body:': base(spellDef.SpellId, 0x4079, 1)'}).artId,0x4079);
  assert.throws(()=>servuoAppearance({...scroll,body:':base(0)'}),/Cannot resolve/);
  const bases=new Map([['BaseBoatDeed',{body:': base(0x14F2)'}],['BaseDockedBoat',{body:': base(0x14F4)'}]]);
  for(const [baseName,id] of [['BaseBoatDeed',0x14F2],['BaseDockedBoat',0x14F4]]){
    assert.equal(servuoAppearance({baseName,body:':base(0x00,Point3D.Zero)'},bases).artId,id);
    assert.equal(family(baseName).length,12);
    assert.ok(family(baseName).every(row=>row.artId===id));
  }
  assert.equal(items.ClumsyScroll.artId,0x1F2E);
  assert.equal(items.ReactiveArmorScroll.artId,0x1F2D);
  assert.equal(items.SpellStone.artId,0x4079);
  assert.equal(items.ScrollOfAlacrity.artId,0x14EF);
  assert.equal(items.StarRoomGate.artId,0x1FD4);
  assert.equal(items.MoonstoneGate.artId,0x0F6C);
});

test('all 114 shipped spell scrolls agree with the second constructor argument when ServUO is installed',
  {skip:!existsSync(join(root,items.ClumsyScroll.source))},()=>{
    assert.equal(family('SpellScroll').length,114);
    for(const row of family('SpellScroll')){
      const body=readFileSync(join(root,row.source),'utf8').split('class '+row.definitionId)[1].split(' class ')[0];
      const id=body.match(/:\s*base\s*\([^,()]+,\s*(0x[\da-f]+|\d+)\s*,/i);
      assert.equal(row.artId,Number(id[1]),row.definitionId);
    }
  });

test('all unpainted records have a source, distinct from conventional static art',()=>{
  for (const id of ['DisplayCache','Fists','UltimaStoreContainer']) assert.equal(items[id].servuoArt.kind,'internal');
  for (const id of ['AddonToolComponent','GMEthVirtual','GenericHouseDoor','HouseTeleporter','PreviewHouse']) assert.equal(items[id].servuoArt.kind,'parameter');
  assert.ok(forms('components').length >= 428);
  assert.ok(forms('multi').length >= 12);
  assert.ok(forms('marker').length >= 5);
  for (const row of all) {
    const art=row.servuoArt;
    if(!row.artId) assert.ok(['internal','parameter','components','multi'].includes(art?.kind),row.definitionId);
    if(!art) continue;
    if(art.kind==='marker') {
      assert.equal(row.visible,false);
      assert.equal(row.movable,false);
      assert.equal(row.equipLayer,undefined);
    }
    if(['multi','components','variant'].includes(art.kind)) {
      const ids=Object.values(art.variants);
      assert.ok(ids.length);
      assert.ok(ids.every(id=>Number.isInteger(id) && id>=(art.kind==='multi'?0:1) && id<=65535));
      if(art.kind==='multi') assert.equal(row.multiId,ids[0]);
      if(art.kind==='variant') assert.equal(row.artId,ids[0]);
    }
  }
  assert.equal(items.SmallBoat.multiId,0);
  assert.equal(items.SmallBoat.servuoArt.variants.South,2);
  assert.equal(items.OrcishGalleon.servuoArt.variants.South,0x1A);
  assert.equal(items.SpinningwheelEastAddon.servuoArt.variants.Idle,0x1019);
  assert.equal(items.Hatch.servuoArt.variants.HatchTile,0x07CD);
  assert.equal(items.MannedBlundercannon.servuoArt.variants.East,41667);
  assert.equal(items.HouseTeleporterTile.servuoArt.hues.Depleted,340);
  assert.equal(items.ShadowguardCanal.servuoArt.variants['NorthSouth · filled'],39910);
});

test('wands retain their actual hand and paperdoll art instead of a charge count',()=>{
  for(const row of family('BaseWand')){
    const forced=row.definitionId.startsWith('VvV');
    assert.equal(row.artId,forced?0x0DF3:0x0DF2);
    assert.equal(row.equipLayer,1);
    assert.equal(row.paperdollMaleGumpId,forced?50981:50980);
    assert.equal(row.paperdollFemaleGumpId,forced?60981:60980);
  }
});

test('books, house deeds and bulk orders use the item graphic rather than counts, plans or locations',()=>{
  const books=family('BaseBook').filter(r=>r.servuoArt?.kind==='variant');
  assert.equal(books.length,62);
  for(const book of books) {
    assert.ok([0xFEF,0xFF1].includes(book.artId),book.definitionId);
    assert.deepEqual(Object.values(book.servuoArt.variants),[book.artId,book.artId+1]);
  }
  for(const deed of family('HouseDeed')) assert.equal(deed.artId,0x14F0,deed.definitionId);
  for(const order of [...family('SmallBOD'),...family('LargeBOD')]) assert.equal(order.artId,0x2258,order.definitionId);
  assert.equal(items.SmallShop.multiId,0xA0);
  assert.equal(items.SmallShop.servuoArt.variants.Marble,0xA2);
  assert.equal(items.Castle.multiId,0x7E);
  assert.equal(items.TrinsicKeep.multiId,0x147E);
  assert.equal(items.BaseBazaarMulti.servuoArt.kind,'parameter');
  assert.equal(items.JackInTheBox.base,'Item');
  assert.equal(items.JackInTheBox.artId,40804);
});

test('construction parts and invisible effects cannot become empty static previews',()=>{
  assert.equal(items.Teleporter.visible,false);
  assert.equal(items.LightSource.servuoArt.kind,'marker');
  assert.equal(items.DarkSource.servuoArt.kind,'marker');
  assert.equal(items.SpawnPersistence.servuoArt.kind,'internal');
  assert.deepEqual(items.HouseLadderAddon.servuoArt.nonVisualParts,[0x3DB6,0x3DB7]);
  assert.equal(items.DarkWoodWall.servuoArt.variants.Corner,6);
  assert.equal(items.DarkWoodWall.servuoArt.variants.EastWallVShort,25);
  assert.equal(items.MetalHouseDoor.servuoArt.variants['WestCW · open'],0x676);
  const helpers=new Set([1,0x1646,0x1647,0x3728,0x3DB6,0x3DB7,0x44EA,0x44EB,0x44ED,0x44EE]);
  for (const row of all) {
    if (row.artId && row.servuoArt?.kind!=='marker') assert.ok(!helpers.has(row.artId),row.definitionId);
    if (row.servuoArt?.kind==='multi') continue;
    for (const id of Object.values(row.servuoArt?.variants??{})) assert.ok(!helpers.has(id),row.definitionId);
  }
});

test('native equipment, decorations and inherited colours retain their distinct meanings',()=>{
  assert.equal(items.HangingChainmailLegs.equipLayer,undefined);
  assert.equal(items.LeatherTunicArtifact.equipLayer,undefined);
  assert.equal(items.GargoyleTailFemale.artId,items.GargoyleTailMale.artId);
  assert.equal(items.BestialArms.equipLayer,19);
  assert.equal(items.BestialArms.artId,items.GargishLeatherArms.artId);
  for(const prefix of ['FemaleGargish','Gargish']) {
    assert.equal(items[prefix+'ClothArms'].paperdollMaleGumpId,50655);
    assert.equal(items[prefix+'ClothArms'].paperdollFemaleGumpId,60654);
  }
  assert.equal(items.EnhancedBandage.hue,0x8A5);
  assert.equal(items.GoldOre.hue,0x8A5);
  assert.equal(items.CopperIngot.hue,0x96D);
  assert.equal(items.BestialArms.hue,2010);
  assert.equal(items.AquariumFishNet.hue,0x240);
  assert.equal(items.SmallSmithBOD.hue,0);
  assert.equal(items.LampRoomTeleporter.servuoArt.hues.Centre,0x3FD);
});

test('verified client graphics supersede placeholder literals without losing the source ID',()=>{
  assert.equal(items.SculptureWoodCoin.servuoArtId,0xA493);
  assert.deepEqual(items.SculptureWoodCoin.servuoArt.variants,{Unlit:0xA4A3,Lit:0xA4A4});
  assert.equal(items.FetidEssenceStatuette.artId,0x2D92);
  assert.equal(items.MantraEffervescenceStatuette.artId,0x2D93);
  assert.equal(items.CorporealBrumeStatuette.artId,0x2D94);
  assert.equal(items.VerLorRegController.visible,false);
  assert.equal(items.VerLorRegController.equipLayer,undefined);
  assert.equal(items.ChaosShield.equipLayer,2);
  assert.equal(items.KoiLamp.equipLayer,undefined);
  assert.equal(items.KoiLamp.servuoArt.variants['West · lit'],0x4C4B);
});
