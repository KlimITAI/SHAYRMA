import { ArrowDown, Clock, Flame } from 'lucide-react';
import { HERO_IMAGE } from '../data/menu';
import { haptic } from '../utils/haptics';
import { HeroLivingScene } from './hero/HeroLivingScene';

interface HeroSectionProps {
  onOrderClick: () => void;
}

export function HeroSection({ onOrderClick }: HeroSectionProps) {
  return (
    <section className="px-4 pt-2.5" aria-label="Главный баннер">
      <div className="relative overflow-hidden rounded-2xl bg-[#1C1A18]">
        <div className="relative h-[214px] w-full">
          <HeroLivingScene
            imageSrc={HERO_IMAGE}
            imageAlt="Фирменная шаурма с гриля Любо-Шаурма"
          />

          <div className="relative z-10 flex h-full flex-col justify-between p-3.5">
            <div>
              <span className="inline-flex items-center gap-1.5 rounded-full border border-[#E5A93C]/25 bg-[#121110]/85 px-2.5 py-1 text-[11px] font-semibold text-[#E5A93C]">
                <Flame className="h-3.5 w-3.5" aria-hidden="true" />
                7 авторских вкусов
              </span>
            </div>

            <div>
              <h1 className="font-display text-[22px] font-black leading-[1.1] tracking-tight text-white drop-shadow-[0_2px_10px_rgba(0,0,0,0.85)]">
                Фирменная шаурма с гриля
              </h1>
              <p className="mt-1 text-[13px] font-medium text-[#E5DDD2] drop-shadow-[0_1px_6px_rgba(0,0,0,0.85)]">
                Казачий размах, сочный вкус
              </p>

              <button
                type="button"
                onClick={() => {
                  haptic.tapMedium();
                  onOrderClick();
                }}
                className="mt-3 inline-flex min-h-[44px] w-full cursor-pointer items-center justify-center gap-2 rounded-xl bg-[#C8232C] px-4 py-2.5 text-[14px] font-bold text-white shadow-lg shadow-[#C8232C]/25 transition-all duration-150 hover:bg-[#DA2B35] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E5A93C] active:scale-[0.98]"
              >
                <Clock className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>Заказать ко времени</span>
                <ArrowDown className="h-4 w-4 shrink-0 opacity-90" aria-hidden="true" />
              </button>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
