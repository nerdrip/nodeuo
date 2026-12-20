// One set of appearance rules for the spawn factories and the admin preview.
import { isDeepStrictEqual } from 'node:util';
import { WORN_LAYERS } from '../../client/src/shared/layers.js';

const integer = (n,min,max) => Number.isInteger(n) && n>=min && n<=max;
const exact = (v,keys) => v && typeof v==='object' && !Array.isArray(v) && Object.keys(v).every(k=>keys.includes(k));
function check(ok,message) {
  if (!ok) throw new Error(message);
}

export function checkOutfitVariants(outfit,body,items) {
  check([400,401,605,606,666,667].includes(body),'Choose a humanoid body for outfit variants.');
  const {variants}=outfit;
  check(exact(outfit,['variants']) && Array.isArray(variants) && variants.length>0 && variants.length<=16,
    'Use 1–16 outfit variants.');
  const names=new Set();
  for (const [index,entry] of variants.entries()) {
    check(exact(entry,['name','weight','items']),'Invalid outfit variant '+(index+1)+'.');
    check(typeof entry.name==='string' && entry.name.trim() && entry.name.trim().length<=48 && !/[\x00-\x1f]/.test(entry.name),
      'Give outfit '+(index+1)+' a name of 1–48 characters.');
    const id=entry.name.trim().toLowerCase();
    check(!names.has(id),'Give each outfit a different name.');
    names.add(id);
    check(integer(entry.weight,1,100),'Choose a weight from 1 to 100 for '+entry.name+'.');
    check(Array.isArray(entry.items) && entry.items.length>0,'Add equipment to '+entry.name+' or remove that variant.');
    checkOutfitPieces(entry.items,items,true);
  }
}

export function checkOutfitPieces(outfit,items,variant=false) {
  check(Array.isArray(outfit) && outfit.length<=WORN_LAYERS.length,'Choose a preset or a list of worn items.');
  const used = new Set();
  for (const item of outfit) {
    check(exact(item,['template','layer','hue','itemId']),'Unknown outfit field.');
    check(item.hue==null || integer(item.hue,0,65535),'Invalid equipment hue.');
    const template=items?.get(item.template);
    if (item.template!=null) {
      check(typeof item.template==='string' && item.template.trim() && item.itemId==null && (!items || template),
        'Choose a known template or item graphic.');
      // The script loader runs before every item has been registered. At
      // save time NPC Studio also supplies the complete definition book.
      if (!items && item.layer==null) continue;
    } else check(integer(item.itemId,1,65535),'Choose a valid item graphic.');
    const layer=template?.equipLayer ?? item.layer;
    check(!variant || item.layer==null || item.layer===layer,'The template uses a different equipment slot.');
    check(WORN_LAYERS.includes(layer) && !used.has(layer),'Choose a different equipment slot for each item.');
    used.add(layer);
  }
}

// A local outfit also sets studioDefinition on the complete record. An
// unchanged profile must still use its usual name pool and service defaults.
export function hasStudioProfile(registry, template) {
  if (!template?.studioDefinition) return false;
  const base = registry?.getDefault?.(template.definitionId);
  if (!base) return true;
  const profile = row => Object.fromEntries(Object.entries(row)
    .filter(([key, value]) => key !== 'studioDefinition' && key !== 'outfit' && value !== undefined));
  return !isDeepStrictEqual(profile(template), profile(base));
}

// Draw a complete outfit, once. The weights are relative to one another.
// The studio validates these on save. Hand-edited data can also reach the
// script host, so leave a malformed choice to the legacy preset fallback.
export function chooseOutfitVariant(outfit, random = Math.random) {
  const rows = outfit?.variants;
  if (!Array.isArray(rows) || !rows.length || rows.length > 16) return null;
  let total = 0;
  for (const row of rows) {
    if (!Number.isInteger(row?.weight) || row.weight < 1 || row.weight > 100
        || !Array.isArray(row.items) || !row.items.length) return null;
    total += row.weight;
  }
  if (rows.length === 1) return rows[0];
  let ticket = random() * total;
  for (const row of rows) {
    ticket -= row.weight;
    if (ticket < 0) return row;
  }
  return rows.at(-1);
}

/**
 * ServUO BaseVendor.InitOutfit equips a shirt, trousers or skirt, and
 * footwear. Craft-specific InitOutfit overrides add pieces on top.
 * Resolve art and layers from items.json, exactly as for named NPCs.
 */
function shopClothes(shirtHue, pantsHue, shoes = 'shoes') {
  return [
    { template: 'shirt', hue: shirtHue },
    { template: 'long-pants', hue: pantsHue },
    { template: shoes },
  ];
}

const innkeeperOutfit = [...shopClothes(1153, 1107), { template: 'half-apron', hue: 1153 }];
const VENDOR_OUTFITS = {
  provisioner: shopClothes(904, 954),
  banker: 'noble',
  healer: [...shopClothes(904, 954), { template: 'robe', hue: 56 }],
  animal_trainer: [...shopClothes(1109, 1109, 'boots'), { template: 'cloak', hue: 1109 }],
  blacksmith: [
    ...shopClothes(904, 1110, 'boots'), { template: 'full-apron', hue: 1107 }, { template: 'bascinet' },
  ],
  mage: 'mage',
  armorer: [
    ...shopClothes(904, 1110, 'boots'), { template: 'half-apron', hue: 53 }, { template: 'bascinet' },
  ],
  innkeeper: innkeeperOutfit,
  barkeeper: innkeeperOutfit,
  baker: [...shopClothes(0, 1107), { template: 'full-apron' }],
  fisherman: shopClothes(952, 1110),
  tailor: [
    { template: 'shirt', hue: 1153 }, { template: 'skirt', hue: 1107 }, { template: 'shoes', hue: 1107 },
  ],
  scribe: [...shopClothes(904, 954), { template: 'robe', hue: 41 }],
  jeweler: shopClothes(1153, 1107),
  bowyer: shopClothes(1109, 1109, 'boots'),
  tinker: shopClothes(1107, 1107),
};

// Alias map: external callers (regional-npcs JSON, ServUO-port data,
// xmlload, quest scripts) use looser kind names. Map them onto our
// canonical VENDOR_KINDS slot before lookup so missing kinds become
// a real config error, not a typo trap. Module-scoped so the
// `hasKind` exporter below can apply the same resolution rules.
const VENDOR_ALIAS = {
  smith: 'blacksmith', fletcher: 'bowyer',
  // ServUO uses `stablemaster` / `animaltrainer` (no underscore) in
  // its XML; our canonical kind is `animal_trainer` (with underscore).
  // Map both forms back to the canonical slot.
  stablemaster: 'stable_master',
  animaltrainer: 'animal_trainer', gypsyanimaltrainer: 'animal_trainer', trainer: 'animal_trainer',
  mapmaker: 'cartographer', vet: 'animal_trainer',
  // ServUO XmlSpawner aliases — Scripts/Mobiles/Vendors namespace.
  // These appear in `Spawns/trammel.xml` etc. as PascalCase or short
  // forms that don't match our canonical VENDOR_KINDS keys.
  minter: 'banker', gypsybanker: 'banker', bankerfemale: 'banker',
  towncrier: 'wanderer', tinkerguildmaster: 'tinker',
  tailorguildmaster: 'tailor', mageguildmaster: 'mage',
  blacksmithguildmaster: 'blacksmith', healerguildmaster: 'healer',
  fishermanguildmaster: 'fisherman', rangerguildmaster: 'wanderer',
  cartographerguildmaster: 'cartographer',
  // Tavern / cookery — ServUO routes Cook to the food vendor pool
  // and Barkeeper/Bartender/Tavernkeeper to innkeeper. Waiter is a
  // server NPC with no shop, falls back to wanderer.
  cook: 'baker', barkeeper: 'innkeeper', bartender: 'innkeeper',
  tavernkeeper: 'innkeeper', waiter: 'wanderer',
  // Hire-NPCs (mercenaries, bards-for-hire, sailors) — no shop, just
  // ambient flavor. Wanderer covers the AI bind.
  hirebard: 'bard', hiresailor: 'wanderer', hirefighter: 'wanderer',
  merchant: 'provisioner', naturalist: 'wanderer',
  realestatebroker: 'provisioner', shipwrightguildmaster: 'shipwright',
  // Skinner / tanner specialise in leather → maps to furtrader (sells
  // hides and pelts in ServUO).
  tanner: 'furtrader', skinner: 'furtrader',
  // Combat / faction-ish vendors — these have proper shop tables in
  // VENDOR_KINDS but XmlSpawner writes the underscore-less form.
  armsdealer: 'arms_dealer', weaponsmith: 'arms_dealer',
  potionseller: 'potion_seller', gargisharmorer: 'gargish_armorer',
  thiefguildmaster: 'thief_guild', thief: 'thief_guild',
  pettrainer: 'pet_trainer', furtraderguildmaster: 'furtrader',
  // Scribes / mage variants — XmlSpawner writes both `scribe` and
  // `mage`; both already exist in VENDOR_KINDS so the direct-hit
  // path returns them without consulting this alias. Listed here
  // for documentation only.
  // scribe (in VENDOR_KINDS), alchemist (in VENDOR_KINDS).
  // Flavor archetypes without a real shop — fall back to wanderer
  // (a generic non-vendor villager). Used by regional-npcs.json
  // entries like `paladin`, `monk`, `miner`, `ranger`, `bard`.
  paladin: 'wanderer', monk: 'wanderer', miner: 'wanderer',
  ranger: 'wanderer', sister: 'wanderer', brother: 'wanderer',
  // Stable-related variants ServUO uses interchangeably.
  rancher: 'animal_trainer', shepherd: 'animal_trainer',
  veterinarian: 'animal_trainer',
  // Healer subtypes.
  evilhealer: 'healer', wanderinghealer: 'healer',
  evilwanderinghealer: 'healer', gargishwanderinghealer: 'healer',
  wanderingshaman: 'healer', gypsyfortuneteller: 'healer',
  // Misc one-off vendors.
  realtor: 'provisioner', taxidermistguildmaster: 'taxidermist',
  architect: 'carpenter', glassman: 'glassblower',
};
/** Resolve any external kind key (with alias) to a canonical
 *  VENDOR_KINDS slot, or null if neither the literal nor the alias
 *  matches. Lowercase-safe — ServUO PascalCase names are normalised
 *  by xmlload before reaching us. */
export function vendorSlot(kindKey, catalogue) {
  if (!kindKey) return null;
  const key = String(kindKey).trim().toLowerCase().replaceAll('-', '_');
  if (Object.hasOwn(catalogue, key)) return key;
  const compact = key.replaceAll('_', '');
  if (Object.hasOwn(catalogue, compact)) return compact;
  const aliased = VENDOR_ALIAS[compact];
  return aliased && Object.hasOwn(catalogue, aliased) ? aliased : null;
}

/** Heuristic preset picker for humanoid monsters. Templates in
 *  monsters.json don't ship an outfit field, so brigands / evil-mages /
 *  ronin / chaos dragoons all spawned naked through `[xmlload` and
 *  `spawner.tick`. Map cfg metadata (name keywords + magery + body) to
 *  one of the OUTFIT presets defined in items/clothing-presets.js. */
export function pickHumanoidPreset(kind, cfg) {
  if (![400,401,605,606,666,667].includes(cfg.bodyId ?? cfg.body)) return null;
  const name = (kind || cfg.name || '').toLowerCase();
  // Order matters — most specific first.
  if (name.includes('mage')   || name.includes('lich')  || name.includes('necro')
      || name.includes('zealot') || (cfg.magery | 0) >= 60) {
    return 'mage';
  }
  if (name.includes('ninja')  || name.includes('ronin') || name.includes('shadow')) {
    return 'bandit';
  }
  if (name.includes('brigand') || name.includes('bandit') || name.includes('thief')
      || name.includes('pirate') || name.includes('rogue')) {
    return 'bandit';
  }
  if (name.includes('knight')  || name.includes('warrior') || name.includes('dragoon')
      || name.includes('paladin') || name.includes('champion')) {
    return 'warrior';
  }
  if (name.includes('lord') || name.includes('noble') || name.includes('king')
      || name.includes('queen') || name.includes('count')) {
    return 'noble';
  }
  // Fallback for nameless humanoid spawns.
  return 'peasant';
}

export function vendorOutfit(kindKey) {
  return VENDOR_OUTFITS[kindKey];
}

// Preview the automatic choice. An explicit outfit is selected separately.
export function pickStudioOutfit(kind, template) {
  if (kind === 'monsters') return pickHumanoidPreset(template.definitionId, template);
  const slot = vendorSlot(template.definitionId, VENDOR_OUTFITS)
    ?? vendorSlot(template.vendorKind, VENDOR_OUTFITS);
  return vendorOutfit(slot) ?? null;
}
