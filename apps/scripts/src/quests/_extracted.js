import { readContentJSON } from '../_content-layers.js';
import { rewardAmount } from './_reward.js';
import { expeditionKind } from './_expedition.js';

export const extractedSource = 'world/quests-extracted.json';
const catalog = new URL('../data/' + extractedSource, import.meta.url);
const kebab = name => name.replace(/([a-z0-9])([A-Z])/g, '$1-$2').replace(/\s+/g, '-').toLowerCase();
const hasType = row => typeof row?.type === 'string' && row.type.trim().length > 0;

// Only these two schemas have generic event producers and hand-in rules.
// Empty shells and scripted objectives remain catalogued for authored overrides.
export function unavailableReason(entry) {
  if (!Array.isArray(entry.objectives) || !entry.objectives.length) return 'no objectives';
  const kind = entry.objectives[0]?.kind;
  if (kind !== 'ObtainObjective' && kind !== 'SlayObjective') return 'missing handler for ' + (kind || 'unknown objective');
  const seen = new Set();
  for (const o of entry.objectives) {
    if (o?.kind !== kind) return 'mixed objective handlers';
    if (!hasType(o) || !Number.isSafeInteger(o.qty) || o.qty < 1) return 'invalid objective';
    const key = kebab(o.type);
    if (seen.has(key)) return 'ambiguous progress key';
    seen.add(key);
  }
  if (entry.rewards != null && (!Array.isArray(entry.rewards) || !entry.rewards.every(hasType))) return 'invalid reward';
  return null;
}

// Original shard payouts for imports without an extracted reward. These
// are pegged to the actual gathering route, encounter and quantity, not
// the number of items created from a localization ID. Keep custom payouts.
export const shardBounties = new Map(Object.entries({
  YouScratchMyBackQuest: 360, ConvinceMeQuest: 850, RockAndHardPlaceQuest: 270,
  SympatheticMagicQuest: 160, AlreadyDeadQuest: 110, DisciplineQuest: 420,
  NeedsOfTheManySanctuaryQuest: 100, MakingContributionSanctuaryQuest: 500,
  SuppliesForSanctuaryQuest: 310, DoughtyWarriorsQuest: 200, DoughtyWarriors2Quest: 275,
  TheJoysOfLifeQuest: 125, CaretakerOfTheLandQuest: 150, SeasonsQuest: 185,
  TheBalanceOfNatureQuest: 315, TheZealotryOfZipactriotlQuest: 650,
  DestructionOfZipactriotlQuest: 1500, ExterminatingTheInfestationQuest: 525,
  InsecticideAndRegicideQuest: 1500, TheSecretIngredientQuest: 210,
  WarriorsOfTheGemkeeperQuest: 150, TakingTheBullByTheHornsQuest: 320,
  HonorOfDeBoorsQuest: 580, IngenuityQuest: 245, AllSeasonAdventurerQuest: 800,
  MysticsJourneyQuest: 975, PatienceQuest: 235, NeedsOfManyHeartwoodQuest: 100,
  NeedsOfManyPartHeartwoodQuest: 500, MakingContributionHeartwoodQuest: 310,
  FirendOfTheFeyQuest: 165, FiendishFriendsQuest: 900, CrackingTheWhipQuest: 165,
  ScalesOfADreamSerpentQuest: 240, TearsOfASoulbinderQuest: 245,
  TheAncientWorldQuest: 150, BullishQuest: 320, UnfadingMemoriesOneQuest: 195,
}));

export function buildExtractedQuest(entry) {
  const name = entry.class.replace(/Quest$/, '');
  const id = name.replace(/([a-z])([A-Z])/g, '$1-$2').toLowerCase().replace(/[^a-z0-9-]/g, '-').replace(/-+/g, '-');
  const reason = unavailableReason(entry);
  const objectives = reason ? [] : entry.objectives.map((o, i) => {
    const key = kebab(o.type);
    const goal = { id: id + '-obj' + i, count: o.qty, label: o.label || o.type };
    if (o.kind === 'ObtainObjective') return { ...goal, type: 'collect', itemType: key, definitionId: o.type };
    // Persist the original ML key even when XML or a mobile alias emits a different kind.
    const variants = o.type === 'TRex' ? ['t-rex'] : o.type === 'MyrmidexLarvae' ? ['myrmidex-larva'] : [];
    variants.push(expeditionKind(variants[0] ?? key));
    return { ...goal, type: 'slay', kind: key, variants };
  });
  const rewards = (Array.isArray(entry.rewards) ? entry.rewards : []).filter(hasType).map(r => ({
    type: 'item', definitionId: r.type, itemType: kebab(r.type), amount: rewardAmount(r.qty), qty: r.qty,
  }));
  if (!reason && !rewards.length && shardBounties.has(entry.class)) {
    rewards.push({type:'gold',amount:shardBounties.get(entry.class)});
  }
  return {
    id, className: entry.class, sourcePath: extractedSource,
    title: name.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/([A-Z])([A-Z][a-z])/g, '$1 $2').replace(/([a-z])(\d+)$/, '$1 $2'),
    description: entry.description ? 'Cliloc #' + entry.description : '',
    refuseCliloc: entry.refuse, uncompleteCliloc: entry.uncomplete, completeCliloc: entry.complete,
    objectives, rewards, extracted: true, unavailableReason: reason,
  };
}

export function readExtractedQuests(api) {
  try {
    const rows = readContentJSON(catalog);
    return rows.filter(row => typeof row?.class === 'string' && row.class.trim()).map(buildExtractedQuest);
  } catch (error) {
    api.log?.('quests: cannot read extracted catalogue: ' + error.message);
    return [];
  }
}

export function classicDefinition(q) {
  return {
    id: q.id, name: q.title, giver: 'Quest journal',
    description: q.description || q.objectives.map(o => o.type + ' ' + o.count + ' x ' + o.label).join(', '),
    objectives: q.objectives.map(o => ({
      ...(o.type === 'slay' ? { kind: 'kill', target: o.kind, variants: o.variants }
        : { kind: 'gather', target: o.itemType, definitionId: o.definitionId }),
      count: o.count, description: o.label,
    })),
    reward: {
      gold: q.rewards.find(r => r.type === 'gold')?.amount ?? 0,
      items: q.rewards.filter(r=>r.type==='item').map(r => ({ template: r.definitionId.toLowerCase(), amount: r.amount })),
    },
    extracted: true, sourcePath: extractedSource,
  };
}

// Some imports have an independently authored adventure of the same name.
// Never migrate progress or offer it if that chain lacks a handler of its own.
export function archiveNotice(api, q) {
  const chains = api.systems?.questChains;
  const chain = chains?.get?.(q.id);
  const route = chain && chains.unavailableObjectives?.(chain)?.length === 0
    ? '. Separate story: [chain start ' + q.id : '';
  return 'Catalog only: ' + q.unavailableReason + route;
}
