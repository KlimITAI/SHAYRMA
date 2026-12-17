import { ChevronRight, ShoppingBag } from 'lucide-react';
import { haptic } from '../utils/haptics';
import { formatPriceRub, pluralizePositions } from '../utils/menuLogic';

interface StickyCartBarProps {
  totalItemsCount: number;
  totalPriceRub: number;
  onOpenCart: () => void;
}

export function StickyCartBar({
  totalItemsCount,
  totalPriceRub,
  onOpenCart,
}: StickyCartBarProps) {
  if (totalItemsCount === 0) {
    return null;
  }

  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-0 z-40 flex justify-center px-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
      <div className="pointer-events-auto w-full max-w-[388px]">
        <button
          type="button"
          onClick={() => {
            haptic.tapLight();
            onOpenCart();
          }}
          className="flex min-h-[54px] w-full cursor-pointer items-center justify-between gap-3 rounded-2xl bg-[#C8232C] px-4 py-3 text-white shadow-xl shadow-black/60 ring-1 ring-white/15 transition-all duration-150 hover:bg-[#DA2B35] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E5A93C] active:scale-[0.98]"
        >
          <div className="flex items-center gap-2.5">
            <span className="inline-flex h-8 w-8 items-center justify-center rounded-xl bg-black/20">
              <ShoppingBag className="h-4 w-4" aria-hidden="true" />
            </span>
            <div className="text-left">
              <div className="text-[14px] font-bold leading-tight">Оформить заказ</div>
              <div className="text-[11px] font-medium text-white/85 tabular-nums">
                {pluralizePositions(totalItemsCount)}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            <span className="text-[16px] font-extrabold tabular-nums">
              {formatPriceRub(totalPriceRub)}
            </span>
            <ChevronRight className="h-4 w-4 opacity-90" aria-hidden="true" />
          </div>
        </button>
      </div>
    </div>
  );
}
