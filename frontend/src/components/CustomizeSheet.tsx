import { useRef, useState } from 'react';
import { useModalBehavior } from '../hooks/useModalBehavior';
import { Check, Crown, Minus, Plus, X } from 'lucide-react';
import { ADDON_ITEMS, HERO_IMAGE, SHAWARMA_IMAGES } from '../data/menu';
import type { AddonItem, ShawarmaItem } from '../types/menu';
import { haptic } from '../utils/haptics';
import {
  calculateItemTotal,
  formatDecimalRu,
  formatPriceRub,
  getAddonsForShawarma,
} from '../utils/menuLogic';

interface CustomizeSheetProps {
  item: ShawarmaItem | null;
  addonsCatalog?: readonly AddonItem[];
  disableEscape?: boolean;
  onClose: () => void;
  onAdd: (
    item: ShawarmaItem,
    quantity: number,
    addons: AddonItem[],
    removedIngredients: string[],
  ) => void;
}

export function CustomizeSheet({
  item,
  addonsCatalog = ADDON_ITEMS,
  disableEscape = false,
  onClose,
  onAdd,
}: CustomizeSheetProps) {
  if (!item) return null;
  return (
    <CustomizeSheetBody
      key={item.id}
      item={item}
      addonsCatalog={addonsCatalog}
      disableEscape={disableEscape}
      onClose={onClose}
      onAdd={onAdd}
    />
  );
}

function CustomizeSheetBody({
  item,
  addonsCatalog,
  disableEscape,
  onClose,
  onAdd,
}: {
  item: ShawarmaItem;
  addonsCatalog: readonly AddonItem[];
  disableEscape: boolean;
  onClose: () => void;
  onAdd: CustomizeSheetProps['onAdd'];
}) {
  const [quantity, setQuantity] = useState(1);
  const [selectedAddonIds, setSelectedAddonIds] = useState<string[]>([]);
  const [removedIngredients, setRemovedIngredients] = useState<string[]>([]);
  const closeBtnRef = useRef<HTMLButtonElement>(null);

  useModalBehavior({
    isOpen: true,
    onClose,
    initialFocusRef: closeBtnRef,
    disableEscape,
  });

  const allDishAddons = getAddonsForShawarma(item.id, addonsCatalog);
  const selectedAddons = allDishAddons.filter(
    (addon) => !addon.inStopList && selectedAddonIds.includes(addon.id),
  );
  const totalPrice = calculateItemTotal(item.priceRub, selectedAddons, quantity);

  const toggleAddon = (id: string) => {
    haptic.select();
    setSelectedAddonIds((prev) =>
      prev.includes(id) ? prev.filter((itemId) => itemId !== id) : [...prev, id],
    );
  };

  const toggleExclusion = (label: string) => {
    haptic.select();
    setRemovedIngredients((prev) =>
      prev.includes(label) ? prev.filter((entry) => entry !== label) : [...prev, label],
    );
  };

  const handleConfirm = () => {
    haptic.tapMedium();
    onAdd(item, quantity, selectedAddons, removedIngredients);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/82 animate-fade-in sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="customize-sheet-title"
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          onClose();
        }
      }}
    >
      <div className="flex max-h-[90dvh] w-full max-w-[420px] flex-col overflow-hidden rounded-t-3xl bg-[#1C1A18] shadow-2xl animate-sheet-up sm:rounded-3xl sm:border sm:border-white/[0.06]">
        {/* Top bar */}
        <div className="flex shrink-0 items-start gap-3.5 border-b border-white/[0.06] p-4">
          <div className="h-20 w-20 shrink-0 overflow-hidden rounded-xl bg-[#141210]">
            <img
              src={item.imageUrl || SHAWARMA_IMAGES[item.imageKey] || HERO_IMAGE}
              alt={item.name}
              width={80}
              height={80}
              className="h-full w-full object-cover"
            />
          </div>

          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <h2
                id="customize-sheet-title"
                className="font-display text-[18px] font-extrabold leading-tight text-[#F7F2EA]"
              >
                {item.name}
              </h2>
              {item.isHit ? (
                <span className="inline-flex items-center gap-1 rounded-md bg-[#E5A93C] px-1.5 py-0.5 text-[10px] font-black text-[#121110]">
                  <Crown className="h-3 w-3" aria-hidden="true" />
                  ХИТ
                </span>
              ) : null}
            </div>
            <p className="mt-1 text-[13px] font-semibold text-[#E5A93C] tabular-nums">
              {item.weightGrams} г · {formatPriceRub(item.priceRub)}
            </p>
            <p className="mt-1 text-[12px] leading-snug text-[#B9B0A4]">{item.description}</p>
          </div>

          <button
            ref={closeBtnRef}
            type="button"
            onClick={onClose}
            aria-label="Закрыть настройку шаурмы"
            className="inline-flex h-11 w-11 shrink-0 cursor-pointer items-center justify-center rounded-xl bg-[#262320] text-[#E5DDD2] transition-colors hover:bg-[#322E2A] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E5A93C]"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        {/* Scrollable customization body */}
        <div className="no-scrollbar flex-1 space-y-5 overflow-y-auto px-4 pt-4">
          {/* Nutrition note in plain Russian */}
          <div className="rounded-2xl bg-[#141210] px-3.5 py-2.5 text-[12px] text-[#B9B0A4] tabular-nums">
            <div className="font-semibold text-[#E5DDD2]">
              В порции ({item.weightGrams} г): {item.nutritionPerPortion.kcal} ккал · белки{' '}
              {item.nutritionPerPortion.protein} г, жиры {item.nutritionPerPortion.fat} г,
              углеводы {item.nutritionPerPortion.carbs} г
            </div>
            <div className="mt-1 text-[11px] text-[#9B9184]">
              На 100 г: {item.nutrition.kcal} ккал · белки{' '}
              {formatDecimalRu(item.nutrition.protein)} г, жиры{' '}
              {formatDecimalRu(item.nutrition.fat)} г, углеводы{' '}
              {formatDecimalRu(item.nutrition.carbs)} г
            </div>
          </div>

          {/* Quantity selector */}
          <div className="flex items-center justify-between rounded-2xl bg-[#141210] px-4 py-2.5">
            <span className="text-[14px] font-semibold text-[#F7F2EA]">Количество</span>
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => {
                  haptic.tapLight();
                  setQuantity((q) => Math.max(1, q - 1));
                }}
                disabled={quantity <= 1}
                aria-label="Уменьшить количество"
                className="inline-flex h-10 w-10 cursor-pointer items-center justify-center rounded-xl bg-[#1C1A18] text-[#F7F2EA] transition-colors hover:bg-[#2A2622] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E5A93C] disabled:cursor-not-allowed disabled:opacity-40"
              >
                <Minus className="h-4 w-4" aria-hidden="true" />
              </button>
              <span className="min-w-[24px] text-center text-[16px] font-bold text-white tabular-nums">
                {quantity}
              </span>
              <button
                type="button"
                onClick={() => {
                  haptic.tapLight();
                  setQuantity((q) => Math.min(20, q + 1));
                }}
                aria-label="Увеличить количество"
                className="inline-flex h-10 w-10 cursor-pointer items-center justify-center rounded-xl bg-[#1C1A18] text-[#F7F2EA] transition-colors hover:bg-[#2A2622] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E5A93C]"
              >
                <Plus className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          </div>

          {/* Removable ingredients */}
          {item.removableIngredients.length > 0 ? (
            <div>
              <div className="mb-2 flex items-baseline justify-between">
                <h3 className="text-[14px] font-bold text-[#F7F2EA]">Убрать из состава</h3>
                <span className="text-[12px] text-[#9B9184]">
                  {removedIngredients.length > 0
                    ? `Исключено: ${removedIngredients.length}`
                    : 'В один тап'}
                </span>
              </div>
              <div className="flex flex-wrap gap-2">
                {item.removableIngredients.map((label) => {
                  const active = removedIngredients.includes(label);
                  return (
                    <button
                      key={label}
                      type="button"
                      aria-pressed={active}
                      onClick={() => toggleExclusion(label)}
                      className={
                        active
                          ? 'min-h-[38px] cursor-pointer rounded-full bg-[#E5A93C]/20 px-3 py-1.5 text-[12.5px] font-bold text-[#E5A93C] ring-1 ring-[#E5A93C]/70 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E5A93C]'
                          : 'min-h-[38px] cursor-pointer rounded-full bg-[#141210] px-3 py-1.5 text-[12.5px] font-medium text-[#CFC6B9] transition-colors hover:bg-[#24211E] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E5A93C]'
                      }
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
            </div>
          ) : null}

          {/* Addons checkboxes */}
          <div className="pb-2">
            <div className="mb-2.5 flex items-baseline justify-between">
              <h3 className="text-[14px] font-bold text-[#F7F2EA]">Добавить в шаурму</h3>
              <span className="text-[12px] text-[#9B9184]">
                {selectedAddons.length > 0 ? `Выбрано: ${selectedAddons.length}` : 'По желанию'}
              </span>
            </div>

            <div className="space-y-2">
              {allDishAddons.map((addon) => {
                const stopped = Boolean(addon.inStopList);
                const checked = !stopped && selectedAddonIds.includes(addon.id);
                return (
                  <label
                    key={addon.id}
                    className={
                      stopped
                        ? 'flex min-h-[48px] cursor-not-allowed items-center justify-between gap-3 rounded-xl bg-[#141210]/60 px-3.5 py-2.5 opacity-55'
                        : checked
                          ? 'flex min-h-[48px] cursor-pointer items-center justify-between gap-3 rounded-xl bg-[#C8232C]/14 px-3.5 py-2.5 ring-1 ring-[#C8232C]/80 transition-colors'
                          : 'flex min-h-[48px] cursor-pointer items-center justify-between gap-3 rounded-xl bg-[#141210] px-3.5 py-2.5 transition-colors hover:bg-[#23201D]'
                    }
                  >
                    <div className="flex items-center gap-3">
                      <input
                        type="checkbox"
                        disabled={stopped}
                        checked={checked}
                        onChange={() => !stopped && toggleAddon(addon.id)}
                        className="peer sr-only"
                      />
                      <span
                        aria-hidden="true"
                        className={
                          checked
                            ? 'flex h-5 w-5 shrink-0 items-center justify-center rounded-md bg-[#C8232C] text-white'
                            : 'flex h-5 w-5 shrink-0 items-center justify-center rounded-md bg-[#262320] text-transparent peer-focus-visible:ring-2 peer-focus-visible:ring-[#E5A93C]'
                        }
                      >
                        <Check className="h-3.5 w-3.5 stroke-[3]" />
                      </span>
                      <span className="text-[14px] font-medium text-[#F7F2EA]">
                        {addon.name}
                      </span>
                    </div>

                    {stopped ? (
                      <span className="rounded-md bg-[#C8232C]/20 px-2 py-0.5 text-[11px] font-bold text-[#FF7A80]">
                        Закончилось
                      </span>
                    ) : (
                      <span
                        className={
                          checked
                            ? 'text-[14px] font-bold text-[#E5A93C] tabular-nums'
                            : 'text-[14px] font-semibold text-[#B9B0A4] tabular-nums'
                        }
                      >
                        +{formatPriceRub(addon.priceRub)}
                      </span>
                    )}
                  </label>
                );
              })}
            </div>
          </div>

          {/* Sticky bottom CTA inside scroll surface */}
          <div className="sticky bottom-0 z-20 -mx-4 border-t border-white/[0.06] bg-[#1C1A18]/95 px-4 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))] backdrop-blur-md">
            <button
              type="button"
              onClick={handleConfirm}
              className="flex min-h-[50px] w-full cursor-pointer items-center justify-center rounded-xl bg-[#C8232C] px-5 py-3 text-[15px] font-bold text-white shadow-lg shadow-[#C8232C]/25 transition-colors hover:bg-[#DA2B35] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E5A93C] active:scale-[0.98] tabular-nums"
            >
              Добавить в корзину · {formatPriceRub(totalPrice)}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
