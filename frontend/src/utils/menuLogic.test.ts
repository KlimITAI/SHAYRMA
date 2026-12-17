import { describe, expect, it } from 'vitest';
import type {
  AddonItem,
  BackendOrder,
  CartDrinkLine,
  CartShawarmaLine,
  DrinkItem,
  ShawarmaItem,
  ShopSchedule,
  ShopSettings,
} from '../types/menu';
import {
  buildCartItemKey,
  buildRepeatOrderCart,
  calculateCartSummary,
  calculateItemTotal,
  calculateItemUnitPrice,
  filterShawarmaItems,
  formatPhoneDisplay,
  formatPriceRub,
  getAddonsForShawarma,
  getShopScheduleDisplay,
  isValidPhoneNumber,
  pluralizePositions,
  resolveActiveOnlinePause,
} from './menuLogic';

const sampleShawarma: ShawarmaItem = {
  id: 'lyubo-kazachya',
  name: 'Любо-Казачья',
  category: 'kazachya',
  weightGrams: 560,
  priceRub: 470,
  description: 'Двойная курица, овощная смесь 80 г, помидор, маринованный лук, фирменный соус',
  removableIngredients: ['Без маринованного лука', 'Без помидоров'],
  nutrition: { protein: 12.8, fat: 6.3, carbs: 11.3, kcal: 153 },
  nutritionPerPortion: { protein: 72, fat: 35, carbs: 63, kcal: 858 },
  isHit: true,
  isHearty: true,
  imageKey: 'kazachya',
};

const secondShawarma: ShawarmaItem = {
  id: 'lyubo-ostraya',
  name: 'Любо-Острая',
  category: 'spicy',
  weightGrams: 420,
  priceRub: 370,
  description: 'Курица-гриль, овощная смесь 80 г, помидор, острый Казачий соус',
  removableIngredients: ['Без помидоров'],
  nutrition: { protein: 10.7, fat: 5.0, carbs: 13.7, kcal: 143 },
  nutritionPerPortion: { protein: 45, fat: 21, carbs: 58, kcal: 600 },
  isSpicy: true,
  imageKey: 'ostraya',
};

const addonMeat: AddonItem = { id: 'double-meat', name: 'Двойное мясо', priceRub: 120 };
const addonOnion: AddonItem = { id: 'pickled-onion', name: 'Маринованный лук', priceRub: 20 };

describe('menuLogic', () => {
  it('calculates unit price and total with selected addons and quantity', () => {
    expect(calculateItemUnitPrice(470, [addonMeat, addonOnion])).toBe(610);
    expect(calculateItemTotal(470, [addonMeat, addonOnion], 2)).toBe(1220);
  });

  it('builds deterministic cart keys independent of addon/exclusion order', () => {
    const keyA = buildCartItemKey('lyubo-kazachya', ['pickled-onion', 'double-meat'], ['Без помидоров', 'Без лука']);
    const keyB = buildCartItemKey('lyubo-kazachya', ['double-meat', 'pickled-onion'], ['Без лука', 'Без помидоров']);
    expect(keyA).toBe(keyB);
  });

  it('filters shawarma list by compact tags (all, hit, spicy, hearty)', () => {
    const list = [sampleShawarma, secondShawarma];
    expect(filterShawarmaItems(list, 'all')).toHaveLength(2);
    expect(filterShawarmaItems(list, 'hit')).toEqual([sampleShawarma]);
    expect(filterShawarmaItems(list, 'spicy')).toEqual([secondShawarma]);
    expect(filterShawarmaItems(list, 'hearty')).toEqual([sampleShawarma]);
  });

  it('renames double-meat addon to Доп. порция мяса specifically for Любо-Казачья', () => {
    const kazachyaAddons = getAddonsForShawarma('lyubo-kazachya', [addonMeat, addonOnion]);
    expect(kazachyaAddons[0].name).toBe('Доп. порция мяса');
    expect(kazachyaAddons[0].priceRub).toBe(120);

    const classicAddons = getAddonsForShawarma('lyubo-klassika', [addonMeat, addonOnion]);
    expect(classicAddons[0].name).toBe('Двойное мясо');
  });

  it('validates and formats phone numbers cleanly', () => {
    expect(isValidPhoneNumber('')).toBe(false);
    expect(isValidPhoneNumber('12345')).toBe(false);
    expect(isValidPhoneNumber('+7 (999) 123-45-67')).toBe(true);
    expect(isValidPhoneNumber('89991234567')).toBe(true);
    expect(formatPhoneDisplay('89991234567')).toBe('+7 (999) 123-45-67');
    expect(formatPhoneDisplay('9991234567')).toBe('+7 (999) 123-45-67');
  });

  it('computes cart summary across shawarma lines and drink upsells', () => {
    const lines: CartShawarmaLine[] = [
      {
        key: 'k1',
        item: sampleShawarma,
        quantity: 2,
        addons: [addonMeat],
        removedIngredients: [],
      },
    ];
    const drinks: CartDrinkLine[] = [
      {
        drink: { id: 'tea', name: 'Чай (в ассортименте)', subtitle: 'Горячий чёрный или зелёный', priceRub: 80 },
        quantity: 2,
      },
    ];
    const summary = calculateCartSummary(lines, drinks);
    expect(summary.totalPriceRub).toBe((470 + 120) * 2 + 80 * 2);
    expect(summary.totalItemsCount).toBe(4);
    expect(summary.shawarmaCount).toBe(2);
    expect(summary.drinksCount).toBe(2);
  });

  it('formats price in rubles cleanly', () => {
    expect(formatPriceRub(1340)).toBe('1\u00A0340 ₽');
    expect(formatPriceRub(470)).toBe('470 ₽');
  });

  it('pluralizes Russian item counts properly', () => {
    expect(pluralizePositions(1)).toBe('1 позиция');
    expect(pluralizePositions(2)).toBe('2 позиции');
    expect(pluralizePositions(5)).toBe('5 позиций');
    expect(pluralizePositions(11)).toBe('11 позиций');
    expect(pluralizePositions(21)).toBe('21 позиция');
  });

  it('formats shop schedule hours as 10:00–20:40 without wait-time confusion', () => {
    const fallback = getShopScheduleDisplay(null);
    expect(fallback.acceptingOnline).toBe(true);
    expect(fallback.headerStatusText).toBe('Работаем с 10:00 до 20:40');
    expect(fallback.headerStatusText).not.toContain('мин');
    expect(fallback.aboutHoursText).toContain('с 10:00 до 20:40');
    expect(fallback.footerHoursText).toContain('с 10:00 до 20:40');

    const openSchedule: ShopSchedule = {
      dateStr: '2026-12-17',
      currentTimeLabel: '16:40',
      openLabel: '10:00',
      closeLabel: '21:00',
      cutoffLabel: '20:40',
      cutoffMinutes: 20,
      isOpenForBusiness: true,
      isAcceptingOnlineOrders: true,
      blockedReason: null,
    };
    const openDisplay = getShopScheduleDisplay(openSchedule);
    expect(openDisplay.acceptingOnline).toBe(true);
    expect(openDisplay.headerStatusText).toBe('Работаем с 10:00 до 20:40');

    const closedDisplay = getShopScheduleDisplay({
      ...openSchedule,
      currentTimeLabel: '20:45',
      isAcceptingOnlineOrders: false,
      blockedReason: 'Онлайн-заказы закрыты',
    });
    expect(closedDisplay.acceptingOnline).toBe(false);
    expect(closedDisplay.headerStatusText).toBe('Заказы с 10:00 до 20:40');
  });

  it('rebuilds repeat-order cart with current server prices and skips unavailable items or addons', () => {
    const oldOrder: Pick<BackendOrder, 'items'> = {
      items: [
        {
          kind: 'shawarma',
          itemId: 'lyubo-kazachya',
          name: 'Любо-Казачья',
          quantity: 2,
          unitPriceRub: 400, // old historical price
          lineTotalRub: 800,
          addons: [
            { id: 'double-meat', name: 'Доп. порция мяса', priceRub: 90 },
            { id: 'pickled-onion', name: 'Маринованный лук', priceRub: 20 },
          ],
          removedIngredients: ['Без помидоров'],
        },
        {
          kind: 'shawarma',
          itemId: 'deleted-dish',
          name: 'Снятое блюдо',
          quantity: 1,
          unitPriceRub: 300,
          lineTotalRub: 300,
          addons: [],
          removedIngredients: [],
        },
        {
          kind: 'drink',
          itemId: 'tea',
          name: 'Чай (в ассортименте)',
          quantity: 1,
          unitPriceRub: 70,
          lineTotalRub: 70,
          addons: [],
          removedIngredients: [],
        },
      ],
    };

    const currentMenu: ShawarmaItem[] = [sampleShawarma]; // priceRub = 470
    const currentAddons: AddonItem[] = [
      { ...addonMeat, priceRub: 120 }, // active, updated price
      { ...addonOnion, inStopList: true }, // stopped!
    ];
    const currentDrinks: DrinkItem[] = [
      { id: 'tea', name: 'Чай (в ассортименте)', subtitle: 'Чёрный', priceRub: 90 },
    ];

    const rebuilt = buildRepeatOrderCart(oldOrder, currentMenu, currentAddons, currentDrinks);
    expect(rebuilt.addedCount).toBe(3);
    expect(rebuilt.shawarmaLines).toHaveLength(1);
    expect(rebuilt.shawarmaLines[0].item.priceRub).toBe(470);
    expect(rebuilt.shawarmaLines[0].addons.map((a) => a.id)).toEqual(['double-meat']);
    expect(rebuilt.shawarmaLines[0].addons[0].priceRub).toBe(120);
    expect(rebuilt.shawarmaLines[0].removedIngredients).toEqual(['Без помидоров']);
    expect(rebuilt.drinkLines).toHaveLength(1);
    expect(rebuilt.drinkLines[0].drink.priceRub).toBe(90);
    expect(rebuilt.skippedItems).toEqual([
      'Маринованный лук (для Любо-Казачья)',
      'Снятое блюдо',
    ]);
  });

  it('evaluates timed and indefinite online pause countdowns accurately', () => {
    const baseSettings: ShopSettings = {
      waitMinutes: 15,
      openHour: 10,
      closeHour: 21,
      cutoffMinutes: 20,
      timezone: 'Asia/Novokuznetsk',
      spotAddressShort: 'addr',
      spotPickupHint: 'hint',
    };

    const timed = resolveActiveOnlinePause(
      {
        ...baseSettings,
        onlinePaused: true,
        onlinePausedUntil: '2026-12-17T06:15:00Z',
        onlinePausedUntilLocal: '13:15',
        pauseReason: 'Много заказов',
      },
      Date.parse('2026-12-17T06:10:00Z'),
    );
    expect(timed.paused).toBe(true);
    expect(timed.remainingSeconds).toBe(300);
    expect(timed.bannerText).toContain('до 13:15');
    expect(timed.bannerText).toContain('Много заказов');

    const expired = resolveActiveOnlinePause(
      {
        ...baseSettings,
        onlinePaused: true,
        onlinePausedUntil: '2026-12-17T06:15:00Z',
      },
      Date.parse('2026-12-17T06:15:01Z'),
    );
    expect(expired.paused).toBe(false);

    const indefinite = resolveActiveOnlinePause({
      ...baseSettings,
      onlinePaused: true,
      onlinePausedIndefinite: true,
    });
    expect(indefinite.paused).toBe(true);
    expect(indefinite.bannerText).toContain('до снятия');
  });
});
