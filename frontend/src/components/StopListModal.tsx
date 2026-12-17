import { useRef, useState } from 'react';
import { Ban, Check, X } from 'lucide-react';
import { useModalBehavior } from '../hooks/useModalBehavior';
import type { AddonItem, DrinkItem, ShawarmaItem } from '../types/menu';
import { haptic } from '../utils/haptics';

interface StopListModalProps {
  isOpen: boolean;
  menuItems: readonly ShawarmaItem[];
  addons: readonly AddonItem[];
  drinks: readonly DrinkItem[];
  onToggle: (kind: 'menu' | 'addon' | 'drink', id: string, nextStopped: boolean) => Promise<void>;
  onClose: () => void;
}

export function StopListModal({
  isOpen,
  menuItems,
  addons,
  drinks,
  onToggle,
  onClose,
}: StopListModalProps) {
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const closeBtnRef = useRef<HTMLButtonElement>(null);

  useModalBehavior({ isOpen, onClose, initialFocusRef: closeBtnRef });

  if (!isOpen) return null;

  const handleToggle = async (kind: 'menu' | 'addon' | 'drink', id: string, currentStopped?: boolean) => {
    haptic.select();
    const key = `${kind}:${id}`;
    setBusyKey(key);
    try {
      await onToggle(kind, id, !currentStopped);
    } finally {
      setBusyKey(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/85 animate-fade-in sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="stoplist-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="flex max-h-[88dvh] w-full max-w-[460px] flex-col overflow-hidden rounded-t-3xl bg-[#1C1A18] shadow-2xl sm:rounded-3xl sm:border sm:border-white/[0.06]">
        <div className="flex items-center justify-between border-b border-white/[0.06] px-4 py-3.5">
          <div>
            <h2 id="stoplist-title" className="font-display text-[17px] font-extrabold text-[#F7F2EA]">
              Быстрый стоп-лист
            </h2>
            <p className="text-[12px] text-[#9B9184]">Скрыть блюдо или добавку с витрины в 1 тап</p>
          </div>
          <button
            ref={closeBtnRef}
            type="button"
            onClick={onClose}
            aria-label="Закрыть стоп-лист"
            className="inline-flex h-10 w-10 cursor-pointer items-center justify-center rounded-xl bg-[#262320] text-[#E5DDD2]"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        <div className="no-scrollbar flex-1 space-y-5 overflow-y-auto p-4">
          <section>
            <h3 className="mb-2 text-[13px] font-bold uppercase tracking-wider text-[#9B9184]">Блюда</h3>
            <div className="space-y-2">
              {menuItems.map((item) => {
                const stopped = Boolean(item.inStopList);
                const busy = busyKey === `menu:${item.id}`;
                return (
                  <button
                    key={item.id}
                    type="button"
                    disabled={busy}
                    onClick={() => void handleToggle('menu', item.id, stopped)}
                    className={
                      stopped
                        ? 'flex w-full cursor-pointer items-center justify-between rounded-xl bg-[#C8232C]/15 px-3.5 py-2.5 text-left ring-1 ring-[#C8232C]/60'
                        : 'flex w-full cursor-pointer items-center justify-between rounded-xl bg-[#141210] px-3.5 py-2.5 text-left hover:bg-[#221F1C]'
                    }
                  >
                    <span className="text-[14px] font-semibold text-[#F7F2EA]">{item.name}</span>
                    <span
                      className={
                        stopped
                          ? 'inline-flex items-center gap-1 rounded-full bg-[#C8232C] px-2.5 py-1 text-[11.5px] font-bold text-white'
                          : 'inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2.5 py-1 text-[11.5px] font-bold text-emerald-300'
                      }
                    >
                      {stopped ? <Ban className="h-3.5 w-3.5" aria-hidden="true" /> : <Check className="h-3.5 w-3.5" aria-hidden="true" />}
                      {stopped ? 'На стопе' : 'В наличии'}
                    </span>
                  </button>
                );
              })}
            </div>
          </section>

          <section>
            <h3 className="mb-2 text-[13px] font-bold uppercase tracking-wider text-[#9B9184]">Добавки</h3>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {addons.map((addon) => {
                const stopped = Boolean(addon.inStopList);
                const busy = busyKey === `addon:${addon.id}`;
                return (
                  <button
                    key={addon.id}
                    type="button"
                    disabled={busy}
                    onClick={() => void handleToggle('addon', addon.id, stopped)}
                    className={
                      stopped
                        ? 'flex cursor-pointer items-center justify-between rounded-xl bg-[#C8232C]/15 px-3 py-2 text-left ring-1 ring-[#C8232C]/60'
                        : 'flex cursor-pointer items-center justify-between rounded-xl bg-[#141210] px-3 py-2 text-left hover:bg-[#221F1C]'
                    }
                  >
                    <span className="truncate text-[13px] font-medium text-[#F7F2EA]">{addon.name}</span>
                    <span className={`ml-2 shrink-0 text-[11px] font-bold ${stopped ? 'text-[#FF7A80]' : 'text-emerald-400'}`}>
                      {stopped ? 'Стоп' : 'Есть'}
                    </span>
                  </button>
                );
              })}
            </div>
          </section>

          <section>
            <h3 className="mb-2 text-[13px] font-bold uppercase tracking-wider text-[#9B9184]">Напитки</h3>
            <div className="space-y-2">
              {drinks.map((drink) => {
                const stopped = Boolean(drink.inStopList);
                const busy = busyKey === `drink:${drink.id}`;
                return (
                  <button
                    key={drink.id}
                    type="button"
                    disabled={busy}
                    onClick={() => void handleToggle('drink', drink.id, stopped)}
                    className={
                      stopped
                        ? 'flex w-full cursor-pointer items-center justify-between rounded-xl bg-[#C8232C]/15 px-3.5 py-2.5 text-left ring-1 ring-[#C8232C]/60'
                        : 'flex w-full cursor-pointer items-center justify-between rounded-xl bg-[#141210] px-3.5 py-2.5 text-left hover:bg-[#221F1C]'
                    }
                  >
                    <span className="text-[13.5px] font-medium text-[#F7F2EA]">{drink.name}</span>
                    <span className={`text-[11.5px] font-bold ${stopped ? 'text-[#FF7A80]' : 'text-emerald-400'}`}>
                      {stopped ? 'Стоп' : 'Есть'}
                    </span>
                  </button>
                );
              })}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
