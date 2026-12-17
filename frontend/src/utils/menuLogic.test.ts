import { describe, expect, it } from 'vitest';
import type {
  AddonItem,
  CartDrinkLine,
  CartShawarmaLine,
  ShawarmaItem,
  ShopSchedule,
} from '../types/menu';
import {
  buildCartItemKey,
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
});
