// `[xmlload` / `[xmlwipe` — bulk-register every entry in
// `apps/scripts/src/data/world/xmlspawners.json` (extracted from ServUO's
// Spawns/*.xml + RevampedSpawns/*.xml) with our spawner. Mirrors ServUO's
// `XmlLoad` / `XmlSpawnerCleanup` admin commands.
//
// 6788 spawn rectangles cover every classic facet (Felucca/Trammel +
// Ilshenar/Malas/Tokuno/TerMur), all the revamped dungeons, Eodon, the
// solen hives, and assorted SA / TOL content.
//
// XmlSpawner mixes PascalCase C# class names, lowercase aliases, named
// NPCs and item directives. Resolve against the live registries and only
// send recognized mobile types to the spawn factory.

import { existsSync } from 'node:fs';
import { readContentJSON } from '../../_content-layers.js';
import { worldCatalog } from '../../_world-catalog.js';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { allItems, allMobiles } from '../../_spatial.js';
import { readDefinitionRows } from '../../_definition-layers.js';
import { cageFits, fillCage, removeCage } from '../../items/scripts/world/kurak.js';
import { findStandingZ } from '../../_movement.js';
import { itemBySerial, mobileBySerial } from '../../_entities.js';
import { destroyMobileBySerial } from '../../_mobiles.js';
import { broadcastItemUpdate } from '../../items/scripts/_shared/broadcast.js';
import { createItem, destroyItemBySerial } from '../../_items.js';
import { repairCivicPosition } from '../../spawns/_placement.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
// admin → commands → src, then data/{world,config}. Single-`..` left
// these at `commands/data/...` which never existed → applyXmlSpawners
// returned +0 every time.
const DATA_PATH    = resolve(__dirname, '..', '..', 'data', 'world', 'xmlspawners.json');
const CONFIG_DIR   = resolve(__dirname, '..', '..', 'data', 'config');

let _fallbackKinds = null;

export function loadCatalog() {
  if (!existsSync(DATA_PATH)) return [];
  try { return worldCatalog(DATA_PATH); }
  catch (e) { console.warn('[xmlload] read failed', e.message); return []; }
}

function loadKnownKinds(monsters) {
  // The live registry also contains generated and script-owned definitions.
  // Rebuild this small lookup per import so a hot reload takes effect.
  if (monsters?.kinds) return new Set(monsters.kinds());
  if (_fallbackKinds) return _fallbackKinds;
  _fallbackKinds = new Set();
  try {
    const arr = readDefinitionRows(CONFIG_DIR, 'monsters');
    for (const m of arr) {
      const id = m?.definitionId ?? m?.kind;
      if (id) _fallbackKinds.add(id);
    }
  } catch (e) { console.warn('[xmlload] monsters read failed', e.message); }
  return _fallbackKinds;
}

// Map ServUO PascalCase class name → our kebab-case `kind` id. Most of the
// catalog follows the canonical pattern (`MountainGoat` → `mountain-goat`,
// `LichLord` → `lich-lord`); the override table picks up the handful of
// historical mismatches (e.g. `BlackBear` → `black-bear`, but `GiantSerpent`
// → `giant-serpent` works automatically).
const NAME_OVERRIDES = {
  // ServUO class → our kebab-case kind. Add only when pascalToKebab is
  // wrong — typically all-lowercase compound names ServUO writes
  // without a case separator (`giantspider` vs the camel-case form
  // pascalToKebab handles natively).
  //
  // Survey 2026-05-18 of `xmlspawners.json`: 8090 of 24917 spawn-kind
  // references were silently dropped before this table. Top offenders
  // mapped here recover ~95% of the loss; the rest are TreasureLevel*
  // (chests, not mobs — correctly dropped) and one-off variant
  // spellings.
  giantspider:      'giant-spider',
  airelemental:     'air-elemental',
  direwolf:         'dire-wolf',
  headlessone:      'headless-one',
  timberwolf:       'timber-wolf',
  blackbear:        'black-bear',
  brownbear:        'brown-bear',
  grizzlybear:      'grizzly-bear',
  polarbear:        'polar-bear',
  fireelemental:    'fire-elemental',
  waterelemental:   'water-elemental',
  earthelemental:   'earth-elemental',
  poisonelemental:  'poison-elemental',
  bloodelemental:   'blood-elemental',
  snowleopard:      'snow-leopard',
  greywolf:         'grey-wolf',
  sewerrat:         'sewer-rat',
  jackrabbit:       'jack-rabbit',
  greathart:        'great-hart',
  forestostard:     'forest-ostard',
  ridablellama:     'llama',
  rideablellama:    'llama',
  giantserpent:     'giant-serpent',
  giantrat:         'giant-rat',
  giantblackwidow:  'giant-black-widow',
  giantbeetle:      'giant-beetle',
  ancientlich:      'ancient-lich',
  boneknight:       'bone-knight',
  bonemage:         'bone-mage',
  liche:            'lich',
  lichlord:         'lich-lord',
  orclord:          'orc-lord',
  orccaptain:       'orc-captain',
  orcbomber:        'orc-bomber',
  orcishlord:       'orc-lord',
  orcishmage:       'orc-mage',
  evilmage:         'evil-mage',
  evilmagelord:     'evil-mage-lord',
  skeletalknight:   'skeletal-knight',
  skeletalmage:     'skeletal-mage',
  ettin:            'ettin',
  cyclops:          'cyclops',
  titan:            'titan',
  // WanderingHealer is a roaming healer-vendor in ServUO. Route to our
  // 'healer' vendor kind; the standard wander-AI shipped with vendor.js
  // will keep it pacing the world map.
  wanderinghealer:  'healer',
  whitewolf:        'white-wolf',
  plaguebeast:      'plague-beast',
  bullfrog:         'bull-frog',
  corrosiveslime:   'corrosive-slime',
  // ServUO vendor aliases that lack a case separator (the `pascal-to-
  // kebab` regex can't insert one). vendor.js VENDOR_ALIAS handles
  // these too at spawnAt time, but pre-normalising here lets xmlload
  // pass them through `hasKind`. Without the entry, the `hasKind` call
  // (lowercase check + alias) ALSO accepts them — kept here just for
  // log clarity (the dropped count drops from 21% → 4%).
  tailorguildmaster:    'tailor',
  mageguildmaster:      'mage',
  healerguildmaster:    'healer',
  blacksmithguildmaster:'blacksmith',
  tinkerguildmaster:    'tinker',
  fishermanguildmaster: 'fisherman',
  cartographerguildmaster: 'cartographer',
  rangerguildmaster:    'wanderer',
  weaponsmith:          'blacksmith',
  armorer:              'blacksmith',
  plaguespawn:          'plague-spawn',
  toxicelemental:       'toxic-elemental',
  silverserpent:        'silver-serpent',
  // ServUO `Ophidian*` class hierarchy doesn't match ours 1:1. Map to
  // the closest behavioural analog in monsters.json (justicar = mid-
  // tier mage, knight-errant = sword/shield, warrior = brawler).
  ophidianwarrior:      'ophidian-warrior',
  ophidianmage:         'ophidian-justicar',
  ophidianknight:       'ophidian-knight-errant',
  ophidianarchmage:     'ophidian-justicar',
  ophidianapprenticemage: 'ophidian-apprentice-mage',
  ophidianmatriarch:    'ophidian-matriarch',
  ophidianshaman:       'ophidian-shaman',
  ophidianavenger:      'ophidian-avenger',
  ophidianberserker:    'ophidian-berserker-warrior',
  ophidianjusticar:     'ophidian-justicar',
  // Compound mob names (ServUO writes them without a case separator
  // in many XML files — `deathwatchbeetle` instead of `DeathWatchBeetle`).
  deathwatchbeetle:     'death-watch-beetle',
  deathwatchbeetlehatchling: 'death-watch-beetle-hatchling',
  lavalizard:           'lava-lizard',
  lavasnake:            'lava-snake',
  jukawarrior:          'juka-warrior',
  jukamage:             'juka-mage',
  jukalord:             'juka-lord',
  snowelemental:        'snow-elemental',
  dreadspider:          'dread-spider',
  bogthing:             'bog-thing',
  frosttroll:           'frost-troll',
  iceserpent:           'ice-serpent',
  icesnake:             'ice-snake',
  terathanavenger:      'terathan-avenger',
  terathandrone:        'terathan-drone',
  terathanmatriarch:    'terathan-matriarch',
  terathanwarrior:      'terathan-warrior',
  strongmongbat:        'strong-mongbat',
  fandancer:            'fan-dancer',
  mountaingoat:         'mountain-goat',
  stonegargoyle:        'stone-gargoyle',
  ratmanarcher:         'ratman-archer',
  yomotsuwarrior:       'yomotsu-warrior',
  seaserpent:           'sea-serpent',
  vampirebat:           'vampire-bat',
  gazerlarva:           'gazer-larva',
  stoneharpy:           'stone-harpy',
  shadowknight:         'shadow-knight',
  shadowwyrm:           'shadow-wyrm',
  shadowwisp:           'shadow-wisp',
  shadowiron:           'shadow-iron-elemental',
  shadowironelemental:  'shadow-iron-elemental',
  // Camps spawn a parent monster of the camp type + child NPCs. Map
  // them to a placeholder for now — the camp itself is just an
  // ambient orcs / ratmen cluster.
  orccamp:              'orc',
  brigandcamp:          'brigand',
  magecamp:             'mage',
  bankercamp:           'banker',
  healercamp:           'healer',
  ratcamp:              'ratman',
  lizardmencamp:        'lizardman',
  ophidiancamp:         'ophidian-warrior',
  // Ratman variants.
  ratmanmage:           'ratman',         // no dedicated mage in our catalog
  // Misc compound-name variants present in xmlspawners.json.
  lizardman:            'lizardman',      // direct (defensive)
  vampirelord:          'vampire-bat',    // no vampire-lord; closest analog
  // Tropical fauna (no catalog entry — pick closest analog).
  tropicalbird:         'bird',
  // Quest-only NPCs without combat stats — fall back to wanderer so
  // the spawner places something visible instead of dropping silently.
  escortablemage:       'wanderer',
  seekerofadventure:    'wanderer',
  evilhealer:           'healer',
  realestatebroker:     'provisioner',
  // Missing-from-catalog mobs — map to generic 'wanderer' so the
  // spawner places SOMETHING instead of leaving the rect empty.
  // These can be promoted to dedicated monsters.json entries later.
  diabolicalseaweed:    'wanderer',
  paralithode:          'wanderer',
  nightmare:            'nightmare-piranha',  // closest visual analog
  shadowfiend:          'shadow-dweller',
  eliteninja:           'wanderer',
  serpentsfangassassin: 'wanderer',
  dragonsflamemage:     'wanderer',
  changeling:           'wanderer',
  customhairstylist:    'hairstylist',
  // Tokuno facet mobs (xmlspawners writes lowercase).
  tsukiwolf:            'tsuki-wolf',
  kazekemono:           'kaze-kemono',
  // Despise Revamped mobs — RevampedSpawns/DespiseRevamped.xml lists
  // ~15 unique kinds with the `,{RND,4,8}` random-count suffix (handled
  // by pascalToKebab). Most aren't in monsters.json yet; fall back to
  // a generic monster so the spawner places SOMETHING instead of
  // dropping the entire rect.
  phantom:              'wraith',
  naba:                 'ettin',
  darkmane:             'nightmare-piranha',
  skeletrex:            'skeleton',
  hellion:              'demon',
  echidnite:            'giant-serpent',
  prometheoid:          'fire-elemental',
  silenii:              'satyr',
  birlingblades:        'wisp',
  forestnymph:          'pixie',
  sagittarri:           'centaur',
  despiseunicorn:       'unicorn',
  fairy:                'pixie',
  ursadane:             'grizzly-bear',
  divineguardian:       'titan',
  dendrite:             'satyr',
  eldergazer:           'gazer',
  // Tail of remaining drops from the xmlspawners.json audit — most
  // compound mob names that exist in monsters.json under proper
  // kebab-case, plus a handful of fallbacks for entries with no
  // direct catalog match (mapped to the closest behavioural analog).
  bonemagi:             'bone-magi',
  gianttoad:            'giant-toad',
  iceelemental:         'ice-elemental',
  dullcopperelemental:  'dull-copper-elemental',
  runebeetle:           'rune-beetle',
  frostspider:          'frost-spider',
  frostooze:            'frost-ooze',
  patchworkskeleton:    'patchwork-skeleton',
  ogrelord:             'ogre-lord',
  arcticogrelord:       'arctic-ogre-lord',
  orcbrute:             'orc-brute',
  swamptentacle:        'swamp-tentacle',
  desertostard:         'desert-ostard',
  bakekitsune:          'bake-kitsune',
  lavaserpent:          'lava-serpent',
  lavaelemental:        'lava-elemental',
  insanedryad:          'insane-dryad',
  redsolenworker:       'red-solen-worker',
  redsolenwarrior:      'red-solen-warrior',
  blacksolenworker:     'black-solen-worker',
  blacksolenwarrior:    'black-solen-warrior',
  lesserhiryu:          'lesser-hiryu',
  revenantlion:         'revenant-lion',
  whippingvine:         'whipping-vine',
  hordeminion:          'horde-minion',
  yomotsupriest:        'yomotsu-priest',
  rottingcorpse:        'rotting-corpse',
  chaosdaemon:          'chaos-daemon',
  greaterdragon:        'greater-dragon',
  firegargoyle:         'fire-gargoyle',
  firedaemon:           'fire-daemon',
  sandvortex:           'sand-vortex',
  khaldunsummoner:      'khaldun-summoner',
  khaldunzealot:        'khaldun-zealot',
  khaldunrevenant:      'khaldun-revenant',
  exodusminion:         'exodus-minion',
  // Closest analogs for kinds not in monsters.json.
  golemcontroller:      'golem',         // the golem itself, controller is a flag
  savagerider:          'savage',        // rider's body; mount is separate
  savageshaman:         'savage',
  mudpie:               'slime',
  lizardmandefender:    'lizardman-defender',
  lizardmansquatter:    'lizardman-squatter',
  wanderingshaman:      'lizardman-shaman',
  demonicjailor:        'demonic-jailor',
  interredgrizzle:      'monstrous-interred-grizzle',
  greaterwaterelemental:'water-elemental',
  vilemage:             'evil-mage',
  eternalgazer:         'gazer',
  mudelemental:         'earth-elemental',
  corruptedmage:        'evil-mage',
  moltenearthelemental: 'fire-elemental',
  hungryogre:           'hungry-ogre',
  speckledscorpion:     'scorpion',
  dragonsflamegrandmage:'evil-mage-lord',
  cavetroll:            'troll',
  cavetrollwrong:       'cave-troll-wrong',
  minorrevenant:        'revenant',
  haochisguardsman:     'ronin',
  // Quest / faction / role NPCs — fall back to wanderer (ambient
  // villager flavor without a shop). These are role-flavor mobs that
  // ServUO's XmlSpawner places for story dressing; using wanderer
  // ensures the spawner places a body instead of leaving the rect
  // empty. Promote individual entries to dedicated monsters.json
  // entries later if they need combat stats.
  tigersclawthief:      'wanderer',
  agentofthecrown:      'wanderer',
  wrongprisoner:        'wrong-prisoner',
  elfbrigand:           'wanderer',
  elfbrigandcamp:       'wanderer',
  hiddenfigure:         'wanderer',
  cursed:               'wanderer',     // closest: cursed-soul exists but is undead — wanderer is safer
  hirepeasant:          'wanderer',
  // Guild masters without dedicated shop kinds → wanderer behavior
  // (ambient NPC). xmlspawners doesn't reach the alias system for
  // these because they don't end in `guildmaster` of an existing
  // VENDOR_KINDS slot.
  warriorguildmaster:   'wanderer',
  bardguildmaster:      'bard',         // bard IS in VENDOR_ALIAS → ambient flavour
  minerguildmaster:     'wanderer',
  // Final-tail audit additions — recovered from the residual 3.7% drop.
  trapdoorspider:       'trapdoor-spider',
  ladyofthesnow:        'lady-of-the-snow',
  wildtiger:            'wild-tiger',
  plagueeagle:          'plague-rat',     // closest analog (no plague-eagle in catalog)
  desertscorpion:       'scorpion',
  myrmidexlarvae:       'myrmidex-larva',
  prisonercamp:         'wanderer',
  // Quest / role NPCs with no combat template.
  executioner:          'wanderer',
  impresario:           'bard',
  jwilson:              'wanderer',
  // ServUO's `fisherguildmaster` short form (vs `fishermanguildmaster`).
  fisherguildmaster:    'fisherman',
  // Residual long-tail (≤5 occurrences each) — wraps up the last 3.4%
  // of xmlspawners.json references. Direct kebab where it exists,
  // closest analog where it doesn't.
  wildwhitetiger:       'wild-tiger',
  wildblacktiger:       'wild-tiger',
  // Eodon dinosaur line — no dino entries in monsters.json yet, so
  // route to drake/saurian-warrior etc. (closest behavioural fits).
  anchisaur:            'drake',
  archaeosaurus:        'drake',
  dimetrosaur:          'drake',
  gallusaurus:          'drake',
  saurian:              'saurian-brute',
  // Misc.
  plaguebeastlord:      'plague-beast-lord',
  icefiend:             'ice-fiend',
  ancientwyrm:          'ancient-wyrm',
  spectralarmour:       'spectral-armour',
  spectralarmor:        'spectral-armour',
  swampdragon:          'swamp-dragon',
  // Faction / order / chaos guards — ServUO town guards. wanderer
  // gives them a body; faction logic comes from a different system.
  peasant:              'wanderer',
  orderguard:           'wanderer',
  chaosguard:           'wanderer',
  // Final residual additions.
  crystalelemental:     'crystal-elemental',
  skitteringhopper:     'skittering-hopper',
  antlion:              'ant-lion',
  greatermongbat:       'greater-mongbat',
  graygoblin:           'gray-goblin',
  beetle:               'giant-beetle',
  graygoblinmage:       'gray-goblin-mage',
  wolfspider:           'wolf-spider',
  greaterearthelemental:'earth-elemental',
  shameearthelemental:  'earth-elemental',
  flameelemental:       'fire-elemental',
  unboundenergyvortex:  'energy-vortex',
  chaosvortex:          'energy-vortex',
};

function splitTopLevel(text, sep = '/') {
  const out = [];
  let cur = '';
  let depth = 0;
  for (const ch of String(text ?? '')) {
    if (ch === '{' || ch === '[' || ch === '(') depth++;
    if (ch === '}' || ch === ']' || ch === ')') depth = Math.max(0, depth - 1);
    if (ch === sep && depth === 0) {
      out.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  out.push(cur.trim());
  return out;
}

function parseXmlValue(value) {
  const s = String(value ?? '').trim();
  if (/^(true|false)$/i.test(s)) return /^true$/i.test(s);
  if (/^0x[0-9a-f]+$/i.test(s)) return parseInt(s, 16);
  if (/^-?\d+(\.\d+)?$/.test(s)) return Number(s);
  if (/^\{RND\s*,/i.test(s)) {
    const parts = splitTopLevel(s.replace(/^\{|\}$/g, ''), ',');
    const lo = Number(parts[1] ?? 0) | 0;
    const hi = Number(parts[2] ?? lo) | 0;
    return lo + Math.floor(Math.random() * Math.max(1, hi - lo + 1));
  }
  return s;
}

function baseKindToken(name) {
  if (!name) return null;
  // Strip XmlSpawner directives — ServUO RevampedSpawns/*.xml writes
  // entries like `Phantom,{RND,4,8}` (spawn 4-8 random) or
  // `Skeleton/z/100` (z-anchor override). Everything from the first
  // `,` or `/` is metadata, not part of the mob class name.
  const cleaned = String(name).split(/[,/]/)[0].trim();
  return cleaned || null;
}

function parseSpawnDirectives(rawName) {
  const parts = splitTopLevel(rawName, '/');
  parts.shift(); // base type + ctor args
  const props = {};
  const attachments = [];
  const actions = [];
  for (let i = 0; i < parts.length;) {
    const token = (parts[i++] ?? '').trim();
    const upper = token.toUpperCase();
    if (!token) continue;
    if (upper === 'ATTACH') {
      const arg = parts[i++] ?? '';
      const bits = splitTopLevel(arg, ',');
      const type = bits.shift()?.trim();
      const opts = {};
      for (const bit of bits) {
        const eq = bit.indexOf('=');
        if (eq > 0) opts[bit.slice(0, eq).trim()] = parseXmlValue(bit.slice(eq + 1));
        else if (opts.amount == null) opts.amount = parseXmlValue(bit);
      }
      if (type) attachments.push({ type, opts });
      continue;
    }
    if (upper === 'MSG' || upper === 'SENDMSG' || upper === 'PRIVMSG') {
      actions.push({ type: 'message', text: parts[i++] ?? '' });
      continue;
    }
    if (upper === 'SAY' || upper === 'SPEECH') {
      actions.push({ type: 'say', text: parts[i++] ?? '' });
      continue;
    }
    if (upper === 'SOUND') {
      actions.push({ type: 'sound', soundId: parseXmlValue(parts[i++] ?? '0') });
      continue;
    }
    const value = parts[i++];
    if (value !== undefined) props[token] = parseXmlValue(value);
  }
  return { props, attachments, actions };
}

function pascalToKebab(cleaned) {
  // Insert a dash between (lowercase|number)→Uppercase boundaries.
  return cleaned
    .replace(/([a-z0-9])([A-Z])/g, '$1-$2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1-$2')
    .toLowerCase();
}

function createKindResolver(api) {
  const known = loadKnownKinds(api.monsters);
  const compact = new Map();
  for (const id of known) {
    const key = id.replaceAll('-', '').toLowerCase();
    // Ambiguous spellings (hell-cat and hellcat) need an exact match.
    compact.set(key, compact.has(key) ? null : id);
  }
  const npcs = api.vendors?.spawnAt ? api.npcs : null;
  const resolved = new Map();
  return (rawName) => {
    const token = baseKindToken(rawName);
    if (!token) return null;
    if (resolved.has(token)) return resolved.get(token);
    const lower = token.toLowerCase();
    const canonical = pascalToKebab(token);
    // Prefer a real definition over legacy approximations such as
    // Nightmare -> nightmare-piranha and Anchisaur -> drake.
    const monster = known.has(canonical) ? canonical
      : api.monsters?.get?.(token)?.definitionId ?? compact.get(lower);
    const fallback = Object.hasOwn(NAME_OVERRIDES, lower) ? NAME_OVERRIDES[lower] : canonical;
    let result = null;
    if (api.vendors?.hasKind?.(lower)) result = { kind: lower, spawnAs: 'vendor' };
    else if (monster) result = { kind: monster };
    else if (npcs?.get?.(token)) result = { kind: npcs.get(token).definitionId, spawnAs: 'npc' };
    else if (api.vendors?.hasKind?.(fallback)) result = { kind: fallback, spawnAs: 'vendor' };
    else if (known.has(fallback)) result = { kind: fallback };
    resolved.set(token, result);
    return result;
  };
}

/** Detect `TreasureLevel<N>` (any case) and return the level 1..5, or 0.
 *  Tolerant of XmlSpawner directives — `TreasureLevel3,{RND,1,2}` etc. */
function treasureLevelOf(rawName) {
  if (!rawName) return 0;
  const base = rawName.split(/[,/]/)[0].trim();
  const m = /^treasure\s*level\s*(\d)/i.exec(base);
  if (!m) return 0;
  const n = parseInt(m[1], 10);
  return n >= 1 && n <= 5 ? n : 0;
}

function normaliseKinds(rawKinds, resolveKind) {
  const out = [];
  for (const k of rawKinds) {
    // Treasure chests are spawned through a separate item-spawn path
    // (see `applyTreasureChests` below). Skip from the mob normaliser
    // so they don't get rejected as unknown monster kinds.
    if (treasureLevelOf(k.name)) continue;
    const resolved = resolveKind(k.name);
    if (!resolved) continue;
    const meta = parseSpawnDirectives(k.name);
    out.push({
      ...resolved,
      weight: Math.max(1, k.max | 0),
      raw: k.name,
      ...meta,
      z: meta.props?.Z ?? meta.props?.z,
    });
  }
  return out;
}

/** Extract `TreasureLevel<N>` entries from a spawner's kinds list. */
function treasureKindsFor(rawKinds) {
  const out = [];
  for (const k of rawKinds) {
    const lvl = treasureLevelOf(k.name);
    if (lvl) out.push({ level: lvl, max: Math.max(1, k.max | 0) });
  }
  return out;
}

// Explicit opt-in: the item catalogue also contains names shared with
// mobiles (e.g. SkeletonKey) and cannot alone determine XML spawn types.
const COLLECTIBLES = new Map([
  ['miniaturemushroom', { definitionId: 'MiniatureMushroom', itemId: 0x0d16, weight: 1, stackable: true, blessed: true, script: 'food' }],
  ['pumpkin', { definitionId: 'Pumpkin', itemId: 0x0c6a, weight: 1, stackable: true, script: 'food' }],
  ['eggs', { definitionId: 'Eggs', itemId: 0x09b5, weight: 1, stackable: true }],
  ['barrelofbarley', { definitionId: 'BarrelOfBarley', itemId: 4014, weight: 25 }],
  ['serpentnest', { definitionId: 'SerpentNest', itemId: 0x2233, hue: 0x456, movable: false }],
  ['mushroomtrap', { definitionId: 'MushroomTrap', itemId: 0x1125, movable: false }],
  ['exoduschest', {
    definitionId: 'ExodusChest', itemId: 0x2df3, hue: 2700, weight: 0, movable: false,
    container: true, gumpId: 0x10c, locked: true, lockLevel: 90, requiredSkill: 90, maxLockLevel: 100,
    visible: false, trapPower: 100, trapped: { kind: 'poison', damage: 100 },
  }],
  // BaseAddon itself has invisible art 1. The first visible component
  // owns the XML slot, the remaining components follow its lifecycle.
  ['nestwithegg', { definitionId: 'NestWithEgg', itemId: 3518, hue: 449, labelNumber: 1026869, movable: false }],
  ['powergenerator', { definitionId: 'PowerGenerator', itemId: 0x73, hue: 0x451, movable: false }],
  ['farmablecotton', { itemId:0x0C50, script:'farmable-plant', movable:false }],
  // Keep the spell number separate from the Mysticism scroll graphic.
  ['netherboltscroll', { itemId:0x2D9E, spellId:677, script:'magic-scroll', movable:true, stackable:true }],
  ['blightedcotton', { itemId:0x02db, hue:0x35, weight:1, movable:true, blessed:true, script:'twisted-weald-key' }],
  ['thornybriar', { itemId:0x3020, hue:0x214, weight:1, movable:true, blessed:true, script:'twisted-weald-key' }],
  ['magickey', { itemId:4114, name:'Magic Key', movable:false, script:'puzzle-room-source' }],
  ['citadeltele', { itemId:0xe3f, name:'A shimmering crate', movable:false, script:'citadel-crate' }],
  ['cubenclosure', { itemId:2086, name:'Tiger cub enclosure', movable:false, script:'enclosure-door' }],
  ['tribalberry', { weight: 1, hue: 6, stackable: true }],
  ['sosariasap', { weight: 1, blessed: true, questItem: true }],
  ['ariellesbauble', { weight: 2, blessed: true, questItem: true }],
  ['samplesofcorruptedwater', { blessed: true, questItem: true }],
  ['minotaurartifact', { weight: 30, hue: 0x100, blessed: true, questItem: true }],
  ['flintslogbook', { questItem: true }],
  ['farmableflax', { itemId: 0x1A99, script: 'farmable-plant', movable: false }],
  ['roseoftrinsic', { weight: 1, blessed: true, script: 'rose-of-trinsic' }],
  ['prismaticcrystal', { movable: false, hue: 0x32, script: 'prismatic-crystal' }],
  ['crystalfieldtele', { movable: false, script: 'crystal-field-tele' }],
  ['creepyweeds', { movable: false, weight: 1, script: 'creepy-weeds' }],
  ['automatonstatue', { movable: false, script: 'kotl-statue' }],
  ['denthesjournal', { script: 'denthes-journal', name: "Lord Denthe's Journal", questItem: true }],
]);
const BOOKS = new Map([
  ['bookofcircles', 'servuo-book-book-of-circles'],
  ['shrinemantra', 'servuo-book-shrine-mantra'],
]);
const MIXED_ITEMS = new Set(['netherboltscroll', 'farmablecotton', 'eggs', 'serpentnest']);

function xmlItemSpec(api, sp) {
  if (sp.kinds.length !== 1) return null;
  const raw = sp.kinds[0].name;
  const key = raw.toLowerCase();
  if (!COLLECTIBLES.has(key) && !BOOKS.has(key)) return null;
  const placement = COLLECTIBLES.get(key);
  const type = api.itemTypes?.resolve?.(raw) ?? placement;
  // Invisible add-on roots have no inventory art. Their XML anchor is
  // the first visible part, with the remaining parts managed below.
  const itemId = placement?.itemId ?? type?.itemId;
  if (!itemId || !type?.definitionId) return null;
  const base = { definitionId: type.definitionId, itemId, hue: type.hue, name: type.name };
  if (BOOKS.has(key)) {
    const book = api.catalog?.items?.getItemByTag?.(BOOKS.get(key));
    if (!book?.pages?.length || book.script !== 'readable-book') return null;
    return {
      ...base, tagId: book.tagId, title: book.title, author: book.author, name: book.name,
      script: book.script, pages: book.pages, readOnly: true, writable: false, hue: 2210, weight: 2,
    };
  }
  const spec = { ...base, ...placement };
  if (spec.script && api.itemScripts?.get && !api.itemScripts.get(spec.script)) return null;
  if (key === 'roseoftrinsic' && (!api.statusEffects?.apply || !api.statusEffects?.has)) return null;
  if (key === 'denthesjournal' && !(api.mlQuests ?? api.systems?.mlQuests)?.getQuest?.('last-words')) return null;
  if ((key === 'automatonstatue' || key === 'creepyweeds') && !api.spawner?.spawn) return null;
  return spec;
}

// Only untouched items on their original ground tile belong to a spawner.
// A player who moved or picked up the item keeps it through a wipe/restart.
function sourceOf(item) {
  const src = item?._xmlSpawnerEntry;
  if (!src?.itemGroup) return null;
  if (item.parent == null && item.x === src.x && item.y === src.y && item.z === src.z && item.map === src.map) return src;
  delete item._xmlSpawnerEntry;
  return null;
}

function announceXmlItem(api, item) {
  if (item.visible === false) return;
  try { broadcastItemUpdate(api, api.world, item); }
  catch { /* nearby clients resync on their next world snapshot */ }
}

// Relative offsets and hues from ServUO DragonTurtleNest.cs and PowerGenerator.cs.
const ADDON_PARTS = new Map([
  ['NestWithEgg', [
    { itemId: 3270, hue: 551, x: 0, y: 0, z: 2, labelNumber: 1026869 },
    { itemId: 3374, hue: 551, x: 0, y: 0, z: 2, labelNumber: 1026869 },
    { itemId: 16831, hue: 0, x: 1, y: 1, z: 15, labelNumber: 1112469 },
  ]],
  ['PowerGenerator', [
    { itemId: 0x76, hue: 0x451, x: -1, y: 0, z: 0 },
    { itemId: 0x75, hue: 0x451, x: 0, y: -1, z: 0 },
    { itemId: 0x37f4, hue: 0x451, x: 0, y: 0, z: 13 },
    { itemId: 0xbdc, hue: 0x835, x: 1, y: 0, z: -2, name: 'a control panel' },
  ]],
]);

function syncXmlParts(api, anchor, slot) {
  const parts = ADDON_PARTS.get(anchor.definitionId);
  if (!parts) return;
  const src = anchor._xmlSpawnerEntry;
  slot.parts = src.parts ??= [];
  for (const [i, part] of parts.entries()) {
    const serial = slot.parts[i];
    if (serial && sourceOf(itemBySerial(api, serial))?.anchor === anchor.serial) continue;
    const point = { x: src.x + part.x, y: src.y + part.y, z: src.z + part.z, map: src.map };
    let piece;
    try {
      piece = createItem(api, {
        name: anchor.name, ...part, ...point, movable: false,
        _xmlSpawnerEntry: { ...point, itemGroup: src.itemGroup, index: src.index, component: true, anchor: anchor.serial },
      });
    } catch (error) {
      api.log?.(`[xmlload] component ${i} in ${src.itemGroup}: ${error.message}`);
      continue; // retry this part on the next tick without replacing its siblings
    }
    if (!piece) continue;
    slot.parts[i] = piece.serial;
    api.world.markEntityProperties?.(anchor, 'item');
    announceXmlItem(api, piece);
  }
}

function spawnXmlItem(api, group, index, now) {
  const { sp, id, spec, slots } = group;
  const width = sp.x2 - sp.x1 + 1;
  const size = width * (sp.y2 - sp.y1 + 1);
  const start = Math.floor(Math.random() * size);
  const cage = spec.script === 'enclosure-door';
  // Flint's single-tile source overlaps the desk on the shipped Ter Mur
  // statics. Prefer the XML tile, then try the four adjacent floor tiles.
  const logbook = size===1 && sp.name==='UnderworldQuest_Flint' && sp.map===5;
  const offsets = logbook ? [[0,0],[-1,0],[0,-1],[1,0],[0,1]] : null;
  const tries = offsets?.length ?? Math.min(size,cage?96:32);
  for (let n = 0; n < tries; n++) {
    // Spread retries over the area. A whole coastal row may be impassable.
    const pos = (start + Math.floor(n*size/tries)) % size;
    const x = sp.x1 + (offsets?.[n][0] ?? pos % width);
    const y = sp.y1 + (offsets?.[n][1] ?? Math.floor(pos / width));
    if (slots.some(slot => (slot.serial || slot.guardian) && slot.x === x && slot.y === y)) continue;
    const z = findStandingZ(api, sp.map, x, y, logbook ? -37 : 0);
    if (!Number.isFinite(z)) continue;
    const point = { x, y, z, map: sp.map };
    if (cage && !cageFits(api,point)) continue;
    const item = createItem(api, {
      ...spec, ...point,
      ...(cage ? { cage:{pieces:[]} } : {}),
      ...(spec.script === 'farmable-plant' ? { farm: {
        kind: spec.definitionId === 'FarmableCotton' ? 'cotton' : 'flax', plantedAt: now, mature: false,
      } } : {}),
      ...(spec.script === 'rose-of-trinsic' ? { bloom: { petals: 0, nextAt: now + 60_000 } } : {}),
      ...(spec.script === 'creepy-weeds' ? { weedsExpireAt: now + 600_000 } : {}),
      ...(spec.script === 'crystal-field-tele' ? { fieldExpiresAt: now + 60_000 } : {}),
      ...(spec.script === 'kotl-statue' ? { itemId: Math.random() < 0.5 ? 0x9DB3 : 0x9DB4 } : {}),
      _xmlSpawnerEntry: { ...point, itemGroup: id, index },
    });
    if (!item) return false;
    if (cage && !fillCage(api,item)) {
      destroyItemBySerial(api,item);
      return false;
    }
    slots[index] = { serial: item.serial, x, y };
    announceXmlItem(api, item);
    syncXmlParts(api, item, slots[index]);
    return true;
  }
  return false;
}

function tickItemGroup(api, group, now) {
  let spawned = 0;
  const { sp, slots } = group;
  for (const [index, slot] of slots.entries()) {
    if (slot.serial || slot.guardian) {
      if (slot.guardian) {
        const mob = mobileBySerial(api, slot.guardian);
        if (mob?._xmlSpawnerEntry?.itemGroup === group.id && mob.hp > 0 && !mob.ghost) continue;
      } else {
        const item = itemBySerial(api, slot.serial);
        const src = sourceOf(item);
        if (src?.itemGroup === group.id && src.index === index) {
          syncXmlParts(api, item, slot);
          continue;
        }
        for (const serial of slot.parts ?? []) {
          if (sourceOf(itemBySerial(api, serial))?.anchor === slot.serial) destroyItemBySerial(api, serial);
        }
      }
      const delay = sp.minDelayMs + Math.random() * (sp.maxDelayMs - sp.minDelayMs);
      slots[index] = { readyAt: now + Math.ceil(delay) };
      continue;
    }
    if (slot.readyAt > now) continue;
    slot.readyAt = now + 30_000; // bounded retry for blocked terrain or a missing factory
    try {
      if (spawnXmlItem(api, group, index, now)) spawned++;
    } catch (e) { api.log?.(`[xmlload] item ${group.id}: ${e.message}`); }
  }
  return spawned;
}

export function tickXmlItems(api, now = Date.now()) {
  let count = 0;
  for (const [id, group] of api.world?._xmlItemGroups ?? []) {
    if (!api.world._xmlSpawnersApplied?.has(id)) api.world._xmlItemGroups.delete(id);
    else count += tickItemGroup(api, group, now);
  }
  return count;
}

// Exact raw entries and mobile aliases used by the old XML importer.
// In particular, "giantserpent" is a real sibling of "SerpentNest".
const LEGACY_ITEM_MOBILES = new Map([
  ['MiniatureMushroom', 'wanderer'], ['ExodusChest', 'wanderer'], ['NestWithEgg', 'wanderer'],
  ['mushroomtrap', 'wanderer'], ['PowerGenerator', 'wanderer'], ['eggs', 'wanderer'],
  ['barrelofbarley', 'wanderer'], ['pumpkin', 'pumpkin-head'], ['SerpentNest', 'giant-serpent'],
]);
const LEGACY_GARMENT_FIELDS = new Set([
  'serial', 'itemId', 'artId', 'hue', 'amount', 'x', 'y', 'z', 'map', 'movable',
  'parent', 'gumpId', 'gridX', 'gridY', 'gridLocation', 'layer',
]);

let oldWandererNames;
function unchangedItemPlaceholder(api, mob, sp) {
  const raw = sp.kinds[0].name;
  const kind = LEGACY_ITEM_MOBILES.get(raw);
  if (!kind || mob._xmlSpawnerEntry !== raw || mob.kind !== kind || mob.definitionId !== kind
      || mob.map !== sp.map || !(mob.homeX >= sp.x1 && mob.homeX <= sp.x2 && mob.homeY >= sp.y1 && mob.homeY <= sp.y2)) return false;
  if (mob.isPlayer || mob.accountName || mob.client || mob.playerVendor || mob.ownerSerial || mob.owner
      || mob.controlMaster || mob.controlled || mob.bonded || mob.stabled || mob.petCommand || mob.tameSince
      || mob.mounted || mob.summoned || mob.summonedBy || mob.ghost || mob._regionalId || mob.isGuard
      || mob._customTitle || mob._customTitleHue || mob._lastVendorHues || mob.teaches || mob._origBody
      || mob._xmlAttach || mob._xmlData || mob.xmlAiOverride || mob.script || (mob.npcRole && mob.npcRole !== kind)) return false;

  // destroyMobile cascades through the entire inventory. Leave any actor
  // with possessions alone, except the old factory's three fixed garments.
  if (!api.game?.inventory?.descendantsOf) return false;
  const gear = [...api.game.inventory.descendantsOf(mob.serial)];
  if (kind !== 'wanderer') {
    if (gear.length || mob.vendorKind || mob.npcKind || mob.title) return false;
    return kind === 'giant-serpent'
      ? mob.name === 'a giant serpent' && mob.body === 21 && mob.hue === 0
      : mob.name === 'a pumpkin head' && mob.body === 1246 && mob.hue === 75;
  }
  if (mob.vendorKind !== kind || mob.npcKind !== kind || mob.body !== 400 || mob.hue !== 33770
      || (mob.title && mob.title !== 'the wanderer')) return false;
  if (!oldWandererNames) {
    oldWandererNames = new Set(['a wanderer']);
    try {
      const names = readContentJSON(resolve(CONFIG_DIR, 'npc-names.json'));
      for (const name of names.human.male) oldWandererNames.add(name);
    } catch { /* Without the original pool keep every named NPC. */ }
  }
  if (!oldWandererNames.has(mob.name)) return false;
  if (!gear.length) return true;
  const outfit = [[0x1517, 5, 904], [0x152e, 4, 954], [0x170b, 3, 0]];
  return gear.length === outfit.length && outfit.every(([art, layer, hue]) => gear.some(it =>
    it.parent === mob.serial && it.layer === layer && it.itemId === art && it.hue === hue
    && it.movable === false && it.amount === 1 && it.x === 0 && it.y === 0 && it.z === 0
    && Object.keys(it).every(key => LEGACY_GARMENT_FIELDS.has(key))));
}

export function applyXmlSpawners(api, opts = {}) {
  const catalog = loadCatalog();
  if (!catalog.length) return { added: 0, dropped: 0, chests: 0, failed: 1 };
  const resolveKind = createKindResolver(api);
  if (!api.spawner) {
    api.log?.('[xmlload] api.spawner missing — cannot register');
    return { added: 0, dropped: catalog.length, chests: 0 };
  }
  const wantFacets = opts.facets ? new Set(opts.facets) : null;
  const fileFilter = opts.fileFilter ?? null;
  const world = api.world;
  if (!world._xmlSpawnersApplied) world._xmlSpawnersApplied = new Set();
  if (!world._treasureChestsApplied) world._treasureChestsApplied = new Set();
  world._xmlItemGroups ??= new Map();
  const existing = new Map();
  const guardians = new Map();
  const placeholders = [];
  const replacements = new Map();
  if (world._xmlSpawnersApplied.size || world._createWorldDone) {
    for (const mob of allMobiles({ world })) {
      if (wantFacets && !wantFacets.has(mob.map)) continue;
      const src = mob._xmlSpawnerEntry;
      if (src?.guardian && mob.hp > 0 && !mob.ghost) guardians.set(`${src.itemGroup}:${src.index}`, mob);
      if (LEGACY_ITEM_MOBILES.has(src) && mob.spawnerId && !api.spawner.groups?.has?.(mob.spawnerId)) {
        placeholders.push(mob);
      }
    }
  }
  // Self-heal: rebuild the treasure-chest applied set from existing items
  // so a server restart doesn't double-spawn chests beside the persisted
  // ones (matches the moongate self-heal pattern).
  for (const it of allItems({ world })) {
    const src = sourceOf(it);
    if (src?.component) {
      const owner = sourceOf(itemBySerial(api, src.anchor));
      if ((!wantFacets || wantFacets.has(it.map)) && !owner?.parts?.includes(it.serial)) {
        destroyItemBySerial(api, it);
      }
      continue;
    }
    if (src) existing.set(`${src.itemGroup}:${src.index}`, it);
    if (it.script === 'treasure-chest' && it._xmlTreasureId) {
      world._treasureChestsApplied.add(it._xmlTreasureId);
    }
  }
  let added = 0; let dropped = 0; let chests = 0;
  let itemGroups = 0; let items = 0; let auxiliaryGroups = 0;
  function installItems(id, sp, spec, parentId = null) {
    if (world._xmlSpawnersApplied.has(id) && world._xmlItemGroups.has(id)) return;
    const slots = Array.from({ length: Math.min(sp.maxCount, sp.kinds[0].max) }, (_, index) => {
      const guard = guardians.get(`${id}:${index}`);
      if (guard) return { guardian: guard.serial, x: guard._xmlSpawnerEntry.x, y: guard._xmlSpawnerEntry.y };
      const it = existing.get(`${id}:${index}`);
      return it ? { serial: it.serial, x: it.x, y: it.y }
        : { readyAt: world._xmlItemDeadlines?.get(id)?.[index] ?? 0 };
    });
    world._xmlItemDeadlines?.delete(id);
    const group = { sp, id, spec, slots, parentId };
    world._xmlItemGroups.set(id, group);
    world._xmlSpawnersApplied.add(id);
    if (parentId) auxiliaryGroups++;
    else itemGroups++;
    items += tickItemGroup(api, group, Date.now());
    // A definition alone is insufficient if terrain or the factory blocked placement.
    if (placeholders.length && LEGACY_ITEM_MOBILES.has(sp.kinds[0].name) && slots.some(slot => {
      const it = slot.serial && itemBySerial(api, slot.serial);
      return it?.definitionId === spec.definitionId && it.map === sp.map && sourceOf(it)?.itemGroup === id;
    })) replacements.set(parentId ?? id, sp);
  }
  for (let i = 0; i < catalog.length; i++) {
    const sp = catalog[i];
    if (!sp.isRunning) continue;
    if (wantFacets && !wantFacets.has(sp.map)) continue;
    if (fileFilter && !sp.name?.toLowerCase?.().includes(fileFilter)) continue;
    const id = `xml-${sp.map}-${sp.x1}-${sp.y1}-${i}`;
    if (opts.restoreOnly && !world._xmlSpawnersApplied.has(id)) continue;
    // Treasure chests: ServUO writes them as XmlSpawner entries with a
    // `TreasureLevel<N>` kind. Skip the mob-spawner registration and
    // place a single treasure-chest-N item at the spawner's centre tile.
    // The chest is permanent (no respawn timer) — once looted/destroyed
    // it stays gone until the next [createworld pass. Mirrors ServUO's
    // behaviour where treasure chests are static decorations the
    // spawner places once at boot.
    const treasures = treasureKindsFor(sp.kinds);
    if (treasures.length) {
      const cx = sp.x1 + Math.floor((sp.x2 - sp.x1) / 2);
      const cy = sp.y1 + Math.floor((sp.y2 - sp.y1) / 2);
      for (const t of treasures) {
        const tid = `xml-treasure-${sp.map}-${cx}-${cy}-${t.level}-${i}`;
        if (world._treasureChestsApplied.has(tid)) continue;
        try {
          const item = createItem(api, world, {
            itemId: 0x09AB, hue: 0,
            x: cx, y: cy, z: 0, map: sp.map,
            movable: false,
          });
          item.script = 'treasure-chest';
          item.treasureLevel = t.level;
          item._xmlTreasureId = tid;
          item.isDecoration = true;
          world._treasureChestsApplied.add(tid);
          chests++;
        } catch (e) {
          api.log?.(`[xmlload] treasure chest L${t.level} @ map=${sp.map} (${cx},${cy}): ${e.message}`);
        }
      }
    }
    // Keep the original ID for mobile respawns and saves. Each item
    // type in a mixed XML group has an independent slot/deadline list.
    // SET directives name external serials and are never creatures.
    let mobileKinds = sp.kinds;
    if (sp.kinds.length > 1) {
      mobileKinds = sp.kinds.filter(entry => {
        const key = entry.name.toLowerCase();
        if (key.startsWith('set,')) return false;
        if (!MIXED_ITEMS.has(key)) return true;
        const part = { ...sp, kinds:[entry] };
        const spec = xmlItemSpec(api, part);
        if (spec) installItems(id + '-item-' + key, part, spec, id);
        else api.log?.('[xmlload] missing mixed item ' + entry.name + ' in ' + id);
        return false;
      });
    }
    // Markers survive restarts, live definitions do not. Skip expensive
    // directive parsing only when both the marker and definition exist.
    const mixed = mobileKinds.length !== sp.kinds.length;
    const maxCount = mixed
      ? Math.min(sp.maxCount, mobileKinds.reduce((total, entry) => total + Math.max(1, entry.max | 0), 0))
      : Math.max(1, sp.maxCount | 0);
    if (world._xmlSpawnersApplied.has(id) && api.spawner.groups?.has?.(id)) {
      // An already-running world may still have the former full-group
      // mobile cap. Lower it without despawning or resetting live actors.
      if (mixed && maxCount) api.spawner.groups.get(id).maxCount = maxCount;
      continue;
    }
    const kinds = normaliseKinds(mobileKinds, resolveKind);
    if (!kinds.length) {
      if (treasures.length) continue;
      const spec = xmlItemSpec(api, sp);
      if (!spec) { dropped++; continue; }
      installItems(id, sp, spec);
      continue;
    }
    // MX is both the relative weight and a per-entry ceiling. Some
    // rectangles contain several identical entries, e.g. SeaSerpent.
    const entryLimits = new Map();
    for (const { raw, weight } of kinds) entryLimits.set(raw, (entryLimits.get(raw) ?? 0) + weight);
    const civic = kinds.every(k => k.spawnAs === 'vendor' || k.spawnAs === 'npc');
    try {
      const group = api.spawner.add({
        id, map: sp.map,
        // Some coastal and mine rectangles straddle a map boundary.
        // Keep the original coordinates in the persistent group id.
        rect: {
          x1: Math.max(0, sp.x1), y1: Math.max(0, sp.y1),
          x2: Math.min(7167, sp.x2), y2: Math.min(4095, sp.y2),
        },
        maxCount: Math.min(maxCount, kinds.reduce((sum, k) => sum + k.weight, 0)),
        entryLimits, civic, fixedCount: civic, centreZ: sp.centreZ,
        respawnMs: [Math.max(1000, sp.minDelayMs), Math.max(2000, sp.maxDelayMs)],
        kinds,
        proximityRange: sp.proximityRange > 0 ? sp.proximityRange : 0,
        team: sp.team | 0,
      });
      if (civic) {
        for (const serial of group?.spawnedSerials ?? []) {
          const mob = mobileBySerial(api, serial);
          const entry = kinds.find(k => k.raw === mob?._xmlSpawnerEntry);
          repairCivicPosition(api, mob, mob, entry?.z ?? sp.centreZ);
        }
      }
      world._xmlSpawnersApplied.add(id);
      added++;
    } catch (e) { dropped++; api.log?.(`[xmlload] add failed ${id}: ${e.message}`); }
  }
  // Mixed groups first adopt saved occupants so normal destruction hooks
  // also release the retired mobile's slot in the surviving group.
  let retired = 0;
  for (const mob of placeholders) {
    const sp = replacements.get(mob.spawnerId);
    if (sp && unchangedItemPlaceholder(api, mob, sp) && destroyMobileBySerial(api, mob)) retired++;
  }
  if (retired) api.log?.(`[xmlload] retired ${retired} legacy mobile placeholders for XML items`);
  return { added, dropped, chests, itemGroups, items, ...(auxiliaryGroups ? { auxiliaryGroups } : {}) };
}

/** Populate civic groups once. Wilderness groups which happen to include
 * a wandering healer keep their normal staggered deadlines. */
export function primeVendorSpawners(api, { facets, onMiss } = {}) {
  return api.spawner?.primeWhere?.(group =>
    group.civic && (!facets || facets.includes(group.map)), {
    onMiss(group, count) {
      api.log?.(`[xmlload] ${group.id}: ${count} unfilled NPC slots, retrying on the normal spawn schedule`);
      onMiss?.(group, count);
    },
  }) ?? 0;
}

export function deleteXmlSpawners(api, opts = {}) {
  const wantFacets = opts.facets ? new Set(opts.facets) : null;
  const world = api.world;
  // Destroy treasure-chest items too — `[xmlwipe` should clear the
  // same surface `applyXmlSpawners` placed.
  if (world._treasureChestsApplied || world._xmlSpawnersApplied?.size) {
    const victims = [];
    for (const it of allItems({ world })) {
      if (sourceOf(it) && (!wantFacets || wantFacets.has(it.map))) victims.push(it.serial);
      if (it.script !== 'treasure-chest') continue;
      if (!it._xmlTreasureId) continue;
      if (wantFacets && !wantFacets.has(it.map)) continue;
      victims.push(it.serial);
    }
    for (const s of victims) {
      try {
        const it = itemBySerial(api,s);
        if (it?.script==='enclosure-door') removeCage(api,it);
        destroyItemBySerial(api, s);
      }
      catch { /* gone */ }
    }
    if (wantFacets) {
      for (const tid of world._treasureChestsApplied ?? []) {
        const m = tid.match(/^xml-treasure-(\d+)-/);
        const map = m ? parseInt(m[1], 10) : null;
        if (map != null && wantFacets.has(map)) world._treasureChestsApplied.delete(tid);
      }
    } else {
      world._treasureChestsApplied?.clear();
    }
  }
  if (!world._xmlSpawnersApplied) return { removed: 0 };
  if (!wantFacets || wantFacets.has(5)) {
    for (const mob of allMobiles({ world })) {
      const src = mob._xmlSpawnerEntry;
      if (src?.guardian && !mob.client && !mob.controlMaster && (!wantFacets || wantFacets.has(src.map))) {
        destroyMobileBySerial(api, mob);
      }
    }
  }
  let removed = 0;
  const keep = new Set();
  for (const id of world._xmlSpawnersApplied) {
    if (wantFacets) {
      const m = id.match(/^xml-(\d+)-/);
      const map = m ? parseInt(m[1], 10) : null;
      if (map != null && !wantFacets.has(map)) { keep.add(id); continue; }
    }
    world._xmlItemDeadlines?.delete(id);
    if (world._xmlItemGroups?.delete(id)) { removed++; continue; }
    // XmlWipe/DeleteWorld owns both the definition and every creature it
    // spawned. Leaving those mobiles behind produced thousands of orphaned
    // AI actors after a nominally successful delete/recreate cycle.
    try { api.spawner.remove(id, { despawn: true }); removed++; }
    catch { /* ignore */ }
  }
  world._xmlSpawnersApplied = keep;
  return { removed };
}

export default function register(api) {
  if (!api.commands) return () => {};

  api.commands.register({
    name: 'xmlload',
    help: '[xmlload [facet...] [filename-substring] — register every ServUO XmlSpawner rect for the given facets.',
    access: 'Admin',
    run(ctx) {
      const args = ctx.args ?? [];
      const facets = []; let fileFilter = null;
      for (const a of args) {
        const n = parseInt(a, 10);
        if (Number.isFinite(n) && n >= 0 && n <= 5) facets.push(n);
        else fileFilter = String(a).toLowerCase();
      }
      const opts = {};
      if (facets.length) opts.facets = facets;
      if (fileFilter)    opts.fileFilter = fileFilter;
      const r = applyXmlSpawners(api, opts);
      ctx.state.sendSystemMessage(
        `XmlLoad: +${r.added} groups, +${r.chests | 0} chests, +${r.items | 0} items (dropped ${r.dropped} unknown).`,
      );
    },
  });

  api.commands.register({
    name: 'xmlwipe',
    help: '[xmlwipe [facet...] — unregister every spawner [xmlload registered.',
    access: 'Admin',
    run(ctx) {
      const args = ctx.args ?? [];
      const facets = args.map((s) => parseInt(s, 10)).filter(Number.isFinite);
      const opts = facets.length ? { facets } : {};
      const r = deleteXmlSpawners(api, opts);
      ctx.state.sendSystemMessage(`XmlWipe: -${r.removed} groups removed.`);
    },
  });

  // Spawner groups themselves are intentionally not persisted. Restore
  // them after all scripts (especially vendor kinds) have had a chance to
  // register. This also repairs existing worlds without requiring another
  // destructive [recreateworld pass.
  let restoreTimer = null;
  // Old saves persisted `_createWorldDone` but, before the world-meta fix,
  // lost `_xmlSpawnersApplied`. Rebuild for either marker so an upgraded
  // shard cannot boot with decorations present and every NPC/vendor group
  // missing. A brand-new world remains empty until CreateWorld is requested.
  const createWorldDone = Object.prototype.hasOwnProperty.call(api.world ?? {}, '_createWorldDone')
    && api.world._createWorldDone;
  if (createWorldDone || api.world?._xmlSpawnersApplied?.size) {
    const restore = () => {
      // Re-read the flags because a wipe can run between load and this
      // callback. A partial import must not expand to all maps on restart.
      if (!api.world._createWorldDone && !api.world._xmlSpawnersApplied?.size) return;
      const result = applyXmlSpawners(api, { restoreOnly: !!api.world._xmlSpawnersApplied?.size });
      const primed = primeVendorSpawners(api);
      api.log?.(`[xmlload] runtime restore: +${result.added} groups, primed=${primed}`);
    };
    // Script initialization is synchronous after the import batch. The
    // first turn after it completes has both NPC and vendor registries.
    if (api.lifecycle?.setImmediate) api.lifecycle.setImmediate(restore);
    else if (api.lifecycle?.setTimeout) api.lifecycle.setTimeout(restore, 0);
    else {
      restoreTimer = setTimeout(restore, 0);
      restoreTimer.unref?.();
    }
  }

  const refresh = () => tickXmlItems(api);
  const itemTimer = api.lifecycle?.setInterval ? api.lifecycle.setInterval(refresh, 5000) : setInterval(refresh, 5000);
  itemTimer?.unref?.();
  return () => {
    if (restoreTimer) clearTimeout(restoreTimer);
    clearInterval(itemTimer);
  };
}
