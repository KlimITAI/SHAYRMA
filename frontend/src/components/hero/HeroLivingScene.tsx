import { useEffect, useRef } from 'react';

interface HeroLivingSceneProps {
  imageSrc: string;
  imageAlt: string;
}

function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/**
 * Smooth, continuous C-infinity slow-motion camera drift (left, right, up, down, subtle zoom)
 * over the hero grill photograph without abrupt loop jumps.
 */
export function HeroLivingScene({ imageSrc, imageAlt }: HeroLivingSceneProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const imgRef = useRef<HTMLImageElement>(null);

  useEffect(() => {
    const img = imgRef.current;
    const container = containerRef.current;
    if (!img || !container) return;

    if (prefersReducedMotion()) {
      img.style.transform = 'scale(1.03)';
      return;
    }

    let isVisibleOnScreen = true;
    let intersectionObserver: IntersectionObserver | null = null;
    if (typeof IntersectionObserver !== 'undefined') {
      intersectionObserver = new IntersectionObserver(
        (entries) => {
          isVisibleOnScreen = Boolean(entries[0]?.isIntersecting ?? true);
        },
        { threshold: 0.02 },
      );
      intersectionObserver.observe(container);
    }

    let rafId = 0;
    let lastFrameMs = performance.now();
    let elapsedSec = 0;

    const tick = (nowMs: number) => {
      rafId = window.requestAnimationFrame(tick);

      if (!isVisibleOnScreen || document.visibilityState === 'hidden') {
        lastFrameMs = nowMs;
        return;
      }

      const dt = Math.min(0.05, Math.max(0.001, (nowMs - lastFrameMs) / 1000));
      lastFrameMs = nowMs;
      elapsedSec += dt;

      // Minimum scale ~1.086 provides >4.3% edge overscan so +-2.8% X / +-2.3% Y never expose edges.
      const scale = 1.102 + Math.sin(elapsedSec * 0.27) * 0.016;
      const txPct = Math.sin(elapsedSec * 0.34) * 2.2 + Math.cos(elapsedSec * 0.19) * 0.6;
      const tyPct = Math.cos(elapsedSec * 0.29 + 0.4) * 1.8 + Math.sin(elapsedSec * 0.17) * 0.5;
      const rotDeg = Math.sin(elapsedSec * 0.21 + 0.7) * 0.55;

      img.style.transform = `translate3d(${txPct.toFixed(3)}%, ${tyPct.toFixed(3)}%, 0) scale(${scale.toFixed(4)}) rotate(${rotDeg.toFixed(3)}deg)`;
    };

    rafId = window.requestAnimationFrame(tick);

    return () => {
      window.cancelAnimationFrame(rafId);
      intersectionObserver?.disconnect();
    };
  }, []);

  return (
    <div ref={containerRef} className="pointer-events-none absolute inset-0 overflow-hidden">
      <img
        ref={imgRef}
        src={imageSrc}
        alt={imageAlt}
        width={1024}
        height={768}
        className="h-full w-full object-cover object-center will-change-transform"
        style={{ transform: 'scale(1.102)' }}
      />

      <div
        aria-hidden="true"
        className="absolute inset-0 bg-gradient-to-t from-[#121110]/95 via-[#121110]/55 to-[#121110]/10"
      />
      <div
        aria-hidden="true"
        className="absolute inset-0 bg-gradient-to-r from-[#121110]/80 via-[#121110]/30 to-transparent"
      />
    </div>
  );
}
