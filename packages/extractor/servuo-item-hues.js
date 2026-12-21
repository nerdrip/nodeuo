// pub57 supplies these hues through base constructors, resource tables,
// property setters or event configuration instead of a Hue literal.
const defaults=new Map();
for (const [hue, names] of [
  [0x0, 'Blowpipe ChickenLizardEgg JukaBow SoulstoneFragment'],
  [0x240, 'AquariumFishNet AquariumFishingNet'],
  [0x8A0, 'SpecialFishingNet'], // Usual colour. One in a hundred uses a random dye.
  [0x501, 'HouseRaffleDeed'],
  [0x1, 'BlackDyeTub RewardBlackDyeTub'],
  [0x2, 'BlueNinjaQuestTeleporter'],
  [0x6, 'PlagueBeastBackupOrgan'],
  [0x20, 'EarringBoxSet'],
  [0x21, 'PlagueBeastHeart'],
  [0x60, 'PlagueBeastRockOrgan'],
  [0x64, 'PlayerQuestBoard'],
  [0xD6, 'RobeOfTheEquinox'],
  [0xE8, 'ValentinesCardSouth'],
  [0x17E, 'GreenNinjaQuestTeleporter'],
  [0x1F4, 'QuestHolder'],
  [0x21E, 'MonkRobe'],
  [0x356, 'ExperimentalGem'],
  [0x455, 'AnniversaryRobe BlackScales ExplodingTarPotion HoodedShroudOfShadows'],
  [0x461, 'RunicAtlas'],
  [0x467, 'DustyAdventurersBackpack DustyExplorersBackpack DustyHuntersBackpack'],
  [0x47E, 'PadsOfTheCuSidhe WhiteNinjaQuestTeleporter'],
  [0x47F, 'FrostwoodBoard FrostwoodLog'],
  [0x481, 'KrampusMinionTalons'],
  [0x482, 'DarkTidesHorn DarkTidesTeleporter UzeraanTurmoilHorn UzeraanTurmoilTeleporter'],
  [0x485, 'GargishRunedSashOfWarding'],
  [0x486, 'RobeOfTheEclipse'],
  [0x489, 'BlazeDyeTub ConflagrationPotion GreaterConflagrationPotion'],
  [0x48D, 'ConfusionBlastPotion FoodEngraver GreaterConfusionBlastPotion LeatherContainerEngraver MetalContainerEngraver PetBrandingIron SpellbookEngraver WoodenContainerEngraver'],
  [0x4A7, 'AshBoard AshLog'],
  [0x4A8, 'YewBoard YewLog'],
  [0x4A9, 'HeartwoodBoard HeartwoodLog'],
  [0x4AA, 'BloodwoodBoard BloodwoodLog'],
  [0x4EC, 'OverseerSunderedBlade'],
  [0x4F2, 'ColdForgedBlade'],
  [0x4FE, 'LuminousRuneBlade'],
  [0x66D, 'DragonArms DragonChest DragonGloves DragonHelm DragonLegs RedScales VvVDragonArms'],
  [0x776, 'ReflectiveShadowPigment'],
  [0x77C, 'GlossyBluePigment'],
  [0x77F, 'GlossyFuchsiaPigment'],
  [0x783, 'LiquidSunshinePigment'],
  [0x789, 'DeepVioletPigment'],
  [0x78A, 'GleamingFuchsiaPigment'],
  [0x793, 'DeepBluePigment'],
  [0x798, 'PolishedBronzePigment'],
  [0x7A8, 'ShadowyBluePigment'],
  [0x7AC, 'VibrantCrimsonPigment'],
  [0x7AF, 'AuraOfAmberPigment'],
  [0x7B2, 'VibranSeagreenPigment'],
  [0x7BB, 'BlackAndGreenPigment'],
  [0x7C5, 'MurkyAmberPigment'],
  [0x7C8, 'MurkySeagreenPigment'],
  [0x7DA, 'OakBoard OakLog'],
  [0x814, 'DarkVoidPigment'],
  [0x835, 'NaturalDye PlantPigment'],
  [0x836, 'ShipsStrongbox'],
  [0x845, 'HornedHides HornedLeather'],
  [0x851, 'BarbedHides BarbedLeather GreenScales'],
  [0x89F, 'VeriteGranite VeriteIngot VeriteOre'],
  [0x8A4, 'OrcishKinMask'],
  [0x8A5, 'GoldGranite GoldIngot GoldOre'],
  [0x8A8, 'YellowScales'],
  [0x8AB, 'ValoriteGranite ValoriteIngot ValoriteOre'],
  [0x8AC, 'SpinedHides SpinedLeather'],
  [0x8B0, 'BlueScales'],
  [0x8FD, 'WhiteScales'],
  [0x966, 'ShadowIronGranite ShadowIronIngot ShadowIronOre'],
  [0x96D, 'CopperGranite CopperIngot CopperOre'],
  [0x972, 'BronzeGranite BronzeIngot BronzeOre'],
  [0x973, 'DullCopperGranite DullCopperIngot DullCopperOre'],
  [0x979, 'AgapiteGranite AgapiteIngot AgapiteOre'],
  [0x9C2, 'WhiteClothDyeTub WhiteLeatherDyeTub'],
  [0x9C4, 'ExodusSacrificalGargishDagger'],
  [0xA7C, 'MossyGreenPigment'],
  [0xA83, 'IntenseTealPigment'],
  [0xA95, 'OliveGreenPigment'],
  [0xA9A, 'MottledSunsetBluePigment'],
  [0xA9C, 'TyrianPurplePigment'],
  [0xAA0, 'MotherOfPearlPigment'],
  [0xAA3, 'StarBluePigment'],
  [0xAA5, 'VibrantOcherPigment'],
  [0xB8F, 'MarbleStatueMaker'],
  [0xB93, 'JadeStatueMaker'],
  [0xB97, 'BronzeStatueMaker'],
]) {
  for (const name of names.split(' ')) defaults.set(name,hue);
}

// A dye applied conditionally (e.g. to a completed order), or in a nested menu,
// is not the item's default colour. Do not freeze a random event into the import.
export function catalogueHue({className, baseName, body, hue}) {
  if (baseName==='SmallBOD') return 0; // Profession dye comes from the filled order.
  if (baseName==='BaseMagicFish') return Number(body.match(/:\s*base\s*\(\s*(\d+)\s*\)/)?.[1]??hue);
  if (defaults.has(className)) return defaults.get(className);
  const source=body.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g,'');
  const head=new RegExp('\\b'+className+'\\s*\\([^(){};]*\\)\\s*(?::\\s*(?:base|this)\\s*\\([^{};]*\\)\\s*)?\\{([^{}]*)','g');
  for(const [,block] of source.matchAll(head)) {
    const direct=block.match(/(?:^|;)\s*(?:this\.)?Hue\s*=\s*(0x[\da-f]+|\d+)\s*;/i);
    if (direct) return Number(direct[1]);
  }
  return hue;
}
