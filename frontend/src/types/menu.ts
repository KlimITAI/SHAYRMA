export type FlavorCategoryId = 'all' | 'hit' | 'spicy' | 'hearty';

export interface CategoryFilter {
  id: FlavorCategoryId;
  label: string;
}

export interface NutritionValues {
  protein: number;
  fat: number;
  carbs: number;
  kcal: number;
}

export interface ShawarmaItem {
  id: string;
  name: string;
  category: 'classic' | 'cheese' | 'spicy' | 'crunchy' | 'korean' | 'pineapple' | 'kazachya';
  weightGrams: number;
  priceRub: number;
  description: string;
  removableIngredients: string[];
  nutrition: NutritionValues;
  nutritionPerPortion: NutritionValues;
  isHit?: boolean;
  isSpicy?: boolean;
  isHearty?: boolean;
  imageKey: string;
}

export interface AddonItem {
  id: string;
  name: string;
  priceRub: number;
}

export interface DrinkItem {
  id: string;
  name: string;
  subtitle: string;
  priceRub: number;
}

export interface CartShawarmaLine {
  key: string;
  item: ShawarmaItem;
  quantity: number;
  addons: AddonItem[];
  removedIngredients: string[];
}

export interface CartDrinkLine {
  drink: DrinkItem;
  quantity: number;
}

export type FulfillmentMethod = 'pickup' | 'dine_in';

export type ReadyTimeMinutes = 15 | 30 | 45;

export interface SubmittedOrder {
  orderNumber: number;
  phone: string;
  fulfillment: FulfillmentMethod;
  readyMinutes: ReadyTimeMinutes;
  totalPriceRub: number;
  totalItemsCount: number;
  linesSummary: string[];
}
