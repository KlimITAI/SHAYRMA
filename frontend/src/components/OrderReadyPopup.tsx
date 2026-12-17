import { useRef } from 'react';
import { BellRing, CheckCircle2, MapPin, ShoppingBag } from 'lucide-react';
import { SPOT_ADDRESS } from '../data/menu';
import { useModalBehavior } from '../hooks/useModalBehavior';
import type { BackendOrder } from '../types/menu';
import { haptic } from '../utils/haptics';
import { formatPriceRub } from '../utils/menuLogic';

interface OrderReadyPopupProps {
  order: BackendOrder | null;
  onAcknowledge: (orderId: number) => void;
}

export function OrderReadyPopup({ order, onAcknowledge }: OrderReadyPopupProps) {
  const okBtnRef = useRef<HTMLButtonElement>(null);

  useModalBehavior({
    isOpen: order !== null,
    onClose: () => {
      if (order) onAcknowledge(order.id);
    },
    initialFocusRef: okBtnRef,
  });

  if (!order) return null;

  return (
    <div
      className="fixed inset-0 z-[55] flex items-center justify-center bg-black/85 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="order-ready-title"
    >
      <div className="w-full max-w-[392px] rounded-3xl border border-emerald-500/40 bg-[#1C1A18] p-6 text-center shadow-2xl">
        <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-2xl bg-emerald-500/20 text-emerald-400">
          <CheckCircle2 className="h-9 w-9" aria-hidden="true" />
        </div>

        <div className="mt-4 inline-flex items-center gap-1.5 rounded-full bg-emerald-500/20 px-3 py-1 text-[13px] font-extrabold text-emerald-300 tabular-nums">
          <BellRing className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Заказ #{order.orderNumber}</span>
        </div>

        <h2
          id="order-ready-title"
          className="font-display mt-3 text-[22px] font-black leading-tight text-[#F7F2EA]"
        >
          Ваш заказ готов!
        </h2>

        <p className="mt-2 text-[14px] leading-relaxed text-[#E5DDD2]">
          {order.fulfillment === 'pickup'
            ? 'Забирайте на окне выдачи, пока шаурма горячая с гриля.'
            : 'Заказ готов — забирайте на стойке в зале!'}
        </p>

        <div className="mt-4 rounded-2xl bg-[#141210] p-3.5 text-left">
          <ul className="space-y-1 text-[13px] text-[#CFC6B9]">
            {order.items.map((line, idx) => (
              <li key={idx}>
                • {line.name} ×{line.quantity}
              </li>
            ))}
          </ul>

          <div className="mt-2.5 flex items-center justify-between border-t border-white/[0.06] pt-2.5 text-[13px]">
            <span className="inline-flex items-center gap-1.5 text-[#9B9184]">
              <ShoppingBag className="h-3.5 w-3.5 text-[#E5A93C]" aria-hidden="true" />
              <span>Сумма</span>
            </span>
            <span className="font-display font-extrabold text-[#F7F2EA] tabular-nums">
              {formatPriceRub(order.totalPriceRub)}
            </span>
          </div>

          <div className="mt-2 flex items-start gap-1.5 text-[12px] text-[#B9B0A4]">
            <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#E5A93C]" aria-hidden="true" />
            <span>{SPOT_ADDRESS.pickupHint}</span>
          </div>
        </div>

        <button
          ref={okBtnRef}
          type="button"
          onClick={() => {
            haptic.tapLight();
            onAcknowledge(order.id);
          }}
          className="mt-5 flex min-h-[48px] w-full cursor-pointer items-center justify-center rounded-xl bg-emerald-600 px-5 py-3 text-[15px] font-extrabold text-white shadow-lg shadow-emerald-600/25 transition-colors hover:bg-emerald-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E5A93C]"
        >
          Понятно
        </button>
      </div>
    </div>
  );
}
