import { memo } from 'react';
import { Crown, Flame, Plus, SlidersHorizontal } from 'lucide-react';
import { HERO_IMAGE, SHAWARMA_IMAGES } from '../data/menu';
import type { ShawarmaItem } from '../types/menu';
import { haptic } from '../utils/haptics';
import { formatDecimalRu, formatPriceRub } from '../utils/menuLogic';

interface MenuCardProps {
  item: ShawarmaItem;
  cartCount: number;
  priorityImage?: boolean;
  onCustomize: (item: ShawarmaItem) => void;
  onQuickAdd: (item: ShawarmaItem) => void;
}

export const MenuCard = memo(function MenuCard({
  item,
  cartCount,
  priorityImage = false,
  onCustomize,
  onQuickAdd,
}: MenuCardProps) {
  const imageSrc = item.imageUrl || SHAWARMA_IMAGES[item.imageKey] || HERO_IMAGE;
  const stopped = Boolean(item.inStopList);

  return (
    <article
      className={
        stopped
          ? 'card-auto-visibility overflow-hidden rounded-2xl border border-white/[0.05] bg-[#1C1A18]/65 opacity-70'
          : item.isHit
            ? 'card-auto-visibility overflow-hidden rounded-2xl border border-[#E5A93C]/45 bg-[#1C1A18] transition-colors duration-150 hover:bg-[#211E1C]'
            : 'card-auto-visibility overflow-hidden rounded-2xl bg-[#1C1A18] transition-colors duration-150 hover:bg-[#211E1C]'
      }
    >
      <button
        type="button"
        disabled={stopped}
        onClick={() => {
          haptic.tapLight();
          onCustomize(item);
        }}
        aria-label={
          stopped
            ? `${item.name} — закончилось`
            : `Настроить и добавить ${item.name}, ${formatPriceRub(item.priceRub)}`
        }
        className="block w-full cursor-pointer p-3.5 pb-2.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#E5A93C] disabled:cursor-not-allowed"
      >
        <div className="flex items-start gap-3.5">
          <div className="relative h-24 w-24 shrink-0 overflow-hidden rounded-xl bg-[#141210]">
            <img
              src={imageSrc}
              alt={item.name}
              width={96}
              height={96}
              loading={priorityImage ? 'eager' : 'lazy'}
              className="h-full w-full object-cover"
            />
            {item.isHit ? (
              <span className="absolute left-1.5 top-1.5 inline-flex items-center gap-1 rounded-md bg-[#E5A93C] px-1.5 py-0.5 text-[10px] font-black tracking-wide text-[#121110] shadow-sm">
                <Crown className="h-3 w-3" aria-hidden="true" />
                ХИТ
              </span>
            ) : null}
          </div>

          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <h3 className="font-display text-[16px] font-extrabold leading-snug text-[#F7F2EA]">
                {item.name}
              </h3>
              {stopped ? (
                <span className="rounded-md bg-[#C8232C]/25 px-2 py-0.5 text-[11px] font-extrabold text-[#FF7A80]">
                  Закончилось
                </span>
              ) : item.isSpicy ? (
                <span className="inline-flex items-center gap-1 rounded-md bg-[#C8232C]/20 px-1.5 py-0.5 text-[11px] font-semibold text-[#FF7A80]">
                  <Flame className="h-3 w-3" aria-hidden="true" />
                  Острая
                </span>
              ) : null}
            </div>

            <div className="mt-1 flex items-center gap-2 text-[12px] font-semibold text-[#E5A93C] tabular-nums">
              <span>{item.weightGrams} г</span>
              <span className="text-white/25" aria-hidden="true">
                ·
              </span>
              <span className="text-[#F7F2EA]">{formatPriceRub(item.priceRub)}</span>
              {cartCount > 0 ? (
                <span className="ml-auto rounded-full bg-white/[0.08] px-2 py-0.5 text-[11px] font-semibold text-[#E5A93C] tabular-nums">
                  В корзине: {cartCount}
                </span>
              ) : null}
            </div>

            <p className="mt-1.5 text-[13px] leading-relaxed text-[#B9B0A4]">
              {item.description}
            </p>
          </div>
        </div>

        <p className="mt-2.5 text-[11.5px] leading-relaxed text-[#9B9184] tabular-nums">
          На 100 г: {item.nutrition.kcal} ккал · белки {formatDecimalRu(item.nutrition.protein)} г,
          жиры {formatDecimalRu(item.nutrition.fat)} г, углеводы{' '}
          {formatDecimalRu(item.nutrition.carbs)} г
        </p>
      </button>

      <div className="flex items-center justify-between gap-2 border-t border-white/[0.05] px-3.5 py-2.5">
        {stopped ? (
          <div className="flex min-h-[44px] w-full items-center justify-center rounded-xl bg-[#141210] px-4 text-[13px] font-bold text-[#9B9184]">
            Закончилось · временно недоступно
          </div>
        ) : (
          <>
            <button
              type="button"
              onClick={() => {
                haptic.tapLight();
                onCustomize(item);
              }}
              className="inline-flex min-h-[44px] cursor-pointer items-center gap-1.5 rounded-xl bg-[#262320] px-3 py-2 text-[13px] font-semibold text-[#E5DDD2] transition-colors duration-150 hover:bg-[#302C28] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E5A93C] active:scale-[0.98]"
            >
              <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Настроить</span>
            </button>

            <button
              type="button"
              onClick={() => {
                haptic.tapMedium();
                onQuickAdd(item);
              }}
              className="inline-flex min-h-[44px] flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-[#C8232C] px-4 py-2 text-[13px] font-bold text-white transition-colors duration-150 hover:bg-[#DA2B35] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E5A93C] active:scale-[0.98]"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              <span>В корзину · {formatPriceRub(item.priceRub)}</span>
            </button>
          </>
        )}
      </div>
    </article>
  );
});
