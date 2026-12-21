// ServUO Scripts/Items/Consumables/Beverage.cs. ComputeItemID depends on
// the contents and preserves an existing orientation within each group.
// The importer and live containers use the same deterministic defaults.
const contents = ['Ale', 'Cider', 'Liquor', 'Milk', 'Wine', 'Water', 'Coffee', 'GreenTea', 'HotCocoa'];
const bottle = {
  Ale: [0x099F], Cider: [0x099F], Liquor: [0x099B],
  Milk: [0x099B], Wine: [0x09C7], Water: [0x099B],
};
const pitcher = {
  Empty: [0x0FF6, 0x09A7, 0x0FF7],
  Ale: [0x1F95, 0x1F96], Cider: [0x1F97, 0x1F98], Liquor: [0x1F99, 0x1F9A],
  Milk: [0x09F0, 0x09AD], Wine: [0x1F9B, 0x1F9C], Water: [0x1F9D, 0x1F9E, 0x0FF8, 0x0FF9],
};
const glass = {
  Empty: [0x1F81, 0x1F82, 0x1F83, 0x1F84],
  Ale: [0x09EE, 0x09EF],
  Cider: [0x1F7D, 0x1F7E, 0x1F7F, 0x1F80],
  Liquor: [0x1F85, 0x1F86, 0x1F87, 0x1F88],
  Milk: [0x1F89, 0x1F8A, 0x1F8B, 0x1F8C],
  Wine: [0x1F8D, 0x1F8E, 0x1F8F, 0x1F90],
  Water: [0x1F91, 0x1F92, 0x1F93, 0x1F94],
};
const ceramic = [0x0995, 0x0996, 0x0997, 0x0998, 0x0999, 0x09CA];
const grog = { Full: [0x09EE, 0x09EF], Empty: [0x1F81, 0x1F83] };

// High Seas/Items/SmugglersLiquor.cs selects a vessel and dye by brand.
// Only the 23 named enum values have valid graphics.
const brands = [
  ['Apple Isle Whiskey', 0x09C8, 692], ['Arabellas Gargish Stout', 0x099B, 507],
  ['Diablos Blaze Port', 0x099B, 675], ['Eldador Elven Wine', 0x099B, 540],
  ['Equinox Wine', 0x099B, 634], ['Fitchs White Ale', 0x099B, 687],
  ['Gathered Spirits Whisky', 0x099B, 654], ['Golden Brew Rum', 0x099B, 584],
  ['Joes Spicy Brew', 0x099B, 535], ['Kazolas Tree Top Wine', 0x09C8, 512],
  ['Moonshine', 0x09C8, 555], ['Napa Valleys Chardonnay', 0x099B, 600],
  ['Otis Homemade Brew', 0x099B, 680], ['Pandoras Pinot Noir', 0x099B, 621],
  ['Red Eye Rum', 0x099B, 687], ['Royal Guard Ale', 0x09C8, 651],
  ['Salty Dog Mead', 0x09C8, 566], ['Sapewin Wine', 0x099B, 557],
  ['Serpents Cross Lager', 0x099B, 593], ['Summer Solstice Brew', 0x099B, 663],
  ['Vesper Ale', 0x09C8, 519], ['Waxing Dark Brew', 0x099B, 567],
  ['White Rose Zinfandel', 0x099B, 516],
];

const recipes = new Map();
function register(names, recipe) {
  for (const name of names) recipes.set(name.toLowerCase(), recipe);
}
register(['BeverageBottle'], { states: bottle, initial: 'Ale', note: 'The drink determines the bottle. Ale is shown by default.' });
register(['Jug'], { disposable: 0x09C8 });
register(['BegWine', 'BottleOfWine'], { disposable: bottle.Wine[0] });
register(['HarvestWine'], { disposable: bottle.Wine[0], hue: 0x00E0 });
register(['BottleOfLiquor'], { disposable: bottle.Liquor[0] });
register(['AdmiralsHeartyRum'], { disposable: bottle.Ale[0], hue: 0x066C });
register(['EndlessDecanter'], { fixed: 0x0FF6, hue: 0x0399 });
register(['BottleOfFlintsPungnentBrew'], { fixed: 0x099F });
register(['CeramicMug', 'HotCocoaMug', 'BasketOfGreenTeaMug', 'CoffeeMug', 'FriendshipMug'], { shapes: ceramic });
register(['PewterMug'], { shapes: [0x0FFF, 0x1000, 0x1001, 0x1002] });
register(['Goblet'], { shapes: [0x099A, 0x09B3, 0x09BF, 0x09CB] });
register(['GlassMug'], { states: glass, initial: 'Empty' });
register(['Pitcher'], { states: pitcher, initial: 'Empty' });
register(['BegLiquorPitcher'], { states: pitcher, initial: 'Liquor' });
register(['BegWinePitcher'], { states: pitcher, initial: 'Wine' });
// WaterPitcher.cs chooses 4088 or 4089 at construction.
register(['BegWaterPitcher'], { states: { ...pitcher, Water: [0x0FF8, 0x0FF9, 0x1F9D, 0x1F9E] }, initial: 'Water' });
register(['MurkyMilk'], { states: pitcher, initial: 'Milk', hue: 0x03E5 });
register(['FortunesFireGrog'], { states: grog, initial: 'Full', note: 'The random full mug determines the empty mug orientation.' });
register(['SmugglersLiquor'], { brands });

/** Zero means ComputeItemID would delete this empty or unsupported combination. */
export function beverageArtId(name, content, quantity, currentId) {
  const recipe = recipes.get(String(name).toLowerCase());
  if (!recipe) return undefined;
  const key = String(content ?? '').replace(/[ -]/g, '').toLowerCase();
  const empty = (quantity != null && quantity <= 0) || key === 'empty';
  if (recipe.fixed) return recipe.fixed;
  if (recipe.disposable) return empty ? 0 : recipe.disposable;
  if (recipe.shapes) return recipe.shapes.includes(currentId) ? currentId : recipe.shapes[0];
  if (recipe.brands) {
    const brand = brands.find(([label]) => label.replaceAll(' ', '').toLowerCase() === key);
    return brand?.[1] ?? (currentId === 0x099B ? currentId : brands[0][1]);
  }
  const { states, initial } = recipe;
  if (states === grog) {
    const facing = currentId === grog.Full[1] || currentId === grog.Empty[1] ? 1 : 0;
    return (empty ? grog.Empty : grog.Full)[facing];
  }
  let state = typeof content === 'number' ? contents[content] : contents.find(label => label.toLowerCase() === key);
  if (empty) state = 'Empty';
  if (state == null && currentId) {
    state = Object.keys(states).find(label => !(quantity > 0 && label === 'Empty') && states[label].includes(currentId));
  }
  state ??= quantity > 0 && initial === 'Empty' ? 'Ale' : initial;
  const ids = states[state];
  if (!ids) return 0;
  return ids.includes(currentId) ? currentId : ids[0];
}

/** Stable preview of one valid constructor result, with the other forms for Item Studio. */
export function beverageAppearance(name) {
  const recipe = recipes.get(String(name).toLowerCase());
  if (!recipe) return undefined;
  const result = { artId: beverageArtId(name) };
  if (recipe.hue != null) result.hue = recipe.hue;
  if (recipe.brands) {
    result.hue = brands[0][2];
    result.servuoArt = {
      kind: 'variant', note: 'Brand determines the vessel and hue. Apple Isle Whiskey is shown by default.',
      variants: Object.fromEntries(brands.map(([label, id]) => [label, id])),
      hues: Object.fromEntries(brands.map(([label, , hue]) => [label, hue])),
    };
  } else if (recipe.shapes || recipe.states) {
    const variants = {};
    const groups = recipe.shapes ? { Style: recipe.shapes } : { [recipe.initial]: recipe.states[recipe.initial], ...recipe.states };
    for (const [label, ids] of Object.entries(groups)) {
      ids.forEach((id, i) => { variants[i ? label + ' ' + (i + 1) : label] = id; });
    }
    const note = recipe.note ?? (recipe.shapes ? 'The vessel keeps its style when refilled.'
      : 'The contents and orientation determine the graphic. Initial state is ' + recipe.initial.toLowerCase() + '.');
    result.servuoArt = { kind: 'variant', note, variants };
  }
  return result;
}
