import type { AddonItem, CategoryFilter, DrinkItem, ReadyTimeMinutes, ShawarmaItem } from '../types/menu';

import heroImg from '../assets/images/hero.jpg';
import kazachyaImg from '../assets/images/kazachya.jpg';
import klassikaImg from '../assets/images/klassika.jpg';
import cheeseImg from '../assets/images/cheese.jpg';
import spicyImg from '../assets/images/spicy.jpg';
import crunchyImg from '../assets/images/crunchy.jpg';
import koreanImg from '../assets/images/korean.jpg';
import pineappleImg from '../assets/images/pineapple.jpg';
import spotOutsideImg from '../assets/images/spot-outside.jpg';
import spotHallImg from '../assets/images/spot-hall.jpg';
import spotLoungeImg from '../assets/images/spot-lounge.jpg';

export const HERO_IMAGE = heroImg;

export const SPOT_ADDRESS = {
  short: 'г. Осинники, ул. Ленина, 106/2',
  pickupHint: 'ул. Ленина, 106/2, Осинники',
} as const;

export interface SpotSlide {
  id: string;
  label: string;
  image: string;
  alt: string;
}

export const SPOT_SLIDES: readonly SpotSlide[] = [
  {
    id: 'outside',
    label: 'Снаружи',
    image: spotOutsideImg,
    alt: 'Павильон Любо-Шаурма снаружи с тёплой подсветкой',
  },
  {
    id: 'hall',
    label: 'Внутри у окна',
    image: spotHallImg,
    alt: 'Барная стойка и тёплый зал Любо-Шаурма',
  },
  {
    id: 'lounge',
    label: 'Мягкая зона',
    image: spotLoungeImg,
    alt: 'Мягкие диваны и деревянные столы внутри Любо-Шаурма',
  },
];

export const SHAWARMA_IMAGES: Record<string, string> = {
  kazachya: kazachyaImg,
  klassika: klassikaImg,
  cheese: cheeseImg,
  spicy: spicyImg,
  crunchy: crunchyImg,
  korean: koreanImg,
  pineapple: pineappleImg,
};

export const CATEGORY_FILTERS: readonly CategoryFilter[] = [
  { id: 'all', label: 'Все' },
  { id: 'hit', label: 'Хит' },
  { id: 'spicy', label: 'Острые' },
  { id: 'hearty', label: 'Сытные' },
];

export const SHAWARMA_ITEMS: readonly ShawarmaItem[] = [
  {
    id: 'lyubo-kazachya',
    name: 'Любо-Казачья',
    category: 'kazachya',
    weightGrams: 560,
    priceRub: 470,
    description: 'Двойная курица, овощная смесь 80 г, помидор, маринованный лук, фирменный соус',
    removableIngredients: [
      'Без маринованного лука',
      'Без помидоров',
      'Без овощной смеси',
      'Без соуса',
    ],
    nutrition: { protein: 12.8, fat: 6.3, carbs: 11.3, kcal: 153 },
    nutritionPerPortion: { protein: 72, fat: 35, carbs: 63, kcal: 858 },
    isHit: true,
    isHearty: true,
    imageKey: 'kazachya',
  },
  {
    id: 'lyubo-klassika',
    name: 'Любо-Классика',
    category: 'classic',
    weightGrams: 400,
    priceRub: 350,
    description: 'Курица-гриль, овощная смесь 80 г, помидор, спелый огурец, фирменный соус',
    removableIngredients: [
      'Без огурцов',
      'Без помидоров',
      'Без овощной смеси',
      'Без соуса',
    ],
    nutrition: { protein: 10.0, fat: 5.7, carbs: 13.8, kcal: 146 },
    nutritionPerPortion: { protein: 40, fat: 23, carbs: 55, kcal: 586 },
    imageKey: 'klassika',
  },
  {
    id: 'lyubo-syrno-slivochnaya',
    name: 'Любо-Сырно-Сливочная',
    category: 'cheese',
    weightGrams: 430,
    priceRub: 380,
    description: 'Курица-гриль, овощная смесь 80 г, помидор, сливочно-сырный соус, сыр',
    removableIngredients: [
      'Без помидоров',
      'Без овощной смеси',
      'Без сыра',
      'Без соуса',
    ],
    nutrition: { protein: 11.6, fat: 8.6, carbs: 12.9, kcal: 175 },
    nutritionPerPortion: { protein: 50, fat: 37, carbs: 55, kcal: 755 },
    isHearty: true,
    imageKey: 'cheese',
  },
  {
    id: 'lyubo-ostraya',
    name: 'Любо-Острая',
    category: 'spicy',
    weightGrams: 420,
    priceRub: 370,
    description: 'Курица-гриль, овощная смесь 80 г, помидор, острый Казачий соус',
    removableIngredients: ['Без помидоров', 'Без овощной смеси', 'Без острого соуса'],
    nutrition: { protein: 10.7, fat: 5.0, carbs: 13.7, kcal: 143 },
    nutritionPerPortion: { protein: 45, fat: 21, carbs: 58, kcal: 600 },
    isSpicy: true,
    imageKey: 'spicy',
  },
  {
    id: 'lyubo-hrustyaschaya',
    name: 'Любо-Хрустящая',
    category: 'crunchy',
    weightGrams: 380,
    priceRub: 380,
    description:
      'Курица-гриль, овощная смесь 80 г, помидор, пикантные солёные огурцы, маринованный лук, сухарики, фирменный соус',
    removableIngredients: [
      'Без маринованного лука',
      'Без солёных огурцов',
      'Без помидоров',
      'Без сухариков',
      'Без овощной смеси',
      'Без соуса',
    ],
    nutrition: { protein: 9.6, fat: 5.2, carbs: 16.1, kcal: 150 },
    nutritionPerPortion: { protein: 37, fat: 20, carbs: 61, kcal: 567 },
    imageKey: 'crunchy',
  },
  {
    id: 'lyubo-koreyskaya',
    name: 'Любо-Корейская',
    category: 'korean',
    weightGrams: 450,
    priceRub: 380,
    description: 'Курица-гриль, овощная смесь 80 г, корейская морковь, помидор, острый Казачий соус',
    removableIngredients: [
      'Без корейской моркови',
      'Без помидоров',
      'Без овощной смеси',
      'Без острого соуса',
    ],
    nutrition: { protein: 9.3, fat: 5.4, carbs: 13.9, kcal: 141 },
    nutritionPerPortion: { protein: 42, fat: 24, carbs: 63, kcal: 637 },
    isSpicy: true,
    isHearty: true,
    imageKey: 'korean',
  },
  {
    id: 'lyubo-ananasovaya',
    name: 'Любо-Ананасовая',
    category: 'pineapple',
    weightGrams: 450,
    priceRub: 390,
    description: 'Курица-гриль, овощная смесь 80 г, помидор, ананас, фирменный соус',
    removableIngredients: ['Без ананаса', 'Без помидоров', 'Без овощной смеси', 'Без соуса'],
    nutrition: { protein: 9.2, fat: 5.5, carbs: 14.3, kcal: 144 },
    nutritionPerPortion: { protein: 41, fat: 25, carbs: 64, kcal: 645 },
    isHearty: true,
    imageKey: 'pineapple',
  },
];

export const ADDON_ITEMS: readonly AddonItem[] = [
  { id: 'double-meat', name: 'Двойное мясо', priceRub: 120 },
  { id: 'fries-inside', name: 'Картофель фри внутрь', priceRub: 70 },
  { id: 'cheese', name: 'Сыр', priceRub: 60 },
  { id: 'jalapeno', name: 'Халапеньо', priceRub: 30 },
  { id: 'pickles', name: 'Солёные огурцы', priceRub: 30 },
  { id: 'korean-carrot', name: 'Корейская морковь', priceRub: 30 },
  { id: 'pineapple', name: 'Ананас', priceRub: 30 },
  { id: 'sauce-extra', name: 'Соус отдельно', priceRub: 30 },
  { id: 'pickled-onion', name: 'Маринованный лук', priceRub: 20 },
];

export const DRINK_ITEMS: readonly DrinkItem[] = [
  {
    id: 'tea',
    name: 'Чай в ассортименте',
    subtitle: 'Горячий согревающий стакан',
    priceRub: 80,
  },
  {
    id: 'coffee-3in1',
    name: 'Кофе 3 в 1',
    subtitle: 'Быстро и горячо к шаурме',
    priceRub: 80,
  },
];

export const READY_TIME_OPTIONS: readonly ReadyTimeMinutes[] = [15, 30, 45];
