// Shared by the ServUO importer and the standalone appearance audit.
function derivedGumps(artId, tiledata, gumps) {
  const tile = tiledata.statics?.[artId];
  const animationId = Number(tile?.animId ?? 0) | 0;
  if (!animationId) return { tile, animationId, male: 0, female: 0 };
  const male = gumps[animationId + 50000] ? animationId + 50000 : 0;
  const femaleSpecific = gumps[animationId + 60000] ? animationId + 60000 : 0;
  return { tile, animationId, male, female: femaleSpecific || male, femaleSpecific };
}

// Some decorations and quests reuse wearable statics without ever equipping
// them. Do not turn a hanging tunic or quest container into wearable gear.
const displayOnly = new Set([
  'KoiLamp','BackpackArtifact','LeatherTunicArtifact','StuddedLeggingsArtifact',
  'StuddedTunicArtifact','CandleLarge','EminosKatana','HaochisKatana','LuckyDagger',
  'UndeadGargMedallion','UndeadGargoyleMedallions','HangingChainmailLegs',
  'HangingRingmailTunic','ManaSpike','SaveItemPack','QuestHolder','XmlQuestTokenPack',
]);

export function enrichItemArt(record, tiledata, gumps) {
  if (record.visible === false || displayOnly.has(record.servuoClass)) return false;
  const artId = Number(record.artId);
  const resolved = derivedGumps(artId, tiledata, gumps);
  // Gargish cloth is split into contiguous female/male item pairs. The
  // female art is absent from the male bank and vice versa.
  if (artId>=0x403 && artId<=0x40A && resolved.animationId===654+artId-0x403) {
    const male=50000+(resolved.animationId|1), female=60000+(resolved.animationId&~1);
    if (gumps[male] && gumps[female]) Object.assign(resolved,{male,female});
  }
  // Formal shirts and flower garlands have no paperdoll plate in this
  // client. Keep their static and world animation, use a matching layer.
  if (!resolved.male) {
    const fallback=artId===0x2310?435:[0x2305,0x2306].includes(artId)?962:0;
    if (fallback && gumps[50000+fallback] && gumps[60000+fallback]) {
      Object.assign(resolved,{male:50000+fallback,female:60000+fallback});
    }
  }
  // The supplied client has the Fur Boots wearable animation but omits its
  // otherwise conventional gump slot. Use the visually compatible boots
  // paperdoll pair explicitly; leaving it implicit makes the item disappear.
  if (!resolved.male && artId === 0x2307) {
    record.clothing = true;
    record.equipLayer = Number(resolved.tile?.layer ?? 3) | 0;
    record.paperdollGumpId = 50477;
    record.paperdollMaleGumpId = 50477;
    record.paperdollFemaleGumpId = 60477;
    return true;
  }
  if (!resolved.male) return false;
  const layer = Number(resolved.tile?.layer ?? record.equipLayer ?? 0) | 0;
  if (layer <= 0 && !record.clothing) return false;
  record.clothing = true;
  if (layer > 0) record.equipLayer = layer;
  record.paperdollGumpId = resolved.male;
  record.paperdollMaleGumpId = resolved.male;
  record.paperdollFemaleGumpId = resolved.female;
  return true;
}
