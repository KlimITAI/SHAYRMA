import { Armchair, Timer } from 'lucide-react';
import type { ReadyTimeMinutes } from '../types/menu';

interface InfoStripProps {
  waitMinutes: ReadyTimeMinutes;
}

export function InfoStrip({ waitMinutes }: InfoStripProps) {
  return (
    <section className="px-4 pt-2.5" aria-label="Преимущества заказа">
      <div className="grid grid-cols-2 gap-2">
        <div className="flex items-center gap-2.5 rounded-xl bg-[#1C1A18] px-3 py-2.5">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#E5A93C]/12 text-[#E5A93C]">
            <Timer className="h-4 w-4" aria-hidden="true" />
          </div>
          <p className="text-[12px] font-medium leading-tight text-[#EFE8DC]">
            Заберите за {waitMinutes} мин без очереди
          </p>
        </div>

        <div className="flex items-center gap-2.5 rounded-xl bg-[#1C1A18] px-3 py-2.5">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#E5A93C]/12 text-[#E5A93C]">
            <Armchair className="h-4 w-4" aria-hidden="true" />
          </div>
          <p className="text-[12px] font-medium leading-tight text-[#EFE8DC]">
            Тёплый зал с мягкими диванами
          </p>
        </div>
      </div>
    </section>
  );
}
