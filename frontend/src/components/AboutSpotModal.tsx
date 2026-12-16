import { useEffect, useRef, useState } from 'react';
import {
  Armchair,
  Clock,
  Flame,
  MapPin,
  Pause,
  Play,
  UtensilsCrossed,
  X,
} from 'lucide-react';
import logoPopoutImg from '../assets/logo-popout.png';
import { SPOT_ADDRESS, SPOT_SLIDES } from '../data/menu';

const SLIDE_DRIFT_CLASSES = [
  'animate-drift-a',
  'animate-drift-b',
  'animate-drift-c',
] as const;

interface AboutSpotModalProps {
  isOpen: boolean;
  onClose: () => void;
  onGoToMenu: () => void;
}

export function AboutSpotModal({ isOpen, onClose, onGoToMenu }: AboutSpotModalProps) {
  if (!isOpen) return null;
  return <AboutSpotModalBody onClose={onClose} onGoToMenu={onGoToMenu} />;
}

function AboutSpotModalBody({
  onClose,
  onGoToMenu,
}: {
  onClose: () => void;
  onGoToMenu: () => void;
}) {
  const [activeSlide, setActiveSlide] = useState(0);
  const [isPaused, setIsPaused] = useState(() => {
    if (typeof window !== 'undefined' && window.matchMedia) {
      return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    }
    return false;
  });
  const closeBtnRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    closeBtnRef.current?.focus();

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [onClose]);

  useEffect(() => {
    if (isPaused) return;
    const timer = window.setInterval(() => {
      setActiveSlide((prev) => (prev + 1) % SPOT_SLIDES.length);
    }, 6200);
    return () => window.clearInterval(timer);
  }, [isPaused]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 backdrop-blur-sm animate-fade-in sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="about-spot-title"
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          onClose();
        }
      }}
    >
      <div className="relative flex h-dvh w-full max-w-[420px] flex-col overflow-hidden bg-[#121110] shadow-2xl animate-pop-in sm:h-[min(88dvh,780px)] sm:rounded-[32px] sm:border sm:border-white/[0.08]">
        {/* Top unobstructed photo gallery */}
        <div className="relative h-[265px] w-full shrink-0 overflow-hidden bg-[#141210] sm:h-[285px]">
          {SPOT_SLIDES.map((slide, index) => {
            const isActive = index === activeSlide;
            const driftClass = SLIDE_DRIFT_CLASSES[index % SLIDE_DRIFT_CLASSES.length];
            return (
              <div
                key={slide.id}
                className={
                  isActive
                    ? 'absolute inset-0 opacity-100 transition-opacity duration-[1800ms] ease-in-out'
                    : 'absolute inset-0 opacity-0 transition-opacity duration-[1800ms] ease-in-out'
                }
              >
                <img
                  src={slide.image}
                  alt={isActive ? slide.alt : ''}
                  aria-hidden={!isActive}
                  className={
                    isPaused
                      ? 'h-full w-full scale-[1.03] object-cover object-center'
                      : `h-full w-full object-cover object-center ${driftClass}`
                  }
                />
              </div>
            );
          })}

          {/* Subtle top & strong bottom gradient edge */}
          <div
            className="pointer-events-none absolute inset-x-0 top-0 h-20 bg-gradient-to-b from-[#121110]/65 to-transparent"
            aria-hidden="true"
          />
          <div
            className="pointer-events-none absolute inset-x-0 bottom-0 h-24 bg-gradient-to-t from-[#121110] via-[#121110]/75 to-transparent"
            aria-hidden="true"
          />

          {/* Floating top controls */}
          <div className="absolute inset-x-0 top-0 z-10 flex items-center justify-end gap-2 px-4 pt-[max(0.9rem,env(safe-area-inset-top))]">
            <button
              type="button"
              onClick={() => setIsPaused((p) => !p)}
              aria-label={isPaused ? 'Возобновить смену фото' : 'Поставить смену фото на паузу'}
              className="inline-flex h-10 w-10 cursor-pointer items-center justify-center rounded-xl bg-[#121110]/75 text-[#F7F2EA] backdrop-blur-md transition-colors hover:bg-[#121110]/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E5A93C]"
            >
              {isPaused ? (
                <Play className="h-4 w-4" aria-hidden="true" />
              ) : (
                <Pause className="h-4 w-4" aria-hidden="true" />
              )}
            </button>

            <button
              ref={closeBtnRef}
              type="button"
              onClick={onClose}
              aria-label="Закрыть информацию о заведении"
              className="inline-flex h-10 w-10 cursor-pointer items-center justify-center rounded-xl bg-[#121110]/75 text-[#F7F2EA] backdrop-blur-md transition-colors hover:bg-[#121110]/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E5A93C]"
            >
              <X className="h-5 w-5" aria-hidden="true" />
            </button>
          </div>

          {/* Gallery tab switcher pinned cleanly at bottom edge of photo */}
          <div className="absolute inset-x-0 bottom-3 z-10 px-4">
            <div
              className="grid grid-cols-3 gap-1.5"
              role="group"
              aria-label="Выбор фотографии заведения"
            >
              {SPOT_SLIDES.map((slide, index) => {
                const isActive = index === activeSlide;
                return (
                  <button
                    key={slide.id}
                    type="button"
                    aria-pressed={isActive}
                    onClick={() => setActiveSlide(index)}
                    className={
                      isActive
                        ? 'min-h-[34px] cursor-pointer rounded-full bg-[#E5A93C] px-2.5 py-1 text-[11.5px] font-bold text-[#121110] shadow-md transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white'
                        : 'min-h-[34px] cursor-pointer rounded-full bg-[#121110]/75 px-2.5 py-1 text-[11.5px] font-medium text-[#E5DDD2] backdrop-blur-md transition-colors hover:bg-[#1C1A18] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E5A93C]'
                    }
                  >
                    {slide.label}
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* Bottom solid dark content area */}
        <div className="no-scrollbar flex-1 space-y-4 overflow-y-auto bg-[#121110] px-4 pt-3 pb-4">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <div className="h-11 w-11 shrink-0 overflow-visible">
                <img
                  src={logoPopoutImg}
                  alt="Логотип Любо-Шаурма"
                  width={44}
                  height={44}
                  className="h-full w-full object-contain"
                />
              </div>
              <div>
                <div className="font-display text-[15px] font-extrabold text-white">
                  Любо-Шаурма
                </div>
                <div className="flex items-center gap-1.5 text-[11.5px] font-semibold text-[#E5A93C] tabular-nums">
                  <Clock className="h-3 w-3" aria-hidden="true" />
                  <span>Ежедневно 10:00 – 21:00</span>
                </div>
              </div>
            </div>

            <div className="inline-flex items-center gap-1.5 rounded-xl bg-[#1C1A18] px-2.5 py-1.5 text-[11.5px] font-semibold text-[#E5DDD2]">
              <MapPin className="h-3.5 w-3.5 shrink-0 text-[#E5A93C]" aria-hidden="true" />
              <span>{SPOT_ADDRESS.short}</span>
            </div>
          </div>

          <div>
            <h2
              id="about-spot-title"
              className="font-display text-[21px] font-black leading-[1.15] text-white"
            >
              Казачий размах, сочный вкус
            </h2>
            <p className="mt-1.5 text-[13.5px] leading-relaxed text-[#CFC6B9]">
              Готовим честную стритфуд-шаурму с гриля: свежая курица, хрустящие овощи и фирменные
              соусы без компромиссов. Всё собирается под ваш заказ с пылу с жару.
            </p>
          </div>

          <div className="space-y-2.5">
            <div className="flex items-start gap-3 rounded-2xl bg-[#1C1A18] p-3.5">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#C8232C]/20 text-[#FF7A80]">
                <Flame className="h-4 w-4" aria-hidden="true" />
              </div>
              <div>
                <h3 className="text-[13.5px] font-bold text-white">7 авторских вкусов с гриля</h3>
                <p className="mt-0.5 text-[12px] leading-relaxed text-[#B9B0A4]">
                  От классики и сырно-сливочной до острой корейской, ананасовой и мощной двойной
                  «Любо-Казачьей» весом 560 г.
                </p>
              </div>
            </div>

            <div className="flex items-start gap-3 rounded-2xl bg-[#1C1A18] p-3.5">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#E5A93C]/15 text-[#E5A93C]">
                <UtensilsCrossed className="h-4 w-4" aria-hidden="true" />
              </div>
              <div>
                <h3 className="text-[13.5px] font-bold text-white">Собирайте под себя</h3>
                <p className="mt-0.5 text-[12px] leading-relaxed text-[#B9B0A4]">
                  9 добавок на выбор и секция «Убрать из состава» в один тап — убирайте лук,
                  помидоры или соус по желанию.
                </p>
              </div>
            </div>

            <div className="flex items-start gap-3 rounded-2xl bg-[#1C1A18] p-3.5">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#E5A93C]/15 text-[#E5A93C]">
                <Armchair className="h-4 w-4" aria-hidden="true" />
              </div>
              <div>
                <h3 className="text-[13.5px] font-bold text-white">
                  Тёплый зал и заказ без очереди
                </h3>
                <p className="mt-0.5 text-[12px] leading-relaxed text-[#B9B0A4]">
                  Внутри — мягкие диваны, дерево и тёплый свет. Можно согреться в зале с горячим
                  чаем или забрать готовый заказ ко времени за 15 минут.
                </p>
              </div>
            </div>
          </div>
        </div>

        {/* Sticky bottom CTA */}
        <div className="sticky bottom-0 z-20 border-t border-white/[0.06] bg-[#121110]/95 p-4 pb-[max(1rem,env(safe-area-inset-bottom))] backdrop-blur-md">
          <button
            type="button"
            onClick={() => {
              onClose();
              onGoToMenu();
            }}
            className="flex min-h-[48px] w-full cursor-pointer items-center justify-center rounded-xl bg-[#C8232C] px-5 py-3 text-[15px] font-bold text-white shadow-lg shadow-[#C8232C]/25 transition-colors hover:bg-[#DA2B35] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E5A93C] active:scale-[0.98]"
          >
            Выбрать шаурму в меню
          </button>
        </div>
      </div>
    </div>
  );
}
