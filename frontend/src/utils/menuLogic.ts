import type {
  AddonItem,
  CartDrinkLine,
  CartShawarmaLine,
  FlavorCategoryId,
  ShawarmaItem,
  ShopSchedule,
} from '../types/menu';

export interface ShopScheduleDisplay {
  acceptingOnline: boolean;
  openLabel: string;
  cutoffLabel: string;
  closeLabel: string;
  headerStatusText: string;
  aboutHoursText: string;
  footerHoursText: string;
}

/**
 * Formats shop operating & online-ordering hours consistently across Header, About modal, and footer.
 */
export function getShopScheduleDisplay(schedule: ShopSchedule | null): ShopScheduleDisplay {
  const openLabel = schedule?.openLabel || '10:00';
  const cutoffLabel = schedule?.cutoffLabel || '20:40';
  const closeLabel = schedule?.closeLabel || '21:00';
  const acceptingOnline = schedule ? schedule.isAcceptingOnlineOrders : true;

  return {
    acceptingOnline,
    openLabel,
    cutoffLabel,
    closeLabel,
    headerStatusText: acceptingOnline
      ? `Работаем с ${openLabel} до ${cutoffLabel}`
      : `Заказы с ${openLabel} до ${cutoffLabel}`,
    aboutHoursText: `Ежедневно с ${openLabel} до ${cutoffLabel} · зал до ${closeLabel}`,
    footerHoursText: `Любо-Шаурма • Ежедневно с ${openLabel} до ${cutoffLabel} · зал до ${closeLabel}`,
  };
}

export interface CartSummary {
  totalPriceRub: number;
  totalItemsCount: number;
  shawarmaCount: number;
  drinksCount: number;
}

export function calculateItemUnitPrice(basePriceRub: number, addons: readonly AddonItem[]): number {
  let addonsSum = 0;
  for (const addon of addons) {
    addonsSum += addon.priceRub;
  }
  return basePriceRub + addonsSum;
}

export function calculateItemTotal(
  basePriceRub: number,
  addons: readonly AddonItem[],
  quantity: number,
): number {
  const safeQuantity = Math.max(1, Math.floor(quantity));
  return calculateItemUnitPrice(basePriceRub, addons) * safeQuantity;
}

export function buildCartItemKey(
  itemId: string,
  addonIds: readonly string[],
  removedIngredients: readonly string[],
): string {
  const sortedAddons = [...addonIds].sort().join(',');
  const sortedRemoved = [...removedIngredients].sort().join(',');
  return `${itemId}::addons=[${sortedAddons}]::without=[${sortedRemoved}]`;
}

export function filterShawarmaItems(
  items: readonly ShawarmaItem[],
  category: FlavorCategoryId,
): ShawarmaItem[] {
  switch (category) {
    case 'all':
      return [...items];
    case 'hit':
      return items.filter((item) => Boolean(item.isHit));
    case 'spicy':
      return items.filter((item) => Boolean(item.isSpicy));
    case 'hearty':
      return items.filter((item) => Boolean(item.isHearty));
  }
}

export function getAddonsForShawarma(
  itemId: string,
  addons: readonly AddonItem[],
): AddonItem[] {
  if (itemId !== 'lyubo-kazachya') {
    return [...addons];
  }
  return addons.map((addon) =>
    addon.id === 'double-meat' ? { ...addon, name: 'Доп. порция мяса' } : addon,
  );
}

export function normalizePhoneDigits(raw: string): string {
  return raw.replace(/\D/g, '');
}

export function isValidPhoneNumber(raw: string): boolean {
  const digits = normalizePhoneDigits(raw);
  return digits.length >= 10 && digits.length <= 15;
}

export function formatPhoneDisplay(raw: string): string {
  const trimmed = raw.trim();
  const digits = normalizePhoneDigits(trimmed);
  if (digits.length === 11 && (digits.startsWith('7') || digits.startsWith('8'))) {
    const body = digits.slice(1);
    return `+7 (${body.slice(0, 3)}) ${body.slice(3, 6)}-${body.slice(6, 8)}-${body.slice(8, 10)}`;
  }
  if (digits.length === 10 && digits.startsWith('9')) {
    return `+7 (${digits.slice(0, 3)}) ${digits.slice(3, 6)}-${digits.slice(6, 8)}-${digits.slice(8, 10)}`;
  }
  return trimmed;
}

export function calculateCartSummary(
  shawarmaLines: readonly CartShawarmaLine[],
  drinkLines: readonly CartDrinkLine[],
): CartSummary {
  let totalPriceRub = 0;
  let shawarmaCount = 0;
  let drinksCount = 0;

  for (const line of shawarmaLines) {
    totalPriceRub += calculateItemTotal(line.item.priceRub, line.addons, line.quantity);
    shawarmaCount += line.quantity;
  }

  for (const drinkLine of drinkLines) {
    totalPriceRub += drinkLine.drink.priceRub * drinkLine.quantity;
    drinksCount += drinkLine.quantity;
  }

  return {
    totalPriceRub,
    totalItemsCount: shawarmaCount + drinksCount,
    shawarmaCount,
    drinksCount,
  };
}

export function formatPriceRub(amount: number): string {
  return `${new Intl.NumberFormat('ru-RU').format(amount)} ₽`;
}

export function formatDecimalRu(value: number): string {
  return value.toFixed(1).replace('.', ',');
}

export function pluralizePositions(count: number): string {
  const mod100 = count % 100;
  const mod10 = count % 10;
  if (mod100 >= 11 && mod100 <= 14) {
    return `${count} позиций`;
  }
  if (mod10 === 1) {
    return `${count} позиция`;
  }
  if (mod10 >= 2 && mod10 <= 4) {
    return `${count} позиции`;
  }
  return `${count} позиций`;
}
