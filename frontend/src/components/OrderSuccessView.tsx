import { useEffect, useRef } from 'react';
import { Armchair, CheckCircle2, Clock, MapPin, Phone, ShoppingBag } from 'lucide-react';
import { SPOT_ADDRESS } from '../data/menu';
import type { SubmittedOrder } from '../types/menu';
import { formatPriceRub } from '../utils/menuLogic';

interface OrderSuccessViewProps {
  order: SubmittedOrder | null;
  onReset: () => void;
}

export function OrderSuccessView({ order, onReset }: OrderSuccessViewProps) {
  const buttonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!order) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    buttonRef.current?.focus();

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onReset();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [order, onReset]);

  if (!order) return null;

  const FulfillmentIcon = order.fulfillment === 'pickup' ? ShoppingBag : Armchair;
  const fulfillmentLabel =
    order.fulfillment === 'pickup' ? 'Самовывоз ко времени' : 'Поесть в зале';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm animate-fade-in"
      role="dialog"
      aria-modal="true"
      aria-labelledby="order-success-title"
    >
      <div className="w-full max-w-[388px] rounded-3xl border border-white/[0.08] bg-[#1C1A18] p-6 text-center shadow-2xl animate-pop-in">
        <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-2xl bg-emerald-500/15 text-emerald-400">
          <CheckCircle2 className="h-9 w-9" aria-hidden="true" />
        </div>

        <div className="mt-4 inline-flex items-center rounded-full bg-[#E5A93C]/15 px-3 py-1 text-[13px] font-extrabold text-[#E5A93C] tabular-nums">
          Заказ #{order.orderNumber}
        </div>

        <h2
          id="order-success-title"
          className="font-display mt-3 text-[21px] font-black leading-tight text-[#F7F2EA]"
        >
          Заказ передан повару!
        </h2>

        <p className="mt-2 text-[14px] leading-relaxed text-[#E5DDD2]">
          Будет готов через {order.readyMinutes} минут. Оплата при получении.
        </p>

        <div className="mt-5 rounded-2xl bg-[#141210] p-4 text-left">
          <div className="flex items-center justify-between gap-2 text-[13px]">
            <span className="inline-flex items-center gap-1.5 font-semibold text-[#F7F2EA]">
              <FulfillmentIcon className="h-4 w-4 text-[#E5A93C]" aria-hidden="true" />
              {fulfillmentLabel}
            </span>
            <span className="inline-flex items-center gap-1 text-[#B9B0A4] tabular-nums">
              <Clock className="h-3.5 w-3.5 text-[#E5A93C]" aria-hidden="true" />
              {order.readyMinutes} мин
            </span>
          </div>

          <ul className="mt-3 space-y-1.5 border-t border-white/[0.06] pt-3 text-[13px] text-[#B9B0A4]">
            {order.linesSummary.map((lineText, idx) => (
              <li key={idx} className="leading-snug">
                • {lineText}
              </li>
            ))}
          </ul>

          <div className="mt-3 flex items-center justify-between border-t border-white/[0.06] pt-3 text-[14px]">
            <span className="text-[#9B9184]">К оплате</span>
            <span className="font-display text-[17px] font-extrabold text-[#F7F2EA] tabular-nums">
              {formatPriceRub(order.totalPriceRub)}
            </span>
          </div>

          <div className="mt-2.5 space-y-1.5 border-t border-white/[0.06] pt-2.5 text-[12px] text-[#B9B0A4]">
            <div className="flex items-center gap-1.5">
              <MapPin className="h-3.5 w-3.5 shrink-0 text-[#E5A93C]" aria-hidden="true" />
              <span>
                {order.fulfillment === 'pickup'
                  ? `Самовывоз: ${SPOT_ADDRESS.pickupHint}`
                  : `Ждём в зале: ${SPOT_ADDRESS.pickupHint}`}
              </span>
            </div>
            <div className="flex items-center gap-1.5 tabular-nums">
              <Phone className="h-3.5 w-3.5 shrink-0 text-[#E5A93C]" aria-hidden="true" />
              <span>Телефон: {order.phone}</span>
            </div>
          </div>
        </div>

        <button
          ref={buttonRef}
          type="button"
          onClick={onReset}
          className="mt-5 flex min-h-[48px] w-full cursor-pointer items-center justify-center rounded-xl bg-[#C8232C] px-5 py-3 text-[15px] font-bold text-white transition-colors hover:bg-[#DA2B35] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E5A93C] active:scale-[0.98]"
        >
          Вернуться в меню
        </button>
      </div>
    </div>
  );
}
