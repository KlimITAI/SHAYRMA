import { useEffect, useRef } from 'react';

interface HeroLivingSceneProps {
  imageSrc: string;
  imageAlt: string;
}

interface EmberParticle {
  xRatio: number;
  yRatio: number;
  vy: number;
  vxDrift: number;
  swayAmp: number;
  swayFreq: number;
  phase: number;
  size: number;
  age: number;
  maxAge: number;
  flickerFreq: number;
  warmth: number;
  depth: number;
  foreground?: boolean;
  restingCoal?: boolean;
}

interface SmokeWisp {
  xRatio: number;
  yRatio: number;
  vy: number;
  swayAmp: number;
  swayFreq: number;
  phase: number;
  baseRadius: number;
  growthRate: number;
  rotation: number;
  rotSpeed: number;
  aspectY: number;
  age: number;
  maxAge: number;
  opacityPeak: number;
}

function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function createRadialSprite(size: number, stops: Array<[number, string]>): HTMLCanvasElement | null {
  if (typeof document === 'undefined') return null;
  const off = document.createElement('canvas');
  off.width = size;
  off.height = size;
  const octx = off.getContext('2d');
  if (!octx) return null;
  const half = size / 2;
  const grad = octx.createRadialGradient(half, half, 0, half, half, half);
  for (const [offset, color] of stops) {
    grad.addColorStop(offset, color);
  }
  octx.fillStyle = grad;
  octx.fillRect(0, 0, size, size);
  return off;
}

function spawnEmber(randomAge = false, zone: 'back' | 'front-rise' | 'front-coal' = 'back'): EmberParticle {
  if (zone === 'front-coal') {
    const maxAge = 6.0 + Math.random() * 6.5;
    return {
      xRatio: 0.08 + Math.random() * 0.86,
      // Rest right across the dark slate stone & foreground area visibly in front of the shawarma (above the red CTA button).
      yRatio: 0.44 + Math.random() * 0.27,
      vy: 0.004 + Math.random() * 0.008,
      vxDrift: (Math.random() - 0.5) * 0.003,
      swayAmp: 0.004 + Math.random() * 0.006,
      swayFreq: 0.4 + Math.random() * 0.5,
      phase: Math.random() * Math.PI * 2,
      size: 2.0 + Math.random() * 2.5,
      age: randomAge ? Math.random() * maxAge : 0,
      maxAge,
      flickerFreq: 1.5 + Math.random() * 2.4,
      warmth: 0.45 + Math.random() * 0.55,
      depth: 1.25,
      foreground: true,
      restingCoal: true,
    };
  }

  if (zone === 'front-rise') {
    const maxAge = 4.6 + Math.random() * 4.8;
    const depth = 1.05 + Math.random() * 0.45;
    return {
      xRatio: 0.1 + Math.random() * 0.82,
      // Lift off directly from the front stone and lower shawarma crust (clearly visible in front of the shawarma).
      yRatio: 0.42 + Math.random() * 0.29,
      vy: 0.042 + Math.random() * 0.048,
      vxDrift: (Math.random() - 0.35) * 0.011,
      swayAmp: 0.014 + Math.random() * 0.024,
      swayFreq: 0.65 + Math.random() * 0.85,
      phase: Math.random() * Math.PI * 2,
      size: (1.7 + Math.random() * 2.5) * depth,
      age: randomAge ? Math.random() * maxAge : 0,
      maxAge,
      flickerFreq: 2.5 + Math.random() * 3.5,
      warmth: 0.35 + Math.random() * 0.65,
      depth,
      foreground: true,
      restingCoal: false,
    };
  }

  const maxAge = 4.8 + Math.random() * 5.2;
  const depth = 0.45 + Math.random() * 0.6;
  return {
    xRatio: 0.04 + Math.random() * 0.92,
    // Originate mainly along the background charred planks and upper grill edge.
    yRatio: 0.14 + Math.random() * 0.44,
    vy: 0.032 + Math.random() * 0.048 * depth,
    vxDrift: (Math.random() - 0.35) * 0.008,
    swayAmp: 0.01 + Math.random() * 0.022,
    swayFreq: 0.6 + Math.random() * 0.9,
    phase: Math.random() * Math.PI * 2,
    size: (1.4 + Math.random() * 2.3) * depth,
    age: randomAge ? Math.random() * maxAge : 0,
    maxAge,
    flickerFreq: 2.2 + Math.random() * 3.8,
    warmth: Math.random(),
    depth,
    foreground: false,
    restingCoal: false,
  };
}

function spawnSmokeWisp(randomAge = false): SmokeWisp {
  const maxAge = 6.5 + Math.random() * 5.0;
  return {
    // Rise gently above the hot shawarma cut and glowing back wood.
    xRatio: 0.18 + Math.random() * 0.68,
    yRatio: 0.22 + Math.random() * 0.38,
    vy: 0.024 + Math.random() * 0.022,
    swayAmp: 0.018 + Math.random() * 0.025,
    swayFreq: 0.35 + Math.random() * 0.4,
    phase: Math.random() * Math.PI * 2,
    baseRadius: 24 + Math.random() * 26,
    growthRate: 1.55 + Math.random() * 0.65,
    rotation: Math.random() * Math.PI * 2,
    rotSpeed: (Math.random() - 0.5) * 0.18,
    aspectY: 0.72 + Math.random() * 0.35,
    age: randomAge ? Math.random() * maxAge : 0,
    maxAge,
    opacityPeak: 0.07 + Math.random() * 0.08,
  };
}

/**
 * Seamless real-time animated backdrop combining slow-mo camera/shawarma drift,
 * asynchronously smoldering wood-plank seams, warm grill light, smoke wisps, and embers.
 */
export function HeroLivingScene({ imageSrc, imageAlt }: HeroLivingSceneProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const imgRef = useRef<HTMLImageElement>(null);
  const seamLeftRef = useRef<HTMLDivElement>(null);
  const seamCenterRef = useRef<HTMLDivElement>(null);
  const seamRightRef = useRef<HTMLDivElement>(null);
  const frontGlowRef = useRef<HTMLDivElement>(null);
  const lightSweepRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    if (prefersReducedMotion()) return;

    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;

    const ctx = canvas.getContext('2d', { alpha: true });
    if (!ctx) return;

    const smokeSprite = createRadialSprite(96, [
      [0, 'rgba(255, 240, 224, 0.78)'],
      [0.35, 'rgba(235, 212, 190, 0.42)'],
      [0.7, 'rgba(205, 165, 130, 0.12)'],
      [1, 'rgba(180, 130, 95, 0)'],
    ]);
    const emberHaloSprite = createRadialSprite(40, [
      [0, 'rgba(255, 236, 178, 1)'],
      [0.22, 'rgba(255, 154, 48, 0.85)'],
      [0.55, 'rgba(232, 62, 18, 0.34)'],
      [1, 'rgba(200, 35, 44, 0)'],
    ]);
    const hotCoreSprite = createRadialSprite(16, [
      [0, 'rgba(255, 250, 225, 1)'],
      [0.45, 'rgba(255, 204, 102, 0.75)'],
      [1, 'rgba(255, 120, 25, 0)'],
    ]);

    const embers: EmberParticle[] = [
      ...Array.from({ length: 18 }, () => spawnEmber(true, 'back')),
      ...Array.from({ length: 12 }, () => spawnEmber(true, 'front-rise')),
      ...Array.from({ length: 10 }, () => spawnEmber(true, 'front-coal')),
    ];
    const smokeWisps: SmokeWisp[] = Array.from({ length: 12 }, () => spawnSmokeWisp(true));

    let width = container.clientWidth || 388;
    let height = container.clientHeight || 214;
    let dpr = Math.min(window.devicePixelRatio || 1, 2);

    const resizeCanvas = () => {
      width = Math.max(1, container.clientWidth);
      height = Math.max(1, container.clientHeight);
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
    };
    resizeCanvas();

    let resizeObserver: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      resizeObserver = new ResizeObserver(resizeCanvas);
      resizeObserver.observe(container);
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

      // Clamp delta time so tab switches never produce particle jumps.
      const dt = Math.min(0.05, Math.max(0.001, (nowMs - lastFrameMs) / 1000));
      lastFrameMs = nowMs;
      elapsedSec += dt;

      // 1. Continuous C-infinity slow-motion drift of shawarma photography (zero loop snap).
      if (imgRef.current) {
        const scale = 1.058 + Math.sin(elapsedSec * 0.21) * 0.017;
        const txPct = Math.sin(elapsedSec * 0.16) * 1.15;
        const tyPct = Math.cos(elapsedSec * 0.13 + 0.5) * 0.85;
        const rotDeg = Math.sin(elapsedSec * 0.11 + 0.9) * 0.42;
        imgRef.current.style.transform = `translate3d(${txPct.toFixed(3)}%, ${tyPct.toFixed(3)}%, 0) scale(${scale.toFixed(4)}) rotate(${rotDeg.toFixed(3)}deg)`;
      }

      // 2. Async smoldering wooden plank glow at incommensurable prime-like frequencies.
      if (seamLeftRef.current) {
        const pulse = 0.44 + 0.26 * Math.sin(elapsedSec * 0.73) + 0.14 * Math.cos(elapsedSec * 1.31);
        seamLeftRef.current.style.opacity = Math.max(0.18, Math.min(0.86, pulse)).toFixed(3);
      }
      if (seamCenterRef.current) {
        const pulse = 0.36 + 0.22 * Math.sin(elapsedSec * 0.53 + 1.4) + 0.12 * Math.cos(elapsedSec * 0.97);
        seamCenterRef.current.style.opacity = Math.max(0.14, Math.min(0.76, pulse)).toFixed(3);
      }
      if (seamRightRef.current) {
        const pulse = 0.5 + 0.28 * Math.sin(elapsedSec * 0.61 + 2.3) + 0.14 * Math.cos(elapsedSec * 1.17);
        seamRightRef.current.style.opacity = Math.max(0.22, Math.min(0.9, pulse)).toFixed(3);
      }
      if (frontGlowRef.current) {
        const pulse = 0.26 + 0.14 * Math.sin(elapsedSec * 0.67 + 0.9) + 0.08 * Math.cos(elapsedSec * 1.29);
        frontGlowRef.current.style.opacity = Math.max(0.14, Math.min(0.52, pulse)).toFixed(3);
      }

      // 3. Slow-mo warm light grazing the grilled lavash and rising steam.
      if (lightSweepRef.current) {
        const lx = Math.sin(elapsedSec * 0.19) * 14;
        const ly = Math.cos(elapsedSec * 0.15 + 0.8) * 8;
        const lo = 0.3 + 0.14 * Math.sin(elapsedSec * 0.41);
        lightSweepRef.current.style.transform = `translate3d(${lx.toFixed(2)}%, ${ly.toFixed(2)}%, 0)`;
        lightSweepRef.current.style.opacity = lo.toFixed(3);
      }

      // 4. Real-time fluid smoke wisps + glowing ember particles on DPR canvas.
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, width, height);

      if (smokeSprite) {
        ctx.globalCompositeOperation = 'source-over';
        for (let i = 0; i < smokeWisps.length; i += 1) {
          const w = smokeWisps[i];
          w.age += dt;
          if (w.age >= w.maxAge) {
            smokeWisps[i] = spawnSmokeWisp(false);
            continue;
          }
          const progress = w.age / w.maxAge;
          const x =
            (w.xRatio + Math.sin(w.age * w.swayFreq + w.phase) * w.swayAmp) * width;
          const y = (w.yRatio - w.vy * w.age) * height;
          const radius = w.baseRadius * (0.65 + progress * w.growthRate);
          const alpha = Math.pow(Math.sin(progress * Math.PI), 1.35) * w.opacityPeak;

          if (alpha <= 0.004) continue;
          ctx.save();
          ctx.globalAlpha = alpha;
          ctx.translate(x, y);
          ctx.rotate(w.rotation + w.age * w.rotSpeed);
          ctx.drawImage(smokeSprite, -radius, -radius * w.aspectY, radius * 2, radius * 2 * w.aspectY);
          ctx.restore();
        }
      }

      ctx.globalCompositeOperation = 'lighter';
      for (let i = 0; i < embers.length; i += 1) {
        const e = embers[i];
        e.age += dt;
        if (e.age >= e.maxAge) {
          embers[i] = spawnEmber(
            false,
            e.restingCoal ? 'front-coal' : e.foreground ? 'front-rise' : 'back',
          );
          continue;
        }
        const progress = e.age / e.maxAge;
        const x =
          (e.xRatio + e.vxDrift * e.age + Math.sin(e.age * e.swayFreq + e.phase) * e.swayAmp) *
          width;
        const y = (e.yRatio - e.vy * e.age) * height;
        if (y < -20 || x < -20 || x > width + 20) {
          embers[i] = spawnEmber(
            false,
            e.restingCoal ? 'front-coal' : e.foreground ? 'front-rise' : 'back',
          );
          continue;
        }

        const fadeCurve = Math.pow(Math.sin(progress * Math.PI), 0.72);
        const flicker = e.restingCoal
          ? 0.45 + 0.55 * (0.5 + 0.5 * Math.sin(e.age * e.flickerFreq + e.phase))
          : 0.68 + 0.32 * Math.sin(e.age * e.flickerFreq + e.phase);
        const intensity = e.foreground ? 0.92 : 0.78;
        const alpha = Math.min(1, fadeCurve * flicker * (0.62 + 0.38 * e.warmth) * intensity);
        if (alpha <= 0.01) continue;

        const glowRadius = e.size * (e.restingCoal ? 5.8 : 5.2);
        if (emberHaloSprite) {
          ctx.globalAlpha = alpha * (e.restingCoal ? 0.9 : 0.78);
          ctx.drawImage(emberHaloSprite, x - glowRadius, y - glowRadius, glowRadius * 2, glowRadius * 2);
        }
        if (hotCoreSprite) {
          const coreRadius = e.size * (e.restingCoal ? 1.65 : 1.45);
          ctx.globalAlpha = alpha;
          ctx.drawImage(hotCoreSprite, x - coreRadius, y - coreRadius, coreRadius * 2, coreRadius * 2);
        }
      }
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = 'source-over';
    };

    rafId = window.requestAnimationFrame(tick);

    return () => {
      window.cancelAnimationFrame(rafId);
      resizeObserver?.disconnect();
      intersectionObserver?.disconnect();
    };
  }, []);

  return (
    <div ref={containerRef} className="pointer-events-none absolute inset-0 overflow-hidden">
      {/* Base shawarma grill photo with C-infinity slow-mo drift */}
      <img
        ref={imgRef}
        src={imageSrc}
        alt={imageAlt}
        width={1024}
        height={768}
        className="h-full w-full object-cover object-center will-change-transform"
      />

      {/* Smoldering background wood plank cracks & hot ember pockets */}
      <div
        aria-hidden="true"
        className="absolute inset-0 mix-blend-screen"
        style={{
          maskImage: 'linear-gradient(to bottom, rgba(0,0,0,1) 0%, rgba(0,0,0,0.92) 36%, rgba(0,0,0,0.16) 68%, rgba(0,0,0,0) 90%)',
          WebkitMaskImage:
            'linear-gradient(to bottom, rgba(0,0,0,1) 0%, rgba(0,0,0,0.92) 36%, rgba(0,0,0,0.16) 68%, rgba(0,0,0,0) 90%)',
        }}
      >
        <div
          ref={seamLeftRef}
          className="absolute -left-6 -top-4 h-[140px] w-[52%]"
          style={{
            background:
              'radial-gradient(ellipse at 32% 24%, rgba(255, 118, 36, 0.58) 0%, rgba(226, 56, 20, 0.30) 42%, rgba(0, 0, 0, 0) 76%), linear-gradient(12deg, rgba(0,0,0,0) 44%, rgba(255, 128, 32, 0.42) 50%, rgba(0,0,0,0) 56%)',
            transform: 'rotate(-16deg)',
          }}
        />
        <div
          ref={seamCenterRef}
          className="absolute left-[22%] -top-2 h-[125px] w-[46%]"
          style={{
            background:
              'radial-gradient(ellipse at 50% 22%, rgba(255, 152, 52, 0.38) 0%, rgba(215, 62, 18, 0.18) 46%, rgba(0, 0, 0, 0) 75%)',
          }}
        />
        <div
          ref={seamRightRef}
          className="absolute -right-4 -top-4 h-[148px] w-[54%]"
          style={{
            background:
              'radial-gradient(ellipse at 68% 22%, rgba(255, 148, 44, 0.68) 0%, rgba(235, 66, 18, 0.36) 44%, rgba(0, 0, 0, 0) 76%), linear-gradient(-14deg, rgba(0,0,0,0) 45%, rgba(255, 138, 40, 0.44) 50%, rgba(0,0,0,0) 55%)',
            transform: 'rotate(14deg)',
          }}
        />
      </div>

      {/* Slow-motion warm amber & grill light sheen */}
      <div
        ref={lightSweepRef}
        aria-hidden="true"
        className="absolute -inset-6 mix-blend-screen will-change-transform"
        style={{
          background:
            'radial-gradient(ellipse 60% 48% at 54% 38%, rgba(255, 194, 112, 0.34) 0%, rgba(242, 118, 44, 0.16) 48%, rgba(0, 0, 0, 0) 78%)',
          opacity: 0.3,
        }}
      />

      {/* Foreground slate/ember warmth visibly grazing in front of the shawarma above the button */}
      <div
        ref={frontGlowRef}
        aria-hidden="true"
        className="absolute inset-x-0 bottom-8 h-[104px] mix-blend-screen"
        style={{
          background:
            'radial-gradient(ellipse 42% 72% at 24% 82%, rgba(255, 102, 28, 0.42) 0%, rgba(200, 35, 44, 0) 74%), radial-gradient(ellipse 48% 76% at 80% 78%, rgba(255, 144, 42, 0.48) 0%, rgba(200, 35, 44, 0) 74%)',
          opacity: 0.28,
        }}
      />

      {/* Readability scrim over photo & wood glow, behind fluid smoke & embers */}
      <div
        aria-hidden="true"
        className="absolute inset-0 bg-gradient-to-t from-[#121110]/95 via-[#121110]/50 to-[#121110]/10"
      />
      <div
        aria-hidden="true"
        className="absolute inset-0 bg-gradient-to-r from-[#121110]/75 via-[#121110]/25 to-transparent"
      />

      {/* Continuous real-time fluid smoke wisps + floating glowing embers */}
      <canvas ref={canvasRef} aria-hidden="true" className="absolute inset-0 h-full w-full" />
    </div>
  );
}
