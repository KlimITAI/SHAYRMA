import { useRef, useState } from 'react';
import { Minus, Plus, X } from 'lucide-react';
import { useModalBehavior } from '../hooks/useModalBehavior';
import type {
  AddonItem,
  FulfillmentMethod,
  PaymentMethod,
  ReadyTimeMinutes,
  ShawarmaItem,
} from '../types/menu';
import { haptic } from '../utils/haptics';
import { calculateItemTotal, formatPriceRub, getAddonsForShawarma } from '../utils/menuLogic';

interface WindowOrderModalProps {
  isOpen: boolean;
  menuItems: readonly ShawarmaItem[];
  addons: readonly AddonItem[];
  defaultWaitMinutes: ReadyTimeMinutes;
  onCreate: (payload: {
    customerName: string;
    fulfillment: FulfillmentMethod;
    paymentMethod: PaymentMethod;
    requestedWaitMinutes: ReadyTimeMinutes;
    comment: string;
    items: Array<{
      kind: 'shawarma';
      itemId: string;
      quantity: number;
      addonIds: string[];
      removedIngredients: string[];
    }>;
  }) => Promise<void>;
  onClose: () => void;
}

export function WindowOrderModal({
  isOpen,
  menuItems,
  addons,
  defaultWaitMinutes,
  onCreate,
  onClose,
}: WindowOrderModalProps) {
  const activeMenu = menuItems.filter((m) => !m.inStopList);
  const [selectedDishId, setSelectedDishId] = useState<string>(activeMenu[0]?.id || 'lyubo-kazachya');
  const [quantity, setQuantity] = useState(1);
  const [selectedAddonIds, setSelectedAddonIds] = useState<string[]>([]);
  const [removedIngredients, setRemovedIngredients] = useState<string[]>([]);
  const [fulfillment, setFulfillment] = useState<FulfillmentMethod>('pickup');
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('cash');
  const [comment, setComment] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const closeBtnRef = useRef<HTMLButtonElement>(null);

  useModalBehavior({ isOpen, onClose, initialFocusRef: closeBtnRef });

  if (!isOpen) return null;

  const dish = activeMenu.find((m) => m.id === selectedDishId) || activeMenu[0] || null;
  const dishAddons = dish
    ? getAddonsForShawarma(
        dish.id,
        addons.filter((a) => !a.inStopList),
      )
    : [];
  const pickedAddons = dishAddons.filter((a) => selectedAddonIds.includes(a.id));
  const totalRub = dish ? calculateItemTotal(dish.priceRub, pickedAddons, quantity) : 0;

  const toggleAddon = (id: string) => {
    haptic.select();
    setSelectedAddonIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  };

  const toggleRemoved = (label: string) => {
    haptic.select();
    setRemovedIngredients((prev) =>
      prev.includes(label) ? prev.filter((item) => item !== label) : [...prev, label],
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!dish) {
      haptic.error();
      setError('Все блюда сейчас в стоп-листе');
      return;
    }
    haptic.tapMedium();
    setError(null);
    setSubmitting(true);
    try {
      await onCreate({
        customerName: 'Окно',
        fulfillment,
        paymentMethod,
        requestedWaitMinutes: defaultWaitMinutes,
        comment: comment.trim(),
        items: [
          {
            kind: 'shawarma',
            itemId: dish.id,
            quantity,
            addonIds: pickedAddons.map((a) => a.id),
            removedIngredients,
          },
        ],
      });
      haptic.success();
      setQuantity(1);
      setSelectedAddonIds([]);
      setRemovedIngredients([]);
      setComment('');
      onClose();
    } catch (err) {
      haptic.error();
      setError(err instanceof Error ? err.message : 'Ошибка создания заказа');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/85 sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="window-order-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="flex max-h-[90dvh] w-full max-w-[460px] flex-col overflow-hidden rounded-t-3xl bg-[#1C1A18] shadow-2xl sm:rounded-3xl sm:border sm:border-white/[0.06]">
        <div className="flex items-center justify-between border-b border-white/[0.06] px-4 py-3.5">
          <div>
            <h2 id="window-order-title" className="font-display text-[17px] font-extrabold text-[#F7F2EA]">
              Новый заказ (с окна)
            </h2>
            <p className="text-[12px] text-[#9B9184]">Оффлайн-продажа с учётом техкарт и выручки</p>
          </div>
          <button
            ref={closeBtnRef}
            type="button"
            onClick={onClose}
            aria-label="Закрыть заказ с окна"
            className="inline-flex h-10 w-10 cursor-pointer items-center justify-center rounded-xl bg-[#262320] text-[#E5DDD2]"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="no-scrollbar flex-1 space-y-4 overflow-y-auto p-4">
          {!dish ? (
            <p className="rounded-xl bg-[#C8232C]/15 px-3.5 py-3 text-[13px] font-semibold text-[#FFB2B6]">
              Все основные блюда сейчас в стоп-листе. Снимите хотя бы одно блюдо, чтобы оформить заказ с окна.
            </p>
          ) : (
            <>
              <div>
                <label htmlFor="window-dish" className="mb-1.5 block text-[13px] font-bold text-[#F7F2EA]">
                  Позиция меню
                </label>
                <select
                  id="window-dish"
                  value={dish.id}
                  onChange={(e) => {
                    setSelectedDishId(e.target.value);
                    setRemovedIngredients([]);
                  }}
                  className="min-h-[46px] w-full rounded-xl bg-[#141210] px-3 text-[14px] font-semibold text-white focus:outline-none focus:ring-2 focus:ring-[#E5A93C]"
                >
                  {activeMenu.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name} · {formatPriceRub(item.priceRub)}
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex items-center justify-between rounded-xl bg-[#141210] px-3.5 py-2.5">
                <span className="text-[14px] font-semibold text-[#F7F2EA]">Количество</span>
                <div className="flex items-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => setQuantity((q) => Math.max(1, q - 1))}
                    className="inline-flex h-10 w-10 cursor-pointer items-center justify-center rounded-lg bg-[#262320] text-white"
                  >
                    <Minus className="h-4 w-4" aria-hidden="true" />
                  </button>
                  <span className="min-w-[20px] text-center text-[15px] font-bold text-white tabular-nums">
                    {quantity}
                  </span>
                  <button
                    type="button"
                    onClick={() => setQuantity((q) => Math.min(20, q + 1))}
                    className="inline-flex h-10 w-10 cursor-pointer items-center justify-center rounded-lg bg-[#262320] text-white"
                  >
                    <Plus className="h-4 w-4" aria-hidden="true" />
                  </button>
                </div>
              </div>

              {dish.removableIngredients.length > 0 ? (
                <div>
                  <div className="mb-1.5 text-[13px] font-bold text-[#F7F2EA]">Убрать</div>
                  <div className="flex flex-wrap gap-1.5">
                    {dish.removableIngredients.map((label) => {
                      const active = removedIngredients.includes(label);
                      return (
                        <button
                          key={label}
                          type="button"
                          onClick={() => toggleRemoved(label)}
                          className={
                            active
                              ? 'cursor-pointer rounded-full bg-[#C8232C]/25 px-3 py-1.5 text-[12px] font-bold text-[#FF7A80] ring-1 ring-[#C8232C]'
                              : 'cursor-pointer rounded-full bg-[#141210] px-3 py-1.5 text-[12px] text-[#B9B0A4]'
                          }
                        >
                          {label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ) : null}

              <div>
                <div className="mb-1.5 text-[13px] font-bold text-[#F7F2EA]">Добавки</div>
                <div className="grid grid-cols-2 gap-1.5">
                  {dishAddons.map((addon) => {
                    const active = selectedAddonIds.includes(addon.id);
                    return (
                      <button
                        key={addon.id}
                        type="button"
                        onClick={() => toggleAddon(addon.id)}
                        className={
                          active
                            ? 'cursor-pointer rounded-xl bg-[#E5A93C]/20 px-2.5 py-2 text-left text-[12px] font-bold text-[#E5A93C] ring-1 ring-[#E5A93C]'
                            : 'cursor-pointer rounded-xl bg-[#141210] px-2.5 py-2 text-left text-[12px] text-[#B9B0A4]'
                        }
                      >
                        <div className="truncate">{addon.name}</div>
                        <div className="text-[11px] opacity-80">+{addon.priceRub} ₽</div>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setFulfillment('pickup')}
                  className={
                    fulfillment === 'pickup'
                      ? 'min-h-[42px] cursor-pointer rounded-xl bg-[#C8232C]/20 text-[13px] font-bold text-white ring-1 ring-[#C8232C]'
                      : 'min-h-[42px] cursor-pointer rounded-xl bg-[#141210] text-[13px] text-[#B9B0A4]'
                  }
                >
                  С собой (Окно)
                </button>
                <button
                  type="button"
                  onClick={() => setFulfillment('dine_in')}
                  className={
                    fulfillment === 'dine_in'
                      ? 'min-h-[42px] cursor-pointer rounded-xl bg-[#C8232C]/20 text-[13px] font-bold text-white ring-1 ring-[#C8232C]'
                      : 'min-h-[42px] cursor-pointer rounded-xl bg-[#141210] text-[13px] text-[#B9B0A4]'
                  }
                >
                  В зале
                </button>
              </div>

              <div className="grid grid-cols-3 gap-1.5">
                {(
                  [
                    ['cash', 'Наличные'],
                    ['transfer', 'Перевод'],
                    ['card', 'Карта'],
                  ] as const
                ).map(([m, label]) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setPaymentMethod(m)}
                    className={
                      paymentMethod === m
                        ? 'min-h-[38px] cursor-pointer rounded-xl bg-[#E5A93C]/20 text-[12px] font-bold text-[#E5A93C] ring-1 ring-[#E5A93C]'
                        : 'min-h-[38px] cursor-pointer rounded-xl bg-[#141210] text-[12px] text-[#B9B0A4]'
                    }
                  >
                    {label}
                  </button>
                ))}
              </div>

              <input
                type="text"
                value={comment}
                onChange={(e) => setComment(e.target.value)}
                placeholder="Комментарий (по желанию)"
                className="min-h-[44px] w-full rounded-xl bg-[#141210] px-3.5 text-[14px] text-white placeholder-[#70675D]"
              />

              {error ? <p className="text-[12.5px] text-[#FF7A80]">{error}</p> : null}

              <button
                type="submit"
                disabled={submitting}
                className="flex min-h-[48px] w-full cursor-pointer items-center justify-center rounded-xl bg-[#C8232C] px-4 text-[14.5px] font-bold text-white hover:bg-[#DA2B35] disabled:opacity-50"
              >
                {submitting ? 'Проводим...' : `Взять в работу · ${formatPriceRub(totalRub)}`}
              </button>
            </>
          )}
        </form>
      </div>
    </div>
  );
}
