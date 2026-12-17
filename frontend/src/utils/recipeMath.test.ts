import { describe, expect, it } from 'vitest';
import { buildOrderLineRecipeBreakdown } from './recipeMath';

describe('buildOrderLineRecipeBreakdown', () => {
  const ingredients = [
    {
      id: 'chicken',
      name: 'Курица-гриль',
      unit: 'g',
      pieceWeightGrams: 0,
      morningGrams: 10000,
      addedTodayGrams: 0,
      deductedTodayGrams: 0,
      manualDeductedTodayGrams: 0,
      currentGrams: 10000,
      expectedGrams: 10000,
      warningGrams: 2000,
      targetGrams: 10000,
      actualClosingGrams: null,
      discrepancyGrams: null,
      shiftDate: '2026-12-17',
    },
    {
      id: 'pickled-onion',
      name: 'Маринованный лук',
      unit: 'g',
      pieceWeightGrams: 0,
      morningGrams: 1500,
      addedTodayGrams: 0,
      deductedTodayGrams: 0,
      manualDeductedTodayGrams: 0,
      currentGrams: 1500,
      expectedGrams: 1500,
      warningGrams: 300,
      targetGrams: 1500,
      actualClosingGrams: null,
      discrepancyGrams: null,
      shiftDate: '2026-12-17',
    },
    {
      id: 'cheese',
      name: 'Сыр',
      unit: 'g',
      pieceWeightGrams: 0,
      morningGrams: 2000,
      addedTodayGrams: 0,
      deductedTodayGrams: 0,
      manualDeductedTodayGrams: 0,
      currentGrams: 2000,
      expectedGrams: 2000,
      warningGrams: 400,
      targetGrams: 2000,
      actualClosingGrams: null,
      discrepancyGrams: null,
      shiftDate: '2026-12-17',
    },
  ];

  const menuRecipes = [
    { menuItemId: 'lyubo-kazachya', ingredientId: 'chicken', grams: 280, exclusionLabel: null },
    { menuItemId: 'lyubo-kazachya', ingredientId: 'pickled-onion', grams: 25, exclusionLabel: 'Без маринованного лука' },
  ];

  const addonRecipes = [
    { addonId: 'double-meat', ingredientId: 'chicken', grams: 130 },
    { addonId: 'cheese', ingredientId: 'cheese', grams: 35 },
  ];

  it('zeros excluded ingredients, merges add-on grams, and multiplies by line quantity', () => {
    const result = buildOrderLineRecipeBreakdown({
      line: {
        kind: 'shawarma',
        itemId: 'lyubo-kazachya',
        name: 'Любо-Казачья',
        quantity: 2,
        unitPriceRub: 650,
        lineTotalRub: 1300,
        addons: [
          { id: 'double-meat', name: 'Доп. порция мяса', priceRub: 120 },
          { id: 'cheese', name: 'Сыр', priceRub: 60 },
        ],
        removedIngredients: ['Без маринованного лука'],
      },
      menuRecipes,
      addonRecipes,
      ingredients,
    });

    const chicken = result.rows.find((r) => r.ingredientId === 'chicken');
    const onion = result.rows.find((r) => r.ingredientId === 'pickled-onion');
    const cheese = result.rows.find((r) => r.ingredientId === 'cheese');

    expect(chicken?.perUnitGrams).toBe(410);
    expect(chicken?.totalGrams).toBe(820);
    expect(onion?.excluded).toBe(true);
    expect(onion?.totalGrams).toBe(0);
    expect(cheese?.perUnitGrams).toBe(35);
    expect(cheese?.totalGrams).toBe(70);
    expect(result.totalPerUnitGrams).toBe(445);
    expect(result.totalOrderGrams).toBe(890);
  });
});
