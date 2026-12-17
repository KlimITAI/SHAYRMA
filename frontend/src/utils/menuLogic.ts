import type {
  AddonItem,
  BackendOrder,
  CartDrinkLine,
  CartShawarmaLine,
  DrinkItem,
  FlavorCategoryId,
  ShawarmaItem,
  ShopSchedule,
  ShopSettings,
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

export function resolveActiveOnlinePause(settings: ShopSettings | null, nowMs = Date.now()): {
  paused: boolean;
  indefinite: boolean;
  untilLocal: string | null;
  remainingSeconds: number | null;
  reason: string;
  bannerText: string | null;
} {
  if (!settings?.onlinePaused) {
    return {
      paused: false,
      indefinite: false,
      untilLocal: null,
      remainingSeconds: null,
      reason: '',
      bannerText: null,
    };
  }
  if (settings.onlinePausedIndefinite) {
    const reasonSuffix = settings.pauseReason ? ` (${settings.pauseReason})` : '';
    return {
      paused: true,
      indefinite: true,
      untilLocal: null,
      remainingSeconds: null,
      reason: settings.pauseReason || '',
      bannerText: `🔥 Сейчас высокая загрузка на кухне. Приём онлайн-заказов на паузе до снятия${reasonSuffix}`,
    };
  }
  const untilMs = settings.onlinePausedUntil ? Date.parse(settings.onlinePausedUntil) : NaN;
  if (!Number.isFinite(untilMs) || untilMs <= nowMs) {
    return {
      paused: false,
      indefinite: false,
      untilLocal: null,
      remainingSeconds: null,
      reason: '',
      bannerText: null,
    };
  }
  const untilLocal =
    settings.onlinePausedUntilLocal ||
    new Date(untilMs).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
  const reasonSuffix = settings.pauseReason ? ` (${settings.pauseReason})` : '';
  return {
    paused: true,
    indefinite: false,
    untilLocal,
    remainingSeconds: Math.max(0, Math.ceil((untilMs - nowMs) / 1000)),
    reason: settings.pauseReason || '',
    bannerText: `🔥 Сейчас высокая загрузка на кухне. Приём онлайн-заказов на паузе до ${untilLocal}${reasonSuffix}`,
  };
}

export interface RepeatOrderBuildResult {
  shawarmaLines: CartShawarmaLine[];
  drinkLines: CartDrinkLine[];
  addedCount: number;
  skippedItems: string[];
}

/**
 * Rebuilds cart lines from a historical order using current server catalog prices,
 * gracefully skipping unavailable/stopped items or add-ons.
 */
export function buildRepeatOrderCart(
  order: Pick<BackendOrder, 'items'>,
  currentMenuItems: readonly ShawarmaItem[],
  currentAddons: readonly AddonItem[],
  currentDrinks: readonly DrinkItem[],
): RepeatOrderBuildResult {
  const shawarmaMap = new Map<string, CartShawarmaLine>();
  const drinkMap = new Map<string, CartDrinkLine>();
  const skippedItems: string[] = [];
  let addedCount = 0;

  for (const line of order.items || []) {
    const qty = Math.max(1, Math.floor(Number(line.quantity || 1)));
    if (line.kind === 'drink') {
      const drink = currentDrinks.find((d) => d.id === line.itemId && !d.inStopList);
      if (!drink) {
        skippedItems.push(line.name);
        continue;
      }
      const existingDrink = drinkMap.get(drink.id);
      if (existingDrink) {
        existingDrink.quantity += qty;
      } else {
        drinkMap.set(drink.id, { drink, quantity: qty });
      }
      addedCount += qty;
      continue;
    }

    const dish = currentMenuItems.find((m) => m.id === line.itemId && !m.inStopList);
    if (!dish) {
      skippedItems.push(line.name);
      continue;
    }

    const itemAddonsCatalog = getAddonsForShawarma(dish.id, currentAddons);
    const matchedAddons: AddonItem[] = [];
    for (const histAddon of line.addons || []) {
      const liveAddon = itemAddonsCatalog.find((a) => a.id === histAddon.id && !a.inStopList);
      if (!liveAddon) {
        skippedItems.push(`${histAddon.name} (для ${dish.name})`);
      } else {
        matchedAddons.push(liveAddon);
      }
    }

    const validRemovables = new Set(dish.removableIngredients.map((r) => r.trim().toLowerCase()));
    const removedIngredients = (line.removedIngredients || []).filter((rem) =>
      validRemovables.has(String(rem || '').trim().toLowerCase()),
    );

    const key = buildCartItemKey(
      dish.id,
      matchedAddons.map((a) => a.id),
      removedIngredients,
    );
    const existingLine = shawarmaMap.get(key);
    if (existingLine) {
      existingLine.quantity += qty;
    } else {
      shawarmaMap.set(key, {
        key,
        item: dish,
        quantity: qty,
        addons: matchedAddons,
        removedIngredients,
      });
    }
    addedCount += qty;
  }

  return {
    shawarmaLines: [...shawarmaMap.values()],
    drinkLines: [...drinkMap.values()],
    addedCount,
    skippedItems,
  };
}
