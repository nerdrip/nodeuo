// ServUO pub57. Non-literal defaults verified against the concrete item
// constructors. Keep this data separate from user templates and shard overrides.
// A size, price, sound ID or constructor argument is never a fallback sprite.
const range = (start, count) => Array.from({length:count}, (_,i) => start+i);

// Graphic passed by the caller. There is no single stand-alone item of this type.
const supplied = new Set(`
  AbyssKey ArenaExitBanner BaseBalmOrLotion BaseBook BaseCarvablePumpkin BaseCrabAndLobster
  BaseDecayingItem BaseEngravingTool BaseEntryBook BaseFish BaseGumshoeForensicItem BaseHighseasFish
  BaseHolidayWallArt BaseMagicalFood BasePaintedMask BasePiece BaseShield BaseSliding BaseStatuette
  BaseSwitch BaseTrash BaseTreasureChest BaseUtensil BattleFlag BloodyFootPrints ChamberSwitch
  CityDonationItem CityMessageBoard ClickTeleporter ClonedItem CollectionStatuette CraftableFurniture
  DamageableItem DeckItem DecorativeCarpet EodonianPotion EtherealMount FreezeItem FurnitureContainer
  GalleonHold GenericBeard GenericHair HintItem HoldItem HoodedBritanniaRobe HotItemChest
  LocalizedSign LocalizedStatic ManaDrainItem MarkerItem MasterCraftsmanTalisman MasterKey
  MasterThinkerDecor MorphItem MountItem OozeItem Ornament PeerlessKey PlagueBeastComponent
  PlagueBeastInnard PlagueBeastVein RaisableItem RareCrabAndLobster RareFish SecretWall
  ShadowguardCypressFoilage ShadowguardSpigot ShipLadder ShipSign ShipWheel ShipwreckedItem
  SilverSaplingReplica SimpleArtifact SpellScroll SubtextSign SutekIngredientItem TestDamageableItem
  ToggleItem TombOfKingsSecretDoor TransferItem TransientItem TreeTrunk TrophyAddon ValentinesCard
  VesperCollectionStatuette WarningItem WeaponPad WrongBedrollBase XmlTextEntryBook
`.trim().split(/\s+/));

// These objects start hidden. Their marker or trap graphic belongs to the
// controller, even where tiledata would normally identify an equipment layer.
const hidden = new Set(`
  AbyssBarrier BedrollSpawner BlightedGroveTele BlightedGroveTreeInTele BlightedGroveTreeOutTele
  BountyQuestSpawner ChampionSpawn ConditionTeleporter CrystalLotusPuzzle DespiseController
  DespiseTeleporter DuganMissingQuestCorpse EffectController ExodusChest ExperimentalRoomBlocker
  ExperimentalRoomController FactionExplosionTrap FactionGasTrap FactionSawTrap FactionSpikeTrap
  FlameSpurtTrap FlintLostBarrelHint FlintLostLogbookHint GauntletSpawner GoblinFloorTrap
  GuardianBarrier HaochisKatanaGenerator InternalTeleporter InvasionController KeywordTeleporter
  KhaldunCampBlocker KhaldunChest KotlBattleSimulator MasterThinkerContoller MiniChamp
  MyrmidexPitTeleporter MyrmidexQueenTeleporter NaxMarker ParoxysmusTele ParoxysmusTeleFel
  PeerlessTeleporter PrimevalLichPuzzle PrismOfLightAltar ProximitySpawner PuzzleRoomTeleporter
  PvPWarnTeleporter QuestHintItem QuestLeadersStone SBMessageTrigger SacredQuestBlocker
  ShameTeleporter ShameWallTeleporter SimpleTileTrap SkillTeleporter SorcerersPlateController Spawner
  Teleporter TimeoutGoal TimeoutTeleporter ToKTeleporter TrapDoor UnderworldTele VaultOfSecretsBarrier
  VvVSigil WaitTeleporter Warehouse WayPoint WrongMazeWall XmlSpawner VerLorRegController
  NoHousingItem BattleSpawner HuntingSystem VoidPoolController NavreysController
`.trim().split(/\s+/));

// Retain IDs referenced by older shards, even when pub57 excludes the class.
const retired = new Set(`
  FlouredBreadBoard GMStone HeavyFragShot HeavyHotShot HeavyScatterShot HumanBrigandCamp LavaStone
  LightFragShot LightHotShot LightScatterShot Pizza UncookedPizza
`.trim().split(/\s+/));

// Fixed defaults and pools from constructors, inherited overrides and factories.
// Group classes sharing the same selection, never sample randomness during import.
const graphics = new Map();
for (const [ids, names] of [
  [[0x44E6, 0x44E5], 'AbyssalDragonfish AutumnDragonfish SpringDragonfish SummerDragonfish WinterDragonfish'],
  [[0x2645, 0x2B6E], 'AegisOfGrace'],
  [0x1EB8, 'AmeliasToolbox'],
  [0x1F08, 'AmuletOfRighteousness'],
  [0x13E3, 'AndrosGratitude'],
  [[0x3678, 0x3679], 'AnniversaryPromotionalToken'],
  [0xDC8, 'AquariumFishNet'],
  [[0xE9C, 0xEB2, 0xEB3], 'ArachnidDoom NaturesTears PrimordialDecay'],
  [[0x9DB4, 0x9DB3], 'AutomatonStatue'],
  [0xA333, 'BagOfGems'],
  [range(0x2F58, 4), 'BaseTalisman RandomTalisman'],
  [[0x2306, 0x2305], 'BegFlowerGarland'],
  [0x4052, 'FishermansChestguard'],
  [[0x4305, 0x4304], 'BlackMarlin BlueMarlin LavaFish UnicornFish'],
  [[0x1EA7, 0x136C], 'Blackrock'],
  [[0x122A, 0x122B, 0x122C, 0x122D, 0x122E, 0x122F, 0x1645], 'Blood'],
  [0x2ADC, 'BlueSoulstone'],
  [range(0x1B09, 8), 'BonePile'],
  [range(0x4E2, 8), 'BricksFloor1'],
  [range(0x537, 4), 'BricksFloor2'],
  [0xDF8, 'BritannianWool TaintedWool'],
  [0x14F0, 'BananaHoardAddonDeed BrokenBedDeed BrokenVanityDeed CityBannerDeed CurtainsDeed GardenShedDeed HangingAxesDeed HangingSwordsDeed HearthOfHomeFireDeed HouseLadderDeed KoiPondDeed RaisedGardenDeed RewardScrollDeed StoneAnkhDeed StoneStatueDeed UnmadeBedDeed VanityDeed WallBannerDeed WoodenCoffinDeed'],
  [[0xC19, 0xC1A], 'BrokenChair'],
  [0x14E0, 'Bucket'],
  [range(0x2BDD, 4), 'CandyCane'],
  [0x4224, 'Cannonball FlameCannonball FrostCannonball HeavyCannonball LightCannonball'],
  [[0xF69, 0xF67], 'CanvaslessEasel'],
  [range(0x53B, 4), 'CaveFloorCenter'],
  [[0x544, 0x545, 0x546], 'CaveFloorEast'],
  [[0x54D, 0x54E, 0x54F], 'CaveFloorNorth'],
  [[0x541, 0x542, 0x543], 'CaveFloorSouth'],
  [[0x54A, 0x54B, 0x54C], 'CaveFloorWest'],
  [0xEFA, 'AnonsSpellbook ClaininsSpellbook ConjurersGrimoire CultistsRitualTome HallowedSpellbook ScrappersCompendium Spellbook TomeOfEnlightenment TomeOfLostKnowledge'],
  [0x104B, 'Clock ClockTime'],
  [range(0x515, 4), 'CobblestonesFloor'],
  [[0x9A25, 0x9A24], 'CoffeePod'],
  [[0x1D1A, 0x1D1B, 0x1D1C, 0x1D37, 0x1D38, 0x1D39], 'CoffinPiece'],
  [[0x10D7, 0x10D6], 'ColoredSmallWebs'],
  [[0x3AFB, 0x3AF9, 0x3AFA], 'Coral'],
  [[0x44D1, 0x44D2], 'AppleCrab BlueCrab Crab DungeonessCrab KingCrab RockCrab SnowCrab SpiderCrab StoneCrab TunnelCrab VoidCrab'],
  [range(0x4792, 4), 'CreepingVine'],
  [0x1F19, 'CrystalTeleporter'],
  [0x6A9, 'CusteauPerronHouseDoor'],
  [range(0x52F, 4), 'DarkSandstoneFloorN'],
  [range(0x533, 4), 'DarkSandstoneFloorW'],
  [[0x1024, 0x1025], 'DecoArrowShafts'],
  [[0x1560, 0x1561], 'DecorativeAxeNorth'],
  [[0x1562, 0x1563], 'DecorativeAxeWest'],
  [[0x155C, 0x155D], 'DecorativeBowNorth'],
  [[0x155E, 0x155F], 'DecorativeBowWest'],
  [[0xA0E1, 0xA0E2, 0xA0E3, 0xA0E4, 0xA0E5, 0xA0ED, 0xA11B, 0xA11C, 0xA11F, 0xA120, 0xA121, 0xA122, 0xA123, 0xA124, 0xA125, 0xA128, 0xA12B], 'DecorativePlant'],
  [0x6380, 'DecorativeShardShield'],
  [0x156C, 'DecorativeShield'],
  [[0x1582, 0x1583], 'DecorativeShieldSword1North'],
  [[0x1634, 0x1635], 'DecorativeShieldSword1West'],
  [[0x1584, 0x1585], 'DecorativeShieldSword2North'],
  [[0x1636, 0x1637], 'DecorativeShieldSword2West'],
  [range(0x2CF9, 4), 'DecorativeVines'],
  [range(0x224E, 4), 'DemonSkull'],
  [0xE74, 'DirtySnowballs'],
  [0x2831, 'DoomRecipeScroll'],
  [0x2234, 'DragonHeadOld'],
  [[0x44C4, 0x44C3], 'DungeonPike GreatBarracuda ReaperFish YellowtailBarracuda ZombieFish'],
  [[0x163B, 0x163A], 'DustyPillow'],
  [0xE42, 'EminosKatanaChest'],
  [0xA0E8, 'EnchantedWheelbarrow'],
  [0x406A, 'ExodusSacrificalGargishDagger'],
  [0xFBE, 'ExperimentalBook'],
  [0xCB6, 'FarmableCabbage FarmableLettuce'],
  [0xC76, 'FarmableCarrot'],
  [range(0xC51, 4), 'FarmableCotton'],
  [[0x1A99, 0x1A9A, 0x1A9B], 'FarmableFlax'],
  [0xC6F, 'FarmableOnion'],
  [[0xC5E, 0xC5F, 0xC60], 'FarmablePumpkin'],
  [[0xC61, 0xC62, 0xC63], 'FarmableTurnip'],
  [range(0xC55, 4), 'FarmableWheat'],
  [0x2FB7, 'BaseQuiver ElvenQuiver Feathernock QuiverOfBlight QuiverOfElements QuiverOfFire QuiverOfIce QuiverOfLightning QuiverOfRage'],
  [0x404, 'FemaleGargishClothArmsArmor'],
  [0x406, 'FemaleGargishClothChestArmor'],
  [0x408, 'FemaleGargishClothKiltArmor'],
  [0x40A, 'FemaleGargishClothLegsArmor'],
  [0x99B, 'Firebomb MelisandesFermentedWine'],
  [[0x398C, 0x3996], 'FireField'],
  [range(0x9CC, 4), 'Fish'],
  [[0xC30, 0xC2D, 0xC2E, 0xC2F], 'FloorTrapComponent'],
  [[0x8E8, 0x8E2, 0x8E3, 0x8E6], 'Flowstone'],
  [range(0x1224, 5), 'ForgedArtwork'],
  [0xFB7, 'ForgedMetalOfArtifacts'],
  [0x993, 'FruitBasket'],
  [[0x295E, 0x295C], 'Futon'],
  [0x46B4, 'GargishRunedSashOfWarding'],
  [0xA347, 'GargishSkullGnarledStaff'],
  [0xA345, 'GargishSkullLongsword'],
  [[0xE85, 0xE86], 'GargoylesPickaxe'],
  [0x11A8, 'GasTrap'],
  [0x4B8F, 'GateTeleporter'],
  [[0x4B49, 0x4B4A], 'GeodeEast'],
  [[0x4B4D, 0x4B4E], 'GeodeSouth'],
  [[0x4307, 0x4306], 'FireFish GiantSamuraiFish Kingfish SeekerFish'],
  [[0x232A, 0x232B], 'GiftBox GiftBoxNeon WinterGiftPackage2003'],
  [[0x46A6, 0x46A5], 'GiftBoxRectangle'],
  [[0x2BE2, 0x2BE1], 'GingerBreadCookie'],
  [[0xD91, 0xD82], 'GoldBranch SilverBranch'],
  [[0x1AE2, 0x1AE3, 0x1AE4], 'GoldenSkull'],
  [[0x4303, 0x4302], 'CrystalFish FairySalmon GoldenTuna HolyMackerel RainbowFish'],
  [0xD1A, 'GrapeBunch'],
  [range(0xD1B, 10), 'GrapeVine'],
  [0x1086, 'GreaterBraceletOfBinding'],
  [0xA097, 'GreenGoblinStatuette'],
  [[0x50F, 0x510], 'GreenMarbleFloor'],
  [[0x2BD9, 0x2BDA], 'GreenStocking'],
  [range(0x4FC, 4), 'GreyFlagstones'],
  [0xA095, 'GreyGoblinStatuette'],
  [range(0x511, 4), 'GreyMarbleFloor'],
  [[0xC6A, 0xC6B, 0xC6C, 0x4694], 'HalloweenPumpkin'],
  [0x13E4, 'HammerOfHephaestus'],
  [0x1FD4, 'HarrowerGate'],
  [0x14EC, 'BuriedRichesTreasureMap HiddenTreasuresTreasureMap TreasureMap'],
  [range(0x11C8, 5), 'HolidayPottedPlant'],
  [[0xCD7, 0x1B7E], 'HolidayTree'],
  [0xA511, 'HorseStatue'],
  [[0x2208, 0x2209, 0x221D, 0x2228, 0x2FDC, 0x2FDD], 'IceCrystals'],
  [[0x122F, 0x122A], 'IcyPatch'],
  [[0x48E2, 0x48E0], 'ValentineBear'],
  [range(0xEE3,4), 'SpiderWebbing'],
  [[0x3EB1, 0x3EB2], 'Plank'],
  [[0x3E4E, 0x3EBE, 0x3E63, 0x3EC4, 0x3E76], 'Rudder'],
  [[0x14F8, 0xA468, 0xA467], 'MooringBlock'],
  [[0x3E4E, 0xA42E, 0xA44A, 0xA459, 0xA43C], 'PumpkinRudder'],
  [[0x108E, 0x108C], 'ChamberLever'],
  [[0x2124, 0x2135], 'VvVSteedStatuette'],
  [0x1982, 'InternalItem2'],
  [0x1010, 'Key'],
  [0x67B, 'KotlDoor'],
  [0xE80, 'KronusScrollBox'],
  [[0x44C6, 0x44C5], 'BullFish GiantKoi LanternFish StoneFish'],
  [[0xDC5, 0xDC4], 'LavaBerryBush'],
  [range(0x1364, 6), 'LavaRock'],
  [0xEFF, 'LesserPigmentsOfTokuno MetalPigmentsOfTokuno'],
  [[0x1092, 0x108C, 0x108D, 0x108E, 0x108F, 0x1090, 0x1091, 0x1093, 0x1094, 0x1095], 'Lever'],
  [[0x44D3, 0x44D4], 'BloodLobster BlueLobster CrustyLobster DreadLobster FredLobster HummerLobster Lobster RockLobster ShovelNoseLobster SpineyLobster VoidLobster'],
  [[0x14FD, 0x14FE], 'Lockpicks'],
  [[0x468D, 0x468E, 0x468F], 'Lollipops'],
  [[0x1EE1, 0x1EEA, 0x1EF3, 0x1EFC], 'MagicalDoor'],
  [0x4142, 'Mailbox'],
  [[0x50D, 0x50E], 'MarbleFloor'],
  [range(0x495, 4), 'MarblePavers'],
  [0x410A, 'MasterSkeletonKey Skeletonkey'],
  [[0x1364, 0x1365, 0x1366], 'Meteorite'],
  [[0x9ED, 0xB46, 0xB48], 'MinotaurArtifact'],
  [range(0xC8F, 4), 'MinotaurHedge'],
  [0x20DA, 'MonsterStatuette'],
  [0x4000, 'MysticsGarb'],
  [[0x1361, 0x1362, 0x1364, 0x1365, 0x1367], 'NiterDeposit'],
  [0x2307, 'PadsOfTheCuSidhe'],
  [[0x4A92, 0x4A93], 'PaintedDaemonMask'],
  [[0x4A90, 0x4A91], 'PaintedEvilClownMask'],
  [[0x4BA5, 0x4BA6], 'PaintedEvilJesterMask'],
  [[0x4A8E, 0x4A8F], 'PaintedPlagueMask'],
  [[0x4BA7, 0x4BA8], 'PaintedPorcelainMask'],
  [0xE7C, 'ParagonChest'],
  [0x1BC3, 'ParoxysmusTele ParoxysmusTeleFel'],
  [0x9CA7, 'PetTigerCubStatuette'],
  [0x3FFE, 'PhillipsWoodenSteed'],
  [[0x3AE, 0x3486, 0x348B], 'Pier'],
  [0x1602, 'PlantItem'],
  [range(0xA1CE, 12), 'PolishedMeteorite'],
  [0xDD6, 'PeculiarFish PrizedFish TrulyRareFish WondrousFish'],
  [0x42BF, 'PropheticManuscript'],
  [0x999F, 'PulledPorkPlatter'],
  [0x99A0, 'PulledPorkSandwich'],
  [[0x469C, 0x469B], 'PumpkinScarecrow'],
  [0xE3B, 'QuestHolder'],
  [0x1093, 'RaiseSwitch'],
  [0x32F3, 'RedSoulstone'],
  [[0x2BDB, 0x2BDC], 'RedStocking'],
  [[0x19AA, 0x19BB], 'RewardBrazier'],
  [range(0x1E0F, 6), 'RewardPottedCactus'],
  [[0x1B17, 0x1B18], 'RibCage'],
  [[0x469A, 0x4699], 'RuinedTapestry'],
  [0x22C5, 'Runebook'],
  [0x9C16, 'RunicAtlas'],
  [0xE76, 'SalvageBag'],
  [range(0x500, 4), 'SandFlagstones'],
  [range(0x525, 4), 'SandstoneFloorN'],
  [range(0x529, 4), 'SandstoneFloorW'],
  [0x4A9A, 'SantaStatue'],
  [0x11AC, 'SawTrap'],
  [0x14EF, 'ScrollOfTranscendence'],
  [0x25BA, 'SeahorseStatuette'],
  [0x9707, 'SecretChest'],
  [0x108F, 'SecretSwitch'],
  [[0x312E, 0x312D], 'SeveredElfEars'],
  [[0x3130, 0x312F], 'SeveredHumanEars'],
  [[0x3B13, 0x3B12], 'Shell'],
  [0xE2E, 'SingingBall'],
  [0xA343, 'SkullGnarledStaff'],
  [0xA341, 'SkullLongsword'],
  [[0xDD6, 0xDD7], 'SmallFish'],
  [[0xE43, 0xE3C, 0xE3D, 0xE3E, 0xE3F, 0xE40, 0xE41, 0xE42], 'SmugglersCache'],
  [0x2805, 'SnakeCharmerFlute'],
  [[0x2328, 0x2329], 'Snowman'],
  [[0x8E0, 0x8E2, 0x8E3, 0x8E5, 0x8E6], 'SnowPileDeco'],
  [0x2A93, 'SoulStone VioletSoulstone'],
  [range(0x2AA1, 9), 'SoulstoneFragment'],
  [range(0x9955, 11), 'SpikeHead'],
  [0x119A, 'SpikeTrap'],
  [[0x8EA, 0x8E0, 0x8E1, 0x8E4, 0x8E5, 0x8E7, 0x8E9], 'Stalagmite'],
  [range(0x170B, 8), 'StoneFootwear'],
  [[0x48DF, 0x47DC, 0x47DD, 0x47DE, 0x47DF, 0x47E0, 0x47E5, 0x48DC, 0x48DD, 0x48DE], 'StonePaver'],
  [range(0x521, 4), 'StonePaversDark'],
  [range(0x519, 4), 'StonePaversLight'],
  [range(0x51D, 4), 'StonePaversMedium'],
  [[0x4249, 0x4248], 'Swab'],
  [[0x2231, 0x222E, 0x222F, 0x2230], 'TaintedMushroom'],
  [[0x3024, 0x3020, 0x3021, 0x3022, 0x3023], 'ThornyBriar'],
  [[0xEDE, 0xED7, 0xED8, 0xED9, 0xEDA, 0xEDB, 0xEDC, 0xEDD], 'TombstoneOfTheDamned'],
  [[0x1EBA, 0x1EBB], 'ToolKit'],
  [[0x1A07, 0x1A08], 'TormentedChains'],
  [range(0x122A, 6), 'TragicRemainsOfTravesty'],
  [[0x991, 0x992], 'DecoTray TravestysFineTeakwoodTray'],
  [[0x1E15, 0x1E16], 'TravestysSushiPreparations'],
  [[0x9A9, 0xE3C, 0xE3E], 'KhaldunChest TreasureLevel1 TreasureLevel1h'],
  [[0xE77, 0x9A9, 0x9AB, 0xE3C, 0xE3E, 0xE40, 0xE42, 0xE7F], 'TreasureLevel2'],
  [[0x9AB, 0xE40, 0xE42], 'TreasureLevel3 TreasureLevel4'],
  [0x14FD, 'TreasureSeekersLockpick'],
  [[0x9D53, 0x9D55, 0x9D57, 0x9D59, 0x9D5B, 0x9D5D], 'TribalBanner'],
  [0xE83, 'Tub'],
  [0x13F8, 'UndertakersStaff'],
  [0xECB, 'UnknownRogueSkeleton'],
  [0x1822, 'DarkTidesTeleporter UzeraanTurmoilTeleporter'],
  [0xE75, 'VendorBackpack'],
  [[0x975, 0x974], 'VillageCauldron'],
  [range(0xCEB, 8), 'Vines'],
  [0x2198, 'VvVBladeTrap VvVColdTrap VvVEnergyTrap VvVExplosionTrap VvVPoisonTrap VvVTrap'],
  [[0x1D94, 0x1D95], 'WallBlood'],
  [0xE77, 'WaterBarrel'],
  [[0x1711, 0x170B], 'WaterloggedBoots'],
  [[0x10D7, 0x10D8, 0x10DD], 'Web'],
  [0xA567, 'WineRack'],
  [0x9B2, 'XmlQuestTokenPack'],
  [0x1F1C, 'XmlSpawner'],
]) {
  for (const name of names.split(' ')) graphics.set(name, ids);
}

function indexed(ids, label='Style') {
  if (!ids.length) throw Error('Empty ServUO artwork table for '+label);
  return Object.fromEntries([...new Set(ids)].map((id,i)=>[label+' '+(i+1), id]));
}

function choice(variants, note='ServUO selects the appearance when the item is created.', hues) {
  if (Array.isArray(variants)) variants = indexed(variants);
  return {artId:Object.values(variants)[0], ...(hues && {hue:Object.values(hues)[0]}),
    servuoArt:{kind:'variant', note, variants, ...(hues && {hues})}};
}

function suppliedArt(note, variants) {
  return {artId:0, servuoArt:{kind:'parameter', note, ...(variants && {variants})}};
}

function multi(variants) {
  return {artId:0, multiId:Object.values(variants)[0], movable:false, servuoArt:{kind:'multi',
    note:'The placed structure uses a multi blueprint. The deed has its own inventory graphic.', variants}};
}

function structure(d, classes) {
  const name=d.className;
  if (['BaseBazaarMulti','BaseContestHouse','HouseFoundation'].includes(name)) {
    return suppliedArt('Placement supplies the multi blueprint ID.');
  }
  if (d.baseName==='BaseContestHouse') {
    const id=d.body.match(/:\s*base\s*\(\s*ContestHouseType\.\w+\s*,\s*(0x[\da-f]+)/i);
    if (!id) throw Error('Missing contest blueprint for '+name);
    return multi({Blueprint:Number(id[1])});
  }
  if (d.baseName==='BaseHouse') {
    switch (name) {
      case 'SmallOldHouse': return multi({Plaster:0x64,Fieldstone:0x66,Brick:0x68,Wood:0x6A,'Wood and plaster':0x6C,Thatched:0x6E});
      case 'TwoStoryHouse': return multi({'Wood and plaster':0x76,Stone:0x78});
      case 'SmallShop': return multi({Stone:0xA0,Marble:0xA2});
      default: return multi({Blueprint:d.artId});
    }
  }
  if (d.baseName==='BaseCamp' || d.baseName==='BrigandCamp') {
    const owner=d.baseName==='BrigandCamp'?classes.get('BrigandCamp'):d;
    if (owner.artId!==0x1F6D) return multi({Camp:owner.artId});
    // Brigand camps use a dummy centre, then add the tent and fire separately.
    const ids=[...owner.body.matchAll(/AddItem\s*\(\s*new (?:Static|Item)\s*\(\s*(0x[\da-f]+|\d+)/gi)].map(m=>Number(m[1]));
    return {artId:0,servuoArt:{kind:'components',note:'The camp places separate items around an invisible centre.',
      variants:indexed(ids,'Part')}};
  }
}

function trophyArt(classes) {
  const variants={};
  for (const [,type,south,east] of classes.get('HuntingTrophyInfo').body.matchAll(
    /new HuntingTrophyInfo\(HuntType\.(\w+),\s*typeof\(\w+\),\s*(0x[\da-f]+),\s*(0x[\da-f]+)?/gi)) {
    variants[type+' · South']=Number(south);
    variants[type+' · East']=east?Number(east):Number(south)+1;
  }
  return variants;
}

function otherArt(d, classes) {
  const {className:name, baseName:base, body}=d;
  // The shared inventory mask has no worn animation. BaseCostume.EnMask
  // changes the mobile's body, with -1 meaning "keep the wearer's hue".
  if (name==='BaseCostume') return {costumeBody:0, costumeHue:-1};
  // Two artifacts implement the same visual change directly in OnAdded.
  // They keep their native slot and do not fall off on damage.
  if (base==='BaseCostume' || name==='BarreraaksRing' || name==='XenrrFishingPole') {
    const shape=base==='BaseCostume' ? /\bCostumeBody\s*=\s*([^;]+);/ : /\.BodyMod\s*=\s*([^;]+);/;
    const hue=base==='BaseCostume' ? /\bCostumeHue\s*=\s*([^;]+);/ : /\.HueMod\s*=\s*([^;]+);/;
    const costumeBody=Number(body.match(shape)?.[1]);
    const costumeHue=Number(body.match(hue)?.[1] ?? -1);
    if (!Number.isInteger(costumeBody) || costumeBody<1 || costumeBody>0xFFFF
      || !Number.isInteger(costumeHue) || costumeHue< -1 || costumeHue>0xFFFF) {
      throw Error('Check costume transformation for '+name);
    }
    return {inheritedArt:d.artId==null, costumeBody, costumeHue};
  }
  const building=structure(d,classes);
  if (building) return building;
  if (supplied.has(name)) return suppliedArt('The creator supplies the graphic. Choose an item ID for a standalone copy.');
  if (d.wallTypes && /\+\s*\(int\)type/.test(body)) {
    const names=d.wallTypes.replace(/\/\/[^\n]*/g,'').split(',').map(s=>s.trim()).filter(Boolean);
    if (names.some(s=>!/^\w+$/.test(s))) throw Error('Check wall offsets for '+name);
    return choice(Object.fromEntries(names.map((s,i)=>[s,d.artId+i])),'The wall type selects its shape.');
  }
  if (base==='HouseDeed') return {artId:0x14F0};
  if (base==='LargeBOD' || base==='SmallBOD') return {artId:0x2258};
  if (base==='BaseOre') return choice(range(0x19B7,4),'BaseOre selects the pile size.');
  if (base==='BaseBook') {
    const pool=body.match(/:\s*base\s*\(\s*Utility\.Random\(\s*(0x[\da-f]+)\s*,\s*(\d+)\s*\)/i);
    if (pool) return choice(range(Number(pool[1]), Number(pool[2])),'The constructor chooses a book cover.');
  }
  if (/\bDoorFacing\s+facing\b/.test(body)) {
    const offset=body.match(/(0x[\da-f]+)\s*\+\s*\(\s*2\s*\*\s*\(int\)facing/i);
    const start=offset?Number(offset[1]):({CraftableMetalHouseDoor:0x675,ExperimentalRoomDoor:0x6C5})[name];
    if (start) {
      const facings=/SlidingDoor$/.test(name)?['WestCW','EastCCW','WestCCW','EastCW']:
        ['WestCW','EastCCW','WestCCW','EastCW','SouthCW','NorthCCW','SouthCCW','NorthCW'];
      const variants={};
      facings.forEach((face,i)=>{
        variants[face+' · closed']=start+2*i;
        variants[face+' · open']=start+2*i+1;
      });
      return choice(variants,'Door orientation and open state select the graphic.');
    }
  }
  switch (name) {
    // A few literal pub57 overrides refer to different objects in this client.
    // Preserve the upstream number for diagnostics while binding the actual slot.
    case 'BestialArms': return {artId:0x0302,servuoArtId:0x4052}; // GargishLeatherArms, not plate chest
    case 'GargoyleTailFemale': return {artId:0x450D,servuoArtId:0x44C1}; // Gargoyle belt, not cannon fire
    case 'SculptureWoodCoin':
      return {...choice({Unlit:0xA4A3,Lit:0xA4A4},'The lit and unlit coin form a pair.'),servuoArtId:0xA493};
    // These statuettes pass a literal to the Serial constructor in pub57,
    // leaving a fresh instance with no ItemID. Use the named static tiles.
    case 'CorporealBrumeStatuette': return {artId:0x2D94,servuoArtId:0};
    case 'FetidEssenceStatuette': return {artId:0x2D92,servuoArtId:0};
    case 'MantraEffervescenceStatuette': return {artId:0x2D93,servuoArtId:0};
    case 'KoiLamp': return choice({'North · lit':0x4C49,'North · unlit':0x4C48,
      'West · lit':0x4C4B,'West · unlit':0x4C4A},'The facing and light state select the tile.');
    case 'LightSource':
    case 'DarkSource':
      return {artId:d.artId,visible:false,movable:false,servuoArt:{kind:'marker',
        note:'This light emitter has no visible pixels. The ID is retained for lighting.'}};
    case 'AllegianceIdol': return choice({Tribes:0x42CB,Myrmidex:0x2602},
      'The selected allegiance determines the idol.',{Tribes:0,Myrmidex:2503});
    case 'FlouredBreadBoard': // The commented-out recipe uses a placeholder 1234.
    case 'ChampionSpawnController':
    case 'ArisenController':
    case 'StealableArtifactsSpawner':
    case 'EffectItem':
    case 'GiantSpikeTrap':
    case 'SpawnPersistence':
    case 'EthicsPersistence':
    case 'FactionPersistence':
    case 'TreasuresOfTokunoPersistence':
    case 'PlagueBeastOrgan':
    case 'PlagueBeastRubbleOrgan':
    case 'PlagueBeastMainOrgan':
      return {artId:0,visible:false,servuoArt:{kind:'internal',note:'This record has no independent static graphic.'}};
    case 'Guildstone': return choice({Modern:0xED6,Legacy:0xED4},'The guild system determines the style.');
    case 'HangingSkeleton': return {...choice([0x1A03,0x1A04,0x1A05,0x1A06,0x1A09,0x1A0A,0x1B1E,0x1B1D,0x1B7F,0x1B7C],
      'The hanging skeleton deed offers five designs in two orientations.'),servuoArtId:0x1596};
    case 'Banner': return suppliedArt('The banner deed supplies a design and facing.',indexed(range(0x15AE,72),'Banner'));
    case 'CraftableHouseItem': {
      const ids=[...body.matchAll(/new int\[\]\s*\{\s*\d{7},([^}]*)\}/g)]
        .flatMap(m=>m[1].split(',').map(Number).filter(Boolean));
      return suppliedArt('The house crafting menu selects a construction piece.', indexed(ids,'Piece'));
    }
    case 'AnkhNorth': return choice({Normal:4,Bloodied:0x1E5D});
    case 'AnkhWest': return choice({Normal:3,Bloodied:0x1D98});
    case 'AquariumFishingNet': return {artId:0xDC8,legacy:true}; // Converts to AquariumFishNet on use.
    case 'HuntingDisplayTrophy': return choice(trophyArt(classes),'The trophy species selects the graphic. The default is a grizzly bear.');
    case 'HuntTrophy': return suppliedArt('The hunter supplies the species and orientation.',trophyArt(classes));
    case 'UnknownMageSkeleton':
    case 'UnknownBardSkeleton':
    case 'DecayedCorpse':
    case 'CorpseOfBennetYardley':
    case 'PlayerBones': return choice(range(0xECA,9));
    case 'TradeOrderCrate': return choice({...indexed(range(0xE3C,4),'Standard'),...indexed(range(0x46A2,6),'Krampus')});
    case 'LampRoomTeleporter': return choice({West:0x181D,Centre:0x1821,East:0x1825},
      'The lever puzzle supplies the tile and colour.',{West:0x482,Centre:0x3FD,East:0x66D});
    case 'LightShipCannon':
    case 'HeavyShipCannon': {
      const id=name==='LightShipCannon'?16918:16922;
      return choice({South:id,West:id+1,North:id+2,East:id+3},'The ship sets the cannon facing.');
    }
    case 'RewardSign': return choice(range(0xB95+2*31,56));
    case 'ShimmeringCrystals': return choice([...range(0x2206,9),...range(0x2210,9),...range(0x221A,9),...range(0x2224,9)]);
    case 'DisplayStatue': return choice([...classes.get('MonsterStatuetteInfo').body.matchAll(
      /new MonsterStatuetteInfo\([^,]*,\s*(0x[\da-f]+|\d+)/gi)].map(m=>Number(m[1])));
  }
  const ids=graphics.get(name);
  if (ids) return Array.isArray(ids)?choice(ids):{artId:ids};
}

// Only use this after the equipment, boat and add-on resolvers have declined.
export function catalogueAppearance(d, inherited, classes) {
  const result=otherArt(d,classes);
  if (hidden.has(d.className)) {
    const artId=result?.artId??inherited;
    if (artId===0x1BC3) return {artId,visible:false,movable:false,servuoArt:{kind:'marker',
      note:'Invisible trigger. The graphic ID is a placement marker.'}};
    return {...result,visible:false};
  }
  return retired.has(d.className)?{...result,legacy:true}:result;
}
