import type {
  AddonRecipeRow,
  BackendOrderLine,
  IngredientStock,
  MenuRecipeRow,
} from '../types/menu';

export const SAUCE_RULE_TEXT =
  'Правило нанесения соуса: 30 г на основу лаваша + 30 г на овощи двумя полосами из дозатора.';

export interface ComputedRecipeRow {
  ingredientId: string;
  ingredientName: string;
  unit: string;
  pieceWeightGrams: number;
  baseGrams: number;
  addedGrams: number;
  perUnitGrams: number;
  totalGrams: number;
  excluded: boolean;
  exclusionLabel: string | null;
}

function norm(value: string | null | undefined): string {
  return String(value || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

/**
 * Computes exact ingredient grams for an order line item taking removals, add-ons, and quantity into account.
 */
export function buildOrderLineRecipeBreakdown({
  line,
  menuRecipes,
  addonRecipes,
  ingredients,
}: {
  line: BackendOrderLine;
  menuRecipes: readonly MenuRecipeRow[];
  addonRecipes: readonly AddonRecipeRow[];
  ingredients: readonly IngredientStock[];
}): {
  rows: ComputedRecipeRow[];
  totalPerUnitGrams: number;
  totalOrderGrams: number;
} {
  const qty = Math.max(1, Number(line.quantity || 1));
  const ingMap = new Map(ingredients.map((i) => [i.id, i]));
  const removedSet = new Set((line.removedIngredients || []).map(norm));

  const rowMap = new Map<string, ComputedRecipeRow>();

  const baseRows = menuRecipes.filter((r) => r.menuItemId === line.itemId);
  for (const rec of baseRows) {
    const ing = ingMap.get(rec.ingredientId);
    const isExcluded = Boolean(rec.exclusionLabel && removedSet.has(norm(rec.exclusionLabel)));
    const existing = rowMap.get(rec.ingredientId);
    const baseGrams = (existing?.baseGrams || 0) + Number(rec.grams || 0);
    rowMap.set(rec.ingredientId, {
      ingredientId: rec.ingredientId,
      ingredientName: ing?.name || rec.ingredientId,
      unit: ing?.unit || 'g',
      pieceWeightGrams: Number(ing?.pieceWeightGrams || 0),
      baseGrams,
      addedGrams: existing?.addedGrams || 0,
      perUnitGrams: isExcluded ? existing?.addedGrams || 0 : baseGrams + (existing?.addedGrams || 0),
      totalGrams: 0,
      excluded: isExcluded && (existing?.addedGrams || 0) === 0,
      exclusionLabel: rec.exclusionLabel,
    });
  }

  for (const addon of line.addons || []) {
    const aRows = addonRecipes.filter((r) => r.addonId === addon.id);
    for (const rec of aRows) {
      const ing = ingMap.get(rec.ingredientId);
      const prev = rowMap.get(rec.ingredientId);
      const baseActive = prev && !prev.excluded ? prev.baseGrams : 0;
      const addedGrams = (prev?.addedGrams || 0) + Number(rec.grams || 0);
      rowMap.set(rec.ingredientId, {
        ingredientId: rec.ingredientId,
        ingredientName: ing?.name || prev?.ingredientName || rec.ingredientId,
        unit: ing?.unit || prev?.unit || 'g',
        pieceWeightGrams: Number(ing?.pieceWeightGrams || prev?.pieceWeightGrams || 0),
        baseGrams: prev?.baseGrams || 0,
        addedGrams,
        perUnitGrams: baseActive + addedGrams,
        totalGrams: 0,
        excluded: false,
        exclusionLabel: prev?.exclusionLabel || null,
      });
    }
  }

  let totalPerUnitGrams = 0;
  let totalOrderGrams = 0;
  const rows = [...rowMap.values()].map((r) => {
    const perUnit = r.excluded ? 0 : r.baseGrams + r.addedGrams;
    const total = perUnit * qty;
    totalPerUnitGrams += perUnit;
    totalOrderGrams += total;
    return {
      ...r,
      perUnitGrams: perUnit,
      totalGrams: total,
    };
  });

  return { rows, totalPerUnitGrams, totalOrderGrams };
}
