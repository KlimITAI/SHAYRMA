import type { IngredientStock } from '../types/menu';

export type StockHealthLevel = 'critical' | 'low' | 'ok';

export function getStockHealthLevel(ing: Pick<IngredientStock, 'currentGrams' | 'warningGrams'>): StockHealthLevel {
  if (ing.currentGrams <= 0 || ing.currentGrams <= Math.round(ing.warningGrams * 0.5)) {
    return 'critical';
  }
  if (ing.currentGrams <= ing.warningGrams) {
    return 'low';
  }
  return 'ok';
}

export function getStockPercent(ing: Pick<IngredientStock, 'currentGrams' | 'targetGrams'>): number {
  const target = Math.max(1, ing.targetGrams || 3000);
  return Math.max(0, Math.min(100, Math.round((ing.currentGrams / target) * 100)));
}

export function formatGramsCompact(grams: number): string {
  const rounded = Math.round(grams);
  if (Math.abs(rounded) >= 1000) {
    const kg = (rounded / 1000).toFixed(2).replace('.', ',');
    return `${kg} кг (${rounded} г)`;
  }
  return `${rounded} г`;
}

export function formatStockQuantity(
  grams: number,
  unit = 'g',
  pieceWeightGrams = 0,
): string {
  const rounded = Math.round(grams);
  if (unit === 'pcs' && pieceWeightGrams > 0) {
    const pcs = Math.round(rounded / pieceWeightGrams);
    return `${pcs} шт (${rounded} г)`;
  }
  return formatGramsCompact(rounded);
}

export function gramsToInputValue(grams: number, unit: 'g' | 'kg' | 'pcs', pieceWeightGrams = 0): string {
  if (unit === 'kg') {
    return String(Number((grams / 1000).toFixed(2)));
  }
  if (unit === 'pcs' && pieceWeightGrams > 0) {
    return String(Math.round(grams / pieceWeightGrams));
  }
  return String(Math.round(grams));
}
