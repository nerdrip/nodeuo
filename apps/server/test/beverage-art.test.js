import { describe, expect, it } from 'vitest';
import { beverageAppearance, beverageArtId } from '../../scripts/src/_beverage-art.js';
import registerDrinks from '../../scripts/src/items/definitions/food-extra.js';
import cooking from '../../scripts/src/crafting/cooking.js';
import { VENDOR_KINDS } from '../../scripts/src/npcs/vendors/vendor.js';
import { _TEST as fillable } from '../../scripts/src/items/scripts/functional/fillable-container.js';

describe('ServUO beverage graphics', () => {
  it('uses a stable constructor preview for all 24 beverages and labels the alternatives', () => {
    const defaults = {
      AdmiralsHeartyRum: 0x099F, BeverageBottle: 0x099F, Jug: 0x09C8, HotCocoaMug: 0x0995,
      BasketOfGreenTeaMug: 0x0995, CoffeeMug: 0x0995, CeramicMug: 0x0995, PewterMug: 0x0FFF,
      Goblet: 0x099A, GlassMug: 0x1F81, Pitcher: 0x0FF6, EndlessDecanter: 0x0FF6,
      HarvestWine: 0x09C7, BegLiquorPitcher: 0x1F99, MurkyMilk: 0x09F0, BegWaterPitcher: 0x0FF8,
      BegWine: 0x09C7, BegWinePitcher: 0x1F9B, BottleOfFlintsPungnentBrew: 0x099F, FriendshipMug: 0x0995,
      BottleOfWine: 0x09C7, SmugglersLiquor: 0x09C8, FortunesFireGrog: 0x09EE, BottleOfLiquor: 0x099B,
    };
    const allArt = new Set();
    for (const [name, id] of Object.entries(defaults)) {
      const { artId, servuoArt } = beverageAppearance(name);
      expect(artId, name).toBe(id);
      allArt.add(id);
      if (!servuoArt) continue;
      expect(servuoArt.kind).toBe('variant');
      const ids = Object.values(servuoArt.variants);
      expect(ids[0], name).toBe(id);
      for (const variant of ids) {
        expect(variant).toBeGreaterThan(0);
        allArt.add(variant);
      }
    }
    expect(allArt.size).toBe(61);
    expect(beverageAppearance('TinCup')).toBeUndefined();
    expect(beverageArtId('TinCup', 'Water', 1)).toBeUndefined();
  });

  it('supports enum values and names, retaining matching vessel orientations', () => {
    const cases = [
      ['Ale', 0x099F, 0x1F95, 0x09EE], ['Cider', 0x099F, 0x1F97, 0x1F7D],
      ['Liquor', 0x099B, 0x1F99, 0x1F85], ['Milk', 0x099B, 0x09F0, 0x1F89],
      ['Wine', 0x09C7, 0x1F9B, 0x1F8D], ['Water', 0x099B, 0x1F9D, 0x1F91],
    ];
    for (const [index, [content, bottle, pitcher, glass]] of cases.entries()) {
      expect(beverageArtId('BeverageBottle', content)).toBe(bottle);
      expect(beverageArtId('pItChEr', content.toLowerCase(), 4)).toBe(pitcher);
      expect(beverageArtId('GlassMug', index, 1)).toBe(glass);
    }
    expect(beverageArtId('GlassMug', 'water', 2, 0x1F94)).toBe(0x1F94);
    expect(beverageArtId('GlassMug', 'wine', 2, 0x1F94)).toBe(0x1F8D);
    expect(beverageArtId('MurkyMilk', 'Milk', 3, 0x09AD)).toBe(0x09AD);
    expect(beverageArtId('Goblet', 'Milk', 1, 0x09BF)).toBe(0x09BF);
    expect(beverageArtId('CoffeeMug', 'Coffee', 1, 0x09CA)).toBe(0x09CA);
  });

  it('distinguishes disposable bottles and jugs, refillable vessels and fixed quest art', () => {
    expect(beverageArtId('BegWine', 'wine', 0)).toBe(0);
    expect(beverageArtId('BeverageBottle', 'wine', 0)).toBe(0);
    expect(beverageArtId('Jug', 'cider', 0)).toBe(0);
    expect(beverageArtId('BeverageBottle', 'hot-cocoa', 1)).toBe(0);
    expect(beverageArtId('GlassMug', 6, 1)).toBe(0);
    expect(beverageArtId('Pitcher', 'milk', 0, 0x09F0)).toBe(0x0FF6);
    expect(beverageArtId('Pitcher', 'milk', 0, 0x09A7)).toBe(0x09A7);
    expect(beverageArtId('GlassMug', 'ale', 0, 0x09EF)).toBe(0x1F81);
    expect(beverageArtId('FortunesFireGrog', 'liquor', 0, 0x09EF)).toBe(0x1F83);
    expect(beverageArtId('EndlessDecanter', 'water', 5)).toBe(0x0FF6);
    expect(beverageArtId('BottleOfFlintsPungnentBrew', 'ale', 0)).toBe(0x099F);
  });

  it('preserves the original tints, including the 23 smuggler brands', () => {
    expect(beverageAppearance('AdmiralsHeartyRum').hue).toBe(0x066C);
    expect(beverageAppearance('HarvestWine').hue).toBe(0x00E0);
    expect(beverageAppearance('EndlessDecanter').hue).toBe(0x0399);
    expect(beverageAppearance('MurkyMilk').hue).toBe(0x03E5);
    const { hue, servuoArt: { hues, variants } } = beverageAppearance('SmugglersLiquor');
    expect(hue).toBe(692);
    expect(Object.keys(variants)).toHaveLength(23);
    expect(Object.keys(variants)).toEqual(Object.keys(hues));
    expect(hues['Eldador Elven Wine']).toBe(540);
    expect(beverageArtId('SmugglersLiquor', 'EldadorElvenWine')).toBe(0x099B);
    expect(beverageArtId('SmugglersLiquor', 'Moonshine')).toBe(0x09C8);
  });

  it('uses the same pitchers and bottles in recipes, stock and existing script identities', () => {
    const recipes = [], drinks = [];
    cooking({systems:{crafting:{registerRecipe:row=>recipes.push(row)}}});
    registerDrinks({catalog:{items:{registerItem:row=>drinks.push(row)}}});
    for (const content of ['Ale', 'Cider', 'Water', 'Wine', 'Milk', 'Liquor']) {
      const row = recipes.find(r=>r.name === 'Pitcher of '+content);
      expect(row.outputItemId).toBe(beverageArtId('Pitcher',content));
      const drink = drinks.find(r=>r.name===row.name);
      if (drink) expect(drink.id).toBe(row.outputItemId);
    }
    expect(drinks.find(r=>r.definitionId==='pitcher-of-ale@99b').id).toBe(0x1F95);
    expect(drinks.find(r=>r.definitionId==='bottle-of-wine@9c8').id).toBe(0x09C7);
    const stock = VENDOR_KINDS.innkeeper.stock;
    expect(stock.find(r=>r.name==='jug of ale').itemId).toBe(0x09C8);
    expect(stock.find(r=>r.name==='bottle of wine').itemId).toBe(0x09C7);
    expect(stock.find(r=>r.name==='pitcher of milk').itemId).toBe(0x09F0);
  });

  it('fills containers according to their contents and respects local graphics', () => {
    const milk = { type: 'Pitcher', beverage: 'Milk' };
    const wine = { type: 'BeverageBottle', beverage: 'Wine' };
    expect(fillable.resolveSpec({}, milk).itemId).toBe(0x09F0);
    expect(fillable.resolveSpec({}, wine).itemId).toBe(0x09C7);
    const api = { itemTypes: { resolve(name, options) {
      expect(name).toBe('Pitcher');
      expect(options.content).toBe('Milk');
      return { studioDefinition: true, artId: 0x0123, hue: 0x0456 };
    } } };
    expect(fillable.resolveSpec(api, milk)).toMatchObject({ itemId: 0x0123, hue: 0x0456 });
    expect(fillable.resolveSpec(api, { ...milk, itemId: 0x0789 }).itemId).toBe(0x0789);
  });
});
