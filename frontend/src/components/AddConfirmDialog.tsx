import { useRef } from 'react';
import { useModalBehavior } from '../hooks/useModalBehavior';
import { Check, ShoppingBag, X } from 'lucide-react';
import { HERO_IMAGE, SHAWARMA_IMAGES } from '../data/menu';
import type { AddonItem, ShawarmaItem } from '../types/menu';
import { haptic } from '../utils/haptics';
import { calculateItemTotal, formatPriceRub } from '../utils/menuLogic';

export interface PendingCartAddition {
  item: ShawarmaItem;
  quantity: number;
  addons: AddonItem[];
  removedIngredients: string[];
}

interface AddConfirmDialogProps {
  pending: PendingCartAddition | null;
  onCancel: () => void;
  onConfirm: (pending: PendingCartAddition) => void;
}

export function AddConfirmDialog({ pending, onCancel, onConfirm }: AddConfirmDialogProps) {
  const confirmBtnRef = useRef<HTMLButtonElement>(null);

  useModalBehavior({
    isOpen: pending !== null,
    onClose: onCancel,
    initialFocusRef: confirmBtnRef,
    lockScroll: false,
  });

  if (!pending) return null;

  const totalPrice = calculateItemTotal(pending.item.priceRub, pending.addons, pending.quantity);

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/84 p-4 animate-fade-in"
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="add-confirm-title"
      aria-describedby="add-confirm-desc"
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          onCancel();
        }
      }}
    >
      <div className="w-full max-w-[372px] rounded-3xl border border-white/[0.08] bg-[#1C1A18] p-5 shadow-2xl animate-pop-in">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#C8232C]/20 text-[#FF7A80]">
              <ShoppingBag className="h-5 w-5" aria-hidden="true" />
            </div>
            <div>
              <h2
                id="add-confirm-title"
                className="font-display text-[17px] font-extrabold text-[#F7F2EA]"
              >
                Добавить в корзину?
              </h2>
              <p className="text-[12px] text-[#9B9184]">Проверьте позицию перед добавлением</p>
            </div>
          </div>

          <button
            type="button"
            onClick={onCancel}
            aria-label="Отменить добавление"
            className="inline-flex h-10 w-10 shrink-0 cursor-pointer items-center justify-center rounded-xl bg-[#262320] text-[#D8CFC3] transition-colors hover:bg-[#322E2A] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E5A93C]"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div id="add-confirm-desc" className="mt-4 rounded-2xl bg-[#141210] p-3.5">
          <div className="flex items-start gap-3">
            <img
              src={pending.item.imageUrl || SHAWARMA_IMAGES[pending.item.imageKey] || HERO_IMAGE}
              alt={pending.item.name}
              width={56}
              height={56}
              className="h-14 w-14 shrink-0 rounded-xl bg-[#1C1A18] object-cover"
            />
            <div className="min-w-0 flex-1">
              <div className="font-display text-[15px] font-extrabold text-[#F7F2EA]">
                {pending.item.name}
              </div>
              <div className="mt-0.5 text-[12px] font-semibold text-[#E5A93C] tabular-nums">
                {pending.item.weightGrams} г · {pending.quantity} шт.
              </div>
              {pending.addons.length > 0 ? (
                <p className="mt-1 text-[12px] leading-snug text-[#E5DDD2]">
                  Добавки: {pending.addons.map((a) => `${a.name} (+${a.priceRub} ₽)`).join(', ')}
                </p>
              ) : (
                <p className="mt-1 text-[12px] text-[#9B9184]">Без дополнительных добавок</p>
              )}
              {pending.removedIngredients.length > 0 ? (
                <p className="mt-0.5 text-[12px] text-[#E5A93C]">
                  Убрать: {pending.removedIngredients.join(', ')}
                </p>
              ) : null}
            </div>
          </div>

          <div className="mt-3 flex items-center justify-between border-t border-white/[0.06] pt-2.5 text-[14px]">
            <span className="text-[#B9B0A4]">Сумма позиции</span>
            <span className="font-display text-[16px] font-extrabold text-white tabular-nums">
              {formatPriceRub(totalPrice)}
            </span>
          </div>
        </div>

        <div className="mt-4 grid grid-cols-2 gap-2.5">
          <button
            type="button"
            onClick={() => {
              haptic.tapLight();
              onCancel();
            }}
            className="flex min-h-[46px] cursor-pointer items-center justify-center rounded-xl bg-[#262320] px-4 py-2.5 text-[14px] font-semibold text-[#E5DDD2] transition-colors hover:bg-[#322E2A] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E5A93C]"
          >
            Отмена
          </button>

          <button
            ref={confirmBtnRef}
            type="button"
            onClick={() => {
              haptic.tapMedium();
              onConfirm(pending);
            }}
            className="flex min-h-[46px] cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-[#C8232C] px-4 py-2.5 text-[14px] font-bold text-white shadow-lg shadow-[#C8232C]/25 transition-colors hover:bg-[#DA2B35] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E5A93C] active:scale-[0.98]"
          >
            <Check className="h-4 w-4" aria-hidden="true" />
            <span>Да, добавить</span>
          </button>
        </div>
      </div>
    </div>
  );
}
