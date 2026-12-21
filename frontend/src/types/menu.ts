export type FlavorCategoryId = 'all' | 'hit' | 'spicy' | 'hearty';

export type MiniAppPlatform = 'telegram' | 'max' | 'web';
export type UserRole = 'guest' | 'cook' | 'admin';
export type OrderSource = 'telegram' | 'max' | 'web' | 'window';
export type OrderStatus = 'pending' | 'preparing' | 'ready' | 'issued' | 'cancelled';
export type PaymentMethod = 'cash' | 'transfer' | 'card';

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
  imageUrl?: string | null;
  inStopList?: boolean;
  sortOrder?: number;
}

export interface AddonItem {
  id: string;
  name: string;
  priceRub: number;
  inStopList?: boolean;
  sortOrder?: number;
}

export interface DrinkItem {
  id: string;
  name: string;
  subtitle: string;
  priceRub: number;
  inStopList?: boolean;
  sortOrder?: number;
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
  comment?: string;
  status?: OrderStatus;
  source?: OrderSource;
}

export interface AuthUser {
  id: number;
  platform: MiniAppPlatform;
  platformUserId: string;
  username: string;
  firstName: string;
  savedName?: string;
  phone: string;
  role: UserRole;
  isBlocked?: boolean;
  blockedReason?: string;
  blockedAt?: string | null;
  isEnvSuperAdmin?: boolean;
}

export interface CustomerProfileRow extends AuthUser {
  ordersCount: number;
  totalSpentRub: number;
  lastOrderAt: string | null;
}

export interface ShopSettings {
  serverNow?: string;
  waitMinutes: ReadyTimeMinutes;
  openHour: number;
  closeHour: number;
  cutoffMinutes: number;
  timezone: string;
  cookCanEditStock?: boolean;
  largeOrderThresholdRub?: number;
  onlinePaused?: boolean;
  onlinePausedUntil?: string | null;
  onlinePausedUntilLocal?: string | null;
  onlinePausedIndefinite?: boolean;
  pauseReason?: string;
  spotAddressShort: string;
  spotPickupHint: string;
}

export interface ShopSchedule {
  dateStr: string;
  currentTimeLabel: string;
  openLabel: string;
  closeLabel: string;
  cutoffLabel: string;
  cutoffMinutes: number;
  isOpenForBusiness: boolean;
  isAcceptingOnlineOrders: boolean;
  blockedReason: string | null;
}

export interface BackendOrderLine {
  kind: 'shawarma' | 'drink';
  itemId: string;
  name: string;
  quantity: number;
  unitPriceRub: number;
  lineTotalRub: number;
  addons: AddonItem[];
  removedIngredients: string[];
}

export interface BackendOrder {
  id: number;
  orderNumber: number;
  source: OrderSource;
  status: OrderStatus;
  platform: MiniAppPlatform;
  platformUserId: string;
  customerName: string;
  customerUsername?: string;
  phone: string;
  fulfillment: FulfillmentMethod;
  requestedWaitMinutes: ReadyTimeMinutes;
  extraDelayMinutes: number;
  estimatedReadyAt: string | null;
  comment: string;
  totalPriceRub: number;
  paymentMethod?: PaymentMethod;
  cancelStockAction?: string | null;
  cancelReason?: string;
  idempotencyKey?: string | null;
  items: BackendOrderLine[];
  inventoryDeducted: boolean;
  shiftDate: string;
  createdAt: string;
  acceptedAt: string | null;
  readyAt: string | null;
  issuedAt?: string | null;
  autoClosed?: boolean;
  customerIsBlocked?: boolean;
  customerBlockedReason?: string;
  cancelledAt: string | null;
}

export interface IngredientStock {
  id: string;
  name: string;
  unit: string;
  pieceWeightGrams: number;
  morningGrams: number;
  addedTodayGrams: number;
  deductedTodayGrams: number;
  manualDeductedTodayGrams: number;
  currentGrams: number;
  expectedGrams: number;
  warningGrams: number;
  targetGrams: number;
  costPriceRubPerKg?: number;
  lowAlertActive?: boolean;
  actualClosingGrams: number | null;
  discrepancyGrams: number | null;
  discrepancyCostRub?: number | null;
  shiftDate: string;
}

export interface KitchenRecipesResponse {
  menuRecipes: MenuRecipeRow[];
  addonRecipes: AddonRecipeRow[];
  ingredients: IngredientStock[];
  sauceRule: string;
}

export interface KitchenStockSummary {
  ingredients: IngredientStock[];
  lowItems: IngredientStock[];
  criticalItems: IngredientStock[];
  cookCanEditStock: boolean;
}

export interface SoldMenuItemRow {
  itemId: string;
  kind: 'shawarma' | 'drink';
  name: string;
  totalQty: number;
  onlineQty: number;
  windowQty: number;
  revenueRub: number;
}

export interface InventoryMovementRow {
  id: number;
  ingredientId: string;
  ingredientName: string;
  movementType: string;
  gramsDelta: number;
  note: string;
  createdAt: string;
}

export interface MenuRecipeRow {
  id?: number;
  menuItemId: string;
  ingredientId: string;
  grams: number;
  exclusionLabel: string | null;
}

export interface AddonRecipeRow {
  id?: number;
  addonId: string;
  ingredientId: string;
  grams: number;
}

export interface ShiftStatusResponse {
  shiftDate: string;
  activeShift: {
    id: number;
    shiftDate: string;
    status: string;
    openedAt: string;
    closedAt: string | null;
  } | null;
  unclosedPreviousShifts: Array<{
    id: number;
    shiftDate: string;
    openedAt: string;
  }>;
  unfinishedOrders: Array<{
    id: number;
    orderNumber: number;
    status: OrderStatus;
    source: OrderSource;
    totalPriceRub: number;
  }>;
}

export interface EveningReport {
  shiftDate: string;
  endDate: string;
  cookCanEditStock: boolean;
  shiftStatus?: ShiftStatusResponse;
  ingredients: IngredientStock[];
  soldByMenuItem: SoldMenuItemRow[];
  recentMovements: InventoryMovementRow[];
  summaryText: string;
  revenue: {
    totalRevenueRub: number;
    onlineRevenueRub: number;
    windowRevenueRub: number;
    ordersCount: number;
    onlineCount: number;
    windowCount: number;
    averageCheckRub: number;
    cancelledCount?: number;
    cancelledAmountRub?: number;
    costTotalRub?: number;
    totalDiscrepancyCostRub?: number;
    bySource?: Record<string, number>;
    byPayment?: Record<PaymentMethod, number>;
  };
}

export interface StaffMember {
  id: number | null;
  platform: 'telegram' | 'max' | 'web';
  platformUserId: string;
  linkedTelegramId?: string;
  linkedMaxId?: string;
  username: string;
  firstName: string;
  role: UserRole;
  isEnvSuperAdmin?: boolean;
}

export interface StaffLinkCodeResponse {
  code: string;
  role: 'cook' | 'admin';
  targetName: string;
  expiresAt: string;
}

export interface BlackBoxStatusResponse {
  enabled: boolean;
  lastSnapshotAt?: string | null;
  latestProtectedFromZeroOverwrite?: boolean;
  snapshotCount?: number;
  snapshots: Array<{ fileName: string; sizeBytes: number; mtimeIso: string }>;
  latest: {
    capturedAtLocal: string;
    reason: string;
    shiftDate: string;
    ingredients: Array<{ id: string; name: string; currentGrams: number }>;
  } | null;
  journal: Array<{
    timestampLocal: string;
    actor: string;
    reason: string;
    ingredientId: string;
    deltaGrams: number;
    balanceBefore: number;
    balanceAfter: number;
  }>;
  backups: Array<{ fileName: string; sizeBytes: number; createdAt: string }>;
}

export interface BotLinks {
  telegramUsername?: string;
  maxUsername?: string;
}

export interface AuthChallengeResponse {
  challengeId: string;
  expiresAt: string;
  telegramUsername?: string;
  maxUsername?: string;
  telegramDeepLink?: string;
  maxDeepLink?: string;
}
