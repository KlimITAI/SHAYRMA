import type { CSSProperties } from 'react';

interface SnowflakeSpec {
  leftPct: number;
  sizePx: number;
  opacity: number;
  durationSec: number;
  delaySec: number;
  swayPx: number;
}

const SNOWFLAKES: readonly SnowflakeSpec[] = [
  { leftPct: 4, sizePx: 2.5, opacity: 0.42, durationSec: 13.5, delaySec: -2.1, swayPx: 12 },
  { leftPct: 10, sizePx: 3, opacity: 0.56, durationSec: 11.2, delaySec: -7.8, swayPx: -10 },
  { leftPct: 15, sizePx: 2, opacity: 0.34, durationSec: 15.0, delaySec: -4.4, swayPx: 8 },
  { leftPct: 21, sizePx: 3.5, opacity: 0.62, durationSec: 10.6, delaySec: -9.1, swayPx: 14 },
  { leftPct: 27, sizePx: 2.5, opacity: 0.48, durationSec: 14.1, delaySec: -1.5, swayPx: -12 },
  { leftPct: 33, sizePx: 2, opacity: 0.36, durationSec: 16.4, delaySec: -11.3, swayPx: 9 },
  { leftPct: 39, sizePx: 3, opacity: 0.52, durationSec: 11.8, delaySec: -5.6, swayPx: -14 },
  { leftPct: 45, sizePx: 2.5, opacity: 0.44, durationSec: 13.0, delaySec: -8.4, swayPx: 10 },
  { leftPct: 51, sizePx: 3.5, opacity: 0.64, durationSec: 10.9, delaySec: -3.2, swayPx: -9 },
  { leftPct: 57, sizePx: 2, opacity: 0.35, durationSec: 15.6, delaySec: -12.7, swayPx: 11 },
  { leftPct: 63, sizePx: 3, opacity: 0.54, durationSec: 12.1, delaySec: -6.5, swayPx: -13 },
  { leftPct: 69, sizePx: 2.5, opacity: 0.46, durationSec: 13.8, delaySec: -0.9, swayPx: 12 },
  { leftPct: 75, sizePx: 2, opacity: 0.32, durationSec: 16.0, delaySec: -10.2, swayPx: -8 },
  { leftPct: 81, sizePx: 3.5, opacity: 0.58, durationSec: 11.4, delaySec: -4.9, swayPx: 13 },
  { leftPct: 87, sizePx: 2.5, opacity: 0.45, durationSec: 14.5, delaySec: -7.1, swayPx: -11 },
  { leftPct: 93, sizePx: 3, opacity: 0.55, durationSec: 12.6, delaySec: -2.8, swayPx: 9 },
  { leftPct: 97, sizePx: 2, opacity: 0.38, durationSec: 15.2, delaySec: -9.7, swayPx: -10 },
  { leftPct: 48, sizePx: 2.5, opacity: 0.4, durationSec: 14.8, delaySec: -6.1, swayPx: 15 },
];

/**
 * Ultra-lightweight GPU-composited snowfall overlay (pure CSS transform, zero JS rAF timers).
 */
export function SnowfallOverlay() {
  return (
    <div
      aria-hidden="true"
      data-testid="snowfall-overlay"
      className="snowfall-overlay pointer-events-none fixed inset-0 z-[35] overflow-hidden select-none"
    >
      {SNOWFLAKES.map((flake, idx) => {
        const style: CSSProperties = {
          left: `${flake.leftPct}%`,
          width: `${flake.sizePx}px`,
          height: `${flake.sizePx}px`,
          opacity: flake.opacity,
          animationDuration: `${flake.durationSec}s`,
          animationDelay: `${flake.delaySec}s`,
          '--snow-sway': `${flake.swayPx}px`,
        } as CSSProperties;

        return (
          <span
            key={idx}
            className="snow-flake absolute top-0 rounded-full bg-[#F7F2EA]"
            style={style}
          />
        );
      })}
    </div>
  );
}
