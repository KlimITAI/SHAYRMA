// Four symmetric quadratic arches over viewBox="0 0 420 14":
// Each 25% span follows y(t) = 1 + 20 * t * (1 - t), with bulbs hanging at t = 0.25, 0.5, 0.75.
const GARLAND_BULBS = [
  { leftPct: 6.25, wireY: 4.75, color: '#E5A93C', glow: 'rgba(229,169,60,0.45)', delay: '0s', duration: '3.8s' },
  { leftPct: 12.5, wireY: 6.0, color: '#D9343D', glow: 'rgba(217,52,61,0.45)', delay: '0.6s', duration: '4.4s' },
  { leftPct: 18.75, wireY: 4.75, color: '#F7F2EA', glow: 'rgba(247,242,234,0.36)', delay: '1.3s', duration: '3.6s' },
  { leftPct: 31.25, wireY: 4.75, color: '#E5A93C', glow: 'rgba(229,169,60,0.45)', delay: '2.1s', duration: '4.2s' },
  { leftPct: 37.5, wireY: 6.0, color: '#D9343D', glow: 'rgba(217,52,61,0.45)', delay: '0.4s', duration: '4.0s' },
  { leftPct: 43.75, wireY: 4.75, color: '#F7F2EA', glow: 'rgba(247,242,234,0.36)', delay: '1.7s', duration: '4.6s' },
  { leftPct: 56.25, wireY: 4.75, color: '#E5A93C', glow: 'rgba(229,169,60,0.45)', delay: '0.9s', duration: '3.9s' },
  { leftPct: 62.5, wireY: 6.0, color: '#D9343D', glow: 'rgba(217,52,61,0.45)', delay: '2.4s', duration: '4.3s' },
  { leftPct: 68.75, wireY: 4.75, color: '#F7F2EA', glow: 'rgba(247,242,234,0.36)', delay: '0.3s', duration: '3.7s' },
  { leftPct: 81.25, wireY: 4.75, color: '#E5A93C', glow: 'rgba(229,169,60,0.45)', delay: '1.5s', duration: '4.5s' },
  { leftPct: 87.5, wireY: 6.0, color: '#D9343D', glow: 'rgba(217,52,61,0.45)', delay: '2.0s', duration: '3.8s' },
  { leftPct: 93.75, wireY: 4.75, color: '#F7F2EA', glow: 'rgba(247,242,234,0.36)', delay: '1.0s', duration: '4.1s' },
] as const;

/**
 * Minimalist low-cost festive garland sitting cleanly along the strip below the header logo.
 * Animates pure CSS opacity only (zero layout/blur/JS timer overhead).
 */
export function FestiveGarland() {
  return (
    <div
      aria-hidden="true"
      data-testid="festive-garland"
      className="festive-garland pointer-events-none absolute inset-x-0 top-full z-20 h-[14px] select-none overflow-hidden"
    >
      <svg
        viewBox="0 0 420 14"
        preserveAspectRatio="none"
        className="block h-full w-full"
      >
        <path
          d="M 0 1 Q 52.5 11 105 1 T 210 1 T 315 1 T 420 1"
          fill="none"
          stroke="rgba(247,242,234,0.2)"
          strokeWidth="1"
        />
      </svg>

      {GARLAND_BULBS.map((bulb, idx) => (
        <span
          key={idx}
          className="garland-bulb absolute -translate-x-1/2"
          style={{
            left: `${bulb.leftPct}%`,
            top: `${bulb.wireY - 0.5}px`,
            animationDelay: bulb.delay,
            animationDuration: bulb.duration,
          }}
        >
          <span className="mx-auto block h-[2px] w-[2px] rounded-t-sm bg-[#9B9184]/70" />
          <span
            className="block h-[5px] w-[5px] rounded-full"
            style={{
              backgroundColor: bulb.color,
              boxShadow: `0 0 6px 1px ${bulb.glow}`,
            }}
          />
        </span>
      ))}
    </div>
  );
}
