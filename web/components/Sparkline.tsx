import { useId } from 'react';
import { formatNumber } from '@/lib/format';
import { buildSparkline, type SparkPoint } from '@/lib/sparkline';


/**
 * Small inline trend. Colour comes from `className` (a theme text colour) via currentColor,
 * so it follows light and dark mode. Shows an empty frame with fewer than 2 points.
 */
export function Sparkline({
  points,
  label,
  unit,
  decimals = 1,
  minSpan = 1,
  width: W = 72,
  height: H = 20,
  className = '',
}: {
  points: readonly SparkPoint[];
  /** Short description for screen readers, for example "Tren daya utility". */
  label: string;
  unit: string;
  decimals?: number;
  minSpan?: number;
  /** Drawing box (viewBox); the element scales with CSS. */
  width?: number;
  height?: number;
  className?: string;
}) {
  const clip = useId();
  const g = buildSparkline(points, { width: W, height: H, pad: 2.5 }, minSpan);
  const aria = g
    ? `${label} 5 menit terakhir, ${formatNumber(g.min, decimals)} sampai ${formatNumber(g.max, decimals)} ${unit}`
    : `${label}: data belum cukup`;

  return (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      role="img"
      aria-label={aria}
      className={`block shrink-0 overflow-visible ${className}`}
    >
      <rect x="0.5" y="0.5" width={W - 1} height={H - 1} fill="none" style={{ stroke: 'var(--grid)' }} />
      {g ? (
        <>
          <clipPath id={clip}>
            <rect x="0" y="0" width={W} height={H} />
          </clipPath>
          <g clipPath={`url(#${clip})`}>
            <path d={g.area} fill="currentColor" fillOpacity={0.14} />
            <path d={g.line} fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinejoin="round" strokeLinecap="round" />
          </g>
          <circle cx={g.end.x} cy={g.end.y} r={2.6} fill="currentColor" style={{ stroke: 'var(--panel)' }} strokeWidth={1.2} />
        </>
      ) : (
        <line x1="6" x2={W - 6} y1={H / 2} y2={H / 2} style={{ stroke: 'var(--line)' }} strokeWidth={1} strokeDasharray="3 3" />
      )}
    </svg>
  );
}
