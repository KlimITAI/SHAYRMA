import { useRef } from 'react';
import { Check, CheckCircle2, Clock, Flame, RotateCcw, X, XCircle } from 'lucide-react';
import { useModalBehavior } from '../hooks/useModalBehavior';
import type { BackendOrder, OrderStatus } from '../types/menu';
import { haptic } from '../utils/haptics';
import { formatPriceRub } from '../utils/menuLogic';

interface MyOrdersModalProps {
  isOpen: boolean;
  orders: BackendOrder[];
  onRepeatOrder?: (order: BackendOrder) => void;
  onClose: () => void;
}

const STATUS_BADGE: Record<OrderStatus, { label: string; className: string }> = {
  pending: {
    label: 'Ожидает принятия',
    className: 'bg-[#E5A93C]/20 text-[#E5A93C]',
  },
  preparing: {
    label: 'Готовится',
    className: 'bg-sky-500/20 text-sky-300',
  },
  ready: {
    label: 'Готов, забирайте!',
    className: 'bg-emerald-500/20 text-emerald-300',
  },
  issued: {
    label: 'Выдан',
    className: 'bg-white/[0.08] text-[#B9B0A4]',
  },
  cancelled: {
    label: 'Отменён',
    className: 'bg-[#C8232C]/20 text-[#FF7A80]',
  },
};

export function MyOrdersModal({ isOpen, orders, onRepeatOrder, onClose }: MyOrdersModalProps) {
  const closeBtnRef = useRef<HTMLButtonElement>(null);

  useModalBehavior({
    isOpen,
    onClose,
    initialFocusRef: closeBtnRef,
  });

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/82 animate-fade-in sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="my-orders-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="flex max-h-[88dvh] w-full max-w-[420px] flex-col overflow-hidden rounded-t-3xl bg-[#1C1A18] shadow-2xl animate-sheet-up sm:rounded-3xl sm:border sm:border-white/[0.06]">
        <div className="flex items-center justify-between border-b border-white/[0.06] px-4 py-3.5">
          <div>
            <h2 id="my-orders-title" className="font-display text-[17px] font-extrabold text-[#F7F2EA]">
              Мои заказы
            </h2>
            <p className="text-[12px] text-[#9B9184]">Статус обновляется в реальном времени</p>
          </div>
          <button
            ref={closeBtnRef}
            type="button"
            onClick={onClose}
            aria-label="Закрыть мои заказы"
            className="inline-flex h-10 w-10 cursor-pointer items-center justify-center rounded-xl bg-[#262320] text-[#E5DDD2] hover:bg-[#322E2A]"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        <div className="no-scrollbar flex-1 space-y-3 overflow-y-auto p-4">
          {orders.length === 0 ? (
            <p className="py-8 text-center text-[13px] text-[#9B9184]">У вас пока нет заказов</p>
          ) : (
            orders.map((order) => {
              const badge = STATUS_BADGE[order.status] || STATUS_BADGE.issued;
              const totalWait = order.requestedWaitMinutes + (order.extraDelayMinutes || 0);
              return (
                <div key={order.id} className="rounded-2xl bg-[#141210] p-3.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-display text-[15px] font-extrabold text-[#F7F2EA] tabular-nums">
                      Заказ #{order.orderNumber}
                    </span>
                    <span className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11.5px] font-bold ${badge.className}`}>
                      {order.status === 'ready' ? (
                        <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                      ) : order.status === 'issued' ? (
                        <Check className="h-3.5 w-3.5" aria-hidden="true" />
                      ) : order.status === 'cancelled' ? (
                        <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
                      ) : order.status === 'preparing' ? (
                        <Flame className="h-3.5 w-3.5" aria-hidden="true" />
                      ) : (
                        <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                      )}
                      {badge.label}
                    </span>
                  </div>

                  <div className="mt-1.5 flex items-center justify-between text-[12px] text-[#9B9184] tabular-nums">
                    <span>
                      {order.fulfillment === 'pickup' ? 'Самовывоз' : 'В зале'} · ~{totalWait} мин
                    </span>
                    <span className="font-bold text-[#F7F2EA]">{formatPriceRub(order.totalPriceRub)}</span>
                  </div>

                  {order.status === 'cancelled' && order.cancelReason ? (
                    <div className="mt-2 rounded-xl border border-[#C8232C]/35 bg-[#C8232C]/15 px-3 py-1.5 text-[12px] font-medium text-[#FFB2B6]">
                      Причина отмены: {order.cancelReason}
                    </div>
                  ) : null}

                  <ul className="mt-2 space-y-1 border-t border-white/[0.05] pt-2 text-[12.5px] text-[#CFC6B9]">
                    {order.items.map((line, idx) => (
                      <li key={idx}>
                        • {line.name} ×{line.quantity}
                        {line.addons.length > 0 ? ` (+ ${line.addons.map((a) => a.name).join(', ')})` : ''}
                        {line.removedIngredients.length > 0 ? ` [${line.removedIngredients.join(', ')}]` : ''}
                      </li>
                    ))}
                  </ul>

                  {onRepeatOrder && order.items.length > 0 ? (
                    <div className="mt-3 flex justify-end border-t border-white/[0.05] pt-2.5">
                      <button
                        type="button"
                        onClick={() => {
                          haptic.tapMedium();
                          onRepeatOrder(order);
                        }}
                        className="inline-flex min-h-[36px] cursor-pointer items-center gap-1.5 rounded-xl bg-[#262320] px-3 text-[12.5px] font-bold text-[#E5A93C] hover:bg-[#322E2A]"
                      >
                        <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Повторить заказ</span>
                      </button>
                    </div>
                  ) : null}
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
