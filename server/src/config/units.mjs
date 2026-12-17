/**
 * Converts user-entered quantity ('g', 'kg', or 'pcs') into stored inventory grams.
 */
export function toGramsFromInput({ amount, unit = 'g', pieceWeightGrams = 0 }) {
  const num = Number(String(amount).replace(',', '.'));
  if (!Number.isFinite(num) || num < 0) {
    return null;
  }
  if (unit === 'kg') {
    return Math.round(num * 1000);
  }
  if (unit === 'pcs') {
    const pieceWeight = Number(pieceWeightGrams) > 0 ? Number(pieceWeightGrams) : 90;
    return Math.round(num * pieceWeight);
  }
  return Math.round(num);
}
